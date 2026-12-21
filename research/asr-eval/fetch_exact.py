"""Fetch one exact wheel URL via the chunked downloader (no resolver guessing)."""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_wheels import download_chunked, get, OPENER  # noqa: E402

BASE = "https://mirrors.aliyun.com/pypi/packages/"
# Exact URLs discovered from the mirror index on 2026-12-21.
TARGETS = {
    "tokenizers-0.23.3-cp310-abi3-win_amd64.whl": None,
    "huggingface_hub-2.8.0-py3-none-any.whl": None,
    "numpy-2.5.5-cp314-cp314-win_amd64.whl": None,
    "huggingface_hub-0.36.2-py3-none-any.whl": None,
    "tqdm-4.70.2-py3-none-any.whl": None,
}


def resolve(name: str) -> str:
    if name.startswith("tokenizers"):
        pkg = "tokenizers"
    elif name.startswith("numpy"):
        pkg = "numpy"
    elif name.startswith("tqdm"):
        pkg = "tqdm"
    else:
        pkg = "huggingface-hub"
    import html
    import re
    import urllib.parse
    page = get(f"https://mirrors.aliyun.com/pypi/simple/{pkg}/").decode("utf-8", "replace")
    for href in re.findall(r'href="([^"]+\.whl[^"]*)"', page):
        url = urllib.parse.urljoin(f"https://mirrors.aliyun.com/pypi/simple/{pkg}/", html.unescape(href.split("#")[0]))
        if url.rsplit("/", 1)[-1] == name:
            return url
    raise RuntimeError(f"not found: {name}")


def main() -> int:
    out = Path(__file__).resolve().parent / "wheels"
    out.mkdir(exist_ok=True)
    for name in TARGETS:
        dest = out / name
        if dest.is_file():
            print("cached", name)
            continue
        url = resolve(name)
        print("fetching", url, flush=True)
        download_chunked(url, dest)
        print("done", name, dest.stat().st_size, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
