import json
import os
import urllib.parse
import urllib.request

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
out = []
for q in ["aishell", "fleurs", "common voice", "librispeech", "asr test"]:
    url = "https://www.modelscope.cn/api/v1/datasets?PageNumber=1&PageSize=20&query=" + urllib.parse.quote(q)
    try:
        d = json.loads(op.open(url, timeout=30).read())
        for item in d.get("Data", [])[:8]:
            out.append({"query": q, "fullName": item.get("FullName"),
                        "name": item.get("Name"), "downloads": item.get("Downloads"),
                        "chineseName": item.get("ChineseName")})
    except Exception as e:
        out.append({"query": q, "error": str(e)[:120]})
with open(os.path.join(os.path.dirname(__file__), "ms-datasets.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
print("wrote", len(out), "entries")
