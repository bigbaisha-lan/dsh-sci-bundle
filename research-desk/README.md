# Argument Ledger

**An evidence ledger for argument-driven writing** for DeepSeek Harness.

Every claim is pinned to a passage (page, timestamp, or character range); every
gap is argued in three legs; and **only a human can sign a claim or rule on a
gap**. The ledger is plain JSON under `kb/` in your session directory —
readable, diffable, portable.

## What it does

- **Evidence ledger** — `rd_source_add`, `rd_passage_add`, `rd_claim_add`,
  `rd_gap_add`, `rd_status`, `rd_library_find`.
- **Literature search and review logging** — `rd_search` (OpenAlex, Crossref,
  arXiv, Europe PMC) with dedupe, a visible filter and an audit log under
  `.desk/`; `rd_snowball`; `rd_review` (PRISMA counts recomputed from logs).
- **Citation verification** — `rd_search(op=verify, citation=...)` checks
  DOI/title/authors/year against Crossref and returns per-field
  `verified | mismatch | partial | unknown | not-given` plus an overall
  `verified | mismatch | inconclusive` verdict. It never auto-fixes a DOI and
  rejects low-similarity search hits (title similarity < 0.7).
- **Platform retrieval (v3)** — `rd_retrieve` searches/reads 13 platforms
  (GitHub, YouTube, Bilibili, X, Douyin, TikTok, Xiaohongshu, Zhihu, Weibo,
  Kuaishou, Facebook, WeChat Official Accounts, Vimeo) using stable public
  APIs where available and a **dedicated work browser** (separate Edge
  profile) for logged-in pages. `mode=session` opens the platform login page;
  `mode=media` downloads audio/video/subtitles with optional local `yt-dlp`
  reusing the dedicated profile's session. It never writes the ledger.
- **Video argument cards** — `rd_video` (subtitles, coverage, frame gate,
  `proves`, saved frame paths, chapters). A real local **faster-whisper**
  backend (`asr=faster-whisper`, alias `local`) provides word timestamps and
  confidence flags when subtitles are absent; the legacy host fallback
  (`asr=host`) remains. Models are never downloaded automatically.
- **Writing checks** — `rd_writing` (real section-body rhythm statistics from
  dissect, real grouped drafting tasks from prepare, sentence-level argument
  lint in Chinese or English).
- **Capability report** — `rd_capability`.

13 tools total. Zero runtime npm dependencies.

## Install

The package is a DSH bundle (`argument-ledger-bundle`, version 3.0.0).
Install the directory with DSH's Plugin Manager (Plugins → Add plugin) or
`plugin_manager install_bundle` pointing at this directory. `engines.dsh` is
`^0.3.0-rc.2` (top-level). The bundle adds one row (`research-desk`) with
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
| `asrTimeoutMs` | `1800000` | Wall-clock timeout per transcription. |
| `proxy` | `auto` (bundle patch) | HTTP proxy for API/search requests: `''` follows env only, `auto` also probes common local ports, or explicit `http(s)://...`. Browser/yt-dlp use the same resolved proxy. |
| `browserAccess` | `true` | Enable the dedicated work-browser platform layer. Disable for public-API-only use. |
| `browserAutoLaunch` | `true` | Auto-start the dedicated Edge when a platform task needs it. |
| `browserProfileDir` | `''` | Work profile directory; empty = `<DSH_HOME>/argument-ledger/work-browser`. Never the daily profile. |
| `browserPath` | `''` | Optional explicit browser executable path. |
| `browserHeadless` | `false` | Headed by default so the user can log in and see the page. |
| `reuseWorkBrowserSessionForMedia` | `true` | Local yt-dlp may reuse the dedicated work browser session (read over local CDP, used only in a short-lived temp file, then deleted). |
| `mediaTimeoutMs` | `300000` | Timeout for one yt-dlp media/transcript download. |
| `cdpPort` | `9222` | local DevTools endpoint for opt-in user-session retrieval. |
| `cdpAllowHosts` | `[]` | exact hosts allowed for user-session reading; empty = disabled. |
| `zoteroDataDir` | `''` | Zotero data directory for the read-only SQLite copy fallback; empty = `$ZOTERO_DATA_DIR` or `~/Zotero`. Only used when the local API is unreachable. |

## Configuration and credentials

- Keys are resolved from host credentials, then environment variables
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
- **Dedicated work browser.** The user logs in by hand once in a separate Edge profile. The plugin auto-searches/navigates that window over local CDP and extracts visible page text/metadata. It never touches the daily browser profile and never returns cookies. `scope=public` avoids the session; `scope=auto`/`user-session` use the dedicated profile. `mode=session, platform=<id>` opens the login page for you.
- **Platform coverage and honesty.** GitHub uses its REST API; YouTube/Bilibili/Vimeo have public metadata adapters plus browser; X/Douyin/TikTok/Facebook/WeChat/Xiaohongshu/Zhihu/Weibo/Kuaishou rely on the work browser. Live checks here: GitHub search/detail; YouTube search/audio/subtitle; Bilibili search/detail/audio; Vimeo public oEmbed; WeChat public article read + host-search fallback; after the user logged in by hand, X search (5 real posts) + post detail, Douyin search (6 videos) + video detail, and Facebook search (4 real posts) + post detail were verified. After switching to a non-Hong-Kong authorized node, TikTok public video detail worked; its standard `/search` page returned no items while logged out, so search automatically falls back to the platform's public `/discover/<query>` (or `/tag/<query>`) page and returned 5 real video leads with titles (engine `work-browser-discovery`). TikTok yt-dlp media download still failed on the current extractor/web response and is not claimed verified. Xiaohongshu/Zhihu/Weibo/Kuaishou were not logged in/verified. Failed or gated states are reported, not faked; when a platform page is gated, domain-restricted host search may return lead-only results labelled as such.
- **Zotero is read-only.** The local API is preferred. If it is unreachable and a local `zotero.sqlite` exists, the plugin copies the database (plus `-wal`/`-shm` when present) to a temporary directory under the system temp directory, reads the copy through Node's built-in `node:sqlite`, and deletes the copy in `finally`; it never writes to Zotero and never opens a Zotero window. Top-level items include their **annotations** (highlight/underline/note/text/image metadata, text, comment, page label, position) mapped through the attachment's parent item; both API and DB-copy paths expose the same `annotations` shape. Only `highlight` type mapping is live-verified; other numeric DB type codes are shown as `type-<n>` until confirmed.
- **No OCR, no local VLM.** Subtitles/user transcripts remain first choice. When they are absent and local ASR is enabled with a present interpreter/model, faster-whisper runs offline with VAD, word timestamps and `condition_on_previous_text=False`; it reports `word` precision only when every segment has real engine words and nothing was truncated, otherwise it downgrades to segment precision and marks truncation. Low-confidence segments/words are flagged; small/base models still make Chinese homophone/proper-name/number errors, so human review is required. Optional `asrPrompt` supplies a short initial-prompt hint for names/terms, but automatic hotword biasing, stress testing on arbitrary multi-ten-minute videos, and external word-timing validation are not done; "保证精准" is not claimed. Legacy `asr=host` timestamps remain 45 s chunk boundaries, not word-level.
- **Optional binaries** (`yt-dlp`, `ffmpeg`, Python + PyMuPDF, the isolated
  faster-whisper venv/model) are not
  bundled. `rd_capability` reports what is missing; tools degrade with a
  status instead of crashing.
- **Ledger write lock.** Writers take a short-lived exclusive `kb/.write.lock`
  (wait up to 3 s, then `ledger-locked`; a lock older than 30 s is reclaimed).
  Readers stay lock-free. This serializes processes sharing one kb directory;
  it is not a multi-record transaction.
- **Network behavior:** HTTP transport is proxy-aware (env, explicit URL, or
  `auto` local-port probe) with zero npm dependencies. Some origins reset
  Node's TLS handshake (observed on Vimeo/YouTube in this environment); for
  those transport errors only, the transport falls back to the operating
  system's `curl` through the same proxy (no extra npm dependency). The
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
  files stay under `.desk/retrieval/media/` until you delete them.

## Privacy

The plugin stores only what you tell it in the ledger, plus search/review
logs under `.desk/` in your working directory. It does not send telemetry.

## Tools at a glance

| tool | purpose |
|---|---|
| `rd_source_add` / `rd_passage_add` / `rd_claim_add` / `rd_gap_add` | write ledger records; authority is never accepted from the model |
| `rd_status` | counts, attention, role/depth, tension, readiness, next action |
| `rd_library_find` | BM25 + Chinese bigram search inside the ledger; `source=zotero` reads Zotero read-only (local API, or a temporary DB copy when Zotero is not running) and includes each item's annotations (text, comment, pageLabel, position) in the read-only result; nothing is written to the ledger automatically |
| `rd_search` | search/import/journal/journal_derive/fulltext/verify |
| `rd_snowball` | forward/backward citations |
| `rd_review` | init/log/screen/extract/status/figure |
| `rd_retrieve` | 13-platform search/read; `mode=session` opens login; `mode=media` downloads audio/video/transcripts; `mode=discovery` lists platforms and host discovery tools |
| `rd_video` | probe/pack argument cards |
| `rd_writing` | dissect/prepare/review/check |
| `rd_capability` | capability probes |

Human-only commands: `/sign <claimId> [verified|disputed|unsupported] [note]`
and `/rule <gapId> accept|reject [note]`.

## Develop

```sh
node scripts/build-skills.mjs   # regenerate src/host/skills.gen.js
node scripts/check-skills.mjs   # fail if skills and generated file drift
node scripts/check-package.mjs  # manifest / files / no secrets / no big dirs
node scripts/check-schema-budget.mjs  # fixed 13 tools + compact schema <= 10,000 chars
node --test test/*.test.mjs     # offline tests
```

## License

MIT. See [LICENSE](LICENSE).
