# 探针 S2-A：学术 API 真实能力、配额与响应形状（只读实测）

- 日期：2026-12-15（Asia/Shanghai，约 13:22–14:05）
- 目的：给 v2 的适配器契约、配额策略、失败语义提供**一手证据**；不凭记忆写字段。
- 环境：Windows / PowerShell 7 / Python 3.14.3 + requests 2.34.2 / Node v24.14.0；**直连**（系统代理 127.0.0.1:7897 时通时断，见 S2-B）。
- 认证：**不读取、不输出任何 key 值**。`_keys.local.env` 中只有 key 名（WOS_API_KEY、SPRINGER_OA_API_KEY、SPRINGER_API_KEY、ELSEVIER_API_KEY）；本次**未使用**这些 key；带 key 的能力仅在无 key/占位 key 下验证拒绝语义。
- 方法：`requests.get` 真实请求，记录状态码、关键响应头、响应体截断片段。未使用任何写接口、未绕过任何验证码/登录墙。
- 可重复性：每条断言附 URL 与响应片段；复现见文末 Python 片段。**结果随日期/网络/配额变化**（OpenAlex 数据每晚更新；配额按天重置）。

---

## 0. 总览

| 源 | 无 key 可用 | 本次实测 | 官方配额（已读文档） | 全文 | v2 定位建议 |
|---|---|---|---|---|---|
| OpenAlex | 是（共享 IP 额度） | 200 / 429（额度耗尽）/ 400（错误 filter） | keyless $0.10/天·10 rps；免费 key $1/天·30 rps；search $1/1000 次；**cursor 翻页需 key** | 元数据；OA 链接；内容下载另计费 | **主索引**（有 key 时） |
| Crossref | 是 | 200；429（偶发） | 公开 1 次/秒查询、5 次/秒 DOI；polite 3 次/秒、10 次/秒；并发 1 / 3 | 元数据（abstract 常为 JATS、常缺失） | **DOI 核验 + 补全** |
| arXiv | 是 | 200（Atom XML） | 官方 ToU：**每 3 秒 1 次、单连接** | PDF（许可各异） | 预印本检索 + OA PDF |
| PubMed (E-utilities) | 是 | 200；响应头 `X-Ratelimit-Limit: 3` | 3 rps 无 key；10 rps 带 key | 仅元数据/摘要（全文走 PMC/出版商） | 生物医学补充 |
| Europe PMC | 是 | search 200；`fullTextXML` 200（177 KB JATS）；**间歇超时** | 文档页本次不可达（404/超时）——未核实 | **PMC OA 全文 JATS** | 生物医学/生命科学 + JATS |
| Semantic Scholar | 是（但易 429） | paper 200；references 200；search 429；bulk 429 | 未认证共享 1000 rps（会额外限流）；API key 初始 1 rps | 提供 `openAccessPdf` 链接 | **可选**引文/推荐；不单独承担发现 |
| Unpaywall | 需 email 参数 | 占位邮箱 422；语法合法邮箱 200；arXiv DOI 404；IEEE 1 篇 `best_oa_location:null` | 未读到官方配额文档（页面为 JS 壳；帮助页重定向到 OpenAlex） | 只给 OA 位置 | **可选** OA 位置；**必须用户真实邮箱** |
| CORE | 是（低速率） | search 200；连续请求 429 | 文档：`/search` 1 次/10 秒；`/search/{query}` 5 次/10 秒 | 部分机构库全文 | 可选（机构库灰色文献） |
| OpenReview | 部分 | v1 403；v2 `/notes/search` 200；按 venue 拉取 403 Challenge | 未核实 | 论文 PDF 链接 | **不接入核心**；CDP 只读或用户手动 |
| WoS Starter | 否 | 401 | 免费试用 50 次/天、1 rps、**不含被引数**；机构版 5,000 次/天 | 否 | 可选（有 key 时），默认跳过 |
| Scopus / Elsevier | 否 | 占位 key 401 | 新 key 默认无数据权限；Scopus Search 20,000/周、9 rps | 否（ScienceDirect 另需授权） | 可选；优先级低于 WoS |
| Springer Nature | 否 | 无 key 401 | 未核实具体配额（文档页需登录/JS） | OA API 给 OA 全文链接 | 可选 |
| DOAJ | 是 | articles 200 | 文档：2 次/秒；突发可排队 5 个 | 否 | 期刊质量信号（`is_in_doaj`）可交叉用 |

---

## 1. OpenAlex —— 主索引，但 2026-12 起是**计费预算**模型，不再是"无限免费"

### 1.1 额度耗尽是很快的（实测）

同一台机器、同一出口 IP，从 13:26 开始探测，到约 13:52 已把**无 key 的共享日额度（$0.10）用完**：

```
X-RateLimit-Limit-USD: 0.1
X-RateLimit-Remaining-USD: 0.0002
X-RateLimit-Remaining: 2
X-RateLimit-Reset: 65439        （秒，午夜 UTC 重置）
```

429 响应体（截断，**未含 key**）：

```json
{"error":"Rate limit exceeded",
 "message":"Insufficient budget. This request has no API key, so it counts against the free daily budget shared by everyone on your network's IP address, and that budget is used up ($0.0002 remaining; resets at midnight UTC). ..."}
```

响应头另有 `Retry-After: 65439`（即等到重置，约 18 小时）。**这不是 1 秒级限流，重试只会重复烧时间**；必须记录为 `budget_exhausted` 并带 `retry_after`。

官方文档（帮助中心 `Authentication`，2026-12-12 更新）：
- 无 key：`$0.10/天`，额度属于**网络出口 IP**，校园网可能一早就被别人用完；keyless 10 rps。
- 免费 key：`$1/天`、30 rps；**cursor 翻页必须 key**（无 key 只能第一页）。
- 搜索类请求限速更低：>5 个布尔运算符的 search：无 key 1 rps / key 2 rps；semantic search 1 rps。
- `Retry-After` 必须尊重；`reason` 可为 `requests_per_second` / `daily_budget` / `broad_boolean_query` / `semantic_search` / `wide_or_filter`。
- 新账号首 $1 有 5 分钟 $0.10 的节流。
- 取 key 可由 agent 调用 `POST https://api.openalex.org/api-keys {"email": 用户真实邮箱}`，**必须用户点邮件激活**；文档明确"never invent 邮箱"。

费用（`Example costs`，2026-12-12 更新）：
- Get singleton（按 DOI/ID 取单条）：**免费**；
- List+filter：$0.10 / 1,000 次；
- Search（`search=` 或任意 `.search`，含 `title.search`）：**$1 / 1,000 次**；
- `group_by`：list 上 $0.10，search 上 $1；`rerank=true` 再加 $1；
- 一次「日常调研」（20 次 search + 200 次 filter + 50 次 lookup）约 $0.04；**$1/天 ≈ 1,000 次搜索**。
- `GET /rate-limit` 查询用量**免费**，但**需要 key**（本次无 key 请求返回 401，已实测）。

对 v2 的直接含义：**一次按刊检索（每刊一次 search ~$0.001）+ 一轮 10 刊 = $0.01 量级**，看起来小，但无 key 时的共享额度不是你的，且**每跑一次测试都真实消耗**。必须：
1. 有自己的 key（用户邮箱申请，用户点激活），把 key 视为用户资产；
2. 用 `select=` 只取需要字段、`per_page=100`、`filter` 而不是 `search` 来做枚举/计数；
3. 单次运行前/后记录余量，剩余预算低时提前降级并在结果里标明；
4. 不用 search 去做"翻页全量拉取"（10 次/页成本 + 1500 字符/8190 字节上限）。

### 1.2 搜索语义（决定"噪声"来源，`Searching` 文档，2026-12-14 更新）

- `search=` 命中 **title + abstract + fulltext + keywords**。能搜全文 → 召回升，但**噪声也会升**（例：太阳能检索召回"太阳风"标题）。`title_and_abstract.search` / `search.title_and_abstract` 更可控。
- `relevance_score` 含**引用加成**（works 上有封顶：1 篇 100 引的加成约 25%，5000 引约 50%），所以**高被引的离题论文可能排前面**。
- 大布尔查询：`search=` 最多 1500 字符（Member+ 除外）；整个 URL 最多 8190 字节；超出 400；解决法：POST OQL 或拆 OR 列表取并集（文档给出等价性）。
- **`meta.timed_out: true`**：5 秒内没跑完时返回部分结果，**count 与结果都不完整、且每次可能不同**。这是审计上的硬伤：必须把该次结果标成"不完整"，不能写进 PRISMA 计数。
- 通配符 `*` 需要 `search.exact`；`~N` 是模糊/邻近；`NOT`、`AND`、`OR` 大写。
- `filter` 语法：`primary_location.source.issn:0196-2892`（实测 200）；简写 `filter=issn:0196-2892`（实测 **400**，不可用）；`group_by=publication_year` 可用（实测 200）。
- 可用质量信号（`Filtering` 文档 2026-12-14）：`is_retracted`、`is_paratext`、`has_abstract`、`has_fulltext`、`is_oa`、`primary_location.source.is_in_doaj`、`...is_suspected_hijacked`、`...summary_stats.h_index`、`...2yr_mean_citedness`、`has_arxiv`、`ids.pmid` 等。**注意 `is_suspected_hijacked` 存在**，可用于期刊质量过滤（但"疑似"不等于"掠夺"）。
- **撤回状态要双查**：本次按 DOI 取 `10.1177/17588359211061903`（Crossref 的撤回通知记录）→ OpenAlex 返回标题为 `Retraction notice: ...`、`type: "retraction"`、**`is_retracted: false`**。只看 `is_retracted` 会漏。Crossref 侧同一记录有 `update-to` 指向被撤原文（`type: retraction`, `source: retraction-watch`）。→ 规则：`is_retracted || type === 'retraction'`，并用 Crossref `update-to` 交叉。
- 引文与批量（实测）：`/works?filter=openalex_id:W2741809807|W1560783210` → 200，返回两篇的 `referenced_works`（42 / 44 条）；`/works/W2741809807?select=...referenced_works` → 200；`filter=cites:W2741809807` → 200（成功一次）；`select=id,title,...` 有效；`select=id,title,relevance_score` 在 search 下可用。
- 反向引用：`referenced_works` 是 OpenAlex ID 数组（`https://openalex.org/W...`），需二次批量取元数据（批量 OR ≤100）。
- `best_oa_location` 为 `null` 很常见（实测 IEEE TGRS 2013 的 SAR 论文；与旧版结论一致）。

---

## 2. Crossref

- 官方（`Access and authentication`，2025-10-16 更新）：
  - 公开池：DOI 查询 5 次/秒、并发 1；filter/query 1 次/秒、并发 1；带 `mailto`（polite）后 DOI 查询 10 次/秒、并发 3；查询 3 次/秒、并发 3；超过返回 429；手动封禁为 403。
  - 建议：缓存、带 `mailto` 与可识别 `User-Agent`、监控响应时间后主动退避。
  - 响应头实测：`x-rate-limit-limit: 10`, `x-rate-limit-interval: 1s`, `x-concurrency-limit: 3`, `x-api-pool: polite-single`（带 `mailto`）。
- 无注册可用；`/works?rows=1`、`/works/{doi}`、`/journals/{issn}`（实测 200：`counts.total-dois=28020`）、`/journals/{issn}/works`、`/works?filter=issn:0196-2892`（实测 200，`total-results: 28021`）。
- 按刊 + 标题词：`/works?filter=issn:0196-2892&query.title=jamming` → **total-results=26**，可返回 `DOI,title,author,issued,is-referenced-by-count`。
- 摘要：常为 JATS（实测 `<jats:p>...`）；很多记录无摘要（本次 IEEE 样本 5 条全部 `abstract=0`）。
- 类型：实测有 `journal-article`、`proceedings-article`、`book-chapter`； Crossref 的 `type` 不能单独当"是否可引论文"（旧坑 15 仍成立）。
- 撤回/更新：`filter=update-type:retraction` 有 82,633 条；`update-to` 样例含 `source: retraction-watch` 与 `source: publisher` 两类。`filter=has-update:true` 有 513,453 条。
- DOI 存在性：不存在的 DOI 返回 404 `Resource not found.`（实测 `10.9999/definitely-not-real`）；存在的返回 200。
- **引用核验的关键陷阱（实测）**：`query.bibliographic` 永远会返回"最像的"记录——构造不存在的标题 `Quantum teleportation of sourdough bread via gravitational waves`，仍返回两条不相干文献（score 32.7 / 30.0）。→ 引用核验必须做**标题相似度 + 第一作者 + 年份 + 期刊**的逐字段比对并设阈值；不能"有返回即通过"。
- 同一篇 2017 的 "Attention Is All You Need" 用标题+作者查，前 3 条都是 2025 年、DOI `10.65215/...` 的同名记录（不是 NeurIPS 版）。→ 需要按 year/venue/author 消歧。

---

## 3. arXiv API

- 官方 ToU（`info.arxiv.org/help/api/tou.html`）：legacy API（含 OAI-PMH、RSS）**每 3 秒最多 1 次请求、单连接**；不得用多机绕过；元数据 CC0；不得在自己服务器上再分发 PDF（许可允许的除外）。
- 实测：`/api/query?search_query=...&max_results=1` 返回 Atom XML，200；`id_list=1706.03762` 200；条目含 `arxiv:doi`（若作者填了）、`link rel=pdf`、`published/updated`。
- 406/突发限流是旧版记录的坑（IP 级、重试会延长封禁）——本次未触发，但 ToU 的 1/3 秒是硬下限。
- 内容：`all:` 搜全文级字段，召回偏大；按 `ti:`/`abs:` 精确更稳。

---

## 4. PubMed / NCBI E-utilities

- 实测：`esearch.fcgi?db=pubmed&term=polarization jamming&retmode=json&retmax=3` → 200，count=68；响应头 **`X-Ratelimit-Limit: 3`**、`X-Ratelimit-Remaining: 2`。
- 官方支持页（KA-05317，Exa 摘要）：无 key 3 rps，带 key 10 rps；需联系邮箱+tool 参数（NBK25497）。
- 获取方式：`esearch` → `esummary`（实测 200，返回 pubdate/author list/source 等）；`efetch` 可拿全文 XML（未测）。**全文**请走 PMC/Europe PMC，不要假设 efetch 一定有全文。
- 本次抓取 `www.ncbi.nlm.nih.gov/books/NBK25497/` 被 **reCAPTCHA 拦截**（页面标题"正在检查您的浏览器"），未绕过。

---

## 5. Europe PMC

- 实测：`/search?query=EXT_ID:34265844 AND SRC:MED&format=json&resultType=core` → 200，返回 `pmid`、`pmcid: PMC8371605`、`doi`、`isOpenAccess: Y`、`inEPMC: Y`、`hasPDF: Y`、`citedByCount: 37989`、`fullTextIdList`、`fullTextUrlList`。
- 全文：`/rest/PMC8371605/fullTextXML` → 200，**177,189 字节**，`<!DOCTYPE article ... JATS>`；与旧版"PMC OA 是稳定通道"一致。
- 摘要/全文入口：`/rest/{pmcid}/fullTextXML`；`/search?resultType=core` 带摘要与全文链接。
- 分页：`pageSize` 支持到 1000（旧版实测过）；本次 `pageSize=1` 返回 `nextCursorMark`。
- **不稳定**：本次多次请求出现 20–30 秒 ReadTimeout（同一 URL 重试后 200）。→ 必须设置超时 + 有限重试 + 标记"源不可达"。
- 文档页 `webservices/rest/apiDocs` 多次 404 / 超时，**官方配额未核实**（列入未验证）。

---

## 6. Semantic Scholar Graph API

- 官方（`semanticscholar.org/product/api`）：多数端点无需认证，**未认证全体共享 1000 rps 并会被进一步限流**；API key 初始 **1 rps**。214M papers / 2.49B citations。
- 实测：
  - `paper/DOI:10.1038/s41586-021-03819-2?fields=title,citationCount,openAccessPdf,externalIds,abstract` → 200（AlphaFold，42215 引）。
  - `paper/arXiv:1706.03762?fields=title,abstract,tldr,openAccessPdf,venue,year,publicationDate` → 200。
  - `paper/search?query=...` → **429**（多次）；`paper/search/bulk` → 429；`paper/arXiv:1706.03762/citations` → 429；`references` → 200（偶发成功）。
  - 同一会话内也能 200，说明限流是**概率性**的，而不是固定配额。→ 不能把 S2 当主源；作为补充并**允许缺省**。
- 字段陷阱（实测）：arXiv:1706.03762 的 `openAccessPdf.url` 是 `https://arxiv.org/pdf/1706.03762`，但 `status` 是 **`CLOSED`**。→ 用 `url` 存在性判断 OA，不要只看 `status` 字符串。
- 图遍历：`citations`/`references` 端点存在，但本次响应不稳定（429）。

---

## 7. Unpaywall（只读，必须带 email）

- 实测：
  - `?email=example.com` → **422**；`?email=test@example.com` → **422**（旧坑复现）。
  - `?email=probe@university.edu` → 200，返回 `best_oa_location` 结构（`host_type`、`license`、`url_for_pdf`、`oa_date` 等）。
  - `10.1371/journal.pone.0000308`（PLoS ONE）→ 200，有 OA；
  - `10.1038/s41586-021-03819-2`（AlphaFold）→ 200，CC-BY 的 publisher OA；
  - `10.48550/arXiv.1706.03762`（arXiv DOI）→ **404**（与旧版一致：arXiv DOI 不被索引）；
  - `10.1109/tgrs.2013.2259178` → 200，`best_oa_location: null`。
- **诚实说明**：探测用的邮箱是**语法合法但并非真实信箱**（仅验证 API 对占位符的区分）；生产应让用户填**真实邮箱**（Unpaywall 要求可联系）。本次未读到 Unpaywall 官方配额/文档（`unpaywall.org/products/api` 只返回 JS 壳；帮助页重定向到 OpenAlex 帮助）。
- 结论：Unpaywall 适合做"是否有合法 OA 版本"的**附加信号**，不能作为唯一全文入口；必须设 email、处理 422、区分 404 与无 OA。

---

## 8. CORE

- 实测：`/v3/search/works?q=solar&limit=1` → 200（`totalHits: 1207572`）；紧接着重复请求 → **429**。
- 官方文档（`core.ac.uk/documentation/api`）：**需注册 API key**；配额：`/search`（batch）1 次/10 秒，`/search/{query}` 5 次/10 秒；免费。
- v2 建议：不作为核心，只有用户提供 CORE key 且需要机构库灰色文献时启用；默认跳过并标明"未启用"。

---

## 9. OpenReview

- 实测：`api.openreview.net/notes?limit=1` → 403；`api.openreview.net/notes?content.venue=...` → 403；`api2.openreview.net/notes?limit=1` → 403；
- `api2.openreview.net/notes/search?term=systematic%20review&limit=2` → **200**（返回 notes，含 `content.venue`/`venueid`/`paperhash`）；
- `api2.openreview.net/notes?content.venue=ICLR%202024&limit=1` → 403 `ChallengeRequiredError`，`details.challengeUrl` 指向 `openreview.net/challenge?...`；
- `api2.openreview.net/groups?id=ICLR.cc/2024/Conference` → 200。
- 文档（docs.openreview.net）有 API v2 参考，但本次未读全。
- 结论：**需要浏览器验证挑战**；不绕过。v2 核心不接；若用户确实需要 ICLR/NeurIPS 审稿内容，走"用户已在 Edge 打开页面 → CDP 只读"或用户手工导出。

---

## 10. 注册制源（有 key 才可用；本次未用 key，仅验证拒绝语义）

| 源 | 无 key / 占位 key 结果 | 官方要点（已读页面） |
|---|---|---|
| WoS Starter | 401（`api.clarivate.com/apis/wos-starter/v1/documents?...`） | `developer.clarivate.com/apis/wos-starter`：免费试用 **50 次/天、1 rps、不给被引数**；机构成员 5,000/天、5 rps；集成版 20,000/天。需要注册应用 + API key。 |
| Scopus/Elsevier | 占位 key → 401 | `dev.elsevier.com/api_key_settings.html`：新 key **默认无数据访问权限**，需机构 entitlement；配额按 7 天重置；Scopus Search 20,000/周、9 rps；Abstract Retrieval 10,000/周、9 rps；429 有 `X-ELS-Status: QUOTA_EXCEEDED`；限流与配额是两种 429。 |
| Springer Nature | 无 key → 401 `Authentication failed. API key is invalid or missing`（openaccess 与 meta v2 都是） | `dev.springernature.com` 需登录，本次未读到配额。 |

→ v2 结论：这些源的**边际价值低、维护与合规复杂**（entitlement、key 管理、401/402/429 语义），**不进核心**；留作"可选 provider"，默认跳过并说明"没有 key/无许可"。这同时呼应 S1 的 schema 预算结论：每个常驻工具都交固定成本。

---

## 11. DOAJ

- 实测：`doaj.org/api/search/articles/solar?pageSize=1` → 200；`/api/docs` 可读。
- 官方文档：**所有路由 2 次/秒**（突发最多排 5 个）；免费公开；搜索语法为 Elasticsearch query string（禁用通配/正则/模糊/邻近）；文章检索字段 `title/doi/issn/publisher/abstract`。
- 用途：期刊质量信号（OpenAlex `is_in_doaj` 更省事）；不建议作为文章发现主源。

---

## 12. 附：按刊检索与引文实测数据（用于契约设计）

| 查询 | 结果 |
|---|---|
| OpenAlex `/sources/issn:0196-2892?select=...` | 200：`IEEE Transactions on Geoscience and Remote Sensing`，`issn_l: 0196-2892`，`type: journal`，`is_oa: false`，`is_in_doaj: false`，`h_index: 421`，`2yr_mean_citedness: 11.0` |
| Crossref `/journals/0196-2892` | 200：`ISSN: ['0196-2892','1558-0644']`，`counts.total-dois: 28020`，publisher IEEE |
| Crossref `filter=issn:0196-2892` | 200，`total-results: 28021` |
| Crossref `filter=issn:0196-2892&query.title=jamming` | 200，`total-results: 26` |
| OpenAlex `filter=primary_location.source.issn:0196-2892,title.search:jamming&group_by=publication_year` | 200（会话早段）；`filter=issn:...` 400 |
| OpenAlex `works?filter=doi:10.1109/tgrs.2013.2259178&select=...` | 200：W1974340448，`is_retracted:false`，`referenced_works_count:24`，`cited_by_count:183`，`best_oa_location:null` |
| OpenAlex `works?filter=openalex_id:W2741809807\|W1560783210` | 200，批量返回 2 条，`referenced_works` 42/44 条 |
| OpenAlex `works?filter=title.search:polarization jamming&group_by=primary_location.source.id` | 200（会话早段，返回分组） |

---

## 13. 结论（写给 v2 实现）

1. **必须有 key 的只有 OpenAlex**（否则共享额度随机耗尽、无 cursor 翻页）。其余核心源均可无 key：Crossref、arXiv、Europe PMC、PubMed、DOAJ。
2. **429 要分型**：OpenAlex `daily_budget`（等 reset，不重试）；OpenAlex `requests_per_second`（按 Retry-After 等）；Crossref 秒级限流（降速）；S2 概率性限流（降级/跳过）；Elsevier `QUOTA_EXCEEDED`（等 7 天，不可重试）。**一个统一的 `RateLimit` 错误对象 + `retry_after_seconds` + `is_daily`** 即可覆盖。
3. **可复现的敌人是"计数会变"**：OpenAlex `timed_out` 的部分结果、每晚数据更新、keyless 共享额度、S2 随机 429。→ 检索日志必须存 `retrieved_at`、`http_status`、`partial: boolean`、`budget_remaining`，PRISMA 计数只认 `partial=false` 的记录。
4. **DOI 核验不能靠模糊搜索**（实测会返回高分的不相关记录）；要字段级比对 + 阈值 + 明确"未找到"。
5. **撤回要双查**：`is_retracted || type == 'retraction'` + Crossref `update-to`。
6. **不要用 `search=` 做精确的"主题相关"判定**：它在全文+关键词上匹配且相关性含引用加成；发现阶段可用，进入 PRISMA 计数前应以 `title_and_abstract.search`（或明确策略）为准并记录差异。

## 14. 复现（最小片段）

```python
import requests
H = {"User-Agent": "ResearchDeskProbe/1.0 (mailto:你的真实邮箱)"}
s = requests.Session(); s.headers.update(H)

# OpenAlex 单条（免费，无 key 也消耗共享预算），观察预算头
r = s.get("https://api.openalex.org/works", params={"filter": "doi:10.1109/tgrs.2013.2259178",
      "select": "id,title,is_retracted,type,best_oa_location"}, timeout=30)
print(r.status_code, {k: v for k, v in r.headers.items() if "RateLimit" in k or k == "Retry-After"})

# Crossref 按刊 + 标题词
r = s.get("https://api.crossref.org/works", params={"filter": "issn:0196-2892", "query.title": "jamming",
      "rows": 5, "select": "DOI,title,author,issued,is-referenced-by-count"}, timeout=30)
print(r.status_code, r.json()["message"]["total-results"])

# Europe PMC 全文 JATS
r = s.get("https://www.ebi.ac.uk/europepmc/webservices/rest/PMC8371605/fullTextXML", timeout=60)
print(r.status_code, len(r.text), r.text[:80])

# Unpaywall（真实邮箱）
r = s.get("https://api.unpaywall.org/v2/10.1371/journal.pone.0000308", params={"email": "你的真实邮箱"}, timeout=30)
print(r.status_code, r.json().get("is_oa"))
```

（用 `curl` 亦可；OpenAlex 字段形状以 2026-12-15 为准，接口会演进。）
