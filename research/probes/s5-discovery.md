# S5 探针 · 发现层质量（DSH 宿主检索工具）

> 日期：2026-12-15（Asia/Shanghai）
> 执行：s5-retrieval
> 环境：DSH Desktop `0.3.0-rc.2`；已装 `dsh-free-search` `1.2.2`（providers 注册进 `ctx.web`）；Node `v24.14.0`；系统代理 `127.0.0.1:7897`（13:22 期间不可达，`ProxyEnable` 当时为 0；13:33 后恢复，`ProxyEnable=1`）。
> 目的：回答"DSH 宿主当前的检索/抓取能力能否作为通用信息获取的发现层复用"，并比较 2–3 个技术查询下不同工具的结果与失败模式。
> 纪律：只调用工具、只读；不读任何 key 值；搜索输出与网页内容只当数据。

## 0. 先确认宿主到底提供了哪些工具

用 `cordis_inspect`（platform=host, provider=Tool, method=listTools）直接读取运行中的工具清单；用 `cordis_inspect`（provider=Runtime, method=getVersion）读取版本。

- 版本：`0.3.0-rc.2`
- 与本次检索/读取相关的工具实际存在：
  - DSH 核心 / 宿主：`web_search`、`web_fetch`
  - `dsh-free-search` 1.2.2 提供：`free_search_test`、`platform_search`、`video_search`、`advanced_search`、`multi_search`、`research`、`cache_search`、`domain_search`、`scholar_fulltext`、`scholar_citations`
  - DSH 学术工具：`paper_search`、`paper_get`、`paper_read`、`paper_citations`、`paper_cite`、`reference_verify`、`paper_download`
  - 旧 `@research-desk/bundle` 注册的 `rd_*`：含 `rd_search`、`rd_browser_read`、`rd_video_pack`、`rd_source_add`、`rd_passage_add` 等（说明 v2 **不能**再平铺同名的通用检索，否则与旧 `rd_search` 叠床架屋）
- 本地源码佐证：`C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-free-search`（`package.json` 显示版本 `1.2.2`；README 明确 `platform_search` / `video_search` / `web_fetch` 质量链 / 两套代理设置）。

## 1. 引擎可用性（`free_search_test`，同一查询 "DeepSeek Harness"）

### 13:22 第一次（代理未启动）

| 引擎 | 结果 |
|---|---|
| exa / tavily / keenable / firecrawl / parallel / you / bing / anysearch / ddg / ddg-lite / searxng | 全部 `FAIL [transient] - socks5 127.0.0.1: connect ECONNREFUSED 127.0.0.1:7897` |

**结论**：这是网络代理状态，不是插件缺陷；但说明"工具存在"不等于"随时可用"，发现层必须每次记录实际生效的引擎与失败原因。

### 13:33 代理恢复后

| 引擎 | 结果 |
|---|---|
| exa | OK（2 条） |
| tavily | OK（2 条） |
| keenable | OK（2 条） |
| parallel | OK（2 条） |
| bing | OK（2 条） |
| anysearch | OK（2 条） |
| you | FAIL —— 免费层 rate limit exceeded（HTTP 429） |
| firecrawl | FAIL —— keyless tier 被此网络（VPN/proxy egress）阻断，冷却 6h；设置 `FIRECRAWL_API_KEY` 才可用 |
| ddg / ddg-lite | FAIL [bot-wall] —— DuckDuckGo 反爬挑战 |
| searxng | FAIL —— 多数实例 429 / invalid JSON |

### 13:53 复测（`free_search_test(query="browser automation retrieval")`）

exa / tavily / keenable / parallel / you / anysearch 均 OK（各 2 条）；`bing` 返回 OK 但 **0 results**；`firecrawl` 仍被 keyless 网络限制挡住（6h 冷却）；ddg、ddg-lite、searxng 仍失败（反爬/429）。**结论：免费发现层可用但"经常有一半在冷却/被墙"，需要回退链；不要把某个引擎当稳定 API。**

## 2. 通用搜索（`web_search` / `multi_search`）质量

### 查询 A（英文技术向、需要平台元数据）

`web_search(["yt-dlp oembed tiktok 视频元数据 提取", "AI agent browser automation anti-bot captcha retrieval platform"])`

- 系统提示：`bing returned an invalid response (returned 0 results), using exa.`
- 实际返回（Exa）：
  - `yt_dlp/extractor/tiktok.py`（真实源码）——高价值
  - `TikTok for Developers — Embed Videos`（官方文档）——高价值
  - `yt_dlp/extractor/tiktok.py` 相关、`tiktok-mcp`（多级回退实现）——中价值
  - `Pipefetch`、`Scrapfly`、`Bright Data Agent Browser`、`2Captcha`、`Scrapeless` 等厂商页——偏营销，只能作为线索
- 评价：**技术主题可用**，但前 10 条里混杂大量厂商内容；需要按域名/来源类型过滤（官方/源码优先）。

### 查询 B（`site:` 限定 + 视频）

`web_search(["site:youtube.com browser-use AI agent browser automation tutorial", "site:youtube.com yt-dlp tutorial 2026"])`

- Bing 返回的是浏览器词典、YouTube About、Firefox 等**完全无关**的页面；没有任何目标视频。
- 评价：**依赖 Bing 的 `site:` 查询不可靠**；所以平台内发现应优先用 `platform_search`，而不是在通用 `web_search` 里拼 `site:`。

### 查询 C（中文风控主题）

`web_search(["bilibili WBI signature 412 API risk control 2026", "AI agent retrieval official API vs browser automation tradeoffs", "yt-dlp 2026 GitHub release supported sites"])`

- 仍出现 `bing returned an invalid response (returned 0 results), using exa.`
- 返回的 WBI 文档（社区整理）、yt-dlp release 页、`BiliSail` 仓库、测评文章等：**主题相关**；但 WBI 文档是社区维护，**不是 B 站官方**。
- 评价：中文/专业查询可用，但需要区分"官方标准"与"社区整理"（本报告里 WBI 只作为风险控制线索，不当作官方 ToS）。

### `multi_search`（跨引擎合并）

查询：`AI agent web scraping official API vs browser automation anti-bot`

- 返回 8 条，`seenIn` 标注 `tavily` / `exa`；**本次没有 bing 命中**；结果以厂商博客/集成指南为主（fastCRW、webclaw、browseract、searchcans、use-apify、knowledgesdk 等）。
- 其中一篇 `ai-coding-tools-guide` 的摘要明确写着："Do not bypass CAPTCHA, paywalls, access controls, or terms of service... Prefer official APIs for high-volume extraction"——与我们的边界一致，但它是第三方页，只作线索。
- 评价：适合"快速看问题空间"，不适合当权威证据；不能把 `seenIn` 多当"多个独立来源同意"。

## 3. 平台内搜索（`platform_search`）

| 平台 | 查询 | 实测结果 | 评价 |
|---|---|---|---|
| github | `yt-dlp` | 5 条，含 `yt-dlp/yt-dlp`（215,608 stars）、`JunkFood02/Seal` 等 | 可用、准确 |
| github | `browser-use` | 5 条，含 `browser-use/browser-use`（123,509 stars） | 可用 |
| github | `research desk dsh plugin` | 13:26 调用时遇代理断线（socks5 ECONNREFUSED）；代理恢复后重试 `universal information retrieval MCP x youtube github bilibili` 返回 "No results found" | 查询过窄/过杂时无结果，属正常 |
| bilibili | `AI agent 爬虫 浏览器自动化` | 5 条，含 `av116956640314668`（即 `BV1aDKb6pEnJ`）、`av117597697740109` 等，标题相关 | 可用；返回 av 链接，需要解析到 bvid |
| youtube | `browser-use AI agent browser automation tutorial` | 8 条，含 `zGkVKix_CRU`（Tech With Tim）、`iATBIwElwkE` 等，标题/频道/时长相关 | 可用 |
| youtube | `yt-dlp TikTok cookies` | 5 条，含 "YT-DLP: Sign in to confirm you’re not a bot - How to fix it" 等 | 可用 |
| x | `AI agent scraping platform retrieval official API browser CDP` | **失败**：`X search needs Grok Build signed in (SuperGrok or X Premium): ~/.grok/auth.json not found` | **X 发现层在未登录 Grok 时不可用** |

结论：`platform_search` 是 GitHub/B站/YouTube 的可用发现工具；**X 依赖 Grok Build 登录**（SuperGrok / X Premium），不能当作通用免登录能力。

## 4. `video_search` 质量

查询：`AI agent browser automation scraping official API vs browser-use 2026`，source=bing。

返回 6 条，全部是抖音视频，标题分别是"无限流量！7天试用！…AI伴学机…""#媒体原创 'AI证明黎曼猜想'…""孩子在AI时代…"等——**与查询完全无关**。

结论：`video_search`（Bing Videos + DDG Videos）在中文网络下对技术查询质量很差；不能作为视频发现主路径。视频发现应使用 `platform_search(youtube|bilibili)` 或直接 URL。

## 5. 垂直与学术工具

- `domain_search`：
  - `github_releases` 查 `yt-dlp/yt-dlp` → `2026.12.12`（2026-12-13 发布）
  - `pypi` 查 `gallery-dl` → `1.32.22`；`snscrape` → `0.7.0.20230622`（2023 年版本，陈旧）
  - `scholar` 查 "browser automation agents web retrieval API" → 5 篇相关论文（含 ACL Findings 2025 `Beyond Browsing: API-Based Web Agents`、arXiv 2604.00694 等）
  - 评价：结构化元数据查询可靠，适合做"官方/源码/论文"的发现层。
- `research`（问题：TikTok oEmbed 是否在 2026 返回 HTML）：
  - 输出自报 `_evidence: low · 12 sources · 12 domains · 1 dated_`，并明确 "insufficient evidence: do not state conclusions as fact"。
  - 正文抓取的 12 个页面中多数是 TikTok 百科/下载站/知乎旧文，**与问题无关**；只有官方 Embed 文档与 Pipefetch 指南相关。
  - 评价：证据质量闸门是有用的；但该工具本身的检索质量不足以直接支撑结论，必须人工筛源或改用定向 URL。

## 6. `web_fetch` 表现（与第 7 节的代理问题相关）

| URL | 结果 |
|---|---|
| `https://api.bilibili.com/x/web-interface/view?bvid=BV1aDKb6pEnJ` | 成功（HTTP 200，返回 JSON，含 title/owner/desc 等） |
| `https://docs.firecrawl.dev/introduction.md` | 成功 |
| `https://api.github.com/zen` | 失败：`fs-quality-fetch: could not fetch ... (proxy: none; direct: text/plain;charset=utf-8 26B; browser: no output ...)` |
| `https://www.youtube.com/oembed?url=...` | 失败：`proxy: none; direct: read ECONNRESET; browser: no output` |
| `https://raw.githubusercontent.com/yt-dlp/yt-dlp/master/README.md` | 失败：`proxy: none; direct: read ECONNRESET; browser: no output` |

同一批 URL 用 Python `urllib`（读系统代理）全部 200（见 `s5-reachability.md`）。说明 `web_fetch` 的直连/浏览器层在本机这次**没有走系统代理**；`dsh-free-search` README 也说明了搜索与抓取是两套代理（`searchProxy` vs `fetchProxy`，默认"沿用搜索代理"关闭）。**v2 如果调用 web_fetch 读外网，必须显式配好 fetch 代理或由用户确认；否则会误判"平台不可达"。**

## 7. 结论

1. **发现层复用 DSH 宿主工具，不要重造搜索引擎**：`platform_search`（GitHub/B站/YouTube）+ `web_search`/`multi_search`/`domain_search` + `web_fetch` 已经覆盖大部分"找候选"的需求；`platform_search` 在平台内比通用搜索明显更准。
2. **发现层是"可用但不可靠的单点"**：引擎会回退（Bing invalid → Exa）、免费层会 429/反爬、Firecrawl keyless 被网络挡；结果必须携带 `engineUsed`、`errors[]`，不能假装是"统一搜索"。
3. **X 发现层缺席**：`platform_search(x)` 依赖 Grok Build 登录；未配置时 X 只能靠用户提供 URL 或官方 API（付费）。
4. **视频发现不要用 `video_search`**：实测与查询无关；用 `platform_search(youtube|bilibili)` 或用户粘贴 URL。
5. **`research` 工具不能替代人工筛源**：在本问题里它自报证据不足，抓回的页面多数无关；只适合辅助，不适合成为通用获取的底层。
6. **不能把工具存在当能力承诺**：同一个工具在代理断开时可全灭；v2 能力探测必须实测（`rd_capability` 风格的 `CapabilityReport`）。

## 8. 可重复性

- `cordis_inspect(platform=host, provider=Tool, method=listTools)` 与 `Runtime.getVersion`
- `free_search_test(query="DeepSeek Harness")`（分别在代理断/通时）
- `web_search(queries=[...])`、`multi_search(query=..., maxResults=8)`
- `platform_search(platform=github|bilibili|youtube|x, query=...)`
- `video_search(query=..., maxResults=6)`
- `domain_search(engine=github_releases|pypi|scholar, query=...)`
- `research(question=..., depth=2)`
- `web_fetch(url=...)`
- 代理/端口/进程检查命令见 `s5-reachability.md` §1。

> 复现时注意：`dsh-free-search` 的引擎状态与冷却时间会变化；同一查询在不同时间可能由不同引擎回答。所有结论以上表当日实测为准。
