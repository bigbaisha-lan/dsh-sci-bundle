# Argument Ledger v3.0.0 — implementation record (2026-12-22)

## What changed

- **Platform access layer (new)**: `platform-registry.js`, `browser-broker.js`,
  `platform-access.js`, `platform-media.js`, `transport.js`. 13 platforms +
  generic web. Dedicated Edge profile (`<DSH_HOME>/argument-ledger/work-browser`,
  default port 9222, `--disable-sync`), manual login by the user, local-CDP page
  search/detail harvest, gate detection (login/captcha/region/network). Optional
  `yt-dlp` audio/video/transcript downloads reuse the dedicated profile's
  cookies over local CDP in a 0600 temp file for the child process only and
  delete it immediately.
- **`rd_retrieve` v3**: modes `search|url|platform|discovery|session|media`;
  platform list includes GitHub/YouTube/Bilibili/X/Douyin/TikTok/Xiaohongshu/
  Zhihu/Weibo/Kuaishou/Facebook/WeChat/Vimeo; `mediaKind`; WeChat search
  fallback to host `web_search` restricted to `site:mp.weixin.qq.com` when
  Sogou yields no usable results. Schema remains 13 tools, 9,957 / 10,000 chars.
- **Local ASR**: `asr-faster-whisper.js` + `asr_worker.py`, `asr=faster-whisper`
  (alias `local`), offline `local_files_only`, VAD, word timestamps,
  `condition_on_previous_text=False`, zh prompt, explicit low-confidence and
  truncation flags. Host config wires paths from config → env → gitignored
  `_keys.local.env` (`RD_ASR_PYTHON` / `RD_ASR_MODEL`). `rd_video(op=pack)` uses
  it only when subtitles are absent; no silent host fallback.
- **Video fixes**: no claim/supports without transcript; saved JPEG frame paths;
  `provesBy=model` for tool calls; chapters/steps/prereqs/credibilityFlags;
  proxy-aware yt-dlp/ffmpeg, Bilibili stream selector + referer, frame headers.
- **Search/PRISMA fixes**: cache-backed `op=import` (no `withLedger` crash),
  real metadata/provenance, Europe PMC unique IDs, ID-set logs, validated
  screen, recomputed PRISMA/figure, fulltext URL body + OA/arXiv fallback,
  explicit page param.
- **Ledger/Zotero fixes**: dangling-ref checks in addPassage/addClaim/signClaim,
  locator-aware dedupe, provenance parameter, tokenized annotation-aware
  Zotero search, pagination/truncation markers.
- **Writing fixes**: honest `ruleVerdict`/`limitations`, sentence-level
  judgement, passive/no-year/Chinese enumeration, soft gap anywhere, real
  section-body rhythm stats in `dissect`, grouped verified claim+evidence
  drafting task in `prepare`; 5 real project PDFs dissected successfully.

## Test evidence (run on this machine)

- `npm run check`: **121 tests, 114 pass, 0 fail, 7 skipped** (real-env tests are
  opt-in); skills in sync; package ok (69 files, 745.2 KiB); schema budget ok
  (13 tools, 9,957 chars, headroom 43).
- `RD_ASR_REAL=1 RD_MEDIA_REAL=1 node --test test/asr-real.test.mjs test/media-real.test.mjs`:
  **7/7 pass** — real faster-whisper small, AISHELL human sample, silence
  negative control, loopback yt-dlp→worker, real ffmpeg JPEG frame (30,734 bytes).
- **Live GitHub**: `rd_retrieve(mode=search, platform=github)` → `github-rest`,
  top hit `deepseek-ai/deepseek-harness`; detail via REST works (token plumbing
  test).
- **Live YouTube**: browser search returned 3+ real videos; `rd_video(op=probe)`
  on `jNQXAC9IVRw` → duration 19 s, 6 subtitle segments (yt-dlp, proxy-aware);
  `rd_video(op=pack)` with subtitles → frame saved and accepted (t=5 s,
  `provesBy=model`, 1 support).
- **Live Bilibili**: browser search returned 38 matching links, detail via
  public view API (title/author/duration/description); audio download
  `BV1LiUfzYEUT` 1,097,407 bytes.
- **Live local ASR end-to-end (Bilibili `BV1LiUfzYEUT`, 60 s news clip)**:
  `rd_video(op=pack)` → `asrUsed=true`, 31 segments, 367 words,
  `timestampPrecision=word`, wall 50.4 s (small model CPU, includes yt-dlp
  download, worker, frames); 2 frames saved at 3 s/12 s (`framePath` exists),
  supports 2, flags include `asr-machine-transcript`, `asr-word-timestamps`,
  `asr-low-confidence`, `proves-model-asserted`. Transcript text shows real
  homophone/proper-name errors (“Deepsea”, “千问四”, “制补五点三”), so human
  review is mandatory.
- **VAD negative control**: 99.8 s Bilibili clip with no usable narration →
  `status=empty, reason=no-speech-after-vad` in 1.6 s; a no-VAD diagnostic run
  produced only hallucinated caption text, confirming VAD gate value.
- **Live yt-dlp session reuse**: dedicated-profile cookies read over local CDP
  (no browser DB lock error), audio `jNQXAC9IVRw` 309,288 bytes m4a, transcript
  `jNQXAC9IVRw.en.vtt` 440 bytes; `session.cookiesAvailable=true`; temporary
  cookie file deleted. No cookie value appears in output or logs.

## Platform live probe status (honest)

Headless public probe with the local HTTP proxy `127.0.0.1:7897` on 2026-12-22:

| platform | headless result | status |
|---|---|---|
| GitHub | REST search/detail ok | verified |
| YouTube | search/audio/transcript/detail ok (via work browser/public fallback) | verified |
| Bilibili | search/detail/audio ok | verified |
| X | `x.com` HTTP 403 on current proxy/node in headless; visible login page opens | needs user login / network node |
| Douyin | captcha page (`验证码中间页`) | needs user verification/login |
| TikTok | regional page (“discontinued operating TikTok in Hong Kong”) | needs another authorized network node |
| Facebook | login page / headless not-found | needs user login |
| WeChat | Sogou page empty in headless; host fallback added | needs user verification or host fallback |
| Vimeo | Cloudflare “Verify to continue” hCaptcha | needs user verification |
| Xiaohongshu | network-risk login restriction | needs user login/network |
| Zhihu | HTTP 40362 anomaly restriction | needs user login/network |
| Weibo | redirects to login | needs user login |
| Kuaishou | JSON result 2 anti-bot | needs user login/network |

A visible dedicated Edge was launched on port 9222 with login tabs for X,
Douyin, TikTok, Facebook, WeChat/Sogou and Vimeo for the user to log in by hand.
At the last check before handoff, no login had been completed; therefore the
minimum-8 **live** verification is **not yet complete** (3 fully verified,
5 awaiting manual login/verification/network). No captcha was bypassed.

## Remaining limitations

- Live X/Douyin/TikTok/Facebook/WeChat verification depends on user login in
  the dedicated window; TikTok region block may require a different authorized
  network, not evasion.
- Platform DOM selectors are generic and may need updating when layouts change.
- Local ASR is verified on short/medium real audio, not stress-tested on
  multi-ten-minute videos; word timestamps lack external alignment validation;
  no domain hotwords/persistent worker/model cache yet.
- Writing lint remains deterministic heuristics; `no-rule-hit` is not proof.
