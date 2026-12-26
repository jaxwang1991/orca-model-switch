# AGENTS.md — Model Switch for Orca (Orca Plugin)

## 项目定位

`Model Switch for Orca`（插件 ID：`agent-model-switch`，GitHub 仓库：`orca-model-switch`）是一个面向 **Orca** 的原生插件，用于集中管理多供应商（覆盖 Orca 官方全部 42 个 Agent/供应商）的 Worker 派遣模型与推理强度策略，并支持：

1. **全局默认 + 单 Bot 继承/定制/专属任务（支持跨 Bot 复制专属任务）**：维护一套「全部通用」任务分工表；每个在线 Bot 可在「沿用通用分工」与「仅用专属任务」之间切换，可对通用任务单独定制，也可新增专属任务或直接从其他 Bot 一键复制专属任务（含首选、备选与切换策略）。
2. **单任务「首选 + 备选」双模型与独立切换策略**：
   - **首选模型（Primary）** 与 **备选模型（Fallback）**：点击列表方框就地弹出锚定浮窗快选，实时保存、不重排页面；
   - **独立切换策略（Switch Strategy）**：支持「按条件自动切 / 立即用备选 / 锁定首选」，内置自然语句「且 / 或」条件编排器（统一支持多额度窗口的「剩余 ≤ / 已用 ≥」与「每天/工作日/周末」时段条件，直接输入数字、无多余恢复阈值，条件不满足时自动切回首选）。
3. **纯内置只读 MCP 实时读取（零侵入 Bot 文件）**：插件贡献内置 stdio MCP Server（`agent-model-switch`），所有 Bot 派单前实时查询当前生效模型参数，并同步透传备选降级兜底信息。**严禁修改 `~/.orca/bots/*` 目录下的任何文件**（仅允许只读扫描 `bot.json` 与 `avatar.png`）。
4. **按任务后台额度/时段监控与自动降级**：后台 Worker 定时评估每条任务的「且 / 或」条件，仅将命中条件的对应任务平滑切到备选模型，条件不再满足时自动切回首选；不在底部状态栏占位置，也不重复堆砌实时额度仪表盘。

## 硬性约束与边界

- **零侵入原则**：只读 `~/.orca/bots/*/bot.json` 与 `avatar.png`；插件自身持久化仅使用 `orca.storage`（`storage:own`）与插件专属运行目录 `~/.orca/agent-model-switch/`（用于向内置 MCP Server 提供只读状态镜像、MCP 入口脚本与头像缩略图缓存）。
- **只读 MCP 安全原则**：MCP 工具仅暴露只读查询接口（`get_worker_routing`、`get_routing_status`、`list_configured_bots`），不暴露修改用户配置的写工具，防止 Bot 擅自篡改主人策略。
- **不硬编码模型清单**：供应商、模型 ID 与合法 `--effort` 档位动态通过本机 `orca agent installed --json` 与 `orca agent models --json` 获取，内置默认种子配置也必须从已探测模型中选择有效项并允许回退。
- **手动操作优先于自动切换**：任务级手动切备选（`force-fallback`）或手动锁定首选（`force-primary`）始终优先于后台自动条件判定；处于「按条件自动切」模式时，条件满足即切备选、条件不再满足即自动切回首选。
- **官方原版素材与开源合规**：核心供应商矢量图标来自 `lobehub/lobe-icons`（MIT），全量 Orca Agent 图标与 20 个官方 Bot 头像来自 `stablyai/orca`（MIT），严禁手绘假 Logo；开源代码与单测禁止包含个人真实 Bot 名称、本机绝对路径或隐私信息。
- **零外部运行时依赖**：插件由 Orca 原生转译 TypeScript 运行（no build step），MCP Server 使用 Node.js 内置模块实现标准 stdio JSON-RPC，避免打包复杂度与体积膨胀。
- **测试隔离原则**：单元测试与 `orca plugin check` 禁止写入用户真实 `~/.orca/agent-model-switch/` 目录或向真实 Bot 发送消息，必须通过依赖注入或 `AMS_DATA_DIR` 隔离外部 IO 与子进程。
- **权限审批红线**：不替用户静默执行 `orca plugin ... --approve`；权限或清单变更须明示给用户确认。

## 目录结构约定

- `orca-plugin.json`：Orca 插件清单（manifestVersion 2，`execution: "trusted-worker"`，`engines.orca >= 1.4.300`，无底部状态栏项）。
- `src/types.ts`：领域数据模型（单任务首选+备选模型、统一 `conditions` 且/或条件、手动/自动模式、全局与单 Bot 覆写、运行状态与历史）。
- `src/routing.ts`：纯函数引擎（全局+单 Bot 继承合并、当前生效模型解析、首选默认额度窗口推荐、任务匹配、CLI 参数生成、默认种子与 V1→V2 迁移）。
- `src/auto-switch.ts`：纯函数按任务条件评估引擎（解析 Orca rateLimits/usage、逐任务 `AND`/`OR` 额度与时段判定、条件不满足自动切回与手动模式尊重）。
- `src/mcp-core.ts`：MCP 协议与工具逻辑核心（JSON-RPC 分发、工具定义与查询实现，实时输出生效参数与自然语句备选兜底信息；同步导出自包含的 `mcp-server.mjs` 生成器）。
- `src/protocol.ts`：Panel ↔ Worker 类型契约（`PluginRequests` / `PluginPanelEvents`）。
- `src/discovery.ts`：本机环境发现模块（只读扫描 `~/.orca/bots` 与跨平台头像缩略图、`orca bot list` 在线状态、`orca agent installed/models`、`orca account list` 额度抓取与一键通知 Bot，支持依赖注入）。
- `src/worker.ts`：Orca `trusted-worker` 入口（状态管理、镜像同步、命令注册、定时按任务条件监控与自动切换）。
- `panel/`：基于 Orca `--orca-*` 原生主题变量与官方原版图标/头像构建的侧边栏交互界面（`index.html`、`styles.css`、`view-model.mjs`、`app.js`、`logos/`、`logos/orca/`、`mascots/`）。
- `src/*.test.ts`：对应单元测试，由 `orca plugin test . --json` 执行。

## 开发与验收命令

```bash
orca plugin validate . --json   # 清单与 Host API 校验
orca plugin test . --json       # 运行全部单元测试
orca plugin check . --json      # 校验插件静态与清单完整性
orca plugin inspect . --json    # 检查权限与贡献摘要
```
