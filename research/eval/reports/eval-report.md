# Research Desk M2 评测集运行报告

- 运行时点：2026-12-21T06:45:07.367Z
- Harness：`research/eval/run-eval.mjs`

## 1. 语料完整性

- 条目：30 = 范文 6 + 留出 24；总字节 47,899,180；size 全部正确：true；SHA-256 全部正确：true
- 许可证分布（arXiv abs 页解析）：arXiv non-exclusive license to distribute 10；CC BY 4.0 17；CC BY-SA 4.0 1；CC BY-NC-SA 4.0 2
- PDF 本体只放在本地 `research/eval/corpus/`（gitignored），不进插件包；重分发前须复核许可证。

## 2. 范文集（rd_writing(dissect) 输入）

- 解析成功 6 篇、失败 0 篇；节合计 96；note：基于 5 篇以上范文的 TOC 结构。
- 角色分布（heuristic）：{"introduction":4,"related-work":2,"methods":9,"other":60,"results":16,"conclusion":3,"limitations":2}
- 逐篇：
  - 1706.03762.pdf: status=ok, pages=15, tocAvailable=true, toc=22, headings=4
  - 1810.04805.pdf: status=ok, pages=16, tocAvailable=false, toc=0, headings=2
  - 2005.14165.pdf: status=ok, pages=75, tocAvailable=true, toc=32, headings=1
  - 2501.11378.pdf: status=ok, pages=5, tocAvailable=true, toc=13, headings=2
  - 2407.12028.pdf: status=ok, pages=9, tocAvailable=false, toc=0, headings=1
  - 2407.04051.pdf: status=ok, pages=21, tocAvailable=true, toc=26, headings=3

## 3. 留出集 TOC 可用性

- 24 篇；tocAvailable 24/24；TOC 条目总数 564；顶层条目总数 224
- 说明：TOC is read from embedded PDF bookmarks by definition here; these counts are an availability/plumbing check, not detection accuracy.

## 4. 章节角色：草稿标注一致性（非人工金标）

- 标注条目 171 条，覆盖 24 篇；人工已复核 0 条，已填写 roleFinal 0 条，待人工复核 171 条。
- 标注方式：assistant-keyword-draft-v1 (pending human review)。
- 与插件 classifyHeading 的草稿一致率：97.1%（166/171）。**这不是官方准确率**，只是发现分类差异的 smoke 指标。

| role | support(draft) | precision | recall | F1 | tp/fp/fn |
|---|---:|---:|---:|---:|---|
| conclusion | 18 | 1 | 1 | 1 | 18/0/0 |
| discussion | 11 | 0.875 | 0.636 | 0.737 | 7/1/4 |
| future-work | 4 | 1 | 1 | 1 | 4/0/0 |
| introduction | 23 | 1 | 1 | 1 | 23/0/0 |
| limitations | 1 | — | 0 | 0 | 0/0/1 |
| methods | 35 | 1 | 1 | 1 | 35/0/0 |
| other | 26 | 1 | 1 | 1 | 26/0/0 |
| related-work | 22 | 1 | 1 | 1 | 22/0/0 |
| results | 31 | 0.886 | 1 | 0.939 | 31/4/0 |

- 不一致条目 5 条，完整列表见 `eval-summary.json` 的 `roles.disagreements`；前 12 条：
  - [discussion → results] 2610.40196：Results and Discussion
  - [discussion → results] 2609.39385：Results and Discussion
  - [limitations → discussion] 2605.24534：4 Discussion and Limitations
  - [discussion → results] 2602.22846：Experiments and Discussion
  - [discussion → results] 2602.17475：Results and Discussion

## 5. 中英 lint 对照集

- 用例 36（zh 18 / en 18）；通过 36/36；失败 0。
- 判定字段：verdict、语言分支、规则集合完全一致；gap 用例另核对 hardness。
- 无失败项。

## 6. 说明与下一步

- 本轮已收集 6 篇范文、24 篇留出 PDF（均有嵌入 TOC）与 36 条中英 lint 对照；`sections.draft.jsonl` 的 171 条角色标签是**助手关键字草稿**，需要人工复核后才可作为金标。
- 下一阶段：人工/评审者复核 171 条草稿角色标签；视需要把留出集拆成 dev/test；补充 TOC 缺失的反例与更多 lint 反向样本；把评测集结果接入固定回归。
