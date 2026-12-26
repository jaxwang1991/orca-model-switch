// Zero-dependency read-only MCP server core + standalone stdio .mjs script emitter.
// All MCP tools are strictly read-only so bots always receive the currently effective
// primary/fallback worker parameters plus explicit fallback instructions on errors/rate-limits,
// without ever mutating user configuration or touching ~/.orca/bots/* files.

import {
  countAllActiveFallbacks,
  ERROR_REASON_LABELS,
  formatConditionsExpression,
  resolveFallbackConditions
} from './auto-switch'
import { resolveBotRouting } from './routing'
import type { ResolvedBotRouting, ResolvedTaskRoute, RuntimeMirrorSnapshot } from './types'

export const MCP_SERVER_NAME = 'agent-model-switch'
export const MCP_SERVER_VERSION = '1.0.1'

export const MCP_TOOLS = [
  {
    name: 'get_worker_routing',
    description:
      'Query the currently active worker provider, model, and reasoning effort routing rules from Agent Model Switch. Returns the currently effective model (primary or switched fallback) plus fallback downgrade instructions for every task. Call this right before dispatching an Orca worker (`orca orchestration worker-start`).',
    inputSchema: {
      type: 'object',
      properties: {
        bot: {
          type: 'string',
          description:
            'Optional bot identifier: display name, directory slug (e.g. architect-bot), bot UUID, or bot workspace path.'
        },
        task: {
          type: 'string',
          description:
            'Optional task type key or short description (e.g. light-routine, main-dev, ui-design, 主力工程开发).'
        }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_routing_status',
    description:
      'Inspect overall Agent Model Switch status, including whether automatic quota-threshold fallback is enabled and which tasks are currently running on their fallback model.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'list_configured_bots',
    description:
      'List active Orca bots and show whether each bot inherits global routes or defines custom overrides/tasks.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  }
] as const

function describeFallbackCondition(route: ResolvedTaskRoute): string {
  const fb = route.fallback
  if (!fb) return ''
  const parts: string[] = []
  const conds = resolveFallbackConditions(fb as any)
  if (conds.length > 0) {
    parts.push(`${formatConditionsExpression(conds)} 时自动切换（不满足时自动切回首选）`)
  }
  if (Array.isArray(fb.errorReasons) && fb.errorReasons.length > 0) {
    const labels = fb.errorReasons.map((k) => ERROR_REASON_LABELS[k] || k)
    parts.push(`异常兜底：${labels.join(' / ')}`)
  }
  if (fb.conditionText) {
    parts.push(fb.conditionText)
  }
  if (parts.length === 0) {
    parts.push('首选报错、限流或不可用时降级使用')
  }
  return parts.join('；')
}

export function formatRoutingSummaryText(resolved: ResolvedBotRouting): string {
  const lines: string[] = []
  lines.push(
    `额度自动切备选：${resolved.autoMonitorEnabled ? '已开启' : '已暂停'}（当前视角有 ${resolved.activeFallbackCount} 项任务处于备选模型）`
  )
  if (resolved.bot.requested) {
    if (resolved.bot.matched) {
      lines.push(
        `目标 Bot：${resolved.bot.name || resolved.bot.slug}（slug: ${resolved.bot.slug}，继承通用分工：${resolved.bot.inheritGlobal ? '是' : '否'}）`
      )
    } else {
      lines.push(`目标 Bot：未匹配到「${resolved.bot.requested}」，已回退为全部通用分工`)
    }
  } else {
    lines.push('目标视角：全部通用分工')
  }

  if (resolved.matchedRoute) {
    const r = resolved.matchedRoute
    const slotTag =
      r.activeSlot === 'fallback'
        ? `备选模型（${r.activeReason || '已切至备选'}）`
        : '首选模型'
    lines.push('')
    lines.push(`>>> 推荐匹配任务：${r.label} (${r.taskKey})`)
    lines.push(`>>> 当前生效槽位：${slotTag}`)
    lines.push(`>>> 直接可用参数：${r.cliArgs}`)
    if (r.activeSlot === 'primary' && r.fallback) {
      lines.push(`>>> 备选兜底参数：${r.fallback.cliArgs}`)
      lines.push(`>>> 何时改用备选：${describeFallbackCondition(r)}`)
    } else if (r.activeSlot === 'fallback') {
      lines.push(`>>> 原首选参数：${r.primary.cliArgs}`)
    }
    if (r.notes) {
      lines.push(`>>> 任务备注：${r.notes}`)
    }
    if (resolved.matchReason) {
      lines.push(`>>> 匹配说明：${resolved.matchReason}`)
    }
  } else if (resolved.matchReason) {
    lines.push(`匹配说明：${resolved.matchReason}`)
  }

  lines.push('')
  lines.push('完整有效任务分工表：')
  if (resolved.routes.length === 0) {
    lines.push('（当前没有启用的任务分工）')
  } else {
    for (const r of resolved.routes) {
      const tag = r.source === 'override' ? 'Bot定制' : r.source === 'bot-custom' ? 'Bot专属' : '通用'
      const slot = r.activeSlot === 'fallback' ? ' · 当前已切备选' : ''
      const desc = r.description ? ` — ${r.description}` : ''
      const note = r.notes ? ` | 备注: ${r.notes}` : ''
      lines.push(`- [${tag}${slot}] ${r.label} (${r.taskKey})${desc}`)
      lines.push(`  当前生效参数: ${r.cliArgs}${note}`)
      if (r.activeSlot === 'primary' && r.fallback) {
        lines.push(`  备选兜底: ${r.fallback.cliArgs}（条件：${describeFallbackCondition(r)}）`)
      } else if (r.activeSlot === 'fallback') {
        lines.push(`  切换原因: ${r.activeReason || '已切至备选'}（原首选：${r.primary.cliArgs}）`)
      }
    }
  }

  lines.push('')
  lines.push(
    '通用执行约束：每次派遣新 worker 必须显式传入 --agent、--model 与 --effort（若模型支持）；若首选调用发生限流、额度不足或报错，直接改用该任务对应的备选兜底参数。'
  )

  return lines.join('\n')
}

export type JsonRpcRequest = {
  jsonrpc?: string
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export type JsonRpcResponse = {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

/**
 * Pure JSON-RPC dispatcher used in unit tests and mirrored identically in the standalone `.mjs` server.
 */
export function handleMcpJsonRpc(
  request: JsonRpcRequest,
  snapshot: RuntimeMirrorSnapshot | null
): JsonRpcResponse | null {
  if (!request || typeof request !== 'object' || typeof request.method !== 'string' || !request.method) {
    return null
  }
  const hasId = Object.prototype.hasOwnProperty.call(request, 'id') && request.id !== undefined
  if (!hasId || request.method.startsWith('notifications/')) {
    return null
  }
  const id = request.id ?? null

  if (request.method === 'ping' || request.method === 'logging/setLevel') {
    return { jsonrpc: '2.0', id, result: {} }
  }

  if (request.method === 'resources/list') {
    return { jsonrpc: '2.0', id, result: { resources: [] } }
  }

  if (request.method === 'resources/templates/list') {
    return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } }
  }

  if (request.method === 'prompts/list') {
    return { jsonrpc: '2.0', id, result: { prompts: [] } }
  }

  if (request.method === 'initialize') {
    const clientVersion =
      typeof request.params?.protocolVersion === 'string' && request.params.protocolVersion
        ? request.params.protocolVersion
        : '2024-11-05'
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: clientVersion,
        capabilities: {
          tools: { listChanged: false }
        },
        serverInfo: {
          name: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION
        },
        instructions:
          'Call get_worker_routing before dispatching any Orca worker (`orca orchestration worker-start`) to fetch the user’s currently active model parameters and fallback downgrade instructions.'
      }
    }
  }

  if (request.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: MCP_TOOLS }
    }
  }

  if (request.method === 'tools/call') {
    const toolName = typeof request.params?.name === 'string' ? request.params.name : ''
    const args =
      request.params?.arguments && typeof request.params.arguments === 'object'
        ? (request.params.arguments as Record<string, unknown>)
        : {}

    if (!snapshot) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Agent Model Switch 尚未完成初始化：请先在 Orca 中启用并打开 Agent Model Switch 插件一次，以生成路由状态文件。'
            }
          ]
        }
      }
    }

    if (toolName === 'get_worker_routing') {
      const bot = typeof args.bot === 'string' ? args.bot : null
      const task = typeof args.task === 'string' ? args.task : null
      const resolved = resolveBotRouting(snapshot.state, snapshot.catalog, { bot, task })
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: formatRoutingSummaryText(resolved) }],
          structuredContent: resolved
        }
      }
    }

    if (toolName === 'get_routing_status' || toolName === 'list_routing_presets') {
      const globalResolved = resolveBotRouting(snapshot.state, snapshot.catalog)
      const totalActiveFallbacks = countAllActiveFallbacks(snapshot.state)
      const activeFallbackTasks = globalResolved.routes
        .filter((r) => r.activeSlot === 'fallback')
        .map((r) => ({
          taskKey: r.taskKey,
          label: r.label,
          cliArgs: r.cliArgs,
          reason: r.activeReason
        }))

      const data = {
        autoMonitorEnabled: snapshot.state.autoMonitor.enabled,
        globalRouteCount: snapshot.state.globalRoutes.length,
        totalActiveFallbacks,
        activeFallbackTasks,
        lastCheckedAt: snapshot.state.autoMonitor.lastCheckedAt,
        updatedAt: snapshot.state.updatedAt
      }
      const lines = [
        `自动监控额度切备选：${data.autoMonitorEnabled ? '已开启' : '已暂停'}`,
        `全局任务数：${data.globalRouteCount}，当前处于备选状态的任务总数：${data.totalActiveFallbacks}`
      ]
      for (const t of activeFallbackTasks) {
        lines.push(`- [已切备选] ${t.label} → ${t.cliArgs}（${t.reason || '已切换'}）`)
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: lines.join('\n') }],
          structuredContent: data
        }
      }
    }

    if (toolName === 'list_configured_bots') {
      const activeBots = snapshot.catalog.bots.filter(
        (b) => b.reachable !== false && b.paused !== true
      )
      const bots = activeBots.map((b) => {
        const ov = snapshot.state.botOverrides[b.slug]
        const resolved = resolveBotRouting(snapshot.state, snapshot.catalog, { bot: b.slug })
        return {
          slug: b.slug,
          id: b.id,
          name: b.name,
          botAgent: b.agent,
          inheritGlobal: ov ? ov.inheritGlobal !== false : true,
          overrideCount: ov ? Object.keys(ov.overrides).length : 0,
          customRouteCount: ov ? ov.customRoutes.length : 0,
          activeFallbackCount: resolved.activeFallbackCount
        }
      })
      const lines = [
        `在线 Bot 列表（共 ${bots.length} 个）：`,
        ...bots.map(
          (b) =>
            `- ${b.name} (${b.slug}) | 继承通用:${b.inheritGlobal ? '是' : '否'} | 定制:${b.overrideCount} | 专属:${b.customRouteCount} | 当前备选:${b.activeFallbackCount}`
        )
      ]
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: lines.join('\n') }],
          structuredContent: { bots }
        }
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32602, message: `Unknown tool: ${toolName}` }
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${request.method}` }
  }
}

/**
 * Generates the self-contained zero-dependency Node ESM MCP server script written to
 * `~/.orca/agent-model-switch/mcp-server.mjs`.
 */
export function buildStandaloneMcpServerScript(): string {
  const toolsJson = JSON.stringify(MCP_TOOLS, null, 2)
  return `#!/usr/bin/env node
// Auto-generated by Agent Model Switch (Orca Plugin v${MCP_SERVER_VERSION}).
// Strictly read-only stdio MCP server: reads ~/.orca/agent-model-switch/runtime-state.json on every call.
// NEVER writes to ~/.orca/bots/* or mutates user configuration.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SERVER_NAME = ${JSON.stringify(MCP_SERVER_NAME)}
const SERVER_VERSION = ${JSON.stringify(MCP_SERVER_VERSION)}
const DATA_DIR = process.env.AMS_DATA_DIR || path.join(os.homedir(), '.orca', 'agent-model-switch')
const STATE_PATH = path.join(DATA_DIR, 'runtime-state.json')
const TOOLS = ${toolsJson}

const PROVIDER_DISPLAY = {
  codex: 'Codex',
  'opencode-go': 'OpenCode Go',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
  claude: 'Claude',
  cursor: 'Cursor',
  copilot: 'Copilot'
}

const WINDOW_DISPLAY = {
  session: '5小时窗口',
  weekly: '周窗口',
  monthly: '月窗口',
  'gemini-5h': 'Gemini 5小时',
  'gemini-weekly': 'Gemini 周窗口',
  '3p-5h': 'Claude/GPT 5小时',
  '3p-weekly': 'Claude/GPT 周窗口'
}

function formatQuotaLabel(provider, win) {
  return (PROVIDER_DISPLAY[provider] || provider) + ' · ' + (WINDOW_DISPLAY[win] || win)
}

function shellQuote(value) {
  if (/^[A-Za-z0-9_./:@+-]+$/.test(value)) return value
  return "'" + String(value).replace(/'/g, "'\\\\''") + "'"
}

function formatCliArgs(route) {
  const parts = []
  if (route.agent) parts.push('--agent ' + shellQuote(route.agent))
  if (route.model) parts.push('--model ' + shellQuote(route.model))
  if (route.model && route.effort && String(route.effort).trim()) {
    parts.push('--effort ' + shellQuote(String(route.effort).trim()))
  }
  return parts.join(' ')
}

function normalizeTaskKey(input) {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[\\s_]+/g, '-')
    .replace(/[^a-z0-9\\u4e00-\\u9fa5-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function matchBot(bots, overrides, query) {
  const q = String(query || '').trim()
  if (!q) return null
  const qLower = q.toLowerCase()
  const pathMatch = q.match(/\\/\\.orca\\/bots\\/([^/]+)/)
  const slugFromPath = pathMatch ? pathMatch[1].toLowerCase() : null

  for (const bot of bots || []) {
    if (
      String(bot.slug || '').toLowerCase() === qLower ||
      (slugFromPath && String(bot.slug || '').toLowerCase() === slugFromPath) ||
      (bot.id && String(bot.id).toLowerCase() === qLower) ||
      String(bot.name || '').toLowerCase() === qLower
    ) {
      return { slug: bot.slug, id: bot.id || null, name: bot.name || bot.slug }
    }
  }
  for (const ov of Object.values(overrides || {})) {
    if (
      String(ov.botSlug || '').toLowerCase() === qLower ||
      (slugFromPath && String(ov.botSlug || '').toLowerCase() === slugFromPath) ||
      (ov.botId && String(ov.botId).toLowerCase() === qLower) ||
      (ov.botName && String(ov.botName).toLowerCase() === qLower)
    ) {
      return { slug: ov.botSlug, id: ov.botId || null, name: ov.botName || ov.botSlug }
    }
  }
  for (const bot of bots || []) {
    const n = String(bot.name || '').toLowerCase()
    if (n && (n.includes(qLower) || qLower.includes(n))) {
      return { slug: bot.slug, id: bot.id || null, name: bot.name || bot.slug }
    }
  }
  return null
}

function resolveSlot(raw, scopeKey, state) {
  const fb = raw.fallback
  const hasFb = Boolean(fb && fb.enabled && fb.agent)
  if (!hasFb) {
    return { activeSlot: 'primary', activeSource: 'default', activeReason: null, agent: raw.agent, model: raw.model, effort: raw.effort ?? null }
  }
  if (fb.mode === 'force-fallback') {
    return { activeSlot: 'fallback', activeSource: 'manual', activeReason: '已手动切换至备选模型', agent: fb.agent, model: fb.model, effort: fb.effort ?? null }
  }
  if (fb.mode === 'force-primary') {
    return { activeSlot: 'primary', activeSource: 'manual', activeReason: '已手动锁定首选模型', agent: raw.agent, model: raw.model, effort: raw.effort ?? null }
  }
  const rt = state.autoMonitor?.routeStates?.[scopeKey]
  if (state.autoMonitor?.enabled && rt?.activeSlot === 'fallback') {
    return { activeSlot: 'fallback', activeSource: 'auto', activeReason: rt.reason || '额度达到阈值，已自动切至备选模型', agent: fb.agent, model: fb.model, effort: fb.effort ?? null }
  }
  return { activeSlot: 'primary', activeSource: 'default', activeReason: null, agent: raw.agent, model: raw.model, effort: raw.effort ?? null }
}

function toResolved(raw, state) {
  const eff = resolveSlot(raw, raw.scopeKey, state)
  const primary = { agent: raw.agent, model: raw.model, effort: raw.effort ?? null, cliArgs: formatCliArgs(raw) }
  const fb = raw.fallback
  const fallback = fb && fb.enabled && fb.agent
    ? {
        agent: fb.agent,
        model: fb.model,
        effort: fb.effort ?? null,
        cliArgs: formatCliArgs(fb),
        mode: fb.mode || 'auto',
        conditions: Array.isArray(fb.conditions) ? fb.conditions : undefined,
        quotaTrigger: fb.quotaTrigger || null,
        extraQuotaTriggers: Array.isArray(fb.extraQuotaTriggers) ? fb.extraQuotaTriggers : undefined,
        scheduleTrigger: fb.scheduleTrigger || null,
        errorReasons: Array.isArray(fb.errorReasons) ? fb.errorReasons : undefined,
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
    cliArgs: formatCliArgs(eff),
    activeSlot: eff.activeSlot,
    activeSource: eff.activeSource,
    activeReason: eff.activeReason,
    primary,
    fallback
  }
}

function scoreTask(route, query) {
  const q = String(query || '').trim().toLowerCase()
  const qNorm = normalizeTaskKey(query)
  const keyLower = String(route.taskKey || '').toLowerCase()
  const labelLower = String(route.label || '').toLowerCase()
  const descLower = String(route.description || '').toLowerCase()
  if (keyLower === q || keyLower === qNorm) return { score: 100, reason: '精确匹配任务标识 "' + route.taskKey + '"' }
  if (labelLower === q) return { score: 95, reason: '精确匹配任务名称 "' + route.label + '"' }
  if (keyLower.includes(qNorm) || qNorm.includes(keyLower)) return { score: 75, reason: '任务标识包含关键词 "' + query.trim() + '"' }
  if (labelLower.includes(q) || q.includes(labelLower)) return { score: 70, reason: '任务名称匹配 "' + route.label + '"' }
  if (descLower && descLower.includes(q)) return { score: 55, reason: '适用场景描述包含 "' + query.trim() + '"' }
  const tokens = q.split(/[\\s,，、/|_-]+/).map((t) => t.trim()).filter((t) => t.length >= 2)
  if (tokens.length > 0) {
    let hits = 0
    for (const token of tokens) {
      if (keyLower.includes(token) || labelLower.includes(token) || descLower.includes(token)) hits += 1
    }
    if (hits > 0) return { score: Math.min(50, 20 + hits * 15), reason: '命中 ' + hits + '/' + tokens.length + ' 个任务关键词' }
  }
  return { score: 0, reason: '' }
}

function resolveRouting(state, catalog, query) {
  const requestedBot = query?.bot ? String(query.bot).trim() : null
  const matchedBot = requestedBot ? matchBot(catalog?.bots || [], state.botOverrides || {}, requestedBot) : null
  const botOv = matchedBot ? state.botOverrides?.[matchedBot.slug] : undefined
  const inheritGlobal = botOv ? botOv.inheritGlobal !== false : true

  const routes = []
  if (inheritGlobal) {
    for (const g of state.globalRoutes || []) {
      const ov = botOv?.overrides?.[g.taskKey]
      const enabled = ov?.enabled !== undefined ? ov.enabled : g.enabled
      if (enabled === false) continue
      const scopeKey = ov && botOv ? 'bot::' + botOv.botSlug + '::override::' + g.taskKey : 'global::' + g.taskKey
      routes.push(
        toResolved(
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
  for (const c of botOv?.customRoutes || []) {
    if (c.enabled === false) continue
    routes.push(
      toResolved(
        {
          id: c.id,
          scopeKey: 'bot::' + botOv.botSlug + '::custom::' + c.id,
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

  let matchedRoute = null
  let matchReason = null
  const requestedTask = query?.task ? String(query.task).trim() : null
  if (requestedTask && routes.length > 0) {
    let bestScore = 0
    for (const r of routes) {
      const m = scoreTask(r, requestedTask)
      if (m.score > bestScore) {
        bestScore = m.score
        matchedRoute = r
        matchReason = m.reason
      }
    }
    if (!matchedRoute) {
      matchReason = '未在当前路由中直接匹配到 "' + requestedTask + '"，请从完整路由表中选择最贴近的任务项。'
    }
  }

  return {
    bot: {
      requested: requestedBot,
      matched: Boolean(matchedBot),
      slug: matchedBot?.slug ?? null,
      id: matchedBot?.id ?? null,
      name: matchedBot?.name ?? null,
      inheritGlobal
    },
    autoMonitorEnabled: state.autoMonitor?.enabled === true,
    activeFallbackCount: routes.filter((r) => r.activeSlot === 'fallback').length,
    routes,
    matchedRoute,
    matchReason,
    updatedAt: state.updatedAt
  }
}

const ERROR_REASON_LABELS = {
  rate_limit: '触发限流 (429 / Rate Limit)',
  quota_exhausted: '提示额度不足或余额耗尽',
  api_error: '接口报错或服务不可用',
  timeout: '响应超时或长时间无输出'
}

function resolveConditionsList(fb) {
  if (Array.isArray(fb.conditions)) return fb.conditions
  const out = []
  let idx = 0
  const qList = []
  if (fb.quotaTrigger?.enabled) qList.push(fb.quotaTrigger)
  if (Array.isArray(fb.extraQuotaTriggers)) {
    for (const q of fb.extraQuotaTriggers) {
      if (q?.enabled) qList.push(q)
    }
  }
  for (const qt of qList) {
    out.push({
      joiner: idx === 0 ? undefined : 'or',
      type: 'quota',
      provider: qt.provider,
      window: qt.window,
      metric: qt.displayMetric === 'remaining' ? 'remaining' : 'used',
      thresholdPercent: qt.thresholdPercent
    })
    idx += 1
  }
  if (fb.scheduleTrigger?.enabled) {
    out.push({
      joiner: idx === 0 ? undefined : 'or',
      type: 'schedule',
      days: fb.scheduleTrigger.days,
      startTime: fb.scheduleTrigger.startTime,
      endTime: fb.scheduleTrigger.endTime
    })
  }
  return out
}

function describeFallbackCondition(route) {
  const fb = route.fallback
  if (!fb) return ''
  const parts = []
  const conds = resolveConditionsList(fb)
  if (conds.length > 0) {
    const expr = conds
      .map((c, idx) => {
        let text = ''
        if (c.type === 'schedule') {
          const dayLabel = c.days === 'weekdays' ? '工作日' : c.days === 'weekends' ? '周末' : '每天'
          text = '处于 ' + dayLabel + ' ' + c.startTime + '-' + c.endTime
        } else {
          const label = formatQuotaLabel(c.provider, c.window)
          const rem = Math.max(0, 100 - c.thresholdPercent)
          text = c.metric === 'remaining' ? label + ' 剩余 ≤ ' + rem + '%' : label + ' 已用 ≥ ' + c.thresholdPercent + '%'
        }
        return idx === 0 ? '当 ' + text : (c.joiner === 'and' ? ' 且 ' : ' 或 ') + text
      })
      .join('')
    parts.push(expr + ' 时自动切换（不满足时自动切回首选）')
  }
  if (Array.isArray(fb.errorReasons) && fb.errorReasons.length > 0) {
    parts.push('异常兜底：' + fb.errorReasons.map((k) => ERROR_REASON_LABELS[k] || k).join(' / '))
  }
  if (fb.conditionText) parts.push(fb.conditionText)
  if (parts.length === 0) parts.push('首选报错、限流或不可用时降级使用')
  return parts.join('；')
}

function formatSummary(resolved) {
  const lines = []
  lines.push('额度自动切备选：' + (resolved.autoMonitorEnabled ? '已开启' : '已暂停') + '（当前视角有 ' + resolved.activeFallbackCount + ' 项任务处于备选模型）')
  if (resolved.bot.requested) {
    if (resolved.bot.matched) {
      lines.push('目标 Bot：' + (resolved.bot.name || resolved.bot.slug) + '（slug: ' + resolved.bot.slug + '，继承通用分工：' + (resolved.bot.inheritGlobal ? '是' : '否') + '）')
    } else {
      lines.push('目标 Bot：未匹配到「' + resolved.bot.requested + '」，已回退为全部通用分工')
    }
  } else {
    lines.push('目标视角：全部通用分工')
  }
  if (resolved.matchedRoute) {
    const r = resolved.matchedRoute
    const slotTag = r.activeSlot === 'fallback' ? '备选模型（' + (r.activeReason || '已切至备选') + '）' : '首选模型'
    lines.push('')
    lines.push('>>> 推荐匹配任务：' + r.label + ' (' + r.taskKey + ')')
    lines.push('>>> 当前生效槽位：' + slotTag)
    lines.push('>>> 直接可用参数：' + r.cliArgs)
    if (r.activeSlot === 'primary' && r.fallback) {
      lines.push('>>> 备选兜底参数：' + r.fallback.cliArgs)
      lines.push('>>> 何时改用备选：' + describeFallbackCondition(r))
    } else if (r.activeSlot === 'fallback') {
      lines.push('>>> 原首选参数：' + r.primary.cliArgs)
    }
    if (r.notes) lines.push('>>> 任务备注：' + r.notes)
    if (resolved.matchReason) lines.push('>>> 匹配说明：' + resolved.matchReason)
  } else if (resolved.matchReason) {
    lines.push('匹配说明：' + resolved.matchReason)
  }
  lines.push('')
  lines.push('完整有效任务分工表：')
  if (resolved.routes.length === 0) {
    lines.push('（当前没有启用的任务分工）')
  } else {
    for (const r of resolved.routes) {
      const tag = r.source === 'override' ? 'Bot定制' : r.source === 'bot-custom' ? 'Bot专属' : '通用'
      const slot = r.activeSlot === 'fallback' ? ' · 当前已切备选' : ''
      const desc = r.description ? ' — ' + r.description : ''
      const note = r.notes ? ' | 备注: ' + r.notes : ''
      lines.push('- [' + tag + slot + '] ' + r.label + ' (' + r.taskKey + ')' + desc)
      lines.push('  当前生效参数: ' + r.cliArgs + note)
      if (r.activeSlot === 'primary' && r.fallback) {
        lines.push('  备选兜底: ' + r.fallback.cliArgs + '（条件：' + describeFallbackCondition(r) + '）')
      } else if (r.activeSlot === 'fallback') {
        lines.push('  切换原因: ' + (r.activeReason || '已切至备选') + '（原首选：' + r.primary.cliArgs + '）')
      }
    }
  }
  lines.push('')
  lines.push('通用执行约束：每次派遣新 worker 必须显式传入 --agent、--model 与 --effort（若模型支持）；若首选调用发生限流、额度不足或报错，直接改用该任务对应的备选兜底参数。')
  return lines.join('\\n')
}

function readSnapshot() {
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && parsed.state && parsed.catalog) return parsed
    return null
  } catch {
    return null
  }
}

function handleRequest(req) {
  if (!req || typeof req !== 'object' || typeof req.method !== 'string' || !req.method) return null
  const hasId = Object.prototype.hasOwnProperty.call(req, 'id') && req.id !== undefined
  if (!hasId || req.method.startsWith('notifications/')) return null
  const id = req.id ?? null
  if (req.method === 'ping' || req.method === 'logging/setLevel') return { jsonrpc: '2.0', id, result: {} }
  if (req.method === 'resources/list') return { jsonrpc: '2.0', id, result: { resources: [] } }
  if (req.method === 'resources/templates/list') return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } }
  if (req.method === 'prompts/list') return { jsonrpc: '2.0', id, result: { prompts: [] } }
  if (req.method === 'initialize') {
    const v = typeof req.params?.protocolVersion === 'string' && req.params.protocolVersion ? req.params.protocolVersion : '2024-11-05'
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: v,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: 'Call get_worker_routing before dispatching any Orca worker (\`orca orchestration worker-start\`) to fetch the user’s currently active model parameters and fallback downgrade instructions.'
      }
    }
  }
  if (req.method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } }
  if (req.method === 'tools/call') {
    const name = typeof req.params?.name === 'string' ? req.params.name : ''
    const args = req.params?.arguments && typeof req.params.arguments === 'object' ? req.params.arguments : {}
    const snapshot = readSnapshot()
    if (!snapshot) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: 'Agent Model Switch 尚未初始化：请在 Orca 中打开一次 Agent Model Switch 插件。' }]
        }
      }
    }
    if (name === 'get_worker_routing') {
      const resolved = resolveRouting(snapshot.state, snapshot.catalog, { bot: args.bot ?? null, task: args.task ?? null })
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: formatSummary(resolved) }], structuredContent: resolved } }
    }
    if (name === 'get_routing_status' || name === 'list_routing_presets') {
      const g = resolveRouting(snapshot.state, snapshot.catalog, {})
      const activeFallbackTasks = g.routes.filter((r) => r.activeSlot === 'fallback').map((r) => ({ taskKey: r.taskKey, label: r.label, cliArgs: r.cliArgs, reason: r.activeReason }))
      const data = {
        autoMonitorEnabled: snapshot.state.autoMonitor?.enabled === true,
        globalRouteCount: (snapshot.state.globalRoutes || []).length,
        activeFallbackTasks,
        lastCheckedAt: snapshot.state.autoMonitor?.lastCheckedAt ?? null,
        updatedAt: snapshot.state.updatedAt
      }
      const lines = ['自动监控额度切备选：' + (data.autoMonitorEnabled ? '已开启' : '已暂停'), '全局任务数：' + data.globalRouteCount + '，当前已切备选：' + activeFallbackTasks.length]
      for (const t of activeFallbackTasks) lines.push('- [已切备选] ' + t.label + ' → ' + t.cliArgs)
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: lines.join('\\n') }], structuredContent: data } }
    }
    if (name === 'list_configured_bots') {
      const activeBots = (snapshot.catalog.bots || []).filter((b) => b.reachable !== false && b.paused !== true)
      const bots = activeBots.map((b) => {
        const ov = snapshot.state.botOverrides?.[b.slug]
        const resolved = resolveRouting(snapshot.state, snapshot.catalog, { bot: b.slug })
        return {
          slug: b.slug,
          id: b.id,
          name: b.name,
          botAgent: b.agent,
          inheritGlobal: ov ? ov.inheritGlobal !== false : true,
          overrideCount: ov ? Object.keys(ov.overrides || {}).length : 0,
          customRouteCount: ov ? (ov.customRoutes || []).length : 0,
          activeFallbackCount: resolved.activeFallbackCount
        }
      })
      const lines = ['在线 Bot 列表（共 ' + bots.length + ' 个）：', ...bots.map((b) => '- ' + b.name + ' (' + b.slug + ') | 继承通用:' + (b.inheritGlobal ? '是' : '否') + ' | 定制:' + b.overrideCount + ' | 专属:' + b.customRouteCount + ' | 当前备选:' + b.activeFallbackCount)]
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: lines.join('\\n') }], structuredContent: { bots } } }
    }
    return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool: ' + name } }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + req.method } }
}

// Dual framing support: Content-Length LSP framing and newline-delimited JSON-RPC.
let buffer = Buffer.alloc(0)
let responseMode = 'ndjson'

function writeMessage(msg) {
  const json = JSON.stringify(msg)
  if (responseMode === 'content-length') {
    const body = Buffer.from(json, 'utf8')
    process.stdout.write('Content-Length: ' + body.length + '\\r\\n\\r\\n')
    process.stdout.write(body)
  } else {
    process.stdout.write(json + '\\n')
  }
}

function dispatchRawJson(text) {
  let req
  try {
    req = JSON.parse(text)
  } catch {
    return
  }
  if (!req || typeof req !== 'object') return
  try {
    const res = handleRequest(req)
    if (res !== null) writeMessage(res)
  } catch (err) {
    if (Object.prototype.hasOwnProperty.call(req, 'id') && req.id !== undefined) {
      writeMessage({
        jsonrpc: '2.0',
        id: req.id ?? null,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) }
      })
    }
  }
}

function drainBuffer() {
  while (buffer.length > 0) {
    let idx = 0
    while (idx < buffer.length && (buffer[idx] === 0x20 || buffer[idx] === 0x09 || buffer[idx] === 0x0d || buffer[idx] === 0x0a)) {
      idx += 1
    }
    if (idx > 0) buffer = buffer.subarray(idx)
    if (buffer.length === 0) break

    if (buffer[0] === 0x7b) {
      const nl = buffer.indexOf(0x0a)
      if (nl === -1) break
      const line = buffer.subarray(0, nl).toString('utf8').trim()
      buffer = buffer.subarray(nl + 1)
      responseMode = 'ndjson'
      if (line) dispatchRawJson(line)
      continue
    }

    const headerEnd = buffer.indexOf('\\r\\n\\r\\n')
    if (headerEnd === -1) break
    const headerStr = buffer.subarray(0, headerEnd).toString('ascii')
    const m = headerStr.match(/Content-Length:\\s*(\\d+)/i)
    if (!m) {
      buffer = buffer.subarray(headerEnd + 4)
      continue
    }
    const len = Number(m[1])
    const total = headerEnd + 4 + len
    if (buffer.length < total) break
    const body = buffer.subarray(headerEnd + 4, total).toString('utf8')
    buffer = buffer.subarray(total)
    responseMode = 'content-length'
    dispatchRawJson(body)
  }
}

process.stdout.on('error', () => {})

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)])
  drainBuffer()
})

process.stdin.resume()
`
}
