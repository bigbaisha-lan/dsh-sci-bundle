---
name: rhetoric-dissect
description: 解剖范文的论证语法而不是模仿文风：用 rd_writing(op=dissect) 从 5–10 篇范文抽结构规格，用 op=prepare 组装起草任务，用 op=review/check 做节奏回测与偏离清单。
---

# 范文解剖与写作体检

模仿 = 觉得写得好就试着写得像。问题：模型只能模仿表面特征（长句、术语密度），
而这些恰恰不是好综述的原因。

论证语法 = 抽出结构规则 → 按规则生成 → 用同样规则检验。

## 三步

1. **切结构、标功能**（`rd_writing(op=dissect)`）：输入 5–10 篇范文（PDF 优先，TOC 优先）。
   每节不只是标题关键词分类，还基于真实正文给出结构统计：`sentenceCount` 句数、`judgementCount/judgementRatio` 判断句数/比例、`judgementMeanGap`（相邻判断句的句距 = 节奏）、`enumerationCount/enumerationRatio` 罗列句比例、`softGapCount/hardGapCount` 与句样例；整体看 `rhythm`（正文节均值/范围/标准差 = 变化度）、`roleStats`、`gapTemplates`（软/硬缺口句样例）。角色仍由标题关键词启发式判定；参考文献/附录等后置部分不计入节奏统计；表格、公式、参考文献可能混入句子计数，需人回看。找不到功能标记的节可能是多余的。不足 5 篇或解析失败要如实说（`samplesFailed`、`statsNote`），不要硬编规格。
2. **组装起草**（`rd_writing(op=prepare)`）：证据不足（台账里没有"人签 `verified` + `authority=human` + 有真实证据段落"的主张）时 `status=blocked`、`ready:false`，并在 `missing[]` 说明缺什么（`no-verified-claims` 并列出候选主张；或 `evidence-passages-missing`）。满足条件时返回真实 `task`：按 `sectionHint` 分组已签主张，每条带 `claimId/text/signedBy/signedAt` 及证据（`passageId/relation/sourceId/sourceTitle/locator/quote`，长引文截到 2000 字并标 `contentTruncated`），外加 `constraints` 硬约束与 `coverage` 统计。不要绕过 prepare 自己编任务。
3. **回测与体检**（`rd_writing(op=review)` / `op=check`）：
   单段或整稿 lint，检查两类失败：退回罗列、缺口是软话。
   - 判断是**句级**检测：`however/but/但/然而` 等连接词必须与结论/对比/表态谓词出现在同一句才算；单独出现不计。汇报动词（studied / proposed / found / 研究了 / 提出了）本身不算判断。
   - 罗列检测覆盖作者-年份、年份前置、无年份、被动语态、中文无年份作者罗列；带判断的句子不计入罗列连串。
   - 软缺口在**任意段落/章节**检测（尚需/仍需/研究不足/仍然不足/还很薄弱/仍显薄弱等中文表述，及 further research is needed / remains weak|insufficient 等英文表述），不依赖标题含"缺口/gap"；硬缺口句式单独识别。命中软缺口时段落 `findings` 中出现 `rule: soft-gap`，`gap` 字段另给 `hardness`/`findings`。
   - **规则未命中不是"通过"**：为兼容旧调用保留 `verdict`（`ok|weak|regressed`；缺口为 `blocked|weak|ok`），但请读 `ruleVerdict`（`no-rule-hit|weak|regressed|empty`；整稿为 `findings|no-rule-hit`）与 `limitations`。`ruleVerdict=no-rule-hit` 只表示确定性关键词/句式规则没有命中，不做语义理解，也不能验证证据是否真的支持主张。输出是带依据的偏离清单，不是分数，不自动改写，允许人否决。

## 只学结构，不学用词

换领域还能用 = 结构；换领域不能用 = 内容。严禁抄句式、复用术语、模仿它引用哪些文献。

## 回测

拿没参与解剖的范文，用规格去写，再比：罗列段比例、判断句间隔、缺口精度、每节能否标上功能。
判据不是"读起来像不像"，是"结构指标是否在同一区间"。先看 `rhythm` 与 `gapTemplates`，再回看对应章节原文，不要只看均值。

## 三种误学

学成语气（删掉连接词段落还成立吗）、学成长度（好综述短在只说不重复的话）、
学成引用密度（引用高而判断零，是以引代论）。
