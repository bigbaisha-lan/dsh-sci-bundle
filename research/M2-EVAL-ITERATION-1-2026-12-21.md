# M2 评测集迭代 1：语料、对照集与首批结果（2026-12-21）

> 起点：`19ef5d9`（Zotero live 对照与 ASR ADR 已提交）。用户 2026-12-21 批准"可以做 4 评测集"。
> 结论先说：**评测集 v0.1 已落地并可复跑**（6 篇范文 + 24 篇留出 PDF + 171 条章节草稿标注 + 36 条中英 lint 对照）；**171 条角色标注仍是助手草稿、不是人工金标**；评测已驱动 2 处真实代码改进（中文枚举动词遗漏、章节角色分类规则）。

## 1. 已交付文件

目录说明见 [research/eval/README.md](eval/README.md)。

- `research/eval/manifest.json`：30 条语料元数据（arXiv id、标题、作者、日期、URL、SHA-256、bytes、pages、TOC 数、许可证 URL/标签）。
- `research/eval/corpus/model/`（本地、gitignored）：**6 篇范文 PDF** = 3 篇既有（1706.03762、1810.04805、2005.14165）+ 3 篇新下载（2501.11378、2407.12028、2407.04051）。
- `research/eval/corpus/holdout/`（本地、gitignored）：**24 篇留出 PDF**，来自 arXiv API 四组检索词（argument mining / scientific document processing / automated peer review / research reproducibility）的近期结果；按"字节数 ≤8MB、有嵌入 PDF TOC 且 ≥4 条、标题去重"筛选；4 个候选因无 TOC 跳过。
- `research/eval/annotations/sections.draft.jsonl`：**171 条**顶层章节标注（24 篇 × 每篇最多 8 个顶层 TOC 条目；2603.05171 的 PDF 仅 1 个顶层书签故 1 条），全部 `reviewStatus=pending-human-review`、`reviewer=null`、`roleFinal=null`；`roleDraft` 为助手关键字草稿。
- `research/eval/lint-controls.zh-en.jsonl`：**36 条**中英 lint 对照（zh 18 / en 18；段落 24 + gap 12），人工写预期 verdict/rules（gap 另含 hardness）。
- `research/eval/run-eval.mjs`：零依赖评测 harness；支持 `--fetch`（缺失 PDF 从 manifest 下载并校验 SHA-256）、`--out`。
- `research/eval/reports/eval-report.md` 与 `eval-summary.json`：最近一次完整结果（含 5 条角色不一致明细）。
- `.gitignore`：忽略 `research/eval/corpus/`（PDF 不进 git/不进插件包）。

### 语料与许可证（实测）

- 共 30 个 PDF，**47,899,180 bytes**；文件大小与 SHA-256 全部通过 manifest 校验。
- 许可证（2026-12-21 从各 arXiv abs 页的 `abs-license` 链接解析）：CC BY 4.0 **17**、arXiv non-exclusive license to distribute **10**、CC BY-NC-SA 4.0 **2**、CC BY-SA 4.0 **1**。
- 仅本地评测使用；不随插件/市场包分发；arXiv 许可证可能变化，再分发前必须复核。未从 CNKI/付费墙/登录来源下载。

## 2. 运行结果（2026-12-21）

运行命令：`node research/eval/run-eval.mjs`（在仓库根目录）。结果摘要：

| 检查 | 结果 |
|---|---|
| 语料完整性 | 30 条 = model 6 + holdout 24；bytes 47,899,180；sizeOk=true；sha256Ok=true |
| 范文 `rd_writing(dissect)` 等价路径（extractPdfStructure + buildSpec） | **6 used / 0 failed**；96 个 sections；note = "基于 5 篇以上范文的 TOC 结构。" |
| 范文 TOC 可用性 | 4/6 有嵌入 TOC（1706.03762=22、2005.14165=32、2501.11378=13、2407.04051=26 条）；2/6 无 TOC 走 heading fallback（1810.04805 headings=2、2407.12028 headings=1） |
| 范文角色分布（改进后） | introduction 4 · related-work 2 · methods 9 · results 16 · other 60 · conclusion 3 · limitations 2 |
| 留出集 TOC 可用性 | **24/24** tocAvailable；TOC 条目 **564**；顶层条目 **224**（来源是同源嵌入书签，仅作可用性/接线检查，**不是检测准确率**） |
| 章节标注 | 171 条、24 篇；人工已复核 **0**；`roleFinal` 已填 **0**；`roleFinalSet=0` |
| 草稿一致率（smoke） | 第一轮 **74.9%（128/171）** → 第一轮补全后 **90.1%（154/171）** → 第二轮补全后 **97.1%（166/171）**（不是官方准确率） |
| 剩余不一致 | **5 条**，全部为复合标题：`Results and Discussion` ×3、`Experiments and Discussion`、`Discussion and Limitations` |
| 中英 lint 对照 | **36/36 通过**（zh 18 / en 18）；首轮 35/36，发现中文枚举规则漏"改进了"后修复 |

## 3. 评测驱动的代码改动

1. **`src/core/lint.js`**：`ZH_ENUMERATION` 的"作者+年份"句式增加动词：**改进、优化、完善、验证、评估、比较、分析**（原规则只有研究/提出/发现/认为/指出/表明/报告/证明/探讨/构建/开发/设计）。评测对照 `zh-para-07`（张三/李四/王五"改进了"）第一轮失败，修复后 36/36。
   - `test/lint.test.mjs` 新增回归用例：`Chinese enumeration regression also detects 改进/评估 style verbs`。
2. **`src/adapters/pdf.js` 的 `classifyHeading`**：
   - 增加 back-matter 先行归 `other`（reference/acknowledg/appendix/supplement/availability/code release/ethics/reproducibility/prompt/checklist/conflict 等），避免"Data and Code Release"被误归 methods；
   - `related-work` 规则移到 introduction 前，包含 background/background & related work/research progress；introduction 只保留 introduction/引言/绪论；
   - methods 增加 framework、algorithm、architecture、system overview、formulation、problem definition、preliminaries、data collection、corpus、dataset、annotation/annotat、extraction、mapping、learning、implementation、construction、operationaliz、models used、data；
   - results 增加 case study、comparison、error analysis、analysis、validation、findings、benchmark、ablation。
   - `test/pdf-heading.test.mjs` 新增 4 项回归测试（methods/results/related-work+back matter/复合标题现状）。

## 4. 重要限制（不得省略）

- **171 条 `roleDraft` 是助手关键字草稿，不是人工标注**；97.1% 是同一批 171 条在规则调整后的 smoke 一致性，而且标注本身也是助手生成的（非独立人工金标）；不能对外称"分类准确率 97.1%"。
- 24 篇留出集与规则迭代使用同一批数据，**已不是独立 test**；正式结论需要人工复核（填 `roleFinal`/`reviewStatus=human-reviewed`）并保留未参与调参的人工金标或新论文作为 test。
- 留出集保留的是"带嵌入 TOC"的论文，TOC 可用性 24/24 是选择条件与提取器同源的结果，不是 TOC 检测准确率；无 TOC 的反例目前仅在范文集 2 篇。
- lint 对照 36 条为人工构造合成样本，覆盖面有限，不是真实论文分布精度估计。
- 5 条复合标题（Results and Discussion 等）的主角色需要人工裁定；当前规则取第一个匹配角色。
- 模型集 6 篇中有 2 篇无嵌入 TOC，走字体大小 fallback；这与 `rd_writing(dissect)` 真实混合输入相符，但 fallback 质量未独立评测。
- PDF 在本地 `research/eval/corpus/`，未进 git；新环境需 `--fetch`（arXiv 若版本变化可能哈希不符）。当前 PDF 版本以 manifest SHA-256 锁定。

## 5. 验证与质量门

- `node research/eval/run-eval.mjs`：上述所有检查；结果写入 `reports/eval-summary.json` / `eval-report.md`。
- `node --test test/*.test.mjs`：**58 tests / 58 pass / 0 fail**（原 53 + lint 回归 1 + pdf-heading 4）。
- `check-package.mjs`：**50 files / 380.7 KiB**；`check-skills` 同步；`check-schema-budget` **13 tools / 9,944 chars**；TEMP 无 `rd-*`。
- 未触碰真实 `kb/`；评测脚本与数据均在 `research/eval/`（PDF 被 gitignore）。

## 6. 回滚

- 起点：`19ef5d9`。本轮改动 = `.gitignore`、`research-desk/src/core/lint.js`、`src/adapters/pdf.js`、`test/lint.test.mjs`、`test/pdf-heading.test.mjs`、`research/eval/`。回滚代码可 `git revert <commit>`；删除 `research/eval/corpus/` 可回收约 48MB 本地 PDF（manifest 可 `--fetch` 重建）。
- 未修改插件工具 schema/包名/版本（仍 2.0.0；版本策略随 DSH 更新）。

## 7. 下一步（同一 goal 继续）

1. 请人工复核 `sections.draft.jsonl`（171 条；优先 5 条复合标题），填 `roleFinal`、`reviewStatus: "human-reviewed"`、`reviewer`、`reviewedAt`；重跑 harness 生成人工金标结果。复核前报告仍标"草稿/smoke"。
2. 保留/扩展独立 test 语料（新论文，不参与规则调整）；视需要把 24 篇留出划成 dev/test。
3. 可补无 TOC 的留出反例、更多中英 lint 边界样本，以及 `rd_search(op=verify)` 20–30 条真实错配校准（需人工核对）。
4. ASR：等待用户回答试点三问；未批准前不改 `asr=off`。
5. 版本：等 DSH 下一次更新时统一做 engines/回归/版本更新。
