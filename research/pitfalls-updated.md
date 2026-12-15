# 旧坑清单更新（pitfalls-updated）· v2 重启调研新增发现

> 日期：2026-12-15。基线：`docs/RESTART-BRIEF.md` §5（旧坑 1–42）。本文件只记录**本轮调研新增**或**被新证据推翻/修正**的条目；每条标来源与证据等级。

---

## A. 本轮新发现（按主题）

### A1. DSH 插件契约（S1）
1. **旧 `engines.dsh` 位置错误**：`dsh.engines.dsh` 嵌套字段当前 0.3.0-rc.2 内核不读；只读顶层 `engines.dsh` 或 `@deepseek-ai/dsh*` peer。旧范围 `>=0.2.1-rc.2 <0.3.0-0` 对 0.3.0-rc.2 `semver.satisfies=false`；旧插件仍加载只因字段不被读。v2 写顶层 `^0.3.0-rc.2`。来源：S1 探针 `s1-compat.md` / `s1-yt/compat-probe.json`（实测+源码，L2）。
2. **工具 schema 预算**：活系统 105 工具共 92,892 字符 schema，旧 35 个 `rd_*` 占 29,249（31.5%）；每个可见定义有固定 per-request 成本，注册/注销会破坏 KV 缓存。来源：`s1-budget.md`、`dsh-tools README`（实测+官方）。
3. **技能双版本**：仓库 `skills/*/SKILL.md`（2309/2504/2214 字符）与 host 内联 `SKILLS`（764/507/559 字符）内容不同；模型加载的是内联版。来源：`s1-repo.md`（实测）。
4. **社区插件普遍把 engines 写错位置**（dsh-academic 也放嵌套）；不能盲抄社区 package.json。来源：S1 笔记 §8（源码）。
5. **patch config 是整行替换不是深合并**；dsh-free-search 曾因静态 config 覆盖留下悬空 provider。v2 不写跨插件静态 config。来源：S1 笔记 §2（源码 dsh-free-search cordis.patch.yml）。
6. **单 bundle + 零 deps 是社区主流**：dsh-academic / dsh-free-search / workbuddy 均 16 工具或 10 工具；dshmarket（2 runtime deps）与 workbuddy（schemastery 进 deps + prepare 构建）是反例。来源：S1 笔记 §2/§5（源码）。
7. **`plugins.tab` 仍无业务数据通道；`tool.call.toolview` 仍是 keyed、按 wire 工具名匹配的正确槽位**（0.3.0-rc.2 活契约实测）。来源：S3 §5.4 + `s3-probe-dsh-ui.md`（实测）。

### A2. 文献检索（S2）
8. **OpenAlex 已计费**：无 key 共享 IP $0.10/天（实测约半小时用完）、免费 key $1/天、search $1/1000、cursor 需 key、`timed_out` 部分结果。v2 主索引必须引导用户 key，并把 `budget_remaining` 放进结果。来源：S2 §2 + `s2-api-probe.md`（官方+实测）。
9. **OpenAlex `filter=issn:` 400**，必须 `primary_location.source.issn:`；`is_retracted` 对"撤稿通知记录" false 但 `type=retraction` 要剔除；撤稿双查 `is_retracted || type=retraction` + Crossref update-to。来源：S2 §2/§3.2（实测）。
10. **Crossref `query.bibliographic` 对假标题也返回高分**；`search=` 命中全文且 relevance 含引用加成 → 排序不能当主题相关性。来源：S2 §0/§5（官方+实测）。
11. **429 分五型**（日额度不重试 / 秒级按 Retry-After / 概率性 S2 跳过 / 周配额 / 401 不重试）；统一 `RateLimit{retry_after_s,is_daily,reason}`。来源：S2 §0（官方+实测）。
12. **PRISMA-S 要求逐库原样粘贴检索式**；`partial=true` 的数据不能进 PRISMA 计数；日志要记 `retrieved_at/status/partial/cost/budget`。来源：S2 §3.5/§5（官方+二手）。
13. **Elicit 的 API 文档给出系统综述阶段**（gathering_sources → screening_abstract → screening_fulltext → extracting_data → generating_report → done）；402=配额 paused 可 resume、429=5 分钟封禁；其 specificity 数字用另一搜索引擎的检索结果构造假阳性集，不能外推。来源：S2 §1.5（官方 API 文档，L2；厂商自评 L1）。
14. **ASReview/PRISMA2020/Rayyan 可复用生态**：PRISMA 数字重算 + 流程图应自建同源，但筛查 UI 可让用户选这些工具并导入/导出标准格式。来源：S2 §1.7（官方 README，L2）。
15. **Europe PMC 配额文档 404**（未核实无 key 速率）；Semantic Scholar 随机 429；Unpaywall 占位邮箱 422、arXiv DOI 404；OpenReview 按 venue 拉取 403 Challenge。来源：S2 §2/§7（实测）。

### A3. 知识库/写作（S3）
16. **v1 宪法执行缺口**：全仓无 sign/rule 工具；`rd_claim_add` 硬编码 `authority:'model'` → `verified` 永远无法产生；`rd_gap_add` 硬编码 `authority:'human'` 但 `ruling:'pending'` 无工具可改。`host/index.js:893` 用 `g.ruling?.status !== 'ruled'` 与字符串口径分叉 → 待裁缺口恒等于全部 gap。来源：S3 §5.8（源码 grep，L2）。
17. **`Gap.authority` 语义漂移**：从上文看"谁签的"漂成"谁被允许裁"；v2 应分 `createdBy` 与 `ruledBy/rulingAuthority`。来源：S3 §5.1/§5.8（源码）。
18. **PDF 结构旧"3 篇零误判"需重审**：以 PDF 内嵌 TOC 为独立真值，Attention 7/7 命中、GPT-3 8/16（附录编号 "A " 未归一化，修后应 16/16）、BERT 无 TOC；发现 `Input-Input Layer5` 图注误入、`”` 断行残留；页号误差 0。来源：`s3-probe-pdf-structure.md`（L3 外部真值+本机）。
19. **lint 是中文中心**：真实英文段落大量 `no-judgement`（Attention 1/15、BERT 11/16、GPT-3 36/72）；无 `#` 标题时 `diagnoseDocument` 只识 1 节。→ v2 先做语言分支再评估（反向样本）。来源：`s3-probe-lint.md`（L3 真实文本反证）。
20. **Zotero 本机**：未运行（23119 拒绝）→ 本地 API 未实测；DB 副本探针 11 items / 7 attachments / 1 annotation；`pageLabel` 不可靠（值为 "5217415"），用 `pageIndex+1`；`citationKey` 已原生在 itemData（Zotero 8+，BBT 作者劝退读 BBT 私有 DB）。来源：`s3-probe-zotero-db.md`（L2 本机）。
21. **FTS5 trigram 可用但 `node:sqlite` experimental、<3 字符查询不命中**（106 段 2.7s/1.4MB）→ 默认继续 BM25 + 中文 bigram，FTS5 仅可丢弃索引，embedding 不默认。来源：`s3-probe-fts.md`（L2 本机）。
22. **写作诊断可信度评估可参考 SWIF²T**（300 条审稿意见、11 人、1,980 次 pairwise，tie 30.63–50.15%）：用 pairwise + 一致性 + tie 率，而不是"模型觉得有用"。来源：S3 §6.3（L2 论文摘要）。
23. **"过度均匀"风险**：给模型 move 定义后生成更刻板（CARS 预印本）；v2 规格应含变化度，诊断器要能发现过度均匀。来源：S3 §3.4/§7（L2 预印本，未同行评审）。

### A4. 视频（S4）
24. **旧引擎 `stderr[-2000:]` 截断吞掉 ffmpeg showinfo 时间戳**：33 分钟视频只剩末尾 1–2 个场景点（探针可见 stamps 仅 1996.533、1998.6；直接跑 ffmpeg 有 7 个原始/4 个去重）。→ 场景检测信号写文件。来源：`s4-video-probe.md`（L1 实测）。
25. **整帧 std 门禁放行黑屏幻灯片**：64.77 s 帧 std=40.9 通过，但画面中央大块黑屏（切页转场）→ 需中心区域 std 或内容判定；t<2s 默认不收（片头静态页也非论据）。来源：`s4-video-probe.md`（L1 实测）。
26. **字幕覆盖不完整**：Chapter-Llama 讲解 241 s 只有 0–73 s 的 vtt；需 `coverage=max(tEnd)/duration`，<0.6 标 `captionPartial`；不能当整片转录。来源：`s4-video-probe.md`（L1 实测）。
27. **B 站匿名 `player/v2` 字幕 10/10 为空**（含 VALSE、Whisper 教程）→ 不能默认 B 站有 AI 字幕。来源：`s4-video-probe.md`（L1）。
28. **YouTube 自动字幕当前出口不稳定**：匿名 timedtext 0 字节、`--write-subs` 多次 429、默认 client 触发 "Sign in to confirm you're not a bot"；`tv_embedded` + 代理偶发可拿元数据/字幕轨；`js_runtimes={"node":{"path":...}}` 必须显式传（probe 与 download 两处）。来源：`s4-video-probe.md`（L1 实测）。
29. **`download_sections` 对 B 站直链未生效**：请求 560–680 s 实际下 40.7 MB 全片 33:28 → 体积预估/临时清理必须做。来源：`s4-video-probe.md`（L1）。
30. **本机无 torch/whisper/faster-whisper；openai-whisper README 声明支持 3.8–3.11**（本机 Python 3.14）→ 不建议在 3.14 装 openai-whisper；faster-whisper 的 3.14 兼容未验证；ffmpeg 无 PATH 但有 imageio_ffmpeg 9.0.2 二进制兜底。来源：`s4-video-probe.md`（L1）。
31. **宿主 `speechToText` 契约无时间戳/分段**：`SpeechInput{audio,language}` → `Transcript{text,audioSeconds,inferenceSeconds}`；长视频必须按 30–60 s 短段调用回填段边界，否则不能落 timestamp 定位（不能伪造出处）；provider 清单/`maxAudioBytes` 未验证。来源：S4 §2（`cordis_inspect` 活契约，L2）。
32. **关键帧领域共识**：章节化最省路径是"带时间戳转写稿 + 已有章节/语义边界"（Chapter-Llama、TreeSeg、VidChapters-7M 三线一致）；文献里的"关键帧"是 query relevance 而非 evidentiality，不能代替"画面当论据"；等间隔采样会漏细节；固定最小间距可能误杀相邻转折。来源：S4 §1/§3（论文摘要，L2）。

### A5. 通用信息获取（S5）
33. **匿名稳定可读层**：GitHub REST（匿名 60/h、搜索 10/min、代码搜索必须认证）；YouTube oEmbed + watch 页内嵌（描述/字幕轨元数据）；B 站 `view`（元数据）；X 单帖 oEmbed；通用网页（需修 fetch 代理）。来源：S5 §1 + `s5-reachability.md`（L2 实测）。
34. **匿名不可得/不稳**：抖音（空壳+JS，yt-dlp 明确要 cookies）；TikTok（oEmbed 实测返回 HTML、yt-dlp 解析失败；Research API 限美/欧/加/巴西合格研究者/机构，Display API 仅授权用户自己的数据）；YouTube 字幕（timedtext 0 字节、429/bot）；B 站签名搜索 412（只观测到带 Referer 200，未重复验证）；X 搜索（`platform_search(x)` 需 Grok 登录，`x.com` 匿名 profile 页 0 条 tweetText）。来源：S5 §1/§6（L2 实测+官方 ToS）。
35. **Chrome 136+ 不再对默认 profile 允许 `--remote-debugging-port`**，必须配 `--user-data-dir`；调试端口开放期间本机任意程序可读页面/窃 cookie。来源：S5〔S23〕（官方博客，L2）。
36. **`web_fetch` 直连不走系统代理**（本机实测 ECONNRESET），而 Python urllib 走（200）；dsh-free-search 有单独 fetch proxy 配置（默认沿用搜索代理关闭）。v2 需确认代理配置或走 python 子进程。来源：`s5-discovery.md` + `s4-video-probe.md`（L2 实测）。
37. **宿主工具现状**：`platform_search(github/bilibili/youtube)` 可用；`free_search` 1.2.2 引擎会回退（bing invalid→exa）；`platform_search(x)` 需 Grok 登录；`video_search` 返回过无关抖音内容；`research` 自报 `_evidence: low` 要原样显示；`multi_search` 的 seenIn 不代表多源验证。来源：`s5-discovery.md`（L2 实测）。
38. **"读取视频、图片、文章等全部信息"是能力上限问题**：本机无 OCR/视觉模型（tesseract/cv2 无，只有 PIL/numpy）；图片只能元数据 → `unsupported (missing:['ocr'])`；宿主 VLM 未验证。来源：S5 §1/§8（L2 实测）。
39. **"像人一样"拆开**：(a) 用户已登录浏览器做正常界面级只读交互（合规可行）；(b) 绕过平台防 AI/反爬（不承诺、不实现）；ToS 原文：YouTube 禁 automated means/scraping；X 禁 crawling/scraping；TikTok 禁 automated scripts。来源：S5 §0/§3 + `s5-sources.md`（官方条款，L2）。
40. **第三方"穿墙"类服务（BrightData/Scrapfly/2Captcha/Scrapeless 等）卖点即绕 bot wall** → 与本项目"不绕过"底线冲突，不纳入 v2 默认。来源：S5 矩阵 F（二手指南）。
41. **旧 CDP 白名单只适合学术站点**；v2 扩展为用户**显式允许/选中标签**（默认拒绝），不能把旧 `DEFAULT_ALLOW_HOSTS` 直接放开到全站。来源：S5 §3 + `s5-cdp.md`（L2）。
42. **旧测试遗留 headless Edge 仍在 9333 端口**（旧 CDP 自检测试页），9222 无监听；不要把 9333 当通用入口。来源：`s5-cdp.md`（L2 实测）。
43. **snscrape 停更 2023、MediaCrawler 归档（2026-12-08）、gallery-dl 对 B站只有专栏且无抖音、Instaloader 仅 Instagram**；yt-dlp 最新 2026.12.12，但仍时好时坏。→ 多平台爬虫是长期维护负债，只做可选薄适配器。来源：S5 §1（GitHub/PyPI，L2）。

### A6. 环境/网络（本轮）
44. **代理中断窗口**：13:18–13:31 全部搜索/抓取工具报 `socks5 127.0.0.1:7897 ECONNREFUSED`（Clash 未启动），用户恢复后才通。→ 所有调用必须对"代理不可用"给出可读错误，不将其误判为平台不可用。来源：本轮 `free_search_test` 与探针记录（L1）。
45. **本轮 X 取证全部受阻**（platform_search x 需 Grok 登录、Nitter 停服、r.jina.ai 401、x.com 匿名 profile 无帖子正文）→ 来源覆盖用 YouTube 字幕替代（S1 视频 01Coder；S2 多条；S3 Danny Hatcher；S4 Whisper/Chapter-Llama 讲解）。来源：各分题"受阻/未验证"节（L1）。
46. **DSH 桌面版本**：`0.3.0-rc.2`（runtime/primary-runtime/runtime.json）；内置 Node 24.22.3/pnpm 11.28.5/自带 Python 3.12.14。来源：本轮文件读取（L2）。

## B. 旧坑被修正/细化

- 旧坑 26（无 ASR）：宿主 `speechToText` 存在但无时间戳 → 必须按段调用；不是"有 ASR 就能直接用"。
- 旧坑 17（期刊发现用英文）：仍是结论，另加 `group_by` 的 per-page 是分组数、未登记来源披露（S2 §3.3）。
- 旧坑 15（`type:other` 书章）：仍是结论，v2 黑名单只收绝对非可引类型，并加撤稿双查。
- 旧坑 3（`sign in` 误报）：CDP 检测逻辑保留，但 v2 扩展为"用户选中标签"后，仍需保留 `detectInterstitial` 及长正文保险。
- 旧坑 38/39（开发与工作分离/零依赖）：仍是底线；新增"技能单一源""文档生成校验"。
