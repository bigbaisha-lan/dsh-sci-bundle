# S3 调研：知识库 / 证据台账与论证写作

> 调研人：s3-ledger（子代理）
> 日期：2026-12-15
> 工作目录：`C:\Users\Administrator\Desktop\插件开发`（Windows，Node v24.14.0，Python 3.14.3，PyMuPDF 1.24.11，DSH 0.3.0-rc.2）
> 证据分级沿用 `docs/VERIFICATION.md`：**L1** = 自测/自写断言；**L2** = 官方文档/真实 API/真实文件/源码；**L3** = 独立标注/外部真值。本文结论均标注级别；拿不到或没验证的直接写"未验证/受阻"。
> 来源编号 `S1…S37` 对应 [s3-sources.md](./s3-sources.md)。小探针记录在 `research/probes/s3-*.md`。

---

## 0. 一句话结论

按"**台账是用户资产，不是插件状态**"这条线，四实体（Source→Passage→Claim→Gap）与"只有人签字"的 authority 规则值得原样保留；但 v1 的**字段面偏宽**（`classification` 四维、`provenance` 五类、`meta` 里混入 `capturedAt`/`language`/`publisher`、`endPage`/`tEnd` 可选成对字段、`frameRefs`）、**结构提取有 L3 但功能分类/写作诊断仍只有 L1**、以及**人类签字在 v1 里只有契约函数、没有操作入口**（`grep` 全仓无 `rd_claim_sign`/`rd_gap_rule`，`authority:'human'` 只在 `rd_gap_add` 被硬编码，见 §5.1、§5.8）。v2 应该做的不是加字段，而是：**收窄必填面、把"读深度/张力/能否开写"这类派生值留作纯函数投影、给签字补一个真正的人机入口（DSH `commands` 或 `actionCards`）、PDF 结构优先读 PDF 自带书签（TOC）再退到字号、评估能力用 PDF 内嵌 TOC + 人工标注做独立真值（L3 已有一次 7/7、8/16、0 处页号不一致的探针，见 §4 与探针）**。

---

## 1. 生态：Zotero / Obsidian 的集成方式与对 v2 的启示

### 1.1 Zotero 侧可用的集成面和它们的代价

| 方式 | 关键事实（原文） | 对 v2 的意义 | 证据 |
|---|---|---|---|
| **本地 API**（`http://localhost:23119/api/`） | 官方文档：本地 API "serving data from the user's local database... intended for code running on the user's own computer, like utilities and command-line tools, that would otherwise need to read directly from the SQLite database or fall back to the Web API"；需在 Zotero 设置里开启"Allow other applications on this computer to communicate with Zotero"，**未开启返回 403**；读请求**无需认证**；本地 API 不受 rate limit；无认证意味着"applications running locally can read the user's library. Do not forward the port or otherwise expose it externally"；Zotero 10+ 起写请求需用户在运行时授权本地 API key（`POST /api/local/authorize` 弹出确认框，返回 32 字符 key，可"Always Allow"）。 | **这是比读 DB 副本更干净的默认路径**：不碰锁、不需要 `better-sqlite3`、不引入原生依赖；但需要用户手动开一个开关，未开要明说 403 而不是假装空库。写请求可做，但应当**不做**（v1 的"不写 Zotero"底线仍成立）。 | L2：[S3]（Web API 通用参数与导出格式见 [S35]） |
| **本地 API 的 Full-Text Content** | `GET <prefix>/items/<itemKey>/fulltext` 返回 `{content, indexedPages, totalPages}`；`qmode=everything` 可搜全文；本地 API 也支持（Zotero 10+ 版本号本地化）。 | 如果 v2 要"从 Zotero 拿全文片段", 这是官方通道；但 **content 是 Zotero 索引的纯文本，没有页码/字符定位**，不能直接当"带定位的 Passage"，只能当"可检索的全文"，定位仍需回到 PDF。 | L2：[S3][S4] |
| **读 `zotero.sqlite` 副本** | 当前机器实测：`zotero.sqlite` 存在（1.2 MB），并带 `-wal`/`-shm`；本机 **Zotero 未运行**（`127.0.0.1:23119` 连接被拒），DB 有 11 item（3 journalArticle、7 attachment、1 annotation）。读副本验证了 `itemAnnotations` 表字段：`text/comment/color/pageLabel/position(JSON pageIndex+rects)/sortIndex`，`itemAttachments` 有 `contentType/path`，`fulltextItems` 有 `indexedPages/totalPages`，`itemData`+`fields`+`itemDataValues` 是 EAV 模型；本机已带**原生 `citationKey` 字段**（Zotero 8 起）与 `retractedItems` 表。 | ① 字段映射应按 EAV 读 `fields.fieldName`（`DOI/abstractNote/date/citationKey/...`），不要写死列；② `itemAnnotations` 是**人类阅读痕迹的现成来源**（定位含 `pageIndex`/`rects`），可以当"已读"证据，比 v1 只能拿"有没有 passage"判断"读过"更硬；③ `deletedItems`/`retractedItems` 是现成的"排除/撤稿"信号。 | L2（本机真库副本，只读，未读取/未输出任何密钥）：探针 `s3-probe-zotero-db.md` |
| **Better BibTeX 的 Pull export** | `http://127.0.0.1:23119/better-bibtex/collection?<collectionID>.<format>`，`format` 可为 `json`/`csljson`/`bib(la)tex`/`yaml`/translatorID；Zotero 5.0.71 起浏览器访问该 URL 不再工作，**`curl` 与其他程序化访问可以**。BBT 另外提供 JSON-RPC（`POST /better-bibtex/json-rpc`，方法含 `item.search`/`item.notes`/`item.attachments`/`item.bibliography`/`item.export`）。 | 若用户装了 BBT，可拿 CSL-JSON + citekey + notes + attachments 列表；但 **BBT 是可选件**，不能作为唯一路径。且 BBT 主页明说：Zotero 8 起 citation key 变成 Zotero 原生字段，"Integrations that read the BBT database directly will have to read the Zotero database instead"——**读 BBT 的私有 DB 这条路在新版本被作者自己劝退**。 | L2：[S6][S7][S8] |
| **Obsidian Zotero Integration 插件** | README：插入/导入 citations、bibliographies、notes、PDF annotations；**要求先装 Better BibTeX**；核心流程是"在 Obsidian 触发 hotkey → 弹出 Zotero 搜索框 → 从 Zotero 取注释/高亮/图片 → 按模板生成 note"。视频作者补充（字幕）：`annotation concatenation` 打开后**重复导入同一篇是更新而不是新增**（02:22–02:40），并且"only works if zotero is active"（05:47）。 | ① 这个生态的"稳定锚"是 **citekey**（note 文件名用它，03:10）；② 它把"Zotero annotation"当作**第一类证据单元**——v2 应允许 `Passage` 的 `provenance` 带 `zoteroAnnotationKey`；③ "重复导入=更新"这个幂等语义与 v1 的 `contentHash` upsert 同构，值得明确写成行为。 | L2：[S9]；L2-V（视频字幕）：[S34] |
| **Zotero Better Notes** | 双向同步 Zotero note ↔ 外部 Markdown（Obsidian 等），"no third-party tools needed"；Note Template 可以"Summarize metadata and annotations from multiple papers... Compare papers across sections"；Note Link 建立 note 间关系；API 模块 `convert/note/relation/editor` 等。 | 如果 v2 要"Obsidian 笔记 ↔ 台账"双向，**Better Notes 已经做了"Zotero 内部 note 作为单一真相 + 导出 Markdown"**。v1 的 `rd_obsidian_write`（只新建不覆盖）是"只写不读回"，与这条生态的"双向"不同——建议 v2 明确"单向写出，冲突不回写"，并在文档里说清为什么（避免与 Better Notes 的双向同步打架）。 | L2：[S10] |

**对 v2 的建议（Zotero）**：默认走 **本地 API（只读）**，探测失败（未开 / 403 / 未运行）→ 明说并给"打开设置开关"的指引；**不再默认需要 `better-sqlite3`**。DB 副本读取保留为"本地 API 不可用时的降级"，并**只读 `itemData/fields/itemDataValues/itemAnnotations/itemAttachments` 四张表**，映射进 `Source`/`Passage`。若本地 API 可用，annotations 可通过 items 的 children 取（`/items/<itemKey>/children`），需核对返回结构（未验证）。**不写 Zotero**。

### 1.2 Obsidian 侧

- **Dataview**：把 vault 当数据库，数据来自 frontmatter 与 inline `Key:: Value`，支持 DQL/DataviewJS；README 自述 "predominantly a read-only store"（[S11]）。启示：**frontmatter 是 Obsidian 世界的事实接口**；v1 的 `rd_obsidian_write` 已写 frontmatter（role/year/tags），对齐了。但 DataviewJS 能执行任意 JS、有安全警告——这也是"不把台账真相放进 vault，只把每篇笔记作为投影"的一条理由。
- **Templater**：模板语言 + 可执行任意 JS/系统命令，README 明确有安全警告（[S12]）。启示：Obsidian 侧的自动化是"用户脚本"，v2 不应以"模板"作为契约；模板是用户资产。
- **结论**：Obsidian 对 v2 的价值是**阅读端/笔记端**，不是存储端。台账仍留 `kb/`（v1 的选择），Obsidian 只做单向投影 + 可选回读（`rd_obsidian_read` 的 `maxFiles/maxBytes` 上限是对的）。

---

## 2. 全文解析与定位：选型与"定位符"的硬事实

| 工具 | 能力/定位 | 结论 | 证据 |
|---|---|---|---|
| **GROBID** | 专攻科技论文 PDF→TEI：header/引用/全文结构/引用上下文解析（"The accuracy of citation contexts resolution is between .76 and .91 F1"）；**PDF coordinates**：`teiCoordinates` 可给 `head/p/s/ref/fig` 等结构输出 bounding box，JSON `pos` 是 `{p,x,y,w,h}` 列表，**"in the PDF world the first page has index 1"**；坐标原点左上、y 向下。部署是 Java（+JNI），有 REST/Docker。 | 能力最对口（引用上下文 + 结构坐标），但**Java 栈**与 v2"零依赖优先、缺依赖优雅降级"冲突。建议作为**可选外部服务**（用户自起 Docker）接，不进默认依赖；若接，`Passage.locator` 应扩成 `p + bbox` 的坐标定位，而不是只有页码。 | L2：[S1][S2] |
| **PyMuPDF** | `page.get_text("dict")` 有字号/字体/bbox；`doc.get_toc()` 读 PDF 自带书签（`[lvl, title, page]`，**page 是 1-based**）；`page.number` 0-based；`page.get_label()` 返回页标签（罗马数字等）；坐标默认是**未旋转页面**坐标。 | v1 用字号是对的（它确实抓到了 Attention 的 10 节），但**PDF 自带 TOC 是更强、更廉价的签名**：三份留出 PDF 中 2 份有 TOC（Attention 22 条、GPT-3 32 条），且抽出的标题页号与 TOC 完全一致（探针 0 处不一致）。BERT 无 TOC，仍是字号兜底。**v2 应加 `toc` 作为一级信号，字号作 fallback**。 | L2：[S5]，L3（本机探针）：`s3-probe-pdf-structure.md` |
| **Docling** | MIT；PDF 理解含 page layout、reading order、table structure、formulas；统一 `DoclingDocument` 表示；支持导出 Markdown/HTML/JSON；有 OCR、VLM；有 MCP server/API server。自述支持 JATS、DocLang。 | 若 v2 想要"布局+表格+阅读顺序"，Docling 比自写字号启发式全面得多，但**依赖重（模型/可能 GPU）**。建议：默认不引入；作为"用户装了就可用"的可选解析器，返回结构化 blocks（带 page）再转 Passage。 | L2：[S13]；L2（报告）：[S14] |
| **MinerU** | 版式/公式/表格→Markdown+结构化数据；2.5 是 1.2B VLM（arXiv 2509.22186），工程重点是"coarse-to-fine 两阶段：下采样图做布局、原始分辨率裁剪做识别"；README 的 agent 指南给稳定定位符 `doc:{id}/tier:{tier}/page:{no}/block:{no}`。 | 若走 VLM 路线，MinerU 的"分页/分块稳定定位符"思路值得抄：**定位符不只是页码，而是 `page + block`**。但 1.2B VLM 对"弱机"不现实；建议比照 v1 视频的降级阶梯：**PyMuPDF TOC → PyMuPDF 字号 → 可选 MinerU/Docling/Marker → OCR**。 | L2：[S16]；L2（报告）：[S15] |
| **Marker** | PDF/图片/office→markdown/JSON/chunks/HTML；去页眉页脚；表格/公式/引用；CPU 有 `fast`/`no_ocr` 模式（README 自报 CPU 23.6 pg/s、OmniParseBench 78.6）；支持 `--use_llm`。 | 同上：可选、别默认。Marker 的输出 JSON 有 `block_type`/`polygon`/`section_hierarchy`，比纯 Markdown 更适合做"可定位证据"；注意它的 benchmark 是自建/自家平台口径（**厂商自评，需打折**）。 | L2：[S17] |
| **JATS** | JATS 是 NISO Z39.96-2024 的 XML 应用，"defines a set of XML elements and attributes for tagging journal articles"（三个 tag set：Archiving/Publishing/Authoring）。 | v1 已有 PMC OA JATS 通道（只扫 body `sec`），这条保留；JATS 里的 `sec`/`p`/`title` 是天然结构，**比 PDF 推断更可靠**，优先级应高于 PDF：有 JATS 用 JATS，没有再用 PDF。 | L2：[S18] |

**定位符的关键事实（应写进 v2 契约注释）**：PDF 自带 TOC 的 `page` 是 1-based（PyMuPDF 文档明写），GROBID 的坐标也是 1-based；而 `page.number` 是 0-based。v1 的 `Passage.locator` 已强制 `page >= 1`，与之一致，**保留**。`charRange` 定位是 v1 用来承接"PDF 文本丢了分页"的兜底（`library.js::buildLocator` 注释明说"猜一个页码等于伪造出处"），这条原则继续。

---

## 3. 论证挖掘 / 期刊写作反馈 / 结构功能分类：哪些经验可直接用

### 3.1 Argument mining

- **全文学术论证挖掘**：Binder 等（2022）把 Scholarly Argumentation Mining 拆成 ADUR（论证话语单元识别）+ ARE（论证关系抽取）两个子任务，全流程在 Sci-Arg 上 SotA 的 ADUR 比此前最好高 +7% F1，且明说"non-contiguous ADUs as well as the interpretation of discourse connectors pose major challenges and that data annotation needs to be more consistent"（[S19]）。→ 启示：**claim 的边界与 relation 是模型层面的难问题，不要指望正则；v1 把 claim/relation 做成"人写/人选"是对的**。
- **科学话语标注**：Li/Burns/Peng（2019）做 scientific discourse tagging 与 evidence fragment 抽取（从图表对应的 results 文本抽证据），并把 evidence fragment 当"独立文档"编目（[S20]）。→ 启示：**evidence fragment 值得成为独立记录**（v1 的 Passage 正是这个），并且"图表对应的句子"是一个刻意要支持的窗口。
- **2026 的新工作** Towards Full-Text Scholarly Argument Mining...（[S21]）用实体锚定抽 claim，50 篇全文、人类金标 Krippendorff's α=0.80、113 句 claim-bearing、199 records；用 LLM 多数投票造 1,487 条 silver 数据，摘要原话："Encoders fine-tuned exclusively on the silver-standard dataset outperform those trained on a small human-annotated gold-standard dataset"（**摘要未给 gold 的精确条数，本文不猜**）。→ 启示：**人工标注贵且少，α=0.80 才叫可用**；v2 的"功能分类"要有人类金标 + 报告一致性（如 κ/α），而不是"我觉得对"。
- 综述 Al-Khatib 等（2021）"Taking Stock and Looking Ahead"：科学领域 argument mining 仍稀缺、挑战多（[S22]）。

### 3.2 期刊写作反馈工具（都验证过站点）

| 工具 | 它做什么（站点原文/要点） | 对 v2 的启示 | 证据 |
|---|---|---|---|
| Writefull（Word/Overleaf） | 语言编辑（grammar/word use）、学术同义词、改写/缩写、Explain/Summarize、生成摘要/标题；Overleaf 版 "language feedback tailored to LaTeX"、TeXGPT、LaTeX 表格/公式生成。**自述不存储、不用用户文本训练**，但"Some features use third-party APIs... give consent"。 | 竞品做的是**语言层**；它不对"论证结构/证据链"负责。v2 的差异化定位（论证结构 + 证据可追溯）成立；但注意"生成摘要/标题"这类功能与 v1 的"起草任务"重叠，**不要被拉去做语言润色**。 | L2：[S23][S24] |
| Trinka | grammar/style、一致性检查、引文质量检查（"Flags references from retracted papers, hallucinated and unverified citations"）、查重、AI 检测、期刊规范检查（25+ check points）、LaTeX 校对、学术词组库。 | **"引文质量检查（撤稿/幻觉/未验证）"与"期刊规范检查"是 v2 可以低成本借鉴的确定性检查**：Crossref/OpenAlex 查撤稿（本机 Zotero DB 甚至有 `retractedItems` 表）；不需要 LLM。 | L2：[S25] |
| Paperpal | 语言润色、AI 痕迹、引用风险、查重、投稿规范检查（30+ 项）、期刊推荐、学术 Agents（"带原文链接的文献检索"）、PDF 问答。 | 同上；并且它把"参考文献核查"独立成产品——说明**证据真实性的检查有市场**，与 v1 的"引文真实性/可追溯"一致。 | L2：[S26] |

### 3.3 学术写作反馈的自动化研究

- **SWIF²T**（Chamoun, Schlichtkrull, Vlachos, Findings ACL 2024）：四组件 planner / investigator / reviewer / controller 的多 LLM 工具，任务是 "automated focused feedback generation"：生成具体、可操作、连贯的评论以指出论文弱点或修改建议；数据集 300 条审稿意见。**人工评估**：11 名研究者，每人 2.5–3 小时评 10 例、每例 18 对 pairwise，共 1,980 次比较；100 例，10 例被双人标注测一致性；报告了 **Tie %：reading comprehension 50.15 / specificity 31.08 / helpfulness 30.63**，并说 reading comprehension 是"criteria that annotators have found most difficult to determine"；有些 LLM 反馈被评为优于人类审稿意见（[S27]）。→ 启示：**"写作诊断"的可信度评估必须走 pairwise 人工评估 + 一致性 + tie 率**；v1 的"只输出偏离清单、不打分"更适合作为**工具形态**，但**评估**仍要做（否则和 v1 一样的 L1 only）。
- **Text revision overview**（Jourdan 等，2023）：综述指出该领域挑战包括"tools' accessibility, limited consideration of the context, inexplicit use of discursive information"（[S28]）。→ 启示：**话语信息（discursive information）的显式使用**正是 v2 的"功能分类/论证角色"要补的；也提醒"工具可达性"是真实障碍（v1 的 Python 依赖、外部服务都踩过）。

### 3.4 修辞结构（move）分析

- Swales CARS 是研究论文引言的事实标准；2026 年 arXiv 有一篇直接用它比较 AI 生成与人类引言：人类写的 introduction "more flexible in which moves they use and in what order, while the generated ones are more uniform. Giving the models the CARS definitions makes them more rigid."（[S29]，2026-10-01 预印本，未同行评审）。→ 启示：①"范文结构规格"的合法性有文献基础（CARS 等 move 模型）；②**喂给模型 move 定义会让输出更刻板**——所以 v2 的 `rd_dissect` 应产出"结构规格 + 分布/变化（哪些 move 可选、顺序变化）"而不是"一种标准答案"；③ 生成的稿子"更均匀"也说明**诊断器不能只看"像不像范文"，还要看"是否过度均匀"**（这可能与 v1 的"节奏回测"有冲突：回测只看"像"，不看"过像"）。
- 另有多篇 rhetorical move 分析论文（[S30][S31][S32]），主题分别是 Results 跨文化、data paper 摘要的 moves、Social science 的 phraseological 特征；共同点是**move 标注需人工、跨学科差异大**。

### 3.5 科学陈述分类数据集

- Ginev & Miller（2019）"Scientific Statement Classification over arXiv.org"：从可机读的 arXiv 全文派生、50 个作者标注类别的数据集（[S33]）。→ 这意味着 v2 若要做"句子/节的功能分类"，**有现成的大规模弱标注可做预训练/对照**；但我们没读全文，是否含节级分类**未验证**。

---

## 4. 小探针（本机实测，L3 部分）

详细记录见 `research/probes/`。

### 4.1 PDF 结构：用 PDF 自带 TOC 作独立真值

对 `_holdout` 三篇（Attention / BERT / GPT-3；未复制进研究文档，只记结果），运行 v1 现有 `packages/adapters/engine/pdf_structure.py`，并以 `doc.get_toc()` 为独立真值（标题归一化后比对）：

| 论文 | 页 | 抽出节数 | TOC 条目(Top) | Top 级 TOC 标题在抽出的节里命中 | 页号不一致 | 抽出但不在 TOC | 备注 |
|---|---:|---:|---:|---:|---:|---:|---|
| 1706.03762 | 15 | 10 | 22 (7) | **7/7** | 0 | Abstract, References, `Input-Input Layer5` | 末尾混入 1 个图注标题（属于 `drop_trailing_noise` 没清干净） |
| 1810.04805 | 16 | 12 | 0 | — | — | — | 无 TOC；抽出的 12 节含 `Language Understanding”`（页眉/标题断行残留） |
| 2005.14165 | 75 | 21 | 32 (16) | **8/16** | 0 | 8 个 appendix 标题（"A Details of..." 归一化因编号前缀没对上，实为真标题的编号形式）+ Abstract/Contents/Acknowledgements 等 5 个非 TOC 项 | 附录标题被抽出来了但 TOC 里带 "A " 前缀，属归一化问题而非提取错误 |

→ **结论**：① 抽出标题的**页号与 TOC 完全一致**，说明字号提取的定位是可信的（L3）；② **TOC 是最省事的一级结构信号**，v2 应先读 TOC；③ 现有归一化把附录编号前缀当噪声，**评估脚本自身有 bug**，需修（别把它算到提取器头上）；④ 有一处真噪声（`Input-Input Layer5` 图注）和一处断行残留，说明"去尾噪/去页眉"仍需修。
→ **"功能分类只有 L1"这个缺口依旧成立**：本探针只能证明"结构识别"（标题+页号）可被 TOC 校验，**不能**证明 `classifySection` 把 "Related Work" 判成 positioning 是对的——那需要人工标注基准（见 §6）。

### 4.2 lint 在真实论文文本上的表现（反向样本思想）

把 v1 `packages/core/src/lint.js::analyseParagraph` 跑在三篇论文的纯文本段落（长度>200 字符的块）上：

| 论文 | 段数 | verdict | 命中规则 |
|---|---:|---|---|
| Attention | 15 | ok 7 / weak 8 | citation-dense-no-argument 8、no-judgement 1 |
| BERT | 16 | ok 3 / weak 13 | no-judgement 11、citation-dense-no-argument 7 |
| GPT-3 | 72 | ok 36 / weak 36 | no-judgement 36 |

→ 这些是论文正文（含标题页/作者块混入的"段"），**v1 的中文判断标记（然而/因此/相比…）在英文段上几乎全不命中**，导致大量 `no-judgement`。这不是"论文不写论证"，而是**规则是中文中心的**。→ 对 v2：`JUDGEMENT_MARKERS`/`ENUMERATION_MARKERS` 必须按语言分支，否则跨语言诊断会在真实英文文本上制造大量假阳性（与 VERIFICATION 的"用自己样本调参"教训同型）。这条属于 L3（真实文本）对 L1 规则的反证。
→ 另外：**`diagnoseDocument` 对无 Markdown 标题的整篇文本只识别出 1 节（`(开头)`）**——输入若没有 `#` 标题，诊断器会把整篇当一个节。→ v2 的"草稿体检"应要求输入 Markdown 或先过结构提取。

### 4.3 FTS / 检索探针

- Node v24.14.0 自带 `node:sqlite`（`DatabaseSync`）：可用，但启动带 `ExperimentalWarning: SQLite is an experimental feature and might change at any time`。
- `FTS5` + `tokenize='trigram'`：中文/英文都可查（`"有源干扰"` 命中，`"transformer"` 命中）；但 **trigram 对 <3 字符查询不命中**（`"干扰"` 返回 0、`"架构"` 返回 0），且 **FTS5 的 `"polarization"` 未命中是因为语料里确实没有该词（`Select-String` 计数 0），不是索引 bug**（对照 `transformer` 计数 64）。→ 若 v2 用 FTS5，中文短词需要 bigram tokenizer 或额外 LIKE 回退；**"短查询不命中"是必须处理的坑**。
- 对 106 个段落建 trigram 索引约 **2.7 s、约 1.4 MB**（本机、含 3 篇论文纯文本），对"每记录一 JSON 文件"的台账来说，**FTS 索引作为可丢弃派生品完全可行**；不需要 embedding 服务。
- v1 自带 `library.js::rankPassages`（BM25 简化版 + 中文 bigram）在探针里：`transformer architecture`→正确段 2.87；`有源干扰 极化比`→正确段 5.06（无关段 0.65）；`jamming recognition`→0 命中（语料不含该词组）。→ 现有实现已够"台账内关键词定位"，**embedding 暂不必**（见 §5.6）。

### 4.4 Zotero 本机探针

- 本机 Zotero **未运行** → 本地 API `127.0.0.1:23119` 连接被拒（WinError 10061），`/api/` 与 `/connector/ping` 均不可达。→ 说明"本地 API 依赖用户开着 Zotero 并开开关"是真实门槛，**必须有降级到 DB 副本的路径**。
- 读 DB 副本（复制到 temp，只读）：`items=11`、`itemAnnotations=1`（1 条 annotation），`citationKey` 已在 `itemData` 里（Zotero 8 原生），7 个 attachment（含 `.LR_dual.pdf`/`.mono.pdf` 等 OCR 派生件）→ 一个来源可能对应**多个附件**，v2 选"主 PDF"要按 `contentType/path` 选，不能默认第一个。
- 注意：attachment 的 `path` 只是 `storage:文件名`，**真正路径要拼 `<zoteroDir>/storage/<attachmentKey>/<文件名>`**。v1 的 `vaults.js` 是否这么拼**未核对**（本轮未读该段）。

---

## 5. 针对旧设计的评估与 v2 建议

### 5.1 台账 schema：保留 / 简化 / 新增

| 字段/规则 | v1 现状 | 建议（v2） | 理由（带证据） |
|---|---|---|---|
| `schemaVersion` + 未知字段保留 + 迁移拒绝高版本 | 有（L1 测 93 项） | **保留，不动** | 数据比代码长寿；这是 v1 最有价值的不变量。 |
| `Source.kind` 四态 + 视频必须有 `platform` | 有 | **保留** | 没有 platform 的时间戳无法回溯（契约文档理由）。 |
| `Source.role` 四类 | 有 | **保留** | 直接支撑"张力"投影；`byRole` 是现成的。 |
| `Source.classification` 四维 | 有，全部默认 `null` | **简化**：保留字段名但改为**可选**；`classify` 工具强制"一节只用一套"应在 lint 侧检查，而不是靠数据形状 | v1 的四维是"分类先于写作"的方法论落点，但实际工具/客户端都没用它（客户端只显示 role/level）；保留会变成"填了没人看"。→ 简化为可选并在状态里单独报"未分类"。 |
| `Source.provenance` 五类 + `queryId` | 有 | 保留 `how/at/queryId`，**新增 `zoteroItemKey`/`zoteroAnnotationKey`** | `rd_zotero_sync` 现在用 `zoteroItemId` 存进去（`vaults.js:230`），但 schema 里 `provenance` 只有 `how/at/queryId`，未知字段被 `preserveUnknown` 兜住——**能存但无人认**。v2 应显式化，且用 **itemKey** 而不是数字 itemID（本地 API/DB 的正常键）。 |
| `Source.meta` 的 `capturedAt` | 在 `cleanMeta` 里**总是**写 `new Date().toISOString()`，即使调用方没给 | **改为仅 provenance 记录**，或明确写"系统写入" | 这是"时间戳来源混淆"：`capturedAt` 是系统时间，不是来源发布时间；v1 把它放在 `meta` 里容易与 `year` 混淆。 |
| `Passage.locator` 三态 + 强制语义 | 有 | **保留**；**新增可选 `bbox`（page 定位时）**，来自 GROBID/TOC/PyMuPDF 的坐标 | GROBID 提供 page + bbox 并能回标 PDF（[S2]）；"第几页"对双栏/表格不够精确。TOC 的 page 是 1-based，与 v1 一致。 |
| `Passage.contentHash`（FNV-1a） | 有 | **保留**，**但注明** "用途是幂等/变更检测，不是密码学完整性" | 契约注释自己就这么写；HTML 呈现时别叫"签名"。 |
| `Passage.frameRefs` | 有 | 保留给视频；**video 之外强制为空**（现已有默认 `[]`） | 防止论文 passage 误带帧。 |
| `Claim.status` 四态 + `authority` + `signedBy/signedAt` | 有 | **保留**；**新增统一"签批"事件**（见 §5.3） | v1 的"只有人能写 verified"只靠 `makeClaim` 的构造参数 + `assertAuthorityConsistent`；**构造器是信任输入的**（`authority` 由调用方传，`signedBy` 不校验身份），所以"只有人"在数据层面是**声明**而非**机制**。真正拒止只能靠"工具不暴露 authority 参数"。v1 确实这么做了（`rd_claim_add` 不暴露 `authority`，硬编码 `'model'`，`host/index.js:459`）——**但这也意味着目前没有任何工具能产生 `verified`**：`rd_claim_add` 永远是 model/proposed，`grep` 无 sign 工具。**这是 v1 的真实缺陷：宪法的"人"一侧没有入口。** |
| `Claim.evidence[].relation` 三值 | 有 | **保留**（supports/refutes/limits） | 这是对"部分支持记成支持"的结构性防线，保留。 |
| `Gap` 三段式 + 四类型 + `ruling` | 有 | **保留**；`authority:'human'` 在 `rd_gap_add` 硬编码，`ruling:'pending'` | 同上：模型不能裁定的规则靠"不暴露参数"实现；**但裁定入口也缺**——无 `rd_gap_rule` 工具，`ledgerHealth` 的 `unresolved` 永远 >0。**v2 必须补"人裁"入口。** |
| 阅读深度 stub/indexed/read/evidence | 派生（`snapshot` 里算） | **保留为投影**，不落盘 | 正确：深度是"用法"的函数，不是来源属性。 |
| `ledgerHealth` 四项计数 + `nextAction` | 有 | 保留，**不引入分数** | 避免"优化分数而非论证"（契约文档理由）；本调研也认为"偏离清单"更好的证据是 SWIF²T 的评估显示"帮助性"标注很难一致（tie 30.63%），分数会掩盖分歧（[S27]）。 |
| `researchDesk.snapshot()` 只读服务 | 有 | 保留；**但它是 `ctx.set('researchDesk', …)` 的自定义服务，不是 DSH 官方服务**，v2 若用，需要在插件注册里可发现；客户端不能直接 require 它（practices.md） | v1 客户端并非调用这个服务，而是从 `tool.call.toolview` 的 tool block 解析文本（`client/index.js`）。见 §5.4。 |

**精简总建议**：必填面只保留"能追溯 + 能定罪"的最小集——`Source{kind,title,identifiers.platform(video),role?}`、`Passage{sourceId,locator,content}`、`Claim{text,evidence[],status,authority}`、`Gap{type,consensus,insufficiency,value,ruling}`；其余（classification/provenance/queryId/tags/meta.*）降为**可选备注**。**新增**：`passage.bbox?`、`provenance.zoteroKey?`、`ledger` 维度的"签批事件"。**删除**：`meta.capturedAt` 的自动写入（或明标为 system）。

### 5.2 "精简但可审计"的实现规则（可写进 v2 ARCHITECTURE）

1. **真相层只有 4 个实体文件**（每记录一 JSON），所有"计数/深度/张力/能否开写"都是**纯函数投影**（`ledgerHealth`/`libraryProfile`），不落盘、可重建。
2. **写入口唯一**：L1 core 是唯一写 `kb/` 的模块；每个写操作返回 `{record, diff}`，并追加一条 append-only 的 **ledger 事件日志**（JSONL，`event: add/sign/rule/bind` 含 `by: model|human`、`caller`、`at`）。→ v1 没有事件日志，**"谁在什么时候把状态从 proposed 改成 verified" 无迹可查**；只有记录上的 `signedBy/signedAt`。事件日志是"可审计"的最小增量（每记录一文件 + 追加日志，仍是纯文本，可 git）。
3. **拒止在接口层**：`rd_claim_add` 不暴露 `authority/status=verified`（v1 已做）；同时**新增人类入口**（见 §5.3），两者都只走同一个 core 方法。
4. **输出一律"清单 + 依据"**，不输出分数（沿用 v1 lint 的 design principle，本轮复核其代码注释：`lint.js` 顶部"不评分。分数会诱导优化分数而非优化论证"）。
5. **可导出**：`kb/` 可整体拷走；导出 Markdown 时每条 claim 带 passage 定位（页码/charRange/timestamp），无定位的 passage 不允许存在（契约已强制）。

### 5.3 人签字/人裁定在 DSH 里的正确入口（查了活契约）

- **DSH 的 `commands` 服务**（`cordis_inspect` 查到 `ctx.commands.register(definition)`，`CommandDefinition{name, description, input?, handler}`；`commands.execute(agent, line, …)` 是 `@Remote`，UI 可直接调用；`command/run`/`command/done` 会记入 Session log）。→ 这是一个**人类操作在 Session 内留痕、且模型不能伪造**的入口（模型只能调用工具，不能直接调用 `commands.execute` 的人手入口——严格说模型能否调 `commands` remote 未验证）。建议 v2 提供 `/sign <claimId>`、`/rule <gapId> accept|reject` 两个 slash command；handler 内调 core 写 `by:'human'`。**这是把"只有人"从声明变成机制的最小改法。**
- **`actionCards` 服务**：`register(kind)`, `record(agent, decision)`, `@Remote act(agent, cardId, verb, payload)`；`ActionCardKind{action, details, verbs, act(agent, proposal, verb, payload)}`，决策记录进 Session log。→ 适合"一批 pending claim 让用户逐个 accept/reject"的卡片式确认；但实现成本高于 slash command。**二选一即可，先 command**。
- **`tool.call.toolview` 里不能做"签字按钮"**吗？技术上能注册一个组件，但 toolview 的 owner props 是 `block`（工具入参与结果）+ `session` 等；要写数据得通过 `Remote` 调 Host（`useRemoteAccess` 存在但能力未知），不如 commands 直接。**本轮只确认了 slot 契约（见下），未验证 toolview 调 remote 的写法**——标注未验证。
- **practices.md**："An action that grants or confirms authority, such as approving a tool call, answering a question the agent asked, or loosening a policy, stays user-only. Do not maintain separate operation logic in the UI and tool paths." → 我们的"签字"正是 grants authority，**必须是 user-only**；与"只有人能签"完全一致，也给了 v2 一个现成的实现范式：*Host service method 一处实现 → UI 用 command/remote 调 → agent tool 同名同参调；但签字这个 verb 只允许 user 调*（该文书的 user-actions 章如此规定）。证据：skill `dsh-doc` 的 `references/user-actions.md`（L2，活文档）。
- **UI 形态**：见 §5.4。

### 5.4 客户端 UI 最佳形态（以 2026-12-15 活 DSH 契约为准）

- `cordis_inspect` 查 `tool.call.toolview`（client Slots）：**存在，kind=keyed，scope=session，purpose "Key by wire name, including custom tools; a typo never renders."** 当前 `occupants` 里已经有 `rd_library_status`、`rd_ledger_status`（每条 `active: true`），以及 `paper_search`/`paper_get`/`paper_citations`、bash、read、write、grep 等宿主工具。owner props 是 `ToolCallCommonProps + ToolCallPhaseProps`（`phase: 'preparing'|'start'|'result'`，`block` 是 `PreparingToolCall|StartedToolCall|ToolResultNode`），另有 `useRemoteAccess` 等标准 hooks。→ **v1 的"台账体检视图"挂在 `rd_library_status`/`rd_ledger_status` 上是符合契约的，方向正确**；并且 `key` 可以注册自定义工具名（`open: any string the owner dispatches`）。
- `plugins.tab`：查了——**存在**，kind=list，scope=root，`purpose "Tabs after the page's own Installed tab, such as Discover"`；owner props 仍是 `install/update/openPackage`（V1 文档说"没有业务数据通道"仍成立）；当前 occupant 只有 `dsh-market`。→ **v1 不选 plugins.tab 仍是正确的**；v2 不要回去。
- 一个值得注意的新增槽位：`tool.view.cordis`（keyed，key 只允许 `self`，用于 `cordis_run` 的交互 region）；以及 `conversation.chat.node` 等。→ 如果 v2 想要"活面板"而不是"一次工具调用的结果视图"，最接近的是 `conversation.composer.dock`（list 槽，scope session）或 `conversation.chat.node`，但这两个需要自己渲染 + 通过 remote 读写；路径更重。**建议 v2 仍以 toolview 为主**（成本最低、符合"会话日志唯一真相"），复杂交互（签字）用 slash command + 文本确认；如果要做仪表盘，再评估 `conversation.composer.dock`（未验证其 owner props，本轮没查）。
- 客户端样式：v1 用 `--dsw-alias-*`/`--dsh-*` token（`client/index.js`），符合 `practices.md`「Style with the theme tokens（`--dsw-alias-*`）… literal colors are for artwork only」。保留。
- 结论：**toolview 仍是"最佳形态"**；v2 需要改的是**数据来源**——v1 的 toolview 靠**正则解析工具输出的中文文本**（`client/index.js::parseStatus`），非常脆弱（改一个字就不渲染）。v2 应该让 Host 工具返回**结构化 `output`（JSON schema）**，toolview 读 `block.result/structuredContent`（**未验证 ToolResultNode 里结构化数据的确切字段名**；已查明 `block` 有 `result`，但 `result` 的结构本轮未读源码，标未验证）。这是比"换个面板"更关键的改进。

### 5.5 存储形态：JSON 每记录一文件 vs SQLite

- 现状：v1 = `kb/{sources,passages,claims,gaps}/<id>.json` + `ledger.json` + 可丢弃 `.index/`；原子写（temp→fsync→rename，`ledger.js:264`）；`contentHash` 幂等。并发写**未验证**（VERIFICATION 第 13 条）。
- 探针：Node 内置 `node:sqlite` 在 v24.14.0 存在，FTS5 可用（但 experimental）；106 段 2.7 s/1.4 MB。
- 评估：
  - **JSON/记录**：可读、可 git 逐条 diff、可被任何脚本处理、无原生依赖；缺点是"全量列举要读很多小文件"（v1 用内存索引缓解）。→ 与"用户资产、可拷走"定位一致，**保留**。
  - **SQLite**：查询强、FTS 内建；但需要原生/内置 experimental API，且 git diff 不可读、跨机器合并难。→ **只作为可丢弃的派生索引**（FTS index DB），**不是真相源**。这正好和 v1 的 `.index/` 设计一致。
  - **不建议**把 ledger 改成单 JSON/SQLite 真相源：单 JSON 一次崩溃全库损；SQLite 与"数据比代码长寿"的明文/可移植性相悖。
- 并发：若 v2 要支持多会话/多人，最小机制是**每实体一目录 + 文件锁（或 O_EXCL 锁文件）+ 操作日志**；本轮只验证了"原子写"，**并发仍待补**。→ 建议列进 v2 的"未验证 → 要验证"清单。

### 5.6 是否值得做本地 FTS / embedding / 向量

- **FTS：值得做，作为可丢弃索引**。理由：① 探针证明 FTS5 trigram 中英文可查、成本低（106 段 2.7 s/1.4 MB）；② v1 的 `rd_library_find` 是"每次全量读 passage + BM25 重排"，小库没问题、大库会慢；③ 但 FTS5 对 <3 字符词不命中，**中文用 trigram 需要 query 长度 ≥3（即至少 2 个汉字之外的更多字）**——对"极化比"这类的 3 字词可命中，2 字词（"干扰"）不行；→ 要么用 **bigram tokenizer 的 FTS 表**，要么保留 v1 的 bigram BM25 作为回退。**最稳的默认：继续用 v1 的内存 BM25（已含中文 bigram），在 `library.status` 报"是否已建索引"；把 FTS5 作为可选加速层（node:sqlite experimental 有风险）。**
- **Embedding/向量：不建议作为 v1→v2 的默认**。理由：① 台账的核心任务是"**精确定位到某页某段**"，语义相近的段落不是证据（v1 自己的设计注释：'找 XRD 峰位时，你想找的是真的写了 XRD 的段落'——**这是设计判断，非实证**，但方向与"证据必须逐字可核"一致）；② embedding 需要模型/服务，与"零依赖/朋友可装"冲突；③ 没有人工标注的检索评测集（nDCG/MRR）就声称"语义检索更好"是 L1。→ **可选接口**：定义 `PassageIndex` 接口，默认 BM25；用户自配 embedding 端点时启用，并在结果里标 `retrieval: 'bm25'|'embedding'`，**让可追溯性不被语义相似度污染**。
- 视频论点卡检索：同 BM25 即可（问题里要的是"有人说过 X 的那一段"）。

### 5.7 与 Zotero 的集成方式（总结）

| 优先级 | 方式 | 用途 | 依赖 | 失败表现 |
|---|---|---|---|---|
| 1 | **本地 API（只读）**：`GET /api/users/0/items?limit=…&since=…`，`/items/<key>/children`（含 annotations），`/items/<key>/fulltext` | 同步 metadata + 笔记/注释/全文索引 | Zotero 运行 + 设置里开"Allow other applications" | 403 → 提示去设置；连不上 → 降级 |
| 2 | **DB 副本**：复制 `zotero.sqlite` + `-wal` + `-shm` 到 temp，SQLite 只读查 `itemData/fields/itemDataValues/itemAnnotations/itemAttachments` | 本地 API 不可用时 | 一个 SQLite 读驱动（v1 是 better-sqlite3，需宿主；v2 可试 `node:sqlite`） | 读不到 → 明说 |
| 3 | **BBT pull export**（若装了）`GET 127.0.0.1:23119/better-bibtex/collection?…csljson` | 只要书目 + citekey | BBT | 404/不支持 → 降级 |
| — | **不写 Zotero**；也不读 BBT 私有 DB（作者已劝退，见 §1.1） | | | |

字段映射：`citationKey`（Zotero 8 原生，已验证本机有）→ `Source.identifiers.citationKey`；`DOI/abstractNote` 等按 EAV 读；`attachment.path` 的 `storage:` 前缀要到 `<zoteroDir>/storage/<attachmentKey>/` 找文件（**未验证 v1 是否已处理**）；`itemAnnotations.text` 可作为 Passage 的现成来源，`position.pageIndex`(0-based) + `pageLabel` 可转 1-based page；**`pageLabel` 在样本里是 PDF 内页码字符串 "5217415"，不是连续页码——不能直接用，需用 `pageIndex+1`**（探针记录）。

### 5.8 代码审读中发现的三个具体缺陷（只看源码 + 本机探针，未改代码）

1. **`unresolved.gaps` 恒等于全部 gap 数**：`packages/host/index.js:893` 写 `g.ruling?.status !== 'ruled'`，但契约里 `gap.ruling` 是字符串 `'pending'|'accepted'|'rejected'`（`contracts.js:462`），`g.ruling?.status` 永远是 `undefined`，`undefined !== 'ruled'` 恒真 → 快照里的"待裁缺口"**把所有已裁的也算进去**。同一文件 `ledgerHealth` 用的是 `g.ruling === 'pending'`（正确）。→ v2 必须**用同一处口径**；这类"线上字符串 vs 对象"的分叉是 v1 类型不清的典型代价。
2. **`rd_gap_add` 把 `authority` 硬编码为 `'human'`**（`host/index.js:522`），而这条 gap 实际是模型创建的、`ruling:'pending'`。契约只检查"非 pending 的裁定必须 human"，所以这不违反现有断言，但它让 `authority` 字段的含义**从"谁签的"漂移成"谁被允许裁"**。→ v2 的 `Gap` 应分开两个字段：`createdBy: 'model'|'human'` 与 `ruledBy`（签名）；或沿用 v1 但把 `authority` 改名为 `rulingAuthority` 并**只在裁定发生时写入**。
3. **没有 CLI/命令入口能产生 `verified` 或非 pending 裁定**（全仓 `grep` 无 sign/rule 工具；`rd_claim_add` 强制 `authority:'model'`、`status` 只会是 `proposed`/`unsupported`）。→ 若有人想把 v1 当成"真能用"的台账，会发现 `ledgerHealth` 的 `unsigned` 永远不会减少、`unresolved` 永远不清零（加上缺陷 1 更甚）。**这不是 v2 的"新功能"，是 v1 宪法的执行缺口**（见 §5.3 的补法）。

---

## 6. 如何评估"范文结构提取"与"写作诊断"的可信度

这是任务明确问的，也是 VERIFICATION 说"L1 only"的部分。给出可执行方案。

### 6.1 结构提取（可自动化到 L3）
1. **独立真值**：PDF 自带 TOC（`doc.get_toc()`）当"金标"——不是我们写的，是出版商嵌的。三条指标：**标题命中率**（Top 级/全部）、**页号误差**（应为 0，探针已验证 0）、**多余标题率**（抽出的不在 TOC 且不是 Abstract/References/致谢这类合理项）。本探针已跑通 Attention(7/7, 0 err)、GPT-3(8/16 Top, 0 err, 需修归一化)、BERT(无 TOC → 只能人工)。
2. **无 TOC 样本**：人工标注"标题 + 起止页"（每篇 15–30 分钟），做 20–30 篇留出；报 precision/recall。BERT 那类"无书签 + 标题仅比正文大 1.1pt"是困难样本，要单列。
3. **反向样本**（沿用 VERIFICATION 的第三道防线）：必须**不**认出——表格单元格（`EN-DE`/`LAMBADA`）、图注（`Input-Input Layer5`）、页眉/标题断行（`Language Understanding”`）。本轮探针已发现 v1 有一处图注误入、一处断行残留 → 是真实反例，**不要把它算到"3 篇零误判"的旧结论里**（旧结论的"66 项断言"未包含这些新反例——这是"留出会过期"的教训）。
4. **跨版式**：双栏（NeurIPS/ICLR 已含 Attention）、页码罗马-阿拉伯混排、中文期刊/学位论文（未测，留待 v2）。

### 6.2 功能分类（classifySection）
- 需要**人工标注 benchmark**：抽 100–200 个小节（来自 20–40 篇多学科论文），两标注者按 v1 `SECTION_FUNCTIONS` 定义标注，**先报一致性**（Cohen's κ 或 Krippendorff's α；可参考 [S21] 的 α=0.80 作为"可用"门槛），再报 accuracy。若 α<0.6，说明**标签定义本身不清**，要先改定义再谈模型。→ 这是 L3 的硬门槛，v1 一直没做。
- **混淆矩阵 + 错误分析**：特别看 `Related Work` 被分到 positioning vs scoping、`Discussion` 被分到 interpretation vs limitation——这两类混淆最能说明启发式是否只是"看标题"。
- **「过度均匀」检验**：如 [S29] 所示，模型给的 move 定义会让生成更刻板；同理，我们的分类器若只依赖标题词，会在"标题不在词典里"的节上全错。加入**标题词外样本**（标题不含关键词、但功能明确的节）做**反向样本**。

### 6.3 写作诊断（lint）：
- **两套集**：① 真实论文段落（英文+中文，>= 200 字符）× 人工标注"这是论证段/罗列段/软缺口段"；② 我们自己写的"已知坏"和"已知好"对照（但只作 L1，不作验收）。本轮探针显示 v1 规则在英文真实文本上大量 `no-judgement`——**必须先做语言分支再谈评估**。
- **指标**：对每条规则报 precision/recall（以人工标注为金标），并报告"**误伤率**"（真论证段被标 regressed 的比例）——遵循 VERIFICATION 第三道防线"反向证据优先"。
- **评估"诊断"本身的可信度**：学 SWIF²T 的做法——**pairwise 人工偏好 + tie 率 + 一致性**（11 人 × 18 对/例 的规模对个人工具不现实，缩小到 2–3 人、各 30–50 对，报 tie 率和 α 即可）。**不要**把"模型觉得诊断有用"当评估。
- **只输出清单、不评分**保持一致（但不是"不要评估"——工具形态 ≠ 工具评估）。

### 6.4 整体可信度闸门（建议写进 v2 的 gate）
- 结构提取 → 有 TOC 的 20 篇：Top 级命中 ≥ 90%，页号误差 = 0，反例（表格/图注/页眉）0 误入。
- 功能分类 → 人工 α ≥ 0.7 后，acc ≥ 0.75（否则作"建议"展示，不进规格）。
- lint → 反向样本误伤 ≤ 5%，真罗列 recall ≥ 0.7；**低于门槛的规则默认 warn 或关闭**。
- 这些数都是"建议目标"，不是已有结果。**当前状态：全部未跑（v2 待办）。**

---

## 7. 学术 Agent 的"范文 → 结构规格 → 草稿 → 诊断"工作流

- v1 的 `dissectSamples`（≥5 篇）→ `learnRhetoric`（推荐 outline、节奏目标、缺口骨架）→ `prepareDraftingTask`（证据不足拒绝起草；字段名 bug 已修）→ `reviewDraft`（结构回测 + 论证体检，输出 blockers）这条链与"move 分析 → 写作"的研究传统一致（CARS 等），并且"**证据不足拒绝起草**"是一个少见的、值得保留的硬门。
- 风险（文献）：
  - [S29]：给模型 move 定义会使其输出更刻板 → v2 的"规格"应含**变化度/可选 move**，而不是单一序列；诊断器要能发现"过于均匀"。
  - SWIF²T [S27]：自动反馈与人类审稿的对比研究显示"帮助性"难评、tie 高 → 诊断结果要**附依据**、**不打分**、**允许人否决**；这正是 v1 的形态。
  - [S28]：现有写作辅助"limited consideration of the context, inexplicit use of discursive information" → 我们"论断绑定 passage + role + 功能"正是补话语信息。
- 人机分工：文献与 [S27] 都支持"AI 生成反馈 + 人裁决"；v1 的 authority 规则是这个方向的结构化实现。→ **保留，并补 §5.3 的入口**。

---

## 8. 明确的"未验证 / 受阻"清单

1. **Zotero 本地 API 的实际返回结构**（Zotero 未运行，`127.0.0.1:23119` 连接被拒）→ 未验证；只验证了 DB 副本。
2. **BBT JSON-RPC/Pull export 在本机**：未验证（没装/没查处，且 Zotero 未运行）。
3. **`ToolResultNode.result`/结构化字段名**：只从 `cordis_inspect` 看到 `block.result` 的 phase 类型与名字，未读渲染源码 → **未验证 toolview 读结构化 JSON 的确切路径**。
4. **`commands.execute` / `actionCards.act` 是否模型可调**：契约显示是 `@Remote`（给 UI），模型能否直接调用未验证；文档要求"user-only"（设计上不应）。
5. **X 平台**：`platform_search` 返回"X search needs Grok Build signed in" → **受阻**，未取得 X 帖作为来源（视频已满足"≥1 视频"）。
6. **B 站搜索**：返回了 8 条标题/链接（如 "Codex联动Zotero+Obsidian读论文…"），但**未取字幕，无法给出时间点/段落依据** → 只作为"存在此内容"的线索，**不作为论据**（遵守"不能凭标题推断"）。
7. **第二条 YouTube 视频**（Artem Kirsanov，Zettelkasten+Zotero）：尝试取字幕遇 HTTP 429 → 受阻；未使用。
8. **GROBID / Docling / MinerU / Marker / JATS**：只读了官方文档/README/摘要，**未在本机安装运行** → 能力与选型结论是 L2（文档），不是实测。
9. **v1 的 `vaults.js` 是否从 `storage:` 前缀正确拼出 attachment 路径**：未读该段 → 未验证。
10. **并发写台账**：仍未验证（与 VERIFICATION 一致）。
11. **"功能分类只有 L1"**：本轮只测了结构提取（有 TOC 真值），分类准确率**没有**人工标注 → 仍 L1，未改善。
12. **v1 的"3 篇 66 项零误判"旧结论**：本轮用同一工具重跑得到 1 处图注误入 + 1 处断行残留（见 §4.1），说明旧结论**不完全覆盖新观察到的错误**；原因可能是旧断言未包含这些模式。记录为"旧结论需重审"。
13. **Chinese/扫描件/双栏**：未测。

---

## 9. 给 v2 的落地顺序建议（仅本调研范围）

1. 契约：保留四实体 + authority + 未知字段保留；**收窄 Source 必填**；加 `passage.bbox?` 与 `provenance.zoteroKey?`。
2. 人类入口：`/sign`、`/rule` 两个 command（`ctx.commands.register`），写时核 `by:'human'` 且记入 ledger 事件日志。
3. 结构提取：TOC → 字号 →（可选）Docling/MinerU/GROBID；TOC 命中/页号不一致作为 `rd_capability` 的可见指标。
4. 评估夹具：20 篇有 TOC 的 PDF 当结构留出集；100–200 节人工标注做功能分类基准（先报 α 再报 acc）。
5. 检索：继续 BM25（含中文 bigram）+ 可选 FTS5 索引（可丢弃）；不默认 embedding。
6. Zotero：本地 API 只读优先，DB 副本降级；`itemAnnotations` → Passage；不写 Zotero。
7. 客户端：继续 `tool.call.toolview`，但改为**读结构化 output**（先核实 ToolResultNode 字段），保留"解析不了就显示原文"的兜底。

---

## 10. 证据表（本文结论 → 证据）

| 结论 | 级别 | 依据 |
|---|---|---|
| Zotero 本地 API 是官方提供、无认证、无 rate limit 的本地读通道；未开启返回 403 | L2 | [S3] |
| Zotero 本地 API 支持 fulltext 与 `qmode=everything`，但返回内容是纯文本（无页码） | L2 | [S3][S4] |
| 本机 Zotero 未运行（23119 拒绝），DB 副本有 11 items/1 annotation/原生 citationKey | L2（本机实测） | 探针 `s3-probe-zotero-db.md` |
| BBT 自 Zotero 8 起把 citekey 迁入 Zotero 原生字段，读 BBT DB 的集成需改读 Zotero DB | L2 | [S6] |
| BBT pull export 用 `127.0.0.1:23119/better-bibtex/collection?...`，`curl` 可，浏览器不可 | L2 | [S7] |
| Obsidian Zotero Integration 依赖 BBT；重复导入是更新（annotation concatenation）；需 Zotero 运行 | L2；L2-V | [S9]；[S34] 字幕 02:22/05:47 |
| Better Notes 做 Zotero note↔Markdown 双向同步，无需第三方 | L2 | [S10] |
| Dataview 是只读为主、数据来自 frontmatter；Templater 可执行 JS（有安全警告） | L2 | [S11][S12] |
| GROBID 给 `head/p/s` 等结构坐标，page 从 1 开始 | L2 | [S2] |
| PyMuPDF `get_toc()` 的 page 是 1-based；`get_label()` 是页标签 | L2 | [S5] |
| 三篇留出 PDF 中 2 篇有 TOC；抽出标题页号与 TOC 一致；Top 级命中 7/7、8/16；发现的误入/残留见 §4.1 | L3（外部真值）+ 本机 | 探针 `s3-probe-pdf-structure.md` |
| v1 结构提取在 BERT（无 TOC）上仍要人工；`classifySection` 仍是 L1 | L1/未验证 | §4.1、§8 |
| v1 lint 规则在真实英文文本上大量报 `no-judgement`（语言中心） | L3（真实文本反证） | §4.2 |
| Node 24 内置 `node:sqlite` + FTS5 trigram 可用但 experimental；<3 字符查询不命中；106 段 2.7s/1.4MB | L2（本机实测） | §4.3 |
| v1 BM25（library.js）中英混合检索可用 | L2（本机实测） | §4.3 |
| SWIF²T 用 300 条审稿意见、11 人、1,980 次 pairwise，tie% 30.63–50.15 | L2 | [S27] |
| argument mining 全流程的 ADUR/ARE 难在非连续 ADU 与连接词 | L2 | [S19] |
| 2026 预印本报告人类引言 move 更多样、LLM 更均匀；给定义后更刻板 | L2（预印本，未同行评审） | [S29] |
| Writefull/Trinka/Paperpal 做的是语言与投稿检查，不做论证结构与证据链 | L2（官网） | [S23][S25][S26] |
| 本机 DSH 0.3.0-rc.2 的 `tool.call.toolview` 存在、keyed、已挂 `rd_library_status`/`rd_ledger_status`；`plugins.tab` 仍只有 install/update/openPackage | L2（cordis_inspect 活契约） | 本节；`research/probes/s3-probe-dsh-ui.md` |
| `commands.register` / `actionCards` 是 Host 的人类入口；practices 要求"授予/确认 authority 的动作 user-only" | L2（cordis_inspect + dsh-doc 文档） | §5.3 |
| v1 无 `sign`/`rule` 工具（grep 全仓无）；`authority:'human'` 只在 `rd_gap_add` 硬编码 | L2（源码） | §5.1 |
| `unresolved.gaps` 计算口径分叉（`ruling?.status` vs 字符串 ruling） | L2（源码） | §5.8；`packages/host/index.js:893` |
| 无任何工具能产生 `verified` 或非 pending 裁定 | L2（源码 grep） | §5.8 |
| 存储：每记录一 JSON、原子写已实现；并发未验证 | L2/L1 | §5.5 |
| `ToolResultNode` 结构化 output 的确切字段 | **未验证** | §8 |

---

## 11. 下一步（交给 lead 决策）

- 是否把"**人类签字 command**"纳入 v2 的 v0 闭环（不纳入，authority 规则就仍然只是文档里的宪法）。
- 是否把"**TOC 优先于字号**"写进 PDF 提取器接口（建议是）。
- 是否需要为 v2 立一套"评估夹具"（20 篇带 TOC 的 PDF + 人工标注的功能分类集）——本调研认为这是"结构提取可信度"从 L3 走向可复现的唯一路径。
- Zotero 默认路线选"本地 API"还是继续"DB 副本"（建议前者，后者降级）。
