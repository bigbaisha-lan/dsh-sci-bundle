# S4 调研：视频学习与媒体理解（功能三 · 视频→论点卡）

> 调研人：s4-video（子代理）
> 日期：2026-12-15（Asia/Shanghai）
> 工作目录：`C:\Users\Administrator\Desktop\插件开发`（Windows；Node v24.14.0；Python 3.14.3；yt-dlp 2026.10.26；无系统 ffmpeg；无 whisper/faster-whisper/torch；无 OCR；DSH 0.3.0-rc.2）
> 来源编号 `S4-xx` 对应 [s4-sources.md](./s4-sources.md)。实测探针见 [s4-video-probe.md](../probes/s4-video-probe.md)。
> 证据等级沿用 `docs/VERIFICATION.md`：**L1** = 本代理自测/自身观察；**L2** = 官方文档/真实源码/真实 API/真实文件；**L3** = 独立标注/外部真值。每条结论后标级别与来源类型（官方/源码/实测/二手）。

---

## 0. 一句话结论

视频这一层对 v2 的价值不在"多模态大模型看视频"，而在三件**可审计的小事**：**① 把"有没有可用转录"做成可见状态**（平台字幕 → 宿主/外部 ASR → 明确无转录，三条路各自可能被平台限流/需登录/缺依赖）；**② 按"信息单元"（章节/语义转折/场景切换）切段而不是等间隔切**；**③ 每段配"能证明一句具体判断"的画面，并允许 `skipped`**——本机实测旧引擎的 3 个真实缺陷（场景检测信号被日志窗口截断、整帧 std 门禁放行黑屏幻灯片、字幕只覆盖约 30%（73.04 s / 241 s）却会被当完整转录）都出在这三件事的**状态与门禁**上，而不在模型能力。ASR 不内置模型；首选复用宿主 `speechToText`，但**它的契约没有时间戳**，这是 v2 需要和宿主对齐或自己切段送音频的硬点。

---

## 1. 文献与项目：这个领域哪些结论可迁移、哪些依赖 GPU 不可照搬

### 1.1 章节化 / 分段（chaptering / segmentation）

| 工作 | 核心做法（摘要/README 原文要点） | 对插件的含义 | 证据 |
|---|---|---|---|
| **Chapter-Llama**（CVPR 2025） | 用 LLM 上下文窗口，输入 **(i) 语音转写 + (ii) 帧描述 caption（各带时间戳）**，训练 LLM 直接输出**章节边界时间戳 + 自由标题**；因"逐帧 caption 太贵"，用 **speech-guided frame selection** 只给边界处抽帧；声称一小时视频单次前向；VidChapters-7M F1 **45.3 vs 26.7** | 与我们"字幕为主 + 关键帧为证 + 时间戳定位"同构。但**它是训练过的 LLM + 图像 captioner**，不是给插件直接调的；我们借的是**流程**：先语音定边界，再在边界取帧当证据；不训练 | 论文 abs 页（官方，2025-03-31，`L2`）；README（源码）；作者讲解视频自动字幕 20.40–47.20 s（二手） |
| **VidChapters-7M** | 817K 用户标章节视频 / 7M 章节，零人工，抓平台用户章节；三个任务：chapter generation / 给定边界写标题 / 给定标题定位 | 用户自己标的章节是"天然边界信号"；v2 的"平台章节优先"含金量由此支持 | 论文 abs 页（官方，2023-09-25，`L2`） |
| **TreeSeg** | 用 off-the-shelf embedding + divisive clustering，在**有 ASR 噪声**的转写稿上生成层级主题分割；ICSI/AMI 上超基线 | 若以后要纯本地、不调 LLM 的分段：嵌入+聚类是可行备选；当前不做 | 论文 abs 页（官方，2024-06，`L2`） |
| **VideoRAG** | 超长视频（160+ 视频、134+ 小时）RAG：图驱动文本知识索引 + 多模态上下文编码，双通道 | 面向"跨视频问答/检索"的架构；对"单视频产论点卡"过重；但"长视频拆成可检索单元"的目标一致 | 论文 abs 页（官方，2025-02，`L2`）；仓库（源码） |
| **Video-MME** | 900 视频 / 254 小时 / 11 s–1 h 基准；强调**帧、字幕、音频三种模态**都重要 | 印证"只看帧或只看字幕都不够"；没有单独模态能包打天下 | 论文 abs 页（官方，2024-05，`L2`） |
| **CoS / AKS / Nar-KFC / AdaRD-Key / FOCUS**（2025） | 一组长视频关键帧选择论文：共同前提是 **MLLM 看全部帧的 token 超限**；分别用 shot 对齐、相关性+多样性、查询驱动、多臂老虎机/置信上界等选帧；AdaRD-Key 摘要指出"固定间隔排斥窗会漏掉近处细粒度提示" | 它们的"关键帧"服务于**回答查询**（relevance）；我们的"论据帧"服务于**证明一段话**（evidentiality）。共同教训：**等间隔采样会漏关键细节；固定最小间距会误杀相邻转折**；"查询相关"不等于"有信息量" | 各自 abs 页（官方，`L2`，未读全文） |

**可迁移的结论**：
1. 章节化最成熟、最省的路径是 **转写稿（带时间戳）+ 已有章节/语义边界**，而不是直接"理解视频"（Chapter-Llama、TreeSeg、VidChapters-7M 三线一致，`L2`）。
2. 帧的角色由"边界点抽帧"（Chapter-Llama）升级为"**论据帧**"（本插件特有约束）——文献里没有现成"画面证明一句论断"的自动判定，需要自己写规则/让 VLM 产出"这帧证明了什么"。→ §4。

### 1.2 说话人/媒体之外的相关发现

- **Whisper 长音频可靠性**（论文 §4.5，正文，`L2`）：30 s 窗口滑动转录；**束搜索 5 束 + 温度回退 0→1.0**（当平均 log prob < −1 或生成文本 gzip 压缩率 > 2.4 时升温度）；`no-speech` 阈值 0.6 要配合平均 log prob 阈值；还提到失败模式：**重复循环、漏首尾词、完全幻觉（输出与音频无关的文本）**。→ 我们的"无字幕→ASR"输出不能当完全可信文本；要带"机器转写、未人工校对"标注，并对异常重复/过短/无语音段做门禁。
- **Whisper 的幻觉会被非语音音频诱发**（`[S4-20]`，仅摘要，`L2`）→ 视频里的 BGM/掌声/静音段是风险区；做 VAD 或至少允许跳过无语音段。
- **SenseVoice（FunAudioLLM）**：SenseVoiceSmall 是**非自回归**端到端，5 种语言 ASR + 语言 ID + 情感 + 音频事件（BGM/掌声/笑声/哭等）；README 说权重"分布在模型页、附带许可"，且**说话人分离是 FunASR 的独立流水线，不是该 checkpoint 的输出**（`L2`，README 原文）。→ 国内中文视频优先"中文 ASR 端点"（SenseVoice/Qwen3-ASR 一类）在语言适配上合理；情感/音频事件标签可当**credibilityFlags 的原料**（比如检测到笑声/掌声）；但不要声称能分离说话人。
- **内置社区经验（二手，仅参考）**：`bilibili-ai-subtitle` 与 `bili-note` 都反映：**B 站 AI 字幕需要登录态**（新接口返回 Protobuf、需 SESSDATA），且"AI 字幕不冒充人工校对逐字稿"；`ai-subtitle-extractor` 的原则"无视频下载、无 ASR、人轨优先自动轨兜底、真没有字幕再说 ASR"。我们不采用"读浏览器 SESSDATA"的做法（与旧 CDP 隐私红线不兼容），只采纳"无字幕就明说"。

---

## 2. 问题一：无字幕视频的最优转录方案

### 2.1 候选对比（按"本机现成 / 依赖 / 质量 / 时间戳 / 隐私"）

| 方案 | 现状（2026-12-15 实测/文档） | 优点 | 硬伤 | 结论 |
|---|---|---|---|---|
| **A. 宿主 `speechToText`（SenseVoice 或宿主其它 provider）** | 活系统契约存在：`ctx.speechToText`（可选注入）、`SpeechInput {audio: Uint8Array, language}`、`transcribe(spec, signal) → Transcript {text, audioSeconds, inferenceSeconds}`；provider `location: 'host-local' \| 'cloud'`；`speechController.transcribe` 还要 base64 WAV + `maxAudioBytes`/`maxDurationSeconds`（`cordis_inspect` 实查，L2）。**未查询 provider 列表**（未验证是否有 SenseVoice 已启用、限制多少） | 用户已装、零额外依赖、统一"环境缺失则明说"；本地 SenseVoice 中文强 | **`Transcript` 没有时间戳/分段** → 直接拿整段文本无法落到 `timestamp` 定位符；`SpeechInput` 是一次一个 `audio` 字节数组，长视频要自己切段（每个短段分别调用才能保留段级时间） | **首选可行路径，但要按段送**（或与宿主对齐加时间戳字段——本次任务不核对宿主 API 改动，作为 v2 待办）。v2 必须用**短段（如 30–60 s WAV）**调用，才能把结果对齐回时间轴；若宿主单个 provider 只支持整段/上限小，则明示"宿主端点不支持长视频" |
| **B. 用户 HTTP 推理端点（BM168M 盒子 / 任意 `/transcribe`）** | 仅存在旧文档设计与准备清单（`docs/guides/BM168M-配置准备指南.md`），**设备未配置、未实测**；通用做法 `base_url + model`（旧坑 27） | 不绑硬件；LAN 内转写、隐私可控；可用于离线/无宿主场景 | 硬件算力有限（文档自述可能只跑得动小 ASR）；需要用户自己起 HTTP 服务；**本次未验证任何真实端点** | **留接口（可选），不作默认**；接口形态：`POST {base_url}/transcribe` 或 OpenAI 兼容 `/v1/audio/transcriptions`（二选一，未定）；失败/未配置 → 明确 `asrUnavailable`，绝不假装 |
| **C. 本地 faster-whisper** | 本机无该包/无 torch；README：CTranslate2 重实现、4x 更快、int8/批处理可行；**GPU 需 CUDA 12 + cuDNN 9**；无系统 ffmpeg 也能跑（PyAV 解码）。有 GPU 时 13 分钟音频 int8 batch 16 s（项目自测，`L2` 自报） | 本地离线、有词级时间戳（faster-whisper 特性，README usage 有 word 时间戳示例）、CPU 也可跑（模型小/量化）；不依赖云 | **大依赖**：Python + PyAV + CTranslate2 + 模型权重（数百 MB 至数 GB）；CPU 上长视频慢；本机无 CUDA；弱机（用户约束：没有 GPU 别假设能跑大模型） | **不内置，列为可选高级后端**（用户 `pip install faster-whisper` 且自行选模型）；用 segment 级时间戳即可；默认模型建议 `small`/`base` 量级，不指定 `large` |
| **D. 本地 openai-whisper / whisper.cpp** | 两者本机都无；whisper.cpp：纯 C/C++、CPU-only、量化、内存表 small ~466 MiB 磁盘/852 MB 内存、medium 1.5 GiB/2.1 GB（README `L2`）；openai/whisper README 说环境 PyTorch 3.8–3.11（**本机 Python 3.14 装它风险高**）；turbo 模型 809M 约 6 GB 显存、~8x | whisper.cpp 可在无 GPU 的机器用；single binary | 需编译或下载二进制（不能让用户装 3.14 的 torch）；CLI/JSON 输出需自己接时间戳；中文 WER 未见（不引未核数据） | whisper.cpp 可作为"用户已装"的可选后端；不随插件分发；`openai-whisper` 在 3.14 上**不推荐** |
| **E. 云端 API（OpenAI/其它转写 API）** | 未配置、未测试；插件现有密钥面 4 个学术 key（WOS/Springer/Elsevier），不适合新增云 API 密钥到默认 | 质量/速度好 | 需要 key 与上传音频（用户音频隐私）、离线不可用；违反"零依赖/离线优先" | **不做默认**；不新增云调用 |

### 2.2 推荐（写进 v2 设计的结论）

> **结论**：无字幕视频的默认路线是 **"B 站/YouTube 平台字幕 →（拿不到时）宿主 `speechToText` 按短段转写 → 用户已配置的 HTTP 端点（BM168M 等）→ 本地可选后端（faster-whisper / whisper.cpp，用户自装）→ 明确无转录（`transcript.available=false` + 原因码）"**；不内置任何 ASR 模型，不接云端默认。
> - 证据：活系统 `speechToText` 契约（`L2`，`cordis_inspect`）；faster-whisper/whisper.cpp/SenseVoice README（官方仓库，`L2`）；本机无 whisper/torch/ffmpeg 实测（`L1`）；旧坑 26/27 与旧文档（`L2` 项目文档）。
> - 对我们的含义：**ASR 不是 v2 第一版必须内置的能力**——先做"平台字幕 + 帧 + 状态可审计"；宿主 `speechToText` 只要按段切就能用，且不需要新增依赖；BM168M 接口留 `base_url/model` 的可选项，等用户给真实端点再验证。
> - 风险/限制：
>   1. 宿主 `Transcript` 无时间戳 → **不能**把整段文本落成 `timestamp` 定位（那会等于伪造出处）；必须每段单独调用并记 `tStart/tEnd` 为该段的请求区间。若音频被 VAD 裁掉开头静音，段边界会有偏移（需标注 `segmentOffsetApprox`，未验证宿主是否做 VAD）。
>   2. `speechToText` 的 provider 清单、`maxAudioBytes`、`maxDurationSeconds`、是否本地 SenseVoice 已启用——**本次未调用**（只读契约），属**未验证**。v2 启动时用 `snapshot()`/`listProviders()` 探测并写进 `rd_capability`。
>   3. 自动字幕/ASR 都有误识别和幻觉（Whisper §4.5，`L2`）；转录结果必须带 `automatic: true`、`engine`、`language`、`coverage`、`confidenceFlags`，论点卡引用时显示"机器转写"。

### 2.3 切段送 ASR 的硬事实（本机）

- 本机**没有 ffmpeg on PATH**，但 `imageio_ffmpeg` 自带 9.0.2 二进制（105 MB；实测可抽帧、可跑 `select=gt(scene,T)`）。ffmpeg 9.0.2 又能解码 B 站 m4a/mp4。→ 抽音频/剪段应优先 `find_ffmpeg()`（旧引擎已有 `RD_FFMPEG → PATH → imageio_ffmpeg` 顺序，保留）；找不到就**明说缺 ffmpeg**，此时"仅字幕/元数据+帧"路径也无法抽帧。
- **实测 `download_sections` 对 B 站不生效**（`BV1Wth9zQERd` 请求 560–680 s 却下了 40.7 MB 全片 33:28，见探针 §3.4）→ 不要依赖 yt-dlp section 裁剪来控制下载体积；v2 若要省流量：先下低清（360p）或只下音频，再本地裁剪；或者接受全片落 temp 后删。
- **yt-dlp 的 JS runtime**：README 写明 `yt-dlp-ejs` + JS runtime（deno/node/bun/QuickJS）现在是高推荐依赖（`L2`）；本机实测给 `js_runtimes={"node":{"path": ...}}` 后 `extract_info` 可用。旧引擎的 `find_js_runtime()`（找 node/deno）方向正确但未写入 `js_runtimes` 选项（旧代码传了？`build_download_opts` 有 `opts["js_runtimes"] = js`，但 `probe` 的 `ydl_opts` 没有传；**v2 统一加在 extract_info 与 download 两处**）。
- **代理**：恢复后 `Python urllib` 走系统代理 200，而 `Node fetch` 不走（ECONNRESET）。→ 所有 yt-dlp/字幕下载留在 Python 子进程（旧设计对）；B 站匿名 API 直连即可（200）；若让 Node 去抓字幕 URL，会因不走代理而失败。探针只用 Python `urllib.request`，不依赖 Node fetch。

---

## 3. 问题二：关键帧选择与"画面必须当论据"的判定

### 3.1 现有什么可用（本机实测的阈值行为）

B 站 VALSE 报告（33:28，无字幕，360p）实测 `ffmpeg select='gt(scene,T)',showinfo`：

| T | 原始命中 | 8 s 去重后 | 观察 |
|---|---|---|---|
| 0.10 | 45 | 35 | 能抓到片头/多页切换，偏多 |
| 0.15 | 34 | 27 | 较平衡 |
| 0.20 | 20 | 17 | 覆盖主要切页 |
| 0.30（旧默认） | 7 | 4 | 长报告里**太稀疏**（只剩片头片尾附近） |

- 旧引擎在 0.30 下只给 1 帧（因 §4 的 stderr 截断 bug，再丢到 1 帧）。`reason` 字段（章节/语义转折/场景切换）是好设计，保留。
- `frame_is_informative`（整帧灰度 std < 8 判纯色，均值>246 且 std<20 判纯白）**实测数据**：纯黑 t=0 帧 0/0 被挡；但本片 `64.77 s` 一帧 **std=40.9 通过**，目视画面中央是大块黑屏（切页转场）→ 门禁漏。`1264 s` 的 Video-XL 对比图（56,775 bytes）通过，是合格论据帧。→ **整帧 std 只能挡"全黑/全白纯色"，挡不住"幻灯片黑块/空页"**。
- 章节来自平台（YouTube 有 `chapters`）→ 起点优先；B 站无章节（本次 VALSE 报告 `chapters: None`）→ 只能靠字幕转折或场景切换。

### 3.2 "这帧能当论据吗"的分层判定（建议 v2）

```
候选时刻（章节起点 / 字幕转折 / 场景切换 / 覆盖采样）
  → 抽帧（ffmpeg -ss T -frames:v 1 -q:v 3）
  → 门禁 1（像素）：整帧 std < 8 或近乎纯白 → skip → 后移 1.5s/3.0s 重试（保留旧逻辑）
  → 门禁 2（空画面/转场）：中心区域 std 或 边缘暗角占比；若主体区域仍均一（如 <8）→ skip/后移
  → 门禁 3（内容证据，可选，依赖 VLM/OCR）：让模型回答"这帧里可读的表格/图/标题/操作是什么，它支持哪一句论断？"
       - 能产出一句具体可证伪的 observation → 收为证据帧，带 `proves` 字段
       - 只能产出"这是一个人在说话/一个头像" → 不收
  → 人工/上层模型仍可把所有被跳过帧标 skipped + reason
```

- 依据：标准库+ffmpeg 的像素门禁只能做粗筛（实测 `L1`）；"可读内容"必须靠看图（本代理用图像阅读器肉眼验了 5 张真帧，`L1`——这不是自动判定，只证明"能当论据"的帧长什么样）。文献里 FOCUS/AdaRD-Key 等是 **query relevance** 的帧选择，不能直接代替 **evidentiality**（`L2` 摘要）。
- **建议的 `proves` 输出契约**：每帧 `{ t, file, bytes, reason, proves?: string, provesBy?: 'vlm'|'ocr'|'human', skipped?: bool, skipReason? }`；无 `proves` 的帧**不进入论点卡 supports**，只能作为 `rawFrames` 附件。
- "画面必须当论据"的**可操作判据**：一帧是论据 ⇔ 存在一句关于视频内容的可证伪陈述（claim），该帧是它最直接的视觉证据（表格里的数、曲线的拐点、代码/操作界面、演示对比、带标题的结论页）。**出现人物头像/讲者镜头/纯色幻灯片/片头 logo 都不算**（本片 0 s、14.37 s、64.77 s 分别就是这三类，`L1` 观察）。
- v2 第一版**不接 VLM 也能上线**：先产出"候选帧 + 时间戳 + 质量门禁结果"，由上层模型或人在写作时看图写 `proves`；有 VLM 端点时自动填。→ 不要把 VLM 调用写成必须。
- 阈值建议：`scene` 阈值默认 **0.15–0.20**（长报告实测比 0.30 覆盖好得多；对演示/PPT 型视频），并保留 `minGap=8s` 的语义——但注意 AdaRD-Key 摘要指出的"固定排斥窗可能漏细粒度提示"（`L2`），在字幕转折处/用户手选点应**豁免 minGap**。

### 3.3 黑屏/纯色之外：首帧是静态标题页（新观察）

- 本片 t=0 与 t=3.000 的帧字节数完全相同（43,496），画面是 VALSE 片头（静态）；它不是纯黑，能过 std 门禁，但**不是论据**。→ 门禁 "std<8" 挡不住片头标题页；要结合 `t≈0` 规则：**t<2s 的帧默认不收为证据**（除非字幕/章节明确把开头当论点），或要求 `proves`。
- 旧坑"第一帧纯黑"仍可能发生（换平台/淡入）；后移 1.5/3.0 s 的机制保留。

---

## 4. 问题三：长视频处理、幻觉与可信度标注

### 4.1 长视频的硬限制（实测 + 文献）

1. **下载体积/时间**：B 站 33:28 的 360p 视频 40.7 MB（实测）；`download_sections` 未生效（§2.3）。v2 应在 `probe` 前给"预计下载量"（yt-dlp `filesize_approx`），超过阈值（比如 150 MB）就降级为"仅字幕/元数据"，或在用户确认后再下；临时目录用完清理。
2. **抽取信号被截断**：旧引擎 `run()` `stderr[-2000:]` 导致 33 分钟视频只剩 1 个场景点（实测；探针 §4 缺陷 1）。v2 的场景检测**必须把 ffmpeg `showinfo`/`metadata=print` 输出写文件**（`-f null -` 的 stderr 全量落盘），不与人看的日志窗口共用缓冲区。
3. **字幕覆盖不完整**：Chapter-Llama 讲解字幕只到 73 s / 241 s（实测）。v2 解析后计算 `coverage = max(cue.tEnd)/duration`；`<0.6` 标 `captionPartial`，把"未覆盖段"交给 ASR/标注，而不是当整片转录。
4. **章节数/段数上限**：Chapter-Llama 用单次前向处理 1 小时是"训练出来的能力"；我们不能效仿。v2 可沿用旧引擎的 `maxFrames`（默认 12）+ 章节/转折优先；长视频不要等间隔抽 40 帧。

### 4.2 幻觉与误识别的来源（分层标注）

| 来源 | 例子/证据 | v2 的 `credibilityFlags` 建议 |
|---|---|---|
| 平台自动字幕（ASR） | 本机实测 Whisper 讲解的自动字幕有 `Um/Uh`、重复词、疑似错词（`L1` 观察） | `automaticCaption: true`, `captionEngine: 'platform-auto'`, `captionCoverage: <0-1>` |
| 章节化/分段错误 | Chapter-Llama 等方法仍在做边界预测（有 F1 45.3 而非 100，`L2`）；旧引擎 8 s 去重会合并相邻转折 | `segmentBy: 'platform-chapters' \| 'asr-turn' \| 'scene' \| 'coverage'`，`segmentConfidence: high/medium/low`（规则来源决定） |
| 关键帧不是论据 | 本机 64.77 s 黑屏幻灯片过 std 门禁（`L1`） | `frameGate: 'std-only' \| 'center-std' \| 'vlm-verified'`, `skippedFrames: n` |
| ASR 重复/幻觉 | Whisper §4.5 的重复循环、漏首尾、完全幻觉（`L2`）；非语音音频诱发幻觉（`L2` 摘要） | `asrFlags: ['repetition','low-logprob','no-speech-ambiguous']`（若自建 ASR 能拿到 logprob）；否则只标 `asrUnreviewed` |
| 演示数据≠实测数据 | video-to-argument 技能红线；视频里主讲人展示的结果（如本片 600 s 的 MLVU 表）只是"视频声称的" | `evidenceKind: 'video-demonstration'`，论点卡引用时必须写"视频画面显示…（未独立复现）" |

### 4.3 可信度标注（落到论点卡）

- 论点卡已有 `confidence` + `credibilityFlags`（旧设计）。建议**不要再造一个总"可信度分数"**（与"不打分、只输出偏离清单"的底线一致），而是用**可枚举 flag + 计数**：
  - 转录层：`automaticCaption`、`captionPartial`、`captionEngine`、`captionCoverage`、`asrUnreviewed`；
  - 分段层：`segmentBy`、`unverifiedBoundary`（非平台章节）；
  - 帧层：`frameGate`、`skippedFrames`、`framesWithoutProves`；
  - 来源层：`platformBlocked`（bot/429/需登录）、`noTranscript`（明确无字幕且无 ASR）、`metadataOnly`。
- 论点卡引用**必须带 `timestamp` 定位符 + 帧引用**（`frameRefs`），不能只写"视频里说"。

---

## 5. 问题四：成本/延迟/依赖 vs 精简架构

| 方案 | 新增依赖 | 每次成本/延迟（实测或文档） | 离线 | 建议 |
|---|---|---|---|---|
| 平台字幕 + ffmpeg 抽帧（v2 基础层） | 无（yt-dlp/ffmpeg 是用户机器已有或 imageio_ffmpeg 的 105 MB 兜底；`yt-dlp` 也是本机已有） | B 站 33 分钟视频：yt-dlp 下载 40.7 MB 用 5–8 s（代理/直连 3–8 MB/s），场景检测 4 个阈值共跑了约几十秒（实测 0.1/0.15/0.2/0.3 各一次约 10–20 s）；抽 11 帧几秒 | 是（字幕/帧） | **第一版就做**；`rd_capability` 明示 yt-dlp/ffmpeg/Pillow 有无 |
| 宿主 `speechToText` | 无（已装） | 取决于 provider（SenseVoice 非自回归；具体 RTF 未测） | 本地 | **首选 ASR 路径，按短段调用**；`rd_capability` 查 provider 列表与限制 |
| 用户 HTTP 端点（BM168M） | 用户侧服务 | 未验证 | LAN | 可选；接口 `base_url+model`；不可用就明说 |
| faster-whisper（本地） | Python 包 + CTranslate2 + PyAV + 模型权重（数百 MB–数 GB）；GPU 另需 CUDA/cuDNN | README 自报 13 分钟音频 GPU int8 batch 16 s；CPU 无可靠数字（不引） | 是 | 用户自装才启用；默认 `small`/`base`；**不指定下载** |
| whisper.cpp | 二进制 + 模型（small ~466 MiB 磁盘） | README 内存表；CPU 可；速度自测未引 | 是 | 用户自装才启用 |
| VLM 看帧/OCR | 宿主/用户 VLM 端点；本机 OCR 无 | 取决于模型；每论点 1 帧、数十帧量级 | 取决于端点 | 可选；先有 `proves` 字段与人工通道；VLM 只做"这帧证明了什么"的判定，不替代门禁 |

**精简架构结论**：
- 视频层"**零新增内置模型**"：只依赖 Python（yt-dlp、ffmpeg、Pillow/numpy），这三个本机已可用（ffmpeg 经 imageio_ffmpeg 兜底）。ASR/VLM/OCR 全部走"宿主或用户端点/用户自装"的可选后端，缺了就在输出里明确标状态。
- 沿旧设计"任何一级失败就降级"；但补一条：**降级理由要区分**（`platformBlocked` / `noCaptions` / `noFfmpeg` / `asrUnavailable` / `noFrames`），不要都写成"无字幕"。
- B 站匿名接口无字幕这个事实意味着：**B 站视频在无宿主 ASR 的机器上通常只能拿到"元数据+帧"**；这一点要在 `rd_capability` 里让用户事先知道，不要事后才发现。

---

## 6. 对 v2 的具体建议（优先级）

1. **先做（v3 第一阶段）**：平台元数据 + 平台章节 + 字幕探测（区分 bot/429/需登录/真无字幕）+ 字幕覆盖度计算 + 场景检测（阈值 0.15–0.2；信号落文件不经日志窗口）+ 帧质量门禁（整帧 std + 中心区域 std + t<2s 规则）+ 抽帧后"候选帧/跳过帧及原因"的完整输出。→ 本机已有全部依赖（imageio_ffmpeg、yt-dlp、Pillow、numpy）。
2. **同位补齐**：`rd_capability` 增加 `ytDlpVersion`、`ffmpeg`（含 imageio_ffmpeg 兜底路径）、`pillow`、`speechToText providers`（只读 snapshot）、`vlm` 有无；输出**明确状态码**而不是布尔。
3. **ASR 可选层**：宿主 `speechToText` 按 30–60 s 段调用（`SpeechInput{audio, language}`），段边界回填 `tStart/tEnd`；在 `Transcript` 拿到前不计入转录可用；BM168M 端点用 `base_url+model` 接成第二候选；faster-whisper/whisper.cpp 是用户自装第三候选。**不内置模型、不默认云**。
4. **论据帧**：`proves` 字段由上层（模型或人）产出才算"画面当论据"；VLM 调用只负责填 `proves` 并写 `provesBy='vlm'`，门禁仍先跑像素规则；`skipped` 必须留 `skipReason`（std/中心空/t<2s/后移仍空）。
5. **论点卡**：不造可信度总分；用 §4.3 的 flag 枚举 + 计数；`supports` 必须引用 timestamp passage 与 frameRefs；`evidenceKind='video-demonstration'`。
6. **不要做**：内置/自动下载 Whisper 权重；读取浏览器 Cookie/SESSDATA（违反隐私红线）；用平台标题/简介推断视频内容；用旧 `detect_scene_changes` 的 `stderr[-2000:]` 方案；把 `download_sections` 当跨平台能力；把章节/自动字幕当人工校对。

---

## 7. 本次实测得到的新坑（供 `pitfalls-updated.md` 汇总）

1. **`run()` 的 `stderr[-2000:]` 截断会吞掉 ffmpeg `showinfo` 的全部中间时间戳** → 长视频场景检测只剩末尾 1–2 个点（探针：`run()` 可见 stamps 仅 `1996.533, 1998.6`；直接跑 ffmpeg T=0.3 有 7 个原始/4 个去重后）。
2. **整帧 std 门禁会放行"黑屏幻灯片"帧**（直方图整体 std 由外框/头像拉高；`64.77 s` std=40.9 但主体是黑块）→ 需中心区域/std 或内容判定。
3. **YouTube 自动字幕当前出口的可用性不稳定**：`tv_embedded`+代理可拿到元数据与字幕轨道；`--write-subs`/`timedtext` 频繁 429；vm 默认 client 触发 `Sign in to confirm you're not a bot`。→ 平台字幕不是"必定可用"，状态要区分 bot/429/noCaptions。
4. **字幕可能只覆盖开头**：Chapter-Llama 讲解 241 s 只有 0–73 s 的 vtt（0.64–73.04 s，55 时间行）→ 必须检查 `max(tEnd)/duration`。
5. **`download_sections` 对 B 站直链未生效**：请求 560–680 s，实际下载 40.7 MB 全片 33:28 → 体积预估/临时清理必须做。
6. **`yt-dlp` 不写 `js_runtimes` 会在 YouTube 报 "No supported JavaScript runtime"（默认仅 deno）**；本机有 node，显式传 `js_runtimes={"node":{"path":...}}` 后可用（README 说 deno/node/bun/QuickJS 都行）。
7. **恢复后 Node fetch 仍不走系统代理**（ECONNRESET），Python urllib 走代理（200）→ 视频/网络探测留在 Python 层。
8. **本机 Python 3.14 无 torch/whisper/faster-whisper；openai-whisper README 声明支持到 3.11** → 不要建议用户在 3.14 上 `pip install openai-whisper`；faster-whisper 的 Python 要求 README 写 ≥3.9（3.14 兼容性未验证）。
9. **B 站匿名 `player/v2` 字幕 10/10 为空**（含 VALSE、Whisper 教程等）→ 不要把"B 站有 AI 字幕"写进默认假设；需要登录会话（不读 cookie）或 ASR。

---

## 8. 受阻/未验证清单（如实）

- **X 帖子**：未取得正文。`platform_search(x)` 要求 Grok 登录（`~/.grok/auth.json not found`）；`x.com` 匿名 profile 页 200 仅含资料（0 条 tweetText）；`api.fxtwitter.com/<user>` 只返回用户信息，无帖子正文；`xcancel.com` 451；`nitter.net` 首页为服务停止公告；`atpage.app` 需 JS。→ 无 X 证据；未用标题/摘要冒充。
- **Chapter-Llama 论文全文**：只抓 abs 页 + README；未下载 PDF；讲解视频字幕只到 73 s（后段未验证）；未核实"单次前向"的实现细节。
- **faster-whisper / whisper.cpp / SenseVoice 真实运行**：均未安装未运行；`speed/RTF` 只有 README 自报（README 基准 GPU 数字为主），CPU 实测无。
- **宿主 `speechToText` provider**：仅查了契约（`cordis_inspect` 只读）；未调用 `listProviders()`/`snapshot()`/`catalog()`，未知是否有 SenseVoice 已启用、`maxAudioBytes`/`maxDurationSeconds` 数值；`Transcript` 无时间戳是**契约明确没有**（`L2`）。
- **BM168M / 用户端点**：未配置、未请求；旧文档中的推断不算验证。
- **YouTube 全视频下载**：被 bot 检查/格式限制拦住（`tv_embedded` 下 `--skip-download` 成功，但下载视频/字幕后段多次 429）→ 未取得 Whisper 讲解或 Chapter-Llama 讲解的画面帧；未验证"YouTube 视频抽帧"端到端。
- **VLM 自动判帧**：没有调用任何 VLM；"能当论据的帧"判断由本代理用图像阅读器肉眼完成（`L1`），不是自动方法。
- **OCR**：本机无 tesseract/pytesseract/easyocr/rapidocr；未做 OCR 测试。
- **B 站视频章节**：VALSE 视频 `chapters: None`；未测带章节的 B 站视频。
- **抖音/TikTok/X**：未实测（旧文档已列未实测，本次也未测）。

---

## 9. 视频/字幕证据摘录（时间点来自字幕文件，不是推断）

- **Whisper 讲解（YouTube `Kh058oMt-08`，自动字幕英，`L2` 来源但机器生成）**：
  - `[95.8 s]` "we then we scale to 680,000"（`[423.39 s]` `to 680,000 hours of labeled audio data. And we call our approach Whisper.`）
  - `[609.0 s]` "So they break the audio files into 30 second segments"
  - `[780.4 s]` "And then they also predict timestamps"
  - `[1579.2–1603.6 s]` "long-form transcription is very difficult because of this 30-second audio chunk … We developed a strategy to … consecutively transcribing 30-second segments and shifting the … according to timestamps predicted by the model."
  - `[1607.0–1614.9 s]` "it is crucial to have beam search and temperature scheduling based on the repetitiveness and the long probability of the model predictions"
  - `[1890.0 s]` "it's like really hacky." / `[1905.5 s]` "different rules for when to apply and predict no speech"
  - 引文为自动字幕原样（保留 `um/uh`）；该视频有 11 个平台章节（0 s 到 1952 s）。
- **Chapter-Llama 讲解（YouTube `qRkMtFUfT20`，自动字幕仅 0.64–73.04 s）**：
  - `[20.40–47.20 s]` 方法两阶段口述（原文见探针 §2）；`[50.40–68.40 s]` 提到 "vid chapters 7M" 与 "F1 score" 等评测指标。
- **B 站 VALSE 报告（`BV1Wth9zQERd`，无字幕）**：只作元数据与画面证据。帧 `600 s` 可见标题 "MLVU：评测结果" 的表格；`1200 s` 标题 "Video-XL：效率对比" 折线图（Memory Usage (GB) vs Frames；TFLOPs vs Frames）；`1264 s` "Video-XL：效果可视化与对比"（三段视频帧 + 问答）；`122.13 s` 报告标题页。**这些是"视频画面声称的内容"，不是本代理独立验证的结论**；`L1` 观察。

---

## 10. 与旧设计（功能三）的差异一句话

旧版：字幕优先→抽音频→只出帧并标"无转录"；章节/转折/场景切换分段；每段 1 帧 + 黑屏 std<8 后移重试；时间戳进台账；论点卡含 claim/supports/steps/prerequisites/confidence/credibilityFlags。→ **模型与红线保留**；v2 要补的是：**状态码化的降级理由、字幕覆盖度、场景检测信号不截断、中心区域帧门禁、`proves` 字段、ASR 走宿主按段调用、`download_sections`/体积控制、可选端点接口**（详见 §6）。
