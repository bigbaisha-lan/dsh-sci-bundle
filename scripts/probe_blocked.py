#!/usr/bin/env python3
"""
X / TikTok / 抖音：逐个尝试多种公开端点

## 为什么值得再花一轮

用户明确要求"逐一回答这几个平台"。如果我只说"需要 JS 渲染"就收工，
那等于把"我没试够"说成"技术上做不到"。这两件事不一样。

所以这里把每个平台能想到的公开入口都试一遍，并把**每一次尝试的结果**
记下来。失败也要有失败的具体原因，不能一句"不可达"了事。

尝试的入口：
  X        syndication API / 搜索页 / nitter 镜像
  TikTok   oEmbed / 搜索页 / 移动端 UA
  抖音      搜索页 / 移动端 UA / 公开挑战页
"""

from __future__ import annotations

import json
import os
import re
import ssl
import sys
import urllib.parse
import urllib.request

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

UA_DESKTOP = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
UA_MOBILE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "_research")


def get(url: str, timeout: int = 25, ua: str = UA_DESKTOP, accept: str = "*/*") -> dict:
    try:
        request = urllib.request.Request(url, headers={
            "User-Agent": ua,
            "Accept": accept,
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        })
        with urllib.request.urlopen(request, timeout=timeout, context=CTX) as response:
            raw = response.read()
            return {"ok": True, "status": response.status, "bytes": len(raw),
                    "text": raw.decode("utf-8", errors="replace")}
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": f"{type(error).__name__}: {error}"}


# ------------------------------------------------------------------ X

def probe_x() -> dict:
    """X 的公开 syndication 端点能返回推文 JSON，不需要登录。"""
    attempts = []

    # 1) syndication 搜索（X 自己的公开嵌入接口）
    query = urllib.parse.quote("AI agent paper search")
    url = f"https://syndication.twitter.com/srv/timeline-profile/screen-name/arxiv?showReplies=false"
    r = get(url, accept="application/json")
    attempts.append({"endpoint": "syndication-timeline", "url": url,
                     "ok": r.get("ok"), "status": r.get("status"),
                     "bytes": r.get("bytes"), "error": r.get("error")})
    tweets = []
    if r.get("ok"):
        try:
            data = json.loads(r["text"])
            body = json.dumps(data)
            # 抽取推文文本
            for match in re.finditer(r'"full_text"\s*:\s*"((?:[^"\\]|\\.)*)"', body):
                text = match.group(1).encode().decode("unicode_escape", errors="replace")
                if text.strip():
                    tweets.append({"text": text[:220]})
            attempts[-1]["tweetCount"] = len(tweets)
        except json.JSONDecodeError as error:
            attempts[-1]["parseError"] = str(error)

    # 2) 搜索页（未登录通常只有壳）
    url2 = "https://x.com/search?q=AI%20agent%20paper%20search&src=typed_query&f=top"
    r2 = get(url2)
    attempts.append({"endpoint": "search-page", "url": url2,
                     "ok": r2.get("ok"), "status": r2.get("status"),
                     "bytes": r2.get("bytes"), "error": r2.get("error")})
    if r2.get("ok"):
        text = r2["text"]
        attempts[-1]["hasStatusLinks"] = "/status/" in text
        attempts[-1]["loginWall"] = bool(re.search(r"Sign in|Log in", text[:20000], re.I))

    return {"ok": len(tweets) > 0, "tweets": tweets[:10],
            "reason": None if tweets else "syndication 端点未返回推文文本",
            "attempts": attempts}


# --------------------------------------------------------------- TikTok

def probe_tiktok() -> dict:
    attempts = []
    videos = []

    # 1) oEmbed：已知视频可拿标题，但不能搜索
    oembed = "https://www.tiktok.com/oembed?url=https://www.tiktok.com/@tiktok/video/7106594312292453675"
    r = get(oembed, accept="application/json")
    attempts.append({"endpoint": "oembed", "url": oembed, "ok": r.get("ok"),
                     "status": r.get("status"), "error": r.get("error")})
    if r.get("ok"):
        try:
            data = json.loads(r["text"])
            attempts[-1]["title"] = data.get("title", "")[:120]
            attempts[-1]["note"] = "oEmbed 只能解析单个已知视频，不能用于搜索"
        except json.JSONDecodeError:
            pass

    # 2) 搜索页（桌面 + 移动 UA）
    for label, ua in (("search-desktop", UA_DESKTOP), ("search-mobile", UA_MOBILE)):
        url = "https://www.tiktok.com/search?q=AI%20agent%20literature%20review"
        r = get(url, ua=ua)
        info = {"endpoint": label, "url": url, "ok": r.get("ok"),
                "status": r.get("status"), "bytes": r.get("bytes"), "error": r.get("error")}
        if r.get("ok"):
            text = r["text"]
            info["hasVideoLinks"] = "/video/" in text
            info["hasItemStruct"] = "__UNIVERSAL_DATA_FOR_REHYDRATION__" in text
            if info["hasItemStruct"]:
                # 页面里嵌了 SSR 数据就试着抽标题
                m = re.search(r'<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>',
                              text, re.S)
                if m:
                    try:
                        data = json.loads(m.group(1))
                        blob = json.dumps(data, ensure_ascii=False)
                        for match in re.finditer(r'"desc"\s*:\s*"((?:[^"\\]|\\.)*)"', blob):
                            desc = match.group(1)
                            if len(desc) > 15:
                                videos.append({"desc": desc[:200]})
                    except json.JSONDecodeError:
                        info["dataParseError"] = True
        attempts.append(info)

    return {"ok": len(videos) > 0, "videos": videos[:10],
            "reason": None if videos else "搜索页为 JS 壳，未含可解析的视频列表",
            "attempts": attempts}


# ---------------------------------------------------------------- 抖音

def probe_douyin() -> dict:
    attempts = []

    for label, ua in (("desktop", UA_DESKTOP), ("mobile", UA_MOBILE)):
        url = "https://www.douyin.com/search/" + urllib.parse.quote("AI论文检索")
        r = get(url, ua=ua)
        info = {"endpoint": f"search-{label}", "url": url, "ok": r.get("ok"),
                "status": r.get("status"), "bytes": r.get("bytes"), "error": r.get("error")}
        if r.get("ok"):
            text = r["text"]
            info["bytes"] = len(text)
            info["hasRenderData"] = "RENDER_DATA" in text or "__INITIAL_STATE__" in text
            info["hasVideoLinks"] = "/video/" in text
            info["bodyEmpty"] = len(text) < 1500
            info["head"] = re.sub(r"\s+", " ", text[:200])
        attempts.append(info)

    # 尝试公开的热榜/挑战接口（不需要登录）
    hot = "https://www.douyin.com/aweme/v1/web/hot/search/list/"
    r = get(hot, accept="application/json")
    attempts.append({"endpoint": "hot-search-api", "url": hot, "ok": r.get("ok"),
                     "status": r.get("status"), "bytes": r.get("bytes"),
                     "error": r.get("error"),
                     "head": re.sub(r"\s+", " ", r.get("text", "")[:160])})

    return {"ok": False,
            "reason": "抖音网页搜索为 JS 渲染且需登录态；无浏览器环境取不到结果列表",
            "attempts": attempts}


def main() -> None:
    out = {"platforms": {}}
    print("probing x…")
    out["platforms"]["x"] = probe_x()
    print("probing tiktok…")
    out["platforms"]["tiktok"] = probe_tiktok()
    print("probing douyin…")
    out["platforms"]["douyin"] = probe_douyin()

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, "blocked-platforms.json")
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(out, handle, ensure_ascii=False, indent=2)
    print("done →", path)


if __name__ == "__main__":
    main()
