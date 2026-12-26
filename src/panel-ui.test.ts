import { assert, test } from 'orca/testing'
import {
  formatWindowLabelLocalized,
  MESSAGES,
  resolveLanguage,
  setLanguage
} from '../panel/i18n.mjs'
import {
  BOT_PROMPT_SNIPPET,
  buildBotPills,
  buildCopyableRouteSources,
  COMMON_TASK_TEMPLATES,
  countAllActiveFallbacks,
  countBotCustomizations,
  defaultQuotaTriggerForAgent,
  escapeHtml,
  filterModels,
  formatEffortShort,
  formatModelProviderSub,
  formatShortModelName,
  formatTriggerBadgeSummary,
  getActiveBots,
  getBotConnectionStatus,
  getBotPromptSnippet,
  getCommonTaskTemplates,
  GLOBAL_SCOPE,
  parseBotAvatarSpec,
  providerLogoKey,
  resolveRouteEffectiveSlot,
  sortBotsByConnectionStatus,
  summarizeBotConnections
} from '../panel/view-model.mjs'
import { DEFAULT_QUOTA_WINDOWS } from './auto-switch'
import { parseBotToolsMcpStatus } from './discovery'
import { buildDefaultState } from './routing'
import type { CatalogSnapshot } from './types'

const CATALOG: CatalogSnapshot = {
  agents: [
    {
      id: 'codex',
      name: 'Codex',
      models: [
        {
          id: 'gpt-6.2-sol',
          label: 'GPT-6.2-Sol',
          isDefault: true,
          defaultEffort: 'high',
          efforts: [{ value: 'high', label: 'High' }, { value: 'xhigh', label: 'Extra High' }]
        }
      ]
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      models: [
        {
          id: 'opencode-go/deepseek-v4.1-flash',
          label: 'Alibaba Token Plan (China) / DeepSeek V4.1 Flash',
          isDefault: true,
          efforts: []
        }
      ]
    }
  ],
  bots: [
    { slug: 'architect-bot', id: 'b1', name: '架构师 Bot', agent: 'antigravity', reachable: true, paused: false },
    { slug: 'design-bot', id: 'b2', name: '设计师 Bot', agent: 'antigravity', reachable: true, paused: false }
  ],
  quotaWindows: DEFAULT_QUOTA_WINDOWS,
  fetchedAt: 1700000000000,
  lastError: null
}

test('view-model trims verbose provider prefixes, filters models, and resolves fallback slots', () => {
  assert.equal(
    formatShortModelName(CATALOG, 'opencode', 'opencode-go/deepseek-v4.1-flash'),
    'DeepSeek V4.1 Flash'
  )
  assert.equal(
    formatModelProviderSub(CATALOG, 'opencode', CATALOG.agents[1].models[0]),
    'Alibaba Token Plan (China)'
  )
  assert.equal(formatModelProviderSub(CATALOG, 'codex', CATALOG.agents[0].models[0]), 'Codex')
  assert.equal(
    formatModelProviderSub(CATALOG, 'dsh', {
      id: '["deepseek-official","deepseek-v4-flash"]',
      label: 'deepseek-v4-flash'
    }),
    'deepseek-official'
  )
  assert.ok(COMMON_TASK_TEMPLATES.length >= 10)
  assert.equal(formatShortModelName(CATALOG, 'codex', 'gpt-6.2-sol'), 'GPT-6.2-Sol')
  assert.equal(formatEffortShort('medium'), 'Med')
  assert.equal(formatEffortShort('xhigh'), 'XHigh')

  const hits = filterModels(CATALOG, 'opencode', 'opencode-go')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].id, 'opencode-go/deepseek-v4.1-flash')

  const state = buildDefaultState(CATALOG, 1700000000000)
  const devRoute = state.globalRoutes.find((r) => r.taskKey === 'main-dev')!
  assert.equal(resolveRouteEffectiveSlot(state, 'global::main-dev', devRoute).activeSlot, 'primary')
  assert.equal(countAllActiveFallbacks(state), 0)

  devRoute.fallback!.mode = 'force-fallback'
  assert.equal(resolveRouteEffectiveSlot(state, 'global::main-dev', devRoute).activeSlot, 'fallback')
  assert.equal(countAllActiveFallbacks(state), 1)
})

test('view-model builds active bot pills, parses avatars/logos, and defaults quota triggers', () => {
  const state = buildDefaultState(CATALOG, 1700000000000)
  state.botOverrides['architect-bot'] = {
    botSlug: 'architect-bot',
    botName: '架构师 Bot',
    inheritGlobal: true,
    overrides: {
      'main-dev': { agent: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', effort: 'high' }
    },
    customRoutes: [
      {
        id: 'custom-1',
        taskKey: 'code-review',
        label: '专属盲审',
        agent: 'codex',
        model: 'gpt-6.2-sol',
        effort: 'high',
        enabled: true
      }
    ]
  }

  assert.equal(countBotCustomizations(state, 'architect-bot'), 2)
  assert.equal(countBotCustomizations(state, 'design-bot'), 0)

  const pills = buildBotPills(state, CATALOG)
  assert.equal(pills[0].slug, GLOBAL_SCOPE)
  assert.equal(pills.find((p) => p.slug === 'architect-bot')?.customized, true)
  assert.equal(pills.find((p) => p.slug === 'design-bot')?.customized, false)

  // Copyable sources must ONLY include other bots' exclusive custom tasks (never global/inherited tasks)
  const copySources = buildCopyableRouteSources(state, CATALOG, 'design-bot')
  assert.equal(copySources.length, 1)
  assert.equal(copySources[0].slug, 'architect-bot')
  assert.equal(copySources[0].routes.length, 1)
  assert.equal(copySources[0].routes[0].tag, '专属')
  assert.equal(copySources[0].routes[0].route.label, '专属盲审')
  assert.equal(buildCopyableRouteSources(state, CATALOG, 'architect-bot').length, 0)
  assert.equal(escapeHtml('<script>"a&b"</script>'), '&lt;script&gt;&quot;a&amp;b&quot;&lt;/script&gt;')

  assert.ok(BOT_PROMPT_SNIPPET.includes('SOUL.md'))
  assert.ok(BOT_PROMPT_SNIPPET.includes('MEMORY.md'))
  assert.ok(BOT_PROMPT_SNIPPET.includes('orca bot memory forget'))
  assert.ok(BOT_PROMPT_SNIPPET.includes('get_worker_routing'))

  assert.equal(providerLogoKey('codex'), 'codex')
  assert.equal(providerLogoKey('opencode-go'), 'opencode')
  assert.equal(providerLogoKey('antigravity'), 'antigravity')
  assert.equal(providerLogoKey('dsh'), 'deepseek')
  assert.equal(providerLogoKey('claude'), 'claude')
  assert.equal(providerLogoKey('cline'), 'cline')
  assert.equal(providerLogoKey('qwen-code'), 'qwen-code')
  assert.equal(providerLogoKey('kiro'), 'kiro')
  assert.equal(providerLogoKey('trae'), 'trae')
  assert.equal(providerLogoKey('unknown-provider'), 'other')

  assert.deepEqual(parseBotAvatarSpec('mascot:H1'), { kind: 'mascot', id: 'H1' })
  assert.deepEqual(parseBotAvatarSpec('mascot:L2'), { kind: 'mascot', id: 'L2' })
  assert.deepEqual(parseBotAvatarSpec('upload:abc123'), { kind: 'upload', version: 'abc123' })
  assert.deepEqual(parseBotAvatarSpec('🚀'), { kind: 'emoji', emoji: '🚀' })
  assert.equal(parseBotAvatarSpec('mascot:UNKNOWN'), null)

  assert.equal(defaultQuotaTriggerForAgent('codex', DEFAULT_QUOTA_WINDOWS).provider, 'codex')
  assert.equal(defaultQuotaTriggerForAgent('antigravity', DEFAULT_QUOTA_WINDOWS).window, 'gemini-5h')

  const mixedCatalog = {
    ...CATALOG,
    bots: [
      { slug: 'active-bot', id: 'b1', name: '在线 Bot', agent: 'antigravity', reachable: true, paused: false },
      { slug: 'closed-bot', id: 'b2', name: '已关闭 Bot', agent: 'hermes', reachable: false, paused: false },
      { slug: 'paused-bot', id: 'b3', name: '已暂停 Bot', agent: 'codex', reachable: true, paused: true }
    ]
  }
  assert.equal(getActiveBots(mixedCatalog).length, 1)
  const activePills = buildBotPills(state, mixedCatalog)
  assert.equal(activePills.some((p) => p.slug === 'active-bot'), true)
  assert.equal(activePills.some((p) => p.slug === 'closed-bot'), false)
  assert.equal(activePills.some((p) => p.slug === 'paused-bot'), false)
})

test('bot MCP readiness parsing and 3-state connection classification work accurately', () => {
  assert.deepEqual(
    parseBotToolsMcpStatus({ result: { hostMcpServers: true, own: [], inherited: [] } }),
    { hostMcpEnabled: true, hasPluginMcp: true }
  )
  assert.deepEqual(
    parseBotToolsMcpStatus({ result: { hostMcpServers: false, own: [], inherited: [{ name: '1password' }] } }),
    { hostMcpEnabled: false, hasPluginMcp: false }
  )
  assert.deepEqual(
    parseBotToolsMcpStatus({
      result: { hostMcpServers: false, own: [{ name: 'agent-model-switch' }], inherited: [] }
    }),
    { hostMcpEnabled: false, hasPluginMcp: true }
  )

  const state = buildDefaultState(CATALOG, 1700000000000)
  state.botNotifiedAt = {
    'bot-connected': 1700000100000,
    'bot-nomcp': 1700000100000
  }
  const catWithMcp: CatalogSnapshot = {
    ...CATALOG,
    bots: [
      { slug: 'bot-connected', id: 'b1', name: 'Bot A', agent: 'antigravity', reachable: true, paused: false, hostMcpEnabled: true, hasPluginMcp: true },
      { slug: 'bot-notify', id: 'b2', name: 'Bot B', agent: 'antigravity', reachable: true, paused: false, hostMcpEnabled: true, hasPluginMcp: true },
      { slug: 'bot-nomcp', id: 'b3', name: 'Bot C', agent: 'antigravity', reachable: true, paused: false, hostMcpEnabled: false, hasPluginMcp: false }
    ]
  }

  assert.equal(getBotConnectionStatus(catWithMcp.bots[0], state), 'connected')
  assert.equal(getBotConnectionStatus(catWithMcp.bots[1], state), 'needs-notify')
  // Even if previously notified, missing host MCP MUST classify as needs-mcp
  assert.equal(getBotConnectionStatus(catWithMcp.bots[2], state), 'needs-mcp')

  const summary = summarizeBotConnections(state, catWithMcp)
  assert.deepEqual(summary, {
    total: 3,
    connected: 1,
    needsNotify: 1,
    needsMcp: 1,
    mcpReadyCount: 2
  })

  const pills = buildBotPills(state, catWithMcp)
  assert.equal(pills.find((p) => p.slug === 'bot-connected')?.connectionStatus, 'connected')
  assert.equal(pills.find((p) => p.slug === 'bot-notify')?.connectionStatus, 'needs-notify')
  assert.equal(pills.find((p) => p.slug === 'bot-nomcp')?.connectionStatus, 'needs-mcp')

  const unsorted = [catWithMcp.bots[2], catWithMcp.bots[1], catWithMcp.bots[0]]
  const sorted = sortBotsByConnectionStatus(unsorted, state)
  assert.deepEqual(
    sorted.map((b) => b.slug),
    ['bot-connected', 'bot-notify', 'bot-nomcp']
  )
})

test('i18n auto-detects Orca locale, supports manual overrides, and has complete zh/en keys', () => {
  assert.equal(resolveLanguage('auto', 'zh-CN', 'en-US'), 'zh')
  assert.equal(resolveLanguage('auto', 'zh-TW', 'en-US'), 'zh')
  assert.equal(resolveLanguage('auto', 'en-US', 'zh-CN'), 'en')
  assert.equal(resolveLanguage('auto', 'ja-JP', 'en-US'), 'en')
  assert.equal(resolveLanguage('en', 'zh-CN', 'zh-CN'), 'en')
  assert.equal(resolveLanguage('zh-CN', 'en-US', 'en-US'), 'zh')

  // Every zh key must have a corresponding en translation and vice versa
  const zhKeys = Object.keys(MESSAGES.zh).sort()
  const enKeys = Object.keys(MESSAGES.en).sort()
  assert.deepEqual(enKeys, zhKeys)

  assert.equal(formatWindowLabelLocalized('Codex · 5小时窗口', 'en'), 'Codex · 5h window')
  assert.equal(formatWindowLabelLocalized('Antigravity · Gemini 周窗口', 'en'), 'Antigravity · Gemini Weekly')

  try {
    setLanguage('en')
    const state = buildDefaultState(CATALOG, 1700000000000)
    const pills = buildBotPills(state, CATALOG)
    assert.equal(pills[0].name, 'Universal Rules')
    assert.ok(getBotPromptSnippet('en').includes('get_worker_routing'))
    assert.ok(getCommonTaskTemplates('en').some((x) => x.label === 'Core Engineering'))

    const badge = formatTriggerBadgeSummary(CATALOG, {
      enabled: true,
      agent: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      mode: 'auto',
      conditions: [
        { id: 'c1', type: 'quota', provider: 'codex', window: 'session', metric: 'remaining', thresholdPercent: 95 }
      ]
    })
    assert.equal(badge.label, '5h ≤5%')
  } finally {
    setLanguage('zh')
  }
})
