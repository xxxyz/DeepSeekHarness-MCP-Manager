# dsh-mcp-manager 开发文档

本仓库的开发 / 调试 / 发布指南，面向 DSH **0.2.1-rc.2 起的 0.2.x 与 0.3.0-rc.1 起的 0.3.x** 插件契约（当前开发与实测基线为 0.3.0-rc.4）。需要改动源码或排查挂载问题的人从这里开始。

## 一、项目概览

`dsh-mcp-manager` 是 DSH 0.2.x / 0.3.x 通用的双半 bundle 插件：

- **宿主半（host）**：`src/index.ts` → 编译产物 `lib/index.js`。命名导出 `name` / `inject` / `Config` / `apply`（函数形态 Cordis 插件）。
  - 注册 4 个模型工具与精确路由 `POST /dsh-mcp-manager/api`。
  - 管理**当前 profile** 的 `cordis.patch.yml` 中的 `@deepseek-ai/dsh-mcp-client` 行；home 层只读展示。
  - 管理 Skills 的停用状态：global provider + 每个 agent scope 的 rank-0 provider。
  - 优先使用 DSH 官方服务：`pluginManager`（实时 inventory / 启停）、`configEditor`（profile 级配置落盘）、`agents`（活动会话）、`skills`（技能注册表）、`webServer`（UI API）。
- **浏览器半（client）**：`lib/client.js`。手写 ModuleLoader CJS bundle，module id = 包名 `@xxxyz/dsh-mcp-manager`。注册 **设置 → MCP 服务**（`settings.section`，order 16）与 **设置 → Skills**（order 17），通过同源 `fetch('/dsh-mcp-manager/api')` 与宿主通信，不直接访问文件系统。

## 二、目录结构

```
.
├── src/index.ts                  # 宿主半源码（TypeScript）
├── lib/
│   ├── index.js                  # 宿主半编译产物（tsc 生成，入库）
│   └── client.js                 # 浏览器半（手写，无构建步骤）
├── locale/
│   ├── en.json                   # 插件展示元数据（meta.title/description）
│   └── zh.json
├── icon.svg                      # 插件管理器图标
├── tests/
│   ├── helpers.mjs               # fake Cordis ctx / HTTP 调用
│   ├── mcpm.test.mjs             # MCP CRUD、YAML、pluginManager/configEditor
│   ├── skills.test.mjs           # 技能列表、override、用户技能停用
│   ├── client.test.mjs           # bundle 契约 + ReactDOMServer 渲染冒烟 + 内嵌 DOM shim 交互测试（16 例）
│   └── guard.test.mjs            # 双挂载 guard 短路顺序
├── docs/
│   ├── archive/2026-08-27-audit.md
│   ├── plans/2026-10-20-dsh-0.2.1-modernization.md
│   └── superpowers/                 # 历史草案（只读参考）
├── .github/workflows/ci.yml       # CI：npm ci → npm test → npm run lint
├── package-lock.json              # lockfileVersion 3，tarball 指向 registry.npmjs.org
├── cordis.patch.yml              # bundle patch：dsh plugin add 自动挂载
└── package.json                  # dsh.bundle.patch + dsh.client + engines.dsh
```

## 三、构建与测试

```bash
npm install
npm run build        # tsc -p tsconfig.json → lib/index.js
npm test             # build + node --test
npm run lint         # node --check lib/client.js && node --check lib/index.js
```

- CI（`.github/workflows/ci.yml`）在 push / pull_request 上使用 Node 24、`npm ci --legacy-peer-deps --ignore-scripts` 安装，然后运行 `npm test` 与 `npm run lint`。本地不要为了“干净”而去掉 `--legacy-peer-deps`：0.3.x 的 `dsh-*` 开发依赖 peer 关系很密，锁定在 lockfile 里的 34 个包不含 npm 自动补齐的同版本 peer 依赖；不带该参数时 npm 11 的 `npm ci` 报 `EUSAGE`（`package.json` 与 `package-lock.json` 不同步，缺少 `@deepseek-ai/dsh-attachment`、`@deepseek-ai/dsh-fs` 等 peer 包）。带 `--legacy-peer-deps` 时 `npm ci` 正常按 lockfile 解析这 34 个包。
- 生成/刷新 lockfile 时要避开本机用户级 `.npmrc`（本机默认 registry 是 npmmirror）。临时目录里用清空的 `userconfig` / `globalconfig` 生成，或显式传 `--registry=https://registry.npmjs.org`；仓库内只接受 `resolved` 指向 `registry.npmjs.org` 的 lockfile。不要直接对现有 `node_modules` 跑 `npm install --package-lock-only`：npm 会把已安装包的 `resolved` 保留为原来的镜像地址。
- 宿主半运行在 DSH 的 Node 进程；`yaml` 与 `@deepseek-ai/schemastery` 是运行时依赖。
- `@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-agent` 等 DSH 包由安装时的运行时解析提供；它们在 `devDependencies` 中只为编译与测试解析。
- `lib/index.js` 是入库产物：改 `src/index.ts` 后必须 `npm run build` 并提交。
- `lib/client.js` 手写；改完 `node --check lib/client.js`。
- 测试夹具 `tests/helpers.mjs` 通过 `DSH_HOME` / `DSH_PROFILE_DIR` 把路径固定到临时目录，绝不要指向真实 profile。
- 当前用例数（2026-12-22 修复批次后实测）：`npm test` 共 **92 例全部通过**——`tests/mcpm.test.mjs` 56、`tests/skills.test.mjs` 14、`tests/client.test.mjs` 16、`tests/guard.test.mjs` 6；`npm run lint` 通过。`tests/client.test.mjs` 的交互用例内嵌了一个最小 DOM shim，用真实的 `react-dom/client` 挂载组件来驱动表单、对话框与提示条，不是产品依赖，也不要把它抽成运行时模块。

## 四、宿主半

### 4.1 插件形态

```ts
export const name = 'dsh-mcp-manager'
export const inject = ['timer', 'fs', 'tools']
export const Config = z.object({ token: z.string().default('') })
export function apply(ctx, config) { ... }
```

- 硬依赖只有 `timer` / `fs` / `tools`。
- 其余服务用 `ctx.inject([...], child => ...)` 可选接入；服务消失时该 child fiber 的 `effect` / `on` 会自动清理。
- **不要**把 `skills` 等写进 `inject` 硬依赖：headless / SDK profile 可能没有它们，硬依赖会让插件永远 inactive。
- 访问可选服务时用 `child.get(name)` 或 `ctx.get(name)`，不要在未 inject 的 context 上写 `ctx.skills`（会抛 `cannot get property "skills" without inject`）。
- agent 作用域同理：`agent.ctx.get('skills')` 读取服务，但注册时必须通过 `agent.ctx.inject(['skills'], child => child.skills.registerProvider(...))`，让方法绑定到该作用域；直接调用 `service.registerProvider` 会注册到 global 层。

### 4.2 路径发现

`paths()` 的优先级：

1. `DSH_PROFILE_DIR` / `DSH_HOME` / `DSH_PROFILE` 环境变量（Desktop 与 CLI 启动时设置）。
2. `ctx.get('settings').prepareDocument()` 返回的 profile patch 路径。
3. `~/.dsh/profiles/{desktop,web,headless}` 探测与扫描。

不要让插件假设 profile 叫 `web`：DeepSeek Desktop 使用 `desktop`。

### 4.3 MCP 数据面

- **读取**：`parsePatchText` 解析 profile 与 home 两层的 `insert` 行和 override 行；override 按层顺序应用（profile → home）。`collectRows()` 遇到某层补丁解析失败时收集错误文本而不是吞掉：`mcpm-list` 因此返回 `ok: false` + `error` / `warning` + `complete: false`，**仍附上已读到的 `rows` 与 `errors`**（不丢行）；模型工具 `mcp_manager_list` 在 `ok:false` 时抛错，把解析错误文本带出。工具表读取失败（`listToolSchemas()` 抛错）属于 advisory：`errors` 追加 `tool listing failed: …`，`ok` 仍为 `true`，但 `complete: false` 且带 `warning`，不掩盖磁盘上的行；`mcpm-tools` 遇到同一失败直接返回 `ok: false`。
- **只写 profile**：新增、编辑、启停、重启、删除都只操作 `profiles/<profile>/cordis.patch.yml`。不存在“项目级/工作区级” MCP 配置层。**并发**：`withWriteLock` 用 promise 链串行化全部写路径。`mcpmAdd` 与 `mcpmEdit` 把 `collectRows()`、重名校验、id 分配、校验归一化与写入/编辑器调用整体放进锁内（单临界区），避免两个并发 `mcpm-add` 都通过重名检查后互相覆盖，以及并发改名撞车；`mcpmImport` 每条在锁内复核重名并分配 id；回退 YAML 的启停与 `mcpmRestart` 同样在锁内执行。
- **有效配置**：直接读 profile / home 两份补丁做合并（`collectRows()`）；不再轮询 `configEditor.configuration()`。
- **实时状态**：`pluginManager.listPlugins()` 按 `patchId` / `entryId` 匹配；`enabled` + `fiberPhase` 直接展示。
- **新增**：向 profile 写入 `insert` 行（`yaml` 文档级编辑，保留注释与 `!!js`）。旧客户端传 `level: global/home` 会被拒绝。模型工具 `mcp_manager_add` 的 `enabled: false` 可新增为停用行。
- **编辑**（2026-12-22 起）：不再以 `entry.fiber` 作为走官方编辑器的前提。只要 `configEditor.entries()` 中存在 id **唯一**匹配的条目：有 `editRow()`（0.3.x）就优先 `editRow()`——**停用 / 启动失败 / 等待服务、没有 fiber 的行也能编辑**；没有 `editRow()` 但 `entry.fiber` 存在时用 `edit()`（0.2.x）。同一 id 出现多条 entry 视为有歧义，不猜测编辑哪一条，回退文档级 YAML。**编辑器抛错或被拒绝时直接返回 `{ ok: false, error }`，不再静默回退改写 YAML**——回退会绕过 schema 与激活校验，导致保存“成功”但配置并未生效。只有 `configEditor` 不可用、`entries()` 里没有唯一匹配的行，或 0.2.x 既无 `editRow()` 又无 `fiber` 时，才由 `editProfileFile()` 做文档级 YAML 改写。未知字段保留；0.3.x 的 `expandTemplates` / `oauth` 等透传字段也保留。表单在编辑时会显式发送被清空的数字字段（`''`）以及 `toolLoading: 'eager'` / `reconnect.enabled: true`，因此“清回默认值”“把 on-demand 改回 eager”“重新开启已关闭的重连”都能真正落盘（缺省键在 `normalizeMcpConfig` 中表示保留旧值，`''` / `null` 表示清除；显式 `'eager'` 清除 `on-demand`；`reconnect.enabled: true` 丢弃 `enabled: false` 覆盖）。
- **启停 / 重启**：profile 行且 `patchId` 存在时用 `pluginManager.setPluginEnabled()`；不可寻址时回退到 profile YAML。0.3.x 返回值 `application` 多了 `cancelled`（按失败处理）并可能给 `restart-required` / `overridden`（作为 warning 透传）。
  - **重启语义（D2 保留）**：重启 = 禁用 + 重新启用。对**已停用的行**执行 `mcpm-restart` 会跳过“先停用”直接启用它，即**重启会重新启用停用的服务器**；需要保持停用请用 `mcpm-set-enabled(false)`。0.3.x 的 `restart-required` 直接返回 `{ ok: true, warning: 'restart required for this change' }` 不再等待。`cancelled` / `failed` 返回失败。
  - **等待条件（2026-12-22 起）**：启用方向（重启的重新启用、以及重启后的确认）要求 `entry.enabled === true` **且** `entry.fiberPhase === 'active'` 才算落定；只看到 `enabled` 但仍是 `loading` 会持续等到超时并返回 `{ ok: true, warning: 'loader did not report the service as active within 5 seconds' }`。停用方向仍以 `enabled === false` 为准。等待预算按注入的 `ctx.timeout` 计时（不再用真实时钟），测试可注入即时 timer。`mcpm-export` 的 `savedTo` 只在 `writePatch()` 真的成功后才写入返回值；保存失败时 `ok` 仍为 `true`（`json` 已可用），`savedTo` 为 `null` 并附 `warning`。
- **删除**：从 profile 删除 insert 行与同 id 的 override 行（包括 config override）。
- **home 只读**：`~/.dsh/cordis.patch.yml` 的 insert/override 只参与读取与展示，标记 `level: 'home'` + `readOnlyReason: 'home'`；home 覆盖 profile 行时该 profile 行标记 `readOnlyReason: 'overridden-by-home'`。两类行都不允许编辑/启停/重启/删除，也不进入导出。路径区默认只显示当前 profile；仅当 home 层确实有 MCP 行或覆盖了 profile 行时，才显示 home 路径。
- **字段**：0.2.x：`serverName` / `transport` / url / command / args / env / headers / cwd / `toolCallTimeoutMs` / `failOnStartupError` / `maxInstructionBytes` / `reconnect.*`；0.3.x 追加 `startupTimeoutMs`、`closeTimeoutMs`（默认 5000，默认值不落盘）、`toolLoading`（`eager` 默认不落盘 / `on-demand`）与 **`catalogDescriptionMaxLength`**（可选整数，最小 4、最大 1,000,000，默认 160 不落盘；留空 / `''` / `null` 清除；`mcpm-list` 无值时给 `null`，`mcpm-export` 与 `mcp_manager_add` 同步；客户端表单放在高级区）。`expandTemplates`、`oauth` 及 `${credential:…}` 模板由 `mcpm-edit` 原样保留。
- **导出（D1 保留）**：`mcpm-export` 的 `rows` **包含** `env` / `headers` 原文、0.3.x 全部受管字段（含 `catalogDescriptionMaxLength`），以及原样带出的 `expandTemplates`、`oauth`；只导出当前 profile 的非只读行（home 行与 home 覆盖的 profile 行不导出）。导出物是**敏感备份**：可能含明文凭证、`${credential:…}` 凭证引用、OAuth 配置或令牌，文档与 UI 都应提示不要公开分享。
- **`args` 的输入语法**：`normalizeMcpConfig` 的 `asStringArray()` 保留两种输入。多行字符串 = 一行一个参数（每行 trim，去掉一个尾随逗号），空格不再拆分；单行字符串 = 仍按历史习惯用空白 / 逗号分隔，但支持 `'...'` 与 `"..."` 把含空格或逗号的片段合成一个参数，引号可以出现在词中间（`--cwd="F:/my dir"`），引号内 `\"` / `\'` / `\\` 转义对应引号或反斜杠，其余反斜杠原样保留（`"F:\my dir"` 可存活）；引号外的反斜杠为字面量；未闭合的引号延伸到行尾。数组输入仍逐项 `String()`。
- **`on-demand` 的展示现状（D4 保留，已知限制、不改代码）**：`toolLoading: on-demand` 的服务器在 DSH 0.3.x 里只在根注册表注册一个加载器工具 `mcp__<server>__load_tools`，目录里的工具按需才加载。管理器按根注册表的 `mcp__<server>__*` 名称计数，因此卡片上的工具数只反映这个加载器（通常 1），`mcpm-tools` 工具预览也只列出当前已注册的根工具、不会列出尚未加载的目录工具。切换到 `eager` 并保存后，工具才会全部出现在根注册表。这属于 DSH 的加载模型，不是连接失败或本插件缺陷。

> **为什么不做 home 写入**：DSH 的 patch 顺序是 `bundle → profile → home → 命令行覆盖`，home 优先级更高，而 `pluginManager` / `configEditor` 只写 profile。插件再写 home 会产生“管理了但被覆盖”的状态，且绕过官方生命周期。跨 profile 共享应使用一个只 insert MCP 行的 bundle，或导出/导入。

> YAML 文档级编辑的约定：所有写入先读完整文档，解析失败直接返回错误；不静默截断。`createNode` 前把顶层 sequence 设为 block style，避免生成 flow 风格。`configEditor` 报错不走这条回退路径（见“编辑”）。

### 4.4 Skills 数据面

- 状态文件：`<profileDir>/dsh-skill-manager.json`，`{ version: 1, disabledSkills: string[] }`。`readSkillState()`（取代旧的 `readDisabledNames()`）的语义：文件不存在（`FS_NOT_FOUND`）返回空列表；其它读取失败、非法 JSON、或形状不符（不是对象 / 数组、缺 `disabledSkills` 数组）都返回 `{ names: [], error }`，**不把“读不出来”当成“没有停用技能”**。出错时 `ensureRestored()` 不覆盖 `disabledNames`、不写回状态文件，原始字节保留供人工修复。`skill-list` 返回 `ok: false`、`error` / `warning` / `stateError` 同文本、`complete: false`，并仍附上它读到的技能行供查看；`skill-toggle` 在锁内复核状态，出错时返回 `{ ok: false, error: 'cannot update disabled skills: …' }` 且不写文件。正常路径下 `skill-list` 的 `complete` 是 global 与每个 agent `snapshot()` 的 `complete` 取与、并且无状态错误/读错误；部分快照失败时仍 `ok: true`，附 `warning` / `errors` / `complete: false`。
- **global provider**：`ctx.inject(['skills'], child => child.effect(() => child.skills.registerProvider(...)))`，rank 0。
- **每个 agent scope 的 provider**：`agent/created` 与 `agents.list()` 时调用 `agentCtx.inject(['skills'], child => child.effect(() => child.skills.registerProvider(...)))`；`scopeOf` 的符号是 `@deepseek-ai/dsh-scope` 的模块内 `Symbol('dsh.scope')`，不要 import 该包来比较（可能解析到第二份副本，符号不相等）。`scopeKeyOf(ctx)` 通过遍历原型链上的 `Symbol('dsh.scope')` 读取 scope。
- **列表聚合**：global `skills.snapshot({})` + 每个 agent view 的 `snapshot({ scope })` + 用户技能目录（`~/.dsh/skills`、`~/.agents/skills`）。按名字去重，优先非 override 定义。
- **来源分组**：按 DSH `source` 分为项目根（`project-*`）、运行时（`runtime`）、扩展根（`custom` = `customSkillDirs`）、用户根（`user-*`）、预置根（`bundled` = `bundledSkillDir`）、插件提供（其他 provider）。`source` 只表示扫描根类型，不代表作者或归属；判断归属要看 `path` + `provider`（例如 `agent-experience` 由 `dsh-agent-preset` 包提供，但挂载为 `custom` 根）。
- **停用**：写入状态 + override 定义，invalidate 所有 provider。禁用用户技能不需要改写 `SKILL.md`。
- **恢复**：`skills/change` 时 `ensureRestored()` 懒重放；provider 候选的 `rank: 0`、`invocation: { modelInvocable: false, userInvocable: false }`。

### 4.5 HTTP API

`POST /dsh-mcp-manager/api`，请求体 `{ op, args }`，响应 `{ ok, ... }`。

- 仅 POST。
- 必须带 `x-dsh-plugin: dsh-mcp-manager`。
- 带 `sec-fetch-site: cross-site` 的请求直接拒绝（403）。
- `Origin` 与 `webServer.getOrigin()` 比较；不可用时回退到 host 比较。
- **0.3.0+ 路由准入**：`webServer.register({ kind: 'exact', path, auth: 'anonymous', handler })`。0.3.0 给具名路由加了 `auth` 准入，缺省 `required`（需要已认证 live Peer）→ 不写 `auth` 时请求会被 Connection 的 `webserver/authorize` 返回 401。`anonymous` 跳过 Peer 认证但仍走 Connection 的 `isTrustedRequest`（Host 必须是回环 / 绑定 IP / trustedHost，带 Origin 时同 authority，拒绝 `sec-fetch-site: cross-site`）。0.2.x 的 `WebRoute` 无 `auth` 字段，多余字段被忽略。
- 可选 token：`config.token` 或 `DSH_MCP_MANAGER_TOKEN`；写操作集合见 `WRITE_OPS`。**0.3.0 适配不改 token 语义**：token 防的是非浏览器客户端 / 暴露端口后的写操作，`auth: 'anonymous'` 的 Host/Origin 栅栏防的是浏览器跨站与 DNS rebinding，二者互补。
- token 只保护写操作（D3 保留）：`WRITE_OPS = { mcpm-add, mcpm-edit, mcpm-remove, mcpm-set-enabled, mcpm-restart, mcpm-export, mcpm-import, skill-toggle }`；`plugin-version` / `mcpm-list` / `mcpm-tools` / `skill-list` 保持开放以便设置页渲染。其中 `mcpm-list` 会返回 `env` / `headers` 原文与 `expandTemplates` / `oauth`，`mcpm-tools` 返回工具名/描述/参数 schema，`skill-list` 返回技能清单。**端口暴露场景下这些读接口对任何能访问端口的人开放**，需在反向代理鉴权 / 防火墙 / VPN 等网络层再加防护，或不要暴露 DSH 端口。
- 1 MiB 请求体上限（按原始字节累计）。
- **请求体 UTF-8 解码**：`readBody()` 收集 `Buffer` 块（也接受 string / `Uint8Array`，非 Buffer 的字符串按 UTF-8 编码计入大小），累计字节数超过 `MAX_BODY` 即拒绝，结束后 `Buffer.concat(chunks).toString('utf8')` **一次性解码**，因此跨 chunk 边界切开的多字节字符（如中文）不会损坏。超限时返回 `{ ok: false, error: '请求体过大' }`；`req.on('error')` 由外层 catch 返回 `ok:false`。非法 JSON 请求体按空载荷处理（随后以 `unknown op` 返回失败），不执行任何操作。
- 所有文件写入经 `withWriteLock` 串行化（并发语义见 4.3）。

### 4.6 模型工具

`ctx.tools.register(defineTool({...}))`，注册 4 个：

- `mcp_manager_list`
- `mcp_manager_set_enabled`
- `mcp_manager_restart`
- `mcp_manager_add`

工具描述面向模型；参数 DSL 用 `defineTool` 的 `parameters` 形式。新增字段时同步更新 `mcp_manager_add` 的参数。

- **`mcp_manager_add` 参数（2026-12-22 起补齐）**：除 `serverName` / `transport` / `url` / `command` / `args` / `headers` / `env` / `cwd` / `toolCallTimeoutMs` / `startupTimeoutMs` / `closeTimeoutMs` / `toolLoading` / `failOnStartupError` / `maxInstructionBytes` 外，还接受 `catalogDescriptionMaxLength`（number）、扁平的 `reconnectEnabled` / `reconnectInitialDelayMs` / `reconnectMaxDelayMs` / `reconnectMaxAttempts`（number/boolean，`normalizeMcpConfig` 转成嵌套 `reconnect`）以及 `enabled`（boolean，可选，`false` 时新增为停用行）。`args` 的说明同步为“每行一个参数，或单行按空白/逗号分隔并可用引号分组”。模型工具的 HTTP 路径与 Web 设置页共用同一个 `mcpmAdd` / `normalizeMcpConfig`，因此字段校验、默认值省略、清空语义与并发锁完全一致。
- **`mcp_manager_set_enabled`**：结果带 `warning` 时把 warning 文本附在返回文本后面的括号里（`OK: <id> now enabled (…)`），不再丢失 `restart-required` / `overridden`。
- **`mcp_manager_list`**：读取补丁失败（`mcpm-list` 返回 `ok:false`）时工具抛错，把错误文本（含补丁解析错误）交给模型；工具表读取失败（`tool listing failed: …`）不使工具失败，而是在文本末尾的 `Notes:` 区提示，补丁解析 warning 在 `Warnings:` 区。`mcp_manager_restart` 保留 D2 语义（可重启停用行并重新启用），返回值有 `warning` 时同样附在文本里。

- **0.3.x**：`defineTool` 要求 `output: { schema, render }` 声明（本插件 4 个工具均已带）；`ToolsService` 不再有 `schemas()`，改用 `getAll()` / `get(name)` / `names()`。插件用 `listToolSchemas()` 统一读取：有 `getAll()` 用 `getAll()`，否则回退 0.2.x 的 `schemas()`。
- 0.3.x 的插件兼容性由 `evaluatePluginCompatibility()` 判定：有 `engines.dsh` 时只看它并用 `semver.satisfies(v, range, { includePrerelease: true })`；因此要覆盖 0.3 预发布，范围必须写成 `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0`（`<0.3.0` 在 includePrerelease 下不包含 `0.3.0-rc.4`）。

## 五、浏览器半

- module id = 包名；`exports.inject = ['slots','locale','timer']`；`exports.apply(ctx)`。
- `ctx.locale.register('dsh.mcpManager', { zh, en })`；组件通过槽位 `locale: NS` 获得 `t`。
- 两个 `settings.section` 注册，`label: () => t('mcpNav')` / `t('skillNav')`。
- 样式只用 `--dsw-alias-*` token（带 fallback）；不要 import `@deepseek-ai/dsh-client-ui-primitives`（官方 practices 明确禁止普通 JS 插件加载 Harness Client 包）。
- 对话框：`role="dialog"`、`aria-modal`、Escape、遮罩关闭、初始焦点与关闭后焦点还原。
- **错误提示可见性**（2026-12-22 起）：新增/编辑对话框的错误（保存失败、本地数字校验失败）显示在**对话框内部**的提示条（页面级提示会被模态遮罩盖住）；工具预览错误同样显示在预览对话框内。错误提示不会自动消失，只能手动关闭（`Dismiss` 按钮，带 `aria-label`）或被新提示 / 下一次编辑替换；成功/信息提示仍会自动清除。取消/关闭对话框会清掉过期的对话框错误。导入/导出/复制等页面级动作的错误（`actionError`）显示在页面备份折叠区上方，折叠该区也不会遮住它，直到用户关闭或下一次备份动作替换。对话框内部有焦点循环（Tab / Shift+Tab）。客户端对数字字段做本地整数校验（非法值在提交前拦截并提示），空值按“恢复默认 / 清除覆盖”发 `''`。
- 开关：`role="switch"` + `aria-checked`。
- 与宿主通信一律 `fetch('/dsh-mcp-manager/api')`，带 `x-dsh-plugin` 头；token 从 localStorage 读取。
- `tests/client.test.mjs` 共 16 例（4 条原有静态检查 / 冒烟 + **12 条新增交互用例**）：先用 `vm` 加载 bundle，验证 module id / inject / locale 字典 / 两个槽位，以及 ReactDOMServer（`renderToStaticMarkup`）静态渲染两页；再用内嵌的最小 DOM shim 通过真实 `react-dom/client`（`createRoot`）挂载组件，驱动加/改表单、对话框与提示条，断言提交载荷（`toolLoading` 回切、清空数值发 `''`、`reconnect.enabled:true`）、错误提示在对话框内可见且持久、`catalogDescriptionMaxLength` 表单字段；不引入 jsdom 等新依赖。

## 六、双挂载 guard（cordis.patch.yml）

```yaml
- insert:
    - id: dsh-mcp-manager
      name: '@xxxyz/dsh-mcp-manager'
      disabled: !!js "[...ctx.loader.entries()].some((e) => e.options.id !== 'dsh-mcp-manager' && (e.options.name === 'dsh-mcp-manager' || e.options.name === '@xxxyz/dsh-mcp-manager') && !e.disabled)"
```

- 用途：已有启用的旧挂载（旧 `mcp-manager` 行或聚合包）时本行退让，避免 `/dsh-mcp-manager/api` 重复路由导致整棵插件树启动失败。
- **短路顺序是硬约束**：`!e.disabled` 必须最后。`Entry.disabled` 是无缓存 getter，若先读自身会重入表达式 → `Maximum call stack size exceeded`。
- `tests/guard.test.mjs` 用会抛错的 `disabled` getter 锁死顺序；改 `cordis.patch.yml` 必须跑测试。

## 七、本地安装 / 调试

本机使用 `plugin_manager` 安装工作区目录（link 模式）：

```text
plugin_manager action=install_bundle target=F:\path\to\dsh-mcp-manager
```

或 CLI：

```text
npm run build
dsh plugin --profile desktop add F:\path\to\dsh-mcp-manager
```

- `install_bundle` 返回 `application`：`applied` 表示已激活；`restart-required` / `overridden` / `failed` 需要分别处理。
- 验证入口：`cordis_inspect_query` Host `Config.listConfigs` 查 `@xxxyz/dsh-mcp-manager`；Client `Slots.listSubTree` 查 `settings.section` 的 `mcp-manager` / `skill-manager`。
- 验证 API：`POST http://127.0.0.1:<port>/dsh-mcp-manager/api`，Header `x-dsh-plugin: dsh-mcp-manager`，Body `{"op":"mcpm-list","args":{}}`。排障时先看 `ok` 与 `complete`：补丁解析失败会是 `ok:false` + `complete:false`（`rows` 仍带已读到的部分），`skill-list` 在状态文件损坏时会是 `ok:false` + `stateError`。
- 验证读写行为时注意：重启停用行会重新启用它（D2）；token 只校验写操作，读接口故意保持开放（D3）；`toolLoading: on-demand` 的行只显示根注册表的 `load_tools` 加载器（D4）。
- Host 半改动后，HMR 可能不会重载已加载的模块；用 `plugin_manager set_plugin` 关/开一次，或重启 DSH。
- Client 半改动需要硬刷新浏览器；`pnpm run dev:web` 不是本插件的一部分。

## 八、发布流程

```bash
npm test
npm version <新版本号>
git push origin main --tags
npm publish --registry=https://registry.npmjs.org
```

发布前检查（2026-12-22 更新）：

- **版本号**：`3.1.1`（`package.json` 与 `package-lock.json` 根版本一致；`3.1.0` 是不含本批次修复的旧制品）。2026-12-22 的修复批次随 `3.1.1` 发布（`npm version patch` 同步更新 `package.json` 与 lockfile 根版本）；之后的发版继续走上面的 `npm version` 流程。`3.1.1` 的变更内容见 README 与 `docs/plans/2026-10-20-dsh-0.2.1-modernization.md` 的「2026-12-22 审计缺陷修复批次」。
- **lockfile 来源**：`package-lock.json` 的 34 个依赖 `resolved` 必须全部是 `https://registry.npmjs.org/...`（`npm publish` 不受影响，但 CI 的 `npm ci` 需要可访问这些地址；国内镜像用户可自行配置 registry，lockfile 不应固化镜像地址）。刷新方式见“三、构建与测试”。
- **CI**：`.github/workflows/ci.yml` 在每次 push 与 PR 上运行 `npm ci --legacy-peer-deps --ignore-scripts`、`npm test`、`npm run lint`。发布前本地至少跑过同样三条命令。
- **截图**：仓库当前**不随包附带任何截图**（README 只有徽章图片，`package.json` 的 `files` 不含 `show.png` 或 `docs/`）。不要凭想象补一张假图；要加截图必须来自真实运行的 DSH 设置页（见“九、维护注意”）。
- **GitHub 跟踪项**：发版说明与 issue 关闭属于维护者操作，不在自动修复批次里执行；建议的评论/关闭动作由队长在汇报中给出。

发布后：

- 本机 profile 若用 link/tarball，改回 registry 版本再 `pnpm install`。
- `pnpm 11 minimumReleaseAge` 可能让 `@latest` 静默回退到旧版本；把新版本加入 `~/.dsh/profiles/<profile>/pnpm-workspace.yaml` 的 `minimumReleaseAgeExclude`（带版本号的 OR 范围）。
- pnpm packument 缓存可能保留旧 dist-tags；删除 `%LOCALAPPDATA%\pnpm-cache\...\@xxxyz\dsh-mcp-manager.jsonl` 再试。
- 版本要求：`engines.dsh = ">=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-rc.1 <0.4.0-0"`；不要把 `engines.dsh` 去掉后只留 `peerDependencies` 的旧范围，否则 DSH 0.2.1 会判定不兼容。该范围已覆盖并实测 `0.2.1-rc.2`、`0.2.1-rc.5`、`0.2.2-rc.5`、`0.3.0-rc.4`；README 的 DSH 徽章与常见问题必须与这个范围一致（0.2.x 从 0.2.1-rc.2 起，0.3.x 从 0.3.0-rc.1 起）。
- 开发依赖：DSH `0.3.0-rc.4` + cordis `4.2.1` + React/ReactDOM `19.3.1`；安装用 `npm install --legacy-peer-deps`。0.3.x 的 `dsh-*` 包 peer 依赖较多，缺 `dsh-error` 等会直接导致测试加载失败——按报错把对应 `@deepseek-ai/dsh-*` 加进 devDependencies。
- 0.3.x 客户端共享模块表提供的是 React 19.3（`ui-react` 行）；普通 `require('react')` 照旧可用，但 devDependencies 要对齐，别用已移除的 `ReactDOM.render` / `findDOMNode` / defaultProps 等。

## 九、维护注意

- **Windows PowerShell 写文件会带 BOM**：改 JSON 用 Node（`fs.writeFileSync`）或编辑器保存为 UTF-8 无 BOM。
- **不要手写 `ctx.config`**：entry 配置是 Cordis 调 `apply(ctx, config)` 的第二参数；`ctx.config` 未 inject 会抛错。
- **scope 符号不要跨包比较**：`@deepseek-ai/dsh-scope` 的 `Symbol('dsh.scope')` 是模块内符号；插件里用 `scopeKeyOf()` 读 context 自身。
- **样式 token**：只用 `--dsw-alias-*`；新增颜色先查 `cordis_inspect_query` Client `Theme.listTokens`。
- **文档约定**：`README.md` 中文主文档、`README_EN.md` 英文，两者功能一览与常见问题保持同步（中文 FAQ 增删条目时英文 FAQ 同步增删）。**截图现状**：仓库目前不附带任何非徽章截图，`show.png` 不存在，`package.json` 的 `files` 也不含截图；旧版 README 的截图已全部移除。只有当从真实安装的 DSH 界面截到图后才可以把截图加回 README 与 `files`，不得合成、伪造或复用旧版本截图；在那之前文档保持“无截图”的现状。
- **本批次变更边界（2026-12-22）**：保持 D1（导出保留 `expandTemplates` / `oauth`）、D2（重启 = 禁用 + 启用，可重新启用停用行）、D3（token 只保写，读接口开放且 `mcpm-list` 暴露 `env`/`headers`）、D4（`on-demand` 只显示根注册表的加载器工具）不变；其余缺陷修复明细见 `docs/plans/2026-10-20-dsh-0.2.1-modernization.md` 的 2026-12-22 小节。
