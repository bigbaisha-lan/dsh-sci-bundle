# 探针 s3-probe-fts：Node 内置 SQLite / FTS5 trigram / v1 BM25 检索

- 日期：2026-12-15
- 环境：Node v24.14.0（`require("node:sqlite")` 可用；启动时有 `ExperimentalWarning: SQLite is an experimental feature and might change at any time`）
- 输入：`_holdout/*.txt`（3 篇英文论文纯文本）+ 1 条人工构造的中文段落（仅探针内存中使用，不入库）

## 1) FTS5 trigram 建库与查询

- 把三篇论文按 `\n\s*\n` 切块、只保留 >40 字符的块，共 **106** 条；另加中文段 1 条。
- 表：`CREATE VIRTUAL TABLE passage_fts USING fts5(content, content='passage', content_rowid='rowid', tokenize='trigram')`；建完 `INSERT INTO passage_fts(passage_fts) VALUES('rebuild')`。
- **耗时 2666 ms；DB 大小约 1404 KB**（含原文表；本机 SSD/桌面环境，非基准）。
- 查询 `"self-attention"` → 5 条命中（snippet 高亮 `[Self-At]`）。
- 查询 `"有源干扰"` → 1 条命中（中文可用）。
- 查询 `"polarization"` → **0 条**：`Select-String` 在三篇 txt 里也 0 次出现 → 语料确实没有该词，不是索引 bug。
- 查询 `"transformer"` → 64 次出现（Select-String）→ FTS `count(*)` 正常（用 `"transformer"` 能命中）。
- 短查询：`"有源干扰"`（4 字）命中；`"干扰"`（2 字）**0**；`"架构"`（2 字）**0**；`"form"`（4 字符）在 "transformer"/"platform" 等片段里命中 1（这是 trigram 的**子串**语义，不是词边界语义——"form" 会命中 "platform" 这类串）。
  → **FTS5 trigram 的限制：<3 字符的查询不命中**（SQLite FTS5 文档的 trigram tokenizer 语义；本轮实测与之一致）。中文 2 字词必须用 bigram tokenizer 或 LIKE 回退。

## 2) v1 自带 BM25（`packages/adapters/src/library.js::rankPassages`）

测试语料 4 条（3 条英文 + 1 条中文），查询与得分（`score` 为函数内部 BM25 简化值）：

| 查询 | 返回 |
|---|---|
| `transformer architecture` | p1: 2.87 |
| `attention layers parallel` | p2: 3.67 |
| `有源干扰 极化比` | p3: 5.06, p4: 0.65 |
| `SAR 干扰 识别` | p4: 1.78, p3: 0.97 |
| `jamming recognition` | （空） |

`tokenise()` 行为：中文 `有源干扰方法` → `['有源','源干','干扰','扰方','方法']`（bigram）；英文 `Self-Attention layers` → `['self-attention','layers']`（整词）。
→ v1 的 BM25 + 中文 bigram 对"台账内定位"可用；对词边界/子串不加区分（与 FTS5 trigram 的差异在"短词"与"子串"两处）。

## 3) 结论

- **现状可用**：v1 的"全量读 passage + BM25"在百级 passage 规模下够用；不需要 embedding。
- **可选加速**：FTS5 trigram 作为**可丢弃索引**（`.index/kb.fts.db`）可行（2.7 s / 1.4 MB 建库，106 段）；但 Node 内置 SQLite 是 **experimental**，且 <3 字符查询需要额外处理（bigram 表或 LIKE 回退）。
- **不建议**把 FTS5 作为唯一检索；保留 v1 BM25 作为默认，FTS 作为"大库加速"开关。
- 2005.14165 的 "polarization" 0 命中是一致性检查（避免把"语料无词"误报成"索引坏"）。

## 复现

临时脚本（%TEMP%，未入库）：
- `%TEMP%\ftsprobe.cjs`（FTS5 建库 + 查询）
- `%TEMP%\fts2.cjs`（短查询测试）
- `%TEMP%\rankprobe.mjs`（v1 `rankPassages` 探针）

命令：`node $env:TEMP\ftsprobe.cjs 2>&1 | Select-Object -Last 20`
