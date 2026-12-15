#!/usr/bin/env python3
"""
调研：科研/AI 信息检索平台是否齐全。

## 用户当前知道的平台
各 AI 厂商官方、GitHub、Discord、X、YouTube、B站、抖音

## 目的
1. 实测这些平台能否访问
2. 找出**用户没提到的其他平台**，并说明各自承载什么信息形态
3. 区分：学术索引 / 代码 / 社交讨论 / 视频 / 问答 / 官方发布 / 灰色文献

不是绕过任何访问限制，只探测公开可达性。
"""

from __future__ import annotations

import json
import os
import ssl
import sys
import time
import urllib.request

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except (AttributeError, ValueError):
    import io
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CTX = ssl.create_default_context()
CTX.check_hostname = False
CTX.verify_mode = ssl.CERT_NONE
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "_research")

# (类别, 名称, URL, 信息形态)
TARGETS = [
    # 用户已知
    ("code", "GitHub API", "https://api.github.com/search/repositories?q=AI+agent&per_page=1", "仓库/代码/issue"),
    ("social", "X/Twitter", "https://x.com/search?q=AI%20agent", "研究者推文/论文速递"),
    ("video", "YouTube", "https://www.youtube.com/results?search_query=AI+agent", "视频/字幕"),
    ("video", "Bilibili API", "https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=AI%20agent", "视频/字幕"),
    ("video", "Douyin", "https://www.douyin.com/search/AIagent", "视频"),
    ("chat", "Discord", "https://discord.com/", "社区讨论"),
    # 学术索引 —— 用户没列全的
    ("scholarly", "OpenAlex", "https://api.openalex.org/works?search=AI%20agent&per-page=1", "论文元数据/引用图"),
    ("scholarly", "Semantic Scholar", "https://api.semanticscholar.org/graph/v1/paper/search?query=AI%20agent&limit=1", "论文/引用图"),
    ("scholarly", "arXiv", "https://export.arxiv.org/api/query?search_query=all:agent&max_results=1", "预印本"),
    ("scholarly", "Crossref", "https://api.crossref.org/works?query=AI+agent&rows=1", "DOI 元数据"),
    ("scholarly", "Europe PMC", "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=AI%20agent&format=json&pageSize=1", "生物医学/全文XML"),
    ("scholarly", "PubMed", "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=AI+agent&retmode=json", "医学文献"),
    ("scholarly", "OpenReview", "https://api2.openreview.net/notes?content.title=agent&limit=1", "ICLR/NeurIPS 评审论文"),
    ("scholarly", "Papers with Code", "https://paperswithcode.com/api/v1/papers/?q=agent", "论文+代码+榜单"),
    ("scholarly", "DBLP", "https://dblp.org/search/publ/api?q=agent&format=json&h=1", "计算机书目"),
    ("scholarly", "CORE", "https://api.core.ac.uk/v3/search/works?q=agent&limit=1", "开放获取聚合"),
    ("scholarly", "DOAJ", "https://doaj.org/api/search/articles/agent?pageSize=1", "开放获取期刊"),
    ("scholarly", "ClinicalTrials.gov", "https://clinicaltrials.gov/api/v2/studies?query.term=cancer&pageSize=1", "临床试验"),
    ("scholarly", "Lenis/Connected Papers 类", "https://www.connectedpapers.com/", "引文可视化"),
    # 问答/讨论 —— 用户没提
    ("qa", "Stack Overflow", "https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=AI%20agent&site=stackoverflow", "技术问答"),
    ("qa", "Hacker News API", "https://hn.algolia.com/api/v1/search?query=AI%20agent&hitsPerPage=1", "技术观点/论文讨论"),
    ("qa", "Reddit", "https://www.reddit.com/r/MachineLearning/search.json?q=agent&limit=1", "社区讨论"),
    ("qa", "Zhihu", "https://www.zhihu.com/", "中文问答"),
    # 官方发布 —— 用户只说"厂商官方"，这里列具体形态
    ("official", "arXiv 邮件列表/博客", "https://arxiv.org/list/cs.AI/recent", "最新预印本"),
    ("official", "Google Research Blog", "https://research.google/blog/", "官方研究发布"),
    ("official", "OpenAI Blog", "https://openai.com/news/", "官方发布"),
    ("official", "Anthropic News", "https://www.anthropic.com/news", "官方发布"),
    ("official", "DeepMind Blog", "https://deepmind.google/discover/blog/", "官方发布"),
    ("official", "Hugging Face Hub", "https://huggingface.co/api/models?search=agent&limit=1", "模型/数据集/论文"),
    ("official", "Papers with Code trending", "https://paperswithcode.com/api/v1/papers/?ordering=trending", "趋势论文"),
    # 中文学术 —— 用户没提
    ("cn", "CNKI", "https://www.cnki.net/", "中文期刊/学位/会议"),
    ("cn", "万方", "https://www.wanfangdata.com.cn/", "中文学术"),
    ("cn", "维普", "https://www.cqvip.com/", "中文期刊"),
    ("cn", "中国科技论文在线", "http://www.paper.edu.cn/", "中文预印本"),
    # 灰色文献
    ("grey", "SSRN", "https://papers.ssrn.com/sol3/results.cfm?txt_keyword=AI%20agent", "社科预印本"),
    ("grey", "ResearchGate", "https://www.researchgate.net/search/publication?q=AI%20agent", "学者网络/全文请求"),
    ("grey", "Google Scholar", "https://scholar.google.com/scholar?q=AI%20agent", "综合学术搜索"),
    ("grey", "Microsoft Academic 后继", "https://api.openalex.org/", "已并入 OpenAlex"),
    ("grey", "Semantic Scholar dataset", "https://www.semanticscholar.org/", "学术图"),
]


def probe(name: str, url: str, category: str) -> dict:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
        with urllib.request.urlopen(req, timeout=15, context=CTX) as r:
            raw = r.read()
            text = raw.decode("utf-8", errors="replace")
            low = text[:8000].lower()
            return {
                "category": category, "name": name, "url": url,
                "ok": True, "status": r.status, "bytes": len(raw),
                "blocked": any(k in low for k in ["captcha", "verify you are human", "blocked", "access denied", "验证码", "just a moment"]),
                "head": " ".join(text[:100].split()),
            }
    except Exception as e:
        return {
            "category": category, "name": name, "url": url,
            "ok": False, "error": f"{type(e).__name__}: {str(e)[:100]}",
        }


def main() -> None:
    results = []
    print("=== 平台可达性实测 ===")
    last_cat = None
    for category, name, url, kind in TARGETS:
        if category != last_cat:
            print(f"\n  [{category}]")
            last_cat = category
        r = probe(name, url, category)
        r["info_kind"] = kind
        results.append(r)
        if r["ok"]:
            flag = "反爬" if r.get("blocked") else "可达"
            print(f"    {flag:4} HTTP {r['status']:3} {r['bytes']:8d}B  {name}")
        else:
            print(f"    FAIL          {name:20} {r['error'][:60]}")
        time.sleep(0.3)

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, "platform-completeness.json")
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "results": results}, fh, ensure_ascii=False, indent=2)
    print(f"\ndone → {path}")


if __name__ == "__main__":
    main()
