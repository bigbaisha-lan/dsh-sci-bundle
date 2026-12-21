# Research Desk 自我审视与下一阶段调研规划

> 日期：2026-12-21（Asia/Shanghai）
> 执行者：技术调研与插件开发规划负责人（lead）
> 依据：本工作区 `research-desk/` 源码与测试、`research/` 既有调研（2026-12-15）、`docs/RESTART-BRIEF.md`、当前运行中的 DSH 0.3.0-rc.4、2026-12-21 的 GitHub API 和 OpenAlex 实测。
> 说明：本轮**只做调研、复盘与规划，未修改插件代码**。文末 A–G 是完整交付。
> 后续更新（2026-12-21，M0 收口后）：新增 `scripts/check-schema-budget.mjs` 与 `test/host-contract.test.mjs`；测试 29 → **33 通过**，包 41 文件/312.9 KiB → **43 文件/323.6 KiB**；干净 profile 安装冒烟完成；状态文档已纠偏。实际结果见 [M0-VERIFICATION-2026-12-21.md](M0-VERIFICATION-2026-12-21.md)；本文件正文保留为 M0 前基线。
> 后续更新（2026-12-21，M1.1 后）：Zotero DB 副本只读降级已实现（`src/adapters/zotero-db.js`）；测试 **36 通过**，包 **45 文件/342.2 KiB**；rc.4 只读工具回归完成（实时 13 工具/9,944 字符）。见 [ITERATION-3-2026-12-21.md](ITERATION-3-2026-12-21.md)。
> 后续更新（2026-12-21，M1.2–M1.4 后）：搜索重试、GitHub token 接入、台账写锁已实现；测试 **45 通过**，包 **48 文件/358.0 KiB**；schema 仍 13 工具/9,944 字符。见 [ITERATION-4-2026-12-21.md](ITERATION-4-2026-12-21.md)。
> 后续更新（2026-12-21，M1.5 后）：`rd_search(op=verify)` 字段级核验增强（verified/mismatch/partial/unknown/not-given + verdict，0.7 标题相似度门槛，DOI-only 修复）；测试 **52 通过**，包 **49 文件/372.6 KiB**；schema 仍 13 工具/9,944 字符。见 [ITERATION-5-2026-12-21.md](ITERATION-5-2026-12-21.md)。
> 后续更新（2026-12-21，用户回复后）：Zotero 已启动，本地 API 实测并与 DB 副本逐字段一致（修复 qmode/日期/标签顺序）；ASR 未获批准，仅产出 [ADR-2026-12-21-ASR-OPTIONS.md](ADR-2026-12-21-ASR-OPTIONS.md)；M2 评测集已获批准；版本随 DSH 更新而更新（保持 2.0.0）。测试 **53 通过**，包 **49 文件/377.6 KiB**。见 [ITERATION-6-2026-12-21.md](ITERATION-6-2026-12-21.md)。
> 后续更新（2026-12-21，M2 评测集 v0.1）：已收集 6 篇范文 + 24 篇留出 PDF、171 条待人工复核的章节草稿标注、36 条中英 lint 对照；评测驱动 lint/PDF 分类修复 2 处；测试 **58 通过**，包 **50 文件/380.7 KiB**；仍保持 2.0.0（随 DSH 更新）。见 [M2-EVAL-ITERATION-1-2026-12-21.md](M2-EVAL-ITERATION-1-2026-12-21.md) 与 [research/eval/README.md](eval/README.md)。
> 后续更新（2026-12-21，用户第 2 轮回复后）：Zotero 批注接入（API/DB 副本同构，live 1 条 highlight）；ASR 目标优先复评（未实现）；M3 GitHub 仓库发布准备（根 README/CI/CHANGELOG/清单）；真实 loopback 429/503 重试验证通过；详见 [VERIFICATION-ROUND2-2026-12-21.md](VERIFICATION-ROUND2-2026-12-21.md)、[ADR-2026-12-21-ASR-GOAL-FIRST.md](ADR-2026-12-21-ASR-GOAL-FIRST.md)、[GITHUB-RELEASE-CHECKLIST.md](GITHUB-RELEASE-CHECKLIST.md)；测试 **58 通过**，包 **50 文件/388.3 KiB**。
> 后续更新（2026-12-21，第 3 轮）：已推送到 `bigbaisha-lan/dsh-sci-bundle`（`origin/master`）；GitHub API 确认当前 **Public**；首轮 CI 失败因 Windows autocrlf 使技能文件 CRLF 与 `skills.gen.js`不一致，已归一化 CRLF→LF + `.gitattributes` + Actions v5 + 回归步骤修复。
> 后续更新（2026-12-21，第 4 轮）：实现可选宿主本地 ASR 回退（`asr=host`，默认 off；无字幕且 provider ready 时按 45s 真实音频块转写，段级时间、机器转写标记；不接云、不自动下载模型；`asr=endpoint` 未实现）；测试 **62 通过**，包 **52 文件/408.6 KiB**，schema **13 工具/9,947 字符**；查明运行中的 429 为 DSH 宿主对 workbuddy/deepseek-v4.1-flash 的模型请求自动重试（model_busy/14003），非插件问题。详见 [ASR-HOST-FALLBACK-IMPLEMENTATION-2026-12-21.md](ASR-HOST-FALLBACK-IMPLEMENTATION-2026-12-21.md) 与 [INCIDENT-2026-12-21-MODEL-429.md](INCIDENT-2026-12-21-MODEL-429.md)。

**一句话结论**：v2.0 的功能目标已基本实现（13 工具、29 项离线测试、真实 API/视频/PDF/人签命令均有验证），但离"可放心分发"还差四类工作：**验收收口（toolview 视觉、干净 profile 冒烟、文档纠偏）→ 稳健性（Zotero DB 降级、重试、锁）→ 质量评测（5–10 篇范文 + 20+ 留出集、标注与指标）→ 分发（CI、版本、市场元数据）**。调研再次确认：本项目的差异化护城河是**证据台账 + 人签/人裁 + 可复现检索 + 论证体检**，不是"又一个论文搜索器"或"又一个 RAG 问答"。

---

## A. 任务目标定义

### A.1 核心问题与目标用户

- **核心问题**：AI 辅助学术写作有四个真实失败（来自 [docs/RESTART-BRIEF.md](C:/Users/Administrator/Desktop/插件开发/docs/RESTART-BRIEF.md)）：
  1. 综述写成"张三研究了 A、李四研究了 B"的**作者罗列**；
  2. 缺口是"尚需深入研究"这类**软话**；
  3. 每条论断**找不到出处**，或出处指向一段并不存在的文字；
  4. 文献检索只有"我查过了"的口头声明，**没有可复现的检索/筛查过程**。
- **一句话目标**：把 AI 辅助写作从"会写字"变成**可审计的论证**——每条主张挂到具体段落/时间戳，每个缺口用三段式论证，只有人能签字，检索与筛查过程可复现。
- **目标用户**：个人科研写作者（研究生、青年学者、独立研究者）及其 AI 助手；典型场景是 DSH Desktop + Zotero/Obsidian 的本地工作流；不希望把论文/笔记/密钥上传到第三方服务。
- **使用场景**：
  1. 写文献综述/开题报告/论文引言：检索 → 入账 → 人签主张 → 写缺口 → 人裁缺口 → 按状态决定能否开写；
  2. 看视频学习：probe → 字幕/帧 → 论点卡（只有带 `proves` 的帧进 supports）；
  3. 解剖范文：5–10 篇 PDF → 结构规格 → 组装起草任务 → 回测/体检；
  4. 从公开网页/平台取回材料：发现用宿主工具，取回用适配器/CDP（可选）；
  5. 本地 Zotero 文库只读查询，入账由 `rd_source_add` 完成。

### A.2 功能范围（已实现 v2.0 的表面）

- **包形态**：单 bundle `research-desk-bundle@2.0.0`，`engines.dsh ^0.3.0-rc.2`，零运行时 npm 依赖，入口 `src/host/index.js`，客户端 `src/client/index.js`，4 个 bundled skills，locale/icon，1 个 `rd_status` toolview。
- **13 个常驻工具**：
  `rd_source_add`、`rd_passage_add`、`rd_claim_add`、`rd_gap_add`、`rd_status`、`rd_library_find`、`rd_capability`、`rd_search`、`rd_snowball`、`rd_review`、`rd_retrieve`、`rd_video`、`rd_writing`。
- **2 个人工命令**：`/sign <claimId> [verified|disputed|unsupported] [note]`、`/rule <gapId> accept|reject [note]`。命令只通过 Host `commands` 注册，模型不能产生 `human` 权威。
- **数据**：`kb/` 下按记录拆分的 JSON + `events.jsonl`（append-only 签批事件）；`.desk/` 下检索日志与 PRISMA 记录；所有材料默认可删、无遥测。
- **流程**：检索 → 统一结果模型 → 去重 → 可见过滤（`rd-filter-1`）→ 日志 → PRISMA 计数/流程图；工具检索发现委托宿主工具（`platform_search`/`web_search`/等）；通用取回公共层 + 可选 CDP；视频 probe/pack；写作 dissect/prepare/review/check。

### A.3 非目标（明确不做）

- 不做论文代写器（`rd_writing` 只做规格、任务组装、体检，不替人写正文）；
- 不做爬虫/不绕过验证码、登录墙、付费墙；不读 cookie/密码/表单值；不伪造指纹；
- 不内置/默认 ASR、本地 OCR、VLM；没有就 `unsupported`；
- 不写 Zotero；Zotero 只读；不支持的多进程并发写；
- 不内置向量库/全文检索引擎作为事实源（BM25 + 中文 bigram 足够当前规模）；
- 不承诺平台全覆盖（X 搜索、抖音、TikTok、B 站登录态、YouTube 字幕等都有已知限制）。

### A.4 当前已有代码/架构/依赖/限制（2026-12-21 复核）

- 仓库：`research-desk/`（41 文件 / 312.9 KiB），`package.json` 版本 2.0.0，顶层 `engines.dsh: ^0.3.0-rc.2`，`dsh.bundle.patch` 一行 insert（id `research-desk`），`dsh.client` 声明 `platform: web`、`immediately: true`。
- 模块：
  - `src/contracts/index.js`：四实体（source/passage/claim/gap）契约、不变量、状态机、events；
  - `src/core/ledger.js`：读写 `kb/`、原子写、索引、sign/rule；
  - `src/core/lint.js`：中英论证 lint；
  - `src/flows/{search-flow,review-flow}.js`：去重/过滤/PRISMA；
  - `src/adapters/{http,search,capabilities,retrieve,media,pdf,zotero,cdp}.js`：外部适配器（薄）；
  - `src/host/{index,search-tools,retrieve-tools,media-writing-tools,tool-kit,skills.gen}.js`：工具/命令注册与渲染；
  - `src/client/index.js`：`rd_status` toolview；
  - `skills/*/SKILL.md`：4 个技能的唯一源，`scripts/build-skills.mjs` 生成 `skills.gen.js`；
  - `scripts/check-{skills,package}.mjs`、`test/*.test.mjs`。
- 依赖：零运行时 npm 依赖；可选 peer `@deepseek-ai/schemastery`；外部能力 Python/PyMuPDF、yt-dlp、ffmpeg（本机通过 `imageio_ffmpeg`）、宿主 `web_fetch`/`platform_search`/`speechToText`（未接线）；CDP 可选。
- 当前运行环境（2026-12-21 实测）：
  - DSH 版本从 2026-12-15 的 **0.3.0-rc.2 升到 0.3.0-rc.4**；`rd_status`、`rd_capability` 在本会话调用成功，说明工具加载仍正常（DSH 官方 README 自述 developer preview，会有破坏性变更——需持续复测）。
  - `rd_capability` 输出：`ffmpeg ok (imageio_ffmpeg)`、`yt-dlp ok`、`python ok`、`pymupdf ok`；`ocr unsupported`、`vlm unsupported`、`asrHost unsupported（宿主有 2 个 provider，但 Transcript 无时间戳，本构建未接线）`、`cdp unsupported（未配置允许 host）`、`zotero unsupported（Zotero 未运行或本地 API 关闭）`。
  - 宿主发现工具（本会话可见）：`platform_search`、`domain_search`、`multi_search`、`advanced_search`、`paper_search`、`scholar_fulltext`、`scholar_citations`、`research`、`cache_search`。
  - OpenAlex 免费 key 已配置于 `_keys.local.env`（**只引用变量名，不输出值**）；2026-12-21 实测 `/rate-limit` 200，`daily_budget_usd=1`、`daily_used_usd=0`，`works?search=...` 200。
  - 当前网络：本机直连可访问 GitHub API/OpenAlex（2026-12-21）；本机 Clash 端口 7897 本次未监听（插件中涉及代理的说明不能假设 7897 常开）。
  - 台账 `kb/` 仍保留 2026-12-15 最小闭环的 1 来源/2 段落/1 已签主张/1 已裁（rejected）缺口；`rd_status` 显示可开写。
- 已通过验证（2026-12-21 复跑）：`node --test test/*.test.mjs` → **29 通过 / 0 失败**；`check-skills` → 4 技能同步；`check-package` → 41 文件 / 312.9 KiB；13 工具紧凑 schema **9,944 字符**（≤10,000）。
- 2026-12-15 的真实验证（详见 [IMPLEMENTATION-STATUS.md](C:/Users/Administrator/Desktop/插件开发/research/IMPLEMENTATION-STATUS.md)）：
  - `/sign`、`/rule` 已在真实会话由用户触发成功：`clm_01m9wh7y70_rakvz2 → verified`、`gap_01m9wh802g_dhkbs9 → rejected`；`kb/events.jsonl` 记录 `sign`/`rule` 的 `by=human`。
  - `rd_search` 在配置 OpenAlex key 前曾因 429 返回 `partial`；申请到 key 后 `rd_search` 返回 `ok`（2 条记录，无失败）。
  - `rd_retrieve`：YouTube watch 页、B 站 view、X 单帖 oEmbed、宿主 `web_fetch` 取 example.com 正常；GitHub 匿名配额用尽时返回 `auth_required`（诚实、不崩）。
  - CDP：headless Edge（`--remote-debugging-port=9223`，临时 profile）+ `cdpAllowHosts:['example.com']`，读到 example.com 的可见文本（113 字符，当时是 Cloudflare 验证页）；非允许 host `blocked`；无端口 `unsupported`。测试后进程/profile 已清理、端口已释放。
  - 视频：YouTube `dQw4w9WgXcQ` 的 `rd_video(probe)` 得到 61 段字幕、coverage 0.992、时长 213s；`pack` 给了 `frameTimes:[30,90]`，2 帧通过门禁，只有带 `proves` 的 30s 帧进入 supports。
  - 写作：`rd_writing(dissect)` 对 3 篇真实 PDF（1706.03762、1810.04805、2005.14165）成功，56 节、页号均>0（<5 篇，按规则提示只作参考）；修复了 Windows Python 输出 GBK 的 `UnicodeEncodeError`（强制 UTF-8）。
  - toolview：`tool.call.toolview` 槽位中 `rd_status` occupant active（live client 查询）；会话日志里 `rd_status` tool/result 带 `meta.rd_status` 结构化对象；`dsh-client-ui-tool` 的 `ToolCallTree.tsx` 按工具名 keyed dispatch；`dsh-client-ui-chat` 的 `conversation-nodes/tool.ts` 将 `meta` 写入 ToolResultNode。**真实页面上尚未确认"展开工作详情后是卡片"**（此前截图看到的是助手回复文本，且 Desktop 默认 `Work details=标准` 会把整轮工具过程折进"已完成，用时 X 秒"组）。
  - 安装：desktop profile 里是 link 安装（`research-desk-bundle: link:.../research-desk`）；**干净 profile 的安装冒烟尚未做**。

### A.5 成功标准与验收指标（含当前状态）

| # | 蓝图成功标准（v2-blueprint.md §1） | 当前证据 | 状态 |
|---|---|---|---|
| 1 | 单 bundle，在 DSH 0.3.0-rc.2 干净 profile 可安装激活；UI 显示 locale/icon/toolview，工具可见 | desktop profile 已安装；当前 rc.4 下 13 工具可调用；**干净 profile、toolview 视觉未做** | 部分通过 |
| 2 | 零运行时 npm 依赖；外部能力缺失时插件仍加载，能力探测明示缺项 | `check-package` 通过；`rd_capability` 实测给出 unsupported 列表 | 通过 |
| 3 | 常驻工具=13；schema ≤10,000 字符 | 13 工具；9,944 字符（2026-12-21 复测） | 通过 |
| 4 | v0 离线闭环；v1 真实 API；v2 真实平台探针+诚实状态；v3 真实数据留出集 | 29 测试；OpenAlex key + rd_search ok；平台探针与 CDP headless 通过；3 篇 PDF、1 个视频（不足 5–10 篇/20+ 留出集） | v0–v2 通过；v3 部分 |
| 5 | 无文档/代码/测试漂移：工具表、能力表、技能正文、测试计数由代码生成或测试校验 | 技能/包检查通过；`IMPLEMENTATION-STATUS.md` 有已过期的"sign 未 live 触发 / OpenAlex 未配置 / CDP 未实现"表述 | 部分通过，需纠偏 |
| 6 | 合规红线写进 README/技能：不绕墙、不伪造、不读 cookie、不批量爬取 | 文档与测试均有；包检查无 secret；CDP 白名单/只读实现 | 通过 |

### A.6 约束条件

- **平台约束**：DSH 0.3.0-rc.x 仍在 preview，API 可能变（README 自述破坏性变更）；Windows Desktop + profile 的 HMR/重载行为要按实机为准。
- **外部能力**：本机无系统 ffmpeg、无 deno；有 yt-dlp（Python 3.14）与 `imageio_ffmpeg`；Zotero 未运行；CDP 默认关闭；宿主有 2 个 speechToText provider 但 Transcript 无时间戳。
- **网络/额度**：OpenAlex 免费 key $1/天（约 1000 次 search），无 key $0.10/天；GitHub 匿名 60 req/h、搜索 10 req/min；其他索引有各自配额；Node fetch 不走系统代理。
- **数据/合规**：不下载大音视频入仓库；不转发 Zotero 端口；不读凭据值；密钥不进 Config/日志/返回值；平台 ToS 红线。
- **工程**：单写者（无跨进程锁）；零运行时依赖；技能单一源；schema 预算 ≤10,000；本机 Windows 编码/路径坑。

---

## B. GitHub 竞品与开源方案对比

**检索方法与限制（如实说明）**：2026-12-21 使用 GitHub REST API（匿名）按 "literature review LLM agent"、"zotero mcp"、"arxiv mcp server"、"paper search mcp"、"argument mapping evidence"、"autonomous research agent scientific literature" 检索；**匿名 Search API 10 req/min，部分查询返回 403**，因此不是穷尽检索；Star/最近 push 为抓取时点值（会变），不代表质量。仓库元数据来自 `/search/repositories` 与 `/repos/{owner}/{repo}`；README 来自 `raw.githubusercontent.com`。此外，本机 profile 已装的两个 DSH 相邻插件（`@copylee/dsh-academic 0.5.4`、`dsh-free-search 1.3.7`）单独列出，因为它们是**直接相邻层**，但不是普通 GitHub 竞品。

### B.1 对比表

| 项目 | License / Stars / 最近 push | 核心功能与对本任务的覆盖 | 架构、技术栈、可复用模块 | 优点 | 缺陷、维护/合规风险 | 借鉴与不可直接复用的原因 |
|---|---|---|---|---|---|---|
| **research-desk-bundle（本插件基线）** | MIT / 不适用 / 2026-12-15 | 证据台账 + 人签/人裁 + 检索/PRISMA + 通用取回 + 视频论点卡 + 写作体检；13 工具 | DSH bundle、纯 ESM、零运行时依赖；`kb/` JSON、`.desk/` 日志 | 审计链、人签强制、诚实降级、宿主复用 | 仍有验收缺口（见 A.5）；不是通用 RAG | 不以功能多取胜，以"证据链闭合"取胜 |
| [copylee711/dsh-academic](https://github.com/copylee711/dsh-academic)（本机 0.5.4） | MIT / 19★ / 2026-12-05 | DSH 学术插件：Zotero 文库、多源论文检索（arXiv/OpenAlex/Crossref/PubMed/CNKI/Google Scholar）、全文/引文/核验、内置学术技能；**直接相邻/部分重叠** | 单 bundle、零运行时 deps、3.7 MB、16 工具、skills；本机可读源码 | 检索源广、技能完整、已在本机可用 | 工具多付 schema 成本；嵌套 `engines` 曾不被内核读取；与我们的 paper_search 等宿主工具重叠 | **复用其宿主检索工具**（通过 `rd_retrieve(mode=discovery/search)`），不复制其代码；我们补"台账/PRISMA/人签"而非再写搜索 |
| [DDDMUC/dsh-free-search](https://github.com/DDDMUC/dsh-free-search)（本机 1.3.7） | LicenseRef-MITNC-1.0（MIT + NO CLAUDE 排除）/ 2,334★ / 2026-12-20 | DSH 免费网络搜索：36+ 引擎、自动路由/回退、web_search/web_fetch、设置 UI、MCP；**宿主发现/取回层** | 单 bundle、10 个自有工具 + 接管 web 工具、失败分类/冷却、多 key、patch 配置 | 成熟、活跃、多引擎、失败分类值得学 | 许可含对特定方（Excluded Party）的限制；配置复杂；不宜复制代码；我们只调用宿主工具 | 借鉴"失败分类/冷却/回退"思想；**不复制代码、不硬依赖**，保持 `mode=discovery` 自主发现 |
| [Future-House/paper-qa](https://github.com/Future-House/paper-qa)（PaperQA2） | Apache-2.0 / 9,803★ / 2026-12-14 | 科学文献高精度 RAG：search → gather evidence → generate answer，带文内引用；contradiction detection；支持 PDF/Office/代码 | Python 包 + agentic pipeline + 本地索引；`Docs`、`Text`、manifest | 证据驱动回答、引用、矛盾检查、成熟评估（LitQA2） | 重依赖（Python/LLM/向量/索引）；自述"superhuman"是作者宣称；不提供台账/人签/PRISMA | 借鉴"回答必须有原文引用""矛盾检测"；**不引入框架**，我们的台账是事实源、无默认向量库 |
| [assafelovic/gpt-researcher](https://github.com/assafelovic/gpt-researcher) | Apache-2.0 / 31,264★ / 2026-12-19 | 自主深度研究 agent：计划/执行子代理、web+本地文档、MCP；通用研究 | Python、planner/executor、搜索 API 集成 | 活跃、生态广、计划分解可参考 | 通用 web research，不是学术索引/证据链；依赖搜索 API；输出难以审计 | 借鉴"计划-执行-汇总"分层；**不移植**（目标用户、审计要求不同） |
| [54yyyu/zotero-mcp](https://github.com/54yyyu/zotero-mcp) | MIT / 6,504★ / 2026-12-12 | Zotero MCP server / CLI+agent skill / Zotero 内置 Agent；搜索、阅读、引用、批注 | Python MCP/CLI，连接 Zotero 本地/在线库 | 三种接入方式、用户基数大、只读能力完整 | 需要外部 MCP 客户端/进程；不做证据台账与人签；Zotero 数据库/服务依赖 | 借鉴 Zotero 只读 API/笔记/批注的接口设计；**我们已用 `rd_library_find(source=zotero)` 直接读本地 API**，无需 MCP 依赖 |
| [papersgpt/papersgpt-for-zotero](https://github.com/papersgpt/papersgpt-for-zotero) | AGPL-3.0 / 2,735★ / 2026-12-21 | Zotero 内 AI 研究 agent：Deep Research、馆内搜索、多 PDF 对比、OCR、可点击证据、MCP | Zotero 插件 + 内置/外部 agent，集成 PDF 侧栏 | 深度集成 Zotero、证据可点击、功能全 | **AGPL-3.0** 强 copyleft；重代码/外部模型；不提供我们的台账/PRISMA/人签 | 借鉴"click-to-jump 引用"UX 与 OCR 需求；**不复制代码**，OCR 仍标 unsupported |
| [openags/paper-search-mcp](https://github.com/openags/paper-search-mcp) | MIT / 3,347★ / 2026-10-02 | 多源论文搜索/下载 MCP+CLI+Skills；free-first，源能力矩阵，本地 PDF 抽取 | Python MCP（stdio/sse/http），多源 connector | 源覆盖广、能力矩阵透明、传输方式多 | **包含 Sci-Hub 通知/路径，合规风险**；下载导向；依赖外部 MCP/uv | 借鉴"源能力矩阵""free-first 透明"；**不采用下载/绕版权路径**（本插件只取公开元数据/开放全文） |
| [wp-a/nature-academic-search](https://github.com/wp-a/nature-academic-search) | MIT / 446★ / 2026-12-20 | Agent Skill + MCP：多源检索、字段级引用核验（`verification.status` verified/mismatch）、引文图谱、导出 Zotero/EndNote/Overleaf；plan→`--approve` 后执行 | Python/CLI + MCP；多源检索 + 浏览器读论文 | 引用逐字段核验、先计划后批准、导出链路完整；与我们 `rd_search(verify)` 最接近 | 外部 MCP/CLI + Python 依赖；不提供台账/PRISMA；星标较少但很新 | **重点借鉴**：逐字段 `verified/mismatch`、**先 plan 再 approve**；可作为我们 `verify` 与导出功能的选型参照，不直接依赖 |
| [manubot/manubot](https://github.com/manubot/manubot) | BSD-2-Clause Plus Patent / 478★ / 2026-08-02 | 开放自动手稿工具：citation processing、citekey/CSL JSON、Pandoc 工作流 | Python 工具链、CLI、CSL 处理 | 引文处理成熟、开放科学范例 | 不是 DSH 插件/台账；依赖 Python/Pandoc | 借鉴 citekey/CSL 处理；我们的引用导出与核验可参考其数据形状；不引入 |
| [retorquere/zotero-better-bibtex](https://github.com/retorquere/zotero-better-bibtex) | MIT / 7,380★ / 2026-12-17 | Zotero 插件：citekey 原生/稳定、导出、JSON-RPC | Zotero 插件（XUL/JS）、JSON-RPC、Better BibTeX 数据 | citekey 管理事实标准、JSON-RPC 成熟 | 依附 Zotero 插件体系；不提供检索/写作/台账 | 借鉴 citekey 稳定性与 JSON-RPC 操作；**不把 BBT 作为硬依赖**（用户可不装） |
| [citation-js/citation-js](https://github.com/citation-js/citation-js) | MIT / 217★ / 2026-12-05 | JS 引文格式化：CSL、BibTeX、RIS、DOI、Wikidata | Node/浏览器 JS 库 | 轻量、格式全、MIT | 引入会破坏"零运行时依赖"；当前离线场景暂无硬需求 | 若未来做导出（BibTeX/RIS），参考其 CSL JSON 形状；**现在不引入依赖** |
| [zotero/zotero](https://github.com/zotero/zotero) | AGPL-3.0 / 16,246★ / 2026-12-20 | Zotero 桌面核心；本地 API/Web API 的真值来源 | XUL/JS + SQLite | 本地 API 文档/行为权威 | AGPL-3.0；体量巨大；不适合作为库 | 只读官方本地 API 文档；**不复制源码、不 fork** |
| [allenai/scifact](https://github.com/allenai/scifact) | 数据：claims CC BY 4.0、abstracts ODC-By 1.0（GitHub API 标 Other）/ 288★ / 最后 push 2023-10-15 | 科学论断验证数据集/模型（claim verification） | Python/模型/数据 | 可用于评估"claim 是否被证据支持" | 陈旧（2023）、许可分层、任务定义与本项目台账不同 | 仅借鉴"claim 验证"评估思路；不作为运行时依赖 |

> 另有 Zotero 插件形态的 [cookjohn/zotero-mcp](https://github.com/cookjohn/zotero-mcp)（MIT, 1,314★, push 2026-12-19），是 54yyyu/zotero-mcp 的上游/变体之一；结论同上，不重复列行。
> 生态背景：`topic:dsh-plugin` 在 2026-12-15 的 GitHub 搜索 `total_count=39,256`（来源 S1-S13），说明"star 绝对数"不能直接当质量；这里只选与学术/证据/检索相关的代表。

### B.2 竞品结论（大白话）

1. **没有一家同时做"可审计台账 + 人签 + PRISMA + 视频论点卡 + 写作体检"**：PaperQA2/OpenScholar 类做"答得准"，Zotero MCP/PapersGPT 做"馆内问答/阅读"，nature-academic-search 做"检索+核验+导出"；我们的 niche 仍然成立。
2. **不应再自己造搜索器**：`dsh-academic` 与 `dsh-free-search` 已经把"多源检索/发现/取回"做成宿主层，我们的价值是**复用宿主发现 + 记录过程 + 证据入库**；这也与 2025 年的 "API-first / hybrid" 证据一致（见 C.4）。
3. **最值得抄的工程点**（抄思路不抄代码）：
   - PaperQA2：回答/论断必须带原文引用；矛盾检测（`contradiction detection`）可映射为我们的"相左/局限"来源；
   - nature-academic-search：字段级 `verified/mismatch` + 先 `plan.json` 再 `--approve`；
   - Zotero MCP：本地只读 API 的搜索/批注接入；我们已有 `source=zotero`，但缺"真实 Zotero 运行 + DB 降级"验证；
   - dsh-free-search：失败分类、冷却/回退、多 key 管理；
   - gpt-researcher：计划-执行分层，用于未来多步检索但绝不替代人签。
4. **合规红线**：AGPL（PapersGPT、Zotero、Better Notes 等）代码不入包；`dsh-free-search` 的 MITNC 许可有排除方，我们只调用其宿主工具；paper-search-mcp 的 Sci-Hub 路径不借鉴；X/YouTube/TikTok 的 ToS 禁止抓取，必须走官方接口/用户授权 CDP。

---

## C. 多平台来源与证据表（含访问限制说明）

### C.1 各平台可访问性与检索限制（本次/2026-12-15 记录）

| 平台 | 能做什么（已验证） | 不能做/受限（已验证或明确未测） | 对调研的影响 |
|---|---|---|---|
| **GitHub** | REST API 匿名可读（2026-12-21 实测 `/rate_limit` 200、remaining 60；当前列出仓库元数据成功）；raw README 可读 | 匿名 60 req/h；**Search API 10 req/min，今日多次查询 403**；代码搜索需认证；star 为时点值 | B 表为**部分检索**，不是穷尽；元数据可信但覆盖有限 |
| **官方文档 / 论文（arXiv、Crossref、OpenAlex、PyMuPDF、Zotero 等）** | 直连 web_fetch/API 可读；OpenAlex key 激活后 `/rate-limit` 200、`works` 200；DSH 安装版文档可读 | PubMed E-utilities 文档被 reCAPTCHA 拦；Europe PMC 官方 docs 404/超时（仅实测）；OpenAlex 无 key 额度极低；部分站点 404/超时 | 事实/规范优先用官方文档；受阻处标"未验证" |
| **YouTube** | 公开 watch 页/元数据、部分字幕可经 yt-dlp 获取；官方教程字幕能拿到（90 cues）；长视频自动字幕有 1758 cues 的样本 | 部分视频字幕轨被 bot 校验/429/0 字节；无 cookie；yt-dlp 需 JS runtime/代理才常稳；**本榜单不声称"全量检索"** | 视频只作**二手线索/作者观点**，关键结论用官方文档或实测交叉 |
| **X** | 单帖 oEmbed 与 syndication（非文档化）可读；用于核对帖子文本 | 搜索/时间线需 Grok 登录（S5-B6）；X ToS 禁止未授权抓取；无 X API key；CDP 用户会话未开 | 仅引单帖原文（标个人观点/厂商自述），不引"搜索全量" |
| **B 站** | view API 可读标题/简介/时长/播放；匿名可拿元数据 | 匿名字幕普遍为空（S5-B4 等）；搜索 412；未登录 | 只能元数据级；**无字幕就不推断视频内容** |
| **抖音** | 仅确认存在开放平台/robots；未拿登录态 | 开放平台文档 SPA 读不到正文；匿名无内容；未测登录后 CDP | 记为"未获取可靠内容" |
| **TikTok** | oEmbed 端点可试；官方 Research API 文档可读 | oEmbed 实测返回 HTML 而非 JSON；Research API 仅限美/欧/加/巴西合格研究者；ToS 禁自动脚本 | 不把 TikTok 当作可用数据源 |
| **Reddit** | 未做系统检索（本轮未纳入） | 没有可靠记录；不引用 | 不编造 Reddit 结论 |
| **CDP（用户授权）** | 2026-12-15 用 headless Edge 临时 profile + 白名单 host 实测读到可见文本 | 需用户自启 9222 + 登录 + 留标签；默认关闭；本轮未用；不读 cookie/不导航 | 只能作为"用户可见页面"的 opt-in 层，不能当匿名平台 |
| **宿主工具（dsh-free-search / dsh-academic）** | `rd_capability` 显示宿主工具可用（platform_search、multi_search、paper_search、scholar_* 等）；`rd_retrieve(discovery)` 可发现 | 可用性随 profile 变；个别工具可能依赖 key/登录；不能假设用户都装 | 发现/取回优先宿主工具；我们只做记录/台账/适配器 |

### C.2 来源与证据表（节选；每行标"事实/作者观点/个人经验"）

> 以下来源的访问记录在 `research/sources.md`（2026-12-15）中；本轮复核了 OpenAlex 官方页/API、GitHub 元数据、DSH 运行时；未重新抓取的条目按原访问日期标注。URL 均为实际记录。

| 来源（标题 / 作者 / 平台 / 日期 / 链接） | 类型与可信度 | 核心观点（原文依据） | 对本项目的用法 / 验证 |
|---|---|---|---|
| **Authentication — OpenAlex Help Center** / OurResearch / 官方文档 / 更新 2026-12-12 / https://help.openalex.org/api/authentication/ | 事实/官方（L2） | 免费 key 把每日预算提高 10 倍（$1/天）；无 key 约 $0.10/天；cursor 翻页需 key；未验证邮箱 key 返回 `key_not_activated`。 | 直接支撑 S2 关键决定；2026-12-15 申请/激活 key，2026-12-21 实测 `/rate-limit` 200（$1/天）、`works` 200；插件 `rd_search` 复测 `status=ok`。 |
| **PRISMA 2020 statement / checklist / flow diagram** / PRISMA Executive / 官方规范 / 访问 2026-12-15 / https://www.prisma-statement.org/prisma-2020-statement | 事实/官方标准（L2） | 27 项清单；流程图要求各阶段排除数量与理由；PRISMA 是**报告规范**而非检索方法。 | `rd_review(init/log/screen/status/figure)` 的计数/流程图依据；PRISMA 行必须从日志重算，partial 不计。 |
| **Zotero Local API** / Zotero (Digital Scholar) / 官方文档 / 更新 2026-07-29 / https://www.zotero.org/support/dev/web_api/v3/local_api | 事实/官方（L2） | 本地 API 默认在 `127.0.0.1:23119` 提供只读访问；不要转发端口；读不到时需另想 DB 读取；写 API 有授权条件。 | 我们的 `rd_library_find(source=zotero)` 直接走本地 API，不写 Zotero；**本机 Zotero 未运行，实测 unsupported**；DB 副本降级在计划 M1。 |
| **DeepSeek Harness 官方文档（dsh-doc 技能）** / DeepSeek-AI / 本地安装版（0.3.0-rc.2 文档，运行 0.3.0-rc.4）/ 访问 2026-12-21 / https://github.com/deepseek-ai/deepseek-harness | 事实/官方+活系统（L2） | 工具 schema 有每请求固定成本；toolview 是 `tool.call.toolview` keyed by 工具名；bundle 结构、`engines.dsh`、客户端 manifest；DSH 处于 developer preview。 | 13 工具/9,944 字符来自该原则；`ToolCallTree` 按 key 分发、会话日志 `meta.rd_status` 已核对；rc.4 下 rd_* 仍可调用（需持续回归）。 |
| **《如何开发一个DeepSeek Harness插件？》** / 01Coder（小木头）/ YouTube / 上传 2026-08-15，429s，访问时 3,848 次观看 / https://www.youtube.com/watch?v=iieUVcoPjlI | 作者经验/二手（字幕 169 cues） | 最小插件三要素；Host/Client 分工；用 `ctx.effect` 管生命周期；先做最小再扩；演示 MCP Apps。 | 仅作工程实践线索（不拿视频当规格）；与 S1 的官方文档和安装版源码交叉；未依赖该视频做结论。 |
| **ResearchRabbit 官方教程** / ResearchRabbit / YouTube / 3:40，字幕 90 段 / https://www.youtube.com/watch?v=B0GI5qVYOBo | 官方演示/二手（字幕原文） | 从种子论文出发用 "grow" 扩图；区分奠基/新/新兴；可加 "why you saved it" 笔记、保存检索旅程。 | 启发 `rd_snowball` 的前/后向滚雪球与 UI 解释；未把它当"方法有效"的学术证据。 |
| **PRISMA Literature Review (Flow Chart & Example)** / shribe! / YouTube / 9:18，字幕 215 段 / https://www.youtube.com/watch?v=KeKpVgydlAQ | 作者经验/二手（字幕） | PRISMA 是 reporting standard、不是方法；演示四阶段与排除理由。 | 与官方 PRISMA 文档交叉；支撑"日志→计数→图"设计，不把软件自动计数当合规本身。 |
| **Systematic Reviews with ASReview: Applying SAFE, PRISMA2020 & RDAL** / Diego N Medina / YouTube / 44:07，字幕 865 段 / https://www.youtube.com/watch?v=4XhNYJxOGkA | 作者经验/二手（字幕） | SAFE 流程：随机抽样→主动学习→深度学习→质量评估；停止规则；PRISMA 报告。 | 作为 M2 筛查评估的候选路线（主动学习/停止规则）；**当前未集成**，标记"待验证"。 |
| **Writing with Zotero and Obsidian** / Danny Hatcher / YouTube / 上传 2022-10-14，7:14 / https://www.youtube.com/watch?v=CGGeMrtyjBI | 个人经验/二手（字幕） | Zotero 需在运行；Better BibTeX 是 citekey 前提；Zotero→Obsidian 注释更新语义。 | 支撑"Zotero 未运行=取不到，必须明说"的经验（与本机实测一致）；考虑未来 DB 副本时作为需求来源，不照搬插件。 |
| **Ethan Mollick 试用 PaperQA 的 X 帖子** / @emollick / X / 2024-09-11 / https://x.com/emollick/status/1833978557858709895（经 fxtwitter 取原文） | 个人经验/二手（L1，1,765 likes） | "tested it against papers I wrote ... seems like the real deal"（个人试用感受）。 | 说明需求存在；**不作评估证据**；不用标题猜内容，原文经 oEmbed 取得。 |
| **How we evaluated Elicit Systematic Review** / Étienne Fortier-Dubois（Elicit）/ 厂商博客 / 2025-03-18 / https://elicit.com/blog/how-we-evaluated-elicit-systematic-review | 厂商自评（L1） | 以 58 篇已发表综述为参照：screening recall 93.6%、specificity 62.8%（厂商自述）；criteria 正确时 recall ~96.4%。 | 只作指标/方法学参考（双盲、独立团队）；不引作独立有效性证据；我们用"敏感度/特异度"思路做筛查质检。 |
| **Beyond Browsing: API-Based Web Agents** / Yueqi Song, Frank F. Xu, Shuyan Zhou, Graham Neubig / ACL Findings 2025 / https://doi.org/10.18653/v1/2025.findings-acl.577 | 论文摘要（L2，未读全文） | 有 API 时 API-based agent 优于纯浏览；Hybrid（API+browsing）几乎总是不差于二者，WebArena 上比纯浏览绝对提升 24.0%、成功率 38.9%。 | 支撑我们"宿主 API 优先、浏览器/CDP 兜底"的分层；只读摘要，结论标注"据摘要"。 |
| **Internal APIs Are All You Need** / Lewis Tham 等 / arXiv 2604.00694 / 2026-04（预印本）/ https://arxiv.org/abs/2604.00694 | 预印本摘要（L2；未同行评审） | 浏览器自动化慢且脆；first-party 内部接口（shadow APIs）可复用；94 域实测 cached 950ms vs Playwright 3404ms（3.6×均值）。 | 支持"优先官方/内部 API，CDP 仅用户授权兜底"；预印本未同行评审，只作旁证。 |
| **PaperQA2（Language agents achieve superhuman synthesis of scientific knowledge）** / Skarlinski 等 / arXiv 2409.13740 / 2024-09 / https://arxiv.org/abs/2409.13740 + [README](https://github.com/Future-House/paper-qa) | 作者论文/自述 + 源码文档（L2/L1） | 3 阶段（搜索→收集证据→生成答案）；LitQA2/ContraCrow 评测；README 自述 "superhuman tasks"（作者宣称）。 | 借鉴引用归因/矛盾检测；不把自评当独立结论；不引入其重框架。 |
| **VALSE 第 396 期视频（赵波：基于 MLLM 的长视频理解与评测）** / UP：VALSE_Webinar / B 站 / 上传 2025-08-29，2008s / https://www.bilibili.com/video/BV1Wth9zQERd | 元数据+可见帧；**无字幕**（L1/L2 混合） | 匿名 view API 可拿元数据；字幕 `[]`；只描述可见帧，不推断报告内容。 | 作为"B 站匿名字幕不可得"的实测案例；也支撑 `rd_video` 在无字幕时的诚实降级。 |

> 以上是节选（来源日志本身共 202 行主表 + 受阻/二手附行）。C.1 的受阻项（X 搜索、B 站字幕、TikTok oEmbed、抖音文档、PubMed 文档、Europe PMC 文档、GitHub 代码搜索等）均在 `research/sources.md` 的 S5-B1–B10 与 S2-M01–M05 中留有原文记录。

### C.3 对重点内容的精细摘要

1. **OpenAlex 计费化**（事实）：免费 key 不是"可有可无"，而是让检索能跑完的前提；插件应在结果/能力里显示 key 状态与剩余预算，不要把 429 当异常崩溃。
2. **PRISMA 是报告标准，不是检索方法**（规范 + 视频交叉）：`rd_review` 只负责"如实记账 + 重算 + 出图"，检索策略质量仍需检索者的方法（PRISMA-S 的 16 项报告清单可作未来扩展）。
3. **Zotero 本地 API 的边界**（官方 + 视频）：Zotero 必须运行；本地 API 只读；不转发端口；如果 Zotero 关闭，DB 副本只能作为只读降级且要自担锁/一致性风险。
4. **API-first / Hybrid**（论文摘要）：有官方 API 时优先 API；浏览器自动化/用户 CDP 是兜底，不是默认；这和本插件 `rd_retrieve` 分层一致。
5. **"证据可点击"是用户感知价值的核心**（PapersGPT 等）+ **逐字段引用核验**（nature-academic-search）：我们已有 `rd_search(op=verify)` 与 `rd_status` 的"主张↔段落"绑定；下一步可学"verified/mismatch"状态与"先 plan 后 approve"。
6. **视频/PDF 的"原文依据"必须可追溯**：我们从 YouTube 字幕/章节、PDF TOC 出发，不凭标题/封面推断；B 站/抖音等无字幕时只能给元数据状态，不用 ASR 猜内容。

---

## D. 经验提炼与关键假设

### D.1 已被验证有效、应当继续的

1. **证据台账 + 人签/人裁**：`/sign`、`/rule` 在真实会话由用户成功触发；`kb/events.jsonl` 显示 `sign`/`rule` 是 `by=human`；`rd_status` 从"待签 1/待裁 1"变成"可以开写"。这是本插件最不可替代的部分。
2. **固定 13 工具 + 技能按需加载**：v1 35 工具在活系统占 29,249 字符；v2 13 工具 9,944 字符；工具调用/状态输出在真实会话可用。固定工具面还保护 KV cache。
3. **可复现检索/PRISMA 从日志重算**：`rd_search` 写 `.desk` 日志、`rd_review` 的 `partial` 行不计入 PRISMA；离线测试与真实运行一致。OpenAlex key 激活后 `rd_search` 从 partial 恢复为 `ok`，证明 key 是必要投入。
4. **可见过滤与诚实失败**：`partial`、`rate_limited`、`auth_required`、`unsupported` 等状态不会以 200 冒充成功；去重保留 `mergedFrom`；PRISMA 行数可追溯。
5. **能力探测与降级**：`rd_capability` 实测给出 ffmpeg/yt-dlp/python/pymupdf ok，OCR/VLM/ASR/CDP/Zotero unsupported；工具在缺能力时返回明确状态。
6. **宿主优先**：`rd_retrieve(mode=discovery)` 发现 9 个宿主工具；公共 Web 经宿主 `web_fetch` 成功；`dsh-academic`/`dsh-free-search` 已在本机承担检索层，我们不重复造搜索引擎。
7. **PDF 以 TOC 为真值 + 页号校验**：3 篇真实 PDF 的 56 节页号均 >0；`<5 篇` 时明确提示仅作参考。这是比"按字体猜结构"更可靠的基线。
8. **视频论点卡门禁**：YouTube 真实视频 61 段字幕、coverage 0.992；两帧通过 std/中心区域门禁；只有带 `proves` 的帧进 supports，无 `proves` 的帧不进——符合"不编时间戳、不把演示当实测"。
9. **CDP 只读白名单**：headless Edge 实测读到可见文本；非允许 host `blocked`；无端口 `unsupported`；不点击、不导航、不读 cookie。方向合规可行，但需用户登录场景继续验证。
10. **文档/技能单一源 + 包检查**：`skills/*.md` 生成 `skills.gen.js`，drift 检查通过；`check-package` 检查 files/无 secret/无 kb/.desk 残留。

### D.2 已被验证不适合本工作区/不应引入的

- 重量级 agentic RAG 框架（PaperQA2、gpt-researcher 等）作为运行时依赖：与"零运行时 npm 依赖/单 bundle/本地台账"冲突；我们的答案不是"自动综述"，而是"让人可审计地写"。
- 爬虫/穿墙代理类方案（browser-use 类"stealth"、MediaCrawler 等）：违反红线；且可持续性差（MediaCrawler 已归档 2026-12-08）。
- 读取浏览器 Cookie 的方案（如 B 站 AI 字幕的 SESSDATA 路线）：本插件不做；只允许用户授权 CDP 读可见文本。
- Zotero 写入/自动修改文献库：蓝图为只读优先；写操作不可逆且影响用户数据，不做。
- 默认 ASR/本地 VLM/OCR：本机无稳定模型；宿主 Transcript 无时间戳；在没有分段验证前不接入，不让"猜的转录"当证据。
- 在正文里塞入未验证的 LLM "答案"：`rd_writing(prepare)` 只组装任务，不代写；所有 claim 必须经人签。

### D.3 关键技术选型与备选

| 关注点 | 当前选择 | 备选 | 理由/风险 |
|---|---|---|---|
| 插件形态 | 单 DSH bundle（Host+Client） | 独立 MCP server | DSH 内原生工具/命令/toolview 集成；MCP 需额外进程/客户端。风险：DSH API 预览期变动 |
| 工具面 | 13 工具 + op 合并 | 每源/每平台一个工具 | 固定 schema 成本；op 可读性；未来新增能力先扩 op，不新增常驻工具 |
| 检索 | 4 源自有适配器 + 宿主发现 | 全部依赖宿主 `paper_search`/`scholar_*` | 需要日志/去重/PRISMA；完全依赖宿主不可控且不可审计。折中：宿主做发现，我们做统一处理 |
| 存储 | `kb/` JSON + events + BM25/bigram | SQLite FTS5 | 可读/可 diff/便携；规模小；代价是无原生全文索引/并发锁 |
| 通用取回 | 公开适配器 + 宿主 `web_fetch` + 可选 CDP | Playwright/浏览器自动化 | 合规和依赖更轻；CDP 需要用户自启；不做自动点击 |
| Zotero | 本地 API 只读（`source=zotero`） | Zotero MCP / DB 副本 | 无额外依赖；风险是 Zotero 未运行就无数据；DB 副本待实现 |
| PDF | PyMuPDF TOC 优先 + 字号兜底 | GROBID/Docling/MinerU/Marker | 本机已有 PyMuPDF、快、无需新服务；风险是纯图 PDF/扫描件；暂不引入重型解析 |
| 视频 | yt-dlp + 平台字幕 + ffmpeg 抽帧 + 门禁 | 全自动 ASR/多模态 | 有原文依据、可控；风险是字幕/直链不稳定；ASR 待验证 |
| 引用格式化 | 暂不接；`rd_search(verify)` 已有 | citation-js / CSL JSON | 保持零依赖；需要时再用数据格式对接 |

### D.4 待验证的关键假设（假设 → 现有证据 → 状态 → 实验）

| ID | 假设 | 现有证据 | 状态 | 下一步实验 |
|---|---|---|---|---|
| H1 | 13 工具/9,944 字符确实比 v1 35 工具 29,249 字符更省 token/更少误调用 | 字符数实测；真实模型请求 token 数未比较 | 部分验证 | 用同一会话/模型对比 v1 与 v2 的首轮 prompt tokens 与工具误选率；记录在 `research/` |
| H2 | `rd_status` toolview 在展开工作详情后正常显示卡片（不是回退文本） | slot occupant active、会话日志 meta 存在、源码 dispatch 验证；**无真实展开截图** | 未验证 | 用户展开"已完成，用时…"或设 Work details=Verbose，截图确认；若失败，读 client 模块加载/浏览器控制台 |
| H3 | Zotero 运行时本地 API 能返回条目、批注、集合，且 `source=zotero` 够用 | 官方文档 + adapter；本机 Zotero 未运行，实测 unsupported | 未验证 | 启动 Zotero、开启本地 API，跑 `rd_library_find(source=zotero)`；验证 annotation→passage 映射；如不可用再评估 DB 副本 |
| H4 | 5–10 篇范文足以产出可执行写作规格；20+ 留出集可测 TOC 命中 | 蓝图要求；当前仅 3 篇 PDF（56 节，`other` 44 节），且<5 提示仅参考 | 不足 | 按 M2 建 5–10 篇样本 + 20+ 留出集；人工标注 100–200 节；测 Top 标题命中≥90%、页号误差 0、反例 0 误入 |
| H5 | lint 规则在中文/英文真实段落上误伤≤5%、真罗列 recall≥0.7 | 现有单元测试少量；真实留出集未建 | 不足 | 建 good/bad 对照语料；中英分开；报告 FP/FN；调整阈值前先冻结测试集 |
| H6 | 字幕/帧门禁能在多平台视频上稳定工作；无字幕时明确无转录 | 1 个 YouTube 视频通过（61 段/2 帧）；B 站匿名无字幕 | 部分 | 选 5–10 个视频（YouTube/Bilibili，人工确认字幕可得性），测 coverage、帧门禁误放/漏放；记录平台状态 |
| H7 | 宿主 `speechToText` 按 30–60s 分段 + 回填时间戳可作 ASR 可选层 | Transcript 无时间戳；provider 有 2 个但未调用；ffmpeg 可切片 | 未验证 | 若用户需要：原型切 1 个视频 30–60s 段→transcribe→拼 tStart/tEnd；没 provider/限长则保持 unsupported |
| H8 | 用户授权 CDP 登录态页面可稳定读到可见文本 | headless 公共页成功；登录页/真实平台未测 | 部分 | 用户按 CDP-GUIDE 启动 9222 Edge、登录、留标签，白名单 host；测试 `scope=user-session`；验证不读 cookie/不导航 |
| H9 | OpenAlex $1/天足够覆盖一次典型综述检索 | 12-15 激活 key；12-21 `/rate-limit` 200（$1 未用）、`works` 200；长期未测 | 部分 | 用一套真实检索策略记录 `cost_usd`/剩余预算；超过时提示/分批策略 |
| H10 | 单写者隔离下 JSON 台账足够；无跨进程锁不会在生产使用中损坏 | 代码注明了单写者；无并发测试 | 未验证 | 模拟两进程同时写；若需要，M1 加锁文件（stale 处理）与冲突错误码 |
| H11 | DSH 0.3.0-rc.4 与 `engines.dsh ^0.3.0-rc.2` 兼容，不止工具可用 | 今日 rd_status/rd_capability 调用成功；未做完整 UI/命令/客户端回归 | 部分 | rc.4 下复跑工具、命令、toolview、技能、安装；若发现 breaking 变更，更新 range 与文档 |
| H12 | 引用核验 `verified/mismatch` 的逐字段判定能减少错误引用 | nature-academic-search 的做法；我们 `verify` 的实现与测试有限 | 部分 | 建 20–30 条真实参考文献（含故意错配），测 precision/recall；与 Crossref/OpenAlex/DOI 多源交叉 |

### D.5 许可、版权、平台条款、隐私与安全风险（汇总）

- **许可**：本插件 MIT；**不引入** AGPL 代码（PapersGPT、Zotero、Better Notes、Templater 等）；**不复制** dsh-free-search 的 MITNC 代码（许可有 "Excluded Party" 排除条款）；不复制 paper-search-mcp 的下载/Sci-Hub 路径；引用外部仓库仅在文档中注明来源与许可。
- **平台条款**：X/YouTube/TikTok 的 ToS 禁止未授权抓取；YouTube robots/ToS 禁止自动访问；只走官方 API/oEmbed 或用户授权 CDP 读可见内容；不做指纹伪装/批量爬取；OpenAlex/Crossref/arXiv 按各自 API 条款与配额。
- **版权**：arXiv PDF 不再分发；不把下载的全文/字幕/帧打包进插件；`_holdout` 不入包、不入公开分发；搜索结果只保存元数据/必要日志；遵循 Zotero 本地 API 的"不要转发端口"。
- **隐私/安全**：不读 cookie/密码/表单值；CDP 只读可见文本且 host 白名单；不发送遥测；`kb/`/`.desk/` 为用户本地文件；密钥只从 credentials/环境/`_keys.local.env` 读取，值不输出到日志/工具返回/包。
- **供应链**：零运行时依赖；外部二进制由用户安装、能力探测；宿主工具通过 `ctx.get` 动态发现；不自动安装/不执行远端脚本。

---

## E. 插件详细开发规划（v2.1 → v2.3，面向下一阶段）

### E.1 目标、非目标、用户场景、验收标准

- **目标**：把 v2.0 的"功能已实现"推进到"**可验证、可维护、可分发**"：补齐 v2 蓝图验收缺口（干净 profile、toolview 视觉、Zotero DB 降级、ASR 可选、评测夹具），提高稳健性，完成 CI/发布。**非目标**：不扩展工具数量（保持 13 个；新能力做 op）、不引入重量级依赖、不做自动写作/爬虫/绕墙。
- **用户场景**：与 A.1 相同；下一阶段优先级是"真实工作流中的可靠性"（比如 Zotero 关闭时怎么办、搜索 429 怎么办、toolview 看得到吗）。
- **验收标准**：见 A.5，新增 M0–M3 的门槛（E.6/E.7）。

### E.2 需求拆解与优先级

| 优先级 | 需求（ID） | 现状/缺口 | 处理 |
|---|---|---|---|
| **P0** | 验收收口：toolview 视觉确认、干净 profile 安装冒烟、文档纠偏（`/sign` `/rule` 已 live、OpenAlex key 已配置、CDP 已实现）；schema 预算自动检查 | 部分未做/文档过期 | M0（本轮后立刻做） |
| **P0** | DSH rc.4 回归：13 工具、/sign、/rule、skills、toolview、client 模块 | 今日仅 rd_status/rd_capability | M0 |
| **P1** | Zotero DB 副本只读降级（本地 API 不可用时）+ 真实 Zotero API 验证 | 仅本地 API，未验证运行态 | M1 |
| **P1** | 检索/取回的 429/5xx 重试、Retry-After、预算与失败原因更细；GitHub token 支持（env/credentials，不落盘） | 有诚实失败但无重试；GitHub 60/h 易耗尽 | M1 |
| **P1** | 台账并发锁（文件锁 + stale 检测） | 单写者、无锁 | M1 |
| **P1** | ASR 可选层：`asr=host` 时用 ffmpeg 切 30–60s → 宿主 speechToText → 回填 tStart/tEnd；无 provider 则 unsupported | 未接线；Transcript 无时间戳 | M1（如用户批准） |
| **P2** | 评测资产：5–10 篇范文 PDF、20+ 留出集、100–200 节人工标注、中文/英文 lint 对照集、视频样本 | 3 篇 PDF/1 视频/少量单元测试 | M2 |
| **P2** | 引用核验增强（字段级 verified/mismatch、plan→approve）；导出 CSL/BibTeX/RIS（可选、保持零依赖） | 现有 verify 基础 | M2（可选） |
| **P2** | CI、版本/CHANGELOG、市场/详情页元数据、发布与回滚 | 仅本地检查脚本 | M3 |

### E.3 总体架构（模块、数据流、接口、依赖、扩展点）

- **模块边界**（不新增包）：
  - `src/contracts`：四实体 + 状态/不变量（纯函数）；
  - `src/core`：台账（唯一 `kb/` 写者）、lint、BM25；
  - `src/flows`：检索去重/可见过滤/PRISMA、review、video 论点卡、writing spec；
  - `src/adapters`：外部世界的薄边界（http/search/retrieve/media/pdf/zotero/cdp/capabilities）；
  - `src/host`：工具/命令/技能注册、输出 schema、presentationMeta；
  - `src/client`：toolview（key `rd_status`）；
  - `scripts`：构建技能、检查技能漂移、包检查、schema 预算检查、CI；
  - `skills`：唯一源；`test`：离线测试；`docs`：DETAIL/CDP-GUIDE/IMPLEMENTATION-STATUS/SELF-REVIEW。
- **数据流**：
  1. `rd_search`/`rd_snowball` → 统一 SearchHit → 去重 → 过滤 → `.desk/search_log.json` → `rd_review` PRISMA 计数/SVG；
  2. `rd_retrieve` 发现（宿主工具）→ 适配器/CDP → RetrievedItem（**不写 kb**）→ 用户决定 `rd_source_add`；
  3. `rd_source_add` → `rd_passage_add`（页/时间戳/字符范围）→ `rd_claim_add`（证据关系）→ 人 `/sign`；`rd_gap_add` 三段式 → 人 `/rule`；`rd_status` 汇总 / toolview meta；
  4. Zotero：本地 API（只读）→ `rd_library_find(source=zotero)` → 人工入账；DB 副本降级（M1）；
  5. PDF：PyMuPDF TOC/字号 → Python 子进程（UTF-8）→ 结构规格/检查；视频：yt-dlp 字幕 + ffmpeg 帧 → 门禁 → 论点卡；
  6. Client：toolview 只读 `block.meta.rd_status`；缺 meta 时解析文本，永不隐藏内容。
- **接口兼容**：保留 13 工具的名称/参数；`rd_library_find` 已有 `source`；`rd_retrieve` 已有 `mode/url/platform/scope`；新增能力优先通过新 op/可选输出/配置字段完成，不删字段、不改变既有默认。
- **依赖**：运行时只有 DSH 宿主工具与 Node 内置；外部 binary 可选；宿主 `speechToText`/`web`/`commands`/`skills`/`workingDirectory` 都经 `ctx.get` 动态获取，缺了仍能加载。
- **扩展点**：`adapters` 新源（只做 build/parse/classify）；`rd_search` 新 op（期刊/核验/导出）；`rd_video` 的 ASR 层；`rd_library_find` 的 DB 源；`capabilities` 新探针；`scripts` 的 CI 门禁。

### E.4 技术选型与备选方案（决定 + 理由 + 风险）

| 决策 | 选择 | 备选 | 理由 | 风险/应对 |
|---|---|---|---|---|
| 插件分发 | 单 bundle，包名暂时保持 `research-desk-bundle` | 改回 `@research-desk/bundle` 发布；或 MCP server | desktop profile 对旧名有 stale 解析，改名后已稳定；保持现状先保交付 | 发布时若改回 scoped 名，需要干净 profile 验证并更新文档/topic |
| 检索来源 | 4 源自有适配器 + 宿主发现 | 只用宿主；或自建更多索引 | 可审计/去重/PRISMA；复用宿主不重造 | 额度/超时；M1 重试与预算；明确 partial |
| 存储 | JSON + events + BM25/bigram | SQLite FTS5 | diff/可读/零依赖；规模小 | 并发/性能；如需，M1 文件锁 + 基准；不改写事实源 |
| Zotero | 本地 API（只读）+ M1 DB 副本降级 | Zotero MCP / 写 API / 插件 | 不依赖外部进程；官方 API；DB 副本应对关闭场景 | 锁/一致性、schema 变动；只读复制、清晰报错 |
| 视频/AI | 字幕 + ffmpeg 帧门禁 + `proves`；ASR 可选 | 全自动 ASR/VLM/RAG | 有原文依据、可审计；ASR 无时间戳违背原则 | 若做 ASR（M1.5）必须按段 + 真实 provider 验证；否则保持 unsupported |
| 浏览器 | 宿主 web_fetch + 可选 CDP（用户自启、白名单） | Playwright/自动登录/爬虫 | 合规；不读 cookie；不绕墙 | 用户需配合；无法登录则 login_required；持续维护 CDP 协议 |
| 引用 | 现有 verify；未来可选 CSL/BibTeX | 引入 citation-js/Manubot | 零依赖；现有足够 | 导出格式/引用核验精度；M2 用测试集验证后再定 |

### E.5 与现有代码的集成方案、改动范围、兼容性

- 基线：`git 64ce0e7`（当前工作区 clean）；所有改动在新 commits，不重写历史；不改旧 v0.1（在 git 历史里）。
- **预计改动文件（按里程碑）**：
  - M0：`research/IMPLEMENTATION-STATUS.md`（纠偏）；`research/SELF-REVIEW-2026-12-21.md`（本文件）；`scripts/check-schema-budget.mjs`（新）或加入 `check-package.mjs`；`test/` 新增命令/toolview meta 相关测试；不改运行时代码（除非修 toolview 的 `preparing/start` 空行或文档）。
  - M1：`src/adapters/zotero.js`（DB 副本查询；纯函数解析）、`src/adapters/capabilities.js`（探针语义）、`src/host/search-tools.js`/`src/adapters/http.js`（重试/预算/GitHub token）、`src/core/ledger.js`（锁文件/错误码）、`src/host/media-writing-tools.js`（ASR 可选）、`test/` 新测试；README/DETAIL 更新。
  - M2：`test/fixtures/`（不打包）或 `_holdout/`；`scripts/eval-*.mjs`；`src/core/lint.js`（如阈值调整必须先在评测集上验证）；`src/flows/writing` 仅在达到指标后改；不改契约版本（或 schemaVersion 仍为 1，新增字段可选）。
  - M3：`package.json` 版本与 files、CHANGELOG.md、README/DETAIL/locale/icon 元数据；CI 配置（若选 GitHub 托管）；无运行时新增依赖。
- **兼容性**：目标 DSH `^0.3.0-rc.2`（当前实测 rc.4）；保持 13 工具和输出 schema 的必填字段不变，新增字段可选；调用方（模型）已有技能/命令名不变；`.desk` 日志格式**只做新增版本字段**，旧日志可读；`kb/` 记录 schemaVersion 保持 1，新字段可选（按契约约定）。
- **不改变**：`/sign` `/rule` 的人签语义；只有 human authority；不绕墙/不读 cookie；密钥处理；包内容排除 `kb/`/`.desk`/`_holdout/`/`_keys.local.env`。

### E.6 里程碑、交付物、时间估算、负责人/角色

> 估算按"一个熟悉代码库的开发者"的工作日；实际以轮次推进；角色：**lead（我）** 实现/验证，**用户** 作为产品/验收人（人签、视觉确认、启动 Zotero/Edge），必要时用 reviewer 子代理做独立复核。

| 里程碑 | 目标 | 交付物 | 估算 | 负责人 |
|---|---|---|---|---|
| **M0 验收收口** | 关闭 v2 蓝图的显性验收缺口 | (1) toolview 展开后的真实截图/确认；(2) 干净 profile 安装冒烟记录；(3) `IMPLEMENTATION-STATUS.md` 纠偏（sign/rule live、OpenAlex key active、CDP 已实现、ds rc.4）；(4) schema 预算自动检查；(5) rc.4 回归清单与结果 | 0.5–1 天 | lead + 用户（视觉/配合） |
| **M1 稳健性** | 让日常使用少踩坑 | (1) Zotero DB 副本只读降级 + fixture 测试；(2) 真实 Zotero 运行态验证（若用户可启动）；(3) 429/5xx 重试/预算/Retry-After；(4) GitHub token 支持；(5) 台账锁；(6) ASR 可选层（若批准） | 2–3 天（不含 ASR）／+2–3 天 ASR | lead |
| **M2 质量与评测** | 用数据证明"结构/写作/筛查"质量 | 5–10 篇范文样本；20+ 留出集；100–200 节角色标注；中英 lint 对照集；视频样本；评测报告（TOC 命中/页号、精度、FP/FN、coverage、门禁） | 5–8 天 | lead + 用户（可用性/标注） |
| **M3 发布与分发** | 可放心交付 | 版本 2.1.0/2.2.0；CHANGELOG；CI（测试/技能/包/schema 预算）；干净 profile 安装升级/回滚记录；市场元数据（若发布）；README/DETAIL 更新 | 1–2 天 | lead + 用户（发布决策） |

### E.7 测试与验收（单元/集成/端到端/性能/安全）

- **单元测试（离线，保持零依赖）**：现有 29 项（contracts/ledger/lint/flows/media/cdp-zotero）。新增：
  - `/sign` `/rule` handler 的 mock 测试（仅 human 成功；错误 ID 返回 not-found；命令参数解析）；
  - schema 预算测试（13 工具 ≤10,000 紧凑字符）；
  - Zotero DB 读取（临时 SQLite fixture；无 DB/有 DB 两种；批注→passage 页码映射）；
  - 搜索重试（mock fetch 429→200、超时、Retry-After；预算字段）；
  - 锁（并发写/陈旧锁）；
  - client `readStatus` 渲染（meta/文本回退/空 phase）。
- **集成测试（mock ctx + 真实 profile）**：注册 13 工具/4 技能/2 命令；`rd_retrieve(mode=discovery)` 与宿主工具存在；`rd_capability` 状态；`rd_status` 输出 schema 与 meta。
- **端到端验收（用户驱动）**：
  1. 打开某条 `rd_status` 的"工作详情"折叠行 → 查看卡片（4 个计数块/角色条/深度条/张力/能否开写/下一步）；若 Work details=Verbose 应常显；
  2. `/sign` 和 `/rule`（已有真实成功记录，保留截图）；
  3. 启动 Zotero（开启本地 API）→ `rd_library_find(source=zotero)` 返回条目；关闭 Zotero → 走 DB 副本（M1 后）；
  4. CDP：按 `docs/CDP-GUIDE.md` 启动 9222、自行登录、白名单 host → `rd_retrieve(scope=user-session)` 读可见文本；不读 cookie；
  5. 5–10 篇 PDF、20+ 留出集、视频样本的评测脚本产出结果。
- **性能/安全测试**：
  - schema 字符/首轮 token 对比（v1 35 工具 vs v2 13 工具）；工具列表固定时上下文成本；
  - 1000 条台账记录的 `rd_library_find` 延迟/内存（基准，不靠主观）；
  - 包扫描：无密钥/无 `kb`/`.desk`/`_holdout`/大文件；`git status` clean；
  - CDP 白名单拒绝测试；无端口/无标签/非允许 host；
  - 代理/无代理与 429/超时的诚实降级；证书/网络错误不崩溃；
  - 不读取/输出 secrets（`check-package` + 代码审查）。
- **验收用例（最小）**：见 E.6 各里程碑门槛；每次提交前跑 `check:skills`、`check:package`、`node --test test/*.test.mjs`；M0 结束前完成 rc.4 回归。

### E.8 发布与运维（版本、文档、监控、回滚）

- **版本**：SemVer；2.0.0 当前基线 → 2.1.0（M0/M1 增量）→ 2.2.0（M2 质量/可选 ASR）→ 补丁版本修 bug；**工具名与现有参数不破坏**；变更写 CHANGELOG 与 `research/DECISIONS.md`（或状态文档的 Decision Log）。
- **文档单一源**：技能只改 `skills/*.md` 并 `node scripts/build-skills.mjs`；README/DETAIL/IMPLEMENTATION-STATUS/SELF-REVIEW 同步；本文件作为 2026-12-21 的调研基线，后续更新另起日期或追加 Decision Log（不回流改旧记录）。
- **监控（无遥测）**：`rd_capability` 是运行期自检；工具/命令返回诚实状态（ok/partial/unsupported/blocked/login_required/auth_required/timeout/rate_limited/error）；`.desk` 日志与 `kb/events.jsonl` 可人工审计；无后台任务。
- **回滚**：每个里程碑先打 git tag/commit；当前基线 `64ce0e7`；安装是 link 到工作区，回滚=切回旧 commit（必要时 `plugin_manager set_bundle` 重载）；发布版本保留前一个 package tarball/目录；配置（`cordis.patch.yml`）回滚只需恢复行；不自动删除用户 `kb/`。
- **数据保留**：`.desk` 可删（可重建/缓存日志）；`kb/` 是用户资产，升级不迁移/不覆盖已有记录（schemaVersion 1 可选字段）；备份策略写进 README。

### E.9 风险清单与缓解

| 风险 | 影响 | 可能性 | 缓解 |
|---|---|---|---|
| DSH API/行为在 rc.x 变化（工具/toolview/skills/命令） | 高 | 中 | 只用公开 `ctx.get`/dsh-doc 文档；升级后先跑 M0 回归；`engines.dsh` 范围与文档更新；保留探测式降级 |
| 宿主搜索工具变化/未安装 | 中 | 中 | `rd_retrieve(mode=discovery)` 动态发现；无工具时提示；不写死工具名列表以外的东西 |
| OpenAlex/GitHub/Crossref 等配额与 429 | 中 | 高 | key/凭证优先级；重试/退避；显示剩余预算；partial 可见；提供替代源（4 源独立错误） |
| 平台 ToS/访问限制变化（X/YT/TikTok） | 中高 | 高 | 只走官方 API/oEmbed/CDP 用户会话；`blocked/login_required` 诚实；不做 scraping；文档明确限制 |
| Zotero 未运行/API 改版/DB 锁 | 中 | 高 | 只读 API + M1 DB 副本降级；本地副本只读、锁/错误明示；不做写操作 |
| yt-dlp/ffmpeg/JS runtime 不稳定 | 中 | 高 | 能力探测；字幕/元数据降级；工具版本/参数可配置；不依赖 download_sections；临时文件清理 |
| Python/PyMuPDF 中文/编码 | 中 | 中 | 强制 UTF-8；能力缺失明说；PDF 页号校验；扫描版 PDF 标 unsupported |
| 许可 contamination（AGPL/MITNC） | 高 | 低-中 | 不复制代码；只调用宿主工具/官方 API；记录来源与许可；THIRD_PARTY_NOTICES 检查 |
| 单写者/并发损坏 | 中高 | 中 | M1 加锁和原子写测试；README 明示；损坏时错误不静默 |
| schema 预算膨胀（新增工具/参数） | 中 | 中 | 自动检查 ≤10,000；新增能力先做 op；tool schema 变更需批准 |
| 评测过拟合/指标不足 | 中 | 中 | 留出集与样本分离；先冻结测试集再改规则；报告 LLM 自评/个人经验与官方事实的区分 |
| 文档过期（已发生：IMPLEMENTATION-STATUS） | 中 | 高 | M0 纠偏；状态文档由测试/命令输出辅助更新；每次里程碑更新 |
| 网络/代理环境（本机 12-21 无 7897） | 中 | 中 | 插件不假设代理；文档写清 Node fetch 不走系统代理；优先宿主 web_fetch；失败给状态 |
| 用户难以发现工具卡片（折叠） | 低-中 | 中 | M0 验证并写 README/指引；必要时在状态/帮助里说明 Work details 设置 |

### E.10 待验证问题与实验计划

见 D.4 的 H1–H12；优先级最高的实验：
1. **H2**：toolview 真实展开截图（用户 1 分钟；若失败查 client 模块/浏览器控制台）；
2. **H3**：Zotero 运行态 + 本地 API 验证（用户启动 Zotero；lead 执行 `rd_library_find(source=zotero)`）；
3. **H8**：CDP 用户登录页面验证（用户按指南启动 Edge 9222、登录、留标签、配置白名单）；
4. **H1**：v1 vs v2 首轮 token/工具误选对比（用真实 runtime 计量，必要时用同一模型/提示）；
5. **H4/H5**：M2 评测集准备（5–10 范文、20+ 留出、100–200 节标注、中英 lint 对照）。
其余按 M1/M2 的测试设计执行，记录在 `research/`（不写密钥）。

---

## F. 迭代与验证计划

### F.1 迭代闭环（每个 goal round 的执行节奏）

1. **看现状**：`get_goal`、`git status/log`、运行 `check:skills`/`check:package`/`node --test`、`rd_capability`/`rd_status`（若环境允许），确认无回归。
2. **选一项**：从 E.2 的 P0/P1 中选最小可验证项（一次只改一个子系统）；先做小实验/原型（例如 Zotero DB 只读复制、重试 mock）。
3. **写范围与验证方式**（代码修改前）：列出文件、接口/契约影响、测试命令、回滚点。
4. **实现 + 测试**：新增/修改代码与离线测试；`check:skills`、`check:package`、`node --test` 全绿；必要时 live 探针（标注网络/用户依赖）。
5. **文档**：更新 README/IMPLEMENTATION-STATUS/本文件的后续版本；记录决策/理由/回滚点。
6. **复盘输出**：已完成 / 未完成 / 问题 / 下一步 / 需用户决策；不把"测试绿"当"结论对"。

### F.2 基准与验收指标（当前 → 目标）

| 指标 | 当前（2026-12-21） | 下一目标 | 验证方式 |
|---|---|---|---|
| 离线测试 | 29/29 通过 | 100% 通过 + M0/M1 新测试 | `node --test` |
| 工具 schema（紧凑） | 9,944 字符 | ≤10,000（硬门禁） | 脚本自动检查 |
| 工具数 | 13 | 保持 13（新能力做 op） | 活系统/测试 |
| 干净 profile 安装 | 未做（desktop 已装） | 1 次成功记录 | 新 profile 安装冒烟 |
| toolview 真实渲染 | 注册+meta 有；截图无 | 展开后卡片截图通过 | 用户截图/检查 |
| /sign、/rule live | 通过（2026-12-15） | 保持 + 回归 | 真实会话 |
| OpenAlex 预算 | key 激活，$1/天，实测 200 | 记录一次真实综述消耗 | `/rate-limit`、日志 |
| PDF 范文/留出集 | 3 篇 PDF；56 节 | 5–10 范文 + 20+ 留出；TOC 命中≥90%、页号误差 0、反例 0 误入 | 评测脚本 + 人工核对 |
| 角色标注/分类 | 未做；`other` 44/56 | 100–200 节标注；acc≥0.75；α/κ≥0.7 | 独立标注 |
| Lint 误伤/召回 | 少量单测 | 中英对照集；FP≤5%、真罗列 recall≥0.7 | 评测脚本 |
| 视频样本 | 1 个 YouTube（61 段/2 帧） | 5–10 个跨平台样本；coverage/门禁指标 | 评测脚本 |
| Zotero 运行态读取 | 未测（本机关闭） | 1 次 `source=zotero` 返回条目/批注 | 真实 Zotero |
| CDP 登录态 | headless 公共页通过 | 1 次用户登录页只读成功 | 用户配合 |
| 包卫生 | 41 文件/312.9 KiB；检查过 | 每次提交检查；无 secret/大文件 | `check-package` |
| 文档/代码/测试漂移 | 技能/包通过；状态文档过期 | 每次里程碑同步 | 检查 + 人工审阅 |

### F.3 复盘记录模板

```
## 迭代 YYYY-MM-DD（Mx）
- 已完成：
- 未完成/延期：
- 测试与证据：
- 发现的问题/技术债：
- 风险变化：
- 回滚点（git commit）：
- 下一步（1–3 项）：
- 需要用户决策：
```

### F.4 回滚与决策记录

- 每轮开始记录基线 commit；每次提交一个可回滚点；当前基线 `64ce0e7`。
- 决策记录：沿用 `IMPLEMENTATION-STATUS.md` 的"关键设计决定"；本文件后续应以日期追加 Decision Log（为什么做/改了什么/影响/回滚方式），不覆盖旧记录。
- 里程碑复盘用相对上一版的 diff + 测试结果说话；不以"我感觉可以"结项。

---

## G. 待你确认的问题/决策点

1. **下一阶段优先级**：按建议的 **M0 验收收口 → M1 稳健性 → M2 质量评测 → M3 发布** 推进，还是先跳到 M2（评测）/M3（发布）？  
   - 我推荐先 M0（0.5–1 天，主要是你配合展开 toolview、干净 profile 冒烟、文档纠偏），然后 M1。
2. **Zotero**：你能否在本机启动 Zotero 并开启 **Settings → Advanced → "Allow other applications on this computer to communicate with Zotero"**，让我实测 `rd_library_find(source=zotero)`？是否要我实现 **DB 副本只读降级**（Zotero 关闭时读取本地 SQLite；只读复制、明确锁/错误）？  
   - 我推荐：先真实 API 验证，再按需实现 DB 降级（它是蓝图 v4 项，但不要在没有真实库的情况下盲写）。
3. **ASR**：是否要投入 **M1 的 ASR 可选层**（ffmpeg 切 30–60s → 宿主 `speechToText` → 回填时间戳；需要 provider 与限制实测），还是保持 `asr=off`/`unsupported`（只靠字幕/用户提供转录）？  
   - 我推荐：**暂不接**；先把 M0/M1 其他项做完；若你确实要看无字幕视频，再单独立项验证。
4. **评测集投入**：是否同意做 **5–10 篇范文 + 20+ 留出 PDF + 100–200 节人工标注 + 中英 lint 对照集**？这需要你确认可用的论文来源（arXiv/开放获取）和可接受的时间；如果暂时不投入，我会把现有 3 篇 PDF/单测标为"仅冒烟，不作质量结论"。  
   - 我推荐：M1 之后做，先确保数据来源/版权边界（PDF 不进包）。
5. **发布与包名**：目标是**本地/私有使用**还是**发布到 DSH 市场**？若发布，是否接受继续用 **`research-desk-bundle`**（当前 profile 已验证）而不改回 `@research-desk/bundle`？另外，DSH 现为 **0.3.0-rc.4**，是否把 `engines.dsh` 维持 `^0.3.0-rc.2` 并在 M0 做 rc.4 全量回归？  
   - 我推荐：先本地/私有；发布前做干净 profile + rc.4 全量回归；包名保持现状以避免旧解析缓存问题，除非你要求匿名 scoped 发布。

> 默认动作（如果你不回复）：我先做 **M0** 的文档纠偏 + 自动化检查（不改运行时代码），并把上面"需要你配合"的 3 项做好操作说明；M1 的代码改动等你的上述决策。

---

## 附：本轮实际核查命令与结果（可复现）

- `node --test test/*.test.mjs` → tests 29, pass 29, fail 0（2026-12-21）。
- `node scripts/check-skills.mjs` → skills in sync: literature-review, research-desk, rhetoric-dissect, video-to-argument。
- `node scripts/check-package.mjs` → package ok: 41 files, 312.9 KiB。
- 工具 schema 复测 → tools 13, compact schema chars 9,944。
- `cordis_inspect(Runtime.getVersion)` → 0.3.0-rc.4。
- `rd_status` → 来源 1 · 段落 2 · 主张 1 · 缺口 1；待签/待裁均为 0；"可以开写 —— 已有经人签确认并有证据的主张"。
- `rd_capability` → ffmpeg/ytdlp/python/pymupdf ok；ocr/vlm/asrHost/cdp/zotero unsupported；hostTools 列出 9 个宿主工具。
- OpenAlex `/rate-limit` → 200，daily_budget_usd=1，daily_used_usd=0，daily_remaining_usd=1，resets_at 2026-12-21T08:10:00Z；`works?search=...` → 200。
- GitHub API `/rate_limit` → 200, limit 60, remaining 60（随后部分 Search API 403 因搜索限额）。
- 备注：未启动新的浏览器/长驻进程；本轮临时文件已清理（`rd-*` 临时文件/目录由命令清理）。
