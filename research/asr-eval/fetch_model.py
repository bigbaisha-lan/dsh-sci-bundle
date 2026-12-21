"""Download a faster-whisper model from ModelScope in 1 MiB chunks.

faster-whisper's WhisperModel accepts a local directory containing:
  config.json, model.bin, tokenizer.json, vocabulary.txt
"""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wheels import download_chunked, get  # noqa: E402

MODEL = os.environ.get("RD_ASR_MODEL", "pengzhendong/faster-whisper-base")
FILES = ["config.json", "tokenizer.json", "vocabulary.txt", "model.bin"]
API = f"https://www.modelscope.cn/api/v1/models/{MODEL}/repo?Revision=master&FilePath="


def main() -> int:
    out = Path(__file__).resolve().parent / "models" / MODEL.split("/")[-1]
    out.mkdir(parents=True, exist_ok=True)
    meta = json.loads(get(f"https://www.modelscope.cn/api/v1/models/{MODEL}/repo/files?Revision=master"))
    sizes = {f["Name"]: f.get("Size") for f in meta.get("Data", {}).get("Files", [])}
    for name in FILES:
        dest = out / name
        expected = sizes.get(name)
        if dest.is_file() and (not expected or dest.stat().st_size == expected):
            print("cached", name, flush=True)
            continue
        print(f"fetching {name} ({round((expected or 0)/1048576,1)} MiB)", flush=True)
        download_chunked(API + name, dest)
        print(f"done {name} {dest.stat().st_size}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
