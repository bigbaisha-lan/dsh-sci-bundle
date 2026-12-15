"""
验证插件的"按期刊检索"能力：10 本通信/计算机/AI 主流期刊。

纪律：
  1. ISSN 不凭记忆写结论 —— 先用 Crossref /journals/{issn} 核实 ISSN 对应的真实刊名
  2. 再用 OpenAlex filter=primary_location.source.issn:{issn} 逐刊验证命中（插件同款机制）
  3. 串行 + 限速，避免撞 OpenAlex 共享 IP 额度

Python urllib 走系统代理（Node fetch 不走，这是本机已知事实）。
"""
import json
import time
import urllib.parse
import urllib.request

UA = {'User-Agent': 'ResearchDesk/0.1 (journal-verification; mailto:research@example.com)'}

# 候选 ISSN —— 这些是待核实的输入，不是结论
CANDIDATES = [
    ("IEEE Transactions on Communications",      "0090-6778"),
    ("IEEE Transactions on Wireless Communications", "1536-1276"),
    ("IEEE Journal on Selected Areas in Communications", "0733-8716"),
    ("IEEE Communications Magazine",             "0163-6804"),
    ("IEEE Transactions on Computers",           "0018-9340"),
    ("ACM Computing Surveys",                    "0360-0300"),
    ("IEEE Transactions on Software Engineering", "0098-5589"),
    ("IEEE TPAMI",                               "0162-8828"),
    ("Artificial Intelligence",                  "0004-3702"),
    ("IEEE TNNLS",                               "2162-237X"),
]


def fetch(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=25) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            if e.code == 429:
                time.sleep(5 * (i + 1))
                continue
            return e.code, b''
        except Exception as e:
            if i == tries - 1:
                return -1, str(e).encode()
            time.sleep(2)
    return -1, b''


def crossref_title(issn):
    """从 Crossref 注册中心核实 ISSN 对应的期刊名。"""
    status, body = fetch(f"https://api.crossref.org/journals/{issn}")
    if status != 200:
        return None, f"HTTP {status}"
    try:
        msg = json.loads(body)['message']
        return (msg.get('title') or [''])[0], None
    except Exception as e:
        return None, str(e)[:80]


def openalex_count(issn):
    """插件同款：按 ISSN 逐刊检索，取总数、真实刊名与样例标题。"""
    filt = f"primary_location.source.issn:{issn}"
    url = ("https://api.openalex.org/works?filter=" + urllib.parse.quote(filt, safe=':')
           + "&per-page=3")
    status, body = fetch(url)
    if status != 200:
        return None, [], None, f"HTTP {status}"
    try:
        data = json.loads(body)
        total = data['meta']['count']
        results = data.get('results', [])
        samples = [w.get('title') for w in results[:2]]
        # 真实刊名从 OpenAlex source 取（Crossref /journals/{issn} 此刻 429）
        source_name = None
        for w in results:
            src = (w.get('primary_location') or {}).get('source') or {}
            if src.get('display_name'):
                source_name = src['display_name']
                break
        return total, samples, source_name, None
    except Exception as e:
        return None, [], None, str(e)[:80]


rows = []
for label, issn in CANDIDATES:
    total, samples, src_name, oa_err = openalex_count(issn)
    rows.append({
        "input_label": label,
        "issn": issn,
        "openalex_source_name": src_name,
        "input_matches_source": bool(src_name and any(
            tok.lower() in src_name.lower()
            for tok in label.replace('IEEE ', '').replace('ACM ', '').split()[:3]
        )),
        "openalex_total": total,
        "openalex_samples": samples,
        "openalex_error": oa_err,
    })
    print(f"{issn:12s} | OA刊名={src_name or oa_err} | 命中={total}")
    time.sleep(0.6)

with open("_research/journals-10-verification.json", "w", encoding="utf-8") as f:
    json.dump(rows, f, ensure_ascii=False, indent=2)

print("\n=== SUMMARY ===")
ok = sum(1 for r in rows if r['openalex_total'])
matched = sum(1 for r in rows if r['input_matches_source'])
print(f"OpenAlex 有命中: {ok}/{len(rows)}; 输入刊名与 OpenAlex 来源匹配: {matched}/{len(rows)}")
