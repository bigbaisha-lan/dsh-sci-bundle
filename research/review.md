# 独立复核记录（research/review.md）

> 复核人：reviewer（独立子代理，未参与撰写）
> 日期：2026-12-15（Asia/Shanghai）
> 复核对象：`research/SYNTHESIS.md`、`research/v2-blueprint.md`、`research/universal-retrieval.md`、`research/notes/s1–s5`（含 sources）、`research/probes/*`、`research/sources.md`、`research/lean-policy.md`、`research/pitfalls-updated.md`；参照 `docs/RESTART-BRIEF.md`。
> 方法：逐文件通读 + 探针/源码对照 + 脚本计数（URL、行、引用 ID、密钥形态、链接可达性）+ 对旧 v1 源码/文档做关键事实抽查（只读，未改动任何其他文件）。

---

## 0. 复核结论

**总体判断：方向与证据骨架通过。** 五个分题均有足够来源、一级来源和视频证据；核心结论（单 bundle、顶层 `engines.dsh`、工具收敛、台账人签缺口、PDF TOC 真值、视频三个缺陷、通用获取合规拆分）在 notes/probes 中都有可核对的证据；安全红线（不绕墙、不读 cookie、密钥不进文档）在文本层面遵守。

**需修正项：12 条（P0 4 条、P1 5 条、P2 3 条）**，详见 §10。不是"推倒重来"，而是"把数字改对、把未决项写死、把丢掉的入口和风险补回"。

**最关键的 3 条：**

1. **计数口径与事实不符**：SYNTHESIS §0 写"205 个唯一 URL + 16 份探针记录"，实际合并 `sources.md` 为 202 个数据行 / 194 个唯一 URL（五份分题来源日志合计 203 个唯一 URL；`probes/` 下 14 个 `.md` 探针 + 3 个字幕文本 + `s1-yt/` 6 个文件，共 23 个文件，其中探针记录 14 份）。SYNTHESIS §1 的"字幕只覆盖 26%"与探针 `73.04/241 = 30.3%` 不符。`sources.md` 汇总声称含"S5 10 条二手"，但合并表里没有一条 S5-T/ S5-B 行。数字/合并口径必须修正或写明口径。
2. **蓝图仍有未闭合决策，且缺关键功能入口**：`SCHEMA_VERSION` 是否升级未定；ASR 是否默认关（SYNTHESIS 说"默认关"，蓝图 §7 把宿主 `speechToText` 列为默认第二级）未对齐；可选工具名单（`rd_journal_search`/`rd_figure`/`rd_fulltext`/`rd_browser_read`）未定，若全部注册则 12+4=16 > 15；`rd_review` 的 op 在 S2 笔记（`…|export`）与蓝图（`…|extract`）不一致；SYNTHESIS 的事件类型含 `import`，蓝图不含；蓝图 §4 没有"台账内查找/读取"入口（v1 的 `rd_library_find`、SYNTHESIS 认可的 BM25 在蓝图中均无落点），也没有"引用核验"和"Zotero 同步"的工具入口。
3. **风险与旧教训保留不全**：`s3` 的"并发写台账未验证"（旧坑 13）既不在 SYNTHESIS §6 也不在蓝图 §10；UI 渲染、deferLoading/真实 token、GROBID/Docling/MinerU/Marker、Zotero 本地 API 未实测等 SYNTHESIS §6 条目未进入蓝图 §10；旧坑"kbDir 默认跟随 cwd 撞源码目录"（旧坑 10）与 `.desk/retrieval` 的 30 天留存约束（YouTube ToS 数据规则）未写成蓝图条款；`verification.level='human-confirmed'` 声明"只有人能改"，但 `RetrievedItem` 不落 kb、无人工入口，机制不成立。

---

## 1. 覆盖与数量核对

计数口径：来源行按各 `sN-sources.md` 表格中带 id 的行统计；唯一 URL 用正则提取并去尾标点后去重；探针按 `research/probes/` 实际文件统计。

| 检查项 | 要求 | 实测 | 结论 |
|---|---|---|---|
| S1 来源数 | ≥10 | 17 个**来源组**（S01–S17；含本地文档/源码组与探针组；独立 URL 13 个） | 通过（但应注明"17 是来源组，不是 17 个独立 URL"） |
| S2 来源数 | ≥10 | 65 行：S01–S32（32）+ P01–P11（11）+ T01–T22（22）；另 M01–M05 为未验证 | 通过（S2 自检写"54 条"；A 段实为 32 非 22、B 段 11 非 10，自检计数偏低） |
| S3 来源数 | ≥10 | 37 行（S1–S37） | 通过 |
| S4 来源数 | ≥10 | 28 行（S4-01–S4-28） | 通过 |
| S5 来源数 | ≥10 | 正式 60 行（S1–S42 42 + P1–P4 4 + V1–V2 2 + X1–X2 2），另 T1–T12（12 二手）+ B1–B10（10 受阻） | 通过 |
| 各分题一级来源 ≥3 | ≥3 | S1：S01/S02/S09/S10；S2：S01–S32 + 实测探针；S3：S1–S37 多官方/源码/论文；S4：论文与官方 README 多；S5：S1–S42 | 通过 |
| 各分题视频或 X ≥1 | ≥1 | S1：S11（YouTube 中文字幕）；S2：T11/T13/T14（YouTube 字幕）、T18（X）；S3：S34（YouTube 字幕）；S4：S4-03/S4-27（YouTube）、S4-26（B站）；S5：V1（YouTube）、V2（B站）、X1/X2（X） | 通过；X 在 S1/S3/S4 受阻情况均已如实写明，未用标题冒充 |
| 总计唯一来源 ≥60 | ≥60 | 合并 `sources.md`：202 个数据行、194 个唯一 URL；五份分题来源日志合计 203 个唯一 URL | 通过；但 SYNTHESIS §0 的"205 个唯一 URL"**对不上**（194 或 203，取决于口径） |
| 跨平台 ≥8 类 | ≥8 类 | X、YouTube、GitHub、B站、抖音、TikTok、论文/arXiv/DOI、官方文档、官方 API/源码、博客/社区（共 10 类） | 通过（注意：抖音/TikTok 主要是条款、robots 与"受阻"探针记录，不是内容成功读取；文档也已如此标注） |
| 探针数量 | 与文内声明一致 | `probes/` 共 23 个文件：14 个探针 `.md` + 3 个字幕 `.txt` + `s1-yt/` 6 个文件（含 2 个 probe JSON） | SYNTHESIS 称"16 份探针记录"，**无明确口径且对不上**；建议改为"14 份探针记录（另有 3 份字幕文本、s1-yt 6 个脚本/数据文件）" |
| 合并来源表完整性 | s01–s05 全并 | `sources.md` 有 S1 17 + S2 70 + S3 37 + S4 28 + S5 50 行 = 202 行；**S5-T1–T12、S5-B1–B10 未并入**，但汇总写"S5 … +10 二手" | **不通过（需补）**；S4 行 id 变成 `S4-S4-01` 双前缀，沿用可读性差 |

---

## 2. 抽检：关键断言 → 证据（20+ 条）

| # | 断言（出处） | 核对到的证据 | 判定 |
|---|---|---|---|
| 1 | 旧 v1 有 35 个 `rd_*`，schema 29,249 / 92,892 字符 = 31.5%（SYNTHESIS §1 S1、§7；blueprint §1） | `probes/s1-budget.md` 表 + `s1-yt/tool-schema-cost.probe.json`（totalTools 105、rd 35、chars 29249、total 92892）；直接统计通过 | 通过 |
| 2 | 旧包 `engines.dsh` 写在嵌套 `dsh.engines`，内核不读；旧范围对 0.3.0-rc.2 semver=false（SYNTHESIS §1；blueprint §2） | `probes/s1-compat.md` §2–§3 + `compat-probe.json`；`cordis_inspect` 取到版本 0.3.0-rc.2（本复核重查） | 通过 |
| 3 | 技能双版本：仓库 2309/2504/2214 字符 vs host 内联 764/507/559 字符（SYNTHESIS §7；s1 笔记 §7） | `probes/s1-repo.md` §1 实测记录；s1 笔记 §7 | 通过 |
| 4 | 人签/人裁无入口：全仓无 sign/rule；`rd_gap_add` 硬编码 `authority:'human'`；`host/index.js:893` 用 `ruling?.status` 口径分叉（SYNTHESIS §1 S3、§7） | 本复核直接查 v1 源码：`packages/host/index.js:893` 为 `g.ruling?.status !== 'ruled'`；`:522` 为 `authority: 'human'`；全仓 grep 无 `signClaim/ruleGap/rd_claim_sign/rd_gap_rule` | 通过 |
| 5 | 旧 README 仍写"709 项"、locale 仍写"7 个工具"（SYNTHESIS §7；s1 笔记 §7） | 本复核直接读 `README.md:151,154`、`locale/zh.json:4` | 通过 |
| 6 | PDF TOC 真值：Attention Top 7/7、GPT-3 8/16、页号误差 0；发现图注误入与断行残留（SYNTHESIS §1 S3；blueprint §8） | `probes/s3-probe-pdf-structure.md` 结果表与"发现的真实问题" | 通过（"8/16"是评估脚本附录编号归一化前的值，笔记已说明） |
| 7 | v1 lint 英文中心：Attention no-judgement 1/15、BERT 11/16、GPT-3 36/72（SYNTHESIS §1；blueprint §8） | `probes/s3-probe-lint.md` 表 | 通过 |
| 8 | Zotero 本机未运行（23119 拒绝）；DB 副本 11 items / 1 annotation；`pageLabel="5217415"` 不可用（SYNTHESIS §1/§6） | `probes/s3-probe-zotero-db.md` §1–§2.2 | 通过 |
| 9 | FTS5 trigram：106 段 2.7 s / 1.4 MB；<3 字符查询不命中；`node:sqlite` experimental（SYNTHESIS §4.6） | `probes/s3-probe-fts.md` §1–§3 | 通过 |
| 10 | OpenAlex 无 key 共享 $0.10/天、约半小时用完；免费 key $1/天；search $1/1000；cursor 需 key；`timed_out` 部分结果（SYNTHESIS §1 S2；blueprint §5） | `probes/s2-api-probe.md` §1.1（含响应头与 429 体）、`s2-sources.md` S01–S03 | 通过 |
| 11 | 撤回要双查：OpenAlex 撤稿通知记录 `is_retracted:false` 但 `type:'retraction'`；Crossref 有 `update-to`（SYNTHESIS §4.3；blueprint §5） | `probes/s2-api-probe.md` §1.2 | 通过 |
| 12 | Crossref `query.bibliographic` 对假标题仍返高分（32.7 / 30.0）；"Attention Is All You Need" 前 3 条是同名 2025 记录（SYNTHESIS §1 S2） | `probes/s2-api-probe.md` §2 末两条 | 通过 |
| 13 | GitHub 匿名 60 req/h、搜索 10/min、代码搜索必须认证；YouTube oEmbed/watch 页内嵌可匿名读；X oEmbed + syndication 可用（SYNTHESIS §4.4；blueprint §6） | `s5-sources.md` S7/S8 + `probes/s5-reachability.md` §2 | 通过 |
| 14 | X 搜索在 `platform_search(x)` 需 Grok 登录；TikTok oEmbed 实测返回 HTML；抖音页面为 JS 空壳（SYNTHESIS §1 S5、§6） | `probes/s5-discovery.md` §3；`probes/s5-reachability.md` §2 | 通过 |
| 15 | `web_fetch` 直连不走系统代理（`proxy:none`），Python urllib 走系统代理 200（SYNTHESIS §4.4/§6；blueprint §10.8） | `probes/s5-discovery.md` §6；`probes/s5-reachability.md` §1；`s2-network-video-probe.md` | 通过 |
| 16 | B 站匿名 `player/v2` 字幕 10/10 为空；YouTube 匿名 timedtext 0 字节/429/bot（SYNTHESIS §1 S4、§6） | `probes/s4-video-probe.md` §1.2、§3.2；`s5-reachability.md` §2 | 通过 |
| 17 | 旧视频引擎缺陷：`stderr[-2000:]` 吞场景时间戳（33 分钟视频只剩 1 帧）；64.77 s 帧 std=40.9 通过门禁但中央黑屏；`download_sections` 对 B 站无效，仍下 40,657,098 B 全片（SYNTHESIS §1 S4；blueprint §7） | `probes/s4-video-probe.md` §3.3、§3.4、§4；s4 笔记 §3.1 | 通过 |
| 18 | "字幕只覆盖 26%"（SYNTHESIS §1 S4；s4 笔记 §0） | 探针：字幕覆盖 0.64→73.04 s，视频 241 s；73.04/241 = **30.3%**（即便按 (73.04-0.64)/241 也约 30.0%） | **不通过（数值错误）**：应改为"约 30%"或"不足三分之一"；探针原文没有 26% |
| 19 | 宿主 `speechToText` 契约：`SpeechInput{audio,language}` → `Transcript{text,audioSeconds,inferenceSeconds}`，无时间戳（SYNTHESIS §1/§4.5；blueprint §7） | `s4-sources.md` S4-28（cordis_inspect 只读契约）+ s4 笔记 §2.1；未调用 `listProviders()`/`snapshot()` 已在多处标未验证 | 通过（"provider 清单/限制未验证"应继续保留） |
| 20 | CDP：9222 未监听；9333 是旧 headless 测试遗留，不应作为入口；旧 `cdp.js` 可复用（SYNTHESIS §6；blueprint §10.6） | `probes/s5-cdp.md` §1–§3 | 通过 |
| 21 | 合并来源日志有 "205 个唯一 URL"、16 份探针（SYNTHESIS §0 行 4） | `sources.md` 末"合并数据行：202 行"；脚本统计 194 个唯一 URL；五份分题日志 203 个唯一 URL；`probes/` 14 个 `.md` 探针（23 个文件） | **不通过（数字/口径不符）** |
| 22 | "旧 v1 20 套件 / 1072 项测试全绿"（s1 笔记 §10） | `docs/RESTART-BRIEF.md` 151 行"20 套件共 1072 项"；`s1-repo.md` 记 20 个 selftest 文件、"测试全绿不等于结论正确" | 通过（二手自述，已标二手） |
| 23 | 通用获取统一模型"RetrievedItem 不写 kb；verification 只有人能改 human-confirmed"（blueprint §6 L3；universal-retrieval §4） | 不写 kb 一致；但蓝图未定义"人怎么改"——唯一人入口是 `/sign` `/rule`（面向 claim/gap），RetrievedItem 又不落 kb | 部分通过（机制缺口，见 §4/§6） |

---

## 3. 矛盾与口径

| # | 议题 | 观点 A | 观点 B | 复核判定 |
|---|---|---|---|---|
| 1 | ASR 默认开关 | SYNTHESIS §3："v2 第一版可把 ASR 作为可选配置（**默认关**），等宿主 provider 限制和分段时间戳验证后再打开" | blueprint §7：优先级"平台字幕 → 宿主 `speechToText`（按 30–60 s 短段）→ 用户端点 → 明确无转录"，未写默认关；§10.5 只说验证不了再降级 | **未对齐**：蓝图需明确"v0–v2 默认关闭，仅在显式开启/验证后启用"，或删掉 SYNTHESIS 的"默认关" |
| 2 | 学术检索是否复用宿主 `paper_*` | SYNTHESIS §3 判定："不重复造检索器，但保留插件自己的审计型检索；宿主 `paper_search` 可以并存作为另一个 provider/对照…在蓝图中同时写明：学术检索工具只保留最小 1–2 个入口，内部可选调用宿主学术工具做补全/核验" | blueprint §5 只写 4 源薄适配器；全文没有把宿主 `paper_search`/`scholar_*` 写成 provider 或"补全/核验"的内部可选调用（仅 §6 发现层提了 `paper_search`） | **判定未落到蓝图 §5**：需补一句"与宿主学术工具并存/可选对照/补全"的边界，否则与 SYNTHESIS 判定不一致 |
| 3 | 常驻工具数量与可选工具 | SYNTHESIS §4.1：≤12–15；可选 `rd_journal_search`/`rd_figure`/`rd_fulltext`"作为 op 或独立低频工具二选一，默认不进常驻" | blueprint §4：12 个核心 + 一行"可选（不在默认常驻/由 op 触发）"列 4 个；并写"最终名单在实现前定稿；目标 ≤15" | **未闭合**：若 4 个可选都被注册 = 16 > 15；`rd_journal_search` 与 `rd_search(op=journal)` 重复未决（"见决策"无对应决策）；`rd_browser_read` 与 S5"并入 `rd_retrieve`"建议冲突 |
| 4 | `rd_review` 的 op 集合 | S2 笔记 §5 Q4：`op = init / log / screen / status / export` | blueprint §4 + SYNTHESIS §4.1：`op=init|log|screen|extract|status` | **不一致（export vs extract）**：实现前需统一 op 枚举 |
| 5 | 签批事件枚举 | SYNTHESIS §4.2：events `add/bind/sign/rule/import` | blueprint §3：events `add|bind|sign|rule`（无 `import`） | **不一致**：决定是否把 `import` 作为事件，或都去掉 |
| 6 | SCHEMA_VERSION | SYNTHESIS §4.2 保留 `schemaVersion`、高版本拒绝、迁移接口（未说升级） | blueprint §3："需迁移，升 SCHEMA_VERSION 或向前兼容字段" | **未决**：需明确升版本号还是纯向前兼容（change 是新增可选字段+可选 classification，理论上可不升；但需写死迁移/兼容策略） |
| 7 | `exceeds?` 字段 | S1 §9 的 dsh.client 最小声明只有 platform/exports/inject/immediately | blueprint §2："`dsh.client` 最小声明（platform web, **exceeds?** 参考 S1 §9）" | **占位/无出处**：S1 未提 `exceeds`；需核实官方字段或删除，不能留在蓝图中 |
| 8 | 状态/缺失码表 | blueprint §5 `FetchEnvelope.status`：ok/empty/rate_limited/auth_required/blocked/timeout/error；§6 YouTube："429 → login-required/rate_limited/no-transcript 分开" | blueprint §6 `RetrievedItem.capability.status`：ok/partial/login-required/blocked/unsupported/no-transcript/empty（无 rate_limited）；§7 视频状态：ok/bot/429/login-required/noCaptions/no-transcript | **三套词表并存**：需统一状态枚举（或明确各层映射），否则实现会各写一套 |
| 9 | `verification` 人确认 | blueprint §6 L3 + universal-retrieval §4："只有人能改 human-confirmed" | 唯一 human 入口是 `/sign <claimId>`、`/rule <gapId>`；RetrievedItem 不写 kb、只存 `.desk/retrieval/`（可删） | **机制不成立**：需定义"人在哪一步、通过什么入口把 RetrievedItem 标为 human-confirmed"（或删掉该字段，统一到 Source/Passage 的人签规则） |
| 10 | 台账内检索 | SYNTHESIS §3："默认沿用 BM25 + 中文 bigram；FTS5 可选"；v1 有 `rd_library_find` | blueprint 全文 **0 次** BM25 / `rd_library_find`；工具表无台账查找/读取入口（`rd_status` 只给健康度/计数） | **功能缺口**：模型写入后如何查回 passage/claim 正文？需补 `rd_library_find`（或 `rd_status(op=find)`）并写明 BM25 口径 |
| 11 | 引用核验 | blueprint §5 有"引用核验：字段级比对…永不自动补 DOI"；SYNTHESIS §4.3 同 | 工具表 5 个检索/流程工具均无"核验"op；`rd_search` op = search/import/journal/derive，`rd_review` 是 PRISMA | **缺入口**：需在 `rd_search` 或独立 op 中定义（例如 `rd_search(op=verify)`）或写明由宿主 `reference_verify`/`paper_cite` 承担 |
| 12 | Zotero 路线 | SYNTHESIS §3/§4.6 + blueprint §8：本地 API 只读优先、DB 副本降级、不写 Zotero；v1 有 `rd_zotero_sync` | blueprint §4 无 Zotero 工具；§8 只在"写作/评估规格"给路线，SYNTHESIS 把"Zotero 本地 API"放在 v4 里程碑 | **缺入口且里程碑不一致**：谁把 Zotero item 读进台账？是 `rd_source_add` 手动还是提供 `rd_zotero_sync`（后置）？需明确 |
| 13 | 里程碑位置 | SYNTHESIS §5 给出 v0–v4 里程碑表（含每个版本闭环与依赖） | blueprint 只有 §11 对 v0 的描述 + "再按 v1→v4 推进"；没有完整版本闭合/验收表 | **蓝图缺完整里程碑表**：建议把 SYNTHESIS §5 表纳入蓝图或明确引用并固定 |
| 14 | 精简指标（schema 预算） | lean-policy §2.14："新增/修改后统计 `Tool.listTools` schema 字符量，目标 ≤10,000（待实测校准）" | blueprint §1 成功标准 3 只说"总 schema 字符量显著低于 v1（29,249 字符）"；未写 ≤10,000 | **口径不一致**：蓝图应写数值预算或明确"预算以 lean-policy 为准" |
| 15 | kbDir 默认值 | 旧坑 10（RESTART-BRIEF §5.3）：默认 `kbDir` 跟随 cwd 曾把用户数据写进源码仓库，v1 已加 `warnIfInsidePackage()`；lean-policy 反模式也列为禁止 | blueprint §2 规则："config 仅 `kbDir`（默认空=会话 cwd 下 `kb/`）"——未提包目录内警告/拒绝 | **旧坑防护未落蓝图**：需补"kbDir 在包目录内 → 警告并拒绝/需确认"条款；否则重演旧坑 |
| 16 | 档案/来源数字 | SYNTHESIS §0："205 个唯一 URL"、sources.md 汇总"202 行"、五份分题自检"54 / 17 / 37 / 28 / 60" | 实测 194（合并 URL）/203（分题 URL）/14 探针 .md；S2 自检 54 偏低；sources.md 汇总+S5 10 二手但表内无 T 行 | **计数多处不一致**（见 §1）；应统一统计口径并一次性重算 |
| 17 | 证据等级标注体系 | research/README 定义"L1/L2/L3"与"官方/源码/实测/二手"两套；S2/S3/S5 使用 L 级 | S1 主要用"官方/源码/实测/二手"（无 L 级）；S4-sources 用"官方/源码/实测/二手（一手/二手）"，S4 笔记正文用 L1/L2/L3 | **体系混用**：同一文档内两套并行，跨文档不统一；建议给出映射表（官方=源码=实测→L2/L1 按具体来源） |
| 18 | Obsidian 范围 | v1 有 `rd_obsidian_read`/`rd_obsidian_write`；S3 §1.2 建议单向投影、保留 `rd_obsidian_read` | blueprint 只在 `rd_capability` 里提 obsidian，工具表无 obsidian 工具，也没写"v2 不做/后置" | **范围未声明**：应明确删除或列为 v4 可选 |
| 19 | 视频状态与字幕状态词表 | blueprint §6 YouTube 用 `login-required/rate_limited/no-transcript`；§7 视频用 `ok/bot/429/login-required/noCaptions/no-transcript`；S4 用 `platformBlocked/noCaptions/noFfmpeg/asrUnavailable/noFrames` | 同一概念多种写法（`noCaptions` vs `no-transcript`；`429` vs `rate_limited`；`bot` vs `blocked`） | **口径未收敛**（同上 #8） |
| 20 | 通用获取 `provenanceGrade` 顺序 | S5 笔记 §4.2 JSON 枚举顺序：… public-page-html→user-session-visible→user-provided→third-party | S5 笔记 §4.1 正文写"官方 API > … > 公开页 HTML > 第三方 > 用户会话可见" | 小不一致（不影响实现，但建议统一顺序） |

---

## 4. 决策完备性 / 缺失项

### 4.1 已明确、可执行的（通过）
- 目标与成功标准（§1，6 条，含单 bundle、零运行时依赖、≤15 工具、无文档漂移、合规红线）。
- 包形态与分发（§2）：单 bundle、单 insert patch、顶层 `engines.dsh: "^0.3.0-rc.2"`、`engines.node`、`files`、`dsh-plugin` topic、凭据优先级。
- 数据流（§3）：检索→去重/过滤/日志；取回→RetrievedItem（不写 kb）→ 经 `rd_source_add/rd_passage_add` 入账；工具/slash command 只经 core 写 kb；投影→`rd_status`→toolview。
- 错误与降级面（§5 错误分类、§6 降级链、§7 视频状态、§9 反模式）与合规红线（§6 合规、§1 成功标准 6）。
- 测试与验收（§9 测试门禁，§8 评估夹具阈值）与合同/不变量（§3 保留与扩展）。
- 文档/技能单一真相源与漂移测试（§2、§9）。

### 4.2 不明确、会阻塞实现（需修正）
1. **SCHEMA_VERSION**：§3"需迁移，升 SCHEMA_VERSION 或向前兼容字段"——未决定。建议：因新增均为可选字段 + 收窄 classification 必填，可**不升版本**，只做向前兼容并写迁移/拒绝规则（高版本拒绝保留）；若要升，写清旧记录迁移。
2. **ASR 默认开关**：SYNTHESIS 说"默认关"，蓝图把它列默认链第二级；需二选一并写入 `rd_capability`/配置项（建议：v0–v2 默认关，显式开启才调用宿主 `speechToText`，且 provider 清单验证后再打开）。
3. **常驻工具终稿**：4 个可选工具是否注册？若全注册 16 > 15；`rd_journal_search` 作为 `rd_search(op=journal)` 还是独立工具未定（"见决策"无对应决策）；`rd_browser_read` 应删（S5 已建议并入 `rd_retrieve`）。
4. **缺失入口**：
   - 台账内查找/读取（v1 `rd_library_find`；SYNTHESIS 的 BM25 口径）在蓝图无落点；
   - 引用核验（§5 有规格，§4 无 op/工具）；
   - Zotero 同步/导入（路线有、入口无；与 v4 里程碑的关系未定）；
   - `rd_check_paragraph`/`rd_check_manuscript` 归并去向未说明（S1 §3 审计"保留"；SYNTHESIS §4.1 的"台账核心 4"里没有它们；若并入 `rd_writing(op=review)` 应写明支持单段与整稿）。
5. **`exceeds?`（§2）**：无出处字段占位，需查官方 manifest 或删掉。
6. **`rd_review` op 冲突**：S2 `…|export` vs 蓝图 `…|extract`，需统一。
7. **事件枚举**：`import` 是否作为 events 类型未定（SYNTHESIS 有、蓝图无）。
8. **状态词表统一**：见 §3 #8/#19；需要一张统一状态表（层→状态→含义→缺失项）。
9. **`verification.level='human-confirmed'` 的机制**：RetrievedItem 不落 kb、无人工入口；建议删除该字段或改为"仅经 rd_source_add/rd_passage_add 入账后由人签才生效"。
10. **检索日志的写入时机/目录**：§5 写 `.desk/reviews/<slug>/search_log.json`，但 `rd_search` 若不在 review 流程中调用，slug 从哪来？默认是否写日志？需明确（建议：`rd_search` 默认写 `.desk/search_log.json` 或延后归并到 review slug，避免"没有 review 就没有日志"）。
11. **`.desk/retrieval/` 留存与清理**：RetrievedItem/raw 可能含大量页面文本；蓝图未写 TTL/清理/是否入返回值；与 YouTube API 数据"最多存 30 天"（S5-S2 引用的官方政策）未关联。建议：默认不持久化 raw 文本或 7–30 天 TTL，并写入合规段。
12. **并发/多会话**：S3 §8.10 明列"并发写台账未验证"（旧坑 13），SYNTHESIS/blueprint 都未保留；需在 §3 或 §10 写"v2 仅单写者，文件锁/冲突策略后置"。
13. **迁移/清理执行项**：蓝图 §10.1–2 提旧目录与移除旧插件，但未提 `_edge_profile` 清理（578.7 MB，S1 探针建议）、`research/` 是否入库（s1-repo 待 lead 决定）——属"重启前必须拍板"的事项，可在 §10 一并列出。
14. **里程碑表**：SYNTHESIS §5 的 v0–v4 表未进入蓝图；蓝图 §11 只描述 v0 与"按 v1→v4 推进"。建议把表嵌入蓝图或明确"以 SYNTHESIS §5 为里程碑基线"。
15. **schema 预算数值**：lean-policy ≤10,000 未写入蓝图成功标准 3。

---

## 5. 精简性检查

| 检查项 | 结果 | 说明 |
|---|---|---|
| 常驻工具数量是否自洽 | **部分通过** | 蓝图 §4 工具表：写 4 + `rd_status` 1 + `rd_search` + `rd_snowball` 2 + `rd_review` 1 + `rd_retrieve` 1 + `rd_video` 1 + `rd_writing` 1 + `rd_capability` 1 = 12；与 SYNTHESIS §4.1 和 lean-policy §2.8 的 12 一致。但可选行 4 个（`rd_fulltext`/`rd_figure`/`rd_journal_search`/`rd_browser_read`）若注册则 16 > 15；且"最终名单在实现前定稿"= 尚未定稿 |
| 工具表与正文是否一致 | **部分通过** | 蓝图 §4 与 §5–§7 基本对应；但 `rd_review` op 不一致（§3 #4）；`rd_journal_search` 在 §4 的 op 列表与"可选"行重复；`rd_browser_read` 与 S5 的合并建议冲突 |
| 是否残留 v1 冗余/死代码建议 | **通过（小幅残留）** | 明确"删除死代码（旧 figure.py 类不接线代码不移植）"；`rd_browser_read` 作为可选遗留仍需删除或并入 `rd_retrieve`；`rd_library_find` 不是冗余而是**缺失**（见 §4.2）；`engine/pdf_structure.py` 是在用代码，保留合理；但 §2 目录树只列了 PDF 的 Python 引擎，视频 `video_probe.py` 若重写/复用未在目录树体现（§7 仍需 Python/ffmpeg 探测），需补一句落点 |
| 是否真正优先复用宿主已有能力 | **通过（有两点需补）** | 发现层复用 `platform_search`/`web_search`/`multi_search`/`domain_search`；ASR 复用 `speechToText`；人签复用 `commands`；CDP 复用旧 `cdp.js`；`paper_search` 列入发现层。但（a）§5 未写宿主 `paper_search` 与 4 源适配器的关系（见 §3 #2）；（b）Zotero 未写"宿主 sqlite reader/直接读 DB"的优先级（§8 只有"node:sqlite 或宿主 sqlite reader"一句）——可接受但建议明确首选 |
| 是否把外部依赖做成可选 | **通过** | 零运行时依赖、Python/ffmpeg/yt-dlp 不入包、能力探测+降级、CDP 可选、OCR unsupported，与 S4/S5 证据一致 |
| schema 预算指标 | **未落入蓝图** | lean-policy §2.14 的 ≤10,000 字符预算只在 lean-policy，蓝图 §1 只说"显著低于 29,249"；建议写入蓝图 §1/§9 并以 `Tool.listTools` 实测校准 |
| 测试/验收最小门禁 | **通过** | 离线 `node --test`、活契约探针、真实留出集、打包检查、干净 profile 安装冒烟；评估门槛（90%/0/0、α≥0.7/acc≥0.75、≤5%/recall≥0.7）已写 |
| 不应引入的依赖/构建 | **通过** | 无 monorepo、无 35 工具全量、不动态注册/注销、不 require 宿主 Client 包、不 iframe 托管 Host 页，均与 S1/S3 证据一致 |

---

## 6. 通用信息获取专项复核

| 复核点 | 结论 | 证据/说明 |
|---|---|---|
| "像人一样"是否拆成两件事并给出合规结论 | **通过** | universal-retrieval §1 G3 表 + §2：拆成 (a) 用户本人已登录会话下的正常界面级只读交互（CDP 用户自启+登录+选标签）；(b) 绕过验证码/登录墙/反爬/伪造请求→不承诺、不实现；改用官方 API/oEmbed/RSS/研究接口/用户导入；S5 §3.2 有 ToS 原文引用（YouTube/X/TikTok/GitHub AUP） |
| 平台矩阵是否与探针一致 | **通过** | 匿名可读：GitHub REST、YouTube oEmbed+watch 页内嵌、B站 view、X oEmbed 单帖、通用网页（需代理）；需用户会话：X 搜索/时间线、抖音、TikTok、YouTube 字幕、B站登录接口/搜索签名；受限/需授权：TikTok Research（美/欧/加/巴西）、Display（授权用户自己）、X API 付费、抖音开放平台（条款正文未取到）、YouTube Data API（10,000 units/天，search.list 100/天）——与 `s5-reachability.md`/`s5-discovery.md` 逐项吻合。注意：**抖音/TikTok 需登录后读取属"页面结构/yt-dlp 报错推断"，未实测**，S5 §8.1 与 blueprint §10.11 均已标注；但 §6 矩阵本身未标"未实测"，建议在矩阵加脚注 |
| 是否有不可实现的承诺 | **通过** | 明确"图片 OCR 本机无 → unsupported（missing:['ocr']）"；无"读取图片全部信息"承诺；视频无字幕 → `no-transcript/unsupported`；"一次一个 URL，多 URL 需用户明确要求且串行"；"不批量/不穿墙"；universal-retrieval §5 明确"不承诺抖音/TikTok/X 搜索匿名可用，不承诺读取图片全部信息" |
| 统一模型是否与台账契约兼容（RetrievedItem 不写 kb） | **通过（两个补丁）** | blueprint §6 L2/L3、universal-retrieval §4/§5、S5 §4.2 一致：RetrievedItem 是中间产物（`.desk/retrieval/` 可删），不写 kb，入账走 `rd_source_add`/`rd_passage_add`；不改 Source 四实体。补丁 1：`verification.level='human-confirmed'` 无机制（§3 #9、§4.2 #9）；补丁 2：`capability.status` 缺 `rate_limited` 且与 `FetchEnvelope`/视频状态词表不一致（§3 #8） |
| CDP 边界是否明确 | **通过** | §6 L1："用户自启 Edge `--remote-debugging-port=9222 --user-data-dir=...\_edge_profile`，用户自登录并选标签；只读可见文本；默认拒绝、遇验证码/登录墙停；每 host 用户显式允许，不再用旧学术白名单全站放行"；§6 合规："不读 cookie/密码/表单值；审计日志只记元信息（URL/时间/方法/状态）；端口用完关"；§10.6："首版可先 public 层，user-session 为第二里程碑由用户验证"；Chrome 136+ 必须配 `--user-data-dir` 有官方博客证据（S23）；旧 `DEFAULT_ALLOW_HOSTS` 不直接放全站（S5 §3.1/§7.3） |
| 降级链/重试规则 | **通过（需随状态词表统一）** | §6 按平台降级链 + "每级失败记录原因，不无限重试"；S5 §7.2 重试规则（单请求最多 1 次 + 长退避；401/403/412/429 不循环；遇墙立即停；不换 UA/IP）与旧坑一致 |
| "发现层复用宿主、不新增引擎"是否成立 | **通过（有前提）** | S5 探针证明 `platform_search(github/bilibili/youtube)` 可用、`web_search` 会回退（Bing invalid→Exa）、`research` 自报 `_evidence: low`、`video_search` 结果不相关——蓝图 §6 已写"保留 engine/errors、`seenIn` 不当作多源验证、`_evidence: low` 原样显示"。前提：`web_fetch` 代理需配置且 X 搜索依赖 Grok 登录（已写 §10.8/§6） |
| 工具命名/入口 | **通过（除 `rd_browser_read` 残留）** | 仅新增 `rd_retrieve(mode=search/url/platform, scope=public/user-session)`，取回适配器不单列工具；`rd_browser_read` 作为"可选"仍留在蓝图 §4，与 S5 §5/§7.1 的"并入"建议不一致，建议删 |
| 合规引用完整性 | **通过（需补留存条款）** | ToS 原文（YouTube 禁 automated means/scraping、X 禁 crawling/scraping、TikTok 禁 automated scripts、GitHub 研究需开放获取发表、YouTube API 数据最多存 30 天）已在 S5 记录并进入 §6 合规；但蓝图未把"30 天"转成对 `.desk/retrieval/` 与 `raw` 的留存/清理条款（见 §4.2 #11）；另"不批量 >1 URL"已写 |

---

## 7. 风险与未验证项保留情况

| SYNTHESIS §6 条目 | blueprint §10 是否保留 | 说明 |
|---|---|---|
| X 帖子/搜索受阻 | 保留（§10.11） | 且 §6 矩阵已注明 |
| CDP 用户会话 9222 未监听/需配合 | 保留（§10.6） | ✓ |
| B 站字幕 10/10 空、搜索 412 | 部分（§6 矩阵提到匿名通常空；§10 未列 B 站搜索 412 的"只观测一次带 Referer 200"） | 建议把"未重复验证"补入 §10 |
| YouTube 字幕 429/bot、未验证 cookies/CDP | 部分（§10.6 CDP 泛化）；未单列"cookies 或 CDP 路径未验证" | 建议补一句 |
| 图片 OCR/VLM 不可得 | 保留（§10.10） | ✓ |
| 宿主 `speechToText` provider 清单/限制未验证 | 保留（§10.5） | ✓ |
| BM168M 未配置未测 | 仅 §7 写"待用户配置"；§10 未列 | 建议补入 §10 |
| `ToolResultNode` 结构化 output 字段路径未验证 | 保留（§10.4） | ✓ |
| Zotero 本地 API 未实测（23119 拒） | §8 提"23119 未运行/403 明说"，§10 未单列 | 建议补入 §10 |
| GROBID / Docling / MinerU / marker 未装未运行 | **未保留** | 建议补入 §10（可作为可选解析器的未验证项） |
| OpenReview/NCBI/Elsevier 配额页未读全 | **未保留** | 建议补入 §10 或注明"对 v2 核心不构成影响" |
| OpenAlex 免费额度约半小时用完 | 保留（§10.9） | ✓ |
| 平台 ToS 合法性不构成法律意见 | 保留（§10.7） | ✓ |
| `web_fetch` 代理 | 保留（§10.8） | ✓ |
| UI 渲染未验证 | **未保留** | 建议补入 §10（蓝图 §1 成功标准 1 却要求 UI 显示 locale/icon/toolview，不能只在成功标准里写、不在风险里写） |
| deferLoading / 真实 token 计量 | **未保留** | 建议补入 §10 或 §9（schema 字符≠token） |
| （SYNTHESIS §6 未列）并发写台账未验证 | **两边都无** | 来自 S3 §8.10 与 RESTART-BRIEF 旧坑 13；应补入 §10（"v2 单写者"或"需文件锁"） |
| 旧教训"测试全绿≠结论对" | 部分保留 | SYNTHESIS §2.10、lean-policy §5.27、蓝图 §9 反模式有；但蓝图 §10 未明写；建议在 §9 测试段加一句 |
| 引用违规（标题当内容/凭记忆写数据） | 基本通过 | 抽查未见"用标题推断内容"：S2 的 B 站/YouTube 视频均标元数据级/受阻；S4-26 仅凭帧（L1 目视）且声明"不是独立验证"；S5 §8/TikTok/抖音均标"推断、未实测"；`S4-03` 只用到 0–73 s 并声明后段未验证；"26%"数据错误见 §2 #18；"205/16"计数错误见 §1。**另外 S4 笔记正文几乎不按来源 ID 引用（仅 1 处 `[S4-xx]`），可追溯性弱于其他分题** |

---

## 8. 安全与隐私扫描（只写结论，不写值）

**结论：未发现任何 API key 值、token、cookie、JWT、私钥或密码的赋值/泄漏。**

- 扫描模式（不输出命中值）：`sk-*`、`AIza*`、`ghp_*`、`xox*-*`、`api_key/secret/token/password/cookie = <长串>`、JWT 三段式、`SESSDATA=<值>`。命中文件数均为 **0**。
- `token=abc`（`research/probes/s5-reachability.md`）是 X syndication 端点示例 URL 的占位参数，不是凭据。
- **出现的个人/环境信息（非密钥，但若分享/入库建议处理）**：
  - 公开创作者联系邮箱：`research/probes/s1-yt/iieUVcoPjlI.meta-summary.json`（视频描述里的公开联系邮箱，非私密数据）；
  - 探针用的占位邮箱（明示非真实信箱）：`research/probes/s2-api-probe.md`（`probe@university.edu`、`test@example.com`）；
  - 本机绝对路径/账号名（`C:\Users\Administrator\...`、`D:\lan\DeepSeek Harness\...`、`_keys.local.env` 路径与 4 个 key **名**、`~/.grok/auth.json` 路径、临时溢出文件路径 `...\AppData\Local\Temp\dsh-spill-...`）广泛出现在 `research/notes/*`、`research/probes/*`、`research/sources.md`、`research/README.md`。key **名**不是密钥值，但属环境信息；如 `research/` 入库或外发，建议统一脱敏机器路径、账号名与临时 spill 路径。
- 文档/探针中涉及 cookie/SESSDATA 的句子均为"不读/不存"的政策声明，无任何值。

---

## 9. 未完成/断链检查

| 项 | 发现 | 处理建议 |
|---|---|---|
| 占位/草稿痕迹 | `v2-blueprint.md:52` `exceeds?`；`:68` `（或 .desk? 决定：…）`；`:63` `（需迁移，升 SCHEMA_VERSION 或向前兼容字段）`；`:95` `（或独立 rd_journal_search，见决策）`（全文无"决策"章节）；`:102` "最终名单在实现前定稿" | 全部改成明确决定或删除问号/占位；"见决策"改为引用具体小节 |
| 未决标志 | SYNTHESIS §4.1 "或并入 retrieve 的 op=video，需蓝图决定"（蓝图已定：保留 `rd_video` 独立——建议回写 SYNTHESIS 消除疑问）；SYNTHESIS §4.1 的可选工具"二选一"未定 | 同步 SYNTHESIS 与蓝图 |
| 空白章节 | 未发现空白章节 | — |
| 相对链接 | 所有 notes/probes 的相对 Markdown 链接均可解析 | 通过 |
| 绝对路径链接 | `s1-plugin-design.md` 中 5 个 `D:/lan/.../app.asar/...` 链接在本机文件系统不可直接 `Test-Path`（asar 虚拟路径，属预期）；`docs/upgrade-guide/` 在本工作区不存在（是上游仓库路径，未写全路径） | 在 S1 笔记加注"asar 内路径需用 read/Electron-as-Node"（已有部分说明）；`upgrading.md` 链接改为上游完整 URL 或注明"在官方仓库 docs/upgrade-guide/" |
| 文件路径引用 | `research/README.md` 列出的文件除 `review.md`（由本复核创建）外全部存在；`sources.md`、`lean-policy.md`、`pitfalls-updated.md` 均存在 | 通过 |
| 临时产物 | 探针引用的 `%TEMP%\...` 脚本/字幕/PDF 副本已声明未入库/已清理；`probes/s1-yt/` 的 VTT 与 meta 已入库（合理） | 通过 |
| 合并来源缺行 | `sources.md` 汇总"202 行"，但 S5-T1–T12（二手）与 S5-B1–B10（受阻）未并入；汇总却声称含 S5 10 条二手 | 补行或改汇总说明 |
| 双前缀 id | 合并表中 S4 行为 `S4-S4-01` 形式 | 改单前缀（`S4-01`）或加列，提升可读性 |
| 待拍板事项 | `research/` 是否入库（s1-repo 明确"lead 决定"）；`_edge_profile/` 清理（578.7 MB）；旧插件从 desktop profile 移除（蓝图 §10.2 已写） | 在蓝图 §10 或重启清单里一次列全 |

---

## 10. 建议修正清单（按优先级，逐条可操作）

### P0（阻断蓝图定稿/会误导实现）

1. **修正计数与口径**（`SYNTHESIS.md:4`、`:22`、`sources.md` 汇总、`s2-sources.md` 覆盖自检）：把"205 个唯一 URL / 16 份探针"改为按实际统计（合并 sources.md 194 唯一 URL / 202 行；分题来源日志 203 唯一 URL；探针 14 个 `.md` + 3 字幕 + s1-yt 6 文件）并写明口径；"26%"改为"约 30%（73.04 s / 241 s）"或"不足三分之一"；S2 自检"A 段 22 / B 段 10 / ≈54"改为"32 / 11 / 65（另 M 5）"。
2. **补齐来源合并**：把 S5-T1–T12、S5-B1–B10 并入 `sources.md`（或把汇总改为"仅一级/论文/视频/X 共 50 行并入，二手与受阻见 s5-sources"）；S4 行 id 统一为单前缀。
3. **写死蓝图未决项**（`v2-blueprint.md` §2/§3/§4）：
   - 决定 SCHEMA_VERSION 升/不升并写迁移策略；
   - 统一 `rd_review` op 枚举（`extract` 还是 `export`）；
   - 决定 events 是否包含 `import`；
   - 删掉 `exceeds?` 与"见决策"占位，或补上真实字段/决策小节；
   - 明确 4 个可选工具是否注册（建议：`rd_fulltext`/`rd_figure` 作为 `rd_search`/`rd_review` 的 op 或明确"默认不注册"；`rd_journal_search` 并入 `rd_search(op=journal)`；`rd_browser_read` 删除，CDP 归 `rd_retrieve`）；
   - 明确 ASR 默认关（与 SYNTHESIS §3 对齐）或改 SYNTHESIS。
4. **补关键功能入口**：在 §4/§5/§8 写明
   - 台账内查找/读取入口（保留 `rd_library_find` 或 `rd_status(op=find)`，默认 BM25 + 中文 bigram）；
   - 引用核验入口（`rd_search(op=verify)` 或调用宿主 `reference_verify`/`paper_cite`）；
   - Zotero 同步/导入入口（`rd_zotero_sync` 后置到 v4 或作为 `rd_source_add` 的 `from=zotero`）；
   - `rd_check_paragraph`/`rd_check_manuscript` 的归并说明（`rd_writing(op=review)` 支持单段/整稿）。

### P1（影响实现一致性与可信度）

5. **统一状态/错误/缺失码表**：给出一张表覆盖 `FetchEnvelope.status`、`RetrievedItem.capability.status`、视频/字幕状态（`ok/bot/429/login-required/noCaptions/no-transcript/platformBlocked/noFfmpeg/asrUnavailable/noFrames`）与 `missing[]` 取值，明确哪些是同一状态的不同层映射（如 `429`→`rate_limited`、`bot`→`blocked`、`noCaptions`→`no-transcript` 的适用范围）。
6. **补 blueprint §10 风险清单**：加入（1）并发写台账未验证（S3 §8.10/旧坑 13）；（2）UI 渲染未验证；（3）deferLoading/真实 token 计量未验证；（4）GROBID/Docling/MinerU/Marker 未装未运行；（5）Zotero 本地 API 未实测；（6）BM168M 未配置未测；（7）B 站搜索 412 仅带 Referer 一次成功、未重复验证；（8）YouTube cookies/CDP 路径未验证；并加一句"测试全绿 ≠ 结论正确"（或引用 §9 反模式）。
7. **补旧坑防护**：在 §2/§3 加"kbDir 落在包目录内 → 警告并拒绝/需显式确认"（旧坑 10）；在 §5/§6 加"检索日志默认写入位置与无 review slug 时的落点"；在 §6 合规加"`.desk/retrieval/`、`raw` 的 TTL/清理与 YouTube API 数据留存 30 天约束"。
8. **定义/删除 `verification.level='human-confirmed'`**：RetrievedItem 不落 kb + 无人工入口，"只有人能改"无法执行；建议删掉该字段（把"已确认"留给 Source/Passage 的人签规则），或定义明确入口（例如入账后由 `/sign` 同时确认对应 passage）。
9. **把里程碑表纳入蓝图并把 schema 预算写进成功标准**：嵌入或明确引用 SYNTHESIS §5 的 v0–v4 表（每版本闭环+依赖+验收）；§1 成功标准 3 加"schema 字符预算 ≤10,000（待实现实测校准），以 `Tool.listTools` 为准"。

### P2（可读性与一致性）

10. **统一证据等级口径**：给出"官方/源码/实测/二手 → L1/L2/L3"的映射并以一张表放在 `research/README.md`；S4 笔记正文补 `[S4-xx]` 来源 ID；修正 S5 §4.1 与 §4.2 `provenanceGrade` 顺序不一致。
11. **顶层文档可读性**：`SYNTHESIS.md`、`v2-blueprint.md`、`universal-retrieval.md` 目前无任何 Markdown 链接（只写 backtick 路径）；建议把关键引用改成指向 `notes/*`、`probes/*`、`sources.md` 的链接，并修正 `docs/upgrade-guide/` 为上游完整 URL 或注明。
12. **同步 SYNTHESIS 与蓝图/补充范围声明**：把"学术检索与宿主 `paper_search`/`scholar_*` 的关系（并存、可选对照/补全）"写进蓝图 §5；在蓝图 §10 补"Obsidian（v1 两个工具）v2 删除或 v4 后置"；在 §10 补"`_edge_profile` 清理""`research/` 是否入库"两项待拍板事项；S1 的"17"标注为"17 个来源组（13 个 URL + 文档/探针组）"。

---

> 复核边界：本复核只读检查，未修改除本文件外的任何文件；未执行安装/卸载/删除；未输出任何疑似密钥值。对 asar 虚拟路径与外部 API 的实时可用性未做重新网络实测（除 `cordis_inspect` 复核运行版本为 0.3.0-rc.2 外），以现有探针记录为证据。

---

## 11. 复核问题处理记录（lead，2026-12-15 14:40 Asia/Shanghai）

复核意见已逐条处理，均在后续编辑中落地（未改本轮探针与证据文件本身）：

- **P0-1 计数口径**：`SYNTHESIS.md` 头部改为"合并 sources.md 主表 202 行 / 194 唯一 URL，五份分题合计 203 唯一 URL；S5 二手与受阻 22 行另附；14 份探针 `.md`"；`s2-sources.md` 覆盖自检改为 A 32 + B 11 + C 22 = 65 行（另 M01–M05 未验证）；S4 笔记 26% → "约 30%（73.04 s / 241 s）"；`sources.md` 文件头统计口径与汇总已重写。
- **P0-2 来源合并**：`research/sources.md` 已重新合并：S4 行 id 改为单前缀（S4-01 起）；S5-T1–T12、S5-B1–B10 共 22 行以原列附在文末；修正了合并脚本的摘要声明。
- **P0-3 蓝图未决项**：`v2-blueprint.md` 已写死：`SCHEMA_VERSION` 保持 1 不升（纯向前兼容）；`rd_review` op = `init|log|screen|extract|status|figure`（不设 export）；events 无 `import`（导入按 add 记）；删除 `exceeds?` 占位（改为对照 S1 §9 活契约确认）；明确 ASR v0–v2 默认关（配置 `asr: off|host|endpoint`）；常驻工具终稿 13 个（4 写 + rd_status + rd_search + rd_snowball + rd_review + rd_retrieve + rd_video + rd_writing + rd_library_find + rd_capability），其余全为 op；删掉 `rd_browser_read`（并入 rd_retrieve）。
- **P0-4 入口补齐**：`rd_library_find` 进入常驻（v0 即含）；引用核验 = `rd_search(op=verify)`（可复用宿主 reference_verify，实现时二选一写进 README）；Zotero = `rd_library(op=zotero)`（v4）；`rd_check_paragraph`/`rd_check_manuscript` 并入 `rd_writing(op=check)`。
- **P1-5 状态码表**：blueprint §3 新增统一状态枚举与映射表（检索/取回/媒体共用）；视频子状态作为 reason/missing 枚举值。
- **P1-6 风险清单**：blueprint §10 新增 13–19 条（并发写、UI 渲染、deferLoading/token、GROBID 等、Zotero 本地 API、BM168M/cookies、B 站 412、"测试全绿≠结论正确"）。
- **P1-7 旧坑防护**：blueprint §3 增 `kbDir` 落包目录 → 警告并拒绝写入；§5 日志默认位置（无 slug 时 `.desk/search_log.json`）；§6 合规增 `.desk/retrieval` 与 raw 的留存/TTL 与 YouTube API 30 天留存；§10 增 `_edge_profile` 清理、`research/` 是否入库待拍板、Obsidian 后置。
- **P1-8 verification 字段**：从 RetrievedItem 模型（universal-retrieval.md §4、s5 笔记 §4）删除 `verification.level=human-confirmed`；改为"RetrievedItem 不设人工确认；确认只发生在入账后的 Source/Passage/Claim 人签时"；provenanceGrade 顺序统一（官方 API > 官方 oEmbed > 官方页面内嵌 > 公开页 HTML > 用户会话可见 > 用户提供 > 第三方）。
- **P1-9 里程碑与预算**：blueprint 新增 §12 里程碑基线（v0–v4 闭环/依赖/验收）；§1 成功标准 3 改为常驻 13 + schema 预算 ≤10,000（待 Tool.listTools 实测校准）。
- **P2-10 证据等级口径**：`research/README.md` 增"用词映射"表（官方/源码/实测/论文/二手 → L1/L2/L3/线索）与来源计数口径。
- **P2-11/12 链接与同步**：blueprint §5 增加"与宿主已有学术能力的关系"；`upgrade-guide` 引用改为安装版 `references/upgrading.md`/上游 docs 并注明；universal-retrieval §4 已链接 blueprint；S1"17"在 sources.md 汇总注为"17 个来源组（13 个独立 URL + 文档/源码/探针组）"。

未处理（记录为遗留）：S4 笔记正文未逐处补 `[S4-xx]` 内联编号（来源 ID 在表内可查）；其余 P2 可读性改进不阻塞蓝图确认。
