# Argument Ledger

**An evidence ledger for argument-driven writing** for DeepSeek Harness.

Every claim is pinned to a passage (page, timestamp, or character range); every
gap is argued in three legs; and **only a human can sign a claim or rule on a
gap**. The ledger is plain JSON under `kb/` in your session directory —
readable, diffable, portable.

## Quick start (new user)

1. In DSH Desktop open **Plugins → Add plugin** and choose this `research-desk`
   directory (or a tarball produced locally with `npm pack`). No npm install, build step, API key or
   model is required to load the bundle. The bundle targets DSH
   `0.4.0-rc.1` and registers 13 tools, 4 skills and 2 human commands.
2. In a session, call `rd_capability` to see what is ready. Optional pieces
   (Edge, yt-dlp, ffmpeg, Zotero, local Python/ASR model) are reported as
   missing with hints; the ledger and writing tools work without them.
3. Try this prompt:
   > 用论证台为“<主题>”建立一条证据链：先读这篇材料，记录一条可证伪主张，提交给我签。
   The bundled `research-desk` skill is auto-suggested for literature reviews,
   proposals, and argument-driven writing; load it explicitly if you want the
   full ledger discipline.
4. A human signs with `/sign <claimId> verified` (or `disputed` / `unsupported`)
   and rules gaps with `/rule <gapId> accept|reject`. Only a human command can
   write a signature; the model can never sign for you.

Plugin Manager detail fallback shows this README. New here? Start with the
Chinese step-by-step [`docs/RELEASE-NOTES.md`](docs/RELEASE-NOTES.md). Optional
local models (faster-whisper ASR, wav2vec2 CTC alignment, Ollama/transformers
VLM) are **not bundled and never auto-downloaded** — see the recommended
deployment tiers and copy-paste commands in
[`docs/LOCAL-MODELS.md`](docs/LOCAL-MODELS.md). Technical reference lives in
[`docs/DETAIL.md`](docs/DETAIL.md), ASR setup in [`docs/ASR-SETUP.md`](docs/ASR-SETUP.md),
and work-browser login in [`docs/CDP-GUIDE.md`](docs/CDP-GUIDE.md).

## What it does

- **Evidence ledger** — `rd_source_add`, `rd_passage_add`, `rd_claim_add`,
  `rd_gap_add`, `rd_status`, `rd_library_find`.
- **Literature search and review logging** — `rd_search` (OpenAlex, Crossref,
  arXiv, Europe PMC) with dedupe, a visible filter and an audit log under
  `.desk/`; `rd_snowball`; `rd_review` (PRISMA counts recomputed from logs).
  Since v3.7.0 each source gets its own query plan (arXiv uses fielded
  `all:"term" AND …`; the others receive the normalised natural-language
  query), and the plan (`query_raw` / `query_planned` / `query_plan`) is
  written to the log and cache so a search can be reproduced. Merged records
  keep per-source `retrievedFrom` ranks, `fieldSources` and visible
  `metadataConflicts`; ranking remains a source-order union, not a
  cross-source quality ranking. Empty results carry `emptyState.kind`
  (`no-match` / `filtered-out` / `sources-unavailable`).
- **Citation verification** — `rd_search(op=verify, citation=...)` checks
  DOI/title/authors/year against Crossref and returns per-field
  `verified | mismatch | partial | unknown | not-given` plus an overall
  `verified | mismatch | inconclusive` verdict. It never auto-fixes a DOI and
  rejects low-similarity search hits (title similarity < 0.7).
- **Platform retrieval (v3.2; bounded fan-out v3.7.0)** — `rd_retrieve` covers **9 platforms**
  (GitHub, YouTube, Bilibili, X, Douyin, TikTok, Facebook, WeChat Official
  Accounts, Vimeo) using stable public
  APIs where available and a **dedicated work browser** (separate Edge
  profile) for logged-in pages. `mode=session` opens the platform login page;
  `mode=media` downloads audio/video/subtitles with optional local `yt-dlp`
  reusing the dedicated profile's session. It never writes the ledger.
  `mode=ocr` reads local images or public image URLs with optional local
  RapidOCR, and reads local/HTTP PDFs page by page (text layer + OCR for
  scanned pages).
  **WeChat is article-by-URL only**: WeChat Official Account search (the old
  Sogou backend) and Xiaohongshu/Zhihu/Weibo/Kuaishou were intentionally
  removed in 3.2.0; `mode=search, platform=wechat` returns `unsupported` with
  a clear note. `mode=url` on an `mp.weixin.qq.com/s/...` article still reads
  the visible article through the dedicated browser.
  Since v3.7.0 `mode=search` also accepts `roles` (`code` / `talks` / `clips` /
  `discourse`) or `platforms` to fan out to at most **4** searchable platforms
  in one call. Results stay grouped per platform (`results[]`, each with its
  own `status` / `errors`), `items` is a plan-order concatenation rather than
  a cross-platform ranking, the public GitHub channel runs concurrently while
  the shared work-browser channel is bounded to two concurrent pages, and
  every platform has its own timeout (up to 60 s from a 150 s browser-wave
  budget; a hung platform becomes `timeout`, not a lost fan-out). Each result
  and the top-level response carry `durationMs`.
  YouTube media was live-verified on 2026-12-23 with yt-dlp `2026.12.12`:
  default clients + authorized dedicated-profile cookies + FFmpeg merge
  downloaded `jNQXAC9IVRw` as a valid 475,989-byte MP4 (AV1+Opus, SHA-256
  `488c5108c18e9ac4993e58eb3e561149f4fe05cf4abf7bf2c91afa9e162153cd`);
  the earlier 403 was caused by the plugin pinning a stale client list and a
  muxed-only format selector, both removed.
  TikTok public video media was live-verified after upgrading local yt-dlp to
  `2026.12.12` (10 s MP4, 1,542,130 bytes).
- **Video argument cards** — `rd_video` (subtitles, coverage, frame gate,
  `proves`, saved frame paths, chapters). When `frameTimes` is omitted, auto
  mode merges real ffmpeg scene cuts, chapter/semantic turn cues and a uniform
  grid (6 s minimum gap, max 10 candidates). Accepted frames optionally carry
  local RapidOCR text (`ocrText`, `ocrAvgConfidence`). A real local **faster-whisper**
  backend (`asr=faster-whisper`, alias `local`) provides word timestamps and
  confidence flags when subtitles are absent. A local large-v3-turbo model
  reached 2.55% mean CER on the fixed AISHELL-1 20-speaker subset (small:
  7.67%); optional `asrHotwords` enables faster-whisper hotword biasing. **How to
  read CER:** 2.55% means roughly 2–3 character errors per 100 Chinese
  characters; small's 7.67% means roughly 7–8 per 100. On the same fixed
  AISHELL-1 subset turbo cuts the error rate to about one third of small and
  is a large, repeatable improvement, but it is still a machine transcript on
  read speech (20 samples), not a guarantee on noisy videos; it is ~1.8× slower
  than small on our Bilibili test. The legacy host fallback
  (`asr=host`) remains. Models are never downloaded automatically.
- **Layered full-modal reading (L0–L5)**: `rd_video(pack)` returns a
  `layerReport`: L0 yt-dlp/media, L1 subtitle priority, L2 language-routed ASR
  (`asrZhModelPath`/`asrEnModelPath`, detected language, coverage), L3 timestamp
  quality (`word-aligned` via bilingual local wav2vec2 CTC Viterbi — zh +
  en models, spoken-form normalization for digits/punctuation, mixed-language
  segment routing → `word-engine` → `segment` with reason),
  L4 auto scene+grid frames with RapidOCR and VLM frame descriptions (by default
  the configured DSH conversation model when `inputModalities` includes `image`,
  else Ollama vision or local `transformers` Qwen2.5-VL), L5 source priority and
  OCR-to-hotword suggestions. Missing optional runtimes are reported explicitly,
  never fabricated. VLM descriptions are marked `sourceKind=model-description`,
  not OCR-grounded evidence.
- **Writing checks** — `rd_writing` (real section-body rhythm statistics from
  dissect, real grouped drafting tasks from prepare, sentence-level argument
  lint in Chinese or English).
- **Capability report** — `rd_capability`.

13 tools total. Zero runtime npm dependencies.

## Install

New to the plugin? See [docs/RELEASE-NOTES.md](docs/RELEASE-NOTES.md) for a
step-by-step Chinese install, first-login and optional-dependency guide.

The package is a DSH bundle (`argument-ledger-bundle`, version 3.7.1). Pulling
the repository (`git clone https://github.com/bigbaisha-lan/dsh-sci-bundle.git`,
plugin lives in `research-desk/`) and selecting that directory is the supported
distribution path. Install the directory with DSH's Plugin Manager (Plugins → Add plugin) or
`plugin_manager install_bundle` pointing at this directory. For a fresh
profile from a terminal, the tested path is
`dsh plugin --profile <profile> add <absolute-path-to-tarball-or-directory>`
(for DSH Desktop use Plugins → Add plugin so the `desktop` profile is targeted).
The public npm registry does not yet contain this package, so do not use an
`npm install`/`npx` command. `engines.dsh` is `^0.4.0-rc.1` (top-level; tested
on DSH 0.4.0-rc.1 / Node 24.22.3). The bundle adds one row (`research-desk`) with
configuration:

| field | default | meaning |
|---|---|---|
| `kbDir` | `''` | ledger directory; empty = `<session working directory>/kb`. Refuses paths inside the plugin package. |
| `registerSkills` | `true` | register the four bundled skills. |
| `asr` | `faster-whisper` (bundle patch) | `off \| host \| faster-whisper \| local \| endpoint`. `faster-whisper`/`local` call the optional local Python worker; `host` calls a ready host-local provider; `endpoint` is not implemented. Never sends audio to a cloud provider. |
| `asrPythonPath` | `''` | Python interpreter for the local worker. Empty → env/local env `RD_ASR_PYTHON`. |
| `asrModelPath` | `''` | Local CTranslate2/faster-whisper model directory. Empty → `RD_ASR_MODEL`. Missing model is reported, never downloaded. |
| `asrLanguage` | `auto` | `auto` or ISO code such as `zh`/`en`. Explicit `zh` adds a Simplified-Chinese prompt. |
| `asrPrompt` | `''` | Optional ≤800-char domain/name hint passed as `initial_prompt` (combines with the Simplified-Chinese prompt for `zh`). |
| `asrHotwords` | `''` | Optional ≤800-char names/terms passed to faster-whisper `hotwords` biasing (hint, not a guarantee). |
| `asrTimeoutMs` | `1800000` | Wall-clock timeout per transcription. |
| `ocrPythonPath` | `''` | Python with RapidOCR + PyMuPDF for local image/PDF OCR; empty → `RD_OCR_PYTHON`. |
| `asrZhModelPath` / `asrEnModelPath` | `''` | Optional per-language local Whisper model dirs (`asrLanguageRoute=auto`; `off` disables routing). |
| `alignPythonPath` | `''` | Python with `transformers` + `torch` + `soundfile` for local wav2vec2 CTC forced alignment; empty → `RD_ALIGN_PYTHON`. |
| `asrAlignModelDir` / `asrEnAlignModelDir` | `''` | Local Chinese / English wav2vec2 CTC model dirs; empty → `RD_ALIGN_MODEL_DIR` / `RD_ALIGN_EN_MODEL_DIR`. |
| `vlmBackend` | `auto` | `auto \| host-llm \| ollama \| transformers \| off`. `auto` prefers a free vision-capable DSH conversation model (`vlmPreferFree=true`); `off` disables image tokens. |
| `vlmProvider` / `vlmModel` | `''` | Pin an exact host model route (overrides free preference). |
| `vlmOllamaUrl` / `vlmOllamaModel` | `''` / auto | Local Ollama vision endpoint / model. |
| `vlmPythonPath` / `vlmModelPath` | `''` | Local `transformers` Qwen2.5-VL interpreter / model dir. |
| `proxy` | `auto` (bundle patch) | HTTP proxy for API/search requests: `''` follows env only, `auto` also probes common local ports, or explicit `http(s)://...`. Browser/yt-dlp use the same resolved proxy. |
| `browserAccess` | `true` | Enable the dedicated work-browser platform layer. Disable for public-API-only use. |
| `browserAutoLaunch` | `true` | Auto-start the dedicated Edge when a platform task needs it. |
| `browserProfileDir` | `''` | Work profile directory; empty = `<DSH_HOME>/argument-ledger/work-browser`. Never the daily profile. |
| `browserPath` | `''` | Optional explicit browser executable path. |
| `browserHeadless` | `false` | Headed by default so the user can log in and see the page. |
| `reuseWorkBrowserSessionForMedia` | `true` | Local yt-dlp may reuse the dedicated work browser session (read over local CDP, used only in a short-lived temp file, then deleted). |
| `mediaTimeoutMs` | `300000` | Timeout for one yt-dlp media/transcript download. |
| `artifactRetentionDays` | `7` | Prune media downloads and video frames older than N days on search/retrieve/video; `0` disables. Logs/reviews/kb are never pruned. |
| `cdpPort` | `9222` | local DevTools endpoint for opt-in user-session retrieval. |
| `cdpAllowHosts` | `[]` | exact hosts allowed for user-session reading; empty = disabled. |
| `zoteroDataDir` | `''` | Zotero data directory for the read-only SQLite copy fallback; empty = `$ZOTERO_DATA_DIR` or `~/Zotero`. Only used when the local API is unreachable. |

## Configuration and credentials

- Keys are resolved from host credentials (`credentialRef(name)`/string ref API), then environment variables
  (`OPENALEX_API_KEY`, `CROSSREF_API_KEY`, ...), then a local
  `_keys.local.env` (names read only). Key values never enter logs or tool
  output.
- `GITHUB_TOKEN` (or `GH_TOKEN`) is optional and used only as a Bearer token
  for GitHub requests made by `rd_retrieve`; without it those requests stay
  anonymous (60 req/h). It is never logged or included in the tool result.
- **OpenAlex** without a key uses a shared budget (~$0.10/day) and runs out
  quickly; a free key gives $1/day. The tool says so when it happens.

## Limits and honesty

- **Does not bypass** paywalls, login walls, captchas or regional blocks; does not read passwords or form values; does not forge fingerprints or solve human verification. When a gate appears it returns `login_required`/`blocked` and asks the user to handle it in the visible window.
- **Dedicated work browser.** The user logs in by hand once in a separate Edge profile (`<DSH_HOME>/argument-ledger/work-browser`); logins in the daily browser do **not** sync to this profile. The plugin auto-searches/navigates that window over local CDP and extracts visible page text/metadata. It never touches the daily browser profile and never returns cookies. `scope=public` avoids the session; `scope=auto`/`user-session` use the dedicated profile. `mode=session, platform=<id>` opens the login page, reports the exact profile directory and polls cookie *names* (never values) to confirm `sessionReady`. `rd_capability.platformHealth` reports 9-platform login-cookie readiness even while Edge is closed. A missing login state is detected in milliseconds (fail-fast preflight), not after long scroll/retry loops.
- **Platform coverage and honesty.** GitHub uses its REST API; YouTube/Bilibili/Vimeo have public metadata adapters plus browser; X/Douyin/TikTok/Facebook use the work browser; WeChat reads article URLs only (no search). Live checks (2026-12-22/23): GitHub search/detail; YouTube **media download + FFmpeg merge**, oEmbed/search/detail/subtitle; Bilibili search/detail/audio; Vimeo public oEmbed; WeChat public article read; after manual login, X search + post detail, Douyin search + video detail, Facebook search + post detail; TikTok public `/discover` search fallback + detail + video download. Failed or gated states are reported, not faked; domain-restricted host search leads are labelled `search-result-lead`. DOM extraction has three tiers: platform selectors, a semantic-scored fallback, and JSON-LD/body fallback; any non-platform-selector path sets `raw.extractorFallback=true` and explains which strategy was used.
- **Zotero is read-only.** The local API is preferred. If it is unreachable and a local `zotero.sqlite` exists, the plugin copies the database (plus `-wal`/`-shm` when present) to a temporary directory under the system temp directory, reads the copy through Node's built-in `node:sqlite`, and deletes the copy in `finally`; it never writes to Zotero and never opens a Zotero window. Top-level items include their **annotations** (highlight/underline/note/text/image metadata, text, comment, page label, position) mapped through the attachment's parent item; both API and DB-copy paths expose the same `annotations` shape. Only `highlight` type mapping is live-verified; other numeric DB type codes are shown as `type-<n>` until confirmed.
- **Optional local OCR and VLM.** RapidOCR (ONNX Runtime) + PyMuPDF are optional Python dependencies (not bundled); with `ocrPythonPath` or `asrPythonPath` pointing at an environment that has them, `rd_capability.ocr` reports ready. OCR runs locally: `rd_retrieve(mode=ocr, url=<local path or public image/PDF URL>)` returns text with line confidences; scanned PDF pages are OCR'd while text-layer pages are read directly. OCR can misread names/numbers — verify before citing. VLM frame descriptions default to the cheapest/free vision-capable DSH conversation model (`vlmBackend=auto`, `vlmPreferFree=true`, verified on this machine with `workbuddy/hy4flash-free`); `vlmBackend` can be `auto|host-llm|ollama|transformers|off`, and `vlmProvider`/`vlmModel` pin an exact route. Provider-injected operational notices are stripped before descriptions enter the card. When no vision-capable model exists, `rd_capability.vlm` honestly reports `unsupported` and no scene descriptions are invented. Subtitles/user transcripts remain first choice. When they are absent and local ASR is enabled with a present interpreter/model, faster-whisper runs offline with VAD, word timestamps and `condition_on_previous_text=False`; it reports `word` precision only when every segment has real engine words and nothing was truncated, otherwise it downgrades to segment precision and marks truncation. Low-confidence segments/words are flagged; small/base models still make Chinese homophone/proper-name/number errors, so human review is required. `asrPrompt`/`asrHotwords` and language routing (`asrZhModelPath`/`asrEnModelPath`) are opt-in; forced alignment (`alignPythonPath` + local `asrAlignModelDir`) is opt-in and degrades honestly to engine word or segment timing. Stress testing on arbitrary multi-ten-minute videos and external word-timing validation are not done; "保证精准" is not claimed. Legacy `asr=host` timestamps remain 45 s chunk boundaries, not word-level.
- **Optional binaries** (`yt-dlp`, `ffmpeg`, Python + PyMuPDF, the isolated
  faster-whisper venv/model) are not
  bundled. `rd_capability` reports what is missing; tools degrade with a
  status instead of crashing.
- **Ledger and audit-log writes.** Writers take a short-lived exclusive lock
  (`kb/.write.lock`, `.desk/.search.lock`, `.desk/reviews/<slug>/.review.lock`)
  with a heartbeat refreshed while holding it; wait up to 3 s for the ledger,
  then `ledger-locked`. A lock whose recorded PID is dead (or a legacy lock
  older than 30 s) is reclaimed; a live PID's heartbeat lock is never stolen.
  Readers stay lock-free. Search/PRISMA logs use the same mechanism, so
  concurrent appends do not lose rows; it is still not a multi-record
  transaction across several ledger files.
- **Network behavior:** HTTP transport is proxy-aware (env, explicit URL, or
  `auto` local-port probe) with zero npm dependencies. Some origins reset
  Node's TLS handshake (observed on Vimeo/YouTube in this environment); for
  those transport errors only, the transport falls back to the operating
  system's `curl` through the same proxy (proxy credentials travel in the
  child environment, never argv), or Python's standard-library HTTP client if
  curl is unavailable (no extra npm dependency). The
  platform layer still uses the work browser for logged-in pages.
  Generic `rd_retrieve` prefers the host `web` service when present.
- **Data retention:** `.desk/` is a deletable cache/audit directory; the
  ledger under `kb/` is yours. No background tasks. Search snapshots under
  `.desk/searches/<queryId>.json` are pruned automatically to the newest 10
  after each search (`last.json` is always kept for `op=import`; stale atomic
  `.tmp` files older than one hour are removed). Search logs and review
  records remain as audit evidence. Successful `rd_retrieve(mode=media)`
  downloads delete yt-dlp's internal `.info.json` sidecar, and ASR/cookie
  temp files are removed in `finally`; only the requested media/transcript
  files stay under `.desk/retrieval/media/`; media and frames older than
  `artifactRetentionDays` (default 7) are pruned automatically, `0` disables.

## Privacy

The plugin stores what you enter in `kb/`, search/review logs and outputs under
`.desk/`, and the optional dedicated Edge profile (including cookies from sites
you log into by hand) at `$DSH_HOME/argument-ledger/work-browser` (or
`browserProfileDir`). It never reads your daily browser profile, never sends
cookies to the model, and has no telemetry. Delete the work-browser directory
only after closing that browser if you want to remove its saved logins; the
plugin will create a fresh one when needed.

## Tools at a glance

| tool | purpose |
|---|---|
| `rd_source_add` / `rd_passage_add` / `rd_claim_add` / `rd_gap_add` | write ledger records; authority is never accepted from the model |
| `rd_status` | counts, attention, role/depth, tension, readiness, next action |
| `rd_library_find` | BM25 + Chinese bigram search inside the ledger; `source=zotero` reads Zotero read-only (local API, or a temporary DB copy when Zotero is not running) and includes each item's annotations (text, comment, pageLabel, position) in the read-only result; nothing is written to the ledger automatically |
| `rd_search` | search/import/journal/journal_derive/fulltext/verify; search returns `queryPlan`, `fusion` and `emptyState` diagnostics and provenance-aware records |
| `rd_snowball` | forward/backward citations |
| `rd_review` | init/log/screen/extract/status/figure |
| `rd_retrieve` | 9-platform search/read (WeChat article-only); `mode=search` accepts `roles` or `platforms` for a bounded fan-out (≤4, grouped per platform, browser channel bounded to 2 concurrent pages); `mode=session` opens login; `mode=media` downloads audio/video/transcripts; `mode=discovery` lists platforms, roles and host discovery tools |
| `rd_video` | probe/pack argument cards |
| `rd_writing` | dissect/prepare/review/check |
| `rd_capability` | capability probes |

Human-only commands: `/sign <claimId> [verified|disputed|unsupported] [note]`
and `/rule <gapId> accept|reject [note]`.

## Develop

These commands run in the git source checkout only (`scripts/` and `test/` are
intentionally not in the packed tarball; the installed runtime needs no build):

```sh
node scripts/build-skills.mjs   # regenerate src/host/skills.gen.js
node scripts/check-skills.mjs   # fail if skills and generated file drift
node scripts/check-package.mjs  # manifest / files / no secrets / no big dirs
node scripts/check-schema-budget.mjs  # fixed 13 tools + compact schema <= 10,000 chars
node --test test/*.test.mjs     # offline tests
```

## License

MIT. See [LICENSE](LICENSE).
