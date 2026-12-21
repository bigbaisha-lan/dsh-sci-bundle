import json
import os
import sys
import urllib.request

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
url = "https://www.modelscope.cn/api/v1/datasets/Google/fleurs/repo/tree?Revision=master&Recursive=true"
d = json.loads(op.open(url, timeout=40).read())
files = d.get("Data", {}).get("Files", [])
sel = []
for f in files:
    p = f.get("Path", "")
    if any(k in p.lower() for k in ["zh", "cmn", "eng", "en_us", "transcript", "tsv", "json"]):
        sel.append({"path": p, "type": f.get("Type"), "size": f.get("Size")})
with open(os.path.join(os.path.dirname(__file__), "ms-fleurs-tree.json"), "w", encoding="utf-8") as fh:
    json.dump(sel, fh, ensure_ascii=False, indent=2)
print("total", len(files), "selected", len(sel))
for f in sel[:40]:
    print(f["type"], f["size"], f["path"])
