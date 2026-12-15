# 当前开发 vs 最初要求的 4 个功能：实现情况汇报

> 日期 2026-11-19。证据来自实际代码、测试输出与真实网络调用；证据级别沿用 `docs/VERIFICATION.md`：
> **L1** 自测断言 / **L2** 真实 API、官方文档 / **L3** 真实文件或独立标注核对。
> 没有 L2 以上证据的能力，不写成"完成"。

---

## 0. 一句话结论

**4 个功能都已实现主体，并在真实会话中注册可见；其中 3 个达到 L2–L3 证据，1 个（功能四的"从范文学写法"）核心引擎达 L3，但功能分类仍只有 L1。**
真正**没做到**的，是原设想里的"全自动中间判断层 + 全库覆盖"——这部分本轮补了 PRISMA 流程记录，但 WoS/Springer/Elsevier 源、国内期刊适配器、ASR、LaTeX 仍缺。

---

## 功能一 · 文献检索

### 已实现（有证据）
| 能力 | 工具 | 证据级别 |
|---|---|---|
| 跨库关键词检索 OpenAlex/Crossref/arXiv/EuropePMC + 独立失败 + 可复现日志 | `rd_search` `rd_search_import` | L2 |
| 结果质量过滤（剔除补充材料/数据集/勘误、主题相关性；中文 bigram） | 内部 | **L3**（真实检索样本 37 项） |
| 按 ISSN 逐刊检索 + 覆盖率报告（covered/empty/failed） | `rd_journal_search` | **L3**（真实 IEEE TGRS，42 项） |
| 数据反推期刊清单 + 质量信号过滤（h_index/CCF/DOAJ 等） | `rd_journal_derive` `rd_topic_journals` | L2–L3 |
| 引文滚雪球（前向 cites / 后向 referenced_works） | `rd_snowball` | **L3**（真实 DOI → 8 篇引用） |
| PRISMA 中间判断层：protocol / screening_log / evidence_table / prisma_counts | `rd_review_init/search_log/screen/extract/status` | L2（34 项） |
| JATS 结构化 OA 全文 | `rd_fulltext` | L2（真实 SAR 论文） |
| PRISMA / forest 图（零依赖 SVG） | `rd_figure` | L2（16 项） |

### 诚实缺口
- ✅ **WoS / Springer / Elsevier 三源已接入（2026-11-21）**：`rd_wos` / `rd_springer` / `rd_elsevier`
  已实现，四个 key 全部真实调用验证（L2）。WoS 用 `citations.count`（非过时的 timesCited）；
  Elsevier 实测 entitlement 已生效（8638 条 SAR 结果）；Springer OA 端点绿灯。
  ✅ **用户 reload 后真实会话 L3 验证完成**：三工具均可见且调用成功（WoS 3 条 / Springer OA 3 条 /
  Elsevier 8638 条命中返回 3 条），输出无 key 泄漏。
- ⚠️ **通用网页搜索不可用**（`web_search` 402 / DuckDuckGo 等替代质量不足——见 `_research/web_search对照报告.md`）。
- ⚠️ **付费墙全文进不去**（IEEE/Elsevier/Springer 正文实测 HTTP 202 空；只拿元数据摘要）。
- ⚠️ **期刊清单的"全面"无客观保证**：内置 7 本只覆盖 SAR/雷达；反推清单混噪声，必须人工确认。
- ⚠️ **无 handsearching**（按刊逐期人工过）；**无真正的去重后 title/abstract + full-text 两级逐条筛查**（PRISMA 工具已提供记录骨架，但尚未在真实课题上跑完整链路）。
- ⚠️ 本轮全量回归时 OpenAlex 免 key 共享额度触发 **HTTP 429**，live 子测试失败（非代码回归；HANDOFF.md §4 已预测）。

---

## 功能二 · 优质论文知识库

### 已实现（有证据）
| 能力 | 工具 | 证据级别 |
|---|---|---|
| 证据台账 Source/Passage/Claim/Gap，段落级引用（字符区间/页码/时间戳），内容哈希去重 | `rd_library_*` `rd_source_add` `rd_passage_add` `rd_claim_add` `rd_gap_add` | L2 |
| 阅读深度分级（stub→indexed→read→evidence）+ 论证角色标签（奠基/支持/相左/局限） | `rd_library_status` | L2 |
| "只有支持性文献写不出有张力的综述"警告 | `rd_library_status` | L2 |
| PDF 结构从**字号**提取（非猜标题） | `rd_library_import` + `pdf_structure.py` | **L3**（3 篇真实 arXiv 零误判，66 项） |
| Zotero 同步（读副本，不碰运行中 DB）/ Obsidian 只新建不覆盖（含路径穿越防护） | `rd_zotero_sync` `rd_obsidian_*` | L2 |
| 客户端可视化体检视图（规模/张力色带/阅读深度/能否开写，解析失败原样显示文本） | LedgerView | L3 解析 / L1 视觉 |
| 模型不能自签（verified 只能人写、必须有证据）；缺口只能人裁决 | 契约层强制 | L2 |

### 诚实缺口
- 台账落在工作区 `kb/`（跟随项目，不跟随插件）——跨工作区不共享（设计如此）。
- 并发写台账未测试；原子写只保证单文件不坏。
- 扫描件 PDF（无字体信息）明确不支持。

---

## 功能三 · 社交平台视频学习

### 已实现（有证据）
| 能力 | 工具 | 证据级别 |
|---|---|---|
| YouTube / B站 / 抖音 / TikTok / X / Vimeo（yt-dlp 支持的站点），平台字幕优先 | `rd_video_pack` | L2（真实 YouTube 视频 49 项） |
| 章节→语义转折→场景切换分段（非固定时长） | 视频引擎 | L2 |
| 每段配"能当论据"的画面，黑屏/纯色自动偏移重试，不拿黑屏当论据 | 视频引擎 | **L3**（真实抽帧+人工看图） |
| 时间戳定位符与论文进同一张台账 | 契约层 | L2 |

### 诚实缺口
- ⚠️ **无 ASR**：无字幕视频（如那条例 B 站视频）只抽音频，不内置转写模型。
  BM168M / Whisper 推理端点尚未接入——这是你要求我明天指导配置的那块。
- 抖音 / TikTok / X 未实测（框架支持，只用 YouTube + B站 验证）。
- 视频论点卡的 `credibility_flags` / 操作步骤等字段已设计，但只在框架层，未逐条人工核对产出质量。

---

## 功能四 · 从范文学习并撰写初稿

### 已实现（有证据）
| 能力 | 工具 | 证据级别 |
|---|---|---|
| 从 5–10 篇范文 PDF 学**论证语法**（每节立题/划界/分歧/定位/缺口/证据/局限/收束） | `rd_dissect` | **结构提取 L3**（3 篇真实论文 66 项零误判） |
| 段落节奏（句长变异、罗列比例上限）+ 缺口三段式抽取 | `rd_dissect` | L2 |
| 组装起草任务（写哪几节、配哪些证据、硬约束）；证据不足时拒绝起草 | `rd_draft_prepare` | L2 |
| 双重体检：节奏回测 + 罗列/软缺口诊断（输出偏离清单，不打分） | `rd_draft_review` | L1–L2 |
| 图表零依赖 SVG，期刊规格（Nature/Science/Cell/IEEE/PLOS/中文核心） | `rd_figure` / `figure.py` | L2（折线图等，雷达图仅实现未逐一真测） |

### 诚实缺口
- ⚠️ **功能分类的合理性只有 L1**：结构提取达 L3，但"这一节是立题还是划界"**没有人工标注基准**。
- 图表只验证了折线图；柱状/散点/热图/箱线/雷达已实现但未逐一真测。
- 引用格式（IEEE/APA/GB-T）尚未作为流水线一环接入草稿（改进方案里列为 P3）。

---

## 1. 本轮我还修了什么（不在 4 功能内，但是真实缺陷）

0. **CDP 登录墙误报（本轮最重要）**：`detectInterstitial()` 用裸 `sign in` 匹配，
   把带 "Personal Sign In" 导航的正常 IEEE 论文页误判成登录墙而停止读取。
   已改为需明确上下文 + "长正文不是登录墙"保险，加 3 项回归断言（CDP 自检 45 项全过）。
   用户重载插件后，**真实 IEEE 条目 `document/10284793` 实测读取 6000 字符正文成功**
   （标题/作者/摘要/章节/引用数 23），顶部 "Access provided by: Xihua University"。
   → **CDP 读已认证 IEEE 条目达 L3**；校园网 IP 自动认证，无需登录。

1. **CDP 隐私白名单域名错误**：旧代码写 `radarjournal.cn`（DNS 失败的猜测域名），
   实测正确的是 `radars.ac.cn`（带浏览器 UA 时 HTTP 200，约 448KB）。已修复并加 3 项回归断言。
2. **Elsevier 政策陈述过时**：旧交接说"免费 Article Retrieval API"，官网现行是"key 免费但数据需机构授权"。
   已在指南中纠正，避免你白申请。
3. `scripts/probe_campus.py` 的雷达学报探测目标同步改正；`.gitignore` 新增密钥文件排除。

---

## 1.5 按期刊检索专项验证（2026-11-19 用户要求）

对 10 本通信/计算机/AI 主流刊（IEEE TCOM/TWC/JSAC/CommMag/TC/TPAMI/TSE/TNNLS、ACM CSUR、
Artificial Intelligence）用插件同款机制 `OpenAlex filter=primary_location.source.issn` 逐刊验证：
**10/10 命中，命中数合理（3,874–18,346），样例论文领域全部正确**。证据级别 **L2**。
报告：`_research/期刊验证-10本主流刊.md`，脚本 `scripts/verify_journals_10.py`，
原始数据 `_research/journals-10-verification.json`。
边界：只验证"能否按 ISSN 定向命中"，不等于"全量收录完整"；中文刊覆盖差需走 CDP；付费墙正文不在范围内。

## 2. 总览表

| 功能 | 主体实现 | 最强证据 | 关键短板 |
|---|---|---|---|
| 一 文献检索 | ✅ | L3（检索过滤/期刊/引文/PRISMA 骨架） | WoS/Springer/Elsevier 未接；429；付费墙/网页搜索不可用 |
| 二 知识库 | ✅ | L3（PDF 结构零误判） | 并发未测；扫描件不支持 |
| 三 视频学习 | ✅ | L3（抽帧+人工看图） | **无 ASR（BM168M 待配）**；抖音/TikTok/X 未实测 |
| 补充：CDP 浏览器读 | ✅ | **L3（真实 IEEE 认证条目读正文成功）** | WoS 是否 IP 认证待确认；CNKI 未实测 |
| 四 范文与写作 | ✅ | L3（结构提取） | 功能分类仅 L1；图表未逐一真测 |

---

## 3. 下一步（按你之前答应"全量稳步实现"的顺序）

1. **你拿 key** → 我实现 `rd_wos` / `rd_springer`（凭据走 DSH credentials，不进配置）。
2. **你答 BM168M 5 问** → 我预留 HTTP 推理端点并接入 `rd_video_pack` 做 ASR。
3. **你启动 CDP Edge 并登录** → 实测 IEEE/CNKI 指定条目，补 L2/L3 证据。
4. 补 PRISMA 完整真实课题链路；功能分类人工标注基准；图表逐类真测。

三份操作指南见 `docs/guides/`；明天 09:00 我已设定提醒继续。
