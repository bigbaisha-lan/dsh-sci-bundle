# 探针 S4-A：视频字幕/元数据/抽帧与旧引擎复现（只读实测）

- 日期：2026-12-15（Asia/Shanghai）
- 执行：s4-video（子代理）；工作目录 `C:\Users\Administrator\Desktop\插件开发`
- 目的：
  1. 实测本机 **yt-dlp / ffmpeg / imageio-ffmpeg / Python** 对 YouTube、B 站当前可达性与能力边界；
  2. 对 **2 个真实视频**（B 站 VALSE 无字幕报告；YouTube Whisper 论文讲解 11 章）做元数据/字幕/抽帧探测；
  3. 复跑旧引擎 `packages/adapters/engine/video_probe.py`，核实旧坑清单中的"抽帧/无字幕/帧选择"问题是否仍有新坑；
  4. 记录环境事实（无 ffmpeg on PATH、无 Whisper、无 OCR、Node fetch 不走代理、Python 走代理）。
- 纪律：所有临时脚本、字幕、视频、帧都放在 `%TEMP%\rd-s4-probe\`，**未写入仓库**；探测结束后已删除该目录（含 105 MB 的 ffmpeg 副本与 40 MB 视频）。未读取/输出任何 key、Cookie。遇 YouTube bot 检查/429 即停该路径，**未绕过**。

---

## 0. 环境事实（2026-12-15 实查）

| 项 | 实测结果 | 命令/来源 |
|---|---|---|
| Python | 3.14.3（`C:\Python314\python.exe`） | `python --version` |
| yt-dlp | `2026.10.26`（Python 模块可导入；`python -m yt_dlp --version`） | `python -m yt_dlp --version` |
| Pillow / numpy / PyMuPDF | `Pillow 12.1.1`、`numpy 2.3.5`、`PyMuPDF 1.24.11` | import |
| whisper / faster_whisper / torch | 均 **无**（`False/False/False`） | `importlib.util.find_spec` |
| 系统 ffmpeg / ffprobe | `Get-Command ffmpeg` 与 `shutil.which('ffmpeg')` 均 **None**；`ffprobe` 也无 | PowerShell / Python |
| `imageio_ffmpeg` | **有**，带回退二进制 `C:\Python314\Lib\site-packages\imageio_ffmpeg\binaries\ffmpeg-win-x86_64-v9.0.2.exe`（105,423,872 B；`ffmpeg version 9.0.2-essentials_build-www.gyan.dev`） | `imageio_ffmpeg.get_ffmpeg_exe()` |
| OCR | `tesseract` 无；`pytesseract`/`easyocr`/`rapidocr` 均无 | `shutil.which` / import |
| 系统代理 | 13:25 时 `ProxyEnable=0`（Clash 未起，7897 无监听）；13:32 lead 通知恢复后 7897 在听、`ProxyEnable=1`、`ProxyServer=127.0.0.1:7897` | 注册表 / `Get-NetTCPConnection` |
| 代理行为 | 恢复后：`python urllib` 读到 `{'http': 'http://127.0.0.1:7897', 'https': ..., 'ftp': ...}` 且 oembed 200；**Node 24 内置 `fetch` 不走代理** → oembed `ECONNRESET`（复证旧坑 28） | Python `getproxies()` / `node -e fetch(...)` |
| 学术 API 直连 | OpenAlex 429（共享额度）、Crossref 200、arXiv export 200、Semantic Scholar 429、GitHub API 403（匿名限流） | `Invoke-WebRequest` 测试 |

> 失败窗口记录（不算结论）：13:18–13:31 之间搜索/抓取工具报 ECONNREFUSED，与代理未启动一致；恢复后重试成功。

---

## 1. YouTube 探针（Whisper 论文讲解，`Kh058oMt-08`）

### 1.1 元数据（yt-dlp 模块，`skip_download=True`）

| 字段 | 值 |
|---|---|
| title | `Whisper Paper Explained: Robust Speech Recognition via Large-Scale Weak Supervision` |
| channel | Aladdin Persson |
| duration | 1996 s（33:16） |
| upload_date | 20221216 |
| view_count | 14572（抓取时） |
| extractor | Youtube |
| chapters（11） | 0 Introduction / 87 Abstract / 150 Introduction / 482 Dataset collection and processing / 629 Model approach / 925 Figure of model / 1225 Experiments and Evaluation / 1577 Long form transcription, messy / 1716 Model and Dataset scaling / 1885 Long form transcription (cont), messy / 1952 Ending |
| manual subtitles | 无（`subtitles: {}`） |
| automatic captions | 有，`en` 等 177 种语言 |

### 1.2 字幕获取：哪条路能通、哪条被限

| 路径 | 结果 |
|---|---|
| yt-dlp 默认 client + 系统代理，`extract_info`（第一次，13:35 前后） | **成功**：元数据齐全，`automatic_captions.en` 有格式列表（vtt/json3/srv3/…） |
| 同一直连/代理，稍后再跑 | 出现 `Sign in to confirm you're not a bot`（bot 检查）。停止，不重试绕过 |
| client=`tv` / `web_safari` / `ios` / `android` 等 | 失败（bot 检查 / `The page needs to be reloaded` / 格式不可用） |
| client=`tv_embedded` + 系统代理 | **成功**拿到元数据与 `automatic_captions`（含 147 个 `en` 格式条目） |
| 字幕文件下载（`timedtext` 直取 vtt） | 多次 **HTTP 429 Too Many Requests**；间隔后一次成功（见下） |
| 加 `js_runtimes={"node": {"path": "C:\\Program Files\\nodejs\\node.exe"}}` 后走 `tv_embedded` / `default` | `extract_info` 成功（`auto_en=147`，formats=187）；但 `--write-subs` 仍遇 429 |
| `yt-dlp --write-subs --write-auto-subs --sub-langs en --skip-download`（`tv_embedded`） | 日志：`[info] Downloading subtitles: en` → `ERROR: Unable to download video subtitles for 'en': HTTP Error 429`；另一次默认 client 提示 `No supported JavaScript runtime could be found. Only deno is enabled by default` → **显式传 node 的 `js_runtimes`** 后 `extract_info` 成功（上一条） |
| `youtube.com/oembed`（Python 直连/代理） | 200；Node fetch `ECONNRESET` |

**结论（L2 实测）**：YouTube 当前对这台出口 IP 有 bot 校验与 429 限流，**字幕/元数据不是稳定可复现的默认路径**；`tv_embedded` client 只是偶发可用的绕行，不能写进 v2 的"必须成功"假设。v2 应把"平台字幕拿不到"当作**一等状态**，并显示"平台限流/需登录"而不是"该视频无字幕"。

### 1.3 抓到的字幕（缓存于 temp，已清理；未入库）

- 文件：`subs\Kh058oMt-08.en.vtt`，274,375 bytes；WebVTT 自动字幕（机器生成，含 `align:start position:0%` 与逐词时间标签）。
- 解析结果：**1758 条 cue**，覆盖 `0.20 s → 1991.01 s`（与 1996 s 时长吻合）；连续重复行需按"与前一条文本相同"去重（未去重前大量滚动重复）。
- 章节对齐抽样（证明确实可按章节 + 时间戳引用；文字为自动字幕原样，含 `um/uh` 等口误）：

| 章节 | 时间 | 字幕原文（样例，原样保留） |
|---|---|---|
| Introduction | 0–87 s | `[3.89] So they take the um the the audio and they convert it to this log` |
| Abstract | 87–150 s | `[87.29] supervision. All right. So they trained simply to` / `[95.80] we then we scale to 680,000` |
| Dataset collection | 482–629 s | `[482.58] basically how did they collect that large but dataset. They developed many heuristics to detect and remove machine` |
| Model approach | 629–925 s | `[609.00] So they break the audio files into 30 second segments`（注意：该句时间落在 Model approach 章内） |
| Long form transcription | 1577–1716 s | `[1579.21] Uh they also say here that long-form transcription is very difficult because of this 30-second audio chunk.`；`[1607.01] Uh we observe that it is crucial to have beam search and temperature scheduling` |
| Long form transcription (cont) | 1885–1952 s | `[1890.01] All I want to say here is that the it's like really hacky.`；`[1905.51] different rules for when to apply and predict no speech` |

- 质量观察（L1）：ASR 自动字幕里出现 `Um/Uh`、重复词（`the the`、`they're using they're using`）、以及疑似误识别（例如 Chapter-Llama 讲解处出现无意义词 `Wedhin`，未核音频，**不采用**）。→ v2 论点卡若引用自动字幕，必须标 `automatic: true` 与"机器字幕、未人工校对"，并且**不能把字幕原词当技术术语的拼写依据**。

---

## 2. Chapter-Llama 作者讲解视频（`qRkMtFUfT20`，241 s）

- 元数据（`tv_embedded` + 代理）：title `Chapter-Llama: Efficient Chaptering in Hour-Long Videos with LLMs`；channel `Lucas Ventura`；duration 241 s；chapters（9）：0 Introduction / 8 Goal / 16 Method / 48 Results / 69 Example 1 / 89 Example 2 / 137 Example 3 / 182 Example 4 / 195 Example 5；manual 无；auto en 有。
- 自动字幕 `vtt` 仅 **8,726 bytes**，`55` 个时间行，覆盖 **0.64 → 73.04 s**；`dedup` 后 52 条 / 26 个不同文本片段 / **约 159 个英文词**。
- 方法段（`20.40–47.20 s`）字幕原文（用于验证"作者怎么讲方法"，自动字幕，未能核音频）：
  > `[20.40] In the first stage, we first extract speech transcript from the video using ASR and then train an LLM with these transcripts to predict an initial sequence of chapters. We [unclear: "Wedhin"] used the chapter boundaries to sample video frames on which we apply image captioning to convert them in text form. In the second stage, we input both the speech transcripts and the captions into another LLM training for predicting the chapter timings and titles.`
- **限制**：vtt 在 73.04 s 截断，而视频 241 s；69 s 起是 Example 1–5 章节。是"后段无语音"还是"字幕被截断"**未验证**（未下载音频，重试时被 bot 校验拦截）。→ 不推断后段内容；只采用 0–73 s 的口述证据。
- 复抓到同一 URL 的 json3 时遇 429 / bot 检查，未能比对不同格式覆盖范围。→ 记为**未验证**：v2 应检查字幕时间覆盖 `max(cue.tEnd) / duration`，低于阈值（如 60%）时标记 `captionCoverage: partial`，不能把 73 s 字幕当作完整 241 s 的转录。

---

## 3. B 站探针：VALSE 报告（`BV1Wth9zQERd`，无字幕，真实抽帧）

### 3.1 元数据（匿名公开 API + yt-dlp）

| 字段 | 值 |
|---|---|
| title | `20250827【基于多模态大模型的高效视频理解】赵波：基于MLLM的长视频理解与评测` |
| owner | `VALSE_Webinar`；简介注明报告人赵波（上海交通大学人工智能学院）；报告时间 2025-08-27 |
| duration | 2008.32 s（33:28）；`pages=1`；`cid=32022793918`；`uploadDate=20250829` |
| view_count | 3697（抓取时） |
| 字幕 | `player/v2` 匿名返回 `subtitle.subtitles: []`（**无可用字幕**）；yt-dlp `subtitles: {}`、`automatic_captions: {}` |
| yt-dlp formats | 11 个：30232/30216/30280 m4a（aac）；30016/30011 mp4 360p；30032/33 480p；30064/66 720p；30080/77 1080p |
| 合集/章节 | 无 `chapters`；单 P |

### 3.2 字幕可用性横向核查（匿名 API，同一时段）

以下 10 条 B 站视频 `player/v2` 全部 `subtitles: []`（包括 VALSE 多期、Whisper 部署教程、B 站 AI 字幕相关）：

`BV1Wth9zQERd`、`BV1rAd6YbEoq`、`BV1U6C9zoEMx`、`BV1NiYSzmE5F`、`BV1yth9zQEga`、`BV1fL4y157yA`、`BV1nv4reVEj2`、`BV1qN6tYyEgr`、`BV1o51zzNEjb`、`BV13j411x7S9`。

→ 与社区项目 README（S4-18）一致：**B 站字幕接口需登录态/可能走 Protobuf 新接口**；匿名公开接口不能当作"B 站有字幕"的来源。我们不做读取登录 Cookie 的事。

### 3.3 下载与抽帧实测

1. **首次直接跑旧引擎**（`RD_FFMPEG` 指向 imageio 的 ffmpeg，临时 workdir）：
   - 用时 21.4 s；`ok: true`；`meta.duration 2008.32`、`uploader VALSE_Webinar`；
   - `transcript.available=false`，`note: 该视频没有可用字幕`；
   - `degradation: frames-only`；
   - **frames 只有 1 帧**：`t=1996.53s`，`reason: 场景切换`，40,745 bytes（即片尾附近）；`audio` 抽出了 18,709,357 bytes 的 `audio.m4a`（无 ASR，仅文件）。
2. **定位原因**（见 §4）：旧引擎 `detect_scene_changes` 用 `run()` 捕获 ffmpeg stderr 后只保留 `[-2000:]`，33 分钟视频的场景分数在 stderr 被截断，只留下末尾两条 `pts_time`（1996.533、1998.6），8s 去重后仅 1 个候选。
3. **直接跑 ffmpeg 场景检测**（临时 ffmpeg 9.0.2，`select='gt(scene,T)',showinfo`）：

| 阈值 T | 原始命中 | 8 s 去重后 | 说明 |
|---|---|---|---|
| 0.10 | 45 | 35 | 含较多切页；演示/幻灯片切换均能抓到 |
| 0.15 | 34 | 27 | 较平衡 |
| 0.20 | 20 | 17 | 偏少但覆盖主要切页 |
| 0.30（旧引擎默认） | 7 | 4（14.367, 64.767, 122.133, 1996） | 长报告里几乎只剩片头片尾，**太稀疏** |

4. **手动补帧**（`ffmpeg -ss T -i video -frames:v 1 -q:v 3`，360p 源）并跑旧引擎 `frame_is_informative()`：

| t (s) | 字节 | 灰度 mean | 灰度 std | 旧质量门禁判定 |
|---|---|---|---|---|
| 0.0 | 43,496 | 125.8 | 107.0 | 通过 |
| 3.0 | 43,496 | 125.8 | 107.0 | 通过（与 0.0 同帧：片头静帧） |
| 14.37 | 43,647 | 139.6 | 104.1 | 通过 |
| 20.0 | 44,086 | 139.6 | 104.1 | 通过 |
| 51.43 | 57,649 | 141.8 | 104.9 | 通过 |
| 64.77 | 26,824 | 22.1 | 40.9 | 通过（**画面主体是黑屏/转场**，见下） |
| 122.13 | 42,009 | 160.6 | 105.7 | 通过（标题页） |
| 600.0 | 58,673 | 156.2 | 101.8 | 通过（MLVU 结果表） |
| 1200.0 | 42,911 | 143.9 | 103.5 | 通过（Video-XL 效率图） |
| 1264.0 | 56,775 | 137.2 | 104.8 | 通过（Video-XL 效果对比图） |

**目视核对（用图像阅读器看帧，L1 自身观察）**：
- `0.0 / 3.0`：VALSE 片头静态标题页（同一帧）→ 答案"开头一帧不是论据"。
- `14.37`：主持人/嘉宾介绍页（三张头像 + 姓名）。
- `64.77`：**画面中间大块黑屏**（只有外框/主持头像），但整帧 std=40.9 通过门禁。→ **只靠整帧 std 门禁会把"幻灯片切换时的黑屏/空页"当成有信息量的画面**；需要更细的判定（如中央区域 std、或"画面中可读文字/图表区域"检测，OCR 或 VLM）。
- `122.13`：报告标题页（赵波 / 上海交通大学 / 基于MLLM的视频语义理解与时空感知）。
- `600.0`：MLVU 评测结果表（可直接看到 Video-XL-7B 等行、数字）。
- `1200.0`：Video-XL 效率对比折线图（Memory Usage (GB) vs Frames；TFLOPs vs Frames）。
- `1264.0`：Video-XL 效果可视化（三段胶片式视频帧 + 问答：`What color is the car?` → `Black` 等）。

> 这些真帧（其中 6 张用图像阅读器目视核对）说明：**"能当论据"的帧 = 有可读的表格/图/对比/标题/演示内容，能对应一句具体论断**；封面/头像页/黑屏页不能。整帧 std 门禁能挡住纯黑（0 标准差）但挡不住"幻灯片中间黑块"。

### 3.4 `download_sections` 未生效（新坑）

- 用 `yt_dlp` Python 模块 `download_sections=[{"start_time":560,"end_time":680}]` 想只下 2 分钟，结果 `BV1Wth9zQERd.mp4` 仍为 **40,657,098 bytes**，`ffmpeg -i` 显示 `Duration: 00:33:28.32`——**yt-dlp 对 B 站直链没按 section 裁剪**（原因未查清；只记录行为：参数传了、未生效）。
- 后果：为了抽帧下载了 40.7 MB 视频 + 18.7 MB 音频，占系统 temp 磁盘（探测完成后已删）。→ v2 若要做"只取 2 分钟"，不能用 `download_sections` 赌平台支持；要么下载低清全片后 ffmpeg 本地裁剪，要么找平台分段接口（未验证）。
- 另：旧引擎抽帧需要 `bv*[height<=360]+ba` 合并流并调用 ffmpeg；若用户机器**没有 ffmpeg 且没有 imageio-ffmpeg**，应直接降级为"仅字幕/元数据"，并告知 `pip install imageio-ffmpeg` 可补（旧 README 已有这条路）。

---

## 4. 旧引擎复现出的 3 个真实缺陷（用于 v2 设计）

| # | 缺陷 | 证据 | v2 含义 |
|---|---|---|---|
| 1 | **场景检测信号被截断**：`video_probe.py::run()` 返回 `stderr[-2000:]`，`detect_scene_changes` 再从该字符串正则取 `pts_time`；长视频（2008 s）只剩末尾 2 条 | 直接调用 `detect_scene_changes` 只返回 `[{'t': 1996.533}]`；`run()` 的 stderr 长度 = 2000，可见 stamps 仅 `1996.533, 1998.6`；手算 0.3 阈值 8s 去重应有 4 个候选 | 不要把"信号流"与"人类日志窗口"混用；ffmpeg 的 `metadata=print` 写文件或 `-f null -` 的 stderr 全量读入单独通道；同时把 `threshold` 从 0.3 降到 0.1–0.2 并按平台/内容类型自适应 |
| 2 | **整帧 std 门禁不足以识别"空画面"**：`64.77 s` 一帧 std 40.9 通过，但中央是黑屏幻灯片 | 帧图目视（见 §3.3）；std 只在整帧算 | 加"中心区域 std / 边缘黑占比 / 可读文本-图表检测（OCR/VLM）"二级门禁；被判 `skipped` 的候选要写明原因并**后移重试**（旧逻辑已有，但阈值要修） |
| 3 | **字幕覆盖不完整没有标记**：Chapter-Llama 讲解字幕只到 73 s / 241 s | `max(tEnd)=73.04` vs 元数据 `duration=241`；json3 复抓 429 未比对 | 解析完立刻算 `coverage = maxT / duration`；< 0.6 标 `partialCaption` 并把"无转写段落"交给 ASR/标注；不要拿部分字幕当整片结论 |

（旧坑 23/24/25 仍成立：yt-dlp 进度条污染 stdout → 结果写 `--out` 文件；有字幕也要抽帧；t=0 可能纯黑 → 后移重试。本次在 B 站片头 t=0 抽到的是静态标题页不是纯黑，但 3.0 s 与 0.0 s 同一帧，说明"首帧=固定静帧"同样不能当论据。）

---

## 5. 本机能力边界（对 v2 降级设计的直接约束）

| 能力 | 本机现状 | v2 处理 |
|---|---|---|
| 平台字幕（YouTube） | 需要过 bot 检查/可能 429，`tv_embedded` 偶发可用；**不是可靠默认** | 先尝试；失败标 `platformBlocked`（区别于 `noCaptions`） |
| 平台字幕（B 站） | 匿名接口 10/10 空；需登录态（用户自己的浏览器） | 匿名拿不到就说明；登录会话是用户开关，不读 Cookie 文件 |
| 有字幕时抽帧 | ffmpeg 不在 PATH，但 `imageio_ffmpeg` 有 9.0.2 二进制 | `find_ffmpeg` 保留 imageio-ffmpeg 兜底；缺则降级为"仅字幕/元数据" |
| 无字幕转写 | 无 whisper/faster-whisper/torch；宿主 `speechToText` 存在但**未查 provider 列表**；`Transcript` 契约**无时间戳字段** | 不内置模型；`speechToText` 是首选候选，但需要"按段送音频"或宿主未来给时间戳才能对齐时间；BM168M/其他 HTTP 端点仅留接口；缺则 `transcript.available=false` 并明说 |
| OCR | 无 tesseract/easyocr/rapidocr | 帧内容判断先用"帧图给多模态模型看"（宿主/用户模型），OCR 作为可选后端；本机没有就不假装有 |
| 视觉理解 | 本次对 11 张帧算了像素指标，其中 6 张用图像阅读器目视核对 | v2 把"看帧"作为可选的 VLM 调用，产出每帧"它证明了什么"一句；无 VLM 时只提供帧+时间戳，让上层模型看图判断 |

---

## 6. 清理记录

- `%TEMP%\rd-s4-probe\` 下曾生成：探测脚本（~60 个 .py/.mjs）、页面快照、字幕（`Kh058oMt-08.en.vtt` 274 KB、`qRkMtFUfT20.en.vtt` 8.9 KB）、`video_probe` 结果 JSON、抽帧 jpg（~15 张）、`vid\BV1Wth9zQERd.mp4`（40.7 MB）、`old-engine-work-bili\audio.m4a`（18.7 MB）、`bin\ffmpeg.exe`（105 MB 副本）。
- 探测结束后整目录删除；仓库新增仅 `research/notes/s4-sources.md`、`research/notes/s4-video-media.md`、`research/probes/s4-video-probe.md`。
