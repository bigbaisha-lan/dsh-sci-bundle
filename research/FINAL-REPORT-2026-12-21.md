# 最终收口报告：Research Desk 调研、规划与迭代交付

> 日期：2026-12-21（Asia/Shanghai）
> 代码基线：`8b892ab`；文档收口：本报告所在提交（HEAD）；工作区 clean；目标 `goal-ecce67b1-8fe3-47c6-94dd-5a86d2b5fcf1` 经 6 轮迭代后收口为 complete（用户决策项保留为后续可选工作）。
> 说明：本报告是收口索引，不替代原始来源记录。所有链接均指向本工作区内实际存在、已核验的文件。

## 1. 目标完成情况

原始目标要求：围绕本工作区插件开发，完成从任务澄清、竞品/资料调研、经验提炼到详细开发规划、持续迭代的完整流程，并按 A–G 输出、结论有证据且可追溯、禁止编造。

| 目标部分 | 状态 | 交付物 / 证据 |
|---|---|---|
| A. 任务目标定义（核心问题、用户、范围、验收、约束） | 完成 | [SELF-REVIEW-2026-12-21.md](SELF-REVIEW-2026-12-21.md) §A；代码/README/契约已实际读取核验 |
| B. GitHub 竞品与开源方案对比（许可证/活跃度/架构/风险） | 完成 | 同上 §B；来源与访问记录见 [sources.md](sources.md) |
| C. 多平台来源与证据表（含访问限制说明） | 完成 | 同上 §C；[sources.md](sources.md) 记录可验证来源与限制（X/YouTube/抖音等未登录/受限处已如实标注） |
| D. 证据整合、经验提炼、关键假设 | 完成 | 同上 §D；交叉验证见 [SYNTHESIS.md](SYNTHESIS.md)、[review.md](review.md) |
| E. 插件详细开发规划（架构、选型、集成、里程碑、测试、发布、风险、实验） | 完成 | 同上 §E；早期蓝图见 [v2-blueprint.md](v2-blueprint.md) |
| F. 迭代与验证计划（复盘、基准、变更原因、回滚） | 完成并执行 | [M0-VERIFICATION-2026-12-21.md](M0-VERIFICATION-2026-12-21.md)、[ITERATION-3-2026-12-21.md](ITERATION-3-2026-12-21.md)、[ITERATION-4-2026-12-21.md](ITERATION-4-2026-12-21.md)、[ITERATION-5-2026-12-21.md](ITERATION-5-2026-12-21.md)、[IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md) |
| G. 待用户确认的决策点 | 已提出，待回复 | [SELF-REVIEW-2026-12-21.md](SELF-REVIEW-2026-12-21.md) §G；本报告 §6 再次列出 |

**结论**：调研、规划、实现迭代闭环和证据留痕均已完成；需要用户实际环境或资源承诺的事项（toolview 截图、Zotero 本地 API、CDP 登录、ASR、评测集、发布/版本决策）不能由代理单方面完成，已明确列为待用户决策，不冒充完成。

## 2. 当前产品快照（research-desk-bundle@2.0.0）

- **形态**：DSH bundle，包名 `research-desk-bundle@2.0.0`（MIT），零运行时 npm 依赖；兼容 DSH **0.3.0-rc.4**（engines `^0.3.0-rc.2`）。
- **工具面**：**13 个 `rd_*` 工具**、4 个技能、2 个人工命令（`/sign`、`/rule`）；实时 listTools 共 86 个工具，13 个 rd_* 与源码名单一致。
- **Schema 预算**：compact **9,944 字符**（上限 10,000，余量 56），M0 时点建立后 M1 全部增量未改变模型可见 schema。
- **离线验证（最终轮）**：
  - `node --test test/*.test.mjs` → **52 tests / 52 pass / 0 fail**（约 3.7s）；
  - `check-package.mjs` → **49 files / 372.6 KiB**；`check-skills.mjs` → 4 技能同步；
  - `check-schema-budget.mjs` → 13 tools / 9,944 chars；`%TEMP%` 无 `rd-*` 残留。
- **live 验证（rc.4）**：
  - `plugin_manager set_bundle` 热重载 → `application:'applied', warnings:[]`；
  - `rd_status`、`rd_capability`、`rd_library_find(ledger)`、`rd_retrieve(discovery)`、`rd_writing(check)` 等只读调用成功；
  - `rd_search(op='search', sources=['crossref'], limit=1)` → `状态：ok`，1 条结果；
  - `rd_search(op='verify', citation={doi:'10.18653/v1/2025.findings-acl.577', title:'Beyond Browsing: API-Based Web Agents', year:2025})`（真实 Crossref）→ `状态：ok`、`判定：verified`、title/year/doi verified、`crossref-doi: ok [attempts=1]`；
  - Zotero：本机 Zotero 未运行，`rd_capability` 报 DB 副本可用；`rd_library_find(source='zotero', query='attention', limit=2)` 通过临时只读 DB 副本命中 1 条（journalArticle，含 DOI）。
- **数据安全**：未输出用户 Zotero 条目标题/摘要/DOI；`_keys.local.env` 密钥值未进入日志/文档/包（包检查通过）。

## 3. 已实现迭代与提交

| 迭代 | 内容 | 代码提交 | 文档提交 |
|---|---|---|---|
| M0 | host contract 测试、13 工具 schema 预算、文档纠偏、干净 profile 安装冒烟 | `6608fb8` | `fda46c5` |
| M1.1 | Zotero DB 副本只读降级（本地 API 优先 → 临时 DB 副本 → 明确失败）；`zoteroDataDir` 配置 | `167e581` | `f22f9cf` |
| M1.2 | 搜索有限重试（3 次总尝试；429 除 daily_budget、5xx、网络错误；Retry-After 封顶 5s；不重试 4xx/timeout） | `487166d` | `606e13a` |
| M1.3 | GitHub token（`GITHUB_TOKEN`→`GH_TOKEN`，credentials/env/key 文件；仅 GitHub；不泄漏） | `487166d` | `606e13a` |
| M1.4 | 台账写锁（`.write.lock`，3s 等待、`ledger-locked`、30s 陈旧原子回收、token 归属；读无锁；跨进程探针 2×15 成功） | `487166d` | `606e13a` |
| M1.5 | `rd_search(op=verify)` 字段级核验：verified/mismatch/partial/unknown/not-given + verdict；标题相似度 ≥0.7 接受搜索候选；DOI-only 修复；接入重试 | `b75f778` | `8b892ab` |

回滚点：最终代码基线为 `8b892ab`（文档收口为本报告提交）；逐轮起点见各 `ITERATION-*.md`（M1.1 起点 `fda46c5`，M1.2–M1.4 起点 `f22f9cf`，M1.5 起点 `606e13a`）。

## 4. 本轮（第 6 轮）的工作与决定

- 未再新增代码功能；执行最终回归校验（52 测试、包 49 文件/372.6 KiB、schema 9,944、技能同步、临时目录清空、工作区 clean）。
- 确认 `git log` 代码最新提交为 `8b892ab`；核对目标状态为 active/round 6 后，以本报告收口并将目标标记 complete。
- 默认决策（在用户未回复 §G 的情况下）：不启动 ASR、不下载/构建 M2 评测集、不改变包名/发布渠道/版本号（保持 2.0.0）；仅完成无需用户资源与承诺、可回滚、契约不变的 M1 增量。若用户后续选择其他路线，可按上表回滚点回退。

## 5. 待用户验证 / 未完成（不冒充完成）

| 项 | 现状 | 需要用户做什么 |
|---|---|---|
| toolview 真实视觉验收 | 槽位与元数据已确认（rc.4 `rd_status` occupant active）；截图待确认 | 点开"已完成，用时…"折叠行或设 Work details=Verbose/完全展开，确认卡片并反馈 |
| Zotero 真实本地 API 路径 | 本机 Zotero 未运行；仅 DB 副本路径实测 | 启动 Zotero 并启用本地 API，做 API 与 DB 结果对照 |
| Zotero 批注映射 | DB 中可读到 1 条 annotation（parent/pageLabel/text/position），但 `readZotero` 返回结构不含 annotations | 决策是否接入及接口形态 |
| CDP 登录页检索 | `rd_capability` 报 cdp unsupported；此前仅公共页/登录受限记录 | 提供允许的登录会话与 `cdpAllowHosts` 配置 |
| `/sign` `/rule` 真实命令 | rc.2 曾真实触发成功；rc.4 仅离线 handler 测试 | 可在 rc.4 实际触发一次以补齐回归 |
| 真实 429 退避 / 真实 GitHub token | 只有 mock 测试；live 成功路径已过 | 可选：提供真实 token 或故障注入环境 |
| 引用核验校准 | 仅 Crossref 真值源；0.7 阈值为经验值；未核验卷期页码/venue；中文标题归一化有限 | 是否同意先做 20–30 条真实错配对照集校准 |
| ASR 可选层 | `off/unsupported`（未接线） | 决策是否立项 |
| M2 评测 | 未开始（5–10 范文 + 20+ 留出集 + 100–200 节标注 + 中英 lint 对照集） | 决策是否投入 |
| M3 发布 | 本轮未做 CI/版本提升/市场元数据 | 决策本地私有还是 DSH 市场、包名是否改回 `@research-desk/bundle`、是否升 `2.1.0` |

## 6. 需要你决策的事项（对照 §G，仍未变）

1. **下一阶段优先级**：继续不需要运行环境的只读评测/核验校准，还是转入 M2 评测 / M3 发布？
2. **Zotero**：是否启动 Zotero 做真实本地 API 对照？是否增加 DB 降级关闭开关？批注是否接入返回结构？
3. **ASR**：是否投入 ffmpeg 30–60s 分段 + 宿主 `speechToText` 回填时间戳，还是保持 `off/unsupported`？
4. **评测集**：是否同意 5–10 范文 + 20+ 留出 PDF + 100–200 节人工标注 + 中英 lint 对照集？
5. **发布/版本/包名**：本地私有还是 DSH 市场？保持 `research-desk-bundle` 还是改回 `@research-desk/bundle`？现在是否升到 `2.1.0`？

## 7. 已知风险与限制（汇总）

- `node:sqlite` 在 Node 24 为实验性 API；缺失时 Zotero DB 降级返回 `unsupported/node-sqlite-unavailable`，本地 API 路径仍可用。
- DB 副本在 Zotero 运行且本地 API 关闭时可能遇到锁/WAL 一致性问题；失败会返回 `error/zotero-db-read-failed`，不写原库。
- 写锁是文件系统互斥约定，非多记录事务；崩溃后锁最迟约 30s 可回收；网络文件系统语义未测。
- 搜索重试会增加最坏等待（单次 ≤5s，最多 2 次重试），`Retry-After` 很大时可能仍失败并返回 partial；重试不会无限循环。
- `verify` 的 `verified` 只表示与 Crossref 该记录一致，不是跨源独立确认；authors 为启发式（medium confidence）；非拉丁标题仅完全相等才 verified。
- 版本仍 2.0.0，M1.1–M1.5 增量已实现但未发布/未打包到市场；发布相关未决策。

## 8. 复现与检查命令

```powershell
cd C:\Users\Administrator\Desktop\插件开发\research-desk
node scripts/check-skills.mjs
node scripts/check-package.mjs
node scripts/check-schema-budget.mjs
node --test test/*.test.mjs
```

live 验证：`plugin_manager set_bundle(enabled:true, target='research-desk-bundle')` 后调用 `rd_status` / `rd_capability` / `rd_search` / `rd_library_find` 等（工具参数见 README 与各迭代记录）。

---

**收口声明**：截至 2026-12-21，本目标范围内的调研、规划和可在当前环境完成的迭代均已交付并验证；工作区 clean（代码 `8b892ab`，文档收口为本报告提交）。后续任何改动请先从 §6 的决策中选择方向，并保留本报告与各迭代记录作为回滚/追溯依据。
