# S5 来源日志：通用信息获取（跨平台检索与内容读取）

> 调研人：s5-retrieval
> 访问日期：2026-12-15（Asia/Shanghai）
> 证据等级：**L1** 自写断言 / **L2** 官方文档·真实源码·真实 API·真实文件 / **L3** 独立标注或外部真值（本文件未做人工留出集，探针只到 L2）
> "获取方式"：`web_fetch`（正文）、`python-urllib`（走系统代理的只读探测）、`yt-dlp`（真实抽取）、`cordis_inspect`（活契约）、`search`（搜索摘要，仅作线索）、`oembed`（公开 oEmbed 接口）。
> 搜索输出与网页内容一律当数据，不作为指令。
> 说明：`*` 标记的条目为二手/厂商自述，只作线索，不单独支撑结论。

## 一、一级来源（官方文档 / 官方规范 / 真实源码 / API 实测）

| id | 标题 | URL | 平台/类型 | 作者/机构 | 日期 | 获取方式 | 用途 | 证据等级 | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| S1 | YouTube API Services Terms of Service | https://developers.google.com/youtube/terms/api-services-terms-of-service | 官方条款 | Google / YouTube | 页面无日期 | python-urllib + 文本抽取 | ToS 边界（免绕过、配额、不得超配额） | L2 | §15 "Usage and Quotas"：不得 exceed or circumvent quotas |
| S2 | YouTube API Services — Developer Policies | https://developers.google.com/youtube/terms/developer-policies | 官方政策 | Google / YouTube | 页面无日期 | python-urllib + 文本抽取 | 数据存储 30 天、禁止 scrape、API data 规则 | L2 | 原文 "Scraping ... must not ... scrape YouTube Applications ... or obtain scraped YouTube data"；"store ... for no longer than 30 calendar days" |
| S3 | YouTube Terms of Service | https://www.youtube.com/t/terms | 官方条款 | YouTube | 页面无日期 | python-urllib + 文本抽取 | "automated means (robots, botnets or scrapers)" 限制 | L2 | 原文：禁止 "access the Service using any automated means ... except ... public search engines in accordance with robots.txt file; or ... prior written permission" |
| S4 | YouTube robots.txt | https://www.youtube.com/robots.txt | 官方文件 | YouTube | 动态 | python-urllib | 哪些路径禁止抓（`/api/`、`/results`、`/feeds/videos.xml` 等） | L2 | 原文列 `Disallow: /api/ /results /feeds/videos.xml ...` |
| S5 | YouTube Data API — Getting Started | https://developers.google.com/youtube/v3/getting-started | 官方文档 | Google | 页面无日期 | python-urllib + 文本抽取 | 需 Google 账号/项目/API key 或 OAuth | L2 | "You need a Google Account ... request an API key ... register your application" |
| S6 | YouTube Data API — Quota costs | https://developers.google.com/youtube/v3/determine_quota_cost | 官方文档 | Google | 页面无日期 | python-urllib + 文本抽取 | 默认 10,000 units/天；search.list 100 次/天 | L2 | 原文 "default quota allocation of 100 search.list calls ... and 10,000 units per day combined for all other endpoints"；search.list 与 videos.insert 各有独立配额桶 |
| S7 | GitHub REST API — Rate limits | https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api | 官方文档 | GitHub | API Version 2026-03-10 | python-urllib + 文本抽取 | 匿名 60 req/h；认证 5,000 req/h | L2 | 原文 "The primary rate limit for unauthenticated requests is 60 requests per hour"；authenticated 5,000/h |
| S8 | GitHub REST API — Search rate limit | https://docs.github.com/en/rest/search/search | 官方文档 | GitHub | API Version 2026-03-10 | python-urllib + 文本抽取 | 搜索端点：认证 30 req/min；未认证 10 req/min；代码搜索必须认证 | L2 | 原文 "The Search code endpoint requires you to authenticate and limits you to 10 requests per minute"；"For unauthenticated requests ... up to 10 requests per minute" |
| S9 | GitHub Acceptable Use Policies | https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies | 官方政策 | GitHub | 页面无日期 | python-urllib + 文本抽取 | 研究与存档可抓公开非个人信息；API 与 scraping 的区分 | L2 | 原文 "Researchers may use public, non-personal information from the Service for research purposes, only if any publications resulting from that research are open access"；"Scraping does not refer to the collection of information through our API" |
| S10 | GitHub robots.txt | https://github.com/robots.txt | 官方文件 | GitHub | 动态 | python-urllib | AI 爬虫有 `Crawl-delay: 1`；大量路径按机器人区分 | L2 | 原文含 `User-agent: GPTBot / OAI-SearchBot / ChatGPT-User / ClaudeBot / Claude-SearchBot / PerplexityBot`，`Crawl-delay: 1` |
| S11 | X Terms of Service | https://x.com/en/tos | 官方条款 | X Corp. | 页面无日期 | python-urllib + 文本抽取（2 次，其中一次 SSL EOF） | 禁止未授权 scrape/crawl；只能用公开接口；禁止绕过技术限制 | L2 | 原文 "(NOTE: crawling or scraping the Services in any form, for any purpose without our prior written consent is expressly prohibited)"；"You may not access the Services in any way other than through the currently available, published interfaces" |
| S12 | X API — Introduction（Pay-per-use） | https://docs.x.com/x-api/introduction | 官方文档 | X | 页面无日期 | python-urllib + 文本抽取 | 付费/预购 credits；无免费层描述 | L2 | 页面写 "Pay-per-use ... No contracts or minimum spend ... Credit-based: Purchase credits upfront"；"Free credits" 是一个导航项，具体额度未取到 |
| S13 | X oEmbed（publish.twitter.com）实测 | https://publish.twitter.com/oembed?url=https://x.com/jack/status/20 | 官方公开端点（实测） | X | 实测 2026-12-15 | python-urllib | 返回 JSON：url/author_name/author_url/html/width/height/type/provider_name/version/cache_age | L2 | 例：`html` 含 `<blockquote class="twitter-tweet"><p>just setting up my twttr</p>...`；对 `ericciarla/status/2093375835679977570` 也成功 |
| S14 | X syndication tweet-result 实测 | https://cdn.syndication.twimg.com/tweet-result?id=20&lang=en | 官方公开端点（实测） | X（cdn.syndication） | 实测 2026-12-15 | python-urllib | 返回 JSON：`__typename:Tweet`、`text`、`favorite_count`、`created_at`、`user` | L2 | 对 2093375835679977570 与 2115956723324440830 均返回；**非文档化接口**，可能随时变化；不保证可用性 |
| S15 | TikTok Terms of Service | https://www.tiktok.com/legal/page/row/terms-of-service/en | 官方条款 | TikTok | 页面无日期 | python-urllib + 文本抽取 | 禁止 "use automated scripts to collect information from or otherwise interact with the Services"；内容不得下载复制 | L2 | 原文 "...use automated scripts to collect information from or otherwise interact with the Services"；"Use of the TikTok Content ... for any purpose not expressly permitted ... is strictly prohibited" |
| S16 | TikTok for Developers — Embed Videos | https://developers.tiktok.com/docs/en/embed-videos | 官方文档 | TikTok | 页面标注 Last updated 2026-11-26 | python-urllib + 文本抽取 | oEmbed：`GET /oembed?url=...`，响应 "follows the specification of https://oembed.com/"；Embed Videos 将被弃用，推荐 Embed Player | L2 | 原文 "Embed Videos will be deprecated soon ... We recommend using Embed Player"；与实测 oEmbed 返回 HTML 不一致（见 s5-reachability.md） |
| S17 | TikTok for Developers — Research API | https://developers.tiktok.com/products/research-api | 官方文档 | TikTok | 页面无日期 | python-urllib + 文本抽取 | 仅限美/欧/加/巴西合格研究者；需机构隶属；非营利学术用途 | L2 | 原文 "Qualified researchers in the U.S., Europe, Canada, and Brazil can apply to study public data about TikTok content and accounts"；"Academic institutions in the U.S., EEA, UK, Canada, or Switzerland; or Not-for-profit ... in the EU" |
| S18 | TikTok for Developers — Display API Overview | https://developers.tiktok.com/doc/display-api-overview | 官方文档 | TikTok | 页面标注 Last updated 2026-11-26 | python-urllib + 文本抽取 | 仅显示用户自己的 TikTok Profile / Self-Selected Videos / Recent Videos | L2 | 原文 "Display User's TikTok Profile / Display User's Self-Selected TikTok Videos / Display User's Recent Videos"（即授权用户自己的数据） |
| S19 | Douyin Open Platform（开放平台文档首页） | https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/overview | 官方文档 | 抖音开放平台 | 页面无日期 | python-urllib（HTTP 200，但正文为 JS 渲染，文本长度仅 267） | 抖音有开放平台/授权体系；但本次**未取到可读条款文本** | L2（仅存在性/HTTP） | **内容未取到**（SPA 外壳），不支持任何具体条款结论；见"受阻" |
| S20 | 抖音 robots.txt | https://www.douyin.com/robots.txt | 官方文件 | 抖音 | 动态 | python-urllib | 列出白名单爬虫；对 Baiduspider 禁 `/video/` `/note/` `/search/` 等；站点地图存在 | L2 | 内容取到 1044 字节；有 `User-agent: deepseekbot` 等 |
| S21 | B站 robots.txt | https://www.bilibili.com/robots.txt | 官方文件 | 哔哩哔哩 | 动态 | python-urllib | 只禁 `/medialist/detail/`、`/index.html`、多语言首页；**未禁 `/video/`** | L2 | 430 字节原文 |
| S22 | oEmbed 规范 | https://oembed.com/ | 开放规范 | oEmbed 社区（规范托管于 oembed.com / GitHub） | 页面无日期 | python-urllib + 文本抽取 | oEmbed 的用途、格式、discovery 方式（`<link rel="alternate" type="application/json+oembed">` 或 Link header） | L2 | 原文 "The simple API allows a website to display embedded content ... without having to parse the resource directly" |
| S23 | Chrome for Developers — Changes to remote debugging switches to improve security | https://developer.chrome.com/blog/remote-debugging-port | 官方博客 | Will Harris（Chrome 团队） | 2025-03-17 | python-urllib + 文本抽取 | Chrome 136 起 `--remote-debugging-port`/`-pipe` 不再对默认数据目录生效，必须配 `--user-data-dir` | L2 | 原文 "from Chrome 136 we're making changes ... These switches will no longer be respected if attempting to debug the default Chrome data directory. These switches must now be accompanied by the --user-data-dir switch"；并解释攻击者用远程调试端口窃取 cookie 的历史 |
| S24 | Playwright — browserType API（launchPersistentContext / connectOverCDP） | https://playwright.dev/docs/api/class-browsertype | 官方文档 | Microsoft Playwright | 当前文档 | python-urllib + 文本抽取 | `launchPersistentContext(userDataDir)` 持久会话；`connectOverCDP` 连接已运行浏览器（"significantly lower fidelity"） | L2 | 原文 "Launches browser that uses persistent storage located at userDataDir"；"Connecting over the Chrome DevTools Protocol is only supported for Chromium-based browsers"；"This connection is significantly lower fidelity..." |
| S25 | Model Context Protocol — 官方简介 | https://modelcontextprotocol.io/docs/getting-started/intro | 官方文档 | MCP 项目（Anthropic 发起） | 页面无日期 | python-urllib + 文本抽取 | MCP 是开放协议，连接 AI 应用与外部数据/工具；"USB-C port for AI applications" | L2 | 原文 "an open-source standard for connecting AI applications to external systems"；可接数据源、工具、工作流 |
| S26 | yt-dlp 仓库 README（源码） | https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/README.md | 真实源码 | yt-dlp 项目 | master，2026-12-15 访问 | python-urllib | 支持 thousands of sites；`--cookies-from-browser` 用于解密 Chromium 系 cookie；extractor 持续修 | L2 | 原文 "a feature-rich command-line audio/video downloader with support for thousands of sites" |
| S27 | yt-dlp LICENSE（源码） | https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/LICENSE | 真实源码 | yt-dlp 项目 | master | python-urllib | Unlicense（public domain） | L2 | 原文 "This is free and unencumbered software released into the public domain" |
| S28 | yt-dlp supportedsites.md（源码） | https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/supportedsites.md | 真实源码 | yt-dlp 项目 | master | python-urllib | 明确列出 TikTok / Douyin / BiliBili / twitter 等 extractor | L2 | 检索到 `TikTok`、`Douyin`、`BiliBili`、`twitter` 等条目 |
| S29 | yt-dlp issue #17604 | https://github.com/yt-dlp/yt-dlp/issues/17604 | 真实 issue | 社区（BlindboyC） | 2026（"worked Aug 31, broken Sep 1"） | python-urllib + 文本抽取 | TikTok extractor "Unexpected response from webpage request" 仍 open | L2 | 本次实测 TikTok 也报同款错（见 s5-reachability.md §3）；issue 状态 open |
| S30 | yt-dlp issue #18045 | https://github.com/yt-dlp/yt-dlp/issues/18045 | 真实 issue | 社区（Magnarks） | 2026（访问时 open） | python-urllib + 文本抽取 | TikTok cookies 只在 UA 与导出浏览器一致时有效 | L2 | 标题原文；说明 cookie/UA 依赖，匿名不可依赖 |
| S31 | gallery-dl README（源码） | https://raw.githubusercontent.com/mikf/gallery-dl/master/README.rst | 真实源码 | mikf / gallery-dl | master | python-urllib | 命令行图片/图集下载器；支持站点见 supportedsites | L2 | 原文 "a command-line program to download image galleries and collections from several image hosting sites" |
| S32 | gallery-dl supportedsites.md（源码） | https://raw.githubusercontent.com/mikf/gallery-dl/master/docs/supportedsites.md | 真实源码 | mikf / gallery-dl | master | python-urllib | TikTok：Avatars/Likes/Posts/User Posts/Stories 等，需 Cookies；Twitter：Search Results/Timelines 等，需 Cookies；**Bilibili 仅 Articles（专栏），不含视频**；**无 Douyin** | L2 | 原文表格：`TikTok ... Cookies`；`Twitter ... Cookies`；`Bilibili ... Articles, User Articles, User Article Favorites` |
| S33 | Instaloader README（源码） | https://raw.githubusercontent.com/instaloader/instaloader/master/README.rst | 真实源码 | instaloader | master | python-urllib | 仅 Instagram；下载公开与私有 profile、hashtags、stories、feeds、saved media、comments、geotags、captions | L2 | 原文 "downloads public and private profiles, hashtags, user stories, feeds and saved media ... comments, geotags and captions"；与我们的目标平台（X/YouTube/GitHub/B站/抖音/TikTok）**不重合** |
| S34 | snscrape README（源码） | https://raw.githubusercontent.com/JustAnotherArchivist/snscrape/master/README.md | 真实源码 | JustAnotherArchivist | master | python-urllib | 支持 Facebook/Instagram/Mastodon/Reddit/Telegram/Twitter/VKontakte/Weibo；无 YouTube/B站/抖音/TikTok | L2 | Python >= 3.8；PyPI 最新 0.7.0.20230622（2023） |
| S35 | PyPI — snscrape | https://pypi.org/project/snscrape | 官方包索引 | PyPI | 0.7.0.20230622 | domain_search(pypi) | 版本停留在 2023-06-22 | L2 | 长期未更新；不建议作为 v2 依赖 |
| S36 | PyPI — gallery-dl | https://pypi.org/project/gallery-dl | 官方包索引 | PyPI | 1.32.22 | domain_search(pypi) | 版本/依赖（Python >=3.8） | L2 | 仍在维护 |
| S37 | GitHub Releases — yt-dlp | https://github.com/yt-dlp/yt-dlp/releases | 真实发布页 | yt-dlp | 2026-12-12 版本 | domain_search(github_releases) | 最新稳定版 2026.12.12（2026-12-13 发布） | L2 | 与本地 2026.10.26 差距 2 个月——extractor 修复频繁 |
| S38 | GitHub repository — NanmiCoder/MediaCrawler（网页） | https://github.com/NanmiCoder/MediaCrawler | 真实仓库页 | NanmiCoder | 页面原文 "This repository was archived by the owner on Dec 8, 2026. It is now read-only."；页面 JSON `isArchived: true`、`visibilityLabel: "Public archive"` | python-urllib | 仓库已归档（2026-12-08，owner 自己归档），只读 | L2 | **归档**；不作为依赖；也提醒"多平台爬虫框架"的可持续性风险（第三方博客称 12-05 归档，与页面原文 12-08 不符，以页面为准） |
| S39 | GitHub repository — browser-use/browser-use | https://github.com/browser-use/browser-use | 真实仓库页 | browser-use | 访问 2026-12-15 | platform_search(github) | 123,509 stars；描述 "Stealth browser infrastructure for AI agents. 90.5% through bot walls on Stealth Bench V2" | L2 | **其定位正是"穿墙"**，与我们的合规底线相悖；只作为"像人一样"的另一条路线证据 |
| S40 | Chrome DevTools Protocol（官方查看器） | https://chromedevtools.github.io/devtools-protocol/ | 官方规范 | Chrome DevTools 团队 | 当前 | python-urllib | CDP 协议域/方法的存在性入口（Runtime.evaluate、Target.* 等） | L2 | 仅确认规范页可达 |
| S41 | 抖音开放平台 总览（官方文档） | https://developer.open-douyin.com/docs/resource/zh-CN/dop/develop/openapi/overview | 官方文档 | 抖音开放平台 | 无 | python-urllib（200，正文 JS 渲染，仅有 267 字符文本） | 仅确认"存在开放平台" | L2（存在性） | **条款正文未取到**；不作具体结论 |
| S42 | 哔哩哔哩开放平台（官方文档） | https://open.bilibili.com/doc | 官方文档 | 哔哩哔哩开放平台 | 无 | web_search（线索）+ python-urllib（200，正文 10 字符） | 存在"开放平台/账号授权/需要申请权限+用户授权"的官方路径 | L2（弱） | 搜索结果摘要称部分文档写 "需要申请权限 需要用户授权"；**正文为 SPA，未取到条款原文**；只作"官方存在授权路径"的存在性证据 |

## 二、论文 / 学术来源（L2，摘要级）

| id | 标题 | URL | 平台/类型 | 作者/机构 | 日期 | 获取方式 | 用途 | 证据等级 | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| P1 | Beyond Browsing: API-Based Web Agents | https://doi.org/10.18653/v1/2025.findings-acl.577 | ACL Findings 2025 论文 | Yueqi Song, Frank F. Xu, Shuyan Zhou, Graham Neubig | 2025 | paper_get（摘要） | 有 API 时 API-based agent 优于纯浏览；Hybrid（API+browsing）几乎一致优于两者，WebArena 上比纯浏览绝对提升 24.0%、成功率 38.9% | L2 | 只读摘要；DOI 10.18653/v1/2025.findings-acl.577；被引 113（索引值） |
| P2 | Internal APIs Are All You Need: Shadow APIs, Shared Discovery, and the Case Against Browser-First Agent Architectures | https://arxiv.org/abs/2604.00694 | arXiv 预印本 | Lewis Tham, Nicholas Mac Gregor Garcia, Jungpil Hahn 等 | 2026-04 | paper_get（摘要） | 浏览器自动化慢且脆；站点 UI 后面的 first-party 内部接口可被"影子 API"复用；94 域实测 cached 950ms vs Playwright 3404ms（3.6× 均值、5.4× 中位） | L2 | 预印本未同行评审；只读摘要 |
| P3 | Interaction-Driven Browsing: A Human-in-the-Loop Conceptual Framework Informed by Human Web Browsing for Browser-Using Agents | https://www.semanticscholar.org/paper/1403af47c87394d30e019bd836b7ee367ded9977 | arXiv 论文 | Hyeonggeun Yun, Jinkyu Jang | 2025 | domain_search(scholar) 摘要 | "人机回环"的浏览器使用框架；支持"用户在环"设计思路 | L2 | 仅摘要级 |
| P4 | MCP / 协议类未单独列论文（见 S25） | — | — | — | — | — | — | — | 避免重复 |

## 三、视频 / X 帖子（必须有文字依据）

| id | 标题 | URL | 平台/类型 | 作者/机构 | 日期 | 获取方式 | 用途 | 证据等级 | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| V1 | Browser Use: This New AI Agent Can Do Anything (Full AI Scraping Tutorial) | https://www.youtube.com/watch?v=zGkVKix_CRU | YouTube 视频（Tech With Tim） | Tech With Tim | 页面 `lengthSeconds 1348`（22:28）；无发布日期字段（`upload_date` 未取到） | **描述文字**（从公开 watch 页 `ytInitialPlayerResponse.videoDetails.shortDescription` 提取，1030 字符）+ `platform_search(youtube)` 元数据（22:28 · 192,268 views） | 说明"浏览器 agent"教学视频实际讲什么：AI agent 控制浏览器购物/订票/结构化解析；视频章节从 "What is Browser Use" 到 "Sensitive Data/Passwords" | L2（文字依据=视频描述，不是字幕） | **字幕轨元数据可见（en asr + en-CA），但匿名 timedtext 下载返回 0 字节；用 yt-dlp 下载字幕触发 "Sign in to confirm you're not a bot"** ——因此本来源**没有字幕逐字稿**，不引用视频内具体说法；只引用描述文字 |
| V2 | 一个Skill 让 Agent 自动操作浏览器，告别重复枯燥任务 | https://www.bilibili.com/video/BV1aDKb6pEnJ | B站视频（技术爬爬虾） | 技术爬爬虾（mid 316183842） | pubdate 2026-07-21（epoch 1784616903 UTC） | **视频简介**（`api.bilibili.com/x/web-interface/view` 的 `desc`）+ 元数据（duration 543s、view 361475、like 29552） | 说明"浏览器 agent 共用同一个 Chrome、优化反复登录/内存/Token/速度"这一国产实践方向；工具 ego lite | L2（文字依据=视频简介） | **该视频无字幕**（`subtitle.subtitles: []`）；不引用视频内具体说法；只引用简介 |
| X1 | Eric Ciarla (@ericciarla) — "introducing firecrawl free keyless..." | https://x.com/ericciarla/status/2093375835679977570 | X 帖子 | Eric Ciarla（Firecrawl） | 2026-08-28T16:31:06Z | X oEmbed（publish.twitter.com）+ syndication tweet-result | 佐证"免费 keyless 的 search/scrape"在 2026 存在，但带厂商自评（"94.7% on simpleqa"）；**作为厂商自述，不作独立证据** | L2（帖子文本可核） | 原文："now your ai agents can search and scrape the web 100% free ... no api key, no signup"；厂商自评数字未核实 |
| X2 | Browser Use (@browser_use) — "install browser-harness to make their browser tool 2x faster" | https://x.com/browser_use/status/2115956723324440830 | X 帖子 | Browser Use | 2026-10-29T23:59:30Z | X syndication tweet-result + oEmbed | 佐证"给已有浏览器工具加 harness"这一实践；仅厂商自述 | L2（文本可核） | 原文见 syndication JSON `text` |

## 四、二手来源（只作线索，不单独支撑结论）

| id | 标题 | URL | 平台/类型 | 作者/机构 | 日期 | 获取方式 | 用途 | 证据等级 | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| T1* | dsh-free-search README（已装插件 1.2.2） | `C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-free-search\README.md` | 已安装插件文档（本机） | DDDMUC（dsh-free-search） | 1.2.2 | 本地读取 | 确认宿主已有 `platform_search` / `web_fetch` 质量链 / 两套代理（searchProxy/fetchProxy）/ 46 引擎回退 | L2（本机真实文件，但为第三方插件自述） | `package.json` 版本 1.2.2；`lib/index.js` 中 `TOOL_IDS` 含 `free_search_test/platform_search/video_search/advanced_search/multi_search/research/cache_search/domain_search/scholar_fulltext/scholar_citations` |
| T2* | 旧项目 `packages/adapters/src/cdp.js`（真实源码） | 仓库内 | 真实源码 | 本项目（旧版） | 旧版快照 | 本地读取（只读） | 已有 CDP 零依赖客户端、隐私闸门、登录墙检测（长文保险） | L2（真实源码） | `DEFAULT_CDP_PORT=9222`；`DEFAULT_ALLOW_HOSTS` 学术白名单；`detectInterstitial` 长正文 ≥1200 字符不判登录墙 |
| T3* | 旧项目 `packages/adapters/src/video.js` | 仓库内 | 真实源码 | 本项目（旧版） | 旧版快照 | 本地读取（只读） | 平台识别：youtube/bilibili/douyin/tiktok/x/vimeo；视频能力探测走 yt-dlp | L2（真实源码） | 抖音/TikTok/X 框架支持但历史未实测 |
| T4* | 旧项目 `packages/contracts/src/contracts.js` | 仓库内 | 真实源码 | 本项目（旧版） | 旧版快照 | 本地读取（只读） | Source 四种 kind；视频必须 `identifiers.platform`；Passage 三种定位符（page/timestamp/charRange） | L2（真实源码） | 通用获取的产物最终要落进这些实体；`RetrievedItem` 不能绕过契约直接写 kb |
| T5* | bilibili-API-collect — WBI 签名 | https://goooler.github.io/bilibili-API-collect/docs/misc/sign/wbi.html | 社区整理文档 | 社区（bilibili-API-collect 维护者） | 2026-11-03（页面时间） | web_search（摘要） | 说明 B站 Web 端部分查询接口需 `w_rid`/`wts` WBI 签名；缺失会返回 `v_voucher` | 二手（社区） | **非 B 站官方**；本次实测 B站搜索接口先 412、后带 Referer 200，印证风控存在 |
| T6* | BeatAPI — B站 412/WBI FAQ | https://docs.beatapi.io/zh/faq/bilibili-412-wbi-error | 厂商 FAQ | BeatAPI | 页面无日期 | web_search（摘要） | 412 常见诱因（机房 IP、默认 UA、缺 Referer、缺 buvid3）；-352 为 WBI 签名失败 | 二手（厂商） | 只作归因线索 |
| T7* | 知乎 — 爬虫与B站的"顶级智斗"——Wbi与其破解 | https://zhuanlan.zhihu.com/p/1961014749807513938 | 社区博客 | 知乎作者 | 页面无日期 | web_search（摘要） | WBI 的 MixinKey 生成（imgKey+subKey 拼接/重排/MD5） | 二手 | **不采用其"破解"做法**；仅用于理解风控机制 |
| T8* | yt-dlp issue #17407 / #17403 / #13214 / #14508 等（TikTok 解析失败系列） | https://github.com/yt-dlp/yt-dlp/issues/17403 等 | 真实 issue | 社区 | 2025–2026 | multi_search（摘要） | 佐证 TikTok extractor 长期不稳定、需要持续维护 | L2（issue 存在性） | 仅看标题/摘要，未逐条读全文 |
| T9* | Pipefetch — TikTok oEmbed API 指南 | https://pipefetch.com/guides/tiktok-oembed-api | 第三方指南 | Pipefetch | 页面称 Checked 2026-12-02 | web_search（摘要） | 称 oEmbed "needs no key/no app/no approval"、"returns no counts" | 二手 | 与我们的实测（返回 HTML）矛盾——以实测为准，并注明第三方说法 |
| T10* | 各家定价页（Exa / Tavily / Brave / Firecrawl） | https://exa.ai/pricing ; https://www.tavily.com/pricing ; https://brave.com/search/api/ ; https://docs.firecrawl.dev/introduction.md | 厂商官网 | 各厂商 | 访问 2026-12-15 | python-urllib + 文本抽取 | 对比成本（均为官网当页自述）：Exa Starter 含 $10 credits/月（约 2,500 Lite searches），Developer 起 $4/1k requests；Tavily Researcher 免费 1,000 credits/月、PAYG $0.008/credit；Brave 官网写 "Up to $20 in free calls every month"、$5 per 1,000 requests（含每月 $5 免费 credits）；Firecrawl 文档写 keyless 可试（无 key、更低 rate limit）；Firecrawl keyless 本机网络被挡 | L2（官网自述） | 数字为各官网 2026-12-15 页面所见；配额可能变动；**不要把它当长期承诺** |
| T11* | Scrapfly / Bright Data / 2Captcha / Scrapeless 等 AI browser / anti-bot API 厂商页 | 多个 | 厂商页 | 各厂商 | 访问 2026-12-15 | web_search（摘要） | 了解"云端浏览器 + 穿墙"的第三方服务形态 | 二手/营销 | **明确不采用**：它们的存在与卖点正是"绕过 bot wall"；与本项目"不绕过验证码/登录墙"的底线冲突 |
| T12* | MCP 生态 / dsh-free-search 的 `research` 工具（实测输出） | 工具输出 | 实测 | 本机 | 2026-12-15 | 调用 `research` | 自报 `_evidence: low`，提示"insufficient evidence"，抓取页面多数无关 | L1/L2（工具自述） | 说明"自动研究"工具不能替代人工筛源 |

## 五、受阻 / 未取到（如实列出）

| id | 对象 | 原因 | 影响 |
|---|---|---|---|
| B1 | 抖音开放平台条款正文 | SPA，`urllib` 取到 954 KB HTML 但正文文本仅 267 字符（JS 渲染） | 不能用抖音开放平台条款做具体合规结论；只能确认"有开放平台" |
| B2 | 哔哩哔哩开放平台文档正文 | SPA，正文仅 10 字符 | 同上；只能确认"有账号授权/申请权限的官方路径"（来自搜索摘要） |
| B3 | YouTube 字幕逐字稿 | yt-dlp `writesubtitles` 触发 "Sign in to confirm you're not a bot"；watch 页 `captionTracks` 可见但 `timedtext` 匿名返回 0 字节 | V1 只能引用**视频描述**，不能引用视频内容；需要用户已登录会话（CDP）或 `--cookies` 才可能拿到字幕 |
| B4 | B站视频字幕 | `x/player/v2` 返回 `subtitle.subtitles: []`（该视频无字幕轨） | V2 只能引用简介；需 AI 字幕/ASR 另论 |
| B5 | TikTok oEmbed JSON | 实测返回 `text/html` 页面而非 JSON | 与官方 Embed 文档不一致；未定位是地区/风控/参数问题 |
| B6 | X 搜索（platform_search x） | 需要 Grok Build 登录（`~/.grok/auth.json not found`） | X 发现层在未登录时不可用；只能靠用户给 URL / oEmbed / syndication |
| B7 | GitHub 代码搜索 API | 匿名 401；后续 403 rate limit | 代码级检索需要用户 token（PAT） |
| B8 | YouTube RSS | 503 Service Unavailable（重试一次仍 503） | 频道 RSS 本次不可用 |
| B9 | 抖音/TikTok 登录后实际页面 | 未启动带调试端口且已登录的浏览器（遵守"不替用户启动"） | 只推断"需用户会话"，**未实测** |
| B10 | 各家官方 API 的免费额度细节（X API 免费 credits） | 页面有 "Free credits" 导航，未取到具体数字 | 未给出 X API 具体价格 |

## 六、证据表：结论 → 证据

| 结论 | 证据（id） | 级别 |
|---|---|---|
| 有官方 API 时应优先 API；Hybrid 优于纯浏览 | P1（ACL Findings 2025 摘要）、P2（arXiv 预印本摘要） | L2 |
| 平台 ToS 普遍禁止未授权 scrape/automated access | S3（YouTube ToS）、S11（X ToS）、S15（TikTok ToS）、S2（YouTube 政策）、S9（GitHub AUP） | L2 |
| GitHub 是唯一"匿名 API 基本够用"的平台（60/h；搜索 10/min；代码搜索需认证） | S7、S8、S9 | L2 |
| YouTube 匿名可拿元数据/oEmbed/页面内嵌数据，但字幕下载要登录态且 RSS 本次 503 | S1–S6 + 探针 s5-reachability.md §2 | L2 |
| TikTok 匿名不可靠（oEmbed 返回 HTML；yt-dlp 解析失败；官方 API 要么授权自己的数据要么限合格研究者） | S15–S18、S29、S30 + 探针 | L2 |
| B站 Web 查询接口有 WBI 签名风控；搜索接口 412 时好时坏；视频元数据接口匿名稳定 | T5、T6 + 探针 | L2（实测）+ 二手 |
| 抖音匿名页面是空壳；yt-dlp 要求 cookies；官方开放平台存在但条款取不到 | S19、S20 + 探针 | L2（实测）+ 受阻 |
| X 文本可通过 oEmbed / syndication 读；ToS 禁止未经许可的 crawling/scraping；官方 API 为 pay-per-use | S11–S14 | L2 |
| CDP 连用户浏览器是"高权限"操作：Chrome 136+ 已限制默认 profile 的调试端口；Playwright 自己说 connectOverCDP 保真度低 | S23、S24 + T2（旧 cdp.js） | L2 |
| MCP 是标准化的"工具/数据接入"协议，适合作为发现层的可选外部来源；但外部 MCP 服务需用户自配 | S25 | L2 |
| 开源抽取器：yt-dlp 覆盖最广但高频修；gallery-dl 偏图片且 B站只有专栏；instaloader 仅 Instagram；snscrape 停更在 2023；MediaCrawler 已归档 | S26–S38 | L2 |
| 成本：发现层可走宿主已有免费引擎；付费 API 仅作可选（Firecrawl/Exa/Tavily/Brave） | T10、T1 + 探针 s5-discovery.md | L2（官网自述）+ L1/L2（实测） |
