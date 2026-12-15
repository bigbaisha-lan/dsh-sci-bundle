# 会话交接文档（2026-11-18 → 明天新会话）

> **2026-11-19 更新**： tomorrow 会话已读本文档并完成三份操作指南 + 一处真实缺陷修复，
> 详见文末"§7 2026-11-19 会话更新"。原"明天三件事"仍然有效，按该节指引操作。

> **明天新会话第一步：完整读这份文档，然后按"明天要做的三件事"继续。**
> 本文件不依赖当前对话记忆，包含工作目录、已完成/未完成、所有外部资源链接、
> 以及明天要指导用户操作的三项配置。

---

## 0. 最重要的事实（先读这里）

1. **工作目录**：`C:\Users\Administrator\Desktop\插件开发`
   所有开发产物、测试数据、调研文件都在这里。**不要写到别处**。
   当前 DSH 身份：root agent 名 `lead`。插件已安装进 `desktop` profile。

2. **插件包**：`@research-desk/bundle` 0.1.0，通过本地 link 安装。
   重装命令：`plugin_manager remove_bundle` → `install_bundle`
   装完必须在真实会话验证工具可见。

3. **test 全程用 Node**：`C:\Program Files\nodejs\node.exe`
   Python：`C:\Python314\python.exe`（有 PyMuPDF/yt-dlp/matplotlib/numpy/scipy/whisper 无）

4. **网络关键坑（务必记住）**：
   - `web_fetch` 和 Node 内置 fetch **不走系统代理**，访问很多站点失败或 403
   - **系统代理** = `127.0.0.1:7897`（Windows Internet Settings）；无环境变量
   - **Python urllib 走系统代理**，所以很多站点用 Python 能通、Node 不能
   - 例：`radars.ac.cn` 用 web_fetch 返回 403，用 Python 返回 200 / 441KB
   - 例：YouTube/X/TikTok 用 Node fetch 全部 `fetch failed`，Python 全部 200
   - **结论：探测外网优先用 Python 脚本；Node 只用于本地文件和已验证可达的 API**

5. **用户明确要求**：
   - 全量稳步实现，不做一点就停
   - 所有文件只放当前工作文件夹（含我下载的源码、安装的软件）
   - 插件要能分享给朋友在 DSH 安装使用 → **零外部依赖优先**
   - 结论必须来自正确的代码；代码错则结论不可信
   - CDP 不能侵犯隐私；遇到验证码/登录墙停下，不绕过

---

## 1. 用户本轮提供的资源（关键）

- **雷达学报正确 URL**：`https://radars.ac.cn/`
  已用 Python 验证：HTTP 200，441,684 字节，标题"雷达学报"。
  （旧猜的 radarjournal.cn / radarjournal.com.cn 都是错的，DNS 失败）
- **BM168M**：用户有 ai edge micro server fogwise bm168m，**还没配置模型**。
  用户要求：**明天新会话指导配置**。
- **WoS Starter / Springer OA / Elsevier API key**：用户要**明天指导如何获取**。
- **CDP 读 IEEE/CNKI**：用户要**明天指导如何启动带 `--remote-debugging-port` 且已登录的 Edge**。

---

## 2. 当前完成的功能（全部 1096 项测试通过）

### 工具总数（约 25 个 rd_* 工具，均已注册并真实会话验证其中关键者）

| 类别 | 工具 | 说明 |
|---|---|---|
| 检索 | `rd_search` `rd_search_import` | 多库关键词检索 |
| 期刊 | `rd_journal_search` `rd_journal_derive` | ISSN 检索 / 数据反推期刊 |
| **期刊发现** | **`rd_topic_journals`** | 关键词拆解+质量过滤+可视化（本轮新增） |
| 引文 | `rd_snowball` | 前向/后向引文追溯 |
| 全文 | `rd_fulltext` | PMC OA bucket JATS 结构化全文 |
| **图表** | **`rd_figure`** | 零依赖 SVG：prisma/forest（本轮新增） |
| 流程 | `rd_review_init` `rd_review_search_log` `rd_review_screen` `rd_review_extract` `rd_review_status` | PRISMA 中间判断层（上轮新增） |
| **浏览器** | **`rd_browser_read`** | CDP 读已登录 Edge，含隐私闸门（上轮新增） |
| 知识库 | `rd_library_status` `rd_library_import` `rd_library_find` | 证据台账 |
| 外部 | `rd_zotero_sync` `rd_obsidian_write` `rd_obsidian_read` | Zotero/Obsidian |
| 视频 | `rd_video_pack` | 字幕+帧→论点卡 |
| 写作 | `rd_dissect` `rd_draft_prepare` `rd_draft_review` | 范文解剖+草稿审查 |
| 能力 | `rd_capability` | 环境探测 |

### 本轮新增文件

- `packages/adapters/src/journal-discovery.js` + `scripts/selftest-journal-discovery.mjs`（37→38 项）
- `packages/adapters/src/svg-figures.js` + `scripts/selftest-svg-figures.mjs`（16 项）
- `packages/adapters/src/cdp.js` + `scripts/selftest-cdp.mjs` + `scripts/selftest-cdp-e2e.mjs`
- `packages/flows/src/review-process.js` + `scripts/selftest-review-process.mjs`
- 文档：`docs/IMPLEMENTATION-PLAN.md`、`_research/本轮综合调研报告.md`、
  `_research/源码精读笔记.md`(1/2/3)、`_research/平台调研报告.md`、
  `_research/校园网访问评估.md`、`_research/web_search对照报告.md`、
  `_research/视频学习笔记.md`、`_research/功能一改进方案.md`

### 重要设计决策（不要推翻）

1. **质量过滤不用主观白名单**，只用 OpenAlex `/sources` 可核查字段
   （h_index / citedness / CCF·ANVUR / Core / DOAJ / Scopus / OJS）。
   "没信号"= unclear，不等于低质量。预印本库/OJS 即使 h 高也降 unclear 剔除。
2. **期刊发现必须用英文主题词**——中文词在 OpenAlex 被模糊匹配污染（实测混进色谱/化学学报）。
3. **零依赖**：图表用纯 SVG 字符串，不靠 matplotlib；CDP 用 Node 24 内置 WebSocket。
4. **隔离**：`.desk/` 是流程产物可删，`kb/` 是长期资产；测试残留必须清理，
   否则 `selftest-package` 会失败（它检查包目录无 .desk/kb/papers）。
5. **隐私闸门**：`checkReadPolicy()` 默认只允许学术域名，禁 file/chrome/localhost。

---

## 3. 明天要做的三件事（按此顺序）

### 任务 A：指导用户获取 API key（纯指导，用户操作）

用户要指导以下免费 key 的获取：
- **WoS Starter API**：`https://developer.clarivate.com/apis/wos-starter`
  免费申请，拿 key 后写配置；只给元数据+引用数，不碰全文。
- **Springer OA API**：`https://dev.springernature.com/`
  免费 key，OA 全文 JATS。
- **Elsevier API**：`https://dev.elsevier.com/`
  免费 Article Retrieval API（元数据），全文要机构 token。
- 拿到后：查看 `docs/configuration.md`（dsh-doc skill）确认本插件如何存凭据，
  然后我实现 `rd_wos` / `rd_springer` 适配器（现在还没实现）。

### 任务 B：指导用户配置 BM168M + DeepSeek R1 蒸馏版

用户明天要我指导配置。准备：
- 先问清楚 fogwise bm168m 的系统/固件、是否已连网、模型格式要求（bmodel）
- DeepSeek R1 蒸馏版通常 1.5B/7B；168M 算力有限，可能只能跑极小模型或只做 ASR
- **先做 HTTP 推理端点**（base_url + model），我预留 `rd_asr` / 模型客户端接口，
  不绑定具体硬件。用户给端点后我接进 `video.js`。
- 参考调研：`_research/本轮综合调研报告.md` 阶段 E（Chapter-Llama：字幕驱动抽帧）。

### 任务 C：指导用户启动 CDP Edge + 实测 IEEE/CNKI

给用户的启动命令（Windows）：
```
& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" `
  --remote-debugging-port=9222 `
  --user-data-dir="C:\Users\Administrator\Desktop\插件开发\_edge_profile"
```
注意：
- **必须用独立 user-data-dir 且放在工作文件夹内**（用户要求）
- 用户在该 Edge 里**自己登录**学校账号/IEEE/CNKI
- 然后调用 `rd_browser_read(port=9222, urlHint="ieeexplore", slug="...")`
- 遇到验证码/登录墙工具会停下，让用户手动处理
- 已有零依赖实现 + 真实 Edge 端到端测试（10 项通过）
- 默认隐私白名单见 `cdp.js::DEFAULT_ALLOW_HOSTS`，已含 IEEE/CNKI/雷达学报等

---

## 4. 状态与验证方式

- 当前状态：所有改动已安装进 desktop profile，工具真实会话可见。
- 全量测试命令：见 `package.json` 的 `test` 脚本（20 套件 1096 项）。
- 最后一次全量回归：**1096 通过，0 失败**，工作目录干净。
- journal-discovery 的过滤逻辑（预印本库降级）改动**已经重装并真实会话验证**（arXiv 被正确剔除）。
- 当前插件已是最新代码，新会话无需重装即可用。
- **429 是预期现象**：OpenAlex 免 key 共享 IP 每日额度很紧（`cost_usd` 计费），
  今天多次真实调用后已触发 `HTTP 429 Too Many Requests`。
  **新会话若遇到 429，不是代码 bug**——要么等额度恢复，要么先做任务 A 申请 key。

---

## 5. 需要继续实现的（尚未做）

- `rd_wos` / `rd_springer` / `rd_clinicaltrials` API 适配器（任务 A 拿到 key 后）
- BM168M / Whisper ASR 接 `rd_video_pack`（任务 B）
- 国内期刊适配器（雷达学报 `radars.ac.cn`，需分析其页面结构）
- 中文期刊在 OpenAlex 覆盖差，要走 CDP 或专门爬虫（合规前提下）
- ClawsGO 阶段 B/C/D 剩余：meta 分析、LaTeX 骨架（CDP 已有基础）

---

## 6. 明天新会话开场建议

新会话第一句话应该是对用户说：

> "我已读取交接文档 HANDOFF.md。我们继续：先指导你拿到三个免费 API key 并接入，
> 再配置 BM168M，最后启动 CDP Edge 实测 IEEE/CNKI。当前 1096 项测试全过，
> 工作目录干净。你想先做哪一项？"

然后**严格按用户选择执行，不要跳步**。

---

## 7. 2026-11-19 会话更新（本次交接）

### 已交付给用户的三份操作指南
- `docs/guides/API-KEY-获取指南.md`：WoS Starter / Springer OA / Elsevier API key 获取与自测，
  **修正旧文档**：Elsevier 现行政策是"key 免费但数据需机构 entitlement 审核"，光拿 key 拿不到数据。
- `docs/guides/CDP-Edge-操作指南.md`：Edge 启动命令、登录、指定条目读取、合规边界与常见问题。
- `docs/guides/BM168M-配置准备指南.md`：动手前需用户回答的 5 个问题 + 通用 HTTP 推理端点接入方向。

### 修复的真实缺陷（不是文档，是代码）
- `packages/adapters/src/cdp.js` 的 `DEFAULT_ALLOW_HOSTS` 里写的是 **错误的旧域名 `radarjournal.cn`**
  （DNS 失败），已改为实测可达的 **`radars.ac.cn`**。
- `scripts/probe_campus.py` 的雷达学报探测目标同步改正。
- `scripts/selftest-cdp.mjs` 新增 3 项回归断言（正确域名允许、旧域名拒绝、白名单内容），
  CDP 协议自检 42 项 + e2e 10 项全过。
- `.gitignore` 新增 `*.local.env` / `_keys.local.env`，防止用户保存的 key 被提交。

### 测试状态（诚实）
- 契约 93 / lint 33 / rhetoric 84 / host 83 / package 55 / adapters 60 / video 41 /
  research-tools（非 live）222 / search-quality 37 / client 31 / throttle 30 /
  arxiv-recovery 28 / jats 46 / review 34 / cdp 42 / cdp-e2e 10 / journal-discovery（非 live）33 /
  svg-figures 16 —— **以上全部 0 失败**。
- **唯一失败来自 live 网络测试**：OpenAlex 免 key 共享额度触发 `HTTP 429 Too Many Requests`
  （HANDOFF §4 已预测）。涉及 `selftest-research-tools.mjs` 7 项、`selftest-journals.mjs` 5 项、
  `selftest-journal-discovery.mjs` 1 项。**不是代码回归**；拿到 API key 或额度恢复后重跑即可。

### 已设定的定时提醒
- `schedule-6831be79-c29b-4509-a929-de38a5d379f2`：2026-11-20 09:00 提醒继续 BM168M 配置与三项接入。

### 2026-11-19 下午：CDP 真实实测 + 登录墙误报修复
- 用户启动调试 Edge（`--remote-debugging-port=9222`，独立 `_edge_profile`），校园网 IP 自动认证，
  无需登录即显示 "Access provided by: Xihua University"。
- 打开真实 IEEE 论文页 `https://ieeexplore.ieee.org/document/10284793`（Mask R-CNN 牛只识别），
  `rd_browser_read` **误报 login 而停下**。诊断确认是**误报**：直接 CDP 抽取到 8000 字符真实正文
  （标题/作者/摘要/章节齐全），是登录墙检测用裸 `sign in` 匹配，而 IEEE 每页导航都有 "Personal Sign In"。
- 修复 `detectInterstitial()`：英文登录判据改为需明确上下文（`please sign in` / `sign in to continue` 等），
  并加"长正文(≥1200字符)不可能是登录墙"保险；`selftest-cdp.mjs` 加 3 项回归断言，45 项全过。
- ⚠️ **该修复只改了源码，尚未重装进运行中的 Host**——当前会话 `rd_browser_read` 仍用旧逻辑。
  需 disable→enable 插件行或重启 DSH 才能生效。
- **2026-11-19 16:17 用户重载后复测：成功**。重新调用 `rd_browser_read(port=9222, urlHint=ieeexplore,
  maxChars=6000)` 正确返回该 IEEE 论文 6000 字符正文（标题/作者/摘要/章节/引用数 23、浏览 3705），
  顶部 "Access provided by: Xihua University"。**CDP 读真实 IEEE 条目达 L3，登录墙误报已彻底解决。**

### 2026-11-19 傍晚：期刊验证 + 数据库清单 CDP 验证 + 新指南
- **按期刊检索验证**：10 本通信/计算机/AI 主流刊用插件同款机制
  （OpenAlex `filter=primary_location.source.issn`）逐刊验证，**10/10 命中、样例领域全对（L2）**。
  报告 `_research/期刊验证-10本主流刊.md`，脚本 `scripts/verify_journals_10.py`。
- **CDP 验证学校数据库清单**：用浏览器级 CDP `Target.createTarget` 开新标签逐个访问 10 个库，
  **10/10 可加载、IP 认证生效**（IEEE/ScienceDirect/万方显示 xihua/西华大学；维普的"登录"只是导航按钮）。
  报告 `_research/CDP-数据库清单验证.md`，脚本 `scripts/verify_cdp_databases.mjs`，
  原始 `_research/cdp-databases-verification.json`。为此给 `cdp.js` client 加了 `sendRaw()` 暴露
  （自检 46 项全过）。**不碰用户已打开标签、不登录、不绕过。**
- 新增指南 `docs/guides/Springer-Elsevier-申请指导.md`（手把手填表级）。
- WoS Starter key 用户已申请、**审批中**；用户学校订阅 WoS，选的是 Free Institutional Member Plan（含引用数）。

### 2026-11-21：三个 API key 全部到手并接入
- 用户拿到并存入 `_keys.local.env`（已 gitignore）：`WOS_API_KEY`、`SPRINGER_OA_API_KEY`、
  `SPRINGER_API_KEY`、`ELSEVIER_API_KEY`。**四个 key 全部真实调用验证通过（L2）**：
  - WoS：`citations.count`（**不是**过时的 `timesCited`），实测 SAR 论文 65；
  - Springer OA：两个独立 key（截图证实每 API 一个 key），OA 端点绿灯，返回真实 OA 论文；
  - Elsevier：Scopus Search 返回 8638 条 SAR 结果，entitlement 已生效（无需额外审核）。
- 新增 `packages/adapters/src/premium-search.js`（`searchWos`/`searchSpringer`/`searchElsevier`，
  fetch 可注入、字段按真实响应解析）+ `scripts/selftest-premium-search.mjs`（32 项全过，含 live）。
- Host 新增三工具 `rd_wos`/`rd_springer`/`rd_elsevier`（`packages/host/research-tools.js`），
  `resolveApiKey()` 优先级：ctx.credentials → 环境变量 → 工作区 `_keys.local.env`。
  **密钥不进配置、不进会话日志、不进返回值**；错误只回状态码，不回可能含 key 的 body。
  Host 自检 86 项全过。package.json 加入 test:premium。
- ✅ **2026-11-21 18:52 用户 reload 后真实会话验证 L3 完成**：三工具均在工具清单可见，
  各调用一次全部成功：
  - `rd_wos("synthetic aperture radar jamming")` → 3 条真实 WoS 记录（含 DOI）；
  - `rd_springer("radar", variant=oa)` → 3 条真实 OA 记录；
  - `rd_elsevier("synthetic aperture radar")` → 8638 条，返回 3 条真实记录。
  **三次输出均无任何 key 泄漏**（凭据只用于发请求，不进返回值/日志；错误只回状态码）。
  注意：WoS 的 `citations` 字段随响应波动（实测 65/1/缺失），适配器解析正确（mock 已覆盖），
  某次不显示被引是上游数据问题，不是 bug。
  → **三源达到 L3，功能一的检索覆盖（免费 3 源 + 注册制 3 源 + 期刊 + 引文 + CDP）全部打通。**
