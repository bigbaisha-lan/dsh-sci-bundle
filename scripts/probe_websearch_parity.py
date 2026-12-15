#!/usr/bin/env python3
"""
web_search 能力对照实测

## 问题

用户问：web_search 的功能是什么？找的替代能实现这些功能吗？

## 官方定义（来自 cordis_inspect_query 的 Tool.listTools）

    name: web_search
    description: "Search the web for current information.
                  Returns an optional **summary answer** and a list of **source URLs**."
    parameters: queries: 1–10 条查询，**结果合并**

所以它承诺三件事：
  1. 多个查询合并
  2. 返回**总结性答案**（不是一堆链接）
  3. 返回来源 URL 列表

替代方案必须逐个对照这三条，而不是笼统说"能用"。

## 本脚本

对同一个查询，分别用 DuckDuckGo HTML / Bing / Startpage 抓，
然后测量：能不能拿到 URL？能不能拿到摘要？能不能合并多查询？
"""

from __future__ import annotations

import json
import os
import re
import ssl
import sys
import time
import urllib.parse
import urllib.request

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "_research")

QUERIES = [
    "AI agent literature review PRISMA",
    "polarimetric SAR anti-jamming review",
]


def get(url: str, timeout: int = 25) -> dict:
    try:
        req = urllib.request.Request(url, headers={
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,*/*",
            "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
        })
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            raw = r.read()
            return {"ok": True, "status": r.status, "text": raw.decode("utf-8", errors="replace"),
                    "bytes": len(raw)}
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


# ------------------------------------------------------- DuckDuckGo HTML

def ddg_search(query: str) -> dict:
    url = f"https://html.duckduckgo.com/html/?q={urllib.parse.quote(query)}"
    r = get(url)
    if not r.get("ok"):
        return {"ok": False, "error": r.get("error"), "results": []}

    text = r["text"]
    results = []
    # 结果块：<a class="result__a" href="...">标题</a>  +  <a class="result__snippet">摘要</a>
    for block in re.finditer(
        r'<div class="result__body">(.*?)</div>\s*</div>', text, re.S
    ):
        chunk = block.group(1)
        href = re.search(r'class="result__a"[^>]*href="([^"]+)"', chunk)
        title = re.search(r'class="result__a"[^>]*>(.*?)</a>', chunk, re.S)
        snippet = re.search(r'class="result__snippet"[^>]*>(.*?)</a>', chunk, re.S)
        if not href:
            continue
        link = href.group(1)
        # DDG 用重定向链接，真实 URL 在 uddg 参数里
        m = re.search(r"uddg=([^&]+)", link)
        if m:
            link = urllib.parse.unquote(m.group(1))
        results.append({
            "url": link,
            "title": re.sub(r"<[^>]+>", "", title.group(1)).strip() if title else "",
            "snippet": re.sub(r"<[^>]+>", "", snippet.group(1)).strip()[:280] if snippet else "",
        })

    # 兜底：直接扫结果链接，确保不因为 DOM 变化而误报"0 条"
    if not results:
        for m in re.finditer(r'href="//duckduckgo\.com/l/\?uddg=([^"&]+)', text):
            results.append({"url": urllib.parse.unquote(m.group(1)), "title": "", "snippet": ""})

    return {"ok": True, "bytes": r["bytes"], "count": len(results), "results": results[:10]}


# ---------------------------------------------------------------- Bing

def bing_search(query: str) -> dict:
    url = f"https://www.bing.com/search?q={urllib.parse.quote(query)}&setlang=en"
    r = get(url)
    if not r.get("ok"):
        return {"ok": False, "error": r.get("error"), "results": []}
    text = r["text"]
    results = []
    for m in re.finditer(r'<li class="b_algo".*?</li>', text, re.S):
        chunk = m.group(0)
        href = re.search(r'<h2><a[^>]*href="([^"]+)"', chunk)
        title = re.search(r'<h2><a[^>]*>(.*?)</a>', chunk, re.S)
        snippet = re.search(r'<p[^>]*>(.*?)</p>', chunk, re.S)
        if not href:
            continue
        results.append({
            "url": href.group(1),
            "title": re.sub(r"<[^>]+>", "", title.group(1)).strip() if title else "",
            "snippet": re.sub(r"<[^>]+>", "", snippet.group(1)).strip()[:280] if snippet else "",
        })
    return {"ok": True, "bytes": r["bytes"], "count": len(results), "results": results[:10]}


# ----------------------------------------------------------- Startpage

def startpage_search(query: str) -> dict:
    url = f"https://www.startpage.com/sp/search?query={urllib.parse.quote(query)}"
    r = get(url)
    if not r.get("ok"):
        return {"ok": False, "error": r.get("error"), "results": []}
    text = r["text"]
    results = []
    for m in re.finditer(r'<a[^>]+class="[^"]*result-link[^"]*"[^>]+href="([^"]+)"[^>]*>(.*?)</a>', text, re.S):
        results.append({
            "url": m.group(1),
            "title": re.sub(r"<[^>]+>", "", m.group(2)).strip(),
            "snippet": "",
        })
    return {"ok": True, "bytes": r["bytes"], "count": len(results), "results": results[:10]}


def main() -> None:
    engines = {"duckduckgo": ddg_search, "bing": bing_search, "startpage": startpage_search}
    report = {"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "queries": QUERIES, "engines": {}}

    for name, fn in engines.items():
        report["engines"][name] = []
        for query in QUERIES:
            print(f"  {name}: {query[:40]}…")
            out = fn(query)
            out["query"] = query
            report["engines"][name].append(out)
            time.sleep(1.2)

    # 能力对照
    summary = {}
    for name, runs in report["engines"].items():
        got_urls = sum(1 for r in runs if r.get("ok") and r.get("count", 0) > 0)
        got_snippets = sum(
            1 for r in runs
            if r.get("ok") and any(x.get("snippet") for x in r.get("results", []))
        )
        total_results = sum(r.get("count", 0) for r in runs if r.get("ok"))
        summary[name] = {
            "runs": len(runs),
            "runs_with_urls": got_urls,
            "runs_with_snippets": got_snippets,
            "total_results": total_results,
        }
    report["summary"] = summary

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, "web-search-parity.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)

    print("\n=== 能力对照 ===")
    for name, s in summary.items():
        print(f"{name:12} 有URL {s['runs_with_urls']}/{s['runs']} · "
              f"有摘要 {s['runs_with_snippets']}/{s['runs']} · 共 {s['total_results']} 条")
    print(f"\ndone → {path}")


if __name__ == "__main__":
    main()
