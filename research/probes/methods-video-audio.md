# 视频与音频全量内容获取：2026 年架构决策调研（子报告）

> 检索日期：2026-12-23。证据分级：`L2`＝官方文档/官方仓库/同行评审论文；`L3`＝厂商自测或社区实测（有出处但非独立复现）；`L4`＝基于前述证据的工程推断/推测。

## 一、方法表

| 方法 | 能解决什么 | 精度/质量证据与出处 | 局限 | 组合位置 |
|---|---|---|---|---|
| **yt-dlp 高保真获取 + ffmpeg 合并**（master，2026-12 检索；Python 3.11+） | DASH/HLS 分离视频流与音轨无损合并；`--write-info-json`/`--write-chapters`/`--write-thumbnail` 拿元数据、章节、封面 | `L2` 默认格式选择 `bv*+ba/b`，ffmpeg/ffprobe 用于合并，YouTube 需 `yt-dlp-ejs`+JS 运行时；官方建议 nightly 通道避免因站点变更失效（[yt-dlp README](https://github.com/yt-dlp/yt-dlp/blob/master/README.md)）；`--extractor-args "youtube:player_client=tv,ios,web"` 默认，部分 `web` 格式需 PO Token（[Extractor Arguments 文档](https://yt-dlp-docs.netlify.app/docs/advanced-features/extractor-arguments)） | 平台风控、登录/地区门控；非官方 API，需限速与重试 | L0 入口 |
| **YouTube 官方字幕 API**（v3，文档更新 2026-10-15 / 配额表 2026-12-03） | `captions.list` 列出轨道、`captions.download` 下载 srt/vtt/ttml | `L2` 下载需视频编辑权限；`list` 耗 50 单位、`download` 耗 200 单位；默认总配额 10000 单位/日，即纯下载约 50 次/日（[Captions: download](https://developers.google.com/youtube/v3/docs/captions/download)、[配额表](https://developers.google.com/youtube/data/determine_quota_cost?hl=zh-cn)） | **只能取自有视频**，无法用于任意第三方链接；自动字幕 timedtext 非受支持 API | L1 仅自有内容 |
| **Vimeo Text Tracks / AI 转录 API**（[API Reference](https://developer.vimeo.com/api/reference/videos)、[帮助中心](https://help.vimeo.com/hc/en-us/articles/17480150130833-How-to-access-and-download-video-transcripts-via-API)） | `/videos/{id}/texttracks` 与 `transcript segments`；AI 转录 | `L2` 须视频账号所有者 personal token；AI API 仅 Enterprise，10 req/min/端点，超限 429（[Vimeo 速率限制](https://help.vimeo.com/hc/en-us/related/click?data=BAh7CjobZGVzdGluYXRpb25fYXJ0aWNsZV9pZGwrCJHepZFNCzoYcmVmZXJyZXJfYXJ0aWNsZV9pZGwrCBHQiJRNCzoLbG9jYWxlSSIKZW4tdXMGOgZFVDoIdXJsSSIyL2hjL2VuLXVzL2FydGljbGVzLzEyNDI3NzgzOTU0MDY1LVJhdGUtbGltaXRzBjsIVDoJcmFua2kH--e837f6733a1846bfbcac874963be4e55854a069a)） | 权限与计划门控，第三方视频不可读 | L1 仅自有内容 |
| **Bilibili 字幕三层协议**（社区文档，2026-11-22） | `view`→`player/wbi/v2`→`subtitle_url` JSON 取人工/AI 字幕 | `L3` 96 个榜单视频中 58 条匿名可取 `ai-zh`；匿名通道 `x/v2/dm/view` 无需登录；必须校验 `aid+cid` 归属，否则 fail-closed（[B 站字幕协议](https://github.com/FukangZ/bilibili-subtitles/blob/main/docs/research/bilibili-subtitle-protocol.md)、[YouTube/B 站字幕调研](https://github.com/porridgec/livesub/blob/main/docs/platform-subtitles.md)） | AI 字幕常需 Cookie、`-352` 风控；未签名接口可能串视频 | L1 平台优先 |
| **yt-dlp 字幕命令**（master） | `--list-subs`、`--write-subs`、`--write-auto-subs --sub-langs` | `L2` 支持人工与自动字幕写出、转换为 srt、嵌入媒体（[yt-dlp README](https://github.com/yt-dlp/yt-dlp/blob/master/README.md)） | 自动字幕质量受平台 ASR 约束；直播弹幕会被当字幕，需 `all,-live_chat` | L1 通用字幕获取 |
| **faster-whisper（CTranslate2，v1.1.0 基准）** | 多语种转写、VAD 过滤、词/句时间戳、热词 prompt | `L2` 13 分钟音频 large-v2 fp16：1m03s vs openai/whisper 2m23s；`batch_size=8` 17s；distil-large-v3 在 YT Commons WER 13.527 vs transformers 14.801；PyAV 解码，无需系统 ffmpeg（[SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper)）。`L3` large-v3-turbo-ct2 在 LibriSpeech clean val WER 1.919、RTX 2080Ti 19.2s（[HF 讨论，2024-10](https://huggingface.co/deepdml/faster-whisper-large-v3-turbo-ct2/discussions/3)） | 30s 窗口分块边界误差；turbo 为剪枝 4 层解码器，有轻微质量下降（[模型卡](https://huggingface.co/openai/whisper-large-v3-turbo/blame/main/README.md)） | L2 英文/多语种主干 |
| **WhisperX（INTERSPEECH 2023，arXiv:2303.00747）** | Silero/pyannote VAD + Cut&Merge + wav2vec2 强制对齐词级时间戳、pyannote 说话人分离 | `L2` TED-LIUM WER 10.5→9.7、IER 7.7→6.7、5-gram 重复 221→189，速度 11.8×；AMI 词切分 Prec 78.9→84.1 / Rec 52.1→60.3（200ms collar）（[WhisperX 论文](https://arxiv.org/pdf/2303.00747)）。`L2` 2026 新增上下文批处理改善标点与专名（[WhisperX README](https://github.com/m-bain/whisperX)） | 对齐模型按语种选择；中文需中文音素/CTC 对齐资源，不可直接套英文 wav2vec2 | L3 精确定位 |
| **SenseVoice-Small / Paraformer / FunASR**（[README](https://github.com/FunAudioLLM/SenseVoice/blob/main/README_zh.md)、[CLI 文档](https://funasr.com/en/docs/command-line.html)） | 中文/粤语 ASR、标点 ITN、情感/声学事件、热词、FSMN-VAD+CAM++ 说话人分离 | `L3` 184 个中文长音频（11539s，H100，去标点 CER）：SenseVoice-Small **7.81%** / 169.6×RTFx，Paraformer-Large 10.18%，Fun-ASR-Nano 8.20%，Whisper-large-v3 20.02%，turbo 21.71%（[FunASR 博客，2026-06-16](https://www.funasr.com/en/blog/funasr-vs-whisper-benchmark.html)）。`L2` WenetSpeech 基线 CER：WeNet 8.88/9.70/15.59（[WenetSpeech 仓库，ICASSP 2022](https://github.com/wenet-e2e/wenetspeech)） | 厂商自测集非公开；SenseVoiceSmall 不自带说话人分离；`--timestamps` 不保证词级 | L2 中文主干 |
| **Parakeet / Granite / Deepgram Nova-3** | 英文高精度与词级时间戳、关键词提示、长音频 | `L2` Parakeet TDT 0.6B v2 英文 WER 6.05%、RTFx 3386.02（[NVIDIA 博客](https://developer.nvidia.com/blog/nvidia-speech-ai-models-deliver-industry-leading-accuracy-and-performance/)）；Granite Speech 3.3 8B 支持任意长度音频、建议单输入 ≤1 分钟，4.1-2b-plus 支持说话人归属/时间戳/关键词（[IBM 文档](https://ibm.com/granite/docs/models/speech)、[发布说明](https://www.ibm.com/cn-zh/new/announcements/ibm-granite-3-3-speech-recognition-refined-reasoning-rag-loras)）；Nova-3 100 个热词，2703 文件/81h 九域自测中位 WER 5.26%（batch）/6.84%（streaming）（[Deepgram 变更日志，2025-02-12](https://developers.deepgram.com/changelog/2025/2/12)） | Parakeet/Nova-3 英文为主；云端 API 有隐私与成本 | L2 英文可选专家 |
| **画面抽帧 + OCR + VLM** | 画面内文字、图表、演示文稿、动作与场景语义 | `L2` FFmpeg `select='gt(scene,0.4)'` / `scdet` 做场景切分（[FFmpeg 邮件列表](https://ffmpeg.org/pipermail/ffmpeg-user/2012-November/011073.html)、[vf_scdet.c](https://ffmpeg.org/doxygen/8.1/vf__scdet_8c_source.html)）；PP-OCRv5 server det 平均 0.827、rec 加权平均 0.8401（[PP-OCRv5 文档](http://www.paddleocr.ai/v3.0.0/version3.x/algorithm/PP-OCRv5/PP-OCRv5.html)）；Tesseract 5.5.6 LSTM 干净英文 CER 0.07%、退化 3.13%（[Tesseract 文档，2026-12-22](https://tesseractocr.org/zh/doc)）；Qwen2.5-VL 支持 1 小时视频与秒级事件定位，DocVQA 96.4、OCRBench 885（[Qwen 博客，2025-01-28](https://qwenlm.github.io/zh/blog/qwen2.5-vl/)） | 均匀抽帧漏短字幕/闪现图表；OCR 基准非视频帧；VLM 有幻觉和帧预算（技术报告评测上限 768 帧、24576 视频 token，[报告笔记](https://github.com/Timing04/Awesome-LLM-Tech-Reports-Notes/raw/refs/heads/main/models/qwen/qwen2_5_vl.md)） | L4 视觉层 |

## 二、分层组合流水线（含降级与门禁）

1. **L0 元数据与媒体获取**：`yt-dlp --write-info-json --write-chapters --write-thumbnail --write-subs --write-auto-subs --sub-langs all,-live_chat -f "bv*+ba/b" --merge-output-format mkv`；失败降级为仅音频 `m4a/bestaudio/best` 或仅字幕。**门禁**：JSON 含时长、音轨/视频流、时长与容器一致（ffprobe 校验）。
2. **L1 平台字幕优先**：自有 YouTube/Vimeo 走官方 API；第三方 YouTube/B 站/TikTok 走 yt-dlp 或 B 站匿名通道。每轨标注 `human/auto/translated` 与归属校验；**只接受原声语言轨道**，翻译轨另存。**门禁**：覆盖率 ≥95% 音频时长、时间轴单调、无跨视频归属可疑；否则降级 L2。
3. **L2 ASR 主干（按语种路由）**：中文 → SenseVoice-Small / Paraformer（FunASR，FSMN-VAD 分段、`use_itn=true`）；英文 → faster-whisper `large-v3-turbo` 或 Parakeet/Granite（长稿用 Granite 减少人为切窗）；多语种 → faster-whisper `large-v3`。统一 `vad_filter=True`、`condition_on_previous_text=False`、保留 temperature fallback、`no_speech_threshold`/`logprob_threshold` 双阈值剔除静音幻觉（[幻觉机制：Careless Whisper，arXiv:2402.08021，2024](https://www.arxiv.org/abs/2402.08021) 报告约 1% 转写含整句幻觉；[WhisperX](https://arxiv.org/pdf/2303.00747) 证明 VAD-Cut&Merge 降低 IER 与重复）。**门禁**：去标点 CER 抽检、重复 5-gram 率、非静音段漏转率。
4. **L3 强制对齐与说话人**：WhisperX 式 `VAD+音素强制对齐` 产出词级时间戳；中文选中文 CTC 对齐模型；说话人用 pyannote `community-1`（AISHELL-4 DER 11.7、AMI-IHM 17.0、DIHARD3 20.2，[pyannote README，2025-09 基准](https://github.com/hbredin/pyannote-audio)）。**降级**：对齐模型不可用时退回句级时间戳并标记 `timestamp_quality=segment`。
5. **L4 视觉全量**：场景切分（ffmpeg `scdet` / PySceneDetect `detect-content` 默认阈值 30，[PySceneDetect 用法](https://github.com/Breakthrough/PySceneDetect/blob/fd455a0d908db4b4fe6abdf10c003eb0706a412d/docs/examples/usage.md)）＋均匀抽帧兜底（建议 1 帧/2–5s，`L4` 推测）；每帧 PP-OCRv5/Tesseract 抽文字并与 ASR 文本融合（画面文字可纠正专名，属 `L4`）；关键帧/幻灯片帧交给 VLM 描述图表与动作，保留帧时间戳引用。**门禁**：缺帧率、OCR 置信度、VLM 描述须附帧 ID 才可入论证台账。
6. **L5 融合与冲突裁决**：同一时间窗内，人工 CC ＞ 原声自动 CC ＞ 本地 ASR；OCR 命中专名写入 ASR 热词二次解码；所有来源带 `source_kind` 与段落/时间戳锚点。

## 三、九平台能力矩阵（L2/L3 与推测分开）

| 平台 | 官方可用能力 | 推荐路径 |
|---|---|---|
| YouTube | `captions.list/download` 仅自有（L2）；quota 10000/日（L2） | yt-dlp + L2 ASR 兜底 |
| Bilibili | 无公开任意视频字幕 API；三步协议+登录门控（L3） | `dm-view` 匿名轨＋`aid+cid` 校验＋本地 ASR |
| Vimeo | texttracks/transcripts 仅账号所有者 token，AI 仅 Enterprise（L2） | 自有走官方；他人走 yt-dlp/本地 ASR |
| TikTok | Research API `voice_to_text` 仅限学术/非营利；Display API 无字幕字段（L3，[调研](https://truescrape.com/blog/how-to-get-a-tiktok-transcript)） | yt-dlp 字幕＋本地 ASR |
| X / Douyin / Facebook | 未检得面向任意第三方视频的官方逐字稿 API（`L4`：以平台当前文档为准，需实测复核） | 媒体获取＋本地 ASR |
| WeChat 文章 | 官方 `get_material` 仅取本公众号素材 `news_item` 正文与视频 `down_url`（[微信文档](https://developers.weixin.qq.com/doc/subscription/api/material/permanent/api_getmaterial.html)，L2） | 图文 DOM/正文优先，内嵌视频抽音轨 ASR |

## 四、可量化验收指标（建议基线，标 `L4` 者为工程目标而非文献值）

- **中文 CER**：长音频去标点 ≤10%（对齐 FunASR 自测 7.81% 与 WenetSpeech WeNet 8.88% 量级，L3/L2）；英文 WER ≤8%（对照 Nova-3 5.26% 与 Parakeet 6.05%，L3/L2）；每批人工抽 5% 时长双盲校对。
- **覆盖率**：音轨语音覆盖率 ≥99%（VAD 语音段被转写比例）；画面覆盖率 ≥98%（按场景切分+均匀帧并集计算）；字幕轨命中率与轨道归属校验通过率 100%。
- **时间戳误差**：词级 200ms collar 下 Prec/Rec 逼近 WhisperX AMI 84.1/60.3（L2 论文值，实际语料另测）；可接受目标 200ms collar F1 ≥0.75（L4）。
- **幻觉/稳定性**：5-gram 重复率 ≤WhisperX 论文量级（TED-LIUM 189/11 场，L2）；静音段误转写率 0；单文件中断可恢复、重跑词级一致率 ≥99%（L4）。
- **缺帧率**：按目标抽样网格统计 `<1%`；关键帧（含文字/图表）漏检率人工抽检 `<5%`（L4）。

**架构结论**：改进 ASR 前，应先建"平台字幕优先＋可核验媒体获取＋语种路由 ASR＋VAD/强制对齐＋场景/OCR/VLM 融合"的分层台账；单纯换 ASR 模型无法补上画面文字、图表与平台权限缺口。所有精度数字须在自有 9 平台样本集上重测后再定为 SLA。
