# Argument Ledger

Research Desk 是一个面向论证式学术写作的 DSH（DeepSeek Harness）插件与研究工作区：**每个判断都挂到具体段落或时间戳，每个缺口用三段式论证说明，只有人能签字确认**。它把文献检索、台账、证据核验、视频论点卡、范文结构与写作体检串成一条可追溯链路。

## 插件位置

- 插件源码与发布包：[research-desk/](research-desk/)（包名 `argument-ledger-bundle`，当前版本 **2.0.0**，MIT，零运行时 npm 依赖）
- 插件使用说明：[research-desk/README.md](research-desk/README.md)
- 设计文档：[research-desk/docs/DETAIL.md](research-desk/docs/DETAIL.md)
- 调研、规划与逐轮迭代记录：[research/](research/)（先看 [FINAL-REPORT-2026-12-21.md](research/FINAL-REPORT-2026-12-21.md) 与 [IMPLEMENTATION-STATUS.md](research/IMPLEMENTATION-STATUS.md)）
- 当前评测集（v0.1，含待人工复核标注）：[research/eval/README.md](research/eval/README.md)

## 当前能力速览

- **13 个 `rd_*` 工具**：`rd_search`（4 源检索/筛选/日志/引用核验）、`rd_snowball`、`rd_source_add`、`rd_passage_add`、`rd_claim_add`、`rd_gap_add`、`rd_library_find`（台账 + 只读 Zotero 含批注）、`rd_status`、`rd_capability`、`rd_retrieve`、`rd_video`、`rd_writing`、`rd_review`。
- **4 个技能**、**2 个人工命令**：`/sign`、`/rule`（只有人能确认主张或裁定缺口）。
- **稳健性**：搜索有限重试（429/5xx/网络错误，封顶）、GitHub token 透传、台账写锁、引用字段级核验、Zotero 本地 API 优先 + DB 副本只读降级（含批注）。
- **视频与 ASR**：`rd_video` 字幕优先 + 帧 `proves` 门禁；可选 `asr=host` 宿主本地回退默认关闭（无字幕且 provider ready 时按 45s 真实音频块转写，段级时间、机器转写标记；不接云、不自动下载模型、不宣称逐字精准）。
- **兼容性**：DSH `0.3.0-rc.4` 实测；`engines.dsh: ^0.3.0-rc.2`。版本策略：**随 DSH 更新而更新**，当前不单独升 2.1.0。

## 本地检查

```powershell
cd research-desk
node scripts/check-skills.mjs
node scripts/check-package.mjs
node scripts/check-schema-budget.mjs
node --test test/*.test.mjs
# 或：npm run check
```

M2 评测集（本地 PDF 被 gitignore；可用 `--fetch` 校验下载）：

```powershell
node research/eval/run-eval.mjs
```

最近一次检查：**62 个离线测试通过 / 0 失败**；包 52 文件 / 408.6 KiB；schema 13 工具 / 9,947 字符（2026-12-21）。

## 仓库隐私与边界

- 不提交：`_keys.local.env`、`kb/`、`.desk/`、`papers/`、`.memsearch/`、`_edge_profile/`、`_holdout/`、`research/eval/corpus/`、`_research/sources/`（见 `.gitignore`）。
- Zotero 只读（不写库、不开窗口）；ASR 默认关闭，可选 `asr=host` 宿主本地回退（需 provider ready；仅段级块边界时间、不保证逐字精准）；OCR/VLM 不支持时明确说明；不内置外部二进制和模型。
- 评测语料仅本地学术评测使用，许可证以各论文 arXiv abs 页为准，再分发前须复核。

## 许可

MIT（见 [LICENSE](LICENSE) 与 [research-desk/LICENSE](research-desk/LICENSE)）；第三方说明见 [research-desk/THIRD_PARTY_NOTICES.md](research-desk/THIRD_PARTY_NOTICES.md)。
