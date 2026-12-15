# 探针 S1-C：插件分发形态与仓库卫生核对

- 日期：2026-12-15
- 目的：把"怎么装/怎么发"从猜测变成可核对的仓库事实：旧 bundle 的 `package.json`、`files`、patch、依赖、体积、以及被忽略的大目录；同时对照社区插件和官方 bundle 的形态。
- 方法：只读文件；`git -C … status/log`；PowerShell 文件统计（排除 `.git`,`_edge_profile`,`_holdout`,`_research`,`research`,`node_modules`）；未读取 `_keys.local.env` 的值（只列出 `KEY=` 左侧的名称）。

## 1. 旧 bundle (`@research-desk/bundle@0.1.0`)

**仓库与基线**
- `git log --oneline -n 5` → `d4d311a chore: baseline snapshot of Research Desk v0.1 before restart`；`git status --short` 仅 `?? research/`（本轮调研新增）。
- `.gitignore` 含 `node_modules/`、`_edge_profile/`、`_research/sources/`、`_holdout/`、`_preview*`、`_dbg*`、`kb/`、`.desk/`、`papers/`、`_keys.local.env`、`*.local.env` 等。**但 `research/` 未在 .gitignore 中（当前 untracked，lead 决定是否纳入）**；`_edge_profile/` 存在（RESTART-BRIEF 记 578.8 MB）且已忽略——这是好习惯，但仍占工作区磁盘（重启前应移出/清理，RESTART-BRIEF §6）。

**清单（package.json 实读要点）**
- `name=@research-desk/bundle`, `version=0.1.0`, `type=module`, `license=MIT`；`main=packages/host/index.js`；`exports`：`.`→host、`./client`→`client/index.js`、`./cordis.patch.yml`、`./locale/*.json`、`./package.json`；`icon=icon.svg`。
- `dsh.bundle.patch=./cordis.patch.yml`；`dsh.client={platform:"web", immediately:true, inject:["@deepseek-ai/dsh-client-ui-tool"]}`。
- `engines.node="^22.19.0 || >=24.0.0"`；**`dsh.engines.dsh=">=0.2.1-rc.2 <0.3.0-0"`（嵌套，见 S1-A；顶层无 engines.dsh）**。
- `peerDependencies`: `@deepseek-ai/schemastery ">=3.18.0 <4"`（optional），devDependencies 只有 `@deepseek-ai/schemastery ^3.19.0`。**`dependencies` 无**（`runtimeDeps: []`）——零运行时第三方依赖，符合"分享给朋友"目标。
- `files`: packages, client, skills, docs, locale, cordis.patch.yml, icon.svg, README.md, LICENSE。**`locale/*.json` 与 icon 需要随包导出**（与官方 `host-plugin.md` 清单一致）。
- `cordis.patch.yml`：单行 `- insert: - id: research-desk / name: '@research-desk/bundle' / config: {kbDir:'', registerSkills:true}`；用 `- insert` 单条，没有多余字段/重复行（旧坑清单 §5.2 第 9 条）。

**体积（自研/仓库自有部分；不含被排除目录）**
- 总计 80 文件、约 **978.5 KB**；其中 `packages/` 488 KB（23 文件 JS）、`scripts/` 288.6 KB（32 文件）、`docs/` 157 KB（12 文件）、根 7 文件 16.8 KB、`skills/` 15.7 KB（3 个 SKILL.md，各约 2.4–2.6k 字符）、`client/` 11.3 KB（1 文件）、`locale/` 1.3 KB。
- **注意**：`client/index.js` 11.3 KB 手写 `window.__ModuleLoader__.load` 工厂；`packages/adapters/engine/` 下有 3 个 `.py`（`pdf_structure.py`、`video_probe.py`、`figure.py`），但 JS 侧只 `pdf.js` 以 `spawn` 方式调用 `pdf_structure.py`；`figure.py` 在 JS 无调用（RESTART-BRIEF 已知死代码；本次 grep `python|\.py|spawn|execFile` 只看到 `pdf.js` 的 spawn/pythonCandidates 与 `jats.js` 注释）。视频/图表引擎未接线：`rd_video_pack` 在 host 注册，但 `packages/adapters/src/video.js` 若走外部 yt-dlp/python 则未见 spawn 关键字——说明**旧包"视频工具可注册"不等于"视频引擎已接线"**，重启需以代码为准再确认（与本任务无关的深挖留给 S4）。
- `skills/` 三个技能另有正文内联进 `packages/host/index.js`（`const SKILLS = {...}`）。**实测两者不是同一份文本**：host 内联正文长度分别为 764 / 507 / 559 字符（research-desk / rhetoric-dissect / video-to-argument），仓库 `skills/*/SKILL.md` 去 frontmatter 后的正文分别为 2309 / 2504 / 2214 字符；host 注释写明"完整版同时在仓库 skills/ 下供人阅读"，即内联的是一份精简变体。**这降低"复制错误"风险，但仍是两份真相源**：安装后模型加载的是内联精简版（`registerSkills` 用 `const SKILLS` 的 content），仓库文件是更长的另一版——同一技能名两个版本，改一版漏一版就会漂移。重启时应只保留一份生效文本（若沿用内联，就让仓库文件由内联生成或声明"仅文档"）。

**旧宿主入口模块结构与依赖（只读摘要）**
- host imports（相对）：`../adapters/src/{library,pdf,search,vaults,video}.js`、`../contracts/src/contracts.js`、`../core/src/{ledger,lint}.js`、`../flows/src/index.js`、`./research-tools.js`、`node:path`、`node:url`。
- 注册入口：`export const inject = ['tools','skills','workingDirectory']`（host index.js L85，旧版本）；`registerSkills(ctx)` 用 `ctx.skills.register({...})`（内联技能）而不是 `registerProvider()`；`const SKILLS = {…}` 注释说"技能正文内联在代码里，而不是运行时读 skills/ 目录"；`ctx.set('researchDesk', service)`（L924）。这些与 `dsh-skill` README 的两种路径一致（Embedded skills 用 `ctx.skills.register`，provider 用 `registerProvider`）。
- 工具注册：`packages/host/index.js` + `packages/host/research-tools.js` 共 35 个 `rd_*`（工具名清单来自活系统 `Tool.listTools`，不是 JSON 名；见 S1-B 与设计笔记 §3）。

**客户端**
- `client/index.js` 批注：最初想做 `plugins.tab` 标签页，查 `dsh-client-ui-plugin-manager` 的 `slot-contract.ts` 发现 props 只有 install/update/openPackage，没有业务通道；转用 `tool.call.toolview`（按工具名 keyed，数据来自会话日志）。这是与官方 practices "Use the session log as the only source of truth" 一致的决策，**本机活系统 `Slots.listSubTree("tool.call.toolview")` 证实**：该 keyed slot scope=session，occupants 里当前有 `rd_library_status`、`rd_ledger_status`、`paper_search`… 且 `catalog.keyDomain` 允许任意字符串；`ownerProps` 包含 `block`/calls 数据（真实入口是 `Nv` registrant 的 toolview 机制）。**所以旧客户端两个 rd key 目前注册在真实 slot** —— 但注意 `Slots.listSubTree` 的 occupants 中 `Nv` 为 registrant 的条目很多（内置默认），说明 `Nv` 是工具结果卡片的通用分发者；我们旧 client 的注册是否显示，需要 UI 验证（本探针未做 UI 验证）。
- 旧客户端只 require `react`（theme tokens `--dsw-alias-*`/`--dsh-*`），不 require 其他 Client 包——符合 practices "不要 require('@deepseek-ai/dsh-client-ui-primitives')"。
- 官方 `dsh-client-modules` README：`dsh.client` 由 host 扫描 enabled Loader entries，`immediately` 是 boolean"Stage-one prefetch mark"；编辑 manifest 本身在下次 entry restart/Host restart 才生效。旧包 `immediately:true` 是有效的（源码校验 boolean）。

**文档漂移（旧包自证，来自 RESTART-BRIEF §6 + 本次抽查）**
- README 仍写"合计 709 项"、工具一览只约 20 个；locale/zh+en 描述仍是"7 个工具"版本；`docs/guides/API-KEY-获取指南.md` 说 `rd_wos/rd_springer` 未实现；`docs/design-v1.md`/`architecture-v2.md` 是规划形态与当前单 bundle 内 `packages/*` 结构不一致。
- `locale/zh.json` meta：title=研究台、description 194 字符；`locale/en.json` title=Research Desk、description 610 字符；均未声明 `meta.detail`（按 `plugin-details.md` 是可选的，README fallback 可接受）。旧 plugin `icon.svg` 存在。
- `skills/*/SKILL.md` 的 frontmatter 仅是 `name` + `description`（无 `whenToUse`、无 `disable-model-invocation`）；名称 kebab-case（research-desk、rhetoric-dissect、video-to-argument），符合 `dsh-skill-filesystem` 格式；这些文件与 host 内联的文本可能不一致（本次未逐字 diff，需重启时单一真相源）。

## 2. 社区插件对照（只读，包目录及 README/package.json；不输出密钥）

| 插件 | 版本 | 体积（自有文件） | deps | dsh 声明 / 宿主范围 | 组成 | 观察 |
|---|---|---|---|---|---|---|
| `@copylee/dsh-academic` | 0.5.4 | 228 文件 3.7 MB（lib/index.js 821 KB + pdfjs 2 MB） | 无 dependencies；peer cordis/schemastery/react（optional）；dev 15 | **嵌套 `dsh.engines.dsh=">=0.2.0-rc.2"`**（内核不读，S1-A）；client inject 5 个 client 包 | lib、skills（11 个目录 + shared）、assets、locale、cordis.patch.yml（一行 insert，config:{}） | 功能全（16 个工具，zotero_/paper_/reference_），内置 html/pdf 库打进 bundle；零 runtime deps 但包 3.7 MB；skills 是目录式（磁盘），比旧包内联更可审查；文档诚实（限制表、数据隐私、许可、THIRD_PARTY）是**最佳社区范本**，但体积与单文件 lib 是反例。 |
| `dsh-free-search` | 1.2.2 | 100 文件 1.8 MB（lib 1.4 MB，client.js 505 KB） | 无 dependencies；peer 8 个 dsh 系（多为 optional），dev 5 | 顶层 `engines.dsh=">=0.2.1-rc.2 <0.4.0-0"`；**dsh.compatibility.dshReleases 记录 0.2.1-rc.2…0.3.0-rc.2 compatible**；`bin` 提供 MCP server | lib 多模块（engines 42 个）、bin、client.js、无 skills | 46 引擎、缓存/冷却/限流、可选扩展运行时安装（deep_research），错误分类与用户诊断极其成熟；patch 注释记录"**try 去掉静态 config 覆盖 web.searchProvider**，因为禁用插件会留下 dangling provider → 所有搜索失败"——**对 patch 层覆盖 config 的机制性反例（很有价值）**。大量功能（46 引擎 13 工具），但组织清楚，README 182 KB 是最大文档；**一个包**完成全部能力，零 runtime deps，证明单 bundle 可以做到很大但仍有成本。 |
| `dshmarket` | 1.88.2 | 171 文件 4.3 MB（client.js 1.4 MB） | dependencies: js-yaml, undici；peer schemastery/cordis/dsh-settings(多范围)；dev 21 | 无 engines.dsh；只用 peerDependencies 范围（当引擎使用? 0.3.0-alpha.1 段）+ 无顶层 engines → 内核用 dsh-* peers | lib 80 文件、client、locale、assets、README.zh + UPDATE-API-V1.md；无 skills | 文档双语、有更新 API 文档；**4.3 MB 与 2 个第三方 runtime 依赖**，加重安装与 pnpm 更新成本（与"零依赖优先"相反）；无 engines.dsh 的 peer-only 方案在 0.3 能通过但范围列表长而脆。 |
| `dsh-connect-workbuddy` | 5.40.0 | 31 文件 6.3 MB + nested node_modules 0.18 MB；lib 2.9 MB | dependencies: @deepseek-ai/schemastery 3.20.0（把本应为 peer 的宿主包放进 runtime deps——反例）；peer 14 个 dsh 包（optional 部分） | 顶层 `engines.dsh=">=0.1.7-rc.1 <0.4.0-0"`；`dsh.client.inject` 3 个 client 包 | lib、native/turing-sdk、icons、locale、docs/README 18 章、THIRD_PARTY_NOTICES、screenshots.json、CHANGELOG | 文档/隐私/平台支持/风险提示/免责声明/第三方许可是**四家中最完整的发布工程**；但 6.3 MB（含 1.8 MB docs 截图）、screenshots JSON、`prepare` 构建、把 schemastery 放在 deps（peer 也列）导致每次安装/Link 的 pnpm 负担；无 skills；它与官方/社区工具注册少（0 个 model tool-like 名），主要是 provider/UI，证明**非工具型 bundle 也可以很重**。 |

## 3. 官方 bundle（源码/安装内）对照

- `dsh-base`：104 行 `cordis.patch.yml`（22.7 KB），依赖 104 个 `@deepseek-ai/*` 包；`engines` 无顶层字段；每行 `- id/name/config/disabled:!!js`（16 处 !!js 表达式，12 行 disabled）。**config 是整行替换，不是深合并**（patch 头注释 + `host-plugin.md`），这就是 `dsh-free-search` 遇到 dangling provider 的根因——**重启时旧 bundle 的 patch 只有一行 + 去静态覆盖是正确的**。
- `dsh-web-app`：121 行 patch（27.8 KB），`dsh.bundle.patch` 是**列表**（`cordis.patch.yml` + `cua.patch.yml` + presets 5 个 patch），并 `overrides` 26 行；证明官方形态允许多 patch 文件与 preset 层，但这是大型官方包；小插件不需要。
- `dsh-official-bundles` README：官方 bundle 名单。`plugin_manager` 的 `list_bundles` 输出：`@deepseek-ai/dsh-base`、`dsh-web-app` 等 enabled/installed；`@research-desk/bundle` 与 `@copylee/dsh-academic`、`dshmarket`、`dsh-free-search`、`dsh-connect-workbuddy` 都在 profile bundles（由 profile package.json 的 `dsh.profile.bundles` 列出），profile 的 `package.json` 把 research-desk 记为 `link:C:/Users/Administrator/Desktop/插件开发`。
- `dsh-plugin-manager`（源码/README）：“安装/卸载/更新/启用/停用通过 profile 管理层”，bundle patch 提供 row；HMR 时修改可立即应用，无 HMR 需要重启；`plugin_manager` 动作需要审批/Full access。本地 link 目录安装不会复制文件，`files` 不过滤 linked 目录（`host-plugin.md`）。

## 4. 探针发现（可直接转成 v2 规则）

1. **先合并脚本体**：旧的 `skills/*.md` 与 `host/index.js` 内联 SKILLS 双份文本是单一真相源反例；v2 采用"磁盘目录式 skills + 由 dsh-skill-filesystem 发现"或"单一内联生成"，二选一，不双存。`@copylee/dsh-academic` 证明磁盘目录方式可被 DSH 读取、可审查。
2. **依赖策略**：`@copylee/dsh-academic` 与 `dsh-free-search` 都做到 `dependencies` 为空（peer 宿主包 optional），包体 1.8–3.7 MB 是打包的 JS 库与资产，而 `dshmarket` / `dsh-connect-workbuddy` 分别带 2 个第三方运行时依赖/把 schemastery 放 deps。**v2 目标应为 `dependencies: {}`（或仅必要的零原生小库），PyMuPDF/yt-dlp/ffmpeg 之类不随包、由能力探测 + 清晰降级**（旧目标为"零依赖优先、缺依赖优雅降级"）。
3. **版本兼容**：用顶层 `engines.dsh`（并以运行版本为下界），不要重复旧嵌套写法；`dsh-free-search` 的 `dsh.compatibility.dshReleases` 是市场索引数据（非内核读取），不要误当内核契约。
4. **包体与文档**：四家社区里都有 1.8–6.3 MB 的自有体积；旧包 0.98 MB 属轻量。v2 应保持轻（无原生依赖、无内嵌大库、文档不贴大量截图），并把 README/locale 的现状表做成"从代码/测试生成或核对"的单一真相源（RESTART-BRIEF §6 的漂移教训）。
5. **Client UI**：旧包用 `tool.call.toolview` 的两个 key（`rd_ledger_status`、`rd_library_status`）而非 `plugins.tab`；活系统 slot 树证实该 slot 可 keyed 注册且已有 occupants。v2 继续该形态，少做独立 tab（props 无业务通道），并准备"解析失败原样显示文本"的保守回退。
6. **测试**：旧包 20 套件/1072 项但文档漂移、`.git` 几近空历史（本次实查 git 只有 baseline 一条提交），而社区有 vitest、CI、pack:check、preflight、doctor 等（见 S1-sources 中 repo README 与 package.json）；v2 至少应把"契约/包清单/文档一致性"纳入 CI 式脚本。**测试全绿不等于结论正确**（RESTART-BRIEF §5.1）。
