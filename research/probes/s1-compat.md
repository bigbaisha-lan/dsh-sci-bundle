# 探针 S1-A：运行版本、旧插件 engines 声明与内核兼容性检查

- 日期：2026-12-15（Asia/Shanghai）
- 目的：回答三个问题——当前运行 DSH 是什么版本？旧 bundle `package.json` 里 `dsh.engines.dsh = ">=0.2.1-rc.2 <0.3.0-0"` 是否覆盖该版本？内核到底读哪个字段、是否因此拒绝加载？
- 结论先行：
  1. 运行版本是 **0.3.0-rc.2**（`cordis_inspect` Host `Runtime.getVersion`，实测）。
  2. 旧声明 **不覆盖** 0.3.0-rc.2：`semver.satisfies('0.3.0-rc.2', '>=0.2.1-rc.2 <0.3.0-0', {includePrerelease:true}) === false`；对比 `>=0.2.1-rc.2 <0.4.0-0` 为 true（实测）。
  3. 该声明写在 **`dsh.engines.dsh`（嵌套）**，而当前内核 `evaluatePluginCompatibility()` **只读顶层 `engines.dsh`**，没有顶层字段时改查 DSH 的 peerDependencies；嵌套 `dsh.engines` 在内核包里找不到读取点（源码 + 全量 grep 0 命中）。因此当前 0.3.0-rc.2 **不因此拒绝加载**；实测插件行 enabled/active、35 个 `rd_*` 工具可见、`Config.listConfigs` 有行、`list_bundles` 显示 installed/enabled true（但 `list_plugins` 第 1 页 25/247 未包含它，未翻页核对 fiberPhase）。
  4. 但这是"声明无效"而不是"声明正确"：该字段不产生保护，未来若把官方推荐的 `engines.dsh` 放到顶层，旧范围会**立刻变成不兼容并拒绝加载**。重启时应改为以运行版本为下界的顶层 `engines.dsh`（官方 `dsh-version.md`：`^0.3.0-rc.2` 或显式范围）。
- 可重复性：高。读 asar 用 `ELECTRON_RUN_AS_NODE=1 "$env:DSH_NODE_EXECUTABLE" -e` 脚本（`$env:DSH_NODE_EXECUTABLE = D:\lan\DeepSeek Harness\DeepSeek Harness.exe`，`$env:DSH_INSTALL_DIR = …\app.asar\dsh`）；运行时版本用 `cordis_inspect`。脚本已存 `research/probes/s1-yt/compat-probe.mjs`，可 `node` 重跑；semver 用安装内 `@deepseek-ai/dsh-app-boot` 可解析到的 7.8.6。

## 1. 运行版本（实测：活系统）

- 工具：`cordis_inspect`，`platform=host, provider=Runtime, method=getVersion, input={}`。
- 输出：`{"version": "0.3.0-rc.2"}`。
- 旁证（源码/文件）：`app.asar/dsh/node_modules/@deepseek-ai/` 下 `dsh-desktop-runtime`(读到的 package.json name 为 `@deepseek-ai/dsh-desktop-runtime`)、`dsh-agent-preset`、`dsh-plugin-manager`、`dsh-tools`、`dsh-web-app`、`dsh-app-boot` 等均为 **0.3.0-rc.2**。注意：`D:\lan\DeepSeek Harness\resources\app.asar\dsh\package.json` 用普通 PowerShell `Get-Content` **读不到**（asar 虚拟路径，报"找不到路径"）；`read` 工具与 Electron-as-Node 的 `fs` 可读。这里记录该限制。
- 证据等级：实测（Runtime.getVersion）+ 源码/文件（app.asar 内 package.json）。

## 2. `engines.dsh` 的计算（实测）

用安装可解析的 `semver@7.8.6`，`includePrerelease: true`（与源码一致）：

| 声明范围 | 对 0.3.0-rc.2 的结果 |
|---|---|
| `>=0.2.1-rc.2 <0.3.0-0`（旧插件嵌套声明） | **false** |
| `>=0.2.0-rc.2`（dsh-academic 的旧嵌套声明） | true |
| `>=0.2.1-rc.2 <0.4.0-0`（dsh-free-search） | true |
| `>=0.1.7-rc.1 <0.4.0-0`（workbuddy） | true |
| `^0.3.0-rc.2` | true |
| `^0.2.1-rc.2` | false |

## 3. 内核怎么读（源码）

文件：`app.asar/dsh/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js`

- `function unmetRequirements(fields, runtimeVersion)`：
  - 取 `fields.engines`（顶层；缺省 `{}`）。若 `own(engines,'dsh')` 存在：`range` 必须是字符串，返回 `satisfies(runtimeVersion, range) ? {} : {"engines.dsh": range}`；`satisfies` = `range.trim() !== '' && semver.satisfies(runtimeVersion, range, { includePrerelease: true })`。
  - 否则看 `fields.peerDependencies`，对 `name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')` 的项逐个 `satisfies`；`workspace:^/~/*` 视为当前 runtime。
  - 顶层 `engines.dsh` 一旦存在就**独自决定**，peerDependencies 被忽略（`dsh-version.md` 同述）。
- `function evaluatePluginCompatibility(manifest, exemptions = {}, runtimeVersion = getDshRuntimeVersion())`：返回 `{name, version, runtimeVersion, requirements, exempted}`；全部满足返回 `undefined`。
- 失败时 `ManagementFailure('incompatible-version', [incompatiblePlugin(issue)])`（plugin-manager）；profile 加载处见 `dsh-app-boot` 约 L3054-3055（`evaluatePluginCompatibility(bundleManifest, exemptions)` 不通过则 throw `pluginCompatibilityWarning`）与约 L3566（兼容性预检拒绝行并给出告警）。豁免要求**精确** `name@version` + **精确** runtime 版本（`compatibility.json`），不可用范围。
- **嵌套 `dsh.engines` 无读取点**：对 `app.asar/dsh/node_modules/@deepseek-ai` 下 1480 个 `.js/.mjs`（<8 MiB，跳过 `.d.ts` 与嵌套 node_modules）扫描 `dsh?.engines`、`dsh.engines`、`manifest?.dsh?.engines`、`engines?.dsh`，**0 命中**；`dsh-plugin-market` 只计算市场索引里每个版本的 `engines.dsh`（市场条目格式，`dsh-plugin-market-index` 解析 `engines` 字段）；`dsh-host-plugin-inventory` 无 compatibility/engines 读取。即：当前内核不把 `dsh.engines.dsh` 当声明。

## 4. 已装插件声明盘点（实测，只读 package.json，未读任何密钥值）

脚本输出存 `compat-probe.json`。要点：

| 插件 | 版本 | 顶层 engines.dsh | 嵌套 dsh.engines.dsh | 内核检查路径 | 结果 |
|---|---|---|---|---|---|
| `@research-desk/bundle` | 0.1.0 | 无 | `>=0.2.1-rc.2 <0.3.0-0` | peerDependencies（无 dsh-* peer，仅 schemastery）→ 无未满足 | 通过（但嵌套声明实质无效） |
| `@copylee/dsh-academic` | 0.5.4 | 无 | `>=0.2.0-rc.2` | peers 只有 cordis/schemastery/react | 通过（嵌套声明同样不被内核读取） |
| `dsh-free-search` | 1.2.2 | `>=0.2.1-rc.2 <0.4.0-0` | 同值 | engines.dsh | 通过 |
| `dshmarket` | 1.88.2 | 无 | 无 | peers 含 `@deepseek-ai/dsh-settings` 范围（多段 `^0.1.0-rc.7 || … || ^0.3.0-alpha.1`） | 通过 |
| `dsh-connect-workbuddy` | 5.40.0 | `>=0.1.7-rc.1 <0.4.0-0` | 无 | engines.dsh | 通过 |

同页的 `plugin_manager list_bundles` 里另有一条真实失败记录可用于校准：`@deepseek-ai/dsh-subagent-codex` 版本 0.2.2-rc.5，peerDependencies 锁 0.2.2-rc.5 的 `dsh-llm/dsh-session/dsh-subagent/dsh-subprocess/dsh-timeout`，在 0.3.0-rc.2 上返回 `error.code = "incompatible-version"`、`runtimeVersion = "0.3.0-rc.2"`、`requirements` 五个包都未满足。**结论：真正起作用的是顶层 `engines.dsh` 或 DSH 系 peerDependencies**，不是嵌套 `dsh.engines`。

## 5. 活系统状态（实测）

- `cordis_inspect` Host `Config.listConfigs`（`name=@research-desk/bundle`）→ `entries: [{id:"include:research-desk", patchId:"research-desk", name:"@research-desk/bundle", status:"schema"}]`。
- `cordis_inspect` Host `Tool.listTools` → 105 个工具，其中 35 个 `rd_*`（完整名单见 `research/notes/s1-plugin-design.md` §3 工具成本）。
- `plugin_manager list_bundles`（只读）→ `@research-desk/bundle`（0.1.0，source `link:C:\Users\Administrator\Desktop\插件开发`）`enabled:true, installed:true`，rows `research-desk`；`@copylee/dsh-academic` 0.5.4 同样 enabled/installed。`list_plugins` 返回 total=247，第 1 页 25 条未含 research-desk（未翻页核对 fiberPhase；截图与 BUNDLE 记录见 lead 侧，本探针未验证 UI）。
- 备注：profile 的 `package.json` 把 `@research-desk/bundle` 记为 `"link:C:/Users/Administrator/Desktop/插件开发"`；Desktop 的 `profiles/desktop` 是保留 profile，由桌面应用管理（quoted from `docs/architecture.md`，GitHub 源码），plugin_manager 说明 local path install 会读到 `dsh.bundle.patch`。
- 没有 `compatibility.json` 豁免文件（`C:\Users\Administrator\.dsh\profiles\desktop\compatibility.json` 不存在）。

## 6. 对我们的含义

- 旧包当前可用是**因为内核没有读那个字段**，不是因为声明对。不要把它当作兼容性证据。
- 重启后应：顶层 `"engines": { "dsh": "^0.3.0-rc.2" }`（官方 `dsh-version.md`：以运行版本为下界、原样复制预发布后缀；`^0.3.0-rc.2` 接受 0.3.0、0.3.x 而不接受 0.4.0）；若还要兼容 0.2 系列，需明确显式范围并实测，而非照抄旧字符串。
- 官方 `host-plugin.md` 仍提到 `engines.dsh`（顶层），而当前社区样例中 `dsh-free-search`/`workbuddy` 正确放顶层；旧 bundle 与 `dsh-academic` 放在 `dsh.engines` 属无效写法（二手教程里的写法风险，见 `lgiang517` 指南版本 0.1.0-rc.6）。
- 版本豁免机制对用户有风险提示（`incompatible-version` 需显式 `--accept-risk` exact 版本）；新插件不应依赖豁免。

## 7. 未能验证 / 限制

- 未翻页查看 `plugin_manager list_plugins` 中 `include:research-desk` 的 fiberPhase（`list_bundles` 的 enabled/installed 与 Tool/Config 注册已足以证明 active；如需逐项，可查询 total=247 后续 offset）。
- 未核对桌面 UI 中的渲染；本探针只读 Host/文件。
- `dsh-academic` 的嵌套 `dsh.engines` 是否在更早 0.2.x 内核中被读过，未验证（本机只有 0.3.0-rc.2，无旧版安装）。
- 市场条目 `engines.dsh` 的解析只读了源码定义，未拉取真实索引验证。
