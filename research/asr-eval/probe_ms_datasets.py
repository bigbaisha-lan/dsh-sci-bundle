"""Probe ModelScope dataset APIs for small speech sets with transcripts."""
import json
import os
import urllib.request

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))

urls = [
    "https://www.modelscope.cn/api/v1/dolphin/datasets?PageNumber=1&PageSize=20&Name=aishell",
    "https://www.modelscope.cn/api/v1/datasets?PageNumber=1&PageSize=20&query=aishell",
    "https://www.modelscope.cn/api/v1/datasets/speech_asr/aishell1/repo/files?Revision=master",
    "https://www.modelscope.cn/api/v1/datasets/modelscope/aishell1/repo/files?Revision=master",
    "https://www.modelscope.cn/api/v1/datasets/google/fleurs/repo/files?Revision=master",
    "https://www.modelscope.cn/api/v1/datasets/mozilla-foundation/common_voice_17_0/repo/files?Revision=master",
]
for url in urls:
    try:
        r = op.open(url, timeout=25)
        data = r.read(2000)
        print("OK", url, "->", data[:400].decode("utf-8", "replace"))
    except Exception as e:
        print("FAIL", type(e).__name__, str(e)[:90], url)
