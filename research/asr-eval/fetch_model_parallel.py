"""Download a ModelScope model with parallel Range requests (faster on this proxy)."""
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wheels import OPENER, get  # noqa: E402

MODEL = os.environ.get("RD_ASR_MODEL", "pengzhendong/faster-whisper-small")
FILES = ["config.json", "tokenizer.json", "vocabulary.txt", "model.bin"]
API = f"https://www.modelscope.cn/api/v1/models/{MODEL}/repo?Revision=master&FilePath="
CHUNK = 2 * 1024 * 1024
WORKERS = 8


def total_size(url: str) -> int:
    req = urllib.request.Request(url, headers={"Range": "bytes=0-0"})
    with OPENER.open(req, timeout=40) as r:
        cr = r.headers.get("Content-Range", "")
        return int(cr.split("/")[-1]) if "/" in cr else 0


def fetch_range(url: str, start: int, end: int, dest: Path, index: int) -> None:
    part = dest.with_name(dest.name + f".part{index}")
    if part.is_file() and part.stat().st_size == end - start + 1:
        return
    for attempt in range(8):
        try:
            data = get(url, headers={"Range": f"bytes={start}-{end}"}, timeout=60)
            if len(data) != end - start + 1:
                raise RuntimeError(f"short {len(data)}")
            part.write_bytes(data)
            return
        except Exception:
            if attempt == 7:
                raise
            time.sleep(1 + attempt)


def download(url: str, dest: Path) -> None:
    total = total_size(url)
    if not total:
        dest.write_bytes(get(url))
        return
    ranges = [(s, min(s + CHUNK - 1, total - 1)) for s in range(0, total, CHUNK)]
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        list(ex.map(lambda i: fetch_range(url, ranges[i][0], ranges[i][1], dest, i), range(len(ranges))))
    with dest.open("wb") as out:
        for i in range(len(ranges)):
            part = dest.with_name(dest.name + f".part{i}")
            out.write(part.read_bytes())
            part.unlink()
    print(f"  {dest.name}: {dest.stat().st_size}/{total} bytes", flush=True)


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
        download(API + name, dest)
        print("done", name, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
