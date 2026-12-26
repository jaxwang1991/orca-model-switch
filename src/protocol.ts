// Panel <-> Worker typed RPC contract shared by panel/app.js and src/worker.ts.

import type {
  BootstrapPayload,
  BotOverrideConfig,
  PluginState,
  ResolvedBotRouting,
  TaskRoute,
  TaskRouteOverride
} from './types'

export type CheckQuotaResult = {
  changed: boolean
  summary: string
  checkedCount: number
  state: PluginState
}

export type ImportResult = {
  importedRoutes: number
  state: PluginState
}

export type BotNotifyResultItem = {
  botSlug: string
  botName: string
  ok: boolean
  chatId?: string | null
  error?: string | null
}

export type NotifyBotsResult = {
  results: BotNotifyResultItem[]
  sentCount: number
  failedCount: number
  payload: BootstrapPayload
}

declare module 'orca' {
  interface PluginRequests {
    /** Loads current state, cached catalog and MCP status without blocking on CLI probes. */
    'ams.bootstrap': { output: BootstrapPayload }
    /** Runs local discovery (`orca agent installed/models`, `orca bot list` + read-only `~/.orca/bots` scan). */
    'ams.refreshCatalog': { output: BootstrapPayload }
    /** Fast lightweight refresh of online bots and each bot's host MCP status (skips slow model catalog probes). */
    'ams.refreshBotMcpStatus': { output: BootstrapPayload }
    /** Creates or updates a global task route (primary + optional fallback). */
    'ams.upsertGlobalRoute': {
      input: { route: Omit<TaskRoute, 'id'> & { id?: string } }
      output: BootstrapPayload
    }
    /** Deletes a global route and cleans up matching per-bot overrides. */
    'ams.deleteGlobalRoute': {
      input: { routeId: string }
      output: BootstrapPayload
    }
    /** Toggles whether a bot inherits globalRoutes. */
    'ams.updateBotConfig': {
      input: {
        botSlug: string
        botId?: string | null
        botName?: string
        inheritGlobal: boolean
      }
      output: BootstrapPayload
    }
    /** Sets or clears a single task override for a bot (pass override: null to restore inheritance). */
    'ams.setBotTaskOverride': {
      input: {
        botSlug: string
        botId?: string | null
        botName?: string
        taskKey: string
        override: TaskRouteOverride | null
      }
      output: BootstrapPayload
    }
    /** Creates or updates a bot-specific custom route (primary + optional fallback). */
    'ams.upsertBotCustomRoute': {
      input: {
        botSlug: string
        botId?: string | null
        botName?: string
        route: Omit<TaskRoute, 'id'> & { id?: string }
      }
      output: BootstrapPayload
    }
    /** Deletes a bot-specific custom route. */
    'ams.deleteBotCustomRoute': {
      input: { botSlug: string; routeId: string }
      output: BootstrapPayload
    }
    /** Resets a bot's universal-rule overrides (keeping exclusive customRoutes when keepCustomRoutes is true). */
    'ams.resetBotOverride': {
      input: { botSlug: string; keepCustomRoutes?: boolean }
      output: BootstrapPayload
    }
    /** Restores a full BotOverrideConfig snapshot (used for Undo after resetting universal overrides). */
    'ams.restoreBotOverride': {
      input: { botSlug: string; config: BotOverrideConfig | null }
      output: BootstrapPayload
    }
    /** Toggles master background quota monitoring for per-task auto-fallbacks. */
    'ams.setAutoMonitorEnabled': {
      input: { enabled: boolean }
      output: BootstrapPayload
    }
    /** Restores all tasks currently on fallback (both manual and auto) back to their primary model. */
    'ams.resetAllFallbacks': {
      output: BootstrapPayload
    }
    /** Evaluates per-task fallback quota triggers right now. */
    'ams.checkQuotaNow': { output: CheckQuotaResult }
    /** Simulates exactly what a bot receives when calling MCP `get_worker_routing`. */
    'ams.simulateLookup': {
      input: { bot?: string | null; task?: string | null }
      output: ResolvedBotRouting
    }
    /** Exports current global routes, bot overrides & autoMonitor config as JSON text. */
    'ams.exportJson': { output: { json: string } }
    /** Imports routing configuration from JSON text (supports V2 and legacy V1 JSON). */
    'ams.importJson': { input: { json: string; replaceAll?: boolean }; output: ImportResult }
    /** Sends the MCP migration/cleanup instruction directly to selected bots' Orca chats. */
    'ams.notifyBots': {
      input: { botSlugs: string[]; prompt: string }
      output: NotifyBotsResult
    }
    /** Returns compact base64 data URL thumbnails for bots that have a local avatar.png (read-only). */
    'ams.getBotAvatars': {
      output: { avatars: Record<string, string> }
    }
  }

  interface PluginPanelEvents {
    /** Broadcast whenever state, catalog, or MCP mirror status changes. */
    'ams.updated': BootstrapPayload
  }
}
