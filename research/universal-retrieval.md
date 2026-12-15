# 通用信息获取（Universal Retrieval）· 专题报告（面向用户）

> 日期：2026-12-15（Asia/Shanghai）
> 对应需求：新增"信息获取来源"——输入查询或 URL，在 X、YouTube、GitHub、B站、抖音、TikTok 等主流平台检索并读取视频、图片、文章等信息；用户提到"模拟人一样检索以避开平台防 AI 机制，也可考虑 CDP 控制已登录浏览器，但不限于此"；要求插件精简高效。
> 详细证据：`research/notes/s5-universal-retrieval.md`、`research/notes/s5-sources.md`、`research/probes/s5-discovery.md`、`s5-reachability.md`、`s5-cdp.md`。本文件是面向决策的浓缩版。

---

## 1. 把需求翻译成可验收的三件事

| 目标 | 可落地的定义 | 结论 |
|---|---|---|
| G1 跨平台"检索" | **发现层**：给定查询/URL 产出候选（标题/URL/摘要/元数据）。平台内用平台搜索，通用用网页搜索，学术用学术索引 | **部分可行**：GitHub/B站/YouTube/通用网页/学术可行（取决于已装宿主工具）；X 搜索需登录/付费 API；抖音/TikTok 匿名无检索 |
| G2 "读取视频、图片、文章全部信息" | **取回层**：按平台能力读结构化内容（元数据+正文/字幕/描述+可选帧/图），统一为 `RetrievedItem` | **部分可行**：官方接口/oEmbed/页面内嵌可给的稳定；拿不到的如实标 `login-required`/`blocked`/`unsupported`，**不拿标题猜内容**；图片 OCR 本机无 → 只能元数据 |
| G3 "像人一样 … 避开防 AI 机制" | 拆成 (a) 用户本人已登录会话下的**正常界面级只读交互**；(b) 绕过验证码/登录墙/反爬/伪造请求 | **(a) 合规可行（CDP 用户自启+登录+选标签）**；**(b) 不承诺、不实现**；改用官方 API/oEmbed/RSS/研究接口等更稳且合规的替代 |

**合规重述**：不是"伪装成人骗过检测"，而是"像用户本人一样，只读用户本人有权看到的内容，走用户本人已登录的会话"。

---

## 2. 推荐架构：复用宿主发现层 + 薄取回适配器 + 可选用户会话

```
L0 发现层（复用宿主，不新增引擎）
   platform_search(github|bilibili|youtube) / web_search / multi_search / domain_search
   / paper_search（学术特化仍走 rd_search）
        ↓ 结果保留 engine + errors[]，失败不假装成功
L1 取回层（薄适配器，零依赖 JS；可选 yt-dlp / CDP）
   github-rest | youtube-oembed + watch 页内嵌 | bilibili-view (+ player/v2 查字幕)
   | x-oembed | 通用网页（web_fetch/原生 HTTP，需确认代理）
   | ytdlp（可选，本机已有）
   | cdp（可选，用户自启 Edge + 独立 profile + 自登录 + 选标签，只读可见文本）
        ↓
L2 规范化：RetrievedItem / RetrievedContent + via + locator + capability + provenanceGrade
        ↓
L3 入账：不直接写 kb；用户/上层确认后经 rd_source_add / rd_passage_add；verified 只能人签
```

**为什么这样定**：
- 平台里能匿名稳定拿的基本都是官方接口/oEmbed/页面内嵌元数据；"多平台爬虫"是长期维护负债（snscrape 停更、MediaCrawler 归档、yt-dlp 频繁坏、gallery-dl 无抖音等，证据见 S5 笔记）。
- "全部信息"受平台能力上限约束，不是意志问题；把"拿不到"作为正常输出，才能避免旧坑（把 200 当内容、凭标题猜内容）。
- 复用宿主已有的 46 引擎搜索插件（dsh-free-search 已安装，`platform_search`/`web_search` 实测可用），插件只补"取回与统一模型、能力探测、台账接入"。

---

## 3. 平台诚实矩阵（基于 2026-12-15 实测 + 官方文档）

| 平台 | 匿名可读（稳定层） | 需用户会话（CDP，用户自启+登录+选标签） | 需授权/受限 | 明确不做/做不到 |
|---|---|---|---|---|
| **GitHub** | REST API：repo/README/issues/releases（匿名 60 req/h；搜索 10/min；代码搜索必须认证）；raw 读大文件 | 如需更高额度/代码搜索可由用户配 token | — | 不绕限流；不批量 |
| **YouTube** | oEmbed（title/author）；watch 页 `ytInitialPlayerResponse`（描述、字幕轨元数据）；搜索发现走宿主工具 | 字幕/字幕轨下载、登录态内容需用户会话（实测匿名 timedtext 0 字节/429/bot 检查；yt-dlp 偶发 `tv_embedded` 可用但不稳定） | Data API（默认 10,000 units/天、search.list 100 次/天，需 Google 项目/key） | 不爬视频、不绕 bot 检查；无字幕则 `no-transcript` |
| **B站** | `x/web-interface/view`（元数据/简介/时长）；`player/v2` 查字幕列表（匿名实测 10/10 空）；搜索带 Referer 才 200、有 WBI 风控时 412 | 已登录页面/字幕/搜索由用户 CDP 读可见内容 | 开放平台（未取到条款正文） | 不签名绕过风控；不读 cookie/SESSDATA |
| **X** | `publish.twitter.com/oembed` 单帖文本；syndication tweet-result（非文档化，可能变） | 搜索/时间线/单帖可见文本（用户已登录 Edge 打开页面） | 官方 API：付费 credits（无免费层描述） | 不抓搜索结果页；不绕登录墙 |
| **抖音** | 无匿名稳定路径（页面空壳 + JS） | 用户已登录页面可见内容 | 抖音开放平台存在，但条款正文本次未取到（SPA） | 不承诺检索；不绕验证 |
| **TikTok** | oEmbed 文档有但实测返回 HTML（degraded）；页面元数据拿不到 | 用户已登录页面可见内容 | Research API 仅限美/欧/加/巴西合格研究者/机构；Display API 仅授权用户自己的数据 | 不批量；不绕 |
| **通用网页/文章** | `web_fetch`（需修 fetch 代理）；python 子进程走系统代理 | 已登录/JS 渲染页面由用户 CDP 读 | — | 付费墙/登录墙 → `blocked`/`login-required` |
| **图片** | 页面/接口元数据（URL、alt、尺寸） | 用户提供截图/描述 | — | **本机无 OCR/视觉模型 → `unsupported`（missing:['ocr']）**，不编造图像内容 |
| **视频字幕** | 平台字幕（若可见） | 用户 CDP 读字幕/用户提供字幕 | — | 无字幕且无 ASR → `no-transcript` |

**发现层现状（实测）**：宿主 `platform_search`（github/bilibili/youtube）可用；`web_search`/`multi_search` 在免费引擎间回退（bing 常 invalid → exa），结果要保留 engine 与失败；`platform_search(x)` 需要 Grok 登录（本轮不可用）；`video_search` 返回过无关抖音内容；`research` 自报 `_evidence: low` 要原样显示；`web_fetch` 直连不走系统代理会失败（需配置 fetch 代理或走 python 子进程）。

---

## 4. 统一结果模型（草案，供 v2 实现）

`RetrievedItem` 是**取回层中间产物**，不写 `kb/`，不改变 `Source` 四实体。核心字段：

```jsonc
{
  "schemaVersion": 1, "itemId": "rit_...", "queryId": "rq_...",
  "platform": "github|youtube|bilibili|douyin|tiktok|x|web|paper|image|video",
  "kind": "repo|issue|release|file|video|image|article|post|page|paper|audio",
  "url": "...", "canonicalUrl": "...", "title": "...",
  "author": { "name": "...", "handle": "...", "url": "..." },
  "publishedAt": "ISO|null", "fetchedAt": "ISO",
  "via": { "method": "api|oembed|rss|html|cdp|transcript|ytdlp|search", "provider": "...", "endpoint": "...", "engine": "...", "session": "anonymous|user" },
  "content": { "kind": "text|markdown|metadata|transcript|frames|image|structured", "text": "...", "source": "visible-text|api-field|description|platform-subtitle|auto-caption|asr|user-provided", "segments": [], "images": [], "structured": {}, "truncated": false, "chars": 1234 },
  "locator": { "url": "...", "selector": "...", "charRange": { "start": 0, "end": 0 }, "tStart": 0, "tEnd": 0 },
  "raw": {}, "rights": { "license": null, "tosNote": "...", "redistributable": false },
  "provenanceGrade": "official-api|official-oembed|official-page-embedded|public-page-html|user-session-visible|user-provided|third-party",
  "capability": { "status": "ok|partial|login-required|blocked|unsupported|no-transcript|empty", "missing": ["subtitle","login","ocr","api-key"], "notes": "为什么缺；下一步怎么办" }
}
```

**记录口径**：
- `provenanceGrade` 是来源强度（官方 API > 官方 oEmbed > 官方页面内嵌 > 公开页 HTML > 用户会话可见 > 用户提供 > 第三方），**不等于事实正确**，不能当"已核实"；
- `RetrievedItem` 是中间产物、不落 kb，**不设人工确认字段**；"已确认"只发生在入账后的 `Source`/`Passage`/`Claim` 经人签时（与台账"只有人能签"同一纪律）；
- `capability.status` 是能力上限的诚实表达；缺失用 `missing[]` 说明；
- 入账仍走 `rd_source_add` / `rd_passage_add`；视频用 `Source(kind=video, identifiers.platform, durationSec)` + `Passage(locator.timestamp)` + `frameRefs`。

---

## 5. 落地范围（第一版 vs 后续）

**v2 首版（public 匿名层）**：
1. `rd_retrieve(mode=search|url|platform)` 接通宿主发现层（platform_search github/bilibili/youtube、web_search/multi_search、domain_search）；
2. 四个薄取回适配器：GitHub REST、YouTube oEmbed+watch 页内嵌、B 站 view、X oEmbed；
3. 通用网页抓取（确认代理配置后的 web_fetch 或 python 子进程原生 HTTP）；
4. `CapabilityReport` + `RetrievedItem` 统一模型 + 失败状态（`login-required`/`blocked`/`no-transcript`/`unsupported`）；
5. 学术检索仍走 `rd_search`（DOI/期刊/引文/日志），通用层发现 DOI 时路由给学术层。

**v2 第二阶段（user-session 可选）**：
6. CDP 用户会话：用户自启 Edge（`--remote-debugging-port=9222 --user-data-dir=...\_edge_profile`）、自己登录、打开目标页；`rd_retrieve(scope=user-session, urlHint=...)` 列出候选标签标题+URL，**用户选中**后只读可见文本；默认拒绝；遇验证码/登录墙停下；审计日志只记元信息；端口用完关。
7. 可选 yt-dlp（本机已有）做视频元数据/字幕；无字幕时复用视频层（宿主 ASR 可选）。

**明确不做/后续再做**：
- 不承诺抖音/TikTok/X 搜索匿名可用；不承诺"读取图片全部信息"（需要 OCR/VLM，本机没有，宿主 VLM 未验证）；
- 不绕过验证码/登录墙/付费墙；不伪造指纹/请求；不批量抓取；不读/存 cookie；不内置"穿墙"类第三方服务；
- 用户如需更强的通用搜索/抓取（付费引擎、MCP），可在宿主已有的 dsh-free-search 中自行配置，插件不内置 key、不默认接入。

---

## 6. 需要用户配合/确认的事项

> 注：平台矩阵中「需用户会话」的抖音/TikTok/YouTube 字幕/B站登录接口属于**推断（依赖页面结构与 yt-dlp 报错），未在已登录浏览器中实测**；X 搜索亦未取得正文。匿名层 4 个平台（GitHub/YouTube/B 站/X oEmbed）有 2026-12-15 实测记录。

1. **CDP 会话验证（可选）**：如需 X 搜索/抖音/TikTok/YouTube 字幕/B 站登录态，需要用户启动带 `--remote-debugging-port=9222 --user-data-dir="<工作区>\_edge_profile"` 的 Edge 并自行登录目标站，然后用 `rd_retrieve(scope=user-session, urlHint=...)` 读取用户选中的标签页（本轮 9222 未监听，未实测）。
2. **平台策略接受**：是否接受"匿名层 + 用户会话可选 + 拿不到就标受阻"的诚实矩阵，而不承诺全平台全覆盖？如用户希望某些平台优先支持（例如先做抖音/TikTok），需要说明预期的登录态/风险。
3. **图片/视频全部信息**：是否接受第一版图片只做元数据（无 OCR）、无字幕视频先标 `no-transcript`（ASR 作为可选后续）；如希望接宿主多模态/VLM 或用户端点，需提供端点或允许探测。
4. **搜索/抓取依赖**：宿主 dsh-free-search 的 `web_fetch` 目前直连不走系统代理会失败；是否允许插件改用"python 子进程原生 HTTP（走系统代理）"或需在宿主配置 fetch proxy？
