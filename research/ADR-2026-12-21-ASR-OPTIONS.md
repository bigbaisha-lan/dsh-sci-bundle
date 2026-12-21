# ADR / 决策评估：ASR 是否是最优方案（2026-12-21）

> 状态：**未立项、未接线**。本文回答"ASR 是否是最优、是否值得批准立项"，不实现 ASR。
> 依据：本机 DSH 0.3.0-rc.4 `cordis_inspect` 实时契约 + 本机 `rd_capability` 实测（2026-12-21）+ 此前调研证据 `research/notes/s4-video-media.md`、`research/SYNTHESIS.md`、`research/pitfalls-updated.md`。未引用未核实的第三方评测数字。

## 1. 结论先说（大白话）

**"所有视频都用 ASR"不是最优**。对带完整字幕的视频，直接用平台字幕更便宜、更准、可核对。

**"无字幕 / 字幕覆盖不足时，用本机宿主已有的 sensevoice-local 按 30–60 秒分段转写"是目前证据下最值得试的回退方案**，但也只是**最有希望的候选**，不是已经验证的最优：
- 优点：宿主已带 provider（不用自己打包/安装模型）；支持 `auto/zh/en/yue/ja/ko`；本地运行（不默认把音频送云）；与自建 Whisper 相比新增依赖最少。
- 待验证/局限：当前状态为 `standby`（不是 `ready`），宿主给出的首次准备估算是 **约 954 MiB 磁盘/内存、1–10 分钟**；`Transcript` 契约**没有时间戳/分段**，按 30–60 秒切段后只能给出**段级时间范围**（误差最多一个段），不能声称逐字/逐句精确时间；识别准确率、中文/英文实际表现、静音/音乐段幻觉、`maxAudioBytes/maxDurationSeconds` 本轮未测。
- **不推荐**现在走云 `deepseek-asr` 作为默认（虽然它状态 `ready`；会把音频发到云端，隐私/条款/离线不可用未评估）；也**不推荐**在 Python 3.14 无 torch 的机器上直接装 `openai-whisper`（官方 README 的环境说明最高 3.11），或把 faster-whisper/whisper.cpp 作为第一版依赖（重、本机未运行过）。
- 如果需求是**逐字/逐句精确时间戳**，宿主 `Transcript` 不带时间戳这一事实决定了它不够；那要单独评估带词级时间戳的 Whisper 系后端，属于另一个更大的工程，不应和"有无转录"混在一起批。

## 2. 实时探测事实（DSH 0.3.0-rc.4，2026-12-21）

`cordis_inspect` 查询 `Service: speechToText` 与 `Service: speechController` 得到：

- `speechToText.listProviders()` 返回当前 provider 列表；`snapshot()` 返回 provider 就绪状态与用户当前选择；`resolve(request)` 捕获 provider；`transcribe(spec, signal)` 只发给捕获的 provider，不做隐式回退。
- `SpeechInput = { audio: Uint8Array, language: string }`；`SpeechProviderInfo = { id, name, location: 'host-local' | 'cloud', languages[], setupEstimate?, downloadSources? }`。
- **`Transcript = { text, audioSeconds, inferenceSeconds }`，没有时间戳、没有分段、没有词级时间戳字段**（实时契约原文）。
- `speechController.catalog()` 契约包含 `maxAudioBytes`、`maxDurationSeconds`、providers、default/selection；`transcribe` 接收 base64 WAV。
- 本机 `rd_capability` 实测到的 provider（只读，不触发转写）：
  - `sensevoice-local`：`location=host-local`，`preparation=standby`，`languages=auto/zh/en/yue/ja/ko`，`setupEstimate: recommendedDiskBytes/expectedMemoryBytes ≈ 954 MiB`，`minimumMinutes=1`，`maximumMinutes=10`。
  - `deepseek-asr`：`location=cloud`，`preparation=ready`，`languages=auto`。
- 本轮通过 `ctx.get('speechController').catalog()` 未拿到 catalog 数值（`rd_capability` 只显示了 provider facts）；因此 `maxAudioBytes`、`maxDurationSeconds` 的数值仍**未验证**。
- 以上仅是契约/就绪信息，**没有调用任何 provider 的 transcribe/prepare**，没有下载模型，没有发送音频。

## 3. 备选方案对比

| 方案 | 现状/证据 | 适用 | 代价/风险 | 结论 |
|---|---|---|---|---|
| A. 平台字幕优先（人工/自动，覆盖检查） | 已实现于 `rd_video`：字幕、coverage、captionPartial；此前实测部分字幕只覆盖 73/241 秒，B 站匿名 10/10 无字幕，YouTube 自动字幕曾有截断/限流 | 有字幕且覆盖完整的视频 | 部分平台/视频无字幕或需登录；自动字幕也会误识别 | **第一优先，保持**；不是 ASR 的替代，而是 ASR 的前置层 |
| B. 宿主 `sensevoice-local`（本地，按段调用） | 实时 provider 已存在；954 MiB、1–10 分钟准备估算；多语言；Transcript 无时间戳 | 无字幕/字幕严重不足，要求本地隐私，中文/英文短视频 | 需准备/加载模型（首次可能下载）；段级时间戳较粗；准确率/幻觉未实测；静音段需 VAD/跳过策略 | **首选 ASR 候选，建议做小试点后决定**；默认仍 `off` |
| C. 宿主 `deepseek-asr`（云） | 实时状态 `ready`，languages=auto | 用户明确接受云端、或本地模型不可用时的显式备选 | 音频离开本机；隐私、条款、成本、离线不可用未评估；`Transcript` 仍无时间戳 | **不设为默认**；仅可作为用户显式 opt-in 的备选（需先评估条款/隐私） |
| D. 本地 faster-whisper / whisper.cpp | 官方 README 已在 `sources.md` 记录；本机无 torch/whisper/faster-whisper；Python 3.14；无系统 ffmpeg 但有 imageio_ffmpeg；无 GPU 假设来自旧环境记录 | 需要词级/段级时间戳、完全离线且愿意承担安装维护 | 需用户自装 Python 包/二进制 + 数百 MB–数 GB 模型；3.14 兼容性/CPU 速度未验证；不能进包默认依赖 | **不作为第一版**；若试点证明段级时间戳不够，再单独立项评估 |
| E. 用户 HTTP 端点（如 BM168M） | 旧文档仅有准备指南，设备未配置未实测 | 用户已有局域网推理服务 | 需用户自建服务；接口形态未定 | 仅留扩展位，不作默认 |
| F. 用户提供字幕/转写稿 | 已支持（`rd_video` 可用提供转录） | 高准确度要求、版权/隐私敏感 | 需要人工成本 | 永远保留的零风险备选 |

## 4. 如果立项，建议的最小试点范围与验收门槛

**范围（仅在批准后）**：
1. `src/adapters/media.js` / `rd_video` 增加可选 `asr: host` 分支：当平台字幕覆盖不足或缺失，且用户显式开启时，用 ffmpeg 转成 16 kHz 单声道 WAV，切成 30–60 秒段；逐段调用宿主 `speechToText.resolve/transcribe`；回填每段的 `tStart/tEnd`（段边界，不伪造更细时间戳）。
2. 结果必须标注：`automatic: true`、`provider: 'sensevoice-local'`、`language`、`segmentCount`、`coverage`、`asrUnreviewed`、失败段列表；引用时定位到 `tStart–tEnd` 段范围，不当作人工校对逐字稿。
3. 静音/音乐段：优先送入 provider 前做能量/VAD 门禁，或对空结果/明显重复做 flags；不把噪声段当有语音。
4. 默认仍 `asr: off`；`rd_capability` 显式显示 provider 与准备状态；无 provider/无 ffmpeg/超限则返回明确的 `unsupported`/失败原因。

**试点验收门槛（建议值，需你确认）**：
- **样本**：2–3 个公开视频（或你提供音频）：1 个中文、1 个英文、1 个字幕缺失/覆盖不足；每个含有人工可核对的原文片段。
- **覆盖**：所有非静音语音段都有转写，且无未解释的长空洞；静音/纯音乐段不产生大段无关文本（幻觉门禁）。
- **准确度**：对照人工校对片段，中文 CER、英文 WER **建议 ≤15%**（先以人工抽检的 20 个短句为准，不引用未经核实的通用 benchmark）。
- **定位诚实性**：每个引文只标所属段 `[tStart,tEnd]`；不声称逐字时间戳；若必须精确到秒，则试点判为不满足，需要另行评估带词级时间戳的后端。
- **延迟/资源**：记录首次准备耗时、每段推理耗时、内存占用；不把 `standby` 当 ready；首次准备失败或超 10 分钟则停止试点并报告。
- **失败即停**：若试点达不到门槛，保持 `asr=off/unsupported`，不把 ASR 写进默认链路。

## 5. 建议你做的决定

1. 是否同意先做上述 **小试点**（默认关，`asr=host` 显式开启，用 `sensevoice-local`；不接云、不装 Whisper）？
2. 若同意，是否接受"**段级时间戳**（30–60 秒段范围）+ 机器转写未校对"作为视频引用的边界？若你要求逐字/逐秒级时间戳，请直接说明——那需要重新评估后端，不是本试点能承诺的。
3. 英文视频是否也接受 `sensevoice-local` 先试，还是只对中文视频启用？

> 在你同意前，不修改 `rd_video` 的 ASR 行为、不准备模型、不调用 `speechToText.transcribe`。本轮只增强了 `rd_capability` 的只读 provider 信息展示（属于诊断，不代表 ASR 已接线）。
