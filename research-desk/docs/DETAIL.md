# Research Desk — details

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

## Search and review

`rd_search` calls OpenAlex, Crossref, arXiv and Europe PMC (per-source failure
is isolated). Results merge by DOI/arXiv/PMID/PMCID (`mergedFrom`) and the
filter is visible: it reports how many were removed and why, with a rule
version. Query logs go under `.desk/` (`search_log.json`). `rd_review`
recomputes PRISMA counts from the log and decisions; `partial` lines are never
counted.

## Retrieval

`rd_retrieve(mode=url)` handles public GitHub repos/README/files, YouTube
oEmbed and watch-page metadata, Bilibili view metadata, X single-post oEmbed
and generic web pages. `mode=search` asks the host search tools for candidate
URLs (no engine is reimplemented); `mode=discovery` reports which host search
tools exist. `scope=user-session` returns `login_required` in this build.
Results are `RetrievedItem` values — they do not enter the ledger until you
call `rd_source_add` / `rd_passage_add`.

## Video and writing

- `rd_video(op=probe)` reports subtitle availability and coverage; less than
  60% coverage is flagged `caption-partial`. `op=pack` gates frames (rejecting
  flat full frames and flat centres) and requires a `proves` statement before
  a frame enters `supports`.
- `rd_writing(op=dissect)` reads 5–10 PDFs (TOC first, font-size fallback);
  `op=prepare` refuses drafting without a human-signed claim carrying evidence;
  `op=review` and `op=check` return a findings list with evidence, never a
  score and never auto-rewrites. Chinese and English paragraphs use their own
  marker sets.

## Limitations to keep in mind

- No OCR or local vision model; image content reports `unsupported`.
- ASR off by default. Enabling `asr: host` is only useful once a host speech
  provider is configured and its transcription has been verified.
- User-session browser retrieval (CDP) is not implemented in this build; it
  returns `login_required` honestly.
- Only one writer at a time. A `kbDir` inside the plugin package is refused.
- `ToolResultNode` presentation meta is used by the status view when
  available, with a text-parse fallback; visual rendering was not verified
  inside a live page in this build.
