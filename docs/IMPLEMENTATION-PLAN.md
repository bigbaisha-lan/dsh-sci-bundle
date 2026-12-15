# Research Desk 全量实现规格（对齐 ClawsGO 设计）

> 状态：开发蓝图，2026-11-18 建立
> 原则：全量、稳步、可验证、可分发、合规
> 所有路径按字面量理解：开发工作全部在本工作文件夹内完成。

---

## 0. 定位与边界

### 它是什么

Research Desk 是一个 **DSH 插件包（bundle）**，安装后给用户一组工具与技能：
- 文献检索、期刊覆盖、引文追溯
- 知识台账（source/passage/claim/gap）与证据链
- 视频→论点卡学习
- 范文论证结构学习 + 草稿审查 + 图表

对外表现像“工具箱”，但内核纪律只有一条：

> **一切结论必须能追到证据；模型不能自我验证；拿不到就如实说拿不到。**

### 它不是

- 不是绕过付费墙的爬虫
- 不是无人值守的“代写机器”
- 不是把 ClawsGO 源码复制过来（拿不到，也不该假装拿到）

### 分发要求（来自 DSH 官方开发文档）

- bundle 在工作区创作，用 `plugin_manager install_bundle` 安装
- 朋友可通过 **Plugins > Add plugin** 安装本地目录
- 因此：**依赖必须随包携带或优雅降级**，不能假设朋友机器有 C:\Python314、Edge、豆瓣酱等任何东西

---

## 1. ClawsGO 设计拆解（从官网完整页面提取）

### 1.1 它演示的主流程（CRISPR 五年综述）

```
protocol.md                     # 研究协议：范围、来源、抽取计划
5 源检索:
  PubMed        428
  Embase        312
  Web of Science 465
  bioRxiv        94
  ClinicalTrials.gov 61
去重: 1360 → 887
两轮筛查:
  Pass 1 title/abstract: 887 → 302
  Pass 2 full-text eligibility: 302 → 214
读 214 篇全文
evidence_table.csv              # 结构化证据表
统计: meta_analysis / subgroup / sensitivity / publication_bias
图: PRISMA flow / forest / efficacy / funnel
逐节写作: 7 节草稿
引用交叉核对: 96 citations
latexmk → review_draft.pdf (38 pages, 96 citations)
```

### 1.2 它的产品特性

- **无人值守**：留下问题，合上电脑，数小时后得到完整研究
- **可溯源**：环境、命令、文件改动、文献检索，每步在发生位置留痕，整轮可重放
- **常驻云端、三端同步**：独立云主机，网页/手机/桌面看同一状态
- **云端浏览器**：agent 与用户同任务同页面，可随时接管

### 1.3 我判断的实现组件（推断，非源码）

| 组件 | 依据 |
|---|---|
| 沙箱 Linux 云主机 | "独立云主机"、"沙箱运行不计费" |
| 任务编排器 + 状态机 | 步骤流、进度、可暂停、可重放 |
| 模型调度层 | "ClawsGO 1.5 Titanium"、按 token 计量 |
| 浏览器自动化 | 云端浏览器、可接管 |
| 持久文件系统 | "one directory, all related tasks" |
| Web/移动/桌面三端 | 同任务同状态 |
| 账本/事件日志 | "每个动作在发生位置"、"随时重放" |

**我们要自己实现的，是这些能力在 DSH 里的等价物**，不是猜它的源代码。

---

## 2. 当前实现状态（诚实基线）

### 已完成并通过测试（895 项）

| 能力 | 工具 | 状态 |
|---|---|---|
| 跨库检索（OpenAlex/Crossref/arXiv/EuropePMC） | `rd_search` `rd_search_import` | ✅ |
| 按期刊/ISSN 检索 | `rd_journal_search` | ✅ |
| 数据反推期刊清单 | `rd_journal_derive` (group_by) | ✅ |
| 引文滚雪球 | `rd_snowball` | ✅ |
| arXiv id 反推 / 批量解析 / 确定性限速 | 内部 | ✅ |
| 知识台账 + ulent/证据链 | `rd_library_*` `rd_gap_*` `rd_claim_*` | ✅ |
| Zotero/Obsidian | `rd_zotero_sync` `rd_obsidian_*` | ✅ |
| 视频→论点卡（字幕/帧） | `rd_video_pack` | ✅ YouTube，B站无字幕待 ASR |
| 范文结构解剖/回测 | `rd_dissect` `rd_draft_prepare/review` | ✅ |
| 图表引擎 | 内部 | ✅ 折线图等 7 类 |
| JATS 结构化全文（PMC OA bucket） | `rd_fulltext` | ✅ 实测 SAR 论文 |
| 客户端面板 | LedgerView | ✅ 注册 |

### 明确缺口

- 无 protocol / screening_log / evidence_table / prisma_counts
- 无限流到 WoS/Embase/Scopus/ClinicalTrials/bioRxiv/CNKI/国内期刊
- 无 CDP 浏览器访问
- 无 ASR（B站/无字幕视频）
- 无 LaTeX 编译
- 无 meta 分析 / PRISMA 图 / forest 图
- 无服务端常驻/三端同步（DSH 会话本身是载体）
- 无第三方依赖随包分发

---

## 3. 分阶段实现计划

### 阶段 A：流程记录层（无需服务器，最高优先）

**目标**：把 ClawsGO 演示里"中间判断层"补齐。

新增文件结构（每次研究任务一个目录，默认 `<cwd>/research/<slug>/`）：
```
research/<slug>/
  protocol.md           研究问题、范围、来源、纳入/排除标准
  search_log.json       每次检索的查询/源/命中/去重
  screening_log.csv     doc_id, decision, reason, stage, who, at
  evidence_table.csv    doc_id, field, value, locator, confidence
  prisma_counts.json    identification/screening/eligibility/included 各阶段计数
```

新增工具：
- `rd_protocol_init` — 建任务目录与 protocol 骨架
- `rd_screen` — 按 include/exclude 决策写入 screening_log（带理由）
- `rd_extract` — 按列抽取写入 evidence_table
- `rd_prisma` — 根据日志生成 prisma_counts 和 PRISMA 流程图

**验收**：用一个真实课题（SAR 极化抗干扰）跑通从 protocol 到 prisma_counts 的链路。

---

### 阶段 B：检索源扩展（合规优先）

优先级：
1. **ClinicalTrials.gov** — 公开 API，无 key，最容易
2. **WoS Starter API** — 免费 key（用户提供）
3. **Springer OA API** — 免费 key，合法 OA
4. **Europe PMC** — 已部分接入，扩全文
5. **CNKI / IEEE / 国内期刊** — 通过 CDP 受控浏览器，用户已登录会话，指定条目

新增工具/适配器：
- `rd_clinicaltrials` — ClinicalTrials.gov API v2
- `rd_wos` — WoS Starter（可选 key，无 key 时明确提示）
- `rd_springer` — Springer OA（可选 key）
- `rd_browser_*` — CDP 工具（见阶段 D）

**验收**：每个源都有真实 API 200 与解析测试；无 key 时行为诚实（不报错崩溃，也不假装查到）。

---

### 阶段 C：分析、图、LaTeX

- `rd_meta` — 基础 meta 分析（效应量合并 + 异质性 I²/Q）
- `rd_figure` — PRISMA flow、forest plot、funnel plot
- `rd_latex` — LaTeX 草稿骨架生成（不内置编译器，检测外部 `latexmk`）
- 参考 Aut_Sci_Write 的 journal_db 但**不硬编码 IF**，改为外部数据/用户提供

**验收**：用样例数据生成 4 张图，人工核对数值一致；不给假数据出图。

---

### 阶段 D：CDP 浏览器访问（合规边界明确）

用户要求用 Edge 通过 CDP 模拟人工访问 IEEE/CNKI。

设计原则（不可妥协）：
1. **由用户启动 Edge 并登录**，我们不保存密码、不绕过验证码
2. 只连接用户明确提供的调试端口
3. 只访问用户明确指定的条目 URL
4. 遇到验证码/登录墙 → 停下，让用户处理，不自动破解
5. 抽取结果写证据台账，locator 用 URL + 时间戳
6. 浏览器操作全程写 `browser_log.json`

实现：
- `rd_cdp_connect(port)` — 连接本地 Edge CDP
- `rd_cdp_open(url)` — 打开指定 URL
- `rd_cdp_extract(selector/task)` — 抽取当前页可见文本
- `rd_cdp_pdf()` — 若页面提供合法下载按钮，模拟人工点击下载到研究目录

Node 24 内置 `WebSocket` 全局（需验证），可零依赖实现 CDP；否则本地 `ws` 依赖随包携带。

**验收**：用户启动带 `--remote-debugging-port` 的 Edge 后，CDP 能列出标签页并读取一个你指定的已登录页面标题；验证码场景能正确停下。

---

### 阶段 E：视频学习（ASR + BM168M 接口预留）

- 本地 Whisper/faster-whisper 适配器（可选 Python，随包或在研究目录安装）
- BM168M 推理接口预留：HTTP client（base_url + model），不绑定具体硬件
- `rd_video_pack` 扩展：无字幕时自动尝试 ASR（需用户启用）

**验收**：B站那条 968 秒视频，无字幕 → ASR → 至少抽出 5 个论点段。

---

### 阶段 F：可分发性

- 依赖盘点：哪些是 Node 内置、哪些需 Python、哪些可选
- 无依赖降级路径
- README 写明朋友安装步骤
- 所有路径可配置，绝不硬编码 `C:\Users\Administrator`
- 工作目录隔离：dev 不写研究数据进包目录

---

## 4. 工作纪律

每完成一阶段：
1. 写测试（纯函数 + 真实网络/API 验证分开）
2. 跑全量回归
3. 真实会话调用验证
4. 更新本文件状态
5. 继续下一阶段，**不因为完成一小块就停下**

---

## 5. 进度日志

### 2026-11-18 · 阶段 A 完成 + CDP 桥完成

- **阶段 A（流程记录层）**：`packages/flows/src/review-process.js`，
  5 个工具 `rd_review_init/search_log/screen/extract/status`。
  34 项测试通过。核心防线：无理由的 exclude 被拒绝；PRISMA 数字来自日志。
- **CDP 桥（阶段 D 的基础）**：`packages/adapters/src/cdp.js`，零依赖
  （Node 24 内置 WebSocket）。含验证码/登录墙检测——检测到就停下，不绕过。
  28 项协议测试 + **10 项真实 Edge 端到端测试**通过
  （独立实例、data: URL、无登录、不触碰真实网站）。
- 工具 `rd_browser_read` 已注册，读取当前标签页可见文本并记录审计日志。
- 真实工作流：ClawsGO 完整页面已抓（725KB），设计拆解见本文第 1 节。
- 全量测试：**1015 项通过**。

### 下一步

- 阶段 B：ClinicalTrials.gov（实测对 SAR 返回 0 条——它是医学库，只对合适主题有价值）、
  WoS Starter / Springer OA（需用户提供 key）。
- 阶段 C：PRISMA 图 / forest plot / LaTeX 骨架。
- 阶段 D：CDP 工具在真实 IEEE/CNKI 页面的合规使用（用户已登录、指定条目）。

## 6. 当前下一步

继续阶段 B→C→D，不因完成单块而停下。
