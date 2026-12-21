# Research Desk v2 实施与验收记录

对应蓝图：`research/v2-blueprint.md`；实现目录：`research-desk/`（包名 `research-desk-bundle`，版本 2.0.0）。
记录日期：2026-12-15；2026-12-21 复核并纠偏（见文末“2026-12-21 复核（M0 收口）”）。**口令/密钥/登录态一律不在此文档中**。

## 交付物

| 项 | 状态 |
|---|---|
| 单 bundle（顶层 `engines.dsh ^0.3.0-rc.2`，零运行时 npm 依赖） | 已交付，`plugin_manager install_bundle` 成功并 live 激活 |
| 13 个常驻工具（4 写 + `rd_status` + `rd_library_find` + `rd_capability` + `rd_search` + `rd_snowball` + `rd_review` + `rd_retrieve` + `rd_video` + `rd_writing`） | 已注册并在真实宿主会话调用成功 |
| `/sign` `/rule` 人签 command | 已注册；离线测试验证只有 `by:'human'` 可签/裁；**2026-12-15 真实会话由用户触发成功**（claim verified、gap rejected；见下） |
| `rd_status` toolview + locale + icon + 4 个 bundled skills | 已注册；live client 槽位 occupants 显示 `rd_status` active（registrant `Nv`）；会话日志 tool/result 带 `meta.rd_status`；源码 dispatch 已核对；**真实页面展开截图待确认**（Desktop 默认折叠工具过程） |
| `rd_search` 4 源 + 去重 + 可见过滤 + `.desk` 日志 + `rd_review` PRISMA | 真实网络查询验证（见下） |
| `rd_retrieve` 公开层 + 宿主发现/搜索 + 可选 CDP 用户会话 | 真实平台探针验证；CDP 用 headless Edge 实机验证读取可见文本 |
| `rd_video` probe/pack + 帧门禁 + `proves` | 真实 YouTube 视频验证（61 段字幕，覆盖 99%；2 帧抽检；无 proves 的帧不进 supports） |
| `rd_writing` dissect/check/review/prepare | 3 篇真实 PDF TOC 验证；`prepare` 无人签主张时拒绝 |
| Zotero 只读（`rd_library_find(source=zotero)`） | 已接；本机 Zotero 未运行 → `unsupported` 明确提示 |
| 文档单一源（skills/*.md 生成 + drift 检查） | `check-skills.mjs` 通过 |
| 打包检查（无密钥、无 kb/.desk、无大文件） | `check-package.mjs` 通过：43 文件 / 323.6 KiB（2026-12-21） |
| 离线测试 | 33 通过 / 0 失败（`node --test test/*.test.mjs`，2026-12-21 新增 4 项 host contract） |
| Git 提交 | 6 个提交（7280aef、2394c98、b508ae2、b9c1d6e、d248da9 等） |

## 关键设计决定（实现时确定，需写进后续文档）

1. **包名改为 `research-desk-bundle`**：desktop profile 对旧包名 `@research-desk/bundle` 存在残留解析（`插件开发\src`），安装旧名时会报 `failed to import`。改名后同名工具、skills、locale namespace（`research-desk`）不变。
2. **工具输出统一过 lossless JSON 清洗**（`tool-kit.js`）：DSH 会拒绝任何不能无损 JSON 往返的工具返回值（实测 `value is not lossless JSON` 错误）。`toLosslessJson` 丢弃 undefined、非有限数转 null、Date 转 ISO、去环。
3. **OpenAlex `ids` 解析修正**：`Object.values(w.ids)` 取 arXiv id；不再用无效的 `.values?.()`。
4. **`rd_retrieve(mode=search)`** 把 L0 发现委托给宿主工具（`platform_search`/`web_search`，同一 Agent 工具作用域），返回候选 URL；不再重写搜索引擎。`mode=discovery` 报告宿主工具存在情况。
5. **CDP 用户会话**：`scope=user-session` 走 `src/adapters/cdp.js`——默认拒绝，host 必须在 `cdpAllowHosts` 逐字列出；找精确 URL 标签页（或同 host 已开标签）；只执行 `Runtime.evaluate` 读取 `document.title/location.href/document.body.innerText`，不读 cookie/storage，不点击不导航。端口未开/无标签/非允许 host 分别返回 `unsupported`/`login_required`/`blocked`。
6. **Zotero 只读**接入 `rd_library_find(source=zotero)`（不新增第 14 个工具；原 `rd_library_find` 扩展 `source` 枚举）。
7. **`rd_video` 帧抽取实际链路**：ffmpeg 检测顺序 `PATH → imageio_ffmpeg`（`findBinaries`）；YouTube 先 `yt-dlp -g` 解析直链（格式选择器回退：`160 → 133 → 18 → worst[height<=240][vcodec!=none] → best[height<=240] → best`，因本机无 deno JS runtime 时只有部分格式可解），再 ffmpeg 抽帧。本机无系统 ffmpeg，但 imageio_ffmpeg 可用。
8. **ASR 未接线**：宿主 `speechToText` 有 2 个 provider，但 `Transcript` 无时间戳；按蓝图原则不伪造时间戳，`rd_capability` 报 `unsupported` 并给提示；`rd_video` 只用字幕。
9. **`rd_library_find` 返回**新增 `source`（ledger/zotero）、`status`、`note` 可选字段；ledger 路径不带 status（schema 允许省略）。
10. **YAML patch 配置**仍为 `kbDir/registerSkills/cdpPort/cdpAllowHosts/asr`；CDP 默认 `[]` 关闭。

## 真实验证（2026-12-15，本机）

- **搜索**（经 `NODE_USE_ENV_PROXY=1` + Clash `http://127.0.0.1:7897`）：
  - OpenAlex 无 key → `rate_limited / daily_budget`；Crossref、arXiv、Europe PMC → `ok`（各 3 条）。
  - `rd_search(op=search)` 实际一次：`status=partial`，`failures` 含 openalex 429、europepmc timeout；records 6；日志写入 `.desk/search_log.json`。
  - `rd_review(op=init/log/screen/status/figure)`：`status` 重算 4 行日志 → 2 完整行、2 partial 行排除；`figure` 返回 SVG。
  - OpenAlex：2026-12-15 共享额度曾耗尽（429）；用户随后申请并激活免费 key（`_keys.local.env` 中的 `OPENALEX_API_KEY`，不输出值）。2026-12-21 复核 `/rate-limit` 200、`daily_budget_usd=1`、`daily_used_usd=0`，`works?search=...` 200。
- **检索平台探针**（代理下）：
  - GitHub API：2026-12-15 因匿名 60/h 配额被检查用尽（remaining 0，reset 已过但未恢复）→ 返回 `auth_required` 并附 reset 时间（诚实、不崩）。2026-12-21 直接复核：`/rate_limit` 200（匿名 60/h 已恢复）；Search API 10/min 仍有 403，属于搜索限额。
  - YouTube watch 页：`ok`，标题/正文 2535 字符。
  - Bilibili view：`ok`，标题/简介 94 字符，字幕列表空（需登录/yt-dlp）。
  - X 单帖 oEmbed：`ok`，标题/文本。
  - 通用网页原生 fetch 不走系统代理 → `error`，说明提示配置宿主 `web_fetch`；宿主 `web_fetch` 通过 `rd_retrieve` 实机调用返回 example.com 文本 `ok`。
- **CDP**：启动 headless Edge（临时 profile，`--remote-debugging-port=9223`），`cdpAllowHosts:['example.com']`，`rd_retrieve(mode=url, scope=user-session)` → `ok`，读到 example.com 的可见文本（Cloudflare 验证页 113 字符，说明读到的是当时真实页面）；非允许 host → `blocked / host-not-allowed`；无端口 → `unsupported / cdp-unreachable`。测试后关闭 Edge 并删临时 profile；`9223` 已无监听。
  - 注：用户机器上原有一个遗留的 9333 DevTools 端口（一个 2026-11 的测试标签页 + 同步确认对话框）；未动它，也不建议使用。
- **视频**：`rd_video(op=probe)` 对 `https://www.youtube.com/watch?v=dQw4w9WgXcQ` → `ok`，213s，61 段字幕，coverage 0.992；`op=pack`（`frameTimes:[30,90]`，`proves` 只给 30s）→ 2 帧均通过门禁（std 56.67/29.59 与 73.57/59.41），supports 仅 1 条（30s），90s 帧无 proves 不进 supports；flags 空。
- **写作**：`rd_writing(op=dissect)` 对 `_holdout/{1706.03762,1810.04805,2005.14165}.pdf` → 3 篇成功（<5 篇，按规则提示"仅作参考"），56 节，页号均 >0，角色分布 {introduction:3, methods:1, results:4, conclusion:2, limitations:1, related-work:1, other:44}。修复了 Windows Python stdout GBK 导致 `UnicodeEncodeError` 的 bug（强制 `PYTHONIOENCODING=utf-8`）。
- **宿主 live 调用**（通过子代理在真实会话调用）：
  - `rd_capability` → 返回台账路径 `C:\Users\Administrator\Desktop\插件开发\kb`，ffmpeg/imageio、yt-dlp、python、pymupdf `ok`；ocr/vlm/asrHost/cdp/zotero `unsupported`；hostTools 列出 platform_search 等。
  - `rd_status` → 空台账状态渲染正常。
  - `rd_library_find(source=zotero)` → `unsupported`（Zotero 未运行）并提示.
  - `rd_retrieve(mode=discovery)` → 列出宿主工具；`rd_retrieve(mode=url, scope=public)` → 通过宿主 web_fetch 取到 example.com。
  - 修复：此前一次 `rd_retrieve(user-session)` 因旧进程内旧代码返回 undefined 字段触发 `value is not lossless JSON`；已加 `toLosslessJson` 包装并重载 bundle（`plugin_manager set_bundle`）后 live 调用恢复，非允许 host 返回 `unsupported`（当时未配允许 host）。
- **schema 预算**：13 个工具，OpenAI 风格 compact 序列化 **9,944 字符**（≤10,000）；pretty 形式更大，模型实际请求按 compact 估计。

## 已知限制（未完成/未验证，不粉饰）

1. **人签命令 live 已验证，但缺真实 UI 自动化测试**：2026-12-15 用户真实会话触发成功——`clm_01m9wh7y70_rakvz2 → verified`（signedBy human）、`gap_01m9wh802g_dhkbs9 → rejected`（ruledBy human）；`kb/events.jsonl` 记录 `by:human`。2026-12-21 新增 `test/host-contract.test.mjs`，对 `commands.register` 的 `/sign`、`/rule` handler 做 mock 测试（human 权威、事件、not-found、非法参数）。真实 UI 路由以用户实际使用为准。
2. **toolview 视觉渲染待用户确认**：live client 槽位 active、会话日志 tool/result 带 `meta.rd_status`、`ToolCallTree` keyed dispatch 已核对；Desktop 默认 Work details=标准会把工具过程折进“已完成，用时 X 秒”组——需展开该组（或设为 Verbose/完全展开）后截图确认。视图在 `preparing`/`start` 阶段返回空（仅结果卡），是否补占位行待定。
3. **Zotero DB-copy 降级未实现，真实 Zotero 运行态未测**：仅本地 API（127.0.0.1:23119）；Zotero 未运行时明确 `unsupported`。
4. **ASR 未接入**：按时间戳可信原则停止；仅有字幕/用户提供转录。
5. **锁/并发**：单写者；无跨进程锁（README 已写明）。
6. **OpenAlex key**：已配置（2026-12-15 申请并激活，`_keys.local.env` 的 `OPENALEX_API_KEY`，不入库/不输出）；2026-12-21 复核有效（$1/天）。
7. **GitHub 检查时 403**：2026-12-21 复核匿名 REST `/rate_limit` 200（60/h 已恢复）；Search API 10/min 仍有限，插件路径未重测。
8. **`rd_search` 部分失败时不重试**：符合蓝图"每源独立失败、partial 不入 PRISMA"。
9. **更新安装 / DSH 版本**：改代码后需重载 profile（`plugin_manager set_bundle` 或重启）；本实现通过 `set_bundle` 已让最新代码生效（live 调用确认）。2026-12-21 当前运行版本为 **DSH 0.3.0-rc.4**（原记录 0.3.0-rc.2）；`rd_status`、`rd_capability` 在 rc.4 真实会话调用成功，完整回归待做（M0）。
10. **测试数**：33 项离线测试全绿（2026-12-21；含新增 host contract 4 项与 schema 预算检查）；活契约探针（真实网络/浏览器）是显式手动步骤，不在 `npm test` 内。

## 复现命令

```powershell
cd C:\Users\Administrator\Desktop\插件开发\research-desk
node scripts/build-skills.mjs
node scripts/check-skills.mjs
node scripts/check-package.mjs
node scripts/check-schema-budget.mjs
node --test test/*.test.mjs
# 或：npm run check（skills + package + schema + test）
```

安装/重载：`plugin_manager install_bundle` 指向本目录（包名 `research-desk-bundle`），必要时 `plugin_manager set_bundle` 触发重载。

## 2026-12-21 复核（M0 收口）

依据：[SELF-REVIEW-2026-12-21.md](SELF-REVIEW-2026-12-21.md)；详细命令/输出见 [M0-VERIFICATION-2026-12-21.md](M0-VERIFICATION-2026-12-21.md)。

- **运行时**：当前 DSH 版本 **0.3.0-rc.4**（原记录 0.3.0-rc.2）；`rd_status`、`rd_capability` 在本会话调用成功，工具已加载。
- **离线检查**：`check-skills` 同步（4 技能）；`check-package` 43 文件 / 323.6 KiB；**新增 `scripts/check-schema-budget.mjs`** → 13 工具、紧凑 schema **9,944 字符**（预算 10,000，余量 56）；`node --test test/*.test.mjs` → **33 通过 / 0 失败**。
- **新增自动化**：
  - `test/host-contract.test.mjs`（4 项）：最小 profile（仅 tools）加载 13 工具与预算；`/sign` `/rule` 与 4 技能注册；命令 handler 以 human 权威签/裁并写 events；`rd_status` 的 `presentationMeta`（toolview 消费的 `meta.rd_status`）与文本 render。
  - `scripts/check-schema-budget.mjs`：固定工具名单 + 13 工具 + ≤10,000 字符硬校验，已并入 `npm run check`。
  - 既有单测（`contracts-ledger`、`flows-media`）补充临时目录清理，`rd-test-*` / `rd-review-*` / `rd-log-*` 不再残留。
- **干净 profile 安装冒烟**：在独立临时 `DSH_HOME`（不触碰 desktop 配置）用 `dsh --profile rdclean --from-default-profile web` 创建干净 profile，`dsh plugin --profile rdclean add <research-desk>` 成功（exit 0）；profile `package.json` 的 `dependencies` 与 `dsh.profile.bundles` 均加入 `research-desk-bundle`；`dsh --profile rdclean --dump-config` 组合配置出现 `id: research-desk` 及默认 config（`kbDir:''`、`registerSkills:true`、`cdpPort:9222`、`cdpAllowHosts:[]`、`asr:off`）。**实际启动后的 live 工具调用未做**（临时 profile 无登录凭据，且不启动新实例）；临时目录已删除。
- **OpenAlex**：key 已配置并有效（2026-12-21 `/rate-limit` 200，$1/天、已用 0；`works` 200）。
- **toolview**：slot 注册与 `meta.rd_status` 已确认；**真实页面展开后的视觉确认仍待用户**（Desktop 默认折叠工具过程）。
- **未做**：Zotero 运行态读取（本机 Zotero 未运行）、CDP 登录页读取、rc.4 全量回归（除两个只读工具外）、M1 代码改动（等用户决策）。

## 下一步建议（2026-12-21）

1. **toolview 截图确认**：在对话里点开“已完成，用时…”折叠的 `rd_status` 行（或设置 Work details=完全展开/Verbose），确认四计数块/角色条/深度条/张力/能否开写/下一步为卡片而非文本；若失败反馈截图/控制台，我再查 client 模块加载与渲染。
2. **Zotero**：启动 Zotero 并开启 Settings → Advanced → “Allow other applications on this computer to communicate with Zotero”，我再实测 `rd_library_find(source=zotero)` 并决定是否做 M1 的 DB 副本只读降级。
3. **CDP（可选）**：按 `research-desk/docs/CDP-GUIDE.md` 启动 9222 的 Edge、自行登录并留标签，把 host 写入 profile 的 `research-desk` 行 `cdpAllowHosts`；之后测 `rd_retrieve(scope=user-session)`。当前 `rd_capability` 仍报 cdp unsupported（未配置白名单/未启动）。
4. **M1/M2 决策**：ASR 是否立项、是否投入 5–10 范文 + 20+ 留出集与 100–200 节标注、是否发布市场及包名——见 `SELF-REVIEW-2026-12-21.md` §G。未获决策前不扩工具、不引入依赖。
