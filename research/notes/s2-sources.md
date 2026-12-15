# S2 来源日志 · 文献检索与系统综述流水线

- 日期：2026-12-15（Asia/Shanghai），全部链接访问于当日。
- 证据等级沿用项目口径：**L1** 自测/自述；**L2** 外部标准（官方文档/真实 API/真实源码）；**L3** 独立标注/独立评估（本任务无人工留出集，视频资料只到"原文可用"而非"L3 判断"）。
- 获取方式：`web_fetch`（直连）、`requests`（Python 直连/代理）、`paper_search`/`paper_read`、`yt-dlp`/`youtube-transcript-api`、`api.fxtwitter.com`、`research/notes` 交叉引用。
- 说明：凡标注"实测"者，命令与输出摘要见 `research/probes/s2-api-probe.md` 或 `s2-network-video-probe.md`。

---

## A. 一级来源（官方文档 / 真实源码 / 本次 API 实测）

| id | 标题 | URL | 平台/类型 | 作者/机构 | 日期 | 获取方式 | 用途 | 等级 | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| S01 | Authentication — OpenAlex Help Center | https://help.openalex.org/api/authentication/ | 官方文档 | OpenAlex（OurResearch） | 更新 2026-12-12 | web_fetch | OpenAlex 计费预算、key、rps、cursor 必须 key、Retry-After | L2 | 页面列出无 key $0.10/天、免费 key $1/天、10/30 rps；新账号节流 |
| S02 | Example costs — OpenAlex Help Center | https://help.openalex.org/access/example-costs/ | 官方文档 | OpenAlex | 更新 2026-12-12 | web_fetch | 每次调用成本（search $1/1000、singleton 免费、$1/天≈1000 次搜索） | L2 | 含日常调研 $0.04 的样例 |
| S03 | Search — OpenAlex Help Center | https://help.openalex.org/api/searching/ | 官方文档 | OpenAlex | 更新 2026-12-14 | web_fetch | `search=` 命中字段（title/abstract/fulltext/keywords）、relevance 含引用加成、1500 字符/8190 字节上限、`timed_out`、rerank、布尔语法 | L2 | 直接解释"噪声从哪来" |
| S04 | Filter — OpenAlex Help Center | https://help.openalex.org/api/filtering/ | 官方文档 | OpenAlex | 更新 2026-12-14 | web_fetch | filter 语法（ISS N/arXiv/DOI OR）、可用的质量过滤字段（`is_retracted`、`is_paratext`、`has_abstract`、`has_fulltext`、`is_in_doaj`、`is_suspected_hijacked`、`h_index`） | L2 | 含 194 个 works filter key 列表 |
| S05 | Following citations — OpenAlex Help Center | https://help.openalex.org/how-to/following-citations/ | 官方文档 | OpenAlex | 更新 2026-10-25 | web_fetch | 前向/后向引用查询（OQL / `cites:` / `cited by`） | L2 | 与旧版 `referenced_works` 用法互证 |
| S06 | API reference — OpenAlex Help Center | https://help.openalex.org/api/ | 官方文档 | OpenAlex | 2026-12-14 访问 | web_fetch | 响应信封（meta.count / cost_usd / merged_ids）、core corpus 约 3 亿条、默认不含 expansion | L2 | — |
| S07 | REST API — Crossref | https://www.crossref.org/documentation/retrieve-metadata/rest-api/ | 官方文档 | Crossref | 页面更新 2020-04-08 | web_fetch | 端点清单（works/journals/members/…），无注册可用，abstract 版权提示 | L2 | 页面较旧，但端点清单与实测一致 |
| S08 | Access and authentication — Crossref | https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication/ | 官方文档 | Crossref | 更新 2025-10-16 | web_fetch | 公开池/polite 池速率与并发、429/403 语义、mailto 与 User-Agent 建议 | L2 | 实测响应头 `x-api-pool: polite-single` 与之吻合 |
| S09 | Terms of Use for arXiv APIs | https://info.arxiv.org/help/api/tou.html | 官方文档 | arXiv（Cornell） | 访问 2026-12-15 | web_fetch | legacy API 每 3 秒 1 次、单连接；元数据 CC0；不得再分发 PDF | L2 | 与旧版 406 坑一致 |
| S10 | What is an API Key and how can I get it? — NLM Support | https://support.nlm.nih.gov/knowledgebase/article/KA-05317/en-us | 官方支持页 | NLM/NCBI | 访问 2026-12-15 | web_search（Exa 摘要） | PubMed E-utilities 3 rps（无 key）/10 rps（key） | L2 | 与实测头 `X-Ratelimit-Limit: 3` 一致 |
| S11 | Semantic Scholar Academic Graph API — Overview | https://www.semanticscholar.org/product/api | 官方产品页 | Ai2 | 访问 2026-12-15 | web_fetch | 未认证共享 1000 rps、API key 初始 1 rps、214M papers | L2 | 实测 429 概率性 |
| S12 | Elsevier API Key Settings（配额表） | https://dev.elsevier.com/api_key_settings.html | 官方文档 | Elsevier | 访问 2026-12-15 | web_fetch | 新 key 默认无数据权限；Scopus Search 20,000/周 9 rps；429 与 `X-ELS-Status: QUOTA_EXCEEDED` | L2 | 实证 401（占位 key） |
| S13 | Web of Science Starter API | https://developer.clarivate.com/apis/wos-starter | 官方产品页 | Clarivate | 访问 2026-12-15 | web_fetch | 免费试用 50 次/天 1 rps 且不含被引数；机构版 5,000/天 | L2 | 实测无 key 401 |
| S14 | DOAJ API v4.0.0 文档 | https://doaj.org/api/docs | 官方文档 | DOAJ | 访问 2026-12-15 | web_fetch | 所有路由 2 次/秒；搜索语法限制；文章字段 | L2 | 实测 articles 200 |
| S15 | CORE API 文档 | https://core.ac.uk/documentation/api | 官方文档 | CORE（Open University） | 访问 2026-12-15 | Python requests | 需注册 key；/search 1 次/10 秒；/search/{query} 5 次/10 秒 | L2 | 实测连续请求 429 |
| S16 | PRISMA 2020 statement / checklist / flow diagram | https://www.prisma-statement.org/prisma-2020-statement （另有 /prisma-2020-checklist、/prisma-2020-flow-diagram） | 官方规范 | PRISMA Executive | 访问 2026-12-15 | web_fetch | 27 项清单、流程图四模板（数据库/其他来源、新/更新综述）、CC BY 4.0；Shiny 工具链接 | L2 | 流程图规定的"各阶段排除理由"是 v2 流程产物依据 |
| S17 | PaperQA2 README（Future-House/paper-qa） | https://raw.githubusercontent.com/Future-House/paper-qa/main/README.md | 真实源码文档 | Future-House | 2026-12-15 抓取（仓库 active，po 2026-12-14） | web_fetch | 算法三阶段（Paper Search→Gather Evidence→Generate Answer）、上下文摘要+重排、manifest CSV、复用索引、Unpaywall/Crossref/S2 多源元数据、rate limit 配置、LitQA/LAB-Bench 复现 | L2 | 注意 README 自述"内部工具未全开源（citation traversal）" |
| S18 | paper-qa `src/paperqa/agents/search.py` | https://raw.githubusercontent.com/Future-House/paper-qa/main/src/paperqa/agents/search.py | 真实源码 | Future-House | 访问 2026-12-15 | Python requests（27 KB） | 检索管线实现；检查 dedup/score/filter | L2 | 全文搜 `dedup`/`duplicate`/`doi` 无命中；只有 `min_score` 与 `files_filter`——**去重不在该模块**（在 `Docs.add`/元数据客户端） |
| S19 | PRISMA2020 R 包 README | https://raw.githubusercontent.com/prisma-flowdiagram/PRISMA2020/main/README.md | 真实源码文档 | Haddaway, Page, Pritchard, McGuinness | 访问 2026-12-15 | Python requests | 从模板 CSV 生成 PRISMA 2020 合规流程图；Shiny 交互版 | L2 | 说明"计数→流程图"已可复用现成工具；本项目用零依赖 SVG 亦可 |
| S20 | ASReview README | https://api.github.com/repos/asreview/asreview/readme | 真实源码文档 | ASReview Lab（Utrecht） | 访问 2026-12-15 | web_fetch | 主动学习筛查流程（导入→预知识→逐条标注→停止→导出）；配套 Nature Machine Intelligence 论文；自动重复隐藏 | L2 | GitHub 1,088 stars；仓库 active |
| S21 | 本次 API 实测（S2-A 探针） | research/probes/s2-api-probe.md | 实测 | 本任务 | 2026-12-15 | requests/Invoke-WebRequest | OpenAlex/Crossref/arXiv/PubMed/Europe PMC/S2/Unpaywall/CORE/OpenReview/DOAJ 状态码、头、字段 | L2（本机实测） | 含 429/422/401/404/403 具体响应 |
| S22 | 本次网络与视频取证（S2-B 探针） | research/probes/s2-network-video-probe.md | 实测 | 本任务 | 2026-12-15 | 多种 | 代理/直连差异、字幕抓取、X 帖子原文 | L2（本机实测） | 受阻项如实列出 |
| S23 | STORM README | https://raw.githubusercontent.com/stanford-oval/storm/main/README.md | 真实源码文档 | Stanford OVAL | 访问 2026-12-15 | web_fetch | 两阶段（预写作/写作）、perspective-guided question asking、simulated conversation、Co-STORM mind map；多 retriever（Bing/You/Serper/Brave/SearXNG/DDG/Tavily/Google） | L2 | 明确"不能产出可直接发表的综述"，是 pre-writing 辅助 |
| S24 | OpenScholar README | https://raw.githubusercontent.com/AkariAsai/OpenScholar/main/README.md | 真实源码文档 | U. Washington / AI2 等 | 访问 2026-12-15 | web_fetch | 检索增强+重排+self-feedback+posthoc 引用归因；peS2o 45M 论文；`--min_citation` 过滤；`--max_per_paper` | L2 | 说明"段落级检索 + 后验引用归因"路线 |
| S25 | OpenScholar `src/use_search_apis.py` | https://raw.githubusercontent.com/AkariAsai/OpenScholar/main/src/use_search_apis.py | 真实源码 | OpenScholar 作者 | 访问 2026-12-15 | Python requests | 用 LLM 生成多条 S2 查询、按 S2 paper id 取元数据 | L2 | 需要 `S2_API_KEY`；代码含多次 `requests` 与 `time.sleep` 节流 |
| S26 | STORM `knowledge_storm/rm.py` | https://raw.githubusercontent.com/stanford-oval/storm/main/knowledge_storm/rm.py | 真实源码 | Stanford OVAL | 访问 2026-12-15 | Python requests | retriever 类含 `exclude_urls` 与 `is_valid_source` 回调（**检索结果可被显式过滤**） | L2 | 支持"过滤可见"设计 |
| S27 | Elicit API 文档 | https://docs.elicit.com/ | 官方文档 | Elicit | 访问 2026-12-15 | web_fetch | 系统综述 session 阶段（gathering_sources/screening_abstract/screening_fulltext/extracting_data/generating_report）；429 为 100 请求/分钟、封 5 分钟；402 配额；`resumed` 语义 | L2 | 不必接，但"阶段枚举+配额暂停可恢复"值得抄 |
| S28 | Springer Nature Developer Portal | https://dev.springernature.com/ | 官方入口 | Springer Nature | 访问 2026-12-15 | web_fetch | 需 key；无 key 401 | L2 | 配额页需登录，未读到 → 未验证 |
| S29 | Unpaywall API 使用说明（帮助页重定向） | https://unpaywall.org/products/api → https://help.openalex.org/how-to/ | 官方 | OurResearch | 访问 2026-12-15 | web_fetch | Unpaywall 帮助已并入 OpenAlex 帮助中心；页面无独立配额表 | L2 | 422 占位邮箱、arXiv DOI 404 为实测 |
| S30 | OpenReview 文档首页 | https://docs.openreview.net/ | 官方文档 | OpenReview | 访问 2026-12-15 | web_fetch | API v2 参考存在；访问需过浏览器挑战 | L2 | 实测 `/notes/search` 200、按 venue 拉取 403 Challenge |
| S31 | PubMed E-utilities 帮助（NBK25497） | https://www.ncbi.nlm.nih.gov/books/NBK25497/ | 官方手册 | NCBI | 访问 2026-12-15 | web_fetch | 本次被 **reCAPTCHA 拦截**，未读取；仅由 support 页（S10）与响应头间接为证 | 受阻 | 不引用其内容 |
| S32 | Europe PMC REST API 文档 | https://www.ebi.ac.uk/europepmc/webservices/rest/apiDocs | 官方 | EMBL-EBI | 访问 2026-12-15 | web_fetch | 404/超时；配额与字段规范**未从官方读到**，仅实测 | 受阻 | 实测 `fullTextXML`、`resultType=core`、`nextCursorMark` |

---

## B. 论文与规范文献（经 Crossref/PMC 核实存在）

| id | 标题 | URL/DOI | 作者/机构 | 日期 | 获取方式 | 用途 | 等级 | 备注 |
|---|---|---|---|---|---|---|---|---|
| P01 | The PRISMA 2020 statement: an updated guideline for reporting systematic reviews | https://doi.org/10.1136/bmj.n71 | Page MJ, McKenzie JE, … Moher D | 2021-03-29 | Crossref 200（元数据） | 报告规范本体 | L2 | PRISMA 官网列出 5 个并行发表版本（BMJ/PLOS Med/J Clin Epidemiol/Syst Rev/Int J Surg） |
| P02 | PRISMA 2020 explanation and elaboration | https://doi.org/10.1136/bmj.n160 | Page MJ 等 | 2021-03-29 | Crossref 200 | 逐条解释/范例 | L2 | — |
| P03 | PRISMA-S: extension for reporting literature searches | https://doi.org/10.1186/s13643-020-01542-z | Rethlefsen ML, Kirtley S, … Young S（41 人） | 2021-01-26 | `paper_read` 读 PMC 全文（PMC7839230） | 16 项检索报告清单；"搜索策略逐库原样粘贴"、"限制/过滤须说明"、"检索日期"、"记录管理" | L2 | 摘录：Item 8 "copied and pasted exactly as run"；Item 9 limits；Item 13 dates；Item 7 other methods |
| P04 | Rayyan—a web and mobile app for systematic reviews | https://doi.org/10.1186/s13643-016-0384-4 | Ouzzani M, Hammady H, Fedorowicz Z, Elmagarmid A | 2016-12 | Crossref 200（无 abstract） | 半自动双人盲筛先例 | L2（元数据） | 标题/作者/期刊经 Crossref 核实 |
| P05 | An open source machine learning framework for efficient and transparent systematic reviews | https://doi.org/10.1038/s42256-020-00287-7 | van de Schoot R, de Bruin J, Schram R, et al. | 2021-02-01 | Crossref 200 + 摘要 | ASReview 主动学习；不平衡数据下人工筛查低效 | L2 | 摘要原文：screening is "error prone and inefficient because of extremely imbalanced" |
| P06 | Guidelines for snowballing in systematic literature studies and a replication in software engineering | https://doi.org/10.1145/2601248.2601268 | Wohlin C | 2014-05-13 | Crossref 200 | 前向/后向滚雪球的系统化步骤（start set、iteration） | L2（元数据） | 本次未读全文（无 OA 抓取） |
| P07 | De-duplication of database search results for systematic reviews in EndNote | https://doi.org/10.5195/jmla.2016.24 | Bramer WM, Giustini D, de Jonge GB, Holland L, Bekhuis T | 2016-09-12 | Crossref 200 + 摘要 | 多库检索去重方法；摘要："database search results ... overlapping content ... remove duplicate records" | L2 | 摘要原文已存；方法细节未读全文 |
| P08 | Language agents achieve superhuman synthesis of scientific knowledge（PaperQA2） | https://arxiv.org/abs/2409.13740 | Skarlinski MD, Cox S, … White AD | 2024-09（v2 09-26） | web_search + FutureHouse 页面 | PaperQA2 的 LitQA2 评估、WikiCrow/ContraCrow | L2 | 本次 paper_search 超时，未读全文，仅标题/摘要级 |
| P09 | OpenScholar: Synthesizing Scientific Literature with Retrieval-Augmented LMs | https://arxiv.org/abs/2411.14199 | Asai A, He J, Shao R, et al. | 2024 | README 指向 | OpenScholar 方法/评估 | L2 | 通过 README 引用，未读全文 |
| P10 | Aviary: training language agents on challenging scientific tasks | https://doi.org/10.48550/arXiv.2412.21154 | Narayanan S, et al. | 2024 | README 引用 | PaperQA2 的 LitQA 评估入口 | L2 | — |
| P11 | OpenAlex 官方开发文档中 `LLM Quick Reference` | https://help.openalex.org/api/llm-quick-reference/ | OpenAlex | 2026 | 未读 | 供 agent 使用的速查 | 未验证 | 列入待读 |

---

## C. 工具/产品信息（官方页面 + 经核实的元数据）

| id | 标题 | URL | 平台/类型 | 作者/机构 | 日期 | 获取方式 | 用途 | 等级 | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| T01 | PaperQA2 GitHub 仓库 | https://github.com/Future-House/paper-qa | GitHub | Future-House | stars 9,778；pushed 2026-12-14 | GitHub API | 存在性/维护活跃；Apache-2.0；README | L2 | 版本已转 CalVer（2025-12 起） |
| T02 | GPT Researcher GitHub 仓库 | https://github.com/assafelovic/gpt-researcher | GitHub | Assaf Elovic 等 | stars 31,183；pushed 2026-11-28 | GitHub API + README | planner/execution 双 agent；默认依赖 Tavily；本地文档；MCP；Deep Research | L2 | 定位通用 web research，不是学术索引检索 |
| T03 | STORM GitHub 仓库 | https://github.com/stanford-oval/storm | GitHub | Stanford OVAL | stars 32,055；pushed 2025-09-30 | GitHub API + README | 多视角提问/模拟对话；retriever 可替换 | L2 | 最后 push 2025-09；仓库活跃度下降 |
| T04 | LAB-Bench | https://github.com/Future-House/LAB-Bench | GitHub | Future-House | stars 137 | GitHub API | LitQA2 基准 | L2 | 评测数据集 CC-BY-SA-4.0 |
| T05 | Aviary | https://github.com/Future-House/aviary | GitHub | Future-House | stars 291；pushed 2026-12-14 | GitHub API | 科学任务 agent gym | L2 | — |
| T06 | OpenScholar GitHub 仓库 | https://github.com/AkariAsai/OpenScholar | GitHub | Akari Asai 等 | stars 1,703；pushed 2025-08-13 | GitHub API + README | 检索增强 + 重排 + 反馈；ScholarQABench | L2 | — |
| T07 | ASReview GitHub 仓库 | https://github.com/asreview/asreview | GitHub | ASReview Lab | stars 1,088；pushed 2026-12-14 | GitHub API + README | 主动学习筛查 | L2 | v3 自动隐藏重复记录 |
| T08 | PRISMA2020 GitHub 仓库 | https://github.com/prisma-flowdiagram/PRISMA2020 | GitHub | Haddaway 等 | stars 316 | GitHub API | PRISMA 流程图生成 | L2 | 有 CRAN 镜像 |
| T09 | Elicit Systematic Review 评估博客 | https://elicit.com/blog/how-we-evaluated-elicit-systematic-review | 厂商博客 | Étienne Fortier-Dubois（Elicit） | 2025-03-18 | web_fetch | 自评：58 篇已发表综述作参照，screening recall 93.6%、specificity 62.8%，"criteria 正确时 recall ~96.4%"；抽取 94–99% | **L1（厂商自评）** | 只能作为"厂商宣称"，不作独立证据；方法学（摘要级双盲、独立团队）有参考价值 |
| T10 | ResearchRabbit 官网 + 官方教程站点 | https://www.researchrabbit.ai/ ；https://learn.researchrabbit.ai/en/ | 产品页面 | ResearchRabbit | 访问 2026-12-15 | Python requests | 引用网络可视化/文献地图；存在性 200 | L2（存在性） | 产品内部方法未公开；不作方法证据 |
| T11 | ResearchRabbit 官方 YouTube 教程 | https://www.youtube.com/watch?v=B0GI5qVYOBo | 视频（官方） | ResearchRabbit | 3:40 | 字幕（youtube-transcript-api，90 段） | 种子→grow→图中区分奠基/新/新兴；有"why you saved it"笔记、命名检索旅程 | L2（原文可用）+ 个人演示 | 见 `s2-youtube-B0GI5qVYOBo-transcript.txt` |
| T12 | OIxiqW596nw — How To Conduct A Systematic Review and Write-Up in 7 Steps (Using PRISMA, PICO and AI) | https://www.youtube.com/watch?v=OIxiqW596nw | 视频 | Dr Amina Yonis | 18:24 | 搜索结果元数据 | 候选（未取证） | 受阻 | 字幕被 bot 校验拦（RequestBlocked） |
| T13 | KeKpVgydlAQ — PRISMA Literature Review (Flow Chart & Example) | https://www.youtube.com/watch?v=KeKpVgydlAQ | 视频 | shribe! | 9:18 | 字幕（代理，215 段） | PRISMA 是报告规范、不教方法；四阶段与排除理由示例 | L2（原文可用） | `s2-youtube-KeKpVgydlAQ-transcript.txt` |
| T14 | 4XhNYJxOGkA — Systematic Reviews with ASReview: Applying SAFE, PRISMA2020 & RDAL | https://www.youtube.com/watch?v=4XhNYJxOGkA | 视频 | Diego N Medina | 44:07 | 字幕（865 段） | SAFE 流程（随机抽样→主动学习→深度学习→质量评估）、停止规则、PRISMA 报告 | L2（原文可用） | `s2-youtube-4XhNYJxOGkA-transcript.txt` |
| T15 | BV1kP4y1C7N3 — 如何撰写文献综述？PRISMA 系统性文献综述流程详细解析 | https://www.bilibili.com/video/BV1kP4y1C7N3/ | 视频（B 站） | 何所凉 | 2023-01-09，11:50，4.6 万播放 | API `view` + 页面 | 中文面向学生；简介列 prisma-statement.org 与《中国循证医学杂志》2021 PRISMA 2020 对比解读 | 元数据级（无字幕） | `subtitles: []`（未登录无 CC）；不推断内容 |
| T16 | BV1C5411T7vc — 要做系统综述，如何搞定文献检索？ | https://www.bilibili.com/video/BV1C5411T7vc/ | 视频（B 站） | 医咖会平台 | 2 页 891s+1898s | API `view` | 简介列出的 4 个问题（检索策略、PubMed 检索、特殊调整、**管理检索记录**） | 元数据级（无字幕） | 同为 `subtitles: []` |
| T17 | BV1514y1374R / BV19k4y1Q7nq（系统综述写作教程 / 2 天梳理 3892 篇） | https://www.bilibili.com/video/BV1514y1374R/ ；https://www.bilibili.com/video/BV19k4y1Q7nq/ | 视频（B 站） | 科研人FrankG；罗昭锋 | — | API `view` | 中文可用的流程类视频（候选） | 元数据级 | 无字幕，未取证 |
| T18 | X 帖子：Ethan Mollick 试用 PaperQA | https://x.com/emollick/status/1833978557858709895 | X（经 fxtwitter 取原文） | Ethan Mollick（@emollick） | 2024-09-11 21:18 UTC | `api.fxtwitter.com` | 独立使用者反馈："tested it against papers I wrote ... seems like the real deal" | **L1（个人经验）** | 1,765 likes / 235 RT；非评估证据 |
| T19 | FutureHouse 公告：PaperQA2 superhuman scientific literature search | https://www.futurehouse.org/news/wikicrow | 官网博客 | Sam Rodriques | 2024-09-11 | web_fetch | LitQA2 对比 PhD/postdoc 研究者；WikiCrow 对比 Wikipedia 条目；ContraCrow 找矛盾 | **L1（作者自述宣称，但可核对其论文）** | 引用时须说"作者宣称/据其论文" |
| T20 | SciSpace | https://scispace.com/ ；https://scispace.com/guides | 产品站点 | SciSpace（原 Typeset） | 访问 2026-12-15 | Python requests | 存在性（首页 202 空响应，guides 200） | L2（存在性） | 未深入；未接入调研 |
| T21 | Consensus | https://consensus.app | 产品站点 | Consensus | 访问 2026-12-15 | Python requests | 存在性 200；在 Elicit 评估中被用作"检索更多相关论文"的来源 | L2（存在性） | 只作存在性 |
| T22 | Overview of PaperQA2（FutureHouse README 引用的 wikicrow 论文站） | https://paper.wikicrow.ai | 论文站点 | Future-House | 2024 | README 引用 | 论文入口 | 未读 | — |

---

## D. 其他（权威综述/方法学背景，尚未全文核对）

| id | 标题 | URL | 来源 | 用途 | 等级 | 备注 |
|---|---|---|---|---|---|---|
| M01 | Reddit survey 若干"用 LLM 做系统综述"研究（如 Håkon Wiik Ånestad 等） | 本次 web_search 未稳定命中 | — | 拟作为"LLM 筛查一致性"证据 | **未验证（未找到确切记录）** | 不引用 |
| M02 | "AI tools for systematic review screening" 综述 | 未定位 | — | 背景 | 未验证 | 不引用 |
| M03 | Bramer 去重法 EndNote 边界情形（"Bramer method" 覆盖率） | — | — | 去重方法细节 | 未验证 | 本次未抓全文，只读摘要 |
| M04 | Europe PMC 官方配额与字段文档 | https://www.ebi.ac.uk/europepmc/webservices/rest/apiDocs | EMBL-EBI | 配额 | **受阻** | 404/超时 |
| M05 | OpenReview API v2 参考 | https://docs.openreview.net/ | OpenReview | 字段 | 仅读到首页 | 细节未读 |

---

## 覆盖自检

- **独立来源数**：A 段 32 条（S01–S32，含 2 条本机实测探针）+ B 段 11 条（P01–P11）+ C 段 22 条（T01–T22）= 65 条；另 M01–M05 为未验证项。去掉重复/受阻与只作存在性的，计 ≥20 条实质来源。
- **一级来源**：官方文档（S01–S16、S27–S30）+ 真实源码/README（S17–S20、S23–S26）+ 本次 API 实测（S21–S22）≥ 15 条。
- **视频/X**：T11–T18 共 8 条；其中 3 条有逐句字幕原文（T11/T13/T14），1 条 X 原文（T18），4 条仅元数据（T12/T15/T16/T17）并已标"元数据级/受阻"。
- **受阻/未验证**：S31、S32、M01–M05、T12、T15–T17；均在正文如实标注，不写结论。
