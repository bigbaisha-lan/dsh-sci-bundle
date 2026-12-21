# 高精度 ASR 小样本对照（ASR eval）

> 2026-12-21 立项。目的：在**隔离 venv** 中安装一个高精度 ASR 候选（faster-whisper / WhisperX），对**固定清单的小样本**对照人工/官方字幕计算 CER/WER、时间偏差、关键术语/数字错误率，再据此决定是否接入 `rd_video(op=pack)`。
> 纪律来源：[`research/DEV-CODE-2026-12-21.md`](../DEV-CODE-2026-12-21.md) 第 1/13/17 条与 [`docs/VERIFICATION.md`](../../docs/VERIFICATION.md) 的 L1/L2/L3 证据分级。**不拿 GitHub/YouTube 上的数字当本机结果。**
> **实测结果与决策见 [`RESULTS-2026-12-21.md`](RESULTS-2026-12-21.md)**：dev CER 4.31%，留出 test CER 29.01%（含数字格式误差），不接入默认。

## 1. 环境与隔离（已完成的安装事实）

| 项 | 值 |
|---|---|
| venv | `C:\Users\Administrator\Desktop\插件开发\.venv-asr`（已验证 `sys.prefix != sys.base_prefix`，pip 指向 venv 内） |
| Python | 3.14.3（系统只有 3.14；venv 未污染系统环境） |
| `.gitignore` | 已加入 `.venv-asr/`、`.venv*/` |
| 安装镜像 | 阿里云 PyPI 镜像 + 本机代理 `http://127.0.0.1:7897`（pypi.org 直连 TLS 失败，镜像可用） |
| 候选 | `faster-whisper 1.2.1`（CTranslate2 4.9.4；MIT）、`jiwer 4.0.0`（真实编辑距离）、`soundfile 0.14.0` |
| 设备 | 本机无可用 CUDA 推理环境（GT 730 / Intel UHD 770），默认 `device=cpu, compute_type=int8` |

安装命令（可复现，仅在 venv 内）。**注意：pip 直连/单文件大下载在本机代理下会 stall**；已验证可行的路径是用 `fetch_wheels.py` 做 1 MiB Range 分块下载，再离线安装：

```powershell
$env:HTTPS_PROXY = "http://127.0.0.1:7897"; $env:HTTP_PROXY = "http://127.0.0.1:7897"
$wd = "C:\Users\Administrator\Desktop\插件开发\research\asr-eval\wheels"
& C:\Python314\python.exe research\asr-eval\fetch_wheels.py --wheel-dir $wd faster-whisper soundfile ctranslate2 huggingface-hub tokenizers onnxruntime av tqdm numpy requests cffi pyyaml filelock fsspec packaging flatbuffers protobuf typing-extensions pycparser colorama
& C:\Python314\python.exe research\asr-eval\fetch_exact.py     # 稳定版本 pin（hub 0.36.2 / numpy 2.5.5 / tokenizers 0.23.3 / tqdm 4.70.2）
$vp = "C:\Users\Administrator\Desktop\插件开发\.venv-asr\Scripts\python.exe"
& $vp -m pip install --no-index --find-links $wd --disable-pip-version-check "huggingface-hub==0.36.2" faster-whisper soundfile jiwer
```

首次运行会下载模型权重到 `HF_HOME`/`~/.cache/huggingface`（**不进 git**）。模型版本按 manifest 固定，记录 revision/hash。

## 2. 数据（固定清单，不参与调参）

`manifest.json` 每条含：

| 字段 | 含义 |
|---|---|
| `id` | 稳定标识 |
| `audio` | 本地音频相对路径（gitignored 的 `corpus/`） |
| `reference` | 人工/官方字幕文本（或指向字幕文件的路径） |
| `referenceSource` | `official-caption` / `human-caption` / `dataset-gold` |
| `language` | `zh` / `en` / ... |
| `durationSec` / `sha256` | 音频时长与哈希（完整性校验） |
| `license` | 来源与许可（CC-BY / 官方频道字幕等） |
| `keyTerms` | 需单独统计错漏的专名/数字（如术语、数值、型号） |
| `cues` | 可选：官方字幕的时间轴，用于时间偏差对照 |

**负样本**：至少一条静音音频，期望 0 词；若产生词则记为幻觉并计入失败（守则 17）。
**留出纪律**：调参只在 `dev` 组上进行；`test` 组写完才跑一次，不在调参期查看。manifest 标记 `split`。

## 3. 评测口径（写死，避免"数字看着好但不是一回事"）

1. **归一化**：假设与参考**同处理**——`unicodedata.normalize('NFKC')` → 小写 → 去标点 → 合并空白 → strip（`jiwer.Compose`）。中文不按词算 WER，按**字符**算 CER；英文同时报 CER 与 WER。
2. **编辑距离**：用 `jiwer.cer` / `jiwer.wer`（真正的 Levenshtein 对齐），**不用** `difflib.SequenceMatcher`（它只数匹配词，漏掉替换/删除/插入）。
3. **生成器**：`model.transcribe()` 返回生成器，**立刻 `list()`**，否则二次遍历为空。
4. **词级时间**：faster-whisper 开 `word_timestamps=True`；报告 `word_timestamps_available`。若没有词级时间，**不得**用估算伪装，只报段级边界。
5. **时间偏差**：有 `cues` 时，对每个 reference cue 找最接近的假设词/段起点，报中位绝对偏差（秒）；只统计真实存在的时间戳。
6. **关键术语/数字**：对每个 `keyTerms` 项，分别检查参考与假设是否包含（归一化后），报 missed / spurious 计数。
7. **RTFx**：`audio_duration / wall_clock`，与 CER/WER 一起报告（速度不能替代精度）。

## 4. 运行

```powershell
$vp = "C:\Users\Administrator\Desktop\插件开发\.venv-asr\Scripts\python.exe"
& $vp research\asr-eval\run_eval.py --model small --split test --out research\asr-eval\reports
```

输出：`reports/asr-eval-<timestamp>.json`（机器可读，含逐条明细）+ `reports/asr-eval-<timestamp>.md`（可读表）。两者都进 git；音频与模型缓存不进 git。

## 5. 结论口径

- **能写进交付的话**：必须带本机实测数值 + 样本 id + 归一化口径，且达到 L2（真实 API/真实音频）；没有人工金标时只能说"CER/WER 对照结果"，不能说"准确率 X%"。
- **不能说的话**：拿仓库 README 里的 benchmark 数字当本机结果；把合成样本的一致性当准确率；用静音幻觉样本"通过"来证明转写正确。
- 评测产物不接入插件默认；是否接入 `rd_video` 需另一次显式决定，并保持 `asr=off` 默认与"机器转写需人复核"的既有底线。
