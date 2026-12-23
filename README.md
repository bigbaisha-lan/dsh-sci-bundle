# Argument Ledger（论证台）

面向论证式学术写作的 DSH（DeepSeek Harness）插件：**每个判断都挂到具体段落或时间戳，每个缺口用三段式论证说明，只有人能签字确认**。它把文献检索、证据台账、Zotero 只读检索、证据核验、9 平台统一检索/媒体下载、视频论点卡、本地 faster-whisper ASR、范文结构与写作体检串成一条可追溯链路。

## 插件与文档

- 插件目录（MIT，零运行时 npm 依赖，当前版本 **3.2.0**）：[research-desk/](research-desk/)（包名 `argument-ledger-bundle`）
- 使用说明与 5 分钟上手指南：[research-desk/README.md](research-desk/README.md)
- 技术参考：[research-desk/docs/DETAIL.md](research-desk/docs/DETAIL.md)
- ASR 配置：[research-desk/docs/ASR-SETUP.md](research-desk/docs/ASR-SETUP.md)
- 工作浏览器/CDP 指南：[research-desk/docs/CDP-GUIDE.md](research-desk/docs/CDP-GUIDE.md)
- 第三方软件说明：[research-desk/THIRD_PARTY_NOTICES.md](research-desk/THIRD_PARTY_NOTICES.md)
- 变更记录：[CHANGELOG.md](CHANGELOG.md)
- 实现与自查记录：[research/v3-IMPLEMENTATION-2026-12-22.md](research/v3-IMPLEMENTATION-2026-12-22.md)、[research/v3.1-REVIEW-2026-12-22.md](research/v3.1-REVIEW-2026-12-22.md)
- ASR 评测：[research/asr-eval/RESULTS-2026-12-22.md](research/asr-eval/RESULTS-2026-12-22.md)、[research/asr-eval/RESULTS-2026-12-21.md](research/asr-eval/RESULTS-2026-12-21.md)

## 新人安装（DSH 0.3.0-rc.4）

1. **DSH Desktop**：打开 **Plugins → Add plugin**，选择本仓库的 `research-desk/` 目录（先 clone 或下载 v3.2.0 tag 的源码压缩包并解压），或自行在 `research-desk/` 运行 `npm pack` 后选择生成的 `argument-ledger-bundle-3.2.0.tgz`。不要用命令行装到 `web` profile 后期待它出现在桌面端。
2. 终端/新 profile（已在隔离临时 profile 实测）：`dsh plugin --profile <profile> add <本地绝对路径>/argument-ledger-bundle-3.2.0.tgz`。
3. 加载插件不需要 API Key、模型、Python、ffmpeg 或 yt-dlp；这些是可选能力。首次在会话中调用 `rd_capability` 查看缺失项与提示。未配置 ASR 会如实报告 `unsupported`，不会自动下载模型或上传音频。
4. 插件会自动注册 13 个 `rd_*` 工具、4 个技能和 2 个人工命令 `/sign`、`/rule`。`rd_status` 为只读，不会创建 `kb/`；首次写入（`rd_source_add` 等）才创建明文 JSON 台账；`rd_claim_add` 只能写入 `proposed`，只有人能签字。
5. **npm 公共 registry 尚未发布本包**，所以 README 不提供不可用的 `npm install` 命令；请使用 Git 仓库/目录或本地 `npm pack` 生成的 tarball。`engines.dsh: ^0.3.0-rc.4`，实测 Node 24.14.0。

## 当前能力速览

- **13 个 `rd_*` 工具**：`rd_search`（4 源检索/筛选/日志/引用核验/按 queryId 回读缓存）、`rd_snowball`、`rd_source_add`、`rd_passage_add`、`rd_claim_add`、`rd_gap_add`、`rd_library_find`（台账 + 只读 Zotero 含批注，支持分页与输出预算）、`rd_status`（含证据完整性，只读不建库）、`rd_capability`（可执行诊断，含工作浏览器 live 状态与作用域工具检查）、`rd_retrieve`（9 平台搜索/读取/媒体/登录/发现）、`rd_video`、`rd_writing`、`rd_review`。
- **证据完整性**：Passage 写入 SHA-256 内容摘要；人签 Claim 绑定证据集摘要；`rd_status` 报告段落完整/旧记录/摘要不符与人签证据过期数。哈希只证明记录未被改动，不证明来源为真或引文准确；默认 `captureMethod=model-supplied`，抓取/机器转写/模型提供分开标注。
- **平台实测（2026-12-22/23）**：9 个平台：GitHub、YouTube、B站、Vimeo 公开读取；X/Douyin/Facebook 登录后搜索+详情；TikTok 公开 `/discover` 搜索回退+详情+公开 MP4 媒体；微信公众号文章按 URL 读取（Sogou 搜索已移除）。**YouTube 媒体已修复并实测**：用 yt-dlp 2026.12.12 默认客户端 + 专用 profile 授权 cookie + FFmpeg 合并，成功下载 475,989 字节有效 MP4（早先 403 是插件固定旧客户端列表与仅选复用流所致）。小红书/知乎/微博/快手已按用户要求移除。
- **ASR**：本地 faster-whisper（离线、VAD、词级时间戳、置信度/截断标记）；`small` 在固定 AISHELL-1 20 条真人样本平均 CER 7.67%，`large-v3-turbo` 同口径 **2.55%**（即每 100 字约 2–3 个错字，small 约 7–8 个，是明显且可复现的提升，但仍是小样本机器转写，不保证所有视频）；支持 `asrPrompt` 初始提示与 `asrHotwords` 热词偏置；模型仍需用户自行下载，默认不随包分发。
- **缓存与隐私**：`.desk/searches` 最多保留 10 个 per-query 快照；媒体/帧按 `artifactRetentionDays`（默认 7 天）自动清理；yt-dlp 的 `.info.json/.part` 与临时 cookie、ASR 临时音频均自动删除；审计日志、`kb/` 与专用浏览器 profile 不会自动删除，用途在 README Privacy 说明。
- **安全边界**：所有工具在入口校验参数类型/枚举/未知字段；记录 ID 与综述 slug 有路径字符约束；全文/通用网页抓取拒绝本机、私网、链路本地与逐跳重定向到内网；curl/Python 回退不把代理凭据或授权头放进 argv，下载有字节上限；yt-dlp 以 `--ignore-config` 与 `--` 分隔 URL，子进程使用最小环境变量与进程树终止、当前用户专有临时 cookie；专用工作浏览器用 marker+PID+命令行绑定验证属于本插件 profile；不回传/不记录 cookie 值，不绕过登录、验证码或地区限制。
- **写锁与审计**：台账/搜索日志/综述/媒体写入使用带心跳的目录锁，死 PID 或心跳过期可恢复；损坏的 `search_log.json` 会保留 `.corrupt` 副本并报错，绝不静默清空；PRISMA 手工日志单独标记且不计入自动识别数，重复别名只算一条，冲突给出报告。

## 本地检查

```powershell
cd research-desk
npm run check
# 可选真实引擎/媒体测试（需本机隔离 venv、模型、ffmpeg、yt-dlp）
$env:RD_ASR_REAL='1'; $env:RD_MEDIA_REAL='1'
node --test test/asr-real.test.mjs test/media-real.test.mjs
```

`npm run check` 在源码检出运行；打包后的插件只包含运行所需文件，不包含 `test/` 与 `scripts/`。实际发布物清单与安全扫描结果以 `npm pack --dry-run` 为准（`check-package` 已内置该断言）。

## 仓库隐私与边界

- 不提交：`_keys.local.env`、`kb/`、`.desk/`、`.venv-asr/`、模型权重、`_edge_profile/`、专用浏览器 profile（位于 `$DSH_HOME/argument-ledger/work-browser`）、`_holdout/`、`research/asr-eval/models/`、评测语料等（见 `.gitignore`）。
- Zotero 只读，不写库、不开窗口；OCR/VLM 不内置；不内置外部二进制和模型；不发送遥测。
- 第三方可选软件与网络服务各自受其许可/条款约束；见 [THIRD_PARTY_NOTICES.md](research-desk/THIRD_PARTY_NOTICES.md)。

## 许可

MIT（见 [LICENSE](LICENSE) 与 [research-desk/LICENSE](research-desk/LICENSE)）。
