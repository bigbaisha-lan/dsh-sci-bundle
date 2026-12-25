<div align="center">

# Argument Ledger · 论证台

**把每一个判断，钉在证据上。**

一个面向论证式学术写作的 DeepSeek Harness（DSH）插件：可追溯的证据台账、文献检索与 PRISMA、9 平台内容读取、视频论点卡，以及本地 OCR / ASR / 中英强制对齐。

[![Release](https://img.shields.io/github/v/release/bigbaisha-lan/dsh-sci-bundle?style=flat-square&label=release&color=2ea44f)](https://github.com/bigbaisha-lan/dsh-sci-bundle/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![DSH](https://img.shields.io/badge/DSH-%5E0.3.0--rc.4-111827?style=flat-square)](#环境要求)
[![CI](https://img.shields.io/github/actions/workflow/status/bigbaisha-lan/dsh-sci-bundle/ci.yml?branch=master&style=flat-square&label=CI)](https://github.com/bigbaisha-lan/dsh-sci-bundle/actions)
[![Tests](https://img.shields.io/badge/tests-171%20passing-2ea44f?style=flat-square)](research-desk/test)
[![Deps](https://img.shields.io/badge/runtime%20deps-0-2ea44f?style=flat-square)](research-desk/package.json)

[快速开始](#快速开始) · [本机模型](#本机模型可选推荐按需部署) · [文档](#文档) · [CHANGELOG](CHANGELOG.md)

</div>

---

## 这是什么

写综述、开题报告或论文讨论时，最容易出问题的是**证据链断了**：某个判断找不到出处，引文被误读，或者把"看起来相关"当成"已经证实"。

Argument Ledger 把这件事变成一条可检查的流水线：

- **每个判断挂到证据上** — `rd_claim_add` 只能把主张写成 `proposed`，并绑定具体段落、页码或时间戳；`/sign` 是唯一能签字的方式，**模型不能替你签**。
- **每个缺口讲清三段** — 共识是什么、缺什么证据、为什么值得补（`rd_gap_add`），由人 `/rule` 裁定。
- **检索可复现** — OpenAlex / Crossref / arXiv / Europe PMC 按源规划检索词（arXiv 用字段化 `all:"term" AND …`）并统一去重、筛选留痕、PRISMA 计数、引文前后向扩展；融合保留各源排名与字段来源，元数据冲突可见。
- **内容能落地** — 9 个平台统一检索/读取（GitHub、YouTube、Bilibili、X、抖音、TikTok、Facebook、Vimeo、微信公众号）；可按证据角色（`code` / `talks` / `clips` / `discourse`）限量检索最多 4 个平台，浏览器通道有界并发（≤2）、逐平台状态与耗时，不混合排名；视频直接转成带时间戳的论点卡。
- **边界写进结果里** — 证据摘要、抓取方式、机器转写、置信度、分层状态全部随结果返回；缺能力就报 `unsupported`，不编造；零结果区分 `no-match` / `filtered-out` / `sources-unavailable`。

> 记录里的 SHA-256 只证明"记录没被改"，不证明"来源为真"。哈希、AI 转写和 OCR 都需要人来判断。

## 功能一览

| 模块 | 工具 | 你能做什么 |
|---|---|---|
| 证据台账 | `rd_source_add` `rd_passage_add` `rd_claim_add` `rd_gap_add` `rd_status` `rd_library_find` | 来源 → 段落 → 主张 → 缺口，人工签字；只读检索 Zotero（含 PDF 批注） |
| 文献检索 | `rd_search` `rd_snowball` `rd_review` | 4 源并发检索 + 按源查询计划、融合字段来源/冲突可见、筛选、引用核验、全文读取、PRISMA 流程、引文滚雪球 |
| 内容读取 | `rd_retrieve` | 9 平台搜索/详情；`roles`/`platforms` 限量多平台检索（≤4，逐平台状态）；专用浏览器登录、媒体下载、图片/扫描 PDF OCR |
| 视频理解 | `rd_video` | 字幕优先 → 本地 ASR → 强制对齐 → 抽帧/OCR/画面描述 → 论点卡（L0–L5 分层报告） |
| 写作体检 | `rd_writing` | 范文解剖、段落/全文检查、节奏回测；只给发现，不打分、不自动改写 |
| 能力诊断 | `rd_capability` | 一眼看清哪些能力就绪、缺什么、怎么补 |

**13 个 `rd_*` 工具 · 4 个内置技能 · 2 个人工命令（`/sign`、`/rule`）· 零运行时 npm 依赖 · MIT。**

## 快速开始

**环境要求**：DSH `^0.3.0-rc.4`（已在 0.3.0-rc.4 实测）、Node.js `^22.19` 或 `>=24`、平台读取需要 Microsoft Edge 或兼容 Chromium。模型、Python、yt-dlp、ffmpeg **全部可选**。

### 1. 获取仓库并安装

```powershell
git clone https://github.com/bigbaisha-lan/dsh-sci-bundle.git
# 更新：cd dsh-sci-bundle; git pull
```

在 DSH Desktop 打开 **Plugins → Add plugin**，选择仓库里的 `research-desk\` 目录即可。无需 `npm install`，无需构建。其他安装方式（命令行 / tarball）见 [安装文档](research-desk/docs/RELEASE-NOTES.md)。

> 不要 `npm install argument-ledger-bundle`：尚未发布到公共 npm。最新 Release（含 tgz）见 [Releases](https://github.com/bigbaisha-lan/dsh-sci-bundle/releases/latest)。

### 2. 检查能力

在会话里调用 `rd_capability`。看到 `ledger: ok`、`workBrowser: configured` 就说明核心功能已就绪；其余显示 `unsupported` 的都是可选增强，不影响开始使用。

### 3. 需要登录的平台，登录一次即可

插件使用**独立的 Edge 工作浏览器**（`<DSH_HOME>\argument-ledger\work-browser`），不会动你的日常浏览器，也不读取日常 Edge 的登录态：

```text
rd_retrieve(mode='session', platform='x')        # 也可为 douyin / facebook / tiktok
```

在弹出的窗口里手工登录（或完成网站要求的验证），之后搜索和详情会复用这个登录态。插件不碰密码、不绕过验证码。

### 4. 开始使用

```text
用论证台为"<主题>"建立一条证据链：先读这篇材料，记录一条可证伪主张，提交给我签。
```

人工确认后，用 `/sign <claimId> verified`（或 `disputed` / `unsupported`）签字，用 `/rule <gapId> accept|reject` 裁定缺口。更多工具用法见下方[文档](#文档)。

## 本机模型（可选，推荐按需部署）

**核心功能不需要任何模型。** 只有下面这几项可选增强才需要本机依赖；模型权重不在仓库里，插件**不会自动下载或上传音频/图片**，缺什么就在 `rd_capability` 里如实提示。

| 可选能力 | 需要本机模型吗 | 推荐部署 | 启用后得到什么 |
|---|---|---|---|
| 图片 / 扫描 PDF OCR | 不需要（RapidOCR 自带轻量模型） | `pip install rapidocr_onnxruntime pymupdf` | `rd_retrieve(mode='ocr')`、视频帧文字识别 |
| 无字幕视频转写（ASR） | **需要** faster-whisper 模型 | `pip install faster-whisper==1.2.1`，下载 `Systran/faster-whisper-small`（约 464 MB） | 离线转写：VAD、词级时间、低置信标记 |
| 词级强制对齐（L3） | **需要** 中/英 wav2vec2 CTC 模型 | 加 `torch`(CPU) + `transformers` + `soundfile`，下载中文模型（约 1.2 GB）与英文模型（约 360 MB） | 中/英/混排逐词时间戳 `word-aligned` |
| 画面语义描述（VLM） | 默认**不需要** | 直接复用 DSH 已配置的视觉对话模型（默认优先免费档）；`vlmBackend: off` 可关闭 | 关键帧画面描述（标注为模型生成） |
| 完全离线的画面描述 | **需要**（仅隐私/离线需要时） | [Ollama](https://ollama.com/download) + `ollama pull qwen2.5vl:7b`（约 6 GB），配 `vlmBackend: ollama` | 不依赖 DSH 对话模型 |
| 媒体下载 / 视频抽帧 | 不需要模型 | `yt-dlp` + `ffmpeg`（或 `pip install imageio-ffmpeg`） | `rd_retrieve(mode='media')`、视频抽帧 |

**推荐路线**：先跑通核心功能（什么都不装）→ 大多数人装 **Tier 1**（本地 OCR + faster-whisper-small + ffmpeg，约 1.5 GB 磁盘，纯 CPU / 8 GB 内存可跑）→ 需要逐词时间戳再加 **Tier 2**（中英 CTC 对齐）→ 只有必须完全离线看图时才考虑本地 VLM。

### Tier 1：本地 OCR + ASR + ffmpeg（约 1.5 GB，推荐大多数人）

```powershell
# 模型放仓库之外；使用隔离 venv
$Models = "$env:USERPROFILE\dsh-models"; New-Item -ItemType Directory -Force -Path $Models | Out-Null
python -m venv "$env:USERPROFILE\.venv-asr"
$Py = "$env:USERPROFILE\.venv-asr\Scripts\python.exe"
& $Py -m pip install --upgrade pip
& $Py -m pip install faster-whisper==1.2.1 rapidocr_onnxruntime pymupdf imageio-ffmpeg yt-dlp "huggingface_hub[cli]"

# 下载模型（国内用 hf-mirror 镜像）
$env:HF_ENDPOINT = "https://hf-mirror.com"
& $Py -m hf download Systran/faster-whisper-small --local-dir "$Models\faster-whisper-small"
```

在**会话工作目录**创建 `_keys.local.env`（只存本机路径，已 gitignore），或写入插件配置：

```text
RD_ASR_PYTHON=C:\Users\<你>\.venv-asr\Scripts\python.exe
RD_ASR_MODEL=C:\Users\<你>\dsh-models\faster-whisper-small
RD_OCR_PYTHON=C:\Users\<你>\.venv-asr\Scripts\python.exe
```

重载插件后 `rd_capability` 应显示 `asrLocal: ok`、`ocr: ok`、`ffmpeg: ok`。

### Tier 2：中英双语强制对齐（逐词时间戳）

```powershell
& $Py -m pip install torch --index-url https://download.pytorch.org/whl/cpu
& $Py -m pip install transformers soundfile
$env:HF_ENDPOINT = "https://hf-mirror.com"
& $Py -m hf download jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn --local-dir "$Models\align-zh-ctc"
& $Py -m hf download facebook/wav2vec2-base-960h --local-dir "$Models\align-en-ctc"
```

在 `_keys.local.env` 追加：

```text
RD_ALIGN_PYTHON=C:\Users\<你>\.venv-asr\Scripts\python.exe
RD_ALIGN_MODEL_DIR=C:\Users\<你>\dsh-models\align-zh-ctc
RD_ALIGN_EN_MODEL_DIR=C:\Users\<你>\dsh-models\align-en-ctc
```

不装也能正常转写：时间戳降级为引擎词级 `word-engine` 或段级 `segment`，并在结果里说明原因。

**完整部署指南**（Tier 3 本地 VLM、硬件与准确度对比、常见报错、验证命令）：[`research-desk/docs/LOCAL-MODELS.md`](research-desk/docs/LOCAL-MODELS.md) · ASR 选型与评测口径：[`docs/ASR-SETUP.md`](research-desk/docs/ASR-SETUP.md)。

## 用法示例

```text
# 检索平台并读取详情
rd_retrieve(mode='search', platform='bilibili', query='faster whisper', maxResults=5)
rd_retrieve(mode='url', url='https://mp.weixin.qq.com/s/...')

# 图片 / 扫描 PDF 本地 OCR
rd_retrieve(mode='ocr', url='C:\path\to\scan.pdf')

# 视频 → 论点卡（自动抽帧、OCR、可选的 VLM 与强制对齐）
rd_video(op='pack', url='https://www.bilibili.com/video/BV...', claim='可证伪的主张')
```

- `rd_video` 输出 `layerReport`：L0 媒体、L1 字幕、L2 ASR、L3 时间戳质量、L4 帧/OCR/VLM、L5 融合；没有 `proves` 的帧不会进入 `supports`。
- 平台的完整/降级状态会如实返回（例如 `blocked/human-verification`、`login_required`），不会伪装成功。

## 文档

| 文档 | 内容 |
|---|---|
| [安装与首次使用](research-desk/docs/RELEASE-NOTES.md) | 分步安装、专用浏览器登录、可选依赖、典型用法、隐私边界 |
| [本机模型部署](research-desk/docs/LOCAL-MODELS.md) | OCR / ASR / 双语对齐 / Ollama / transformers 的完整命令与排障 |
| [插件完整手册](research-desk/README.md) | 全部配置项、工具参数、隐私说明、限制 |
| [技术参考](research-desk/docs/DETAIL.md) | 架构、分层策略、提取回退、扩展点 |
| [工作浏览器与 CDP](research-desk/docs/CDP-GUIDE.md) | 专用 Edge 的登录、会话健康与边界 |
| [ASR 配置](research-desk/docs/ASR-SETUP.md) | 模型选型、CER 口径、调优参数 |
| [CHANGELOG](CHANGELOG.md) | 各版本变更与实测记录 |
| [发布体检报告](research/RELEASE-AUDIT-2026-12-25.md) | 发布前 9 平台、全模态、离线与打包实测证据 |

## 开发与验证

```powershell
cd research-desk
npm run check          # skills 同步 + 包检查 + schema 预算 + 178 项离线测试（171 pass / 7 skipped 真实引擎测试）
npm pack --dry-run     # 查看实际发布包（不含 test/scripts/__pycache__）

# 可选：真实引擎/媒体测试（需本机 venv、模型、ffmpeg、yt-dlp）
$env:RD_ASR_REAL='1'; $env:RD_MEDIA_REAL='1'
node --test test/asr-real.test.mjs test/media-real.test.mjs

# 9 平台实测（需专用浏览器已登录；任一降级退出码 1）
node ..\research\probes\platform-round.mjs
```

仓库里的 `research/`、`docs/` 是开发过程、评测与审计记录，**使用插件不需要它们**（`research/archive/` 是早期归档）。GitHub Actions 会在每次 push 时运行 `npm run check`。

## 隐私与边界

- **不绕过**登录墙、验证码、付费墙或地区限制；遇到门禁返回状态与恢复动作。**不发送遥测**。
- **专用浏览器隔离**：只使用 `<DSH_HOME>\argument-ledger\work-browser`，不读取日常 Edge；不返回、不记录 cookie 值。
- **模型与数据留在本机**：不捆绑任何二进制或模型权重；ASR/OCR/对齐离线运行；VLM 默认使用你已配置的 DSH 模型（可设 `vlmBackend: off` 关闭）。
- **诚实降级**：缺少依赖或模型时明确标注 `unsupported` / `segment` / `partial`，不编造内容，不把机器转写或模型描述当成证据。
- **不要提交**：`_keys.local.env`、模型权重、`.venv-asr/`、`kb/`、`.desk/`、浏览器 profile（`.gitignore` 已覆盖）。

第三方可选软件与模型各自受其许可约束，见 [`research-desk/THIRD_PARTY_NOTICES.md`](research-desk/THIRD_PARTY_NOTICES.md)。

## License

[MIT](LICENSE) © Argument Ledger contributors
