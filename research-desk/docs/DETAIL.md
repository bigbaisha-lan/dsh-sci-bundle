# Argument Ledger — details

## How the ledger works

The ledger is a directory (`kb/` by default) with one JSON file per record:

```
kb/
  ledger.json          contract version and creation time
  events.jsonl         append-only audit events: add / bind / sign / rule
  sources/*.json       Source
  passages/*.json      Passage
  claims/*.json        Claim
  gaps/*.json          Gap
```

- **Source** kinds: `paper`, `video`, `web`, `note`. A `video` must carry
  `identifiers.platform`.
- **Passage** locators: `page` (page >= 1), `timestamp` (`tStart` >= 0), or
  `charRange` (`end` > `start`). A declared kind without its own field is
  rejected — never silently downgraded to "no location".
- **Claim** relations: `supports`, `refutes`, `limits`. The third exists so
  partial support is not recorded as full support.
- **Gap** is three-legged: `consensus`, `insufficiency`, `value` — all
  required, with a type: `theoretical`, `methodological`, `empirical`,
  `contextual`.

## Who may sign

- A model can write claims as `proposed` / `disputed` / `unsupported`.
- **Only a human** can move a claim to `verified` (`/sign`) or rule on a gap
  (`/rule`). This is enforced by code in the contract layer, not by prompt.
- A `verified` claim must carry at least one evidence passage.

## Status

`rd_status` reports counts, not scores: unsourced claims, unresolved gaps,
unsigned claims, orphan passages, a role/depth distribution, the current
tension in the argument, and whether drafting is safe.
Since 3.1.0, every new passage records `contentSha256` (SHA-256) and
`captureMethod` (`model-supplied` by default; `captured`/`machine-transcript`
are explicit), and a human-signed claim records `signedEvidenceDigest` (the
evidence set at signature time). `rd_status.integrity` reports intact/legacy/
modified passages and stale signed claims; tampering is detected on read and a
stale signature no longer counts as ready-to-write. This proves record
integrity only — not that the source text is true or that a model-supplied
quote is faithful to the source.

## Search and review

`rd_search` calls OpenAlex, Crossref, arXiv and Europe PMC (per-source failure
is isolated; `page` requests one page per source). Results merge by
DOI/arXiv/PMID/PMCID (`mergedFrom`) and the filter is visible: it reports how
many were removed and why, with a rule version. Query logs go under `.desk/`
(`search_log.json` and `searches/last.json`) and store ID sets
(`retrieved_ids/deduped_ids/kept_ids/removed_ids`), so counts can be
recomputed. `rd_review` validates `recordId` against those IDs, screens only
known records, and `op=figure` recomputes PRISMA from the log/decisions instead
of trusting an old `prisma.json`; `partial` lines are never counted.

**Query planning and fusion provenance (v3.7.0).** Each source has its own
deterministic plan (`src/adapters/query-plan.js`): arXiv plain-language queries
become fielded `all:"term" AND all:"term"` expressions (explicit `ti:`/`au:`/
boolean syntax is preserved), while OpenAlex, Crossref and Europe PMC receive
the NFKC-normalised natural-language query. Every envelope, log line and
search cache records `query_raw`, `query_planned` and `query_plan`
(version, rewrites, warnings), and the strategy hash covers the plans so a
search stays reproducible. Merged records retain `retrievedFrom` (each
contributing source, its 1-based rank inside that source, and the planned
query that produced it), `fieldSources` (which source won each non-empty
field), and `metadataConflicts` for title/year/retraction-flag disagreements;
`isRetracted` is monotonic, so a later source flagging retraction is never
discarded. This is still a source-order union, **not** a cross-source quality
ranking or a substitute for reading the paper. When no record survives,
`emptyState.kind` distinguishes `no-match`, `filtered-out` and
`sources-unavailable` so the model can retry once or report the right cause.

`rd_search(op=import)` reads the last successful search cache (or a retained
snapshot by `queryId`, newest 10 kept) and returns real
`sourceInput` metadata (or an explicit `not-in-cached-search` failure), never
inventing metadata. `op=fulltext` fetches real HTML/XML/PDF text for URLs;
for DOIs it tries Europe PMC then OpenAlex OA/arXiv fallbacks and reports every
failed route. Pagination is explicit; auto-exhausting all pages is not done.

## Retrieval

`rd_retrieve` supports 9 platforms: GitHub, YouTube, Bilibili, X, Douyin,
TikTok, Facebook, WeChat Official Accounts (article-by-URL only) and Vimeo
(+ generic `web`). WeChat/Sogou search and Xiaohongshu/Zhihu/Weibo/Kuaishou
were removed in 3.2.0; `mode=search, platform=wechat` returns `unsupported`
with a note, while `mode=url` on `mp.weixin.qq.com/s/...` still reads the
article. All outbound retrieval is bounded by a tool timeout and AbortSignal.

**Bounded multi-platform fan-out (v3.7.0).** `mode=search` also accepts
`roles` (`code` → GitHub; `talks` → YouTube/Bilibili/Vimeo; `clips` →
Douyin/TikTok; `discourse` → X/Facebook) or explicit `platforms`. The pure
planner (`src/adapters/retrieval-plan.js`) deduplicates, drops WeChat
(read-only by URL) and unknown ids with visible reasons, and keeps at most 4
platforms. One call returns `results[]` grouped per platform, each with its
own `status`/`engine`/`items`/`errors`; top-level `items` is a plan-order
concatenation, not a cross-platform ranking, and each item keeps
`platform`/`provenanceGrade`. GitHub REST runs concurrently on the public-API
channel while work-browser platforms run with bounded concurrency (at most two
pages at a time, so four browser platforms finish in two waves). Each platform
has its own timeout derived from a shared 150 s browser-wave budget (capped at
60 s each) and an AbortSignal; a hung platform becomes
`timeout`/`platform-timeout` while other platforms' results survive.
`results[].durationMs` and the top-level `durationMs` expose measured latency.
The per-platform host `web_search` fallback remains lead-only and is never
evidence.

- `mode=search, platform=<id>, query=...` searches that platform. GitHub uses
  REST (optional `GITHUB_TOKEN`/`GH_TOKEN`); the others drive the platform's
  normal search page in the **dedicated work browser** over local CDP. With
  `platform` omitted it delegates to host discovery tools instead.
  If a platform search page is login/captcha-gated or yields no items, the
  handler may fall back to host `web_search` restricted to that platform's
  domain (`engine=host-web-search-fallback`, `provenanceGrade=search-result-lead`).
  That is lead-only, explicitly not a logged-in search and never evidence
  until the item is opened.
  Separately, when TikTok's standard `/search` page returns no items while
  logged out, the handler retries the platform's public `/discover/<query>`
  and `/tag/<query>` pages and labels results `engine=work-browser-discovery`.
- `mode=url` / legacy `mode=platform`: GitHub/YouTube/Bilibili/Vimeo/X use
  stable public adapters first where sensible; browser-first platforms read
  the logged-in visible page. `scope=public` refuses the work profile for
  session-only platforms; `scope=auto` (default) and `scope=user-session` use
  it. Returned items keep `via/session/provenanceGrade` and are marked as
  untrusted page content.
- `mode=session, platform=<id>` launches/opens the dedicated Edge window on the
  platform login page. The user logs in/answers verification by hand; the
  plugin never reads the password or solves a captcha.
- `mode=media, url=..., mediaKind=video|audio|transcript` runs optional local
  yt-dlp for YouTube/Bilibili/X/Douyin/TikTok/Facebook/Vimeo. Files land in
  `.desk/retrieval/media/<platform>` with path/size/MIME/SHA-256 and duration.
  yt-dlp uses version-appropriate default clients (no pinned stale client
  list) and DASH video+audio merge via the discovered FFmpeg binary; Windows
  media runs are serialized by a directory lock so concurrent downloads cannot
  misattribute files. Total produced size is checked against `maxBytes` and
  SHA-256 is streamed rather than loading whole files into memory.
  Cookies come only from the dedicated profile over local CDP, are written to a
  short-lived current-user-only temp file for the child process and deleted; they are never
  returned, logged or sent elsewhere.
- `mode=discovery` lists platforms and available host search tools.
- `mode=ocr, url=<local image path or public image/PDF URL>` runs optional local
  RapidOCR (and PyMuPDF for PDF text layers; short-text pages are OCR'd).
  Returns `item.text`, line count, average confidence and the local file
  reference; public URLs are SSRF-checked before download. Scanned PDFs return
  page markers `[page N · OCR]`. No image or document is uploaded.
- Session health: `rd_capability.platformHealth` reads **cookie names only**
  from the dedicated work browser (CDP when running, or a short-lived local
  copy of its SQLite cookie DB while closed) and reports per-platform login
  marker readiness. A browser search preflight fails in milliseconds on a
  known login gate instead of running long scroll loops, and
  `mode=session` polls for the login marker to confirm `sessionReady`.

Cache hygiene: per-query search snapshots (`searches/<queryId>.json`) are
kept only for the newest 10 (`last.json` is retained for import); stale
atomic `.tmp` files older than one hour are removed. `rd_retrieve(mode=media)`
removes yt-dlp's internal `.info.json` sidecar after reading it. ASR audio
temp dirs, yt-dlp cookie temp files and transient browser tabs are cleaned in
`finally`; downloaded media/transcript files remain as requested outputs in
`.desk/retrieval/media/`.

The dedicated browser profile defaults to
`<DSH_HOME>/argument-ledger/work-browser`; the daily Edge profile is never
used. Config: `browserAccess`, `browserAutoLaunch`, `browserProfileDir`,
`browserPath`, `browserHeadless`, `cdpPort`, `proxy`,
`reuseWorkBrowserSessionForMedia`, `mediaTimeoutMs`. Results are
`RetrievedItem` values — they do not enter the ledger until you call
`rd_source_add` / `rd_passage_add`. The old `cdpAllowHosts` path remains only
for generic `scope=user-session` URLs outside the known platforms.

## Video and writing

- `rd_video(op=probe)` reports subtitle availability/coverage and is read-only
  (no transcription or model load); less than 60% coverage is flagged
  `caption-partial`. `op=pack` extracts frames to real JPEG files under
  `.desk/rd-video/frames/<hash>/`, gates flat frames/centres, requires a
  `proves` statement per frame (`provesBy` is `model` for tool calls), and
  produces no claim/supports when no transcript exists. `chapters`, `steps`,
  `prerequisites`, `credibilityFlags` are card fields; truncation is explicit.
- **ASR** — when subtitles are absent and `asr=faster-whisper` (alias `local`),
  an optional one-shot Python worker calls faster-whisper offline
  (`local_files_only=True`, VAD, `word_timestamps=True`,
  `condition_on_previous_text=False`) using `asrPythonPath`/`asrModelPath` or
  `RD_ASR_PYTHON`/`RD_ASR_MODEL` (session-workdir `_keys.local.env` is also
  checked). Missing paths/model report `unsupported` and
  never silently fall back to host. Output marks `timestampPrecision='word'`
  only when every segment has real engine words and untruncated; otherwise it
  reports segment precision/truncation. Low confidence and repetitive
  hallucinations carry flags. Optional `asrPrompt` supplies a short domain
  hint (names/terms) as `initial_prompt` and is combined with the zh prompt;
  optional `asrHotwords` passes faster-whisper `hotwords` biasing. Neither
  guarantees correction. The legacy
  `asr=host` path remains available
  (45 s chunks, chunk-boundary timestamps).
- `rd_writing(op=dissect)` reads 5–10 PDFs (TOC first, font-size fallback) and
  now returns real section-body statistics: sentence count, judgement count and
  gaps between judgement sentences (rhythm/variability), enumeration ratio,
  soft/hard-gap sentence samples, per-role stats and cross-sample gap
  templates. Back matter is excluded; a PDF without extractable body still
  returns the old TOC shape with `rhythm:null` and a `statsNote`.
- `op=prepare` refuses drafting without human-verified claims carrying existing
  evidence. When ready it returns a real grouped `task`: `sections` by
  `sectionHint`, each verified claim with its evidence passages, source ids,
  locators/quotes and five hard constraints. When blocked it returns
  `missing` (`no-verified-claims` with candidate claimIds, or
  `evidence-passages-missing` with dangling refs).
- `op=review` and `op=check` are deterministic heuristics: sentence-level
  judgement detection (a lone “However/但” is not a judgement), enumeration
  detection covering passive/author-year/Chinese no-year forms, and soft-gap
  detection on any paragraph regardless of heading. Old `verdict` values are
  kept for compatibility but the honest field is `ruleVerdict`
  (`no-rule-hit|weak|regressed|empty` etc.); `no-rule-hit` only means no rule
  matched and never proves the argument is sound. Each result carries
  `limitations`; findings include sentence indexes/samples. No score and no
  auto-rewrite.

## Limitations to keep in mind

- **Optional local OCR and VLM** (no models bundled or auto-downloaded):
  RapidOCR + PyMuPDF enable `rd_retrieve(mode=ocr)` and per-frame `ocrText` in
  `rd_video`. VLM frame descriptions default to the cheapest/free vision-capable
  DSH conversation model (`vlmBackend=auto`, `vlmPreferFree=true`) discovered via
  `ctx.llm`/`ctx.attachments`; `vlmBackend=off|host-llm|ollama|transformers`
  and `vlmProvider`/`vlmModel` give explicit control. Descriptions are marked
  `sourceKind=model-description`, never human evidence; provider-injected
  operational notices are stripped. When no vision model is available, status
  is `unsupported` rather than invented.
- **Bilingual forced alignment**: `rd_video(pack)` reports `alignment` and
  `layerReport` (L0 media, L1 subtitles, L2 language-routed ASR, L3 timestamp
  quality, L4 frames/OCR/VLM, L5 fusion). With local zh + en wav2vec2 CTC
  models (`asrAlignModelDir` / `asrEnAlignModelDir`) it produces genuine
  `word-aligned` word timestamps for Chinese, English and mixed speech; digits
  and punctuation are expanded to spoken forms during alignment and mapped back
  to original labels. Otherwise it degrades honestly to `word-engine` (ASR
  engine words) or `segment` with a reason.
- Local ASR is verified on real Chinese/English fixtures, a loopback
  media→worker path, a 4-minute repeated-speech stability run, and a real
  Bilibili ~60 s clip. On the fixed AISHELL-1 20-sample subset: base 19.75%,
  small 7.67%, large-v3-turbo 2.55% mean CER (roughly 2–3 character errors
  per 100 Chinese characters vs 7–8 for small — a large, repeatable
  improvement on that subset, ~1.8× slower on the same Bilibili clip; see
  `docs/ASR-SETUP.md` for how to interpret CER). Arbitrary multi-ten-minute
  public videos are not stress-guaranteed; word timelines have not been
  externally validated. Chinese homophones, names and numbers still need
  human review. Optional `asrHotwords` biasing is implemented; a persistent
  worker/model cache is not. The download and worker share one total timeout.
- Platform pages change their DOM; extraction tries platform selectors first,
  then a semantic-scored container, then JSON-LD/body text. Any non-platform
  path sets `raw.extractorFallback=true`, `raw.extractorStrategy` and
  `raw.fieldProvenance` so a selector miss is visible rather than mistaken for
  a clean platform extraction. Live verification depends on manual login in
  the dedicated window. On 2026-12-25: a full 9-platform round passed
  (`node research/probes/platform-round.mjs`, GitHub/YouTube/Bilibili/X/Douyin/
  TikTok/Facebook/Vimeo search+detail, WeChat article-by-URL); earlier Vimeo
  search can still hit an intermittent Cloudflare challenge on some networks,
  which is reported honestly as `blocked/human-verification` with recovery
  action. On 2026-12-23: YouTube media download with authorized
  dedicated-profile cookies + FFmpeg merge produced a 475,989-byte valid MP4
  (the earlier 403 was caused by the plugin's stale pinned client list and
  muxed-only selector); TikTok, Bilibili, GitHub and Vimeo public paths also
  pass; X/Douyin/Facebook logged-in pages were verified on 2026-12-22 and
  rechecked on 2026-12-23. WeChat is article-by-URL only.
- Concurrent writers serialize via heartbeat-aware directory locks
  (`kb/.write.lock`, `.desk/.search.lock`, `.desk/reviews/<slug>/.review.lock`,
  `.desk/.media.lock`); a corrupt `search_log.json` is preserved as `.corrupt`
  and reported instead of silently erased. A `kbDir` inside the plugin package
  is refused.
- `ToolResultNode` presentation meta is used by the status view when
  available, with a text-parse fallback; the fallback preserves counts,
  tension/readiness, integrity warnings, and all rendered problem bullets
  (dangling refs, integrity failures).
