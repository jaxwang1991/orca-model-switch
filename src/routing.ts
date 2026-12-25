// Pure routing engine: global + per-bot inheritance, per-task primary/fallback resolution,
// fuzzy task lookup, CLI argument formatting, default seed state, and automatic V1 -> V2 migration.

import {
  botCustomScopeKey,
  botOverrideScopeKey,
  defaultQuotaTriggerForAgent,
  globalRouteScopeKey
} from './auto-switch'
import type {
  BotOverrideConfig,
  CatalogSnapshot,
  ConditionJoiner,
  DiscoveredBot,
  EffortOption,
  FallbackConfig,
  FallbackErrorReason,
  FallbackMode,
  FallbackQuotaTrigger,
  FallbackRuleCondition,
  FallbackScheduleTrigger,
  InstalledAgentInfo,
  PluginState,
  QuotaDisplayMetric,
  ResolvedBotRouting,
  ResolvedRouteSource,
  ResolvedTaskRoute,
  RouteSlot,
  RouteSwitchSource,
  ScheduleDaysPreset,
  TaskRoute,
  TaskRouteOverride
} from './types'

export const DEFAULT_FALLBACK_CONDITION_TEXT =
  '当首选供应商额度不足、触发限流或连续报错时，改用备选模型。'

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${Date.now().toString(36)}-${rand}`
}

export function normalizeTaskKey(input: string): string {
  const trimmed = input.trim().toLowerCase()
  const slug = trimmed
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return slug || `task-${Date.now().toString(36)}`
}

export function shellQuoteIfNeeded(value: string): string {
  if (/^[A-Za-z0-9_./:@+-]+$/.test(value)) return value
  return `'${value.replace(/'/g, "'\\''")}'`
}

export function formatWorkerCliArgs(route: {
  agent: string
  model: string
  effort?: string | null
}): string {
  const parts: string[] = []
  if (route.agent) parts.push(`--agent ${shellQuoteIfNeeded(route.agent)}`)
  if (route.model) parts.push(`--model ${shellQuoteIfNeeded(route.model)}`)
  if (route.model && route.effort && route.effort.trim()) {
    parts.push(`--effort ${shellQuoteIfNeeded(route.effort.trim())}`)
  }
  return parts.join(' ')
}

function matchBotInCatalog(
  bots: DiscoveredBot[],
  overrides: Record<string, BotOverrideConfig>,
  query: string
): { slug: string; id: string | null; name: string } | null {
  const q = query.trim()
  if (!q) return null
  const qLower = q.toLowerCase()

  const pathMatch = q.match(/\/\.orca\/bots\/([^/]+)/)
  const slugFromPath = pathMatch ? pathMatch[1].toLowerCase() : null

  for (const bot of bots) {
    if (
      bot.slug.toLowerCase() === qLower ||
      (slugFromPath && bot.slug.toLowerCase() === slugFromPath) ||
      (bot.id && bot.id.toLowerCase() === qLower) ||
      bot.name.toLowerCase() === qLower
    ) {
      return { slug: bot.slug, id: bot.id, name: bot.name }
    }
  }

  for (const ov of Object.values(overrides)) {
    if (
      ov.botSlug.toLowerCase() === qLower ||
      (slugFromPath && ov.botSlug.toLowerCase() === slugFromPath) ||
      (ov.botId && ov.botId.toLowerCase() === qLower) ||
      (ov.botName && ov.botName.toLowerCase() === qLower)
    ) {
      return { slug: ov.botSlug, id: ov.botId ?? null, name: ov.botName || ov.botSlug }
    }
  }

  for (const bot of bots) {
    if (bot.name.toLowerCase().includes(qLower) || qLower.includes(bot.name.toLowerCase())) {
      return { slug: bot.slug, id: bot.id, name: bot.name }
    }
  }

  return null
}

function resolveSlotForRoute(
  route: {
    agent: string
    model: string
    effort?: string | null
    fallback?: FallbackConfig | null
  },
  scopeKey: string,
  state: PluginState
): {
  activeSlot: RouteSlot
  activeSource: RouteSwitchSource
  activeReason: string | null
  agent: string
  model: string
  effort?: string | null
} {
  const fb = route.fallback
  const hasFallback = Boolean(fb && fb.enabled && fb.agent)

  if (!hasFallback || !fb) {
    return {
      activeSlot: 'primary',
      activeSource: 'default',
      activeReason: null,
      agent: route.agent,
      model: route.model,
      effort: route.effort ?? null
    }
  }

  if (fb.mode === 'force-fallback') {
    return {
      activeSlot: 'fallback',
      activeSource: 'manual',
      activeReason: '已手动切换至备选模型',
      agent: fb.agent,
      model: fb.model,
      effort: fb.effort ?? null
    }
  }

  if (fb.mode === 'force-primary') {
    return {
      activeSlot: 'primary',
      activeSource: 'manual',
      activeReason: '已手动锁定首选模型',
      agent: route.agent,
      model: route.model,
      effort: route.effort ?? null
    }
  }

  const runtime = state.autoMonitor?.routeStates?.[scopeKey]
  if (runtime?.activeSlot === 'fallback') {
    return {
      activeSlot: 'fallback',
      activeSource: 'auto',
      activeReason: runtime.reason || '额度达到阈值，已自动切至备选模型',
      agent: fb.agent,
      model: fb.model,
      effort: fb.effort ?? null
    }
  }

  return {
    activeSlot: 'primary',
    activeSource: 'default',
    activeReason: null,
    agent: route.agent,
    model: route.model,
    effort: route.effort ?? null
  }
}

function toResolvedTaskRoute(
  raw: {
    id: string
    scopeKey: string
    taskKey: string
    label: string
    description?: string
    source: ResolvedRouteSource
    enabled: boolean
    notes?: string
    agent: string
    model: string
    effort?: string | null
    fallback?: FallbackConfig | null
  },
  state: PluginState
): ResolvedTaskRoute {
  const eff = resolveSlotForRoute(raw, raw.scopeKey, state)
  const primary = {
    agent: raw.agent,
    model: raw.model,
    effort: raw.effort ?? null,
    cliArgs: formatWorkerCliArgs({ agent: raw.agent, model: raw.model, effort: raw.effort })
  }

  const fb = raw.fallback
  const fallback =
    fb && fb.enabled && fb.agent
      ? {
          agent: fb.agent,
          model: fb.model,
          effort: fb.effort ?? null,
          cliArgs: formatWorkerCliArgs({ agent: fb.agent, model: fb.model, effort: fb.effort }),
          mode: fb.mode,
          conditions: Array.isArray(fb.conditions) ? fb.conditions : undefined,
          quotaTrigger: fb.quotaTrigger ?? null,
          extraQuotaTriggers: fb.extraQuotaTriggers?.length ? fb.extraQuotaTriggers : undefined,
          scheduleTrigger: fb.scheduleTrigger ?? null,
          errorReasons: fb.errorReasons?.length ? fb.errorReasons : undefined,
          conditionText: fb.conditionText
        }
      : null

  return {
    id: raw.id,
    scopeKey: raw.scopeKey,
    taskKey: raw.taskKey,
    label: raw.label,
    description: raw.description,
    source: raw.source,
    enabled: raw.enabled,
    notes: raw.notes,
    agent: eff.agent,
    model: eff.model,
    effort: eff.effort ?? null,
    cliArgs: formatWorkerCliArgs({ agent: eff.agent, model: eff.model, effort: eff.effort }),
    activeSlot: eff.activeSlot,
    activeSource: eff.activeSource,
    activeReason: eff.activeReason,
    primary,
    fallback
  }
}

function buildEffectiveRoutes(
  state: PluginState,
  botOv: BotOverrideConfig | undefined,
  includeDisabled = false
): ResolvedTaskRoute[] {
  const merged: ResolvedTaskRoute[] = []
  const inheritGlobal = botOv ? botOv.inheritGlobal !== false : true

  if (inheritGlobal) {
    for (const g of state.globalRoutes) {
      const ov: TaskRouteOverride | undefined = botOv?.overrides?.[g.taskKey]
      const enabled = ov?.enabled !== undefined ? ov.enabled : g.enabled
      if (!includeDisabled && enabled === false) continue

      const scopeKey =
        ov && botOv
          ? botOverrideScopeKey(botOv.botSlug, g.taskKey)
          : globalRouteScopeKey(g.taskKey)

      merged.push(
        toResolvedTaskRoute(
          {
            id: g.id,
            scopeKey,
            taskKey: g.taskKey,
            label: g.label,
            description: g.description,
            source: ov ? 'override' : 'global',
            enabled,
            notes: ov?.notes !== undefined ? ov.notes : g.notes,
            agent: ov ? ov.agent : g.agent,
            model: ov ? ov.model : g.model,
            effort: ov ? ov.effort : g.effort,
            fallback: ov ? ov.fallback : g.fallback
          },
          state
        )
      )
    }
  }

  if (botOv?.customRoutes?.length) {
    for (const c of botOv.customRoutes) {
      if (!includeDisabled && c.enabled === false) continue
      merged.push(
        toResolvedTaskRoute(
          {
            id: c.id,
            scopeKey: botCustomScopeKey(botOv.botSlug, c.id),
            taskKey: c.taskKey,
            label: c.label,
            description: c.description,
            source: 'bot-custom',
            enabled: c.enabled,
            notes: c.notes,
            agent: c.agent,
            model: c.model,
            effort: c.effort,
            fallback: c.fallback
          },
          state
        )
      )
    }
  }

  return merged
}

function scoreTaskMatch(route: ResolvedTaskRoute, query: string): { score: number; reason: string } {
  const q = query.trim().toLowerCase()
  const qNorm = normalizeTaskKey(query)
  const keyLower = route.taskKey.toLowerCase()
  const labelLower = route.label.toLowerCase()
  const descLower = (route.description || '').toLowerCase()

  if (keyLower === q || keyLower === qNorm) {
    return { score: 100, reason: `精确匹配任务标识 "${route.taskKey}"` }
  }
  if (labelLower === q) {
    return { score: 95, reason: `精确匹配任务名称 "${route.label}"` }
  }
  if (keyLower.includes(qNorm) || qNorm.includes(keyLower)) {
    return { score: 75, reason: `任务标识包含关键词 "${query.trim()}"` }
  }
  if (labelLower.includes(q) || q.includes(labelLower)) {
    return { score: 70, reason: `任务名称匹配 "${route.label}"` }
  }
  if (descLower && descLower.includes(q)) {
    return { score: 55, reason: `适用场景描述包含 "${query.trim()}"` }
  }

  const tokens = q
    .split(/[\s,，、/|_-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)

  if (tokens.length > 0) {
    let hits = 0
    for (const token of tokens) {
      if (keyLower.includes(token) || labelLower.includes(token) || descLower.includes(token)) {
        hits += 1
      }
    }
    if (hits > 0) {
      return {
        score: Math.min(50, 20 + hits * 15),
        reason: `命中 ${hits}/${tokens.length} 个任务关键词`
      }
    }
  }

  return { score: 0, reason: '' }
}

/**
 * Resolves the effective worker routing table (and optional best task match) for a given bot.
 */
export function resolveBotRouting(
  state: PluginState,
  catalog: CatalogSnapshot,
  query?: { bot?: string | null; task?: string | null }
): ResolvedBotRouting {
  const requestedBot = query?.bot?.trim() || null
  const matchedBot = requestedBot
    ? matchBotInCatalog(catalog.bots, state.botOverrides, requestedBot)
    : null
  const botOv = matchedBot ? state.botOverrides[matchedBot.slug] : undefined

  const routes = buildEffectiveRoutes(state, botOv, false)
  const activeFallbackCount = routes.filter((r) => r.activeSlot === 'fallback').length

  let matchedRoute: ResolvedTaskRoute | null = null
  let matchReason: string | null = null

  const requestedTask = query?.task?.trim() || null
  if (requestedTask && routes.length > 0) {
    let bestScore = 0
    for (const route of routes) {
      const { score, reason } = scoreTaskMatch(route, requestedTask)
      if (score > bestScore) {
        bestScore = score
        matchedRoute = route
        matchReason = reason
      }
    }
    if (!matchedRoute) {
      matchReason = `未在当前路由中直接匹配到 "${requestedTask}"，请从完整路由表中选择最贴近的任务项。`
    }
  }

  return {
    bot: {
      requested: requestedBot,
      matched: Boolean(matchedBot),
      slug: matchedBot?.slug ?? null,
      id: matchedBot?.id ?? null,
      name: matchedBot?.name ?? null,
      inheritGlobal: botOv ? botOv.inheritGlobal !== false : true
    },
    autoMonitorEnabled: state.autoMonitor?.enabled === true,
    activeFallbackCount,
    routes,
    matchedRoute,
    matchReason,
    updatedAt: state.updatedAt
  }
}

function pickModel(
  agents: InstalledAgentInfo[],
  preferredAgents: string[],
  preferredModelSubstrings: string[]
): { agent: string; model: string; effort: string | null } {
  for (const agentId of preferredAgents) {
    const info = agents.find((a) => a.id === agentId)
    if (!info) continue
    for (const sub of preferredModelSubstrings) {
      const found = info.models.find(
        (m) => m.id.toLowerCase().includes(sub) || m.label.toLowerCase().includes(sub)
      )
      if (found) {
        const effort =
          found.defaultEffort ||
          (found.efforts.some((e) => e.value === 'high') ? 'high' : found.efforts[0]?.value) ||
          null
        return { agent: info.id, model: found.id, effort }
      }
    }
    const def = info.models.find((m) => m.isDefault) || info.models[0]
    if (def) {
      return {
        agent: info.id,
        model: def.id,
        effort: def.defaultEffort || def.efforts[0]?.value || null
      }
    }
  }

  const anyAgent = agents.find((a) => a.models.length > 0) || agents[0]
  if (anyAgent) {
    const m = anyAgent.models.find((x) => x.isDefault) || anyAgent.models[0]
    return {
      agent: anyAgent.id,
      model: m?.id || '',
      effort: m?.defaultEffort || m?.efforts[0]?.value || null
    }
  }
  return { agent: preferredAgents[0] || 'codex', model: '', effort: 'high' }
}

export function getValidEffortsForModel(
  catalog: CatalogSnapshot,
  agentId: string,
  modelId: string
): EffortOption[] {
  const agent = catalog.agents.find((a) => a.id === agentId)
  const model = agent?.models.find((m) => m.id === modelId)
  if (model && model.efforts.length > 0) {
    return model.efforts
  }
  if (agentId === 'opencode' || agentId === 'opencode2') {
    return [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'Extra High' },
      { value: 'max', label: 'Max' }
    ]
  }
  return [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'xhigh', label: 'Extra High' }
  ]
}

export function buildDefaultState(catalog: CatalogSnapshot, now = Date.now()): PluginState {
  const agents = catalog.agents
  const windows = catalog.quotaWindows

  const lightPrimary = pickModel(
    agents,
    ['opencode', 'codex', 'antigravity'],
    ['opencode-go/deepseek-v4.1-flash', 'deepseek-v4.1-flash', 'luna', 'helium']
  )
  const lightFallback = pickModel(
    agents,
    ['codex', 'antigravity', 'opencode'],
    ['gpt-6.1-terra', 'terra', 'gemini-helium', 'sol']
  )

  const devPrimary = pickModel(
    agents,
    ['codex', 'antigravity', 'opencode'],
    ['gpt-6.2-sol', 'sol', 'gemini-4-neon', 'deepseek-v4']
  )
  const devFallback = pickModel(
    agents,
    ['opencode', 'antigravity', 'codex'],
    ['opencode-go/deepseek-v4.1-flash', 'kimi', 'glm', 'gemini-4-neon', 'gemini-helium']
  )

  const corePrimary = pickModel(
    agents,
    ['codex', 'antigravity', 'opencode'],
    ['gpt-6.3-astra', 'astra', 'gemini-4-neon', 'deepseek-v4-pro']
  )
  const coreFallback = pickModel(
    agents,
    ['antigravity', 'opencode', 'codex'],
    ['gemini-4-neon', 'gemini-helium', 'deepseek-v4-pro', 'kimi-k3']
  )

  const uiPrimary = pickModel(
    agents,
    ['antigravity', 'codex', 'opencode'],
    ['gemini-4-neon', 'gemini-helium', 'terra', 'sol']
  )
  const uiFallback = pickModel(
    agents,
    ['codex', 'opencode', 'antigravity'],
    ['gpt-6.2-sol', 'sol', 'kimi']
  )

  const visualCheckPrimary = pickModel(
    agents,
    ['codex', 'antigravity', 'opencode'],
    ['gpt-6.1-terra', 'terra', 'gemini-4-neon']
  )
  const visualCheckFallback = pickModel(
    agents,
    ['antigravity', 'opencode', 'codex'],
    ['gemini-4-neon', 'gemini-helium']
  )

  const makeFallback = (
    primaryAgent: string,
    fb: { agent: string; model: string; effort: string | null },
    effortOverride?: string | null
  ): FallbackConfig => ({
    enabled: true,
    agent: fb.agent,
    model: fb.model,
    effort: effortOverride !== undefined ? effortOverride : fb.effort || 'high',
    mode: 'auto',
    quotaTrigger: defaultQuotaTriggerForAgent(primaryAgent, windows),
    conditionText: DEFAULT_FALLBACK_CONDITION_TEXT
  })

  const globalRoutes: TaskRoute[] = [
    {
      id: 'route-light',
      taskKey: 'light-routine',
      label: '一档·轻量常规',
      description: '只读快查、改配置、盯 CI、批量脚本与常规整理',
      agent: lightPrimary.agent,
      model: lightPrimary.model,
      effort: lightPrimary.effort || 'high',
      fallback:
        lightFallback.agent !== lightPrimary.agent
          ? makeFallback(lightPrimary.agent, lightFallback, 'medium')
          : null,
      notes:
        lightPrimary.agent === 'opencode'
          ? 'opencode 指定 --model 时需传入已存在的 worktree 选择器'
          : undefined,
      enabled: true
    },
    {
      id: 'route-dev',
      taskKey: 'main-dev',
      label: '二档·主力工程开发',
      description: '常规前后端功能、接口与数据库改动、重构、修 Bug、补单测',
      agent: devPrimary.agent,
      model: devPrimary.model,
      effort: 'high',
      fallback: makeFallback(devPrimary.agent, devFallback, 'high'),
      notes: '跨文件复杂功能可按需提升至 xhigh；默认显式传 high 控制额度消耗',
      enabled: true
    },
    {
      id: 'route-core',
      taskKey: 'core-review',
      label: '三档·核心攻坚与终审',
      description: '底层架构、安全与并发难题、严密代码盲审、生产发布把关',
      agent: corePrimary.agent,
      model: corePrimary.model,
      effort: 'high',
      fallback: makeFallback(corePrimary.agent, coreFallback, 'high'),
      notes: '执行跨家族盲审（写代码与审代码尽量使用不同供应商家族）',
      enabled: true
    },
    {
      id: 'route-ui',
      taskKey: 'ui-design',
      label: '专项·创意 UI 与前端美学',
      description: '视觉体系、旗舰页面、交互细节与设计美学',
      agent: uiPrimary.agent,
      model: uiPrimary.model,
      effort: uiPrimary.effort || 'high',
      fallback:
        uiFallback.agent !== uiPrimary.agent
          ? makeFallback(uiPrimary.agent, uiFallback, 'high')
          : null,
      enabled: true
    },
    {
      id: 'route-visual-qa',
      taskKey: 'visual-qa',
      label: '专项·截图走查与界面挑刺',
      description: '实机截图验收、界面细节挑刺、浏览器走查',
      agent: visualCheckPrimary.agent,
      model: visualCheckPrimary.model,
      effort: 'medium',
      fallback: makeFallback(visualCheckPrimary.agent, visualCheckFallback, 'medium'),
      enabled: true
    }
  ]

  return {
    schemaVersion: 2,
    globalRoutes,
    botOverrides: {},
    autoMonitor: {
      enabled: true,
      routeStates: {},
      lastCheckedAt: null,
      lastCheckError: null
    },
    switchHistory: [],
    updatedAt: now
  }
}

function sanitizeQuotaTrigger(
  raw: unknown,
  primaryAgent: string,
  catalog: CatalogSnapshot
): FallbackQuotaTrigger {
  const def = defaultQuotaTriggerForAgent(primaryAgent, catalog.quotaWindows)
  if (!raw || typeof raw !== 'object') return def
  const obj = raw as Partial<FallbackQuotaTrigger>
  const threshold =
    typeof obj.thresholdPercent === 'number' && Number.isFinite(obj.thresholdPercent)
      ? Math.min(100, Math.max(1, Math.round(obj.thresholdPercent)))
      : def.thresholdPercent
  const restoreBelow =
    typeof obj.restoreBelowPercent === 'number' && Number.isFinite(obj.restoreBelowPercent)
      ? Math.min(threshold - 1, Math.max(0, Math.round(obj.restoreBelowPercent)))
      : Math.min(threshold - 1, def.restoreBelowPercent ?? 50)
  const displayMetric: QuotaDisplayMetric =
    obj.displayMetric === 'remaining' || obj.displayMetric === 'used' ? obj.displayMetric : 'used'

  return {
    enabled: obj.enabled !== false,
    provider: typeof obj.provider === 'string' && obj.provider.trim() ? obj.provider.trim() : def.provider,
    window: typeof obj.window === 'string' && obj.window.trim() ? obj.window.trim() : def.window,
    thresholdPercent: threshold,
    displayMetric,
    autoRestore: obj.autoRestore !== false,
    restoreBelowPercent: restoreBelow
  }
}

function sanitizeTimeHHMM(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim() : ''
  const m = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (!m) return fallback
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallback
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

function sanitizeScheduleTrigger(raw: unknown): FallbackScheduleTrigger | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Partial<FallbackScheduleTrigger>
  const days: ScheduleDaysPreset =
    obj.days === 'weekdays' || obj.days === 'weekends' || obj.days === 'all' ? obj.days : 'all'
  return {
    enabled: obj.enabled === true,
    days,
    startTime: sanitizeTimeHHMM(obj.startTime, '09:00'),
    endTime: sanitizeTimeHHMM(obj.endTime, '18:00')
  }
}

const VALID_ERROR_REASONS = new Set<FallbackErrorReason>([
  'rate_limit',
  'quota_exhausted',
  'api_error',
  'timeout'
])

function sanitizeErrorReasons(raw: unknown): FallbackErrorReason[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<FallbackErrorReason>()
  for (const item of raw) {
    if (typeof item === 'string' && VALID_ERROR_REASONS.has(item as FallbackErrorReason)) {
      seen.add(item as FallbackErrorReason)
    }
  }
  return Array.from(seen)
}

function sanitizeConditions(
  raw: unknown,
  primaryAgent: string,
  catalog: CatalogSnapshot
): FallbackRuleCondition[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const def = defaultQuotaTriggerForAgent(primaryAgent, catalog.quotaWindows)
  const out: FallbackRuleCondition[] = []
  for (let i = 0; i < raw.length && out.length < 8; i += 1) {
    const item = raw[i]
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const joiner: ConditionJoiner | undefined =
      out.length === 0 ? undefined : obj.joiner === 'and' ? 'and' : 'or'
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : createId('cond')

    if (obj.type === 'schedule') {
      const days: ScheduleDaysPreset =
        obj.days === 'weekdays' || obj.days === 'weekends' || obj.days === 'all' ? obj.days : 'all'
      out.push({
        id,
        joiner,
        type: 'schedule',
        days,
        startTime: sanitizeTimeHHMM(obj.startTime, '09:00'),
        endTime: sanitizeTimeHHMM(obj.endTime, '18:00')
      })
    } else if (obj.type === 'quota') {
      const threshold =
        typeof obj.thresholdPercent === 'number' && Number.isFinite(obj.thresholdPercent)
          ? Math.min(100, Math.max(1, Math.round(obj.thresholdPercent)))
          : def.thresholdPercent
      const metric: QuotaDisplayMetric = obj.metric === 'remaining' ? 'remaining' : 'used'
      out.push({
        id,
        joiner,
        type: 'quota',
        provider: typeof obj.provider === 'string' && obj.provider.trim() ? obj.provider.trim() : def.provider,
        window: typeof obj.window === 'string' && obj.window.trim() ? obj.window.trim() : def.window,
        metric,
        thresholdPercent: threshold
      })
    }
  }
  return out
}

export function sanitizeFallbackConfig(
  raw: unknown,
  primaryAgent: string,
  catalog: CatalogSnapshot
): FallbackConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Partial<FallbackConfig>
  const agent = typeof obj.agent === 'string' ? obj.agent.trim() : ''
  if (!agent) return null

  const mode: FallbackMode =
    obj.mode === 'force-fallback' || obj.mode === 'force-primary' || obj.mode === 'auto'
      ? obj.mode
      : 'auto'

  const conditions = sanitizeConditions(obj.conditions, primaryAgent, catalog)

  const extraQuotaTriggers = Array.isArray(obj.extraQuotaTriggers)
    ? obj.extraQuotaTriggers
        .filter((item) => item && typeof item === 'object')
        .slice(0, 6)
        .map((item) => sanitizeQuotaTrigger(item, primaryAgent, catalog))
    : undefined

  return {
    enabled: obj.enabled !== false,
    agent,
    model: typeof obj.model === 'string' ? obj.model.trim() : '',
    effort: typeof obj.effort === 'string' && obj.effort.trim() ? obj.effort.trim() : null,
    mode,
    conditions,
    quotaTrigger: sanitizeQuotaTrigger(obj.quotaTrigger, primaryAgent, catalog),
    extraQuotaTriggers: extraQuotaTriggers?.length ? extraQuotaTriggers : undefined,
    scheduleTrigger: sanitizeScheduleTrigger(obj.scheduleTrigger),
    errorReasons: sanitizeErrorReasons(obj.errorReasons),
    conditionText:
      typeof obj.conditionText === 'string' && obj.conditionText.trim()
        ? obj.conditionText.trim()
        : undefined
  }
}

function sanitizeRoute(raw: unknown, catalog: CatalogSnapshot): TaskRoute {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<TaskRoute>
  const agent = typeof r.agent === 'string' && r.agent.trim() ? r.agent.trim() : 'codex'
  return {
    id: typeof r.id === 'string' && r.id ? r.id : createId('route'),
    taskKey:
      typeof r.taskKey === 'string' && r.taskKey
        ? r.taskKey
        : normalizeTaskKey(r.label || 'task'),
    label: typeof r.label === 'string' && r.label ? r.label : r.taskKey || '未命名任务',
    description: typeof r.description === 'string' && r.description.trim() ? r.description.trim() : undefined,
    agent,
    model: typeof r.model === 'string' ? r.model.trim() : '',
    effort: typeof r.effort === 'string' && r.effort.trim() ? r.effort.trim() : null,
    fallback: sanitizeFallbackConfig(r.fallback, agent, catalog),
    notes: typeof r.notes === 'string' && r.notes.trim() ? r.notes.trim() : undefined,
    enabled: r.enabled !== false
  }
}

function sanitizeBotOverrides(
  raw: unknown,
  catalog: CatalogSnapshot
): Record<string, BotOverrideConfig> {
  if (!raw || typeof raw !== 'object') return {}
  const out: Record<string, BotOverrideConfig> = {}

  for (const [slug, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue
    const ov = val as Partial<BotOverrideConfig>
    const cleanOverrides: Record<string, TaskRouteOverride> = {}
    if (ov.overrides && typeof ov.overrides === 'object') {
      for (const [tk, item] of Object.entries(ov.overrides as Record<string, unknown>)) {
        if (!item || typeof item !== 'object') continue
        const tov = item as Partial<TaskRouteOverride>
        const agent = typeof tov.agent === 'string' && tov.agent.trim() ? tov.agent.trim() : 'codex'
        cleanOverrides[tk] = {
          agent,
          model: typeof tov.model === 'string' ? tov.model.trim() : '',
          effort: typeof tov.effort === 'string' && tov.effort.trim() ? tov.effort.trim() : null,
          fallback: sanitizeFallbackConfig(tov.fallback, agent, catalog),
          notes: typeof tov.notes === 'string' && tov.notes.trim() ? tov.notes.trim() : undefined,
          enabled: tov.enabled !== false
        }
      }
    }
    const cleanCustom = Array.isArray(ov.customRoutes)
      ? ov.customRoutes.map((c) => sanitizeRoute(c, catalog))
      : []

    out[slug] = {
      botSlug: typeof ov.botSlug === 'string' && ov.botSlug ? ov.botSlug : slug,
      botId: typeof ov.botId === 'string' ? ov.botId : null,
      botName: typeof ov.botName === 'string' ? ov.botName : slug,
      inheritGlobal: ov.inheritGlobal !== false,
      overrides: cleanOverrides,
      customRoutes: cleanCustom
    }
  }
  return out
}

/**
 * Automatically migrates legacy V1 (multi-preset) persisted state into V2 (single table with per-task fallbacks).
 */
function migrateV1ToV2(v1: Record<string, unknown>, catalog: CatalogSnapshot): PluginState {
  const presets = Array.isArray(v1.presets) ? (v1.presets as Array<Record<string, unknown>>) : []
  if (presets.length === 0) return buildDefaultState(catalog)

  const primaryPreset =
    presets.find((p) => p.id === 'preset-primary') ||
    presets.find((p) => p.id === v1.activePresetId) ||
    presets[0]
  const secondaryPreset = presets.find((p) => p.id !== primaryPreset.id) || null

  const secondaryByKey = new Map<string, Record<string, unknown>>()
  if (secondaryPreset && Array.isArray(secondaryPreset.globalRoutes)) {
    for (const r of secondaryPreset.globalRoutes as Array<Record<string, unknown>>) {
      if (typeof r.taskKey === 'string') secondaryByKey.set(r.taskKey, r)
    }
  }

  const rawGlobal = Array.isArray(primaryPreset.globalRoutes)
    ? (primaryPreset.globalRoutes as Array<Record<string, unknown>>)
    : []

  const globalRoutes: TaskRoute[] = rawGlobal.map((raw) => {
    const base = sanitizeRoute(raw, catalog)
    const sec = secondaryByKey.get(base.taskKey)
    if (
      sec &&
      typeof sec.agent === 'string' &&
      (sec.agent !== base.agent || sec.model !== base.model)
    ) {
      base.fallback = {
        enabled: true,
        agent: sec.agent,
        model: typeof sec.model === 'string' ? sec.model : '',
        effort: typeof sec.effort === 'string' ? sec.effort : null,
        mode: 'auto',
        quotaTrigger: defaultQuotaTriggerForAgent(base.agent, catalog.quotaWindows),
        conditionText: DEFAULT_FALLBACK_CONDITION_TEXT
      }
    }
    return base
  })

  const botOverrides = sanitizeBotOverrides(primaryPreset.botOverrides, catalog)
  const rawAuto = v1.autoSwitch && typeof v1.autoSwitch === 'object'
    ? (v1.autoSwitch as Record<string, unknown>)
    : null

  const botNotifiedAt =
    v1.botNotifiedAt && typeof v1.botNotifiedAt === 'object'
      ? Object.fromEntries(
          Object.entries(v1.botNotifiedAt as Record<string, unknown>).filter(
            (e): e is [string, number] => typeof e[0] === 'string' && typeof e[1] === 'number'
          )
        )
      : undefined

  return {
    schemaVersion: 2,
    globalRoutes: globalRoutes.length > 0 ? globalRoutes : buildDefaultState(catalog).globalRoutes,
    botOverrides,
    autoMonitor: {
      enabled: true,
      routeStates: {},
      lastCheckedAt: null,
      lastCheckError: null
    },
    switchHistory: [],
    botNotifiedAt,
    updatedAt: Date.now()
  }
}

export function sanitizeState(raw: unknown, catalog: CatalogSnapshot): PluginState {
  if (!raw || typeof raw !== 'object') {
    return buildDefaultState(catalog)
  }
  const obj = raw as Record<string, unknown>

  // Seamless migration from V1 multi-preset schema
  if (obj.schemaVersion === 1 || (!Array.isArray(obj.globalRoutes) && Array.isArray(obj.presets))) {
    return migrateV1ToV2(obj, catalog)
  }

  const globalRoutes = Array.isArray(obj.globalRoutes)
    ? obj.globalRoutes.map((r) => sanitizeRoute(r, catalog))
    : buildDefaultState(catalog).globalRoutes

  const rawMonitor =
    obj.autoMonitor && typeof obj.autoMonitor === 'object'
      ? (obj.autoMonitor as Record<string, unknown>)
      : {}

  const routeStates: Record<string, {
    activeSlot: RouteSlot
    source: RouteSwitchSource
    reason: string | null
    switchedAt: number | null
  }> = {}
  if (rawMonitor.routeStates && typeof rawMonitor.routeStates === 'object') {
    for (const [k, v] of Object.entries(rawMonitor.routeStates as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue
      const item = v as Record<string, unknown>
      if (item.activeSlot === 'primary' || item.activeSlot === 'fallback') {
        routeStates[k] = {
          activeSlot: item.activeSlot,
          source:
            item.source === 'auto' || item.source === 'manual' || item.source === 'default'
              ? item.source
              : 'auto',
          reason: typeof item.reason === 'string' ? item.reason : null,
          switchedAt: typeof item.switchedAt === 'number' ? item.switchedAt : null
        }
      }
    }
  }

  return {
    schemaVersion: 2,
    globalRoutes,
    botOverrides: sanitizeBotOverrides(obj.botOverrides, catalog),
    autoMonitor: {
      enabled: true,
      routeStates,
      lastCheckedAt: typeof rawMonitor.lastCheckedAt === 'number' ? rawMonitor.lastCheckedAt : null,
      lastCheckError:
        typeof rawMonitor.lastCheckError === 'string' ? rawMonitor.lastCheckError : null
    },
    switchHistory: Array.isArray(obj.switchHistory)
      ? (obj.switchHistory as PluginState['switchHistory']).slice(0, 40)
      : [],
    botNotifiedAt:
      obj.botNotifiedAt && typeof obj.botNotifiedAt === 'object'
        ? Object.fromEntries(
            Object.entries(obj.botNotifiedAt as Record<string, unknown>).filter(
              (entry): entry is [string, number] =>
                typeof entry[0] === 'string' && typeof entry[1] === 'number'
            )
          )
        : undefined,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now()
  }
}
