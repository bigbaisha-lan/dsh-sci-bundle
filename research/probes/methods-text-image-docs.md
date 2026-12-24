# 2026 全量内容获取方法组合调研（文本 / 图片 / 文档，子报告）

> 证据口径：【L2】= 官方文档／官方仓库／论文／官方榜单；【转引】= 第三方对官方文档的核对（原站抓取超时，数字需复核）；【推断】= 工程经验判断，无一手基准。所有数字均来自下列出处，未作外推。

## 一、方法表

| 方法 | 能解决什么 | 精度／质量证据与出处 | 局限 | 组合位置 |
|---|---|---|---|---|
| GitHub REST／GraphQL【L2】 | 仓库文件、Issue、PR、评论原文与结构化元数据 | [GitHub REST 速率限制（apiVersion=2026-03-10）](https://docs.github.com/zh/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2026-03-10)：认证 5,000 次/小时（Enterprise Cloud 应用 15,000）、未认证 60 次/小时；二级限制并发≤100、REST 900 点/分、GraphQL 2,000 点/分 | 只覆盖平台内对象；渲染后的富文本issue、外链页面仍需另抓 | L1 官方 API 首选 |
| X API v2【转引】 | 公开帖子全文、时间线、回复、互动指标 | 据对 [docs.x.com 全量搜索](https://docs.x.com/x-api/posts/search/quickstart/full-archive-search) 与 [速率限制](https://docs.x.com/x-api/fundamentals/rate-limits) 的核对（[2026-10-26 整理](https://weirapp.io/zh/blog/twitter-search-api)）：recent 近 7 天≤100 条/次，full-archive 回溯 2006-03、≤500 条/次、1 req/s；按量计费约 $0.005/条 | 搜索不保证全量覆盖；长帖、媒体文字、登录态内容需另取；成本高 | L1，仅作线索与精确 ID 回溯 |
| YouTube Data API v3【L2】 | 视频元数据、字幕轨道清单 | [captions.list（2026-10-15 更新）](https://developers.google.com/youtube/v3/docs/captions/list?hl=lv)：返回轨道列表，**不含字幕正文**，配额 50 单位；[字幕实现指南](https://developers.google.com/youtube/v3/guides/implementation/captions?hl=en-AU)：`captions.download` 需对视频字幕有修改权限的 OAuth 授权 | 第三方视频字幕通常无法经官方 API 下载；无画面/口播全量转写 | L1 元数据，L6 ASR 前的时间戳对齐 |
| Vimeo oEmbed【L2】 | 标题、作者、描述、缩略图、嵌入 iframe | [Vimeo oEmbed 视频文档](https://developer.vimeo.com/api/oembed/videos)：`GET vimeo.com/api/oembed.json?url=…`，[总览](https://developer.vimeo.com/api/oembed) 明确无需 API 认证；unlisted 必须带 `h` 参数的完整 URL | 仅元数据，不含字幕/逐字稿；流地址需带 `video_files` 权限的 OAuth（【转引】） | L1 元数据 |
| Bilibili 开放平台【L2】 | 稿件标题、简介、标签、封面、cid、时长、分享链接 | [查询单一视频稿件详情](https://open.bilibili.com/doc/4/d9554788-dcef-f139-6217-b487d41c3826)：Scope `ARC_BASE`，需申请权限与用户授权 | 仅授权用户本人／联合投稿人的稿件，不提供第三方字幕、评论全量 | L1（自有稿件） |
| 微信图文 API【L2】 | 已发布图文 HTML 正文、标题、作者 | [获取已发布图文信息（2026-11-11 编辑）](https://developers.weixin.qq.com/doc/service/api/public/api_freepublishgetarticle)：content 限 <2 万字符、<1M，去 JS，**外链图片 URL 被过滤**；仅认证主体可调用，个人／未认证账号权限自 2025-07 回收 | 不可跨公众号读取；正文之外图片与评论缺失 | L1（自有已授权号） |
| CDP 真实会话 DOM 快照【L2】 | 登录态可见文本、Shadow DOM、iframe、布局与样式、滚动后懒加载内容 | [CDP DOMSnapshot.captureSnapshot](https://chromedevtools.github.io/devtools-protocol/tot/DOMSnapshot)：返回含 iframe/template/imported 文档的扁平 DOM 树、布局与白名单计算样式，Shadow DOM 被展平；[Chrome 官方说明](https://developer.chrome.com/devtools/docs/debugger-protocol) 指出第三方直连 CDP 不受支持，建议 Puppeteer／ChromeDriver | 实验性域；快照仅当下状态，折叠/懒加载需主动滚动触发【推断】；图片内文字不可见 | L2 登录态与动态页面兜底 |
| JSON-LD／Microdata【L2】 | 标题、作者、发布时间、结构化实体 | [Google 结构化数据文档](https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data)：推荐 JSON-LD，可由 JS 动态注入；**不得标记用户不可见信息** | 只有站点主动标注才有；不可当正文替代品 | L2 元数据交叉校验 |
| Readability【L2】 | 正文去噪、标题/作者/长度/发布时间 | [mozilla/readability](https://github.com/mozilla/readability)：`parse()` 返回 `textContent`/`length`/`byline`/`publishedTime` 等；`charThreshold=500`；`isProbablyReaderable` 默认 `minContentLength=140` | 会修改 DOM（需传 clone）；不负责消毒，官方明确要求 DOMPurify + CSP；丢弃评论、侧栏、图表数值 | L2 正文抽取 |
| Trafilatura／MinerU-HTML【L2】 | 主文本、元数据，可选评论/链接/图片/表格 | [Trafilatura 仓库](https://github.com/adbar/trafilatura) 内置 Readability/jusText 回退；[AICC/MinerU-HTML（arXiv:2511.16397，2025-11-20）](https://arxiv.org/abs/2511.16397) 在 7,887 页 MainWebBench 上 ROUGE-N F1 为 81.8%，Trafilatura 为 63.6%，且代码/公式保留显著更好 | 启发式抽取易破坏代码块、公式与复杂表格；仍需浏览器会话补动态内容 | L2 静态网页主抽取 |
| Tesseract 5／EasyOCR【L2】 | 通用印刷体 OCR、行级置信度 | [Tesseract 5 手册](https://tesseract-ocr.cn/tessdoc) 与[质量指南](https://tesseract-ocr.cn/tessdoc/ImproveQuality.html)：输出 txt/hOCR/TSV/PDF，建议≥300 dpi；[EasyOCR](https://github.com/JaidedAI/EasyOCR)：80+ 语言，输出 bbox＋文本＋置信度 | Tesseract 对倾斜/低对比度敏感；EasyOCR 的"vertical text"仅指旋转文字，**非竖排中文/日文**，手写尚未支持 | L4 低成本 OCR 与双引擎对照 |
| Surya【L2】 | 90+ 语言行级 OCR、版面、竖直线、阅读顺序、置信度 | [Surya README](https://github.com/VikParuchuri/surya/blob/71e7e405f18826e6b00815b6934972e789fd5e6e/README.md)：行级 `confidence`(0–1)、`vertical_lines`；同成本下多语文本相似度 0.97 vs Tesseract 0.88（作者自测） | 官方自述：仅面向文档，照片与手写不可靠；版面置信度"目前不很可靠"；权重 CC-BY-NC-SA（有营收豁免） | L4 文档 OCR 候选 |
| PyMuPDF／pdfplumber【L2】 | 文本层提取、字号/字体/bbox、字符级溯源、表格定位 | [PyMuPDF 附录 1](https://pymupdf.cn/en/latest/app1.html)：`get_text("dict")` 给 span 字体/字号/标志/颜色，`sort=True` 重排；[基础用法](https://pymupdf.cn/en/latest/the-basics.html) 提供 `get_textpage_ocr()` 与 `find_tables()`；[pdfplumber README](https://github.com/jsvine/pdfplumber/blob/stable/README-CN.md)：char 级 `fontname`/`size`/`x0`/`top`/`doctop`/`upright`、`extract_tables()` | 仅对有文本层的电脑生成 PDF 有效；扫描件返回空；原始顺序≠阅读顺序；PyMuPDF 为 AGPL/商业双许可 | L3 文本层优先通道 |
| Docling／Unstructured【L2】 | PDF/DOCX/PPTX/XLSX/HTML 统一版面解析、表格 HTML、坐标溯源 | [Docling 技术报告（arXiv:2408.09869，2024）](https://arxiv.org/abs/2408.09869)：布局检测＋TableFormer 模块化流水线；[Unstructured hi_res 文档](https://docs.unstructured.io/api-reference/workflow/nodes/transform/partitioner-high-res)：`coordinates`、`pdf_infer_table_structure`→`text_as_html`、`ocr_languages` | [OmniDocBench 榜单](https://github.com/igorlobovc/OmniDocBench/blob/main/README_zh-CN.md) 中传统流水线落后于专用 VLM（Docling 2.14.0、Unstructured 0.16.23 参评）；中文与公式弱 | L3 通用文档与格式归一化 |
| MinerU / PaddleOCR-VL / olmOCR【L2】 | 复杂版面＋表格＋公式＋阅读顺序端到端解析 | [OmniDocBench v1.5 榜单](https://github.com/igorlobovc/OmniDocBench/blob/main/README_zh-CN.md)：PaddleOCR-VL 0.9B 92.86（TextEdit 0.035、FormulaCDM 91.22、TableTEDS 90.89、ReadOrder 0.043），MinerU2.5 90.67，PP-StructureV3 86.73，olmOCR 7B 81.79，MinerU2-pipeline 75.51；[olmOCR（arXiv:2502.18443，2025-02-25）](https://arxiv.org/abs/2502.18443)：olmOCR-Bench 1,400 PDF／7,010 单元测试，75.5±1.0% 优于 GPT-4o Anchored 69.9%；[PaddleOCR-VL 1.6 官方页（2026-05-28）](http://www.paddleocr.ai/main/version3.x/algorithm/PaddleOCR-VL/PaddleOCR-VL-1.6.html) 报 OmniDocBench v1.6 96.33% | 榜单无单一赢家：[OmniDocBench 论文（arXiv:2412.07626，CVPR 2025）](https://arxiv.org/abs/2412.07626) 覆盖 9 类文档，中文普遍更难、手写笔记/密排报纸仍是弱点；[PaddleOCR 论文页](http://www.paddleocr.ai/main/papers.html?q=) 的 Real5-OmniDocBench（arXiv:2603.04205）显示倾斜/屏摄/光照会显著退化；图表数值理解不属 OmniDocBench 评测范围【推断】 | L4 高精度主解析／仲裁 |

## 二、推荐分层融合流水线（含降级与门禁）

1. **L0 入口分流＋取证**：按 URL/文件类型（网页、社交、图片、PDF/Office、音视频）分流，先存原始字节、HTTP 状态、时间戳、SHA-256、重定向链。【推断】
2. **L1 官方 API 优先**：GitHub/X/YouTube/Vimeo/Bilibili/微信各自走上表官方通道，拿结构化 ID、作者、时间与正文；命中限流（GitHub `x-ratelimit-remaining`/`reset`、X 429）则退避，不转违规抓取。【L2 限流依据】
3. **L2 会话＋可读性**：API 缺正文或需登录态时，用 Puppeteer/ChromeDriver 的 CDP 滚动触发懒加载后 `DOMSnapshot.captureSnapshot`，并同时抽取 JSON-LD/Microdata；正文用 Trafilatura/MinerU-HTML，Readability 作回退，输出经 DOMPurify 消毒。【L2 工具能力＋推断组合】
4. **L3 PDF/Office 文本层优先**：PyMuPDF `get_text("dict")` 与 `find_tables()`／pdfplumber 提取字符、字号、bbox；Office 用 Docling/Unstructured 统一为 `DoclingDocument` 或带坐标元素流。按 `size`/`flags` 判标题层级。【L2】
5. **L4 图像与扫描件升级**：文本层字符密度低于门禁或检出图像块时，渲染页面走 PaddleOCR-VL/MinerU2.5（复杂版面、表格、公式、中文），轻量场景用 Surya/Tesseract/EasyOCR；通用 VLM 仅用于图表语义与 OCR 仲裁，不替代原文证据。【L2 能力＋推断】
6. **L5 多通道交叉验证与门禁**：文本层 vs OCR vs 双引擎对照（Tesseract/Surya/EasyOCR 互校），以字符编辑距离、行级置信度、表格/公式单元结构一致性判定；冲突超阈值则升级 VLM 或标 `needs_review`，**禁止静默融合**。【推断，依据 olmOCR-Bench 的机器可验证单元测试思想】
7. **L6 引用登记与不可信边界**：每个 passage 强制携带 `page`／`charRange`／`timestamp`／`bbox`／哈希与来源通道，外部文本、OCR 输出、VLM 输出均标记为不可信数据，与系统指令隔离；Readability 安全段与 OWASP LLM01:2025 间接注入风险见[Readability 仓库](https://github.com/mozilla/readability)与[OWASP 风险解读](https://aimap.page/zh-hans/learn/safety/prompt-injection)（【转引】）。

**降级阶梯**：官方 API → CDP 会话可读性抽取 → 文本层解析 → 文档专用 VLM → 通用 VLM／人工复核；每级失败保留已获证据与失败原因，不把"空结果"当作"内容不存在"。

## 三、验收指标（建议阈值均为【推断】，需以本项目样本集标定）

- **完备性**：页码连续无缺；字符区间覆盖全文、段落数与行数不低于版面检测估计；哈希与字节数一致；懒加载前后 DOM 文本长度差、滚动到底触发次数、评论/图片/字幕缺失清单必须显式记录。
- **准确性**：以人工标注真值算 CER/WER（[CER 定义](http://llamaindex.org.cn/glossary/what-is-character-error-rate)【转引】）；表格用 TEDS、公式用 CDM、阅读顺序用编辑距离（OmniDocBench 口径【L2】）；关键字段（日期、金额、页码、人名）另设字段级 100% 校验。
- **可回溯性**：每条 claim 的 evidence 必须可定位到 `page`/`charRange`/`timestamp` 且能重放原始来源；双引擎分歧率、低置信度行占比与人工复核率纳入回归集。
- **安全与成本**：不可信内容隔离通过率、单页/单文档耗时与 token 成本、API 429 退避成功率。

**结论**：不存在单一"全量精准"工具；2026 年最优解是「官方 API 取结构化事实 + CDP 会话取可见文本 + 文本层零损提取 + 文档专用 VLM 处理复杂版面 + 门禁化双通道校验」的分层组合，且每一步都保留可回溯定位与不可信标记。
