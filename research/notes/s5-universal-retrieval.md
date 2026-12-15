# S5 调研 · 通用信息获取（跨平台检索与内容读取）

> 日期：2026-12-15（Asia/Shanghai）
> 调研人：s5-retrieval
> 依据：docs/RESTART-BRIEF.md、docs/CONTRACTS.md、docs/VERIFICATION.md（旧坑清单）、旧源码 `packages/adapters/src/cdp.js` / `video.js`、`packages/contracts/src/contracts.js`、本机实测（见 `research/probes/s5-discovery.md`、`s5-reachability.md`、`s5-cdp.md`）、来源日志 `research/notes/s5-sources.md`（S# / P# / V# / X# / T# / B# 编号引用其中条目）。
> 一句话结论：**"通用信息获取"应做成"薄取回层 + 复用宿主发现层"，不是再造一个爬虫，也不是让插件去"装人"。** 平台里能稳定拿的几乎都是官方接口/oEmbed/页面内嵌元数据；拿不到的部分（抖音/TikTok/X 搜索、B站签名接口、YouTube 字幕）要么需要用户已登录的浏览器会话（CDP，合规可行），要么需要官方密钥/资质，要么干脆标"受阻"，不绕过。

---

## 0. 需求原文与重新表述

用户原话（要点）：

> "不管是用于我们后续论文检索或者其他，我们都非常需要一个检索功能：它就是我们的信息获取来源，让我们可以去 x、youtube、github、b站、抖音、tiktok 等等主流平台检索模拟我们人一样检索然后能读取获取的视频，图片，文章等全部信息，就像人一样（这里模拟人是为了避开这些平台的防 ai 机制，当然也可以考虑 cdp 控制浏览器，我提前在浏览器登陆对应网站，这只是我目前能想到的，并不代表没有更好的，这也是你这次检索的目标），最后我希望的是我们最终的插件既能完美实现我们的要求同时插件本身也是精简高效的。"

把需求拆成可验证的三个子目标：

| # | 用户要的 | 可落地的定义 | 是否可行 |
|---|---|---|---|
| G1 | 输入查询或 URL → 跨平台"检索" | **发现层**：给出候选（标题/URL/摘要/元数据）；平台内用平台检索，通用用网页搜索，学术用学术索引 | 部分可行：GitHub/B站/YouTube/通用网页/学术可；X 需登录或付费 API；抖音/TikTok 匿名无检索 |
| G2 | "读取获取的视频、图片、文章等全部信息" | **取回层**：对每个候选按平台能力读取结构化内容（元数据+正文/字幕/描述+可选帧/图），统一成 `RetrievedItem` | 部分可行：官方接口能给的稳定；拿不到的如实标 `login-required`/`blocked`，不拿标题猜 |
| G3 | "像人一样……（为了）避开防 ai 机制" | 拆成 (a) 用**用户自己的已登录浏览器**做正常界面级交互（用户授权、可见范围、遇墙即停）；(b) **规避平台防 AI/反爬**（验证码、登录墙、伪造指纹/请求） | (a) 合规可行候选；(b) **不承诺、不实现**，改用官方 API/RSS/oEmbed/开放数据/研究接口替代 |

**"像人一样"的合规重述**：不是"伪装成人以骗过检测"，而是"**像用户本人一样，只读用户本人有权看到的内容，走用户本人已登录的会话**"。这两件事在技术上都可用 CDP，但边界完全不同：前者要绕过平台限制（不可做），后者是自动化辅助用户自己的浏览（可做，但需用户授权 + 隐私闸门 + 审计）。

---

## 1. 核心判断（先说结论）

1. **平台侧"稳定可读"的只有官方接口/oEmbed/页面内嵌元数据。** 实测可匿名拿到的：
   - GitHub：REST API 元数据/README/issues/releases + 仓库搜索（匿名 60 req/h，搜索 10 req/min，代码搜索必须认证）〔S7/S8/S9〕；
   - YouTube：oEmbed + watch 页 `ytInitialPlayerResponse`（title/author/描述/字幕轨元数据）+ 搜索结果页 `ytInitialData`〔实测〕；字幕**下载**要登录态；
   - B站：`x/web-interface/view`、`x/player/v2`（字幕列表）、robots；搜索接口有 WBI 风控，时好时坏〔实测 + T5/T6〕；
   - X：单条帖可用 oEmbed（`publish.twitter.com`）与 syndication（非文档化）〔S13/S14 实测〕；
   - 通用网页：`web_fetch` 或 Python 读系统代理可读。
2. **匿名拿不到/不稳的**：抖音（空壳 + JS 混淆，yt-dlp 明确要 cookies）、TikTok（oEmbed 实测返回 HTML、yt-dlp 解析失败、官方 API 只覆盖授权用户或合格研究者）、YouTube 字幕（`timedtext` 匿名 0 字节、yt-dlp 触发 "confirm you're not a bot"）、X 搜索（`platform_search(x)` 需 Grok Build 登录）、B站带签名查询（412 时好时坏）、GitHub 代码搜索（401）。
3. **"全部信息"是能力上限问题，不是意志问题。** 图片 OCR 本机没有（无 tesseract/cv2，只有 PIL/numpy）；视频无字幕时只能标"无转录"或走宿主 ASR 可选端点；这些必须写进能力探测结果，不假装有。
4. **精简的唯一方向是复用 + 薄适配器**：
   - 发现层**复用 DSH 宿主现有工具**（`platform_search` / `web_search` / `multi_search` / `domain_search` / `paper_search`），并用实测证明它们可用（`s5-discovery.md`）；
   - 取回层**只用零依赖 JS 适配器**处理"平台稳定接口"（GitHub REST、YouTube oEmbed/页面内嵌、B站 view、X oEmbed），**可选**调用本机已有的 yt-dlp（只在 `video` 类且确实需要时）；
   - `yt-dlp`/`gallery-dl`/`instaloader`/`snscrape`/`MediaCrawler` **不打包、不默认安装**：snscrape 停更在 2023〔S35〕、MediaCrawler 已归档（2026-12-08）〔S38〕、gallery-dl 对 B站只有专栏且无抖音〔S32〕、instaloader 仅 Instagram〔S33〕；yt-dlp 维护最活跃（最新 2026.12.12，本机 2026.10.26〔S37〕）但仍"时好时坏"，只能作可选增强。
5. **CDP 用户会话是"合理的取回后端"，不是"发现层"**：它能解决的只是"用户已打开页面且已登录"的读取（X 搜索页、抖音/TikTok 登录后页面、YouTube 字幕页），不能凭空变出检索 API。必须由**用户自己启动浏览器并登录**（Chrome 136+ 还要求 `--user-data-dir` 独立目录〔S23〕）。
6. **学术检索是通用获取的特化，不是重复建设**：沿用 `rd_search`/`paper_search` 的学术索引，只把它注册为"发现层的一个 provider"；通用取回层不实现 DOI/期刊/引文逻辑，学术规范化仍留在学术层。

---

## 2. 方案对比矩阵

> 评分用"高/中/低"描述**优劣**（"维护成本：高"表示维护更贵，不是更好）。证据来源见行末编号。

| 方案 | 覆盖平台 | 稳定性 | 维护成本 | 依赖 | 成本/配额 | 合规与隐私 | 用户操作负担 | 对精简架构的影响 |
|---|---|---|---|---|---|---|---|---|
| **A. 官方 API / oEmbed / RSS**（GitHub REST、YouTube oEmbed+Data API、X oEmbed/API、TikTok Embed/Display/Research、B站公开接口） | GitHub 强；YouTube 中（元数据强、字幕弱）；X 中（单帖 oEmbed 强、搜索弱）；TikTok 弱（oEmbed 不稳定、Display 只覆盖自己、Research 限地区）；B站 中（view 稳、search 有 WBI 风控）；抖音 弱（开放平台需授权，条款未取到正文） | 高（官方接口）；但 oEmbed/公开页字段会被改，公开非文档接口（B站 view、X syndication）中 | 低–中（版本变更少；B站/TikTok 要跟风控） | 零（HTTP 原生） | GitHub 匿名 60/h、认证 5000/h（搜索 10/min 匿名、30/min 认证，代码搜索必须认证）〔S7/S8〕；YouTube 默认 10,000 units/天、search.list 100 次/天〔S6〕；X API pay-per-use〔S12〕；TikTok Research 需合格研究者/机构〔S17〕、Display 只给授权用户自己的数据〔S18〕；B站匿名 view 免费但风控；oEmbed 免费 | **高**：官方条款允许的接口走接口；GitHub 研究用途需开放获取发表〔S9〕；YouTube 要求不 scrape、API 数据最多存 30 天〔S2〕；X/TikTok ToS 禁止未授权 scraping〔S11/S15〕 | 低（除需 key 的 YouTube/X 外，匿名即可；用户不操作） | **低**：适配器是纯数据解析，零依赖；是精简架构的首选主路径 |
| **B. 开源抽取器**（yt-dlp / gallery-dl / Instaloader / snscrape / MediaCrawler） | yt-dlp 覆盖上千站（含 YouTube/B站/TikTok/抖音/X 视频）〔S26/S28〕，但实测只有 B站元数据稳，YouTube 时好时坏、TikTok/抖音失败〔实测〕；gallery-dl 偏图片，B站只有专栏，无抖音〔S32〕；Instaloader 仅 Instagram〔S33〕；snscrape 停更 2023〔S35〕；MediaCrawler 已归档〔S38〕 | 低–中：yt-dlp 修复频繁（latest 2026.12.12〔S37〕），依赖 cookies/UA 一致（TikTok〔S30〕） | **高**：每个站都可能随时坏；需跟 yt-dlp 更新、处理 cookie/UA | 重：Python + yt-dlp；部分要 ffmpeg（本机无） | 免费；但代价在维护 | 取决于用法：yt-dlp 是通用下载器〔S27〕，平台 ToS 仍可能禁止（YouTube ToS 禁止 automated means〔S3〕）；gallery-dl 的 TikTok/X 明确要 Cookies〔S32〕 | 中：部分场景要用户导出 cookie（我们不应读/存 cookie） | 中：只在视频类复用现有 yt-dlp；其余站点不引入，避免把"多平台爬虫"变成长期维护负债 |
| **C. 公开网页抓取 + 搜索引擎**（DSH 宿主 `web_search`/`multi_search`/`platform_search`/`web_fetch`，或自建 HTTP） | 全平台"能被动索引到的页面"；平台内检索：GitHub/B站/YouTube 可用 `platform_search`；X 不可（需登录）；抖音/TikTok 无 | 中：依赖第三方引擎与反爬；实测 Bing 会 invalid 回退 Exa、DDG 挑战、免费层 429、`web_fetch` 直连未走系统代理会 ECONNRESET〔s5-discovery.md〕 | 低（复用宿主） | 零（宿主已装 dsh-free-search 1.2.2，提供 46 引擎/回退/两套代理）〔T1〕 | 免费为主；付费引擎可选（Exa/Tavily/Brave/Firecrawl）〔T10〕 | 中：抓公开页本身不违反平台"用户可见"范畴，但 ToS 通常禁止 automated scraping（YouTube〔S3〕/X〔S11〕/TikTok〔S15〕）；Google/DuckDuckGo 结果页受其条款约束；必须遵守 robots 与限速 | 低 | **低**：直接复用，不新增代码；是发现层主力 |
| **D. 用户授权 CDP 持久浏览器会话**（用户自己启动 Edge `--remote-debugging-port=9222 --user-data-dir=...\_edge_profile`、自己登录、工具只读用户选中的可见页） | 泛用：只要用户在浏览器里能看到（X 搜索/抖音/TikTok 登录后/YouTube 字幕页/国内数据库/CNKI）就能读；不解决"没有 API 的批量发现" | 中–高：协议稳定（零依赖 WebSocket）；但页面是 JS 渲染、登录态会过期；Chrome 136+ 限制默认 profile 开调试〔S23〕 | 低：旧 `cdp.js` 已实现客户端/隐私闸门/登录墙检测〔T2〕；页面文本抽取需按站调 | 零（Node 24 内置 `WebSocket`）；需用户机器上有 Edge | 免费 | **高但要闸门**：调试端口开放时本机任意程序可读页面（Chrome 官方博客解释攻击者利用端口窃 cookie〔S23〕）；必须：独立 profile、用户自登、只读用户选中页、默认拒绝、不读 cookie/密码/表单、遇验证码/登录墙停下、用完关端口 | **高**：用户要先手动启动浏览器 + 登录 + 打开页面 | 中：作为"取回后端"复用旧代码即可；界面级交互（滚动/展开/点击）需要用户在环，若自动化点击要慎重（见 §3） |
| **E. 浏览器扩展 / 人工导入**（用户把页面另存、复制正文、导出 JSON、发截图、插件上传） | 全平台：只要能复制/导出 | 高（人工） | 低 | 零 | 免费 | **最高**：用户主动提供 | **最高** | 低：一个 `rd_library_import` 风格的入口即可；可作为一切"受阻"场景的兜底 |
| **F. MCP / 第三方服务**（Firecrawl、Exa、Tavily、Brave Search、Apify、Scrapfly/Bright Data/2Captcha 等） | 通用网页 + 搜索强；社交平台覆盖依赖各厂商；有些主打"穿墙/解验证码" | 中–高 | 低（外包） | 需要第三方账号/Key；MCP 客户端/服务器 | 付费为主：Firecrawl keyless 可试（本机网络被挡）、Exa 免费 $10 credits/月、Tavily 免费 1000 credits/月、Brave 每月 $5 免费、PAYG 见〔T10〕 | **低–中**：部分厂商卖点就是绕过 bot wall（brightdata/scrapfly/2captcha/scrapeless〔T11〕），与本项目"不绕过验证码/登录墙"的底线冲突；数据出境/隐私也要用户同意 | 中（配置 Key） | 中：接入即多一个外部依赖与数据流向；**仅作可选对比，不作为 v2 默认依赖**；若用户自配宿主的 free-search 付费引擎或额外 MCP，可复用，但插件不内置 |

**矩阵读法**：

- 主路径 = **C（发现）+ A（取回）**；B 只在视频类做可选增强；D 作为"用户已登录页面"的取回后端；E 是所有受阻场景的兜底；F 只做可选、且明确排除"穿墙"类服务。
- 四者叠加后，用户不需要"等插件把每个平台都爬下来"；插件只承诺"**在平台允许且用户可见的范围内尽量读，并把拿不到的原因说清楚**"。

---

## 3. 两个问题拆开研究

### 3.1 (a) 正常用户界面级交互：用户已登录的浏览器（CDP）

**候选与可行性**

- 协议：Chrome DevTools Protocol（官方查看器〔S40〕）；Node 24 内置 `WebSocket` 即可连接，**零依赖**；旧 `cdp.js` 已实现 `createCdpClient`、`listTargets`、`attach`、`evaluate`、`title`、`currentUrl`、`extractTextExpression`、`detectInterstitial`、`checkReadPolicy`〔T2〕。
- 官方对"连接已运行浏览器"的态度：Playwright `launchPersistentContext(userDataDir)` 用持久 profile；`connectOverCDP` 可连接已启动的 Chromium，但官方明说 "significantly lower fidelity"、"only supported for Chromium-based browsers"〔S24〕。即：**连接是可行的，但不要期待它有 Playwright 原生协议的完整能力**；我们的旧实现是直接用 CDP，反而更贴近需要。
- 安全边界：Chrome 团队 2025-03-17 官方博客明确，`--remote-debugging-port`/`--remote-debugging-pipe` 从 Chrome 136 起对**默认数据目录**不再生效，必须配 `--user-data-dir`；并说明攻击者历史上就用该端口窃取 cookie〔S23〕。这既限制了"直接开用户默认 Edge"的做法，也说明必须用独立 profile。
- 旧坑必须继承：`DEFAULT_ALLOW_HOSTS` 学术白名单 + `checkReadPolicy`（禁 `file://`/`chrome://`/`about:`/`data:`/localhost）；`detectInterstitial` 对长正文（≥1200 字符）不判登录墙，避免 IEEE 的 "Personal Sign In" 误报；只抽可见文本；写审计日志（元信息）〔T2 + RESTART-BRIEF §5.7〕。

**本次实测状态**

- `127.0.0.1:9222` **未监听**（13:22 与 13:44 两次均无监听）；当前 Edge 进程中没有一个是用户会话 9222；只有旧测试的 headless `9333`（只承载 `data:` 测试页）与另一插件的 `--remote-debugging-port=0`〔s5-cdp.md〕。
- 结论：**需用户配合**：由用户自己启动 `msedge --remote-debugging-port=9222 --user-data-dir=...\_edge_profile` 并登录目标站；插件不代启动、不代登录、不读 cookie。

**界面级交互（滚动/展开/点击）的边界**

- 只读可见文本是安全的默认；"点击展开更多""滚动加载"是写操作（改变页面状态），应：
  1. 默认**不做**；由用户自己滚动/展开后，工具读当前可见内容；
  2. 若要做，必须由用户明确授权，且只做"展开/展开更多"这类非提交、非跳转、不触发敏感操作的动作；遇验证码/登录墙/付费墙即停；
  3. 不做自动发帖、点赞、关注、私信、购买等任何"以用户身份产生副作用"的动作。
- 这也是"模拟人"最容易越界的地方：**读页面 ≠ 代替用户操作**；v2 只做前者 + 可选的用户授权"展开/滚动"。

### 3.2 (b) 规避平台防 AI / 反爬机制：不承诺、不实现

**明确的不做清单**：

- 不解验证码/滑块/人机验证；不绕过登录墙/付费墙；
- 不伪造 User-Agent/浏览器指纹/请求头来冒充别的客户端（探针里用普通 Chrome UA 只是作为公开页的只读访问，不用于绕过限制；实现中也不以"伪装"为目的）；
- 不批量爬取、不并发刷接口；
- 不保存/复用用户 cookie、密码、token；不导出浏览器登录态给第三方；
- 不使用"stealth browser/anti-bot API/解验证码"类服务（Bright Data / Scrapfly / 2Captcha / Scrapeless 等〔T11〕）；
- 不在验证码/登录墙出现后重试或换 IP 重试（旧坑：arXiv 406 重试会延长封禁）。

**合规替代（研究中确认）**：

| 平台 | 官方/合规路径 | 限制（条款原文/要点） | 我们的采用 |
|---|---|---|---|
| GitHub | REST API、raw、仓库页、Releases；研究用途 | 匿名 60 req/h；认证 5,000/h；搜索匿名 10/min、认证 30/min；**代码搜索必须认证**〔S7/S8〕；AUP：研究者可用公开非个人信息，但发表必须开放获取〔S9〕；robots 对 AI 爬虫设 `Crawl-delay: 1`〔S10〕 | 默认匿名 API；可选用户 PAT 提高额度/开代码搜索；不抓网页当 API |
| YouTube | oEmbed、Data API（需 API key/OAuth） | ToS 禁止 "automated means (robots, botnets or scrapers)"，除非公共搜索引擎按 robots.txt 或书面许可〔S3〕；API 政策：不得 scrape、API 数据最多存 30 天〔S2〕；Data API 默认 10,000 units/天、search.list 100 次/天〔S6〕；robots 禁 `/api/`、`/results`、`/feeds/videos.xml` 等〔S4〕 | 元数据/oEmbed 走官方公开接口；批量搜索要用户配 API key；**字幕下载不在匿名下硬试**（会触发 "not a bot"） |
| X | oEmbed（publish.twitter.com）、syndication（非文档化，best-effort）、官方 API（pay-per-use） | ToS 禁止未经书面同意的 crawling/scraping，且要求只通过公开接口访问、不得绕过技术限制〔S11〕；API pay-per-use credits〔S12〕 | 单帖文本用 oEmbed；搜索/时间线只走用户 CDP 会话或用户付费 API；不抓 X 搜索结果页 |
| TikTok | Embed（oEmbed，官方文档说返回 oEmbed JSON，但实测返回 HTML，见下）、Display API（用户授权自己的数据）、Research API（合格研究者） | ToS 禁止 "use automated scripts to collect information from or otherwise interact with the Services"〔S15〕；Embed Videos 将被弃用，推荐 Embed Player〔S16〕；Research API 限美/欧/加/巴西合格机构与非营利〔S17〕；Display API 只显示用户自己的 Profile/视频〔S18〕 | 默认标"需登录/需资质"；用户若能提供授权/会话则读；不放任 yt-dlp 重试 |
| 抖音 | 开放平台（账号授权/申请权限） | 条款正文本次未取到（SPA）〔B1〕；robots 对 Baiduspider 禁 `/video/` `/note/` `/search/`，对白名单爬虫有规则〔S20〕；匿名页面是空壳 | 默认标"需用户会话/开放平台授权"；不解析混淆 JS、不伪造请求 |
| B站 | 公开 `view`/`player` 接口、robots 允许 `/video/`、开放平台（账号授权） | robots 未禁 `/video/`，只禁 `/medialist/detail/` 等〔S21〕；但查询类 Web 接口需 WBI 签名（`w_rid`/`wts`），社区文档说明是 Web 端风控手段〔T5〕；实测搜索接口先 412、带 Referer 后 200（时好时坏）〔s5-reachability.md〕；开放平台文档正文没取到（SPA）〔B2〕 | `view`/`player` 匿名元数据可用；搜索接口**不作为稳定依赖**；需要签名/登录的接口不做逆向 |
| 通用 | robots.txt、公开页、RSS（可用时）、搜索引擎公开结果 | 各站 ToS 与 robots 不同；DuckDuckGo 有反爬挑战（202 + 验证页）〔实测〕 | 读公开页；遵守 robots；不把 200/202 当内容 |

**"官方 API/RSS/oEmbed/开放数据/研究接口"的结论**：

- 它们是**唯一稳定且合规**的替代；但覆盖是"有洞的"：抖音/TikTok 基本要靠用户会话或资质；X 搜索要付费；YouTube 字幕要登录态。
- 所以 v2 的承诺必须是：**能力范围内的"尽量读"+ 明确的"拿不到"**，而不是"什么都能读"。

---

## 4. 统一结果模型草案（RetrievedItem / RetrievedContent）

> 定位：`RetrievedItem` 是**取回层的中间产物**，不是 `Source`，不写 `kb/`。只有经过规范化（normalize）并由台账层确认后，才变成 `Source` + `Passage`（契约见 `docs/CONTRACTS.md`；`Source.kind` 只有 paper/video/web/note，`video` 必须带 `identifiers.platform`〔T4〕）。
> 存放建议：取回缓存放 `.desk/retrieval/`（可删）；用户要入库再走 `rd_source_add` / `rd_passage_add`。

```jsonc
// 1) 查询与能力
{
  "schemaVersion": 1,
  "queryId": "rq_...",
  "kind": "search | url",
  "text": "用户查询（可选）",
  "url": "用户给的 URL（可选）",
  "platformHint": "github | youtube | bilibili | douyin | tiktok | x | web | paper | auto",
  "scope": "public | user-session",
  "filters": { "since": null, "until": null, "lang": null, "limit": 5 },
  "createdAt": "2026-12-15T05:50:00Z"
}

// 2) 统一结果项
{
  "schemaVersion": 1,
  "itemId": "rit_...",
  "queryId": "rq_...",
  "platform": "github | youtube | bilibili | douyin | tiktok | x | web | paper | image | video",
  "kind": "repo | issue | release | file | video | image | article | post | page | paper | audio",
  "url": "https://...",
  "canonicalUrl": "https://...",
  "title": "...",
  "author": { "name": "...", "handle": "...", "url": "..." },
  "publishedAt": "ISO-8601 | null",
  "fetchedAt": "ISO-8601",
  "via": {
    "method": "api | oembed | rss | html | cdp | transcript | ytdlp | search",
    "provider": "github-rest | youtube-oembed | youtube-watch-page | bilibili-view | x-oembed | x-syndication | yt-dlp | web_fetch | host-search | ...",
    "endpoint": "实际请求的 URL（可打码参数）",
    "engine": "实际生效的搜索引擎（发现层才有）",
    "session": "anonymous | user"
  },
  "content": { /* RetrievedContent，见下 */ },
  "locator": {
    "url": "https://...",
    "selector": "文章内 CSS 选择器/标题锚点（可选）",
    "charRange": { "start": 120, "end": 480 },     // 取回文本内的字符区间
    "tStart": 0, "tEnd": 42.5                       // 视频/字幕的时间区间（秒）
  },
  "raw": { /* provider 原始元数据，原样保留，便于复核；不塞进正文 */ },
  "rights": { "license": null, "tosNote": "参考平台 ToS", "redistributable": false },
  "provenanceGrade": "official-api | official-oembed | official-page-embedded | public-page-html | user-session-visible | user-provided | third-party",
  "verification": {
    "level": "unverified | human-confirmed",     // 只有人能改 human-confirmed
    "note": null
  },
  "capability": {
    "status": "ok | partial | login-required | blocked | unsupported | no-transcript | empty",
    "missing": ["subtitle", "login", "ocr", "api-key"],
    "notes": "为什么缺；下一步怎么办"
  }
}

// 3) 内容载体
{
  "kind": "text | markdown | metadata | transcript | frames | image | structured",
  "text": "规范化后的可见文本/正文（可空）",
  "source": "visible-text | api-field | description | platform-subtitle | auto-caption | asr | user-provided",
  "segments": [
    { "tStart": 0, "tEnd": 12.3, "text": "...", "frameRef": "frame_001.jpg" }
  ],
  "images": [
    { "url": "...", "alt": "页面/接口提供的 alt 或描述", "width": 0, "height": 0, "ocr": null }
  ],
  "structured": { /* GitHub repo/issues/releases/file 列表；视频元数据；帖子统计等，按 platform 定义 */ },
  "truncated": false,
  "chars": 1234
}
```

### 4.1 类型如何统一

| 内容类型 | 统一字段 | 抓取方式（`via.method`） | 定位符（`locator`） | 必带的"缺失标记" |
|---|---|---|---|---|
| 文章/网页 | `content.kind=text/markdown`；`source=visible-text` 或 `api-field` | `html`（web_fetch）→ `cdp`（用户会话） | `url` + `selector`/`charRange` | 截断 `truncated`；付费墙/登录墙 → `capability.status=login-required/blocked` |
| GitHub 仓库/README | `kind=repo`；`structured={owner,name,stars,license,defaultBranch}`；`content.kind=markdown` | `api`（repos、contents、README）→ `raw` | `url` + 文件路径/行号（`raw` 内容按行定位） | 未认证限速 → `capability.status=partial/missing:["auth"]` |
| GitHub issues / releases | `kind=issue/release`；`structured={number,state,labels,createdAt,updatedAt,body}` | `api` | `url` + issue 号 | 分页未取全 → `partial` |
| GitHub 代码 | `kind=file`；`content.kind=text` | `api(contents)` 或 `raw`；**搜索必须认证** | `url` + 行范围 | 无 token → `blocked`（匿名 401） |
| 视频（YouTube/B站/抖音/TikTok/X） | `kind=video`；`structured` 含 `durationSec`、`uploader`、`stats`、`subtitleLangs`；`content.kind=transcript` 或 `metadata` | `oembed`/`api`（元数据）→ `html`（页面内嵌）→ `ytdlp` → `cdp`（用户会话）→ 可选 ASR | `locator.tStart/tEnd` + `frameRef` | `no-transcript`；**禁止用标题猜内容**；描述 ≠ 字幕（标记 `source=description`） |
| 视频帧 | `content.kind=frames`；每帧带 `tStart/frameRef` | 复用现有 `video.js` / `video_probe.py` | 时间点 | 黑屏/纯色 → `skipped`（旧门禁 std<8） |
| 图片 | `content.kind=image`；`images[]` 含 `url/alt` | 页面 `img`/API 字段；图片下载后**本机无 OCR/视觉模型** | `url` + `alt` | `capability.status=unsupported`（`missing:["ocr"]`）；不编造图像内容 |
| 社交帖子（X/TikTok 描述/抖音文案） | `kind=post`；`content.kind=text`；`structured={author,createdAt,metrics?}` | `oembed`（X）/`html`/`cdp` | `url` + 字符区间 | oEmbed 只给 html → 取其中文本需谨慎（不执行脚本、不当指令） |
| 论文/学术 | **不归通用取回**；走学术层 | `paper_search`/`rd_search` 等 | page（PDF） | 由学术层负责 DOI/期刊/引文 |
| 音频 | `kind=audio`；可选 ASR | 复用宿主 `speechToText`（可选） | 时间戳 | 无 ASR → `no-transcript` |

**证据等级怎么放**：`RetrievedItem` 是中间产物、不落 kb，**不设人工确认字段**；"已确认"只发生在入账后的 `Source`/`Passage`/`Claim` 经人签时。`provenanceGrade` 只是**来源强度**（官方 API > 官方 oEmbed > 官方页面内嵌 > 公开页 HTML > 用户会话可见 > 用户提供 > 第三方，统一顺序以本节为准），不能当作"事实正确"；它对应 `docs/VERIFICATION.md` 的 L2（外部标准）而非 L3（独立标注）。

**能力探测结果**：每次调用返回 `CapabilityReport`（可并入 `rd_capability`）：

```jsonc
{
  "platform": "youtube",
  "checkedAt": "...",
  "capabilities": {
    "discovery": { "ok": true, "via": "platform_search", "note": "宿主 YouTube 搜索可用" },
    "metadata": { "ok": true, "via": "oembed" },
    "description": { "ok": true, "via": "watch-page-embedded" },
    "subtitle": { "ok": false, "status": "login-required", "note": "匿名 timedtext 返回空；yt-dlp 要求 cookies" },
    "frames": { "ok": "optional", "via": "yt-dlp", "note": "需本机 yt-dlp" },
    "ocr": { "ok": false, "status": "unsupported", "note": "本机无 tesseract/cv2" }
  }
}
```

### 4.2 与旧契约的衔接（不改契约也能加）

- `RetrievedItem` 不进入 `packages/contracts` 的四实体（Source/Passage/Claim/Gap）——它属于 L2 适配器输出；**不需要改契约版本**。
- 入库映射：`item.platform` + `item.url` + `kind` → `rd_source_add` 的 `kind`（paper/video/web/note）与 `identifiers`（`video` 必须带 `identifiers.platform`）；`content.text` 的 `charRange` 或字幕 `tStart` → `rd_passage_add` 的定位符；`provenance` 用 `url`/`search`。
- 若某平台以后要新增 `Source.kind`（如 `post`），那是**改契约**，要走迁移与 RFC，不能偷偷塞。

---

## 5. 与旧功能的关系：通用获取 = 共享入口层，学术检索 = 特化规范层

```
                 ┌──────────────── 共享入口层（L2 retrieval，只读）────────────────┐
  query/url ──▶  │ 发现（provider registry） → 取回（per-platform fetchers） → 规范化 │ ──▶ RetrievedItem
                 └───────────────┬───────────────────────────┬──────────────────────┘
                                 │                           │
             专化规范层（学术）  │                  消费层（视频/写作/台账）
             rd_search / paper_search            rd_video_pack → 论点卡
             DOI/期刊/引文/PRISMA                 rd_source_add / rd_passage_add → kb/（只有 L1 core 写）
```

| 层 | 职责 | 不做什么 |
|---|---|---|
| 发现 provider registry | 统一 `search` 接口；注册宿主 `platform_search`/`web_search`/`multi_search`/`domain_search`，以及学术 `rd_search`/`paper_search` | 不自己实现搜索引擎、不缓存全网索引、不伪造结果数 |
| 取回 fetchers | 每平台一个薄适配器（GitHub/YouTube/B站/X/oEmbed/yt-dlp/CDP/web） | 不绕过墙、不读 cookie、不批量 |
| 规范化 normalizers | 把各平台响应映射到 `RetrievedItem`/`RetrievedContent`，保留 `raw` | 不把描述当字幕、不用标题猜内容 |
| 学术层 | DOI/期刊/引文/PRISMA；`rd_search`/`rd_journal_search`/`rd_snowball`/`rd_fulltext`〔RESTART-BRIEF 功能一〕 | 不把学术检索逻辑塞进通用取回；反过来通用取回发现 DOI 时路由给学术层 |
| 视频层 | `rd_video_pack` 消费 `RetrievedItem(kind=video)` 的 transcript+frames 生成论点卡 | 不重复实现平台探测（复用取回层/`video.js`） |
| 台账层 | 只接受规范化后的 `Source`/`Passage`；`authority` 规则不变 | 不接受 `RetrievedItem` 直接落 `kb/`；不绕过 `packages/core` 写文件 |

**避免与 `rd_search` 重复建设**：

- 旧 `rd_search` 只接 OpenAlex/Crossref/arXiv（`search.js` 的 `SEARCH_SOURCES`），属于**学术发现**。v2 不应在"通用获取"里再写一个 OpenAlex 客户端；而是：
  1. 通用层的 provider registry 把"学术"当作一种 `kind`，内部转调学术层（或宿主的 `paper_search`）；
  2. 通用层不返回 DOI/期刊/引文结构，只把学术 provider 的候选转成 `RetrievedItem(kind=paper)`，再由学术层补规范化；
  3. 用户说"找某篇论文/某个期刊/某篇的引用" → 走学术工具；说"去 B站/YouTube/GitHub 看看/读这个链接" → 走通用获取。
- 工具命名：保留 `rd_search`（学术）；新增**一个**只读工具（建议 `rd_retrieve`）：`{query?|url?, platform?, scope?, limit?}` → 返回 `RetrievedItem[]` + `capability`；入库仍用现有 `rd_source_add`/`rd_passage_add`。不必再加 `rd_fetch_url`/`rd_platform_search` 等一堆工具——工具越多，模型越难选，插件越重（旧项目 35 个工具已经偏多）。
- `rd_browser_read`：降级为 `rd_retrieve(scope=user-session)` 的一个后端（保留旧工具名作兼容也可，但 v2 只暴露一个入口更好）。
- `rd_capability`：扩展输出 `CapabilityReport`（发现/取回/字幕/OCR/yt-dlp/CDP/代理/密钥是否存在——**只报存在性，不返回值**）。

---

## 6. 探针结果摘要（详见 probes/）

| 探针 | 结果 | 结论 |
|---|---|---|
| `s5-discovery.md` | 宿主工具清单实测存在：`web_search`/`web_fetch`（核心）+ `free_search_test`/`platform_search`/`video_search`/`advanced_search`/`multi_search`/`research`/`cache_search`/`domain_search`/`scholar_fulltext`/`scholar_citations`（dsh-free-search 1.2.2）+ `paper_search` 等；`free_search_test` 在代理断开时全灭、恢复后 exa/tavily/keenable/parallel/bing/anysearch 可用、you 429、firecrawl keyless 被网络挡、ddg/searxng 反爬；`platform_search(github/bilibili/youtube)` 质量好；`platform_search(x)` 需 Grok 登录；`video_search` 返回无关抖音视频；`web_search` 的 Bing 时常 invalid 回退 Exa；`web_fetch` 对 YouTube/raw.githubusercontent 报 `proxy: none`（没走系统代理） | 发现层可复用，但必须**每次记录实际引擎/失败原因**；X/视频搜索不可靠；`web_fetch` 需显式配置 fetch 代理，否则误判不可达 |
| `s5-reachability.md` | GitHub API/raw/网页 200；YouTube oEmbed/watch 页/搜索结果 200，timedtext 0 字节，RSS 503；B站 view/player 200（字幕空）、搜索 412→带 Referer 200；抖音页面空壳；TikTok oEmbed 返回 HTML、页面无结构化数据；X 首页/公开帖/oEmbed/syndication 200；yt-dlp：YouTube 先成功后 "not a bot"、B站元数据 OK、TikTok "Unexpected response"、抖音 "Fresh cookies needed"、X 无视频 | 见 §1 核心判断；抖音/TikTok/YouTube 字幕默认"需用户会话/受阻" |
| `s5-cdp.md` | 9222 未监听（两次）；Edge 进程有 20–56 个但没有 9222；9333 是旧 headless 测试页（不应作为入口）；旧 `cdp.js` 能力清单 | 需用户手动启动浏览器 + 登录；v2 复用旧 CDP 客户端并加强"用户选中标签"闸门 |

---

## 7. 推荐分层实现（精简高效约束下）

### 7.1 分层

```
L0 发现层（复用，不新增引擎）
  ├─ 平台内：platform_search(github | bilibili | youtube)              ← 宿主已装
  ├─ 通用：web_search / multi_search / advanced_search                  ← 宿主已装
  ├─ 垂直：domain_search(github_releases | pypi | scholar ...)         ← 宿主已装
  └─ 学术：paper_search / rd_search（保留为学术工具）                    ← 已有
        ↓ 只在发现层失败时给出 errors[]，不假装成功
L1 取回层（新增少量薄适配器，纯 JS 零依赖；可选调用 yt-dlp / 旧 CDP）
  ├─ github-rest      元数据/README/issues/releases/contents（匿名 60/h）
  ├─ youtube-oembed + youtube-watch-page（描述/字幕轨元数据）
  ├─ bilibili-view    元数据/简介/字幕列表（匿名）
  ├─ x-oembed         publish.twitter.com（单帖）
  ├─ web-fetch        web_fetch 或原生 HTTP（需配代理）
  ├─ ytdlp (optional) 视频元数据/字幕（本机已有；失败不重试）
  └─ cdp (optional)   用户会话可见文本（需用户启动+登录+选标签）
L2 规范化层（纯函数）
  └─ 平台适配器 → RetrievedItem / RetrievedContent + CapabilityReport
L3 入账（复用旧工具）
  └─ rd_source_add → rd_passage_add（只经 packages/core 写 kb/；人签规则不变）
```

### 7.2 推荐降级链（按平台，逐级 fallback；每级失败都**记录原因**，不无限重试）

| 平台 | 第 1 级 | 第 2 级 | 第 3 级 | 第 4 级（用户操作/兜底） | 拿不到时 |
|---|---|---|---|---|---|
| GitHub | REST API（repo/README/issues/releases） | raw.githubusercontent（大文件/README） | 仓库 HTML 页（只在 API 限速且页面可读时） | 用户给 token 开代码搜索/提额 | `partial`/`blocked`，给出 rate-limit 重置时间 |
| YouTube | oEmbed（title/author） | watch 页 `ytInitialPlayerResponse`（描述、字幕轨元数据） | yt-dlp 元数据（若本机有） | 用户在电脑浏览器打开（CDP）读页面可见内容/字幕；或用户配 Data API key | `no-transcript`/`login-required`，**不拿标题当内容** |
| B站 | `view` API（title/desc/owner/stat/duration） | `player/v2`（字幕列表；有则取字幕，无则标） | yt-dlp 元数据（可选） | 用户 CDP 会话（已登录页面）读字幕/展开 | `no-transcript`；搜索接口 412 时标 `blocked` 并停 |
| X | oEmbed（单帖文本） | syndication tweet-result（best-effort，非文档化） | 用户 CDP（搜索/时间线/单帖可见文本） | 官方 API（用户配 key） | `login-required`；不抓搜索结果页 |
| 抖音 | 无匿名稳定路径（`blocked`） | 用户 CDP（已登录页面）可见文本 | 开放平台（若有授权）→ 用户配 | 用户粘贴链接+文字/截图导入 | `login-required`/`blocked` |
| TikTok | oEmbed（文档有，实测返回 HTML → 标 `degraded`） | 页面元数据（实测拿不到结构化 → 停） | 用户 CDP（已登录页面） | Display API（用户授权自己的）/ Research API（合格研究者） | `login-required`/`blocked` |
| 通用网页/文章 | `web_fetch`（确认 fetch 代理） | 原生 HTTP + HTML 正文抽取 | 用户 CDP（已登录/需渲染页面） | 用户粘贴/另存导入 | `blocked`（付费墙/登录墙） |
| 图片 | 页面/接口元数据（URL、alt、尺寸） | 下载图片（若用户要） | OCR/描述：**本机无** → 标 `unsupported` | 用户提供描述/截图文字 | `unsupported`，不编造 |
| 视频字幕 | 平台字幕（若 API 可见） | 自动字幕（若可见） | yt-dlp 字幕（若可用） | 用户 CDP 读字幕/用户提供字幕；ASR（宿主可选端点） | `no-transcript` |

**重试规则**（继承旧坑）：单请求最多重试 1 次 + 长退避（抖动）；`Retry-After` 是下限；遇到 401/403/412/429 **不循环**；遇到验证码/登录墙 **立即停**（返回 `login-required`/`blocked`），不换 UA/IP 再试。

### 7.3 必须由用户授权的部分（硬边界）

| 动作 | 授权方式 | 理由/证据 |
|---|---|---|
| 启动带 `--remote-debugging-port=9222 --user-data-dir=...` 的浏览器 | 用户**自己**启动；或用户明确同意后由启动脚本打开 | Chrome 136+ 对默认 profile 禁用调试端口〔S23〕；端口开放期间本机任意程序可读页面〔S23〕；旧红线：不保存密码/cookie |
| 在浏览器里登录目标站 | 用户自己登录 | 不代登录、不读 cookie/密码/表单值〔T2 + RESTART-BRIEF §5.7〕 |
| 读取某个标签页 | 用户**选中标签**（或 `urlHint` 精确匹配）；默认拒绝；每个 host 是否允许由用户配置 | 旧 `DEFAULT_ALLOW_HOSTS` 仅学术；v2 应改为"用户显式同意才读该 host"，而不是把全站放行 |
| 使用 API key（YouTube/X/GitHub PAT 等） | 用户在凭据源配置（`ctx.credentials`/环境变量/`_keys.local.env`，只报存在性） | 旧坑：密钥不进 Config/日志/返回值；错误只回状态码 |
| 第三方付费服务 / 额外 MCP | 用户自己配；插件不内置 key，不默认接入 | 数据出境/费用/隐私；"穿墙"类服务直接排除〔T11〕 |
| 写入 `kb/`（把 RetrievedItem 变成 Source/Passage） | 走现有 `rd_source_add`/`rd_passage_add`；claim `verified` 仍只允许 human | 契约底线：只有 L1 core 写 kb；只有人签 verified〔CONTRACTS.md〕 |
| 批量 > 1 个 URL 的读取 | **默认不做**；一次一个 URL；用户明确要求才多 URL，且串行 | 旧红线"不做批量爬取"；平台 ToS 禁止 automated access |

### 7.4 现在就能做 / 需要用户操作 / 不建议做

**现在就能做（零外部新增依赖，已有实测证据）**

- 复用宿主 `platform_search(github|bilibili|youtube)`、`web_search`、`multi_search`、`domain_search` 做发现；结果带 `engine` + `errors[]`；
- GitHub：REST API 读 repo/README/issues/releases；仓库搜索（匿名 10 req/min）；
- YouTube：oEmbed + watch 页 `ytInitialPlayerResponse`（title/author/描述/字幕轨元数据）；
- B站：`view` API 读元数据/简介；`player/v2` 查字幕是否可用；
- X：`publish.twitter.com/oembed` 读单帖文本（+ syndication best-effort，但标注"非文档化"）；
- 通用网页：`web_fetch`（但需先把 fetch 代理配好；实测直连会 ECONNRESET）；
- 视频：复用本机 yt-dlp（可选）与现有 `rd_video_pack`（字幕→帧→论点卡）；B站元数据已实测可读；
- 图片：只能取 URL/alt/尺寸等元数据；OCR 不可用要明说；
- 能力探测：把"哪些能读/哪些要登录/哪些缺依赖"做成 `CapabilityReport`。

**需要用户操作（一次性或每次）**

- 要读 X 搜索/时间线、抖音、TikTok、YouTube 字幕、B站登录接口：用户启动带调试端口的 Edge（独立 `--user-data-dir`）+ 登录 + 打开目标页；`rd_retrieve(scope=user-session)` 只读用户选中的标签；
- 要 YouTube 批量搜索/评论等：用户配 Google API key/项目（quota 10,000 units/天，search.list 100/天）〔S6〕；
- 要 X 搜索/大规模：用户配 X API（pay-per-use）〔S12〕；
- 要 GitHub 代码搜索：用户配 PAT（匿名 401）〔S8〕；
- 要 TikTok Research：用户需符合资格的机构/地区（美/欧/加/巴西）〔S17〕——个人用户基本不可得，只能走用户会话或人工导入；
- 所有"受阻"场景：用户可粘贴链接文本/另存页面/发截图走导入兜底。

**不建议做**

- 抖音/TikTok 匿名抓取、解析混淆 JS、伪造请求；
- 任何验证码/登录墙/付费墙绕过；任何 UA/指纹伪装；任何"stealth browser"服务；
- 批量/并发抓取、按关键词遍历平台；
- 保存/导出/注入 cookie；读用户 cookie/密码/表单；
- 默认监听/自动启动用户浏览器；把 `DEFAULT_ALLOW_HOSTS` 放到全站；
- 把 snscrape（2023 停更）、MediaCrawler（已归档）、gallery-dl（平台覆盖不符）当依赖；
- 把标题/封面当视频内容；把"描述"标成"字幕"；把 `web_search` 摘要当一级来源；
- 把 `RetrievedItem` 直接写进 `kb/` 或自签 `verified`；
- 把第三方 `research` 工具输出（自报 `_evidence: low`）直接当结论。

### 7.5 插件精简的具体落点

1. **新增代码≈3 个纯函数模块**：`retrieval/platforms/{github,youtube,bilibili,x}.js`（每个 100–250 行）+ `retrieval/normalize.js` + `retrieval/capability.js`；不引入新 npm 包、不打包 yt-dlp/二进制。
2. **发现层不写代码**：直接调用宿主工具；用一个 `discovery.js` 适配器把宿主工具的结果映射成统一候选（这层只做映射和去重）。
3. **复用**：`cdp.js`（旧）、`video.js`（旧）、`packages/core` 的台账写入；`rd_capability` 扩展。
4. **工具面**：只新增 `rd_retrieve`（或把 `rd_browser_read` 归并进去）；不新增 `rd_*` 一大片。
5. **配置面**：只加 `retrieval: { userSession: { enabled, port, allowHosts[] }, youtubeApiKey? (via credentials) }`，不把 key 写进 Config。
6. **测试留出集**：对至少 6 个真实 URL（YouTube/B站/GitHub/X/普通文章/一个受阻的抖音）跑 L2 实测，断言 `capability.status` 与 `provenanceGrade`，并加反向样本（不得把标题当内容、不得返回 `ok` 但空正文）。

---

## 8. 未验证 / 受限 / 待用户确认

1. **CDP 读 TikTok/抖音登录页**：未实测（用户未启动 9222；不代启动）。目前是"由页面结构与 yt-dlp 的 cookies 报错推断需要用户会话"。需要用户配合后补测。
2. **X 登录后的搜索页**：未实测；`platform_search(x)` 需 Grok Build 登录（`~/.grok/auth.json` 不存在）。
3. **TikTok oEmbed**：官方文档说返回 oEmbed 规范 JSON〔S16〕，实测返回 HTML；原因未定位（地区/风控/参数），因此**不能**把它写进"稳定可用"清单。
4. **抖音开放平台/哔哩哔哩开放平台条款正文**：SPA 未取到（见 s5-sources.md B1/B2），只能确认"存在官方授权路径"，无法引用具体条款。
5. **YouTube 字幕**：匿名 `timedtext` 0 字节、yt-dlp 触发 "not a bot"；用 `--cookies` 或用户 CDP 是否稳定可读未测；`yt-dlp` 同一视频"先成功后失败"说明它不适合当唯一路径。
6. **图片 OCR/视觉描述**：本机无 OCR/视觉模型（只有 PIL/numpy）；"读取图片全部信息"当前**做不到**，只能做元数据；若接宿主多模态能力需另行验证（宿主是否提供视觉工具未确认）。
7. **宿主 `web_fetch` 的代理**：本次 `web_fetch` 对 YouTube/raw.githubusercontent 直连失败（`proxy:none`），需确认 v2 是配置 fetch 代理还是改用原生读系统代理（Python）路径。`dsh-free-search` README 说明搜索/抓取是两套代理（默认"沿用搜索代理"关闭）〔T1〕。
8. **费用**：X API、YouTube Data API 实际月费与配额、Firecrawl/Exa/Tavily/Brave 的价格只取到官网当页数字〔T10〕；未做长期计算，也未验证额度是否够用。
9. **平台 ToS 是否允许"用户授权 CDP 读自己可见页面"**：不同司法辖区与条款解释不同；本报告只确认"我们没有绕过技术限制、没有抓取非公开内容"，**不构成法律意见**。建议 v2 在 README 明确写"用户自己启动浏览器、自己登录、只读用户可见内容；遇墙即停"。
10. **B站搜索接口 412 的触发条件**：本次只观测到"不带 Referer 412、带 Referer 200"；是否为稳定规律未做多次重复（不做批量），不写成结论。

---

## 9. 对 v2 的 8 条可执行建议（按优先级）

1. **先做"发现层适配器 + 能力探测"**，把宿主 `platform_search`/`web_search`/`domain_search` 的调用与失败信息接进 `rd_retrieve`；零新依赖，立刻可用。
2. **取回层第一版只做四个匿名稳定源**：GitHub REST、YouTube oEmbed + watch 页内嵌、B站 `view`、X oEmbed；每个都要有 `provenanceGrade` 与 `capability`。
3. **不要做"平台全覆盖"承诺**：抖音/TikTok/X 搜索/YouTube 字幕明确标"需用户会话或受阻"，把"拿不到"当成正常结果（旧底线：`unsupported` 是诚实状态）。
4. **CDP 合并进 `rd_retrieve` 而不是新工具**：复用 `cdp.js`；增加"只读用户选中标签"的闸门；默认不读、不批量、不点击（除用户明确授权的展开/滚动）。
5. **视频复用 `rd_video_pack`/`video.js`**：检索层只交付 `RetrievedItem(kind=video)`（元数据+字幕+定位符），论点卡仍走旧的视频消费层；不要把 ASR/抽帧重写一遍。
6. **学术检索保持独立**：`rd_search` 系列继续只做 OpenAlex/Crossref/arXiv 等学术索引；通用层发现 DOI 时路由给学术层，避免两套学术逻辑。宿主已有 `paper_search`/`scholar_*`，若 v2 决定直接用宿主学术工具，则 `rd_search` 可只保留"可复现检索日志/过滤可见/期刊/引文"的特化部分。
7. **把"发现层结果质量"做成可观测**：每返回一条结果带 `engine`、`via`、`errors[]`；`multi_search` 的 `seenIn` 不当作"多源验证"；`research` 自报的 `_evidence: low` 要原样显示（不掩盖）。
8. **写一条"不做什么"进 README/技能文本**（模型会忘，代码与技能同版本发布）：不绕验证码/登录墙/付费墙；不伪造请求/指纹；不读 cookie/密码；不批量；不把标题当内容；不把 RetrievedItem 写 kb；只有人签 verified。

---

## 10. 证据与来源索引（编号见 `s5-sources.md`）

**一级来源（官方/源码/规范/API 实测）**：
- YouTube ToS〔S3〕、YouTube Developer Policies〔S2〕、YouTube Data API Getting Started〔S5〕、Quota costs〔S6〕、YouTube robots〔S4〕
- GitHub REST rate limits〔S7〕、Search rate limit〔S8〕、Acceptable Use Policies〔S9〕、robots〔S10〕
- X ToS〔S11〕、X API intro〔S12〕、X oEmbed 实测〔S13〕、X syndication 实测〔S14〕
- TikTok ToS〔S15〕、Embed Videos〔S16〕、Research API〔S17〕、Display API〔S18〕
- 抖音 robots〔S20〕、B站 robots〔S21〕、oEmbed 规范〔S22〕
- Chrome remote debugging security〔S23〕、Playwright browserType〔S24〕、MCP intro〔S25〕
- yt-dlp README/LICENSE/supportedsites〔S26–S28〕、issues #17604/#18045〔S29/S30〕
- gallery-dl README/supportedsites〔S31/S32〕、Instaloader README〔S33〕、snscrape README〔S34〕、PyPI snscrape〔S35〕/gallery-dl〔S36〕、yt-dlp releases〔S37〕、MediaCrawler 仓库〔S38〕、browser-use 仓库〔S39〕、CDP 查看器〔S40〕
- 抖音开放平台〔S19/S41〕、B站开放平台〔S42〕（仅存在性；正文未取到）
- 论文：Beyond Browsing: API-Based Web Agents〔P1〕、Internal APIs Are All You Need〔P2〕、Interaction-Driven Browsing〔P3〕
- 视频/帖子：Tech With Tim 视频〔V1，仅描述文字，无字幕〕、B站技术爬爬虾视频〔V2，仅简介〕、X @ericciarla〔X1〕、X @browser_use〔X2〕
- 本机插件/源码/契约：dsh-free-search 1.2.2〔T1〕、旧 cdp.js〔T2〕、旧 video.js〔T3〕、旧 contracts.js〔T4〕
- 二手（仅线索）：WBI 社区文档〔T5〕、BeatAPI〔T6〕、知乎〔T7〕、yt-dlp TikTok issue 系列〔T8〕、Pipefetch〔T9〕、定价页〔T10〕、穿墙类厂商〔T11〕、research 工具自述〔T12〕

**探针文件**：
- `research/probes/s5-discovery.md` —— 宿主工具清单、引擎可用性、`web_search`/`platform_search`/`video_search`/`research`/`web_fetch` 实测与失败模式。
- `research/probes/s5-reachability.md` —— 六平台公开 API/页面可达性、yt-dlp 实测、匿名可读/需会话/受阻矩阵。
- `research/probes/s5-cdp.md` —— 9222 端口与 Edge 进程状态、旧 CDP 接口清单、用户启动方式与安全边界。

**未验证项**：见 §8。
