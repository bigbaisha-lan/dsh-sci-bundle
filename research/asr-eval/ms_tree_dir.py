import json
import os
import urllib.parse
import urllib.request

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
for d in ["data/cmn_hans_cn", "data/cmn_hans_cn/audio", "data/en_us", "data/en_us/audio"]:
    url = ("https://www.modelscope.cn/api/v1/datasets/Google/fleurs/repo/tree?Revision=master&Path="
           + urllib.parse.quote(d))
    try:
        obj = json.loads(op.open(url, timeout=30).read())
        files = obj.get("Data", {}).get("Files", [])
        print("DIR", d, "count", len(files))
        for f in files[:12]:
            print("  ", f.get("Type"), f.get("Size"), f.get("Path"))
    except Exception as e:
        print("FAIL", d, type(e).__name__, str(e)[:100])
