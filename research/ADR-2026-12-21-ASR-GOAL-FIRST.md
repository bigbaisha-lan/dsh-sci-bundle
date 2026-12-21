# 补篇：从功能目标倒推 ASR 的方法选择（2026-12-21）

> 回应问题："ASR 对于我们的功能是什么？平台上没有对应的更好实现吗？要从功能目标到更优方法来评判选择。"
> 本文是对 [ADR-2026-12-21-ASR-OPTIONS.md](ADR-2026-12-21-ASR-OPTIONS.md) 的目标优先修订。**结论仍是未实现、未调用 `speechToText.transcribe/prepare`、未下载模型；等你确认试点范围或换路线。**

## 1. 先问功能目标，而不是先问"用哪个 ASR"

`rd_video` 的目标不是"把视频逐字转写出来"，而是**把视频转成可追溯的论点卡**（见 `research-desk/src/host/media-writing-tools.js`、`src/adapters/media.js`）：

1. 用户给出一个**可证伪的 claim**；
2. 论点卡的 `supports` 必须来自**带时间戳的画面帧 + `proves`**（谁/什么能证明这句话）；没有 `proves` 的帧只作 raw frame，不进 supports；
3. 文本（字幕/转录）用于定位转折、抽取候选时间点、帮助形成 claim；**没有字幕/转录就要如实标 `no-transcript`，不能猜标题/简介**；
4. 任何时间戳必须来自真实数据：字幕 cue 的 `tStart/tEnd`，或按段调用 ASR 时真实的输入段边界；没有逐字时间就不写逐字时间。

因此 **ASR 在功能里只是一件事：给"没有可用字幕/转录"的视频补一个"机器文本来源"**。它：
- 不能替代 `proves` 的画面证据；
- 不能证明平台字幕的准确性；
- 对已有完整字幕的视频是多余成本和幻觉风险；
- 对时间精度有要求的引用，段级时间戳可能不够。

**更好的办法首先不是换 ASR 模型，而是把"非 ASR 的文本来源"用足**：
1. 平台人工/自动字幕（已实现，带 cue 时间；自动字幕也可能是 ASR 但由平台提供、零本地安装）；
2. 用户自己的登录会话（CDP，只读可见页面）拿登录后才可见的字幕/章节；目前 `cdp` 未配置；
3. 视频章节/描述/官方 transcript（若可公开获取）；
4. 用户粘贴自己的字幕/转写稿（零风险，永远保留）。

这四条都走不通时，才轮到"ASR 作为可选回退"。

## 2. 有无"更好实现"？按我们的目标拆开看

以下仓库事实为 2026-12-21 直接查询 GitHub API / 官方 README（不是凭记忆）：

| 实现 | 已验证的官方事实（2026-12-21） | 相对我们目标的优劣 |
|---|---|---|
| **平台字幕 + yt-dlp / CDP**（非 ASR） | 本插件已有 yt-dlp 字幕读取；此前调研实测部分字幕只覆盖 73/241 秒、B 站匿名 10/10 无字幕；`ai-subtitle-extractor` README 原则"human tracks first, auto tracks as fallback. No video download, no ASR"（`research/notes/s4-video-media.md`） | **首选**：字幕自带精确 cue 时间、零新增本地模型；缺字幕/需登录时才需后续回退。CDP 登录读取还没开启，可能比装 ASR 更直接地补上 B 站 AI 字幕（需用户登录态与白名单）。 |
| **宿主 `sensevoice-local`（按 30–60 秒段）** | rc.4 活探测：host-local、standby、auto/zh/en/yue/ja/ko；首次准备估算约 954MiB/1–10 分钟；`Transcript` 只有 text/audioSeconds/inferenceSeconds；**no timestamps in host contract**。SenseVoice 官方 README：Small 支持 5 语言；长音频必须先分段（官方长音频示例 30s 窗口/2s overlap 或 VAD）；代码 MIT、权重另有模型许可（README 指出商业/衍生权重条款仍有待确认的 issue）。 | **零安装本地回退候选**：不新增插件依赖、隐私最好、中文适配合理。但宿主接口无时间戳，只能提供**段级**时间（粗）；准确率/幻觉/上限需试点验证。**不是"时间精度"上的最优。** |
| **WhisperX** | GitHub `m-bain/whisperX`：stars 27,012，pushed 2026-11-21，BSD-2-Clause；README：faster-whisper 后端 + wav2vec2 对齐提供 **word-level timestamps**、VAD、可选 diarization；需要 Python/PyTorch/依赖与对齐模型；限制：词典外词无对齐时间、重叠语音差、对齐模型按语言选择；需要 CPU 模式或 GPU。 | **如果目标是"逐词/逐句精确时间戳"**：比宿主 SenseVoice 更贴合，但代价是重（PyTorch + 模型 + 对齐模型），不符合插件零依赖/轻量默认；只适合作为**用户自装的独立后端**或未来独立增强。未经本机实测。 |
| **faster-whisper** | GitHub `SYSTRAN/faster-whisper`：stars 27,668，pushed 2026-12-19，MIT；CTranslate2 实现，README 说明支持 word timestamps、VAD；无需系统 ffmpeg（PyAV）。 | 比 WhisperX 轻一些（不需要 PyTorch 对齐模型），也能给词级时间；**仍需 Python 环境+模型+依赖**，且本机 Python 3.14 兼容性未验证。适合作为"精度优先"的可选后端候选，不是默认。 |
| **openai/whisper / whisper.cpp** | `openai/whisper`：115,225 stars，pushed 2026-08-31，MIT；`ggml-org/whisper.cpp`：56,302 stars，pushed 2026-12-11，MIT，C/C++、CPU 可用。先前调研：本机无 torch/whisper，Python 3.14，官方 openai-whisper 的环境说明最高 3.11；whisper.cpp 需用户自备二进制+模型。 | 可作便携/CPU 可选后端，但要用户自装、模型文件、时间戳输出格式需适配；不纳入默认依赖。 |
| **宿主 `deepseek-asr`（cloud）** | rc.4 活探测：cloud、ready、auto；`Transcript` 同样无时间戳。 | 零安装且 ready，但音频离开本机，隐私/条款/成本未评估；**不设默认**。只在用户明确 opt-in 时考虑。 |
| **不做 ASR** | 现有 `no-transcript` + 用户提供字幕/转写已支持；对无字幕视频只保留元数据/画面证据，不编造文本。 | 最诚实/零依赖；若目标语料中无字幕视频不多，或用户可提供转写，**这是最优解**。 |

## 3. 目标 → 方法 的决策顺序（建议）

```
功能目标：可追溯的论点卡（claim + proves 画面 + 真实时间）
└─ 视频有无可用文本？
   ├─ 有字幕（人工/平台自动） → 字幕优先（已有）；覆盖不足→标 captionPartial + 只用已覆盖段
   ├─ 登录态可见字幕/章节 → 用户 CDP 只读会话（待配置，优先于装 ASR）
   ├─ 用户有字幕/转写 → 用户提供（已有入口）
   └─ 都没有 → 先问：这个视频的论点是否必须来自语音？
       ├─ 否 → 只做元数据/画面证据；标 no-transcript（保持默认，不立项 ASR 也可）
       └─ 是 → 选 ASR 后端，按所需时间精度：
            ├─ 只要段级位置 + 零安装/本地 → 宿主 sensevoice-local，30–60s 分段，默认 off，先试点
            └─ 需要逐词/逐句精确时间 → WhisperX 或 faster-whisper（用户自装/独立 endpoint），需实测与成本评估
```

## 4. 因此我的建议（与你"是否最优才同意"对齐）

**不能笼统说"ASR 最优"；按功能目标分两问：**

1. **"ASR 是否值得做成 v2 默认/内建？"** —— **不值得**。首选应是把字幕、CDP 登录态、用户提供转写用好；这些比装任何 ASR 更便宜、更可追溯。若目标视频里无字幕比例不高，保持 `asr=off` 是合理决策。
2. **"无字幕且必须用语音时，宿主 SenseVoice 是否最优？"** —— 分目标：
   - 若要求**零安装、本地、隐私、可接受 30–60s 段级时间**：宿主 `sensevoice-local` 是当前最合适的候选（仍需试点验证准确率/幻觉/上限）。
   - 若要求**逐词/逐句精确时间戳**：**不是**；WhisperX（word-level alignment）或 faster-whisper（word timestamps）更符合，但要用户自装、重依赖、本机未验证；不应塞进零依赖插件默认，只能做可选后端。
   - 若要求**最省事**：`deepseek-asr` 云 ready，但音频外发/条款/隐私不适合默认。
   - 若**目标视频大多有登录后可得的字幕**：把 CDP 字幕验证排在 ASR 前面，甚至不需要 ASR。

**建议你现在做的不是立刻批准 ASR 实现，而是先定两件事：**
- 目标视频清单/比例：要处理的视频里，有多少是"无任何字幕、且必须从语音提取论点"？这决定 ASR 是否有价值；
- 时间精度门槛：引用只到"30–60 秒段范围"可接受吗？若必须逐词/逐秒，则直接评估 WhisperX/faster-whisper 类可选后端，而不是宿主 SenseVoice。

**我可以立即执行的非 ASR 验证（不需你装任何东西）**：
- A. 配置/测试 CDP 只读会话：你启动带 9222 的 Edge、自行登录 B 站/YouTube，把目标页留在标签页；我在白名单下验证能否读到可见字幕/章节；
- B. 在 2–3 个公开视频上跑现有字幕/覆盖/帧取证链路，统计"有字幕 vs 无字幕"比例；
- C. 如你仍要 ASR 试点：先按 [ADR-2026-12-21-ASR-OPTIONS.md](ADR-2026-12-21-ASR-OPTIONS.md) 的 `sensevoice-local` 小试点（默认 off）验证；或直接做 WhisperX/faster-whisper 的对比可行性评估（需你同意安装重量级依赖）。

## 5. 来源（本次实际核验）

- 本地代码：`research-desk/src/host/media-writing-tools.js`、`src/adapters/media.js`、`research-desk/README.md`（`rd_video` 目标）。
- 活系统：DSH 0.3.0-rc.4 `cordis_inspect` speechToText/speechController 契约；本机 `rd_capability` 2026-12-21 输出（sensevoice-local、deepseek-asr 事实与 setupEstimate）。
- GitHub API / 官方 README（访问日 2026-12-21）：
  - https://github.com/m-bain/whisperX （BSD-2-Clause；word-level timestamps、faster-whisper 后端、wav2vec2 对齐、限制）
  - https://github.com/SYSTRAN/faster-whisper （MIT；CTranslate2、word timestamps）
  - https://github.com/QwenAudio/SenseVoice （代码 MIT；README 说明 5 语言、长音频分段、权重另许可）
  - https://github.com/ggml-org/whisper.cpp （MIT）
  - https://github.com/openai/whisper （MIT）
- 此前平台调研：`research/notes/s4-video-media.md`（ai-subtitle-extractor 字幕优先、B 站匿名字幕 10/10 空、字幕覆盖 73/241 秒、Whisper 长音频失败模式、SenseVoice 等）；`research/SYNTHESIS.md`、`research/pitfalls-updated.md`。

> 本文只做评估；**没有替你做安装/转写/调用**。若你选 WhisperX/faster-whisper 路线，需要另立小实验并接受安装/模型下载成本；若你选宿主 SenseVoice 小试点或 CDP 字幕优先路线，告诉我即可。

## 6. 用户反馈（2026-12-21 第二轮）与 ASR 回退设计补充

用户原话要点："agree 1-4 的顺序；对于没有字幕的视频，是否用音频转文本（保证转化精准）再结合视频图像内容，这样对视频学习更完整精确。"

### 结论：音频 + 图像双通道是对"无字幕视频"的正确目标，但 ASR 本身无法"保证精准"

- **产品层面同意**：没有字幕时，语音转写补足"说了什么"，关键帧补足"展示了什么"；两条证据都进入同一张论点卡，按要求分别带时间戳/帧证据，比单看画面或单看文字完整。
- **精度闭环**：
  1. 音/图各自保留来源与时间：转写段/词的时间来自 ASR 真实输出（段级或词级，不能用估算伪装）；帧证据仍必须带 `proves`，无 `proves` 只算 raw frame。
  2. 任何 ASR 都不能保证 100% 精准；要靠近精准，需要选更强后端（词级时间戳的 WhisperX/faster-whisper 或云端强模型）并用**小样本对照转写**实测 CER/WER、时间偏差、关键数字/术语/专名错误率；低置信度/疑似幻觉段必须标记，由人或 VLM 复核，不把未复核机器转写当人签证据。
  3. 图像语义目前 `rd_capability` 显示 `ocr/vlm: unsupported`：插件能提供的是帧候选+`proves` 门禁，不能自动断言图像内容；如要"图像内容"也自动核验，需要宿主 VLM/多模态通道或人工标注，不能在当前构建里假装已具备。
- **后端仍未定**：宿主 `sensevoice-local` 零安装但只有段级时间、准确率未实测；WhisperX/faster-whisper 词级时间更贴合"精准"但依赖重，需用户同意安装并做对照；`deepseek-asr` 云 ready 但音频外发。**当前未实现 ASR、未 prepare/转写/下载模型。**
- **建议的下一步**：定一个最小精度验收（例如 3–5 条公开短视频，对照人工/官方字幕算 CER/WER、时间偏差、关键术语错漏率）；在宿主 SenseVoice 与可选词级后端之间选一个主后端。若"保证精准"是硬门槛，不应只凭宿主 SenseVoice 上线，应先决定是否允许安装 faster-whisper/WhisperX（或接受云端并评估隐私）。
