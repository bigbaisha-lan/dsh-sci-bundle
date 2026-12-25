# 发布前全面体检报告（2026-12-25）

结论：**通过，可发布给朋友使用**。版本统一为 `v3.6.1`（在 v3.6.0 功能版基础上补齐发布配置、文档与打包清洁度）。

## 1. 9 平台每轮实测
- 用户完成 Vimeo 人工验证后执行两轮 `node research/probes/platform-round.mjs`：
  - 第 1 轮：8/9（Vimeo 搜索仍偶发一次 Cloudflare 质询，详情 oEmbed 正常）
  - 第 2 轮：**9/9 PASS，退出码 0**
  - 通过明细：GitHub（REST）、YouTube、Bilibili、X、抖音、TikTok（公开发现页）、Facebook、Vimeo 搜索+详情；微信文章按 URL 读取（设计上无搜索）。
- 诚实边界：Vimeo 的 Cloudflare 质询按 IP/风控间歇出现，不能由插件保证永不触发；触发时秒级返回 `blocked/human-verification` + 恢复动作，不绕过、不伪造。探针保留严格退出码。

## 2. 分层全模态实测（Bilibili BV1LiUfzYEUT，60 s）
```
L0 ok · L1 字幕 empty(0) · L2 ASR ok[route=zh/faster-whisper-small]
L3 时间 word-aligned(wav2vec2-ctc, words=201)
L4 帧 8 / OCR rapidocr / VLM ok(4, host-llm: workbuddy/hy4flash-free 免费档)
L5 融合 faster-whisper-local
```
- 英文单独实测：YouTube `jNQXAC9IVRw` `word-aligned(wav2vec2-ctc, words=26)`。
- 免费 VLM 可选：`vlmBackend=auto|host-llm|ollama|transformers|off`，`vlmPreferFree=true` 优先 `workbuddy/hy4flash-free`；反代运营提示行已过滤。

## 3. 离线与打包体检
- `npm run check`：skills 同步、package ok、schema 预算内、**167 tests，160 pass，0 fail，7 skipped**（真实 ASR 测试）。
- `npm pack --dry-run`：58 个文件、247,575 B 压缩包；**剔除了 `src/adapters/__pycache__/*.pyc`**（package.json `files` 增加 `!**/__pycache__` 与 `!**/*.pyc`）。
- 无硬编码本机绝对路径进入源码；`.gitignore` 已排除 `.venv-asr/`、`.desk/`、`kb/`、`research/asr-eval/models/`、`_keys.local.env`；`.git/info/exclude` 排除 `research/usage-audit/`。

## 4. 发布配置与文档修正
- `cordis.patch.yml` 补齐全部可选多模态配置默认值（`ocrPythonPath`、`asrZhModelPath`/`asrEnModelPath`、`asrLanguageRoute`、`alignPythonPath`、`asrAlignModelDir`/`asrEnAlignModelDir`、`vlmBackend`/`vlmPreferFree`/`vlmProvider`/`vlmModel`/Ollama/transformers 字段）。
- `src/host/index.js` 补上 `asrEnAlignModelDir` 配置解析（此前仅从本地 env 读取）。
- `README.md` 配置表补齐新字段并链接新安装说明；`docs/DETAIL.md` 删除过时的「No OCR or local vision model」，补充 `mode=ocr`、会话健康、双语对齐、免费 VLM 与 2026-12-25 的 9/9 实测；`docs/CDP-GUIDE.md` 更新 `platformHealth` 说明；`THIRD_PARTY_NOTICES.md` 更新到 v3.6 并补充 OCR/CTC/VLM 可选项许可。
- 新增 **`docs/RELEASE-NOTES.md`**：面向朋友的分步安装、首次登录、可选本地依赖、典型用法、隐私与边界、自检命令（随包发布）。

## 5. 交付清单
- 版本 `3.6.1`，README/CHANGELOG/DETAIL/RELEASE-NOTES 与 `cordis.patch.yml` 一致。
- DSH 重载 `application: applied, warnings: []`，`rd_capability` 全项符合本机实测。
- 提交并推送 `origin/master` + tag `v3.6.1`。
