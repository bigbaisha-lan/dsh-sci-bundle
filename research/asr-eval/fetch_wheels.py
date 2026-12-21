#!/usr/bin/env python3
"""Resolve wheels from a PyPI mirror index and download them in 1 MiB chunks.

Why: this machine's proxy stalls pip's single large-file download (0 bytes after
minutes), but HTTP Range requests at ~85 KB/s are reliable. Install afterwards with
  python -m pip install --no-index --find-links <wheel-dir> faster-whisper soundfile
System Python is never touched; caller passes a venv interpreter.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

PROXY = os.environ.get("HTTPS_PROXY") or "http://127.0.0.1:7897"
OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({"http": PROXY, "https": PROXY}))
CHUNK = 1024 * 1024


def get(url: str, headers: dict | None = None, timeout: int = 40) -> bytes:
    req = urllib.request.Request(url, headers=headers or {})
    with OPENER.open(req, timeout=timeout) as resp:
        return resp.read()


def pick_wheel(pkg: str, index_base: str) -> tuple[str, str]:
    page = get(f"{index_base}{pkg}/").decode("utf-8", "replace")
    links = re.findall(r'href="([^"]+\.whl[^"]*)"', page)
    scored = []
    for href in links:
        url = urllib.parse.urljoin(f"{index_base}{pkg}/", html.unescape(href.split("#")[0]))
        name = url.rsplit("/", 1)[-1]
        low = name.lower()
        score = 0
        if "rc" in low or "dev" in low or re.search(r"\d\.a\d|\d\.b\d", low):  # prefer stable releases
            score -= 300
        if "cp314t" in low or "cp313t" in low:  # free-threaded build: not our interpreter
            score -= 200
        if "cp314-cp314-win_amd64" in low or "cp314-none-win_amd64" in low:
            score += 100
        if "abi3" in low and "win_amd64" in low:
            score += 60
        if "py3-none-any" in low or "py2.py3-none-any" in low:
            score += 40
        if "win_amd64" in low:
            score += 50
        if "win32" in low or "linux" in low or "macos" in low or "manylinux" in low:
            score -= 100
        if "cp313" in low or "cp312" in low or "cp311" in low or "cp310" in low or "cp39" in low:
            score -= 50
        scored.append((score, name, url))
    scored.sort(reverse=True)
    if not scored or scored[0][0] < 0:
        raise RuntimeError(f"no compatible wheel for {pkg}")
    return scored[0][1], scored[0][2]


def download_chunked(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(dest.suffix + ".part")
    first = get(url, headers={"Range": "bytes=0-0"})
    # Range requests may be ignored; check total length from a fresh HEAD-like GET.
    if len(first) != 1:
        data = get(url)
        tmp.write_bytes(data)
        dest.write_bytes(data)
        return
    total = int(first and 0 or 0)  # placeholder; parse from Content-Range separately
    # Determine total via a small helper that returns headers.
    req = urllib.request.Request(url, headers={"Range": "bytes=0-0"})
    with OPENER.open(req, timeout=40) as resp:
        cr = resp.headers.get("Content-Range", "")
        total = int(cr.split("/")[-1]) if "/" in cr else 0
    if total <= 0:
        data = get(url)
        tmp.write_bytes(data)
        dest.write_bytes(data)
        return

    start = tmp.stat().st_size if tmp.exists() else 0
    # If an existing .part is larger than total or was from another file, restart.
    if start > total:
        start = 0
    mode = "ab" if start > 0 else "wb"
    with tmp.open(mode) as fh:
        while start < total:
            end = min(start + CHUNK - 1, total - 1)
            for attempt in range(6):
                try:
                    piece = get(url, headers={"Range": f"bytes={start}-{end}"})
                    if len(piece) != end - start + 1:
                        raise RuntimeError(f"short chunk {len(piece)}")
                    fh.write(piece)
                    fh.flush()
                    start = end + 1
                    break
                except Exception as exc:
                    if attempt == 5:
                        raise
                    time.sleep(1 + attempt)
            print(f"  {dest.name}: {start}/{total} bytes", flush=True)
    tmp.replace(dest)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--index", default="https://mirrors.aliyun.com/pypi/simple/")
    ap.add_argument("--wheel-dir", default=str(Path(__file__).resolve().parent / "wheels"))
    ap.add_argument("packages", nargs="+")
    args = ap.parse_args()

    out = Path(args.wheel_dir).resolve()
    out.mkdir(parents=True, exist_ok=True)
    for pkg in args.packages:
        name, url = pick_wheel(pkg, args.index)
        target = out / name
        if target.is_file():
            print(f"cached {name}", flush=True)
            continue
        print(f"fetching {pkg} -> {name}", flush=True)
        download_chunked(url, target)
        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        print(f"done {name} sha256={digest[:16]}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
