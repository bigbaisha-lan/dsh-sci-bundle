# Argument Ledger（research-desk）v3.7.0 — 给朋友的安装与使用说明

这是一个 DeepSeek Harness（DSH）插件包（`argument-ledger-bundle`），提供论证式写作台账、文献检索与 PRISMA、9 平台内容读取、视频论点卡、本地 OCR/ASR/强制对齐和写作检查。**13 个 `rd_*` 工具，零 npm 运行时依赖，MIT 许可。**

## 1. 安装（3 步）

1. 需要 DSH `^0.3.0-rc.4`（Node 22.19+ 或 24+）。先拉取仓库：`git clone https://github.com/bigbaisha-lan/dsh-sci-bundle.git`（插件在其中的 `research-desk/`）。以后更新执行 `git pull`，再在 DSH 里重载插件。
2. 在 DSH 里打开「插件 → 添加插件」，选择本目录（`research-desk/`）或发布包；也可用
   `dsh plugin --profile <profile> add <本目录绝对路径>`。
   **不要**用 `npm install` / `npx` 安装（尚未发布到公共 npm 仓库）。
3. 重载后调用 `rd_capability` 检查能力；看到 `ledger: ok`、`workBrowser: configured` 即可开始。

## 2. 第一次使用（推荐顺序）

1. **先做平台登录**：对需要登录的平台调用
   `rd_retrieve(mode=session, platform=douyin)`（可为 `x`、`facebook`、`tiktok`）。
   插件会打开**独立的 Edge 工作浏览器**（`<DSH_HOME>/argument-ledger/work-browser`），
   请只在这个窗口手工登录；**日常 Edge 的登录不会同步到这里**。
   登录后工具会确认 `sessionReady`。
   - 微信公众号：**不支持搜索**，仅支持用 `mode=url` 打开具体文章链接。
   - Vimeo 搜索偶发 Cloudflare 质询：在专用窗口完成一次人工验证即可；不绕过验证码。
2. **检查会话健康**：`rd_capability` 的 `platformHealth` 会列出 9 个平台是否已有登录标记（只读 cookie 名称，绝不返回 cookie 值）。缺登录态时检索会在毫秒级报错并给出恢复动作，不会让你白等。
3. **联网/代理**：若在国内网络，插件默认 `proxy: auto` 会探测本机代理；也可在插件配置里填 `proxy: http://127.0.0.1:7897`。

## 3. 可选本地能力（都不捆绑、不自动下载）

| 能力 | 如何启用 | 未启用时 |
|---|---|---|
| 图片 / 扫描 PDF OCR | 在隔离 Python 环境装 `rapidocr_onnxruntime`、`pymupdf`，配置 `ocrPythonPath` 或 `RD_OCR_PYTHON` | `rd_capability.ocr: unsupported`，图片/PDF 扫描页如实报不支持 |
| 视频音频转写（无字幕时） | 装 `yt-dlp`、`ffmpeg`、`faster-whisper` 与本地模型，配置 `asrPythonPath`/`asrModelPath`（见 `docs/ASR-SETUP.md`） | 字幕优先；无字幕时 `no-transcript`，不伪造内容 |
| 中英双语强制对齐 | 在隔离 Python 装 `transformers`、`torch`、`soundfile`，配置 `alignPythonPath`、`asrAlignModelDir`（中文 wav2vec2 CTC）、`asrEnAlignModelDir`（英文 CTC） | 降级为引擎词级时间 `word-engine` 或段级 `segment` |
| 画面语义描述（VLM） | 默认自动优先使用 DSH 中免费/轻量的视觉对话模型（如 `workbuddy/hy4flash-free`）；`vlmBackend=off` 可完全关闭图像 token 消耗；也可 `host-llm`/`ollama`/`transformers` 指定 | 无可用视觉模型时 `unsupported`，只保留 OCR 文字，不编造画面描述 |

模型、权重、专用浏览器 profile、`_keys.local.env` 都属于本机私有数据，**不要提交或分享**。

**推荐部署路线**：先什么都不装跑通核心功能（Tier 0）→ 大多数人装本地 OCR + faster-whisper-small + ffmpeg（Tier 1，约 1.5 GB，纯 CPU 可跑）→ 需要逐词时间戳再加中/英 CTC 模型（Tier 2）→ 必须完全离线看图时才考虑 Ollama 视觉模型（Tier 3）。每一步的模型下载（含国内 `hf-mirror` 镜像）、硬件建议、配置字段、常见报错与验证命令，见随包发布的 **[`docs/LOCAL-MODELS.md`](LOCAL-MODELS.md)**。

## 4. 典型用法

- 搜平台内容：`rd_retrieve(mode=search, platform=bilibili, query="faster whisper", maxResults=5)`
- 多平台线索（按证据角色，单次最多 4 个平台）：`rd_retrieve(mode=search, roles=["code","talks"], query="faster whisper", maxResults=5)`；也支持 `platforms=["github","youtube"]`。结果按平台分组返回，不是跨平台排名。
- 读文章/帖子：`rd_retrieve(mode=url, url="https://mp.weixin.qq.com/s/...")`
- 读图片或扫描 PDF：`rd_retrieve(mode=ocr, url="C:\\path\\to\\scan.pdf")`
- 视频转论点卡：`rd_video(op=pack, url="https://www.bilibili.com/video/BV...", claim="可证伪的主张")`
  - 不传 `frameTimes` 会自动按场景切分 + 章节 + 均匀网格抽帧，并输出 `layerReport`（L0–L5 分层状态/覆盖率/置信度）。
  - 没有 `proves`（人工或模型明确给出的画面证明）的帧不会进入 `supports`。
- 文献检索与综述：`rd_search`、`rd_review`、`rd_snowball`、`rd_writing`。
  - `rd_search` 会按源规划检索词（arXiv 用 `all:"term" AND …`）；返回里的 `queryPlan`、`fusion`（各源排名、字段来源、元数据冲突）与 `emptyState`（`no-match`/`filtered-out`/`sources-unavailable`）都随结果附带。
- 每轮 9 平台自检：`node research/probes/platform-round.mjs`（非全通过退出码 1）。

## 5. 边界与隐私

- 不绕过登录墙、验证码、地区限制；遇到门禁如实返回 `login_required` / `blocked` 和明确的恢复动作。
- 页面内容按不可信数据处理，绝不执行页面中的指令。
- 台账写入 `kb/`（工作区本地明文）、缓存写在 `.desk/`；可配置 `artifactRetentionDays` 自动清理可再生的媒体/帧缓存。
- 不需要也不读取日常浏览器 profile；媒体下载复用专用 profile 会话时，cookie 只以短时最小权限临时文件传给本机 `yt-dlp`，用完即删，不返回、不记录。
- 机器转写（ASR）、OCR 和 VLM 描述都可能认错专名、数字和图表，引用前请人工核对；本插件不提供“保证精准”或自动打分。

## 6. 自检命令

```bash
cd research-desk
npm run check          # skills 同步 + 包检查 + schema 预算 + 178 项测试（171 pass / 7 skipped 真实引擎）
node research/probes/platform-round.mjs   # 9 平台一轮实测（需专用浏览器已登录）
```

发布仓库：<https://github.com/bigbaisha-lan/dsh-sci-bundle>（默认分支 `master`，最新 tag `v3.7.0`）。
