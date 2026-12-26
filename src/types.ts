// Pure domain types shared by the worker, panel UI, routing engine, auto-fallback engine and MCP server.
// Keep this module strictly free of Node built-ins so both the worker and sandboxed UI panel can import it.

export type EffortOption = {
  value: string
  label: string
  description?: string
}

export type ProviderModelInfo = {
  id: string
  label: string
  description?: string
  isDefault?: boolean
  defaultEffort?: string | null
  efforts: EffortOption[]
}

export type InstalledAgentInfo = {
  id: string
  name: string
  isDefault?: boolean
  models: ProviderModelInfo[]
}

export type DiscoveredBot = {
  /** Directory slug under ~/.orca/bots/<slug> (stable key). */
  slug: string
  /** UUID from bot.json when present. */
  id: string | null
  /** Display name from bot.json, falling back to slug. */
  name: string
  /** Default agent of the bot itself (from bot.json). */
  agent: string | null
  /** Raw avatar descriptor from bot.json (e.g. 'upload:...' or 'mascot:H1'). */
  avatar?: string | null
  /** Whether the bot is currently listed as reachable by `orca bot list`. */
  reachable?: boolean
  /** Whether the bot is currently paused in Orca. */
  paused?: boolean
  /** Whether Orca's "Your MCP servers" (hostMcpServers) toggle is enabled for this bot (`null` if unknown). */
  hostMcpEnabled?: boolean | null
  /** Whether this bot can currently see the `agent-model-switch` MCP server (`hostMcpEnabled` or explicitly attached). */
  hasPluginMcp?: boolean | null
}

export type QuotaWindowDescriptor = {
  /** Provider key, e.g. 'codex', 'opencode-go', 'antigravity'. */
  provider: string
  /** Window/bucket id, e.g. 'session', 'weekly', 'monthly', 'gemini-5h', '3p-weekly'. */
  window: string
  /** Human-friendly label shown in fallback condition configuration. */
  label: string
}

export type QuotaReading = QuotaWindowDescriptor & {
  usedPercent: number
  resetsAt: number | null
  updatedAt: number
}

export type CatalogSnapshot = {
  agents: InstalledAgentInfo[]
  bots: DiscoveredBot[]
  quotaWindows: QuotaWindowDescriptor[]
  fetchedAt: number | null
  lastError?: string | null
}

/**
 * Per-task fallback control mode:
 * - 'auto': prefer primary; auto-switch to fallback when quotaTrigger fires.
 * - 'force-fallback': manually switched to the secondary/fallback model right now.
 * - 'force-primary': manually locked on the primary model (ignores auto quota trigger).
 */
export type FallbackMode = 'auto' | 'force-fallback' | 'force-primary'

export type QuotaDisplayMetric = 'used' | 'remaining'

export type FallbackQuotaTrigger = {
  /** Whether quota threshold auto-switching is active for this route's fallback. */
  enabled: boolean
  /** Provider quota bucket key, e.g. 'codex', 'opencode-go', 'antigravity'. */
  provider: string
  /** Window key, e.g. 'session', 'weekly', 'monthly', 'gemini-5h', '3p-weekly'. */
  window: string
  /** Canonical threshold in usedPercent (1..100). Trigger fires when usedPercent >= thresholdPercent. */
  thresholdPercent: number
  /** User-facing metric preference: 'used' (已用 >= X%) or 'remaining' (剩余 <= (100-X)%). */
  displayMetric?: QuotaDisplayMetric
  /** Automatically switch back to primary when usage drops to/below restoreBelowPercent. */
  autoRestore: boolean
  /** Hysteresis floor in usedPercent for autoRestore (must be < thresholdPercent). */
  restoreBelowPercent?: number
}

export type ScheduleDaysPreset = 'all' | 'weekdays' | 'weekends'

export type FallbackScheduleTrigger = {
  enabled: boolean
  days: ScheduleDaysPreset
  /** Local 24h start time 'HH:MM', e.g. '09:00'. */
  startTime: string
  /** Local 24h end time 'HH:MM', e.g. '18:00' (supports overnight wrap when endTime < startTime). */
  endTime: string
}

export type FallbackErrorReason = 'rate_limit' | 'quota_exhausted' | 'api_error' | 'timeout'

export type ConditionJoiner = 'or' | 'and'

export type FallbackRuleCondition =
  | {
      id: string
      /** Logical connector to the previous condition (ignored on first item). Defaults to 'or'. */
      joiner?: ConditionJoiner
      type: 'quota'
      provider: string
      window: string
      metric: QuotaDisplayMetric
      /** Canonical threshold in usedPercent (1..100). For metric='remaining', triggers when remaining <= (100 - thresholdPercent). */
      thresholdPercent: number
    }
  | {
      id: string
      /** Logical connector to the previous condition (ignored on first item). Defaults to 'or'. */
      joiner?: ConditionJoiner
      type: 'schedule'
      days: ScheduleDaysPreset
      startTime: string
      endTime: string
    }

export type FallbackConfig = {
  enabled: boolean
  /** Secondary Orca --agent id. */
  agent: string
  /** Secondary provider --model id. */
  model: string
  /** Optional secondary --effort level. */
  effort?: string | null
  /** Auto vs manual force-fallback / force-primary mode. */
  mode: FallbackMode
  /** Unified ordered list of auto-switch conditions joined by 'and' / 'or'. When unmet, automatically restores primary. */
  conditions?: FallbackRuleCondition[]
  /** Legacy/compat primary quota trigger (auto-synced from conditions when present). */
  quotaTrigger?: FallbackQuotaTrigger | null
  /** Legacy extra quota triggers (auto-migrated into conditions). */
  extraQuotaTriggers?: FallbackQuotaTrigger[]
  /** Legacy schedule trigger (auto-migrated into conditions). */
  scheduleTrigger?: FallbackScheduleTrigger | null
  /** Structured provider failure scenarios passed to Bots via MCP for runtime downgrade. */
  errorReasons?: FallbackErrorReason[]
  /** Optional natural-language fallback guidance passed to Bots via MCP. */
  conditionText?: string
}

export type TaskRoute = {
  id: string
  /** Machine-friendly task key, e.g. 'light-routine', 'main-dev', 'core-review', 'ui-design'. */
  taskKey: string
  /** Display title, e.g. '二档·主力工程开发'. */
  label: string
  /** Guidance on which tasks match this route. */
  description?: string
  /** Primary (preferred) Orca --agent id, e.g. 'codex', 'opencode', 'antigravity'. */
  agent: string
  /** Primary provider --model id. */
  model: string
  /** Primary optional --effort level; null/empty means omit or use provider default. */
  effort?: string | null
  /** Optional secondary (fallback) model and switch trigger for this task. */
  fallback?: FallbackConfig | null
  /** Extra dispatch notes (e.g. worktree requirement, review rules). */
  notes?: string
  enabled: boolean
}

export type TaskRouteOverride = {
  agent: string
  model: string
  effort?: string | null
  fallback?: FallbackConfig | null
  notes?: string
  enabled?: boolean
}

export type BotOverrideConfig = {
  botSlug: string
  botId?: string | null
  botName?: string
  /** When true (default), starts from globalRoutes and applies overrides + customRoutes. */
  inheritGlobal: boolean
  /** Keyed by global route's taskKey. */
  overrides: Record<string, TaskRouteOverride>
  /** Extra tasks specific to this bot. */
  customRoutes: TaskRoute[]
}

export type RouteSlot = 'primary' | 'fallback'
export type RouteSwitchSource = 'default' | 'auto' | 'manual'

export type RouteFallbackRuntime = {
  activeSlot: RouteSlot
  source: RouteSwitchSource
  reason: string | null
  switchedAt: number | null
}

export type SwitchHistoryEntry = {
  at: number
  scopeKey: string
  routeLabel: string
  botName?: string | null
  toSlot: RouteSlot
  toAgent: string
  toModel: string
  source: 'auto' | 'auto-restore' | 'manual'
  reason: string
}

export type AutoMonitorRuntime = {
  /** Master switch for periodic background quota checks. */
  enabled: boolean
  /** Auto-evaluated per-route runtime state keyed by canonical scope key. */
  routeStates: Record<string, RouteFallbackRuntime>
  /** Last quota poll timestamp (ms). */
  lastCheckedAt: number | null
  /** Last quota check error, if any. */
  lastCheckError: string | null
}

export type PluginState = {
  schemaVersion: 2
  globalRoutes: TaskRoute[]
  /** Keyed by botSlug. */
  botOverrides: Record<string, BotOverrideConfig>
  autoMonitor: AutoMonitorRuntime
  switchHistory: SwitchHistoryEntry[]
  /** Optional map of botSlug -> epoch ms when the user last sent the MCP migration prompt. */
  botNotifiedAt?: Record<string, number>
  updatedAt: number
}

export type ResolvedRouteSource = 'global' | 'override' | 'bot-custom'

export type ResolvedTaskRoute = {
  id: string
  scopeKey: string
  taskKey: string
  label: string
  description?: string
  source: ResolvedRouteSource
  enabled: boolean
  notes?: string
  /** Currently effective model (either primary or fallback depending on activeSlot). */
  agent: string
  model: string
  effort?: string | null
  cliArgs: string
  /** Which slot is currently active and why. */
  activeSlot: RouteSlot
  activeSource: RouteSwitchSource
  activeReason: string | null
  /** Always includes the primary target for transparency. */
  primary: {
    agent: string
    model: string
    effort?: string | null
    cliArgs: string
  }
  /** Included whenever a fallback model is enabled on this task so Bots can also self-fallback on errors/rate-limits. */
  fallback?: {
    agent: string
    model: string
    effort?: string | null
    cliArgs: string
    mode: FallbackMode
    conditions?: FallbackRuleCondition[]
    quotaTrigger?: FallbackQuotaTrigger | null
    extraQuotaTriggers?: FallbackQuotaTrigger[]
    scheduleTrigger?: FallbackScheduleTrigger | null
    errorReasons?: FallbackErrorReason[]
    conditionText?: string
  } | null
}

export type ResolvedBotRouting = {
  bot: {
    requested: string | null
    matched: boolean
    slug: string | null
    id: string | null
    name: string | null
    inheritGlobal: boolean
  }
  autoMonitorEnabled: boolean
  activeFallbackCount: number
  routes: ResolvedTaskRoute[]
  /** Best matched route when `task` query was provided. */
  matchedRoute?: ResolvedTaskRoute | null
  matchReason?: string | null
  updatedAt: number
}

export type RuntimeMirrorSnapshot = {
  schemaVersion: 2
  writtenAt: number
  state: PluginState
  catalog: CatalogSnapshot
}

export type McpRuntimeStatus = {
  serverName: string
  dataDir: string
  scriptReady: boolean
  stateMirrorReady: boolean
  lastSyncedAt: number | null
  lastError: string | null
}

export type BootstrapPayload = {
  state: PluginState
  catalog: CatalogSnapshot
  mcp: McpRuntimeStatus
}
