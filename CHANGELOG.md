# Changelog

## 3.7.1 — 2026-12-28 (DSH 0.4.0-rc.1 兼容适配)

- **版本声明适配**：运行 DSH 升至 `0.4.0-rc.1` 后，原 `engines.dsh: ^0.3.0-rc.4` 触发 `incompatible-version`，插件整包被拒绝加载（`rows: []`）。按官方 `dsh-version.md` 与 `upgrading.md` 核对 `v0.3.0-rc.4` → `v0.4.0-alpha.3` 全部升级指南及 `cordis_inspect` 实时服务契约，确认本次属于 **stale declaration**（版本声明过时），没有任何 0.4.0 破坏性变更命中插件使用的表面（`tools` / `commands` / `skills` / `workingDirectory` / `web` / `credentials` / `agentDefaultModel` / `llm` / `attachments` / client `slots` / `locale` 均保持兼容）。
- `engines.dsh` 更新为 `^0.4.0-rc.1`，同步更新 `scripts/check-package.mjs` 的硬编码断言、根 README 徽章与环境要求、插件 README 与 `docs/RELEASE-NOTES.md`；顺手修正插件 README 工具表中 `rd_retrieve` 的旧描述（`browser channel serialized` → 有界并发 2 页）。
- 重载后在 DSH `0.4.0-rc.1` 实测确认 13 个工具注册、4 个技能注册与客户端 `rd_status` 视图激活（业务调用由 171 项离线测试覆盖，新会话内可直接调用）；详见 `research/V3.7.1-DSH-0.4-ADAPTATION.md`。

## 3.7.0 — 2026-12-25 (检索架构提升：按源查询计划、融合可审计、限量多平台扇出)

借鉴 UI UX Pro Max 的“多域协同检索”设计，在不牺牲证据诚信的前提下补齐三处检索架构：

- **按源查询计划（P0）**：新增 `src/adapters/query-plan.js`。四个学术源不再收到同一条原始字符串：arXiv 普通查询规划为字段化 `all:"term" AND all:"term"`（显式 `ti:`/`au:`/布尔/引号语法原样保留），OpenAlex / Crossref / Europe PMC 收到 NFKC 归一化后的自然语言 query；中文查询在 arXiv 上附带英文关键词提示。原始与改写同时写入 `queryPlanned`、检索日志（`query_raw`/`query_planned`/`query_plan`）和搜索缓存，`strategy_hash` 覆盖查询计划，保证可复现。
- **融合 provenance 与冲突可见（P1）**：`dedupeHits` 保留每条记录的 `retrievedFrom`（贡献源、该源内 1-based `rank`、产生它的 `queryPlanned`）、`fieldSources`（字段来自哪个源）与 `metadataConflicts`（标题/年份/撤稿标记分歧，不静默丢弃）；`isRetracted` 改为单调（任一源标 true 则保留撤稿标记）。`rd_search` 返回 `fusion` 统计，并明示“各源排序并集，不是跨源质量排名”。
- **限量多平台扇出（P1）**：`rd_retrieve(mode=search)` 新增 `roles`（`code`/`talks`/`clips`/`discourse`）与 `platforms` 参数，单次最多 4 个平台；微信只读按 URL、`web`/未知平台在 `plan.dropped` 里逐项说明原因。GitHub REST 走公开 API 并发通道，浏览器平台有界并发（同时最多 2 页，4 个平台分两波完成）；每平台独立超时（按 150 s 浏览器波次预算，单平台上限 60 s）、逐平台 `status`/`errors`，结果按计划分组返回并带 `durationMs`，`items` 仅按计划顺序拼接，不混合排名。
- **真机实测（2026-12-25，专用工作浏览器登录态）**：`platform-round.mjs` 9 平台搜索+详情 **8/9 pass**（GitHub、YouTube、Bilibili、X、抖音、TikTok、Facebook、微信通过；Vimeo 搜索遇 Cloudflare 人机验证 `blocked`，详情通过）；新扇出 `roles=["clips","discourse"]` **4/4 ok，总耗时 57.4 s**（TikTok 57.4 s、Facebook 24.6 s、抖音 19.0 s、X 2.4 s）；`roles=["code","talks"]` 3/4 ok（GitHub 1.5 s、YouTube 6.2 s、Bilibili 3.0 s、Vimeo `blocked`）。实测发现首版“浏览器串行 + 单平台 38 s 上限”会误杀 TikTok，已改为浏览器并发 2 + 单平台 60 s 并复测通过。
- **检索契约与空结果诊断（P1）**：`rd_search` 新增 `emptyState.kind`（`no-match` / `filtered-out` / `sources-unavailable`）与对应说明；`research-desk`、`literature-review` 两个 SKILL.md 明确“一个主意图、2–5 个实义词、零结果重试一次后明说无匹配、多平台用 roles/platforms、线索不是证据”，`skills.gen.js` 已重建并校验同步。
- **测试与验证**：新增 `test/query-plan-and-fanout.test.mjs` 11 项离线测试（全部通过）；完整套件共 178 项（171 pass / 7 skipped 真实引擎；3 项进程/PDF 工具相关测试在受限沙箱下受环境限制）。schema 预算 13 个工具 9,950/10,000 字符，仍在预算内。

## 3.6.3 — 2026-12-25 (README 重写与仓库整理)

- 按高星开源项目惯例重写仓库根 `README.md`：居中标题与状态徽章、一句话定位、能力概览表、4 步快速开始、独立的本机模型部署章节（Tier 0–3 + 可复制命令）、用法示例、文档索引、开发验证、隐私边界。详细配置与排障继续放在 `docs/`，不再把所有细节堆在首页。
- 仓库根目录整理：陈旧的 `HANDOFF-2026-12-23.md` 与早期调研资料 `_research/` 移入 `research/archive/`；根目录只保留 `README.md`、`LICENSE`、`CHANGELOG.md`、`research-desk/`、`research/`、`docs/` 与 CI 配置。
- 仅文档与目录整理，无运行时代码改动；`npm run check` 全绿，CI 通过。

## 3.6.2 — 2026-12-25 (仓库直传 / 朋友拉取版)

- 重写仓库根 `README.md` 为朋友拉取即用的入口：`git clone` 安装路径、5 分钟上手、9 平台/全模态能力速览，并新增「本机模型与可选能力（推荐按需部署）」章节：说明哪些能力需要本机模型、Tier 0–3 部署路线、硬件与磁盘估算、国内 `hf-mirror` 下载命令、`_keys.local.env` 模板与 `rd_capability` 验证方法。
- 新增 `research-desk/docs/LOCAL-MODELS.md`（随包发布）：本地 ASR / RapidOCR / 双语 CTC 强制对齐 / Ollama 与 transformers 本地 VLM 的完整分步部署、配置字段、常见报错与验证命令。
- `research-desk/README.md`、`docs/RELEASE-NOTES.md` 同步指向新指南并说明仓库拉取路径。
- 仅文档与版本号变更，无运行时代码改动；`npm run check` 全绿。

## 3.6.1 — 2026-12-25 (发布体检版)

- 发布前全面体检：9 平台探针 **9/9 PASS（退出码 0）**；167 tests / 160 pass / 0 fail / 7 skipped；schema / package 均通过。
- 打包清洁：排除 `src/adapters/__pycache__` 与 `*.pyc`（pack 58 文件、247,575 B）；无硬编码本机路径进入源码。
- 配置：`cordis.patch.yml` 补齐全部可选多模态配置默认值；`asrEnAlignModelDir` 加入插件配置解析。
- 文档：新增面向朋友的 `docs/RELEASE-NOTES.md`；`README.md` 配置表同步；`docs/DETAIL.md`、`docs/CDP-GUIDE.md`、`THIRD_PARTY_NOTICES.md` 更新到 3.6；详见 `research/RELEASE-AUDIT-2026-12-25.md`。

## 3.6.0 — 2026-12-24 (深夜): 完整中英双语强制对齐、免费对话模型 VLM 可选、平台稳定性收口

### L3 完整英文 / 中英混排强制对齐
- 新增本地英文 CTC 模型 `facebook/wav2vec2-base-960h`（360 MB，`research/asr-eval/models/align-en-ctc`，`RD_ALIGN_EN_MODEL_DIR` 配置）与中文 `align-zh-ctc` 并用；按段路由：中文段走中文模型、拉丁段走英文模型、混排段两者都跑后按时间合并。
- `align_worker.py` 文本归一化：英文/中文数字与标点按**真实读法**展开（如 `4.1` → `FOUR POINT ONE`）做 CTC Viterbi 对齐，再把时间戳映射回原文标签（`V4.1`、`100,000`），不插值伪造；修复英文模型遇中文字符的死循环。
- 实测：YouTube「Me at the zoo」纯英文 `word-aligned(wav2vec2-ctc, words=26)`；B 站中英混排 60 s `word-aligned(wav2vec2-ctc, words=201)`；单段 `DeepSeek V4.1 每日 2 亿 Token` 对齐耗时 0.3 s。

### L4 VLM 优先免费对话模型 + 可选项
- `vlmBackend`: `auto`（默认，优先免费模型）/ `host-llm` / `ollama` / `transformers` / `off`；`vlmProvider` + `vlmModel` 显式指定模型；`vlmPreferFree` 默认 true。
- 自动枚举 DSH 已配置 provider/model，优先 `workbuddy` / `free` / `flash` / `lite` / `mini` 且支持 `image` 输入的模型；实测 `workbuddy/hy4flash-free` 为首选（免费档），`rd_capability.vlm` 标注 `free-tier`。
- 过滤反代注入的运营提示行（`> [dsh-connect-workbuddy] ... 被限流 ...`），不进入画面描述与证据。

### 平台稳定性（发现 / 读取解耦 + 增量抽取）
- 登录态：抖音登录后在专用窗口稳定通过（5/5 相关），`platformHealth` 与 9 ms 快速失败保持。
- 虚拟列表：长滚动页面每一步都做增量 harvest 并合并去重（`harvestEachScroll`），避免回收前期结果；Facebook 搜索增加 `/search/posts/` 与 `/search/videos/` 回退页；预检短读不再因 2 条弱结果提前结束，而是继续完整滚动。
- 官方公开 API：oEmbed/view 遇瞬时 TLS/proxy 错误时一次有界重试（同合规端点，不重试登录/验证码门禁）。
- 严格来源门禁：宿主 `web_search` fallback 改为「全部查询词命中」+ 短语加引号，避免把 `faster` 泛词博客伪装成相关结果。
- 全层实测 9 平台：8/9 稳定通过（仅 Vimeo 搜索页 Cloudflare 质询仍为站点侧门禁，详情 oEmbed 已通过）。

### Verification
- `npm run check`: 167 tests, 160 pass, 0 fail, 7 skipped; package / schema ok.
- `rd_video(pack, YouTube jNQXAC9IVRw)` 英文 `word-aligned(26 words)` + VLM 免费模型；`rd_video(pack, Bilibili BV1LiUfzYEUT)` 混排 `word-aligned(201 words)` + OCR + VLM。

## 3.5.0 — 2026-12-24 (夜): 对话模型即 VLM + 本地 CTC 强制对齐全部落地

### L4 VLM — 直接调用 DSH 对话模型（无需另装本地视觉模型）
- `vlm.js` 新增 `host-llm` 通道：通过 `ctx.agentDefaultModel.currentSelection()` 读取当前对话模型，用 `ctx.llm.resolveModelInfo` 检查 `inputModalities` 是否含 `image`；支持时经 `ctx.attachments.saveImage` + `ctx.llm.stream` 对关键帧生成描述。当前本机实测 `workbuddy/hy4flash-free` 支持图像输入，`rd_capability.vlm: ok`，`rd_video(pack)` 4 帧真实描述已落 `frames[].vlmDescription` / `vlmEngine=host-llm` / `vlmSourceKind=model-description`。
- 模型不支持图像时如实报 `host-model-no-vision` 及 `inputModalities`，不编造描述；可用 `vlmPreferHostModel=false` 强制本地 Ollama / transformers Qwen2.5-VL。

### L3 强制对齐 — 本地 wav2vec2 CTC 模型已安装并实跑
- `align_worker.py` 实现本地 wav2vec2 CTC Viterbi 强制对齐（`local_files_only`，不下载），兼容 WhisperX；`alignment.js` 自动把本地媒体/直流转成 16 kHz WAV，并对齐 ASR 段得到真实词级时间戳（`word-aligned`）。
- 本机安装 `transformers 5.27.1` + `jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn`（1.2 GB，位于未纳管的 `research/asr-eval/models/align-zh-ctc`）；`RD_ALIGN_PYTHON`/`RD_ALIGN_MODEL_DIR` 在 `_keys.local.env` 中配置（不入库）。
- DSH 沙箱会拒绝 Python 默认 `%TEMP%` 与 HF 缓存目录，因此对齐 worker 使用受控的 `TMP/TEMP/TMPDIR/HF_HOME/HF_HUB_CACHE` 工作目录。
- 实测 `rd_video(pack, Bilibili BV1LiUfzYEUT)`：`L3 word-aligned(wav2vec2-ctc, words=343)`；局限：中文 CTC 词表会丢弃英文/数字字符，对中英混排只对齐词表内字符，绝不插值伪造。

### Verification
- `npm run check`: 166 tests, 159 pass, 0 fail, 7 skipped.
- 实测全层：`L0 ok · L1 字幕 empty(0) · L2 ASR ok[route=zh/faster-whisper-small] · L3 word-aligned(wav2vec2-ctc, words=343) · L4 帧 8 / OCR rapidocr / VLM ok(4, host-llm) · L5 融合 faster-whisper-local`。

## 3.4.0 — 2026-12-24 (晚)

### Root cause & reliability (the "ran for minutes then said not logged in" bug)
- **Session-health probe** (`src/adapters/session-health.js`): reads cookie **names only** (never values) either from the running dedicated work browser via CDP or from a short-lived copy of its SQLite cookie DB even while Edge is closed. `rd_capability.platformHealth` now reports 9-platform session readiness without launching anything.
- **Fail-fast preflight**: `searchPlatformBrowser` performs one short (~2–6 s, no scroll) first-page read and **reuses its harvest** as the first attempt when healthy (zero extra cost). For Douyin, whose search is reliably login-walled on this network, a missing session cookie (`sessionid`/`sid_tt`/`uid_tt`/`sid_guard`) fails in **9 ms** with exact diagnostics and recovery instead of minutes of scrolling.
- **`rd_retrieve(mode=session)`** now prints the exact dedicated profile directory (`<DSH_HOME>/argument-ledger/work-browser`), states that daily-browser logins do not sync there, and polls cookie names for ≤20 s to immediately confirm `sessionReady` when the user logs in.
- **No misleading "ok" leads**: host `web_search` fallback now applies the query-relevance gate; off-topic on-domain results no longer turn a gate into a fake `ok`.
- **Stability**: three consecutive live rounds **8/9 pass** (GitHub, YouTube, Bilibili, X, TikTok, Facebook, WeChat article, Vimeo); Vimeo's earlier Cloudflare challenge did not recur without any login. Douyin search remains `login_required` because the dedicated profile has 47 anonymous cookies and no login-session marker.

### Layered full-modal reading (L0–L5 — no more "two unfinished items")
- **L2 ASR language routing**: `routeAsrModel` (`asr-faster-whisper.js`) selects the local CTranslate2 model by language (`asrZhModelPath`, `asrEnModelPath`, fallback `asrModelPath`; `asrLanguageRoute=off` to disable; never downloads). `rd_video` reports `asrLanguageRoute` with detected language, model, source and whether routing was applied to the run.
- **L3 forced alignment / timestamp quality**: `src/adapters/alignment.js` + `align_worker.py` implement a real WhisperX adapter (`alignPythonPath` + local `asrAlignModelDir`, no automatic download) with honest degradation: `word-aligned` (WhisperX) → `word-engine` (existing faster-whisper word timestamps) → `segment` with explicit reason. Reported as `alignment` and in `layerReport.L3_alignment`.
- **L4 local VLM**: `src/adapters/vlm.js` + `vlm_worker.py` implement both Ollama vision (`vlmOllamaUrl`/`vlmModel`, auto-detect from `/api/tags`) and local Python `transformers` Qwen2.5-VL (`vlmPythonPath`/`vlmModelPath`). Key-frame descriptions attach to `frames[].vlmDescription` only when a local model is actually available; otherwise status is `unsupported` with setup hint, never invented.
- **L5 fusion / coverage report**: `rd_video(pack)` now returns `layerReport` covering L0 media, L1 subtitles, L2 ASR route/coverage, L3 timestamp quality, L4 frames/OCR/VLM, and L5 source priority + `ocrAvgConfidence` + `suggestedAsrHotwords` (explicitly suggested for a future second decode, not silently applied). Rendered as a compact `分层读取：` line.

### Verification
- `npm run check`: package ok; **164 tests, 157 pass, 0 fail, 7 skipped**; schema budget still within 10,000.
- Live `rd_video(pack, Bilibili BV1LiUfzYEUT)`: 31 ASR segments / 100% coverage, 8 auto frames + OCR, `L3 word-engine(faster-whisper)`, `L4 VLM unsupported`, `L5 fusion` reported.
- Live `rd_retrieve(search, douyin)`: `login_required` in 9 ms with cookie diagnostics; `rd_retrieve(session, douyin)`: `sessionReady=false` + exact dedicated profile path.

## 3.3.0 — 2026-12-24

### Added — multimodal reading (local, optional)
- **Local OCR** (`src/adapters/ocr.js`, `src/adapters/ocr_worker.py`): RapidOCR (ONNX Runtime) via a Python environment pointed to by `ocrPythonPath` / `asrPythonPath` (or `RD_OCR_PYTHON`). `rd_capability.ocr` now reports the real engine/version; missing packages stay `unsupported` with a hint, never a crash. Everything runs locally; nothing is uploaded.
- **`rd_retrieve(mode=ocr)`**: local image path or public image URL (SSRF-checked download to `.desk/retrieval/ocr/`) → OCR text + line count + average confidence; also accepts local/HTTP PDFs → page-by-page text: text-layer pages via PyMuPDF, scanned pages rendered and OCR'd (bounded by pages, `ocrPages` reported). Public-image live test: python.org logo → "python".
- **`rd_video` frame OCR**: accepted frames from `pack` carry `ocrText` / `ocrAvgConfidence`; `counts.framesWithOcr` is reported. Live: a 60 s Bilibili clip produced 8 auto frames, each with OCR text (e.g. `t=17.1s` read the redemption-success screen).
- **Scanned PDF in `rd_writing(dissect)`**: the PyMuPDF script now OCRs pages whose text layer is shorter than 20 chars before building page texts; temp dir comes from `RD_PDF_OCR_TMP` (Node-created) because the DSH sandbox may deny Python's default temp dir.

### Added — auto frame coverage
- `rd_video(pack)` without `frameTimes` now merges **real ffmpeg scene cuts** (`select='gt(scene,0.3)',showinfo`, capped scan window), chapter/turn candidates and a uniform grid via `mergeCandidateTimes` (≥6 s gap, max 10). Pure `uniformTimes`/`mergeCandidateTimes` exported and unit-tested. This also fixes a pre-existing crash (`args.frameTimes.length` when `frameTimes` was omitted).

### Fixed — access resilience / each-round pass
- **yt-dlp channel** (`src/adapters/ytdlp-channel.js`): anonymous-first for YouTube/Bilibili/Vimeo, session-first for Douyin/TikTok/X/Facebook; explicit format selectors for video/audio/stream, transcript mode; failure classifier (`human-verification`, `geo_blocked`, `login-required`, cookie-stale, `rate_limited`, `no-formats`, transient); at most 2 channels and a circuit breaker. `platform-media.js`, `media.js`, host ASR/ASR download all route through it. Sidecar `.info.json` parsed before cleanup; schema-safe `info` object; cache reuse by video id + kind.
- **Anti-bot classifier**: login-modal vocabulary (验证码登录/密码登录/获取验证码/扫码登录/…) is stripped before captcha detection, and broader login-wall phrases are recognised — Douyin search is now correctly `login_required`, not `human-verification`.
- **DOM extraction**: per-platform ready selectors, expandable-text clicks (`展开/Show more/...`), TikTok `__UNIVERSAL_DATA_FOR_REHYDRATION__` description, JSON-LD articleBody/description, line-wrapped URL restoration, Facebook visible-post cleaning (`platform-cleaned`), semantic-fallback noise rejection, relevance token gate (Latin tokens + CJK bigrams). Retries: browser search retries transient empty/timeout once with longer settle; detail retries a transient failure once.
- **Host web_search fallback**: collects sources from structured host results and markdown link blocks; on-domain leads accepted when canonicalization yields no content id (e.g. Vimeo blog pages); still labelled `search-result-lead` / `engine=host-web-search-fallback`.
- **Round probe v2** (`research/probes/platform-round.mjs`): warms the dedicated work browser first; capability-aware (WeChat article-by-URL is the only required channel for WeChat); accepts non-blind detail strategies (`platform-specific`, `structured-data`, `platform-cleaned`) and official API paths; rejects `body-text`/`semantic-fallback`; records history in `platform-round-history.jsonl`; exit 1 when any platform is degraded (use `--soft` for exploration).

### Verification (2026-12-24)
- `npm run check`: package ok, schema 9,723/10,000 (277 headroom), **160 tests, 153 pass, 0 fail, 7 skipped** (skips are real-ASR tests by design).
- Live: `rd_capability.ocr=ok (rapidocr_onnxruntime 1.2.3)`; local image OCR 35 lines; public image URL OCR ok; scanned 2-page PDF → 6,947 chars (page 1 OCR avg ~0.91); `rd_video(pack, Bilibili BV1LiUfzYEUT)` without `frameTimes` → 8 frames + OCR + 31 ASR segments 100% coverage.
- Round probe live: **7/9 pass** (GitHub, YouTube, Bilibili, X, TikTok, Facebook, WeChat article). Remaining failures are site-side gates, not plugin defects: Douyin search `login_required` (needs a one-time manual login in the dedicated work browser), Vimeo search `blocked/human-verification` (Cloudflare challenge on this IP; Vimeo detail via oEmbed still ok). Host fallback returns on-domain leads when available; it is not counted as platform search.
- Not done in this release (stated honestly): ASR language routing (zh/en provider split) and forced alignment (WhisperX/wav2vec2) were not implemented — they require model/runtime dependencies not present here; no local VLM (image descriptions) either.

## 3.2.0 — 2026-12-23

### Removed (per user request)
- WeChat/Sogou search backend (`weixin.sogou.com`, `sogou` discovery) removed; `rd_retrieve(mode=search, platform=wechat)` returns `unsupported` with a clear note. WeChat Official Article reading by `mp.weixin.qq.com/s/...` URL remains.
- Xiaohongshu, Zhihu, Weibo and Kuaishou platform definitions/canonicalizers/selectors removed. Supported platforms are now 9: GitHub, YouTube, Bilibili, X, Douyin, TikTok, Facebook, WeChat (article-by-URL), Vimeo (+ generic `web`).

### Fixed — remaining boundaries
- **YouTube media resolved**: removed the stale pinned `web_embedded,android_vr,tv` client override and muxed-only selector; yt-dlp now uses version-appropriate default clients with authorized dedicated-profile cookies and DASH video+audio merge through discovered FFmpeg. Live-verified: `jNQXAC9IVRw` downloaded as a valid 475,989-byte MP4 via `rd_retrieve(mode=media)`.
- **Transport/SSRF**: curl fallback no longer follows redirects internally (transportRequest validates every hop); adds `--max-filesize`, config-file headers (no Authorization/Cookie values in argv), protected temp files, and waits for child exit before cleanup. Native `fetch` uses manual per-hop redirect validation; generic HTTP redirects reject private hosts; Zotero local API explicitly opts into loopback.
- **Cancellation & budgets**: pre-aborted signals short-circuit, caller cancellation is reported as `cancelled` rather than `timeout`, `fetchTextWithRetry` shares one total deadline, signals thread through search/CDP/ASR/Zotero/Python/curl paths, ASR download+worker share one total budget, and Zotero index pages are bounded (max 20 pages, 25 s overall deadline).
- **Process safety**: minimal child environment (no API keys/secrets inherited), POSIX-appropriate file/directory permissions (0600 files, 0700 dirs), process-group kill on POSIX, forced settle after kill, and Windows current-user-only ACL for temp cookie/config files.
- **Locks & audit integrity**: heartbeat-aware directory locks with dead-PID and stale-mtime reclaim (handles PID reuse), serialized reclamation with token verification, `rd_status`/`rd_library_find` no longer create `kb/`, ledger `find` supports `start`/`nextStart`/`truncated`, corrupt `search_log.json` is preserved as `.corrupt` and reported, `rd_review(op=log)` requires a valid slug, and PRISMA manual logs are labelled/excluded, aliases deduped/conflicts counted, decisions serialized with deterministic ordering, SVG escaped including C0 control characters.
- **DOM drift resilience**: three-tier extraction (platform selectors → semantic-scored container → JSON-LD/body) with `raw.extractorFallback`, `raw.extractorStrategy`, `raw.fieldProvenance` and capability notes; JSON-LD Article nodes prioritized; nav/comment containers penalized.
- **Capability & UI**: `rd_capability` reports real ledger status, `workBrowser.live` read-only endpoint/marker check, scoped `hostTools` requiring executable definitions, async non-blocking probes; client fallback renders all `完整性问题` bullets and rejects incomplete structured meta.
- **UI/UX expert review fixes**: `rd_status` rendered problems now show `code:id — message` and an explicit "其余 N−5 条" disclosure; the structured status card now renders the four integrity counters (intact/legacy/modified/stale), color-codes failures, states the "hash proves record integrity only" scope limit, and shows the concrete `/sign` or `/rule` human command for `nextAction.action`; replaced nonexistent `--dsw-alias-border-subtle`/`--dsw-alias-surface-sunken` with real DSH `0.3.0-rc.4` tokens (`--dsw-alias-border-l1`, `--dsw-alias-bg-layer-1/2`, `--dsw-alias-label-primary/secondary`, `--dsw-alias-state-warn/error-primary`); fixed English header wrapping at 390px and `rd_capability` ledger note visibility.
- **ASR interpretation**: docs now explain CER in plain terms (`large-v3-turbo` 2.55% ≈ 2–3 errors per 100 Chinese characters vs `small` 7.67% ≈ 7–8; large, repeatable improvement on the fixed 20-sample read-speech subset, ~1.8× slower on the Bilibili clip, not a guarantee on noisy videos).

### Verification
- `npm run check`: skills in sync, package check passes, schema 9,695/10,000 (305 headroom), **146 tests, 139 pass, 0 fail, 7 skipped**; optional real ASR/media **7/7 pass**.
- Live platform checks (2026-12-23): GitHub search, Vimeo oEmbed, WeChat article (`#js_content`, 2194 chars), X/TikTok/Facebook search, Bilibili audio, YouTube merged MP4; Douyin search hit a site `human-verification` gate and was honestly reported.

## 3.1.0 — 2026-12-22

### Added
- Local faster-whisper: optional `asrHotwords` (≤800 chars, passed to `hotwords` biasing), `promptUsed`/`hotwordsUsed` audit fields, models with `vocabulary.json` (large-v3-turbo) accepted alongside `vocabulary.txt`.
- ASR evaluation: `faster-whisper-large-v3-turbo` **2.55% mean CER** on the fixed AISHELL-1 human subset (small 7.67%, base 19.75%); see `research/asr-eval/RESULTS-2026-12-22.md`.
- Evidence integrity: Passage `contentSha256` + `captureMethod`; human-signed Claim `signedEvidenceDigest`/`signedEvidenceCount`; `rd_status.integrity` reports intact/legacy/modified passages and stale signatures; readiness excludes stale signatures.
- `rd_search(op=import, queryId=...)` can import from any retained per-query snapshot; `last.json` remains the default.
- `rd_retrieve.platform` is now an enforced enum (`auto` + 13 platforms + web); tool wrapper validates required/type/enum/unknown fields before execution.
- `artifactRetentionDays` (default 7; 0 disables) prunes regenerable media/frames on search/retrieve/video; logs, review records and `kb/` are never auto-pruned.
- `rd_capability`: actual ledger status (`not-initialized`/`ok`/`partial`/`error`), `workBrowser` config summary, legacy `cdp` status `configured` (not false `ok`).
- Transport fallback: if `curl` is unavailable, Python standard-library HTTP is tried with the same proxy and redirect policy.

### Changed
- Cache hygiene: per-query search snapshots pruned to newest 10 after each search; stale `.tmp` files >1h removed; media download removes yt-dlp `.info.json/.part/.ytdl` on success/failure.
- yt-dlp safety/integration: `--ignore-config` and `--` URL separators everywhere; loopback downloads explicitly bypass Windows system proxy (`--proxy ""`); upgraded local yt-dlp to `2026.12.12` fixed TikTok public video download (live: 10 s MP4, 1,542,130 bytes); alternate player clients configured for YouTube (`web_embedded,android_vr,tv`).
- SSRF hardening: fulltext/generic web retrieval reject non-HTTP(S), userinfo, localhost/private/link-local/metadata literals and hostnames resolving to private addresses, validate each redirect, cap responses at 15 MiB.
- Path safety: strict record ID pattern and slug validation on all ledger/search/review paths (no separators/dots); `/sign` rejects unknown decisions instead of silently treating them as `verified`.
- Work-browser identity: marker is accepted only when PID is alive, profile dir matches, and the process command line contains the dedicated `--user-data-dir`; stale/wrong markers return `blocked`.
- DOM-drift visibility: platform detail extraction already falls back from per-platform selectors to generic article/main/body; v3.1 now flags generic fallback as `raw.extractorFallback=true` with a capability note so a selector miss is not mistaken for full platform extraction.
- Host credentials: `resolveKey` now calls `credentials.resolve(name)` with a string reference per current DSH API, retaining a legacy `{key}` fallback for mock compatibility.
- `rd_video(pack)` status is `ok` only when both transcript and accepted frames exist; otherwise `partial`, or `unsupported` when both are missing (flags/degraded[] retained).
- `failedItem` capability status now matches the outer platform error status instead of hard-coded `login_required`.
- Newcomer/publishing: package `3.1.0`, `engines.dsh: ^0.3.0-rc.4`, repository/homepage/bugs metadata, unused `schemastery` peer removed; README rewritten with quick start; `meta.detail` removed so Plugin Manager falls back to README and uses richer en/zh `meta.description`; CDP guide rewritten for v3 (no local paths); THIRD_PARTY_NOTICES and licenses/brand audited; root README/CHANGELOG updated.
- `check-package.mjs` now runs `npm pack --dry-run --json`, verifies packed export targets/required files/forbidden dirs, broader secret patterns including Python sources, and locale metadata.

### Fixed
- Windows ledger lock EPERM contention handled only when lock exists; loopback yt-dlp/proxy regression fixed.
- ASR `.env` lookup now checks session working directory (`RD_ASR_PYTHON`/`RD_ASR_MODEL`) in addition to env/config.
- Facebook main-post extraction no longer captures recommended posts; TikTok discovery card titles/context fixed; WeChat/Sogou empty pages honestly reported.

### Known limits
- Platform DOM selectors are site-dependent; Xiaohongshu/Zhihu/Weibo/Kuaishou and WeChat Sogou search were not logged in/verified. TikTok logged-out standard `/search` uses public `/discover` fallback. YouTube media on the current proxy node returned HTTP 403/no formats (metadata/oEmbed still verified); network-node dependent.
- ASR accuracy is measured on a small fixed set, not guaranteed; external word-timeline alignment, OCR/VLM, arbitrary multi-ten-minute stress testing are not bundled/done. Some heuristic writing checks can miss paraphrases.
- Audit logs/reviews, `kb/`, and the dedicated browser profile are intentionally retained; delete regenerable `.desk/retrieval/media` or change `artifactRetentionDays` if you want faster cleanup.

## 3.0.0 — 2026-12-22
- Unified 13-platform retrieval layer through a dedicated logged-in work browser; local faster-whisper ASR with VAD, word timestamps, optional prompt; evidence ledger, search/PRISMA, Zotero read-only, video argument cards and writing checks strengthened; v3 work-browser/Cookie temp cleanup and transport curl fallback.
- Earlier 2.0.0 (2026-12-21): 13 tools and four skills, human-only signing, Zotero read-only DB fallback, initial host ASR.
