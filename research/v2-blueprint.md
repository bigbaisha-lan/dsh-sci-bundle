# 研究台 v2 蓝图（v2-blueprint）· 待用户确认

> 日期：2026-12-15
> 输入：`research/SYNTHESIS.md`、`research/notes/s1–s5`、`research/sources.md`、`research/universal-retrieval.md`、`research/lean-policy.md`、`research/pitfalls-updated.md`
> 定位：**从 0 实现的蓝本**——保留 v1 的领域模型与认识论底线，不保留 v1 的实现细节、工具面与漂移文档。
> 状态：本里程碑只做蓝图与调研，**尚未写 v2 代码**。

---

## 1. v2 的目标与成功标准

**目标**：一个精简、可安装、可分享、可审计的 DSH 证据台账插件：以最少的常驻工具覆盖"检索 → 台账 → 视频论点卡 → 范文写作体检"闭环，并把"通用信息获取"做成共享入口层；模型不能给自己的主张签字、缺口只能人裁、过滤与不足必须可见、拿不到就如实说。

**成功标准**：
1. 单 bundle 包，在 DSH 0.3.0-rc.2 干净 profile 可安装激活（UI 显示 locale/icon/toolview；工具可见）。
2. 零运行时 npm 依赖；外部能力（Python/yt-dlp/ffmpeg/浏览器）缺失时插件仍加载，能力探测明示缺项。
3. 常驻工具 = 13 个（终稿见 §4），低频能力通过 op/技能编排处理；工具 schema 字符预算 ≤10,000（待实现后按 `Tool.listTools` 实测校准；v1 35 个占 29,249 字符）。
4. v0 最小闭环不依赖网络/Python 即可跑通；v1 检索有真实 API 验证；v2 通用获取有真实平台探针与诚实状态；v3 视频/写作有真实数据留出集。
5. 不存在文档/代码/测试漂移：工具表、能力表、技能正文、测试计数由代码生成或测试校验。
6. 所有合规红线写进 README 与技能文本：不绕验证码/登录墙/付费墙、不伪造、不读 cookie、不批量爬取。

---

## 2. 包形态与分发

```
research-desk/                       # 独立新目录（v2 源码位置，不混入旧代码；旧代码留在 git 历史）
  package.json                       # name @research-desk/bundle; dsh.bundle.patch; 顶层 engines.dsh ^0.3.0-rc.2; dsh.client; exports; files
  cordis.patch.yml                   # 一行 insert: id research-desk, name, config(kbDir, registerSkills?)
  icon.svg
  locale/en.json zh.json             # meta.title/description 写稳定描述 + 关键限制（不写会过期的数字）
  src/
    contracts/index.js               # L0：四实体 + 不变量 + events + schemaVersion + 迁移
    core/ledger.js                   # L1：唯一写 kb/；原子写；索引可丢弃
    core/lint.js                     # 论证 lint（中/英分支）
    adapters/search/*.js             # 4 源薄适配器 + 统一 SearchHit/FetchEnvelope
    adapters/retrieve/*.js           # github-rest / youtube-oembed / bilibili-view / x-oembed / web
    adapters/media/*.js              # 字幕/帧/ASR（调用宿主 speechToText，可选 yt-dlp/ffmpeg）
    adapters/pdf.js + engine/pdf_structure.py   # TOC 优先 + 字号兜底
    adapters/zotero.js               # 本地 API 优先 + DB 副本降级
    flows/*.js                       # 范文解剖/准备/体检；PRISMA 记录；通用获取编排
    host/index.js                    # 工具注册 + 能力探针 + 服务 + commands
    client/index.js                  # toolview（1 个 key）
  skills/<name>/SKILL.md             # 唯一源；构建脚本生成 host 嵌入文件，drift 测试校验
  scripts/                           # 离线测试、活契约探针、打包检查、文档/工具表生成
  docs/DETAIL.md                     # 可选：安装/使用/隐私/限制（≤1 张图）
  README.md                          # 功能/安装/依赖/限制/隐私/许可
  THIRD_PARTY_NOTICES.md
```

**规则**：
- `package.json`：`dependencies: {}`；`peerDependencies` 仅 optional `@deepseek-ai/schemastery`（若需要）；`engines.node` 声明 `^22.19.0 || >=24.0.0`；**顶层** `"engines": { "dsh": "^0.3.0-rc.2" }`；`dsh.bundle.patch` 指向 `./cordis.patch.yml`；`dsh.client` 保留 v1 已验证字段（`platform:'web'`、`immediately:true`、`inject:['@deepseek-ai/dsh-client-ui-tool']`），其余字段（如 `exceeds`）在实现前对照 S1 §9 的活契约确认，未确认的不写；`files` 列全运行文件、skills、locale、icon、docs、cordis.patch.yml；加 `dsh-plugin` topic（发布时）。
- `cordis.patch.yml` 只放一行 insert（id 固定 `research-desk`），config 仅 `kbDir`（默认空=会话 cwd 下 `kb/`）与 `registerSkills`（默认 true）；不加任何对其他插件行的静态 config 覆盖。
- 凭据：优先 `ctx.credentials`；无则环境变量（`WOS_API_KEY` 等）；再 fallback 工作区 `_keys.local.env`（只读 key 名，明确告知来源）。密钥不进 Config、不进日志、不进返回值；错误只回状态码+原因。
- 不发布多包；不要求用户构建；不依赖版本豁免。

---

## 3. 契约层（L0）与数据流

**保留（不动）**：`SCHEMA_VERSION`、四实体 `Source/Passage/Claim/Gap`、`Source.kind` 四态（video 必须 `identifiers.platform`）、`role` 四类、定位符三态 + 强制自洽、`contentHash` 幂等、`relation` 三值、`Claim.status` 四态、`Gap` 三段式 + 四类型、`assertAuthorityConsistent()`、`ledgerHealth` 四计数 + `nextAction`（不评分）、高版本拒绝 + 未知字段保留 + migrate 接口。

**v2 精简/扩展（纯向前兼容；`SCHEMA_VERSION` 保持 1 不升）**：
- `Source.classification` 保留字段名但**可选**；`meta.capturedAt` 不自动写入（时间归 `provenance.at`）。
- `Passage.bbox?`（仅 page 定位时有意义）；`frameRefs` 仅 video。
- `Source.provenance` 增可选 `zoteroItemKey` / `zoteroAnnotationKey`。
- `Gap`：显式 `createdBy: model|human` 与 `ruledBy` / `rulingAuthority`（裁定人）；`ruling: pending|accepted|rejected`。
- 新增 append-only `kb/events.jsonl`（放 `kb/` 为审计资产，随台账走）：`{at, event:'add'|'bind'|'sign'|'rule', entity, id, by:'model'|'human', via, detail}`（**不设 `import` 事件**；导入按 `add` 记，detail 标 via=import/zotero）；所有写入口（工具与 slash command）都追加事件。
- **版本策略**：新增均为可选字段、`classification` 只是从"默认 null"改为"可缺省"（不破坏旧记录）；旧记录读入时补默认值；高版本拒绝与未知字段保留不变；不设迁移函数；未来破坏性变更再 +1 并提供迁移。
- 存储：仍每记录一 JSON + 原子写（temp→fsync→rename）+ `.index/` 可丢弃；索引/投影（libraryProfile/tension/readiness）为纯函数；不做 SQLite 真相源。

**数据流**：
```
检索适配器 → SearchHit[] + FetchEnvelope → 去重/过滤（可见）→ 结果 → rd_search 返回
                                           └→ 写入检索日志（.desk/reviews/<slug>/search_log.json）
通用取回适配器 → RetrievedItem/RetrievedContent → 返回（不写 kb）
                                                └→ 用户/上层确认 → rd_source_add → rd_passage_add → 台账
台账（唯一写入口 core）← 工具（4 写 + status） / slash command（sign/rule，human）
台账只读投影 → rd_status（结构化 output）→ toolview（Client）
```

**约束**：
- 只有 `core` 写 `kb/`；`adapters` 不写；`RetrievedItem` 不写 `kb/`。
- 工具不暴露 authority/status=verified；`/sign`、`/rule` 只能人触发，调用 `core` 的 `signClaim(claimId, by, meta)` / `ruleGap(gapId, ruling, by, meta)`；命令 handler 内写 `by:'human'`。
- 模型写入的 claim 永远 `authority:'model'`、`status:'proposed'|'unsupported'`；人签后 `verified` 必须已有证据。
- model 可提 gap；`createdBy` 记录真实创建者，`ruling` 只能由 `/rule` 改。
- `kbDir` 落在插件包目录内 → 警告并拒绝写入（提示改配置）；默认 `kbDir` 空 = 会话 cwd 下 `kb/`，每次写入前做该检查（旧坑 10 防护）。
- 并发写：v2 只保证单写者（单会话/顺序写）；多进程并发写不承诺（旧坑 13，列为未验证/后置），README 明示。
- **状态码统一表**（检索/取回/媒体共用一套枚举，子原因放 `reason`/`missing[]`）：`ok | empty | partial | rate_limited | auth_required | login_required | blocked | timeout | error | unsupported | no_transcript`。映射示例：OpenAlex `timed_out`→`partial`；429 四型→`rate_limited`（`reason` 区分日额度/秒级/概率性/周配额）；无 key/401→`auth_required`；403/验证码/反爬→`blocked`（`reason:'captcha'|'bot'|'forbidden'`）；YouTube bot 检查→`blocked(reason:'bot')` 或 `login_required`；无字幕→`no_transcript`；图片无 OCR→`unsupported(missing:['ocr'])`；B 站搜索 412→`rate_limited`/`blocked` 按响应；空结果→`empty`（成功但无内容，与失败分开）。

---

## 4. 工具面（常驻终稿 13 个：4 写 + `rd_status` + `rd_search` + `rd_snowball` + `rd_review` + `rd_retrieve` + `rd_video` + `rd_writing` + `rd_library_find` + `rd_capability`）

| 工具 | 作用 | 关键点 |
|---|---|---|
| `rd_source_add` / `rd_passage_add` / `rd_claim_add` / `rd_gap_add` | 台账四个写入口 | 参数最小充分；claim 无 authority/verified 参数；passage 定位符必须自洽；返回 id + 提示 |
| `rd_status` | 合并健康度/阅读深度/张力/能否开写 | 返回结构化 `{counts, attention, readiness, byRole, byLevel, tension, nextAction, problems}`；toolview key=`rd_status` |
| `rd_search` | 4 源发现 + 去重 + 过滤 + 日志 | `op=search|import|journal|journal_derive|fulltext|verify`（默认 `search`；`import` 可选自动入库；按刊检索/期刊发现/JATS 全文/引用核验都在此 op；引用核验也可复用宿主 `reference_verify`，实现时二选一并写进 README）；返回 `records/filtered/log/failures/partial/budgetRemaining` |
| `rd_snowball` | 前向/后向引文 | 种子、方向、limit；记录查询日志 |
| `rd_review` | PRISMA 流程记录 | `op=init|log|screen|extract|status|figure`（**不设 `export`**；报告 = status + figure）；排除必须理由；计数从日志重算 |
| `rd_retrieve` | 通用获取（新功能） | `mode=search|url|platform`；`platform` 枚举 github/youtube/bilibili/douyin/tiktok/x/web/auto；`scope=public|user-session`；返回 `items[] + capability + errors[] + engine` |
| `rd_video` | 视频→论点卡 | `op=probe|pack`；平台字幕/元数据、帧门禁、`proves`、flags；ASR 可选走宿主/用户端点 |
| `rd_writing` | 范文解剖/准备/体检/段落整稿检查 | `op=dissect|prepare|review|check`（`check` 合并旧 `rd_check_paragraph`/`rd_check_manuscript`）；证据不足拒绝起草；TOC 优先 PDF |
| `rd_library_find` | 台账内查找/读取 | BM25 + 中文 bigram；返回命中 passage/claim + 定位符；v0 最小闭环即包含 |
| `rd_capability` | 能力探测 | 返回 `pdf/video/zotero/obsidian/asr/vlm/proxy/credentials` 等 `available/path/hint` + 状态码 |
| 非独立常驻（op 方式） | 按刊/期刊发现/JATS 全文/引用核验=`rd_search(...)`；PRISMA/forest 图=`rd_review(op=figure)`；单段/整稿检查=`rd_writing(op=check)`；Zotero 同步=`rd_library(op=zotero)`（v4 启用，v0–v3 不注册该 op）；`rd_browser_read` 删除（CDP 归 `rd_retrieve(scope=user-session)`） | 不新增其他常驻工具；若必须新增，先合并一个旧的 |

**合并原则**：同类低频操作进 `op`；一个来源不单开工具；工具描述参数规则写在参数上（官方 tool-design）；输出有界，返回 id/路径供继续取。常驻数固定为 13，超出预算先合并。

**人员入口（非工具）**：`/sign <claimId>`、`/rule <gapId> accept|reject` 两个 DSH command（user-only、记入会话日志）。如 implementation 发现 commands 注册契约有变化，备选 actionCards（S3 §5.3）。

---

## 5. 检索层规格（v1 里程碑）

- **源**：OpenAlex（主；必须提示用户申请 key：无 key 共享 IP $0.10/天，实测约半小时用完；key 免费 $1/天；cursor 需 key）、Crossref（DOI 核验/补全）、arXiv（3s/次）、Europe PMC（生命科学/JATS）；可选 PubMed（同 API 族）；WoS/Springer/Elsevier 作为注册制 provider，无 key → `skipped` 状态，不进核心。**复用优先**：`rd_search` 的 `via` 默认 `host-scholar`——调用宿主 `domain_search(engine=scholar, sources=[...])`（dsh-free-search 已做 OpenAlex/Crossref/arXiv/S2 等聚合 + DOI/arXiv/标题去重 + RRF + `coverage` + 429 Retry-After 冷却），再归一为 `SearchHit` 并写入研究台自己的检索日志；宿主不可用时降级为 builtin 4 源薄适配器（或明说缺失）。研究台只补"原始命中数/去重删除/过滤可见/逐库 query_raw/PRISMA 计数"。
- **统一模型**：`SearchHit{source,sourceId,doi,arxivId,pmid,pmcid,title,authors[],year,venue,abstract?,type,citedBy?,isOa?,oaUrl?,isRetracted?,mergedFrom[]}`；`FetchEnvelope{status:'ok'|'empty'|'rate_limited'|'auth_required'|'blocked'|'timeout'|'error', partial, rateLimit?, cost?, budgetRemaining?, retrievedAt, queryRaw, strategyHash}`。
- **错误分类**：429 五型（日额度不重试、秒级按 Retry-After、概率性限流跳过、周配额、401 不重试）；OpenAlex `timed_out` → partial；`partial=true` 不进 PRISMA 计数；每源独立失败。
- **去重**：规范化标识（DOI/arXiv/PMID/PMCID）→ 标题规范化 + 年份 ±1 → Jaccard≥0.9 且同第一作者标"疑似"（保留双条）；合并留 `mergedFrom`。
- **过滤**：黑名单仅 `component/dataset/peer-review/journal-issue/retraction`（撤回通知剔除但记关联）；放行 article/book-chapter/other/reference-entry；撤回双查 `is_retracted || type=retraction` + Crossref update-to；主题相关性（主题词出现在标题/摘要，中文 bigram）记录命中字段与规则版本；输出"原始 N → 保留 M + 每类数量 + 样本≥3 + 规则版本"；过滤可关闭。
- **日志**：有 review slug 时写 `.desk/reviews/<slug>/search_log.json`；未在 review 流程中调用时默认写 `.desk/search_log.json`（工具参数 `slug?` 可指定，后续 `rd_review(op=log)` 归并到对应 review）。每查询一行：`{id, ts, source, endpoint, query_raw, strategy_hash, filters, page/cursor, status, partial, cost, budget_remaining, result_count, retrieved_ids}`；PRISMA 计数从日志重算。
- **引文**：前向 `cites:` + 后向 `referenced_works`；后向批量 `openalex_id:A|B|C`（≤50–100 一批保序）；前向 cursor 分页（需 key 则提示）；种子/轮次记录。
- **按刊/期刊发现**：ISSN 三态 covered/empty/failed 逐刊串行；清单三层可信度 manual>derived>builtin 不静默并集；`group_by` 分组数含义 + 未登记来源披露；期刊发现须人审；英文主题词提示。
- **引用核验**：字段级比对（标题/作者/年份/DOI），阈值与不确定性明示；永不自动补 DOI；原样返回差异。
- **不做**：不抓全文 PDF；不做 LLM 摘要/重排；不做"全刊访问"承诺；不 handsearching；不绕付费墙。
- **与宿主已有学术能力的关系**：@copylee/dsh-academic 提供 paper_search/paper_cite/eference_verify 等；v2 不重造这些检索器，d_search 保留自己的 4 源适配器是为了**统一结果模型/检索日志/可见过滤/PRISMA**；宿主 paper_search 作为可选对照/补全（如 DOI 解析），不作为唯一依赖。d_search(op=verify) 可复用宿主 eference_verify，实现时二选一并写进 README。

---

## 6. 通用信息获取规格（新功能）

**定位**：共享入口层 `rd_retrieve`（检索+取回），为"后续论文检索或其他信息获取"提供统一来源；学术检索是其中的特化层（仍走 `rd_search`），视频论点卡消费其媒体结果，台账只接受规范化后的 Source/Passage。

**分层**：
- **L0 发现层（复用宿主，不新增引擎）**：本机已装 `dsh-free-search@1.2.2`（已接管 `web_search`/`web_fetch`，提供 `platform_search(github|bilibili|youtube|...)`、`web_search`/`multi_search`/`advanced_search`、`domain_search(engine=scholar)`、`scholar_fulltext`/`scholar_citations`、`research`、`cache_search`）；研究台直接调用宿主工具，不重写搜索/抓取/代理/SSRF/正文抽取。结果保留 `engine` 与 `errors[]`；`multi_search` 的 seenIn 不当作多源验证；`research` 的 `_evidence: low` 原样显示；`platform_search(x)` 需 Grok 登录不可用。宿主没有这些工具时（干净 profile）降级为仅按 URL 取回并明说。详见 [dsh-free-search-assessment.md](dsh-free-search-assessment.md)。
- **L1 取回层（薄适配器，零依赖 JS）**：
  - GitHub REST（repo/README/issues/releases/contents；匿名 60/h，搜索 10/min，代码搜索需认证；403/限速 → 给 reset 时间 → `partial/blocked`）；
  - YouTube oEmbed + watch 页 `ytInitialPlayerResponse`（标题/作者/描述/字幕轨元数据；字幕下载通常需登录会话或 yt-dlp，可能 429 → `login-required`/`rate_limited`/`no-transcript` 分开）；
  - B 站 `x/web-interface/view`（元数据/简介/时长）+ `x/player/v2`（字幕列表，匿名通常空）；
  - X oEmbed（publish.twitter.com 单帖文本）；
  - 通用网页：`web_fetch` 或原生 HTTP（**需确认代理配置**；Node fetch 不读系统代理的旧坑）。
  - 可选：yt-dlp（本机已有；视频元数据/字幕；不打包，版本探测）；CDP（用户自启 Edge `--remote-debugging-port=9222 --user-data-dir=...\_edge_profile`，用户自登录并选标签；只读可见文本；默认拒绝、遇验证码/登录墙停；每 host 用户显式允许，不再用旧学术白名单全站放行）。
- **L2 规范化**：统一 `RetrievedItem/RetrievedContent`（草案见 [universal-retrieval.md](universal-retrieval.md) §4）：`platform,kind,url,canonicalUrl,title,author,publishedAt,fetchedAt,via{method,provider,endpoint,engine,session},content{kind,text,segments,images,structured,truncated,chars},locator{url,selector,charRange,tStart,tEnd},raw,rights,provenanceGrade,verification{level:'unverified'|'human-confirmed'},capability{status:'ok'|'partial'|'login-required'|'blocked'|'unsupported'|'no-transcript'|'empty',missing[],notes}`。
- **L3 入账**：不直接写 kb；用户/上层确认后经 `rd_source_add`/`rd_passage_add`。**`RetrievedItem` 不做"人确认"标记**（它不落 kb、无人工入口）；只有入账后的 `Passage`/`Claim` 经人签才生效（与"只有人能签"同一纪律）。`RetrievedItem` 的成功只表示"解析成功"，不表示"事实正确"。

**平台诚实矩阵**（详见 `universal-retrieval.md`）：
- 匿名可读且较稳：GitHub REST 元数据/README；YouTube oEmbed + watch 页内嵌；B 站 view；X 单帖 oEmbed；通用网页（需代理）。
- 需用户会话（CDP，用户自启+登录+选标签）：X 搜索/时间线；抖音；TikTok；YouTube 字幕；B 站登录接口/搜索签名；CNKI 等已登录页面。
- 需授权/受限：TikTok Research API（官方原文限美/欧/加/巴西合格研究者/机构）；TikTok Display API（仅授权用户自己的数据）；X API（付费 credits，无免费层描述）；抖音开放平台（条款正文未取到，仅存在性）；YouTube Data API（需 Google 项目/key，默认 10,000 units/天，search.list 100 次/天）。
- 做不到/不承诺：绕验证码/登录墙/付费墙、伪造指纹/请求、"像人一样"规避检测；图片 OCR（本机无 tesseract/OCR/视觉模型；宿主 VLM 未验证）→ `unsupported`（`missing:['ocr']`），不编造图像内容；不批量 >1 URL（一次一个，用户明确要求才多 URL 串行）。

**降级链（每级失败记录原因，不无限重试）**：GitHub: REST → raw → 页面；YouTube: oEmbed → watch 页内嵌 → yt-dlp 元数据 → 用户 CDP/API key；B 站: view → player/v2 → yt-dlp → 用户 CDP；X: oEmbed → syndication（best-effort，标非文档化）→ 用户 CDP → 官方 API；抖音/TikTok: 用户 CDP → 用户粘贴导入；通用网页: web_fetch → 原生 HTTP → 用户 CDP → 用户导入；图片: 元数据 → 用户提供描述；视频字幕: 平台字幕 → 自动字幕 → yt-dlp → 用户 CDP/用户提供（ASR 仅在用户显式开启后可选）。

**合规**：README/技能文本固定写"不做什么"；平台 ToS 原文引用（YouTube 禁 automated means/scraping、X 禁 crawling/scraping、TikTok 禁 automated scripts、GitHub 研究用途需开放获取发表等）；仅读用户有权看到的内容；不读 cookie/密码/表单值；审计日志只记元信息（URL/时间/方法/状态）；端口用完关；不内置"穿墙"类第三方服务；用户要用付费引擎/MCP 可自行在 dsh-free-search 配置，插件不内嵌 key。
**数据留存**：`.desk/retrieval/` 是**可删**缓存；默认只保留 `RetrievedItem` 摘要（不含 `raw` 全文），`raw` 文本不落盘或设 7 天 TTL 自动清理；如用户启用 YouTube Data API 数据，遵守其"API 数据最多存 30 天"的政策（S5-S2）；文档写明清理方式。

---

## 7. 视频学习规格（v3）

- **输入**：URL（YouTube/B 站/抖音/TikTok/X/Vimeo/yt-dlp 支持的站点）→ `rd_video(op=probe)` 返回元数据/章节/字幕可用性/平台状态；`op=pack` 产出论点卡素材。
- **字幕/转录优先级**：平台字幕（区分 manual/auto；检查 `coverage=max(tEnd)/duration`，<0.6 标 `captionPartial`；状态区分 ok/bot/429/login-required/noCaptions/no-transcript）→ **ASR 仅在用户显式开启后作为可选层**：宿主 `speechToText`（按 30–60s 短段调用并回填 tStart/tEnd；契约无时间戳；需探测 provider 与限制）→ 用户 HTTP 端点（base_url+model，可选；BM168M 待用户配置）→ 明确无转录（`transcript.available=false` + reason）。**v0–v2 默认关闭 ASR**（配置项 `asr: off|host|endpoint`，默认 `off`；provider 清单/限制验证后再在 v3 打开默认 `host` 的建议）。不内置模型、不默认云、不读 cookie。
- **分段**：平台章节优先 → 字幕语义转折 → 场景切换（ffmpeg `select=gt(scene,0.15..0.20)`，`minGap=8s`，信号写文件不截断 stderr）；无字幕时用场景/覆盖采样；每段标注 `segmentBy` 与 `segmentConfidence`。
- **关键帧/论据帧**：候选时刻（章节/转折/场景/覆盖）→ 抽帧 → 门禁 1 整帧 std<8 或近纯白 → 门禁 2 中心区域 std（防黑屏幻灯片）→ t<2s 默认不收 → 可选门禁 3 VLM/OCR 产出 `proves`（`provesBy:vlm|ocr|human`）；无 `proves` 不进 supports，仅作 `rawFrames`；skipped 留 `skipReason`。
- **论点卡**：`claim`（可证伪一句话）+ `supports`（timestamp passage + frameRefs）+ `steps` + `prerequisites` + flags 枚举 + 计数（不造总分）；`evidenceKind='video-demonstration'`；`supports` 必须带 `timestamp` 定位符与帧引用；不编时间戳、不拿演示当实测、不凭标题猜内容。
- **体积/环境**：预估下载量超阈值（例如 150MB）降级仅字幕/元数据；临时文件即用即删；`download_sections` 跨平台不可靠不当依赖；ffmpeg 检测顺序 `RD_FFMPEG → PATH → imageio_ffmpeg`；yt-dlp 需显式 `js_runtimes={"node":{"path":...}}`（两处都传）；字幕/下载走 Python 子进程（系统代理可达），Node 层不走代理。
- **旧引擎缺陷在 v2 必须修复**：stderr[-2000:] 截断、整帧 std 放行黑屏幻灯片、字幕覆盖率不标记、`download_sections` B 站无效、js_runtimes 未传给 probe。

---

## 8. 写作/评估规格（v3 或 v4）

- `rd_writing(op=dissect)`：输入 5–10 篇范文（PDF 优先 TOC，字号兜底；纯文本降级），产出结构规格（每节功能、节奏目标、缺口模板、变化度）；不足 5 篇/解析失败要明说。
- `rd_writing(op=prepare)`：证据不足（<5 篇已读或 0 篇作为证据）拒绝起草；组装任务（节、配证据、硬约束）。
- `rd_writing(op=review)`：节奏回测 + 罗列/软缺口 lint；输出偏离清单（带依据/证据），不打分；允许人否决；中英分支。
- `rd_writing(op=check)`：单段/整稿 lint（合并旧 `rd_check_paragraph`/`rd_check_manuscript`）；中英分支；输出偏离清单。
- **评估夹具（测试资产，非功能）**：20+ 篇真实带 TOC 论文留出集（Top 标题命中 ≥90%、页号误差 0、反例 0 误入）；功能分类人工标注 100–200 节（κ/α≥0.7、acc≥0.75 才进规格，否则降为建议）；lint 中文/英文真实段落 + 已知好/坏对照组，反向样本误伤 ≤5%、真罗列 recall ≥0.7。
- **引用格式/LaTeX 编译**：v2 后里程碑，不混入最小闭环。
- Zotero：本地 API 只读优先（23119 未运行/403 明说）；DB 副本降级（node:sqlite 或宿主 sqlite reader；读不到明说）；itemAnnotations → Passage（pageIndex+1；pageLabel 不可靠）；不写 Zotero；`citationKey` 原生字段。

---

## 9. 精简规则（lean-policy 摘要）

- 依赖：运行时零 npm 依赖；宿主包只作 optional peer；外部二进制不打包、能力探测+降级；不引入大体量原生依赖/构建脚本。
- 工具：每个可见工具必须在每请求付 schema 成本；**常驻 = 13 个（§4 终稿）**；工具 schema 字符预算 ≤10,000（待实现后按 `Tool.listTools` 实测校准，v1 的 35 个为 29,249）；每新增工具需通过"删除测试"；同类操作合并 op；来源不单开工具；工具描述/参数规则一次说清；输出有界。
- 代码：contracts/core 纯函数、无宿主依赖；适配器只做 build/parse/classify/ratelimit；共享 HTTP/重试/单飞/缓存/scrub；一个事实只说一次；删除死代码（旧 figure.py 类不接线代码不移植）。
- 技能：只有 `skills/*.md` 一份源；嵌入生成 + drift 测试；frontmatter 合法（kebab-case；布尔小写）。
- 文档：README 功能/安装/依赖/限制/隐私/许可；工具表、能力表、测试计数生成；不写会过期的数字；旧文档归档。
- 测试：`node --test` 零依赖离线测试 + 活契约探针（显式开启）+ 真实数据留出集 + 打包检查（files/无密钥/无大目录/无 `.desk`/`kb` 残留）+ 干净 profile 安装冒烟。
- 反模式清单：多包 monorepo；35 工具全量常驻；技能双版本；动态注册工具做按需；把 200 当内容；静默过滤；不暴露人签入口；硬编码机器路径/密钥；把外部二进制塞进包；用测试样本调参后当验收。

---

## 10. 风险、边界与未决问题

1. **v2 代码目录**：建议新目录 `research-desk/`（本计划采纳）；若用户想直接在本目录根重建，需说明；旧 `packages/` 等在清理步骤中删除（git 历史可找回）。
2. **旧插件从 desktop profile 移除**：清理旧代码前必须经 `plugin_manager` 移除/禁用 `@research-desk/bundle`；之后直到 v2 安装前该 profile 无研究台工具。
   - `_edge_profile/`（578.7 MB，含登录态）在清理时删除，不随仓库分发；`research/` 是否入 git：**待用户拍板**（默认入 git：调研资产，不含密钥/大文件/登录态）。
   - Obsidian 两个旧工具（`rd_obsidian_read/write`）：v2 删除（不在 §4 工具面），如需保留则在 v4 作为 `rd_library(op=obsidian)` 后置。
3. **版本兼容**：v2 只声明 `^0.3.0-rc.2`；如未来 DSH 升级需读官方升级文档（安装版 dsh-doc `references/upgrading.md` 或上游仓库 `docs/` 下对应文件）并更新。
4. **`ToolResultNode` 结构化 output 路径未验证**：v0 实现工具后第一件事是进入真实会话/查源码确认，再改 toolview 读结构；在此之前 toolview 可继续解析文本但保留回退。
5. **宿主 `speechToText` 限制/时间戳**：v3 前需验证 provider 清单、maxAudioBytes/maxDurationSeconds；若无法按段调用，则 ASR 降级为"用户端点/明确无转录"，不把整段文本落 timestamp。
6. **CDP 用户会话**：需用户配合启动 Edge（独立 `--user-data-dir`）并登录目标站；当前 9222 未监听、9333 是旧测试遗留（不应当作入口）；v2 首版可先支持"public"层（GitHub/YouTube/B站/X oEmbed），user-session 作为第二里程碑由用户验证。
7. **平台 ToS 与合规**：不绕验证码/登录墙/付费墙、不伪造、不批量；用户授权 CDP 读自己可见页面的法律解释不构成法律意见，README 写清边界。
8. **网络/代理**：本机 dsh-free-search 的 `searchProxy=socks5://127.0.0.1:7897`、`fetchUsesSearchProxy=false`、`fetchProxy` 空 → `web_search` 走代理、`web_fetch` 直连（其 fetch 链只支持 http/https 代理，不支持 socks）；v2 走宿主 `web_fetch` 前必须覆盖"直连失败/代理未配"的降级路径（返回 `blocked`/`timeout` 而非崩溃），或由用户配 http fetchProxy。
9. **OpenAlex 额度**：无 key 约半小时用完；必须在 `rd_search` 结果/能力探测/文档里提示用户申请免费 key；不能假设免费 keyless 长期可用。
10. **图片/视频"全部信息"**：本机无 OCR/VLM；能拿的是元数据+文本+字幕+帧（有质量门禁）；"读取图片全部信息"当前做不到，必须标 `unsupported`/`missing:['ocr']`，后续可接宿主多模态或用户端点。
11. **X/抖音/TikTok 未实测登录态**：v2 只承诺匿名层 + 用户 CDP 可选；不承诺全覆盖。
12. **未跑 v2 代码**：本蓝图不含实现；v0 启动后先跑通干净安装与最小闭环，再逐版本按 §5–§8 验收。
13. **BM168M 未配置未测**：用户端点（`base_url+model`）留可选接口，不做默认；需用户提供端点后再验证。`YouTube cookies/CDP 路径未验证`：`rd_video` 在 v3 用用户 CDP 读字幕或用户提供字幕文件，不读 cookie。`并发写台账未验证`（旧坑 13）：v2 v0 只保证单写者；多进程并发写不承诺，README 明示。
14. **UI 渲染未验证**：toolview 在活浏览器的实际显示、locale/icon 显示未验证；v0 工具实现后在真实会话验证。
15. **deferLoading / 真实 token**：schema 字符量 ≠ token；`deferLoading` 未在活模型验证。
16. **GROBID/Docling/MinerU/Marker**：未装未运行，仅文档 L2；v2 默认 PyMuPDF TOC + 字号（用户机器已有）。
17. **Zotero 本地 API**：本机 Zotero 未运行（23119 拒绝），未实测；路线为本地 API 优先、DB 副本降级。
18. **B 站搜索 412**：仅观测到带 Referer 时 200、风控时 412，未重复验证；按 `rate_limited`/`blocked` 处理。
19. **"测试全绿 ≠ 结论正确"**：沿用 `docs/VERIFICATION.md` 三防线（留出集/反向样本/独立真值），每条判断规则入 v2 评估夹具；不得用测试样本调参后当验收。

---

## 11. 批准本蓝图后的下一步

1. 用户确认本蓝图（可改：工具合并粒度、是否保留 `rd_video`/`rd_writing` 作为独立工具、v2 目录名 `research-desk/`、优先级顺序）。
2. 进入 v2 实施：先做 v0 最小闭环（单 bundle 可安装 + 台账四写 + `rd_status` + `rd_library_find` + toolview + `/sign`/`/rule` + 离线测试 + 打包/干净安装冒烟），再按 §12 里程碑推进；每一步更新 docs 单一真相源并保留本蓝图作为设计依据。

---

## 12. 里程碑基线（以 SYNTHESIS §5 为准，摘要）

| 版本 | 闭环（每个版本都可独立使用） | 依赖 | 验收要点 |
|---|---|---|---|
| **v0 最小闭环** | 单 bundle 可安装（顶层 engines / 单 patch / 0 deps）；4 台账写工具 + `rd_status` + `rd_library_find`；`/sign` `/rule` 人签入口；lint 中英分支基线；toolview（读结构化 output 或回退文本）；离线测试 + 干净安装冒烟 + 打包检查 | 无外网、无 Python | 干净 profile 安装激活；13 个工具 schema 字符量实测并记录；`events.jsonl` 写入正确；无人签时 `verified` 不可产生 |
| **v1 检索与流程** | 4 源检索（OpenAlex key 引导）+ 过滤可见 + 去重 mergedFrom + 检索日志 + `rd_review(op=init/log/screen/extract/status/figure)` + `rd_snowball` + `rd_search(op=verify/journal/journal_derive/fulltext)`；统一 SearchHit/FetchEnvelope | 网络；OpenAlex key 推荐 | 真实查询一次"原始→保留→样本"；429 五型分类；partial 不入 PRISMA；过滤可见 |
| **v2 通用获取** | `rd_retrieve`：宿主发现层复用 + GitHub/YouTube/B 站/X oEmbed 取回适配器 + 能力报告 + `RetrievedItem` 中间层；可选 yt-dlp；CDP 用户会话（用户配合验证） | 宿主 dsh-free-search；可选 yt-dlp/Edge | 匿名层 4 平台真实探针；状态码统一；`login_required/blocked/unsupported` 诚实显示；不泄漏任何凭据 |
| **v3 视频与范文写作** | `rd_video(op=probe|pack)`（平台字幕/元数据 + 帧门禁 + proves + flags；ASR 默认关、可选宿主/端点）+ `rd_writing(op=dissect|prepare|review|check)` + 评估夹具；zotero 读入（v4） | Python（PyMuPDF 可选）、ffmpeg/yt-dlp 可选 | 真实视频：coverage/captionPartial/skipped/proves 均可见；PDF TOC 夹具 ≥90%/页号 0/反例 0；lint 反向样本 ≤5% |
| **v4 扩展与分发** | Zotero 本地 API（`rd_library(op=zotero)`）、按需高级能力（如需要才注册）；文档/技能单一真相源；CI 门禁；打包与干净安装；marketplace 元数据 | 按需 | 技能 drift 测试通过；文档数字由代码/测试生成；发布包无密钥/无大文件/无 `.desk` `kb` 残留 |
