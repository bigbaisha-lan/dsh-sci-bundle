# S2 · 文献检索与系统综述流水线（v2 重启调研笔记）

> 日期：2026-12-15 ｜ 作者：S2（子代理）｜ 状态：调研完成，**不含实现决策以外的结论**
> 依据：`docs/RESTART-BRIEF.md`、`docs/CONTRACTS.md`、`docs/VERIFICATION.md`；本轮实测探针 `research/probes/s2-api-probe.md`、`research/probes/s2-network-video-probe.md`；来源日志 `research/notes/s2-sources.md`（引用时写 `[Sxx]` / `[Txx]` / `[Pxx]`）。
> 证据口径：L1 自测/自述｜L2 官方文档、真实源码、真实 API｜L3 独立人工标注。**本笔记只把 ≥L2 的写成结论**；个人经验与厂商自评单独标出。

---

## 0. 一页结论

1. **v2 的检索层做"薄而硬"的发现层，不做第二个 PaperQA2/STORM。** 发现只接 **OpenAlex（主，需用户 key）+ Crossref（DOI 核验/补全）+ Europe PMC/PubMed（生物医学）+ arXiv（预印本）** 四个核心源；DOAJ 只做期刊信号；Unpaywall 只做 OA 位置。WoS/Scopus/Springer/CORE/OpenReview **不进核心**，作为"注册制可选 provider"，无 key 时明确跳过。[S21][S12][S13][S15][S30]
2. **"检索全绿但结果是噪声"的根因不在检索器，而在三件事：把 `search=` 当主题相关判定、不做字段级核验、把 200 当有内容。** OpenAlex `search=` 会搜到全文+关键词且相关性带引用加成；Crossref `query.bibliographic` 对任何输入都返回"最像的"记录（实测构造假标题仍得 30+ 分）；所以**噪声要在结果模型里被显式标出，而不是靠检索器"更聪明"**。[S03][S21]
3. **审计的核心是"计数可复现"**。PRISMA 2020 流程图要求每阶段数字与排除理由 [S16]；PRISMA-S 要求检索策略**逐库原样粘贴**、写清限制/过滤/检索日期 [P03]。而 OpenAlex 会因 `timed_out`、夜间更新、共享额度而产生**会变的计数** [S01][S03] → 日志必须记 `retrieved_at / http_status / partial / budget_remaining`，PRISMA 计数只认 `partial=false`。[S21]
4. **429 不是一种错，是五种**：额度耗尽（等 reset，不重试）、秒级限流（按 `Retry-After` 等）、概率性限流（S2，跳过/换源）、配额硬上限（Elsevier 周配额，等 7 天）、鉴权失败（401，别重试）。一个 `RateLimit{retry_after_s, is_daily, reason}` 统一表达即可。[S01][S08][S11][S12]
5. **工具数量要克制**：旧包 35 个常驻工具占可见 schema 的 31.5%（S1 探针，`research/probes/s1-budget.md`）；其中 `rd_wos/rd_springer/rd_elsevier`、`rd_obsidian_*` 等无配置时只能失败或跳过。v2 建议把检索类收敛为 **3 个入口**：`search`（跨库发现 + 日志）、`snowball`（引文）、`review`（PRISMA 记录）。
6. **v2"精简高效"的最小范围**：发现层 4 源 + 可见过滤 + 跨库去重 + 引文追溯 2 向 + PRISMA 记录（初始化/日志/筛查/计数）+ 引用核验（字段级比对）+ 按刊检索（ISSN，逐刊串行）。**不做**：全文 PDF 抓取（留给宿主/用户）、LLM 摘要/重排（宿主已有 `paper_*` 与 `research`）、浏览器自动化（CDP 保留但只读）。

---

## 1. 工具/项目调研：各做对了什么、哪部分值得抄

### 1.1 PaperQA2（Future-House）—— **"局部证据 + 段级引用"路线**

- 仓库活跃（9,778 stars，2026-12-14 有 push；Apache-2.0），版本 2025-12 起改 CalVer，v5 即 PaperQA2。[T01][S17]
- 管线三段：**Paper Search（LLM 生成关键词查询 → 抓候选）→ Gather Evidence（向量检索 top-k → 逐块 contextual summary → LLM re-score & 选）→ Generate Answer（只带最好的摘要进 prompt）**。[S17]
- 三个可迁移点：
  1. **每段证据都带"关于当前问题的摘要+分数"**，最后只用 `answer_max_sources` 条 → 这正是"把主张挂在段落上"的检索侧对应物（对应本项目的 `Passage` + `Claim`）。
  2. **索引与解析分离**：manifest CSV（`file_location, doi, title`）可覆盖 LLM 推断的元数据；索引按 Settings 哈希复用 → 承认"元数据推断有不确定"，给出确定性覆盖入口。[S17]
  3. **速率限制是一等配置**（`rate_limit` 字符串、`tier1_limits` 预置、`CROSSREF_API_KEY`/`SEMANTIC_SCHOLAR_API_KEY` 用于大批量）→ 外部配额进入产品配置而非硬编码。[S17]
- **不要照搬**：其 README 自述"内部有 citation traversal 等工具未开源、需要自备 PDF"[S17]；它的去重不在 `agents/search.py`（实测该文件无 dedup/doi 逻辑，只有 `min_score` 与 `files_filter`）[S18]。它的强项是"给定文献集合后的问答/汇总"，不是"从零做可复现检索"。
- 评估：LitQA2（LAB-Bench 一部分）+ 人类对照；作者宣称超过 PhD/postdoc 水平（[T19]，**作者自述**）。X 上 Ethan Mollick 的个人试用为正面但属个人经验 [T18]。

### 1.2 GPT Researcher —— **planner/execution 双 agent，但默认依赖商业搜索**

- 31,183 stars，Apache-2.0，活跃。[T02]
- 流程：planner 生成子问题 → execution agents 抓取 → 每源摘要并保留来源 → 汇总成报告。[T02 README]
- 关键事实：**默认 retriever 是 Tavily**（README 要求 `TAVILY_API_KEY`）→ 对学术场景是"通用网页搜索"，不是索引检索；支持本地文档与 MCP。Deep Research 宣称约 $0.4/次（作者口径）。
- 可迁移：**"问题分解 → 并行抓取 → 逐源摘要并保留出处"** 的分工，以及把 trace 交给 LangSmith 做可观测。**不可迁移**：把网页意见多数投票当证据（其 disclaimer 明说"抓更多站点、取最常见信息"）。

### 1.3 STORM（Stanford OVAL）—— **"先问再写"，但不是综述工具**

- 32,055 stars，MIT，最后 push 2025-09-30（活跃度下降）。[T03]
- 两阶段：pre-writing（搜资料、生成大纲）→ writing（按大纲带引用写全文）。核心创新是 **perspective-guided question asking** + **simulated conversation**；Co-STORM 加 moderator 与人协同、动态 mind map。[S23]
- README 自述：**不能产出可发表的综述**，对维基编辑的 pre-writing 有帮助。retriever 可换（Bing/You/Serper/Brave/SearXNG/DDG/Tavily/Google/Azure），`rm.py` 里 retriever 有 `exclude_urls` 与 `is_valid_source` 回调。[S26]
- 可迁移：**"好问题比好搜索更重要"**，以及检索层的显式过滤钩子。**不迁移**：全文生成（本项目定位是证据台账，不是写手）。

### 1.4 OpenScholar（UW/AI2）—— **"段落级检索 + 后验引用归因 + 自反馈"**

- 1,703 stars，Apache-2.0，最后 push 2025-08。[T06]
- 管线：peS2o（4500 万论文）索引 → retriever（top-10 段落）→ 可选 cross-encoder reranker → 生成 → **post-hoc citation attribution**（生成后把句子对应回来源）→ 可选 self-feedback（查询改写再检索）。有 `--min_citation`（按被引数过滤）与 `--max_per_paper`（同一篇最多几段）。[S24]
- 源码 `use_search_apis.py` 显示：用 LLM 生成多条 Semantic Scholar 查询，再按 S2 paper id 取元数据；需要 `S2_API_KEY`，代码里有 sleep 节流。[S25]
- 可迁移：**"每篇最多贡献几段"**（防止单篇论文统治上下文）与**后验引用归因**的思想（与本项目 `Claim ⇄ Passage` 同构）。**不迁移**：本地 2 亿向量索引（资源门槛）。

### 1.5 Elicit（商用）—— 值得抄的是**流程阶段与配额语义**

- 官方 API 文档列出系统综述 session 的 `executionStage`：`gathering_sources → screening_abstract → screening_fulltext → extracting_data → generating_report → done`；429 = 100 请求/分钟/IP，封 5 分钟；402 = 配额耗尽且 session 可 **pausedForInsufficientQuota** 后 `resume`（可恢复、非重试）。[S27]
- 厂商自评（**L1，只作宣称**）：58 篇已发表综述作参照，screening recall 93.6%、specificity 62.8%；"criteria 正确时 recall ~96.4%"；抽取 94–99% 准确；还引用 VDI/VDE、CSIRO 外部评估 [T09]。
- 方法学上值得注意的两点：(a) 他们**把"纳入"当正类、以 recall 为主指标**（漏掉相关论文代价最高），与旧版"拿不准放行"原则一致；(b) 假阳性集合是用另一搜索引擎的检索结果构造的——**不是真实筛查队列**，所以 specificity 数字不能直接外推。

### 1.6 ResearchRabbit / Litmaps / Connected Papers / SciSpace / Consensus —— **产品存在，方法不公开**

- ResearchRabbit 官网与教程站 200 [T10]；官方教程原话（字幕）强调**基于引用网络从种子扩展**、地图按"奠基/近期有影响/新兴"分区、提示给保存加一句理由、可命名检索旅程回访 [T11]。
- 这些是**闭源 SaaS**，没有可引用的方法论文；对 v2 的用处是"交互形态参考"（引文网络可视化），不是算法依据。SciSpace（原 Typeset）与 Consensus 均确认存在 [T20][T21]，未深入。

### 1.7 ASReview + PRISMA2020 + Rayyan —— **筛查与流程图有成熟开源件可复用**

- **ASReview**（1,088 stars，活跃）：主动学习优先推送，输出标签与决策时间，配套 Nature MI 论文摘要写明人工筛查"error prone and inefficient because of extremely imbalanced" [T07][P05]；其 README 说明 v3 自动隐藏重复记录并能导出 [S20]。社区视频把 **SAFE 流程**（随机抽样→主动学习→深度学习→评估）与停止规则、PRISMA 2020 报告讲清楚 [T14]。
- **PRISMA2020 R 包**（316 stars）：从模板 CSV 生成合规流程图，可交互（每框链到检索记录）[S19]。PRISMA 官网也提供四套 Word 模板与 Shiny 版 [S16]。
- **Rayyan**：双人盲筛的事实标准（[P04] 经 Crossref 核实存在）。
- 结论：**PRISMA 数字重算 + 流程图渲染**应自建（必须与自己的日志同源，不引外部 CSV 手工填），但**筛查 UI 可让用户选 Rayyan/ASReview**，插件负责导入/导出标准格式。

### 1.8 文献搜索"噪声"这件事，业界共识是"过滤要显式、来源要可数"

- STORM 的 retriever 有 `exclude_urls`/`is_valid_source` 回调 [S26]；PaperQA2 用 manifest 覆盖元数据推断 [S17]；OpenScholar 有 `min_citation` 与 `max_per_paper` [S24]。**没有一家宣称"我们的检索器不会带回噪声"**——它们都把噪声控制放在**显式参数/过滤**上。这与本项目"过滤可见"原则同向 [VERIFICATION §6]。

---

## 2. 学术 API：真实能力与限制（摘要；细节见 `s2-api-probe.md`）

| 源 | 无 key | 实测要点 | 配额/限流（官方） | 全文 | v2 建议 |
|---|---|---|---|---|---|
| **OpenAlex** | 可用但共享 IP $0.10/天 | 实测约半小时内用完（13:26–13:52）；429 带 `Retry-After`（到午夜 UTC）；`filter=issn:0196-2892` 返回 400，`filter=primary_location.source.issn:0196-2892` 返回 200；`is_retracted` 对"撤稿通知记录"为 false 但 `type=retraction` | $0.10/天(keyless, 按 IP)、$1/天(免费 key)；search $1/1000；cursor 需 key；`timed_out` 部分结果 | 元数据 + OA 链接 | **主索引**，必须有用户 key；记录 `budget_remaining`；计数只用未超时响应 |
| **Crossref** | 是 | polite 池头 `x-rate-limit-limit:10 / 1s / concurrency 3`；abstract 常缺失或 JATS；`query.bibliographic` 对假标题也返回高分记录 | 公开 1/s(查询)、5/s(DOI)；polite 3/s、10/s；并发 1/3 | 元数据 | **DOI 核验/补全/期刊计数**；必须字段级比对 |
| **arXiv** | 是 | Atom 200；条目的 `arxiv:doi`、pdf link 可用 | ToU：每 3 秒 1 次、单连接 | 预印本 PDF | 预印本发现；遵守 3s 间隔；重试 1 次长退避 |
| **PubMed** | 是 | 响应头 `X-Ratelimit-Limit: 3`；esearch/esummary 200 | 3 rps / 10 rps(key) | 无（走 PMC） | 生物医学补充 |
| **Europe PMC** | 是 | `fullTextXML` 200（AlphaFold 177 KB JATS）；**间歇超时**；docs 页 404 | **未核实**（文档不可达） | **PMC OA JATS** | 生命科学 JATS 全文 |
| **Semantic Scholar** | 是但随机 429 | paper 200；search/citations/bulk 429；`openAccessPdf.status=CLOSED` 但 url 指向 arXiv | 未认证共享 1000 rps 且会再限；key 初始 1 rps | OA 链接 | **可选**，不承担发现；429 就跳过 |
| **Unpaywall** | 需 email | 占位邮箱 422；语法合法邮箱 200；arXiv DOI 404；IEEE 1 篇无 OA | 未读到官方配额 | OA 位置 | **可选**；必须用户真实邮箱；区分 422/404/无 OA |
| **CORE** | 需注册 key | 首次 200，随后 429 | `/search` 1 次/10 秒 | 部分机构库 | 可选；默认跳过 |
| **OpenReview** | 部分 | v2 `/notes/search` 200；按 venue 拉取 403 Challenge | 未核实 | PDF 链接 | 不接核心；不绕挑战 |
| **DOAJ** | 是 | articles 200 | 2 次/秒，突发排 5 | 否 | 仅作期刊信号（OpenAlex 的 `is_in_doaj` 更省） |
| **WoS Starter** | 否（401） | — | 试用 50/天 1 rps 且**不含被引数**；机构 5,000/天 | 否 | 可选 provider，默认跳过 |
| **Scopus/Elsevier** | 否（401） | 占位 key 401 | 新 key 默认无数据权限；Scopus Search 20,000/周、9 rps；429 `QUOTA_EXCEEDED` | 否 | 可选；优先级最低 |
| **Springer** | 否（401） | 无 key 401 | 未读到 | OA API 给 OA 链接 | 可选，默认跳过 |

**从表中得出的契约要求**（不是实现细节，是数据模型必须能表达的）：
1. 每个源返回统一 `SourceRecord` + `FetchStatus{ok|empty|rate_limited|auth_required|blocked|timeout|error}`，**"失败"与"空"分开**；
2. `RateLimit` 带 `retry_after_s / is_daily / reason`；
3. `Partial` 标志（OpenAlex `timed_out`）；
4. `query_cost` 或 `budget_remaining`（OpenAlex 头）；
5. `retrieved_at` + `strategy_hash`（PRISMA-S 要求"原样粘贴"，见 §3.5）。

---

## 3. 流水线各环节的做法与取舍

### 3.1 去重（dedupe）

- 业界做法（Bramer 等，JMLA 2016 [P07]）是在 EndNote 等工具里按 **DOI → 标题+年份 → 标题相似** 分层去重，因为多库结果大量重叠；ASReview v3 也把"重复标题/文本"自动隐藏 [S20]。
- 对本项目的建议：**三层、可解释、幂等**
  1. 规范化标识符（DOI 小写、去 `https://doi.org/` 前缀、arXiv ID 去版本号、PMID/PMCID）；相同 → 合并；
  2. 标题规范化（小写、去标点/空白、去副标题可选）+ 年份 ±1 → 合并；
  3. 标题 token Jaccard ≥ 阈值（如 0.9）且第一作者姓氏相同 → **标记为"疑似重复"但保留两条**，让用户决定（拿不准放行）。
- 关键设计：**合并结果必须留下 `mergedFrom: [ids]`**，PRISMA 的"去重后剩余"才能回到原始 N 条记录逐条对账；不能只报一个减少数（旧版 VERIFICATION §6 的"过滤可见"延伸到去重）。
- 幂等：同 id 重复导入不新增记录（旧版 `contentHash` 思路复用）。

### 3.2 质量/主题过滤（"全绿但噪声"的直接答案）

旧版已做过两条（`isCitableArticle`、`isTopicallyRelevant`），本轮实测补上了它们的**认识论边界**：

1. **主题相关性判定不能用检索排序代替**。OpenAlex `search=` 命中全文与关键词、且 relevance 含被引加成 [S03]；所以"排在前面"≠"相关"。`isTopicallyRelevant` 仍有价值（要求查询主题词出现在标题/摘要），但要**记录规则版本与命中字段**，并可被用户关闭。
2. **类型过滤不能靠单一 type**。Crossref 的 `type` 有 `other` 这类粗标（旧坑 15）；建议**黑名单 + 显式白名单 + 报告**：默认剔除 `component/dataset/peer-review/journal-issue/retraction`（**撤回通知要剔除但记入"撤回关联"**），放行 `article/journal-article/proceedings-article/book-chapter/reference-entry/other`。
3. **撤回双查**：`is_retracted || type == 'retraction'` + Crossref `update-to`（实测：Crossref 有 `source: retraction-watch` 和 `publisher` 两类）[S21]。不要只信 OpenAlex 的 `is_retracted`。
4. **疑似劫持期刊**：OpenAlex 有 `primary_location.source.is_suspected_hijacked` 与 `summary_stats.h_index` [S04]。这些是"信号"不是"判决"；只能作为可见标记，不能自动拉黑（否则犯"按出版商数据质量丢文献"的错）。
5. **过滤要报三件事**：原始 N → 保留 M；**每类过滤的数量**；**被过滤样本（≥3 条，带 id/标题/原因）**；以及**规则版本**。任何"静默丢弃"都不可接受 [VERIFICATION §6]。
6. **不要做"看起来全绿"的过滤测试**：用**留出集**（真实查询的真实结果，含明确噪声与明确相关），并且每条规则配**反向样本**（必须不被过滤的真实论文）——这正是 VERIFICATION 的第三道防线。

### 3.3 按刊检索（journal-scoped search）

- OpenAlex：`filter=primary_location.source.issn:0196-2892`（实测 200）；**不能**用 `filter=issn:`（实测 400）[S21]。期刊元数据用 `/sources/issn:0196-2892`（实测返回 `h_index`、`2yr_mean_citedness`、`is_in_doaj`、`is_oa`、`is_suspected_hijacked` 等）。
- Crossref：`/journals/{issn}`（实测返回 ISSN 列表与 `counts.total-dois`）与 `filter=issn:...&query.title=...`（实测 `total-results=26`）。
- **逐刊串行，不做并发**（OpenAlex 共享额度下并发只会更快 429；Crossref 有并发上限 3）。每刊必须报 `covered / empty / failed` 三态并带原始计数；列表来源三层（manual > derived > builtin）**不静默并集**。
- **handsearching（逐期人工过）不做**，也不宣称做了；真正的系统综述在 PRISMA 里应写明"仅数据库检索，未 handsearch"或不适用（不同学科差异大 [T13]）。按刊检索定位为"期刊清单确认后的定向检索"，不是"全刊访问"。
- 期刊发现的 `group_by` 控制的是分组数，未登记来源要披露（旧坑 17）；本次 OpenAlex `group_by=publication_year` 实测 200（会话早段）。

### 3.4 引文追溯（snowballing）

- 方法学参照 Wohlin 2014（前向/后向滚雪球，有起始集与迭代）[P06]；实现层面：
  - 后向：OpenAlex `/works/{id}?select=referenced_works`（实测 W2741809807 → 42 条）+ **批量按 OR ≤100 取元数据**（实测 `openalex_id:...|...` 200）；
  - 前向：`filter=cites:W...`（实测 200，首次成功；后续受额度限制 429）；
  - 分页：**cursor（需 key）**，只拿第一页会少结果（旧坑 21）；
  - S2 的 citations/references 可做补充但随机 429 [S21]。
- 设计要点：记录**起始集**、**每轮新增**、**轮次/停止规则**（例如新增中位被引或达到轮次上限）、**每颗种子贡献**；种子应来自用户确认的"可信文献"，而不是检索排名（ResearchRabbit 的官方教程强调了这点 [T11]）。
- 与关键词检索互补：引用网络能抓到"名字不同但概念相同"的工作；但**前向引用有滞后**（新预印本无引用），后向引用只有"高被引工作的参考文献" —— 需在结果里说明"来源=引文，可能偏向经典"。

### 3.5 PRISMA / 可复现检索记录

- **规范层**：PRISMA 2020 有 27 项清单与流程图（四阶段 + 排除理由）[S16]；解释文件 [P02]；PRISMA-S 专门规范检索报告，16 项，要求：
  - 全检索策略**逐库原样粘贴**（Item 8）；限制（时间/语言/设计）须说明并给理由（Item 9）；是否有过滤器（Item 10）；复用他人策略要引出（Item 11）；检索日期（Item 13）；记录管理（如去重）[P03]。
  - **PRISMA-S 明确说"补充材料可上传去重前后的所有参考文献列表"**，同时提醒摘要可能受版权限制 [P03] —— 这为 v2 的"检索日志 + 参考文献列表导出"提供了规范依据。
- **数字重算**：照旧版做法：`prisma_counts.json` 从 `search_log.json` + `screening_log.csv` 重算，**排除必须有理由**。新增：
  - 只统计 `partial=false` 的检索；
  - 把"去重前/后"与"筛查各阶段"分开，并允许"识别自多个来源"（PRISMA 2020 新流程图有 "Other methods" 分支与"其他来源"模板）；
  - 每阶段可附一行"规则版本/查询 id"，对应 PRISMA-S 的"原样粘贴"。
- **取哪些数**：`records identified`（每源）、`duplicates removed`、`records screened`、`excluded at title/abstract`（带理由）、`reports sought/not retrieved`、`reports assessed`、`excluded at full-text`（带理由）、`studies included`。无理由的排除 = 不可复现。
- **不要伪造流程图数字**：没有日志就是没有；旧版"没数据就报错，不画假图"保留。
- **handsearching / grey literature** 不做，就在方法里明确说"未做"。

### 3.6 引用核验（citation verification）

本轮实测给出两个**硬事实**：
1. `query.bibliographic` 对**不存在的标题**也会返回高分记录（构造"Quantum teleportation of sourdough bread via gravitational waves"→ 返回 SSRN 引力波数值分析 32.7 分、一本书的"Sourdough Bread"章节 30.0 分）[S21] → **"检索到即存在"是错的**。
2. 查 "Attention Is All You Need Vaswani 2017" 时前 3 条是 2025 年、DOI `10.65215/...` 的同名记录，不是 NeurIPS 原文 [S21] → **同名/异年记录必须先消歧**。

建议的核验算法（字段级、可解释）：
- 输入：引用字符串或结构化字段（title/authors/year/venue/doi）。
- 若有 DOI：`/works/{doi}` → 存在性 + 标题/作者/年比对 → 输出 `match | mismatch(field list) | not_found`。
- 无 DOI：`query.bibliographic` 取 top-5 → 逐条打分：标题规范化相似度（token Jaccard / 归一化编辑距离）、第一作者姓氏、年份 ±1、期刊/会议。**通过门槛**：标题相似 ≥0.9 且（第一作者或年份）一致；否则输出候选列表与"需人工确认"。**永不在低于门槛时自动补 DOI**。
- 撤回：双查 OpenAlex + Crossref `update-to`。
- 输出：每条引用一行 `{ citedFields, resolved: {doi,title,year,venue,authors}, checks:[{field, expected, got, pass}], verdict }`；这是"审计"的最小单元。

---

## 4. 视频/X/博客里的实操经验（有原文者才引用）

- **ResearchRabbit 官方教程（字幕 90 段）** [T11]：从"你信的论文"做种子 → grow → 按引用关系铺图；图里**奠基文献（左上）/近期有影响（右上）/新兴（右下）**分开看；提示"保存时写一句为什么"、给检索旅程命名方便回访。→ 可移植到 v2 的**种子集**与**保存理由**字段（但我们的 `Source` 契约目前没有"保存理由"位；可作为 `note`/provenance 扩展，**不动既有字段**）。
- **shribe! PRISMA 流程视频（字幕 215 段）** [T13]：PRISMA **不规定怎么检索、选哪些库**，只规定怎么报告；四阶段（identification/screening/eligibility/included）；示例里明确"去重 4 篇 → 371 篇 → 筛掉 68 篇 no original research"。→ 与"S2 只做报告与计数、不替用户定义检索方法"一致。
- **ASReview 教程（字幕 865 段）** [T14]：SAFE 四步与**停止规则**必须公开，最后按 PRISMA 2020 报告。→ 若 v2 将来加"AI 筛查"，必须同时有停止规则与可见的命中率审计；否则不做。
- **X：Ethan Mollick** [T18]：对 PaperQA 的个人正面试用（"tested it against papers I wrote"）——只是"使用者印象"，不能当指标。
- **B 站**：中文 PRISMA/检索视频大量存在（[T15][T16][T17]），但 `player/v2` 的 `subtitles` 为空（无 CC/未登录），**只有标题与简介**；因此不引用其内容结论。`BV1C5411T7vc` 的简介明确列了"如何有效管理检索记录"这一痛点（元数据级）。
- **受阻**：YouTube `OIxiqW596nw`（Dr Amina Yonis，PRISMA+PICO+AI，18:24）字幕被 bot 校验拦住；作者线程（Thread Reader）超时。均未取证，不引用。

---

## 5. 重点回答

### Q1 如何避免"检索全绿但结果是噪声"？

1. **把"成功"拆成多轴**：`搜到 N 条`（网络成功）≠ `N 条可引`（质量）≠ `N 条相关`（主题）≠ `N 条完整`（`partial=false`）。工具返回必须同时给这四个数（旧版已做前三个，缺第四个）。
2. **相关性要有可解释判据**：主题词出现在标题/摘要（中文 bigram），并输出"命中词/字段"；不把检索排名当相关。
3. **不信任检索排序**：OpenAlex relevance 含被引加成、Crossref query 永远给"最像的" → 进入计数前必须过字段级阈值 + 人工可复核。
4. **过滤可见 + 拿不准放行 + 留出集**（第三次防线，见 VERIFICATION）。
5. **真实 API 回归**：用真实查询跑一次"原始→保留→样本"的对照（旧版 L3 做法的复用）；每次改规则都跑，且留反向样本。
6. **不要把"200"当内容**：Europe PMC 间歇超时、OpenAlex `timed_out`、S2 随机 429 —— 状态码不是证据 [VERIFICATION §6.29]。

### Q2 如何保留可复现与可审计？

- **检索日志**（每条查询一行）：`{id, ts, source, endpoint, query_raw(逐库原样), strategy_hash, filters, page/cursor, status, partial, cost, budget_remaining, result_count, retrieved_ids}`。PRISMA-S 要求"原样粘贴"，所以 `query_raw` 要原样存（不是模板）。
- **来源全链路可回溯**：每条合并记录保留 `mergedFrom` + 首次检索 id；被过滤的记录也保留（软删除/status=filtered）并附原因与规则版本 → 用户可复核，而不是"从结果里消失"。
- **筛查日志**：每条 `{record_id, stage, decision, reason, decided_by, ts}`；排除必须有理由；**人工签字**才 mark included（与台账的 authority 规则同构：模型不能自签）。
- **计数重算**：`prisma_counts` 由日志计算，不手填；`partial` 数据不入账。
- **一次运行 = 一个不可变 `run_id`**：查询、去重、过滤版本、计数、样本快照都可以回放；记录 `schemaVersion`、规则版本、代码版本（hash）。
- **脱敏**：key 永不进日志/返回值（旧坑 22）；错误只回状态码+`reason`，不回 body。

### Q3 429/配额/代理/限流的现代解法

| 状况 | 判据 | 处理 |
|---|---|---|
| OpenAlex 日额度耗尽 | 429 + `reason: daily_budget` + `Retry-After` 到午夜 | **不重试**；标 `rate_limited(daily)`，给"加 key / 明日再试"建议；可降级到 Crossref/arXiv/Europe PMC |
| OpenAlex 秒级限流 | 429 + `reason: requests_per_second` | 等 `Retry-After`（通常 1s）+ 抖动；指数退避；全局单飞 |
| OpenAlex 大布尔搜 | 429 `broad_boolean_query` | 串行、间隔 ≥1s（key 2/s） |
| OpenAlex `timed_out` | 200 + `meta.timed_out` | 拆查询/缩小范围重跑；本次结果标 `partial` 且**不计入 PRISMA** |
| Crossref | 429/延迟上升 | 用 `mailto` + 可识别 UA；降速；响应时间上升即退避 |
| arXiv | 406/429 | 3 秒/次硬限；重试 1 次 + 长退避（旧版经验：重试会延长封禁，别硬顶） |
| S2 | 随机 429 | **跳过该源**并告知；不要作为唯一来源 |
| Elsevier/WoS | 401/403、`QUOTA_EXCEEDED` | 401 不重试；周配额等 7 天 |
| 代理 | 搜索工具报 socks5 ECONNREFUSED | **学术 API 直连**，别把代理当必需；YouTube/X/Google 才需要系统代理（且 Node fetch 不读系统代理，旧坑 28） |
| 并发 | — | **每源串行、全局单飞**（进程内互斥 + 落盘时间戳跨进程），一次运行内不并发；旧版 `throttle` 经验保留 |

额外：**预算可见**（OpenAlex 头/`/rate-limit` 需 key）→ 结果里报"今日剩余"；**缓存**（Crossref 建议缓存；v2 按 `query_hash + source + filters` 缓存，带 TTL）；**"拿不到就说拿不到"**（不静默返回 0）。

### Q4 v2 这一块怎么"精简高效"？

**工具数（从 15 个检索/流程工具收敛为 3+1）**：
- `rd_search`：跨库发现 + 过滤 + 去重 + 日志（替代 `rd_search_import` 的职责，import 成为可选参数或自动）；
- `rd_snowball`：前向/后向引文；
- `rd_review`：`op = init | log | screen | status | export`（把 `rd_review_init/search_log/screen/extract/status` 合成一个入口；PRISMA 是**多步骤低频**操作，适合一个入口 + 状态机）；
- `rd_journal_search`（按刊）可留作独立工具（它是"用户确认清单后的定向搜"，语义不同）；`rd_journal_derive`/`rd_topic_journals` 合并为"期刊发现"一个入口。
- `rd_fulltext`、`rd_wos`、`rd_springer`、`rd_elsevier`、`rd_browser_read`、`rd_figure`：**不进核心工具表**，作为可选/低频入口（呼应 S1 的 schema 预算结论）。
- 去掉重复入口：旧版 `rd_search_import` 与 `rd_search` 只差"是否入库"，应合成一个。

**共享层（一个适配器层 + 一个结果模型）**：
- 适配器只做：`buildRequest` / `parseResponse` / `classifyError` / `rateLimitFromHeaders`；四源各一个薄适配器，**共享** HTTP、重试、单飞、缓存、凭据、scrub。
- **统一结果模型** `SearchHit`（一份，不是每源一份）：`{ source, sourceId, doi, arxivId, pmid, pmcid, title, authors[], year, venue, abstract?, type, citedBy?, isOa?, oaUrl?, retraction?, raw }` + `FetchEnvelope{ status, partial, rateLimit?, cost?, budgetRemaining?, retrievedAt, queryRaw, strategyHash }`。
- 去重、过滤、分类、计数全部只读统一模型 → 新源只写适配器，不改核心（契约不变量：新源不触发 L0 改动）。
- 凭据：`ctx.credentials → 环境变量 → _keys.local.env`（沿用旧版优先级），key 永不进 Config/日志/返回值；无 key 走"明确跳过"状态。

**不重造宿主已有的**：`@copylee/dsh-academic` / 宿主 `paper_*` 已覆盖的多源检索、OA 全文、引文/BibTeX、参考文献核验、Zotero 9 个技能 [architecture-v2.md]；宿主 `web_search`/`research` 覆盖通用网页。S2 只补它们缺的：**日志、可复现、去重/过滤可见、PRISMA 记录、统一结果模型**。分工一句话：**宿主找资料，插件记过程**。

### Q5 明确的建议（做/不做）

**做**（v1 检索里程碑）：
1. 统一 `SearchHit` + `FetchEnvelope`；4 源适配器（OpenAlex/Crossref/arXiv/Europe PMC）+ 可选 PubMed（同 API 家族）。
2. OpenAlex key 引导（agent 取 key 的官方流程需用户点邮件激活；key 存用户凭据）；预算与 `timed_out` 进入结果。
3. 跨库去重（三层 + `mergedFrom`）与过滤（可见 + 规则版本 + 反向样本）。
4. 检索日志（含原样 query、`partial`、`budget_remaining`、成本）+ 以日志重算的 PRISMA 计数。
5. 引文 2 向（cursor 分页需 key；批量 OR ≤100；种子/轮次记录）。
6. 引用核验（字段级、阈值、永不自动补 DOI、撤回双查）。
7. 按刊检索（ISSN 三态、串行、清单来源分层）；期刊发现保留但明确"须人审"。
8. 视频/X 这类网络资料只作为背景证据（须先核验存在并有原文）；本插件的可引用来源仍以论文/规范为主。

**不做**：
- 不做"全刊访问/全面检索"的宣称；不做 handsearching；不绕付费墙/验证码/登录墙；
- 不把 WoS/Scopus/Springer/CORE/OpenReview 放进核心（key/entitlement 成本高、字段不稳定）；
- 不把 LLM 摘要/重排/网页搜索塞进本插件（宿主已有，且会重新引入"模型判断当证据"的风险）；
- 不做全文 PDF 抓取（留给宿主与用户）；不做 AI 自动筛查（除非有停止规则与命中审计）；
- 不重造 PRISMA 流程图（若自建零依赖 SVG 已可用则保留；如需现成工具，PRISMA2020 R 包可参考，不作为依赖）。

---

## 6. 与其他子任务的接口（给 lead）

- **S1（schema 预算/宿主契约）**：本笔记的"3+1 工具"与统一结果模型是给 S1 的输入；具体 DSH 契约（`execute()`、`output.render`、Config Schemastery）以 S1 为准，本笔记不写宿主 API。
- **S3（台账）**：去重的 `mergedFrom`、过滤的 `status + reason + ruleVersion` 需要台账能表达（可复用现有 `Source.provenance`/`note` 扩展，**不改 L0 四实体**）；PRISMA 的 `screening_log` 与台账 `Claim` 的 `authority` 规则一致（人签）。
- **共享层**：`RateLimit`/`FetchEnvelope` 与旧 `throttle` 适配器可合并；`scrub`、`normalizePaperId` 直接沿用旧经验（7 种 id 形态、尾随标点）。
- **待办**：PRISMA 完整真实课题链路仍未跑过（旧缺口）；本笔记给出"partial 不入账"这一新约束，需要真跑一次验证计数重算。

---

## 7. 未验证 / 受阻（必须说清）

- Europe PMC 官方配额文档不可达（404/超时），"无 key 可用的速率"**未核实**；仅知本机实测可用且间歇超时。
- OpenReview API v2 按 venue 拉取需 Challenge，未绕过；方法细节未读。
- NCBI Bookshelf E-utilities 手册被 reCAPTCHA 拦，未读原文；3 rps 由 NLM 支持页（Exa 摘要）与响应头互证。
- Springer/WoS/Elsevier 的配额页部分需要登录，未读到完整数值（Elsevier 配额表已读到）。
- Unpaywall 官方配额/文档未读到（页面为 JS 壳、帮助页重定向）。
- YouTube 一条 PRISMA 视频字幕被 bot 校验拦（`OIxiqW596nw`），B 站视频无 CC 字幕（`subtitles: []`）；相关视频只作"元数据级"记录。
- 「Reddit survey」「AI screening 综述」等背景文献本次未稳定检索到确切记录，未引用。
- PRISMA2020 R 包未实际运行（只读 README）；Bramer 去重法只读摘要，未读全文。
- 本报告未做任何写操作（除写本文件与探针文件）。

---

## 8. 参考索引

一级来源与论文清单见 `research/notes/s2-sources.md`；实测命令与输出摘要见 `research/probes/s2-api-probe.md`、`research/probes/s2-network-video-probe.md`；视频字幕原文见 `research/probes/s2-youtube-*.txt`。
