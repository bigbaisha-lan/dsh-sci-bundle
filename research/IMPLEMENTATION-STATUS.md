# Research Desk v2 实施与验收记录

对应蓝图：`research/v2-blueprint.md`；实现目录：`research-desk/`（包名 `argument-ledger-bundle`，版本 2.0.0；2026-12-21 由 `research-desk-bundle` 更名）。
记录日期：2026-12-15；2026-12-21 复核纠偏（M0）并实现 Zotero DB 副本只读降级（M1.1，见文末）。**口令/密钥/登录态一律不在此文档中**。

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
| Zotero 只读（`rd_library_find(source=zotero)`） | 已接；本地 API 优先 + **DB 副本只读降级**；2026-12-21 Zotero 运行态实测：API 与 DB 副本均为 3 条顶层书目/1 集合，逐字段一致；查询对齐 `qmode=everything`、日期/标签顺序已修；**批注已接入**（API/DB 同构 1 条 highlight，live 显示） |
| 文档单一源（skills/*.md 生成 + drift 检查） | `check-skills.mjs` 通过 |
| 打包检查（无密钥、无 kb/.desk、无大文件） | `check-package.mjs` 通过：52 文件 / 408.6 KiB（2026-12-21，含 M1.1–M1.5、Zotero 对照/批注、M2 评测驱动的 lint/PDF 修复、CI 行尾归一化、可选 ASR 回退） |
| 离线测试 | 62 通过 / 0 失败（`node --test test/*.test.mjs`，2026-12-21：host contract 4 + Zotero DB/API 4 + ASR 4 + 搜索重试 5 + GitHub token 1 + 写锁 3 + 引用核验 7 + lint/PDF 5 + 既有流程/契约） |
| Git 提交 | 6 个提交（7280aef、2394c98、b508ae2、b9c1d6e、d248da9 等） |

## 关键设计决定（实现时确定，需写进后续文档）

1. **包名改为 `argument-ledger-bundle`**：desktop profile 对旧包名 `@research-desk/bundle` 存在残留解析（`插件开发\src`），安装旧名时会报 `failed to import`。改名后同名工具、skills、locale namespace（`research-desk`）不变。
2. **工具输出统一过 lossless JSON 清洗**（`tool-kit.js`）：DSH 会拒绝任何不能无损 JSON 往返的工具返回值（实测 `value is not lossless JSON` 错误）。`toLosslessJson` 丢弃 undefined、非有限数转 null、Date 转 ISO、去环。
3. **OpenAlex `ids` 解析修正**：`Object.values(w.ids)` 取 arXiv id；不再用无效的 `.values?.()`。
4. **`rd_retrieve(mode=search)`** 把 L0 发现委托给宿主工具（`platform_search`/`web_search`，同一 Agent 工具作用域），返回候选 URL；不再重写搜索引擎。`mode=discovery` 报告宿主工具存在情况。
5. **CDP 用户会话**：`scope=user-session` 走 `src/adapters/cdp.js`——默认拒绝，host 必须在 `cdpAllowHosts` 逐字列出；找精确 URL 标签页（或同 host 已开标签）；只执行 `Runtime.evaluate` 读取 `document.title/location.href/document.body.innerText`，不读 cookie/storage，不点击不导航。端口未开/无标签/非允许 host 分别返回 `unsupported`/`login_required`/`blocked`。
6. **Zotero 只读**接入 `rd_library_find(source=zotero)`（不新增第 14 个工具；原 `rd_library_find` 扩展 `source` 枚举）。
7. **`rd_video` 帧抽取实际链路**：ffmpeg 检测顺序 `PATH → imageio_ffmpeg`（`findBinaries`）；YouTube 先 `yt-dlp -g` 解析直链（格式选择器回退：`160 → 133 → 18 → worst[height<=240][vcodec!=none] → best[height<=240] → best`，因本机无 deno JS runtime 时只有部分格式可解），再 ffmpeg 抽帧。本机无系统 ffmpeg，但 imageio_ffmpeg 可用。
8. **ASR 可选宿主本地回退（默认 off）**：宿主 `Transcript` 无时间戳；`asr=host` 时仅无字幕且 host-local provider `ready` 才按 45s 真实音频块转写，段级时间来自块边界，不伪造逐词时间，不接云、不自动下载模型；默认 off 时 `rd_video` 只用字幕。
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
3. **Zotero 本地 API 与 DB 副本均已实测（2026-12-21）**：Zotero 10.0.11 运行态下 API 返回 3 条顶层书目/1 集合；不可达时读临时只读 DB 副本（`zoteroDataDir`、`node:sqlite`），读完删除副本；两条路径修复后逐字段一致（`qmode=everything`、日期多段前缀、标签顺序）。DB 中的批注仍未接入 `readZotero` 返回结构。
4. **ASR 未接入**：按时间戳可信原则停止；仅有字幕/用户提供转录。
5. **锁/并发**：2026-12-21 M1.4 已实现写锁（`kb/.write.lock`，独占创建；最多等 3s 后 `ledger-locked`；30s 陈旧锁原子改名回收；读不加锁）；它是单目录写者串行化，不是多记录数据库事务。跨独立进程探针：两个 node 子进程各写 15 条 → 30 sources/30 events/validate ok/无锁残留。
6. **OpenAlex key**：已配置（2026-12-15 申请并激活，`_keys.local.env` 的 `OPENALEX_API_KEY`，不入库/不输出）；2026-12-21 复核有效（$1/天）。
7. **GitHub 检查时 403**：2026-12-21 复核匿名 REST `/rate_limit` 200（60/h 已恢复）；Search API 10/min 仍有限，插件路径未重测。
8. **`rd_search` 部分失败**：2026-12-21 M1.2 已加有限重试（默认总尝试 3 次；429 除 `daily_budget`、5xx、网络错误可重试；Retry-After 封顶 5s；401/403/404/timeout 不重试）；重试耗尽后仍按每源独立失败、partial 不入 PRISMA。
9. **更新安装 / DSH 版本**：改代码后需重载 profile（`plugin_manager set_bundle` 或重启）；本实现通过 `set_bundle` 已让最新代码生效（live 调用确认）。2026-12-21 当前运行版本为 **DSH 0.3.0-rc.4**（原记录 0.3.0-rc.2）；`rd_status`、`rd_capability` 在 rc.4 真实会话调用成功，完整回归待做（M0）。
10. **测试数**：58 项离线测试全绿（2026-12-21；含 host contract 4、Zotero DB/API 4、搜索重试 5、GitHub token 1、写锁 3、引用核验 7、lint/PDF 回归 5 与 schema 预算检查）；活契约探针（真实网络/浏览器）是显式手动步骤，不在 `npm test` 内。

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
- **未做（M0 时点）**：Zotero 运行态读取（本机 Zotero 未运行）、CDP 登录页读取、rc.4 全量回归（除两个只读工具外）、M1 代码改动（后续见 M1.1–M1.4）。

## 2026-12-21 M1.1：Zotero DB 副本只读降级（已实现）

依据与实验/验证记录：[ITERATION-3-2026-12-21.md](ITERATION-3-2026-12-21.md)。

- **机制**：新增 `src/adapters/zotero-db.js`；`rd_library_find(source=zotero)` 的读取顺序变为 **Zotero 本地 API →（不可达/403/items 失败时）临时 DB 副本 → 失败保留原状态 + fallback 原因**。DB 副本只读、不写原库、不开 Zotero 窗口，临时目录在 `finally` 删除。
- **配置**：`zoteroDataDir`（默认 `''` = `$ZOTERO_DATA_DIR` 或 `~/Zotero`）；`cordis.patch.yml` / README 已补充。13 工具与 schema 未变（9,944 字符）。
- **能力探测**：本地 API 不可达但 DB 存在时，`rd_capability` 报 `zotero: ok — <db path>`（hint 说明是 DB 副本降级）；DB 也不存在时仍 `unsupported`。
- **测试**：新增 `test/zotero-db.test.mjs`（3 项：fixture 映射/排除/清理、query/limit/缺库、readZotero 回退）；`cdp-zotero.test.mjs` 的不可达测试显式指向不存在的 dataDir；总计 **36 通过**；`check-package` **45 文件 / 342.2 KiB**；TEMP 无 `rd-*` 残留。
- **真实库只读探测（不输出文献内容）**：本机 `C:\Users\Administrator\Zotero\zotero.sqlite`（1,228,800 bytes）可复制读取：items 11 = attachment 7 + journalArticle 3 + annotation 1；顶层书目 3；1 个 collection；1 条 annotation（有 parent/pageLabel/text/position）；映射 3/3 title/venue/abstract/creators/collection，2/3 DOI。
- **live 验证**：`plugin_manager set_bundle(enabled:true, target='research-desk-bundle')` → `application:'applied', warnings:[]`；随后 `rd_capability` 显示 `zotero: ok — C:\Users\Administrator\Zotero\zotero.sqlite`；`rd_library_find(source='zotero', query='attention', limit=2)` 返回命中 1 条（journalArticle，含 DOI），并附“已读取本地数据库副本”说明。
- **rc.4 只读回归（同日）**：实时 `Tool.listTools` → 86 工具 / **13 个 rd_\*** / compact **9,944 字符**；`tool.call.toolview` 中 `rd_status` occupant active；`rd_status`、`rd_capability`、`rd_library_find(ledger)`、`rd_retrieve(discovery)`、`rd_writing(check)` 调用成功。`/sign` `/rule` 真实命令、toolview 截图、网络检索本轮未重跑。
- **仍未验证**：Zotero 真正运行时的本地 API 路径；DB 批注到 passage 的映射尚未接入；`node:sqlite` 在 Node 24 为实验性 API（缺失时返回 `unsupported/node-sqlite-unavailable`，仍走本地 API）。

## 2026-12-21 M1.2–M1.4：搜索重试、GitHub token、台账写锁（已实现）

依据与验证记录：[ITERATION-4-2026-12-21.md](ITERATION-4-2026-12-21.md)。

- **M1.2 搜索重试**（`src/adapters/http.js` + `search.js`）：新增 `fetchTextWithRetry`（默认总尝试 3 次；退避 500ms→1000ms；429 除 `daily_budget`、5xx、网络错误可重试；401/403/404/timeout 不重试；`Retry-After` 被 `retryMaxDelayMs` 默认 5000ms 截断；支持 AbortSignal；响应附 `attempts`）。四个核心检索源全部接入；每源独立失败与 partial/PRISMA 语义不变。
- **M1.3 GitHub token**（`src/host/retrieve-tools.js`）：仅对 GitHub URL/`platform='github'` 解析 `GITHUB_TOKEN`（其次 `GH_TOKEN`），来源 credentials → env → `_keys.local.env`；作为 `Authorization: Bearer` 仅发往 GitHub REST；不写日志、不进工具结果；未配置则匿名。`search-tools.js` 的 `workdirFor` 改为导出供复用。
- **M1.4 台账写锁**（`src/core/ledger.js` + `contracts/index.js`）：`addRecord`、`signClaim`、`ruleGap` 在 `kb/.write.lock` 独占锁内执行；文件写入 `{pid, at, token}`；冲突每 25ms 重试，最多 3s → `ContractError` code **`ledger-locked`**（新增 `ERROR_CODES.LEDGER_LOCKED`）；mtime >30s 的锁先原子 rename 到唯一 `.stale.*` 再删除；`finally` 仅在 token 仍属于自己时释放；读操作无锁。README 已改。
- **测试**：新增 `test/http-retry.test.mjs`（5）、`test/retrieve-token.test.mjs`（1）、`test/ledger-lock.test.mjs`（3）；总计 **45 通过 / 0 失败**；`check-package` **48 文件 / 358.0 KiB**；schema 仍 **13 工具 / 9,944 字符**；TEMP 无 `rd-*` 残留。
- **live 验证（rc.4）**：重载 `plugin_manager set_bundle` → `application:'applied', warnings:[]`；`rd_status`、`rd_capability` 调用成功；`rd_search(op='search', query='retrieval augmented generation', sources=['crossref'], limit=1)` → `状态：ok`，1 条结果；本轮生成的 `.desk/search_log.json` 已删除（.desk 此前不存在）。独立进程写锁探针：两个 node 子进程各写 15 条 → 30 sources / 30 events / validate ok / 无残留 / 363ms。真实 429 退避、真实 GitHub token 认证未做实机验证。
- **回滚点**：本轮起点 `f22f9cf`；提交后 `git revert` 即可。

## 2026-12-21 M1.5：引用核验字段级增强（已实现）

依据与验证记录：[ITERATION-5-2026-12-21.md](ITERATION-5-2026-12-21.md)。

- **改动**：仅 `src/host/search-tools.js` 的 `doVerify` 与 verify 渲染、`README.md`。`rd_search` 参数/描述未变（schema 仍 **13 工具 / 9,944 字符**）。
- **字段级状态**：`title`（规范化后相等=verified，否则 mismatch，附相似度）、`authors`（全部匹配且第一作者匹配=verified；部分/顺序不同=partial；无匹配=mismatch）、`year`（相等=verified，否则 mismatch）、`doi`（规范化相等=verified，否则 mismatch）；未提供=not-given，实际缺失=unknown。
- **总体判定**：任一 mismatch → `mismatch`；所有已给字段均 verified → `verified`；partial/unknown 且无 mismatch → `inconclusive`（notes 提示人工核对）。**永不自动改 DOI**。
- **候选选择**：DOI 查询优先；失败回退 Crossref 搜索取前 5 条按规范化标题 Jaccard 相似度选最佳，**仅接受 ≥0.7**；否则 `status=empty`，不误配。
- **重试**：DOI 查询与标题搜索均改用 `fetchTextWithRetry`；证据记录 `attempts`。
- **修复**：DOI-only 引用不再因 query 为空报错（title/authors/year 为 `not-given`）；verify 渲染不再显示 `? ... undefined`，改为判定/字段/差异/证据。
- **测试**：新增 `test/verify-citation.test.mjs`（7 项）→ 总计 **52 通过 / 0 失败**；`check-package` **49 文件 / 372.6 KiB**；`check-skills` 同步；TEMP 无 `rd-*`。
- **live 验证（rc.4）**：重载后调用 `rd_search(op='verify', citation={doi:'10.18653/v1/2025.findings-acl.577', title:'Beyond Browsing: API-Based Web Agents', year:2025})`（真实 Crossref，非 mock）→ `状态：ok`、`判定：verified`、title/year/doi 均 verified、`crossref-doi: ok [attempts=1]`。
- **限制**：仅 Crossref 单一真值源；不核验 volume/issue/pages/venue；authors 为启发式（confidence=medium）；中文等非拉丁标题仅原文完全相等才判 verified；0.7 阈值为经验值，未用真实错配集校准。

## 2026-12-21 用户回复与 Zotero 本地 API 实测（已完成）

依据与验证记录：[ITERATION-6-2026-12-21.md](ITERATION-6-2026-12-21.md)；ASR 评估：[ADR-2026-12-21-ASR-OPTIONS.md](ADR-2026-12-21-ASR-OPTIONS.md)。

- **Zotero 运行态**：用户启动 Zotero 后，`127.0.0.1:23119` 可访问（Zotero 10.0.11）；`/api/users/0/items/top?limit=10` 返回 3 条顶层书目（均 journalArticle），collections 1 个。`rd_capability` 显示 `zotero: ok — http://127.0.0.1:23119 — Read-only via rd_library_find(source=zotero).`
- **修复 3 处 API/DB 差异**：① `zotero.js` 有 query 时增加 `qmode=everything`（API 默认只搜 titleCreatorYear，摘要匹配会漏；改后 `attention` 在 API/DB 均命中 1 条同 key）；② `zotero-db.js` 的 `displayDate()` 去掉 Zotero 多段日期前缀（`2024-00-00 2024` → `2024`）；③ DB 标签改为按 `itemTags.rowid` 插入序，与 API 一致。
- **逐字段 parity**：API 与强制 DB 副本（不可达 baseUrl）对照：3 条 items、1 个 collections、keys 相同；每条 10 个字段全部相等（diffFields none）；query `attention`(1/1)、`sar`(3/3 同顺序)、`极化`(1/1) 一致。两组结果只在 `backend`/`note` 标明来源。
- **测试**：`test/zotero-db.test.mjs` 新增 local API + qmode 测试，fixture 增加多段日期断言；全量 **53 通过**；`check-package` **49 文件 / 377.6 KiB**；schema 仍 **13 工具 / 9,944 字符**；TEMP 无 `rd-*`。
- **只读能力探测增强**：`capabilities.js` 的 `asrHost.hint` 现报告宿主 provider 事实：`sensevoice-local [host-local; standby; auto/zh/en/yue/ja/ko; setup disk=954MiB mem=954MiB 1-10min]`、`deepseek-asr [cloud; ready; auto]`；不改 `asr=off`、不调用 transcribe/prepare。
- **用户决策**：ASR 需先证明是否最优、未批准实现；M2 评测集**已获批准**（5–10 范文 + 20+ 留出 PDF + 100–200 节标注 + 中英 lint 对照集）；版本**随 DSH 更新而更新**（当前不升 2.1.0，保持 2.0.0，等 DSH 更新时统一核对 engines/回归/版本）；toolview 步骤已写入迭代-6 文档。ASR ADR 建议：字幕优先，无字幕时先试点宿主本地 SenseVoice（段级时间戳、默认 off），不推荐默认云/自建 Whisper；等待用户批准试点。

## 2026-12-21 M2 评测集 v0.1（已落地，待人工复核）

依据与详细结果：[M2-EVAL-ITERATION-1-2026-12-21.md](M2-EVAL-ITERATION-1-2026-12-21.md)、[research/eval/README.md](eval/README.md)。

- **语料**：`research/eval/manifest.json` 30 条（**6 篇范文 + 24 篇留出**）；PDF 共 47,899,180 bytes，size/SHA-256 全部通过；PDF 仅本地 `research/eval/corpus/`（gitignored），不进包；许可证由 arXiv abs 页解析（CC BY 4.0 17、arXiv non-exclusive 10、CC BY-NC-SA 2、CC BY-SA 1）。
- **评测 harness**：`research/eval/run-eval.mjs`（零依赖；支持 `--fetch` 校验下载）。最近运行：语料 30/30 完整；范文 dissect 6 used/0 failed，96 sections（4 篇 TOC、2 篇 fallback）；留出 TOC 24/24、564 条、顶层 224；**171 条章节草稿标注（待人工复核 171，人工已复核 0）**；草稿一致率 74.9%→90.1%→97.1%（smoke，非官方准确率；同一批数据调参）；剩下 5 条复合标题不一致；**lint 对照 36/36 通过**。
- **评测驱动修复**：`src/core/lint.js` 中文枚举补充"改进/优化/完善/验证/评估/比较/分析"（首轮 zh-para-07 暴露"改进了"漏检）；`src/adapters/pdf.js` classifyHeading 扩充 methods/results 常见词、background 归 related-work、back-matter 先行归 other；新增 `test/pdf-heading.test.mjs` 4 项与 lint 回归 1 项。
- **测试**：**58 通过 / 0 失败**；`check-package` **50 文件 / 380.7 KiB**；schema 仍 13 工具/9,944 字符；TEMP 无 `rd-*`。
- **诚实限制**：171 条 `roleDraft` 是助手关键字草稿，不是人工金标；97.1% 是同一批数据上的 smoke 一致性，不能称准确率；24 篇留出集带嵌入 TOC 是筛选条件，TOC 可用性不是检测准确率；正式结论需人工复核/独立测试集。

## 2026-12-21 第三轮：Zotero 批注接入、ASR 目标优先复评、M3 GitHub 准备、验证执行

依据与记录：[VERIFICATION-ROUND2-2026-12-21.md](VERIFICATION-ROUND2-2026-12-21.md)、[ADR-2026-12-21-ASR-GOAL-FIRST.md](ADR-2026-12-21-ASR-GOAL-FIRST.md)、[GITHUB-RELEASE-CHECKLIST.md](GITHUB-RELEASE-CHECKLIST.md)。

- **Zotero 批注接入（用户批准"zotero 可以接入"）**：`src/adapters/zotero.js`（本地 API）与 `src/adapters/zotero-db.js`（DB 副本）均读取批注并经 attachment→顶层书目解析，条目带 `annotations[]`，返回 `annotationsTotal`；`rd_library_find(source='zotero')` render 显示"批注 N 条（只读）"摘要；`README.md` 已更新。live 对照：API 与 DB 副本均 3 条/1 集合/1 条 highlight；归一化 annotation 完全一致；live `rd_library_find` 命中 1 条并显示批注 1 条。测试仍 58 通过（zotero 测试断言扩展）。
- **ASR 目标优先复评**：新增 `ADR-2026-12-21-ASR-GOAL-FIRST.md`：ASR 只是无字幕/转录时的可选文本来源，不能替代 `proves` 画面证据；优先级应为平台字幕 → 用户 CDP 登录态/章节 → 用户提供转写 →（必要时）ASR；若只要段级时间且要本地零安装，宿主 `sensevoice-local` 是候选；若需逐词/秒级时间戳，WhisperX（word-level alignment）/faster-whisper 更贴合但需重依赖，不能塞进默认；云 `deepseek-asr` 不默认。**ASR 仍未实现、未调用、未下载模型**。
- **M3 GitHub 发布**：用户给出仓库 `https://github.com/bigbaisha-lan/dsh-sci-bundle.git` 后，已配置 `origin` 并成功 `git push -u origin master`（remote HEAD → `refs/heads/master`，本地 master 跟踪 origin/master）。新增根 `README.md`、`CHANGELOG.md`、`.github/workflows/ci.yml`、`research/GITHUB-RELEASE-CHECKLIST.md`、`.gitattributes`。GitHub API 实测仓库当前 **Public**（`private:false`）；未修改可见性。首轮 CI 因 Windows runner autocrlf 将 SKILL.md 转为 CRLF、导致 `check-skills` 不一致而失败；修复提交 `22482df` 已推送，CI run **50754239835 success**。版本保持 2.0.0（随 DSH 更新）。
- **验证执行**：真实 loopback HTTP 429→200 / 503→200 / daily_budget 不重试（通过）；匿名 `rd_retrieve('https://github.com/m-bain/whisperX')` 成功（status ok，official-api）；真实 token 认证因无凭据未执行；CDP 登录页未执行（9222 无监听、未配置）；`/sign` `/rule` 真实 GUI 命令需人工输入（离线 handler 测试通过；本轮 Computer Use 授权超时无法查看窗口）；详细步骤见验证文档。
- **工具结果**：测试 **58 通过 / 0 失败**；`check-package` **50 文件 / 388.3 KiB**；schema **13 工具 / 9,944 字符**；TEMP 无 `rd-*`。

## 2026-12-21 第四轮：宿主本地 ASR 回退实现 + 模型 429 事件调查

依据与记录：[ASR-HOST-FALLBACK-IMPLEMENTATION-2026-12-21.md](ASR-HOST-FALLBACK-IMPLEMENTATION-2026-12-21.md)、[INCIDENT-2026-12-21-MODEL-429.md](INCIDENT-2026-12-21-MODEL-429.md)、[ADR-2026-12-21-ASR-GOAL-FIRST.md](ADR-2026-12-21-ASR-GOAL-FIRST.md)。

- **用户决定**：同意 ASR 降级顺序 1–4（平台字幕 → 用户登录态/章节 → 用户提供转写 → ASR）；对无字幕视频希望"音频转文本 + 视频图像"结合以更完整；随后要求"直接继续推进插件开发"并查明运行中出现的一次 429。
- **ASR 宿主本地回退（已实现，默认 off）**：新增 `src/adapters/asr.js`（`inspectHostSpeech` / `transcribeChunks` / `transcribeWithHostAsr`）；`rd_video` 仅在无字幕且 `cfg.asr==='host'` 且 provider `ready` 时：yt-dlp 下载 bestaudio → ffmpeg 转 16k mono PCM16 并 45s 分块 → 逐块调用宿主 `speechToText`（只选 host-local，排除 cloud）→ 生成真实块边界段级时间。输出 `transcript.source='host-asr'`、`machine:true`、`timestampPrecision='chunk-boundary-segment'`、`asr-*` flags 与 `asr` envelope；失败块显式记录、不编造时间戳；不调用 prepare、不下载模型；`asr=endpoint` 仍未实现。`rd_capability` 的 `asrHost` 反映开关状态。热重载后 live `rd_capability` 正常（ASR：off）。
- **模型 429 调查**：解压并只读分析 DSH 当前会话 `session-80ea4131-.../session.v4.jsonl.zstd`（8,520 事件）：目标 `requestId 5d577a6e-...` 属于 DSH 宿主对 `workbuddy/deepseek-v4.1-flash` 的模型请求自动重试（`llm/retry` seq 8340，15:49:13，`retry:1/5`，`delayMs:479.19`，`failure:{code:RATE_LIMIT,status:429}`，body `type:model_busy, code:14003`），15:49:19 同 step 成功返回；**与插件搜索重试无关**，未改插件重试逻辑。同期 turn 25 step 35 曾 5 次重试耗尽，`turn/end` 以 RATE_LIMIT 结束；该会话共 18 条 `llm/retry`。
- **工具结果**：测试 **62 通过 / 0 失败**（原 58 + ASR 4）；`check-package` **52 文件 / 408.6 KiB**；schema **13 工具 / 9,947 字符**（headroom 53）；TEMP 无 `rd-*`。

## 下一步建议（2026-12-21）

1. **toolview 截图确认**：在对话里点开“已完成，用时…”折叠的 `rd_status` 行（或设置 Work details=完全展开/Verbose），确认四计数块/角色条/深度条/张力/能否开写/下一步为卡片而非文本；若失败反馈截图/控制台，我再查 client 模块加载与渲染。
2. **Zotero**：本地 API 与 DB 副本对照已完成（2026-12-21）；待用户决定批注映射、是否加 DB 降级关闭开关。
3. **CDP（可选）**：按 `research-desk/docs/CDP-GUIDE.md` 启动 9222 的 Edge、自行登录并留标签，把 host 写入 profile 的 `research-desk` 行 `cdpAllowHosts`；之后测 `rd_retrieve(scope=user-session)`。当前 `rd_capability` 仍报 cdp unsupported（未配置白名单/未启动）。
4. **ASR 高精度路线**：宿主块级回退已实现（默认 off）；若要逐词/高精度，需用户同意安装 faster-whisper/WhisperX 并做小样本 CER/WER 对照（见 ADR 第 6 节）。
5. **发布**：已推送 `origin/master`（Public，CI 最新 run 成功）；后续待用户确认是否创建 tag/Release 与放入 DSH 插件市场的时机/包名。模型 429 属宿主/模型层，偶发且自动恢复，无需改插件。
