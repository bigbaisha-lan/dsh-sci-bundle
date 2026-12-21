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
- **General-purpose retrieval** — `rd_retrieve` (public GitHub, YouTube
  oEmbed/watch page, Bilibili view, X single-post oEmbed, generic web page);
  reuses host discovery tools and never writes the ledger.
- **Video argument cards** — `rd_video` (subtitles, coverage, frame gate,
  `proves`). Optional host-local ASR fallback is **off by default** (`asr=host`
  enables it only when no subtitles are present and a ready host-local provider
  exists; never cloud; chunk-boundary timestamps only — see Limits).
- **Writing checks** — `rd_writing` (dissect sample PDFs, prepare drafting,
  review/check argument structure in Chinese or English).
- **Capability report** — `rd_capability`.

13 tools total. Zero runtime npm dependencies.

## Install

The package is a DSH bundle (`argument-ledger-bundle`, version 2.0.0).
Install the directory with DSH's Plugin Manager (Plugins → Add plugin) or
`plugin_manager install_bundle` pointing at this directory. `engines.dsh` is
`^0.3.0-rc.2` (top-level). The bundle adds one row (`research-desk`) with
configuration:

| field | default | meaning |
|---|---|---|
| `kbDir` | `''` | ledger directory; empty = `<session working directory>/kb`. Refuses paths inside the plugin package. |
| `registerSkills` | `true` | register the four bundled skills. |
| `asr` | `off` | `off \| host \| endpoint`; `off` unless explicitly enabled. `host` calls only a **ready host-local** speech provider for videos with no subtitles, after downloading audio and splitting into 45 s WAV chunks; `endpoint` is not implemented yet. Never sends audio to a cloud provider. |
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

- **Does not bypass** paywalls, login walls or captchas; does not read cookies,
  passwords or form values; does not forge fingerprints or mimic humans.
- **Public adapters + opt-in user-session reading.** User-session retrieval reads only visible text from a page you open yourself in an Edge launched with `--remote-debugging-port`, and only for hosts in `cdpAllowHosts`; it never reads cookies or navigates. X search/timelines, Douyin, TikTok, YouTube subtitles and Bilibili login endpoints need a user session or an authorized API and otherwise return `login_required`.
- **Zotero is read-only.** The local API is preferred. If it is unreachable and a local `zotero.sqlite` exists, the plugin copies the database (plus `-wal`/`-shm` when present) to a temporary directory under the system temp directory, reads the copy through Node's built-in `node:sqlite`, and deletes the copy in `finally`; it never writes to Zotero and never opens a Zotero window. Top-level items include their **annotations** (highlight/underline/note/text/image metadata, text, comment, page label, position) mapped through the attachment's parent item; both API and DB-copy paths expose the same `annotations` shape. Only `highlight` type mapping is live-verified; other numeric DB type codes are shown as `type-<n>` until confirmed.
- **No OCR, no local VLM; ASR is optional and limited.** Host-local ASR fallback exists only for `asr=host` and only when the provider is already `ready` (the plugin never triggers model preparation/download). Transcript is marked machine-generated; its `tStart`/`tEnd` come from real 45 s audio chunk boundaries + provider-reported `audioSeconds`, **not word-level timestamps**; names, numbers and low-confidence text require human/frame review ("保证精准" is not claimed). Image content and OCR/VLM remain `unsupported`; subtitles/user transcripts remain first choice.
- **Optional binaries** (`yt-dlp`, `ffmpeg`, Python + PyMuPDF) are not
  bundled. `rd_capability` reports what is missing; tools degrade with a
  status instead of crashing.
- **Ledger write lock.** Writers take a short-lived exclusive `kb/.write.lock`
  (wait up to 3 s, then `ledger-locked`; a lock older than 30 s is reclaimed).
  Readers stay lock-free. This serializes processes sharing one kb directory;
  it is not a multi-record transaction.
- **Network behavior:** search adapters use Node `fetch` (which does not read
  the system proxy); `rd_retrieve`'s generic web mode prefers the host `web`
  service when present.
- **Data retention:** `.desk/` is a deletable cache/audit directory; the
  ledger under `kb/` is yours. No background tasks.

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
| `rd_retrieve` | public URL / platform retrieval; `mode=search` discovers via host tools; `mode=discovery` reports host tools |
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
