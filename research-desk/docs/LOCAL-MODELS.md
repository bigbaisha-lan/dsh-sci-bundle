# 本机模型与可选能力部署指南（推荐给从仓库拉取的朋友）

插件**加载和核心功能不需要任何模型、Python、ffmpeg 或 API Key**。
本文件说明哪些能力需要本机模型/依赖、按需部署的推荐顺序，以及可直接复制的安装命令。
所有模型与 Python 包都由你自己安装在本机，插件**不会自动下载、安装或上传音频/图片**；
缺少某项时 `rd_capability` 会如实显示 `unsupported` 并给出提示，其他能力照常工作。

> 测试环境：Windows 11 + Python 3.14.3 的隔离 venv（`.venv-asr`），
> faster-whisper 1.2.1、transformers 5.27.1、torch 2.16.0+cpu、rapidocr_onnxruntime 1.2.3、
> yt-dlp 2026.12.12。版本更新后同样适用；Linux/macOS 只需把路径和 venv 激活命令换成对应写法。

## 0. 一眼看懂：什么是必须的，什么是本机模型

| 能力 | 需要本机模型吗？ | 还需要什么 | 未部署时的表现 |
|---|---|---|---|
| 台账 / 文献检索 / 综述 / 写作检查 / Zotero 只读 | 不需要 | 可选的 OpenAlex 免费 Key、`GITHUB_TOKEN` | 直接可用（无 Key 时受共享额度限制，会明确提示） |
| 9 平台搜索 / 详情 / 媒体下载 | 不需要 | Microsoft Edge + 本机 `yt-dlp`（媒体下载）；需登录平台在专用窗口手工登录一次 | 未登录的平台毫秒级返回 `login_required` 与恢复动作 |
| 图片 / 扫描 PDF 文字识别（OCR） | **不需要单独下模型**（RapidOCR 自带轻量模型） | `rapidocr_onnxruntime`、`pymupdf` | `ocr: unsupported`；`rd_video` 跳过 OCR |
| 视频转写（无字幕时的本地 ASR） | **需要** faster-whisper 模型 | `faster-whisper`、`ffmpeg`（或 `imageio-ffmpeg`） | 字幕优先；无字幕时如实报 `no-transcript` |
| 词级强制对齐（L3 精确时间戳） | **需要** 中/英文 wav2vec2 CTC 模型（各一个） | `torch`、`transformers`、`soundfile`、`ffmpeg` | 降级为引擎给出的词级 `word-engine` 或段级 `segment` |
| 画面语义描述（L4 VLM） | 默认**不需要本机模型**：复用你在 DSH 里已配置的视觉对话模型，优先免费档 | — | 没有视觉模型且未配本地后端时 `vlm: unsupported`，只保留 OCR 文字 |
| 完全离线的画面描述（可选） | **需要** Ollama 视觉模型或本地 Qwen2.5-VL 权重 | Ollama（推荐）或 `torch` + `transformers` + GPU | 同上；不会编造描述 |

**一句话建议**：先什么都不装直接使用；想要“无字幕视频也能转写 + 图片/PDF 能 OCR”，按下面 **Tier 1** 部署（约 1.5 GB 磁盘、纯 CPU 可跑）；需要逐词时间戳再加 **Tier 2**；只有必须完全离线看图时才考虑 **Tier 3**。

## 1. Tier 1（推荐大多数人）：本地 ASR + OCR + ffmpeg

### 1.1 准备目录与隔离环境

```powershell
# 1) 选一个仓库之外的目录放模型（不要放进插件目录，也不要提交到 git）
$Models = "$env:USERPROFILE\dsh-models"
New-Item -ItemType Directory -Force -Path $Models | Out-Null

# 2) 在任意工作目录创建隔离 venv（不要装进系统 Python）
cd "$env:USERPROFILE\Documents"          # 换成你自己的目录
python -m venv .venv-asr
$Py = (Resolve-Path ".\.venv-asr\Scripts\python.exe").Path

# 3) 安装依赖（国内网络可加 -i https://pypi.tuna.tsinghua.edu.cn/simple）
& $Py -m pip install --upgrade pip
& $Py -m pip install faster-whisper==1.2.1 rapidocr_onnxruntime pymupdf imageio-ffmpeg
```

- `imageio-ffmpeg` 会附带一个 ffmpeg 可执行文件，插件会自动发现它；你也可以自己从 <https://www.gyan.dev/ffmpeg/builds/> 下载 ffmpeg 并把 `ffmpeg.exe` 所在目录加入 PATH（两者任选其一）。
- 单独安装 `yt-dlp`（媒体下载和 `rd_video` 下载视频需要；不装则只能读取已能公开访问的元数据/详情）：`& $Py -m pip install yt-dlp`，或从 [yt-dlp releases](https://github.com/yt-dlp/yt-dlp/releases) 下载独立 exe 放进 PATH。

### 1.2 下载 faster-whisper 模型

模型目录必须包含 `model.bin`、`config.json`、`tokenizer.json`、`vocabulary.txt` 或 `vocabulary.json`。

```powershell
# 国内推荐先走镜像（不设置时直连 huggingface.co 可能很慢或不通）
$env:HF_ENDPOINT = "https://hf-mirror.com"
& $Py -m pip install -U "huggingface_hub[cli]"

# 推荐默认：small（约 464 MB，8 GB 内存 / 4 核 CPU 可流畅运行）
& $Py -m hf download Systran/faster-whisper-small --local-dir "$Models\faster-whisper-small"

# 可选：更高准确率（约 1.6 GB，建议 16 GB 内存；中文评测 CER 从 7.67% 降到 2.55%）
# & $Py -m hf download mobiuslabsgmbh/faster-whisper-large-v3-turbo --local-dir "$Models\faster-whisper-large-v3-turbo"
```

若 `hf` 命令不可用，用等价 Python 片段（同样走镜像）：

```powershell
$env:HF_ENDPOINT = "https://hf-mirror.com"
& $Py -c "from huggingface_hub import snapshot_download; snapshot_download('Systran/faster-whisper-small', local_dir=r'$Models\faster-whisper-small')"
```

### 1.3 告诉插件路径（两种方式任选其一）

**方式 A：插件配置**（DSH 插件设置 / `cordis.patch.yml` 中 `research-desk` 行）：

```yaml
asr: faster-whisper
asrPythonPath: 'C:\Users\<你>\Documents\.venv-asr\Scripts\python.exe'
asrModelPath: 'C:\Users\<你>\dsh-models\faster-whisper-small'
ocrPythonPath: 'C:\Users\<你>\Documents\.venv-asr\Scripts\python.exe'
```

**方式 B：会话工作目录下的 `_keys.local.env`**（gitignored，只存路径；`RD_OCR_PYTHON` 在插件加载时读取，`RD_ASR_*` 按会话工作目录解析）：

```text
RD_ASR_PYTHON=C:\Users\<你>\Documents\.venv-asr\Scripts\python.exe
RD_ASR_MODEL=C:\Users\<你>\dsh-models\faster-whisper-small
RD_OCR_PYTHON=C:\Users\<你>\Documents\.venv-asr\Scripts\python.exe
```

改完配置后重载插件，或在会话里调用 `rd_capability` 确认 `asrLocal: ok`、`ocr: ok`、`ffmpeg: ok`。

### 1.4 使用

- `rd_video(op=pack, url=...)`：有字幕优先用字幕；无字幕时自动调用本地 faster-whisper（VAD、词级时间戳、低置信标记），并逐帧 OCR。
- `rd_retrieve(mode=ocr, url="C:\path\scan.pdf")`：图片/PDF 本地 OCR。
- 可选调优：`asrLanguage: zh`（中文场景附加简体提示）、`asrPrompt`、`asrHotwords`（≤800 字的专名/术语偏置，提示而非保证）。
- 其他语言/准确度权衡见 [`ASR-SETUP.md`](ASR-SETUP.md)。

## 2. Tier 2（可选）：中英双语强制对齐（逐词时间戳）

在 Tier 1 的同一个 venv 里安装 PyTorch（CPU 版即可）与 transformers：

```powershell
& $Py -m pip install torch --index-url https://download.pytorch.org/whl/cpu
& $Py -m pip install transformers soundfile
```

下载两个 wav2vec2 CTC 模型（中文约 1.2 GB，英文约 360 MB；缺哪个就只对哪种语言做强制对齐）：

```powershell
$env:HF_ENDPOINT = "https://hf-mirror.com"
& $Py -m hf download jonatasgrosman/wav2vec2-large-xlsr-53-chinese-zh-cn --local-dir "$Models\align-zh-ctc"
& $Py -m hf download facebook/wav2vec2-base-960h --local-dir "$Models\align-en-ctc"
```

配置（插件配置或 `_keys.local.env` 均可）：

```text
RD_ALIGN_PYTHON=C:\Users\<你>\Documents\.venv-asr\Scripts\python.exe
RD_ALIGN_MODEL_DIR=C:\Users\<你>\dsh-models\align-zh-ctc
RD_ALIGN_EN_MODEL_DIR=C:\Users\<你>\dsh-models\align-en-ctc
```

对应插件配置字段：`alignPythonPath`、`asrAlignModelDir`、`asrEnAlignModelDir`。

- 不用对齐也可以正常转写：显示 `word-engine`（引擎词级）或 `segment`（段级）。
- 生效后 `rd_capability.alignment` 报 `ok`，`rd_video` 的 `layerReport.L3_alignment` 显示 `word-aligned` 与对齐词数；中文、英文、混排段落分别路由到对应模型，数字/标点按真实读法对齐后映射回原文标签。
- 纯 CPU 可用；60 秒视频的混排对齐通常几十秒内完成（受 CPU 核数影响），Worker 单模型超时 120 秒、总预算有上限。
- 对齐只提供时间戳，不会改写转写文本；专名、数字仍建议人工核对。

## 3. Tier 3（可选，仅需完全离线看图时）：本地 VLM

**默认不需要装**：`vlmBackend: auto`（默认）+ `vlmPreferFree: true` 会优先选用你在 DSH 里已经配好的、支持图片输入的轻量/免费对话模型（例如本机实测的 `workbuddy/hy4flash-free`），不额外下载任何权重。若当前对话模型不支持图片，`rd_capability.vlm` 会明确报 `host-model-no-vision`，此时只保留 OCR。设置 `vlmBackend: off` 可完全关闭图像理解（不发送图片帧给任何模型）。

### 3.1 Ollama 视觉模型（最省事）

1. 安装 [Ollama](https://ollama.com/download) 并启动（默认 `http://127.0.0.1:11434`）。
2. 拉取一个视觉模型：`ollama pull qwen2.5vl:7b`（约 6 GB，建议 8 GB 显存或 16 GB 内存；也可选 `gemma3:4b`、`llava:7b` 等）。
3. 插件配置：`vlmBackend: ollama`，可选 `vlmOllamaUrl: http://127.0.0.1:11434`、`vlmOllamaModel: qwen2.5vl:7b`（不填 `vlmOllamaModel` 时自动挑带视觉能力的模型名，不保证选对，建议显式填写）。

### 3.2 transformers + 本地权重（需要 GPU 更实际）

1. 在单独 venv 安装匹配 CUDA 的 PyTorch、`transformers`、`accelerate`、`pillow` 等（Qwen2.5-VL 所需依赖以模型卡为准）。
2. 下载例如 `Qwen/Qwen2.5-VL-7B-Instruct` 到本地目录（用 `hf download` 走镜像）。
3. 插件配置：`vlmBackend: transformers`、`vlmPythonPath: <venv python>`、`vlmModelPath: <模型目录>`。

页面描述属于**模型生成的画面理解**（`sourceKind=model-description`），不是 OCR 文字，也不是证据；请人工核对后再引用。

## 4. 验证部署是否成功

```powershell
# 在 DSH 会话中调用 rd_capability，逐项查看：
#   ffmpeg: ok / python: ok / ytdlp: ok / ocr: ok /
#   asrLocal: ok (faster-whisper-small) /
#   alignment: ok (wav2vec2-ctc, zh=..., en=...) /
#   vlm: ok (free-tier host-llm 或 ollama/transformers)

# 也可以手动验证解释器与模型：
& $Py -c "import faster_whisper, rapidocr_onnxruntime, fitz; print('ok')"
Get-ChildItem "$Models\faster-whisper-small" | Select-Object Name
```

- 仓库检出（非安装包）还可运行真实引擎测试：
  `$env:RD_ASR_REAL='1'; node --test test/asr-real.test.mjs`（在 `research-desk/` 下）。
- 常见问题：
  - 报 `align-model-load-failed`：模型目录缺文件（`config.json`/`preprocessor_config.json`/`vocab.json`/权重）或 transformers 不兼容，重下完整 snapshot；插件只做离线加载。
  - 报 `host-model-no-vision`：当前 DSH 对话模型不支持图片，换视觉模型或按 Tier 3 配本地 VLM，或 `vlmBackend: off`。
  - 报 `ffmpeg: unsupported`：`pip install imageio-ffmpeg` 或把 `ffmpeg.exe` 加进 PATH，然后重启/重载 DSH。
  - 下载模型超时：设置 `$env:HF_ENDPOINT = 'https://hf-mirror.com'`；必要时限制只下需要的文件。

## 5. 不要把什么分享出去

模型权重、`.venv-asr/`、`_keys.local.env`（API Key/本机路径）、`kb/` 台账、`.desk/` 缓存、专用浏览器 profile（`<DSH_HOME>\argument-ledger\work-browser`，含登录 cookie）都属于本机私有数据，**不要提交到 git，也不要打包发给朋友**。仓库的 `.gitignore` 已排除这些路径。
