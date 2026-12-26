// Local read-only discovery for Orca installed agents, provider models, ~/.orca/bots/* metadata,
// and quota readings for threshold-based auto-switching. Also handles atomic mirror writes into
// the plugin's own runtime folder (~/.orca/agent-model-switch/). NEVER writes to ~/.orca/bots/*.

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  DEFAULT_QUOTA_WINDOWS,
  formatQuotaLabel,
  mergeQuotaWindowDescriptors,
  parseOrcaRateLimits
} from './auto-switch'
import { buildStandaloneMcpServerScript, MCP_SERVER_NAME } from './mcp-core'
import type {
  CatalogSnapshot,
  DiscoveredBot,
  InstalledAgentInfo,
  McpRuntimeStatus,
  ProviderModelInfo,
  QuotaReading,
  RuntimeMirrorSnapshot
} from './types'

const execFileAsync = promisify(execFile)

export type DiscoveryDeps = {
  runOrcaJson: (args: string[], timeoutMs?: number) => Promise<unknown>
  discoverBots: () => Promise<DiscoveredBot[]>
  loadBotAvatars: () => Promise<Record<string, string>>
  readFallbackUsageReadings: () => Promise<QuotaReading[]>
  getDataDir: () => string
  syncRuntimeMirror: (snapshot: RuntimeMirrorSnapshot) => Promise<McpRuntimeStatus>
  sendBotPrompt: (botName: string, prompt: string) => Promise<{ chatId: string; requestId?: string | null }>
}

export function resolveOrcaBinary(): string {
  if (process.env.ORCA_CLI_COMMAND && process.env.ORCA_CLI_COMMAND.trim()) {
    return process.env.ORCA_CLI_COMMAND.trim()
  }
  const candidates = [
    '/Applications/Orca.app/Contents/Resources/bin/orca',
    path.join(os.homedir(), '.local', 'bin', 'orca'),
    '/usr/local/bin/orca',
    '/opt/homebrew/bin/orca'
  ]
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
      return candidate
    } catch {
      // try next
    }
  }
  return 'orca'
}

export function getDefaultDataDir(): string {
  return process.env.AMS_DATA_DIR || path.join(os.homedir(), '.orca', 'agent-model-switch')
}

export async function runLocalOrcaJson(args: string[], timeoutMs = 20_000): Promise<unknown> {
  const bin = resolveOrcaBinary()
  const { stdout } = await execFileAsync(bin, args, {
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...process.env,
      PATH: [
        process.env.PATH || '',
        '/Applications/Orca.app/Contents/Resources/bin',
        path.join(os.homedir(), '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin'
      ]
        .filter(Boolean)
        .join(path.delimiter)
    }
  })
  const parsed = JSON.parse(stdout.trim())
  if (parsed && typeof parsed === 'object' && (parsed as { ok?: boolean }).ok === false) {
    const errMsg =
      (parsed as { error?: { message?: string } }).error?.message || 'Orca CLI returned ok: false'
    throw new Error(errMsg)
  }
  return parsed
}

/**
 * Strictly read-only scan of `~/.orca/bots/<slug>/bot.json`.
 * Skips directories without `bot.json` (e.g. empty group directories).
 */
export async function discoverLocalBots(botsRoot?: string): Promise<DiscoveredBot[]> {
  const dir = botsRoot || path.join(os.homedir(), '.orca', 'bots')
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true })
    const bots: DiscoveredBot[] = []

    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const botJsonPath = path.join(dir, entry.name, 'bot.json')
      try {
        const raw = await fs.promises.readFile(botJsonPath, 'utf8')
        const parsed = JSON.parse(raw) as {
          id?: unknown
          name?: unknown
          agent?: unknown
          avatar?: unknown
        }
        bots.push({
          slug: entry.name,
          id: typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : null,
          name:
            typeof parsed.name === 'string' && parsed.name.trim()
              ? parsed.name.trim()
              : entry.name,
          agent:
            typeof parsed.agent === 'string' && parsed.agent.trim() ? parsed.agent.trim() : null,
          avatar:
            typeof parsed.avatar === 'string' && parsed.avatar.trim()
              ? parsed.avatar.trim()
              : null
        })
      } catch {
        // Directory has no valid bot.json; ignore it.
      }
    }

    bots.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    return bots
  } catch {
    return []
  }
}

export async function readFallbackUsageReadingsFile(filePath?: string): Promise<QuotaReading[]> {
  const p =
    filePath ||
    path.join(os.homedir(), 'Library', 'Application Support', 'orca', 'orca-usage-readings.json')
  try {
    const raw = await fs.promises.readFile(p, 'utf8')
    const parsed = JSON.parse(raw) as { series?: Record<string, { points?: [number, number, number][] }> }
    if (!parsed?.series || typeof parsed.series !== 'object') return []

    const nowSec = Math.floor(Date.now() / 1000)
    const latestByKey = new Map<string, QuotaReading>()

    for (const [seriesKey, series] of Object.entries(parsed.series)) {
      // Format: local|<provider>|<account>|<window>
      const parts = seriesKey.split('|')
      if (parts.length < 4 || parts[0] !== 'local') continue
      const provider = parts[1]
      const windowId = parts[3]
      const pts = Array.isArray(series?.points) ? series.points : []
      if (pts.length === 0) continue

      const [tsSec, usedPercent, resetsAtSec] = pts[pts.length - 1]
      if (typeof tsSec !== 'number' || typeof usedPercent !== 'number') continue
      // Skip readings whose reset window already elapsed or are older than 24 hours
      if (typeof resetsAtSec === 'number' && resetsAtSec > 0 && resetsAtSec < nowSec) continue
      if (nowSec - tsSec > 24 * 3600) continue

      const mapKey = `${provider}::${windowId}`
      const prev = latestByKey.get(mapKey)
      const updatedAt = tsSec * 1000
      if (!prev || updatedAt > prev.updatedAt) {
        latestByKey.set(mapKey, {
          provider,
          window: windowId,
          label: formatQuotaLabel(provider, windowId),
          usedPercent,
          resetsAt: typeof resetsAtSec === 'number' ? resetsAtSec * 1000 : null,
          updatedAt
        })
      }
    }

    return Array.from(latestByKey.values())
  } catch {
    return []
  }
}

function parseInstalledAndModels(installedRaw: unknown, modelsRaw: unknown): InstalledAgentInfo[] {
  const installedList: { id: string; name: string; default?: boolean }[] = []
  const rawAgents = (installedRaw as { result?: { agents?: unknown[] } })?.result?.agents
  if (Array.isArray(rawAgents)) {
    for (const a of rawAgents) {
      if (!a || typeof a !== 'object') continue
      const obj = a as { id?: unknown; name?: unknown; default?: unknown }
      if (typeof obj.id === 'string' && obj.id.trim()) {
        installedList.push({
          id: obj.id.trim(),
          name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : obj.id.trim(),
          default: obj.default === true
        })
      }
    }
  }

  const modelsByAgent = new Map<string, ProviderModelInfo[]>()
  const rawModelGroups = (modelsRaw as { result?: unknown[] })?.result
  if (Array.isArray(rawModelGroups)) {
    for (const grp of rawModelGroups) {
      if (!grp || typeof grp !== 'object') continue
      const g = grp as { agent?: unknown; models?: unknown[] }
      if (typeof g.agent !== 'string' || !g.agent.trim()) continue
      const parsedModels: ProviderModelInfo[] = []
      if (Array.isArray(g.models)) {
        for (const m of g.models) {
          if (!m || typeof m !== 'object') continue
          const mo = m as {
            id?: unknown
            label?: unknown
            description?: unknown
            isDefault?: unknown
            defaultEffort?: unknown
            efforts?: unknown[]
          }
          if (typeof mo.id !== 'string' || !mo.id.trim()) continue
          const efforts = Array.isArray(mo.efforts)
            ? mo.efforts
                .filter((e): e is { value: string; label?: string; description?: string } => {
                  return Boolean(e && typeof e === 'object' && typeof (e as { value?: unknown }).value === 'string')
                })
                .map((e) => ({
                  value: e.value,
                  label: typeof e.label === 'string' && e.label ? e.label : e.value,
                  description: typeof e.description === 'string' ? e.description : undefined
                }))
            : []

          parsedModels.push({
            id: mo.id.trim(),
            label: typeof mo.label === 'string' && mo.label.trim() ? mo.label.trim() : mo.id.trim(),
            description: typeof mo.description === 'string' ? mo.description : undefined,
            isDefault: mo.isDefault === true,
            defaultEffort: typeof mo.defaultEffort === 'string' ? mo.defaultEffort : null,
            efforts
          })
        }
      }
      modelsByAgent.set(g.agent.trim(), parsedModels)
    }
  }

  const agents: InstalledAgentInfo[] = []
  const seen = new Set<string>()
  for (const inst of installedList) {
    seen.add(inst.id)
    agents.push({
      id: inst.id,
      name: inst.name,
      isDefault: inst.default,
      models: modelsByAgent.get(inst.id) ?? []
    })
  }
  for (const [agentId, models] of modelsByAgent.entries()) {
    if (seen.has(agentId)) continue
    agents.push({
      id: agentId,
      name: agentId,
      models
    })
  }

  return agents
}

function atomicWriteFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmpPath, content, 'utf8')
  fs.renameSync(tmpPath, filePath)
}

export async function syncLocalRuntimeMirror(
  snapshot: RuntimeMirrorSnapshot,
  dataDir = getDefaultDataDir()
): Promise<McpRuntimeStatus> {
  const scriptPath = path.join(dataDir, 'mcp-server.mjs')
  const statePath = path.join(dataDir, 'runtime-state.json')
  try {
    fs.mkdirSync(dataDir, { recursive: true })
    const desiredScript = buildStandaloneMcpServerScript()
    let needScriptWrite = true
    try {
      const existing = fs.readFileSync(scriptPath, 'utf8')
      if (existing === desiredScript) needScriptWrite = false
    } catch {
      needScriptWrite = true
    }
    if (needScriptWrite) {
      atomicWriteFile(scriptPath, desiredScript)
    }

    atomicWriteFile(statePath, JSON.stringify(snapshot, null, 2))
    return {
      serverName: MCP_SERVER_NAME,
      dataDir,
      scriptReady: true,
      stateMirrorReady: true,
      lastSyncedAt: snapshot.writtenAt,
      lastError: null
    }
  } catch (err) {
    return {
      serverName: MCP_SERVER_NAME,
      dataDir,
      scriptReady: fs.existsSync(scriptPath),
      stateMirrorReady: fs.existsSync(statePath),
      lastSyncedAt: null,
      lastError: err instanceof Error ? err.message : String(err)
    }
  }
}

export async function sendPromptToLocalBot(
  botName: string,
  prompt: string,
  runOrcaJson: (args: string[], timeoutMs?: number) => Promise<unknown> = runLocalOrcaJson
): Promise<{ chatId: string; requestId?: string | null }> {
  const chatsRes = (await runOrcaJson(
    ['bot', 'chats', '--bot', botName, '--json'],
    15_000
  )) as {
    result?: {
      chats?: Array<{
        id?: unknown
        home?: unknown
        closed?: unknown
      }>
    }
  }

  const rawChats = Array.isArray(chatsRes?.result?.chats) ? chatsRes.result.chats : []
  const openChats = rawChats.filter(
    (c) => typeof c?.id === 'string' && c.id.trim().length > 0 && c.closed !== true
  )
  const targetChat = openChats.find((c) => c.home === true) || openChats[0]
  if (!targetChat || typeof targetChat.id !== 'string') {
    throw new Error('该 Bot 暂无活跃对话，请先在 Orca 中打开一次该 Bot')
  }

  const chatId = targetChat.id.trim()
  const sendRes = (await runOrcaJson(
    ['agent', 'send', `orca_session_id:${chatId}`, prompt, '--json'],
    25_000
  )) as {
    result?: { requestId?: unknown; id?: unknown }
  }

  const requestId =
    typeof sendRes?.result?.requestId === 'string'
      ? sendRes.result.requestId
      : typeof sendRes?.result?.id === 'string'
        ? sendRes.result.id
        : null

  return { chatId, requestId }
}

/**
 * Strictly read-only scan of `~/.orca/bots/<slug>/avatar.png`, producing compact 64px JPEG data URLs
 * cached under `~/.orca/agent-model-switch/avatar-cache/` so panel rendering stays fast and lightweight.
 * Never writes to `~/.orca/bots/*`.
 */
export async function loadLocalBotAvatars(
  botsRoot?: string,
  cacheDir?: string
): Promise<Record<string, string>> {
  const dir = botsRoot || path.join(os.homedir(), '.orca', 'bots')
  const thumbDir = cacheDir || path.join(getDefaultDataDir(), 'avatar-cache')
  const out: Record<string, string> = {}

  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const srcPath = path.join(dir, entry.name, 'avatar.png')
    let srcStat: fs.Stats
    try {
      srcStat = await fs.promises.stat(srcPath)
      if (!srcStat.isFile()) continue
    } catch {
      continue
    }

    const safeSlug = entry.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const cachedPath = path.join(thumbDir, `${safeSlug}.jpg`)
    let thumbBuf: Buffer | null = null
    let mime = 'image/jpeg'

    try {
      const cachedStat = await fs.promises.stat(cachedPath)
      if (cachedStat.isFile() && cachedStat.mtimeMs >= srcStat.mtimeMs && cachedStat.size > 0) {
        thumbBuf = await fs.promises.readFile(cachedPath)
      }
    } catch {
      // Cache miss; generate thumbnail below
    }

    if (!thumbBuf && process.platform === 'darwin') {
      try {
        await fs.promises.mkdir(thumbDir, { recursive: true })
        await execFileAsync(
          '/usr/bin/sips',
          ['-Z', '64', '-s', 'format', 'jpeg', '-s', 'formatOptions', '84', srcPath, '--out', cachedPath],
          { timeout: 5_000 }
        )
        thumbBuf = await fs.promises.readFile(cachedPath)
      } catch {
        thumbBuf = null
      }
    }

    if (!thumbBuf && srcStat.size <= 512 * 1024) {
      try {
        thumbBuf = await fs.promises.readFile(srcPath)
        mime = 'image/png'
      } catch {
        thumbBuf = null
      }
    }

    if (thumbBuf && thumbBuf.length > 0) {
      out[entry.name] = `data:${mime};base64,${thumbBuf.toString('base64')}`
    }
  }

  return out
}

export function createDefaultDiscoveryDeps(): DiscoveryDeps {
  return {
    runOrcaJson: runLocalOrcaJson,
    discoverBots: () => discoverLocalBots(),
    loadBotAvatars: () => loadLocalBotAvatars(),
    readFallbackUsageReadings: () => readFallbackUsageReadingsFile(),
    getDataDir: getDefaultDataDir,
    syncRuntimeMirror: (snapshot) => syncLocalRuntimeMirror(snapshot, getDefaultDataDir()),
    sendBotPrompt: (botName, prompt) => sendPromptToLocalBot(botName, prompt, runLocalOrcaJson)
  }
}

export async function fetchQuotaReadings(deps: DiscoveryDeps): Promise<{
  readings: QuotaReading[]
  error: string | null
}> {
  try {
    const accountRes = (await deps.runOrcaJson(['account', 'list', '--json'], 15_000)) as {
      result?: { rateLimits?: unknown }
    }
    const parsed = parseOrcaRateLimits(accountRes?.result?.rateLimits)
    if (parsed.length > 0) {
      return { readings: parsed, error: null }
    }
  } catch (err) {
    const fallback = await deps.readFallbackUsageReadings()
    if (fallback.length > 0) {
      return { readings: fallback, error: null }
    }
    return {
      readings: [],
      error: err instanceof Error ? err.message : String(err)
    }
  }

  const fallback = await deps.readFallbackUsageReadings()
  return { readings: fallback, error: null }
}

function mergeLiveBots(
  diskBots: DiscoveredBot[],
  botListRaw: unknown
): DiscoveredBot[] {
  const rawBots = (botListRaw as { result?: { bots?: unknown[] } })?.result?.bots
  if (!Array.isArray(rawBots)) return diskBots

  const liveById = new Map<string, { id: string; name: string; agent: string | null; paused: boolean }>()
  const liveByName = new Map<string, { id: string; name: string; agent: string | null; paused: boolean }>()

  for (const item of rawBots) {
    if (!item || typeof item !== 'object') continue
    const obj = item as { id?: unknown; name?: unknown; agent?: unknown; paused?: unknown }
    if (typeof obj.name !== 'string' || !obj.name.trim()) continue
    const entry = {
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '',
      name: obj.name.trim(),
      agent: typeof obj.agent === 'string' && obj.agent.trim() ? obj.agent.trim() : null,
      paused: obj.paused === true
    }
    if (entry.id) liveById.set(entry.id, entry)
    liveByName.set(entry.name.toLowerCase(), entry)
  }

  const matchedIds = new Set<string>()
  const matchedNames = new Set<string>()

  const merged: DiscoveredBot[] = diskBots.map((b) => {
    const live =
      (b.id ? liveById.get(b.id) : undefined) || liveByName.get(b.name.toLowerCase())
    if (live) {
      if (live.id) matchedIds.add(live.id)
      matchedNames.add(live.name.toLowerCase())
      return {
        ...b,
        id: b.id || live.id || null,
        name: live.name || b.name,
        agent: live.agent || b.agent,
        reachable: true,
        paused: live.paused
      }
    }
    return {
      ...b,
      reachable: false,
      paused: false
    }
  })

  for (const live of liveByName.values()) {
    if ((live.id && matchedIds.has(live.id)) || matchedNames.has(live.name.toLowerCase())) continue
    merged.push({
      slug: live.id || live.name,
      id: live.id || null,
      name: live.name,
      agent: live.agent,
      reachable: true,
      paused: live.paused
    })
  }

  merged.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return merged
}

export function parseBotToolsMcpStatus(raw: unknown): {
  hostMcpEnabled: boolean | null
  hasPluginMcp: boolean | null
} {
  if (!raw || typeof raw !== 'object') {
    return { hostMcpEnabled: null, hasPluginMcp: null }
  }
  const res = ((raw as { result?: unknown }).result ?? raw) as {
    hostMcpServers?: unknown
    own?: Array<{ name?: unknown }>
    inherited?: Array<{ name?: unknown }>
  }
  if (!res || typeof res !== 'object') {
    return { hostMcpEnabled: null, hasPluginMcp: null }
  }

  const hostMcpEnabled =
    typeof res.hostMcpServers === 'boolean' ? res.hostMcpServers : null

  const matchesPlugin = (list: unknown): boolean => {
    if (!Array.isArray(list)) return false
    return list.some((item) => {
      if (!item || typeof item !== 'object') return false
      const name = typeof (item as { name?: unknown }).name === 'string'
        ? (item as { name: string }).name.toLowerCase()
        : ''
      return name === 'agent-model-switch' || name.startsWith('agent-model-switch_')
    })
  }

  const hasExplicit = matchesPlugin(res.own) || matchesPlugin(res.inherited)
  const hasPluginMcp =
    hasExplicit || hostMcpEnabled === true
      ? true
      : hostMcpEnabled === false
        ? false
        : null

  return { hostMcpEnabled, hasPluginMcp }
}

async function enrichBotsWithMcpStatus(
  bots: DiscoveredBot[],
  deps: DiscoveryDeps,
  previousBots?: DiscoveredBot[]
): Promise<DiscoveredBot[]> {
  const prevBySlug = new Map<string, DiscoveredBot>()
  for (const b of previousBots ?? []) {
    prevBySlug.set(b.slug, b)
  }

  return Promise.all(
    bots.map(async (b) => {
      if (b.reachable === false || b.paused === true) {
        return b
      }
      const queryName = b.name || b.slug
      try {
        const raw = await deps.runOrcaJson(
          ['bot', 'tools', '--bot', queryName, '--json'],
          6_000
        )
        const parsed = parseBotToolsMcpStatus(raw)
        if (parsed.hasPluginMcp !== null || parsed.hostMcpEnabled !== null) {
          return {
            ...b,
            hostMcpEnabled: parsed.hostMcpEnabled,
            hasPluginMcp: parsed.hasPluginMcp
          }
        }
      } catch {
        // Non-fatal: fall back to previously known status or null
      }
      const prev = prevBySlug.get(b.slug)
      return {
        ...b,
        hostMcpEnabled: prev?.hostMcpEnabled ?? b.hostMcpEnabled ?? null,
        hasPluginMcp: prev?.hasPluginMcp ?? b.hasPluginMcp ?? null
      }
    })
  )
}

export async function refreshBotMcpStatuses(
  deps: DiscoveryDeps,
  previousBots?: DiscoveredBot[]
): Promise<DiscoveredBot[]> {
  const [botsRes, botListRes] = await Promise.all([
    deps.discoverBots().catch(() => previousBots ?? []),
    deps.runOrcaJson(['bot', 'list', '--json'], 8_000).catch(() => null)
  ])
  const mergedBots = mergeLiveBots(botsRes, botListRes)
  return enrichBotsWithMcpStatus(mergedBots, deps, previousBots)
}

export async function refreshFullCatalog(
  deps: DiscoveryDeps,
  previous?: CatalogSnapshot | null
): Promise<CatalogSnapshot> {
  const errors: string[] = []

  const [installedRes, modelsRes, botsRes, botListRes, quotaRes] = await Promise.all([
    deps.runOrcaJson(['agent', 'installed', '--json'], 15_000).catch((e: unknown) => {
      errors.push(`agent installed: ${e instanceof Error ? e.message : String(e)}`)
      return null
    }),
    deps.runOrcaJson(['agent', 'models', '--json'], 25_000).catch((e: unknown) => {
      errors.push(`agent models: ${e instanceof Error ? e.message : String(e)}`)
      return null
    }),
    deps.discoverBots().catch((e: unknown) => {
      errors.push(`bots scan: ${e instanceof Error ? e.message : String(e)}`)
      return previous?.bots ?? []
    }),
    deps.runOrcaJson(['bot', 'list', '--json'], 15_000).catch(() => null),
    fetchQuotaReadings(deps).catch(() => ({ readings: [] as QuotaReading[], error: null }))
  ])

  const parsedAgents =
    installedRes || modelsRes ? parseInstalledAndModels(installedRes, modelsRes) : []
  const agents = parsedAgents.length > 0 ? parsedAgents : (previous?.agents ?? [])
  const quotaWindows = mergeQuotaWindowDescriptors(quotaRes.readings)
  const mergedBots = mergeLiveBots(botsRes, botListRes)
  const enrichedBots = await enrichBotsWithMcpStatus(mergedBots, deps, previous?.bots)

  return {
    agents,
    bots: enrichedBots,
    quotaWindows: quotaWindows.length > 0 ? quotaWindows : DEFAULT_QUOTA_WINDOWS,
    fetchedAt: Date.now(),
    lastError: errors.length > 0 ? errors.join('; ') : null
  }
}
