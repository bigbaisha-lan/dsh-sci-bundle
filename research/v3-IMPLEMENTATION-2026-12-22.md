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

- `npm run check`: **122 tests, 115 pass, 0 fail, 7 skipped** (real-env tests are
  opt-in); skills in sync; package ok; schema budget ok
  (13 tools, 9,957 chars, headroom 43).
- **Windows lock robustness**: a full-suite run once hit `EPERM` opening
  `.write.lock` during the 12-way concurrent ledger test. `withWriteLock` now
  treats Windows `EPERM/EACCES/EBUSY` as contention only when the lock path
  exists (and still throws true permission errors when it does not); the
  ledger-lock test was rerun 5× (3/3 pass each). Full `npm run check` then
  passed 122/115/0/7.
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
- **Longer-duration ASR stability**: concatenated the 60 s Chinese news clip
  four times (3:59.91 audio, same real speech) and ran the local worker
  directly: `status=ok`, `used=true`, 144 segments, 1,455 words, 125.188 s
  inference + 0.911 s model load, wall 126.6 s (~1.9× realtime on CPU small).
  No crash, no truncation, no error; this is a synthetic repeat, not a claim
  about arbitrary multi-ten-minute public videos. Text errors remained the
  same homophone/proper-name class.
- **Optional domain prompt (`asrPrompt`, ≤800 chars)** was added to the
  worker/host config and tested on the same 60 s clip with a hint list
  (`DeepSeek V4.1、Qwen、千问、Token、算力、订阅与用量…`): wall 33.6 s,
  25 segments, 365 words, `status=ok`; first mentions improved from
  “Deepsea 4.1 / 两亿额度 / 当场近照” to “DeepSeek 4.1 / 每日2亿额度 / 进账”.
  Later occurrences still had “Deepsea / 千问四 / 制补5.3”, so this is a
  partial aid, not a guarantee. Only one clip was checked.
- **Live curl fallback** (added after retesting Vimeo): Node TLS was reset on
  Vimeo/YouTube in this environment; `transport.js` now falls back to OS
  `curl` through the same proxy only for transport resets. Vimeo public
  oEmbed returned `The New Vimeo Player (You Know, For Videos)` (Vimeo, 62 s);
  YouTube public oEmbed returned `Me at the zoo` (jawed, 19 s); X public
  oEmbed returned `just setting up my twttr` (jack).
- **Live WeChat article**: `retrievePlatformUrl('https://mp.weixin.qq.com/s/xqyrRaiBpIcf0jeJzP7W0g', scope=auto)`
  → `ok`, title `DeepSeek Harness 与插件社区共同成长`, author `DeepSeek Harness 团队`,
  2,194 chars, extractor `#js_content`. The Sogou discovery page is empty in
  headless; the host-`web_search` fallback restricted to
  `mp.weixin.qq.com` was exercised through the real `rd_retrieve` handler with
  a mocked host and returned `engine=host-web-search-fallback`, 1 real article
  lead. A real host web_search is available in the running DSH.
- **General lead-only search fallback**: when any platform search page is
  login/captcha-gated or yields no items, `rd_retrieve(mode=search)` may use
  host `web_search` restricted to that platform's domain, canonicalize and
  keep only allowlisted result URLs, and label every item
  `provenanceGrade=search-result-lead` with an explicit “leads only, not
  logged-in search” note. Tested through the real handler with a mocked host
  for X (`login_required` → fallback, status ok, 1 canonical
  `x.com/jack/status/20` item). Unit test `named-platform search falls back...`
  covers it; 122 tests now, 115 pass, 7 optional skipped.
- **Live X single-post page**: dedicated work browser returned
  `https://x.com/jack/status/20` → `browser-cdp`, title `X 上的 jack (@jack)`,
  76 visible chars including the tweet text and counts. X search redirected to
  `x.com/i/jf/onboarding/web?...&mode=login`; after tightening login-gate
  detection it returns `login_required` (not fake `empty`). X public oEmbed
  also works via curl.
- **Live Douyin public short video**: `https://v.douyin.com/8c3kbxr/` resolved
  and was read through the visible dedicated browser → `ok`, `browser-cdp`,
  title `陈滨老师上课啦！今天的课程是—方圆。 #抖音公开课`, 73 visible chars,
  published time 2020-06-23. yt-dlp audio download of that short link failed
  honestly because it redirected to `/collection/...` (unsupported URL), so
  Douyin media is not claimed verified.
- **Live yt-dlp session reuse**: dedicated-profile cookies read over local CDP
  (no browser DB lock error), audio `jNQXAC9IVRw` 309,288 bytes m4a, transcript
  `jNQXAC9IVRw.en.vtt` 440 bytes; `session.cookiesAvailable=true`; temporary
  cookie file deleted. No cookie value appears in output or logs.

## Platform live probe status (honest)

Headless public probe with the local HTTP proxy `127.0.0.1:7897` on 2026-12-22:

| platform | headless result | status |
|---|---|---|
| GitHub | REST search/detail ok | verified |
| YouTube | search/audio/transcript/detail ok (browser + public oEmbed/watch via curl) | verified |
| Bilibili | search/detail/audio ok | verified |
| Vimeo | public oEmbed ok via curl; page login hCaptcha in headless | public read verified; search/login pending user verification |
| X | after manual login: search returned 5 real posts (`work-browser`, title `deepseek harness - Search / X`); post detail returned 455 chars of tweet text | logged-in search + detail verified |
| Douyin | after manual login: search returned 6 videos (`work-browser`); detail `7695788511827365130` returned 82 visible chars + 12 images + 2 media entries | logged-in search + detail verified; media collection link still unsupported |
| TikTok | on the first proxy node returned “discontinued operating TikTok in Hong Kong”; after the user switched to a non-HK authorized node: public video detail `@scout2015/video/6718335390845095173` → `ok`, 93 chars, extractor `video-desc`; standard `/search` returned no items while logged out, public `/discover/deepseek` returned real video leads → `engine=work-browser-discovery`, 5 items with titles. yt-dlp media failed with `Unexpected response from webpage request`. | search via public discovery + detail verified; media/yt-dlp still failed |
| Facebook | after manual login: search returned 4 real posts (noise `Reels`/`Marketplace` filtered out); detail returned 3,242 chars of main post text, title + author `Alan Dao` | logged-in search + detail verified |
| WeChat | public article read via work browser (`#js_content`) ok; host-search discovery fallback tested; Sogou page empty in headless | article read + fallback verified; Sogou search needs user verification |
| Xiaohongshu | network-risk login restriction | needs user login/network |
| Zhihu | HTTP 40362 anomaly restriction | needs user login/network |
| Weibo | redirects to login | needs user login |
| Kuaishou | JSON result 2 anti-bot | needs user login/network |

A visible dedicated Edge was launched on port 9222 with login tabs. The user
manually logged in to X, Douyin and Facebook. Live logged-in checks on
2026-12-22:

- X search `deepseek harness` → `status=ok`, `engine=work-browser`, 5 posts;
  detail `x.com/tianyi/status/2133951673626144982` → `status=ok`,
  `browser-cdp`, 455 chars, full tweet text. X search had returned
  `login_required` before login, confirming the gate changed only after the
  user's manual login.
- Douyin search `deepseek harness` → `status=ok`, 6 videos; detail
  `douyin.com/video/7695788511827365130` → `status=ok`, title, 82 visible
  chars, 12 images, 2 media entries.
- Facebook search `deepseek` → `status=ok`, 4 real posts after filtering
  navigation (`Reels`, `Marketplace`). Detail of Alan Dao's post initially
  picked a recommended-post article; the Facebook-specific extractor now
  selects the article matching the post path / excluding “推荐帖子” and returns
  title, author `Alan Dao`, 3,242 chars of the actual post, extractor
  `facebook-main-post-article`. Regression test added for Facebook URL
  filtering.
- TikTok search was retried after user login and still returns `blocked`
  (`region` — “discontinued operating TikTok in Hong Kong”) until the user
  switched to another authorized node. After the switch, TikTok returned to
  normal: the public video detail above worked, and although `/search` still
  gave no items while logged out, the new public `/discover/<query>` fallback
  returned 5 real video leads with titles/URLs
  (`engine=work-browser-discovery`). The browser harvest was also improved to
  read card context from wider ancestors and use image alt text, so TikTok
  cards get descriptive titles. TikTok yt-dlp media download still failed
  (`Unexpected response from webpage request`) and is reported honestly.
  Xiaohongshu/Zhihu/Weibo/Kuaishou/Sogou search were not logged in/verified.

Of the agreed minimum 8, **all 8 are now live verified for search/read**
(GitHub, YouTube, Bilibili, X search+detail, Douyin search+detail, Facebook
search+detail, WeChat read + fallback discovery, TikTok public discovery
search + detail). Overall platforms with a live verified capability: **9**
(the eight above + Vimeo public oEmbed). Honest caveats: WeChat search is a
lead-only host fallback (not logged-in Sogou search); TikTok search uses the
public discovery/tag fallback (not logged-in `/search`) and TikTok yt-dlp
media failed. No captcha was bypassed.

## Remaining limitations

- X/Douyin/Facebook logged-in checks passed after the user's manual login.
  After switching to a non-HK authorized node, TikTok public discovery search
  and detail passed; logged-in TikTok `/search` and yt-dlp media remain
  unverified (yt-dlp failed on this environment). WeChat Sogou logged-in search
  and Xiaohongshu/Zhihu/Weibo/Kuaishou remain unverified (no login/user
  verification in the dedicated window).
- Platform DOM selectors are generic and may need updating when layouts change.
- Local ASR is verified on short/medium real audio, not stress-tested on
  multi-ten-minute videos; word timestamps lack external alignment validation;
  no domain hotwords/persistent worker/model cache yet.
- Writing lint remains deterministic heuristics; `no-rule-hit` is not proof.

## Cache hygiene and self-review (post-completion, 2026-12-22 evening)

- **Cleaned by hand**: removed workspace `.desk/rd-video/frames` and
  `.desk/retrieval/media` test outputs (4 Bilibili audio/info files, YouTube
  test audio/info/subtitle, test frames); removed 9 leftover `pip-*` temp
  directories from the previous ASR environment setup; removed 10 `%TEMP%`
  test directories (`rd-audit-*`, `rd-pdftest-*`, `edge-proxy-test-*`).
  No `research-desk/.desk` artifacts or `%TEMP%/rd-*` test directories remain
  after the final check. `research/usage-audit/` is untracked, was not created
  by this implementation, and was left untouched.
- **Kept intentionally**: `.venv-asr` + `faster-whisper-small` (runtime ASR),
  `faster-whisper-base` (benchmark comparison reference), `_keys.local.env`
  (local keys/ASR paths, never printed), the dedicated work-browser profile
  (needed for the user's manual logins; no cookie is exported to the model).
- **Automatic cleanup added**:
  - `writeSearchCache` now keeps only the newest 10 per-query snapshots in
    `.desk/searches/` (all older `*.json` pruned), always retains `last.json`
    for `op=import`, and removes stale `.tmp` atomic-write files older than
    1 hour. Best-effort; never fails a search. New test:
    `per-query search cache stays bounded while last.json remains importable`
    (13 searches → ≤10 files, last still imports).
  - `rd_retrieve(mode=media)` removes yt-dlp's internal `.info.json` / `.part` /
    `.ytdl` sidecars produced by the current run on both success and failure;
    downloaded media/subtitle outputs remain as requested user deliverables.
    Live-verified on Bilibili `BV1LiUfzYEUT` in a temp workdir: status ok,
    1,097,407-byte m4a, outDir contained only the m4a (no `.info.json`).
  - Existing cleanup retained: yt-dlp cookies temp files deleted in `finally`,
    ASR temp audio dir deleted in `finally`, ASR HTTP/temp files cleaned,
    each browser search/detail tab closed after harvest.
- **Current environment note**: after the user switched the proxy node,
  YouTube oEmbed still works (`ok`, 200), but a live yt-dlp audio retry now
  returns `No video formats found!` on this node. YouTube media had worked
  on the previous node; this is a network/site-side change, not a code
  regression. Bilibili media still succeeded on the new node.
- **Self-review regression found and fixed — loopback/system proxy**: while
  re-running the optional real tests, the yt-dlp loopback→worker test failed
  with `HTTP Error 502: Bad Gateway` on `http://127.0.0.1:<port>/...`.
  Root cause: the user's proxy client had enabled the Windows system proxy
  (`ProxyEnable=1`), and yt-dlp (Python) read that system proxy for localhost
  even though Node did not. The plugin now explicitly passes `--proxy ""` for
  loopback/local URLs in the ASR audio downloader and `media.js` yt-dlp
  probe/resolve helpers, and skips session cookies for loopback. With the
  system proxy still enabled, the optional real suite passed **7/7** again
  (real faster-whisper, AISHELL, silence VAD, loopback yt-dlp→worker, ffmpeg
  JPEG). External URLs still use the resolved proxy.
- **Final checks after cleanup**: `npm run check` → **123 tests, 116 pass, 0 fail,
  7 optional skipped**; package ok (69 files, 765.5 KiB); schema ok (13 tools,
  9,957 chars); skills in sync; optional real suite 7/7 pass; `git diff --check`
  clean. `git status` shows
  only our modified files plus untracked `research/usage-audit/`.
