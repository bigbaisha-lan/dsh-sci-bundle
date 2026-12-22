# Local faster-whisper ASR setup (optional)

The plugin never downloads a model or installs Python packages. Local ASR is
enabled only when you point it at an isolated interpreter that already has
`faster-whisper` and a local CTranslate2 model directory.

## 1. Create an isolated environment (Windows example)

```powershell
cd <your-workspace>
python -m venv .venv-asr
.\.venv-asr\Scripts\python.exe -m pip install faster-whisper==1.2.1
```

## 2. Put a model on disk

Any converted faster-whisper model directory works (it must contain
`model.bin`, `config.json`, `tokenizer.json`, `vocabulary.txt`). The project's
evaluation uses `small` (better Chinese accuracy than `base` in our AISHELL-1
comparison: 7.67% vs 19.75% CER, 20 real-speaker samples). Download once with
Python, or let `huggingface_hub` cache it and pass the snapshot path; do not
expect the plugin to fetch it at runtime.

## 3. Configure (choose one)

- Plugin config: `asr: faster-whisper`, `asrPythonPath`, `asrModelPath`.
- Environment or the gitignored `_keys.local.env` in your workspace:

```text
RD_ASR_PYTHON=C:\path\to\.venv-asr\Scripts\python.exe
RD_ASR_MODEL=C:\path\to\models\faster-whisper-small
```

`asrLanguage: zh` adds a Simplified-Chinese prompt and is recommended for
Chinese-only work; `auto` detects language per file. `asrTimeoutMs` defaults
to 30 minutes per transcription. `asrPrompt` is an optional ≤800-character
domain hint (for example proper names, product terms, numbers) passed as
`initial_prompt`; for `zh` it is combined with the Simplified-Chinese prompt.
`asr: host` remains the legacy 45-second
host-provider fallback; `asr: off` disables ASR; `endpoint` is not implemented.

## 4. What you get

`rd_video(op=pack)` uses subtitles first. Without subtitles it runs the offline
worker with VAD, word timestamps and `condition_on_previous_text=False`, then
marks `timestampPrecision: word` only when every segment has real engine words
and nothing was truncated. Otherwise it downgrades to `segment` and sets
`asr-transcript-truncated`. Low-confidence segments/words carry flags. Never
treat ASR text as guaranteed accurate for names, numbers or homophones.
`rd_retrieve(mode=media, mediaKind=audio|transcript, url=...)` is the separate
local yt-dlp path that reuses the dedicated work-browser session.
