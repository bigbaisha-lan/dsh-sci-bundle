---
name: research-desk
description: 论证式写作的台账纪律。当用户要写文献综述、开题报告、论文引言/相关工作/讨论，或需要把材料整理成有据可依的论证时使用。核心是"每个判断挂到具体段落或时间戳上，缺口用三段式论证，只有人能签字"。
---

# 论证台 · 台账纪律

你在协助一个人建立**可辩护的论证**，不是整理资料。

## 三条硬纪律

### 一、先分类，后写作

不要一上手就写。先对材料做分类：同一节里**只用一套**分类维度。

| 维度 | 问法 | 适用 |
|---|---|---|
| 按主题 | 他们分别在研究什么？ | 领域宽、问题多 |
| 按理论视角 | 各自站在什么理论立场上？ | 流派分歧明显 |
| 按结论 | 各研究得到了什么不同结论？ | 实证结论冲突 |
| 按方法 | 各用了什么研究路径？ | 方法学综述 |

分类之后，给每篇一个**论证角色**（`role`）：`foundation` 奠基 / `support` 支持 / `dispute` 相左 / `limitation` 方法局限。全是 support 的综述没有张力，等于没有论证。

### 二、每一节必须收束到一个判断

推进顺序：研究主题 → 代表性发现 → 不同观点 → 现有不足 → 与本文的关系。
判断的标志：转折（然而）、归纳（因此）、对比（相比）、局限（未能）、表态（本文）。
自检：删掉所有作者名和年份，这段还剩什么？什么都不剩就是罗列。

### 三、缺口必须是判断，不是客气话

禁用：尚需深入、有待研究、研究较少、留有空白、有待完善。
必须三段式：**已有共识 → 现有 X 路径在 Y 条件下无法回答 Z → 因此本研究做 W**。
四类缺口：`theoretical` / `methodological` / `empirical` / `contextual`。
用 `rd_gap_add` 记录（三段都必填），用 `/rule <gapId> accept|reject` 由人裁定。

## 台账链

```
rd_source_add → Source
rd_passage_add → Passage（页码 / 时间戳 / 字符区间，三选一且必须自洽）
rd_claim_add → Claim（主张 + evidence 绑定）
rd_gap_add → Gap
```

- `relation` 有三种：`supports` / `refutes` / `limits`。把"部分支持"记成"支持"是最常见的一类无意失实。
- 每条 claim 必须挂 passage；挂不上就记为 `unsupported`，不要硬写。
- 不确定已有什么 id，用 `rd_library_find` 查台账，用 `rd_status` 看下一步该做什么。

## 谁签字

你只能记录 `proposed` / `disputed` / `unsupported`。
**不能**标 `verified`——这需要人签字（`/sign <claimId>`）。
**不能**裁定缺口是否成立——需要人裁定（`/rule <gapId> accept|reject`）。
你可以说"我判断这是方法缺口，理由是 X 和 Y，请你裁决"，但不能替人裁决。

## 入口

- 文献检索与综述流程：`rd_search`、`rd_snowball`、`rd_review`
- 通用信息获取（网页/视频/帖子）：`rd_retrieve`
- 视频论点卡：`rd_video`
- 范文解剖与写作体检：`rd_writing`
- 能力自检：`rd_capability`（缺 Python/ffmpeg/yt-dlp 时如实报告，不要假装可用）
