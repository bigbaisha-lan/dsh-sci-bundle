#!/usr/bin/env python3
"""
校园网资源可达性探测。

## 背景
使用者说明：当前电脑在校园网，学校购买了 IEEE 等数据库，
CNKI 和国内期刊（雷达学报、自动化学报、电子与信息学报等）也可通过校园网访问。

## 目的
不是绕过任何访问控制，而是确认：
  1. 这些站点从当前环境能否 HTTP 可达
  2. 是否返回登录/IP 认证页
  3. 哪些路径有公开 API/OA 版本，哪些必须浏览器会话

只访问公开首页、API 入口与明确的研究资源入口，不做登录绕过、不爬正文。
"""

from __future__ import annotations

import json
import os
import re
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
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

OUT = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "_research",
)

TARGETS = [
    ("ieee-home", "https://ieeexplore.ieee.org/"),
    ("ieee-document", "https://ieeexplore.ieee.org/document/9632847"),
    ("sciencedirect", "https://www.sciencedirect.com/"),
    ("springer", "https://link.springer.com/"),
    ("wos", "https://www.webofscience.com/wos/woscc/basic-search"),
    ("cnki-home", "https://www.cnki.net/"),
    ("cnki-scholar", "https://kns.cnki.net/"),
    ("radar-journal", "https://radars.ac.cn/"),
    ("acta-automatica-sinica", "https://www.aas.net.cn/cn/article.dhtml?天线"),
    ("journal-electronics", "https://jeit.ac.cn/"),
    ("unpaywall-probe", "https://api.unpaywall.org/v2/10.1109/TGRS.2013.2259178?email=rd.campus.probe@gmail.com"),
    ("crossref-probe", "https://api.crossref.org/works/10.1109%2FTGRS.2013.2259178"),
]


def probe(name: str, url: str) -> dict:
    started = time.time()
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": UA,
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
            },
        )
        with urllib.request.urlopen(req, timeout=30, context=CTX) as resp:
            raw = resp.read()
            text = raw.decode("utf-8", errors="replace")
            low = text[:20000].lower()
            markers = {
                "login": any(k in low for k in ["sign in", "log in", "登录", "登入", "统一身份认证"]),
                "captcha": any(k in low for k in ["captcha", "验证码", "滑块验证", "recaptcha"]),
                "ip_auth": any(k in low for k in ["ip认证", "ip login", "机构认证", "校园网"]),
                "has_pdf": ".pdf" in low or "pdfdown" in low,
                "has_doi": "doi" in low,
            }
            return {
                "name": name,
                "url": url,
                "ok": True,
                "status": resp.status,
                "bytes": len(raw),
                "final_url": resp.url,
                "markers": markers,
                "head": re.sub(r"\s+", " ", text[:180]),
                "ms": round((time.time() - started) * 1000),
            }
    except Exception as error:  # noqa: BLE001
        return {
            "name": name,
            "url": url,
            "ok": False,
            "error": f"{type(error).__name__}: {error}",
            "ms": round((time.time() - started) * 1000),
        }


def main() -> None:
    results = []
    print("=== 校园网资源可达性 ===")
    for name, url in TARGETS:
        result = probe(name, url)
        results.append(result)
        if result["ok"]:
            print(
                f"  OK   {result['status']} {result['bytes']:8d}B "
                f"{result['name']:<24} markers={result['markers']}"
            )
        else:
            print(f"  FAIL {result['name']:<24} {result['error'][:80]}")
        time.sleep(0.8)

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, "campus-network-probe.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "results": results}, fh, ensure_ascii=False, indent=2)
    print(f"\ndone → {path}")


if __name__ == "__main__":
    main()
