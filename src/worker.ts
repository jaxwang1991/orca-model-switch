// Orca trusted-worker entry for Agent Model Switch (v0.2 per-task primary & fallback architecture).
// Manages persistent global + per-bot routing state, keeps ~/.orca/agent-model-switch/ mirror synced
// for the built-in read-only MCP server, and runs background per-task quota failover without ever
// modifying ~/.orca/bots/* files.

import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import {
  botCustomScopeKey,
  botOverrideScopeKey,
  DEFAULT_QUOTA_WINDOWS,
  evaluateTaskFallbacks,
  globalRouteScopeKey
} from './auto-switch'
import {
  createDefaultDiscoveryDeps,
  fetchQuotaReadings,
  refreshBotMcpStatuses,
  refreshFullCatalog,
  type DiscoveryDeps
} from './discovery'
import { MCP_SERVER_NAME } from './mcp-core'
import type { BotNotifyResultItem, CheckQuotaResult, ImportResult, NotifyBotsResult } from './protocol'
import {
  buildDefaultState,
  createId,
  normalizeTaskKey,
  resolveBotRouting,
  sanitizeFallbackConfig,
  sanitizeState
} from './routing'
import type {
  BootstrapPayload,
  BotOverrideConfig,
  CatalogSnapshot,
  McpRuntimeStatus,
  PluginState,
  TaskRoute
} from './types'

const STORAGE_STATE_KEY = 'ams.state.v1'
const STORAGE_CATALOG_KEY = 'ams.catalog.v1'

function emptyCatalog(): CatalogSnapshot {
  return {
    agents: [],
    bots: [],
    quotaWindows: DEFAULT_QUOTA_WINDOWS,
    fetchedAt: null,
    lastError: null
  }
}

function sanitizeCatalog(raw: unknown): CatalogSnapshot {
  if (!raw || typeof raw !== 'object') return emptyCatalog()
  const obj = raw as Partial<CatalogSnapshot>
  return {
    agents: Array.isArray(obj.agents) ? obj.agents : [],
    bots: Array.isArray(obj.bots) ? obj.bots : [],
    quotaWindows:
      Array.isArray(obj.quotaWindows) && obj.quotaWindows.length > 0
        ? obj.quotaWindows
        : DEFAULT_QUOTA_WINDOWS,
    fetchedAt: typeof obj.fetchedAt === 'number' ? obj.fetchedAt : null,
    lastError: typeof obj.lastError === 'string' ? obj.lastError : null
  }
}

function makeConflictError(message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string }
  err.code = 'invalid_params'
  return err
}

function toPlainJson<T>(value: T): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue
}

let activeStopTimer: (() => void) | null = null

export function createWorkerActivate(customDeps?: Partial<DiscoveryDeps>) {
  return function activate(orca: OrcaWorkerApi): void {
    const defaultDeps = createDefaultDiscoveryDeps()
    const deps: DiscoveryDeps = { ...defaultDeps, ...customDeps }

    let catalog: CatalogSnapshot = emptyCatalog()
    let state: PluginState = buildDefaultState(catalog)
    let mcpStatus: McpRuntimeStatus = {
      serverName: MCP_SERVER_NAME,
      dataDir: deps.getDataDir(),
      scriptReady: false,
      stateMirrorReady: false,
      lastSyncedAt: null,
      lastError: null
    }
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let quotaCheckInFlight = false
    let refreshInFlight: Promise<BootstrapPayload> | null = null
    let botMcpRefreshInFlight: Promise<BootstrapPayload> | null = null

    async function readSettings() {
      let pollSeconds = 60
      let notifyOnAutoSwitch = true
      try {
        const s = await orca.settings.get()
        if (typeof s.autoSwitchPollSeconds === 'number' && s.autoSwitchPollSeconds >= 30) {
          pollSeconds = s.autoSwitchPollSeconds
        }
        if (typeof s.notifyOnAutoSwitch === 'boolean') {
          notifyOnAutoSwitch = s.notifyOnAutoSwitch
        }
      } catch {
        // Fallback to defaults when settings capability is absent in minimal test mocks
      }
      return { pollSeconds, notifyOnAutoSwitch }
    }

    function currentPayload(): BootstrapPayload {
      return toPlainJson({ state, catalog, mcp: mcpStatus }) as unknown as BootstrapPayload
    }

    async function persistAndBroadcast(options?: { saveCatalog?: boolean; broadcast?: boolean }) {
      await orca.storage.set(STORAGE_STATE_KEY, toPlainJson(state))
      if (options?.saveCatalog) {
        await orca.storage.set(STORAGE_CATALOG_KEY, toPlainJson(catalog))
      }
      mcpStatus = await deps.syncRuntimeMirror({
        schemaVersion: 2,
        writtenAt: Date.now(),
        state,
        catalog
      })
      if (options?.broadcast !== false) {
        orca.panels.post('ams.updated', toPlainJson(currentPayload()) as unknown as BootstrapPayload)
      }
    }

    async function runQuotaCheck(options?: { manualTrigger?: boolean }): Promise<CheckQuotaResult> {
      if (quotaCheckInFlight) {
        return { changed: false, summary: '正在检查额度，请稍候', checkedCount: 0, state }
      }

      quotaCheckInFlight = true
      try {
        const { readings, error } = await fetchQuotaReadings(deps)
        if (error && readings.length === 0) {
          state = {
            ...state,
            autoMonitor: {
              ...state.autoMonitor,
              lastCheckedAt: Date.now(),
              lastCheckError: error
            }
          }
          await persistAndBroadcast()
          return { changed: false, summary: `读取额度失败：${error}`, checkedCount: 0, state }
        }

        const evalRes = evaluateTaskFallbacks(state, readings, Date.now(), {
          ignoreMasterDisabled: options?.manualTrigger === true
        })
        state = evalRes.nextState
        await persistAndBroadcast()

        if (evalRes.changed) {
          const { notifyOnAutoSwitch } = await readSettings()
          if (notifyOnAutoSwitch && orca.host.has('notifications.show')) {
            const detail = evalRes.transitions
              .slice(0, 3)
              .map((t) => `${t.botName ? `${t.botName}·` : ''}${t.routeLabel} → ${t.toModel || t.toAgent}`)
              .join('；')
            try {
              await orca.host.call('notifications.show', {
                title: `Model Switch：${evalRes.summary}`,
                body: detail || evalRes.summary
              })
            } catch {
              // Non-fatal
            }
          }
        }

        return {
          changed: evalRes.changed,
          summary: evalRes.summary,
          checkedCount: readings.length,
          state
        }
      } finally {
        quotaCheckInFlight = false
      }
    }

    async function runCatalogRefresh(): Promise<BootstrapPayload> {
      if (refreshInFlight) return refreshInFlight
      refreshInFlight = (async () => {
        const hadEmptyModels = catalog.agents.length === 0
        catalog = await refreshFullCatalog(deps, catalog)

        if (hadEmptyModels && catalog.agents.length > 0) {
          const needsSeedHydration = state.globalRoutes.some((r) => !r.model)
          if (needsSeedHydration) {
            const fresh = buildDefaultState(catalog)
            state = {
              ...fresh,
              autoMonitor: { ...fresh.autoMonitor, enabled: state.autoMonitor.enabled },
              botNotifiedAt: state.botNotifiedAt
            }
          }
        }

        await persistAndBroadcast({ saveCatalog: true })
        return currentPayload()
      })().finally(() => {
        refreshInFlight = null
      })
      return refreshInFlight
    }

    async function runBotMcpRefresh(): Promise<BootstrapPayload> {
      if (refreshInFlight) return refreshInFlight
      if (botMcpRefreshInFlight) return botMcpRefreshInFlight
      botMcpRefreshInFlight = (async () => {
        const nextBots = await refreshBotMcpStatuses(deps, catalog.bots)
        const changed = JSON.stringify(nextBots) !== JSON.stringify(catalog.bots)
        if (changed) {
          catalog = { ...catalog, bots: nextBots }
          await persistAndBroadcast({ saveCatalog: true })
        }
        return currentPayload()
      })().finally(() => {
        botMcpRefreshInFlight = null
      })
      return botMcpRefreshInFlight
    }

    async function configurePollTimer() {
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      const { pollSeconds } = await readSettings()
      pollTimer = setInterval(() => {
        void runQuotaCheck({ manualTrigger: false })
      }, pollSeconds * 1000)
      activeStopTimer = () => {
        if (pollTimer) {
          clearInterval(pollTimer)
          pollTimer = null
        }
      }
    }

    const ready = (async () => {
      const [storedState, storedCatalog] = await Promise.all([
        orca.storage.get(STORAGE_STATE_KEY),
        orca.storage.get(STORAGE_CATALOG_KEY)
      ])

      catalog = sanitizeCatalog(storedCatalog)
      if (storedState) {
        state = sanitizeState(storedState, catalog)
      } else {
        state = buildDefaultState(catalog)
      }

      await persistAndBroadcast({ saveCatalog: false, broadcast: false })
      await configurePollTimer()

      void runCatalogRefresh().catch((err: unknown) => {
        orca.log(`Initial catalog refresh failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    })()

    function clearRouteRuntime(scopeKey: string) {
      if (!state.autoMonitor.routeStates[scopeKey]) return
      const next = { ...state.autoMonitor.routeStates }
      delete next[scopeKey]
      state = {
        ...state,
        autoMonitor: { ...state.autoMonitor, routeStates: next }
      }
    }

    // Panel RPC handlers
    orca.panels.handle('ams.bootstrap', async () => {
      await ready
      return currentPayload()
    })

    orca.panels.handle('ams.refreshCatalog', async () => {
      await ready
      return runCatalogRefresh()
    })

    orca.panels.handle('ams.refreshBotMcpStatus', async () => {
      await ready
      return runBotMcpRefresh()
    })

    orca.panels.handle('ams.upsertGlobalRoute', async ({ route }) => {
      await ready
      const cleanLabel = route.label.trim()
      if (!cleanLabel) throw makeConflictError('任务名称不能为空')
      if (!route.agent.trim()) throw makeConflictError('请选择首选供应商')

      const taskKey = route.taskKey.trim()
        ? normalizeTaskKey(route.taskKey)
        : normalizeTaskKey(cleanLabel)
      const duplicate = state.globalRoutes.find((r) => r.taskKey === taskKey && r.id !== route.id)
      if (duplicate) {
        throw makeConflictError(`任务标识 "${taskKey}" 已存在，请换一个名称`)
      }

      const cleanAgent = route.agent.trim()
      const nextRoute: TaskRoute = {
        id: route.id || createId('route'),
        taskKey,
        label: cleanLabel,
        description: route.description?.trim() || undefined,
        agent: cleanAgent,
        model: route.model.trim(),
        effort: route.effort?.trim() || null,
        fallback: sanitizeFallbackConfig(route.fallback, cleanAgent, catalog),
        notes: route.notes?.trim() || undefined,
        enabled: route.enabled !== false
      }

      const exists = state.globalRoutes.some((r) => r.id === nextRoute.id)
      const globalRoutes = exists
        ? state.globalRoutes.map((r) => (r.id === nextRoute.id ? nextRoute : r))
        : [...state.globalRoutes, nextRoute]

      state = { ...state, globalRoutes, updatedAt: Date.now() }
      if (!nextRoute.fallback?.enabled || nextRoute.fallback.mode !== 'auto') {
        clearRouteRuntime(globalRouteScopeKey(nextRoute.taskKey))
      }

      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle('ams.deleteGlobalRoute', async ({ routeId }) => {
      await ready
      const removed = state.globalRoutes.find((r) => r.id === routeId)
      const nextOverrides: Record<string, BotOverrideConfig> = {}
      for (const [slug, ov] of Object.entries(state.botOverrides)) {
        if (removed && ov.overrides[removed.taskKey]) {
          const copy = { ...ov.overrides }
          delete copy[removed.taskKey]
          nextOverrides[slug] = { ...ov, overrides: copy }
          clearRouteRuntime(botOverrideScopeKey(slug, removed.taskKey))
        } else {
          nextOverrides[slug] = ov
        }
      }
      if (removed) {
        clearRouteRuntime(globalRouteScopeKey(removed.taskKey))
      }
      state = {
        ...state,
        globalRoutes: state.globalRoutes.filter((r) => r.id !== routeId),
        botOverrides: nextOverrides,
        updatedAt: Date.now()
      }
      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle('ams.updateBotConfig', async ({ botSlug, botId, botName, inheritGlobal }) => {
      await ready
      const prev = state.botOverrides[botSlug] ?? {
        botSlug,
        botId: botId ?? null,
        botName: botName || botSlug,
        inheritGlobal: true,
        overrides: {},
        customRoutes: []
      }
      const updated: BotOverrideConfig = {
        ...prev,
        botId: botId !== undefined ? botId : prev.botId,
        botName: botName || prev.botName || botSlug,
        inheritGlobal
      }
      const nextBotOverrides = { ...state.botOverrides }
      if (
        updated.inheritGlobal &&
        Object.keys(updated.overrides).length === 0 &&
        updated.customRoutes.length === 0
      ) {
        delete nextBotOverrides[botSlug]
      } else {
        nextBotOverrides[botSlug] = updated
      }
      state = { ...state, botOverrides: nextBotOverrides, updatedAt: Date.now() }
      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle(
      'ams.setBotTaskOverride',
      async ({ botSlug, botId, botName, taskKey, override }) => {
        await ready
        const prev = state.botOverrides[botSlug] ?? {
          botSlug,
          botId: botId ?? null,
          botName: botName || botSlug,
          inheritGlobal: true,
          overrides: {},
          customRoutes: []
        }
        const nextMap = { ...prev.overrides }
        const scopeKey = botOverrideScopeKey(botSlug, taskKey)

        if (override === null) {
          delete nextMap[taskKey]
          clearRouteRuntime(scopeKey)
        } else {
          const cleanAgent = override.agent.trim()
          const cleanFb = sanitizeFallbackConfig(override.fallback, cleanAgent, catalog)
          nextMap[taskKey] = {
            agent: cleanAgent,
            model: override.model.trim(),
            effort: override.effort?.trim() || null,
            fallback: cleanFb,
            notes: override.notes?.trim() || undefined,
            enabled: override.enabled !== false
          }
          if (!cleanFb?.enabled || cleanFb.mode !== 'auto') {
            clearRouteRuntime(scopeKey)
          }
        }

        const nextBotOv: BotOverrideConfig = {
          ...prev,
          botId: botId !== undefined ? botId : prev.botId,
          botName: botName || prev.botName || botSlug,
          overrides: nextMap
        }
        const nextBotOverrides = { ...state.botOverrides }
        if (
          nextBotOv.inheritGlobal &&
          Object.keys(nextBotOv.overrides).length === 0 &&
          nextBotOv.customRoutes.length === 0
        ) {
          delete nextBotOverrides[botSlug]
        } else {
          nextBotOverrides[botSlug] = nextBotOv
        }
        state = { ...state, botOverrides: nextBotOverrides, updatedAt: Date.now() }
        await persistAndBroadcast()
        return currentPayload()
      }
    )

    orca.panels.handle(
      'ams.upsertBotCustomRoute',
      async ({ botSlug, botId, botName, route }) => {
        await ready
        const cleanLabel = route.label.trim()
        if (!cleanLabel) throw makeConflictError('专属任务名称不能为空')
        if (!route.agent.trim()) throw makeConflictError('请选择首选供应商')

        const cleanAgent = route.agent.trim()
        const nextRoute: TaskRoute = {
          id: route.id || createId('bot-route'),
          taskKey: route.taskKey.trim()
            ? normalizeTaskKey(route.taskKey)
            : normalizeTaskKey(cleanLabel),
          label: cleanLabel,
          description: route.description?.trim() || undefined,
          agent: cleanAgent,
          model: route.model.trim(),
          effort: route.effort?.trim() || null,
          fallback: sanitizeFallbackConfig(route.fallback, cleanAgent, catalog),
          notes: route.notes?.trim() || undefined,
          enabled: route.enabled !== false
        }

        const prev = state.botOverrides[botSlug] ?? {
          botSlug,
          botId: botId ?? null,
          botName: botName || botSlug,
          inheritGlobal: true,
          overrides: {},
          customRoutes: []
        }
        const exists = prev.customRoutes.some((r) => r.id === nextRoute.id)
        const customRoutes = exists
          ? prev.customRoutes.map((r) => (r.id === nextRoute.id ? nextRoute : r))
          : [...prev.customRoutes, nextRoute]

        state = {
          ...state,
          botOverrides: {
            ...state.botOverrides,
            [botSlug]: {
              ...prev,
              botId: botId !== undefined ? botId : prev.botId,
              botName: botName || prev.botName || botSlug,
              customRoutes
            }
          },
          updatedAt: Date.now()
        }
        if (!nextRoute.fallback?.enabled || nextRoute.fallback.mode !== 'auto') {
          clearRouteRuntime(botCustomScopeKey(botSlug, nextRoute.id))
        }

        await persistAndBroadcast()
        return currentPayload()
      }
    )

    orca.panels.handle('ams.deleteBotCustomRoute', async ({ botSlug, routeId }) => {
      await ready
      const prev = state.botOverrides[botSlug]
      if (!prev) return currentPayload()
      const customRoutes = prev.customRoutes.filter((r) => r.id !== routeId)
      clearRouteRuntime(botCustomScopeKey(botSlug, routeId))

      const nextBotOv: BotOverrideConfig = { ...prev, customRoutes }
      const nextBotOverrides = { ...state.botOverrides }
      if (
        nextBotOv.inheritGlobal &&
        Object.keys(nextBotOv.overrides).length === 0 &&
        nextBotOv.customRoutes.length === 0
      ) {
        delete nextBotOverrides[botSlug]
      } else {
        nextBotOverrides[botSlug] = nextBotOv
      }
      state = { ...state, botOverrides: nextBotOverrides, updatedAt: Date.now() }
      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle('ams.resetBotOverride', async ({ botSlug, keepCustomRoutes }) => {
      await ready
      const prev = state.botOverrides[botSlug]
      const next = { ...state.botOverrides }
      const nextRouteStates = { ...state.autoMonitor.routeStates }

      if (keepCustomRoutes && prev) {
        const prefix = `bot::${botSlug}::override::`
        for (const k of Object.keys(nextRouteStates)) {
          if (k.startsWith(prefix)) delete nextRouteStates[k]
        }
        if ((prev.customRoutes || []).length > 0) {
          next[botSlug] = {
            ...prev,
            inheritGlobal: true,
            overrides: {}
          }
        } else {
          delete next[botSlug]
        }
      } else {
        delete next[botSlug]
        const prefix = `bot::${botSlug}::`
        for (const k of Object.keys(nextRouteStates)) {
          if (k.startsWith(prefix)) delete nextRouteStates[k]
        }
      }

      state = {
        ...state,
        botOverrides: next,
        autoMonitor: { ...state.autoMonitor, routeStates: nextRouteStates },
        updatedAt: Date.now()
      }
      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle('ams.restoreBotOverride', async ({ botSlug, config }) => {
      await ready
      const next = { ...state.botOverrides }
      if (!config) {
        delete next[botSlug]
      } else {
        next[botSlug] = {
          botSlug,
          botId: config.botId ?? null,
          botName: config.botName || botSlug,
          inheritGlobal: config.inheritGlobal !== false,
          overrides: config.overrides || {},
          customRoutes: Array.isArray(config.customRoutes) ? config.customRoutes : []
        }
      }
      state = {
        ...state,
        botOverrides: next,
        updatedAt: Date.now()
      }
      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle('ams.setAutoMonitorEnabled', async ({ enabled }) => {
      await ready
      state = {
        ...state,
        autoMonitor: {
          ...state.autoMonitor,
          enabled: Boolean(enabled)
        },
        updatedAt: Date.now()
      }
      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle('ams.resetAllFallbacks', async () => {
      await ready
      const resetFb = <T extends { fallback?: TaskRoute['fallback'] }>(item: T): T =>
        item.fallback && item.fallback.mode === 'force-fallback'
          ? { ...item, fallback: { ...item.fallback, mode: 'auto' } }
          : item

      const globalRoutes = state.globalRoutes.map((r) => resetFb(r))
      const botOverrides: Record<string, BotOverrideConfig> = {}
      for (const [slug, ov] of Object.entries(state.botOverrides)) {
        const nextOverrides: BotOverrideConfig['overrides'] = {}
        for (const [tk, taskOv] of Object.entries(ov.overrides)) {
          nextOverrides[tk] = resetFb(taskOv)
        }
        botOverrides[slug] = {
          ...ov,
          overrides: nextOverrides,
          customRoutes: ov.customRoutes.map((c) => resetFb(c))
        }
      }

      state = {
        ...state,
        globalRoutes,
        botOverrides,
        autoMonitor: {
          ...state.autoMonitor,
          routeStates: {}
        },
        updatedAt: Date.now()
      }
      await persistAndBroadcast()
      return currentPayload()
    })

    orca.panels.handle('ams.checkQuotaNow', async () => {
      await ready
      return toPlainJson(await runQuotaCheck({ manualTrigger: true })) as unknown as CheckQuotaResult
    })

    orca.panels.handle('ams.simulateLookup', async ({ bot, task }) => {
      await ready
      return toPlainJson(resolveBotRouting(state, catalog, { bot, task })) as unknown as ReturnType<
        typeof resolveBotRouting
      >
    })

    orca.panels.handle('ams.getBotAvatars', async () => {
      await ready
      const avatars = await deps.loadBotAvatars().catch(() => ({}))
      return toPlainJson({ avatars }) as unknown as { avatars: Record<string, string> }
    })

    orca.panels.handle('ams.notifyBots', async ({ botSlugs, prompt }) => {
      await ready
      const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : ''
      if (!cleanPrompt) throw makeConflictError('发送内容不能为空')
      const uniqueSlugs = Array.isArray(botSlugs)
        ? Array.from(new Set(botSlugs.map((s) => String(s || '').trim()).filter(Boolean)))
        : []
      if (uniqueSlugs.length === 0) throw makeConflictError('请至少选择一个 Bot')

      const results: BotNotifyResultItem[] = []
      const now = Date.now()
      const nextNotified: Record<string, number> = { ...(state.botNotifiedAt || {}) }
      let sentCount = 0
      let failedCount = 0

      for (const slug of uniqueSlugs) {
        const bot = catalog.bots.find((b) => b.slug === slug)
        const botName = bot?.name || slug
        try {
          const sent = await deps.sendBotPrompt(botName, cleanPrompt)
          sentCount += 1
          nextNotified[slug] = now
          results.push({
            botSlug: slug,
            botName,
            ok: true,
            chatId: sent.chatId,
            error: null
          })
        } catch (err) {
          failedCount += 1
          results.push({
            botSlug: slug,
            botName,
            ok: false,
            chatId: null,
            error: err instanceof Error ? err.message : String(err)
          })
        }
      }

      if (sentCount > 0) {
        state = {
          ...state,
          botNotifiedAt: nextNotified,
          updatedAt: Date.now()
        }
        await persistAndBroadcast()
      }

      return toPlainJson({
        results,
        sentCount,
        failedCount,
        payload: currentPayload()
      }) as unknown as NotifyBotsResult
    })

    orca.panels.handle('ams.exportJson', async () => {
      await ready
      return {
        json: JSON.stringify(
          {
            schemaVersion: 2,
            exportedAt: Date.now(),
            globalRoutes: state.globalRoutes,
            botOverrides: state.botOverrides,
            autoMonitor: {
              enabled: state.autoMonitor.enabled
            }
          },
          null,
          2
        )
      }
    })

    orca.panels.handle('ams.importJson', async ({ json, replaceAll }) => {
      await ready
      let parsed: unknown
      try {
        parsed = JSON.parse(json)
      } catch {
        throw makeConflictError('JSON 格式不正确，请检查后再导入')
      }
      if (!parsed || typeof parsed !== 'object') {
        throw makeConflictError('导入内容必须是 JSON 对象')
      }
      const sanitized = sanitizeState(parsed, catalog)
      if (sanitized.globalRoutes.length === 0) {
        throw makeConflictError('导入 JSON 中未找到有效的任务分工')
      }

      if (replaceAll) {
        state = {
          ...sanitized,
          botNotifiedAt: state.botNotifiedAt,
          updatedAt: Date.now()
        }
      } else {
        const mergedRoutes = [...state.globalRoutes]
        for (const incoming of sanitized.globalRoutes) {
          const idx = mergedRoutes.findIndex((r) => r.taskKey === incoming.taskKey)
          if (idx >= 0) mergedRoutes[idx] = incoming
          else mergedRoutes.push(incoming)
        }
        state = {
          ...state,
          globalRoutes: mergedRoutes,
          botOverrides: { ...state.botOverrides, ...sanitized.botOverrides },
          updatedAt: Date.now()
        }
      }

      await persistAndBroadcast()
      return toPlainJson({
        importedRoutes: sanitized.globalRoutes.length,
        state
      }) as unknown as ImportResult
    })

    // Palette commands
    orca.commands.register('agent-model-switch.checkQuotaNow', async () => {
      await ready
      const res = await runQuotaCheck({ manualTrigger: true })
      return res.summary
    })

    orca.commands.register('agent-model-switch.refreshCatalog', async () => {
      await ready
      const payload = await runCatalogRefresh()
      const activeBots = payload.catalog.bots.filter(
        (b) => b.reachable !== false && b.paused !== true
      ).length
      return `已刷新：${payload.catalog.agents.length} 家供应商，${activeBots} 个在线 Bot`
    })

    try {
      orca.settings.onDidChange(() => {
        void ready.then(() => configurePollTimer())
      })
    } catch {
      // Optional in minimal test harnesses
    }
  }
}

export default createWorkerActivate()

export function deactivate(): void {
  activeStopTimer?.()
  activeStopTimer = null
}
