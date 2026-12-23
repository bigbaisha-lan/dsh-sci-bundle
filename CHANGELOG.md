# Changelog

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
