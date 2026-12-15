# 探针 s3-probe-lint：v1 论证 lint 在真实论文文本上的表现（反向样本）

- 日期：2026-12-15
- 环境：Node v24.14.0；直接 `import` `packages/core/src/lint.js`（未改代码）
- 输入：`_holdout/*.txt`（3 篇论文纯文本，已被 .gitignore；未复制进 research/）
- 方法：按空白行切段，只保留 `trim().length > 200` 的块；对每段调 `analyseParagraph`；统计 `verdict` 与每条 finding 的 `rule`；再对 Attention 全文调 `diagnoseDocument`（默认 `gapHeading='缺口'`）。

## 结果

| 文件 | 段数 | verdict 分布 | 命中的 rule 计数 |
|---|---:|---|---|
| 1706.03762.txt（Attention） | 15 | ok 7 / weak 8 | `citation-dense-no-argument` 8；`no-judgement` 1 |
| 1810.04805.txt（BERT） | 16 | ok 3 / weak 13 | `no-judgement` 11；`citation-dense-no-argument` 7 |
| 2005.14165.txt（GPT-3） | 72 | ok 36 / weak 36 | `no-judgement` 36 |

- `diagnoseDocument(Attention 全文)` → `sections.length === 1`（标题被识别成 `"(开头)"`），`firstAttention = {heading:"(开头)", paragraphIndex:1, reason:"这一段缺少收束判断"}`。
- 样本被标 weak 的典型开头（"Provided proper attribution is provided..." / "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding" / "Language Models are Few-Shot Learners"）说明**标题页/作者块被当成了"段"**（切段器把首块当正文）。

## 发现

1. **v1 的判断标记是中文中心的**：`JUDGEMENT_MARKERS` 是 `然而|但是|因此|所以|相比|局限|本文|…`，英文段落基本不命中；`ENUMERATION_MARKERS` 虽有 `et al.` 但主要匹配"作者+年份+动词"的中文句式。→ 真实英文文本上**大量 `no-judgement` 是规则语言不匹配，不是段落在罗列**。这与 VERIFICATION 的"用自己构造的样本调参"教训同型：**L1 规则被 L3 文本反证**。
2. **输入没有 Markdown `#` 标题时，`diagnoseDocument` 只认 1 个节**（全部内容塞进 `(开头)`）。→ v2 的 `rd_draft_review` 若接受纯文本，应先走结构提取，或明确要求 Markdown 标题。
3. **首块（论文标题/作者）会被当作段落** → 需要"非正文块"过滤，否则所有论文在 lint 下都会"缺判断"。
4. 以上说明 **lint 的"英文/中文分别评估"是 v2 的前置任务**；在此之前对英文论文谈"罗列率"没有意义。

## 复现

```js
// 临时脚本 %TEMP%\lintprobe.mjs（未入库）
import fs from "node:fs";
const mod = await import("file:///C:/Users/Administrator/Desktop/插件开发/packages/core/src/lint.js");
const text = fs.readFileSync("_holdout/1706.03762.txt", "utf8");
const paras = text.split(/\n\s*\n/).map(s => s.trim()).filter(s => s.length > 200);
for (const p of paras) console.log(mod.analyseParagraph(p).verdict);
```

## 未做/未验证

- 未做人工标注（不知道这些段落"真正"是论证还是罗列）→ 只能说明**规则的行为**（英文触发少），不能直接说准确率。
- 未测中文论文段落（本轮 `_holdout` 只有英文）。
- 未改 v1 代码（本轮只调研）。
