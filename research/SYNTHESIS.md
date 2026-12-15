# 研究台 v2 重启 · 里程碑 1 综合（SYNTHESIS）

> 日期：2026-12-15（Asia/Shanghai）
> 依据：5 份分题笔记（`research/notes/s1–s5`）、合并来源日志（`research/sources.md`：202 个主表数据行 / 194 个唯一 URL，另附 S5 二手与受阻 22 行；五份分题来源日志合计 203 个唯一 URL + 本地/活系统证据）、14 份探针记录（`research/probes/` 下 14 个 `.md`，另有字幕文本与 s1-yt 脚本/数据）与独立复核（`research/review.md`）。
> 证据口径：每条结论标来源类型（官方/源码/实测/二手）与证据级别（L1/L2/L3）；未验证项在各分题笔记末尾与 §6 单列。

---

## 0. 执行一句话

**v2 不是"继续写 v1"，而是按"单 bundle、少工具、零运行时依赖、可审计的薄核心 + 诚实降级 + 宿主已有能力优先复用"重做一个精简的研究台**。五项调研的共同结论是：**能力要保留，但实现方式要更薄、更少、更可验证；新功能"通用信息获取"应做成"复用宿主发现层 + 少量零依赖取回适配器 + 用户授权的 CDP 可选后端"，不做爬虫，不装人，不绕墙。**

---

## 1. 各分题核心结论（一屏）

| 分题 | 最重要的 3 条结论 | 证据 |
|---|---|---|
| **S1 DSH 插件设计** | ① 保持单 bundle + 一行 patch + 零运行时依赖；② 旧 35 个常驻工具占活系统工具 schema 31.5%（29,249/92,892 字符），v2 必须把低频操作合并成入口工具的 op 或技能编排，常驻工具量级先按 ≤10–15 候选目标设计；③ 版本兼容必须用**顶层** `engines.dsh`：旧包嵌套 `dsh.engines` 不被内核读取（实测 0.3.0-rc.2 对旧范围 semver=false），v2 写 `^0.3.0-rc.2`。 | 官方 docs + 安装版源码 + 活系统实测（S1 笔记 §1–§4、§8；`probes/s1-*`） |
| **S2 文献检索** | ① OpenAlex 已改为计费预算（无 key 共享 IP $0.10/天、实测半小时内用完；cursor 需 key；search $1/1000）→ 主索引必须引导用户配 key 并把 `budget_remaining` 放进结果；② "全绿但噪声"根因是 `search=` 命中全文且 relevance 含引用加成、Crossref 对假标题也返高分、把 200 当内容 → 必须把"搜到/可引/相关/完整"四轴分开；③ 核心只做 4 源（OpenAlex/Crossref/arXiv/Europe PMC）+ 检索工具收敛为 `search`/`snowball`/`review` 三入口 + 统一 `SearchHit`/`FetchEnvelope`；WoS/Scopus/Springer/CORE/OpenReview 不进核心，无 key 明确跳过。 | 官方 API 文档 + 真实 API 探针（`probes/s2-api-probe.md`）+ 视频字幕 |
| **S3 知识库/写作** | ① 四实体 + authority + 未知字段保留骨架保留；收窄必填面（classification 等降可选）；新增 `passage.bbox?`、`provenance.zoteroKey?`、append-only 签批事件 JSONL；② **v1 宪法有执行缺口**：全仓无 sign/rule 入口，`verified` 与非 pending 裁定无法产生，`host/index.js:893` 用 `ruling?.status` 与字符串口径分叉；v2 用 DSH `commands`（slash command，user-only）补 `/sign`、`/rule`；③ PDF 结构应以 PDF 内嵌 TOC 为独立真值：Attention 7/7 命中、GPT-3 8/16（附录编号归一化问题）、发现旧"零误判"结论有反例（图注误入、断行残留）；`classifySection` 仍 L1；lint 规则是中文中心，英文真实段落大量 `no-judgement`。 | 官方文档 + 源码 grep + 本机探针（PDF TOC/ lint/FTS/Zotero） |
| **S4 视频学习** | ① 无字幕首选宿主 `speechToText`（v0–v2 默认关闭，显式开启且验证 provider 后启用），但 `Transcript` 无时间戳 → 必须按 30–60 s 短段调用并回填段边界；BM168M HTTP 端点留可选；不内置 Whisper/不默认云；② 旧引擎 3 个实测缺陷：`stderr[-2000:]` 截断吞掉场景时间戳、整帧 std 门禁放行黑屏幻灯片（std=40.9）、字幕只覆盖约 30%（73.04 s / 241 s）却被当完整转录 → 需信号落文件、中心区域/std 门禁、coverage 检查、`proves` 字段；③ B 站匿名字幕 10/10 为空（需登录或 ASR），YouTube 字幕 429/bot 不稳定，`download_sections` 对 B 站无效（下全片 40.7 MB）。 | 论文/官方 README + 真实视频/yt-dlp 探针（`probes/s4-video-probe.md`） |
| **S5 通用信息获取** | ① "像人一样"拆成两件事：(a) 用**用户已登录浏览器**做正常界面级只读交互（合规可行，CDP 用户自启+登录+选标签+遇墙即停）；(b) 绕过平台防 AI/反爬（不承诺不实现，改走官方 API/oEmbed/RSS/研究接口并记录 ToS）；② 不可匿名稳定获得的是 X 搜索（需登录/付费 API）、抖音（空壳，开放平台条款未取到）、TikTok（oEmbed 返回 HTML、官方 API 限授权/合格研究者）、YouTube 字幕（429/bot）、B 站签名搜索（412 时好时坏）；GitHub REST（匿名 60/h）、B 站 view、YouTube oEmbed+watch 页内嵌、X oEmbed 单帖实测可读；③ 推荐分层：宿主 `platform_search`/`web_search`/`domain_search` 做发现（复用，不新增引擎）+ 4 个薄取回适配器（GitHub REST、YouTube oEmbed/页面内嵌、B 站 view、X oEmbed）+ 可选 yt-dlp + 可选 CDP；统一 `RetrievedItem`/`RetrievedContent`（中间产物，不写 kb，不改造 Source 四实体，不绕开人签规则）。 | 官方 ToS/API 文档 + 真实可达性探针（`probes/s5-*`） |

---

## 2. 跨分题共识（给 v2 蓝图的硬输入）

1. **单 bundle、单 patch 行、零运行时 npm 依赖**：四家社区优秀插件（dsh-academic / dsh-free-search / dshmarket / workbuddy）全是单 bundle；依赖重/带构建的（dshmarket 2 runtime deps、workbuddy schemastery 进 deps + prepare 构建）是反例。Python/yt-dlp/ffmpeg 等外部能力不打包，经能力探测显式降级。
2. **工具数量纪律**：每个可见工具都在每个请求里付固定前缀成本（官方 dsh-tools README），并且注册/注销工具会破坏 KV 缓存；用"少入口 + op 参数 + 技能按需加载"替代"每个源/每个平台一个工具"。建议 v2 常驻工具先控制在 ~10–15 个量级（以真实使用后删减验证），把旧 35 个合并成：台账写入口（4）+ 状态/体检（1–2）+ 检索（1–2）+ 通用获取（1）+ 流程（1）+ 视频/写作（1–2）+ 能力探测（1）。
3. **宿主优先、插件记过程**：检索发现复用宿主已装工具（`platform_search`、`web_search`、`domain_search`、`paper_search`、`scholar_*` 等）与已装学术插件；插件补的是宿主没有的：**可复现日志、统一结果模型、可见过滤/去重、PRISMA 记录、台账、范文规格、视频论点卡（带帧证）、人签机制**。不重造检索器、不重造 ASR、不重造浏览器。
4. **数据模型复用 + 最小扩展**：L0 四实体不重写（`Source` 仍 paper/video/web/note；视频必须 platform；label 三种定位符；Claim relation 三种；Gap 三段式 + 四类型）；新增只限"可追溯性/事件"：签批事件 JSONL、`passage.bbox?`、`provenance.zoteroKey?`；`RetrievedItem/RetrievedContent` 是取回层中间产物（`.desk/retrieval/`，可删），**不直接写 kb**；`SearchHit`/`FetchEnvelope` 是检索层统一模型（含 `partial`、`rateLimit`、`budgetRemaining`、`queryRaw`、`strategyHash`）。
5. **"只有人能签字"必须从声明变机制**：工具层不暴露 authority/status=verified；新增 user-only 入口（DSH slash command `/sign`、`/rule`，记入会话日志）调用 core；`Gap` 分离 `createdBy` 与 `ruledBy`/`rulingAuthority`；ledgerHealth 统一口径（`ruling === 'pending'`）。
6. **可复现是计数层面的**：检索日志逐库原样 query + 时间 + 状态 + partial + 成本 + 结果 ids；去重留 `mergedFrom`；过滤留原因+规则版本+样本；PRISMA 数字只从日志重算，partial 不入账。
7. **状态码/200 不是内容**：每个外部调用把"空 / 失败 / 限流 / 需登录 / 反爬 / 解析失败 / 部分"分开；`FetchStatus`/`CapabilityReport` 是所有适配器的共同语言；工具失败是普通结果并说明缺什么。
8. **零依赖/可降级/可分享**：外部二进制缺失不能导致插件不加载；`rd_capability` 报告 `available/path/hint`；密钥走 `ctx.credentials`（缺失时明确回退环境变量或旧 `_keys.local.env` 并告知来源）；错误只回状态码与原因，不回 body，不泄 key。
9. **文档单一真相源**：README/locale/技能/工具表/能力表/测试计数从代码或测试派生并在 CI 校验；技能 `skills/*.md` 与 host 内联只能有一个源（另一为生成物 + drift 测试）；旧文档归档，不在正文写会过期的数字。
10. **宿主已装插件优先复用（含 dsh-free-search@1.2.2）**：本机 `dsh-free-search` 已接管 `web_search`/`web_fetch` 并提供 46 引擎、14 平台 `platform_search`、`domain_search(engine=scholar)`（4 源聚合+去重+RRF+coverage）、`scholar_fulltext`、`scholar_citations`、`research`/`cache_search`；v2 的发现层与学术基础检索应直接调用宿主工具，`rd_retrieve` 只做平台定向取回 + 统一模型，`rd_search` 走 `host-scholar` 后再写自己的检索日志/PRISMA。注意本机 `web_search` 走 socks5 代理而 `web_fetch` 默认直连（fetch 链不支持 socks）。详见 [dsh-free-search-assessment.md](dsh-free-search-assessment.md)。

11. **评估要有独立真值 + 反向样本 + 人工标注基准**：PDF 结构用内嵌 TOC 当外部真值；功能分类需人工标注 + 一致性（κ/α）；lint 需英文/中文分支并在真实论文段落上验证误伤率；"测试全绿"不推出"结论正确"。

---

## 3. 主要分歧 / 相权衡的地方

| 议题 | 观点 A | 观点 B | 判定建议 |
|---|---|---|---|
| 学术检索是否用宿主 `@copylee/dsh-academic` 的 `paper_*` 工具 | S5：通用层发现 DOI 后路由给学术层，宿主已有 `paper_search`/`scholar_*` 可复用；S2：宿主找资料，插件记过程。 | S2 同时建议 v2 自己保留 4 源适配器 + 统一 SearchHit + 日志/PRISMA。 | **不重复造"检索器"，但保留插件自己的"审计型检索"**：自己实现 4 源薄适配器是因为需要统一结果模型/日志/过滤可见性；宿主 `paper_search` 可以并存作为**另一个 provider/对照**，不作为唯一依赖。在蓝图中同时写明：学术检索工具只保留最小 1–2 个入口，内部可选调用宿主学术工具做补全/核验。 |
| 视频 ASR 是否要内置 | S4：宿主 `speechToText` 已存在且零依赖，按短段调用是首选。 | 宿主契约无时间戳，按段调用需要自己切音频；旧环境无 ffmpeg on PATH（有 imageio_ffmpeg）。 | **不内置模型；不默认启用 ASR（v0–v2 默认关闭，显式开启并验证宿主 provider 限制/分段时间戳后启用）**。启用后的降级链："平台字幕 → 宿主 speechToText（30–60 s 短段）→ 用户端点（可选）→ 明确无转录"。 |
| 通用获取是否单独成一个工具 | S5：`rd_retrieve` 统一入口 + op/平台参数；S1/S2：工具总数要少。 | 单一超工具参数会变大、语义混杂。 | **`rd_retrieve` 作为唯一新增入口**，内部区分 `mode=search|url|platform`、`scope=public|user-session`；取回适配器不单独暴露为工具。**决定：视频论点卡保留独立 `rd_video(op=probe|pack)`，不并入 `rd_retrieve`**（`rd_retrieve` 可取回视频元数据/字幕项，深度抽帧与论点卡由 `rd_video` 消费）。 |
| 是否做本地 FTS/embedding | S3：FTS5 作为可丢弃索引可用，但 node:sqlite experimental；embedding 不默认。 | 旧 v1 是内存 BM25。 | **默认沿用 BM25 + 中文 bigram；FTS5 作为可选可丢弃索引（不在 v2 首个里程碑）；embedding 不做默认**。 |
| Zotero 集成路线 | S3：本地 API 只读优先（无认证、无 rate limit、支持 fulltext/annotations；未运行返回 403 要明说）；DB 副本降级。 | 旧 v1 用 DB 副本 + better-sqlite3（宿主提供）。 | **采用本地 API 优先、DB 副本降级**；不写 Zotero；DB 副本读不到就明说；`itemAnnotations` → Passage（pageIndex+1，不用 pageLabel）。 |
| PDF 结构提取 | S3：TOC 优先、字号兜底；旧 v1 仅字号。 | 旧 v1 字号提取在 3 篇 arXiv 上曾"零误判"。 | **TOC 优先 + 字号兜底**，并把 TOC 命中率/页号误差/反例作为评估指标；旧"零误判"结论已发现反例（图注/断行），不得引用为 L3。 |
| UI 数据来源 | S1/S3：继续 `tool.call.toolview` 不变。 | 旧 view 用正则解析中文文本，极脆。 | **toolview 不变，但改为读结构化的工具 output**（先验证 `ToolResultNode` 字段路径；本轮未验证）；保留解析失败回退原文。 |
| X/TikTok 等平台是否"必须支持" | 用户希望覆盖主流平台。 | 多个平台匿名不可读/需授权；ToS 禁止 scraping。 | **不承诺全覆盖**：GitHub/YouTube 元数据/B 站元数据/X 单帖 oEmbed 作为匿名稳定层；X 搜索、抖音、TikTok、YouTube 字幕、B 站登录态作为"需用户会话/需授权"的可选层；拿不到标 `login-required`/`blocked`，不绕。 |

---

## 4. v2 推荐精简蓝图（摘要；完整见 `v2-blueprint.md`）

### 4.1 形态
- **包名**：`@research-desk/bundle`，单 bundle，`package.json` 顶层 `engines.dsh: "^0.3.0-rc.2"`，`dependencies: {}`，peer 仅 optional `@deepseek-ai/schemastery`；`cordis.patch.yml` 一行 insert（id `research-desk`、name、最小 config）。
- **目录**：`src/contracts/`、`src/core/`、`src/adapters/`、`src/flows/`、`src/host/`、`src/client/`、`skills/`、`locale/`、`docs/`（DETAIL.md 可选）、`scripts/`（离线测试 + 活契约探针 + 打包检查）。保留旧仓库的 `packages/` 布局不需要，v2 可统一为 `src/`。
- **工具（常驻终稿 13 个；不在下列清单里的能力一律为已有工具的 op，不另注册工具）**：
  - 台账核心 4：`rd_source_add`、`rd_passage_add`、`rd_claim_add`、`rd_gap_add`（写入口，不暴露 authority/verified）；
  - 状态/体检 1–2：`rd_status`（合并 ledger/library status；同时挂 toolview）；
  - 检索 2：`rd_search`（4 源发现 + 过滤 + 去重 + 日志 + 可选入库；op 含按刊/期刊发现/JATS 全文/引用核验）、`rd_snowball`（引文）；
  - 流程 1：`rd_review`（op=init/log/screen/extract/status/figure，PRISMA；合并旧 5 个工具；PRISMA 报告 = op=status + op=figure）；
  - 通用获取 1：`rd_retrieve`（mode=search/url/platform；scope=public/user-session）；
  - 媒体/写作 2：`rd_video`（op=probe|pack；论点卡）；`rd_writing`（op=dissect|prepare|review|check，合并旧 3 个 + 旧 check_paragraph/check_manuscript）；
  - 能力 1：`rd_capability`（含 `asr` 状态，默认 off）；
  - 台账内查找 1：`rd_library_find`（BM25 + 中文 bigram；v0 即含）。
  - op 方式（不另注册工具）：`rd_search(op=journal|journal_derive|fulltext|verify)`（按刊/期刊发现/JATS 全文/引用核验；核验也可复用宿主 `reference_verify`，实现时二选一并写进 README）；`rd_review(op=figure)`（PRISMA/forest SVG）；`rd_writing(op=check)`（单段/整稿 lint）；`rd_library(op=zotero)`（v4 启用；v0–v3 不注册该 op）。`rd_browser_read` 删除，CDP 归 `rd_retrieve(scope=user-session)`。**不再新增其他常驻工具**；若必须新增，先合并一个旧的。
  - 人签入口不是工具：`/sign <claimId>`、`/rule <gapId> accept|reject`（DSH command，user-only，记入会话日志）。
- **技能（单一源 `skills/*/SKILL.md`，由脚本嵌入/校验）**：`research-desk`（台账纪律 + 四维分类 + 缺口三段式 + 人签）、`rhetoric-dissect`（范文→结构规格→回测）、`video-to-argument`（论点卡 + 帧证 + 可信度 flags）、`literature-review`（检索→筛查→PRISMA 流程，可选新增，若工具入口放技能编排）。
- **Client**：`tool.call.toolview` 1 个 key（`rd_status`），主题令牌，读结构化 output，失败回退原文；不做 independent tab。

### 4.2 契约（L0）
- 保留四实体结构、`schemaVersion`、未知字段保留、高版本拒绝、authority 规则、relations 三值、Gap 三段式；
- 精简必填：`Source.classification` 可选；`meta.capturedAt` 不自动写；`provenance` 加 `zoteroItemKey/zoteroAnnotationKey`（可选）；`Passage.bbox?`；
- 新增 `events.jsonl`（append-only：add/bind/sign/rule，`by: model|human`；导入按 add 记，detail 标 via=import/zotero；不设 import 事件）——这是 v2 可审计的最小增量；
- `Gap` 区分 `createdBy` 与 `ruledBy`/`rulingAuthority`；`ruling` 仍是 `pending|accepted|rejected`；
- 持久化仍是每记录一 JSON + 原子写 + 可丢弃 `.index/`；v2 首个里程碑不做 SQLite 真相源。

### 4.3 检索层（S2）
- 4 核心源（OpenAlex 主 + Crossref + arXiv + Europe PMC）+ 可选 PubMed（同 API 族）；注册制源（WoS/Springer/Elsevier）做成可选 provider，无 key 跳过；
- 统一 `SearchHit` + `FetchEnvelope`；错误分类 `empty|rate_limited|auth_required|blocked|timeout|error`；`partial` 不入 PRISMA；`budgetRemaining` 上报；
- 三层去重（标识符 → 标题+年份 → 标题 Jaccard 疑似重复保留标疑）+ `mergedFrom`；过滤黑名单只收绝对非可引类型，双查撤稿（`is_retracted || type=retraction` + Crossref update-to）；过滤报数+样本+规则版本；
- 检索日志逐库原样 query + 时间 + 状态 + 成本 + ids；PRISMA 计数从日志重算；按刊检索三态（covered/empty/failed）逐刊串行；期刊发现保留但须人审；
- 引用核验字段级（标题/作者/年份/DOI），永不自动补 DOI；不做全文抓取。

### 4.4 通用信息获取（S5）
- 发现层**复用宿主**（已装 dsh-free-search 的 `platform_search`/`web_search`/`multi_search`/`domain_search`，实测可用；`web_search` 会引擎回退，结果里保留 engine 与 errors）——不新增引擎；
- 取回层（薄适配器，零依赖 JS，原生 fetch 需配代理或走 python 子进程？→ 见风险）：GitHub REST、YouTube oEmbed + watch 页内嵌、B 站 `view`、X oEmbed；可选 yt-dlp（本机已有，不打包）；可选 CDP（用户自启 Edge + 独立 profile + 登录 + 选标签，只读可见文本，遇验证码/登录墙停）；
- 统一 `RetrievedItem`/`RetrievedContent` + `via{method,provider,session}` + `locator{url,selector,charRange,tStart/tEnd}` + `capability{status,missing,notes}` + `provenanceGrade`；`RetrievedItem` 不写 kb；入账经 `rd_source_add`/`rd_passage_add`；
- 平台诚实矩阵：匿名可读 = GitHub REST / YouTube oEmbed+页面内嵌 / B 站 view / X oEmbed 单帖 / 通用网页（需修 `web_fetch` 代理）；需用户会话 = X 搜索/时间线、抖音、TikTok、YouTube 字幕、B 站登录接口/搜索签名；明确受限/需授权 = TikTok Research/Display API、抖音开放平台（条款正文未取到）、X API（付费）；图片 OCR = 本机无 → `unsupported`（缺 ocr）；
- 合规："像人一样"= 用户本人会话下的正常界面级只读交互；**不绕验证码/登录墙/付费墙，不伪造指纹/请求，不批量爬取，不读/不存 cookie**；不纳入"穿墙"类第三方服务。

### 4.5 视频学习（S4）
- 平台字幕/元数据探测（状态区分：ok / bot / 429 / login-required / noCaptions / no-transcript）；字幕覆盖度 `coverage=max(tEnd)/duration`，<0.6 标 partial；
- 宿主 `speechToText` 首选 ASR，但按 30–60 s 短段调用回填 tStart/tEnd（或与宿主对齐时间戳字段，待验证）；用户 HTTP 端点（BM168M）可选；不内置模型；
- 关键帧：章节起点/字幕转折/场景切换（T=0.15–0.20、minGap=8s、信号落文件）→ 像素门禁（整帧 std + 中心区域 std + t<2s 规则）→ 可选 VLM/OCR 产出 `proves`；无 `proves` 的帧不进 supports；skipped 留 skipReason；
- 论点卡：flags 枚举 + 计数（不造总分），`supports` 必带 timestamp passage + frameRefs，`evidenceKind='video-demonstration'`；
- 体积控制：预估下载量、超阈值降级为字幕/元数据、临时文件即用即删；`download_sections` 不可靠（B 站无效）不当依赖。

### 4.6 写作与评估（S3）
- 范文解剖（TOC 优先 + 字号兜底）→ 结构规格（功能 + 节奏 + 缺口模板 + 变化度）→ `prepare`（证据不足拒绝起草）→ `review`（节奏回测 + 罗列/软缺口 lint）；
- 评估夹具（不属于功能代码，属测试资产）：20+ 篇带 TOC 的 PDF（真实留出集）报 Top 级命中 ≥90%、页号误差 0、反例 0 误入；功能分类人工标注 + 一致性 α≥0.7 才进规格；lint 中文/英文分支，反向样本误伤 ≤5% 门槛；
- Zotero：本地 API 只读优先（未运行/403 明说）；DB 副本降级（node:sqlite 或宿主 sqlite reader）；不写 Zotero；
- 抽取/引用格式接入草稿仍列为 v2 后里程碑（旧缺口，不混入最小闭环）。

---

## 5. 里程碑路线（供蓝图采用，v2 实施阶段）

| 版本 | 闭环（每个版本都可独立使用） | 依赖 |
|---|---|---|
| **v0 最小闭环** | 单 bundle 可安装（顶层 engines / 单 patch / 0 deps）；4 台账写工具 + `rd_status`（结构化 output + toolview）；`/sign` `/rule` 人签入口；lint 中英分支基线；离线测试 + 干净安装冒烟 + 打包检查 | 无外网、无 Python |
| **v1 检索与流程** | 4 源检索（OpenAlex key 引导）+ 过滤可见 + 去重 mergedFrom + 检索日志 + PRISMA 记录（`rd_review`）+ 引文 `rd_snowball`；统一 SearchHit/FetchEnvelope | 网络；OpenAlex key 推荐 |
| **v2 通用获取** | `rd_retrieve`：宿主发现层复用 + GitHub/YouTube/B 站/X oEmbed 取回适配器 + 能力报告 + `RetrievedItem` 中间层；可选 yt-dlp；CDP 用户会话（用户配合验证） | 宿主 dsh-free-search；可选 yt-dlp/Edge |
| **v3 视频与范文写作** | `rd_video`（平台字幕/元数据 + 帧门禁 + proves + flags；宿主 ASR 可选）+ `rd_writing`（TOC 优先解剖/准备/体检）+ 评估夹具 | Python（PyMuPDF 可选）、ffmpeg/yt-dlp 可选 |
| **v4 扩展与分发** | `rd_journal_search`、`rd_fulltext`、`rd_figure` 等低频能力（op 或按需显示）；Zotero 本地 API；文档/技能单一真相源、CI 门禁、打包与干净安装、 marketplace 元数据（genre/icon/topic） | 按需 |

---

## 6. 未验证 / 受阻（必须保留在交付里）

- **X（Twitter）帖子/搜索**：`platform_search(x)` 需 Grok 登录；Nitter 停服；r.jina.ai 401；未取得 X 正文（各分题均如实记录）——来源覆盖用 YouTube 字幕满足。
- **CDP 用户会话**：9222 未监听（本轮未要求用户启动 Edge/登录）；"读 X 搜索/抖音/TikTok/YouTube 字幕/CNKI"需用户配合实测。
- **B 站字幕/搜索**：匿名 `player/v2` 10/10 空；搜索 412 时好时坏（只观测到带 Referer 200，未重复验证）；未登录未测。
- **YouTube 字幕**：匿名 timedtext 0 字节/429/bot 检查；`tv_embedded` 偶发可用；未验证 cookies 或 CDP 路径。
- **图片 OCR/视觉**：本机无 tesseract/OCR/视觉模型；宿主 VLM 能力未验证 → 图片只能元数据。
- **宿主 `speechToText`**：只读契约确认 `Transcript` 无时间戳；未调用 `listProviders()/snapshot()`，未验证 provider 清单、`maxAudioBytes`/`maxDurationSeconds`。
- **BM168M 端点**：未配置未测试。
- **`ToolResultNode` 结构化 output 字段路径**：未验证（toolview 改读结构化 output 前的第一待验项）。
- **Zotero 本地 API**：本机 Zotero 未运行（23119 拒绝），未实测 API；DB 副本探针 11 items / 1 annotation 为 L2 本机实测。
- **GROBID / Docling / MinerU / marker**：未装未运行，仅文档 L2。
- **OpenAlex 免费额度**：实测无 key 约半小时用完；v2 文档/代码必须把"建议用户申请 key"做成明确提示。
- **OpenReview/NCBI/Elsevier 等配额页面**：部分需登录/受阻未读全。
- **平台 ToS 合法性**：已引用官方条款原文（YouTube/X/TikTok 禁止 scraping/automated 手段），但"用户授权 CDP 只读可见页面"在不同司法辖区的解释不构成法律意见；v2 README 需写清边界。
- **`web_fetch` 代理**：本机实测 `web_fetch` 直连不走系统代理会失败；v2 若用 `web_fetch` 必须确认代理配置（dsh-free-search 的 fetch proxy 项）。
- **UI 渲染**：本轮无浏览器截图/连接；toolview 实际显示、locale/图标显示未验证。
- **deferLoading / 真实 token 计量**：未在活模型验证，schema 字符量≠token。

---

## 7. 对 v1 的修正（用户此前未见的）

1. `engines.dsh` 位置错了：旧包放在 `dsh.engines`（嵌套）而 0.3.0-rc.2 内核只读**顶层** `engines.dsh` 或 DSH peers；旧范围 `>=0.2.1-rc.2 <0.3.0-0` 对 0.3.0-rc.2 也不匹配；当前仍加载只因内核不读该字段。
2. 技能双版本：仓库 `skills/*.md`（2309/2504/2214 字符）与 host 内联 `SKILLS`（764/507/559 字符）内容不同，模型加载的是内联精简版。
3. 人签/人裁无入口（v1 宪法执行缺口）+ `unresolved.gaps` 口径 bug（`ruling?.status`）。
4. PDF 结构旧"3 篇零误判"结论有反例（图注/断行误入）；`classifySection` 仍 L1；lint 中文中心。
5. 视频引擎 3 个真实缺陷（stderr 截断、整帧 std 门禁漏黑屏幻灯片、字幕覆盖未标记）。
6. 旧 `rd_search` 文档写含 EuropePMC，代码实际只有 3 源；旧 locale 写 7 工具/不联网（漂移）。
7. 旧包 35 个常驻工具占全局 schema 31.5%；`figure.py`/`video_probe.py` 部分未接线或未完整接线。

---

## 8. 给 v2 的"做/不做"清单（可执行）

**做**：单 bundle、顶层 engines；≤10–15 常驻工具 + op 合并；零运行时依赖；凭据走 `ctx.credentials` 并显式 fallback；4 源学术检索 + 统一模型 + 日志/PRISMA；`rd_retrieve` 复用宿主 + 薄适配器；平台状态码化；人签 slash command；TOC 优先 PDF；视频 `proves`/coverage/中心门禁；工具 output 结构化 + toolview 读结构化；技能单一源 + drift 测试；离线测试 + 活契约探针 + 干净安装冒烟；清晰合规声明。
**不做**：绕验证码/登录墙/付费墙；伪装指纹/假请求；批量爬取；不读/存 cookie；不把"全刊访问/全覆盖"写成承诺；不默认 embedding；不内置 ASR 模型；不把 35 个工具原样搬回；不把文档手写数字当真相。
