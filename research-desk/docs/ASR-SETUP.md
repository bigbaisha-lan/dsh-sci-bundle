# Local faster-whisper ASR setup

The plugin never downloads a model or installs Python packages. The bundle's
default config selects `asr: faster-whisper`, but the backend stays unavailable
until you configure an isolated interpreter and a local CTranslate2 model
directory. Until then `rd_capability` reports `unsupported`/missing and
`rd_video` falls back to subtitles only. Nothing is uploaded and no model is
downloaded automatically.

## 1. Create an isolated environment (Windows example)

```powershell
cd <your-workspace>
python -m venv .venv-asr
.\.venv-asr\Scripts\python.exe -m pip install faster-whisper==1.2.1
```

## 2. Put a model on disk

Any converted faster-whisper model directory works (it must contain
`model.bin`, `config.json`, `tokenizer.json`, and `vocabulary.txt` or
`vocabulary.json`). We evaluated:

| model | AISHELL-1 subset (20 speakers) | speed on the same ~60 s Bilibili clip | notes |
|---|---|---|---|
| `faster-whisper-base` | 19.75% CER | — | old baseline; noticeably worse on Chinese |
| `faster-whisper-small` | 7.67% CER | ~31 s total (464 MB model) | fastest; recommended when CPU/RAM is tight |
| `faster-whisper-large-v3-turbo` | **2.55% CER** | ~57 s total (1.61 GB model) | clearly better accuracy; slower and larger |

**How to read CER (character error rate):** CER is the share of characters
that had to be inserted, deleted or substituted to match the reference
transcript. 2.55% means roughly 2–3 character errors per 100 Chinese
characters; 7.67% means roughly 7–8 per 100. On this fixed 20-sentence
read-speech subset turbo cuts the error rate to about one third of small (14 of
20 sentences had 0% error), so **yes, the improvement is large and
repeatable**. It is not a guarantee for every video: noisy speech, music,
accents, proper names and numbers still fail, and 20 AISHELL-1 sentences are
too small to extrapolate to all domains. On the real Bilibili clip, small and
turbo both produced complete word timestamps, while turbo reduced
low-confidence words from 16 to 3. `asrPrompt` and `asrHotwords` bias toward
given names/terms but have no human gold standard here, so they are hints,
not a proven accuracy gain. Full evidence:
`research/asr-eval/RESULTS-2026-12-22.md` (in the git checkout; not shipped in
the installed plugin tarball).

Model directories are large and are not bundled. Download once with your own
tooling (or let `huggingface_hub` cache a snapshot and pass its path); do not
expect the plugin to fetch it at runtime.

## 3. Configure (choose one)

- Plugin config: `asr: faster-whisper`, `asrPythonPath`, `asrModelPath`.
- Environment variables.
- The gitignored `_keys.local.env` in the **session working directory** (also
  checked in the process cwd and the package's parent directory at load):

```text
RD_ASR_PYTHON=C:\path\to\.venv-asr\Scripts\python.exe
RD_ASR_MODEL=C:\path\to\models\faster-whisper-small
```

Precedence is process env, then `<session workdir>/_keys.local.env`, then the
plugin config values. This works even when the desktop host process cwd differs
from the session working directory.

Options:
- `asrLanguage: zh` adds a Simplified-Chinese prompt and is recommended for
  Chinese-only work; `auto` detects language per file.
- `asrPrompt` is an optional ≤800-character domain hint passed as
  `initial_prompt` (for `zh` combined with the Simplified-Chinese prompt).
- `asrHotwords` is an optional ≤800-character list of names/terms passed to
  faster-whisper's `hotwords` biasing. Use it for repeated proper nouns,
  product names and numbers; it is a hint, not a guarantee.
- `asrTimeoutMs` defaults to 30 minutes for the whole URL→download→transcribe
  path (download and worker share one total budget; neither gets a fresh full
  timeout).
- `asr: host` remains the legacy 45-second host-provider fallback; `asr: off`
  disables ASR; `endpoint` is not implemented; an unknown `asr` value is
  rejected at load time.

## 4. What you get

`rd_video(op=pack)` uses subtitles first. Without subtitles it runs the offline
worker with VAD, word timestamps and `condition_on_previous_text=False`, then
marks `timestampPrecision: word` only when every segment has real engine words
and nothing was truncated. Otherwise it downgrades to `segment` and sets
`asr-transcript-truncated`. Low-confidence segments/words carry flags; the
result records the engine/model and whether `asrPrompt`/`asrHotwords` were
used. Never treat ASR text as guaranteed accurate for names, numbers or
homophones.

`rd_retrieve(mode=media, mediaKind=audio|transcript, url=...)` is the separate
local yt-dlp path that reuses the dedicated work-browser session. On Windows,
HTTP downloads run with `HF_HUB_OFFLINE=1`; loopback media explicitly bypasses
system proxies; external media uses the normal proxy setting.

## 5. Verification commands

```powershell
# Source checkout only (test/ is not in the installed plugin tarball):
# offline worker + real audio integration tests (opt-in)
$env:RD_ASR_REAL='1'; $env:RD_MEDIA_REAL='1'
node --test test/asr-real.test.mjs test/media-real.test.mjs

# capability report through DSH tools
# rd_capability -> asrLocal.ready/missing/hint
```
