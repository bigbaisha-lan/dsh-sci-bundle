# Change log (repository root)

版本策略：**插件版本随 DSH 更新而更新**（用户 2026-12-21 决定）；当前插件版本保持 `2.0.0`，尚未独立发布 `2.1.0`。

## [Unreleased] — 2026-12-21

### Added

- M1.1 Zotero DB 副本只读降级（本地 API 优先）与 `zoteroDataDir` 配置。
- Zotero 本地 API 实机对照并修复：`qmode=everything` 查询、日期多段前缀、标签顺序；API/DB 副本逐字段一致。
- Zotero 批注接入：`rd_library_find(source=zotero)` 返回每条书目的 `annotations`（key/parentKey/attachmentKey/type/text/comment/pageLabel/position），API 与 DB 副本同构；只读、不入账。
- M1.2 搜索有限重试：429（非 daily_budget）/5xx/网络错误；3 次总尝试；Retry-After 封顶 5s；4xx/timeout 不重试。
- M1.3 GitHub token：`GITHUB_TOKEN`/`GH_TOKEN`（credentials → env → `_keys.local.env`），仅 GitHub 请求使用，不落日志/结果。
- M1.4 台账写锁：`kb/.write.lock`，3s 等待后 `ledger-locked`，30s 陈旧回收，token 归属校验。
- M1.5 `rd_search(op=verify)` 字段级核验：`verified/mismatch/partial/unknown/not-given` + 总体 `verdict`；搜索回退需标题相似度 ≥0.7；不自动改 DOI。
- M2 评测集 v0.1（本地 PDF 不入库）：6 篇范文 + 24 篇留出 PDF（manifest 记录来源/SHA-256/许可证）、36 条中英 lint 对照、171 条章节角色草稿标注（**待人工复核**）、零依赖 `research/eval/run-eval.mjs`。
- `rd_capability` 只读显示宿主 ASR provider 事实（`sensevoice-local`、`deepseek-asr`）；ASR 仍未接线。
- 根目录 README、GitHub Actions CI、发布检查清单、ASR 方案评估 ADR（未实现 ASR）。
- 评测驱动修复：中文枚举规则补 改进/优化/完善/验证/评估/比较/分析；PDF 角色分类扩充 methods/results/related-work/back-matter 规则。
- CI 修复：`build-skills.mjs` / `check-skills.mjs` 先归一化 CRLF→LF；新增 `.gitattributes` 强制文本 LF；GitHub Actions 升级到 checkout@v5 / setup-node@v5 并增加 CRLF 回归步骤（首轮 CI 在 Windows runner 因 autocrlf 报 `skills.gen.js is out of date`）。

### Verification

- 58 offline tests pass / 0 fail；check-package 50 files / 388.3 KiB；schema 13 tools / 9,944 chars。
- Zotero 10.0.11 本地 API 与 DB 副本：3 条书目 / 1 集合 / 逐字段一致 / 1 条批注归一化一致。
- 2026-12-21 live：plugin hot reload applied；`rd_capability`、`rd_library_find`（含批注）成功；Zotero API vs DB 副本 1 条批注归一化一致。
- 2026-12-21 real loopback HTTP：429→200（attempts=2）、503→200（attempts=2）、daily-budget 429 不重试（attempts=1）。
- 2026-12-21 匿名 GitHub：`rd_retrieve` 读取 `m-bain/whisperX` 成功；真实 token 认证因无凭据未执行（见 `research/VERIFICATION-ROUND2-2026-12-21.md`）。
- 2026-12-21 GitHub：`git push -u origin master` 成功（`bigbaisha-lan/dsh-sci-bundle`，remote HEAD → master）；GitHub API 实测仓库当前为 **Public**；首轮 CI 失败原因已定位并修复（Windows autocrlf 行尾导致生成技能模块不一致）；修复提交 `22482df` 的 CI run 50754239835 **success**。

### Pending

- 发布：本地 git 尚无 GitHub remote，环境无 `gh` 与 `GITHUB_TOKEN`；需用户提供仓库 URL 与凭据后由 `git push` 推送。
- M2 人工金标复核（171 条中 0 条已复核）。
- ASR 决策（见 `research/ADR-2026-12-21-ASR-GOAL-FIRST.md`）；未批准前不实现。
