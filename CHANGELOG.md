# Change log (repository root)

版本策略：**插件版本随 DSH 更新而更新**（用户 2026-12-21 决定）；当前插件版本保持 `2.0.0`，尚未独立发布 `2.1.0`。

> **2026-12-21 更名**：包名 `research-desk-bundle` → **`argument-ledger-bundle`**（用户选择，展示名 Argument Ledger / 论证台；工具前缀 `rd_*` 与 locale 命名空间 `research-desk` 不变）。首个 tag/release `v2.0.0` 使用新名。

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
- `rd_capability` 只读显示宿主 ASR provider 事实（`sensevoice-local`、`deepseek-asr`）；并反映 `asr` 开关状态（off/host/endpoint）。
- 根目录 README、GitHub Actions CI、发布检查清单、ASR 方案评估 ADR（未实现 ASR）。
- 评测驱动修复：中文枚举规则补 改进/优化/完善/验证/评估/比较/分析；PDF 角色分类扩充 methods/results/related-work/back-matter 规则。
- CI 修复：`build-skills.mjs` / `check-skills.mjs` 先归一化 CRLF→LF；新增 `.gitattributes` 强制文本 LF；GitHub Actions 升级到 checkout@v5 / setup-node@v5 并增加 CRLF 回归步骤（首轮 CI 在 Windows runner 因 autocrlf 报 `skills.gen.js is out of date`）。
- `rd_video` 可选宿主本地 ASR 回退（`asr=host`，默认 off）：仅无字幕且 host-local provider ready 时，yt-dlp 下载音频→ffmpeg 转 16k mono PCM16 并按 45s 分块→逐块调用宿主 `speechToText`；输出机器转写标记与真实块边界时间（段级，非逐词），不接云、不自动 prepare/下载模型；失败块显式记录；`asr=endpoint` 仍未实现。新增 `test/asr.test.mjs` 4 项（详见 `research/ASR-HOST-FALLBACK-IMPLEMENTATION-2026-12-21.md`）。
- 自查修复：`rd_video(op=probe)` 在 `asr=host` 时误触发音频下载/转写；新增 `asrRouteFor()` 仅允许 `op=pack` 走 ASR，新增回归测试（ASR 测试现 5 项）。
- **包名更名**：package.json / cordis.patch.yml / client module id / locale 展示名 / 全代码注释 / 技能 / 当前状态文档同步改为 `argument-ledger-bundle`；`skills.gen.js` 已重建。

### Verification

- 63 offline tests pass / 0 fail；check-package 52 files / 410.3 KiB；schema 13 tools / 9,947 chars（headroom 53）；更名后热重载 `rd_capability` 成功。
- Zotero 10.0.11 本地 API 与 DB 副本：3 条书目 / 1 集合 / 逐字段一致 / 1 条批注归一化一致。
- 2026-12-21 live：plugin hot reload applied；`rd_capability`、`rd_library_find`（含批注）成功；Zotero API vs DB 副本 1 条批注归一化一致。
- 2026-12-21 real loopback HTTP：429→200（attempts=2）、503→200（attempts=2）、daily-budget 429 不重试（attempts=1）。
- 2026-12-21 匿名 GitHub：`rd_retrieve` 读取 `m-bain/whisperX` 成功；真实 token 认证因无凭据未执行（见 `research/VERIFICATION-ROUND2-2026-12-21.md`）。
- 2026-12-21 GitHub：`git push -u origin master` 成功（`bigbaisha-lan/dsh-sci-bundle`，remote HEAD → master）；GitHub API 实测仓库当前为 **Public**；首轮 CI 失败原因已定位并修复（Windows autocrlf 行尾导致生成技能模块不一致）；修复提交 `22482df` 的 CI run 50754239835 **success**；docs commit `2a9e957` 的 CI run 50755096873 **success**。
- 2026-12-21 模型 429 调查：用户看到的 429 model_busy/14003 是 DSH 宿主对 workbuddy/deepseek-v4.1-flash 的模型请求自动重试（`llm/retry`），非插件搜索重试；目标 requestId 在 1 次重试后于 15:49:19 恢复；同期 turn 25 step 35 曾 5 次耗尽并以 RATE_LIMIT 结束（详见 `research/INCIDENT-2026-12-21-MODEL-429.md`）。
- 2026-12-21 ASR 回退提交 `abc4202` 的 CI run 50756799445 **success**（62 测试通过）；最新远端 `origin/master` 与该提交同步。

### Pending

- 发布：已推送 `origin/master`（Public）；本轮创建首个 tag `v2.0.0` 与 GitHub Release（新包名 `argument-ledger-bundle`）。
- DSH 插件市场：用户决定先把仓库交给朋友使用，**由用户主动发起**再投入市场（本轮不执行）。
- M2 人工金标复核（171 条中 0 条已复核）。
- ASR 宿主本地回退已实现（默认 off）；用户同意安装 faster-whisper 或 WhisperX 并做小样本 CER/WER 对照后再接入（未执行，见 `research/ADR-2026-12-21-ASR-GOAL-FIRST.md` 第 6 节与实现记录）。
