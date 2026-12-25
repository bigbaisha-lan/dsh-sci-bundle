---
name: literature-review
description: 做可复现的文献检索与筛选：用 rd_search 查 OpenAlex/Crossref/arXiv/Europe PMC，过滤可见、去重留痕，用 rd_review 记录 PRISMA 流程（识别→筛查→纳入/排除），再用 rd_snowball 做前后向引文扩展。
---

# 文献综述 · 检索与 PRISMA 流程

目标不是"搜到很多文献"，是**过程可复现、排除有理由、数量可重算**。

## 1. 检索

调用 `rd_search`：

- `op=search`：4 源检索（OpenAlex 主、Crossref、arXiv、Europe PMC；可选 `page` 显式翻页，不是自动穷尽），自动去重（保留 `mergedFrom`）、应用可见过滤；日志写 `queryId` 与 `retrieved_ids/deduped_ids/kept_ids/removed_ids`。
- 每个源有独立的检索词计划（`queryPlan`）：arXiv 用 `all:"term" AND …`，其余源用归一化后的自然语言；原始与改写 query 同时写入日志（`query_raw`/`query_planned`/`query_plan`）。每条记录带 `retrievedFrom`（含各源内部 `rank` 与 `queryPlanned`）、`fieldSources` 与 `metadataConflicts`；排序只是各源内部顺序的并集，**不是跨源质量排名**。
- `op=journal`：按 ISSN 逐刊查覆盖情况；`op=journal_derive`：期刊发现（须人审）。
- `op=fulltext`：按 DOI/URL 取开放获取全文（JATS/HTML/PDF 文本）；DOI 无 PMCID 时回退 OpenAlex OA/arXiv，返回每条失败原因与正文截断标记。
- `op=verify`：字段级引用核验（标题/作者/年份/DOI 比对，永不自动补 DOI）。
- `op=import`：从上次成功检索缓存（`queryId`）把选中的结果规范化为 `rd_source_add` 输入（真实题名/作者/年份/DOI 等 + provenance；不直接写台账）。未知 id 进 `failures`，不会猜元数据。

**注意**：OpenAlex 无 key 时共享额度每天约 $0.10，很快用完。`rd_search` 会返回 `budgetRemaining`；如果返回 `rate_limited` 或 `auth_required`，如实告诉用户，建议申请免费 key，不要换查询反复硬撞。

每条检索结果要保留原始 query、来源与状态（`partial` 的结果**不能**计入 PRISMA 计数）。
结果为 0 时先看 `emptyState.kind`：`no-match` 就缩窄/换同义词重试一次，仍空则明说没有匹配；`filtered-out` 检查 `topic`/`yearFrom` 或关闭过滤；`sources-unavailable` 报告来源不可用，不要写成“没有文献”。

## 2. 筛查与 PRISMA

用 `rd_review`：

- `op=init`：建立综述（slug）。
- `op=screen`：记录每条记录的纳入/排除决定；`recordId` 必须是检索日志中真实存在的 ID（可用 hitId/sourceId/DOI 等别名），否则拒绝；**排除必须写理由**（类型不符/主题不符/重复/不可得/其他）。
- `op=extract`：记录提取的要点（可选）。
- `op=status`：从日志重算各阶段计数（识别→去重→标题摘要筛查→全文→纳入）。
- `op=figure`：每次从当前日志/决定重新计算 PRISMA 并生成流程图（SVG），不读旧 `prisma.json` 快照。

计数永远从 ID 集合重算，不要手写数字。过滤可见：输出要交代"原始 N → 去重/过滤后保留 M，每类删了多少，样本若干，规则版本"；没有 ID 的旧日志会明说不可复算，不伪报 0。

## 3. 引文扩展

`rd_snowball`：

- 前向（谁引用了这篇）与后向（这篇引用了谁）。
- 种子可以是 DOI/OpenAlex id/arXiv id。
- 结果同样写入检索日志，按需再进 `rd_review`。

## 4. 入账

选中的文献用 `rd_source_add`（来源）与 `rd_passage_add`（关键段落，带页码/字符区间）写进台账；主张用 `rd_claim_add` 绑定证据。
**不要**直接把检索结果的标题当内容引用——没读过的只能当候选，不能当证据。
