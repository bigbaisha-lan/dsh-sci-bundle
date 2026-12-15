#!/usr/bin/env python3
"""
下载 Aut_Sci_Write 剩余源码到本地，并校验完整性。

## 为什么先落地再读

用户要求"认真完整读取"。逐条 web_fetch 有两个问题：
  1. 每次都可能超时/抖动，读到的可能是截断内容
  2. 无法证明"我读到的是完整文件"

所以先把文件全部下载到 _research/sources/，
**逐个用 GitHub API 报告的 blob size 校验字节数**，
字节数不符就报错重下。只有校验通过的文件才算"读到了"。
"""

from __future__ import annotations

import json
import os
import ssl
import sys
import time
import urllib.request

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEST = os.path.join(ROOT, "_research", "sources", "Aut_Sci_Write")
BASE = "https://raw.githubusercontent.com/ShZhao27208/Aut_Sci_Write/main/"

# (相对路径, GitHub API 报告的字节数) —— 字节数来自 git/trees 的真实返回
FILES = [
    ("skills/sci-download/arxiv_download.py", 6936),
    ("skills/sci-download/cnki_download.py", 22372),
    ("skills/sci-download/config.py", 6337),
    ("skills/sci-download/elsevier_download.py", 6474),
    ("skills/sci-download/ieee_download.py", 8625),
    ("skills/sci-download/pubmed_download.py", 9717),
    ("skills/sci-download/sci_download.py", 9182),
    ("skills/sci-download/semantic_scholar_download.py", 7503),
    ("skills/sci-download/springer_download.py", 7068),
    ("skills/sci-download/unpaywall_download.py", 5560),
    ("skills/sci-download/webvpn_crypto.py", 1574),
    ("skills/sci-search/sci_search.py", 46070),
    ("skills/sci-search/SKILL.md", 6889),
    ("skills/sci-extract/extract_core_insights.py", 37230),
    ("skills/sci-extract/harvest_paper.py", 14071),
    ("skills/sci-extract/harvester/__init__.py", 477),
    ("skills/sci-extract/harvester/env.py", 3124),
    ("skills/sci-extract/harvester/figures.py", 9466),
    ("skills/sci-extract/harvester/fulltext.py", 8287),
    ("skills/sci-extract/harvester/http.py", 5464),
    ("skills/sci-extract/harvester/identify.py", 4436),
    ("skills/sci-extract/harvester/jats.py", 19397),
    ("skills/sci-extract/harvester/metadata.py", 41649),
    ("skills/sci-extract/harvester/oa_package.py", 6431),
    ("skills/sci-extract/harvester/render.py", 31648),
    ("scripts/extract_core_insights.py", 319),
    ("scripts/zotero.py", 302),
]


def fetch(url: str, timeout: int = 40) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout, context=CTX) as resp:
        return resp.read()


def main() -> None:
    os.makedirs(DEST, exist_ok=True)
    manifest = {"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "files": [], "failures": []}
    total_bytes = 0

    for rel, expected in FILES:
        target = os.path.join(DEST, rel.replace("/", os.sep))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        url = BASE + rel
        ok = False
        last_error = None
        for attempt in range(3):
            try:
                data = fetch(url)
                if len(data) != expected:
                    last_error = f"size mismatch: got {len(data)}, expected {expected}"
                    time.sleep(1.5)
                    continue
                with open(target, "wb") as fh:
                    fh.write(data)
                ok = True
                total_bytes += len(data)
                manifest["files"].append({"path": rel, "bytes": len(data), "expected": expected, "verified": True})
                print(f"  OK   {len(data):6d}B  {rel}")
                break
            except Exception as error:  # noqa: BLE001
                last_error = f"{type(error).__name__}: {error}"
                time.sleep(1.5)
        if not ok:
            manifest["failures"].append({"path": rel, "expected": expected, "error": last_error})
            print(f"  FAIL {rel} — {last_error}")

    manifest["totalBytes"] = total_bytes
    manifest["verifiedCount"] = len(manifest["files"])
    manifest["failedCount"] = len(manifest["failures"])
    with open(os.path.join(ROOT, "_research", "autsci-source-manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)

    print(f"\n下载完成: {manifest['verifiedCount']}/{len(FILES)} 文件校验通过, {total_bytes} 字节")
    if manifest["failures"]:
        print(f"失败 {manifest['failedCount']} 个:")
        for f in manifest["failures"]:
            print(f"  · {f['path']}: {f['error']}")
        sys.exit(2)


if __name__ == "__main__":
    main()
