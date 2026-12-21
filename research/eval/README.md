# Research Desk M2 评测集（v0.1，2026-12-21）

> 用户 2026-12-21 批准"可以做 4 评测集"。本目录是在当前环境落地的第一版：**语料已收集、manifest 已核验、评测 harness 可运行、lint 对照 36/36 通过**；**章节角色标注仍为助手草稿（`pending-human-review`），不是人工金标**。所有指标按实际状态报告，不把预标注冒充人工标注。

## 1. 目录与数据

| 路径 | 内容 |
|---|---|
| `manifest.json` | 30 条语料元数据：id/group/arXiv id/title/authors/published/year/categories/abs/pdf URL/本地相对路径/bytes/SHA-256/pages/TOC 数量/许可证 URL 与标签/日期 |
| `corpus/model/`（本地，gitignored） | **6 篇范文 PDF**：既有 3 篇（1706.03762、1810.04805、2005.14165）+ 3 篇（2501.11378、2407.12028、2407.04051）；供 `rd_writing(op=dissect)` 使用 |
| `corpus/holdout/`（本地，gitignored） | **24 篇留出 PDF**（arXiv，均带嵌入 PDF TOC；4 篇无 TOC 的候选已跳过） |
| `annotations/sections.draft.jsonl` | **171 条**顶层章节草稿标注（24 篇，每篇最多 8 条；`reviewStatus=pending-human-review`）；含 `roleDraft`、`roleFinal`（待人工填写）、`tocIndex`、`title`、`page`、`note` 等 |
| `lint-controls.zh-en.jsonl` | **36 条**中英 lint 对照（zh 18 / en 18；段落 24 + gap 12）；人工预期 `expectedVerdict/expectedRules/expectedHardness` |
| `run-eval.mjs` | 零依赖评测 harness（Node 内置 + 本仓库源码） |
| `reports/eval-summary.json` | 最近一次完整结果（机器可读；含全部 role 不一致条目） |
| `reports/eval-report.md` | 最近一次可读报告 |
| `../../.gitignore` | 已忽略 `research/eval/corpus/`：PDF 只存本地，不进库、不进插件包 |

**语料完整性（2026-12-21 实测）**：30 条 = 范文 6 + 留出 24；总字节 **47,899,180**；size 与 SHA-256 全部匹配 manifest。PDF 约 48 MB，仅本地保存。

### 许可证记录（从 arXiv abs 页解析，2026-12-21）

| 许可证标签 | 数量 |
|---|---:|
| CC BY 4.0 | 17 |
| arXiv non-exclusive license to distribute | 10 |
| CC BY-NC-SA 4.0 | 2 |
| CC BY-SA 4.0 | 1 |

- 许可证来自各论文 `arxiv.org/abs/<id>` 页面当日的 `abs-license` 链接；arXiv 元数据会变，**任何再分发前必须重新核对**。CC BY-NC-SA 仅限非商业；arXiv non-exclusive license 不是开放再分发许可。本评测集的 PDF 只作本地学术评测，不随插件/市场包分发，也不进入 git。
- 未从 CNKI/付费墙/需要登录的来源下载；来源均为公开 arXiv（相关主题：argument mining、scientific document processing、automated peer review、research reproducibility）。

## 2. 复现方式

```powershell
cd C:\Users\Administrator\Desktop\插件开发
node research/eval/run-eval.mjs            # 使用本地已下载 PDF
node research/eval/run-eval.mjs --fetch    # 缺失 PDF 从 manifest 的 PDF URL 下载并校验 SHA-256
node research/eval/run-eval.mjs --out research/eval/reports
```

依赖：Node v24（本机可用）、系统 Python + PyMuPDF（插件 `extractPdfStructure` 需要）、本地 `research/eval/corpus/`。不安装任何 npm 包。

Harness 检查：
1. manifest 条目文件存在、bytes、SHA-256；
2. 范文集走 `extractPdfStructure` + `buildSpec`（等价 `rd_writing(op=dissect)` 的输入路径）；
3. 留出集逐篇 `extractPdfStructure`，统计 `tocAvailable`/TOC 总数/顶层数；
4. 对 `annotations/sections.draft.jsonl` 每条用 `classifyHeading(title)` 与标注比较，输出一致率、逐角色 precision/recall/F1、全部不一致条目；
5. 逐条运行 lint 对照，比较 verdict、语言分支、规则集合（gap 另比 hardness）。

## 3. 当前实测结果（2026-12-21）

| 项目 | 结果 | 说明 |
|---|---|---|
| 语料 | 30 条（6 范文 + 24 留出）；47,899,180 bytes；size/SHA 全部通过 | 见 `reports/eval-summary.json` |
| 范文 dissect | **6 used / 0 failed**；96 个 TOC/heading 节；note="基于 5 篇以上范文的 TOC 结构。" | 2 篇（1810.04805、2407.12028）无嵌入 TOC，走 heading fallback；4 篇用 TOC |
| 范文角色分布 | introduction 4 · related-work 2 · methods 9 · results 16 · other 60 · conclusion 3 · limitations 2 | 在分类规则改进后重新运行 |
| 留出 TOC 可用性 | **24/24** tocAvailable；TOC 条目 564；顶层条目 224 | 这是 PDF 书签可用性/接线检查，不是独立检测准确率（提取器本身读的就是嵌入 TOC） |
| 章节标注 | **171 条草稿**（24 篇，每篇 ≤8 个顶层节），人工已复核 0，`roleFinal` 已填 0 | 全部 `pending-human-review` |
| 草稿一致率（smoke） | 初始 **74.9% (128/171)** → 规则补全后 **90.1% (154/171)** → 再补全后 **97.1% (166/171)** | **不是官方准确率**：标注是助手关键字草稿，且同一批 171 条被用于迭代规则（已非独立 held-out test） |
| 剩余不一致 | 5 条，均为复合标题：`Results and Discussion` ×3、`Experiments and Discussion`、`Discussion and Limitations` | 规则取第一个匹配角色；需人工裁定复合标题的主角色 |
| 中英 lint 对照 | **36/36 通过**（zh 18 / en 18） | 首轮发现 1 个真实缺陷：中文枚举规则未识别"改进了"；补入 改进/优化/完善/验证/评估/比较/分析 后全通过，并加回归测试 |

### 本次评测驱动的实际代码改动（在 `research-desk/`）

- `src/core/lint.js`：`ZH_ENUMERATION` 的年份/等人句式增加学术动词 改进、优化、完善、验证、评估、比较、分析；`test/lint.test.mjs` 新增"改进"回归用例。
- `src/adapters/pdf.js`：`classifyHeading` 增加常见方法与结果标题词（framework/algorithm/architecture/…、case study/comparison/analysis/validation/…），调整 background/related-work 规则顺序，并加 back-matter 先行归 `other`（references/acknowledg/appendix/availability/ethics/…）。
- `test/pdf-heading.test.mjs`：新增 4 项分类回归测试。

## 4. 章节标注说明（人工复核流程）

`annotations/sections.draft.jsonl` 每行一条：

```json
{"id":"sec-<arxivId>-<tocIndex>","arxivId":"...","tocIndex":0,"title":"Introduction","page":1,
 "roleDraft":"introduction","labelConfidence":"high","labelMethod":"assistant-keyword-draft-v1",
 "reviewStatus":"pending-human-review","roleFinal":null,"reviewer":null,"reviewedAt":null,"reviewNote":null}
```

- 角色枚举：`introduction | related-work | methods | results | discussion | limitations | future-work | conclusion | gap | other`。
- 人工复核时：填写 `roleFinal`（不覆盖 `roleDraft`，便于审计）、将 `reviewStatus` 改为 `"human-reviewed"`、填写 `reviewer`/`reviewedAt`/`reviewNote`；若认为标题不该计分，可写 `roleFinal:"other"` 并在 `reviewNote` 说明（或按需在 harness 中增加 skip 逻辑）。
- Harness 现在优先取 `roleFinal`，未填则取 `roleDraft`；报告会显示 `reviewedHuman` 与 `roleFinalSet` 数量。
- **未完成**：171 条均尚未人工确认；5 条复合标题不一致需要裁定；若要用作正式评测，还需独立 test（人工金标或从未用于调参的新论文）。

## 5. 已知限制（必读）

1. **草稿非金标**：`roleDraft` 由助手按标题关键词生成；97.1% 是同一批数据上调规则后的 smoke 一致性，不能对外宣称"分类准确率 97.1%"。正式结论必须等待人工复核并保留独立测试集。
2. **TOC 来源同源**：24 篇留出集因带嵌入 PDF TOC 才被保留；`extractPdfStructure` 读取的正是嵌入 TOC，所以"tocAvailable 24/24 / 564 条"是可用性检查，不是 TOC 检测准确率；无 TOC 的反例目前只在范文集 2 篇（fallback 路径）出现。
3. **评测语料不是全量**：仅覆盖 4 组公开检索词下最近的 arXiv 论文（2025–2026 为主），不覆盖 CNKI/非英文期刊/付费文献；不得外推到所有学术论文。
4. **许可证**：10 篇 arXiv non-exclusive license、2 篇 CC BY-NC-SA、1 篇 CC BY-SA 4.0；未逐一复核第三方图片/表格权利；仅本地评测使用，不打包。若公开分享派生标注/PDF 前需再次法务核对。
5. **lint 对照为合成样本**：36 条为人工构造的正/反例，覆盖面有限；不是真实论文分布的精度估计。
6. **PDF 不在 git**：新环境需 `--fetch` 重新下载并校验；arXiv 若撤稿/版本变化可能导致 URL/哈希不一致（当前以 2026-12-21 版本为准，manifest 有 SHA-256）。
7. **未做**：真实人工复核、train/dev/test 正式切分、跨模型对比、verify 阈值校准、视频/ASR 评测（ASR 未批准）。

## 6. 下一步

1. 人工复核 171 条草稿角色（优先 5 条复合标题），把 `roleFinal` 填入后重跑 `run-eval.mjs`。
2. 若需要正式测试集：保留一批未参与规则调整的新论文（或人工标注的金标）作为 test，报告准确率与混淆矩阵；当前 24 篇仅作为 dev/校准语料。
3. 可扩展：无 TOC 的留出反例、中英 lint 边界样本、`rd_search(op=verify)` 20–30 条真实错配校准集（需要人工核对）。
