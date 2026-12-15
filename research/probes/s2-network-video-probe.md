# 探针 S2-B：网络可达性、代理与"视频原话"取证（只读实测）

- 日期：2026-12-15（Asia/Shanghai）
- 目的：(1) 确认哪些源/工具在当前机器可直连、哪些必须代理；(2) 为"视频/帖子须有字幕/文字依据"提供可复核的原文片段；(3) 记录受阻项，不编造。
- 纪律：未绕过任何验证码/登录墙；未读取/输出任何 key；YouTube 的 bot 检查出现即停止该路径并如实记录。

---

## 1. 搜索工具与直连

| 时间/路径 | 结果 |
|---|---|
| `multi_search`（exa/tavily/bing/ddg）13:22 前后 | **全部失败**：`socks5 127.0.0.1:7897 ECONNREFUSED`（代理未起） |
| `platform_search`（github） | 同上，代理 ECONNREFUSED |
| `web_search` 13:15 | 全部 SearXNG 实例经 socks5 7897 失败 |
| `web_fetch` 直连（不依赖工具代理） | 对 GitHub raw / OpenAlex help / Crossref docs / futurehouse / elicit / prisma-statement 均 **200** |
| `Invoke-WebRequest` 直连 | OpenAlex / Crossref / arXiv / PubMed / Europe PMC / S2（部分）/ DOAJ / GitHub API / CORE 均可达；YouTube 主站 SSL 失败；x.com 超时；DuckDuckGo 超时；Bing 200（但中文查询结果被"合规删减"污染）；Baidu 200（中文结果页，正文需 JS）；Bilibili 200 |
| 13:45 后（lead 通知 Clash 恢复，7897 在听） | Python + `pysocks`（`socks5h://127.0.0.1:7897`）：YouTube watch 200、x.com 200、html.duckduckgo.com 202、google.com 200；但 **YouTube 播放器返回 `LOGIN_REQUIRED: Sign in to confirm you're not a bot`**，字幕轨道可列出、`timedtext` 下载返回 200 且 **0 字节**；`youtube_transcript_api` 对 2 个视频 `RequestBlocked`，另 2 个**经代理成功**（见 §3）。|

**结论**：
- 本机 Node 内置 fetch 不走系统代理（旧坑 28 仍成立）；Python `requests` 走失败代理时会报 socks5 ECONNREFUSED，需要显式 `proxies` 且安装 `pysocks`。
- 对学术 API：**直连即可**，代理只对 YouTube/X/Google/DDG 有意义。
- 代理不稳时，工具级搜索会用尽 fallback 报错；不能把"搜索工具连不上"误判成"站不存在"。

---

## 2. 可用性对照（本次）

| 站点/服务 | 直连 | 经 7897 代理 | 备注 |
|---|---|---|---|
| api.openalex.org | 200（额度内） | 未测 | 429 = 共享额度耗尽 |
| api.crossref.org | 200 | 未测 | polite 池头可见 |
| export.arxiv.org | 200 | 未测 | Atom XML |
| eutils.ncbi.nlm.nih.gov | 200 | 未测 | `X-Ratelimit-Limit: 3` |
| www.ebi.ac.uk | 200 / 间歇超时 | 未测 | 同 URL 重试可 200 |
| api.semanticscholar.org | 200/429 波动 | 未测 | 概率性限流 |
| api.unpaywall.org | 200（合法邮箱）/422（占位） | 未测 | arXiv DOI 404 |
| api.core.ac.uk | 200，随后 429 | 未测 | 1 次/10 秒 |
| api.openreview.net / api2 | 403 / 部分 200 | 未测 | 有 Challenge |
| youtube.com | SSL 失败 | 200（watch 页） | 播放器要登录验证 |
| x.com | 超时 | 200 | 页面为 JS；正文用 fxtwitter 取到 1 条 |
| html.duckduckgo.com | 超时 | 202 | 反爬/挑战 |
| www.bing.com | 200 | 未测 | 中文查询结果异常（返回无关/被删减） |
| www.baidu.com | 200 | 未测 | 结果页需 JS |
| www.bilibili.com | 200 | 未测 | 搜索页 SSR HTML 可解析；API `view` 200 |
| www.youtube.com/results | — | 代理下 200 | `ytInitialData` 可解析（标题/频道/时长） |

---

## 3. 视频"原话"取证

### 3.1 成功保存的字幕（有逐句时间戳）

| 视频 | 获取方式 | 本地文件 |
|---|---|---|
| "How to use ResearchRabbit: build your first citation map"（ResearchRabbit 官方，3:40，`B0GI5qVYOBo`） | `youtube-transcript-api`（直连成功），90 段 | `research/probes/s2-youtube-B0GI5qVYOBo-transcript.txt` |
| "Systematic Reviews with ASReview: Applying SAFE, PRISMA2020 & RDAL"（Diego N Medina，44:07，`4XhNYJxOGkA`） | 同上，865 段 | `research/probes/s2-youtube-4XhNYJxOGkA-transcript.txt` |
| "PRISMA Literature Review (Flow Chart & Example)"（shribe!，9:18，`KeKpVgydlAQ`） | 直连被 `RequestBlocked`；**经代理**成功，215 段 | `research/probes/s2-youtube-KeKpVgydlAQ-transcript.txt` |

时间点引用（来自字幕文件，非根据标题推断）：

- ResearchRabbit 官方视频（时间戳为字幕文件内的秒数）：**17.3–26.4s**："Research Rabbit recommends papers based on the real citation network around the papers you already trust"；**50.7–70.9s**：以种子（已知文献/文献库集合）"click grow"，地图按引用关系铺开；**103.2–116.0s**：地图上"foundational papers appear in the top left, influential more recent work in the top right, emerging research in the bottom right"；**137.8–144.2s**：给搜索旅程命名以便回访；**153.3–157.9s**：存进 library 时加一句"why you saved it"；**161.1–178.8s**：按 collection 再搜、导出。
  → 可迁移的做法：**种子驱动的引用网络扩展 + 明确的"为什么保存"理由 + 可命名回访的检索旅程**；这不是"关键词搜索"能替代的。
- PRISMA flow 视频（shribe!）**21.5–31.7s**：PRISMA 是报告规范（针对系统综述/meta 分析）；**67.5–92.2s**："Prisma does not provide specific instructions on how to conduct the systematic review itself... you need to come up with your own analysis method and just combine it with Prisma"；**102.8–128.5s**：三大目标 transparency / completeness / comparability；**152.1–171.0s**：四阶段 identification / screening / eligibility / included，并记录总数；**349.2–377.0s**：示例中"Four duplicate studies were removed in this phase... 371 articles remained... excluded for reasons: No original research 68..."。
  → 印证：PRISMA 只管"报告与计数"，**不规定具体检索方法**；去重数与各阶段排除理由是流程图的必要内容。
- ASReview 视频（Diego N Medina）**0.9–25.0s**：ASReview 用机器学习/主动学习把最相关研究优先推到前面；**75.0–89.0s**：SAFE 流程 = 随机抽样筛选 → 主动学习 → 深度学习/模型 → 质量评估；**201.8–215.5s**：有停止规则/阈值；**2454.6–2476.6s**：报告时"PRISMA 2020 recommends to report these things"。
  → 印证：**主动学习筛查要配可审计的停止规则与报告口径**，不能"觉得够了"就停。

### 3.2 已抓到元数据但**无字幕**（如实记录，不推断内容）

| 视频 | 元数据 | 字幕状态 |
|---|---|---|
| "如何撰写文献综述？PRISMA系统性文献综述流程详细解析"（B 站，`BV1kP4y1C7N3`，11:50，UP：何所凉，2023-01-09，4.6 万播放） | `view` API 200，标题/简介（简介引用 prisma-statement.org 与《中国循证医学杂志》PRISMA 2020 对比解读） | `player/v2` 返回 `subtitles: []`（未登录无 CC）；**只有标题与简介依据**，未把简介当视频内容 |
| "要做系统综述，如何搞定文献检索？"（B 站，`BV1C5411T7vc`，UP：医咖会平台，2 页：891s + 1898s） | `view` API 200；简介列出 4 个问题：制定检索策略、PubMed 与其他库检索、特殊情况调整策略、**如何有效管理检索记录** | 同上 `subtitles: []`；仅有简介文字依据 |
| "这可能是史上最全的系统性文献综述写作教程"（`BV1514y1374R`，2398s） | 标题/时长 | 无字幕 |
| "如何快速梳理大量文献——我是如何在2天内梳理完3892篇文献的"（罗昭锋，`BV19k4y1Q7nq`，344s） | 标题/时长 | 无字幕 |
| YouTube `OIxiqW596nw` "How To Conduct A Systematic Review and Write-Up in 7 Steps (Using PRISMA, PICO and AI)"（Dr Amina Yonis，18:24） | 搜索结果确认存在（标题/频道/时长/3 年前） | `youtube-transcript-api` 直连/代理均 **RequestBlocked**；watch 页字幕轨道存在但 `timedtext` 返回 0 字节（bot 校验）→ **未取证** |

### 3.3 X（Twitter）帖子

- 通过 `api.fxtwitter.com`（只读公开 API）取到 **Ethan Mollick（@emollick）2024-09-11** 的一条帖子原文：
  > "Wow: Just tried PaperQA, an open source AI-powered literature review whose research paper claims it achieves 'superhuman synthesis of scientific knowledge'. I tested it against papers I wrote and it seems like the real deal, putting together a good summary with accurate details."
  - URL: https://x.com/emollick/status/1833978557858709895 ；互动 1,765 likes / 235 retweets（抓取时）。
  - 用途：**一位科研使用者（非作者）对 PaperQA 的独立使用反馈**——注意它只是"个人试用印象"，不是评估证据（证据等级：个人经验/弱）。
- 发现但**未抓到原文**：Sam Rodriques（PaperQA2 作者）2024-09-11 的 X 线程（Thread Reader 页面搜索索引可见，但本次 `threadreaderapp.com` 抓取超时）；LinkedIn 上 Charles H. Martin 引用该线程亦仅见摘要。→ 列入受阻，不引用其具体内容。

### 3.4 其他站点探测（存在性）

- SciSpace：`scispace.com` 202（空响应，反爬）；`scispace.com/guides` 200（3 MB HTML）；`typeset.io` 302→scispace.com。
- Consensus：`consensus.app` 200。
- ResearchRabbit：`researchrabbit.ai` 200；`learn.researchrabbit.ai/en/` 200。
- Litmaps、Connected Papers、scite.ai、Semantic Scholar 站点均 200。

---

## 4. 结论

1. 学术 API **直连可用**，不要因为搜索工具在代理未起时失败而判断"网络不通"；YouTube/X/Google/DDG **必须经代理**才稳定，但 YouTube 仍要过 bot 验证——**不绕过**。
2. 视频证据可以拿到**字幕原文+时间点**（3 条成功），B 站多数无 CC 字幕（`subtitles: []`），只能拿标题+简介——**定位为"元数据级"，不写内容结论**。
3. X 帖子可通过公开 mirror（fxtwitter）拿到原文+时间+互动数，但只作为"个人经验"低等级证据。
4. 受阻清单（如实）：YouTube `OIxiqW596nw` 字幕；Thread Reader（作者线程）；B 站视频字幕（无登录/无 CC）；OpenReview 需 Challenge；NCBI Bookshelf 需 reCAPTCHA；CNKI/Google Scholar 需人工验证（`paper_search` 的 googlescholar 提示"浏览器窗口等待人工检查"）。
