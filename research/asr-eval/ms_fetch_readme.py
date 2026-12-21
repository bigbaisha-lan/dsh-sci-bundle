import os
import urllib.request

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
url = "https://www.modelscope.cn/api/v1/datasets/Google/fleurs/resolve/master/README.md"
try:
    text = op.open(url, timeout=40).read().decode("utf-8", "replace")
    out = os.path.join(os.path.dirname(__file__), "ms-fleurs-readme.md")
    with open(out, "w", encoding="utf-8") as f:
        f.write(text)
    print("wrote", len(text), "chars")
    print(text[:1500])
except Exception as e:
    print("FAIL", type(e).__name__, str(e)[:200])
