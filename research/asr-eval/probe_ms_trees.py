import json
import os
import urllib.request

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
ids = [
    "speech_asr/aishell1_testsets",
    "ModelScope/speech_asr_aishell1_testsets",
    "speech_asr/aishell1_subset",
    "ModelScope/aishell1_subset",
    "speech_asr/aishell1_hotwords_testsets",
    "google/fleurs",
    "lmms-lab/librispeech",
    "ModelScope/LibriSpeech",
]
for m in ids:
    url = "https://www.modelscope.cn/api/v1/datasets/%s/repo/tree?Revision=master" % m
    try:
        obj = json.loads(op.open(url, timeout=30).read())
        files = obj.get("Data", {}).get("Files", [])
        print("OK", m, "count", len(files))
        for f in files[:15]:
            print("   ", f.get("Type"), f.get("Size"), f.get("Path"))
    except Exception as e:
        print("FAIL", m, type(e).__name__, str(e)[:90])
