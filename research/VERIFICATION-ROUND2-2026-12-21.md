# 验证清单与执行结果（2026-12-21，第二轮）

> 对应你的要求："5 其他验证可以列出详细做法后执行验证；6 zotero 可以接入。"
> 原则：可自动执行的已实际执行并给出输出；必须你本人操作/授权的项目给出一步不省的步骤，不把没执行的写成通过。

## 1. rc.4 上真实的 `/sign`、`/rule` 人工命令

**状态：离线 handler/contract 测试已通过；真实 GUI 斜杠命令尚未由我执行（需要人工输入；本轮尝试查看 DSH 窗口时 Computer Use 授权超时，不能代你输入）。**

### 为什么不能由工具代跑
`/sign`、`/rule` 是**只有人能触发的命令**（`commands.register` 的 handler 检查 `exec.agent`/人类权限）。工具或脚本直接调用等于绕过 authority 设计，因此只能你在对话窗口输入；自动化测试只验证 handler 行为（`test/host-contract.test.mjs` 已通过：非人类被拒、人类调用写台账并记 `sign`/`rule` 事件、`rd_status` 等）。

### 你可以怎么做（不新建/不删除台账记录）
当前真实台账只读摘要：主张 `clm_01m9wh7y70_rakvz2` 已是 verified（human，证据 2 段）；缺口 `gap_01m9wh802g_dhkbs9` 已是 rejected（human）。

在 DSH 对话里分别输入以下两行（每行作为一条消息发送；`rc.4` 是备注文字）：

```text
/sign clm_01m9wh7y70_rakvz2 verified rc.4 复核：保持 verified
/rule gap_01m9wh802g_dhkbs9 reject rc.4 复核：保持 rejected
```

预期：
- 两条命令返回成功/已记录提示；`kb/events.jsonl` 新增一条 `sign`（by=human, via=command）与一条 `rule`（by=human, via=command）；
- 主张/缺口的结论不变（仍 verified / rejected），只是追加了 human 复核时间/备注；
- `rd_status` 计数应不变（来源 1 / 段落 2 / 主张 1 / 缺口 1；可开写）。

（若你不想改动现有记录，告诉我，我可以先在临时 kb 建测试主张/缺口再给命令；不要直接把测试写入真实 kb。）

## 2. CDP 登录页只读检索

**状态：未执行；当前 9222 无监听，`rd_capability` 报 `cdp: unsupported`（`cdpAllowHosts` 未配置）。**

### 详细做法（需你启动浏览器并登录；我不接触密码/Cookie）
依据 `research-desk/docs/CDP-GUIDE.md`：

1. 用独立 profile 启动 Edge（不要复用你日常 profile；`_edge_profile/` 已 gitignore）：
   ```powershell
   $edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
   Start-Process $edge -ArgumentList @(
     "--remote-debugging-port=9222",
     "--user-data-dir=C:\Users\Administrator\Desktop\插件开发\_edge_profile",
     "https://www.bilibili.com/"
   )
   ```
2. 在打开的 Edge 中**由你本人**登录目标站点（B 站 / YouTube / X 等），打开要到只读文本的页面并留在标签页。
3. 告诉我：目标 URL、要读的范围、允许的 host（例如 `www.bilibili.com`）；我在插件配置里加入 `cdpPort: 9222`、`cdpAllowHosts: ['www.bilibili.com', ...]`（需要修改 profile 配置或让插件热重载）。
4. 我调用 `rd_retrieve(mode=url, scope=user-session)`（具体参数见 `rd_retrieve` schema/`rd_capability`）读取该页面**可见文本**；如果未登录/未授权页，则按实际返回 `login-required`/`blocked`，不绕过验证码、付费墙。
5. 结束：关闭你启动的 Edge；`_edge_profile/` 可删（含登录态，不要提交）。

### 边界
只允许 `cdpAllowHosts` 中逐字列出的 host；只读可见文本，不点按钮、不导航、不读 Cookie/密码。验证目标是"能否读到登录后才可见的字幕/章节文本"，不是绕过登录墙。当前无法替你在没有登录态时执行。

## 3. 真实 HTTP 的 429 / 503 重试（已执行，通过）

**做法**：启动本机真实 HTTP 服务器（Node `http.createServer`，监听 `127.0.0.1` 随机端口），由 `fetchTextWithRetry` 发真实 TCP/HTTP 请求；服务器按脚本依次返回 429+`Retry-After: 0`、503、`daily budget exceeded` 429。测试参数：`retryBaseMs=10`、`retryMaxDelayMs=50`、`timeoutMs=2000`。

**实际结果（2026-12-21）**：
- 429 → 200：`status=ok, httpStatus=200, attempts=2, requests=2, body="OK"`；
- 503 → 200：`status=ok, httpStatus=200, attempts=2, requests=2, body="OK"`；
- `daily budget exceeded` 429：`status=rate_limited, reason=daily_budget, attempts=1, requests=1`（不重试）。

**说明**：这是真实 loopback HTTP 故障注入（不是 mock fetch），验证了真实套接字请求、429/503 重试与 daily_budget 不重试；**不是**公网服务主动返回 429 的实机测试。单元测试 `test/http-retry.test.mjs` 另覆盖 Retry-After 封顶等。

## 4. 真实 GitHub token 认证

**状态：未执行真实 token 认证（本机无凭据）；匿名 GitHub 路径已实测通过。**

### 当前事实
- 环境变量 `GITHUB_TOKEN` / `GH_TOKEN`：均不存在；`_keys.local.env` 变量名只有 WOS/SPRINGER_OA/SPRINGER/ELSEVIER/OPENALEX（无 GitHub token）；`gh` CLI 未安装。
- 匿名实时调用：`rd_retrieve(mode='url', url='https://github.com/m-bain/whisperX')` → `状态：ok`，类型 repo，来源强度 `official-api`，stars 27012，license BSD-2-Clause（实际通过宿主/适配器匿名 GitHub REST 读取成功）。

### 详细做法（需你在本机设置 token；不要把 token 发到聊天/文档）
1. 在 GitHub 创建一个 fine-grained token（只给公开仓库只读权限即可；不要勾选写权限）。
2. 在**启动 DSH 的环境**里设置 `GITHUB_TOKEN`（用户级环境变量，或写进 `_keys.local.env`，该文件已 gitignore；`resolveKey` 也会查 `GH_TOKEN` 与 credentials）。
3. 重启/重载 DSH 后调用 `rd_retrieve(mode='url', url='https://github.com/<owner>/<repo>')`；或调用本机小脚本只读验证（输出不含 token）：
   ```powershell
   node -e "fetch('https://api.github.com/rate_limit',{headers:{authorization:'Bearer '+process.env.GITHUB_TOKEN}}).then(r=>r.json()).then(j=>console.log(j.resources?.core))"
   ```
   匿名 core 限额 60/h；带有效 token 通常 5000/h（以 GitHub 返回为准）。
4. 预期插件侧：`rd_retrieve` 仍返回 ok，且不再出现匿名限流；由于插件输出不含 headers，用上面的 `/rate_limit` 或 `node` 脚本确认认证生效（不要打印 token 本身）。

### 未做原因
无 token 可测；不能伪造认证成功。本轮已测通匿名路径与 token 解析 wiring（`test/retrieve-token.test.mjs` mock 验证 Bearer 头与结果不泄漏）。

## 5. Zotero 批注接入（已实现并实测通过）

**实现**：
- `src/adapters/zotero.js`：本地 API 增加读取 `/items?itemType=annotation&limit=100` 与 attachments 映射；将 annotation 的 `parentItem`（通常为 PDF attachment）解析到顶层书目 `parentKey`，归一化为 `{key,parentKey,attachmentKey,type,text,comment,pageLabel,position}`；每个顶层 item 带 `annotations: []`、返回 `annotationsTotal`。
- `src/adapters/zotero-db.js`：DB 副本只读查询 `itemAnnotations`（排除 deleted），同样经 attachment → 顶层书目解析；日期/标签已有 parity 修复保持不变。
- `src/host/index.js`：`rd_library_find(source='zotero')` 的 render 在每个命中条目下显示"批注 N 条（只读）"及最多 3 条摘要（类型/页码/文本/评论），不自动入账。
- README 已更新 Zotero 说明（只读、API/DB 副本同构；仅 `highlight` 类型映射 live-verified，其他数字类型显示 `type-<n>`）。

**验证（2026-12-21，Zotero 10.0.11 运行态）**：
- API 路径：3 条顶层书目、1 个集合、`annotationsTotal=1`（1 条挂在顶层书目下；1 个条目有 1 条批注）；
- 强制 DB 副本路径（不可达 baseUrl）：相同 3 条/1 集合/`annotationsTotal=1`；
- 归一化对比：API 与 DB 副本 annotation **完全一致**（`key/parentKey/attachmentKey/type=highlight/textLen=43/commentLen=0/pageLabel/positionKeys=[pageIndex,rects]`）；
- live `rd_library_find(source='zotero', query='attention', limit=2)` 返回该条目并在输出中显示 `批注 1 条（只读）` 及高亮摘要；其余条目无批注；
- 单测：`test/zotero-db.test.mjs` 扩展 fixture 支持 comment 列，并断言 attachment→top-level 映射与 API 注解映射；4 项通过。

**边界**：只读；不自动写入 `kb/`；批注正文/评论不截断（render 仅展示前 3 条/120 字摘要，工具返回保留完整字段）；DB 中超过 100 条批注/附件时 API 侧只取前 100（后续如需分页可扩展）。**DB 降级关闭开关**未实现（当前无需：本地 API 可达时优先走 API）。

## 6. 本轮直接结论

- 可以自动验证的 **429/503 重试（真实 loopback HTTP）**、**Zotero 批注 API/DB 对照**、**匿名 GitHub retrieve** 已执行并记录。
- `/sign` `/rule` 真实 GUI 命令、CDP 登录页、真实 token 仍需要你参与；步骤已具体到命令/配置/预期结果，未把未做项写成通过。
