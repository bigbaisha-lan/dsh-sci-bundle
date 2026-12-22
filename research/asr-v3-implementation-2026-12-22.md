# ASR v3 实现记录：本地 faster-whisper 后端 + 视频论点卡 P0 修复

> 日期：2026-12-22。范围：`research-desk/src/adapters/asr*.js`、`asr_worker.py`、`media.js`、`capabilities.js`、`src/host/media-writing-tools.js` 及对应 `asr*/media*` 测试。**未修改** `src/host/index.js`、`cordis.patch.yml`、README/skills；配置接线由 lead 统一完成。

## 1. 已实现

### 1.1 可选本地 faster-whisper 后端

- 新增 `src/adapters/asr-faster-whisper.js` 与 `src/adapters/asr_worker.py`；`asr.js` 保留宿主回退并重导出本地门面。
- 配置读取（由 lead 透传到 `cfg`）：`cfg.asr` 接受 `'faster-whisper'`，`'local'` 是别名；`cfg.asrPythonPath` 指向隔离解释器；`cfg.asrModelPath` 指向**具体**本地 CTranslate2 模型目录；`cfg.asrLanguage` 默认 `auto`，显式 `zh` 才加简体提示；`cfg.asrTimeoutMs` 默认 30 分钟。
- **不自动下载/安装**：预检只检查路径、模型必需文件（`model.bin/config.json/tokenizer.json/vocabulary.txt`）与解释器内 `faster-whisper` 元数据、VAD 资产是否存在；不实例化模型、不启动 worker。实际运行 `local_files_only=True`，环境带 `HF_HUB_OFFLINE=1/TRANSFORMERS_OFFLINE=1`。缺失模型时 `inspectLocalAsr` 返回 `partial/model-not-found`（或 `model-not-configured`/`model-incomplete`），`transcribeWithFasterWhisper` 在任何下载之前返回 `unsupported`，不调用 `yt-dlp`/worker，也不静默回退 `host`。
- worker 固定：`vad_filter=True`、`word_timestamps=True`、`condition_on_previous_text=False`、`hallucination_silence_threshold=2.0`，消费生成器一次；`language=zh` 时 `initial_prompt='以下是简体中文普通话的转写。'`。中文/数字/专名仍按引擎原样输出并标低置信，不宣称保证精准。
- Node 仅用内置模块；worker 通过 stdout 返回 JSON，stderr 仅诊断，限长/超时/取消可显式返回 `timeout`/`error`；结果上限 64 MiB。原有 45s 宿主分段逻辑保留作 `host` 后端。
- 词级元数据：段含 `tStart/tEnd/text/source/words[{tStart,tEnd,text,probability}]`、`confidence`、`lowConfidenceReasons`、`avgLogProb/noSpeechProb` 可选。整体 `wordTimestamps=complete|partial|none`；仅当每个返回段都含引擎 words 且输出未截断时，卡片才标 `timestampPrecision='word'` 与 `asr-word-timestamps`。部分/截断降级为 `asr-word-timestamps-partial` + `asr-segment-timestamps` + `asr-transcript-truncated`。低置信 → `asr-low-confidence`；去重 → `asr-deduplicated`。
- 防重复：连续 normalized 文本相同的段（长度 ≥4）丢弃后续重复；单段短句连续重复 ≥4 次（或 3 次+第四个 75% 以上）收敛为一个单元；计数写入 `asr.dedupe`。VAD 是静音硬门禁，静音返回 `empty/no-speech-after-vad`、无 segments/words。
- 长音频：worker 单次处理完整本地音频，使用 faster-whisper 原生分窗与 VAD，不再由 Node 切成 45s；默认 30 分钟超时可在配置加大，支持 `signal` 取消。每次转写重新加载模型（冷启动约 0.3–1.0s 在本机实测）。

### 1.2 接入 `rd_video`

- `asrRouteFor` 仅 `op=pack && 无字幕 && asr=faster-whisper/local` 返回 `'faster-whisper'`；`probe` 永不触发下载/转写；非空字幕仍绝对优先（含部分字幕，当前策略不变）。
- `rd_video(op=pack)` 从本地 worker 取 `segments/words/meta`，`transcript.source='faster-whisper-local'`、`machine:true`、`backend:'faster-whisper'`；`result.asr` 保留完整 envelope（`attempted/used/status/reason/backend/engine/language/languageProbability/inferenceSeconds/modelLoadSeconds/audioSeconds/vad/wordTimestamps/segmentsTotal/wordsTotal/lowConfidenceCount/dedupe/note`；失败含 `detail`/`missing`/`timeoutMs`）。
- 字幕/探针主动跳过不再标 `asr-unavailable:unknown`：`asrInfo.reason` 为 `subtitles-priority` 或 `asr-only-on-pack`；真正 ASR 不可用才加 `asr-unavailable:<reason>`；VAD 空结果加 `asr-empty:no-speech-after-vad`。`probe` 无字幕时加 `asr-probe-skipped:<reason>`。
- 输出截断：每卡最多 200 段、2000 词；`transcript` 带 `segmentsTotal/segmentsReturned/wordsTotal/wordsReturned/wordsTruncated/truncated`，截断显式标记，不伪装完整词级。
- `rd_capability` 新增 `capabilities.asrLocal`（`ok/partial/unsupported`、`machineReady`、`ready/status/reason/missing/engineVersion/model/hint`），并在 `asrHost` 标明非 host 模式未选中。探测不加载模型、不转写。`probeCapabilities` 现在允许不传 `ctx`。

### 1.3 视频论点卡 P0 修复

- **无转录不产出 claim/supports/steps**：`buildArgumentCards` 只有在 `transcript.available` 时才生成 `claim/supports/steps`；无转录时 `claim:null, supports:[], steps:[]`，并加 `claim-suppressed-no-transcript`（若传了 claim）。raw frames 仍保留供人工查看，但 `counts.framesWithProves=0`。
- **帧真实保存**：`frameStatsAt` 新增 `framePath` 选项，统计成功后再用 ffmpeg 保存 `scale=960:-2` JPEG；保存失败视为该帧提取失败。路径为 `<session cwd>/.desk/rd-video/frames/<url sha1 前16位>/frame-<t>.jpg`，绝对路径写入 `frames[].framePath`、`supports[].framePath`、`steps[].framePath`，render 也显示。被 gate 拒绝的帧同样保留 `framePath`。
- **provesBy 默认 model**：`buildArgumentCards` 仅在显式 `human`/`vlm` 时保留，缺失/未知值一律 `model`；`rd_video` 工具入参来自模型，host 将 `args.proves[].by` 统一记为 `model`，不采信模型自称 human。模型 proves 进 supports 时加 `proves-model-asserted`。
- **字段/文档一致性**：卡片补 `chapters`（来自 yt-dlp `chapters` 或入参，经 `normalizeChapters`，字段 `{title,tStart,tEnd?}`）、`steps`（由 supports 推导 `{order,tStart,tEnd,text,frameRef,framePath?,provesBy}`）、`prerequisites`（入参清理，默认 `[]`）、`credibilityFlags`（flags 的同步副本，host 追加 flags 后重新同步）；`ytdlpProbe` 与 `probe` 返回真实 chapters，不再空数组。`note` 写明新约束。

## 2. 需要 lead 做的配置接线（不在本任务改动范围）

在 `src/host/index.js` 的 `cfg` 增加（保留现有 `asr` 默认 off）：

```js
const rawAsr = ['off', 'host', 'endpoint', 'faster-whisper', 'local'].includes(config?.asr) ? config.asr : 'off';
asr: rawAsr === 'local' ? 'faster-whisper' : rawAsr,
asrPythonPath: typeof config?.asrPythonPath === 'string' ? config.asrPythonPath.trim() : '',
asrModelPath: typeof config?.asrModelPath === 'string' ? config.asrModelPath.trim() : '',
asrLanguage: typeof config?.asrLanguage === 'string' && config.asrLanguage.trim() !== '' ? config.asrLanguage.trim() : 'auto',
asrTimeoutMs: Number.isFinite(Number(config?.asrTimeoutMs)) && Number(config.asrTimeoutMs) > 0 ? Number(config.asrTimeoutMs) : 30 * 60 * 1000,
```

`cordis.patch.yml` 增加空默认字段，避免硬编码机器路径：

```yaml
asr: off                 # off | host | faster-whisper (alias local) | endpoint
asrPythonPath: ''        # e.g. <workspace>/.venv-asr/Scripts/python.exe, never bundled
asrModelPath: ''         # e.g. <workspace>/research/asr-eval/models/faster-whisper-small
asrLanguage: auto        # 'zh' enables the Simplified Chinese prompt; auto does not know before decode
asrTimeoutMs: 1800000
```

当前工作区要真实启用时，在用户 profile 填：解释器 `C:\Users\Administrator\Desktop\插件开发\.venv-asr\Scripts\python.exe`，模型 `C:\Users\Administrator\Desktop\插件开发\research\asr-eval\models\faster-whisper-small`，建议 `asrLanguage: zh`。README、`docs/DETAIL.md`、`skills/video-to-argument/SKILL.md` 仍有过期的 “仅 host/仅 45s/仅宿主” 文案，需 lead 另行同步。

## 3. 测试与真实验证

离线单测（新增文件）：
- `test/asr-v3.test.mjs` 11 项：无配置/无模型预检不下载不转写、ready/别名/缺文件/缺 VAD/非法语言、worker 正常词级结果、VAD 静音、partial/none words、超时/失败/坏输出、路由真值表、capabilities `asrLocal`、worker 强制开关静态契约。
- `test/media-v3.test.mjs` 9 项：无转录抑制、路径/默认 model proves、steps/chapters/prerequisites/credibilityFlags、词级真实标记/截断降级、尾静音不误标 partial、帧路径、`rd_video` probe 不触 ASR、字幕优先、host 入参 by 强制 model、本地后端完整接线、VAD 空结果无 claim/supports。
- `test/asr-real.test.mjs` 6 项与 `test/media-real.test.mjs` 1 项：需显式环境变量才跑，否则 skipped；不进入默认网络/模型依赖。

已执行：

```powershell
cd research-desk
node --test "test/asr*.test.mjs" "test/media*.test.mjs"
# 25 pass / 0 fail / 6 skipped（可选真实测试）

$env:RD_MEDIA_REAL='1'; node --test test/media-real.test.mjs
# 1 pass：真实 ffmpeg 生成 testsrc.mp4；抽取 JPEG 30,734 bytes，FF D8/D9 头尾有效，std=82.51/centerStd=70.54

$env:RD_ASR_REAL='1'; $env:HF_HUB_OFFLINE='1'; $env:TRANSFORMERS_OFFLINE='1'
$env:RD_ASR_MODEL="$PWD\..\research\asr-eval\models\faster-whisper-small"
node --test test/asr-real.test.mjs   # 6 pass, exit 0, 约 16.2s
$env:RD_ASR_MODEL="$PWD\..\research\asr-eval\models\faster-whisper-base"
node --test test/asr-real.test.mjs   # 6 pass, exit 0, 约 8.0s

node --test "test/asr*.test.mjs" "test/media*.test.mjs"  # 见上；npm test 全库 105 tests / 98 pass / 7 skipped / 0 fail
node scripts/check-package.mjs       # 66 files, 655.4 KiB
node scripts/check-schema-budget.mjs # 13 tools, 9957 chars, headroom 43（rd_video 未加 schema 字段）
```

真实 small 观测（本机，CPU/int8）：`tts-zh-dev.wav` 3 段/46 词，inference 3.53s、cold load 0.91s、低置信 0；AISHELL `BAC009S0770W0259.wav` 1 段/10 词，inference 2.05s，低置信 0；`silence.wav` VAD 5s→speech 0s、0 词、`empty/no-speech-after-vad`；真实 yt-dlp 经本机 HTTP 回环下载该 WAV → worker 全链路成功（墙钟 5.77s，46 词，wordTimestamps complete）。

真实 base 观测：同两条语音分别 1 段/45 词（inference 1.24s，低置信 1，文本出现“寒暑/声明”等错字）与 1 段/10 词（低置信 1，文本“顾原的法序”明显错），静音仍为空（5s→0s）；回环全链路成功（45 词，墙钟 2.99s）。说明 base 更快但准确度更差，**应配置 small 而非 base**；低置信标记确能标出 base 的错段，但不等于人工复核。

## 4. 边界/风险

- 本实现不进行模型/包安装或下载；`.venv-asr`、模型权重仍在工作区且不入插件包。没有新增 npm 依赖。
- 无持久 worker/模型缓存；调用一次加载一次模型。无 HTTP/模型下载的网络路径验收（只有本机 HTTP 回环）；未做长视频（数十分钟）真实压力测试；输出 `segments` 200 段/`words` 2000 词封顶，超出标 truncated。`asrTimeoutMs` 是整次 worker 墙上限，不是流式进度。
- 词级时间戳来自 faster-whisper cross-attention/DTW，仍是引擎估计而非人工金标；原评测已指出时间偏差未与外部时间轴对照。VAD 只挡静音，不能消除音乐/噪声幻觉；低置信阈值（avg logprob < -1.0、noSpeechProb > 0.6、任一词概率 < 0.35）是保守启发式，未在更大样本上校准。
- 简体提示仅 `asrLanguage=zh` 显式设置时生效；`auto` 在解码前不知道语言。未接入热词/领域词典，数字与专名仍需要人工/术语表复核；不能把“高精度可选引擎”写成“保证精准”。
- 防重复只处理连续重复段与整段周期重复短句，可能漏掉 paraphrased/跨段循环；不会静默删低置信内容，只标记。
- `provesBy` 的显式 `human` 只在纯 `buildArgumentCards` 可信调用方被保留；从 `rd_video` 模型工具入参永远记 `model`。帧保存目录属于 session `.desk`，是缓存；清理后 `framePath` 失效。
