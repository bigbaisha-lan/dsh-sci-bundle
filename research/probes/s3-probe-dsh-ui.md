# 探针 s3-probe-dsh-ui：活 DSH 契约（0.3.0-rc.2）与 UI 形态

- 日期：2026-12-15
- 手段：`cordis_inspect`（`Runtime.getVersion`、client `Slots.listSubTree`、host `Service.listService`）；文件读取 `dsh-doc` 技能参考（活安装 `app.asar`）
- 运行版本：`Runtime.getVersion` → **0.3.0-rc.2**

## 1) `tool.call.toolview`（client slot）

`Slots.listSubTree({root:"tool.call.toolview"})` 返回：

- `name: "tool.call.toolview"`，`kind: "keyed"`，`scope: "session"`
- `purpose`: **"Key by wire name, including custom tools; a typo never renders."**
- `registration`: `[{name:"key", type:"string", required:true, description:"Your cell key: the entry renders where the owner dispatches this exact key."}]`
- `replaceRisk: "shadows-shipped-ui"`
- `keyDomain`: `open: any string the owner dispatches (no compile-time key set)`；**已占用**里含 `rd_library_status`、`rd_ledger_status`（registrant `"Nv"`，priority 0，active true）——即 v1 的 client 已注册成功、仍在渲染。
- `ownerProps`：`ToolCallCommonProps`（`callId`, `toolName`, `cwd?`, `home?`, `openFile`, `loadImage`, `inspect?`, `useDisclosure`）+ `ToolCallPhaseProps`（`phase: 'preparing'|'start'|'result'`，`block: PreparingToolCall|StartedToolCall|ToolResultNode`）；另有 `standardProps` 含 `useRemoteAccess`、`useProjection`、`useSession`、`useTheme` 等。
- 声明位置：`declaredBy: "an entry in \"conversation.chat.node\" (Nv)"`。

**结论**：v1 走 `tool.call.toolview` 是对的（V1 文档"plugins.tab 没有业务数据通道"的判断在新版仍成立，见下）。v1 的 view 注册 `rd_library_status` / `rd_ledger_status` 两个 key，与 Host 工具名严格一致——这点仍成立。

**未验证**：`ToolResultNode` 里"结构化 output"的确切字段名。`block.result` 存在（v1 `client/index.js` 用 `block?.result?.content` 等候选路径兜底），但本轮未读宿主渲染源码去确认结构化 JSON 的路径。→ v2 若要"读 structuredContent"，**先查源码再写**（VERIFICATION 教训 1）。

## 2) `plugins.tab`（client slot）

- `kind: "list"`，`scope: "root"`，`purpose`: **"Tabs after the page's own Installed tab, such as Discover: `label` names the tab and `order` places it."**
- ownerProps 仍是 `install(target)` / `update(target)` / `openPackage(packageName)`（+ 被截断的 tab 自身 page 字段）——**没有台账数据通道**。
- 当前 occupant 只有 `dsh-market`（order -1）。
**结论**：v1 不选 `plugins.tab` 的做法仍正确；v2 不要回去。

其他观察到的可用槽位（未逐一验证 ownerProps）：`conversation.composer.dock`（list，session）、`conversation.input.dock`（list）、`conversation.chat.node`（keyed）、`shell.overlay`（list，root）、`tool.view.cordis`（keyed，key 只允许 `self`，用于 `cordis_run` 的交互区）。若 v2 需要"常驻面板"，这些是候选，但成本高于 toolview。

## 3) Host 服务（与"人签字"相关）

`Service.listService`（host）可见：`commands`、`actionCards`、`storage`/`storageDomain`、`sessionProjections`、`tools` 等。

- **`commands`**：`register(definition: CommandDefinition)`；`CommandDefinition{name, description, input?, handler(invocation)}`；`@Remote list/execute`，`execute(agent, line, submittedAttachments, signal)` 由 UI 调用；`command/run` 与 `command/done` 记入 Session log。→ 可作为"人类签字/裁定"的入口（`/sign <claimId>`、`/rule <gapId> accept|reject`）。
- **`actionCards`**：`register(kind)`、`record(agent, decision)`、`@Remote act(agent, cardId, verb, payload)`；`ActionCardKind{action, details, verbs, act(...)}`。→ 可做批量 pending 的卡片式确认。
- **`storage` / `storageDomain`**：提供 KV 式 `Domain/Table`（`defineDomain` + zod schema），有 `layout: 'single'|'per-record'`。**说明 DSH 有插件自有存储服务**；但若 v2 坚持"用户资产明文在 `kb/`"，这个不必用；若是"面板状态/缓存"可用。**未验证其落盘位置与可移植性**。
- `dsh-doc` 的 `user-actions.md`（活文档）：操作应在 Host service 实现一次，UI 经 `ctx.remote.commands.execute()` 之类的 Client-callable 入口调用，agent tool 同名同参调用；**"An action that grants or confirms authority ... stays user-only."** → 与"只有人能签"一致，也是 v2 实现签字 command 的规范依据。
- `practices.md`（活文档）："Do not `require('@deepseek-ai/dsh-client-ui-primitives')` …"；"Style with the theme tokens（`--dsw-alias-*`）… literal colors are for artwork only"；"Render plugin pages as React components in a slot. Do not serve an HTML page from the Host and embed it in an iframe"；"When the Client needs a value derived from a session, declare `wire.view` on the Host projection"（Client 不自己 fold session events）。

## 4) 对 v2 UI 的结论

1. **主形态：`tool.call.toolview`**（成本最低、符合"会话日志是唯一事实来源"、v1 已验证注册成功）。key 用 Host 工具名。
2. **数据来源改结构化**：让工具 `output` 带 JSON schema，toolview 读结构化结果而不是正则解析中文文本（v1 `client/index.js::parseStatus` 的脆弱性）。
3. **签字/裁定：`commands`（或 `actionCards`）**，不放 toolview 里（toolview 的 `useRemoteAccess` 虽存在，但"授予 authority 的动作 user-only"的规范 + 一致性要求更适合 command）。
4. **别用 `plugins.tab`**；如要做常驻仪表盘，再评估 `conversation.composer.dock`（本轮未查 ownerProps）。
5. **不要 iframe 托管 Host 页面**；用 slot 里的 React 组件 + 主题 token（v1 已这样）。
