import json
import os
import urllib.request

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
base = "https://www.modelscope.cn/api/v1/datasets/Google/fleurs"
paths = [
    "",
    "/repo?Revision=master",
    "/repo/files?Revision=master",
    "/repo/files?Revision=master&Recursive=true",
    "/repo/tree?Revision=master",
    "/files?Revision=master",
    "/resolve/master/README.md",
]
for p in paths:
    url = base + p
    try:
        r = op.open(url, timeout=30)
        d = r.read(600)
        print("OK", url, "->", d[:250].decode("utf-8", "replace"))
    except Exception as e:
        print("FAIL", type(e).__name__, str(e)[:80], url)
