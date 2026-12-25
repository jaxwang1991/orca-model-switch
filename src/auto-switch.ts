// Pure quota-parsing and per-task fallback evaluation engine.
// Parses Orca's `account list --json` rateLimits and evaluates each route's own fallback trigger
// independently, with hysteresis auto-restore and strict respect for manual modes.

import type {
  FallbackConfig,
  FallbackErrorReason,
  FallbackQuotaTrigger,
  FallbackRuleCondition,
  FallbackScheduleTrigger,
  PluginState,
  QuotaReading,
  QuotaWindowDescriptor,
  RouteFallbackRuntime,
  SwitchHistoryEntry
} from './types'

export const DEFAULT_QUOTA_WINDOWS: QuotaWindowDescriptor[] = [
  { provider: 'codex', window: 'session', label: 'Codex · 5小时窗口' },
  { provider: 'codex', window: 'weekly', label: 'Codex · 周窗口' },
  { provider: 'opencode-go', window: 'session', label: 'OpenCode Go · 5小时窗口' },
  { provider: 'opencode-go', window: 'weekly', label: 'OpenCode Go · 周窗口' },
  { provider: 'opencode-go', window: 'monthly', label: 'OpenCode Go · 月窗口' },
  { provider: 'antigravity', window: 'gemini-5h', label: 'Antigravity · Gemini 5小时' },
  { provider: 'antigravity', window: 'gemini-weekly', label: 'Antigravity · Gemini 周窗口' },
  { provider: 'antigravity', window: '3p-5h', label: 'Antigravity · Claude/GPT 5小时' },
  { provider: 'antigravity', window: '3p-weekly', label: 'Antigravity · Claude/GPT 周窗口' },
  { provider: 'claude', window: 'session', label: 'Claude · 5小时窗口' },
  { provider: 'claude', window: 'weekly', label: 'Claude · 周窗口' }
]

const PROVIDER_DISPLAY: Record<string, string> = {
  codex: 'Codex',
  'opencode-go': 'OpenCode Go',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
  claude: 'Claude',
  cursor: 'Cursor',
  copilot: 'Copilot'
}

const WINDOW_DISPLAY: Record<string, string> = {
  session: '5小时窗口',
  weekly: '周窗口',
  monthly: '月窗口',
  'gemini-5h': 'Gemini 5小时',
  'gemini-weekly': 'Gemini 周窗口',
  '3p-5h': 'Claude/GPT 5小时',
  '3p-weekly': 'Claude/GPT 周窗口'
}

export function formatQuotaLabel(provider: string, window: string): string {
  const p = PROVIDER_DISPLAY[provider] || provider
  const w = WINDOW_DISPLAY[window] || window
  return `${p} · ${w}`
}

/**
 * Returns a sensible default quota trigger matching the route's primary provider
 * (e.g., Codex -> Codex 5h >= 95%, OpenCode -> OpenCode Go 5h >= 95%, Antigravity -> Gemini 5h >= 95%).
 */
export function defaultQuotaTriggerForAgent(
  agentId: string,
  quotaWindows: QuotaWindowDescriptor[] = DEFAULT_QUOTA_WINDOWS
): FallbackQuotaTrigger {
  const id = String(agentId || '').trim().toLowerCase()
  const preferred: Array<{ provider: string; window: string }> =
    id === 'codex'
      ? [{ provider: 'codex', window: 'session' }]
      : id === 'opencode' || id === 'opencode2'
        ? [{ provider: 'opencode-go', window: 'session' }]
        : id === 'antigravity'
          ? [
              { provider: 'antigravity', window: 'gemini-5h' },
              { provider: 'antigravity', window: '3p-5h' }
            ]
          : id === 'claude'
            ? [{ provider: 'claude', window: 'session' }]
            : []

  for (const cand of preferred) {
    const exists =
      quotaWindows.length === 0 ||
      quotaWindows.some((w) => w.provider === cand.provider && w.window === cand.window)
    if (exists) {
      return {
        enabled: true,
        provider: cand.provider,
        window: cand.window,
        thresholdPercent: 95,
        autoRestore: true,
        restoreBelowPercent: 50
      }
    }
  }

  const direct = quotaWindows.find(
    (w) => w.provider === id || w.provider.startsWith(`${id}-`)
  )
  if (direct) {
    return {
      enabled: true,
      provider: direct.provider,
      window: direct.window,
      thresholdPercent: 95,
      autoRestore: true,
      restoreBelowPercent: 50
    }
  }

  const fallbackWin = quotaWindows[0] || DEFAULT_QUOTA_WINDOWS[0]
  return {
    enabled: false,
    provider: fallbackWin.provider,
    window: fallbackWin.window,
    thresholdPercent: 95,
    autoRestore: true,
    restoreBelowPercent: 50
  }
}

export function mergeQuotaWindowDescriptors(readings: QuotaReading[]): QuotaWindowDescriptor[] {
  const map = new Map<string, QuotaWindowDescriptor>()
  for (const d of DEFAULT_QUOTA_WINDOWS) {
    map.set(`${d.provider}::${d.window}`, d)
  }
  for (const r of readings) {
    const key = `${r.provider}::${r.window}`
    if (!map.has(key)) {
      map.set(key, {
        provider: r.provider,
        window: r.window,
        label: r.label || formatQuotaLabel(r.provider, r.window)
      })
    }
  }
  return Array.from(map.values())
}

function asFiniteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * Parses `result.rateLimits` from `orca account list --json` into flat QuotaReading rows.
 */
export function parseOrcaRateLimits(rateLimits: unknown, now = Date.now()): QuotaReading[] {
  if (!rateLimits || typeof rateLimits !== 'object') return []
  const readings: QuotaReading[] = []

  for (const [key, rawEntry] of Object.entries(rateLimits as Record<string, unknown>)) {
    if (!rawEntry || typeof rawEntry !== 'object') continue
    const entry = rawEntry as Record<string, unknown>
    const provider = typeof entry.provider === 'string' && entry.provider ? entry.provider : key
    const updatedAt = asFiniteNumber(entry.updatedAt) ?? now

    for (const winKey of ['session', 'weekly', 'monthly'] as const) {
      const winObj = entry[winKey]
      if (winObj && typeof winObj === 'object') {
        const usedPercent = asFiniteNumber((winObj as Record<string, unknown>).usedPercent)
        if (usedPercent !== null) {
          readings.push({
            provider,
            window: winKey,
            label: formatQuotaLabel(provider, winKey),
            usedPercent,
            resetsAt: asFiniteNumber((winObj as Record<string, unknown>).resetsAt),
            updatedAt
          })
        }
      }
    }

    if (Array.isArray(entry.buckets)) {
      for (const rawBucket of entry.buckets) {
        if (!rawBucket || typeof rawBucket !== 'object') continue
        const b = rawBucket as Record<string, unknown>
        const bucketId = typeof b.id === 'string' ? b.id : null
        const bucketLabel = typeof b.label === 'string' ? b.label : bucketId
        if (!bucketId) continue

        for (const [subKey, suffix, suffixLabel] of [
          ['session', '5h', '5小时'],
          ['weekly', 'weekly', '周窗口']
        ] as const) {
          const winObj = b[subKey]
          if (winObj && typeof winObj === 'object') {
            const usedPercent = asFiniteNumber((winObj as Record<string, unknown>).usedPercent)
            if (usedPercent !== null) {
              const winName = `${bucketId}-${suffix}`
              readings.push({
                provider,
                window: winName,
                label: `${PROVIDER_DISPLAY[provider] || provider} · ${bucketLabel} ${suffixLabel}`,
                usedPercent,
                resetsAt: asFiniteNumber((winObj as Record<string, unknown>).resetsAt),
                updatedAt
              })
            }
          }
        }
      }
    }
  }

  return readings
}

export function globalRouteScopeKey(taskKey: string): string {
  return `global::${taskKey}`
}

export function botOverrideScopeKey(botSlug: string, taskKey: string): string {
  return `bot::${botSlug}::override::${taskKey}`
}

export function botCustomScopeKey(botSlug: string, routeId: string): string {
  return `bot::${botSlug}::custom::${routeId}`
}

type EvaluatableTarget = {
  scopeKey: string
  routeLabel: string
  botName: string | null
  primaryAgent: string
  primaryModel: string
  fallback: FallbackConfig
}

function collectEvaluatableTargets(state: PluginState): EvaluatableTarget[] {
  const targets: EvaluatableTarget[] = []

  for (const r of state.globalRoutes) {
    if (r.enabled === false) continue
    if (!r.fallback?.enabled || !r.fallback.agent) continue
    targets.push({
      scopeKey: globalRouteScopeKey(r.taskKey),
      routeLabel: r.label,
      botName: null,
      primaryAgent: r.agent,
      primaryModel: r.model,
      fallback: r.fallback
    })
  }

  for (const [botSlug, botOv] of Object.entries(state.botOverrides)) {
    const botName = botOv.botName || botSlug

    for (const [taskKey, ov] of Object.entries(botOv.overrides || {})) {
      if (ov.enabled === false) continue
      if (!ov.fallback?.enabled || !ov.fallback.agent) continue
      const base = state.globalRoutes.find((g) => g.taskKey === taskKey)
      targets.push({
        scopeKey: botOverrideScopeKey(botSlug, taskKey),
        routeLabel: base?.label || taskKey,
        botName,
        primaryAgent: ov.agent,
        primaryModel: ov.model,
        fallback: ov.fallback
      })
    }

    for (const custom of botOv.customRoutes || []) {
      if (custom.enabled === false) continue
      if (!custom.fallback?.enabled || !custom.fallback.agent) continue
      targets.push({
        scopeKey: botCustomScopeKey(botSlug, custom.id),
        routeLabel: custom.label,
        botName,
        primaryAgent: custom.agent,
        primaryModel: custom.model,
        fallback: custom.fallback
      })
    }
  }

  return targets
}

export type TaskFallbackTransition = {
  scopeKey: string
  routeLabel: string
  botName: string | null
  toSlot: 'primary' | 'fallback'
  toAgent: string
  toModel: string
  source: 'auto' | 'auto-restore'
  reason: string
}

export type TaskFallbackEvalResult = {
  changed: boolean
  transitions: TaskFallbackTransition[]
  summary: string
  nextState: PluginState
}

export const ERROR_REASON_LABELS: Record<FallbackErrorReason, string> = {
  rate_limit: '触发限流 (429 / Rate Limit)',
  quota_exhausted: '提示额度不足或余额耗尽',
  api_error: '接口报错或服务不可用',
  timeout: '响应超时或长时间无输出'
}

function parseMinutesOfDay(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim())
  if (!m) return null
  const hh = Number(m[1])
  const mm = Number(m[2])
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null
  return hh * 60 + mm
}

export function isInScheduleWindow(schedule: FallbackScheduleTrigger | null | undefined, now: number): boolean {
  if (!schedule?.enabled) return false
  const startMin = parseMinutesOfDay(schedule.startTime)
  const endMin = parseMinutesOfDay(schedule.endTime)
  if (startMin === null || endMin === null || startMin === endMin) return false

  const d = new Date(now)
  const curMin = d.getHours() * 60 + d.getMinutes()
  const day = d.getDay() // 0 = Sun, 6 = Sat

  const matchesDay = (dow: number) => {
    if (schedule.days === 'weekdays') return dow >= 1 && dow <= 5
    if (schedule.days === 'weekends') return dow === 0 || dow === 6
    return true
  }

  if (startMin < endMin) {
    return matchesDay(day) && curMin >= startMin && curMin < endMin
  }
  // Overnight wrap (e.g. 22:00 -> 08:00): after start uses today's day, before end uses yesterday's day
  if (curMin >= startMin) {
    return matchesDay(day)
  }
  if (curMin < endMin) {
    const prevDay = (day + 6) % 7
    return matchesDay(prevDay)
  }
  return false
}

export function formatScheduleSummary(schedule: {
  days: 'all' | 'weekdays' | 'weekends'
  startTime: string
  endTime: string
}): string {
  const dayLabel =
    schedule.days === 'weekdays' ? '工作日' : schedule.days === 'weekends' ? '周末' : '每天'
  return `${dayLabel} ${schedule.startTime}-${schedule.endTime}`
}

export function collectEnabledQuotaTriggers(fb: FallbackConfig): FallbackQuotaTrigger[] {
  const out: FallbackQuotaTrigger[] = []
  if (fb.quotaTrigger?.enabled) out.push(fb.quotaTrigger)
  if (Array.isArray(fb.extraQuotaTriggers)) {
    for (const q of fb.extraQuotaTriggers) {
      if (q?.enabled) out.push(q)
    }
  }
  return out
}

/**
 * Returns the canonical ordered list of auto-switch conditions for a fallback config.
 * Supports both the unified `conditions` array and legacy `quotaTrigger` / `extraQuotaTriggers` / `scheduleTrigger`.
 */
export function resolveFallbackConditions(fb: FallbackConfig): FallbackRuleCondition[] {
  if (Array.isArray(fb.conditions)) {
    return fb.conditions
  }
  const list: FallbackRuleCondition[] = []
  let idx = 0
  for (const qt of collectEnabledQuotaTriggers(fb)) {
    list.push({
      id: `q-${idx}`,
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
    list.push({
      id: `s-${idx}`,
      joiner: idx === 0 ? undefined : 'or',
      type: 'schedule',
      days: fb.scheduleTrigger.days,
      startTime: fb.scheduleTrigger.startTime,
      endTime: fb.scheduleTrigger.endTime
    })
  }
  return list
}

export function formatSingleConditionText(cond: FallbackRuleCondition): string {
  if (cond.type === 'schedule') {
    return `处于 ${formatScheduleSummary(cond)}`
  }
  const label = formatQuotaLabel(cond.provider, cond.window)
  const rem = Math.max(0, 100 - cond.thresholdPercent)
  if (cond.metric === 'remaining') {
    return `${label} 剩余 ≤ ${rem}%`
  }
  return `${label} 已用 ≥ ${cond.thresholdPercent}%`
}

export function formatConditionsExpression(conditions: FallbackRuleCondition[]): string {
  if (conditions.length === 0) return ''
  return conditions
    .map((c, idx) => {
      const text = formatSingleConditionText(c)
      if (idx === 0) return `当 ${text}`
      return `${c.joiner === 'and' ? ' 且 ' : ' 或 '}${text}`
    })
    .join('')
}

type EvalAtomResult = {
  state: 'true' | 'false' | 'unknown'
  reasonText: string
}

function evaluateSingleCondition(
  cond: FallbackRuleCondition,
  readingMap: Map<string, QuotaReading>,
  now: number
): EvalAtomResult {
  if (cond.type === 'schedule') {
    const matched = isInScheduleWindow(
      { enabled: true, days: cond.days, startTime: cond.startTime, endTime: cond.endTime },
      now
    )
    return {
      state: matched ? 'true' : 'false',
      reasonText: `处于 ${formatScheduleSummary(cond)}`
    }
  }
  const reading = readingMap.get(`${cond.provider}::${cond.window}`)
  if (!reading) {
    return { state: 'unknown', reasonText: formatSingleConditionText(cond) }
  }
  const label = reading.label || formatQuotaLabel(cond.provider, cond.window)
  const usedPct = Math.round(reading.usedPercent)
  const remPct = Math.max(0, 100 - usedPct)
  const matched = reading.usedPercent >= cond.thresholdPercent
  if (cond.metric === 'remaining') {
    const remThresh = Math.max(0, 100 - cond.thresholdPercent)
    return {
      state: matched ? 'true' : 'false',
      reasonText: `${label} 剩余 ${remPct}%（≤ ${remThresh}%）`
    }
  }
  return {
    state: matched ? 'true' : 'false',
    reasonText: `${label} 已用 ${usedPct}%（≥ ${cond.thresholdPercent}%）`
  }
}

/**
 * Evaluates a list of conditions with standard boolean precedence:
 * 'and' binds tighter than 'or', i.e. split into OR-groups of AND-clauses.
 */
function evaluateConditionList(
  conditions: FallbackRuleCondition[],
  readingMap: Map<string, QuotaReading>,
  now: number
): { state: 'true' | 'false' | 'unknown'; matchedReason: string | null } {
  if (conditions.length === 0) {
    return { state: 'false', matchedReason: null }
  }

  // Group into OR-separated AND-clauses
  const clauses: FallbackRuleCondition[][] = []
  for (let i = 0; i < conditions.length; i += 1) {
    const cond = conditions[i]
    if (i === 0 || cond.joiner !== 'and') {
      clauses.push([cond])
    } else {
      clauses[clauses.length - 1].push(cond)
    }
  }

  let anyUnknown = false
  for (const clause of clauses) {
    const atoms = clause.map((c) => evaluateSingleCondition(c, readingMap, now))
    if (atoms.some((a) => a.state === 'false')) {
      continue
    }
    if (atoms.every((a) => a.state === 'true')) {
      return {
        state: 'true',
        matchedReason: atoms.map((a) => a.reasonText).join(' 且 ')
      }
    }
    anyUnknown = true
  }

  return {
    state: anyUnknown ? 'unknown' : 'false',
    matchedReason: null
  }
}

/**
 * Evaluates every configured per-task fallback condition list against live quota readings and local clock.
 * When conditions evaluate to true -> switches to fallback; when conditions are no longer met -> automatically restores primary.
 * Tasks in manual modes ('force-fallback' / 'force-primary') strictly preserve user manual control.
 */
export function evaluateTaskFallbacks(
  state: PluginState,
  readings: QuotaReading[],
  now = Date.now(),
  _options?: { ignoreMasterDisabled?: boolean }
): TaskFallbackEvalResult {
  const readingMap = new Map<string, QuotaReading>()
  for (const r of readings) {
    readingMap.set(`${r.provider}::${r.window}`, r)
  }

  const prevStates = state.autoMonitor?.routeStates || {}
  const nextRouteStates: Record<string, RouteFallbackRuntime> = {}
  const transitions: TaskFallbackTransition[] = []
  const newHistory: SwitchHistoryEntry[] = []

  const targets = collectEvaluatableTargets(state)

  for (const t of targets) {
    const prev = prevStates[t.scopeKey]
    const fb = t.fallback
    const conditions = resolveFallbackConditions(fb)

    // Manual modes do not store auto runtime states (effective slot comes directly from fallback.mode)
    if (fb.mode !== 'auto' || conditions.length === 0) {
      continue
    }

    const currentlyFallback = prev?.activeSlot === 'fallback'
    const result = evaluateConditionList(conditions, readingMap, now)

    if (result.state === 'true') {
      if (!currentlyFallback) {
        const reason = `${result.matchedReason || '满足切换条件'}，自动切至备选`
        nextRouteStates[t.scopeKey] = {
          activeSlot: 'fallback',
          source: 'auto',
          reason,
          switchedAt: now
        }
        transitions.push({
          scopeKey: t.scopeKey,
          routeLabel: t.routeLabel,
          botName: t.botName,
          toSlot: 'fallback',
          toAgent: fb.agent,
          toModel: fb.model,
          source: 'auto',
          reason
        })
        newHistory.push({
          at: now,
          scopeKey: t.scopeKey,
          routeLabel: t.routeLabel,
          botName: t.botName,
          toSlot: 'fallback',
          toAgent: fb.agent,
          toModel: fb.model,
          source: 'auto',
          reason
        })
      } else if (prev) {
        nextRouteStates[t.scopeKey] = prev
      }
      continue
    }

    if (result.state === 'false') {
      if (currentlyFallback) {
        const reason = '切换条件已不再满足，自动切回首选'
        nextRouteStates[t.scopeKey] = {
          activeSlot: 'primary',
          source: 'auto',
          reason,
          switchedAt: now
        }
        transitions.push({
          scopeKey: t.scopeKey,
          routeLabel: t.routeLabel,
          botName: t.botName,
          toSlot: 'primary',
          toAgent: t.primaryAgent,
          toModel: t.primaryModel,
          source: 'auto-restore',
          reason
        })
        newHistory.push({
          at: now,
          scopeKey: t.scopeKey,
          routeLabel: t.routeLabel,
          botName: t.botName,
          toSlot: 'primary',
          toAgent: t.primaryAgent,
          toModel: t.primaryModel,
          source: 'auto-restore',
          reason
        })
      } else if (prev) {
        nextRouteStates[t.scopeKey] = prev
      }
      continue
    }

    // Unknown (e.g. quota reading temporarily unavailable): hold current state without flapping
    if (prev) {
      nextRouteStates[t.scopeKey] = prev
    }
  }

  const changed = transitions.length > 0
  const fallbackCount = Object.values(nextRouteStates).filter(
    (s) => s.activeSlot === 'fallback'
  ).length

  let summary: string
  if (changed) {
    const toFb = transitions.filter((x) => x.toSlot === 'fallback').length
    const toPri = transitions.filter((x) => x.toSlot === 'primary').length
    const parts: string[] = []
    if (toFb > 0) parts.push(`${toFb} 项任务已自动切至备选`)
    if (toPri > 0) parts.push(`${toPri} 项任务已自动切回首选`)
    summary = parts.join('，')
  } else if (
    readings.length === 0 &&
    !targets.some((t) => resolveFallbackConditions(t.fallback).some((c) => c.type === 'schedule'))
  ) {
    summary = '暂未获取到实时额度数据'
  } else if (fallbackCount > 0) {
    summary = `检查完成，当前有 ${fallbackCount} 项任务处于备选模型`
  } else {
    summary = '条件未触发，全部任务使用首选模型'
  }

  const nextState: PluginState = {
    ...state,
    autoMonitor: {
      ...state.autoMonitor,
      routeStates: nextRouteStates,
      lastCheckedAt: now,
      lastCheckError: null
    },
    switchHistory:
      newHistory.length > 0
        ? [...newHistory, ...state.switchHistory].slice(0, 40)
        : state.switchHistory,
    updatedAt: changed ? now : state.updatedAt
  }

  return {
    changed,
    transitions,
    summary,
    nextState
  }
}

export function countAllActiveFallbacks(state: PluginState): number {
  let count = 0
  const autoEnabled = state.autoMonitor?.enabled === true
  const routeStates = state.autoMonitor?.routeStates || {}

  const checkFallback = (scopeKey: string, fb?: FallbackConfig | null, routeEnabled?: boolean) => {
    if (routeEnabled === false || !fb?.enabled || !fb.agent) return
    if (fb.mode === 'force-fallback') {
      count += 1
    } else if (fb.mode === 'auto' && routeStates[scopeKey]?.activeSlot === 'fallback') {
      count += 1
    }
  }

  for (const r of state.globalRoutes) {
    checkFallback(globalRouteScopeKey(r.taskKey), r.fallback, r.enabled)
  }
  for (const [slug, ov] of Object.entries(state.botOverrides)) {
    for (const [taskKey, taskOv] of Object.entries(ov.overrides || {})) {
      checkFallback(botOverrideScopeKey(slug, taskKey), taskOv.fallback, taskOv.enabled)
    }
    for (const c of ov.customRoutes || []) {
      checkFallback(botCustomScopeKey(slug, c.id), c.fallback, c.enabled)
    }
  }

  return count
}
