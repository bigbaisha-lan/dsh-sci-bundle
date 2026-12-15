# 研究台（Research Desk）· 从 0 重启前的项目理解

> 日期：2026-12-15
> 依据：工作区全部 docs、`_research` 调研、`packages/` 源码、`package.json`、`skills/`、`client/`，以及本轮实跑的 20 个自检套件。
> 用途：重启开发前的共同认识。**它记录"我们要做什么、现在有什么、以前踩过哪些坑"，不定义下一版实现。**

---

## 0. 一句话

**`@research-desk/bundle` 是一个 DSH 插件（bundle）**：把 AI 协助的学术写作从"会写字"变成**可审计的论证**——每条主张挂到具体段落/时间戳，每个缺口用三段式论证，**只有人能签字**。

它不是"代写器"，也不是爬虫；核心资产是**证据台账（evidence ledger）**，不是提示词模板。

---

## 1. 它要解决的四个真实失败

1. 综述读起来是**作者罗列**（"张三研究了 A，李四研究了 B"），没有自己的判断；
2. 缺口表述是**软话**（"尚需深入研究""相关文献较少"）；
3. 每条论断**找不到出处**，或出处指向一段并不存在的文字；
4. 文献检索靠"我查过了"的口头声明，**没有可复现的检索/筛查过程**。

前三条是**证据管理**问题，第四条是**过程记录**问题。所以插件的内核是台账 + 约束 + 可复现流程。

---

## 2. 功能地图（四个功能 + 一个支撑层）

设计文档（`docs/design-v1.md`）把用户最初的设想拆成 F1–F6：F1 文献检索、F2 优质论文知识库、F3 社交平台视频学习、F4 论证式写作、F5 优秀图表、F6 全套串联。实际落地时合并为"四个功能 + 台账支撑层"。

### 功能一 · 文献检索（可复现、可审计、不越墙）

| 能力 | 说明 | 工具 |
|---|---|---|
| 跨库检索 | OpenAlex / Crossref / arXiv，各源独立失败；带检索日志、去重、可解释的质量过滤（剔除补充材料/数据集/勘误与离题记录，过滤结果**必须可见**） | `rd_search` `rd_search_import` |
| 按刊检索 | 按 ISSN 逐刊检索，报告 covered / empty / failed；期刊清单三层可信度 manual > derived > builtin，**不拿内置清单静默并集用户清单** | `rd_journal_search` `rd_journal_derive` |
| 课题期刊发现 | 关键词拆解 → OpenAlex `group_by` 真实分布 → 用可核查质量信号（h_index、CCF/ANVUR、DOAJ、Scopus、OJS 等）分级，**透明剔除并说明理由**；"没信号"= unclear，不等于低质量 | `rd_topic_journals` |
| 引文滚雪球 | 前向 `cites:` + 后向 `referenced_works`，补关键词检索抓不到的工作 | `rd_snowball` |
| 结构化全文 | PMC OA 公开 S3 bucket 上的 JATS 全文（只扫 body 内 `<sec>` 标题；摘要级 XML 不算全文） | `rd_fulltext` |
| 注册制检索源 | WoS Starter（`citations.count`）、Springer OA/Metadata、Elsevier/Scopus；无 key 干净跳过；错误不回 body、不泄 key | `rd_wos` `rd_springer` `rd_elsevier` |
| 受控浏览器读取 | 连接用户自己启动并登录的 Edge（CDP），只读当前标签页可见文字；**默认只允许学术域名**；遇验证码/登录墙停下，不绕过；写审计日志（只记元信息） | `rd_browser_read` |
| PRISMA 过程记录 | protocol.md / search_log.json / screening_log.csv / evidence_table.csv / prisma_counts.json；**排除必须写理由**；数字从日志重算 | `rd_review_init` `rd_review_search_log` `rd_review_screen` `rd_review_extract` `rd_review_status` |
| 流程图表 | 零依赖 SVG：PRISMA 流程图、森林图；没有数据就明确报错，不画假图 | `rd_figure` |

明确不做/做不到：绕过付费墙、验证码绕过、无授权批量抓取。付费墙全文只拿元数据与摘要；合法开放版本（arXiv / OA / 机构库 / PMC OA）可读。

### 功能二 · 优质论文知识库（证据台账）

台账落在**会话工作区 `kb/`**（或配置 `kbDir`），跟着项目走，不跟着插件走；用户资产，明文 JSON，可读、可 git、可整体拷走。`.desk/` 是可删的流程产物。

| 能力 | 说明 | 工具/模块 |
|---|---|---|
| 四个实体 | `Source`（paper/video/web/note）→ `Passage`（page/timestamp/charRange 三种定位符）→ `Claim`（主张+证据关系 supports/refutes/limits）→ `Gap`（三段式：共识/不足/价值） | `rd_source_add` `rd_passage_add` `rd_claim_add` `rd_gap_add` + `packages/contracts` + `packages/core` |
| 阅读深度分级 | stub（仅元数据）→ indexed（有摘要）→ read（有段落）→ evidence（被主张引用）；写文章前能看出"这篇其实没读" | `rd_library_status` |
| 论证角色 | foundation / support / dispute / limitation；只有支持性文献的库无法写出有张力的综述，系统会警告 | 同上 |
| 文档入库 | PDF 结构从**字号**提取（不靠纯文本猜标题）；中文/文本入库；段落级字符区间引用；内容哈希幂等去重 | `rd_library_import` `rd_library_find` |
| 外部文库 | Zotero：只读数据库副本（不碰运行中 DB），依赖 better-sqlite3 时不可用要明说；Obsidian：**只新建不覆盖**，拒绝路径穿越 | `rd_zotero_sync` `rd_obsidian_read` `rd_obsidian_write` |
| 台账体检视图 | 挂在工具结果上的 Client 视图（`tool.call.toolview`），显示规模、论证张力、阅读深度、能否开写；解析失败原样显示文本 | `client/index.js` |

### 功能三 · 社交平台视频学习（论点卡，不是逐字稿）

支持 YouTube / B 站 / 抖音 / TikTok / X / Vimeo 及 yt-dlp 支持的站点。

- 取内容降级阶梯：**平台字幕优先 → 无字幕抽音频交给上层转录 → 再不行只保留关键画面+元数据并明确标"无转录"**；
- 按章节标记 → 语义转折 → 场景切换分段，不是固定时长切；
- 每段配 1 帧**能当论据**的画面；黑屏/纯色（灰度标准差 < 8）自动后移重试，仍不合格标 `skipped`，**不拿黑屏当论据**；
- 时间戳定位符与论文进入同一张台账；
- 论点卡含 claim / supports / steps / prerequisites / confidence / credibilityFlags。

工具：`rd_video_pack`；引擎：`packages/adapters/engine/video_probe.py`；配套 skill：`video-to-argument`。

### 功能四 · 从范文学习并撰写初稿（+ 图表）

- **学论证语法，不学文风**：每节在论证里干什么活（立题/划界/分歧/定位/缺口/证据/局限/收束）、段落节奏（判断间隔、罗列比例）、缺口三段式怎么写的；
- 输入 5–10 篇高质量范文（PDF 或纯文本），产出可执行结构规格（`rd_dissect`）；
- `rd_draft_prepare` 组装起草任务（写哪几节、每节配哪些证据、硬约束）；**证据不足时拒绝起草**；
- `rd_draft_review` 双重体检：节奏回测 + 罗列/软缺口诊断；输出偏离清单，**不打分**；
- 图表：零依赖 SVG 的 PRISMA/forest 图（`rd_figure`）；另有基于 matplotlib 的 `packages/adapters/engine/figure.py`（期刊尺寸规格）但**当前没有接到任何工具上**（见 §6 文档漂移）。

### 支撑层

- **3 个技能**：`research-desk`（台账纪律/论证写作）、`rhetoric-dissect`（范文解剖）、`video-to-argument`（视频→论点卡）；
- **诊断**：`rd_capability` 报告 PDF/视频/Zotero/Obsidian 等外部能力是否可用；
- **只读服务**：`researchDesk.snapshot(agent)` / `record(agent, id)`（供未来面板；写操作只走工具）。

### 全部工具（当前共 35 个）

| 组 | 工具 |
|---|---|
| 台账核心（7） | `rd_source_add` `rd_passage_add` `rd_claim_add` `rd_gap_add` `rd_ledger_status` `rd_check_paragraph` `rd_check_manuscript` |
| 检索/流程（15） | `rd_search` `rd_search_import` `rd_journal_search` `rd_journal_derive` `rd_snowball` `rd_topic_journals` `rd_fulltext` `rd_review_init` `rd_review_search_log` `rd_review_screen` `rd_review_extract` `rd_review_status` `rd_wos` `rd_springer` `rd_elsevier` |
| 知识库（6） | `rd_library_status` `rd_library_import` `rd_library_find` `rd_zotero_sync` `rd_obsidian_read` `rd_obsidian_write` |
| 视频/写作（4） | `rd_video_pack` `rd_dissect` `rd_draft_prepare` `rd_draft_review` |
| 其他（3） | `rd_figure` `rd_browser_read` `rd_capability` |

---

## 3. 不可动摇的设计底线（代码强制，不是提示词）

### 三条判据

1. **契约层最贵**：`packages/contracts` 定义"世界可以用什么方式被描述"。加新功能若不需要改契约 → 随便加；需要改 → 是改协议，要迁移、升版本。每条记录带 `schemaVersion`；读到更高版本拒绝而不静默降级；未知字段保留。
2. **只有 L1 核心层（`packages/core`）能写 `kb/`**；适配器（L2）返回数据，流程层（L3）编排，Host 工具暴露入口，Client 只读投影。任何第二写入入口都会破坏审计链。
3. **"模型忘掉就会退化"的写成插件代码，"模型理解了就能做好"的写成技能文本**；二者同版本发布。

### 认识论分工（唯一不可协商的部分）

| 规则 | 强制方式 |
|---|---|
| 只有 `human` 能把 claim 标成 `verified` | `assertAuthorityConsistent()` 抛 `authority-denied` |
| `verified` 的 claim 必须至少一条证据 | 抛 `no-evidence` |
| 只有 `human` 能裁定 gap 成立与否 | `makeGap()` 抛 `authority-denied` |

模型可以：提出（proposed）、否定（disputed）、标无据（unsupported）、提缺口（待裁）。模型不可以：自签 verified、裁定缺口成立。

其他底线：
- **`unsupported` 是诚实状态**，不是失败；
- **`relation` 三种** supports/refutes/limits（"部分支持"不能记成"支持"）；
- **诊断输出偏离清单，不评分**；每个判断带依据；
- **不伪造**：不编时间戳，不拿黑屏当论据，不根据标题猜视频内容，不画假图，拿不到就说拿不到；
- **过滤可见**：被过滤的条目要报数量和样本，避免"看不见的作者"；
- **拿不准的放行**：误删一篇用户无法察觉，漏掉一篇用户能察觉。

### 分类与写作

- 先分类，后写作；四维分类（主题/理论/结论/方法）**同一节只用一套**；论证角色四类；
- 每节收束到一个判断；缺口必须三段式（共识 → 在什么条件下做不到什么 → 本研究做什么），禁用"尚需深入/研究较少"等软话；
- 来源角色、缺口类型（theoretical / methodological / empirical / contextual）。

---

## 4. 当前实现快照（2026-12-15 实查）

- **包**：`@research-desk/bundle` v0.1.0，MIT；单 bundle，不是 `architecture-v2.md` 里规划的 monorepo 多包发布形态。当前以本地 link 方式安装在 desktop profile（`link:C:\Users\Administrator\Desktop\插件开发`），插件行 `include:research-desk` 在 `plugin_manager` 中显示 `enabled: true / fiberPhase: active`。
- **结构**：

```
packages/contracts   L0 契约（4 实体、不变量、health、migrate）
packages/core        L1 台账 IO、段落去重/upsert、论证 lint
packages/adapters    L2 search / journals / journal-discovery / jats / premium-search /
                       cdp / throttle / pdf / rhetoric / video / vaults / svg-figures
                       + engine/{pdf_structure,video_probe,figure}.py
packages/flows       L3 范文→规格→起草→体检、PRISMA 记录层
packages/host        Host 入口：7 个台账工具 + 28 个研究工具 + 只读服务
client               tool.call.toolview 体检视图
skills               3 个技能
docs, scripts, locale, icon.svg, cordis.patch.yml
```

- **本轮实跑测试**（非 live，全部 0 失败，20 套件共 **1072 项**）：

| 套件 | 项数 | 套件 | 项数 |
|---|---:|---|---:|
| 契约 `selftest` | 93 | 检索质量 `search-quality` | 37 |
| lint | 33 | client | 31 |
| host | 86 | journals | 50 |
| package | 55 | throttle | 30 |
| rhetoric | 84 | arxiv-recovery | 28 |
| adapters | 60 | jats | 46 |
| video | 41 | review-process | 34 |
| research-tools（非 live） | 222 | cdp | 46 |
| journal-discovery | 38 | cdp-e2e | 10 |
| svg-figures | 16 | premium-search | 32 |

  说明：HANDOFF 记录的是 1096 项（含 live）；本轮没跑 live（网络/配额因素），也未跑 holdout。这些是 L1 自测，历史文档里对真实 API/真实论文的 L2/L3 证据不因本次重跑而改变。
- **环境**：Node v24.14.0；Python 3.14.3（有 PyMuPDF、yt-dlp、matplotlib、numpy；**无 whisper / faster-whisper**）；系统 PATH 未检出 ffmpeg；Zotero 目录存在；`_keys.local.env` 中已有 4 个 key 名（WOS_API_KEY、SPRINGER_OA_API_KEY、SPRINGER_API_KEY、ELSEVIER_API_KEY；值未读取/未输出）。
- **未完成/已知缺口**（来自 STATUS/HANDOFF/VERIFICATION，仍成立的部分）：
  - **ASR**：无字幕视频只抽音频，没有内置转写；BM168M 推理端点未接；
  - **国内期刊/CNKI**：仅提出走受控浏览器/CDP，未做适配器；CNKI 指定条目实测未完成；
  - **LaTeX 编译、引用格式接入草稿、meta 分析/funnel plot** 未做；
  - **PRISMA 完整真实课题链路**未跑过；handsearching 未做；
  - **功能分类**（"这节是立题还是划界"）只有 L1，无人工标注基准；
  - **图表**：`rd_figure` 只有 prisma/forest 两种，只验证了折线图等旧引擎；`figure.py` 未接线；
  - **并发写台账**未测试；**扫描件 PDF** 不支持；**抖音/TikTok/X** 框架支持但未实测（仅 YouTube/B 站验证过）；
  - Zotero 同步依赖宿主 sqlite 读取器（better-sqlite3），不可用时给替代方案；
  - `rd_search` 只接 OpenAlex/Crossref/arXiv（Europe PMC 未接入）；OpenAlex 免 key 共享额度会 429。
- **用户此前明确约束（重启应继承）**：全量稳步实现不半途停；所有文件放当前工作文件夹；插件要能分享给朋友安装 → 零外部依赖优先、缺依赖优雅降级；结论必须来自正确代码；CDP 不侵犯隐私，遇验证码/登录墙停下。

---

## 5. 以前踩过的坑（重启必读）

### 5.1 方法论：测试通过 ≠ 结论正确

1. **凭记忆写 DSH 契约**：57 项测试全绿，插件装进 DSH 直接激活失败——真实契约是 `execute()` + `output.render`，没有 `handler()`。写任何宿主 API 前先 `cordis_inspect` / 读官方源码。Config 必须是 Schemastery schema；Agent 上只有 `id`，cwd 走 `workingDirectory` 服务。
2. **用自己构造的样本调参**：切句测试用自己写的句子，全过；真实论文仍错。→ 必须准备**留出集**（真实论文，调参期不看，写完才跑）。
3. **不断放宽正则直到噪声样本通过**：把所有段落都判成罗列。→ 每个规则必须有**反向样本**（真正论证段落不得触发；精确缺口不得被拦）。
4. **证据分级**：L1 自测（我写的断言）/ L2 外部标准（官方文档、真实 API、真实文件）/ L3 独立标注（人工留出集）。交付只说 ≥L2 能支持的结论，并列未验证项。
5. **集成测试必须在有数据的状态下跑**：`content` vs `text` 字段名不一致只在非空库暴露（空库材料为 `[]`，不会进 `.map()`）。
6. **选错数据源，再多规则补不回来**：PDF 结构用纯文本猜标题，三篇真实 arXiv 解出的是表格单元格（EN-DE、BERTBASE、LAMBADA）；改用 PDF 字号后 3 篇零误判（含负向断言）。

### 5.2 DSH 插件契约与 UI

7. **UI 不能随便开**：`plugins.tab` 的 owner props 只有 install/update/openPackage，没有业务数据通道；也不能 require 宿主 Client 包或读别的插件 DOM。正确做法是 `tool.call.toolview`（按工具名 keyed，数据来自会话日志）。**写完再查契约会让"永远空着的面板"配上全绿测试。**
8. **包内自签/安装**：`dsh.bundle.patch` 必须声明；`@deepseek-ai/*` 放 peerDependencies；peer 范围要显式写预发布分支（如 `>=0.2.1-rc.2 <0.3.0-0` 这种写法要核对是否覆盖当前运行版本）；不要造"纯聚合包"；大原生依赖会把弱网更新打死；干净环境安装要单独测。
9. **`cordis.patch.yml`** 只放最小 insert 行，不写多余字段，避免 loader entry id 重复导致 profile 起不来。

### 5.3 台账与数据

10. **默认值事故**：`kbDir` 留空 = 跟随会话 cwd；在源码目录开真实会话测试时，用户数据写进了仓库 `kb/`。→ 现在有 `warnIfInsidePackage()` 警告 + package 自检检查包目录无 `kb/.desk/papers` 残留，并检查 `.gitignore`。默认对不代表场景对，要有可见警告。
11. **路径穿越**：Obsidian 的 `folder` 没净化，`folder: '..'` 写到 vault 外；已用 `path.relative` 校验（不是字符串前缀，防止 `C:\vault` 与 `C:\vault-evil` 误判），越界直接拒绝不静默修正。
12. **Zotero**：运行中持有写锁，必须读数据库**副本**，不写 Zotero。
13. **并发写台账未验证**：原子写只保证单个文件不坏；多进程同 id 行为未知——重启后如果要多人/多会话，这是待补项。

### 5.4 检索与解析

14. **检索噪声**：Crossref 补充材料（DOI 以 `.s001` 结尾，无作者无摘要）、离题记录（solar wind 因 "solar" 混进太阳能检索）。→ `isCitableArticle()` 按 DOI 形态/type 剔除；`isTopicallyRelevant()` 要求主题词出现在标题或摘要；**中文用 bigram**，否则整句当一个词全部判不相关。
15. **过滤不能过严**：把 Crossref `type: 'other'` 拉黑会误删大量书章（它们被标成 other）。→ 黑名单只收"任何情况下都不该在综述里出现"的类型（component/dataset/peer-review/journal-issue 等）；`other`、`book-chapter`、`reference-entry` 放行。
16. **过滤必须可见**：报告"原始 N → 过滤 M • 其中非论文 x / 离题 y"并列出样本，否则用户以为文献只有这么多。
17. **期刊发现用英文主题词**：中文词在 OpenAlex 被模糊匹配污染（SAR 召回了《色谱》《化学学报》）；中文只作辅助。预印本库（arXiv）即使 h_index 高也不是期刊，必须剔除并标 unclear。`group_by` 的 `per-page` 控制的是**分组数**不是工作数；未登记来源的 43% 要披露（`ungroupedWorks`），否则覆盖率报告会误导。
18. **Unpaywall 坑**：占位邮箱 `example.com` 返回 422 会静默变 0/8（差点得出错误结论）；arXiv DOI 不被索引（404）；实测 8/8 IEEE TGRS 无 OA 版，但同领域 OA 期刊有 PMC 全文；必须有对照组（PLoS ONE）。下载要校验 `%PDF-` 魔数与最小体积；三档策略 `arxiv-analyze / open-access-pdf / abstract-only` 诚实标记。
19. **PMC OA S3 是官方稳定通道**：抓文章页几次会触发 reCAPTCHA；list API 返回 `PMCxxx.` 与 `PMCxxx.1/` 两种 Prefix，正则要带结尾斜杠；JATS 的 `<title>` 在 front matter 里有作者/ORCID/基金噪声——只扫 body 内 sec 的直接 title；`has_body` 用 >200 词判断真全文；back matter 走白名单。
20. **arXiv 406 是 IP 级突发限流**：重试会延长封禁窗口，只重试 1 次并长退避；Retry-After 作为硬下限且不被 max_backoff 截断；退避加 0.5–1.5x 抖动；跨进程限速用时间戳落盘（进程内状态不够）；单飞闸门保证任何时刻只有一个请求在飞。
21. **批量与分页**：OpenAlex 后向追溯用 `openalex_id:A|B|C`（50–100 一批）并保序；前向用 cursor 分页（不能只拿第一页）；`normalizePaperId` 处理 7 种 id 形态（含裸 arXiv id → `doi:10.48550/arxiv.*`）；尾随标点待补。
22. **API key 泄露**：错误信息可能含 URL 里的 key → 写 `scrub`；适配器错误只回状态码不回 body；凭据优先级 `ctx.credentials → 环境变量 → 工作区 _keys.local.env`；密钥不进插件 Config、不进会话日志、不进返回值。

### 5.5 视频与外部依赖

23. **yt-dlp 进度条污染 stdout**：进度用 `\r` 写 stdout，末行可能是半截进度条 → 结果写 `--out` 临时文件再原子 rename，stdout 只留日志。
24. **有字幕也要抽帧**：论点卡要求"画面是论据"；有字幕时用字幕选时间点，无字幕时场景检测。
25. **第一帧纯黑**：t=0 帧灰度均值 0、标准差 0；质量门禁 std < 8 判纯色，后移 1.5s/3.0s 重试，仍不行标 skipped，不拿黑屏当论据。
26. **ASR 缺口**：一条 B 站 968 秒视频无字幕，只拿到标题+封面+4 帧；**不用标题猜内容**。要么接 ASR（本地 Whisper 或 BM168M HTTP 端点），要么让用户提供字幕。
27. **没有 GPU / 弱机**：不要假设本地能跑大模型；语音转写优先复用宿主已有的 `speechToText`（SenseVoice），不重复建设；若自建也要走通用 HTTP 端点（base_url + model），不绑硬件。

### 5.6 网络与数据源可达性

28. **Node 内置 fetch 不读系统代理**（也不认 HTTP_PROXY/HTTPS_PROXY），Python urllib 读系统代理。曾因此误判 YouTube/X/TikTok 不可达。→ 外网探测优先 Python；Node 只用于本地文件与已验证可达 API。
29. **HTTP 200 / 202 ≠ 有内容**：DuckDuckGo 200 但反爬验证页、Startpage 200 但 Anubis 挑战页、IEEE document 页 202 且仅 2KB 空壳。**状态码不是证据，内容才是。**
30. **web_search 不可依赖**：曾有 DeepSeek 搜索端点 402、免费替代质量差；`web_fetch` 能读给定 URL 但不解决"发现"。学术场景用专用索引（OpenAlex/Crossref/arXiv/PMC/GitHub API）做发现更稳；通用网页搜索不是当前必选项。
31. **限流**：OpenAlex 免 key 共享 IP 有日额度、会 429；这是预期现象不是 bug；`mailto` 不提高额度，key 才提高；Crossref 也会 429。

### 5.7 CDP 浏览器读取（高权限，红线最多）

32. **用户自己启动 Edge**：`--remote-debugging-port=9222 --user-data-dir=...\_edge_profile`（独立 profile、在工作文件夹内）；用户自己登录/认证；工具不保存密码/cookie。
33. **默认学术白名单** `DEFAULT_ALLOW_HOSTS`；`checkReadPolicy()` 拒绝 `file://` / `chrome://` / `about:` / `data:` / localhost；不读 cookie/密码/表单值；只抽可见文本。
34. **域名写错**：曾写 `radarjournal.cn`（DNS 失败），正确是 `radars.ac.cn`；任何域名都要实测再写进白名单。
35. **登录墙误报**：裸匹配 `sign in` 把 IEEE 页面导航 "Personal Sign In" 误判为登录墙 → 改需明确上下文（`please sign in` / `sign in to continue` 等）+ "长正文（≥1200 字符）不可能是登录墙"保险；自检加回归断言。**维普的"登录"只是导航按钮**同理。
36. **实测证据**：CDP 读 IEEE 论文正文达到 L3（6000 字符）；学校 10 个数据库首页 10/10 可加载、IP 认证生效（IEEE/ScienceDirect/万方显示西华大学；维普"登录"是导航按钮）；`Target.createTarget` 用新后台标签，不碰用户已开标签。
37. **安全提醒**：带调试端口的浏览器端口开放时可被本机程序读取页面，用完关掉；不在该实例登录网银。

### 5.8 仓库卫生与分发

38. **开发与真实工作物理分开**：测试运行在临时目录并清理；包目录不得出现 `kb/.desk/papers`；否则 `selftest-package` 失败。
39. **零依赖优先**：图表从 matplotlib 迁移到纯 SVG；CDP 用 Node 24 内置 WebSocket；Python 仅 PDF/视频/图表可选能力，缺失要明说缺什么，不半途失败。
40. **不要硬编码某台机器**：`RD_PYTHON` 环境变量 → 常见路径 → PATH；插件路径用 `import.meta.url` 反推，不写死 `C:\Users\Administrator`；但 `pythonCandidates()` 里仍有 Windows 常见路径候选，属可接受的兜底，需在文档写清。
41. **凭据与分享**：`_keys.local.env` 已 gitignore，不能提交；README 要写明外部二进制不随包分发（yt-dlp/ffmpeg 等只调用本机已装）、第三方许可见 THIRD_PARTY_NOTICES（当前仓库还没有该文件）；开源前跑 `scripts/check-local-info.mjs` 一类门禁（当前未建）。
42. **版本与兼容**：`engines.node` 声明 `^22.19.0 || >=24.0.0`；`engines.dsh` 声明 `>=0.2.1-rc.2 <0.3.0-0`。**本轮看到的官方 bundle 版本是 0.3.0-rc.2，已超出这个范围**——插件行目前仍是 `enabled/active`，但这是重启/升级时必须先核对的风险点。

---

## 6. 工作区里会绊倒重启的具体发现

1. **文档已经漂移，不能当唯一真相**：
   - `README.md` 仍写 "合计 709 项"、工具一览只列了约 20 个，且写"图表由 figure.py 出图"；实际是 35 个工具、本轮 1072 项、`rd_figure` 是纯 SVG；
   - `locale/zh.json` 仍写 "提供 7 个工具……不联网、不做检索、不下载视频"（这是最初 7 工具版本描述）；`locale/en.json` 同；
   - `docs/guides/API-KEY-获取指南.md` 开头仍写 `rd_wos`/`rd_springer` 适配器"尚未实现"，实际已实现并有 32 项自检；
   - `docs/design-v1.md` / `docs/architecture-v2.md` 描述的是 "1 bundle + 多 row + monorepo 多包" 架构，实际是单 bundle 内的 `packages/*` 模块目录；
   - `docs/VERIFICATION.md` 的状态表停留在更早轮次（20/13 工具等）；
   - `docs/STATUS-4功能实现汇报.md` 写 `rd_search` 跨库含 EuropePMC，但代码 `packages/adapters/src/search.js::SEARCH_SOURCES` 只有 openalex / crossref / arxiv 三个源；`HANDOFF.md` 说"约 25 个 rd_* 工具"，实际是 35 个；
   → **重启时先建立"单一真相源"**：以代码 + 本轮实跑结果为准，文档要么更新要么归档。
2. **工作区没有 `.git`**：完全没有版本控制（`git status` 报错且 `.git` 不存在）。任何"从 0 开始"的第一步都应是版本库与提交基线。
3. **`_edge_profile/` 占了 578.7 MB** 且不在 `.gitignore` 里；里面是调试浏览器的用户数据目录（可能含登录态/cookie），不应随仓库分发。`_holdout/` 已 gitignore；`_keys.local.env` 已 gitignore。
4. **`figure.py` 是死代码**：JS/MJS 里没有任何 `figure.py` 调用；只有 `svg-figures.js` 的注释提到它。README 对图表的描述过时。
5. **没有 `node_modules`**：当前测试全靠 Node 内置模块 + Python，devDependency `@deepseek-ai/schemastery` 未安装（真实宿主提供）；这不影响现有测试，但"干净环境可运行"未验证。
6. **残留调研/密钥资产**：`_research/sources/Aut_Sci_Write/` 是第三方源码拷贝（供调研，不随包发布）；`_keys.local.env` 明文保存 4 个 API key（已 gitignore，但本机共享/备份要注意）。

---

## 7. 从 0 重启时建议（待用户拍板，不是已决定方案）

**该继承的（不是重写）**：四个功能的领域模型与契约（Source/Passage/Claim/Gap、三种定位符、三种证据关系、authority 规则）；"模型不能自签、缺口只能人裁"的认识论；可复现检索/筛查记录；"过滤可见、拿不准放行"；"零外部依赖优先、缺依赖降级"；CDP 隐私红线。**这些是踩坑换来的，不是实现细节。**

**该重做的**：一版干净、可安装、文档与代码一致的实现；先做纵向最小闭环，再横向铺功能。建议顺序：

1. **重启基座**：新建/确认真实目录与 git 仓库；清理 `_edge_profile`（移出或删除，绝不入库）；密钥管理方式定下来（继续 `_keys.local.env` 还是 DSH credentials）；确定新包名与版本策略（在当前目录重建还是新建空目录——见下方问题）。
2. **文档单一真相源**：一份 ARCHITECTURE + 一份 CONTRACTS + 一份 STATUS；明确写清"实际已实现/已验证级别/已知限制"，删除或归档旧漂移文档。
3. **先冻结最小契约**：四实体 + schemaVersion + 未知字段保留 + 迁移约定（这是唯一"改了就废历史数据"的层）。
4. **v0 纵向闭环**（零外网、零 Python 依赖可跑通）：项目/台账目录 → paper 入库 → 标 passage（页码）→ claim 绑定证据 → 缺口三段式 → lint 体检 → 导出带出处的 Markdown。
5. **v1 检索**：OpenAlex/Crossref/arXiv + 检索日志 + 可见过滤 + 按刊/期刊发现 + 引文；**每加一个源先真实 API 验证（L2）**，不凭记忆写字段。
6. **v2 范文与写作**：PDF 结构（字体）/文本 → 规格 → 起草任务 → 体检；拿真实论文做留出集。
7. **v3 视频**：先平台字幕 + 帧 + 黑屏门禁；ASR 作为可选端点（先留接口，不把 BM168M 绑死）。
8. **v4 扩展**：PRISMA 流程、JATS、CDP、Zotero/Obsidian、注册制源；每项都保持"缺失时明确降级"。

**重启前需要你确认的 3 件事**：
- **A. 目录与包名**：是在本目录里直接重建成 v2（保留旧代码作参考/归档），还是在本目录下新建一个空目录（如 `v2/`）另起炉灶？
- **B. 第一里程碑**：先做"台账+范文写作"（零外部依赖、最容易闭环），还是先做"检索+知识库"？
- **C. 密钥与数据**：旧 `_keys.local.env` 的 4 个 key 是否延续使用（还是改为 DSH credentials / 环境变量）？旧 `_research`、`_holdout`、旧文档是否作为参考资料保留（只读）？

---

## 8. 我确认理解

- 这是**研究台 Research Desk**：一个给学术写作用的证据台账插件，不是代写工具；
- 四条主线：**文献检索（可复现）→ 知识库/台账（可追溯）→ 视频学习（论点卡）→ 范文学论证 + 起草 + 体检**，外加图表、PRISMA 记录、受控浏览器读取等支撑能力；
- 以前已经写到 35 个工具、20 个自检套件全过（本轮实跑 1072 项），但**文档漂移、没有 git、`_edge_profile` 579MB 留在工作区、部分功能仍是缺口（ASR/LaTeX/CNKI/真实 PRISMA 链路等）**；
- 最大的坑不在代码逻辑，而在**没有用独立证据验证自己的假设**（自测全绿但结论错）、**凭记忆写宿主契约**、**默认值在特定场景下污染仓库**、**把状态码当内容**、**过滤不可见**这几类；
- 从 0 开始不等于推翻上述领域模型与底线；是换一套干净实现，带着这份"坑清单"重走一遍。
