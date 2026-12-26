# Model Switch for Orca

English | [简体中文](./README.zh-CN.md)

A native **Orca** plugin for managing per-bot and per-task **Primary + Fallback** worker model routing across all Orca-supported AI coding providers — featuring instant floating pickers, natural-language **AND / OR** quota & schedule auto-failover, and a zero-intrusion read-only MCP server.

![Model Switch for Orca](./media/cover.png)

---

## Why Model Switch for Orca?

When running multiple AI providers in Orca (such as Codex, OpenCode, Antigravity, Claude Code, Gemini, DeepSeek, etc.), different models excel at different tasks — and different quotas burn at very different speeds.

If you hard-code worker model rules inside each Bot's memory files (`SOUL.md` / `MEMORY.md`), your Bots keep dispatching depleted providers even after a quota runs dry. **Model Switch for Orca** solves this cleanly:

- **Configure once, update live**: Change any task's Primary model, Fallback model, reasoning effort, or switching conditions in the Orca sidebar — every Bot sees the latest effective parameters on its very next worker dispatch.
- **Per-task auto-failover**: When a specific provider's quota drops below your threshold (or during your configured time window), only the affected tasks smoothly switch to their Fallback models, and automatically switch back to Primary as soon as the condition is no longer met.
- **Zero intrusion**: Never modifies any file inside `~/.orca/bots/*`. Bots query live rules via a built-in strictly read-only MCP server (`agent-model-switch`).

---

## Key Features

- **Universal Rules + Per-Bot Inheritance, Overrides & Exclusive Rules**
  - Maintain a shared **Universal Routing Rules** table (`通用路由规则`); each online Bot can toggle between **Inherit Universal Rules** (with per-task overrides) and **Exclusive Rules Only**.
  - **1-click cross-Bot copy**: When adding an exclusive rule to a Bot, directly copy any exclusive rule (including Primary, Fallback, and switch conditions) from another Bot.
  - Automatically hides closed/paused Bots, bundles all **20 official Orca Bot mascots**, supports uploaded `avatar.png` thumbnails, emoji avatars, and a 2-row collapsible Bot bar.
- **Floating Anchored Pickers with Live Auto-Save**
  - Click any task's **Primary** or **Fallback** pill to open a compact floating picker anchored directly to the pill (no page reflow, no Cancel/Save friction — selections save immediately).
  - Official brand icons for **all 42 Orca-supported agents/providers**, dynamic model & `--effort` discovery via Orca CLI, keyword search, and 12 built-in common task templates.
- **Independent Switch Strategy with Natural AND / OR Conditions**
  - Three explicit control modes with live descriptions:
    - **Auto by Conditions**: Prefer Primary; switch to Fallback when conditions match, and automatically restore Primary when conditions are no longer met.
    - **Use Fallback Now**: Immediately force Fallback regardless of quota or schedule.
    - **Lock Primary**: Stay on Primary and pause automatic switching while keeping your configured rules intact.
  - Clean natural-language rule builder with direct numeric input (no sliders): combine multiple **Quota (`Remaining ≤ X%` / `Used ≥ Y%`)** and **Schedule (`Daily / Weekdays / Weekends HH:MM–HH:MM`, overnight supported)** rules with **`OR`** and **`AND`** connectors.
- **Read-Only MCP + One-Click Bot Onboarding**
  - Zero-dependency local stdio MCP server (`agent-model-switch`) exposing strictly read-only tools:
    - `get_worker_routing` — returns the currently effective `--agent` / `--model` / `--effort` plus fallback downgrade instructions.
    - `get_routing_status` — inspects active fallback count and per-task runtime status.
    - `list_configured_bots` — lists active Bots and their inheritance/customization summary.
  - One-click **Connect to Bots** dialog sends a clean migration prompt to selected online Bots so they remove legacy static rules and query MCP live.
  - **Does not interfere with regular project chats** — only Bots you onboarded (or sessions where you explicitly ask to use the MCP tool) follow these rules.

---

## Installation

**Requirements**: [Orca](https://github.com/stablyai/orca) `>= 1.4.300`

### Direct Install (Recommended)

```bash
orca plugin install jaxwang1991/orca-model-switch
```

### Local Development Install

```bash
git clone https://github.com/jaxwang1991/orca-model-switch.git
cd orca-model-switch
orca plugin dev load . --json
```

Approve the plugin permissions when prompted by Orca (`trusted-worker`, `storage:own`, `settings:own`, `notifications:show`), then open **Model Switch** in the Orca sidebar.

---

## Quick Start

1. Open **Model Switch** in the Orca sidebar.
2. Click any task's **Primary** or **Fallback** pill to choose a provider, model, and reasoning effort (saves immediately).
3. Click the strategy badge (or the `→` arrow between Primary and Fallback) to configure quota / schedule **`OR` / `AND`** rules.
4. Click **Connect to Bots** (`接给 Bot`) in the top-right corner and send the migration prompt to your online Bots once. From then on, every `orca orchestration worker-start` dispatch queries live rules automatically.

---

## Architecture & Security

- **Zero external runtime dependencies**: Native TypeScript transpiled by Orca; MCP server uses Node.js built-ins only.
- **Strictly read-only on `~/.orca/bots/*`**: Only reads `bot.json` and `avatar.png`; never writes to Bot directories.
- **Read-only MCP surface**: Exposes query tools only — Bots cannot alter your routing policy.
- **Isolated local runtime mirror**: Persists plugin state via Orca `storage:own` and maintains a read-only JSON mirror in `~/.orca/agent-model-switch/` for the stdio MCP server.

---

## Development & Verification

```bash
orca plugin validate . --json   # Validate manifest & Host APIs
orca plugin test . --json       # Run all unit & end-to-end MCP tests
orca plugin check . --json      # Check manifest & static integrity
orca plugin inspect . --json    # Inspect capabilities & contributions
```

---

## License & Attributions

- Released under the [MIT License](./LICENSE).
- Official Orca Bot mascots (`panel/mascots/*.svg`) and agent icons (`panel/logos/orca/*.png`) are sourced from [stablyai/orca](https://github.com/stablyai/orca) (MIT License).
- Core provider vector logos (`panel/logos/*.svg`) are sourced from [lobehub/lobe-icons](https://github.com/lobehub/lobe-icons) (MIT License).
- See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for full details.
