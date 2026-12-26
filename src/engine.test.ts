import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, test } from 'orca/testing'
import {
  DEFAULT_QUOTA_WINDOWS,
  defaultQuotaTriggerForAgent,
  evaluateTaskFallbacks,
  isInScheduleWindow,
  parseOrcaRateLimits
} from './auto-switch'
import { syncLocalRuntimeMirror } from './discovery'
import { formatRoutingSummaryText } from './mcp-core'
import { buildDefaultState, formatWorkerCliArgs, resolveBotRouting, sanitizeState } from './routing'
import type { CatalogSnapshot, RuntimeMirrorSnapshot } from './types'

const MOCK_CATALOG: CatalogSnapshot = {
  agents: [
    {
      id: 'codex',
      name: 'Codex',
      models: [
        {
          id: 'gpt-6.2-sol',
          label: 'GPT-6.2-Sol',
          isDefault: true,
          defaultEffort: 'xhigh',
          efforts: [
            { value: 'low', label: 'Low' },
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
            { value: 'xhigh', label: 'Extra High' }
          ]
        },
        {
          id: 'gpt-6.3-astra',
          label: 'GPT-6.3-Astra',
          efforts: [{ value: 'high', label: 'High' }, { value: 'xhigh', label: 'Extra High' }]
        },
        {
          id: 'gpt-6.1-terra',
          label: 'GPT-6.1 Terra',
          efforts: [{ value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]
        }
      ]
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      models: [
        {
          id: 'opencode-go/deepseek-v4.1-flash',
          label: 'DeepSeek V4.1 Flash',
          isDefault: true,
          efforts: []
        }
      ]
    },
    {
      id: 'antigravity',
      name: 'Antigravity',
      isDefault: true,
      models: [
        {
          id: 'gemini-4-neon',
          label: 'Gemini Neon',
          isDefault: true,
          defaultEffort: 'high',
          efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }]
        }
      ]
    }
  ],
  bots: [
    { slug: 'architect-bot', id: 'bot-uuid-arch', name: '架构师 Bot', agent: 'antigravity', reachable: true, paused: false },
    { slug: 'design-bot', id: 'bot-uuid-design', name: '设计师 Bot', agent: 'antigravity', reachable: true, paused: false }
  ],
  quotaWindows: DEFAULT_QUOTA_WINDOWS,
  fetchedAt: 1700000000000,
  lastError: null
}

test('resolves global defaults, per-bot overrides, custom tasks, and fallback passthrough', () => {
  const state = buildDefaultState(MOCK_CATALOG, 1700000000000)
  state.botOverrides['architect-bot'] = {
    botSlug: 'architect-bot',
    botId: 'bot-uuid-arch',
    botName: '架构师 Bot',
    inheritGlobal: true,
    overrides: {
      'main-dev': {
        agent: 'codex',
        model: 'gpt-6.2-sol',
        effort: 'high',
        fallback: {
          enabled: true,
          agent: 'antigravity',
          model: 'gemini-4-neon',
          effort: 'high',
          mode: 'force-fallback',
          conditionText: '首选限流时降级'
        },
        notes: '主力开发优先降级测试'
      }
    },
    customRoutes: [
      {
        id: 'custom-batch',
        taskKey: 'content-batch',
        label: '批量题库生成',
        description: '大批量内容脚本生成',
        agent: 'opencode',
        model: 'opencode-go/deepseek-v4.1-flash',
        effort: 'high',
        enabled: true
      }
    ]
  }

  // Bot matched by display name with manual force-fallback active
  const r1 = resolveBotRouting(state, MOCK_CATALOG, { bot: '架构师 Bot', task: 'main-dev' })
  assert.equal(r1.bot.matched, true)
  assert.equal(r1.matchedRoute?.source, 'override')
  assert.equal(r1.matchedRoute?.activeSlot, 'fallback')
  assert.equal(r1.matchedRoute?.activeSource, 'manual')
  assert.equal(r1.matchedRoute?.agent, 'antigravity')
  assert.equal(r1.matchedRoute?.model, 'gemini-4-neon')
  assert.equal(r1.matchedRoute?.primary.agent, 'codex')
  assert.equal(r1.matchedRoute?.cliArgs, '--agent antigravity --model gemini-4-neon --effort high')

  // Bot matched by workspace path & custom route
  const r2 = resolveBotRouting(state, MOCK_CATALOG, {
    bot: '/Users/demo/.orca/bots/architect-bot',
    task: '题库生成'
  })
  assert.equal(r2.matchedRoute?.source, 'bot-custom')
  assert.equal(r2.matchedRoute?.taskKey, 'content-batch')

  // Unmodified bot inherits global primary + fallback metadata
  const r3 = resolveBotRouting(state, MOCK_CATALOG, { bot: '设计师 Bot', task: 'main-dev' })
  assert.equal(r3.matchedRoute?.source, 'global')
  assert.equal(r3.matchedRoute?.activeSlot, 'primary')
  assert.equal(r3.matchedRoute?.agent, 'codex')
  assert.equal(r3.matchedRoute?.fallback?.agent, 'opencode')
})

test('CLI arg formatter safely quotes special characters and defaultQuotaTrigger matches provider', () => {
  assert.equal(
    formatWorkerCliArgs({ agent: 'codex', model: 'gpt 6.2/test', effort: 'high' }),
    "--agent codex --model 'gpt 6.2/test' --effort high"
  )
  assert.equal(formatWorkerCliArgs({ agent: 'codex', model: '', effort: 'high' }), '--agent codex')

  const codexTrig = defaultQuotaTriggerForAgent('codex', DEFAULT_QUOTA_WINDOWS)
  assert.equal(codexTrig.provider, 'codex')
  assert.equal(codexTrig.window, 'session')
  assert.equal(codexTrig.enabled, true)

  const agTrig = defaultQuotaTriggerForAgent('antigravity', DEFAULT_QUOTA_WINDOWS)
  assert.equal(agTrig.provider, 'antigravity')
  assert.equal(agTrig.window, 'gemini-5h')
})

test('parseOrcaRateLimits extracts codex, opencode-go and antigravity buckets accurately', () => {
  const raw = {
    codex: {
      provider: 'codex',
      updatedAt: 1700000000000,
      session: { usedPercent: 96, resetsAt: 1700010000000 },
      weekly: { usedPercent: 42, resetsAt: 1700500000000 }
    },
    'opencode-go': {
      provider: 'opencode-go',
      updatedAt: 1700000000000,
      session: { usedPercent: 18, resetsAt: 1700010000000 },
      monthly: { usedPercent: 51, resetsAt: 1702000000000 }
    },
    antigravity: {
      provider: 'antigravity',
      updatedAt: 1700000000000,
      buckets: [
        {
          id: 'gemini',
          label: 'Gemini',
          session: { usedPercent: 30, resetsAt: 1700010000000 },
          weekly: { usedPercent: 20, resetsAt: 1700500000000 }
        }
      ]
    }
  }

  const parsed = parseOrcaRateLimits(raw)
  assert.equal(parsed.find((r) => r.provider === 'codex' && r.window === 'session')?.usedPercent, 96)
  assert.equal(parsed.find((r) => r.provider === 'opencode-go' && r.window === 'monthly')?.usedPercent, 51)
  assert.equal(parsed.find((r) => r.provider === 'antigravity' && r.window === 'gemini-5h')?.usedPercent, 30)
})

test('evaluateTaskFallbacks switches only affected provider tasks, auto-restores when unmet, and respects manual modes', () => {
  const t0 = 1700000000000
  const state = buildDefaultState(MOCK_CATALOG, t0)
  // Lock visual-qa on primary manually so even when Codex hits 98%, visual-qa stays on primary
  const visualRoute = state.globalRoutes.find((r) => r.taskKey === 'visual-qa')!
  visualRoute.fallback!.mode = 'force-primary'

  const highCodexReadings = [
    { provider: 'codex', window: 'session', label: 'Codex · 5小时窗口', usedPercent: 98, resetsAt: null, updatedAt: t0 },
    { provider: 'antigravity', window: 'gemini-5h', label: 'Antigravity · Gemini 5小时', usedPercent: 20, resetsAt: null, updatedAt: t0 }
  ]

  const res1 = evaluateTaskFallbacks(state, highCodexReadings, t0 + 1000)
  assert.equal(res1.changed, true)

  // main-dev (Codex primary, auto) switched to OpenCode fallback
  const devResolved = resolveBotRouting(res1.nextState, MOCK_CATALOG, { task: 'main-dev' })
  assert.equal(devResolved.matchedRoute?.activeSlot, 'fallback')
  assert.equal(devResolved.matchedRoute?.agent, 'opencode')

  // ui-design (Antigravity primary at 20%) stayed on primary!
  const uiResolved = resolveBotRouting(res1.nextState, MOCK_CATALOG, { task: 'ui-design' })
  assert.equal(uiResolved.matchedRoute?.activeSlot, 'primary')
  assert.equal(uiResolved.matchedRoute?.agent, 'antigravity')

  // visual-qa (manually locked on primary) stayed on primary!
  const visualResolved = resolveBotRouting(res1.nextState, MOCK_CATALOG, { task: 'visual-qa' })
  assert.equal(visualResolved.matchedRoute?.activeSlot, 'primary')

  // As soon as Codex drops below the 95% trigger threshold -> condition is unmet, auto-restores immediately!
  const recoveredReadings = [
    { provider: 'codex', window: 'session', label: 'Codex · 5小时窗口', usedPercent: 40, resetsAt: null, updatedAt: t0 + 60_000 }
  ]
  const res2 = evaluateTaskFallbacks(res1.nextState, recoveredReadings, t0 + 60_000)
  assert.equal(res2.changed, true)
  assert.equal(
    resolveBotRouting(res2.nextState, MOCK_CATALOG, { task: 'main-dev' }).matchedRoute?.activeSlot,
    'primary'
  )
})

test('sanitizeState seamlessly migrates legacy V1 multi-preset state into V2 per-task fallbacks', () => {
  const legacyV1 = {
    schemaVersion: 1,
    activePresetId: 'preset-primary',
    presets: [
      {
        id: 'preset-primary',
        name: '日常三池主力',
        globalRoutes: [
          { id: 'r1', taskKey: 'main-dev', label: '主力开发', agent: 'codex', model: 'gpt-6.2-sol', effort: 'high', enabled: true }
        ],
        botOverrides: {}
      },
      {
        id: 'preset-codex-saver',
        name: '省流备选',
        globalRoutes: [
          { id: 'r2', taskKey: 'main-dev', label: '主力开发', agent: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', effort: 'high', enabled: true }
        ],
        botOverrides: {}
      }
    ],
    autoSwitch: { enabled: true, rules: [] },
    botNotifiedAt: { 'architect-bot': 1700000000000 }
  }

  const migrated = sanitizeState(legacyV1, MOCK_CATALOG)
  assert.equal(migrated.schemaVersion, 2)
  assert.equal(migrated.globalRoutes.length, 1)
  assert.equal(migrated.globalRoutes[0].agent, 'codex')
  assert.equal(migrated.globalRoutes[0].fallback?.enabled, true)
  assert.equal(migrated.globalRoutes[0].fallback?.agent, 'opencode')
  assert.equal(migrated.globalRoutes[0].fallback?.quotaTrigger?.provider, 'codex')
  assert.equal(migrated.botNotifiedAt?.['architect-bot'], 1700000000000)
})

test('standalone MCP server serves live primary & fallback routing over stdio', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ams-mcp-v2-test-'))
  try {
    const state = buildDefaultState(MOCK_CATALOG, 1700000000000)
    const snapshot: RuntimeMirrorSnapshot = {
      schemaVersion: 2,
      writtenAt: Date.now(),
      state,
      catalog: MOCK_CATALOG
    }
    const status = await syncLocalRuntimeMirror(snapshot, tmpDir)
    assert.equal(status.scriptReady, true)
    assert.equal(status.stateMirrorReady, true)

    const scriptPath = path.join(tmpDir, 'mcp-server.mjs')
    const child = spawn(process.execPath, [scriptPath], {
      env: { ...process.env, AMS_DATA_DIR: tmpDir },
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const responses: Array<Record<string, unknown>> = []
    let stdoutBuf = ''
    let resolveNext: ((msg: Record<string, unknown>) => void) | null = null

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8')
      let nl = stdoutBuf.indexOf('\n')
      while (nl >= 0) {
        const line = stdoutBuf.slice(0, nl).trim()
        stdoutBuf = stdoutBuf.slice(nl + 1)
        if (line) {
          const parsed = JSON.parse(line) as Record<string, unknown>
          if (resolveNext) {
            const fn = resolveNext
            resolveNext = null
            fn(parsed)
          } else {
            responses.push(parsed)
          }
        }
        nl = stdoutBuf.indexOf('\n')
      }
    })

    const sendAndWait = (msg: Record<string, unknown>): Promise<Record<string, unknown>> =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('MCP response timeout')), 5000)
        if (responses.length > 0) {
          clearTimeout(timer)
          resolve(responses.shift()!)
          return
        }
        resolveNext = (res) => {
          clearTimeout(timer)
          resolve(res)
        }
        child.stdin.write(`${JSON.stringify(msg)}\n`)
      })

    try {
      const initRes = await sendAndWait({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } }
      })
      assert.equal((initRes.result as { serverInfo: { name: string } }).serverInfo.name, 'agent-model-switch')

      // Notifications (no id) MUST produce zero stdout replies (JSON-RPC 2.0) —
      // previously replying with id:null error broke Antigravity MCP clients on notifications/roots/list_changed.
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/roots/list_changed' })}\n`)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/custom_ping' })}\n`)

      const resList = await sendAndWait({ jsonrpc: '2.0', id: 10, method: 'resources/list' })
      assert.equal(resList.id, 10)
      assert.deepEqual((resList.result as { resources: unknown[] }).resources, [])

      const promptList = await sendAndWait({ jsonrpc: '2.0', id: 11, method: 'prompts/list' })
      assert.equal(promptList.id, 11)
      assert.deepEqual((promptList.result as { prompts: unknown[] }).prompts, [])

      const callRes = await sendAndWait({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'get_worker_routing', arguments: { bot: '架构师 Bot', task: 'main-dev' } }
      })
      assert.equal(callRes.id, 2)
      const sc1 = (callRes.result as { structuredContent: { matchedRoute: { activeSlot: string; agent: string; fallback: { agent: string } } } }).structuredContent
      assert.equal(sc1.matchedRoute.activeSlot, 'primary')
      assert.equal(sc1.matchedRoute.agent, 'codex')
      assert.equal(sc1.matchedRoute.fallback.agent, 'opencode')

      // Hot-switch main-dev to force-fallback in mirror and verify instant live pickup
      const devRoute = state.globalRoutes.find((r) => r.taskKey === 'main-dev')!
      devRoute.fallback!.mode = 'force-fallback'
      await syncLocalRuntimeMirror({ ...snapshot, state, writtenAt: Date.now() }, tmpDir)

      const callRes2 = await sendAndWait({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_worker_routing', arguments: { bot: '架构师 Bot', task: 'main-dev' } }
      })
      const sc2 = (callRes2.result as { structuredContent: { matchedRoute: { activeSlot: string; agent: string } } }).structuredContent
      assert.equal(sc2.matchedRoute.activeSlot, 'fallback')
      assert.equal(sc2.matchedRoute.agent, 'opencode')
    } finally {
      child.kill()
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('evaluateTaskFallbacks supports unified AND/OR quota + schedule conditions and natural MCP summary', () => {
  const state = buildDefaultState(MOCK_CATALOG, 1700000000000)
  const devRoute = state.globalRoutes.find((r) => r.taskKey === 'main-dev')!
  // Expression: (Codex 5h 剩余 <= 10% 且 工作日 09:00-18:00) 或 (Codex 周窗口 剩余 <= 15%)
  devRoute.fallback = {
    enabled: true,
    agent: 'opencode',
    model: 'opencode-go/deepseek-v4.1-flash',
    effort: 'high',
    mode: 'auto',
    conditions: [
      {
        id: 'c1',
        type: 'quota',
        provider: 'codex',
        window: 'session',
        metric: 'remaining',
        thresholdPercent: 90 // remaining <= 10%
      },
      {
        id: 'c2',
        joiner: 'and',
        type: 'schedule',
        days: 'weekdays',
        startTime: '09:00',
        endTime: '18:00'
      },
      {
        id: 'c3',
        joiner: 'or',
        type: 'quota',
        provider: 'codex',
        window: 'weekly',
        metric: 'remaining',
        thresholdPercent: 85 // remaining <= 15%
      }
    ],
    errorReasons: ['rate_limit', 'timeout'],
    conditionText: '上下文超限时改用备选'
  }

  // Verify overnight schedule helper
  const lateNight = new Date(2026, 4, 4, 23, 30).getTime() // Monday 23:30
  const earlyMorning = new Date(2026, 4, 5, 7, 15).getTime() // Tuesday 07:15
  assert.equal(
    isInScheduleWindow({ enabled: true, days: 'weekdays', startTime: '22:00', endTime: '08:00' }, lateNight),
    true
  )
  assert.equal(
    isInScheduleWindow({ enabled: true, days: 'weekdays', startTime: '22:00', endTime: '08:00' }, earlyMorning),
    true
  )

  // Sunday 20:00: 5h breached (95% used -> 5% rem), NOT weekday, weekly healthy (30% used) -> AND clause fails, OR clause fails -> stays primary!
  const sundayEve = new Date(2026, 4, 3, 20, 0).getTime()
  const ev0 = evaluateTaskFallbacks(
    state,
    [
      { provider: 'codex', window: 'session', label: 'Codex · 5小时窗口', usedPercent: 95, resetsAt: null, updatedAt: sundayEve },
      { provider: 'codex', window: 'weekly', label: 'Codex · 周窗口', usedPercent: 30, resetsAt: null, updatedAt: sundayEve }
    ],
    sundayEve
  )
  assert.equal(ev0.nextState.autoMonitor.routeStates['global::main-dev']?.activeSlot ?? 'primary', 'primary')

  // Monday 10:30: 5h breached (92% used -> 8% rem <= 10%) AND weekday 09-18 -> switches to fallback!
  const mondayMorning = new Date(2026, 4, 4, 10, 30).getTime()
  const ev1 = evaluateTaskFallbacks(
    ev0.nextState,
    [
      { provider: 'codex', window: 'session', label: 'Codex · 5小时窗口', usedPercent: 92, resetsAt: null, updatedAt: mondayMorning },
      { provider: 'codex', window: 'weekly', label: 'Codex · 周窗口', usedPercent: 30, resetsAt: null, updatedAt: mondayMorning }
    ],
    mondayMorning
  )
  assert.equal(ev1.changed, true)
  assert.equal(ev1.nextState.autoMonitor.routeStates['global::main-dev']?.activeSlot, 'fallback')
  assert.ok(ev1.nextState.autoMonitor.routeStates['global::main-dev']?.reason?.includes('且'))

  // Monday 19:00 (left 09-18 window): AND clause now false, weekly healthy -> auto-restores to primary immediately!
  const mondayEve = new Date(2026, 4, 4, 19, 0).getTime()
  const ev2 = evaluateTaskFallbacks(
    ev1.nextState,
    [
      { provider: 'codex', window: 'session', label: 'Codex · 5小时窗口', usedPercent: 92, resetsAt: null, updatedAt: mondayEve },
      { provider: 'codex', window: 'weekly', label: 'Codex · 周窗口', usedPercent: 30, resetsAt: null, updatedAt: mondayEve }
    ],
    mondayEve
  )
  assert.equal(ev2.changed, true)
  assert.equal(ev2.nextState.autoMonitor.routeStates['global::main-dev']?.activeSlot, 'primary')

  // Sunday 20:00: 5h healthy, weekly breached (88% used -> 12% rem <= 15%) -> OR clause triggers fallback!
  const ev3 = evaluateTaskFallbacks(
    ev2.nextState,
    [
      { provider: 'codex', window: 'session', label: 'Codex · 5小时窗口', usedPercent: 20, resetsAt: null, updatedAt: sundayEve },
      { provider: 'codex', window: 'weekly', label: 'Codex · 周窗口', usedPercent: 88, resetsAt: null, updatedAt: sundayEve }
    ],
    sundayEve
  )
  assert.equal(ev3.changed, true)
  assert.equal(ev3.nextState.autoMonitor.routeStates['global::main-dev']?.activeSlot, 'fallback')
  assert.ok(ev3.nextState.autoMonitor.routeStates['global::main-dev']?.reason?.includes('剩余 12%'))

  // Verify MCP summary expresses natural AND/OR sentence + error reasons
  const resolved = resolveBotRouting(ev2.nextState, MOCK_CATALOG, { task: 'main-dev' })
  const summary = formatRoutingSummaryText(resolved)
  assert.ok(summary.includes('当 Codex · 5小时窗口 剩余 ≤ 10% 且 处于 工作日 09:00-18:00 或 Codex · 周窗口 剩余 ≤ 15%'))
  assert.ok(summary.includes('触发限流 (429 / Rate Limit)'))
})
