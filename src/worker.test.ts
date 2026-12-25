import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { DiscoveryDeps } from './discovery'
import { MCP_SERVER_NAME } from './mcp-core'
import type { BootstrapPayload, RuntimeMirrorSnapshot } from './types'
import { createWorkerActivate, deactivate } from './worker'

function makeTestDeps(options?: { codexUsedPercent?: number; failBotName?: string }): {
  deps: Partial<DiscoveryDeps>
  mirrors: RuntimeMirrorSnapshot[]
  sentMessages: Array<{ botName: string; prompt: string }>
} {
  const mirrors: RuntimeMirrorSnapshot[] = []
  const sentMessages: Array<{ botName: string; prompt: string }> = []
  const codexPct = options?.codexUsedPercent ?? 25

  const deps: Partial<DiscoveryDeps> = {
    getDataDir: () => '/tmp/ams-mock-dir',
    discoverBots: async () => [
      { slug: 'architect-bot', id: 'bot-1', name: '架构师 Bot', agent: 'antigravity' },
      { slug: 'design-bot', id: 'bot-2', name: '设计师 Bot', agent: 'antigravity' }
    ],
    loadBotAvatars: async () => ({
      'architect-bot': 'data:image/jpeg;base64,/9j/mock'
    }),
    sendBotPrompt: async (botName, prompt) => {
      if (options?.failBotName && botName === options.failBotName) {
        throw new Error('该 Bot 暂无活跃对话')
      }
      sentMessages.push({ botName, prompt })
      return { chatId: `chat-${botName}`, requestId: 'req-1' }
    },
    readFallbackUsageReadings: async () => [],
    runOrcaJson: async (args) => {
      if (args[0] === 'agent' && args[1] === 'installed') {
        return {
          ok: true,
          result: {
            agents: [
              { id: 'codex', name: 'Codex' },
              { id: 'opencode', name: 'OpenCode' },
              { id: 'antigravity', name: 'Antigravity', default: true }
            ]
          }
        }
      }
      if (args[0] === 'agent' && args[1] === 'models') {
        return {
          ok: true,
          result: [
            {
              agent: 'codex',
              models: [
                {
                  id: 'gpt-6.2-sol',
                  label: 'GPT-6.2-Sol',
                  isDefault: true,
                  defaultEffort: 'xhigh',
                  efforts: [{ value: 'high', label: 'High' }, { value: 'xhigh', label: 'Extra High' }]
                }
              ]
            },
            {
              agent: 'opencode',
              models: [{ id: 'opencode-go/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', efforts: [] }]
            },
            {
              agent: 'antigravity',
              models: [
                {
                  id: 'gemini-4-neon',
                  label: 'Gemini Neon',
                  isDefault: true,
                  defaultEffort: 'high',
                  efforts: [{ value: 'high', label: 'High' }]
                }
              ]
            }
          ]
        }
      }
      if (args[0] === 'bot' && args[1] === 'list') {
        return {
          ok: true,
          result: {
            bots: [
              { id: 'bot-1', name: '架构师 Bot', agent: 'antigravity', paused: false },
              { id: 'bot-2', name: '设计师 Bot', agent: 'antigravity', paused: false }
            ]
          }
        }
      }
      if (args[0] === 'account' && args[1] === 'list') {
        return {
          ok: true,
          result: {
            rateLimits: {
              codex: {
                provider: 'codex',
                status: 'ok',
                updatedAt: Date.now(),
                session: { usedPercent: codexPct, resetsAt: Date.now() + 3600_000 }
              }
            }
          }
        }
      }
      return { ok: true, result: {} }
    },
    syncRuntimeMirror: async (snapshot) => {
      mirrors.push(snapshot)
      return {
        serverName: MCP_SERVER_NAME,
        dataDir: '/tmp/ams-mock-dir',
        scriptReady: true,
        stateMirrorReady: true,
        lastSyncedAt: snapshot.writtenAt,
        lastError: null
      }
    }
  }

  return { deps, mirrors, sentMessages }
}

test('worker manages per-task dual models, per-bot overrides, quota failover and reset', async () => {
  const { deps, mirrors } = makeTestDeps({ codexUsedPercent: 98 })
  const host = mockHost({
    capabilities: ['storage:own', 'settings:own', 'notifications:show'],
    settings: {
      autoSwitchPollSeconds: 600,
      notifyOnAutoSwitch: true
    }
  })

  const worker = await mountWorker(
    { default: createWorkerActivate(deps), deactivate },
    { host }
  )

  try {
    const refreshed = (await worker.request('ams.refreshCatalog')) as BootstrapPayload
    assert.equal(refreshed.catalog.agents.length, 3)
    assert.equal(refreshed.catalog.bots.length, 2)
    assert.equal(refreshed.state.schemaVersion, 2)
    assert.ok(refreshed.state.globalRoutes.length >= 4)
    assert.ok(mirrors.length >= 1)

    // Add a per-bot task override with its own fallback
    const overridden = (await worker.request('ams.setBotTaskOverride', {
      botSlug: 'architect-bot',
      botName: '架构师 Bot',
      taskKey: 'main-dev',
      override: {
        agent: 'antigravity',
        model: 'gemini-4-neon',
        effort: 'high',
        fallback: {
          enabled: true,
          agent: 'opencode',
          model: 'opencode-go/deepseek-v4.1-flash',
          effort: 'high',
          mode: 'auto'
        }
      }
    })) as BootstrapPayload
    assert.equal(
      overridden.state.botOverrides['architect-bot']?.overrides['main-dev']?.model,
      'gemini-4-neon'
    )

    // Check quota now: Codex is at 98% >= 95%, so global Codex tasks switch to fallback
    const checkRes = (await worker.request('ams.checkQuotaNow')) as {
      changed: boolean
      state: BootstrapPayload['state']
    }
    assert.equal(checkRes.changed, true)
    assert.equal(checkRes.state.autoMonitor.routeStates['global::main-dev']?.activeSlot, 'fallback')

    // For unmodified bot (设计师 Bot), main-dev now resolves to OpenCode fallback!
    const lookupDesign = await worker.request('ams.simulateLookup', {
      bot: '设计师 Bot',
      task: 'main-dev'
    })
    assert.equal((lookupDesign as { matchedRoute: { activeSlot: string; agent: string } }).matchedRoute.activeSlot, 'fallback')
    assert.equal((lookupDesign as { matchedRoute: { agent: string } }).matchedRoute.agent, 'opencode')

    // For 架构师 Bot (overridden to Antigravity), main-dev stays on primary Gemini Neon!
    const lookupArch = await worker.request('ams.simulateLookup', {
      bot: '架构师 Bot',
      task: 'main-dev'
    })
    assert.equal((lookupArch as { matchedRoute: { activeSlot: string; model: string } }).matchedRoute.activeSlot, 'primary')
    assert.equal((lookupArch as { matchedRoute: { model: string } }).matchedRoute.model, 'gemini-4-neon')

    // Reset all fallbacks restores global::main-dev back to primary
    const resetRes = (await worker.request('ams.resetAllFallbacks')) as BootstrapPayload
    assert.equal(Object.keys(resetRes.state.autoMonitor.routeStates).length, 0)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('worker sends MCP migration prompt to selected bots and returns avatars cleanly', async () => {
  const { deps, sentMessages } = makeTestDeps({ failBotName: '设计师 Bot' })
  const host = mockHost({
    capabilities: ['storage:own', 'settings:own', 'notifications:show'],
    settings: {
      autoSwitchPollSeconds: 600,
      notifyOnAutoSwitch: true
    }
  })

  const worker = await mountWorker({ default: createWorkerActivate(deps), deactivate }, { host })
  try {
    const refreshed = (await worker.request('ams.refreshCatalog')) as BootstrapPayload
    assert.equal(refreshed.catalog.bots.every((b) => b.reachable === true), true)

    const notifyRes = (await worker.request('ams.notifyBots', {
      botSlugs: ['architect-bot', 'design-bot'],
      prompt: '请清理旧规则并改用 get_worker_routing'
    })) as {
      sentCount: number
      failedCount: number
      results: Array<{ botSlug: string; ok: boolean; error: string | null }>
      payload: BootstrapPayload
    }

    assert.equal(notifyRes.sentCount, 1)
    assert.equal(notifyRes.failedCount, 1)
    assert.equal(sentMessages.length, 1)
    assert.equal(sentMessages[0].botName, '架构师 Bot')
    assert.equal(notifyRes.results[0].ok, true)
    assert.equal(notifyRes.results[1].ok, false)
    assert.ok(typeof notifyRes.payload.state.botNotifiedAt?.['architect-bot'] === 'number')
    assert.equal(notifyRes.payload.state.botNotifiedAt?.['design-bot'], undefined)

    const avatarsRes = (await worker.request('ams.getBotAvatars')) as {
      avatars: Record<string, string>
    }
    assert.equal(avatarsRes.avatars['architect-bot'], 'data:image/jpeg;base64,/9j/mock')
  } finally {
    await worker.deactivate()
  }
})
