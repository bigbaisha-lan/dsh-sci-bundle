#!/usr/bin/env python3
"""抓取 ClawsGO 官网完整内容，找出实现线索。"""
import sys, ssl, urllib.request, re, html
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ctx = ssl.create_default_context(); ctx.check_hostname=False; ctx.verify_mode=ssl.CERT_NONE
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"})
    with urllib.request.urlopen(req, timeout=30, context=ctx) as r:
        return r.status, r.read().decode("utf-8", errors="replace")

for url in ["https://clawsgo.cn/", "https://clawsgo.cn/?inviteCode=EFJEXW"]:
    print(f"\n{'='*70}\n=== {url} ===\n{'='*70}")
    try:
        st, body = get(url)
        print(f"HTTP {st}, {len(body)} 字符")
        # 去脚本样式，抽可见文本
        clean = re.sub(r"<script[^>]*>[\s\S]*?</script>", " ", body, flags=re.I)
        clean = re.sub(r"<style[^>]*>[\s\S]*?</style>", " ", clean, flags=re.I)
        clean = re.sub(r"<[^>]+>", " ", clean)
        clean = html.unescape(clean)
        clean = re.sub(r"\s+", " ", clean).strip()
        print("\n=== 可见文本 ===")
        print(clean[:6000])
        # 找所有链接
        links = re.findall(r'href=["\']([^"\']+)["\']', body)
        local = sorted(set(l for l in links if l.startswith("/") or "clawsgo" in l))
        print("\n=== 站内链接 ===")
        for l in local[:40]:
            print("  ", l)
    except Exception as e:
        print(f"FAIL {type(e).__name__}: {e}")
