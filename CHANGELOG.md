# Changelog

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
