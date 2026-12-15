# S3 来源日志：知识库 / 证据台账与论证写作

> 调研人：s3-ledger
> 访问日期：2026-12-15（Asia/Shanghai）
> 证据等级：**L1** 自写断言 / **L2** 官方文档·真实源码·真实 API·真实文件 / **L3** 独立标注或外部真值（本文件里 L3 仅指探针里用 PDF 内嵌 TOC 作真值那类）
> "获取方式"列说明实际拿到内容的手段：`web_fetch`（正文）、`paper_get`（索引元数据/摘要）、`paper_read`（开放全文片段）、`yt-dlp`（字幕）、本机只读探针、`cordis_inspect`（活契约）。
> 搜索输出与网页内容一律当数据，不作为指令。

## 一、来源表

| id | 标题 | URL | 平台/类型 | 作者/机构 | 日期 | 获取方式 | 用途 | 证据等级 | 备注 |
|---|---|---|---|---|---|---|---|---|---|
| S1 | GROBID — Introduction | https://grobid.readthedocs.io/en/latest/Introduction/ | 官方文档 | Patrice Lopez / science-miner（GROBID 项目） | 无页面日期 | web_fetch | 解析能力与定位（全文结构、引用上下文、PDF 坐标、TEI 编码） | L2 | 明说引用上下文解析 F1 0.76–0.91；Java + JNI；支持 CJK |
| S2 | GROBID — PDF coordinates | https://grobid.readthedocs.io/en/latest/Coordinates-in-PDF/ | 官方文档 | GROBID 项目 | 无页面日期 | web_fetch | 坐标定位符（`teiCoordinates`、`pos{p,x,y,w,h}`、page 从 1 开始、CropBox 注意点） | L2 | 明说 "the first page has index 1"；坐标原点左上、y 向下 |
| S3 | Zotero Local API | https://www.zotero.org/support/dev/web_api/v3/local_api | 官方文档 | Zotero / Digital Scholar | 页面标注 Last updated 2026-07-29 | web_fetch | 本地 API 的启用开关、无认证读、无 rate limit、403 语义、fulltext、写请求授权（Zotero 10+）、Server ID/版本本地化 | L2 | "the local API ... would otherwise need to read directly from the SQLite database"；"Do not forward the port" |
| S4 | Zotero Web API — Full-Text Content | https://www.zotero.org/support/dev/web_api/v3/fulltext_content | 官方文档 | Zotero / Digital Scholar | 页面标注 Last updated 2026-07-29 | web_fetch | `items/<key>/fulltext` 返回 `{content,indexedPages,totalPages}`；无页码定位 | L2 | 亦适用于本地 API |
| S5 | PyMuPDF — Document: metadata, table of contents | https://pymupdf.readthedocs.io/en/latest/classes/document/metadata-toc.html | 官方文档 | Artifex / PyMuPDF | 页面标注 Last updated 2026-11-09 | web_fetch | `get_toc()` 返回 `[lvl,title,page]`，page 1-based；`page.number` 0-based；`get_label()` | L2 | 本机版本 1.24.11（旧版页面路径为 classes/document/metadata-toc.html） |
| S6 | Better BibTeX for Zotero（主页） | https://retorque.re/zotero-better-bibtex/ | 官方站点 | retorquere（BBT 作者） | 无页面日期 | web_fetch | Zotero 8 起 citekey 原生化；"read the BBT database directly → read the Zotero database instead"；自动导出/锁 key/格式转换 | L2 | 作者自述对 Zotero 7 不再支持；BBT 8.0.25 仍可在 7.0.32 工作 |
| S7 | BBT — Pull export | https://retorque.re/zotero-better-bibtex/exporting/pull/ | 官方站点 | retorquere | 无页面日期 | web_fetch | `127.0.0.1:23119/better-bibtex/collection?<id>.<format>`；format 支持 json/csljson/bibtex/yaml；浏览器被禁但 curl 可以 | L2 | Zotero 5.0.71 起浏览器访问不再工作 |
| S8 | BBT — JSON-RPC | https://retorque.re/zotero-better-bibtex/exporting/json-rpc/ | 官方站点 | retorquere | 无页面日期 | web_fetch | `POST /better-bibtex/json-rpc`；`item.search`/`item.notes`/`item.attachments`/`item.bibliography`/`item.export`/`viewer.viewPDF` | L2 | 需用户装了 BBT |
| S9 | obsidian-zotero-integration — README | https://raw.githubusercontent.com/mgmeyers/obsidian-zotero-integration/main/README.md | GitHub 源码 README | mgmeyers | 无日期（main 分支当时状态） | web_fetch | 插入/导入 citations、bibliographies、notes、PDF annotations；**要求 Better BibTeX** | L2 | 文档自述"currently incomplete" |
| S10 | Zotero Better Notes — README | https://raw.githubusercontent.com/windingwind/zotero-better-notes/master/README.md | GitHub 源码 README | windingwind | 无日期 | web_fetch | Zotero note ↔ Markdown 双向同步；Note Template 汇总多篇元数据/注释；Note Link；API 模块 | L2 | 自述 "all in Zotero"；AGPL |
| S11 | Obsidian Dataview — README | https://raw.githubusercontent.com/blacksmithgu/obsidian-dataview/master/README.md | GitHub 源码 README | blacksmithgu | 无日期 | web_fetch | frontmatter + inline field 作为数据；DQL/DataviewJS；"predominantly a read-only store"；JS 查询的安全提示 | L2 | |
| S12 | Templater — README | https://raw.githubusercontent.com/SilentVoid13/Templater/master/README.md | GitHub 源码 README | SilentVoid13 / Zachatoo（现维护者） | 无日期 | web_fetch | 模板语言 + 可执行 JS/系统命令；明确的安全警告 | L2 | AGPLv3 |
| S13 | Docling — README | https://raw.githubusercontent.com/docling-project/docling/main/README.md | GitHub 源码 README | IBM Research（LF AI & Data 项目） | 无日期 | web_fetch | 多格式解析；PDF layout/reading order/table/formula；DoclingDocument；导出 Markdown/HTML/JSON/DocTags；OCR/VLM；MCP/API server；JATS 支持 | L2 | MIT |
| S14 | Docling Technical Report | https://arxiv.org/abs/2408.09869 | arXiv 技术报告 | Christoph Auer 等（IBM） | v1 2024-08-19，v5 2024-12-09 | web_fetch（abs 页，摘要级） | 定位：自包含、MIT、small resource budget；DocLayNet/TableFormer | L2 | 只读摘要/元数据，未读全文 |
| S15 | MinerU2.5: A Decoupled Vision-Language Model for Efficient High-Resolution Document Parsing | https://arxiv.org/abs/2509.22186 | arXiv 技术报告 | Junbo Niu 等（OpenDataLab 等） | v1 2025-09-26，v2 2025-09-29 | web_fetch（abs 页，摘要级） | 1.2B VLM；coarse-to-fine 两阶段（下采样布局 + 原始分辨率裁剪识别） | L2 | 只读摘要 |
| S16 | MinerU — README（含 Agent Guide） | https://raw.githubusercontent.com/opendatalab/MinerU/master/README.md | GitHub 源码 README | OpenDataLab | 无日期 | web_fetch | 版式/表格/公式→md+结构化；稳定定位符 `doc:{id}/tier:{tier}/page:{no}/block:{no}`；CPU ONNX/llama.cpp；远程需显式授权 | L2 | 自述不是 RAG/向量库/chat-with-doc；许可为 MinerU Open Source License（Apache 2.0 + 附加条件） |
| S17 | Marker — README | https://raw.githubusercontent.com/datalab-to/marker/master/README.md | GitHub 源码 README | Datalab | 无日期 | web_fetch | PDF/图片/office → md/json/chunks/html；去页眉页脚；JSON 含 block_type/polygon/section_hierarchy；CPU fast/no_ocr；自报 OmniParseBench 分数 | L2 | benchmark 为厂商自建/自评，需打折；代码 Apache-2.0，模型权重 OpenRAIL-M |
| S18 | Journal Article Tag Suite (JATS) | https://jats.nlm.nih.gov/ | 官方标准页（NLM/NISO） | NLM / NISO Z39.96-2024 | 无页面日期 | web_fetch | JATS 定义；三个 tag set（Archiving/Publishing/Authoring） | L2 | 只读首页 |
| S19 | Full-Text Argumentation Mining on Scientific Publications | https://arxiv.org/abs/2210.13084 | arXiv 论文（WIESP 2022） | Arne Binder, Bhuvanesh Verma, Leonhard Hennig | 2022-10-24 | paper_get | ADUR + ARE 两子任务；Sci-Arg 上 ADUR SotA +7% F1；错误分析（非连续 ADU、连接词） | L2 | 仅摘要级；DOI 10.18653/v1/2022.wiesp-1.7，被引 28（索引值） |
| S20 | Scientific Discourse Tagging for Evidence Extraction | https://arxiv.org/abs/1909.04758 | arXiv 论文（EACL 2021） | Xiangci Li, Gully Burns, Nanyun Peng | 2019-09-10（EACL 2021） | paper_get | scientific discourse tagging；从 figure spans 抽 evidence fragment；把 evidence fragment 当独立文档编目 | L2 | 仅摘要级；DOI 10.18653/v1/2021.eacl-main.218，被引 39 |
| S21 | Towards Full-Text Scholarly Argument Mining using Entity-Anchored Claim Extraction | https://arxiv.org/abs/2610.40196 | arXiv 预印本 | Bhuvanesh Verma, Andy Lüking, Mounika Marreddy 等 | 2026-10-29 | web_fetch（abs 页） | 人类金标 Krippendorff's α=0.80；50 篇；113 claim-bearing sentences、199 claim records；LLM 多数投票 1,487 silver claims；silver 微调 encoder 优于小 gold | L2 | 预印本未同行评审；仅读摘要 |
| S22 | Argument Mining for Scholarly Document Processing: Taking Stock and Looking Ahead | https://doi.org/10.18653/v1/2021.sdp-1.7 | SDP 2021 论文 | Khalid Al-Khatib, Tirthankar Ghosal, Yufang Hou, Anita de Waard, Dayne Freitag | 2021 | paper_get | 科学话语 argument mining 的综述性判断：研究仍稀缺、挑战多 | L2 | 仅摘要级；被引 39 |
| S23 | Writefull for Word | https://www.writefull.com/writefull-for-word | 厂商官网 | Writefull | 页面版权 2026 | web_fetch | 产品功能清单（语法/学术用词/同义词/改写/Explain/Summarize/摘要标题）；隐私声明（不存储/不训练；部分功能走第三方 API 需同意） | L2 | 官网自述，功能未实测 |
| S24 | Writefull for Overleaf | https://www.writefull.com/writefull-for-overleaf | 厂商官网 | Writefull | 页面版权 2026 | web_fetch | LaTeX 定制语言反馈、TeXGPT、LaTeX 表/公式生成、上下文选项 | L2 | 官网自述 |
| S25 | Trinka — Features | https://www.trinka.ai/features | 厂商官网 | Trinka / Enago（Crimson AI） | 页面版权 2026 | web_fetch | 语法/一致性/引文质量检查（撤稿、幻觉、未验证引文）/查重/AI 检测/期刊规范检查/LaTeX 校对 | L2 | 官网自述 |
| S26 | Paperpal（中文站） | https://paperpal.cn/ | 厂商官网 | Paperpal / Cactus Communications / 开科思 | 页面版权 2026 | web_fetch | 语言润色、AI 痕迹、引用风险、查重、投稿规范检查 30+、期刊推荐、学术 Agents（带原文链接检索）、PDF 问答 | L2 | 官网自述；宣称类数字未核实 |
| S27 | Automated Focused Feedback Generation for Scientific Writing Assistance | https://aclanthology.org/2024.findings-acl.580/ | ACL Findings 2024 论文 | Eric Chamoun, Michael Schlichtkrull, Andreas Vlachos | 2024-08（ACL 2024, Bangkok；pp. 9742–9763） | web_fetch（anthology 页）+ paper_read（全文片段） | SWIF²T；300 条审稿意见；人工评估 11 人、1,980 对 pairwise、100 例；Tie % 50.15/31.08/30.63；"LLM 反馈有时优于人审" | L2 | DOI 10.18653/v1/2024.findings-acl.580；arXiv 2405.20477；被引 73 |
| S28 | Text revision in Scientific Writing Assistance: An Overview | https://arxiv.org/abs/2303.16726 | arXiv 综述 | Léane Jourdan, Florian Boudin, Richard Dufour, Nicolas Hernandez | 2023-03-29 | paper_get | 领域挑战：工具可达性、上下文考虑有限、话语信息未显式使用 | L2 | 仅摘要级；被引 25 |
| S29 | Does AI-Generated Scientific Text Follow Human Argumentation Patterns? A CARS-Based Comparison of Research Article Introductions | https://arxiv.org/abs/2610.01353 | arXiv 预印本 | Abdelrahman Sadallah, Narjes Sheikh Asadi, Lonneke van der Plas | 2026-10-01 | paper_get | 人类引言 moves 更多样；LLM 更均匀；给 CARS 定义后更刻板 | L2 | 预印本，未同行评审；仅摘要 |
| S30 | Exploring Cross-Cultural Variation in Research Article Results Corpus-Based Rhetorical Move Analysis | https://doi.org/10.2139/ssrn.6219016 | SSRN 预印本 | Nihan Erdemir, Hacer Hande Uysal | 2026 | paper_search（摘要片段） | Results 节的 moves/steps 跨语言差异；120 篇 RA | L2 | 仅摘要；未读全文（SSRN 可能需登录，未尝试） |
| S31 | The data paper as a socio-linguistic epistemic object: A content analysis on the rhetorical moves used in data paper abstracts | https://arxiv.org/abs/2106.01083 | arXiv | Kai Li, Chenyue Jiao | 2021 | paper_search（摘要片段） | data paper 摘要的 moves 分析；说明 move 标注需人工 | L2 | 仅摘要 |
| S32 | Rhetorical and phraseological features of research article introductions: Variation among five social science disciplines | https://doi.org/10.1016/j.system.2021.102543 | System（期刊） | Xiaofei Lu 等 | 2021 | paper_search（摘要片段） | 引言的修辞与短语特征跨学科差异 | L2 | 仅摘要；付费墙未读 |
| S33 | Scientific Statement Classification over arXiv.org | https://arxiv.org/abs/1908.10993 | arXiv | Deyan Ginev, Bruce R. Miller | 2019 | paper_search（摘要片段） | 50 个作者标注类别的科学陈述分类数据集（从 arXiv 机读全文派生） | L2 | 仅摘要；是否含节级分类未验证 |
| S34 | Writing with Zotero and Obsidian（视频） | https://www.youtube.com/watch?v=CGGeMrtyjBI | YouTube 视频 | Danny Hatcher | 上传 2022-10-14，时长 7:14 | yt-dlp 取英文字幕（自动/人工字幕 VTT，7,208 秒端点），脚本解析时间点；元数据用 yt-dlp --print | 讲 Zotero→Obsidian 实操：前提/步骤/annotation concatenation 的更新语义/Zotero 需运行/citekey 作文件名 | L2-V（视频字幕为原文依据） | 118,940 次观看（访问时）；引用时间点：02:22–02:40 更新语义、03:10 citekey、05:47 "only works if zotero is active"、01:22 需装 BBT |
| S35 | Zotero Web API — Basics | https://www.zotero.org/support/dev/web_api/v3/basics | 官方文档 | Zotero / Digital Scholar | 页面标注 Last updated 2026-12-01 | web_fetch | API 版本/认证/导出格式（csljson/bibtex/biblatex 等）/搜索参数/分页/限流/错误码 | L2 | 与本地 API 差异见 S3 |
| S36 | SQLite FTS5 Extension | https://www.sqlite.org/fts5.html | 官方文档 | SQLite 项目 | 无页面日期 | web_fetch | FTS5 查询语法/tokenizer（unicode61/ascii/porter/trigram）/contentless/external content/rank/bm25 | L2 | 本轮 FTS5 探针用的是 Node 内置 SQLite（v24.14.0，experimental） |
| S37 | DSH 安装内 dsh-doc 技能参考（practices.md / ui-plugin.md / user-actions.md）与 `cordis_inspect` 活契约 | 本地安装：`D:\lan\DeepSeek Harness\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh-agent-preset\skills\dsh-doc\references\`；运行版本 `Runtime.getVersion` = 0.3.0-rc.2 | 官方文档（活安装）+ 活契约 introspection | DeepSeek Harness | 运行版本 0.3.0-rc.2；技能文件随安装分发 | 文件读取 + cordis_inspect | `tool.call.toolview`/`plugins.tab` slot 契约；`commands`/`actionCards`/`storage` Host 服务；"授权/确认类动作 user-only"规则；主题 token 规则 | L2 | 只在 `cordis_inspect` 里读到服务签名，未读 DSH 源码；ToolResultNode 字段未验证 |

## 二、同一来源内的引用位置（便于复核）

- **S29**：arXiv abs 摘要（未读全文）。
- **S27**：ACL Anthology 页（摘要、pages、DOI）；`paper_read` 取到的片段：人工评估 11 名研究者、每人 2.5–3 小时 10 例、18 pairwise/例、100 例、10 例双标、1,980 次比较、180 次一致性；Table 1 Tie %（50.15/31.08/30.63）；"Human vs LLM-generated reviews" 段。
- **S34**：视频字幕（英文 VTT）——00:33 "page one it opens me up to zotero"；02:22–02:40 讲 `annotation concatenation` 与"更新而非新增"；03:10 讲 citekey 作文件名；05:47 讲插件只在 Zotero 活跃时可用；01:22 讲要先装 Better BibTeX；06:09–06:18 演示 page one/page two 链接跳回 Zotero。
- **S3**：本地 API 首段（"local implementation ... serving data from the user's local database"）、"The local API must be enabled in Zotero's preferences (Settings → Advanced → ...)"、"Read requests require no authentication"、"Read requests are unauthenticated ... Do not forward the port"、"Authorizing Writes"、Zotero 10+ 的 `Zotero-Server-ID`/本地版本说明。
- **S2**：`Coordinates in the PDF` 节："in the PDF world the first page has index 1"；`pos` 结构；`teiCoordinates` 支持的元素列表（`ref/biblStruct/persName/figure/formula/head/s/p/note/title/affiliation`）。
- **S5**：`get_toc` 的返回形态 `[lvl, title, page, dest]` 与 "page – 1-based source page number"；`page.number` 0-based；`get_label()`。
- **S6**：`Notice` 节：Zotero 8 起 citekey 原生化，"Integrations that read the BBT database directly will have to read the Zotero database instead"。
- **S7**：Pull export 的 URL 模板；"Note that as of Zotero 5.0.71, access to this URL will no longer work from the browser ... `curl` and other programmatic access will work."

## 三、受阻 / 未验证 / 未取得（不作为论据）

| 项 | 结果 | 原因 | 处置 |
|---|---|---|---|
| 通用 `web_search`（首次） | 30 s 超时 | 当时本机 socks5 127.0.0.1:7897 未监听（`free_search_test` 全引擎 ECONNREFUSED） | 代理恢复后重试成功；已通知 lead |
| `platform_search` github（首次） | ECONNREFUSED | 同上 | 恢复后成功（aidenlx/zotero-obsidian-note 等） |
| `platform_search` x | "X search needs Grok Build signed in" | 需 SuperGrok/X Premium 登录 | **未取得 X 帖**；"≥1 视频"由 S34 满足 |
| 第二条 YouTube 视频（Artem Kirsanov，D9ivU_IKO6M） | 字幕下载 429 Too Many Requests | YouTube 限流 | 未使用；不凭标题推断 |
| B 站搜索（"AI 赋能科研文献整理"等 8 条） | 只拿到标题/链接 | 未取字幕 | 仅作"存在此内容"线索，**不作论据** |
| Overleaf "Using Writefull" learn 页 | 404 | 页面路径不存在 | 改引官网 Writefull for Overleaf（S24） |
| science-parse docs raw | 404 | 路径不存在 | 该工具未再追 |
| PMC "NLM JATS" 旧路径 | 404 | 已迁移到 jats.nlm.nih.gov | 改引 S18 |
| GROBID raw README（kermitt2/grobid） | 404 | 仓库已迁 grobidOrg | 改引官方文档 S1/S2 |
| Zotero 本地 API（本机） | 连接被拒（WinError 10061） | Zotero 未运行 | 仅验证 DB 副本（见探针） |
| 功能分类准确率 | 未评估 | 无人工标注 | 仍是 L1；§6 给了评估方案 |
| GROBID/Docling/MinerU/Marker/JATS 运行 | 未安装实测 | 本轮只做文档调研 | 选型结论为 L2（文档），非实测 |

## 四、未写入本文但被下载/读取过的临时产物（不入库）

- `%TEMP%\yt_CGGeMrtyjBI.en.vtt` / `.en-orig.vtt`：S34 的字幕（仅解析时间点用，**未复制进仓库**）。
- `%TEMP%\zprobe_copy*.sqlite`：本机 Zotero DB 副本（只读查询，**未复制进仓库**，**未读取/未输出任何密钥**）。
- `_holdout/*.pdf|txt`：探针输入，已在 `.gitignore`（未被移动/复制到研究文档）。
