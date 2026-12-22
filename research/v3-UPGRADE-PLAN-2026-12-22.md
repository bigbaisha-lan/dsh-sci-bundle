# Argument Ledger v3 升级计划（2026-12-22）

> 用户决策（本轮已确认，不再反复询问）：
> 1. 平台清单：原建议 13 个中 **Reddit 换成 Facebook**；最低标准（必须做好）：**GitHub、YouTube、B站、X、抖音、TikTok、Facebook、微信公众号**。最终 13 个候选：GitHub、YouTube、B站、X(Twitter)、抖音、TikTok、小红书、知乎、微博、快手、Facebook、微信公众号、Vimeo。
> 2. 登录态：做**专用“工作浏览器”**（独立 Edge 配置目录，不碰日常浏览器）；用户手动登录一次；插件在该窗口内自动完成搜索、翻页/滚动、打开详情、抽取正文/字幕/元数据。**允许本机 yt-dlp 复用该专用配置目录的登录态**；cookie 不导出、不记录、不进日志、不发第三方。
> 3. ASR：**以上都要**——真正接入高精度本地引擎 + 词级时间戳；中文准确率与数字/专名；长视频稳定性与速度。顺序：真实接入 → 中文精度 → 长视频稳定与速度。
> 4. 合规边界：只用“用户本人已登录后的可见内容 + 官方公开接口/API”；遇验证码/人机验证/登录墙停下交用户；不伪造指纹、不解验证码、不批量刷接口。
> 5. 继续遵守 `research/DEV-CODE-2026-12-21.md`：隔离 venv、实测为据、留出集、负样本优先、修根因、不伪造。

---

## 0. 目标（已建 goal `goal-da047159-...`）

把论证台升级到真正能日常使用、可分享的版本：
- 统一平台访问层：13 个平台可检索、可读详情、可读媒体元数据/字幕/音视频（按平台能力与用户会话）；
- 四大功能逐项补强并以真实使用验证；
- ASR 从“评估脚本 + 粗粒度宿主回退”升级为“可选高精度本地后端、词级时间、长音频稳定”；
- 测试、文档、发布齐全。

---

## 1. 借鉴 dsh-free-search 的结论（只借思路，不复制源码）

`dsh-free-search@1.4.1`（MITNC 许可，非标准 MIT）可借鉴：
- provider 接缝 / 严格输出 schema / toolbox 隐藏长尾工具；
- 失败分类（quota/auth/bot-wall/transient/invalid-response）、预算、冷却、回退链；
- 抓取质量链与 SSRF 守卫、HTML 正文抽取、不可信内容边界；
- 可插拔平台 adapter（每个平台独立 `searchX`，统一 `{sources, truncated}`）。

不照搬：
- 原生平台只做“发现”，无详情/登录/媒体；X 走 Grok CLI 生成式代理（不能当证据）；
- 匿名内部 API/页面抓取（B站/YouTube/Vimeo 等）易碎且条款风险；
- 临时无头浏览器不是登录会话；
- 不抢宿主 web provider，不复制 MITNC 源码。

我们的取向：
- **公共 API 优先**（GitHub/YouTube/微信文章页面等公开可达部分）；
- **用户已登录的专用工作浏览器**（CDP，零新增 npm 依赖，Node 24 内置 WebSocket）作为 X/抖音/TikTok/Facebook/小红书等的检索与读取主路径；
- **yt-dlp 可选**复用专用配置目录登录态，负责音视频/字幕抓取，cookie 不出本机；
- 发现与读取分开、结构化输出、能力缺失诚实标注，内容一律当不可信数据。

---

## 2. 里程碑

### M1 平台访问层 v3（P0）
- [ ] `BrowserBroker`：专用工作浏览器启动/探测/登录引导；CDP 连接；允许域名限制；滚动/翻页/读取；遇验证码/登录墙停下。
- [ ] 13 平台注册表：每个平台 `searchUrl`、主机白名单、结果抽取器、详情抽取器、媒体能力位。
- [ ] 统一 `rd_retrieve`：`mode=search|url|platform|discovery|session`（必要时加 `media`），`scope=public|user-session`；输出统一 RetrievedItem，含真实 via/session/capability。
- [ ] 公开适配器补强：GitHub（搜索/仓库/issue/file）、YouTube（搜索/详情/字幕轨）、B站（搜索/详情/字幕轨）、X（oEmbed + 会话）、微信文章（正文）、Vimeo（oEmbed）。
- [ ] 13 平台真机测试：公共页 + 用户已登录页（用户配合）；先完成最低 8 个。
- [ ] 媒体：yt-dlp 复用专用 profile，下载到工作区可配置目录，输出路径/哈希/时长/MIME，不把 cookie 写入返回值/日志。
- [ ] schema 预算内（≤10,000 字符）或等价精简合并。

### M2 ASR v3（P0/P1）
- [ ] `faster-whisper` 本地后端 worker（Python 子进程，可选依赖，不打包模型）；配置 `asr: auto|local|host|off`，`asrPython`/`asrModel`/`asrLanguage`/`asrHotwords` 等可发现。
- [ ] 词级时间戳、segment 置信度、低置信标记、VAD 门禁、简体提示、防重复循环；长音频稳定与进度/超时/取消。
- [ ] `rd_video` 真接入：字幕优先，无字幕自动/本地后端；输出 `transcriptSource`, `timestampPrecision: word|segment`, flags。
- [ ] 小样本实测（合成 + AISHELL-1 真人 20 条）对比原实现；记录精度/速度/失败。
- [ ] 评测归一化改进（数字 ITN 口径单列，不篡改原始 CER）；更多真人样本/术语样本。

### M3 四大功能补强（P1）
（待 audit-features 的缺口清单落地后填具体条目）
- 检索：真实 API 可用性、分页/去重、查询质量、日志可复现；
- 台账：导入/导出/审计链/阅读深度/真实使用闭环；
- 视频：从“probe”到真正可用的论点卡（分段、字幕/转写、帧、proves）；
- 写作：从标题关键词到真实结构/论证检查（留出集+反向样本，不夸大）。

### M4 验证、发布与交接
- 全局 `npm run check` 全绿、新增测试、真实链路验证记录、更新 README/HANDOFF/讲解文档；版本与 CHANGELOG；提交推送（按用户意愿）。

---

## 3. 真实环境事实（2026-12-22）
- 本机 Edge 可执行：`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`；当前无 CDP 端口监听；工作区无旧 `_edge_profile`。
- 网络：通过本机代理 `http://127.0.0.1:7897` 可访问 GitHub/YouTube/X/B站/抖音/TikTok/HF 等；直连多数外网失败。因此插件 HTTP 层必须支持代理配置/继承。
- `.venv-asr` 已存在（Python 3.14.3，faster-whisper 1.2.1/ctranslate2 4.9.4/jiwer 4.0.0），模型 `faster-whisper-base`、`faster-whisper-small` 在 `research/asr-eval/models/`。
- 宿主：DSH desktop profile；web GUI 当前 `http://127.0.0.1:9860`；已安装 `dsh-free-search@1.4.1`。
