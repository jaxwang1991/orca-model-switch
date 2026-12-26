// Agent Model Switch — Orca-native HTML sidebar controller (v0.2 per-task primary & fallback model).
// Talks exclusively to src/worker.ts via window.orca.plugin.request / on('ams.updated').

import {
  formatWindowLabelLocalized,
  getLanguage,
  isEnglish,
  resolveLanguage,
  setLanguage,
  t
} from './i18n.mjs'
import {
  buildBotPills,
  buildCopyableRouteSources,
  countAllActiveFallbacks,
  countBotCustomizations,
  DEFAULT_ERROR_REASONS,
  defaultModelForAgent,
  defaultQuotaTriggerForAgent,
  escapeHtml,
  filterModels,
  formatEffortShort,
  formatModelProviderSub,
  formatProviderName,
  formatRelativeTime,
  formatShortModelName,
  formatTriggerBadgeSummary,
  getActiveBots,
  getBotConnectionStatus,
  getBotPromptSnippet,
  getCommonTaskTemplates,
  getFallbackModeDescription,
  getValidEfforts,
  GLOBAL_SCOPE,
  normalizeFallbackConditions,
  parseBotAvatarSpec,
  providerLogoKey,
  resolveRouteEffectiveSlot,
  sortBotsByConnectionStatus,
  suggestSecondaryAgent,
  summarizeBotConnections
} from './view-model.mjs'

const appEl = document.getElementById('app')
const modalEl = document.getElementById('modal')
const modalTitleEl = document.getElementById('modal-title')
const modalBodyEl = document.getElementById('modal-body')
const modalFootEl = document.getElementById('modal-foot')
const modalCloseBtn = document.getElementById('modal-close')
const popoverEl = document.getElementById('picker-popover')
const toastEl = document.getElementById('toast')

const uiState = {
  payload: null,
  avatars: {},
  selectedBot: GLOBAL_SCOPE,
  botsExpanded: false,
  moreMenuOpen: false,
  rowMenuKey: null, // Row-level ⋯ popover key
  editor: null, // Floating anchored popover picker: { key, section: 'primary'|'fallback'|'meta'|'new', fbTab: 'model'|'trigger', anchorRect, ... }
  refreshing: false,
  checkingQuota: false,
  botMcpAutoCheckAt: 0,
  botMcpAutoCheckInFlight: false,
  onBotMcpRefreshed: null,
  toastTimer: null,
  triggerTextSaveTimer: null,
  modalCleanup: null
}

// Inline Lucide-style SVGs (exact 2px stroke round-cap aesthetic matching Orca)
const ICONS = {
  switch:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
  plug:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/></svg>',
  refresh:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5v14"/></svg>',
  more:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/></svg>',
  chevron:
    '<svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  chevronDown:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
  arrowRight:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
  arrowDown:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m18 13-6 6-6-6"/></svg>',
  routeGlobal:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.5 12h3.5"/><path d="M15.5 6h-1.5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1.5"/></svg>',
  zap:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/></svg>',
  strategy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/></svg>',
  copy:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
  send:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"/><path d="m21.854 2.147-10.94 10.939"/></svg>',
  rotate:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>',
  edit:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
  history:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v4l3 3"/><circle cx="12" cy="12" r="9"/></svg>',
  download:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/></svg>',
  upload:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'
}

// Official unmodified provider icons:
// - High-res vector SVGs for core providers from lobehub/lobe-icons (MIT) under panel/logos/
// - Complete official Orca agent icon set from stablyai/orca (MIT) under panel/logos/orca/
const PROVIDER_LOGO_ASSETS = {
  codex: { src: './logos/openai.svg', mode: 'mono' },
  opencode: { src: './logos/opencode.svg', mode: 'mono' },
  antigravity: { src: './logos/antigravity-color.svg', mode: 'color' },
  claude: { src: './logos/claude-color.svg', mode: 'color' },
  deepseek: { src: './logos/deepseek-color.svg', mode: 'color' },
  gemini: { src: './logos/gemini-color.svg', mode: 'color' },
  cursor: { src: './logos/cursor.svg', mode: 'mono' },
  copilot: { src: './logos/githubcopilot.svg', mode: 'mono' },
  hermes: { src: './logos/hermesagent.svg', mode: 'mono' },
  amp: { src: './logos/orca/amp.png', mode: 'color' },
  ante: { src: './logos/orca/ante.png', mode: 'color' },
  aug: { src: './logos/orca/aug.png', mode: 'color' },
  autohand: { src: './logos/orca/autohand.png', mode: 'color' },
  cline: { src: './logos/orca/cline.png', mode: 'color' },
  codebuddy: { src: './logos/orca/codebuddy.png', mode: 'color' },
  codebuff: { src: './logos/orca/codebuff.png', mode: 'color' },
  'command-code': { src: './logos/orca/command-code.png', mode: 'color' },
  continue: { src: './logos/orca/continue.png', mode: 'color' },
  crush: { src: './logos/orca/crush.png', mode: 'color' },
  devin: { src: './logos/orca/devin.png', mode: 'color' },
  droid: { src: './logos/orca/droid.png', mode: 'color' },
  freebuff: { src: './logos/orca/freebuff.png', mode: 'color' },
  goose: { src: './logos/orca/goose.png', mode: 'color' },
  grok: { src: './logos/orca/grok.png', mode: 'color' },
  jcode: { src: './logos/orca/jcode.png', mode: 'color' },
  kilo: { src: './logos/orca/kilo.png', mode: 'color' },
  kimi: { src: './logos/orca/kimi.png', mode: 'color' },
  kiro: { src: './logos/orca/kiro.png', mode: 'color' },
  'mimo-code': { src: './logos/orca/mimo-code.png', mode: 'color' },
  'minimax-code': { src: './logos/orca/minimax-code.png', mode: 'color' },
  'mistral-vibe': { src: './logos/orca/mistral-vibe.png', mode: 'color' },
  muse: { src: './logos/orca/muse.png', mode: 'color' },
  openclaude: { src: './logos/orca/openclaude.png', mode: 'color' },
  openclaw: { src: './logos/orca/openclaw.png', mode: 'color' },
  'prime-agent': { src: './logos/orca/prime-agent.png', mode: 'color' },
  qoder: { src: './logos/orca/qoder.png', mode: 'color' },
  'qoder-cn': { src: './logos/orca/qoder-cn.png', mode: 'color' },
  'qwen-code': { src: './logos/orca/qwen-code.png', mode: 'color' },
  reasonix: { src: './logos/orca/reasonix.png', mode: 'color' },
  rovo: { src: './logos/orca/rovo.png', mode: 'color' },
  trae: { src: './logos/orca/trae.png', mode: 'color' },
  zcode: { src: './logos/orca/zcode.png', mode: 'color' }
}

const FALLBACK_PROVIDER_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 9h6v6H9z"/></svg>'

function renderProviderLogo(agentId, size = 'md') {
  const key = providerLogoKey(agentId)
  const asset = PROVIDER_LOGO_ASSETS[key]
  const sizeCls = size === 'sm' ? ' provider-logo--sm' : ''
  if (!asset) {
    return `<span class="provider-logo provider-logo--other${sizeCls}">${FALLBACK_PROVIDER_SVG}</span>`
  }
  if (asset.mode === 'color') {
    return `<span class="provider-logo provider-logo--${key}${sizeCls}"><img class="provider-logo-img" src="${asset.src}" alt="" draggable="false" /></span>`
  }
  return `<span class="provider-logo provider-logo--${key}${sizeCls}"><span class="provider-logo-mask" style="--logo-src:url('${asset.src}')" aria-hidden="true"></span></span>`
}

function renderBotAvatar(bot, size = 'sm') {
  const sizeCls = size === 'md' ? ' bot-avatar--md' : ''
  if (!bot || bot.slug === GLOBAL_SCOPE) {
    return `<span class="bot-avatar bot-avatar--global${sizeCls}" aria-hidden="true">${ICONS.routeGlobal}</span>`
  }
  const dataUrl = uiState.avatars[bot.slug]
  if (dataUrl) {
    return `<span class="bot-avatar${sizeCls}" aria-hidden="true"><img class="bot-avatar-img" src="${dataUrl}" alt="" draggable="false" /></span>`
  }
  const parsed = parseBotAvatarSpec(bot.avatar)
  if (parsed?.kind === 'mascot') {
    return `<span class="bot-avatar${sizeCls}" aria-hidden="true"><img class="bot-avatar-img" src="./mascots/${escapeHtml(parsed.id)}.svg" alt="" draggable="false" /></span>`
  }
  if (parsed?.kind === 'emoji') {
    return `<span class="bot-avatar bot-avatar--emoji${sizeCls}" aria-hidden="true">${escapeHtml(parsed.emoji)}</span>`
  }
  const initial = Array.from(String(bot.name || bot.slug || 'B').trim())[0] || 'B'
  return `<span class="bot-avatar bot-avatar--tint${sizeCls}" aria-hidden="true">${escapeHtml(initial.toUpperCase())}</span>`
}

async function loadBotAvatars() {
  try {
    const res = await callWorker('ams.getBotAvatars')
    if (res && res.avatars && typeof res.avatars === 'object') {
      uiState.avatars = res.avatars
      render()
    }
  } catch {
    // Non-fatal
  }
}

function showToast(message, options = {}) {
  if (!toastEl) return
  if (uiState.toastTimer) clearTimeout(uiState.toastTimer)
  const { actionLabel, onAction, duration } = options
  if (actionLabel && typeof onAction === 'function') {
    toastEl.classList.add('toast--interactive')
    toastEl.innerHTML = `<span class="toast-msg">${escapeHtml(message)}</span><button type="button" class="toast-action">${escapeHtml(actionLabel)}</button>`
    const btn = toastEl.querySelector('.toast-action')
    btn?.addEventListener(
      'click',
      async () => {
        if (uiState.toastTimer) clearTimeout(uiState.toastTimer)
        toastEl.classList.remove('is-visible', 'toast--interactive')
        await onAction()
      },
      { once: true }
    )
  } else {
    toastEl.classList.remove('toast--interactive')
    toastEl.textContent = message
  }
  toastEl.classList.add('is-visible')
  uiState.toastTimer = setTimeout(() => {
    toastEl.classList.remove('is-visible', 'toast--interactive')
  }, duration || (actionLabel ? 8000 : 2200))
}

function errMsg(err) {
  if (err && typeof err === 'object' && 'message' in err && err.message) return String(err.message)
  return String(err)
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fallback below
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.style.position = 'fixed'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } finally {
    ta.remove()
  }
  return ok
}

function syncTheme(colorScheme) {
  const isDark = colorScheme === 'dark'
  document.documentElement.classList.toggle('dark', isDark)
  document.documentElement.classList.toggle('light', !isDark)
}

function setupDialogDismissFallback(dialog) {
  if ('closedBy' in HTMLDialogElement.prototype) return
  const isOutside = (e) => {
    const rect = dialog.getBoundingClientRect()
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
  }
  let pressedOutside = false
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = isOutside(e)
  })
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && isOutside(e)) dialog.close()
    pressedOutside = false
  })
}

function openModal({ title, bodyHtml, footHtml, onMount }) {
  if (uiState.modalCleanup) {
    uiState.modalCleanup()
    uiState.modalCleanup = null
  }
  modalTitleEl.textContent = title
  modalBodyEl.innerHTML = bodyHtml
  modalFootEl.innerHTML = footHtml
  if (typeof onMount === 'function') {
    const cleanup = onMount({ body: modalBodyEl, foot: modalFootEl, close: closeModal })
    if (typeof cleanup === 'function') uiState.modalCleanup = cleanup
  }
  if (!modalEl.open) {
    modalEl.showModal()
  }
}

function closeModal() {
  if (modalEl.open) modalEl.close()
}

modalCloseBtn.addEventListener('click', closeModal)
modalEl.addEventListener('close', () => {
  modalEl.returnValue = ''
  if (uiState.modalCleanup) {
    uiState.modalCleanup()
    uiState.modalCleanup = null
  }
})
setupDialogDismissFallback(modalEl)

async function callWorker(name, input) {
  if (input === undefined) {
    return window.orca.plugin.request(name)
  }
  // Strip undefined properties cleanly: Electron structured clone preserves undefined keys,
  // which Orca's strict JsonValue IPC validator rejects with "input: Invalid input".
  const cleanInput = JSON.parse(JSON.stringify(input))
  return window.orca.plugin.request(name, cleanInput)
}

function applyPayload(payload) {
  uiState.payload = payload
  const pills = buildBotPills(payload.state, payload.catalog)
  if (!pills.some((p) => p.slug === uiState.selectedBot)) {
    uiState.selectedBot = GLOBAL_SCOPE
  }
  render()
}

async function triggerSilentBotMcpRefresh({ force = false } = {}) {
  if (!uiState.payload || uiState.refreshing || uiState.botMcpAutoCheckInFlight) return null
  const now = Date.now()
  if (!force && now - uiState.botMcpAutoCheckAt < 2500) return null
  uiState.botMcpAutoCheckInFlight = true
  uiState.botMcpAutoCheckAt = now
  try {
    const prevBotsJson = JSON.stringify(uiState.payload?.catalog?.bots || [])
    const res = await callWorker('ams.refreshBotMcpStatus')
    if (res && res.catalog) {
      const nextBotsJson = JSON.stringify(res.catalog.bots || [])
      if (nextBotsJson !== prevBotsJson) {
        applyPayload(res)
      } else {
        uiState.payload = res
      }
      if (typeof uiState.onBotMcpRefreshed === 'function') {
        uiState.onBotMcpRefreshed(res)
      }
    }
    return res
  } catch {
    return null
  } finally {
    uiState.botMcpAutoCheckInFlight = false
  }
}

/* ---------------- Main Render ---------------- */

function render() {
  const payload = uiState.payload
  if (!payload) {
    appEl.innerHTML = `<div class="loading-screen"><span>${escapeHtml(t('app.loading'))}</span></div>`
    return
  }

  const { state, catalog, mcp } = payload
  const mcpReady = Boolean(mcp?.scriptReady && mcp?.stateMirrorReady)
  const activeFallbackCount = countAllActiveFallbacks(state)

  const connStats = summarizeBotConnections(state, catalog)

  let statusPillHtml = ''
  if (activeFallbackCount > 0) {
    statusPillHtml = `
      <button type="button" class="status-pill status-pill--auto status-pill--btn" data-action="open-history-modal" title="${escapeHtml(t('status.fallbacksActiveTitle', { count: activeFallbackCount }))}">
        <span class="status-dot"></span>${escapeHtml(t('status.fallbacksActive', { count: activeFallbackCount }))}
      </button>
    `
  } else if (!mcpReady) {
    statusPillHtml = `<span class="status-pill status-pill--auto"><span class="status-dot"></span>${escapeHtml(t('status.syncing'))}</span>`
  } else if (connStats.total > 0 && connStats.connected === 0 && connStats.needsMcp === connStats.total) {
    statusPillHtml = `
      <button type="button" class="status-pill status-pill--auto status-pill--btn" data-action="open-bot-guide" title="${escapeHtml(t('status.noMcpTitle'))}">
        <span class="status-dot"></span>${escapeHtml(t('status.noMcp'))}
      </button>
    `
  } else if (connStats.total > 0 && connStats.connected === 0) {
    statusPillHtml = `
      <button type="button" class="status-pill status-pill--auto status-pill--btn" data-action="open-bot-guide" title="${escapeHtml(t('status.pendingBotsTitle', { ready: connStats.mcpReadyCount, total: connStats.total }))}">
        <span class="status-dot"></span>${escapeHtml(t('status.pendingBots'))}
      </button>
    `
  } else if (connStats.total > 0 && connStats.connected < connStats.total) {
    const tipParts = [t('status.connectedPartialTip', { connected: connStats.connected, total: connStats.total })]
    if (connStats.needsNotify > 0) tipParts.push(t('status.tipPending', { count: connStats.needsNotify }))
    if (connStats.needsMcp > 0) tipParts.push(t('status.tipNoMcp', { count: connStats.needsMcp }))
    statusPillHtml = `
      <button type="button" class="status-pill status-pill--partial status-pill--btn" data-action="open-bot-guide" title="${escapeHtml(tipParts.join(' · '))}">
        <span class="status-dot"></span>${escapeHtml(t('status.connectedCount', { connected: connStats.connected, total: connStats.total }))}
      </button>
    `
  } else if (connStats.total > 0) {
    statusPillHtml = `
      <button type="button" class="status-pill status-pill--ok status-pill--btn" data-action="open-bot-guide" title="${escapeHtml(t('status.connectedAllTitle', { count: connStats.connected }))}">
        <span class="status-dot"></span>${escapeHtml(t('status.connectedCount', { connected: connStats.connected, total: connStats.total }))}
      </button>
    `
  } else {
    statusPillHtml = `<span class="status-pill status-pill--ok"><span class="status-dot"></span>${escapeHtml(t('status.ready'))}</span>`
  }

  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-row">
        <div class="brand">
          <span class="brand-icon">${ICONS.switch}</span>
          <h1 class="brand-title">${escapeHtml(t('app.brand'))}</h1>
          ${statusPillHtml}
        </div>
        <div class="topbar-actions">
          <button type="button" class="ghost-btn" data-action="open-bot-guide" title="${escapeHtml(t('topbar.connectBotsTitle'))}">
            ${ICONS.plug}
            <span>${escapeHtml(t('topbar.connectBots'))}</span>
          </button>
          <button
            type="button"
            class="icon-btn"
            data-action="toggle-more-menu"
            title="${escapeHtml(t('topbar.moreTitle'))}"
            aria-label="${escapeHtml(t('topbar.moreAria'))}"
            aria-haspopup="menu"
            aria-expanded="${uiState.moreMenuOpen ? 'true' : 'false'}"
          >
            ${ICONS.more}
          </button>
          <button type="button" class="icon-btn ${uiState.refreshing ? 'spinning' : ''}" data-action="refresh-catalog" title="${escapeHtml(t('topbar.refreshTitle'))}" aria-label="${escapeHtml(t('topbar.refreshAria'))}" ${uiState.refreshing ? 'disabled' : ''}>
            ${ICONS.refresh}
          </button>

          <div class="more-menu" role="menu" ${uiState.moreMenuOpen ? '' : 'hidden'}>
            <button type="button" class="more-menu-item" role="menuitem" data-action="menu-check-quota" ${uiState.checkingQuota ? 'disabled' : ''}>
              ${ICONS.zap}
              <span>${escapeHtml(uiState.checkingQuota ? t('menu.checkingQuota') : t('menu.checkQuota'))}</span>
            </button>
            <button type="button" class="more-menu-item" role="menuitem" data-action="menu-reset-fallbacks" ${activeFallbackCount === 0 ? 'disabled' : ''}>
              ${ICONS.rotate}
              <span>${escapeHtml(t('menu.resetFallbacks'))}</span>
            </button>
            <button type="button" class="more-menu-item" role="menuitem" data-action="menu-open-history">
              ${ICONS.history}
              <span>${escapeHtml(t('menu.history', { count: (state.switchHistory || []).length }))}</span>
            </button>
            <div class="more-menu-sep" role="separator"></div>
            <button type="button" class="more-menu-item" role="menuitem" data-action="menu-export-json">
              ${ICONS.download}
              <span>${escapeHtml(t('menu.exportJson'))}</span>
            </button>
            <button type="button" class="more-menu-item" role="menuitem" data-action="menu-import-json">
              ${ICONS.upload}
              <span>${escapeHtml(t('menu.importJson'))}</span>
            </button>
          </div>
        </div>
      </div>
    </header>

    <main class="content">
      <section class="view-section" id="view-routes">
        ${renderRoutesView(state, catalog)}
      </section>
    </main>
  `

  syncBotBarCollapse()
}

function syncBotBarCollapse() {
  const bar = appEl.querySelector('#bot-bar')
  const toggleBtn = appEl.querySelector('#bot-expand-btn')
  if (!bar || !toggleBtn) return

  bar.classList.remove('bot-bar--collapsed')
  const pills = Array.from(bar.querySelectorAll('.bot-pill'))
  if (pills.length === 0) {
    toggleBtn.hidden = true
    return
  }
  const baseTop = pills[0].offsetTop
  const hiddenPills = pills.filter((el) => el.offsetTop - baseTop >= 60)
  const hiddenCount = hiddenPills.length

  if (hiddenCount === 0) {
    toggleBtn.hidden = true
    return
  }

  const expanded = uiState.botsExpanded
  if (!expanded) {
    bar.classList.add('bot-bar--collapsed')
  }

  toggleBtn.hidden = false
  toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false')
  toggleBtn.innerHTML = expanded
    ? `<span>${escapeHtml(t('common.collapse'))}</span>${ICONS.chevronDown}`
    : `<span>${escapeHtml(t('common.expandMoreBots', { count: hiddenCount }))}</span>${ICONS.chevronDown}`
}

function formatTriggerBadge(catalog, route, eff, options) {
  const fb = route.fallback
  if (!fb || !fb.enabled || !fb.agent) return ''
  const { editAction, idAttr, idVal, editorKey } = options
  const editing = uiState.editor?.key === editorKey && uiState.editor?.section === 'trigger'

  let label = t('slot.badgeStrategy')
  let title = t('slot.badgeDefaultTip')
  let activeCls = ''

  if (eff.activeSlot === 'fallback') {
    label = eff.activeSource === 'manual' ? t('slot.badgeForceFallback') : t('slot.badgeActiveFallback')
    title = t('slot.badgeActiveFallbackTip', { reason: eff.activeReason || t('slot.autoFallbackReason') })
    activeCls = ' trigger-btn--active'
  } else if (fb.mode === 'force-primary') {
    label = t('slot.badgeForcePrimary')
    title = t('slot.badgeForcePrimaryTip')
  } else {
    const summary = formatTriggerBadgeSummary(catalog, fb)
    label = summary.label || t('slot.badgeStrategy')
    title = summary.title
  }

  return `
    <button
      type="button"
      class="trigger-btn${activeCls}${editing ? ' trigger-btn--editing' : ''}"
      data-action="${editAction}"
      data-${idAttr}="${escapeHtml(idVal)}"
      data-slot-section="trigger"
      aria-expanded="${editing ? 'true' : 'false'}"
      title="${escapeHtml(title)}"
    >
      ${ICONS.strategy}
      <span>${escapeHtml(label)}</span>
    </button>
  `
}

function renderDualModelSlots(catalog, route, eff, options) {
  const { editAction, idAttr, idVal, editorKey, scopeMode } = options
  const isFallbackActive = eff.activeSlot === 'fallback'
  const editingPrimary = uiState.editor?.key === editorKey && uiState.editor?.section === 'primary'
  const editingFallback = uiState.editor?.key === editorKey && uiState.editor?.section === 'fallback'
  const editingTrigger = uiState.editor?.key === editorKey && uiState.editor?.section === 'trigger'

  const priName = formatShortModelName(catalog, route.agent, route.model)
  const priEffort = formatEffortShort(route.effort) || t('common.default')
  const priTitle = t('slot.primaryTitle', {
    provider: formatProviderName(catalog, route.agent),
    model: route.model || t('common.noModel'),
    effort: route.effort ? ` · ${route.effort}` : ''
  })

  const priPillHtml = `
    <button
      type="button"
      class="slot-pill ${isFallbackActive ? '' : 'slot-pill--active'} ${editingPrimary ? 'slot-pill--editing' : ''}"
      data-action="${editAction}"
      data-${idAttr}="${escapeHtml(idVal)}"
      data-slot-section="primary"
      aria-expanded="${editingPrimary ? 'true' : 'false'}"
      title="${escapeHtml(priTitle)}"
    >
      <span class="slot-tag ${isFallbackActive ? '' : 'slot-tag--primary-active'}" title="${escapeHtml(isFallbackActive ? t('slot.primaryStandbyTip') : t('slot.primaryActiveTip'))}">${escapeHtml(t('slot.primary'))}</span>
      ${renderProviderLogo(route.agent, 'sm')}
      <span class="slot-model-name">${escapeHtml(priName)}</span>
      <span class="slot-effort">${escapeHtml(priEffort)}</span>
    </button>
  `

  const fb = route.fallback
  const hasFb = Boolean(fb && fb.enabled && fb.agent)
  if (!hasFb) {
    return `
      <div class="slot-pair">
        ${priPillHtml}
        <span class="slot-arrow" aria-hidden="true">${ICONS.arrowRight}</span>
        <button
          type="button"
          class="slot-pill slot-pill--empty ${editingFallback ? 'slot-pill--editing' : ''}"
          data-action="${editAction}"
          data-${idAttr}="${escapeHtml(idVal)}"
          data-slot-section="fallback"
          aria-expanded="${editingFallback ? 'true' : 'false'}"
          title="${escapeHtml(t('slot.addFallbackTitle'))}"
        >
          ${escapeHtml(t('slot.addFallback'))}
        </button>
      </div>
    `
  }

  const fbName = formatShortModelName(catalog, fb.agent, fb.model)
  const fbEffort = formatEffortShort(fb.effort) || t('common.default')
  const fbTitle = t('slot.fallbackTitle', {
    provider: formatProviderName(catalog, fb.agent),
    model: fb.model || t('common.noModel'),
    effort: fb.effort ? ` · ${fb.effort}` : '',
    reason: eff.activeReason ? (isEnglish() ? ` (${eff.activeReason})` : `（${eff.activeReason}）`) : ''
  })

  const fbPillHtml = `
    <div class="slot-fb-group">
      <button
        type="button"
        class="slot-pill ${isFallbackActive ? 'slot-pill--fallback-active' : ''} ${editingFallback ? 'slot-pill--editing' : ''}"
        data-action="${editAction}"
        data-${idAttr}="${escapeHtml(idVal)}"
        data-slot-section="fallback"
        aria-expanded="${editingFallback ? 'true' : 'false'}"
        title="${escapeHtml(fbTitle)}"
      >
        <span class="slot-tag ${isFallbackActive ? 'slot-tag--fallback-active' : ''}" title="${escapeHtml(isFallbackActive ? t('slot.fallbackActiveTip') : t('slot.fallbackStandbyTip'))}">${escapeHtml(t('slot.fallback'))}</span>
        ${renderProviderLogo(fb.agent, 'sm')}
        <span class="slot-model-name">${escapeHtml(fbName)}</span>
        <span class="slot-effort">${escapeHtml(fbEffort)}</span>
      </button>
      <button
        type="button"
        class="slot-remove-btn"
        data-action="quick-remove-fallback"
        data-scope-mode="${escapeHtml(scopeMode)}"
        data-${idAttr}="${escapeHtml(idVal)}"
        aria-label="${escapeHtml(t('slot.removeFallback'))}"
        title="${escapeHtml(t('slot.removeFallback'))}"
      >
        ${ICONS.trash}
      </button>
    </div>
  `

  return `
    <div class="slot-pair">
      ${priPillHtml}
      <button
        type="button"
        class="slot-arrow slot-arrow--btn ${editingTrigger ? 'slot-arrow--editing' : ''}"
        data-action="${editAction}"
        data-${idAttr}="${escapeHtml(idVal)}"
        data-slot-section="trigger"
        aria-label="${escapeHtml(t('slot.strategyAria'))}"
        title="${escapeHtml(t('slot.strategyTitle'))}"
      >
        ${ICONS.arrowRight}
      </button>
      ${fbPillHtml}
    </div>
  `
}

function renderRowMoreMenu({ menuKey, editAction, idAttr, idVal, canEditMeta, canRestore, canDelete }) {
  const isOpen = uiState.rowMenuKey === menuKey
  return `
    <button
      type="button"
      class="route-more-btn"
      data-action="toggle-row-menu"
      data-row-menu-key="${escapeHtml(menuKey)}"
      aria-label="${escapeHtml(t('row.moreAria'))}"
      aria-haspopup="menu"
      aria-expanded="${isOpen ? 'true' : 'false'}"
      title="${escapeHtml(t('row.moreTitle'))}"
    >
      ${ICONS.more}
    </button>
    <div class="more-menu" role="menu" ${isOpen ? '' : 'hidden'}>
      ${
        canEditMeta
          ? `
          <button
            type="button"
            class="more-menu-item"
            role="menuitem"
            data-action="${editAction}"
            data-${idAttr}="${escapeHtml(idVal)}"
            data-slot-section="meta"
          >
            ${ICONS.edit}
            <span>${escapeHtml(t('row.editMeta'))}</span>
          </button>
        `
          : ''
      }
      ${
        canRestore
          ? `
          <button
            type="button"
            class="more-menu-item"
            role="menuitem"
            data-action="quick-restore-override"
            data-task-key="${escapeHtml(idVal)}"
          >
            ${ICONS.rotate}
            <span>${escapeHtml(t('row.restoreDefault'))}</span>
          </button>
        `
          : ''
      }
      ${
        canDelete
          ? `
          <button
            type="button"
            class="more-menu-item more-menu-item--danger"
            role="menuitem"
            data-action="quick-delete-route"
            data-route-id="${escapeHtml(idVal)}"
          >
            ${ICONS.trash}
            <span>${escapeHtml(t('row.deleteRoute'))}</span>
          </button>
        `
          : ''
      }
    </div>
  `
}

function renderRoutesView(state, catalog) {
  const pills = buildBotPills(state, catalog)
  const isGlobal = uiState.selectedBot === GLOBAL_SCOPE
  const currentBot = pills.find((p) => p.slug === uiState.selectedBot) || pills[0]

  const botPillsHtml = pills
    .map((b) => {
      const isGlobalPill = b.slug === GLOBAL_SCOPE
      const conn = b.connectionStatus
      let connDotHtml = ''
      let pillTitle = b.name
      let extraCls = ''
      if (!isGlobalPill) {
        if (conn === 'connected') {
          connDotHtml = '<span class="bot-conn-dot bot-conn-dot--ok" aria-hidden="true"></span>'
          pillTitle = t('bot.tipConnected', { name: b.name })
        } else if (conn === 'needs-mcp') {
          connDotHtml = '<span class="bot-conn-dot bot-conn-dot--off" aria-hidden="true"></span>'
          pillTitle = t('bot.tipNoMcp', { name: b.name })
          extraCls = ' bot-pill--unconnected'
        } else {
          connDotHtml = '<span class="bot-conn-dot bot-conn-dot--warn" aria-hidden="true"></span>'
          pillTitle = t('bot.tipNeedsNotify', { name: b.name })
        }
      }
      return `
      <button
        type="button"
        class="bot-pill${extraCls}"
        data-action="select-bot"
        data-bot-slug="${escapeHtml(b.slug)}"
        aria-pressed="${b.slug === uiState.selectedBot ? 'true' : 'false'}"
        title="${escapeHtml(pillTitle)}"
      >
        <span class="bot-avatar-wrap">${renderBotAvatar(b, 'sm')}${connDotHtml}</span>
        <span>${escapeHtml(b.name)}</span>
      </button>
    `
    })
    .join('')

  if (isGlobal) {
    const routes = state.globalRoutes || []
    const rowsHtml =
      routes.length === 0
        ? `<div class="empty-box">${escapeHtml(t('routes.empty'))}</div>`
        : routes
            .map((r) => {
              const eff = resolveRouteEffectiveSlot(state, `global::${r.taskKey}`, r)
              const editorKey = `global::${r.id}`
              return `
                <div class="route-item">
                  <div class="route-row ${r.enabled === false ? 'route-row--disabled' : ''}">
                    <div class="route-head">
                      <div class="route-head-left">
                        <span class="route-title">${escapeHtml(r.label)}</span>
                        ${r.description ? `<span class="route-desc">${escapeHtml(r.description)}</span>` : ''}
                      </div>
                      <div class="route-head-right">
                        ${r.enabled === false ? `<span class="mini-tag mini-tag--off">${escapeHtml(t('routes.tagOff'))}</span>` : ''}
                        ${formatTriggerBadge(catalog, r, eff, {
                          editAction: 'edit-global-route',
                          idAttr: 'route-id',
                          idVal: r.id,
                          editorKey
                        })}
                        ${renderRowMoreMenu({
                          menuKey: editorKey,
                          editAction: 'edit-global-route',
                          idAttr: 'route-id',
                          idVal: r.id,
                          canEditMeta: true,
                          canRestore: false,
                          canDelete: true
                        })}
                      </div>
                    </div>
                    ${renderDualModelSlots(catalog, r, eff, {
                      editAction: 'edit-global-route',
                      idAttr: 'route-id',
                      idVal: r.id,
                      editorKey,
                      scopeMode: 'global'
                    })}
                  </div>
                </div>
              `
            })
            .join('')

    return `
      <div class="bot-selector">
        <div class="bot-bar ${uiState.botsExpanded ? '' : 'bot-bar--collapsed'}" id="bot-bar" role="group" aria-label="${escapeHtml(t('scope.filterAria'))}">${botPillsHtml}</div>
        <button type="button" class="bot-expand-btn" id="bot-expand-btn" data-action="toggle-bots-expand" aria-expanded="${uiState.botsExpanded ? 'true' : 'false'}" hidden></button>
      </div>

      <div class="group-block">
        <div class="group-header">
          <span class="group-title">${escapeHtml(t('routes.hint'))}</span>
        </div>
        <div class="group-card">${rowsHtml}</div>
      </div>

      <button type="button" class="add-row-btn" data-action="add-global-route">
        ${ICONS.plus}
        <span>${escapeHtml(t('routes.addUniversal'))}</span>
      </button>
    `
  }

  // Single-Bot view
  const botOv = state.botOverrides?.[currentBot.slug]
  const inheritGlobal = botOv ? botOv.inheritGlobal !== false : true
  const customCount = countBotCustomizations(state, currentBot.slug)

  const inheritedRowsHtml = inheritGlobal
    ? (state.globalRoutes || [])
        .map((r) => {
          const ov = botOv?.overrides?.[r.taskKey]
          const mergedRoute = ov
            ? {
                ...r,
                agent: ov.agent,
                model: ov.model,
                effort: ov.effort,
                fallback: ov.fallback,
                notes: ov.notes !== undefined ? ov.notes : r.notes,
                enabled: ov.enabled !== false
              }
            : r
          const scopeKey = ov
            ? `bot::${currentBot.slug}::override::${r.taskKey}`
            : `global::${r.taskKey}`
          const eff = resolveRouteEffectiveSlot(state, scopeKey, mergedRoute)
          const editorKey = `override::${currentBot.slug}::${r.taskKey}`

          return `
            <div class="route-item">
              <div class="route-row ${ov ? '' : 'route-row--inherited'} ${mergedRoute.enabled === false ? 'route-row--disabled' : ''}">
                <div class="route-head">
                  <div class="route-head-left">
                    <span class="route-title">${escapeHtml(r.label)}</span>
                    ${ov ? `<span class="mini-tag mini-tag--override">${escapeHtml(t('routes.tagOverride'))}</span>` : ''}
                    ${r.description ? `<span class="route-desc">${escapeHtml(r.description)}</span>` : ''}
                  </div>
                  <div class="route-head-right">
                    ${formatTriggerBadge(catalog, mergedRoute, eff, {
                      editAction: 'edit-bot-override',
                      idAttr: 'task-key',
                      idVal: r.taskKey,
                      editorKey
                    })}
                    ${
                      ov
                        ? renderRowMoreMenu({
                            menuKey: editorKey,
                            editAction: 'edit-bot-override',
                            idAttr: 'task-key',
                            idVal: r.taskKey,
                            canEditMeta: false,
                            canRestore: true,
                            canDelete: false
                          })
                        : ''
                    }
                  </div>
                </div>
                ${renderDualModelSlots(catalog, mergedRoute, eff, {
                  editAction: 'edit-bot-override',
                  idAttr: 'task-key',
                  idVal: r.taskKey,
                  editorKey,
                  scopeMode: 'bot-override'
                })}
              </div>
            </div>
          `
        })
        .join('')
    : ''

  const customRoutes = botOv?.customRoutes || []
  const customRowsHtml = customRoutes
    .map((r) => {
      const eff = resolveRouteEffectiveSlot(state, `bot::${currentBot.slug}::custom::${r.id}`, r)
      const editorKey = `custom::${currentBot.slug}::${r.id}`
      return `
        <div class="route-item">
          <div class="route-row ${r.enabled === false ? 'route-row--disabled' : ''}">
            <div class="route-head">
              <div class="route-head-left">
                <span class="route-title">${escapeHtml(r.label)}</span>
                <span class="mini-tag mini-tag--custom">${escapeHtml(t('routes.tagCustom'))}</span>
                ${r.description ? `<span class="route-desc">${escapeHtml(r.description)}</span>` : ''}
              </div>
              <div class="route-head-right">
                ${formatTriggerBadge(catalog, r, eff, {
                  editAction: 'edit-bot-custom',
                  idAttr: 'route-id',
                  idVal: r.id,
                  editorKey
                })}
                ${renderRowMoreMenu({
                  menuKey: editorKey,
                  editAction: 'edit-bot-custom',
                  idAttr: 'route-id',
                  idVal: r.id,
                  canEditMeta: true,
                  canRestore: false,
                  canDelete: true
                })}
              </div>
            </div>
            ${renderDualModelSlots(catalog, r, eff, {
              editAction: 'edit-bot-custom',
              idAttr: 'route-id',
              idVal: r.id,
              editorKey,
              scopeMode: 'bot-custom'
            })}
          </div>
        </div>
      `
    })
    .join('')

  const botConn = currentBot.connectionStatus || getBotConnectionStatus(currentBot, state)
  const botConnChipHtml =
    botConn === 'connected'
      ? `<button type="button" class="bot-conn-chip bot-conn-chip--ok" data-action="open-bot-guide" data-preselect-bot="${escapeHtml(currentBot.slug)}" title="${escapeHtml(t('bot.chipConnectedTitle'))}"><span class="bot-conn-chip-dot"></span>${escapeHtml(t('bot.chipConnected'))}</button>`
      : botConn === 'needs-mcp'
        ? `<button type="button" class="bot-conn-chip bot-conn-chip--off" data-action="open-bot-guide" data-preselect-bot="${escapeHtml(currentBot.slug)}" title="${escapeHtml(t('bot.chipNoMcpTitle'))}"><span class="bot-conn-chip-dot"></span>${escapeHtml(t('bot.chipNoMcp'))}</button>`
        : `<button type="button" class="bot-conn-chip bot-conn-chip--warn" data-action="open-bot-guide" data-preselect-bot="${escapeHtml(currentBot.slug)}" title="${escapeHtml(t('bot.chipPendingTitle'))}"><span class="bot-conn-chip-dot"></span>${escapeHtml(t('bot.chipPending'))}</button>`

  const botSetupBannerHtml =
    botConn === 'needs-mcp'
      ? `
      <div class="bot-mcp-guide bot-mcp-guide--off">
        <div class="bot-mcp-guide-top">
          <span class="bot-mcp-guide-title">${escapeHtml(t('bot.bannerNoMcpTitle', { name: currentBot.name }))}</span>
        </div>
        <div class="bot-mcp-guide-desc">
          ${t('bot.bannerNoMcpDesc')}
        </div>
      </div>
    `
      : botConn === 'needs-notify'
        ? `
      <div class="bot-mcp-guide bot-mcp-guide--ready">
        <div class="bot-mcp-guide-top">
          <span class="bot-mcp-guide-title">${escapeHtml(t('bot.bannerReadyTitle', { name: currentBot.name }))}</span>
          <button type="button" class="bot-mcp-guide-btn bot-mcp-guide-btn--primary" data-action="open-bot-guide" data-preselect-bot="${escapeHtml(currentBot.slug)}">${escapeHtml(t('bot.bannerReadyBtn'))}</button>
        </div>
      </div>
    `
        : ''

  const overrideCount = Object.keys(botOv?.overrides || {}).length

  return `
    <div class="bot-selector">
      <div class="bot-bar ${uiState.botsExpanded ? '' : 'bot-bar--collapsed'}" id="bot-bar" role="group" aria-label="${escapeHtml(t('scope.filterAria'))}">${botPillsHtml}</div>
      <button type="button" class="bot-expand-btn" id="bot-expand-btn" data-action="toggle-bots-expand" aria-expanded="${uiState.botsExpanded ? 'true' : 'false'}" hidden></button>
    </div>

    <div class="inherit-strip">
      <div class="inherit-seg" role="group" aria-label="${escapeHtml(t('inherit.aria'))}">
        <button
          type="button"
          class="inherit-seg-btn"
          data-action="set-bot-inherit"
          data-inherit="true"
          aria-pressed="${inheritGlobal ? 'true' : 'false'}"
        >
          ${escapeHtml(t('inherit.follow'))}
        </button>
        <button
          type="button"
          class="inherit-seg-btn"
          data-action="set-bot-inherit"
          data-inherit="false"
          aria-pressed="${!inheritGlobal ? 'true' : 'false'}"
        >
          ${escapeHtml(t('inherit.exclusive'))}
        </button>
      </div>
      <div class="inherit-strip-right">
        ${botConnChipHtml}
      </div>
    </div>

    ${botSetupBannerHtml}

    ${
      inheritGlobal
        ? `
        <div class="group-block">
          <div class="group-card">
            ${inheritedRowsHtml || `<div class="empty-box">${escapeHtml(t('routes.emptyUniversal'))}</div>`}
          </div>
        </div>
      `
        : ''
    }

    ${
      customRoutes.length > 0
        ? `
        <div class="group-block">
          <div class="group-header">
            <span class="group-title">${escapeHtml(t('routes.botExclusiveTitle', { name: currentBot.name }))}</span>
          </div>
          <div class="group-card">${customRowsHtml}</div>
        </div>
      `
        : ''
    }

    <button type="button" class="add-row-btn" data-action="add-bot-custom">
      ${ICONS.plus}
      <span>${escapeHtml(t('routes.addBotExclusive', { name: currentBot.name }))}</span>
    </button>

    ${
      inheritGlobal && overrideCount > 0
        ? `
        <div class="bot-reset-footer">
          <button type="button" class="text-link-btn text-link-btn--danger" data-action="reset-bot-override">
            ${escapeHtml(t('routes.resetUniversalBtn', { count: overrideCount }))}
          </button>
        </div>
      `
        : ''
    }
  `
}

/* ---------------- Reusable Model Picker Helpers ---------------- */

function buildProviderPillsHtml(catalog, selectedAgent, attrName) {
  const agents =
    catalog?.agents?.length > 0
      ? catalog.agents
      : [
          { id: 'codex', name: 'Codex' },
          { id: 'opencode', name: 'OpenCode' },
          { id: 'antigravity', name: 'Antigravity' }
        ]
  const list = agents.some((a) => a.id === selectedAgent)
    ? agents
    : [{ id: selectedAgent, name: selectedAgent }, ...agents]

  return list
    .map(
      (a) => `
      <button
        type="button"
        class="pick-pill"
        data-${attrName}="${escapeHtml(a.id)}"
        aria-pressed="${a.id === selectedAgent ? 'true' : 'false'}"
      >
        ${renderProviderLogo(a.id, 'sm')}
        <span>${escapeHtml(a.name)}</span>
      </button>
    `
    )
    .join('')
}

function buildEffortPillsHtml(catalog, agentId, modelId, selectedEffort, attrName) {
  const efforts = [{ value: '', label: t('common.default') }, ...getValidEfforts(catalog, agentId, modelId)]
  if (selectedEffort && !efforts.some((e) => e.value === selectedEffort)) {
    efforts.push({ value: selectedEffort, label: formatEffortShort(selectedEffort) })
  }
  return efforts
    .map(
      (e) => `
      <button
        type="button"
        class="pick-pill"
        data-${attrName}="${escapeHtml(e.value)}"
        aria-pressed="${e.value === (selectedEffort || '') ? 'true' : 'false'}"
      >
        ${escapeHtml(e.label)}
      </button>
    `
    )
    .join('')
}

function buildModelListHtml(catalog, agentId, selectedModel, filterText, attrName) {
  const list = filterModels(catalog, agentId, filterText).slice(0, 120)
  if (list.length === 0) {
    return `<div class="empty-box" style="padding:12px;">${escapeHtml(t('pop.noModelMatch'))}</div>`
  }
  return list
    .map((m) => {
      const short = formatShortModelName(catalog, agentId, m.id)
      const providerSub = formatModelProviderSub(catalog, agentId, m)
      const selected = m.id === selectedModel
      return `
        <button
          type="button"
          class="model-opt"
          data-${attrName}="${escapeHtml(m.id)}"
          aria-selected="${selected ? 'true' : 'false'}"
          title="${escapeHtml(m.id)}"
        >
          <span>${escapeHtml(short)}</span>
          <span class="model-opt-sub">${escapeHtml(providerSub)}</span>
        </button>
      `
    })
    .join('')
}

function renderSelectedSummaryPill(catalog, agentId, modelId, effort, options = {}) {
  if (options.disabled) {
    return `<span class="slot-selected-pill slot-selected-pill--muted">${escapeHtml(t('common.disabled'))}</span>`
  }
  const shortName = formatShortModelName(catalog, agentId, modelId)
  const effortText = formatEffortShort(effort) || t('common.default')
  const warnCls = options.warn ? ' slot-selected-pill--warn' : ''
  return `
    <span class="slot-selected-pill${warnCls}" title="${escapeHtml(formatProviderName(catalog, agentId))} · ${escapeHtml(modelId || t('common.noModel'))}">
      ${renderProviderLogo(agentId, 'sm')}
      <span class="slot-selected-name">${escapeHtml(shortName)}</span>
      <span class="slot-selected-effort">${escapeHtml(effortText)}</span>
    </span>
  `
}

/* ---------------- Floating Anchored Popover Picker ---------------- */

function hidePopoverDom() {
  if (!popoverEl) return
  popoverEl.hidden = true
  popoverEl.innerHTML = ''
}

function closePopover() {
  if (!uiState.editor) return
  if (uiState.triggerTextSaveTimer) {
    clearTimeout(uiState.triggerTextSaveTimer)
    uiState.triggerTextSaveTimer = null
    const snapshot = uiState.editor
    uiState.editor = null
    hidePopoverDom()
    render()
    void savePopoverEditor({ closeOnDone: false, silentToast: true, editorOverride: snapshot })
    return
  }
  uiState.editor = null
  hidePopoverDom()
  render()
}

function positionPopover(anchorRect) {
  if (!popoverEl || popoverEl.hidden || !anchorRect) return
  const margin = 10
  const gap = 6
  const vw = window.innerWidth
  const vh = window.innerHeight

  // Let browser lay out at natural height first
  popoverEl.style.maxHeight = `${Math.min(420, vh - margin * 2)}px`
  const popW = popoverEl.offsetWidth || Math.min(vw - margin * 2, 344)
  const popH = popoverEl.offsetHeight || 280

  // Horizontal clamping: align near anchor left, shifted left if near right edge
  let left = anchorRect.left
  if (left + popW > vw - margin) {
    left = anchorRect.right - popW
  }
  left = Math.max(margin, Math.min(left, vw - popW - margin))

  // Vertical: prefer below the pill, flip above if more room above or doesn't fit below
  const spaceBelow = vh - anchorRect.bottom - margin - gap
  const spaceAbove = anchorRect.top - margin - gap
  let top
  if (spaceBelow >= popH || spaceBelow >= spaceAbove) {
    top = anchorRect.bottom + gap
    if (top + popH > vh - margin) {
      top = Math.max(margin, vh - popH - margin)
    }
  } else {
    top = anchorRect.top - popH - gap
    if (top < margin) {
      top = margin
    }
  }

  popoverEl.style.left = `${Math.round(left)}px`
  popoverEl.style.top = `${Math.round(top)}px`
}

function openPopover({
  key,
  mode,
  state,
  catalog,
  route,
  botInfo,
  taskKey,
  baseGlobalRoute,
  section,
  anchorRect
}) {
  uiState.rowMenuKey = null
  uiState.moreMenuOpen = false
  const targetSection = section || 'primary'

  // Clicking the exact same active pill toggles it closed; clicking another pill switches immediately
  if (uiState.editor?.key === key && uiState.editor?.section === targetSection) {
    closePopover()
    return
  }

  const isOverride = mode === 'bot-override'
  const isNew = !route && !isOverride
  const existingOv = isOverride ? state.botOverrides?.[botInfo.slug]?.overrides?.[taskKey] : null

  const defaultPrimaryAgent = catalog?.agents?.[0]?.id || 'codex'
  const defaultPrimaryPick = defaultModelForAgent(catalog, defaultPrimaryAgent)

  const src = isOverride ? existingOv || baseGlobalRoute : route
  const initialAgent = src?.agent || defaultPrimaryAgent
  const initialModel = src?.model || defaultPrimaryPick.model
  const initialEffort = src?.effort ?? defaultPrimaryPick.effort ?? 'high'

  const existingFb = src?.fallback || null
  const defaultSecAgent = suggestSecondaryAgent(catalog, initialAgent)
  const defaultSecPick = defaultModelForAgent(catalog, defaultSecAgent)
  const defaultTrigger = defaultQuotaTriggerForAgent(initialAgent, catalog?.quotaWindows)

  const autoEnableFb = targetSection === 'fallback' && !(existingFb && existingFb.enabled && existingFb.agent)

  const initialConditions = existingFb
    ? normalizeFallbackConditions(existingFb)
    : defaultTrigger.enabled
      ? [
          {
            id: `c-${Date.now().toString(36)}`,
            type: 'quota',
            provider: defaultTrigger.provider,
            window: defaultTrigger.window,
            metric: 'remaining',
            thresholdPercent: defaultTrigger.thresholdPercent ?? 95
          }
        ]
      : []

  const initialErrorReasons = Array.isArray(existingFb?.errorReasons)
    ? [...existingFb.errorReasons]
    : [...DEFAULT_ERROR_REASONS]

  const copySources = isNew
    ? buildCopyableRouteSources(state, catalog, mode === 'bot-custom' ? botInfo?.slug : GLOBAL_SCOPE)
    : []

  uiState.editor = {
    key,
    section: isNew ? 'new' : targetSection, // 'primary' | 'fallback' | 'trigger' | 'meta' | 'new'
    newTab: 'blank', // 'blank' | 'copy'
    copySourceSlug: copySources[0]?.slug || null,
    copiedFromName: null,
    templatesExpanded: false,
    anchorRect: anchorRect
      ? {
          left: anchorRect.left,
          right: anchorRect.right,
          top: anchorRect.top,
          bottom: anchorRect.bottom,
          width: anchorRect.width,
          height: anchorRect.height
        }
      : { left: 12, right: 340, top: 120, bottom: 150, width: 328, height: 30 },
    mode,
    isNew,
    route: route || null,
    botInfo: botInfo || null,
    taskKey: taskKey || route?.taskKey || '',
    baseGlobalRoute: baseGlobalRoute || null,
    existingOv: existingOv || null,
    primaryFilter: '',
    secondaryFilter: '',
    draft: {
      id: route?.id,
      taskKey: route?.taskKey || taskKey || '',
      label: isOverride ? baseGlobalRoute.label : route?.label || '',
      description: isOverride ? baseGlobalRoute.description || '' : route?.description || '',
      agent: initialAgent,
      model: initialModel,
      effort: initialEffort,
      notes: isOverride
        ? existingOv?.notes ?? baseGlobalRoute.notes ?? ''
        : route?.notes || '',
      enabled: src?.enabled !== false,
      fbEnabled: autoEnableFb || Boolean(existingFb && existingFb.enabled && existingFb.agent),
      fbAgent: existingFb?.agent || defaultSecAgent,
      fbModel: existingFb?.model || defaultSecPick.model,
      fbEffort: existingFb?.effort ?? defaultSecPick.effort ?? 'high',
      fbMode: existingFb?.mode || 'auto',
      fbConditions: initialConditions,
      fbConditionsUserTouched: Boolean(existingFb?.conditions || existingFb?.quotaTrigger),
      fbErrorReasons: initialErrorReasons,
      fbConditionText: existingFb?.conditionText ?? ''
    }
  }

  render()
  renderPopover()
  if (autoEnableFb) {
    // Clicking "+ 备选" activates the suggested fallback immediately so every change is live-saved
    void savePopoverEditor({ closeOnDone: false, silentToast: true })
  }
}

function syncTemplateGridCollapse() {
  if (!popoverEl || !uiState.editor) return
  const grid = popoverEl.querySelector('#ed-template-grid')
  const toggleBtn = popoverEl.querySelector('#ed-template-toggle')
  if (!grid || !toggleBtn) return

  grid.classList.remove('template-grid--collapsed')
  const chips = Array.from(grid.querySelectorAll('.template-chip'))
  if (chips.length === 0) {
    toggleBtn.hidden = true
    return
  }
  const baseTop = chips[0].offsetTop
  const hiddenCount = chips.filter((el) => el.offsetTop - baseTop >= 18).length

  if (hiddenCount === 0) {
    toggleBtn.hidden = true
    return
  }

  const expanded = Boolean(uiState.editor.templatesExpanded)
  if (!expanded) {
    grid.classList.add('template-grid--collapsed')
  }
  toggleBtn.hidden = false
  toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false')
  toggleBtn.innerHTML = expanded
    ? `<span>${escapeHtml(t('common.collapse'))}</span>${ICONS.chevronDown}`
    : `<span>${escapeHtml(t('common.expandMoreItems', { count: hiddenCount }))}</span>${ICONS.chevronDown}`
}

function renderPopover({ resetBodyScroll = false } = {}) {
  const ed = uiState.editor
  const payload = uiState.payload
  if (!popoverEl || !ed || !payload) {
    hidePopoverDom()
    return
  }
  const { catalog } = payload
  const { section, mode, botInfo, draft } = ed
  const isBotCustom = mode === 'bot-custom'

  // Preserve scroll positions inside popover body and model lists across quick picks
  const prevBodyScroll = resetBodyScroll ? 0 : popoverEl.querySelector('.pop-body')?.scrollTop || 0
  const prevPriScroll = popoverEl.querySelector('#ed-model-list')?.scrollTop || 0
  const prevFbScroll = popoverEl.querySelector('#ed-fb-model-list')?.scrollTop || 0

  const quotaWindows = catalog?.quotaWindows || []
  const buildWindowOptionsHtml = (selectedKey) =>
    quotaWindows
      .map((w) => {
        const k = `${w.provider}::${w.window}`
        return `<option value="${escapeHtml(k)}" ${k === selectedKey ? 'selected' : ''}>${escapeHtml(formatWindowLabelLocalized(w))}</option>`
      })
      .join('')

  const templates = getCommonTaskTemplates()
  const templatesHtml = templates.map((tpl) => {
    const active = draft.label.trim() === tpl.label
    return `
      <button
        type="button"
        class="template-chip"
        data-ed-template="${escapeHtml(tpl.taskKey)}"
        aria-pressed="${active ? 'true' : 'false'}"
        title="${escapeHtml(tpl.description)}"
      >
        ${escapeHtml(tpl.label)}
      </button>
    `
  }).join('')

  const templateBoxHtml = `
    <div class="template-box">
      <div class="field-label">
        <span>${escapeHtml(t('pop.templatesTitle'))}</span>
        <button
          type="button"
          class="template-toggle-btn"
          id="ed-template-toggle"
          data-ed-action="toggle-templates"
          aria-expanded="${ed.templatesExpanded ? 'true' : 'false'}"
          hidden
        ></button>
      </div>
      <div class="template-grid ${ed.templatesExpanded ? '' : 'template-grid--collapsed'}" id="ed-template-grid">${templatesHtml}</div>
    </div>
  `

  let html = ''

  if (section === 'primary') {
    html = `
      <div class="pop-head">
        <div class="pop-head-left">
          <span class="slot-role-badge slot-role-badge--primary">${escapeHtml(t('pop.currentPrimary'))}</span>
          <span class="pop-summary-wrap" id="ed-pri-summary">
            ${renderSelectedSummaryPill(catalog, draft.agent, draft.model, draft.effort)}
          </span>
        </div>
        <button type="button" class="icon-btn" data-ed-action="cancel" aria-label="${escapeHtml(t('common.close'))}">${ICONS.close}</button>
      </div>
      <div class="pop-body">
        <div class="pill-group" id="ed-agent-pills">${buildProviderPillsHtml(catalog, draft.agent, 'ed-pick-agent')}</div>
        <input id="ed-model-search" class="input" type="search" value="${escapeHtml(ed.primaryFilter)}" placeholder="${escapeHtml(t('pop.searchModel'))}" />
        <div class="model-list" id="ed-model-list">${buildModelListHtml(catalog, draft.agent, draft.model, ed.primaryFilter, 'ed-pick-model')}</div>
        <div class="field">
          <div class="field-label">${escapeHtml(t('pop.effort'))}</div>
          <div class="pill-group" id="ed-effort-pills">${buildEffortPillsHtml(catalog, draft.agent, draft.model, draft.effort, 'ed-pick-effort')}</div>
        </div>
      </div>
    `
  } else if (section === 'fallback') {
    html = `
      <div class="pop-head">
        <div class="pop-head-left">
          <span class="slot-role-badge slot-role-badge--secondary">${escapeHtml(t('pop.currentFallback'))}</span>
          <span class="pop-summary-wrap" id="ed-fb-summary">
            ${renderSelectedSummaryPill(catalog, draft.fbAgent, draft.fbModel, draft.fbEffort, {
              warn: draft.fbMode === 'force-fallback'
            })}
          </span>
        </div>
        <button type="button" class="icon-btn" data-ed-action="cancel" aria-label="${escapeHtml(t('common.close'))}">${ICONS.close}</button>
      </div>
      <div class="pop-body">
        <div class="pill-group" id="ed-fb-agent-pills">${buildProviderPillsHtml(catalog, draft.fbAgent, 'ed-pick-fb-agent')}</div>
        <input id="ed-fb-model-search" class="input" type="search" value="${escapeHtml(ed.secondaryFilter)}" placeholder="${escapeHtml(t('pop.searchModel'))}" />
        <div class="model-list" id="ed-fb-model-list">${buildModelListHtml(catalog, draft.fbAgent, draft.fbModel, ed.secondaryFilter, 'ed-pick-fb-model')}</div>
        <div class="field">
          <div class="field-label">${escapeHtml(t('pop.effort'))}</div>
          <div class="pill-group" id="ed-fb-effort-pills">${buildEffortPillsHtml(catalog, draft.fbAgent, draft.fbModel, draft.fbEffort, 'ed-pick-fb-effort')}</div>
        </div>
      </div>
    `
  } else if (section === 'trigger') {
    const isManualMode = draft.fbMode !== 'auto'
    const modeDesc = getFallbackModeDescription(draft.fbMode)
    const conds = Array.isArray(draft.fbConditions) ? draft.fbConditions : []

    const condRowsHtml =
      conds.length === 0
        ? `<div class="empty-box" style="padding:10px;">${escapeHtml(t('pop.noConditions'))}</div>`
        : conds
            .map((cond, idx) => {
              const prefixHtml =
                idx === 0
                  ? `<span class="cond-prefix">${escapeHtml(t('pop.condWhen'))}</span>`
                  : `<button type="button" class="cond-joiner-btn ${cond.joiner === 'and' ? 'cond-joiner-btn--and' : ''}" data-ed-c-joiner="${idx}" title="${escapeHtml(t('pop.condJoinerTitle'))}">${escapeHtml(cond.joiner === 'and' ? t('pop.condAnd') : t('pop.condOr'))}</button>`

              const typeSelectHtml = `
                <select class="cond-select cond-select--type" data-ed-c-type="${idx}" aria-label="${escapeHtml(t('pop.condTypeAria'))}">
                  <option value="quota" ${cond.type === 'quota' ? 'selected' : ''}>${escapeHtml(t('pop.condTypeQuota'))}</option>
                  <option value="schedule" ${cond.type === 'schedule' ? 'selected' : ''}>${escapeHtml(t('pop.condTypeSchedule'))}</option>
                </select>
              `

              const removeBtnHtml = `<button type="button" class="icon-btn" data-ed-c-remove="${idx}" aria-label="${escapeHtml(t('pop.condRemove'))}" title="${escapeHtml(t('pop.condRemove'))}">${ICONS.close}</button>`

              if (cond.type === 'schedule') {
                return `
                  <div class="cond-rule" data-cond-idx="${idx}">
                    <div class="cond-rule-row">
                      ${prefixHtml}
                      ${typeSelectHtml}
                      <select class="cond-select cond-select--grow" data-ed-c-days="${idx}" aria-label="${escapeHtml(t('pop.condDaysAria'))}">
                        <option value="all" ${cond.days === 'all' ? 'selected' : ''}>${escapeHtml(t('pop.daysAll'))}</option>
                        <option value="weekdays" ${cond.days === 'weekdays' ? 'selected' : ''}>${escapeHtml(t('pop.daysWeekdays'))}</option>
                        <option value="weekends" ${cond.days === 'weekends' ? 'selected' : ''}>${escapeHtml(t('pop.daysWeekends'))}</option>
                      </select>
                      ${removeBtnHtml}
                    </div>
                    <div class="cond-rule-row">
                      <input type="time" class="cond-time-input" value="${escapeHtml(cond.startTime || '09:00')}" data-ed-c-start="${idx}" />
                      <span class="field-hint">${escapeHtml(t('pop.condTo'))}</span>
                      <input type="time" class="cond-time-input" value="${escapeHtml(cond.endTime || '18:00')}" data-ed-c-end="${idx}" />
                      <span class="field-hint">${escapeHtml(t('pop.condSwitchSuffix'))}</span>
                    </div>
                  </div>
                `
              }

              const isRem = cond.metric === 'remaining'
              const remVal = Math.max(0, Math.min(99, 100 - (cond.thresholdPercent ?? 95)))
              const usedVal = Math.max(1, Math.min(100, cond.thresholdPercent ?? 95))
              const numVal = isRem ? remVal : usedVal

              return `
                <div class="cond-rule" data-cond-idx="${idx}">
                  <div class="cond-rule-row">
                    ${prefixHtml}
                    ${typeSelectHtml}
                    <select class="cond-select cond-select--grow" data-ed-c-window="${idx}" aria-label="${escapeHtml(t('pop.condWindowAria'))}">${buildWindowOptionsHtml(`${cond.provider}::${cond.window}`)}</select>
                    ${removeBtnHtml}
                  </div>
                  <div class="cond-rule-row">
                    <select class="cond-select cond-select--metric" data-ed-c-metric="${idx}" aria-label="${escapeHtml(t('pop.condMetricAria'))}">
                      <option value="remaining" ${isRem ? 'selected' : ''}>${escapeHtml(t('pop.metricRemaining'))}</option>
                      <option value="used" ${!isRem ? 'selected' : ''}>${escapeHtml(t('pop.metricUsed'))}</option>
                    </select>
                    <label class="cond-num-wrap">
                      <input
                        type="number"
                        class="cond-num-input"
                        min="${isRem ? 0 : 1}"
                        max="${isRem ? 99 : 100}"
                        step="1"
                        value="${numVal}"
                        data-ed-c-num="${idx}"
                        aria-label="${escapeHtml(t('pop.condThresholdAria'))}"
                      />
                      <span class="cond-num-unit">%</span>
                    </label>
                    <span class="cond-eq-text">${escapeHtml(t('pop.condSwitchSuffix'))}</span>
                  </div>
                </div>
              `
            })
            .join('')

    const addBarHtml =
      conds.length >= 6
        ? ''
        : conds.length === 0
          ? `
            <div class="cond-add-bar">
              <button type="button" class="cond-add-btn" data-ed-add-cond="or:quota">${ICONS.plus}<span>${escapeHtml(t('pop.addQuotaCond'))}</span></button>
              <button type="button" class="cond-add-btn" data-ed-add-cond="or:schedule">${ICONS.plus}<span>${escapeHtml(t('pop.addScheduleCond'))}</span></button>
            </div>
          `
          : `
            <div class="cond-add-bar">
              <button type="button" class="cond-add-btn" data-ed-add-cond="or:quota">${ICONS.plus}<span>${escapeHtml(t('pop.addOrCond'))}</span></button>
              <button type="button" class="cond-add-btn" data-ed-add-cond="and:quota">${ICONS.plus}<span>${escapeHtml(t('pop.addAndCond'))}</span></button>
            </div>
          `

    html = `
      <div class="pop-head">
        <div class="pop-head-left">
          <span class="slot-badge slot-badge--secondary" aria-hidden="true">${ICONS.strategy}</span>
          <span class="pop-title-text">${escapeHtml(t('pop.strategyTitle', { name: draft.label || t('pop.taskFallbackName') }))}</span>
        </div>
        <button type="button" class="icon-btn" data-ed-action="cancel" aria-label="${escapeHtml(t('common.close'))}">${ICONS.close}</button>
      </div>
      <div class="pop-body">
        <div class="field">
          <div class="field-label">${escapeHtml(t('pop.switchMode'))}</div>
          <div class="pill-group" id="ed-fb-mode-pills">
            <button type="button" class="pick-pill" data-ed-pick-fb-mode="auto" aria-pressed="${draft.fbMode === 'auto' ? 'true' : 'false'}">${escapeHtml(t('pop.modeAuto'))}</button>
            <button type="button" class="pick-pill" data-ed-pick-fb-mode="force-fallback" aria-pressed="${draft.fbMode === 'force-fallback' ? 'true' : 'false'}">${escapeHtml(t('pop.modeForceFallback'))}</button>
            <button type="button" class="pick-pill" data-ed-pick-fb-mode="force-primary" aria-pressed="${draft.fbMode === 'force-primary' ? 'true' : 'false'}">${escapeHtml(t('pop.modeForcePrimary'))}</button>
          </div>
          <div class="mode-hint ${isManualMode ? 'mode-hint--manual' : ''}">${escapeHtml(modeDesc)}</div>
        </div>

        <div class="trigger-conditions ${isManualMode ? 'trigger-conditions--muted' : ''}">
          <div class="field">
            <div class="field-label">
              <span>${escapeHtml(t('pop.conditionsTitle'))}</span>
            </div>
            <div class="cond-list">${condRowsHtml}</div>
            ${addBarHtml}
            <span class="cond-summary-note">${escapeHtml(isManualMode ? (isEnglish() ? 'Manual mode active — rules below are paused' : '当前为手动模式，下方条件暂不生效') : t('pop.condAutoRestoreHint'))}</span>
          </div>

          <div class="fallback-footnote">
            ${escapeHtml(t('pop.condErrorFallbackNote'))}
          </div>
        </div>
      </div>
    `
  } else if (section === 'meta') {
    html = `
      <div class="pop-head">
        <div class="pop-head-left">
          <span class="pop-title-text">${escapeHtml(t('pop.metaTitle'))}</span>
        </div>
        <button type="button" class="icon-btn" data-ed-action="cancel" aria-label="${escapeHtml(t('common.close'))}">${ICONS.close}</button>
      </div>
      <div class="pop-body">
        ${templateBoxHtml}
        <div class="field">
          <label class="field-label" for="ed-label">
            <span>${escapeHtml(t('pop.taskName'))}</span>
          </label>
          <input id="ed-label" class="input" type="text" value="${escapeHtml(draft.label)}" placeholder="${escapeHtml(t('pop.taskNamePlaceholder'))}" />
        </div>
        <div class="field">
          <label class="field-label" for="ed-desc">
            <span>${escapeHtml(t('pop.taskDesc'))}</span>
          </label>
          <input id="ed-desc" class="input" type="text" value="${escapeHtml(draft.description)}" placeholder="${escapeHtml(t('pop.taskDescPlaceholder'))}" />
        </div>
        <div class="field">
          <label class="field-label" for="ed-notes">
            <span>${escapeHtml(t('pop.taskNotes'))}</span>
          </label>
          <input id="ed-notes" class="input" type="text" value="${escapeHtml(draft.notes)}" placeholder="${escapeHtml(t('pop.taskNotesPlaceholder'))}" />
        </div>
      </div>
      <div class="pop-foot">
        <span></span>
        <div class="dialog-foot-right">
          <button type="button" class="btn btn--secondary btn--sm" data-ed-action="cancel">${escapeHtml(t('common.cancel'))}</button>
          <button type="button" class="btn btn--primary btn--sm" data-ed-action="save">${escapeHtml(t('common.save'))}</button>
        </div>
      </div>
    `
  } else {
    const copySources = buildCopyableRouteSources(
      payload.state,
      catalog,
      isBotCustom ? botInfo?.slug : GLOBAL_SCOPE
    )
    const hasCopySources = copySources.length > 0
    const activeNewTab = hasCopySources && ed.newTab === 'copy' ? 'copy' : 'blank'
    const activeCopySource =
      copySources.find((s) => s.slug === ed.copySourceSlug) || copySources[0] || null

    const tabsHtml = hasCopySources
      ? `
        <div class="pop-tabs" role="tablist">
          <button type="button" class="pop-tab" role="tab" data-ed-new-tab="blank" aria-selected="${activeNewTab === 'blank' ? 'true' : 'false'}">${escapeHtml(t('pop.tabBlank'))}</button>
          <button type="button" class="pop-tab" role="tab" data-ed-new-tab="copy" aria-selected="${activeNewTab === 'copy' ? 'true' : 'false'}">${escapeHtml(t('pop.tabCopy'))}</button>
        </div>
      `
      : ''

    if (activeNewTab === 'copy' && activeCopySource) {
      const sourcePillsHtml = copySources
        .map(
          (src) => `
          <button
            type="button"
            class="copy-source-pill"
            data-ed-copy-src="${escapeHtml(src.slug)}"
            aria-pressed="${src.slug === activeCopySource.slug ? 'true' : 'false'}"
          >
            ${renderBotAvatar(src, 'sm')}
            <span>${escapeHtml(src.name)}</span>
          </button>
        `
        )
        .join('')

      const routesListHtml = activeCopySource.routes
        .map((item) => {
          const r = item.route
          const priName = formatShortModelName(catalog, r.agent, r.model)
          const priEff = formatEffortShort(r.effort)
          const hasFb = Boolean(r.fallback?.enabled && r.fallback?.agent)
          const fbName = hasFb ? formatShortModelName(catalog, r.fallback.agent, r.fallback.model) : ''
          const fbEff = hasFb ? formatEffortShort(r.fallback.effort) : ''
          return `
            <div class="copy-route-card">
              <button
                type="button"
                class="copy-route-info"
                data-ed-copy-load="${escapeHtml(item.uid)}"
              >
                <div class="copy-route-title-row">
                  <span class="copy-route-title">${escapeHtml(r.label)}</span>
                  <span class="mini-tag mini-tag--custom">${escapeHtml(item.tag)}</span>
                </div>
                <div class="copy-route-models">
                  <span class="copy-route-model-chip">
                    ${renderProviderLogo(r.agent, 'sm')}
                    <span>${escapeHtml(priName)}${priEff ? ` · ${escapeHtml(priEff)}` : ''}</span>
                  </span>
                  ${
                    hasFb
                      ? `
                        <span>→</span>
                        <span class="copy-route-model-chip">
                          ${renderProviderLogo(r.fallback.agent, 'sm')}
                          <span>${escapeHtml(fbName)}${fbEff ? ` · ${escapeHtml(fbEff)}` : ''}</span>
                        </span>
                      `
                      : ''
                  }
                </div>
              </button>
              <div class="copy-route-actions">
                <button
                  type="button"
                  class="btn btn--primary btn--sm"
                  data-ed-copy-instant="${escapeHtml(item.uid)}"
                >
                  ${escapeHtml(t('pop.copyBtn'))}
                </button>
              </div>
            </div>
          `
        })
        .join('')

      html = `
        <div class="pop-head">
          <div class="pop-head-left">
            <span class="pop-title-text">${escapeHtml(isBotCustom ? t('pop.newBotTitle', { name: botInfo?.name || '' }) : t('pop.newUniversalTitle'))}</span>
          </div>
          <button type="button" class="icon-btn" data-ed-action="cancel" aria-label="${escapeHtml(t('common.close'))}">${ICONS.close}</button>
        </div>
        <div class="pop-body">
          ${tabsHtml}
          <div class="field">
            <div class="field-label">${escapeHtml(t('pop.copySourceTitle'))}</div>
            <div class="copy-source-bar">${sourcePillsHtml}</div>
          </div>
          <div class="field">
            <div class="field-label">
              <span>${escapeHtml(t('pop.copySelectTask'))}</span>
              <span class="field-hint">${escapeHtml(t('pop.copySelectHint'))}</span>
            </div>
            <div class="copy-route-list">${routesListHtml}</div>
          </div>
        </div>
      `
    } else {
      html = `
        <div class="pop-head">
          <div class="pop-head-left">
            <span class="pop-title-text">${escapeHtml(isBotCustom ? t('pop.newBotTitle', { name: botInfo?.name || '' }) : t('pop.newUniversalTitle'))}</span>
          </div>
          <button type="button" class="icon-btn" data-ed-action="cancel" aria-label="${escapeHtml(t('common.close'))}">${ICONS.close}</button>
        </div>
        <div class="pop-body">
          ${tabsHtml}
          ${
            ed.copiedFromName
              ? `<div class="copied-banner"><span>${escapeHtml(t('pop.copiedFromBanner', { source: ed.copiedFromName }))}</span></div>`
              : ''
          }
          ${templateBoxHtml}
          <div class="field">
            <label class="field-label" for="ed-label">
              <span>${escapeHtml(t('pop.taskName'))}</span>
            </label>
            <input id="ed-label" class="input" type="text" value="${escapeHtml(draft.label)}" placeholder="${escapeHtml(t('pop.taskNamePlaceholder'))}" />
          </div>
          <div class="field">
            <label class="field-label" for="ed-desc">
              <span>${escapeHtml(t('pop.taskDesc'))}</span>
            </label>
            <input id="ed-desc" class="input" type="text" value="${escapeHtml(draft.description)}" placeholder="${escapeHtml(t('pop.taskDescPlaceholder'))}" />
          </div>
          <div class="field">
            <div class="field-label">
              <span>${escapeHtml(t('pop.primaryModel'))}</span>
              <span class="pop-summary-wrap" id="ed-pri-summary">
                ${renderSelectedSummaryPill(catalog, draft.agent, draft.model, draft.effort)}
              </span>
            </div>
            <div class="pill-group" id="ed-agent-pills">${buildProviderPillsHtml(catalog, draft.agent, 'ed-pick-agent')}</div>
            <input id="ed-model-search" class="input" type="search" value="${escapeHtml(ed.primaryFilter)}" placeholder="${escapeHtml(t('pop.searchModel'))}" />
            <div class="model-list" id="ed-model-list">${buildModelListHtml(catalog, draft.agent, draft.model, ed.primaryFilter, 'ed-pick-model')}</div>
          </div>
          <div class="field">
            <div class="field-label">${escapeHtml(t('pop.effort'))}</div>
            <div class="pill-group" id="ed-effort-pills">${buildEffortPillsHtml(catalog, draft.agent, draft.model, draft.effort, 'ed-pick-effort')}</div>
          </div>
        </div>
        <div class="pop-foot">
          <span class="field-hint">${escapeHtml(draft.fbEnabled ? (isEnglish() ? 'Includes fallback model & strategy' : '将一并创建备选模型与切换策略') : (isEnglish() ? 'Add a fallback right after creating' : '创建后可点右侧 + 备选'))}</span>
          <div class="dialog-foot-right">
            <button type="button" class="btn btn--secondary btn--sm" data-ed-action="cancel">${escapeHtml(t('common.cancel'))}</button>
            <button type="button" class="btn btn--primary btn--sm" data-ed-action="save">${escapeHtml(t('pop.createTask'))}</button>
          </div>
        </div>
      `
    }
  }

  popoverEl.innerHTML = html
  popoverEl.hidden = false
  syncTemplateGridCollapse()
  positionPopover(ed.anchorRect)

  const newBody = popoverEl.querySelector('.pop-body')
  if (newBody && prevBodyScroll > 0) newBody.scrollTop = prevBodyScroll
  const newPriList = popoverEl.querySelector('#ed-model-list')
  if (newPriList && prevPriScroll > 0) newPriList.scrollTop = prevPriScroll
  const newFbList = popoverEl.querySelector('#ed-fb-model-list')
  if (newFbList && prevFbScroll > 0) newFbList.scrollTop = prevFbScroll
}

async function savePopoverEditor({ closeOnDone = true, silentToast = false, editorOverride = null } = {}) {
  const ed = editorOverride || uiState.editor
  if (!ed) return
  const { mode, botInfo, taskKey, draft } = ed
  const isGlobal = mode === 'global'
  const isOverride = mode === 'bot-override'

  const cleanConditions = (Array.isArray(draft.fbConditions) ? draft.fbConditions : []).map((c, idx) =>
    c.type === 'schedule'
      ? {
          id: c.id || `c-${idx}`,
          joiner: idx === 0 ? undefined : c.joiner === 'and' ? 'and' : 'or',
          type: 'schedule',
          days: c.days || 'weekdays',
          startTime: c.startTime || '09:00',
          endTime: c.endTime || '18:00'
        }
      : {
          id: c.id || `c-${idx}`,
          joiner: idx === 0 ? undefined : c.joiner === 'and' ? 'and' : 'or',
          type: 'quota',
          provider: c.provider || 'codex',
          window: c.window || 'session',
          metric: c.metric === 'remaining' ? 'remaining' : 'used',
          thresholdPercent: Math.max(1, Math.min(100, Math.round(c.thresholdPercent ?? 95)))
        }
  )

  const firstQuota = cleanConditions.find((c) => c.type === 'quota')
  const compatQuotaTrigger = firstQuota
    ? {
        enabled: true,
        provider: firstQuota.provider,
        window: firstQuota.window,
        thresholdPercent: firstQuota.thresholdPercent,
        displayMetric: firstQuota.metric,
        autoRestore: true,
        restoreBelowPercent: Math.max(0, firstQuota.thresholdPercent - 1)
      }
    : {
        enabled: false,
        provider: 'codex',
        window: 'session',
        thresholdPercent: 95,
        displayMetric: 'remaining',
        autoRestore: true,
        restoreBelowPercent: 50
      }

  const fallbackPayload = draft.fbEnabled
    ? {
        enabled: true,
        agent: draft.fbAgent,
        model: String(draft.fbModel || '').trim(),
        effort: draft.fbEffort || null,
        mode: draft.fbMode,
        conditions: cleanConditions,
        quotaTrigger: compatQuotaTrigger,
        errorReasons: Array.isArray(draft.fbErrorReasons) ? draft.fbErrorReasons : [],
        conditionText: String(draft.fbConditionText || '').trim() || undefined
      }
    : null

  try {
    let res
    if (isOverride) {
      res = await callWorker('ams.setBotTaskOverride', {
        botSlug: botInfo.slug,
        botId: botInfo.id,
        botName: botInfo.name,
        taskKey,
        override: {
          agent: draft.agent,
          model: String(draft.model || '').trim(),
          effort: draft.effort || null,
          fallback: fallbackPayload,
          notes: String(draft.notes || '').trim() || undefined,
          enabled: true
        }
      })
    } else {
      const label = String(draft.label || '').trim()
      if (!label) {
        showToast(t('toast.needTaskName'))
        return
      }
      const routePayload = {
        id: draft.id,
        taskKey: draft.taskKey || label,
        label,
        description: String(draft.description || '').trim() || undefined,
        agent: draft.agent,
        model: String(draft.model || '').trim(),
        effort: draft.effort || null,
        fallback: fallbackPayload,
        notes: String(draft.notes || '').trim() || undefined,
        enabled: true
      }
      res = isGlobal
        ? await callWorker('ams.upsertGlobalRoute', { route: routePayload })
        : await callWorker('ams.upsertBotCustomRoute', {
            botSlug: botInfo.slug,
            botId: botInfo.id,
            botName: botInfo.name,
            route: routePayload
          })
    }
    if (closeOnDone) {
      uiState.editor = null
      hidePopoverDom()
    }
    applyPayload(res)
    if (!silentToast) showToast(t('common.saved'))
  } catch (err) {
    showToast(errMsg(err))
  }
}

/* ---------------- History, Import & Bot Notify Modals ---------------- */

function openHistoryModal(state) {
  const history = state.switchHistory || []
  const rowsHtml =
    history.length === 0
      ? `<div class="empty-box">${escapeHtml(t('history.empty'))}</div>`
      : history
          .slice(0, 20)
          .map((item) => {
            const tag =
              item.source === 'auto'
                ? t('history.auto')
                : item.source === 'auto-restore'
                  ? t('history.autoRestore')
                  : t('history.manual')
            const who = item.botName ? `${item.botName} · ${item.routeLabel}` : item.routeLabel
            return `
              <div class="history-row">
                <div class="history-top">
                  <span>${escapeHtml(tag)} · ${escapeHtml(who)}</span>
                  <span>${escapeHtml(formatRelativeTime(item.at))}</span>
                </div>
                <div>${escapeHtml(item.reason)}</div>
              </div>
            `
          })
          .join('')

  openModal({
    title: t('history.title'),
    bodyHtml: `<div>${rowsHtml}</div>`,
    footHtml: `
      <span></span>
      <div class="dialog-foot-right">
        <button type="button" class="btn btn--secondary" id="m-done">${escapeHtml(t('common.close'))}</button>
      </div>
    `,
    onMount({ foot, close }) {
      foot.querySelector('#m-done').addEventListener('click', close)
    }
  })
}

function openImportJsonModal() {
  openModal({
    title: t('import.title'),
    bodyHtml: `
      <div class="field">
        <label class="field-label" for="imp-json">${escapeHtml(t('import.label'))}</label>
        <textarea id="imp-json" class="textarea" rows="7" placeholder="${escapeHtml(t('import.placeholder'))}"></textarea>
      </div>
    `,
    footHtml: `
      <span></span>
      <div class="dialog-foot-right">
        <button type="button" class="btn btn--secondary" id="m-cancel">${escapeHtml(t('common.cancel'))}</button>
        <button type="button" class="btn btn--primary" id="m-import">${escapeHtml(t('import.btn'))}</button>
      </div>
    `,
    onMount({ body, foot, close }) {
      foot.querySelector('#m-cancel').addEventListener('click', close)
      foot.querySelector('#m-import').addEventListener('click', async () => {
        const json = body.querySelector('#imp-json').value.trim()
        if (!json) {
          showToast(t('import.needJson'))
          return
        }
        try {
          const res = await callWorker('ams.importJson', { json, replaceAll: false })
          applyPayload({ ...uiState.payload, state: res.state })
          close()
          showToast(t('import.done', { count: res.importedRoutes }))
        } catch (err) {
          showToast(errMsg(err))
        }
      })
    }
  })
}

function openBotGuideModal(initialPayload, options = {}) {
  let curPayload = initialPayload
  const preselectSlug = options.preselectSlug || null
  const deliveryState = new Map()
  const defaultPrompt = getBotPromptSnippet()
  let step = 1
  let sending = false
  let rechecking = false
  let sentDone = false

  function getModalData() {
    const { catalog, mcp, state } = curPayload
    const mcpOk = Boolean(mcp?.scriptReady && mcp?.stateMirrorReady)
    const bots = sortBotsByConnectionStatus(getActiveBots(catalog), state)
    const stats = summarizeBotConnections(state, catalog)
    return { catalog, mcp, state, mcpOk, bots, stats }
  }

  function isBotSelectable(bot, state) {
    return getBotConnectionStatus(bot, state) === 'needs-notify'
  }

  function buildInitialSelection() {
    const { bots, state } = getModalData()
    const set = new Set()
    if (preselectSlug) {
      const target = bots.find((b) => b.slug === preselectSlug)
      if (target && isBotSelectable(target, state)) {
        set.add(target.slug)
        return set
      }
    }
    for (const b of bots) {
      if (isBotSelectable(b, state)) set.add(b.slug)
    }
    return set
  }

  const selectedSlugs = buildInitialSelection()

  function renderBotRows(container) {
    const { bots, state } = getModalData()
    if (bots.length === 0) {
      container.innerHTML = `<div class="empty-box">${escapeHtml(t('connect.emptyBots'))}</div>`
      return
    }
    container.innerHTML = bots
      .map((b) => {
        const conn = getBotConnectionStatus(b, state)
        const selectable = conn === 'needs-notify'
        const checked = selectable && selectedSlugs.has(b.slug)
        const prevNotifiedAt = state?.botNotifiedAt?.[b.slug]
        const missingMcp = conn === 'needs-mcp'

        let badgeHtml = ''
        let rowTitle = ''
        if (missingMcp) {
          badgeHtml = `<span class="bot-notify-badge bot-notify-badge--nomcp" title="${escapeHtml(t('connect.badgeNoMcpTip'))}">${escapeHtml(t('connect.badgeNoMcp'))}</span>`
          rowTitle = t('connect.rowDisabledNoMcp')
        } else if (conn === 'connected') {
          const tip = prevNotifiedAt
            ? t('connect.badgeConnectedTip', { time: formatRelativeTime(prevNotifiedAt) })
            : t('bot.chipConnected')
          badgeHtml = `<span class="bot-notify-badge bot-notify-badge--sent" title="${escapeHtml(tip)}">${escapeHtml(t('connect.badgeConnected'))}</span>`
          rowTitle = t('connect.rowDisabledDone')
        } else {
          badgeHtml = `<span class="bot-notify-badge bot-notify-badge--ready" title="${escapeHtml(t('connect.badgePendingTip'))}">${escapeHtml(t('connect.badgePending'))}</span>`
        }

        const rowCls = !selectable
          ? missingMcp
            ? 'bot-notify-row bot-notify-row--disabled bot-notify-row--nomcp'
            : 'bot-notify-row bot-notify-row--disabled bot-notify-row--done'
          : 'bot-notify-row'
        const connDotHtml =
          conn === 'connected'
            ? '<span class="bot-conn-dot bot-conn-dot--ok" aria-hidden="true"></span>'
            : conn === 'needs-mcp'
              ? '<span class="bot-conn-dot bot-conn-dot--off" aria-hidden="true"></span>'
              : '<span class="bot-conn-dot bot-conn-dot--warn" aria-hidden="true"></span>'

        return `
          <div class="bot-notify-item" data-bot-item="${escapeHtml(b.slug)}">
            <label class="${rowCls}"${rowTitle ? ` title="${escapeHtml(rowTitle)}"` : ''}>
              <span class="bot-notify-left">
                <input type="checkbox" data-bot-check="${escapeHtml(b.slug)}" ${checked ? 'checked' : ''} ${!selectable || sending ? 'disabled' : ''} />
                <span class="bot-avatar-wrap">${renderBotAvatar(b, 'md')}${connDotHtml}</span>
                <span class="bot-notify-name">${escapeHtml(b.name)}</span>
              </span>
              ${badgeHtml}
            </label>
          </div>
        `
      })
      .join('')
  }

  function buildStatusBarHtml() {
    const { mcpOk, stats } = getModalData()
    return `
      <span class="guide-status-left">
        <span class="guide-dot ${mcpOk ? 'guide-dot--ok' : 'guide-dot--warn'}"></span>
        <span>${escapeHtml(mcpOk ? t('connect.mcpReady') : t('connect.mcpWaiting'))}</span>
      </span>
      <span class="guide-status-right">
        <span class="guide-status-meta">${escapeHtml(
          rechecking
            ? t('connect.checking')
            : t('connect.metaCounts', {
                mcpReady: stats.mcpReadyCount,
                total: stats.total,
                connected: stats.connected
              })
        )}</span>
      </span>
    `
  }

  function buildStepperHtml() {
    const step1Done = step === 2
    const canGoStep2 = selectedSlugs.size > 0
    return `
      <button type="button" class="guide-step ${step === 1 ? 'is-active' : 'is-done'}" data-guide-step="1" ${sending ? 'disabled' : ''}>
        <span class="guide-step-num">${step1Done ? ICONS.check : '1'}</span>
        <span>${escapeHtml(t('connect.step1'))}</span>
      </button>
      <span class="guide-step-line ${step === 2 ? 'is-active' : ''}" aria-hidden="true"></span>
      <button type="button" class="guide-step ${step === 2 ? 'is-active' : ''}" data-guide-step="2" ${!canGoStep2 || sending ? 'disabled' : ''}>
        <span class="guide-step-num">2</span>
        <span>${escapeHtml(t('connect.step2'))}</span>
      </button>
    `
  }

  function buildMcpHelpBoxHtml() {
    const { bots, stats } = getModalData()
    if (stats.needsMcp === 0) return ''
    const missingNames = bots
      .filter((b) => b.hasPluginMcp === false)
      .map((b) => b.name)
      .join(isEnglish() ? ', ' : '、')
    return `
      <div class="mcp-enable-guide">
        <div class="mcp-enable-guide-head">
          <span>${escapeHtml(t('connect.helpHead', { count: stats.needsMcp }))}</span>
        </div>
        <div class="mcp-enable-guide-steps">
          <div>${t('connect.helpStep1', { names: escapeHtml(missingNames) })}</div>
          <div>${t('connect.helpStep2')}</div>
        </div>
      </div>
    `
  }

  function buildRecipientsHtml() {
    const { bots } = getModalData()
    const targets = bots.filter((b) => selectedSlugs.has(b.slug))
    if (targets.length === 0) {
      return `<div class="empty-box" style="padding:10px;">${escapeHtml(t('connect.noRecipients'))}</div>`
    }
    const chips = targets
      .map((b) => {
        const live = deliveryState.get(b.slug)
        let stateTag = ''
        let chipCls = 'recipient-chip'
        if (live?.status === 'sending') {
          stateTag = `<span class="recipient-chip-state">${escapeHtml(t('connect.chipSending'))}</span>`
          chipCls += ' recipient-chip--sending'
        } else if (live?.status === 'sent') {
          stateTag = `<span class="recipient-chip-state">${escapeHtml(t('connect.chipSent'))}</span>`
          chipCls += ' recipient-chip--sent'
        } else if (live?.status === 'err') {
          stateTag = `<span class="recipient-chip-state" title="${escapeHtml(live.error || '')}">${escapeHtml(t('connect.chipFailed'))}</span>`
          chipCls += ' recipient-chip--err'
        } else if (b.hasPluginMcp === false) {
          stateTag = `<span class="recipient-chip-state">${escapeHtml(t('connect.badgeNoMcp'))}</span>`
          chipCls += ' recipient-chip--warn'
        }
        return `
          <span class="${chipCls}">
            ${renderBotAvatar(b, 'sm')}
            <span>${escapeHtml(b.name)}</span>
            ${stateTag}
          </span>
        `
      })
      .join('')

    const errors = targets
      .map((b) => ({ bot: b, live: deliveryState.get(b.slug) }))
      .filter((x) => x.live?.status === 'err' && x.live.error)
      .map(
        (x) =>
          `<div class="recipient-err-line">${escapeHtml(x.bot.name)}: ${escapeHtml(x.live.error)}</div>`
      )
      .join('')

    return `
      <div class="recipient-chips">${chips}</div>
      ${errors ? `<div class="recipient-err-list">${errors}</div>` : ''}
    `
  }

  openModal({
    title: t('connect.title'),
    bodyHtml: `
      <div class="guide-status-bar" id="g-status-bar">${buildStatusBarHtml()}</div>
      <div class="guide-stepper" id="g-stepper" role="tablist">${buildStepperHtml()}</div>

      <section class="guide-step-pane" id="g-step-1">
        <div class="field">
          <div class="field-label">
            <span>${escapeHtml(t('connect.step1Label'))}</span>
            <button type="button" class="text-btn" id="g-toggle-all">${escapeHtml(t('connect.selectAllPending'))}</button>
          </div>
          <div class="bot-notify-shell">
            <div class="bot-notify-list" id="g-bot-list"></div>
            <button
              type="button"
              class="bot-scroll-hint is-hidden"
              id="g-bot-scroll-hint"
              aria-label="${escapeHtml(t('connect.scrollHintAria'))}"
              title="${escapeHtml(t('connect.scrollHintTitle'))}"
            >
              ${ICONS.arrowDown}
            </button>
          </div>
          <div class="bot-selected-summary" id="g-selected-summary"></div>
          <div id="g-mcp-help-slot">${buildMcpHelpBoxHtml()}</div>
        </div>
      </section>

      <section class="guide-step-pane" id="g-step-2" hidden>
        <div class="field">
          <div class="field-label">
            <span id="g-recipients-label"></span>
            <button type="button" class="text-btn" id="g-change-bots">${escapeHtml(t('connect.changeSelection'))}</button>
          </div>
          <div class="recipient-box" id="g-recipients"></div>
        </div>

        <div class="field">
          <div class="field-label">
            <span>${escapeHtml(t('connect.promptLabel'))}</span>
            <button type="button" class="text-btn" id="g-reset-prompt" hidden>${escapeHtml(t('connect.resetPrompt'))}</button>
          </div>
          <textarea id="g-prompt" class="prompt-editor prompt-editor--tall">${escapeHtml(defaultPrompt)}</textarea>
          <span class="field-hint">${escapeHtml(t('connect.promptHint'))}</span>
        </div>
      </section>
    `,
    footHtml: `
      <div class="dialog-foot-left">
        <button type="button" class="btn btn--secondary" id="g-foot-back" hidden>${escapeHtml(t('connect.backBtn'))}</button>
        <button type="button" class="btn btn--secondary" id="g-foot-close">${escapeHtml(t('common.cancel'))}</button>
      </div>
      <div class="dialog-foot-right">
        <button type="button" class="btn btn--secondary" id="g-copy" hidden>
          ${ICONS.copy}
          <span>${escapeHtml(t('common.copy'))}</span>
        </button>
        <button type="button" class="btn btn--primary" id="g-foot-next">
          <span>${escapeHtml(t('connect.nextBtn', { count: '' }))}</span>
          ${ICONS.arrowRight}
        </button>
        <button type="button" class="btn btn--primary" id="g-send-all" hidden>
          ${ICONS.send}
          <span>${escapeHtml(t('connect.sendBtn', { count: 0 }))}</span>
        </button>
        <button type="button" class="btn btn--primary" id="g-foot-done" hidden>${escapeHtml(t('common.done'))}</button>
      </div>
    `,
    onMount({ body, foot, close }) {
      const statusBarEl = body.querySelector('#g-status-bar')
      const stepperEl = body.querySelector('#g-stepper')
      const step1El = body.querySelector('#g-step-1')
      const step2El = body.querySelector('#g-step-2')
      const mcpHelpSlotEl = body.querySelector('#g-mcp-help-slot')
      const listEl = body.querySelector('#g-bot-list')
      const scrollHintBtn = body.querySelector('#g-bot-scroll-hint')
      const summaryEl = body.querySelector('#g-selected-summary')
      const toggleAllBtn = body.querySelector('#g-toggle-all')
      const recipientsLabelEl = body.querySelector('#g-recipients-label')
      const recipientsEl = body.querySelector('#g-recipients')
      const changeBotsBtn = body.querySelector('#g-change-bots')
      const promptEl = body.querySelector('#g-prompt')
      const resetPromptBtn = body.querySelector('#g-reset-prompt')

      const backBtn = foot.querySelector('#g-foot-back')
      const closeBtn = foot.querySelector('#g-foot-close')
      const nextBtn = foot.querySelector('#g-foot-next')
      const copyBtn = foot.querySelector('#g-copy')
      const sendBtn = foot.querySelector('#g-send-all')
      const doneBtn = foot.querySelector('#g-foot-done')

      closeBtn.addEventListener('click', close)
      doneBtn.addEventListener('click', close)

      function syncBotScrollHint() {
        if (!scrollHintBtn || !listEl || step !== 1) return
        const remainingPx = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight
        scrollHintBtn.classList.toggle('is-hidden', remainingPx <= 6)
      }

      function syncStepViews() {
        const { bots, state, stats } = getModalData()
        const selectableBots = bots.filter((b) => isBotSelectable(b, state))
        if (step === 1) {
          const allowed = new Set(selectableBots.map((b) => b.slug))
          for (const slug of Array.from(selectedSlugs)) {
            if (!allowed.has(slug)) selectedSlugs.delete(slug)
          }
        }
        const count = selectedSlugs.size

        stepperEl.innerHTML = buildStepperHtml()
        step1El.hidden = step !== 1
        step2El.hidden = step !== 2

        const allSelectableChecked =
          selectableBots.length > 0 && selectableBots.every((b) => selectedSlugs.has(b.slug))
        toggleAllBtn.textContent = allSelectableChecked
          ? t('connect.clearSelection')
          : t('connect.selectAllPending')
        toggleAllBtn.disabled = sending || selectableBots.length === 0

        if (summaryEl) {
          const selectedBots = bots.filter((b) => selectedSlugs.has(b.slug))
          if (bots.length === 0) {
            summaryEl.innerHTML = ''
          } else if (selectableBots.length === 0) {
            summaryEl.innerHTML = escapeHtml(
              stats.needsMcp > 0 ? t('connect.summaryAllDoneNoMcp') : t('connect.summaryAllDone')
            )
          } else if (count === 0) {
            summaryEl.innerHTML = escapeHtml(t('connect.summaryNoneSelected'))
          } else {
            const names = selectedBots.map((b) => escapeHtml(b.name)).join(isEnglish() ? ', ' : '、')
            summaryEl.innerHTML = t('connect.summarySelected', {
              count,
              total: selectableBots.length,
              names
            })
          }
        }

        if (step === 2) {
          recipientsLabelEl.textContent = t('connect.recipientsLabel', { count })
          recipientsEl.innerHTML = buildRecipientsHtml()
          changeBotsBtn.disabled = sending
        }

        backBtn.hidden = step !== 2
        backBtn.disabled = sending
        closeBtn.hidden = step !== 1
        nextBtn.hidden = step !== 1
        nextBtn.disabled = count === 0
        nextBtn.innerHTML = `<span>${escapeHtml(t('connect.nextBtn', { count: count > 0 ? ` (${count})` : '' }))}</span>${ICONS.arrowRight}`

        copyBtn.hidden = step !== 2
        copyBtn.disabled = sending
        sendBtn.hidden = step !== 2 || sentDone
        sendBtn.disabled = sending || count === 0
        sendBtn.innerHTML = sending
          ? `<span>${escapeHtml(t('connect.sendingBtn', { count }))}</span>`
          : `${ICONS.send}<span>${escapeHtml(t('connect.sendBtn', { count }))}</span>`
        doneBtn.hidden = step !== 2 || !sentDone

        syncBotScrollHint()
      }

      function refreshModalChrome() {
        statusBarEl.innerHTML = buildStatusBarHtml()
        mcpHelpSlotEl.innerHTML = buildMcpHelpBoxHtml()
        renderBotRows(listEl)
        syncStepViews()
        requestAnimationFrame(syncBotScrollHint)
      }

      function goToStep(nextStep) {
        if (sending) return
        if (nextStep === 2 && selectedSlugs.size === 0) {
          showToast(t('connect.toastNeedBot'))
          return
        }
        step = nextStep
        if (nextStep === 1) {
          sentDone = false
          deliveryState.clear()
        }
        syncStepViews()
      }

      function applyFreshModalPayload(res, { notifyNewlyEnabled = false } = {}) {
        if (!res || !res.catalog) return
        const prevMissing = new Set(
          getModalData()
            .bots.filter((b) => b.hasPluginMcp === false)
            .map((b) => b.slug)
        )
        curPayload = res
        const activeBySlug = new Map(getActiveBots(res.catalog).map((b) => [b.slug, b]))
        for (const slug of Array.from(selectedSlugs)) {
          const b = activeBySlug.get(slug)
          if (!b || (step === 1 && !isBotSelectable(b, res.state))) selectedSlugs.delete(slug)
        }
        let newlyEnabled = 0
        for (const b of activeBySlug.values()) {
          if (prevMissing.has(b.slug) && isBotSelectable(b, res.state)) {
            selectedSlugs.add(b.slug)
            newlyEnabled += 1
          }
        }
        refreshModalChrome()
        if (notifyNewlyEnabled && newlyEnabled > 0) {
          showToast(t('connect.toastNewlyEnabled', { count: newlyEnabled }))
        }
      }

      uiState.onBotMcpRefreshed = (res) => {
        if (!modalEl.open || sending) return
        applyFreshModalPayload(res, { notifyNewlyEnabled: true })
      }

      refreshModalChrome()

      rechecking = true
      statusBarEl.innerHTML = buildStatusBarHtml()
      void triggerSilentBotMcpRefresh({ force: true }).then((res) => {
        rechecking = false
        if (!modalEl.open) return
        if (res) {
          applyFreshModalPayload(res, { notifyNewlyEnabled: true })
        } else {
          refreshModalChrome()
        }
      })

      stepperEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-guide-step]')
        if (!btn) return
        const targetStep = Number(btn.getAttribute('data-guide-step'))
        if (targetStep === 1 || targetStep === 2) goToStep(targetStep)
      })

      nextBtn.addEventListener('click', () => goToStep(2))
      backBtn.addEventListener('click', () => goToStep(1))
      changeBotsBtn.addEventListener('click', () => goToStep(1))

      listEl.addEventListener('scroll', syncBotScrollHint)
      scrollHintBtn?.addEventListener('click', () => {
        listEl.scrollTo({ top: listEl.scrollHeight, behavior: 'smooth' })
      })

      listEl.addEventListener('change', (e) => {
        const cb = e.target.closest('input[data-bot-check]')
        if (!cb || sending) return
        const slug = cb.getAttribute('data-bot-check')
        if (cb.checked) selectedSlugs.add(slug)
        else selectedSlugs.delete(slug)
        syncStepViews()
      })

      toggleAllBtn.addEventListener('click', () => {
        if (sending) return
        const { bots, state } = getModalData()
        const selectableBots = bots.filter((b) => isBotSelectable(b, state))
        const allSelectableChecked =
          selectableBots.length > 0 && selectableBots.every((b) => selectedSlugs.has(b.slug))
        selectedSlugs.clear()
        if (!allSelectableChecked) {
          for (const b of selectableBots) selectedSlugs.add(b.slug)
        }
        renderBotRows(listEl)
        syncStepViews()
      })

      promptEl.addEventListener('input', () => {
        resetPromptBtn.hidden = promptEl.value.trim() === defaultPrompt.trim()
      })

      resetPromptBtn.addEventListener('click', () => {
        promptEl.value = defaultPrompt
        resetPromptBtn.hidden = true
      })

      sendBtn.addEventListener('click', async () => {
        if (sending || selectedSlugs.size === 0) return
        const promptText = promptEl.value.trim()
        if (!promptText) {
          showToast(t('connect.toastEmptyPrompt'))
          return
        }
        const targets = Array.from(selectedSlugs)
        sending = true
        sentDone = false
        for (const slug of targets) deliveryState.set(slug, { status: 'sending' })
        syncStepViews()

        try {
          const res = await callWorker('ams.notifyBots', {
            botSlugs: targets,
            prompt: promptText
          })
          for (const item of res.results || []) {
            deliveryState.set(
              item.botSlug,
              item.ok ? { status: 'sent' } : { status: 'err', error: item.error || t('connect.chipFailed') }
            )
          }
          if (res.payload) {
            curPayload = res.payload
            applyPayload(res.payload)
          }
          if (res.failedCount === 0) {
            sentDone = true
            showToast(t('connect.toastSentAll', { count: res.sentCount }))
          } else {
            showToast(t('connect.toastSentPartial', { ok: res.sentCount, fail: res.failedCount }))
          }
        } catch (err) {
          for (const slug of targets) deliveryState.set(slug, { status: 'err', error: errMsg(err) })
          showToast(t('connect.toastSendFailed', { error: errMsg(err) }))
        } finally {
          sending = false
          refreshModalChrome()
        }
      })

      copyBtn.addEventListener('click', async () => {
        const ok = await copyText(promptEl.value.trim() || defaultPrompt)
        if (ok) {
          copyBtn.innerHTML = `${ICONS.check}<span>${escapeHtml(t('common.copied'))}</span>`
          showToast(t('connect.toastCopied'))
          setTimeout(() => {
            if (copyBtn.isConnected) copyBtn.innerHTML = `${ICONS.copy}<span>${escapeHtml(t('common.copy'))}</span>`
          }, 1800)
        } else {
          showToast(t('connect.toastCopyFailed'))
        }
      })

      return () => {
        uiState.onBotMcpRefreshed = null
      }
    }
  })
}

/* ---------------- Floating Popover Events ---------------- */

popoverEl.addEventListener('click', async (e) => {
  const ed = uiState.editor
  const payload = uiState.payload
  if (!ed || !payload) return
  const { state, catalog } = payload

  const newTabBtn = e.target.closest('[data-ed-new-tab]')
  if (newTabBtn) {
    ed.newTab = newTabBtn.getAttribute('data-ed-new-tab') === 'copy' ? 'copy' : 'blank'
    renderPopover({ resetBodyScroll: true })
    return
  }

  const copySrcBtn = e.target.closest('[data-ed-copy-src]')
  if (copySrcBtn) {
    ed.copySourceSlug = copySrcBtn.getAttribute('data-ed-copy-src')
    renderPopover()
    return
  }

  const copyLoadBtn = e.target.closest('[data-ed-copy-load]')
  const copyInstantBtn = e.target.closest('[data-ed-copy-instant]')
  if (copyLoadBtn || copyInstantBtn) {
    const uid = (copyInstantBtn || copyLoadBtn).getAttribute(
      copyInstantBtn ? 'data-ed-copy-instant' : 'data-ed-copy-load'
    )
    const sources = buildCopyableRouteSources(
      state,
      catalog,
      ed.mode === 'bot-custom' ? ed.botInfo?.slug : GLOBAL_SCOPE
    )
    let foundSrc = null
    let foundItem = null
    for (const s of sources) {
      const hit = s.routes.find((x) => x.uid === uid)
      if (hit) {
        foundSrc = s
        foundItem = hit
        break
      }
    }
    if (!foundItem || !foundSrc) return
    const r = foundItem.route
    const fb = r.fallback && r.fallback.enabled && r.fallback.agent ? r.fallback : null

    if (copyInstantBtn) {
      // 1-click instant clone including primary, fallback, and AND/OR switch conditions!
      try {
        let taskKey = r.taskKey || r.label
        if (ed.mode === 'global') {
          const usedKeys = new Set((state.globalRoutes || []).map((g) => g.taskKey))
          if (usedKeys.has(taskKey)) {
            taskKey = `${taskKey}-${Date.now().toString(36).slice(-4)}`
          }
        }
        const clonedRoute = {
          taskKey,
          label: r.label,
          description: r.description,
          agent: r.agent,
          model: r.model,
          effort: r.effort ?? null,
          fallback: fb ? JSON.parse(JSON.stringify(fb)) : null,
          notes: r.notes,
          enabled: true
        }
        const res =
          ed.mode === 'global'
            ? await callWorker('ams.upsertGlobalRoute', { route: clonedRoute })
            : await callWorker('ams.upsertBotCustomRoute', {
                botSlug: ed.botInfo.slug,
                botId: ed.botInfo.id,
                botName: ed.botInfo.name,
                route: clonedRoute
              })
        uiState.editor = null
        hidePopoverDom()
        applyPayload(res)
        showToast(t('pop.copyInstantDone', { label: r.label, target: ed.botInfo?.name || t('scope.universal') }))
      } catch (err) {
        showToast(errMsg(err))
      }
      return
    }

    // Load into form so user can review/tweak before clicking 创建
    ed.draft.label = r.label || ''
    ed.draft.description = r.description || ''
    ed.draft.notes = r.notes || ''
    ed.draft.taskKey = r.taskKey || ''
    ed.draft.agent = r.agent
    ed.draft.model = r.model
    ed.draft.effort = r.effort ?? ''
    if (fb) {
      ed.draft.fbEnabled = true
      ed.draft.fbAgent = fb.agent
      ed.draft.fbModel = fb.model
      ed.draft.fbEffort = fb.effort ?? ''
      ed.draft.fbMode = fb.mode || 'auto'
      ed.draft.fbConditions = normalizeFallbackConditions(fb)
      ed.draft.fbConditionsUserTouched = true
      ed.draft.fbErrorReasons = Array.isArray(fb.errorReasons)
        ? [...fb.errorReasons]
        : [...DEFAULT_ERROR_REASONS]
      ed.draft.fbConditionText = fb.conditionText ?? ''
    } else {
      ed.draft.fbEnabled = false
    }
    ed.copiedFromName = `${foundSrc.name} · ${r.label}`
    ed.newTab = 'blank'
    renderPopover({ resetBodyScroll: true })
    return
  }

  const tplBtn = e.target.closest('[data-ed-template]')
  if (tplBtn) {
    const tk = tplBtn.getAttribute('data-ed-template')
    const tpl = getCommonTaskTemplates().find((item) => item.taskKey === tk)
    if (tpl) {
      ed.draft.label = tpl.label
      ed.draft.description = tpl.description
      if (ed.isNew) ed.draft.taskKey = tpl.taskKey
      renderPopover()
    }
    return
  }

  const pickAgent = e.target.closest('[data-ed-pick-agent]')
  if (pickAgent) {
    const nextAgent = pickAgent.getAttribute('data-ed-pick-agent')
    if (nextAgent && nextAgent !== ed.draft.agent) {
      ed.draft.agent = nextAgent
      const picked = defaultModelForAgent(catalog, nextAgent)
      ed.draft.model = picked.model
      ed.draft.effort = picked.effort
      ed.primaryFilter = ''
      if (!ed.draft.fbConditionsUserTouched && Array.isArray(ed.draft.fbConditions)) {
        const trig = defaultQuotaTriggerForAgent(nextAgent, catalog?.quotaWindows)
        if (ed.draft.fbConditions[0]?.type === 'quota') {
          ed.draft.fbConditions[0].provider = trig.provider
          ed.draft.fbConditions[0].window = trig.window
        }
      }
      renderPopover()
      if (ed.section === 'primary') {
        await savePopoverEditor({ closeOnDone: false, silentToast: true })
      }
    }
    return
  }

  const pickModel = e.target.closest('[data-ed-pick-model]')
  if (pickModel) {
    ed.draft.model = pickModel.getAttribute('data-ed-pick-model') || ''
    const valid = getValidEfforts(catalog, ed.draft.agent, ed.draft.model)
    if (ed.draft.effort && !valid.some((v) => v.value === ed.draft.effort)) {
      ed.draft.effort = valid.find((v) => v.value === 'high')?.value || valid[0]?.value || ''
    }
    renderPopover()
    if (ed.section === 'primary') {
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const pickEffort = e.target.closest('[data-ed-pick-effort]')
  if (pickEffort) {
    ed.draft.effort = pickEffort.getAttribute('data-ed-pick-effort') || ''
    renderPopover()
    if (ed.section === 'primary') {
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const pickFbMode = e.target.closest('[data-ed-pick-fb-mode]')
  if (pickFbMode) {
    ed.draft.fbMode = pickFbMode.getAttribute('data-ed-pick-fb-mode') || 'auto'
    renderPopover()
    await savePopoverEditor({ closeOnDone: false, silentToast: true })
    return
  }

  const pickFbAgent = e.target.closest('[data-ed-pick-fb-agent]')
  if (pickFbAgent) {
    const nextAgent = pickFbAgent.getAttribute('data-ed-pick-fb-agent')
    if (nextAgent && nextAgent !== ed.draft.fbAgent) {
      ed.draft.fbEnabled = true
      ed.draft.fbAgent = nextAgent
      const picked = defaultModelForAgent(catalog, nextAgent)
      ed.draft.fbModel = picked.model
      ed.draft.fbEffort = picked.effort
      ed.secondaryFilter = ''
      renderPopover()
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const pickFbModel = e.target.closest('[data-ed-pick-fb-model]')
  if (pickFbModel) {
    ed.draft.fbEnabled = true
    ed.draft.fbModel = pickFbModel.getAttribute('data-ed-pick-fb-model') || ''
    const valid = getValidEfforts(catalog, ed.draft.fbAgent, ed.draft.fbModel)
    if (ed.draft.fbEffort && !valid.some((v) => v.value === ed.draft.fbEffort)) {
      ed.draft.fbEffort = valid.find((v) => v.value === 'high')?.value || valid[0]?.value || ''
    }
    renderPopover()
    await savePopoverEditor({ closeOnDone: false, silentToast: true })
    return
  }

  const pickFbEffort = e.target.closest('[data-ed-pick-fb-effort]')
  if (pickFbEffort) {
    ed.draft.fbEnabled = true
    ed.draft.fbEffort = pickFbEffort.getAttribute('data-ed-pick-fb-effort') || ''
    renderPopover()
    await savePopoverEditor({ closeOnDone: false, silentToast: true })
    return
  }

  const joinerBtn = e.target.closest('[data-ed-c-joiner]')
  if (joinerBtn) {
    const idx = Number(joinerBtn.getAttribute('data-ed-c-joiner'))
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && idx > 0) {
      cond.joiner = cond.joiner === 'and' ? 'or' : 'and'
      ed.draft.fbConditionsUserTouched = true
      renderPopover()
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const removeCBtn = e.target.closest('[data-ed-c-remove]')
  if (removeCBtn) {
    const idx = Number(removeCBtn.getAttribute('data-ed-c-remove'))
    if (Array.isArray(ed.draft.fbConditions) && idx >= 0 && idx < ed.draft.fbConditions.length) {
      ed.draft.fbConditions.splice(idx, 1)
      if (ed.draft.fbConditions[0]) ed.draft.fbConditions[0].joiner = undefined
      ed.draft.fbConditionsUserTouched = true
      renderPopover()
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const addCondBtn = e.target.closest('[data-ed-add-cond]')
  if (addCondBtn) {
    const [joinerRaw, kind] = (addCondBtn.getAttribute('data-ed-add-cond') || 'or:quota').split(':')
    const joiner = ed.draft.fbConditions.length === 0 ? undefined : joinerRaw === 'and' ? 'and' : 'or'
    const newId = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`
    if (kind === 'schedule') {
      ed.draft.fbConditions.push({
        id: newId,
        joiner,
        type: 'schedule',
        days: 'weekdays',
        startTime: '09:00',
        endTime: '18:00'
      })
    } else {
      const usedKeys = new Set(
        ed.draft.fbConditions.filter((c) => c.type === 'quota').map((c) => `${c.provider}::${c.window}`)
      )
      const allWins = catalog?.quotaWindows || []
      const firstProvider =
        ed.draft.fbConditions.find((c) => c.type === 'quota')?.provider ||
        defaultQuotaTriggerForAgent(ed.draft.agent, allWins).provider
      const nextWin =
        allWins.find((w) => w.provider === firstProvider && !usedKeys.has(`${w.provider}::${w.window}`)) ||
        allWins.find((w) => !usedKeys.has(`${w.provider}::${w.window}`)) ||
        allWins[0]
      ed.draft.fbConditions.push({
        id: newId,
        joiner,
        type: 'quota',
        provider: nextWin?.provider || 'codex',
        window: nextWin?.window || 'session',
        metric: 'remaining',
        thresholdPercent: 95
      })
    }
    ed.draft.fbConditionsUserTouched = true
    renderPopover()
    await savePopoverEditor({ closeOnDone: false, silentToast: true })
    return
  }

  const toggleErrBtn = e.target.closest('[data-ed-toggle-err]')
  if (toggleErrBtn) {
    const errId = toggleErrBtn.getAttribute('data-ed-toggle-err')
    if (errId) {
      const cur = new Set(ed.draft.fbErrorReasons || [])
      if (cur.has(errId)) cur.delete(errId)
      else cur.add(errId)
      ed.draft.fbErrorReasons = Array.from(cur)
      renderPopover()
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const edActBtn = e.target.closest('[data-ed-action]')
  if (edActBtn) {
    const edAct = edActBtn.getAttribute('data-ed-action')
    if (edAct === 'toggle-templates') {
      ed.templatesExpanded = !ed.templatesExpanded
      syncTemplateGridCollapse()
      positionPopover(ed.anchorRect)
      return
    }
    if (edAct === 'cancel') {
      closePopover()
      return
    }
    if (edAct === 'save') {
      await savePopoverEditor({ closeOnDone: true })
    }
  }
})

popoverEl.addEventListener('input', (e) => {
  const ed = uiState.editor
  const payload = uiState.payload
  if (!ed || !payload) return
  const { catalog } = payload
  const el = e.target

  if (el.id === 'ed-label') {
    ed.draft.label = el.value
    return
  }
  if (el.id === 'ed-desc') {
    ed.draft.description = el.value
    return
  }
  if (el.id === 'ed-notes') {
    ed.draft.notes = el.value
    return
  }
  if (el.id === 'ed-fb-cond-text') {
    ed.draft.fbConditionText = el.value
    if (uiState.triggerTextSaveTimer) clearTimeout(uiState.triggerTextSaveTimer)
    uiState.triggerTextSaveTimer = setTimeout(() => {
      uiState.triggerTextSaveTimer = null
      void savePopoverEditor({ closeOnDone: false, silentToast: true })
    }, 400)
    return
  }
  if (el.id === 'ed-model-search') {
    ed.primaryFilter = el.value
    const listEl = popoverEl.querySelector('#ed-model-list')
    if (listEl) {
      listEl.innerHTML = buildModelListHtml(
        catalog,
        ed.draft.agent,
        ed.draft.model,
        ed.primaryFilter,
        'ed-pick-model'
      )
    }
    return
  }
  if (el.id === 'ed-fb-model-search') {
    ed.secondaryFilter = el.value
    const listEl = popoverEl.querySelector('#ed-fb-model-list')
    if (listEl) {
      listEl.innerHTML = buildModelListHtml(
        catalog,
        ed.draft.fbAgent,
        ed.draft.fbModel,
        ed.secondaryFilter,
        'ed-pick-fb-model'
      )
    }
    return
  }

  const cNumIdx = el.getAttribute?.('data-ed-c-num')
  if (cNumIdx !== null && cNumIdx !== undefined) {
    const idx = Number(cNumIdx)
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && cond.type === 'quota') {
      const parsed = Number(el.value)
      if (!Number.isFinite(parsed)) return
      const isRem = cond.metric === 'remaining'
      const clamped = isRem ? Math.max(0, Math.min(99, Math.round(parsed))) : Math.max(1, Math.min(100, Math.round(parsed)))
      cond.thresholdPercent = isRem ? Math.max(1, Math.min(100, 100 - clamped)) : clamped
      ed.draft.fbConditionsUserTouched = true
      if (uiState.triggerTextSaveTimer) clearTimeout(uiState.triggerTextSaveTimer)
      uiState.triggerTextSaveTimer = setTimeout(() => {
        uiState.triggerTextSaveTimer = null
        void savePopoverEditor({ closeOnDone: false, silentToast: true })
      }, 300)
    }
  }
})

popoverEl.addEventListener('change', async (e) => {
  const ed = uiState.editor
  const payload = uiState.payload
  if (!ed || !payload) return
  const { catalog } = payload
  const target = e.target

  const cTypeIdx = target.getAttribute?.('data-ed-c-type')
  if (cTypeIdx !== null && cTypeIdx !== undefined) {
    const idx = Number(cTypeIdx)
    const cur = ed.draft.fbConditions?.[idx]
    if (cur) {
      const nextType = target.value === 'schedule' ? 'schedule' : 'quota'
      if (nextType !== cur.type) {
        if (nextType === 'schedule') {
          ed.draft.fbConditions[idx] = {
            id: cur.id,
            joiner: idx === 0 ? undefined : cur.joiner || 'or',
            type: 'schedule',
            days: 'weekdays',
            startTime: '09:00',
            endTime: '18:00'
          }
        } else {
          const def = defaultQuotaTriggerForAgent(ed.draft.agent, catalog?.quotaWindows)
          ed.draft.fbConditions[idx] = {
            id: cur.id,
            joiner: idx === 0 ? undefined : cur.joiner || 'or',
            type: 'quota',
            provider: def.provider,
            window: def.window,
            metric: 'remaining',
            thresholdPercent: 95
          }
        }
        ed.draft.fbConditionsUserTouched = true
        renderPopover()
        await savePopoverEditor({ closeOnDone: false, silentToast: true })
      }
    }
    return
  }

  const cWinIdx = target.getAttribute?.('data-ed-c-window')
  if (cWinIdx !== null && cWinIdx !== undefined) {
    const idx = Number(cWinIdx)
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && cond.type === 'quota') {
      const [p, w] = String(target.value || 'codex::session').split('::')
      cond.provider = p || 'codex'
      cond.window = w || 'session'
      ed.draft.fbConditionsUserTouched = true
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const cMetricIdx = target.getAttribute?.('data-ed-c-metric')
  if (cMetricIdx !== null && cMetricIdx !== undefined) {
    const idx = Number(cMetricIdx)
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && cond.type === 'quota') {
      cond.metric = target.value === 'remaining' ? 'remaining' : 'used'
      ed.draft.fbConditionsUserTouched = true
      renderPopover()
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const cNumIdx = target.getAttribute?.('data-ed-c-num')
  if (cNumIdx !== null && cNumIdx !== undefined) {
    const idx = Number(cNumIdx)
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && cond.type === 'quota') {
      const isRem = cond.metric === 'remaining'
      const raw = Number(target.value)
      const clamped = Number.isFinite(raw)
        ? isRem
          ? Math.max(0, Math.min(99, Math.round(raw)))
          : Math.max(1, Math.min(100, Math.round(raw)))
        : isRem
          ? 5
          : 95
      target.value = String(clamped)
      cond.thresholdPercent = isRem ? Math.max(1, Math.min(100, 100 - clamped)) : clamped
      if (uiState.triggerTextSaveTimer) {
        clearTimeout(uiState.triggerTextSaveTimer)
        uiState.triggerTextSaveTimer = null
      }
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const cDaysIdx = target.getAttribute?.('data-ed-c-days')
  if (cDaysIdx !== null && cDaysIdx !== undefined) {
    const idx = Number(cDaysIdx)
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && cond.type === 'schedule') {
      cond.days = target.value || 'all'
      ed.draft.fbConditionsUserTouched = true
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const cStartIdx = target.getAttribute?.('data-ed-c-start')
  if (cStartIdx !== null && cStartIdx !== undefined) {
    const idx = Number(cStartIdx)
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && cond.type === 'schedule') {
      cond.startTime = target.value || '09:00'
      ed.draft.fbConditionsUserTouched = true
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
    return
  }

  const cEndIdx = target.getAttribute?.('data-ed-c-end')
  if (cEndIdx !== null && cEndIdx !== undefined) {
    const idx = Number(cEndIdx)
    const cond = ed.draft.fbConditions?.[idx]
    if (cond && cond.type === 'schedule') {
      cond.endTime = target.value || '18:00'
      ed.draft.fbConditionsUserTouched = true
      await savePopoverEditor({ closeOnDone: false, silentToast: true })
    }
  }
})

/* ---------------- Delegated Event Handling ---------------- */

appEl.addEventListener('click', async (e) => {
  const payload = uiState.payload
  if (!payload) return
  const { state, catalog } = payload

  if (uiState.moreMenuOpen && !e.target.closest('.topbar-actions')) {
    uiState.moreMenuOpen = false
    render()
    return
  }

  if (uiState.rowMenuKey && !e.target.closest('.route-head-right')) {
    uiState.rowMenuKey = null
    render()
    return
  }

  const target = e.target.closest('[data-action]')
  if (!target) return
  const action = target.getAttribute('data-action')

  if (action === 'toggle-more-menu') {
    if (uiState.editor) closePopover()
    uiState.moreMenuOpen = !uiState.moreMenuOpen
    render()
    return
  }

  if (action === 'menu-check-quota') {
    uiState.moreMenuOpen = false
    if (uiState.checkingQuota) return
    uiState.checkingQuota = true
    render()
    try {
      const res = await callWorker('ams.checkQuotaNow')
      uiState.checkingQuota = false
      applyPayload({ ...uiState.payload, state: res.state })
      showToast(res.summary)
    } catch (err) {
      uiState.checkingQuota = false
      render()
      showToast(t('toast.checkFailed', { error: errMsg(err) }))
    }
    return
  }

  if (action === 'menu-reset-fallbacks') {
    uiState.moreMenuOpen = false
    render()
    try {
      const res = await callWorker('ams.resetAllFallbacks')
      applyPayload(res)
      showToast(t('toast.resetAllPrimary'))
    } catch (err) {
      showToast(errMsg(err))
    }
    return
  }

  if (action === 'menu-open-history' || action === 'open-history-modal') {
    uiState.moreMenuOpen = false
    render()
    openHistoryModal(state)
    return
  }

  if (action === 'menu-export-json') {
    uiState.moreMenuOpen = false
    render()
    try {
      const res = await callWorker('ams.exportJson')
      const copied = await copyText(res.json)
      showToast(copied ? t('toast.exportCopied') : t('toast.exportRetry'))
    } catch (err) {
      showToast(errMsg(err))
    }
    return
  }

  if (action === 'menu-import-json') {
    uiState.moreMenuOpen = false
    render()
    openImportJsonModal()
    return
  }

  if (action === 'toggle-bots-expand') {
    uiState.botsExpanded = !uiState.botsExpanded
    syncBotBarCollapse()
    return
  }

  if (action === 'select-bot') {
    uiState.selectedBot = target.getAttribute('data-bot-slug') || GLOBAL_SCOPE
    uiState.editor = null
    hidePopoverDom()
    render()
    return
  }

  if (action === 'refresh-catalog') {
    if (uiState.refreshing) return
    uiState.refreshing = true
    render()
    try {
      const res = await callWorker('ams.refreshCatalog')
      uiState.refreshing = false
      applyPayload(res)
      void loadBotAvatars()
      showToast(t('toast.refreshed', { agents: res.catalog.agents.length, bots: getActiveBots(res.catalog).length }))
    } catch (err) {
      uiState.refreshing = false
      render()
      showToast(t('toast.refreshFailed', { error: errMsg(err) }))
    }
    return
  }

  if (action === 'open-bot-guide') {
    if (uiState.editor) closePopover()
    const preselectSlug = target.getAttribute('data-preselect-bot') || null
    openBotGuideModal(payload, { preselectSlug })
    return
  }

  if (action === 'toggle-row-menu') {
    if (uiState.editor) {
      uiState.editor = null
      hidePopoverDom()
    }
    const key = target.getAttribute('data-row-menu-key')
    uiState.rowMenuKey = uiState.rowMenuKey === key ? null : key
    render()
    return
  }

  if (action === 'quick-restore-override') {
    const tk = target.getAttribute('data-task-key')
    uiState.rowMenuKey = null
    const pills = buildBotPills(state, catalog)
    const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
    if (botInfo && tk) {
      try {
        const res = await callWorker('ams.setBotTaskOverride', {
          botSlug: botInfo.slug,
          botId: botInfo.id,
          botName: botInfo.name,
          taskKey: tk,
          override: null
        })
        uiState.editor = null
        hidePopoverDom()
        applyPayload(res)
        showToast(t('toast.restoredSingle'))
      } catch (err) {
        showToast(errMsg(err))
      }
    }
    return
  }

  if (action === 'quick-remove-fallback') {
    const scopeMode = target.getAttribute('data-scope-mode')
    const rid = target.getAttribute('data-route-id')
    const tk = target.getAttribute('data-task-key')
    try {
      let res = null
      if (scopeMode === 'global' && rid) {
        const route = (state.globalRoutes || []).find((r) => r.id === rid)
        if (route) {
          res = await callWorker('ams.upsertGlobalRoute', {
            route: { ...route, fallback: null }
          })
        }
      } else if (scopeMode === 'bot-override' && tk) {
        const base = (state.globalRoutes || []).find((r) => r.taskKey === tk)
        const existingOv = state.botOverrides?.[uiState.selectedBot]?.overrides?.[tk]
        const src = existingOv || base
        const pills = buildBotPills(state, catalog)
        const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
        if (src && botInfo) {
          res = await callWorker('ams.setBotTaskOverride', {
            botSlug: botInfo.slug,
            botId: botInfo.id,
            botName: botInfo.name,
            taskKey: tk,
            override: {
              agent: src.agent,
              model: src.model,
              effort: src.effort ?? null,
              fallback: null,
              notes: src.notes,
              enabled: src.enabled !== false
            }
          })
        }
      } else if (scopeMode === 'bot-custom' && rid) {
        const pills = buildBotPills(state, catalog)
        const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
        const route = state.botOverrides?.[uiState.selectedBot]?.customRoutes?.find((r) => r.id === rid)
        if (botInfo && route) {
          res = await callWorker('ams.upsertBotCustomRoute', {
            botSlug: botInfo.slug,
            botId: botInfo.id,
            botName: botInfo.name,
            route: { ...route, fallback: null }
          })
        }
      }
      if (res) {
        if (uiState.editor) {
          uiState.editor = null
          hidePopoverDom()
        }
        applyPayload(res)
        showToast(t('toast.fallbackRemoved'))
      }
    } catch (err) {
      showToast(errMsg(err))
    }
    return
  }

  if (action === 'quick-delete-route') {
    const rid = target.getAttribute('data-route-id')
    uiState.rowMenuKey = null
    if (rid) {
      try {
        const res =
          uiState.selectedBot === GLOBAL_SCOPE
            ? await callWorker('ams.deleteGlobalRoute', { routeId: rid })
            : await callWorker('ams.deleteBotCustomRoute', {
                botSlug: uiState.selectedBot,
                routeId: rid
              })
        uiState.editor = null
        hidePopoverDom()
        applyPayload(res)
        showToast(t('toast.routeDeleted'))
      } catch (err) {
        showToast(errMsg(err))
      }
    }
    return
  }

  const slotSection = target.getAttribute('data-slot-section') || 'primary'
  const anchorEl = slotSection === 'meta' ? target.closest('.route-row') || target : target
  const anchorRect = anchorEl.getBoundingClientRect()

  if (action === 'add-global-route') {
    openPopover({ key: 'global-new', mode: 'global', state, catalog, section: 'new', anchorRect })
    return
  }

  if (action === 'edit-global-route') {
    const routeId = target.getAttribute('data-route-id')
    const route = (state.globalRoutes || []).find((r) => r.id === routeId)
    if (route) {
      openPopover({
        key: `global::${route.id}`,
        mode: 'global',
        state,
        catalog,
        route,
        section: slotSection,
        anchorRect
      })
    }
    return
  }

  if (action === 'edit-bot-override') {
    const taskKey = target.getAttribute('data-task-key')
    const baseGlobalRoute = (state.globalRoutes || []).find((r) => r.taskKey === taskKey)
    const pills = buildBotPills(state, catalog)
    const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
    if (baseGlobalRoute && botInfo) {
      openPopover({
        key: `override::${botInfo.slug}::${taskKey}`,
        mode: 'bot-override',
        state,
        catalog,
        botInfo,
        taskKey,
        baseGlobalRoute,
        section: slotSection,
        anchorRect
      })
    }
    return
  }

  if (action === 'add-bot-custom') {
    const pills = buildBotPills(state, catalog)
    const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
    if (botInfo) {
      openPopover({
        key: `custom-new::${botInfo.slug}`,
        mode: 'bot-custom',
        state,
        catalog,
        botInfo,
        section: 'new',
        anchorRect
      })
    }
    return
  }

  if (action === 'edit-bot-custom') {
    const routeId = target.getAttribute('data-route-id')
    const pills = buildBotPills(state, catalog)
    const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
    const route = state.botOverrides?.[uiState.selectedBot]?.customRoutes?.find((r) => r.id === routeId)
    if (botInfo && route) {
      openPopover({
        key: `custom::${botInfo.slug}::${route.id}`,
        mode: 'bot-custom',
        state,
        catalog,
        botInfo,
        route,
        section: slotSection,
        anchorRect
      })
    }
    return
  }

  if (action === 'set-bot-inherit') {
    const nextInherit = target.getAttribute('data-inherit') === 'true'
    const currentOv = state.botOverrides?.[uiState.selectedBot]
    const curInherit = currentOv ? currentOv.inheritGlobal !== false : true
    if (nextInherit === curInherit) return
    const pills = buildBotPills(state, catalog)
    const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
    try {
      const res = await callWorker('ams.updateBotConfig', {
        botSlug: uiState.selectedBot,
        botId: botInfo?.id ?? null,
        botName: botInfo?.name ?? uiState.selectedBot,
        inheritGlobal: nextInherit
      })
      applyPayload(res)
      showToast(nextInherit ? t('toast.inheritOn') : t('toast.inheritOff'))
    } catch (err) {
      showToast(errMsg(err))
    }
    return
  }

  if (action === 'reset-bot-override') {
    const botSlug = uiState.selectedBot
    const prevOv = state.botOverrides?.[botSlug]
    const overrideCount = Object.keys(prevOv?.overrides || {}).length
    if (!prevOv || overrideCount === 0) return
    const pills = buildBotPills(state, catalog)
    const botInfo = pills.find((p) => p.slug === botSlug)
    const botName = botInfo?.name || botSlug
    const snapshotCopy = JSON.parse(JSON.stringify(prevOv))

    openModal({
      title: t('reset.title', { name: botName }),
      bodyHtml: `
        <div class="confirm-copy">
          ${t('reset.body', { count: overrideCount })}
        </div>
        <div class="field-hint">
          ${escapeHtml(t('reset.hint', { name: botName }))}
        </div>
      `,
      footHtml: `
        <span></span>
        <div class="dialog-foot-right">
          <button type="button" class="btn btn--secondary" id="m-cancel">${escapeHtml(t('common.cancel'))}</button>
          <button type="button" class="btn btn--danger" id="m-confirm-reset">${escapeHtml(t('reset.confirm'))}</button>
        </div>
      `,
      onMount({ foot, close }) {
        foot.querySelector('#m-cancel').addEventListener('click', close)
        foot.querySelector('#m-confirm-reset').addEventListener('click', async () => {
          close()
          try {
            const res = await callWorker('ams.resetBotOverride', {
              botSlug,
              keepCustomRoutes: true
            })
            uiState.editor = null
            hidePopoverDom()
            applyPayload(res)
            showToast(t('reset.toastDone', { count: overrideCount }), {
              actionLabel: t('reset.undo'),
              duration: 8000,
              onAction: async () => {
                try {
                  const restored = await callWorker('ams.restoreBotOverride', {
                    botSlug,
                    config: snapshotCopy
                  })
                  applyPayload(restored)
                  showToast(t('reset.toastUndone'))
                } catch (err) {
                  showToast(t('reset.toastUndoFailed', { error: errMsg(err) }))
                }
              }
            })
          } catch (err) {
            showToast(errMsg(err))
          }
        })
      }
    })
  }
})

appEl.addEventListener('change', async (e) => {
  const payload = uiState.payload
  if (!payload) return
  const { state, catalog } = payload
  const target = e.target
  const action = target.getAttribute?.('data-action')
  if (!action) return

  if (action === 'toggle-bot-inherit') {
    const pills = buildBotPills(state, catalog)
    const botInfo = pills.find((p) => p.slug === uiState.selectedBot)
    try {
      const res = await callWorker('ams.updateBotConfig', {
        botSlug: uiState.selectedBot,
        botId: botInfo?.id ?? null,
        botName: botInfo?.name ?? uiState.selectedBot,
        inheritGlobal: target.checked
      })
      applyPayload(res)
      showToast(target.checked ? t('toast.inheritOn') : t('toast.inheritOff'))
    } catch (err) {
      showToast(errMsg(err))
      render()
    }
  }
})

// Dismiss floating popover when clicking outside (like a native date/model picker)
let pointerStartedInPopover = false
document.addEventListener('pointerdown', (e) => {
  pointerStartedInPopover = Boolean(e.target.closest('#picker-popover'))
})

document.addEventListener('click', (e) => {
  if (!uiState.editor || modalEl.open) return
  if (pointerStartedInPopover) {
    pointerStartedInPopover = false
    return
  }
  if (e.target.closest('#picker-popover')) return
  // Trigger clicks are already handled by appEl's click listener (toggle/switch/menu)
  if (
    e.target.closest('[data-slot-section]') ||
    e.target.closest('[data-action="add-global-route"]') ||
    e.target.closest('[data-action="add-bot-custom"]') ||
    e.target.closest('[data-action="toggle-row-menu"]') ||
    e.target.closest('[data-action="toggle-more-menu"]')
  ) {
    return
  }
  closePopover()
})

// Keep floating popover tidy if the main list scrolls
appEl.addEventListener(
  'scroll',
  (e) => {
    if (uiState.editor && e.target.classList?.contains('content')) {
      closePopover()
    }
  },
  true
)

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (uiState.moreMenuOpen) {
      uiState.moreMenuOpen = false
      render()
    } else if (uiState.rowMenuKey) {
      uiState.rowMenuKey = null
      render()
    } else if (uiState.editor && !modalEl.open) {
      closePopover()
    }
  }
})

window.addEventListener('resize', () => {
  syncBotBarCollapse()
  if (uiState.editor) closePopover()
})

// Auto re-detect online Bot MCP status whenever the user opens or switches back to the panel
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void triggerSilentBotMcpRefresh()
})
window.addEventListener('focus', () => {
  void triggerSilentBotMcpRefresh()
})

async function syncLanguageFromHost() {
  let settingLang = 'auto'
  try {
    const s = await window.orca?.settings?.get?.()
    if (s && typeof s.language === 'string') settingLang = s.language
  } catch {
    // Non-fatal in minimal harnesses
  }
  const urlLang = new URLSearchParams(location.search).get('lang')
  const effective = urlLang
    ? resolveLanguage(urlLang, '', '')
    : resolveLanguage(settingLang, window.orca?.locale, navigator?.language)
  const changed = effective !== getLanguage()
  setLanguage(effective)
  if (changed && uiState.payload) {
    render()
    if (uiState.editor) renderPopover()
  }
}

/* ---------------- Bootstrap ---------------- */

async function init() {
  if (typeof window.orca === 'undefined') {
    setLanguage(resolveLanguage('auto', '', navigator?.language))
    appEl.innerHTML = `<div class="loading-screen"><span>${escapeHtml(t('app.noOrca'))}</span></div>`
    return
  }

  await syncLanguageFromHost()
  window.orca.on('theme', ({ colorScheme }) => syncTheme(colorScheme))
  window.orca.plugin.on('ams.updated', (payload) => applyPayload(payload))
  try {
    window.orca.settings?.onDidChange?.(() => {
      void syncLanguageFromHost()
    })
  } catch {
    // Optional in minimal hosts
  }

  try {
    const payload = await callWorker('ams.bootstrap')
    applyPayload(payload)
    void loadBotAvatars()
    void triggerSilentBotMcpRefresh({ force: true })
  } catch (err) {
    appEl.innerHTML = `
      <div class="loading-screen">
        <span>${escapeHtml(t('app.loadFailed', { error: errMsg(err) }))}</span>
        <button type="button" class="btn btn--secondary btn--sm" id="retry-boot">${escapeHtml(t('app.retry'))}</button>
      </div>
    `
    appEl.querySelector('#retry-boot')?.addEventListener('click', () => void init())
  }
}

void init()
