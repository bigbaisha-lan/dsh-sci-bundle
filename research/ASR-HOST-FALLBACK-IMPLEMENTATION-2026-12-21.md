# ASR 宿主本地回退：实现记录（2026-12-21）

> 依据用户方向：同意 1–4 降级顺序（平台字幕 → 用户登录态/章节 → 用户提供转写 → ASR）；对无字幕视频希望音频转写 + 视频图像结合更完整。本次**只实现可选宿主本地 ASR 回退的基础设施**，不安装模型、不调用云端、不宣称"保证精准"。

## 已实现

- 新增 `src/adapters/asr.js`：
  - `inspectHostSpeech(speech)`：读取 `speechToText.snapshot()/listProviders()`，**只接受 `host-local`**（优先 `sensevoice-local`）；云 provider `deepseek-asr` 被明确排除。
  - `transcribeChunks(...)`：按真实 WAV 分块顺序调用宿主 `speech.resolve` → `speech.transcribe(spec, AbortSignal)`；每段 `tStart/tEnd` 由**实际音频块时长 + provider 返回的 `audioSeconds`**累计得出；失败块记录 `failures` 且不编造文本；空文本不生成 segment。
  - `transcribeWithHostAsr(...)`：
    1. provider 不是 `ready`（例如本机 `sensevoice-local` 目前 `standby`）→ 返回 `provider-not-ready`；**不调用 prepare、不下载模型、不调用 resolve/transcribe**。
    2. provider ready 时：用 `yt-dlp` 下载 `bestaudio` → `ffmpeg` 转 16 kHz mono PCM16 WAV 并按 **45s** 分段 → 逐块调用宿主 `speechToText` → 清理临时目录。
    3. 返回显式 envelope：`{attempted, used, status, reason?, providerId, phase, chunkSeconds, chunksTotal, chunksTranscribed, failures?, segments?, note?}`。
- `rd_video`（`src/host/media-writing-tools.js`）：
  - 仅在**平台字幕为空且 `cfg.asr === 'host'`** 时调用上述回退；有字幕绝不重复调用 ASR；**默认 `cfg.asr === 'off'` 时行为不变**。
  - 若 ASR 使用成功：`transcript.source='host-asr'`、`machine:true`、`timestampPrecision:'chunk-boundary-segment'`、`asrPartial`；flags 增加 `asr-machine-transcript`、`asr-segment-timestamps`（部分转写另加 `asr-partial`）。
  - `op=probe` 的 `transcript.segments` 为 ASR 段；`op=pack` 用这些段做 `candidateTimes` 与文本证据，帧仍需 `proves` 才进 `supports`；结果带 `asr` envelope 便于审计。
  - 若 `asr=endpoint`，明确返回 `endpoint-not-implemented`（本次未实现外部端点）。
- `buildArgumentCards`（`src/adapters/media.js`）：支持 `transcriptSource:'host-asr'`，输出机器/段级时间字段与 `asr-*` flags；不把 ASR 段误标为 caption cue。
- `rd_capability`（`src/adapters/capabilities.js`）：`asrHost` 现在反映开关状态（off / host ready / host not ready / endpoint 未实现），并保持只读探测；默认显示 `ASR is off by default ... set asr=host ... only ready host-local provider ... never cloud ... chunk boundaries (45s), not word-level`。
- `rd_video` 工具描述由 `ASR off` 改为 `ASR opt-in`（schema 13 工具 / 9,947 字符，仍在 10,000 以内）。

## 未做 / 边界

- **未安装/准备模型、未实际转写任何音频**：本机 `rd_capability` 仍显示 `ASR：off`，`sensevoice-local` 仍为 `standby`；当前 profile 的 `asr` 仍是 `off`。
- **不是逐词级时间**：宿主 `Transcript` 契约只有 `{text, audioSeconds, inferenceSeconds}`；本实现的 `tStart/tEnd` 是 45s 真实音频块边界（按 provider 返回的实际秒数累计），不能标成逐词时间；专名/数字/低置信内容需人工或帧复核。
- **不保证精准**：宿主 SenseVoice 准确率未做对照测量；若要"保证精准"级引用，仍需更高精度后端（faster-whisper/WhisperX 等，需安装/对照验收，见 ADR）或人工复核。
- 不接 `deepseek-asr` 云；不调用 `speechToText.prepare` 自动准备模型（避免工具调用偷偷下载 954MiB/占用内存）。
- 某块失败时：其他块仍保留并标 `partial`、记录 `failures`；全部失败则 `used:false` + `no-transcript`（不编造时间戳）。
- `endpoint` 配置仍保留但未实现。

## 测试

新增 `test/asr.test.mjs`（4 项）：
1. 只选 `host-local`，cloud 被排除；standby/ready 状态正确；
2. `transcribeChunks` 的真实块边界时间累计（含一块抛错后仍按实际时长推进、后续块继续）与 failures；
3. provider `standby` 时 `transcribeWithHostAsr` 不调用 resolve/transcribe、不触发下载（provider-not-ready）；
4. `buildArgumentCards` 对 `host-asr` 标注 machine/chunk-boundary 与 flags，不误标 caption-partial。

全套：**62 通过 / 0 失败**（原 58 + 新 4）。`check-package` **52 文件 / 407.8 KiB**（更新 README 后以当次为准）；`check-schema-budget` **13 工具 / 9,947 字符**（headroom 53）。

## 启用方式（待你决定/准备模型后）

1. 在 DSH 语音/ASR 设置里准备并加载 `sensevoice-local`（或未来更高精度本地 provider），使其 phase 变为 `ready`。
2. 把 profile 中 `research-desk` 行的 `asr` 改为 `host`（默认保持 `off`）。
3. 对无字幕视频调用 `rd_video`；若 provider 尚未 ready，会明确返回 `provider-not-ready`，不会下载模型。
4. 若要求词级/高精度，不要用本段级回退作为最终引用；走后续 faster-whisper/WhisperX 评估或人工复核。
