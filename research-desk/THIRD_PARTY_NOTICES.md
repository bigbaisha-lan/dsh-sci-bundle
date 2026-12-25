Argument Ledger v3.6 is original code written for this project.

Runtime dependencies: none. The package uses only Node.js built-in modules and
the DSH runtime APIs. It does not redistribute any Python package, model
weights, browser, ffmpeg binary or third-party code/data.

Optional software invoked at runtime on the user's machine (installed
separately; not bundled, not automatically downloaded):
- Python (PSF License) and optionally PyMuPDF (AGPL-3.0 or commercial license)
  for PDF text/structure extraction; users must choose a license suitable for
  their use.
- yt-dlp (Unlicense) for public media/subtitle download; ffmpeg (LGPL/GPL,
  depending on the build) for frames and local audio conversion.
- faster-whisper (MIT), CTranslate2 (MIT), ONNX Runtime and their
  transitive dependencies in the user's isolated environment, plus any local
  Whisper model weights (license depends on the chosen model; see its model
  card).
- Optional local OCR / forced alignment: RapidOCR ONNX Runtime (Apache-2.0),
  OpenCV (Apache-2.0), Pillow (HPND), PyMuPDF (AGPL-3.0 or commercial),
  PyTorch (BSD-3-Clause), transformers (Apache-2.0), and any local wav2vec2 CTC
  model weights the user chooses to install (e.g. facebook/wav2vec2-base-960h,
  jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn; see their model cards).
- Optional local VLM: Ollama vision models or transformers Qwen2.5-VL
  (Apache-2.0 / Qwen license; see the chosen model card). By default the plugin
  uses the vision-capable DSH conversation model already configured by the user;
  no images are uploaded to any new third party by this package itself.
- Microsoft Edge/Chrome (their own licenses) for the optional dedicated work
  browser and CDP; curl (curl license) or Python's standard library for the
  TLS-fallback transport where available.
- Zotero (AGPL-3.0) via its local read-only HTTP API or a temporary copy of
  its SQLite database; nothing is written back to Zotero.

Network services called at runtime belong to their respective owners and are
subject to their own terms: OpenAlex, Crossref, arXiv, Europe PMC, GitHub,
YouTube, Bilibili, X, Douyin, TikTok, Facebook, WeChat (mp.weixin.qq.com
articles), Vimeo, plus optional web search/fetch services
provided by the DSH host. This package contains no third-party code or data
from those services.
