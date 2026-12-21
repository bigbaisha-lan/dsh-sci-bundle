import html
import re
import urllib.parse
import urllib.request
import os

proxy = os.environ.get("HTTPS_PROXY", "http://127.0.0.1:7897")
op = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
base = "https://mirrors.aliyun.com/pypi/simple/"
for pkg in ["tqdm"]:
    page = op.open(base + pkg + "/", timeout=30).read().decode("utf-8", "replace")
    names = []
    for href in re.findall(r'href="([^"]+\.whl[^"]*)"', page):
        url = urllib.parse.urljoin(base + pkg + "/", html.unescape(href.split("#")[0]))
        names.append(url.rsplit("/", 1)[-1])
    stable = [n for n in names if "rc" not in n.lower() and "dev" not in n.lower() and ".a" not in n.lower() and ".b" not in n.lower()]
    win = [n for n in stable if "win_amd64" in n.lower()]
    print(pkg, "stable win_amd64:", win[-14:])
    print(pkg, "all stable:", stable[-8:])
