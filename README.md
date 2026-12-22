# dsh-mcp-manager

<!-- Hero -->
<div align="center">
  <b style="font-size: 1.15em;">DeepSeek Harness 的 MCP 服务与技能管理器：装没装、连没连、一页管完。</b><br /><br />
  <code>服务器列表</code> <code>新增 / 编辑 / 删除</code> <code>启用 / 停用</code> <code>重启</code> <code>工具数健康</code> <code>JSON 导出 / 导入</code><br />
  <code>Skills 浏览 / 搜索 / 停用</code> <code>4 个模型工具</code> <code>HTTP API</code> <code>dsh plugin 一条命令</code><br /><br />
  <b>设置 → MCP 服务</b> 管理<strong>当前 profile</strong> 的 <code>cordis.patch.yml</code> 中的 <code>@deepseek-ai/dsh-mcp-client</code> 行，全局 home 层只读展示；<br />
  <b>设置 → Skills</b> 浏览并停用全局、项目根、用户根与插件提供技能——无需再手改配置文件，修改经 Loader 热应用。
</div>

<div align="center">

[![npm version](https://img.shields.io/npm/v/@xxxyz/dsh-mcp-manager?logo=npm&color=cb3837)](https://www.npmjs.com/package/@xxxyz/dsh-mcp-manager)
[![License](https://img.shields.io/github/license/xxxyz/DeepSeekHarness-MCP-Manager?color=blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js)](package.json)
[![DSH](https://img.shields.io/badge/dsh-%3E%3D0.2.1--rc.2%20%3C0.3.0--0%20%7C%7C%20%3E%3D0.3.0--rc.1%20%3C0.4.0--0-4d6bfe)](package.json)
[![GitHub](https://img.shields.io/badge/GitHub-xxxyz%2FDeepSeekHarness--MCP--Manager-181717?logo=github)](https://github.com/xxxyz/DeepSeekHarness-MCP-Manager)
[![dsh.market](https://img.shields.io/badge/dsh.market-%E2%9C%93-3fb950)](https://dsh.market)
[![awesome-dsh-plugin](https://img.shields.io/badge/awesome--dsh--plugin-%E5%B7%B2%E6%94%B6%E5%BD%95-3fb950)](https://awesome-dsh-plugin.com)
[![dsh-suite](https://img.shields.io/badge/featured%20on-dsh--suite-4d6bfe)](https://whyihaveyou.github.io/dsh-suite/)

</div>

<div align="center">
  🛒 已收录于 <a href="https://dsh.market"><b>dsh.market</b></a> · <a href="https://awesome-dsh-plugin.com"><b>awesome-dsh-plugin.com</b></a> · <a href="https://whyihaveyou.github.io/dsh-suite/"><b>dsh-suite</b></a>
</div>

<div align="center">
  🌏 <a href="./README.md"><b>中文</b></a> · <a href="./README_EN.md">English</a>
</div>

## ✨ 功能一览

- **📋 服务器列表**：列出所有已配置的 MCP 服务器（`@deepseek-ai/dsh-mcp-client` 实例）——`serverName`、传输方式（`stdio` / `streamable-http`）、URL / 命令、启用状态、Loader 实时阶段、已注册工具数
- **➕ 新增 / 编辑 / ➖ 删除**：表单添加或修改 MCP 服务器（支持 env / headers / args / cwd / 超时 / 重连），带格式与重名校验；一键删除
- **🔌 启用 / 停用**：只管理当前 profile 的行，优先走 DSH 官方 `pluginManager.setPluginEnabled()`；不可寻址时回退到当前 profile patch
- **🔄 重启**：等价于「禁用 + 重新启用」，自动重连并重新同步工具；写入会等 Loader 报告 `enabled` 且 `fiberPhase: active` 后才返回无 warning 的 `ok`（超时返回 `ok: true` + `warning`）。**停用行也可重启：重启会重新启用停用的服务器**（需要保持停用时请用「停用」，不要用重启）
- **💾 持久化**：写入**当前 profile**（`profiles/<profile>/cordis.patch.yml`），重启后保留；`~/.dsh/cordis.patch.yml` 的全局 home 行只读展示（可查看、不参与编辑/启停/导出）。路径区默认只显示当前 profile，仅当 home 层确实有 MCP 行（或覆盖了 profile 行）时才显示 home 路径。
- **🩺 健康检查**：每台服务器实时工具数与 Loader 阶段；失败/零工具给出提示
- **⚙️ 0.2.x / 0.3.x 配置字段**：`cwd`、`toolCallTimeoutMs`、`failOnStartupError`、`maxInstructionBytes`、`reconnect.{enabled,initialDelayMs,maxDelayMs,maxAttempts}`；0.3.x 新增 `startupTimeoutMs`、`closeTimeoutMs`、`toolLoading`（`eager` / `on-demand`）与 `catalogDescriptionMaxLength`（可选，默认 160，最小 4，默认值不落盘；表单高级区可填，留空即清除）。在 0.3.x 里手写的 `expandTemplates`、`oauth` 与 `${credential:…}` 模板在编辑后原样保留。**`on-demand` 的展示限制**：DSH 0.3.x 对 `toolLoading: on-demand` 的服务器只在根注册表注册一个加载器工具 `mcp__<server>__load_tools`，因此卡片上的工具数只显示这个加载器（通常为 1），「工具预览」也只列出根注册表里实际已注册的工具，不会列出尚未加载的目录工具；这是 DSH 的加载方式，不是连接失败（详见常见问题）
- **📦 备份 / 恢复**：JSON 导出 / 导入，合并新增、已存在自动跳过。导出**包含** 0.3.x 字段（含 `startupTimeoutMs` / `closeTimeoutMs` / `toolLoading` / `catalogDescriptionMaxLength`）、`expandTemplates`、`oauth`，以及 `env` / `headers` 原文。**导出文件是敏感备份**：可能含明文凭证、`${credential:…}` 等凭证引用与令牌，请勿公开分享或提交到仓库
- **🤖 模型工具**：宿主持久注册 4 个 `mcp_manager_*` 工具，模型可直接查询与操作 MCP 服务
- **🧠 技能管理**：**设置 → Skills** 聚合全局与每个活动会话作用域的技能，按来源分组（项目根 / 运行时 / 扩展根 / 用户根 / 预置根 / 插件提供）；项目根、用户根与插件技能都能真正停用（global + 每个 agent scope 的 rank-0 override provider），状态持久化到 `dsh-skill-manager.json`，HMR 即时生效。**只做浏览与启停**：不提供新建 / 编辑 / 删除技能，那类改动请直接编辑 `SKILL.md` 文件
- **🌐 HTTP API**：`POST /dsh-mcp-manager/api`（JSON `{op, args}` → `{ok, ...}`），供客户端与脚本调用。仅接受 POST、必须携带 `x-dsh-plugin: dsh-mcp-manager` 请求头、校验同源 Origin（curl 等本地脚本无需 Origin；带 `sec-fetch-site: cross-site` 的请求一律拒绝）。0.3.x 起 DSH 还会对这条路由做 Host/Origin 来源检查，路由以**匿名准入**注册，自带的这些闸门与可选 token 不变。请求体按字节累计后整体以 UTF-8 解码（1 MiB 上限）；可选的 `token` **只保护写操作**，读接口（`mcpm-list`、`mcpm-tools`、`skill-list` 等）仍开放，其中 `mcpm-list` 会返回 `env` / `headers`（见下方 token 说明）
- **🎨 与 DSH 默认插件一致**：页面宽度、字号、卡片、状态 chip、开关、搜索框与对话框沿用 `--dsw-alias-*` 主题 token；中英文本地化经 Client locale 服务注册；对话框支持 Escape / 遮罩关闭 / 焦点还原
- **📦 一键安装**：`dsh plugin --profile <profile> add` 一条命令装包 + 自动挂载（Windows / macOS / Linux）

## 🚀 安装

**前置**：DSH `>= 0.2.1-rc.2`（0.2.x 与 0.3.x 两条线，见下方版本范围），Node.js ≥ 20、pnpm ≥ 9。

### 方式一 · dsh 命令安装（推荐）

一条命令装包 + **自动挂载**（`dsh.bundle.patch` 机制，无需手动改任何配置文件）：

```sh
dsh plugin --profile desktop add @xxxyz/dsh-mcp-manager@latest
```

`desktop` 是 DeepSeek Desktop 的 profile；CLI 的 Web profile 用 `web`，其他 profile 换成对应名称。

装完**硬刷新浏览器**（Cmd/Ctrl+Shift+R）即可看到 **设置 → MCP 服务 / Skills**（DSH 对 client 改动热加载，无需重启；仅 host 半更新时需要重启 DSH）。

### 方式二 · 让 DSH 自己装

把下面这段提示词发给任意一个 DSH 会话：

```text
帮我安装 dsh-mcp-manager 插件（DSH MCP 服务管理器），步骤：
1. 执行 dsh plugin --profile desktop add @xxxyz/dsh-mcp-manager@latest
2. 完成后提醒我硬刷新浏览器（Cmd/Ctrl+Shift+R）
遇到报错先查 https://github.com/xxxyz/DeepSeekHarness-MCP-Manager README 的常见问题表。
```

**更新**

```sh
dsh plugin --profile desktop add @xxxyz/dsh-mcp-manager@latest
```

也可把 `~/.dsh/profiles/<profile>/package.json` 里的版本号改高后 `pnpm install`。改完**硬刷新浏览器**（Cmd/Ctrl+Shift+R）即可（client 改动无需重启 DSH）。

> **版本要求**：本包声明 `engines.dsh = ">=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0"`。在更旧的 DSH（如 0.1.x）上会被启动检查拒绝挂载；0.2.1-rc.2 起至 0.3.x 的正式版与 RC 都在范围内（DSH 用 `includePrerelease` 语义判定，所以能匹配 `0.3.0-rc.4` 这类预发布）。已在 **DSH 0.2.1-rc.2 ~ 0.2.2-rc.5** 及 **0.3.0-rc.4** 上验证；0.4.x 需要按新契约升级。

<details>
<summary><b>常见问题</b></summary>

| 现象 | 原因与解决 |
|---|---|
| 装完设置里没有「MCP 服务 / Skills」 | 硬刷新（Cmd/Ctrl+Shift+R）；仍没有就重启 DSH 一次。 |
| 提示 DSH 版本不兼容 | 本包支持 DSH **0.2.1-rc.2 起的 0.2.x** 与 **0.3.0-rc.1 起的 0.3.x**（完整范围见上方版本要求）。把 DSH 升级到范围内（如 0.2.1-rc.2+ 或 0.3.x），或改用旧版插件。 |
| 页面出现**两个 MCP 页签 / 工具重复** | 双挂载：同时存在旧的 loader 行与新的 bundle 条目。删掉 `cordis.patch.yml` 里的旧 loader 行，或 `dsh.profile.bundles` 里的条目，重启 DSH。 |
| 切换/重启返回 `unaddressable` 或 `management-required` | 该行来自 bundle 或聚合层，DSH 不允许经 profile patch 修改；页面按只读展示。 |
| 页面里有一行标记“全局 home（只读）” | 该行来自 `~/.dsh/cordis.patch.yml`，优先级高于 profile。管理器只展示、不修改；要编辑请在该 profile 新增一份。 |
| `pluginManager` 报某行 “did not activate” | MCP 服务器本身连接失败（URL / 命令 / 凭证 / 网络）。查看该行 `loader: failed` 提示并检查服务端。 |
| 之前用旧方式装过，现在想升级 | 先 `dsh plugin --profile <profile> remove @xxxyz/dsh-mcp-manager`，再安装最新版；新版 bundle 自带防双挂载 guard。 |
| 提示 `dsh: command not found` | 先安装 DSH；或直接用 `npx -y --package @deepseek-ai/dsh dsh plugin --profile desktop add @xxxyz/dsh-mcp-manager@latest`。 |
| `npm view` 报 404 | 国内镜像（npmmirror）同步有延迟：加 `--registry=https://registry.npmjs.org` 或稍等再试。 |
| 修改配置后未生效 | 当前 profile 的写入由 HMR 热应用；等待 1–2 秒（重启成功后返回 `ok` 表示 Loader 已报告 `active`，若带 `warning` 说明 5 秒内未确认）。不可寻址的 bundle 行需要重启。 |
| 编辑保存失败并提示校验/激活错误 | 只要 DSH 的 `configEditor` 认识这一行（0.3.x 用 `editRow()`，包括停用 / 启动失败的行；0.2.x 用 `edit()`），编辑器报错会原样返回失败，**不再静默回退改写 YAML**。按报错修正配置或查看该行启动日志。只有 `configEditor` 不可用或不认识该行（以及 0.2.x 没有 fiber 的行）才走文档级 YAML 改写。 |
| 停用的服务器点「重启」后变成启用 | 重启的语义就是「禁用 + 重新启用」，对停用行执行重启同样会重新启用它（保留停用请点「停用」）。 |
| `on-demand` 服务器只显示 1 个工具 / 预览为空 | DSH 对 `toolLoading: on-demand` 只把加载器工具 `mcp__<server>__load_tools` 注册到根工具表；卡片工具数统计根工具表，预览只列出已注册工具，所以只看到加载器，目录工具尚未加载。改为 `eager` 并保存后可见完整工具列表。 |
| Skills 页提示状态文件损坏 | `<profileDir>/dsh-skill-manager.json` 不是合法 JSON 或形状不符时，列表返回 `ok: false` / `stateError`（并保留已读到的技能行供查看），文件原样保留；此时启用/停用会被拒绝。手工修复或移走该文件后重新打开页面即可。 |

</details>

<details>
<summary><b>卸载</b></summary>

```sh
dsh plugin --profile <profile> remove @xxxyz/dsh-mcp-manager
```

然后重启 DSH。

</details>

## 📖 使用说明

打开 **设置 → MCP 服务**：

- **添加服务器**：填写 `serverName`（唯一，1–32 位 `[A-Za-z0-9_-]`）、传输方式及对应字段（`streamable-http` 填 URL / headers；`stdio` 填 command / args / env / cwd）。服务写入**当前 profile**，不需要选择级别。高级选项可设置超时、启动失败策略、说明字节上限与重连参数。
- 每张卡片显示实时状态、连接目标、Loader 阶段与工具数；可 **启用 / 停用**、**重启**、**编辑**、**删除**、**工具预览**。
- **备份 / 恢复**：一键导出 JSON，或粘贴 JSON 导入（合并新增，已存在自动跳过）。
- 表单里清空一个数字字段（调用超时、启动/关闭超时、说明字节上限、目录描述长度、重连参数）保存即恢复默认；勾选重连会重新写回默认的 `enabled: true`（即移除先前的 `enabled: false`）。更高优先级的 home 行或 bundle 行只读展示。
- 页面底部显示正在编辑的补丁文件路径。

打开 **设置 → Skills**：

- **浏览 / 搜索**：聚合全局技能与每个活动会话的 preset 作用域技能，按来源分组（项目根 / 运行时 / 扩展根 / 用户根 / 预置根 / 插件提供），组内按 provider 折叠；搜索框实时过滤。
- **启用 / 停用**：一键切换任意技能。项目根、用户根与插件技能都通过 **每个 agent scope 的 rank-0 override provider** 真正生效；全局层同时保留 override，覆盖没有活动会话的读取。
- **不支持新建 / 编辑 / 删除技能**：技能由 DSH 的文件系统 provider 管理，本页只读浏览 + 启停。要新增或修改，直接编辑 `<root>/<name>/SKILL.md`（frontmatter 至少 `name` 与 `description`），保存后 watcher 会自动刷新。
- **持久化**：停用状态写入 `<profileDir>/dsh-skill-manager.json`，重启后保留；改动经 HMR 即时生效。

## ⚙️ 配置

插件自身在 loader 行中的配置（`Config` 由 Schemastery 校验）：

| 字段 | 说明 |
|---|---|
| `token` | **可选**访问令牌（写操作鉴权，纵深防御）。设置后写操作（增删改/启停/重启/导入导出/技能停用）须带 `x-dsh-token: <token>` 头；设置页提供令牌输入框（保存在浏览器 localStorage）。也可用环境变量 `DSH_MCP_MANAGER_TOKEN` 配置。默认关闭。 |

> **为什么需要 token？** 插件的 CSRF 防护只拦"跨站浏览器请求"——它假设 DSH web 只监听本机（`127.0.0.1`）。一旦你通过端口转发、`dsh-web-lan-access` 类插件或反向代理把端口暴露到局域网/公网，**任何能访问该端口的人都直接获得完整写权限**：可以新增/修改 MCP 服务器，而 `stdio` 服务的 `command` 字段可填任意可执行文件——等同于**远程任意代码执行**。token 就是为这种暴露场景加的最后一道闸：没有密钥就无法做任何写操作，即使端口被暴露也不能注入命令。本地单机使用不需要配置。
>
> **注意**：token **只保护写操作**（`mcpm-add` / `mcpm-edit` / `mcpm-remove` / `mcpm-set-enabled` / `mcpm-restart` / `mcpm-export` / `mcpm-import` / `skill-toggle`）。`mcpm-list` / `mcpm-tools` / `skill-list` / `plugin-version` 等读接口仍开放，用于设置页渲染；其中 `mcpm-list` 会返回 `env` / `headers` 原文以及 `expandTemplates` / `oauth`。**一旦把端口暴露出去，这些读接口也会把凭证引用与配置泄露给能访问该端口的人**。若需要读写都鉴权，请在网络层（反向代理鉴权、防火墙、VPN）再加一道，或不要暴露 DSH 端口——token 不是读鉴权，也不能替代网络层防护。

loader 行必须为 **`insert` 块**形式（DSH patch 方言中普通 `- id:` 行只是对已存在条目的覆盖，无法新增插件）：

```yaml
- insert:
    - id: dsh-mcp-manager
      name: '@xxxyz/dsh-mcp-manager'
      config:
        token: 你的访问令牌   # 可选：开启写操作鉴权
```

> 无需手动写这行——`dsh plugin add` 的 bundle patch 会自动插入（见 `cordis.patch.yml`）。

## 🏗️ 架构

- **宿主端**（`src/index.ts` → `lib/index.js`，命名导出 `name` / `inject` / `Config` / `apply`，0.2.x 与 0.3.x 通用）：
  - 硬依赖 `timer` / `fs` / `tools`。`skills` / `agents` / `webServer` 通过 `ctx.inject([...])` 可选接入（服务消失时注册自动清理）；`pluginManager` / `configEditor` / `settings` / `sandboxPolicy` 通过 `ctx.get` 探测能力后按需使用。`configEditor` 不可用或不认识该行时，编辑才回退到文档级 YAML 编辑；`configEditor` 报错时直接返回失败，不回退。
  - MCP：只写当前 profile；只要 `configEditor.entries()` 含该行，编辑就走官方编辑器（0.3.x 优先 `editRow()`，停用/失败/无 fiber 的行也可用；否则有 fiber 时用 `edit()`；再否则才回退文档级 YAML）。**编辑器抛错直接返回 `{ok:false,error}`，不再静默回退 YAML**。`pluginManager` 启停（0.3.x 的 `cancelled` 视为失败，`restart-required` / `overridden` 作为 warning 透传）；重启会等 `fiberPhase: active` 才算干净成功。`~/.dsh/cordis.patch.yml` 的 home 行只读展示（home 优先级更高，管理器不改写）。支持 0.2.x 与 0.3.x 的配置字段（含 0.3.x `catalogDescriptionMaxLength`）。新增、编辑、导入写入、启停回退与重启都在 `withWriteLock` 内完成“读-校验-分配 id-写入”，并发写请求串行化。
  - Skills：global provider + 每个 agent scope 的 rank-0 provider；`skill-list` 聚合 global、各 agent 作用域与用户技能目录，`complete` 反映各快照的 `complete` 与错误；状态文件缺失视为空，损坏（非法 JSON / 形状不符 / 读失败）时保留原文件字节并返回错误（`skill-list`: `ok:false` + `stateError`；`skill-toggle`: 拒绝写入）。
  - 注册 4 个模型工具（`ctx.tools.register(defineTool(...))`）与精确路由 `POST /dsh-mcp-manager/api`（`ctx.effect` 作用域化清理；路由声明 `auth: 'anonymous'`，0.3.x 上由 Connection 做 Host/Origin 来源检查，插件自带 POST / `x-dsh-plugin` / 同源 / `sec-fetch-site` / 可选 token 闸门）。
  - 工具清单：0.3.x 的 `ToolsService` 已移除 `schemas()`，统一用 `ctx.tools.getAll()`；保留 0.2.x 的 `schemas()` 回退。
- **浏览器端**（`lib/client.js`，ModuleLoader CJS bundle，module id = 包名）：
  - `inject = ['slots','locale','timer']`；`ctx.locale.register('dsh.mcpManager', { zh, en })`；`require('react')` 由 DSH 共享模块表提供（0.3.x 起为 React 19）。
  - 注册 **设置 → MCP 服务**（`settings.section`，order 16）与 **设置 → Skills**（order 17）。
  - 同源 `fetch('/dsh-mcp-manager/api')` 与宿主通信，不直接访问文件系统；样式只用 `--dsw-alias-*` token。
- **loader 行**：由 `dsh plugin add` 的 bundle patch 自动插入，`client-modules` 服务按包名匹配并下发客户端 bundle。0.3.x 起 `settings.section` 页面同时出现在 **设置** 与 **插件页**（插件详情 / bundle 页）。

## 🛠️ 开发

```bash
npm install
npm run build        # tsc -p tsconfig.json → lib/index.js（宿主端）
npm test             # build + node --test（92 例）
npm run lint         # node --check lib/client.js && node --check lib/index.js
```

- 宿主插件源码：`src/index.ts`；浏览器 bundle：`lib/client.js`（手写，无需构建）
- 列表/导出/模型工具读取同一份规范化逻辑：`listToolSchemas()` 在 0.3.x 用 `tools.getAll()`、0.2.x 回退 `schemas()`；`mcpm-list` 读取 profile/home 补丁解析失败时返回 `ok: false` + `complete: false`，仍附上已读到的 `rows` 与 `errors`（工具表读取失败属 advisory：`ok` 仍为 `true`、`complete: false`，warning/errors 说明 `tool listing failed`；`mcpm-tools` 遇到同一失败则直接 `ok: false`）。
- 运行时依赖：`yaml`（文档级 YAML 编辑）与 `@deepseek-ai/schemastery`（Config）；`@deepseek-ai/dsh-tools` 由 DSH 运行时提供
- 开发依赖按 **DSH 0.3.0-rc.4** + cordis 4.2.1 + React 19.3 生成，仅用于类型检查和测试；0.2.x 运行时的 `schemas()` 回退、`edit()` 回退与无 `auth` 字段的路由注册均有测试覆盖
- 测试夹具：`tests/helpers.mjs`（fake Cordis ctx）；`tests/client.test.mjs`（16 例）先用 `react-dom/server` 做两页静态渲染冒烟，再用内嵌的最小 DOM shim 通过 `react-dom/client` 挂载真实组件，驱动表单、对话框与提示条并断言提交载荷、错误可见性与持久化（不引入 jsdom 等新依赖）
- 发布：`npm version patch && npm publish`（`prepublishOnly` 会自动构建并跑全部测试；scoped 包已配置 `publishConfig.access: public`）

## 许可证

MIT
