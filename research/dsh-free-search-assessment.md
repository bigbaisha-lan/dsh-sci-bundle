# dsh-free-search 1.2.2 对研究台 v2 的帮助评估

> 日期：2026-12-15（Asia/Shanghai）
> 对象：本机已装 `dsh-free-search@1.2.2`（`C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-free-search`），上游仓库 [DDDMUC/dsh-free-search](https://github.com/DDDMUC/dsh-free-search)（2115 stars，MIT，最后 push 2026-12-15；安装版与上游同为 1.2.2，源码已逐文件核对）。
> 结论一句话：**它不是"要被替代的检索器"，而是研究台 v2 可以复用的"发现层 + 抓取层 + 学术基础检索"；但它的强项（多引擎搜索、抓正文、通用研究）恰好不是本项目的差异化（审计型台账、PRISMA、可见过滤、人签、范文/视频论点卡）。正确姿势是"能复用就复用、不重复造"，研究台只补"可复现的过程记录 + 证据链"这一层。**

---

## 1. 它是什么（源码事实，不是 README 转述）

- **单 bundle、无运行时依赖**（`dependencies: {}`），`engines.dsh` 顶层 `>=0.2.1-rc.2 <0.4.0-0`，`dsh.compatibility.dshReleases` 已登记 0.3.0-rc.2（1.2.2 修复，[issue #217](https://github.com/DDDMUC/dsh-free-search/issues/217) / [PR #218](https://github.com/DDDMUC/dsh-free-search/pull/218)）；React peer 已放宽到 18/19。它是"官方 WebSearchProvider seam"实现，不是私有 API 实现。
- 体量：`lib/index.js` 260 KB、`lib/client.js` 517 KB；lib 下约 60 个模块 + 50 个引擎适配器（`lib/engines/*.js`）+ 可选扩展包（`packages/deepresearch`、`packages/webz-engine`）。它自己就是一套"大而全但模块化"的参考实现。
- **本机实际配置**（desktop profile patch）：`provider: bing`、`searchProxy: socks5://127.0.0.1:7897`、`fetchProviderTakeover: true`、`browserFetch: true`、`fetchProvider: fs-quality-fetch`、`platforms` 含 github/bilibili/youtube/vimeo/x/...、`keyStorage: credentials`、`cacheTtl: 5`。即：**本机已经由它接管了 `web_search` 与 `web_fetch`**，且搜索走 Clash 的 socks5 代理。

### 它提供的能力（按源码/README）

| 层 | 能力 | 对研究台的意义 |
|---|---|---|
| 搜索 provider | 接管宿主 `web_search`/`web_fetch`；46 引擎（bing/ddg/anysearch/searxng/exa/tavily/keenable/firecrawl/parallel/brave/zhihu 等）；失败感知回退；quota/auth 冷却；`meta.uncertainty` | **发现层可以直接复用**；研究台不必自建搜索引擎 |
| 工具 | `web_search`（宿主核心 + 它接管）、`web_fetch`（它接管，质量链 provider）、`free_search_test`、`platform_search`、`video_search`、`weather`、`advanced_search`（时间过滤）、`multi_search`、`research`（多引擎搜索→重排→抓正文→段落选窗→带出处 Markdown 证据包，带 `_evidence: high/medium/low` 质量闸门）、`cache_search`（`research` 抓过正文的 sqlite 7 天缓存）、`domain_search`（45 垂直源 + `scholar` 跨源学术）、`scholar_fulltext`（OA 全文）、`scholar_citations`（引用关系） | `platform_search`/`multi_search`/`domain_search`/`scholar_*` 可直接作为研究台"通用信息获取"的**发现层/学术补充**；`research` 可作为"深读"参考 |
| 抓取质量链 | `fetch_provider.js`：T0 自定义 DeepSeek 兼容 → T1 直连（http/https，文本类，SSRF 防护）→ T1.5 无头浏览器（JS 渲染，默认开）→ T2 exa contents → T3 firecrawl → T4 crawl4ai；`web_fetch` 默认拒绝回环/私网/云元数据；`browserProxy` 三档；`fetchPrefer` exa/firecrawl；`extract` 正文抽取（default off） | **研究台的 `rd_retrieve` 取回层不应再写一套 HTTP/浏览器/SSRF/正文提取**——直接调宿主 `web_fetch`（已被它接管到质量链）即可，`rd_retrieve` 只做平台特定适配与统一模型 |
| 平台检索 | `platform_engines.js`：GitHub、V2EX、B站、Reddit、HN、StackOverflow、Wikipedia、npm、YouTube、Vimeo、掘金、豆瓣、Qiita、X(Twitter，经本地 Grok CLI，需登录) | 与 S5 结论一致：匿名能查 GitHub/B站/YouTube；X 需登录。研究台 `rd_retrieve` 的"发现"可直接复用 `platform_search`，**不要再实现各平台搜索** |
| 学术基础 | `scholar_search.js`（跨源学术聚合，DOI/arXiv/标题去重 + RRF + 年过滤）、`scholar_fulltext.js`（Europe PMC JATS/HTML、arXiv、OpenAlex、PMC）、`scholar_citations.js`（OpenAlex 批量 + S2 兜底）、`domain_engines.js`（OpenAlex/Crossref/arXiv/S2/PubMed/EuropePMC/CORE/DOAJ/OpenAIRE/ChinaXiv/Zenodo... 可选 key）；`#208` 支持学术源可选凭据与 Retry-After 限流 | 研究台 v2 的检索层可**少写一半**：学术发现/全文/引文可直接调用宿主 `domain_search(engine=scholar)`、`scholar_fulltext`、`scholar_citations`；研究台保留自己的"4 源薄适配器"仅用于**统一结果模型 + 检索日志 + 可见过滤 + PRISMA**，或直接以宿主返回的 `coverage/seenIn/doi/citations` 作为日志输入（见 §3 建议） |
| 工程护栏 | `safe_text.js`（按码点截断，防孤立代理导致整个会话后续失败）、`redact.js`（错误/日志密钥脱敏）、`cooldown.js`（按 key 冷却、持久化、解析 reset 时间）、`ssrf.js`、`dedupe.js`（MinHash 近似去重）、`search_quality.js`（uncertainty 标签：单源/同站/无日期/部分失败/聚合站）、`activity.js`、`write_guard.js`（测试只许写临时目录）、`doctor.js` | 这些"踩坑后的工程化"可直接借鉴，尤其：**按码点截断**、**错误脱敏**、**uncertainty 标签**、**按 key 冷却**、**SSRF 防护** |

## 2. 它对我们 v2 每个功能的具体帮助

| v2 需求 | 可直接复用 | 仍需研究台自己做 | 说明 |
|---|---|---|---|
| **F1 文献检索** | 宿主 `web_search`/`web_fetch`/`platform_search`；`domain_search(engine=scholar)` 的 4 源聚合+去重+RRF+year；`scholar_fulltext`；`scholar_citations` | 统一 `SearchHit/FetchEnvelope`（`partial/budget_remaining`）、逐库原样 query 的检索日志、可见过滤与规则版本、三层去重 `mergedFrom`、PRISMA 记录、按刊三态、引用核验 | 研究台不再重写 HTTP/重试/限流/多引擎调度；**只做"审计层"**。注意：它的 `coverage`/`seenIn` 是"哪些引擎有结果"，不等于我们 PRISMA 的"每源命中/去重删除/过滤数量"——日志需研究台自己记 |
| **F2 知识库/台账** | 无直接复用（它是检索/抓取）；可借鉴 `safe_text`/`redact`/`activity` | 全部（四实体、authority、人签、lint、PDF 结构、Zotero、UI） | 差异化核心，不能让渡给 free-search |
| **F3 视频学习** | `platform_search(youtube|bilibili)` 找视频、`video_search`、`web_fetch` 抓 watch 页、`research` 抓正文 | 字幕/帧/论点卡/ASR/黑屏门禁 | 它不解字幕、不产论点卡；我们复用它的发现与抓取 |
| **F4 范文写作** | 无（最多 `web_fetch` 拿 PDF/HTML；PDF 由 `scholar_fulltext` 的 pdftotext 后备） | 全部 | 差异化核心 |
| **新功能 通用信息获取 `rd_retrieve`** | `platform_search`（14 平台匿名发现）、`web_search`/`multi_search`/`advanced_search`（时间过滤）、`domain_search`、`web_fetch`（接管的质量链：直连→浏览器→exa→firecrawl）、`cache_search` | 平台**定向取回**（YouTube watch 页内嵌/字幕轨、B站 view/player、X oEmbed）与统一 `RetrievedItem/RetrievedContent`、`CapabilityReport`、`provenanceGrade`、状态码、入账衔接 | **最强复用点**。它解决"发现 + 抓取"，不解决"按平台结构化取回与统一审计"。调研中的 S5 探针也验证了 `platform_search(github/bilibili/youtube)` 可用、`web_fetch` 需配代理（本机它已被配置为 `fs-quality-fetch`，但 `browserFetch: true` 与 Clash TUN/fake-ip 需注意 issue #201） |

## 3. 跟它的真实生态/问题（GitHub issue，2026-12-15 抓取）

仓库当前 open issues 9 条（全部与 v2 需注意的风险相关）：

- **#217（已修，PR #218 已合）**：DSH 0.3.0-rc.2 兼容（`dshReleases` 未登记、`turnBoundary` 走已弃用 `sessionProjections.stateOf`、React peer 仍 18）→ 1.2.2 已修；说明**"用顶层 engines + dshReleases 登记 + React 19 兼容"是 0.3.x 插件的现实要求**，v2 照做。
- **#201**：T1.5 无头浏览器静默继承桌面代理：`proxy: none` 与事实不符、缺显式直连设置 → 用 `web_fetch` 抓外网时，若浏览器层继承系统代理而搜索代理走 socks5，两条链可能不一致；本机 `searchProxy=socks5://127.0.0.1:7897`，需验证 `browserFetch`/`fetchUsesSearchProxy` 组合。
- **#199**：Search cache hit 抛异常（缓存命中路径的问题）→ 复用 `web_search` 时可能偶发；v2 不应依赖它的缓存语义。
- **#211**：扩展扫描把 `node_modules` 下没有 package.json 的目录误报成引擎加载失败 → 可选扩展插件安装时的已知噪声；v2 不依赖扩展。
- **#210 / #208 / #69**：按引擎匿名/认证策略、学术源可选凭据与 Retry-After、Auto/Multi 统一策略（feature requests）→ 说明上游正在补齐"多源配额/限流/凭据"能力；v2 的"无 key 共享额度会耗尽 / 429 分型"结论与之印证。
- **#98**：结果归一 / 失败分类 / 自动回退 的判据讨论 → 与 S2 的 `FetchEnvelope` 状态分类同方向，可参考其根因列表。

**对本机配置的注意点**：
- 它已经接管了 `web_search` 与 `web_fetch`（patch：`fetchProvider: fs-quality-fetch`）；研究台 v2 若直接调宿主 `web_fetch`，走的是它的 T1→T1.5→T2/T3 链，**不需要自己处理系统代理/SSRF/正文提取**。
- 但 `dsh-free-search` 的 `fetchProxy` 默认空、`fetchUsesSearchProxy` 默认 **false**，且 `fetch_proxy` 只支持 http/https（注释："the tunnel has no SOCKS client"；socks 值会报错而不是静默忽略）→ 本机 `searchProxy=socks5://...` 时 **`web_search` 走代理、`web_fetch` 直连**，与旧坑"Node fetch 不走系统代理"一致；**v2 的 `rd_retrieve` 走 `web_fetch` 前需要用户确认 `fetchProxy`（http 代理）或接受直连**，不要在 v2 里假设代理已通。
- `multi_search` 的 `seenIn` 不当作多源验证（S5 已测）；`research` 自报 `_evidence: low` 要原样显示；`platform_search(x)` 需本地 Grok CLI 登录（S1/S5 实测不可用）。
- 它自带 `systemPrompt.section` 注入（`free-search:engines`，说明"当前引擎/哪些需 key/结果不可信"）→ 研究台 v2 的技能/提示词不要与它重复声明"哪些引擎可用"，避免两条真相源冲突。

## 4. v2 建议（直接采纳，写入蓝图 §5/§6）

1. **发现层全部复用宿主 `web_search`/`web_fetch`/`platform_search`/`domain_search`**（已装 dsh-free-search 时自动获得 46 引擎、14 平台、45 垂直源、scholar 聚合、质量链 web_fetch）；研究台不新增搜索/抓取引擎。**只有在宿主没有这些工具时才降级**（`rd_capability` 要能报告"宿主搜索工具是否存在"）。
2. **`rd_retrieve` 只做"平台定向取回 + 统一模型"**：GitHub REST（补 `platform_search` 只有搜索、缺 repo/README/issues 结构化）、YouTube watch 页内嵌/字幕轨、B 站 view/player、X oEmbed/单帖；发现走 `platform_search`/`web_search`；抓正文走 `web_fetch`。不要重写 HTTP 客户端/代理/SSRF/正文抽取。
3. **学术检索不必再维护 4 套 HTTP 适配器**：`domain_search(engine=scholar, sources=[...])` 已做 OpenAlex/Crossref/arXiv/S2/PubMed/EuropePMC 聚合 + DOI/arXiv/标题去重 + RRF + 年过滤 + `coverage` + 429 Retry-After 冷却；`scholar_fulltext`/`scholar_citations` 覆盖全文与引文。**研究台 v2 的 `rd_search` 应优先调用宿主学术工具，再把返回归一为 `SearchHit` 并写入自己的检索日志/PRISMA**；保留自研薄适配器仅作为宿主不可用时的降级路径（可选）。这样工具数、代码量、维护面都明显减少。
4. **PRISMA/台账仍必须由研究台自建**：`scholar` 的 `coverage` 告诉我们"哪个源失败"，但不提供"原始命中数、去重删了多少、每类过滤多少、逐库原样 query、PRISMA 阶段计数"——这正是研究台差异化；把宿主调用的 `query/sources/coverage/seenIn` 原样写入 `search_log.json`，并在每条结果保留 `mergedFrom`（来源工具返回的 `seenIn` 不可代替 `mergedFrom`）。
5. **共用工程护栏**：按码点截断（防孤立代理毁会话）、错误脱敏（密钥回显）、按 key 冷却 + 解析 reset 时间、SSRF 防护、`uncertainty` 标签（单源/同站/部分失败/聚合站）、以"`status`/`reason`/`missing`"统一状态码——与蓝图 §3 的统一状态表对齐；不要重复造。
6. **不依赖它**：不修改它、不 require 它的内部模块、不依赖其缓存/扩展（`research`/`deep_research` 可选包）语义；v2 在干净 profile（没装 dsh-free-search）也必须可加载、`rd_retrieve` 的"发现"降级为仅按 URL 取回 + 明确提示"未检测到宿主搜索工具"。
7. **版本跟随**：本机 1.2.2 是 2026-12-15 上游最新；open issues 里 #217 已修，v2 记录"依赖宿主工具名/字段时以其 1.2.2 为准，并写进 `rd_capability` 的版本探测"。
8. **本机代理注意**：`web_search` 走 `socks5://127.0.0.1:7897`；`web_fetch` 默认直连（`fetchUsesSearchProxy:false`、`fetchProxy:''`），若要让 `web_fetch` 走代理需在设置里配 http 代理或把 `fetchUsesSearchProxy` 设为 true（源码注释：fetch 链只支持 http/https）。研究台 `rd_retrieve` 的 `web_fetch` 路径在 v2 验收时必须覆盖"直连失败/代理未配"的降级路径（返回 `blocked`/`timeout` 而不是崩溃）。
9. **工具面影响**：v2 的 `rd_retrieve` 参数可写"`discovery`: `auto|host|url`"，默认 `auto`（有 host 工具用 host，否则仅 url 模式）；`rd_search` 可选 `via: 'host-scholar'|'builtin'`（默认 `host-scholar`，宿主不可用时降级 builtin）；不新增第 14 个常驻工具。

## 5. 不采纳/边界

- **不**把 dsh-free-search 的工具重注册成研究台自己的工具（会双工具面、双提示词、双成本）。
- **不**直接用它的 `research`/`deep_research` 输出作为台账证据：它们带 `_evidence` 质量闸门但不带 `Claim/Passage` 的定位符与 authority 字段；研究台仍要按 `rd_source_add`/`rd_passage_add` 规范化入账。
- **不**依赖它的 `cache_search` 持久缓存（`node:sqlite` experimental、7 天 TTL、路径 `~/.cache/dsh-free-search`）；研究台自己的检索日志/`.desk` 才是可复现来源。
- **不**把 `platform_search` 的 `x`/Grok CLI 路径当作可用能力（需要本地 Grok 登录）；v2 的 X 只走 oEmbed 单帖 + 用户 CDP。

---

## 6. 证据索引（本文件引用）

- 本机源码：`C:\Users\Administrator\.dsh\profiles\desktop\node_modules\dsh-free-search\`（`package.json`、`cordis.patch.yml`、`README.md`、`lib/index.js`、`lib/platform_engines.js`、`lib/fetch_provider.js`、`lib/proxy_fetch.js`、`lib/domain_engines.js`、`lib/scholar_*.js`、`lib/research.js`、`lib/cooldown.js`、`lib/safe_text.js`、`lib/redact.js`、`lib/ssrf.js`、`lib/search_quality.js`、`lib/cache.js`、`lib/external_research.js`）（2026-12-15 实读）。
- 本机配置：`C:\Users\Administrator\.dsh\profiles\desktop\cordis.patch.yml` 的 `web-search-free` 行（`provider: bing`、`searchProxy: socks5://127.0.0.1:7897`、`fetchProviderTakeover: true`、`browserFetch: true`、`keyStorage: credentials`、`platforms` 等）。
- 上游：<https://github.com/DDDMUC/dsh-free-search>（README 232 KB、源码树）；issue/PR：#217、#218、#201、#199、#211、#210、#208、#69、#98（2026-12-15 抓取）。
- 对照：`research/notes/s5-universal-retrieval.md`（平台可达性/宿主工具实测）、`research/v2-blueprint.md` §5/§6、`research/notes/s1-plugin-design.md`（其 patch 静态 config 覆盖反例、零 deps 正例）。
