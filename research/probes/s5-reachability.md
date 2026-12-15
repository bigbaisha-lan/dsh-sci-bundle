# S5 探针 · 平台可达性（GitHub / YouTube / B站 / 抖音 / TikTok / X）

> 日期：2026-12-15（Asia/Shanghai），13:22–13:47 执行
> 执行：s5-retrieval
> 环境：系统 proxy `127.0.0.1:7897`；Python 3.14.3；Node v24.14.0；yt-dlp 2026.10.26（Python 模块与 CLI 均为该版本）
> 方法：**只读**、无登录、不绕过验证码/登录墙、不批量；每类平台只打 1–3 个公开 URL；用 Python `urllib`（读系统代理）与 Node 内置 `fetch`（不走系统代理）分别测试以复现旧坑。
> 说明：`www.youtube.com`、`www.tiktok.com`、`x.com` 在本机 Node 直连时 `ECONNRESET` / 超时，**必须走代理**；`api.github.com`、`api.bilibili.com` 直连可通。

## 1. 基础环境（命令可复现）

```powershell
# 系统代理状态
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' | Select-Object ProxyEnable,ProxyServer
# => ProxyEnable 0 (13:22) -> 1 (13:33 后) ; ProxyServer 127.0.0.1:7897
# Python 看到系统代理
python -c "import urllib.request; print(urllib.request.getproxies())"
# => {'http': 'http://127.0.0.1:7897', 'https': 'http://127.0.0.1:7897', 'ftp': ...}
# Node 不走系统代理（复现旧坑）
node -e "fetch('https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ&format=json',{signal:AbortSignal.timeout(15000)}).then(r=>r.text()).then(t=>console.log('OK',t.length)).catch(e=>console.log('ERR',e.cause?.code||e.message))"
# => ERR ECONNRESET
# Node 显式给环境变量 + NODE_USE_ENV_PROXY=1 后可通
$env:NODE_USE_ENV_PROXY='1'; $env:HTTPS_PROXY='http://127.0.0.1:7897'
node -e "... same fetch ..."  # => OK len 868
# CDP 端口
Get-NetTCPConnection -State Listen -LocalPort 9222 -ErrorAction SilentlyContinue
# => 无监听（0 条）
Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -match 'remote-debugging' }
# => 仅见旧测试 headless Edge --remote-debugging-port=9333 / copylee-academic 的 --remote-debugging-port=0，均不是用户会话的 9222
```

## 2. Python `urllib` 走系统代理的平台探测

> 全部 GET，`User-Agent` 为普通桌面 Chrome 字符串，未带登录 Cookie；超时 20–30 s；每站 1–3 个 URL。

| 平台 | URL | 结果 | 读到的内容（摘要） |
|---|---|---|---|
| GitHub | `https://api.github.com/zen` | 200，`Responsive is better than fast.` | 公开 API 无需登录 |
| GitHub | `https://api.github.com/repos/yt-dlp/yt-dlp` | 200，6775 B JSON | 仓库元数据 |
| GitHub | `https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/README.md` | 200，181061 B | 官方 README 全文可读 |
| GitHub | `https://github.com/yt-dlp/yt-dlp` | 200，1.18 MB HTML（含 `markdown-body` README） | 网页可读 |
| GitHub | `https://api.github.com/search/repositories?q=browser-use+ai+agent` | 200，`total_count:486` | 搜索 API 匿名可用（限速 10 req/min，见第 3 节） |
| GitHub | `https://api.github.com/search/code?...` | 401（未登录）→ 后来 403 rate limit | **代码搜索必须认证** |
| YouTube | `https://www.youtube.com/oembed?url=...&format=json`（用 dQw4w9WgXcQ 与 zGkVKix_CRU） | 200，868/881 B JSON | title/author_name/author_url/type/width/height/thumbnail_url |
| YouTube | `https://www.youtube.com/` | 200，150 KB HTML | 首页可读 |
| YouTube | `https://www.youtube.com/watch?v=zGkVKix_CRU&hl=en` | 200，约 1.5 MB HTML；含 `ytInitialPlayerResponse` | 可解析 `videoDetails`（title/author/lengthSeconds/viewCount/shortDescription）与 `captionTracks`（en asr + en-CA） |
| YouTube | `https://www.youtube.com/api/timedtext?...&fmt=json3` | 200 但 **0 字节**（`text/html`） | **字幕轨地址可见但匿名下载被拒**（不是验证码；返回空体） |
| YouTube | `https://www.youtube.com/results?search_query=browser+use+ai+agent+scraping` | 200，`ytInitialData` 可解析 | 搜索结果 16 条（videoId/title/owner） |
| YouTube | `https://www.youtube.com/feeds/videos.xml?channel_id=...` | **503 Service Unavailable** | RSS 本次不可用 |
| YouTube | `https://www.youtube.com/robots.txt` | 200 | `User-agent: * Disallow: /api/ /comment /feeds/videos.xml /results ...` |
| B站 | `https://api.bilibili.com/x/web-interface/view?bvid=BV1aDKb6pEnJ` | 200 JSON，`code:0` | 标题、owner、desc、duration、stat、`pages[].asr_language:"cmn"`、`subtitle.list:[]` |
| B站 | `https://api.bilibili.com/x/player/v2?bvid=...&cid=...` | 200 JSON，`code:0`，`subtitle.subtitles:[]` | 该视频**无可用字幕**（AI 字幕未暴露） |
| B站 | `https://www.bilibili.com/` | 200，约 160 KB HTML | 首页可读 |
| B站 | `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=AI%20agent%20浏览器自动化&page=1` | 13:28 曾 **412 Precondition Failed**；13:44 带 `Referer: https://www.bilibili.com/` 后 **200，code 0，20 条** | **同一接口时好时坏**，取决于 Referer/IP 风控；不是稳定 API |
| B站 | `https://www.bilibili.com/video/BV1aDKb6pEnJ` | 200，46 KB HTML；无 `__INITIAL_STATE__`、无 meta description | 详情未 SSR，需 JS 渲染或走 API |
| B站 | `https://www.bilibili.com/robots.txt` | 200 | 只禁止 `/medialist/detail/`、`/index.html`、多语言首页；**未禁止 `/video/`** |
| 抖音 | `https://www.douyin.com/` | 200，约 73 KB，`<body></body>` + JS 混淆 | **无可用正文**，是空壳 + 反爬脚本 |
| 抖音 | `https://www.douyin.com/video/7717687426851933467` | 200，72.9 KB，`<body></body>`，无验证字样 | 公开页**拿不到正文**（空壳 + JS） |
| 抖音 | `https://www.douyin.com/robots.txt` | 200 | 仅列允许的爬虫（Googlebot/Bingbot/…/deepseekbot）；对 Baiduspider 禁 `/video/`、`/note/`、`/search/` 等；未给通用 * 规则 |
| TikTok | `https://www.tiktok.com/` | 200，150 KB HTML | 首页可读 |
| TikTok | `https://www.tiktok.com/oembed?url=...` | 200 但 `content-type: text/html`，86 KB 页面（按 URL 参数两种写法都是 HTML） | **oEmbed 实际返回嵌入页而不是 JSON**（与官方文档"返回 oEmbed JSON"不符，见下） |
| TikTok | `https://www.tiktok.com/@tiktok/video/7106594312292453675` | 200，86 KB HTML，无 `playCount`、无 `__UNIVERSAL_DATA_FOR_REHYDRATION__` | 页面正文不可直接解析；无结构化数据 |
| TikTok | `https://www.tiktok.com/embed/v2/7106594312292453675` | 200 HTML，无 `playCount`，有 `desc` 字样 | 嵌入页也不含可用的视频统计 |
| TikTok | `https://www.tiktok.com/robots.txt` | 200 但 `text/html`（86 KB 页面，不是 robots 文本） | robots 端点返回页面 |
| X | `https://x.com/` | 200，47.7 KB HTML（zh-cn） | 首页可读 |
| X | `https://x.com/jack/status/20` | 200，128.7 KB；页面含 "log in" 与推文文本（HTML 里可见） | 公开帖页在匿名下**能看到 oEmbed 级内容**，但带登录墙元素 |
| X | `https://publish.twitter.com/oembed?url=https://x.com/jack/status/20` | 200，630 B JSON | url/author_name/author_url/html/width/height/type/cache_age/provider |
| X | `https://cdn.syndication.twimg.com/tweet-result?id=20&lang=en&token=abc` | 200，920 B JSON | `__typename:Tweet`, text, favorite_count, created_at, user |
| X | `https://x.com/robots.txt` | 200 | Google/Bing 针对特定参数放行，`User-agent: *` 有规则（详见原文） |
| 通用 | `https://html.duckduckgo.com/html/?q=yt-dlp+oembed` | **202**，15 KB HTML（反爬挑战页样式，不是结果页） | 200/202 ≠ 有结果（旧坑复现） |

## 3. yt-dlp 实测（2026.10.26，本地 Python 模块）

```python
opts = {"quiet": True, "skip_download": True, "proxy": "http://127.0.0.1:7897"}
yt_dlp.YoutubeDL(opts).extract_info(url, download=False)
```

| 平台/URL | 结果 |
|---|---|
| YouTube `zGkVKix_CRU` | **第一次成功**（t=6.4s）：`availability: public`，duration 1348，`subtitles: ['en-CA']`，`automatic_captions` 含 en 等；标题 "Browser Use: This New AI Agent Can Do Anything (Full AI Scraping Tutorial)" |
| YouTube 同一视频，紧接的 `writesubtitles` 下载 | **失败**：`Sign in to confirm you're not a bot. ... Use --cookies-from-browser or --cookies`（此时未下载任何内容；仅下载字幕轨） |
| YouTube 再试 `extractor_args youtube:player_client=["web_safari","tv"]` | 仍 `Sign in to confirm you're not a bot` |
| B站 `BV1GJ411x7h7` | 成功：title/uploader/duration 212.393，`subtitles: []`，`automatic_captions: []` |
| TikTok `@tiktok/video/7106594312292453675` | **失败**：`[TikTok] Unexpected response from webpage request` |
| X `x.com/jack/status/20` | **失败**：`[twitter] No video could be found in this tweet`（该推文本来就无视频；但 yt-dlp 支持 X 视频） |
| 抖音 `douyin.com/video/7717687426851933467` | **失败**：`[Douyin] ... Fresh cookies (not necessarily logged in) are needed` |

**结论**：
- yt-dlp 对 YouTube 元数据与字幕**时好时坏**：本次同一视频"先成功后失败"，并被明确要求登录 Cookie；匿名直取不可靠。
- B站元数据稳定、字幕经常为空（需看视频是否有 CC 或 AI 字幕）。
- TikTok/抖音在匿名下不可用（TikTok 是解析失败；抖音明确要求 cookies，连"新鲜 cookies"都只是必要条件）。
- X 的 yt-dlp 只用于视频；X 文本帖不是它的强项。

## 4. 公开信息抽取的可用面（无需登录）

| 平台 | 无需登录可读 | 需要用户会话（CDP/登录态） | 受阻 |
|---|---|---|---|
| GitHub | REST API（60 req/h 匿名；搜索 10 req/min 匿名）、网页、raw README | 代码搜索、私有仓库、GraphQL | 匿名代码搜索 401 |
| YouTube | oEmbed、watch 页 `ytInitialPlayerResponse`（title/author/描述/字幕轨元数据）、搜索结果页 `ytInitialData` | 字幕轨匿名下载、部分播放客户端、`cookies` 场景 | timedtext 空体；yt-dlp 触发 "not a bot" |
| B站 | `x/web-interface/view`、`x/player/v2`（字幕列表）、`robots.txt` | 需要 WBI 签名（`w_rid`/`wts`）的搜索/列表接口、字幕文件 | 搜索 API 曾 412；字幕为空 |
| 抖音 | 基本无（首页/详情都是空壳 + JS 混淆） | 登录后 CDP 可见页面、或开放平台授权 | 匿名仅 robots/HTML 壳 |
| TikTok | 首页 HTML、分享页 HTML（内容不一定可解析） | 登录后 CDP、或官方 Display/Research API | oEmbed 返回 HTML；yt-dlp 解析失败 |
| X | 首页、公开帖 HTML 内嵌文本、oEmbed（publish.twitter.com）、syndication tweet-result | 搜索/时间线/需登录可见的内容；官方 API | `platform_search(x)` 需 Grok Build 登录 |

## 5. 未验证 / 受阻（如实列出）

1. **抖音视频内容**：匿名只能拿到空壳；未使用任何登录态，因此"抖音需要登录后 CDP 可读"只是**由页面结构推断**，未实测（未启动带调试端口的登录浏览器）。需要用户配合：`msedge --remote-debugging-port=9222 --user-data-dir=...\_edge_profile` 自行登录后再测。
2. **TikTok 视频数据**：匿名 oEmbed 返回 HTML，与官方文档不符（官方 Embed Videos 文档说 oEmbed 返回 oEmbed 规范 JSON）；可能是地区/风控导致。未用 API key、未登录。
3. **X 搜索**：`platform_search(x)` 需要 Grok Build 登录；未验证官方 API（需付费）。
4. **YouTube RSS**：503，未继续重试。
5. yt-dlp **视频下载与 ASR** 本次未做（不需要，旧项目已有）。
6. 微博、小红书、快手等未列为目标平台，未测。
7. 2026-12-15 13:22–13:31 期间全站不可达是**代理端口断开**导致（`ProxyEnable=0`），不是平台封锁；13:33 代理恢复后复测通过。这个时间窗内的失败不应写成"平台不可达"。

## 6. 可重复性

- 所有 URL 与查询见上表；用 `python -c` 或 `Invoke-WebRequest -UseBasicParsing` 即可复现。
- yt-dlp 探针脚本的核心 6 行见 §3；`--skip-download --dump-single-json` 也可。
- 注意：YouTube/TikTok/X 需要走代理（Python `urllib` 自动读系统代理；Node 需 `NODE_USE_ENV_PROXY=1` + `HTTPS_PROXY`）。
- 复测时应记录时间：本次 13:22–13:47。
