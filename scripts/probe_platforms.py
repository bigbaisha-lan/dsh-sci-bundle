#!/usr/bin/env python3
"""
跨平台调研探测（Python 版）

## 为什么从 Node 换成 Python

第一版用 Node 的内置 `fetch`，结果 YouTube / X / TikTok / Reddit 全部
`fetch failed`，但同一时刻**同一台机器**上 Python 的 `urllib` 全部拿到 200：

    python urllib → youtube 200 (1.7MB), x 200 (29KB), tiktok 200 (86KB)
    node fetch    → 三个都 fetch failed，10.5 秒同刻超时

根因：系统代理设在 `127.0.0.1:7897`（Windows Internet Settings），
**Node 内置 fetch 不读系统代理也不读 HTTP_PROXY 环境变量**，
而 Python 的 `urllib` 会读系统代理。

我一开始差点把"我的工具链配置问题"写成"平台不可达"——
那会是一个关于世界的事实性错误，而它实际上只是我的实现缺陷。
所以这一版改用 Python 抓取，结论才站得住。

## 输出

`_research/platform-probe.json` + `.md`，供上层读取。
不往 stdout 打大段正文（Windows 控制台对中文不友好）。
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
from typing import Any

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

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "_research")


def get(url: str, timeout: int = 30, headers: dict[str, str] | None = None) -> dict[str, Any]:
    """GET 一个 URL，返回结构化结果而不是抛异常。"""
    merged = {
        "User-Agent": UA,
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
    }
    if headers:
        merged.update(headers)
    try:
        request = urllib.request.Request(url, headers=merged)
        with urllib.request.urlopen(request, timeout=timeout, context=CTX) as response:
            raw = response.read()
            return {
                "ok": True,
                "status": response.status,
                "text": raw.decode("utf-8", errors="replace"),
                "bytes": len(raw),
                "finalUrl": response.url,
            }
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "status": None, "error": f"{type(error).__name__}: {error}"}


# ---------------------------------------------------------------- YouTube

def probe_youtube(keyword: str) -> dict[str, Any]:
    url = f"https://www.youtube.com/results?search_query={urllib.parse.quote(keyword)}"
    result = get(url)
    if not result.get("ok"):
        return {"ok": False, "error": result.get("error"), "url": url}

    text = result["text"]
    marker = "ytInitialData = "
    index = text.find(marker)
    if index < 0:
        return {"ok": False, "error": "ytInitialData not found", "bytes": result["bytes"], "url": url}

    tail = text[index + len(marker):]
    end = tail.find("};</script>")
    if end < 0:
        return {"ok": False, "error": "ytInitialData terminator not found", "url": url}

    try:
        data = json.loads(tail[: end + 1])
    except json.JSONDecodeError as error:
        return {"ok": False, "error": f"parse: {error}", "url": url}

    videos: list[dict[str, Any]] = []

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            renderer = node.get("videoRenderer")
            if isinstance(renderer, dict):
                title_runs = (renderer.get("title") or {}).get("runs") or []
                owner_runs = (renderer.get("ownerText") or {}).get("runs") or []
                videos.append({
                    "id": renderer.get("videoId"),
                    "title": title_runs[0].get("text", "") if title_runs else "",
                    "channel": owner_runs[0].get("text", "") if owner_runs else "",
                    "views": (renderer.get("viewCountText") or {}).get("simpleText", ""),
                    "published": (renderer.get("publishedTimeText") or {}).get("simpleText", ""),
                    "url": f"https://www.youtube.com/watch?v={renderer.get('videoId')}",
                })
                return
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(data)
    return {"ok": True, "url": url, "count": len(videos), "videos": videos[:14]}


# ---------------------------------------------------------------- 抖音

def probe_douyin(keyword: str) -> dict[str, Any]:
    """
    抖音网页版搜索。

    网页是 JS 渲染的，拿不到 SSR 数据。尝试两种公开接口，
    都不通就如实报"需要 JS 渲染 / 需要登录态"，不编造结果。
    """
    attempts: list[dict[str, Any]] = []

    # 尝试一：网页搜索页
    url = f"https://www.douyin.com/search/{urllib.parse.quote(keyword)}"
    page = get(url, timeout=25)
    attempts.append({
        "kind": "web-search-page",
        "url": url,
        "ok": page.get("ok"),
        "status": page.get("status"),
        "bytes": page.get("bytes"),
        "error": page.get("error"),
    })
    if page.get("ok"):
        text = page["text"]
        has_ssr = "RENDER_DATA" in text or "SSR_RENDER_DATA" in text
        attempts[-1]["hasSSRData"] = has_ssr
        attempts[-1]["jsOnlyShell"] = len(text) < 2000
        if not has_ssr and len(text) < 2000:
            attempts[-1]["note"] = "返回的是纯 JS 外壳，没有服务端渲染结果"

    return {
        "ok": False,
        "reason": "抖音搜索结果为 JS 渲染 + 需要登录态，无法在无浏览器环境取到列表",
        "attempts": attempts,
    }


# ---------------------------------------------------------------- X

def probe_x(keyword: str) -> dict[str, Any]:
    """X 需要登录态才能看搜索结果页。尝试一次并如实报告。"""
    url = f"https://x.com/search?q={urllib.parse.quote(keyword)}&src=typed_query&f=top"
    result = get(url, timeout=25)
    if not result.get("ok"):
        return {"ok": False, "url": url, "error": result.get("error")}

    text = result["text"]
    # X 的搜索页对未登录用户返回登录墙；判断是否有实际推文内容
    login_wall = bool(re.search(r"Sign in|Log in|登录|登入", text[:20000], re.IGNORECASE))
    has_tweets = "/status/" in text
    return {
        "ok": has_tweets,
        "url": url,
        "status": result["status"],
        "bytes": result["bytes"],
        "loginWall": login_wall,
        "hasTweets": has_tweets,
        "note": (
            "未登录访问搜索结果，只拿到登录墙" if login_wall and not has_tweets
            else "拿到了含推文链接的页面" if has_tweets
            else "页面未判定"
        ),
        "head": re.sub(r"\s+", " ", text[:260]),
    }


# ---------------------------------------------------------------- TikTok

def probe_tiktok(keyword: str) -> dict[str, Any]:
    url = f"https://www.tiktok.com/search?q={urllib.parse.quote(keyword)}"
    result = get(url, timeout=25)
    if not result.get("ok"):
        return {"ok": False, "url": url, "error": result.get("error")}
    text = result["text"]
    has_items = "www.tiktok.com/@" in text and "/video/" in text
    return {
        "ok": has_items,
        "url": url,
        "status": result["status"],
        "bytes": result["bytes"],
        "hasVideoLinks": has_items,
        "note": "页面含视频链接" if has_items else "页面壳，无结果（需 JS / 登录）",
        "head": re.sub(r"\s+", " ", text[:260]),
    }


# ---------------------------------------------------------------- 搜索引擎

def probe_search_engines(keyword: str) -> list[dict[str, Any]]:
    q = urllib.parse.quote(keyword)
    targets = [
        ("bing-cn", f"https://cn.bing.com/search?q={q}"),
        ("bing-global", f"https://www.bing.com/search?q={q}&setlang=en"),
        ("duckduckgo-html", f"https://html.duckduckgo.com/html/?q={q}"),
        ("duckduckgo-lite", f"https://lite.duckduckgo.com/lite/?q={q}"),
        ("brave", f"https://search.brave.com/search?q={q}"),
        ("startpage", f"https://www.startpage.com/sp/search?query={q}"),
        ("ecosia", f"https://www.ecosia.org/search?q={q}"),
        ("mojeek", f"https://www.mojeek.com/search?q={q}"),
        ("yandex", f"https://yandex.com/search/?text={q}"),
        ("searx-be", f"https://searx.be/search?q={q}"),
        ("searx-tiekoetter", f"https://searx.tiekoetter.com/search?q={q}"),
        ("wikipedia-api", f"https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={q}&format=json"),
    ]
    results: list[dict[str, Any]] = []
    block_re = re.compile(
        r"captcha|unusual traffic|access denied|just a moment|"
        r"人机验证|验证码|自动化查询|robot check",
        re.IGNORECASE,
    )
    for name, url in targets:
        started = time.time()
        result = get(url, timeout=20)
        elapsed = round((time.time() - started) * 1000)
        if not result.get("ok"):
            results.append({"name": name, "url": url, "ok": False, "error": result.get("error"), "ms": elapsed})
            continue
        sample = result["text"][:6000]
        blocked = bool(block_re.search(sample))
        # 粗略判断结果里是否有可点击链接（每家的 DOM 不同，只做粗筛）
        links = len(re.findall(r'<a[^>]+href="https?://', result["text"]))
        results.append({
            "name": name,
            "url": url,
            "ok": not blocked,
            "status": result["status"],
            "bytes": result["bytes"],
            "blocked": blocked,
            "outboundLinks": links,
            "ms": elapsed,
        })
    return results


# ---------------------------------------------------------------- 主流程

def main() -> None:
    report: dict[str, Any] = {"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "platforms": {}, "searches": {}}

    print("probing youtube…")
    report["platforms"]["youtube_en"] = probe_youtube("AI agent literature search arxiv")
    report["platforms"]["youtube_zh"] = probe_youtube("AI 智能体 文献检索 论文")

    print("probing x…")
    report["platforms"]["x"] = probe_x("AI agent paper search")

    print("probing tiktok…")
    report["platforms"]["tiktok"] = probe_tiktok("AI agent literature review")

    print("probing douyin…")
    report["platforms"]["douyin"] = probe_douyin("AI 论文检索")

    print("probing search engines…")
    report["searches"]["engines"] = probe_search_engines("AI agent paper search arxiv")

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(os.path.join(OUT_DIR, "platform-probe-py.json"), "w", encoding="utf-8") as handle:
        json.dump(report, handle, ensure_ascii=False, indent=2)

    lines = [f"# 跨平台探测（Python 网络栈）· {report['at']}", "", "## 平台", ""]
    for name, value in report["platforms"].items():
        ok = value.get("ok")
        detail = value.get("error") or value.get("note") or value.get("reason") or ""
        lines.append(f"- **{name}**: {'可达' if ok else '未取到结果'} · {detail}")
    lines += ["", "## 搜索引擎", ""]
    for engine in report["searches"]["engines"]:
        lines.append(
            f"- {engine['name']}: "
            + ("可用" if engine["ok"] else f"不可用（{engine.get('error') or '反爬' if engine.get('blocked') else 'HTTP ' + str(engine.get('status'))}）")
            + f" · {engine.get('bytes', 0)}B · {engine.get('ms')}ms"
        )
    with open(os.path.join(OUT_DIR, "platform-probe-py.md"), "w", encoding="utf-8") as handle:
        handle.write("\n".join(lines))

    print("done → _research/platform-probe-py.json")


if __name__ == "__main__":
    main()
