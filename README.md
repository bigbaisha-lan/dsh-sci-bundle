# Argument Ledger（论证台）· DSH 插件

面向论证式学术写作的 DeepSeek Harness（DSH）插件：**每个判断都挂到具体段落或时间戳，每个缺口用三段式论证说明，只有人能签字确认**。它把文献检索、证据台账、Zotero 只读检索、证据核验、9 平台内容读取、视频论点卡、本地 OCR / ASR / 中英双语强制对齐、写作体检串成一条可追溯链路。

- 当前版本：**v3.6.2**（包名 `argument-ledger-bundle`，MIT，零运行时 npm 依赖，13 个 `rd_*` 工具）
- 插件本体：[`research-desk/`](research-desk/) ← **安装只需要这个目录**
- 朋友安装/首次使用：[`research-desk/docs/RELEASE-NOTES.md`](research-desk/docs/RELEASE-NOTES.md)
- 本机模型部署详解：[`research-desk/docs/LOCAL-MODELS.md`](research-desk/docs/LOCAL-MODELS.md)
- 插件完整说明：[`research-desk/README.md`](research-desk/README.md) · 技术参考：[`research-desk/docs/DETAIL.md`](research-desk/docs/DETAIL.md)
- 变更记录：[`CHANGELOG.md`](CHANGELOG.md) · 最近体检报告：[`research/RELEASE-AUDIT-2026-12-25.md`](research/RELEASE-AUDIT-2026-12-25.md)

> 仓库里的 `research/`、`docs/`、`HANDOFF-*.md` 是开发过程、评测与审计记录，**使用插件不需要它们**；它们只用于复核结论或继续开发。模型权重、虚拟环境、台账、缓存、登录 profile 不在仓库里。

## 环境要求

| 项目 | 要求 |
|---|---|
| DSH | `^0.3.0-rc.4`（已在 0.3.0-rc.4 实测） |
| Node.js | `^22.19.0` 或 `>=24`（已在 24.14.0 实测） |
| 浏览器 | 平台读取/登录需要 Microsoft Edge 或兼容 Chromium，由插件自动启动**专用工作浏览器**（不会动你的日常浏览器） |
| 可选外部工具 | `yt-dlp`（媒体下载）、`ffmpeg`（抽帧/转码，也可由 Python 包 `imageio-ffmpeg` 提供）、Python（本机 OCR/ASR/强制对齐）——**全部可选**，插件加载本身不需要 |

## 从仓库安装（给朋友）

```powershell
git clone https://github.com/bigbaisha-lan/dsh-sci-bundle.git
# 或更新已有检出：
cd dsh-sci-bundle; git pull
```

安装方式任选其一（不要用 `npm install argument-ledger-bundle`，公共 npm 尚未发布）：

1. **DSH Desktop（推荐）**：打开 **Plugins → Add plugin**，选择仓库里的 `research-desk\` 目录（或先在 `research-desk\` 运行 `npm pack`，再选择生成的 `argument-ledger-bundle-3.6.2.tgz`）。
2. **终端 / 新 profile**：`dsh plugin --profile <profile> add <仓库绝对路径>\research-desk`（或 `...\argument-ledger-bundle-3.6.2.tgz`）。
3. 所有运行时依赖只有 Node 内置模块，**无需 `npm install`、无需构建**。装入后在插件管理器重载/启用 `research-desk` 即可；以后 `git pull` 后在 DSH 里重载插件（或重启 DSH）生效。

### 5 分钟上手

1. 在会话里调用 **`rd_capability`**：确认 `ledger: ok`、`workBrowser: configured`，并查看哪些可选能力已就绪/缺什么。
2. **登录需要登录态的平台**（只在一个专用 Edge 窗口里手工登录一次，登录态保存在 `<DSH_HOME>\argument-ledger\work-browser`，与日常 Edge 不互通）：
   `rd_retrieve(mode='session', platform='douyin')`，同理可对 `x`、`facebook`、`tiktok` 调用。微信只支持用 `mode='url'` 读具体文章，不支持搜索。Vimeo 若偶发 Cloudflare 质询，在同一窗口完成一次人工验证即可。
3. 试一句：`用论证台为“<主题>”建立一条证据链：先读这篇材料，记录一条可证伪主张，提交给我签。`
4. 人工签字/裁定：`/sign <claimId> verified`（或 `disputed`/`unsupported`）、`/rule <gapId> accept|reject`。**只有人敲的命令能签字，模型永远不能替你签。**
5. 插件自动注册 13 个 `rd_*` 工具、4 个技能（`research-desk`、`literature-review`、`rhetoric-dissect`、`video-to-argument`）和 2 个人工命令。

## 本机模型与可选能力（推荐按需部署）

**核心功能开箱即用，不装任何模型也能用**：台账、文献检索/综述、9 平台搜索与读取、写作检查、Zotero 只读都不依赖模型。下面这些是**可选的增强能力**；模型权重不进仓库、插件**不会自动下载或上传音频/图片**，缺依赖时 `rd_capability` 如实报 `unsupported` 并给出提示，不会崩溃或编造内容。

| 可选能力 | 需要本机模型吗 | 推荐部署 | 启用后的效果 | 未部署时 |
|---|---|---|---|---|
| 图片/扫描 PDF OCR | 不需要单独下模型（RapidOCR 自带轻量模型） | `pip install rapidocr_onnxruntime pymupdf` | `rd_retrieve(mode='ocr')`、视频帧文字识别 | `ocr: unsupported`，跳过 OCR |
| 无字幕视频转写（本地 ASR） | **需要** faster-whisper 模型 | `pip install faster-whisper==1.2.1` + 下载 `Systran/faster-whisper-small`（约 464 MB）；16 GB 内存可换 `large-v3-turbo`（约 1.6 GB，中文更准） | 本地离线转写（VAD、词级时间、置信度） | 只用字幕；无字幕报 `no-transcript` |
| 词级强制对齐（L3 时间戳） | **需要** 中文 + 英文 wav2vec2 CTC 模型 | 同一 venv 装 `torch`（CPU 版即可）+ `transformers` + `soundfile`；下载 `jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn`（约 1.2 GB）与 `facebook/wav2vec2-base-960h`（约 360 MB） | 中/英/混排逐词时间戳 `word-aligned` | 降级为 `word-engine` 或 `segment` |
| 画面语义描述（VLM） | 默认**不需要本机模型** | 直接用 DSH 里已配置的视觉对话模型，默认优先免费/轻量档；`vlmBackend: off` 可关闭图像 token | 关键帧画面描述（标注为模型生成） | 没视觉模型时 `vlm: unsupported`，仅保留 OCR |
| 完全离线画面描述（可选） | **需要** Ollama 视觉模型或本地 Qwen2.5-VL | 装 [Ollama](https://ollama.com/download) 后 `ollama pull qwen2.5vl:7b`（约 6 GB），配 `vlmBackend: ollama`；或 `transformers` + 本地 Qwen2.5-VL（建议有 GPU） | 不依赖 DSH 对话模型 | 同上 |
| 媒体下载 / 视频抽帧 | 不需要模型 | `yt-dlp`（下载）与 `ffmpeg` 或 `pip install imageio-ffmpeg`（转码/抽帧） | `rd_retrieve(mode='media')`、`rd_video` 下载并抽帧 | 仅能读页面/字幕元数据 |

### 推荐部署路线

- **Tier 0（不装任何东西，先跑通）**：安装插件 → `rd_capability` → 用台账、文献检索、平台读取。绝大多数人先到这里即可。
- **Tier 1（最推荐，纯 CPU 可跑，约 1.5 GB 磁盘，8 GB 内存 / 4 核起）**：本地 OCR + faster-whisper-small + ffmpeg。无字幕视频能转写，图片/扫描 PDF 能识别文字。
- **Tier 2（要逐词时间戳再装，约 +1.6 GB 模型）**：加 `torch`(CPU) + `transformers` + `soundfile` 与中/英 CTC 模型；60 秒混排视频的强制对齐几十秒内完成。
- **Tier 3（只在你必须完全离线看图时）**：Ollama 视觉模型（约 6 GB，建议 8 GB 显存或 16 GB 内存）或本地 Qwen2.5-VL。否则用默认的 DSH 免费视觉模型即可，零额外部署。

### Tier 1 快速命令（Windows PowerShell，可复制）

```powershell
# 1) 模型放仓库之外；隔离 venv（不要装进系统 Python）
$Models = "$env:USERPROFILE\dsh-models"; New-Item -ItemType Directory -Force -Path $Models | Out-Null
python -m venv "$env:USERPROFILE\.venv-asr"
$Py = "$env:USERPROFILE\.venv-asr\Scripts\python.exe"
# 国内网络可在 pip install 后加 -i https://pypi.tuna.tsinghua.edu.cn/simple
& $Py -m pip install --upgrade pip
& $Py -m pip install faster-whisper==1.2.1 rapidocr_onnxruntime pymupdf imageio-ffmpeg yt-dlp "huggingface_hub[cli]"

# 2) 下载模型（国内用 hf-mirror 镜像；直连 huggingface.co 可能很慢或不通）
$env:HF_ENDPOINT = "https://hf-mirror.com"
& $Py -m hf download Systran/faster-whisper-small --local-dir "$Models\faster-whisper-small"
```

然后在**会话工作目录**新建 `_keys.local.env`（gitignored，只写本机路径，不要提交/分享）：

```text
RD_ASR_PYTHON=C:\Users\<你>\.venv-asr\Scripts\python.exe
RD_ASR_MODEL=C:\Users\<你>\dsh-models\faster-whisper-small
RD_OCR_PYTHON=C:\Users\<你>\.venv-asr\Scripts\python.exe
```

（也可以写进插件配置的 `asrPythonPath` / `asrModelPath` / `ocrPythonPath`。）重载插件后 `rd_capability` 应显示 `asrLocal: ok`、`ocr: ok`、`ffmpeg: ok`。

### Tier 2 附加命令（中文 + 英文强制对齐）

```powershell
& $Py -m pip install torch --index-url https://download.pytorch.org/whl/cpu
& $Py -m pip install transformers soundfile
$env:HF_ENDPOINT = "https://hf-mirror.com"
& $Py -m hf download jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn --local-dir "$Models\align-zh-ctc"
& $Py -m hf download facebook/wav2vec2-base-960h --local-dir "$Models\align-en-ctc"
```

在 `_keys.local.env` 追加（或写入插件配置 `alignPythonPath` / `asrAlignModelDir` / `asrEnAlignModelDir`）：

```text
RD_ALIGN_PYTHON=C:\Users\<你>\.venv-asr\Scripts\python.exe
RD_ALIGN_MODEL_DIR=C:\Users\<你>\dsh-models\align-zh-ctc
RD_ALIGN_EN_MODEL_DIR=C:\Users\<你>\dsh-models\align-en-ctc
```

> 更完整的说明（Tier 3 本地 VLM、各模型体积/硬件/准确度对比、常见报错、验证命令）见 **[`research-desk/docs/LOCAL-MODELS.md`](research-desk/docs/LOCAL-MODELS.md)**；ASR 选型与 CER 口径见 [`research-desk/docs/ASR-SETUP.md`](research-desk/docs/ASR-SETUP.md)。Python/Linux/macOS 步骤相同，只需替换路径与 venv 激活方式。

## 当前能力速览（v3.6.2）

- **13 个 `rd_*` 工具**：`rd_search`（OpenAlex/Crossref/arXiv/Europe PMC 检索、筛选、日志、引用核验、按 queryId 回读缓存、fulltext）、`rd_snowball`、`rd_source_add`、`rd_passage_add`、`rd_claim_add`、`rd_gap_add`、`rd_library_find`（台账 + Zotero 只读含批注）、`rd_status`（证据完整性，只读不建库）、`rd_capability`（可执行诊断）、`rd_retrieve`（9 平台搜索/读取/媒体/登录/OCR/发现）、`rd_video`、`rd_writing`、`rd_review`。
- **证据完整性**：Passage 写入 SHA-256；人签 Claim 绑定证据集摘要；`rd_status` 报告段落完整/旧记录/摘要不符与人签证据过期。哈希只证明记录未被改动，不证明来源为真或引文准确；抓取、机器转写、模型提供（`captureMethod`）分开标注。
- **9 平台检索/读取**：GitHub（REST）、YouTube、Bilibili、X、抖音、TikTok、Facebook、Vimeo、微信公众号（仅按 URL 读文章）。2026-12-25 体检多轮实测达到 **9/9 全通过**（GitHub/YouTube/Bilibili/X/抖音/TikTok/Facebook/Vimeo 搜索+详情；微信文章读取）。X/抖音/Facebook 登录态保存在专用工作浏览器；TikTok 匿名用公开发现页回退。**Vimeo 搜索的 Cloudflare 质询会按 IP/风控间歇出现**，此时秒级返回 `blocked/human-verification` 与恢复动作，不绕过、不伪装为通过；在专用窗口人工完成一次验证即可恢复。
- **分层视频读取 `rd_video(op=pack)`**：`layerReport` 报告 L0 媒体、L1 字幕优先、L2 语言路由 ASR、L3 时间戳质量（`word-aligned` / `word-engine` / `segment` 及原因）、L4 帧 / OCR / VLM、L5 融合；每帧带 `proves` 才进入 `supports`。实测 60 秒中英混排 B 站视频：31 段 ASR 覆盖 100%、8 帧 OCR、4 帧 VLM、L3 `word-aligned` 201 词；纯英文 YouTube 视频 26 词对齐。
- **本地 ASR**：faster-whisper 离线、VAD、词级时间戳、低置信与截断标记；`small` 在固定 AISHELL-1 20 条真人样本平均 CER 7.67%，`large-v3-turbo` 同口径 2.55%（每 100 字约 2–3 个错字 vs 7–8 个），60 秒视频分别约 31 s / 57 s（本机 CPU）。仍是机器转写，专名/数字/同音字需人工核对，不保证所有视频。
- **本地 OCR**：RapidOCR（ONNX Runtime）+ PyMuPDF，图片与扫描 PDF 逐行置信度；文字层 PDF 直接读取。
- **双语强制对齐**：中文/英文/混排段分别路由到对应 wav2vec2 CTC 模型；数字与标点按真实读法展开对齐后映射回原文标签，不插值伪造。
- **免费优先 VLM**：`vlmBackend: auto` 自动枚举 DSH 已配置模型，优先 `workbuddy/free/flash/lite/mini` 且支持图片输入者（本机实测 `workbuddy/hy4flash-free`）；`vlmBackend=off` 完全关闭，或显式指定 `vlmProvider`/`vlmModel`、Ollama、本地 transformers。
- **缓存与隐私**：`.desk/searches` 保留最近 10 个查询快照；媒体/帧按 `artifactRetentionDays`（默认 7 天）清理；临时音频、yt-dlp cookie 临时文件即用即删；`kb/`、审计日志、专用浏览器 profile 不自动删除。
- **安全边界**：工具入口校验类型/枚举/未知字段；记录 ID 与 slug 有路径字符约束；网页抓取拒绝本机/私网/链路本地与重定向到内网；子进程最小环境与进程树终止；专用浏览器用 marker+PID+命令行绑定校验；不返回/不记录 cookie 值；不绕过登录、验证码或地区限制；不发送遥测。
- **写锁与审计**：台账/搜索日志/综述/媒体写入用带心跳的目录锁（死锁可恢复）；损坏的 `search_log.json` 保留 `.corrupt` 副本并报错；PRISMA 手工日志单独标记，不冒充自动识别数。

## 本地检查（开发者）

```powershell
cd research-desk
npm run check          # skills 同步 + 包检查 + schema 预算 + 167 项离线测试（160 pass / 7 跳过真实引擎测试）

# 可选真实引擎/媒体测试（需本机隔离 venv、模型、ffmpeg、yt-dlp）
$env:RD_ASR_REAL='1'; $env:RD_MEDIA_REAL='1'
node --test test/asr-real.test.mjs test/media-real.test.mjs

# 9 平台每轮实测（需专用浏览器已登录；任一降级退出码 1；--soft 只写报告）
node ..\research\probes\platform-round.mjs
```

`npm run check` 在源码检出运行；打包后的插件只包含运行文件（`npm pack --dry-run` 可复核，`check-package` 已内置断言；`test/`、`scripts/`、`__pycache__` 不进包）。

## 仓库隐私与边界（不要提交/分享）

- 不提交：`_keys.local.env`、`kb/`、`.desk/`、`.venv-asr/`、模型权重（`research/asr-eval/models/`）、`_edge_profile/`、专用浏览器 profile（`<DSH_HOME>\argument-ledger\work-browser`，含登录 cookie）、`_holdout/`、评测语料等（见 `.gitignore`）。
- 朋友拉取仓库后只需要 `research-desk/`；模型请按 [`docs/LOCAL-MODELS.md`](research-desk/docs/LOCAL-MODELS.md) 各自部署到仓库之外。
- Zotero 只读（不写库、不开窗口）；不内置外部二进制与模型；不发送遥测。第三方可选软件与模型各自受其许可约束，见 [`research-desk/THIRD_PARTY_NOTICES.md`](research-desk/THIRD_PARTY_NOTICES.md)。

## 许可

MIT（见 [LICENSE](LICENSE) 与 [research-desk/LICENSE](research-desk/LICENSE)）。
