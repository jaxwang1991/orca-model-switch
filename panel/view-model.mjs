// Pure view-model helpers for Agent Model Switch HTML panel (v0.2 per-task primary & fallback model).
// Zero DOM / Node dependencies so both panel/app.js and unit tests can import directly.

export const GLOBAL_SCOPE = '__global__'

export const DEFAULT_FALLBACK_CONDITION_TEXT =
  '当首选供应商额度不足、触发限流或连续报错时，改用备选模型。'

export const COMMON_TASK_TEMPLATES = [
  {
    taskKey: 'light-routine',
    label: '轻量常规',
    description: '只读快查、改配置、盯 CI、批量脚本与常规整理'
  },
  {
    taskKey: 'main-dev',
    label: '主力工程开发',
    description: '常规前后端功能开发、接口与数据库改动、重构与补单测'
  },
  {
    taskKey: 'core-arch',
    label: '核心攻坚与架构',
    description: '底层架构设计、并发与安全难题、复杂系统重构与性能调优'
  },
  {
    taskKey: 'code-review',
    label: '代码盲审与终审',
    description: 'PR 代码审查、逻辑漏洞与回归风险排查、上线前质量把关'
  },
  {
    taskKey: 'bug-fix',
    label: 'Bug 排查与修复',
    description: '故障复现、日志与堆栈根因定位、最小改动修复并补回归测试'
  },
  {
    taskKey: 'ui-design',
    label: '创意 UI 与前端美学',
    description: '视觉体系、页面设计、交互动效与前端组件细节打磨'
  },
  {
    taskKey: 'visual-qa',
    label: '截图走查与界面挑刺',
    description: '实机截图验收、浏览器巡检、响应式布局与像素级对齐检查'
  },
  {
    taskKey: 'docs-writing',
    label: '文档与知识整理',
    description: 'README、接口文档、技术方案、变更日志与复盘纪要整理'
  },
  {
    taskKey: 'auto-testing',
    label: '自动化测试与 QA',
    description: '单元测试、集成与端到端测试编写、边界用例与覆盖率补齐'
  },
  {
    taskKey: 'devops-deploy',
    label: '运维部署与脚本',
    description: 'CI/CD 流水线、Docker/发布脚本、服务器排障与环境配置'
  },
  {
    taskKey: 'batch-content',
    label: '数据与内容批处理',
    description: '数据清洗转换、批量文案/题库生成、结构化信息抽取'
  },
  {
    taskKey: 'tech-research',
    label: '方案调研与技术选型',
    description: '源码与开源方案调研、竞品对比、可行性分析与选型报告'
  }
]

export const ORCA_BOT_MASCOT_IDS = new Set([
  'A1',
  'B1',
  'D1',
  'E1',
  'F1',
  'G1',
  'H1',
  'H2',
  'I1',
  'J1',
  'K2',
  'L2',
  'M1',
  'N1',
  'O1',
  'P3',
  'Q1',
  'R3',
  'S2',
  'T1'
])

export function parseBotAvatarSpec(raw) {
  if (typeof raw !== 'string') return null
  const val = raw.trim()
  if (!val) return null
  if (val.startsWith('mascot:')) {
    const id = val.slice('mascot:'.length)
    return ORCA_BOT_MASCOT_IDS.has(id) ? { kind: 'mascot', id } : null
  }
  if (val.startsWith('upload:')) {
    const version = val.slice('upload:'.length)
    return version ? { kind: 'upload', version } : null
  }
  return { kind: 'emoji', emoji: val }
}

export const BOT_PROMPT_SNIPPET = [
  '请立即更新你的工作规则与记忆，将「派遣 worker 时选择供应商、模型和推理强度」的策略彻底迁移到内置只读 MCP 插件 `agent-model-switch`：',
  '',
  '1. 彻底删除旧的静态模型规定（不要新旧并存造成干扰）：',
  '   - 检查你的 `SOUL.md`、`MEMORY.md` 以及 `memory/` 下的所有笔记文件；',
  '   - 凡是原先写死的“派遣 worker 时根据任务选哪家供应商、哪个模型、什么推理强度（`--agent` / `--model` / `--effort`）”相关条款、映射表或备选方案，请全部直接删除清理，不要与新规则并存；',
  '   - 删除 `MEMORY.md` 中的旧条目时，请务必按 Orca 规范执行 `orca bot memory forget --fact \'<原条目全文>\'`（直接编辑该文件会被 Orca 自动还原）；若 `memory/` 下有专门存放旧模型路由表的独立文件，请一并删除或清空相关章节。',
  '',
  '2. 写入唯一的新派遣规则：',
  '   - 在 `SOUL.md` 中仅保留这一条唯一权威规则：每次使用 `orca orchestration worker-start` 派遣新 worker 前，必须先调用内置 MCP 服务 `agent-model-switch`（在部分会话中可能带有后缀，如 `agent-model-switch_xxxx`）的 `get_worker_routing` 工具（传入当前 Bot 名称与本次任务类型/简述），严格按实时返回的当前生效 `--agent`、`--model`、`--effort` 派单；若首选调用报错、限流或额度不足，按工具返回的备选兜底参数降级执行。',
  '',
  '3. 完成后简短汇报：',
  '   - 列出你已删除的旧规则/旧记忆条目，确认单一新规则已生效，并试调一次 `get_worker_routing` 验证工具通畅。'
].join('\n')

export function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const ORCA_PNG_LOGO_KEYS = new Set([
  'amp',
  'ante',
  'aug',
  'autohand',
  'cline',
  'codebuddy',
  'codebuff',
  'command-code',
  'continue',
  'crush',
  'devin',
  'droid',
  'freebuff',
  'goose',
  'grok',
  'jcode',
  'kilo',
  'kimi',
  'kiro',
  'mimo-code',
  'minimax-code',
  'mistral-vibe',
  'muse',
  'openclaude',
  'openclaw',
  'prime-agent',
  'qoder',
  'qoder-cn',
  'qwen-code',
  'reasonix',
  'rovo',
  'trae',
  'zcode'
])

export function providerLogoKey(agentId) {
  const id = String(agentId || '').trim().toLowerCase()
  if (!id) return 'other'
  // High-resolution crisp vector SVGs (lobehub/lobe-icons)
  if (id === 'codex' || id === 'openai' || id.startsWith('codex-')) return 'codex'
  if (id === 'opencode' || id === 'opencode2' || id.startsWith('opencode')) return 'opencode'
  if (id === 'antigravity' || id.startsWith('antigravity')) return 'antigravity'
  if (id === 'claude' || id === 'anthropic' || id === 'claude-code' || id.startsWith('claude')) return 'claude'
  if (id === 'dsh' || id === 'deepseek' || id.startsWith('deepseek')) return 'deepseek'
  if (id === 'gemini' || id === 'gemini-cli' || id.startsWith('gemini')) return 'gemini'
  if (id === 'cursor' || id.startsWith('cursor')) return 'cursor'
  if (id === 'copilot' || id === 'github-copilot' || id.startsWith('copilot')) return 'copilot'
  if (id === 'hermes' || id.startsWith('hermes')) return 'hermes'

  // Official Orca agent icon registry (all remaining 33 Orca-supported agents)
  if (ORCA_PNG_LOGO_KEYS.has(id)) return id
  if (id === 'qwen' || id.startsWith('qwen')) return 'qwen-code'
  if (id === 'minimax' || id.startsWith('minimax')) return 'minimax-code'
  if (id === 'mimo' || id.startsWith('mimo')) return 'mimo-code'
  if (id === 'mistral' || id.startsWith('mistral')) return 'mistral-vibe'
  if (id === 'augment' || id === 'auggie' || id.startsWith('aug')) return 'aug'
  if (id === 'kilocode' || id.startsWith('kilo')) return 'kilo'
  if (id === 'factory' || id.startsWith('droid')) return 'droid'
  if (id.startsWith('kimi')) return 'kimi'
  if (id.startsWith('qoder-cn')) return 'qoder-cn'
  if (id.startsWith('qoder')) return 'qoder'
  if (id.startsWith('trae')) return 'trae'
  if (id.startsWith('cline')) return 'cline'
  if (id.startsWith('kiro')) return 'kiro'
  if (id.startsWith('goose')) return 'goose'
  if (id.startsWith('grok')) return 'grok'
  if (id.startsWith('amp')) return 'amp'
  if (id.startsWith('devin')) return 'devin'
  if (id.startsWith('openclaw')) return 'openclaw'
  if (id.startsWith('openclaude')) return 'openclaude'
  if (id.startsWith('codebuddy')) return 'codebuddy'
  if (id.startsWith('codebuff')) return 'codebuff'
  if (id.startsWith('continue')) return 'continue'
  if (id.startsWith('crush')) return 'crush'
  if (id.startsWith('rovo')) return 'rovo'
  if (id.startsWith('zcode')) return 'zcode'
  return 'other'
}

export function formatProviderName(catalog, agentId) {
  const found = (catalog?.agents || []).find((a) => a.id === agentId)
  if (found?.name) return found.name
  const map = {
    codex: 'Codex',
    opencode: 'OpenCode',
    antigravity: 'Antigravity',
    dsh: 'DeepSeek',
    hermes: 'Hermes',
    claude: 'Claude'
  }
  return map[agentId] || agentId || '未指定'
}

export function formatShortModelName(catalog, agentId, modelId) {
  if (!modelId) return '未选模型'
  const agent = (catalog?.agents || []).find((a) => a.id === agentId)
  const model = agent?.models?.find((m) => m.id === modelId)
  if (model?.label) {
    const parts = model.label.split(' / ')
    return parts[parts.length - 1].trim() || model.label
  }
  const slash = modelId.lastIndexOf('/')
  return slash >= 0 ? modelId.slice(slash + 1) : modelId
}

/**
 * Returns ONLY the provider/channel name for the right side of each model picker row,
 * never repeating the model name that is already displayed on the left.
 */
export function formatModelProviderSub(catalog, agentId, model) {
  const label = typeof model?.label === 'string' ? model.label : ''
  if (label.includes(' / ')) {
    const prefix = label.split(' / ')[0].trim()
    if (prefix) return prefix
  }

  const id = typeof model?.id === 'string' ? model.id.trim() : ''
  if (id.startsWith('[')) {
    try {
      const arr = JSON.parse(id)
      if (Array.isArray(arr) && typeof arr[0] === 'string' && arr[0].trim()) {
        return arr[0].trim()
      }
    } catch {
      // fall through
    }
  }

  if (id.includes('/')) {
    const rawPrefix = id.split('/')[0].trim()
    const niceMap = {
      'opencode-go': 'OpenCode Go',
      'alibaba-token-plan-cn': 'Alibaba Token Plan',
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      google: 'Google',
      deepseek: 'DeepSeek'
    }
    return niceMap[rawPrefix.toLowerCase()] || rawPrefix
  }

  return formatProviderName(catalog, agentId)
}

export function formatEffortShort(effort) {
  if (!effort) return ''
  const map = {
    off: 'Off',
    low: 'Low',
    medium: 'Med',
    high: 'High',
    xhigh: 'XHigh',
    max: 'Max',
    ultra: 'Ultra',
    persistent: 'Persist'
  }
  return map[effort] || effort
}

export function getValidEfforts(catalog, agentId, modelId) {
  const agent = (catalog?.agents || []).find((a) => a.id === agentId)
  const model = agent?.models?.find((m) => m.id === modelId)
  if (model?.efforts && model.efforts.length > 0) {
    return model.efforts.map((e) => ({ value: e.value, label: formatEffortShort(e.value) }))
  }
  if (agentId === 'opencode' || agentId === 'opencode2') {
    return [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Med' },
      { value: 'high', label: 'High' },
      { value: 'xhigh', label: 'XHigh' },
      { value: 'max', label: 'Max' }
    ]
  }
  return [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Med' },
    { value: 'high', label: 'High' },
    { value: 'xhigh', label: 'XHigh' }
  ]
}

export function filterModels(catalog, agentId, query) {
  const agent = (catalog?.agents || []).find((a) => a.id === agentId)
  const list = agent?.models || []
  const q = String(query || '').trim().toLowerCase()
  if (!q) return list
  return list.filter(
    (m) =>
      String(m.id).toLowerCase().includes(q) ||
      String(m.label || '').toLowerCase().includes(q)
  )
}

export function defaultModelForAgent(catalog, agentId) {
  const agent = (catalog?.agents || []).find((a) => a.id === agentId)
  const list = agent?.models || []
  if (list.length === 0) return { model: '', effort: 'high' }
  const picked = list.find((m) => m.isDefault) || list[0]
  const effort =
    picked.defaultEffort ||
    (picked.efforts?.some((e) => e.value === 'high') ? 'high' : picked.efforts?.[0]?.value) ||
    ''
  return { model: picked.id, effort }
}

export function suggestSecondaryAgent(catalog, primaryAgent) {
  const agents = catalog?.agents || []
  const preferredOrder = ['opencode', 'antigravity', 'codex', 'claude', 'dsh']
  for (const id of preferredOrder) {
    if (id !== primaryAgent && agents.some((a) => a.id === id)) return id
  }
  const other = agents.find((a) => a.id !== primaryAgent)
  return other?.id || primaryAgent || 'opencode'
}

export function defaultQuotaTriggerForAgent(agentId, quotaWindows) {
  const list = Array.isArray(quotaWindows) ? quotaWindows : []
  const id = String(agentId || '').trim().toLowerCase()
  const preferred =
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
    if (list.length === 0 || list.some((w) => w.provider === cand.provider && w.window === cand.window)) {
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
  const direct = list.find((w) => w.provider === id || w.provider.startsWith(`${id}-`))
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
  const first = list[0] || { provider: 'codex', window: 'session' }
  return {
    enabled: false,
    provider: first.provider,
    window: first.window,
    thresholdPercent: 95,
    autoRestore: true,
    restoreBelowPercent: 50
  }
}

export function getActiveBots(catalog) {
  return (catalog?.bots || []).filter((b) => b.reachable !== false && b.paused !== true)
}

/**
 * Classifies a bot's live readiness to use Model Switch for Orca:
 * - 'needs-mcp': Orca's "Your MCP servers" (hostMcpServers) is off and plugin MCP isn't attached.
 * - 'connected': Bot has plugin MCP accessible AND has been notified with the migration prompt.
 * - 'needs-notify': Bot has plugin MCP accessible (or status unknown) and has not been notified yet.
 */
export function getBotConnectionStatus(bot, state) {
  if (!bot) return 'needs-notify'
  if (bot.hasPluginMcp === false) return 'needs-mcp'
  const notifiedAt = state?.botNotifiedAt?.[bot.slug]
  if (typeof notifiedAt === 'number' && notifiedAt > 0) return 'connected'
  return 'needs-notify'
}

const BOT_CONN_SORT_RANK = {
  connected: 0,
  'needs-notify': 1,
  'needs-mcp': 2
}

/** Sorts bots into: connected (top) -> needs-notify (middle) -> needs-mcp (bottom). */
export function sortBotsByConnectionStatus(bots, state) {
  return [...(bots || [])].sort((a, b) => {
    const ra = BOT_CONN_SORT_RANK[getBotConnectionStatus(a, state)] ?? 1
    const rb = BOT_CONN_SORT_RANK[getBotConnectionStatus(b, state)] ?? 1
    if (ra !== rb) return ra - rb
    return String(a.name || a.slug).localeCompare(String(b.name || b.slug), 'zh-CN')
  })
}

export function summarizeBotConnections(state, catalog) {
  const bots = getActiveBots(catalog)
  let connected = 0
  let needsNotify = 0
  let needsMcp = 0
  for (const bot of bots) {
    const st = getBotConnectionStatus(bot, state)
    if (st === 'connected') connected += 1
    else if (st === 'needs-mcp') needsMcp += 1
    else needsNotify += 1
  }
  return {
    total: bots.length,
    connected,
    needsNotify,
    needsMcp,
    mcpReadyCount: bots.length - needsMcp
  }
}

export function countBotCustomizations(state, botSlug) {
  const ov = state?.botOverrides?.[botSlug]
  if (!ov) return 0
  const overrides = Object.keys(ov.overrides || {}).length
  const customs = (ov.customRoutes || []).length
  return overrides + customs + (ov.inheritGlobal === false ? 1 : 0)
}

export function buildBotPills(state, catalog) {
  const pills = [{ slug: GLOBAL_SCOPE, name: '通用路由规则', customized: false, avatar: null, reachable: true }]
  const seen = new Set([GLOBAL_SCOPE])
  const inactiveSlugs = new Set(
    (catalog?.bots || [])
      .filter((b) => b.reachable === false || b.paused === true)
      .map((b) => b.slug)
  )

  for (const bot of getActiveBots(catalog)) {
    if (seen.has(bot.slug)) continue
    seen.add(bot.slug)
    pills.push({
      slug: bot.slug,
      name: bot.name || bot.slug,
      id: bot.id || null,
      avatar: bot.avatar || null,
      reachable: bot.reachable,
      hostMcpEnabled: bot.hostMcpEnabled ?? null,
      hasPluginMcp: bot.hasPluginMcp ?? null,
      connectionStatus: getBotConnectionStatus(bot, state),
      customized: countBotCustomizations(state, bot.slug) > 0
    })
  }
  for (const ov of Object.values(state?.botOverrides || {})) {
    if (seen.has(ov.botSlug) || inactiveSlugs.has(ov.botSlug)) continue
    seen.add(ov.botSlug)
    pills.push({
      slug: ov.botSlug,
      name: ov.botName || ov.botSlug,
      id: ov.botId || null,
      avatar: null,
      reachable: undefined,
      customized: countBotCustomizations(state, ov.botSlug) > 0
    })
  }
  return pills
}

export function resolveRouteEffectiveSlot(state, scopeKey, route) {
  const fb = route?.fallback
  const hasFb = Boolean(fb && fb.enabled && fb.agent)
  if (!hasFb) {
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
      activeReason: '手动切至备选',
      agent: fb.agent,
      model: fb.model,
      effort: fb.effort ?? null
    }
  }
  if (fb.mode === 'force-primary') {
    return {
      activeSlot: 'primary',
      activeSource: 'manual',
      activeReason: '已锁定首选',
      agent: route.agent,
      model: route.model,
      effort: route.effort ?? null
    }
  }
  const rt = state?.autoMonitor?.routeStates?.[scopeKey]
  if (rt?.activeSlot === 'fallback') {
    return {
      activeSlot: 'fallback',
      activeSource: 'auto',
      activeReason: rt.reason || '额度达标已自动切备选',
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

export function countAllActiveFallbacks(state) {
  let count = 0
  for (const r of state?.globalRoutes || []) {
    if (r.enabled === false) continue
    if (resolveRouteEffectiveSlot(state, `global::${r.taskKey}`, r).activeSlot === 'fallback') {
      count += 1
    }
  }
  for (const [slug, ov] of Object.entries(state?.botOverrides || {})) {
    for (const [tk, taskOv] of Object.entries(ov.overrides || {})) {
      if (taskOv.enabled === false) continue
      if (
        resolveRouteEffectiveSlot(state, `bot::${slug}::override::${tk}`, taskOv).activeSlot ===
        'fallback'
      ) {
        count += 1
      }
    }
    for (const c of ov.customRoutes || []) {
      if (c.enabled === false) continue
      if (resolveRouteEffectiveSlot(state, `bot::${slug}::custom::${c.id}`, c).activeSlot === 'fallback') {
        count += 1
      }
    }
  }
  return count
}

export const FALLBACK_MODE_DESCRIPTIONS = {
  auto: '自动挡：平时用首选；满足下方条件时自动切备选，条件不再满足时自动切回首选。',
  'force-fallback': '手动强切：无视下方条件，从现在起立刻固定使用备选模型，直到你手动改回。',
  'force-primary': '手动锁定：无视下方条件，坚持只用首选模型，暂时暂停自动切换（保留已配规则）。'
}

export const FALLBACK_ERROR_OPTIONS = [
  { id: 'rate_limit', label: '触发限流 (429)' },
  { id: 'quota_exhausted', label: '额度不足/耗尽' },
  { id: 'api_error', label: '接口报错/不可用' },
  { id: 'timeout', label: '响应超时/卡死' }
]

export const DEFAULT_ERROR_REASONS = ['rate_limit', 'quota_exhausted', 'api_error']

export function normalizeFallbackConditions(fb) {
  if (!fb) return []
  if (Array.isArray(fb.conditions)) {
    return fb.conditions.map((c, idx) => ({
      ...c,
      id: c.id || `c-${idx}`,
      joiner: idx === 0 ? undefined : c.joiner === 'and' ? 'and' : 'or'
    }))
  }
  const list = []
  let idx = 0
  if (fb.quotaTrigger?.enabled) {
    list.push({
      id: `q-${idx}`,
      joiner: undefined,
      type: 'quota',
      provider: fb.quotaTrigger.provider,
      window: fb.quotaTrigger.window,
      metric: fb.quotaTrigger.displayMetric === 'remaining' ? 'remaining' : 'used',
      thresholdPercent: fb.quotaTrigger.thresholdPercent ?? 95
    })
    idx += 1
  }
  if (Array.isArray(fb.extraQuotaTriggers)) {
    for (const qt of fb.extraQuotaTriggers) {
      if (!qt?.enabled) continue
      list.push({
        id: `q-${idx}`,
        joiner: idx === 0 ? undefined : 'or',
        type: 'quota',
        provider: qt.provider,
        window: qt.window,
        metric: qt.displayMetric === 'remaining' ? 'remaining' : 'used',
        thresholdPercent: qt.thresholdPercent ?? 95
      })
      idx += 1
    }
  }
  if (fb.scheduleTrigger?.enabled) {
    list.push({
      id: `s-${idx}`,
      joiner: idx === 0 ? undefined : 'or',
      type: 'schedule',
      days: fb.scheduleTrigger.days || 'weekdays',
      startTime: fb.scheduleTrigger.startTime || '09:00',
      endTime: fb.scheduleTrigger.endTime || '18:00'
    })
  }
  return list
}

export function formatShortWindowLabel(catalog, provider, win) {
  const found = (catalog?.quotaWindows || []).find(
    (w) => w.provider === provider && w.window === win
  )
  const full = found?.label || `${provider} · ${win}`
  return full.replace('5小时窗口', '5h').replace('周窗口', '周').replace('月窗口', '月').replace(' · ', ' ')
}

export function formatTriggerBadgeSummary(catalog, fb) {
  if (!fb || !fb.enabled || !fb.agent) return { label: '', title: '' }
  const conds = normalizeFallbackConditions(fb)
  const hasErrors = Array.isArray(fb.errorReasons) && fb.errorReasons.length > 0

  const exprParts = conds.map((c, idx) => {
    let text = ''
    if (c.type === 'schedule') {
      const d = c.days === 'weekdays' ? '工作日' : c.days === 'weekends' ? '周末' : '每天'
      text = `${d} ${c.startTime}-${c.endTime}`
    } else {
      const win = formatShortWindowLabel(catalog, c.provider, c.window)
      const rem = Math.max(0, 100 - c.thresholdPercent)
      text = c.metric === 'remaining' ? `${win}剩余≤${rem}%` : `${win}已用≥${c.thresholdPercent}%`
    }
    return idx === 0 ? `当 ${text}` : `${c.joiner === 'and' ? ' 且 ' : ' 或 '}${text}`
  })

  let primaryChip = '切换策略'
  if (conds.length > 0) {
    const first = conds[0]
    if (first.type === 'schedule') {
      const d = first.days === 'weekdays' ? '工作日' : first.days === 'weekends' ? '周末' : '每天'
      primaryChip = `${d} ${first.startTime}-${first.endTime}`
    } else {
      const shortWin = formatShortWindowLabel(catalog, first.provider, first.window)
        .replace(/^(Codex|OpenCode Go|Antigravity|Claude)\s+/i, '')
        .replace('5小时', '5h')
      const rem = Math.max(0, 100 - first.thresholdPercent)
      primaryChip =
        first.metric === 'remaining'
          ? `${shortWin}剩余≤${rem}%`
          : `${shortWin}已用≥${first.thresholdPercent}%`
    }
    if (conds.length > 1) {
      const hasAnd = conds.slice(1).some((c) => c.joiner === 'and')
      const hasOr = conds.slice(1).some((c) => c.joiner !== 'and')
      const joinTag = hasAnd && !hasOr ? '且' : hasOr && !hasAnd ? '或' : '+'
      primaryChip += ` ${joinTag}${conds.length - 1}`
    }
  } else if (hasErrors || fb.conditionText) {
    primaryChip = '异常兜底'
  }

  const titleParts = []
  if (exprParts.length > 0) titleParts.push(`${exprParts.join('')} 时切备选`)
  if (hasErrors) {
    const names = fb.errorReasons
      .map((id) => FALLBACK_ERROR_OPTIONS.find((o) => o.id === id)?.label || id)
      .join(' / ')
    titleParts.push(`异常兜底：${names}`)
  }

  const title =
    titleParts.length > 0
      ? `${titleParts.join('；')}（点击修改切换策略）`
      : '点击设置首选 → 备选的切换策略'
  return { label: primaryChip, title }
}

export function formatWindowLabel(catalog, provider, win) {
  const found = (catalog?.quotaWindows || []).find(
    (w) => w.provider === provider && w.window === win
  )
  return found?.label || `${provider} · ${win}`
}

export function buildCopyableRouteSources(state, catalog, excludeBotSlug = null) {
  const sources = []
  const bots = getActiveBots(catalog)

  // Only include other Bots that have their own exclusive (custom) tasks; never include global/inherited tasks.
  for (const bot of bots) {
    if (bot.slug === excludeBotSlug) continue
    const ov = state?.botOverrides?.[bot.slug]
    if (!ov?.customRoutes?.length) continue

    sources.push({
      slug: bot.slug,
      name: bot.name || bot.slug,
      avatar: bot.avatar || null,
      hasCustom: true,
      routes: ov.customRoutes.map((r) => ({
        uid: `bot::${bot.slug}::custom::${r.id}`,
        tag: '专属',
        route: r
      }))
    })
  }

  return sources
}

export function formatRelativeTime(ts) {
  if (!ts) return '尚未检查'
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 15) return '刚刚'
  if (diffSec < 60) return `${diffSec} 秒前`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} 分钟前`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr} 小时前`
  return `${Math.floor(diffHr / 24)} 天前`
}
