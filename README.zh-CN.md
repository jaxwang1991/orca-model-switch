# Model Switch for Orca

[English](./README.md) | 简体中文

面向 **Orca** 的原生多供应商 Worker 模型路由与自动切换插件——支持为每个 Bot、每类任务配置 **「首选 + 备选」** 双模型、自然语句 **「且 / 或」** 额度与时段自动切换策略，并通过纯内置只读 MCP 服务让所有 Bot 实时读取最新生效参数。

![Model Switch for Orca](./media/cover.png)

---

## 为什么做 Model Switch for Orca？

在 Orca 里同时接入多家模型供应商（如 Codex、OpenCode、Antigravity、Claude Code、Gemini、DeepSeek 等）时，不同模型各有擅长，各家额度的消耗速度也完全不同。

以前把派单规则静态写在 Bot 各自的记忆文件（`SOUL.md` / `MEMORY.md`）里，一旦某家额度见底，Bot 还是会硬着头皮去调用原模型。**Model Switch for Orca** 彻底解决这个痛点：

- **集中配置、实时生效**：在 Orca 侧边栏改好任意任务的首选模型、备选模型、思考强度或切换条件，所有 Bot 下一次派 worker 时立刻拿到最新参数。
- **按任务精准自动切备选**：某个供应商额度低于警戒线或进入指定时间段时，仅把受影响的对应任务平滑切到备选模型；条件不再满足时自动切回首选，互不干扰。
- **零侵入 Bot 目录**：绝不修改 `~/.orca/bots/*` 下的任何文件，Bot 通过内置只读 MCP 服务（`agent-model-switch`）实时查表。

---

## 核心功能

- **通用路由规则 + 单 Bot 继承、定制与专属规则**
  - 维护一套清爽的 **「通用路由规则」**；每个在线 Bot 可自由切换 **「沿用通用路由规则」**（支持针对单条单独定制）或 **「仅用专属规则」**。
  - **跨 Bot 一键复制专属规则**：给某个 Bot 添加专属规则时，可直接从其他 Bot 一键复制其专属规则（连同首选、备选与切换策略完整带过）。
  - 自动过滤已关闭/停用的 Bot，完整内置 **Orca 官方全部 20 个吉祥物头像**，同时支持用户自传头像、Emoji 与 2 行折叠展开。
- **就地浮窗快选 + 实时保存**
  - 点击任意任务行的 **「首选」** 或 **「备选」** 方框，直接就地弹出悬浮选择器（背后列表纹丝不动，无多余取消/保存按钮，点选即实时保存）。
  - 覆盖 **Orca 官方全部 42 家供应商原版图标**，自动探测本机已装供应商、模型清单与合法 `--effort` 思考强度，支持关键字搜模型与 12 个常用任务模板快选。
- **独立切换策略 + 自然语句「且 / 或」条件编排**
  - 三种清晰切换方式（附带实时大白话说明）：
    - **按条件自动切**：平时优先用首选；满足下方条件时自动切备选，条件不再满足时自动切回首选。
    - **立即用备选**：无视条件，立刻手动强切到备选模型。
    - **锁定首选**：无视条件，坚持只用首选，暂时暂停自动切换（保留已配规则）。
  - 自然语句编排 + 直接输入数字（告别难拉的滑块）：自由通过 **「或」**、**「且」** 组合多条 **额度条件（`剩余 ≤ X%` / `已用 ≥ Y%`）** 与 **时段条件（`每天 / 工作日 / 周末 HH:MM–HH:MM`，支持跨午夜）**。
- **纯内置只读 MCP + 一键通知 Bot**
  - 零外部依赖的本地 stdio MCP 服务（`agent-model-switch`），仅暴露只读查询工具：
    - `get_worker_routing`：返回当前生效的 `--agent` / `--model` / `--effort` 及异常兜底降级参数。
    - `get_routing_status`：查看当前处于备选状态的任务汇总。
    - `list_configured_bots`：列出在线 Bot 及其继承/定制概览。
  - 顶栏 **「接给 Bot」** 支持勾选在线 Bot 一键发送迁移指令，引导 Bot 自行清理旧的静态模型规定并改用 MCP 实时查表。
  - **不打扰普通项目会话**：你在 Orca 项目里直接新建的普通对话默认完全不受本插件约束。

---

## 安装与加载

**运行要求**：[Orca](https://github.com/stablyai/orca) `>= 1.4.300`

### 一键安装（推荐）

```bash
orca plugin install jaxwang1991/orca-model-switch
```

### 本地开发模式加载

```bash
git clone https://github.com/jaxwang1991/orca-model-switch.git
cd orca-model-switch
orca plugin dev load . --json
```

按 Orca 提示确认插件权限（`trusted-worker`、`storage:own`、`settings:own`、`notifications:show`）后，在右侧边栏打开 **Model Switch** 即可使用。

---

## 3 步快速上手

1. 在 Orca 侧边栏打开 **Model Switch**。
2. 点击任意任务的 **「首选」** 或 **「备选」** 模型框，直接挑好供应商、模型与思考强度（点完即实时保存）。
3. 点击右上角条件胶囊（或中间 `→` 箭头）配置额度 / 时段的 **「或 / 且」** 切换条件；最后点顶栏 **「接给 Bot」** 发一次迁移指令，以后每次派 worker 都会自动按最新规则执行。

---

## 安全与架构边界

- **零外部运行时依赖**：TypeScript 由 Orca 原生转译运行，MCP 服务仅使用 Node.js 内置模块。
- **严禁写入 Bot 目录**：对 `~/.orca/bots/*` 严格只读（仅读取 `bot.json` 与 `avatar.png`）。
- **只读 MCP 安全原则**：MCP 仅开放只读查询，Bot 无法反向篡改你的路由配置。
- **独立运行数据隔离**：持久化使用 Orca 插件私有存储（`storage:own`），并在 `~/.orca/agent-model-switch/` 维护供 MCP 读取的状态镜像与头像缩略图缓存。

---

## 开发与验证

```bash
orca plugin validate . --json   # 校验插件清单与 Host API
orca plugin test . --json       # 运行全部单元测试与 MCP 端到端测试
orca plugin check . --json      # 静态与清单完整性检查
orca plugin inspect . --json    # 查看申请权限与贡献项摘要
```

---

## 开源协议与第三方致谢

- 本项目基于 [MIT License](./LICENSE) 开源。
- Orca 官方 Bot 吉祥物头像（`panel/mascots/*.svg`）及全量 Agent 图标（`panel/logos/orca/*.png`）源自 [stablyai/orca](https://github.com/stablyai/orca)（MIT 协议）。
- 核心供应商矢量图标（`panel/logos/*.svg`）源自 [lobehub/lobe-icons](https://github.com/lobehub/lobe-icons)（MIT 协议）。
- 详细声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
