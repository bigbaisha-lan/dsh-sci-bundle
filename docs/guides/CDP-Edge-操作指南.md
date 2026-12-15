# 用带调试端口的 Edge 读 IEEE / CNKI 指定条目

> 面向使用者（你）的操作指南。核心原则：**Edge 由你自己启动、你自己登录、你指定读哪一页**。
> 工具只读当前标签页的可见文字，不登录、不破解验证码、不绕过访问控制在 2026-11-19 已实现并测试。

> **2026-11-19 实际情况**：用户所在学校（西华大学）已订阅 **IEL（IEEE/IET Electronic Library）**
> 与 **中国知网 CNKI**（见图书馆数据库清单截图）。因此用学生账号登录即可合法访问 IEEE/CNKI 正文，
> 本指南的实测路径完全成立。⚠️ 截图里出现的机构共享账号密码（JCR、北大法宝）不要贴进对话或写入台账，
> 用你自己的学生账号即可。

---

## 0. 会发生什么 / 不会发生什么

| 会 ✅ | 不会 ❌ |
|---|---|
| 你启动 Edge、登录学校账号/IEEE/CNKI | 工具保存密码或 cookie |
| 你打开一个你有权访问的条目页面 | 工具自动填验证码、自动登录 |
| 工具读取**当前标签页可见文字** | 工具绕过付费墙 |
| 检测到验证码/登录墙 → **停下**，让你手动处理 | 工具读取网银、邮箱等无关页面（默认域名白名单拦截） |
| 每次访问写 `browser_log.json`（只记元信息，**不记正文**） | 工具在后台偷偷开页面乱逛 |

---

## 1. 启动 Edge（每做一次读操作前）

关闭所有已开的 Edge（避免端口冲突），然后**用下面这条命令**启动一个独立实例：

```powershell
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" `
  --remote-debugging-port=9222 `
  --user-data-dir="C:\Users\Administrator\Desktop\插件开发\_edge_profile"
```

要点：
- `--remote-debugging-port=9222`：开启调试端口，工具靠它连上。**端口别改**（改了要同步改工具参数）。
- `--user-data-dir=...\_edge_profile`：**独立配置目录**，放在工作文件夹内，满足"所有文件只放当前工作文件夹"的要求。
  这个目录第一次运行会自动创建；它只属于这个调试实例，**不要**用它存你日常上网的账号。
- 我已核对：`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` 在你机器上**存在**。
- 启动后，这是一个全新的浏览器窗口（没有你平时的登录态）。
  **但本校是校园网 IP 自动认证**：只要这台机器在校园网里，IEEE/CNKI 等会显示
  "Access provided by: Xihua University"/"西华大学"，**无需登录**——见第 2 节。

> 隐私提醒：带 `--remote-debugging-port` 的浏览器，任何能连到 9222 端口的程序都能读页面内容。
> 所以**只在你需要读取时开着**，用完关掉；不要在这个实例里登录网银等敏感账户。

---

## 2. 在 Edge 里打开目标条目（本校 IP 自动认证，无需登录）

**2026-11-19 用户实际情况**：学校订阅的 IEEE(IEL)、CNKI 等走**校园网 IP 自动认证**，
不需要账号登录（截图已确认 IEEE 显示 "Access provided by: Xihua University"、CNKI 显示"西华大学"）。
唯一例外是北大法宝那个共享账号——但那类页面我们本来就不读。

1. 在**校园网环境**下，用上面的命令启动调试 Edge（必须在校园网里，否则 IP 认证不生效）。
2. 在新开的 Edge 窗口里，直接访问目标站点（不用登录）：
   - IEEE Xplore：<https://ieeexplore.ieee.org/> → 右上角应显示 Xihua University
   - CNKI：<https://www.cnki.net/> 或 <https://kns.cnki.net/> → 应显示"西华大学"
   - 雷达学报（中文期刊）：<https://radars.ac.cn/>
3. 打开你要读的**具体条目详情页**，确认正文已显示（不是登录墙/验证码/机构未授权提示）。
4. Web of Science 用户尚未确认是否 IP 自动认证——若打不开再手动登录；这点不影响 IEEE/CNKI 实测。

> 只有**你自己有权访问**的内容才读。遇到验证码/登录墙，请你在浏览器里手动处理，
> 处理完再让工具读——工具检测到会主动停下，不会硬闯。

---

## 3. 让工具读当前页面

在对话里直接说，我来调用 `rd_browser_read`：

```
请用 rd_browser_read 读我现在的 IEEE 标签页，urlHint 用 "ieeexplore"，slug 叫 "sar-jamming"。
```

参数怎么填：

| 参数 | 填什么 | 说明 |
|---|---|---|
| `port` | 9222（默认，可不填） | 与启动命令一致 |
| `urlHint` | 网址片段，如 `ieeexplore` / `cnki` / `radars.ac.cn` | 用来选标签页；**匹配不到会安全报错**，不会读错页 |
| `maxChars` | 默认 8000 | 读多少可见字符 |
| `slug` | 可选，如 `sar-jamming` | 写进 `browser_log.json` 便于追溯 |
| `allowHosts` | 一般不用填 | 默认白名单已覆盖学术站点；填了会**覆盖**默认列表，收窄要谨慎 |

默认允许的域名（在 `packages/adapters/src/cdp.js::DEFAULT_ALLOW_HOSTS`）：
`ieeexplore.ieee.org`、`sciencedirect.com`、`link.springer.com`、`webofscience.com`、
`cnki.net` / `kns.cnki.net`、`wanfangdata.com.cn`、`cqvip.com`、`radars.ac.cn`（本轮已修正）、
`aas.net.cn`（自动化学报）、`jeit.ac.cn`（电子与信息学报）、`arxiv.org`、`pubmed.ncbi.nlm.nih.gov`、
`pmc.ncbi.nlm.nih.gov`、`nature.com`、`mdpi.com`、`wiley.com` 等。

> 本轮修正：旧代码里白名单写的是 **`radarjournal.cn`**（DNS 解析失败的旧猜测域名），
> 已改为已验证可达的 **`radars.ac.cn`**（实测带浏览器 UA 时 HTTP 200，约 448KB）。

---

## 4. 实测验证路径（我已经替你走通的）

- 工具实现：`packages/adapters/src/cdp.js`，**零依赖**——用 Node 24 内置 `WebSocket`，不需要额外装包。
- 自检：
  - 协议层 `selftest-cdp.mjs`：**42 项通过**（含域名白名单、验证码/登录墙检测、抽取表达式去脚本）。
  - 端到端 `selftest-cdp-e2e.mjs`：**10 项通过**——用独立无登录的 Edge 实例 + `data:` URL 验证真实 CDP 链路，
    **没有触碰任何真实网站**。
- 合规验证：检测到验证码/登录墙时返回 `captcha`/`login`/`ip-auth` 并停下（自检里用中文和英文样本都测过）。

**还没实测的**（诚实列出）：在**真实 IEEE/CNKI 已登录页面**上读正文——这一步需要你在浏览器里登录，
我没有你的账号，所以由你按上面步骤操作、我调用工具完成，这才是"实测指定条目"。

---

## 5. 常见问题

- **连不上 / 报"请确认 Edge 已用 --remote-debugging-port 启动"**：Edge 没按第 1 步启动，或端口不是 9222。
- **报"域名不在允许列表中"**：你打开的页面域名不在白名单。要么确认是不是读错页，
  要么显式传 `allowHosts`（但别把网银之类加进去）。
- **报验证码/登录墙并停下**：这是**设计如此**。请你在 Edge 里手动完成验证/登录后重试。
- **读到的是导航/广告而不是正文**：工具抽的是当前标签页可见文字；请你把浏览器切到正文已展开的条目页再读。
- **`urlHint` 匹配不到**：确认该标签页 URL 里确实含你给的字符串，或改用更短/更独特的片段。

---

## 6. 用完

关掉那个调试用的 Edge 窗口（连同 `_edge_profile` 一起保留即可，下次复用登录态）。
不要再让 9222 端口一直开着。
