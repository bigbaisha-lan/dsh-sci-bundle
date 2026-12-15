# S5 探针 · CDP 调试端口 / 用户会话状态

> 日期：2026-12-15 13:22–13:45
> 执行：s5-retrieval
> 目的：确认"用户已启动的带调试端口浏览器"是否可用；只探测端口，不读取任何敏感页面。

## 1. 端口探测（只读）

```powershell
# 13:22 与 13:44 两次
Get-NetTCPConnection -State Listen -LocalPort 9222 -ErrorAction SilentlyContinue   # => 无输出
Test-NetConnection -ComputerName 127.0.0.1 -Port 9222 -InformationLevel Quiet     # => False
# 扫 9222..9232
foreach($p in 9222..9232){ Test-NetConnection -ComputerName 127.0.0.1 -Port $p -InformationLevel Quiet }
# => 无一个 OPEN
try { (Invoke-WebRequest -Uri 'http://127.0.0.1:9222/json/version' -TimeoutSec 3 -UseBasicParsing).Content }
catch { "CDP 9222 not reachable: 目标计算机积极拒绝" }
```

**结论：`127.0.0.1:9222` 未监听。** 用户当前没有启动带 `--remote-debugging-port=9222` 的浏览器（或用的是默认 profile，未带该参数）。

## 2. 进程检查（只读）

```powershell
Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'remote-debugging' }
```

只找到与本项目/旧测试相关的 Edge：

| 进程 | 启动参数要点 | 说明 |
|---|---|---|
| 10300 等 | `--remote-debugging-port=9333 --user-data-dir=...\Temp\rd-edge-cdp-pVtmnE --headless=new ... data:text/html,<title>ResearchDesk CDP Test</title>...` | 旧 `rd_browser_read` 的 CDP 自检用 headless 测试页，**不是用户会话**；端口 9333 目前仍开放 |
| 15148 等 | `--user-data-dir=C:\Users\Administrator\.dsh\storages\copylee-academic\browser --remote-debugging-port=0 about:blank` | 另一个插件（copylee-academic）自己管理的浏览器，端口 0（随机），不是 9222 |

另外：`Get-Process msedge` 有 20–56 个进程，说明用户正常开着 Edge；但**没有一个是监听 9222 的**。

`:9333` 目前可访问（`/json/version` 返回 `Edg/159.0.4402.55`，headless），但它只承载一个本地 `data:` 测试页——**不应被当作通用 CDP 入口，也不应去读它**。旧 `DEFAULT_CDP_PORT=9222`；该 9333 是旧测试遗留。

## 3. 可复用的旧接口（只读检查，未执行写操作）

`packages/adapters/src/cdp.js` 已有：

- `DEFAULT_CDP_PORT = 9222`
- `cdpEndpoint(port, '/json/list')`
- `selectPageTarget(targets, urlHint)` —— 只选 `type === 'page'` 且带 `webSocketDebuggerUrl` 的 target
- `extractTextExpression(maxChars)` —— 在页面里 `cloneNode(true)`，去掉 `script/style/noscript/svg/iframe`，取 `innerText`
- `detectInterstitial(text, title)` —— 验证码/登录墙/ip 认证/空页检测；**长正文（≥1200 字符）不判为登录墙**（修过 IEEE "Personal Sign In" 误报）
- `checkReadPolicy(url, { allowHosts })` —— 只允许 `http(s)`；禁止 `localhost/file:/chrome:/about:/data:`；默认学术域名白名单
- `createCdpClient()` —— 基于 Node 24 内置 `WebSocket`（零依赖），含 `evaluate`、`title`、`currentUrl`、`close` 等

**结论**：v2 无需重新发明 CDP 客户端；只需把"读取"从"学术白名单页面"扩展为"用户**明确选择**的平台会话"，并把**默认拒绝**改成"默认只读用户打开的标签页（`Target.getTargets` 列出标题，用户点选才读）"，DEFAULT_ALLOW_HOSTS 不应直接放开到全站。

## 4. 如果用户启动 Edge 会怎样

本次**未启动**（不替用户启动浏览器，不写操作）。按旧坑清单与 Chrome 官方博客的说明：

- 必须用**独立 `--user-data-dir`**（如工作区 `_edge_profile`）才能登录并保留会话；Chrome 136+ 已不再允许对**默认数据目录**开调试端口（`--remote-debugging-port` 在默认目录上会被忽略）。
- 端口开放期间本机任意程序都可读页面；用完要关。
- 我们只读**可见文本**，不读 cookie/密码/表单值；遇验证码/登录墙停下。

建议在 v2 中的启动方式仍然是**用户手动启动**（或用户明确同意后由启动脚本打开），并写审计日志（只记 URL/主机/时间/工具）。

## 5. 可重复性

- 见 §1、§2 命令；`Invoke-WebRequest http://127.0.0.1:9222/json/version` 在浏览器起后可查版本。
- 若用户后来启动了 9222，可重跑 `/json/list` 列出 tab `title`+`url`（只读元数据，不读正文）。
- 本次所有端口探测均在 13:22 与 13:44 两次一致：9222 未开。
