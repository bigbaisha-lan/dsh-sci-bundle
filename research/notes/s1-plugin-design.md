# S1 · DSH 插件设计与精简架构

> 日期：2026-12-15（Asia/Shanghai）
> 范围：当前安装版 DSH（Desktop，Runtime `0.3.0-rc.2`）的官方插件文档与源码、本机 4 个社区插件、GitHub `topic:dsh-plugin` 生态、1 个有中文字幕的 DSH 插件开发视频。结论回答：**精简高效的 DSH 插件应如何组织**。
> 证据等级标注：**官方** = 安装版官方文档或官方包 README；**源码** = 安装版内核/社区插件真实源码；**实测** = 本轮活系统/文件/API 探针；**二手** = 教程、博客、视频。每条结论带 [来源](URL)。探针原始记录见 `research/probes/s1-*.md` 与 `s1-yt/`。

---

## 0. 一句话结论

**v2 应继续是"一个 bundle 包、一行 patch、零运行时依赖、少量常驻工具 + 按需技能 + 一个保守的 toolview 卡片"**；必须修掉的三件事是：**把版本声明改成顶层 `engines.dsh`**、**把常驻工具从 35 个压下来**、**把文档/技能/测试设为单一真相源**。不要退回多包发布或"大而全"工具面。依据见下。

---

## 1. 官方契约要点：插件到底是什么

- **插件 = Cordis 插件；bundle = 可安装的分发格式；profile = 有序 bundle 组合 + 用户 patch 层。** 插件导出具名 `name/inject/Config/apply` 或 Service 类；注册是可撤销的 effect，卸载时由 Context 清理。[来源：安装版 `dsh-doc` 技能 `references/practices.md`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方）；[GitHub 上游源码 `docs/cordis-primer.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/docs/cordis-primer.md)（官方）。
- **单一事实来源是 Session 日志**；插件内存只是派生缓存。会话派生的状态优先用 `ctx.sessionProjections`，不要自己订阅 `session/event` 全量重扫；不要轮询 `agent/status`；计时器触发后用 `agent.followup()`。[来源：`practices.md`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方，L5–9、24–29）。
- **框架驱动，插件计算**；扩展点"能用最弱机制就不用更强"：`ctx.tools.restrict()` 只能隐藏 → `ctx.tools.guard()` 只能拒绝 → waterfall 监听器 → `system-prompt/assemble` 整段替换。注册绑定所属 Context；每 agent 行为挂在 `agent.ctx`，并保留 disposer 防卸载泄漏。[来源：`practices.md`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方，L7–20）。
- **不要给 Session 追加新 `type` 的事件**：未知存储事件仅当 envelope 带 `ignorable:true` 才可被读取，而实时 `Session.append()` 不能设该标记；`appendPluginRecord()` 保留给实验性包，迁移只尽力保留。派生状态用既有事件或 storage 服务。[来源：`practices.md`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方，L21）。
- **用户可见 UI 必须走宿主主题令牌与 locale，不读别的插件的 DOM/CSS/组件源码；不 `require('@deepseek-ai/dsh-client-ui-primitives')` 及其他 Client 包；不替换 app root。[来源：`practices.md`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方，L34–38）；[`ui-plugin.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/ui-plugin.md)（官方）。

---

## 2. 单 bundle 还是多包？

**结论：v2 保持单 bundle 包（`@research-desk/bundle`）；包内部用普通 ESM 目录分层（contracts/core/adapters/flows/host），不要发布多个互相依赖的 npm 包，也不要退回 `architecture-v2.md` 的 monorepo 多包形态。**（证据等级：官方 + 源码 + 实测；设计推荐属推断）

- DSH 的 bundle 定义是：一个 `package.json` 声明 `dsh.bundle.patch`，其 `cordis.patch.yml` 用 `insert` 列出插件行。Host-only bundle 可以**没有依赖、安装脚本或构建工具**。[来源：`host-plugin.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/host-plugin.md)（官方，L7–27）。
- 一个包里可以 Host 与 Client 两个入口（`exports` 的 `./client` + `dsh.client`），社区 `@copylee/dsh-academic`、`dsh-free-search`、`dshmarket`、`dsh-connect-workbuddy` 四家全是**单 bundle 包 + 一个 cordis.patch.yml 的 row**，且没有互相引用的自研子包。[来源：`@copylee/dsh-academic package.json`](https://raw.githubusercontent.com/copylee711/dsh-academic/HEAD/package.json)（源码）；[`dsh-free-search package.json`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/package.json)（源码）；[`dshmarket README`](https://raw.githubusercontent.com/dsh-market/dsh-market/HEAD/README.md)（源码/官方自身文档）；[`dsh-connect-workbuddy package.json`](https://raw.githubusercontent.com/dingminhua/dsh-connect-workbuddy/HEAD/package.json)（源码）。（注：本机安装版本核对分别为 0.5.4、1.2.2、1.88.2、5.40.0，见 [S1 实测兼容探针](C:/Users/Administrator/Desktop/插件开发/research/probes/s1-yt/compat-probe.json)）
- **patch 要最小**：官方 `dsh-base` 的 104 行 patch 与 `dsh-web-app` 的 121 行（外加 `cua.patch.yml` + 5 个 preset patch）是官方大包形态；小插件照此写会引入不必要的覆盖层与入口 id 风险。旧 bundle 的 patch 只有一条 `insert`、只含 `id/name/config`，这是对的。[来源：`dsh-base` 安装版 `cordis.patch.yml`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-base/cordis.patch.yml>)（源码/官方包）；[`dsh-base` 上游源码](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/bundle/base/cordis.patch.yml)（官方）；旧包 [`cordis.patch.yml`](<C:/Users/Administrator/Desktop/插件开发/cordis.patch.yml>)（源码/实测）。
- **`patch` 的 `config` 是整行替换，不是深合并**；后层写同一 `id` 的 config 就完全替换前层。`dsh-free-search` README 记录了一个真实反例：曾静态写 `- id: web config: searchProvider: ddg`，插件被禁用后留下悬空 provider，导致所有搜索报 "configured web provider \"ddg\" is not registered"；后来改成运行时接管、删掉静态覆盖。[来源：`dsh-free-search` 安装版 `cordis.patch.yml` 注释](<C:/Users/Administrator/.dsh/profiles/desktop/node_modules/dsh-free-search/cordis.patch.yml>)（源码）；[`dsh-free-search README`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/README.md)（源码项目说明）；[`host-plugin.md` L3](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/host-plugin.md)（官方）。→ **v2 的旧插件不要新增对其他插件行的静态 config 覆盖**；自己的配置只在自己的 row 里。
- **多包唯一正当理由**：你有独立版本节奏的复用库或外部消费方。Research Desk 的证据模型与插件强耦合、只给本插件用，拆包只会增加安装/更新/兼容成本（pnpm 链式依赖、peer 匹配）。旧 `docs/architecture-v2.md` 的"多 row + monorepo 多包"是规划，不是当前实现。[来源：旧项目 `docs/architecture-v2.md`](<C:/Users/Administrator/Desktop/插件开发/docs/architecture-v2.md>)（二手/旧规划）；[`dshmarket package.json` 的 2 个 runtime 依赖](https://raw.githubusercontent.com/dsh-market/dsh-market/HEAD/package.json)（源码）显示外部依赖带来的体积与更新负担。

**形态建议（推断）**

```
@research-desk/bundle
  package.json         # dsh.bundle.patch + 顶层 engines.dsh + dsh.client + exports + files；dependencies: {}
  cordis.patch.yml     # 一行 insert：id research-desk, name @research-desk/bundle, config 最小
  locale/en.json zh.json
  icon.svg
  src/                 # contracts.js core/ adapters/ flows/ host/index.js client.js（或 client/index.js）
  skills/<name>/SKILL.md   # 人可读源文本；嵌入 JS 由脚本生成（见 §7）
  docs/                # DETAIL.md 可选（≤1 张图）
```

---

## 3. 工具数量与粒度纪律

**结论：35 个常驻 `rd_*` 工具对固定 prompt 前缀是明显负担；v2 应把"模型必须直接调的低频能力"合并成少量入口工具（用 enum/op 或分层参数表达子操作），只有高频/独立的动作才单独成工具。常驻工具数建议以"能通过删除测试证明每个工具都值得"为准，量级上先以 ≤10–15 个为候选目标（推断，不是硬规则；需真实模型使用后再定）。**

- **实测预算**：活系统 `Tool.listTools` 共 105 个工具、schema JSON 92,892 字符，其中旧 `rd_*` 35 个占 29,249 字符（31.5%，均值 836/工具，最大 `rd_source_add` 1,797）。这是文本量，不是模型 token 实测，但已足以说明每增一个工具都在收固定前缀税。[来源：探针 S1-B](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-budget.md>)（实测）；[`tool-schema-cost.probe.json`](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-yt/tool-schema-cost.probe.json>)（实测）；[`Tool.listTools` 原始输出](<C:/Users/Administrator/AppData/Local/Temp/dsh-spill-8PfnqJ/session-696cd0851fa2/c90a0a225f21-cordis_inspect.txt>)（实测，临时溢出文件）。
- 官方模型体验条款：**每个可见定义都有固定 per-request 成本**，隐藏工具的 schema 成本随之移除；可见定义与顺序不变则前缀稳定，注册/注销/作用域限制会从第一个变化的 schema token 起使 KV 缓存失效。[来源：`dsh-tools README`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-tools/README.md>)（官方，L179–183）与[上游同文件](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/core/tools/README.md)（官方）。
- **官方 `tool-design.md` 纪律**：最小上下文起步；发现要显式（延迟加载的资源有清晰描述和可靠检索方式）；关键约束（权限、破坏性副作用、必需校验）放在相关动作前；输出有界（返回标识/路径供继续取，不倾倒日志/全文）；带局部邻近上下文并标明截断；**评估总工作量**（省 context 却导致更多搜索/重读/误用就不值得）；参数规则写在该参数上；同一事实只说一次；改定义后测首轮 prompt token。[来源：`tool-design.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/tool-design.md)（官方）。
- **真实社区对照**：`dsh-free-search` 以 **10 个自有模型工具**（`advanced_search`/`multi_search`/`platform_search`/`video_search`/`domain_search`/`research`/`cache_search`/`scholar_fulltext`/`scholar_citations`/`free_search_test`）+ 通过 provider 接管既有的 `web_search`/`web_fetch` 覆盖 46 个引擎 + 多搜索 + 检索 + 抓取，靠"参数/模式/引擎枚举"而不是一个引擎一个工具；`@copylee/dsh-academic` 16 个工具覆盖 Zotero + 多源论文 + 引文 + 核验（`zotero_*` 9 个 + `paper_*` 6 个 + `reference_verify` 1 个）。两家都比旧 35 个少一半，但能力并不小。[来源：`dsh-free-search README`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/README.md)（源码/项目说明）；[`dsh-academic README`](https://raw.githubusercontent.com/copylee711/dsh-academic/HEAD/README.md)（源码/项目说明）；工具名由 `Tool.listTools` 实测计数（[S1-B](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-budget.md>)）。
- **工具契约本身**：`defineTool` 做参数 schema 校验与输出 schema 快照校验，工具 `execute(args, exec)` 必须观测/转发 `exec.signal`；`output.render` 决定模型可见文本，规范值与呈现分离；`isConcurrencySafe` 只有明确返回 `true` 才并行；`tools/pre-execute` **有意不允许**改写 `exec.arguments`；`timeoutMs` 只是声明，强制执行要 `dsh-tool-call-timeout-policy`。失败是普通工具结果，不结束回合。[来源：`dsh-tools README`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-tools/README.md>)（官方）；[`tool-design.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/tool-design.md)（官方）；[`practices.md` L16–18](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方）。
- **关于 `deferLoading`**：官方源码 README 说 `defineTool()`、注册表 schema 投影与系统提示词组装会保留 `deferLoading:true`，它请求延迟加载定义；但不产生 `tool-addition` 记录，具体 provider 执行限制见 LLM 包已知限制。**本轮未在活系统验证它在当前模型/供应商上的实际效果**，不能把它当主方案。[来源：`dsh-tools README` L212](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-tools/README.md>)（官方；执行限制未验证）。
- **合法减少工具的手段**（官方）：
  1. **工具收缩**：`ctx.tools.restrict()` 只移除可见工具（按 agent 作用域），schema 成本被去掉；`ctx.tools.guard()` 只拒绝。
  2. **tools 参数合并**：把一组同族操作做成一个工具（例如检索/导入/流程用 `op` 或分层参数）。dsh-free-search 的多模式搜索就是先例。
  3. **可选能力以 service 存在性决定**：`inject` 缺失则不激活，`ctx.get()` 读可选服务；但注意 `apply` 阶段注册的工具集合变化会改前缀（一次加载期变化可接受，不要每会话变）。[来源：`practices.md` L10、L17、L20](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方）；[`dsh-free-search README`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/README.md)（源码）。

**旧 35 个的工具审计（— 建议不是删功能）**

- 台账核心 7 个（`rd_source_add`、`rd_passage_add`、`rd_claim_add`、`rd_gap_add`、`rd_ledger_status`、`rd_check_paragraph`、`rd_check_manuscript`）：**保留**；前四个是写台账的唯一入口，语义不可混。
- `rd_ledger_status` + `rd_library_status`：功能重叠，候选合并为一个体检工具（或 status 用 op 切换视图）——旧客户端的两个 toolview key 可只保留一个。[来源：旧 `client/index.js` 注册两 key 的源码](<C:/Users/Administrator/Desktop/插件开发/client/index.js>)（源码）与 [S1 repo 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-repo.md>)（实测）。
- 检索/流程 15 个中，`rd_wos`/`rd_springer`/`rd_elsevier` 是注册制/需 key 的可选源、无 key 干净跳过；`rd_search`/`rd_search_import`、`rd_review_*` 5 个（init/search_log/screen/extract/status）是流程链。建议：**保留 `rd_search` 作为统一入口（sources 参数点选注册制源），把 3 个付费源适配器合并进统一入口或降为可选子能力**；`rd_review_*` 可考虑按"init → log/screen/extract → status"合并为 2 个（init/record/status）或交给技能编排（推断）。
- 视频/写作/其他中 `rd_capability` 是必要的降级声明入口；`rd_video_pack`/`rd_dissect`/`rd_draft_prepare`/`rd_draft_review` 低频重任务，候选合并为一个 `rd_studio`/按 op 分派，或保留但通过限制只在写作/视频技能激活时可见（推断）。无论哪种，**在不是默认场景时不要把全部 35 个暴露给所有会话**。

---

## 4. 懒加载与按需

**结论：v2 的"按需"优先用官方已有的三层机制——技能正文按需加载、可选服务以 `ctx.get` 软依赖、按 agent `ctx.tools.restrict()` 隐藏低频工具——而不是自己发明动态工具注册。**（证据等级：官方 + 推断）

- **技能天然两段式**：`skill` 工具初始/替换目录里是名称+有上限的描述，正文只在选中时加载进保留历史；提供方每次 `load` 重读正文，frontmatter 变化才使目录失效；资源子目录变更不使目录失效。这就是现成的"按需知识"。[来源：`dsh-skill-filesystem README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/skill/skill-filesystem/README.md)（官方）；[`dsh-skill README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/skill/skill/README.md)（官方）。
- **技能的两种接入**（插件的选择）：
  - `ctx.skills.register(...)`：内嵌（in-memory）技能，registry 填默认调用策略与 `runtime` 提供者标签；同名 runtime 注册会替换/遮蔽（README L52）。
  - `ctx.skills.registerProvider(...)`：提供方实现 catalog/load；disposer 移除提供者（README L53）。
  - 旧包用 `ctx.skills.register` 内联三技能，并在 try/catch + effect 里登记 disposer；可审查性来自仓库 `skills/*.md`，但两者实测内容不同——见 §7。[来源：`dsh-skill README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/skill/skill/README.md)（官方）；[旧 `packages/host/index.js` registerSkills](<C:/Users/Administrator/Desktop/插件开发/packages/host/index.js>)（源码）；[S1 repo 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-repo.md>)（实测）。
- **技能 frontmatter 的硬规则**：`name` 必须 kebab-case，`description` 必填；调用策略键是**小写连字符** `disable-model-invocation`、`user-invocable`；非法布尔拼写（如驼峰）会**丢弃整个技能并警告**，不是只忽略字段。旧三技能只有 name + description，合法。[来源：`dsh-skill-filesystem README` L34–40](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/skill/skill-filesystem/README.md)（官方）；旧 [`skills/*/SKILL.md`](<C:/Users/Administrator/Desktop/插件开发/skills>)（实测）。
- **Client 侧懒加载**：`client` bundle 是惰性工厂，模块系统扫描 enabled rows 组 `__DSH_BOOT__`；`dsh.client.immediately` 是 stage-one 预取标记（boolean，源码校验），**改 manifest 本身不会热生效**，要 entry restart/Host restart 才读到。[来源：`dsh-client-modules README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/client/modules/README.md)（官方）；[安装版 `dsh-client-modules/lib/index.js`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-client-modules/lib/index.js>)（源码，L158/L1283 校验 immediately boolean）。
- **不要靠动态注册工具实现"按需"**：注册/注销会从第一个变化的 schema token 起失效 KV 缓存（§3）；且工具名集合变化会改变模型对可用动作的认知，导致旧会话历史里的调用与当前定义错位。改由每 agent 的 restrict 或工具内参数分派，更稳。[来源：`dsh-tools README` L183](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-tools/README.md>)（官方）；[`practices.md` L10、17](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方）。

---

## 5. 依赖策略：零运行时依赖 vs 可选外部依赖

**结论：v2 的 `dependencies` 应为空（或偶尔的零原生 JS 小库）；宿主 `@deepseek-ai/*` 放 optional peerDependencies 或干脆不声明（有 `engines.dsh` 时 peer 被忽略，但类型/构建仍需 devDep）；Python/yt-dlp/ffmpeg/CDP 浏览器只作为"外部可选能力"，启动时不假设可用，失败必须显式降级并说明缺什么。**（证据等级：官方 + 源码 + 实测）

- **官方 Host-only bundle 可以不要 dependencies / 安装脚本 / 构建工具**。[来源：`host-plugin.md` L7–27](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/host-plugin.md)（官方）。
- **旧包 `dependencies={}`**，devDep 仅 schemastery，peer optional schemastery；`engines.node` 声明 `^22.19.0 || >=24.0.0`。这符合"分享给朋友"的目标。[来源：旧包 `package.json`](<C:/Users/Administrator/Desktop/插件开发/package.json>)（源码/实测）；[S1 compat 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-yt/compat-probe.json>)（实测）。
- **社区真实对照**：
  - `@copylee/dsh-academic`：`dependencies` 为空，`peerDependencies` cordis/schemastery/react 均 optional；成本是包体 3.7 MB（lib 内打包了 pdfjs 2 MB 与 index.js 821 KB）——体积换零运行时依赖。[来源：`dsh-academic package.json`](https://raw.githubusercontent.com/copylee711/dsh-academic/HEAD/package.json)（源码）；本机文件统计见 [S1 repo 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-repo.md>)（实测）。
  - `dsh-free-search`：`dependencies` 为空，用 8 个 optional host peers；所有 46 引擎自行实现，`bin` 额外提供 MCP server，仍做到无第三方 runtime 依赖（除生成的 lib 内置代码）。[来源：`dsh-free-search package.json`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/package.json)（源码）。
  - 反例：`dshmarket` 带 `js-yaml` + `undici` 两个运行依赖、4.3 MB；`dsh-connect-workbuddy` 把 `@deepseek-ai/schemastery` 放进 `dependencies` 且自带 `prepare: npm run build`（33 文件 6.3 MB + 截图）。对用户来说每次安装要跑 pnpm/构建脚本，对"分享给朋友"是负担。[来源：`dshmarket package.json`](https://raw.githubusercontent.com/dsh-market/dsh-market/HEAD/package.json)（源码）；[`workbuddy package.json`](https://raw.githubusercontent.com/dingminhua/dsh-connect-workbuddy/HEAD/package.json)（源码）；[`workbuddy README`](https://raw.githubusercontent.com/dingminhua/dsh-connect-workbuddy/HEAD/README.md)（源码/项目说明）；体积见 S1 repo 探针（实测）。
- **外部二进制不是包依赖**：旧包只有 `pdf_structure.py` 被 `pdf.js` spawn（`findPython` 依次 `RD_PYTHON` → 常见路径 → `python3`/`python`），`video_probe.py`/`figure.py` 未在 JS 中接线（死代码/未完成）；`ffmpeg`、`yt-dlp`、`whisper` 未随包。[来源：旧 [`packages/adapters/src/pdf.js`](<C:/Users/Administrator/Desktop/插件开发/packages/adapters/src/pdf.js>)（源码）；[S1 repo 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-repo.md>)（实测）；旧项目 [`docs/RESTART-BRIEF.md` §4/§5.4/§6](<C:/Users/Administrator/Desktop/插件开发/docs/RESTART-BRIEF.md>)（二手/自述）。→ v2 规则：能力探测工具（`rd_capability` 这类）是必须的，报告 `available/python/path/hint`，缺什么明说；不要用"状态码/空数组"伪装成功；不要把外部能力缺失变成整个插件的加载失败。
- **宿主包不随插件分发**：`@deepseek-ai/dsh-*` 由 DSH 安装解析（bundle 依赖宿主安装）。旧 package.json 未把 `@deepseek-ai/*` 放 dependencies，正确；社区以 optional peer 声明版本区间。有了顶层 `engines.dsh` 时 peer 被整体忽略（只用于安装前检查之外？精确规则：`engines.dsh` 独自决定）；v2 保留 `peerDependencies` 仅作类型/可选最小集合，并写 optional。[来源：`locate-docs.md`/`plugin-development.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/plugin-development.md)（官方"bundled packages resolve from installation"）；[`dsh-version.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/dsh-version.md)（官方）；[S1 compat 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-yt/compat-probe.json>)（实测）。
- **凭据不是配置**：官方 `dsh-credentials`：配置只引用 key 名（如 `DEEPSEEK_API_KEY`），值由凭据服务存；`describe()` 报告是否配置/来源/可写而**绝不返回值**；插件持有的授权记录走 `ctx.credentials.modifyRecord(<scope>/<id>, …)`；修改配置在运行期用 `configEditor.edit(entry, …)`，不直接重写 profile 的 `cordis.patch.yml`；secret 不放 Config。[来源：`dsh-credentials README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/credentials/credentials/README.md)（官方）；[`configuration.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/configuration.md)（官方）。旧插件用工作区 `_keys.local.env`（已 gitignore、值未读取）与官方凭据存储不同；v2 应优先 `ctx.credentials`（若服务缺失按官方 fallback 读取环境变量），同时明确告知密钥来源。**本次未读 `_keys.local.env` 的任何值**；只确认 4 个 key 名 WOS_API_KEY / SPRINGER_OA_API_KEY / SPRINGER_API_KEY / ELSEVIER_API_KEY。[来源：本地上文键名清单与 `.gitignore`](<C:/Users/Administrator/Desktop/插件开发/.gitignore>)（实测）；[`dsh-credentials README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/credentials/credentials/README.md)（官方）。

---

## 6. 错误处理与降级

**结论：v2 的错误面分三层——(a) 工具执行失败是普通结果并说明缺什么；(b) 能力/来源缺失以 `rd_capability` 和结果级标记显式化，绝不静默返回空当作"没有"；(c) 插件启动期只在配置/契约不合法时失败，可选外部能力缺失不让插件不加载。**（证据等级：官方 + 源码 + 实测；部分为推断）

- 官方：工具执行失败不解结束回合，返回普通错误结果路径（`ToolArgsError` 等）；`exec.signal` 必须观测，取消是协作式；输出 schema 强制规范值。[来源：`dsh-tools README`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-tools/README.md>)（官方）。
- **配置校验**：`Config` 由 Schemastery schema 校验，`apply` 拿到的是已校验配置；`ctx.config` 不可用于读配置，配置即参数；可选服务用 `ctx.get` 软读取，缺了不激活/降级。[来源：`dsh-doc` 技能与 `practices.md` L20](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方）；[`configuration.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/configuration.md)（官方）。
- **不可依赖"HTTP 200 即有内容"**：旧项目踩坑（DuckDuckGo 反爬页、Startpage Anubis 挑战页、IEEE 202 空壳）说明必须校验正文/内容，而不是只看状态码；这是二手自述，但被旧代码的 `isCitableArticle`/内容校验印证（见旧 `docs/RESTART-BRIEF.md` §5.6）。[来源：旧 `docs/RESTART-BRIEF.md`](<C:/Users/Administrator/Desktop/插件开发/docs/RESTART-BRIEF.md>)（二手；旧代码可复核，未在本轮重跑外部 API）。
- **社区优秀做法**：`dsh-free-search` 失败分类（额度/鉴权→会话冷却；反爬→短退避；超时/5xx/限流→重试一次；解析失败→不冷却）、按 key 冷却落盘、key 打码、诊断列出每个引擎当前为何不可用；扩展缺失时工具消失（不半坏）。[来源：`dsh-free-search README`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/README.md)（源码/项目说明）。`@copylee/dsh-academic` 有完整的 known limitations 表（开放获取才可读、知网只题录、Zotero 7–9 只读等），并在无 OpenAlex/S2 key 时说明限流与跳过。[来源：`dsh-academic README`](https://raw.githubusercontent.com/copylee711/dsh-academic/HEAD/README.md)（源码/项目说明）。
- **错误不泄密**：凭据值不在配置 UI/诊断中出现（`describe()` 不返回值）；key 只发给对应服务；MCP 插件 README 明确浏览器永远拿不到 URL/command/headers/env/credentials，其 RPC 通道 loopback-only。[来源：`dsh-credentials README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/credentials/credentials/README.md)（官方）；[`dsh-mcp-apps README`](https://raw.githubusercontent.com/sugarforever/dsh-mcp-apps/HEAD/README.md)（源码/项目说明）。
- **失败要可见且有复核路径**：过滤结果必须报告"原始 N → 过滤 M"与样本；不能把拿不到的内容凭标题猜出来（视频无字幕时只能标"无转录"）；旧项目要求"拿不准的放行，误删用户无法察觉而漏掉用户能察觉"。[来源：旧 `docs/RESTART-BRIEF.md`](<C:/Users/Administrator/Desktop/插件开发/docs/RESTART-BRIEF.md>)（二手/自述）与 [旧 `docs/CONTRACTS.md`](<C:/Users/Administrator/Desktop/插件开发/docs/CONTRACTS.md>)（源码文档）。

---

## 7. 文档单一真相源

**结论：v2 必须有且只有一份"当前事实"来源。工具清单/数量、能力状态、限制、验证项由代码或测试派生（生成/校验），不能靠 README 手写。UI 用的 `locale` 元数据写稳定描述 + 限制；细节图可选（至多 1 张）。**（证据等级：官方 + 实测 + 二手）

- 官方**展示元数据**：Plugin Manager/Settings 从导出 locale JSON 的 `meta.title`/`meta.description` 和导出资源 icon 读取；详情页用 `meta.detail` 指向的文档（否则 README）。`meta.description` 要说明功能、怎么用、关键限制、数据去向/触发点；`meta.detail` 可选（单图文档，≤1 MiB 默认）；缺失/超限会显示错误而不是回退 README。`files` 必须包含 patch、locale、icon、详情文档与全部运行文件；打包后要检查 packed file list；link 目录安装不会用 `files` 过滤。[来源：`host-plugin.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/host-plugin.md)（官方，L31–59）；[`plugin-details.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/plugin-details.md)（官方）。
- **旧包的漂移是反例**：README 写"合计 709 项"与约 20 个工具，实际活系统是 35 个 `rd_*`/105 个总工具；locale 的 zh/en 描述还写"7 个工具"；`docs/guides/API-KEY-获取指南.md` 开头仍说 WoS/Springer 未实现；`docs/VERIFICATION.md` 状态表停留在更早轮次。[来源：旧项目 `docs/RESTART-BRIEF.md` §6](<C:/Users/Administrator/Desktop/插件开发/docs/RESTART-BRIEF.md>)（二手/自述）；本轮对该 4 项的抽查与 [S1-B 实测](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-budget.md>) 一致；[旧 `locale/zh.json`](<C:/Users/Administrator/Desktop/插件开发/locale/zh.json>)、[旧 `README.md`](<C:/Users/Administrator/Desktop/插件开发/README.md>)（源码/实测）。
- **技能双版本**：旧仓库 `skills/*/SKILL.md` 正文去 frontmatter 为 2309/2504/2214 字符，而 host 内联生效的 `SKILLS` 同一技能名为 764/507/559 字符（host 注释说明内联是精简版，完整版"同时在仓库 skills/ 下供人阅读"）。因此**模型加载的与仓库里人读到的不一致**。v2 规则（推断）：`skills/<name>/SKILL.md` 作为唯一源文本，用脚本生成"内嵌注册"的 JS 模块并在测试中校验两者一致；或反向（host 内联唯一源，生成 Markdown）。不要双写无检查。[来源：S1 repo 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-repo.md>)（实测）；旧 [`packages/host/index.js` SKILLS](<C:/Users/Administrator/Desktop/插件开发/packages/host/index.js>) 与 [`skills/*/SKILL.md`](<C:/Users/Administrator/Desktop/插件开发/skills>)（源码）。
- **文档内容标准（社区最佳）**：`@copylee/dsh-academic` 的 README 有功能表、设置项默认值表、Zotero 修改确认（两层）、隐私与数据去向、限制（付费墙/OA/扫描件/来源限流）、第三方许可来源；`dsh-connect-workbuddy` 有风险提示、免责声明、逐项已知限制、隐私/脱敏、平台支持、CHANGELOG、THIRD_PARTY_NOTICES.md；`dsh-free-search` README 记录故障分类/缓存/回退/多 key/诊断/窗口期限制。[来源：`dsh-academic README`](https://raw.githubusercontent.com/copylee711/dsh-academic/HEAD/README.md)；[`dsh-connect-workbuddy README`](https://raw.githubusercontent.com/dingminhua/dsh-connect-workbuddy/HEAD/README.md)；[`dsh-free-search README`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/README.md)（均源码/项目说明）。→ v2 README 至少含：安装、工具清单表（生成）、数据目录与隐私、可用能力/缺什么、已知限制（诚实）、许可与第三方声明、版本要求。
- **版本升级文档**：官方有 `docs/upgrade-guide/`，按 `v<T>` 目录描述从 vT 到下一版本的破坏；不能用 `engines.dsh` 区间当起始版本，要按具结版本逐版读；本机安装的 `docs/` 不完整（本探针尝试列 `docs/user` 在 app.asar 中不存在）。[来源：`upgrading.md`](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/upgrading.md>)（官方）；探针记录见 [S1-A](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-compat.md>)（实测：`docs/user` ENOENT）。

---

## 8. 分发与版本兼容

**结论：v2 的 `engines.dsh` 放顶层，以运行版本为下界（`^0.3.0-rc.2`，或明确实测过的显式范围）；不要再用嵌套 `dsh.engines`。发布物是预构建可运行包，用户机不跑构建/原生安装脚本；不要依赖版本豁免。**

- **顶层 `engines.dsh` 的规则**：官方 `dsh-version.md` 要求以运行版本为下界、原样带上预发布后缀；`^0.3.0-rc.2` 接受 `0.3.0-rc.2`、`0.3.0`、`0.3.x`、不接受 `0.4.0`；预发布参与范围匹配；`engines.dsh` 存在时**独自决定**，否则检查 `@deepseek-ai/dsh` 和 `@deepseek-ai/dsh-*` peer；空/非法/`workspace:` 的 engines.dsh 会拒绝所有版本；无任何声明则任意版本都加载；拒绝返回 `incompatible-version` + `runtimeVersion` + `requirements`。[来源：`dsh-version.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/dsh-version.md)（官方）；[`dsh-app-boot/src/index.ts`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/boot/app-boot/src/index.ts)（源码；安装版 `lib/index.js` 的 `unmetRequirements`/`evaluatePluginCompatibility` 已读）。
- **实测当前旧声明是无效字段**：旧包把 `>=0.2.1-rc.2 <0.3.0-0` 写在 `dsh.engines.dsh`（嵌套），而 0.3.0-rc.2 内核只读顶层 `engines.dsh` 或 DSH peers；全量 grep 1480 个 `.js/.mjs` 无 `dsh.engines` 读取点。它当前仍加载只是因为内核不读该字段；若提到顶层，0.3.0-rc.2 会被判不兼容（`semver.satisfies` false）。[来源：[S1-A 兼容探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-compat.md>)（实测/源码）；[`package.json`](<C:/Users/Administrator/Desktop/插件开发/package.json>)（源码）。同系统里的真实拒绝案例：`@deepseek-ai/dsh-subagent-codex@0.2.2-rc.5` 因 peer 锁定旧版被 `incompatible-version` 拒绝（`plugin_manager list_bundles` 实测，见探针）。
- **对照社区**：`dsh-free-search` 与 `workbuddy` 把 `engines.dsh` 放顶层；`dsh-academic` 仍放嵌套（0.5.4，实际内核不读，属同风险）——**多数插件把引擎字段写错位置**，是社区普遍问题，不能盲抄。[来源：各包 `package.json`（同上链接）](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/package.json)（源码）；[S1-A](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-compat.md>)（实测）。
- **分发路线**：本地包 `plugin_manager install_bundle` 或 UI **Plugins → Add plugin**；UI 安装通过 profile 管理层（不要手写 profile 的 package.json/cordis.patch.yml，也不要 pnpm 在 profile 目录里执行安装操作）。本地 link 安装不会复制文件，`files` 不过滤；打包后检查 packed file list。`files` 要包含运行所需全部文件、patch、locale、icon、详情文档。Host-only bundle 无需构建/安装脚本（把编译产物放入发布包）。[来源：`plugin-development.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/plugin-development.md)（官方 L5）；[`host-plugin.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/host-plugin.md)（官方 L38、L73–77）；[`dshmarket README`](https://raw.githubusercontent.com/dsh-market/dsh-market/HEAD/README.md)（源码/项目说明，含 Desktop profile 与 `dsh plugin --profile web` 的区别）。
- **更新与 pnpm 发布等待期（实践陷阱）**：`workbuddy` README 提示升级时写精确版本号，因为 pnpm 新版本等待期（`minimumReleaseAge`）可能静默跳过刚发布的版本并装回旧版；`dsh-free-search` 也记录 24 小时发布冷却导致"显示已升级"误报。→ 分发说明和升级检查必须读回实际安装版本，不凭 UI 宣称。[来源：`workbuddy README`](https://raw.githubusercontent.com/dingminhua/dsh-connect-workbuddy/HEAD/README.md)；[`dsh-free-search README`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/README.md)（源码/项目说明）。
- **可发现性**：官方 README 让社区插件加 `dsh-plugin` GitHub topic；`awesome-dsh-plugin` 收录要求声明 `dsh.bundle` 并能 `dsh plugin add` 安装；市场索引包含名称/版本/engines/描述/截图。v2 至少加 `dsh-plugin` topic、有 icon/locale/README、`dsh.bundle.patch`、顶层 `engines.dsh`。[来源：[official README](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/README.md)；[`awesome-dsh-plugin README`](https://raw.githubusercontent.com/awesome-dsh-plugin/awesome-dsh-plugin/HEAD/README.md)；[GitHub topic 页](https://github.com/topics/dsh-plugin)（社区；实测抓取成功）。
- **本地开发/安装现状**：旧包以 `link:C:/Users/Administrator/Desktop/插件开发` 挂在 desktop profile；`list_bundles` 显示 enabled/installed true，`Config.listConfigs` 与 `Tool.listTools` 证实行已激活。但 `lib/index.js` 这类 `exports` 的入口需保持存在；目前 `main=packages/host/index.js` 与 `exports["."]=./packages/host/index.js` 一致、`./client` 指向 `client/index.js`。旧包无 `node_modules`，测试靠 Node 内置模块 + Python；干净环境能否从零安装**未验证**（RESTART-BRIEF 也记）。[来源：S1-A 实测](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-compat.md>)；旧 [`package.json`](<C:/Users/Administrator/Desktop/插件开发/package.json>)；旧 [`docs/RESTART-BRIEF.md` §6](<C:/Users/Administrator/Desktop/插件开发/docs/RESTART-BRIEF.md>)。

---

## 9. Client UI 形态

**结论：v2 Client 只做"工具结果内的 keyed 视图"，不做独立 tab/面板；注册在 `tool.call.toolview`，只覆盖 1–2 个产出具结构状态的工具；卡片与元素用宿主主题令牌；解析失败回退纯文本；不 require 任何宿主 Client 包。**（证据等级：官方 + 源码 + 实测；设计推断处标明）

- 官方推荐的 Web 扩展形态：在 slot 注册 React 组件，样式用 `--dsw-alias-*` 等主题令牌；不要用 Host 返回 iframe 页面（不继承主题/语言）；不要 require 宿主 Client 包；槽位本身分配空间，避免围绕宿主控件设计动效；文字走 Client locale 服务。[来源：`practices.md` L31–38](<D:/lan/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills/dsh-doc/references/practices.md>)（官方）；[`ui-plugin.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/ui-plugin.md)（官方）。
- **`plugins.tab` 不适合做业务数据面板**：旧客户端源码注释记录查过 `dsh-client-ui-plugin-manager` 的 slot contract，只有 install/update/openPackage 回调，没有业务数据通道；且不能 require 宿主 Client 包或读别的插件 DOM。该结论与官方 practices 一致；实测活系统 `Slots.listSubTree` 中 `tool.call.toolview` 是 keyed、scope=session 的槽，且已有 `rd_library_status`、`rd_ledger_status`、`paper_search` 等 occupants（registrant 中 `Nv` 为通用结果卡；是否真实显示仍需 UI 核对）。[来源：旧 `client/index.js` 注释](<C:/Users/Administrator/Desktop/插件开发/client/index.js>)（源码）；[S1 repo 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-repo.md>)（实测 Slots 输出）；[`dsh-client-ui-tool README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/client/ui-tool/README.md)（官方：toolview 按 wire 工具名 keyed）。
- **`dsh.client` 的最小声明**：`platform:'web'`、`exports['./client']`、`inject`（仅排序激活，不提供模块依赖）；`immediately` 是 boolean 的 stage-one 预取标记，不是"立即加载业务数据"；非 baseline 模块用 `dsh.client.external`。旧包 `inject:["@deepseek-ai/dsh-client-ui-tool"]` 与 `immediately:true` 合法，且客户端只 `require('react')`（baseline 模块表提供）。[来源：`ui-plugin.md`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/ui-plugin.md)（官方）；[`dsh-client-modules README`](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/client/modules/README.md)（官方）；[旧 `package.json`](<C:/Users/Administrator/Desktop/插件开发/package.json>) 与 [`client/index.js`](<C:/Users/Administrator/Desktop/插件开发/client/index.js>)（源码/实测）。
- **客户端工厂纯注册、无副作用**：`window.__ModuleLoader__.load({id, factory})` 里 `ctx.slots.inject(...)` 注册组件，disposer 随声明 collapse 回收；不要替换 app root、不要 append 第二个应用。[来源：`ui-plugin.md` L11–13](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/ui-plugin.md)（官方）；[旧 `client/index.js`](<C:/Users/Administrator/Desktop/插件开发/client/index.js>)（源码）。
- **UI 验证是必要的**：官方要求安装后检查 display metadata 与图标在英文+用户语言、检查详情页图与主题/宽度；无浏览器控制时只能检查资源并报告渲染未验证，不能从"安装成功"推显示成功。[来源：`host-plugin.md` L56](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/host-plugin.md)（官方）；[`plugin-details.md` L29–31](https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/HEAD/packages/preset/agent-preset/skills/dsh-doc/references/plugin-details.md)（官方）。**本任务未做 UI 截图/渲染验证**，只确认了 slot 注册与 LIVE 工具清单。

---

## 10. 测试策略

**结论：v2 必须有"三层门禁"——(1) 单元/契约测试（零网络、零模型、node 内置 test）；(2) 活系统契约探针（对安装版 DSH 的 `cordis_inspect`/真实 API，显式标记、不进默认 CI 外网）；(3) 留出集与真数据集成测试（真实论文/真实检索/真实视频字幕）+ 打包门禁（files 与 packed 清单一致、无密钥/大目录/边产物）。并且测试绿不推出结论对：要有反向样本和独立对照。**（证据等级：官方 + 实测 + 二手；部分为设计建议）

- **旧包测试事实**：20 个自检套件、本轮非 live 全部 0 失败共 1072 项；还有 holdout 6 个文件目录；但 `.git` 仅 baseline 一条提交，README/VERIFICATION/架构文档与实际漂移（§7）。这证明"套件全绿+数量大"不能保证文档/结论一致。[来源：旧 `docs/RESTART-BRIEF.md` §4/§6](<C:/Users/Administrator/Desktop/插件开发/docs/RESTART-BRIEF.md>)（二手/自述）；实测 `selftest*.mjs` 20 个、`.git` 一条 baseline 提交、`_holdout` 6 文件：[S1 repo 探针](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-repo.md>)（实测）；旧 `package.json scripts`（源码）。
- **社区测试/发布门禁**：`dsh-academic`、`dshmarket`、`workbuddy`、`dsh-free-search` 使用 `vitest run`，有多组 tsconfig、`pack:check`/`prepack`、preflight/assert-packages/verify-entries 类脚本、CI 徽章与 GitHub Actions（部分提供了 CI workflow 链接）。`dsh-free-search` 还有发布检查、`bin` MCP server 的测试；`workbuddy` 有 `check`（typecheck+build+check:pii+test）、`doctor` CLI、`verify:entries`。[来源：`dsh-academic package.json`](https://raw.githubusercontent.com/copylee711/dsh-academic/HEAD/package.json)；[`workbuddy package.json`](https://raw.githubusercontent.com/dingminhua/dsh-connect-workbuddy/HEAD/package.json)；[`dshmarket package.json`](https://raw.githubusercontent.com/dsh-market/dsh-market/HEAD/package.json)；[`dsh-free-search package.json`](https://raw.githubusercontent.com/DDDMUC/dsh-free-search/HEAD/package.json)（源码）。
- **DSH 必要的契约测试点**：① `Config` 是 Schemastery schema 且 `apply` 收到已校验值；② 工具 `output.schema` 对返回值的校验与 `render` 的模型文本；③ 工具实际注册数与说明文档/README 一致（从 `Tool.listTools` 或源码为唯一来源生成表）；④ package `exports`/`main`/`files` 与 `cordis.patch.yml` 解析通过（可用 `plugin_manager install_bundle` 真实安装到隔离 profile 测试；`host-plugin.md` 要求"干净环境安装要单独测"）；⑤ client slot key 与 host 工具名严格一致（旧客户端注释已说明 key 拼错不渲染——so 测试要断言 key 集合 == 工具名集合）；⑥ 技能 frontmatter 合法（kebab-case、布尔小写）；⑦ 版本范围顶层 `engines.dsh` 对运行版本命中。[来源：`host-plugin.md`/`ui-plugin.md`/`tool-design.md`（官方，见上）；旧 `package.json` + `scripts`（源码）；旧 `client/index.js`（源码）；S1-A 实测（嵌套 engines 反例）。
- **方法论（旧坑教训，必须继承）**：测试通过 ≠ 结论正确；用自己构造的样本调参会过拟合（留出集必须真实且调参期不看）；不断放宽正则会把真论证判成罗列（每条规则需反向样本）；`content` vs `text` 字段不一致只在非空库暴露（集成测试要有数据）；"HTTP 200 ≠ 有内容"；证据分级 L1 自测 / L2 外部标准 / L3 独立标注，交付只讲 ≥L2 能支撑的结论。[来源：旧 `docs/VERIFICATION.md`](<C:/Users/Administrator/Desktop/插件开发/docs/VERIFICATION.md>)（二手/自述，方法论）；旧 `docs/RESTART-BRIEF.md` §5.1（二手）。
- **建议（推断）**：v2 用 Node 内置 `node --test`（零依赖）写纯函数与契约测试；把需要真实网络的测试放 `scripts/live-*.mjs` 并用环境变量显式开启；把 `cordis_inspect` 活系统探针（版本/工具数/slot 是否注册）做成每轮发布前手跑；CI 最少跑离线套件 + 打包清单检查 + 文档/工具名一致性；发布前跑一次干净 profile 安装冒烟。**这次没有跑 v2 的 CI（v2 尚未开始），只基于现成事实给建议。**

---

## 11. 视频依据（二手，带字幕/时间戳）

- YouTube《如何开发一个DeepSeek Harness插件？》（01Coder，上传 2026-08-15，429 秒，访问时 3,848 次观看）中文字幕由 yt-dlp 拉取（169 条 cue），不是凭标题推断：
  - 00:00:41–00:01:02：一个最简单的插件只需要三个核心元素——可加载的模块入口、接收 Context 的 `apply` 函数、在 apply 里注册能力；需要配置时"再导出 Config 类型和对应的 Schema"。
  - 00:01:08–00:01:30：Host 是运行 DSH 的后端进程（模型、工具、网络、密钥）；Client 是浏览器里的 Web UI；同一个插件可只扩展 Host，也可同时有 Host + Client 入口。
  - 00:02:49–00:02:51："RPC 和工具注册都放进 `ctx.effect`"，卸载时由框架统一释放。
  - 00:06:30–00:06:45 回顾：先从最小结构开始（模块入口、apply、Context 注册、需要时的 Config Schema），能力变复杂后再加服务依赖、生命周期清理和 Client 入口。
  - 视频演示仓库 `@sugarforever/dsh-mcp-apps`（Host 用 MCP SDK 连接 stdio/Streamable HTTP，注册工具；Client 在工具结果区域创建沙箱 iframe 并用 App Bridge 把请求交回 Host；密钥/连接留在 Host）。[来源：[视频](https://www.youtube.com/watch?v=iieUVcoPjlI)（二手）；[探针下载的中文字幕 VTT](<C:/Users/Administrator/Desktop/插件开发/research/probes/s1-yt/iieUVcoPjlI.zh.vtt>)（实测获取）；[`dsh-mcp-apps README`](https://raw.githubusercontent.com/sugarforever/dsh-mcp-apps/HEAD/README.md)（源码）；[`dsh-mcp-apps package.json`](https://raw.githubusercontent.com/sugarforever/dsh-mcp-apps/HEAD/package.json)（源码）]
- 对我们的含义：该视频的讲法与我们官方文档结论一致——**最小结构起步、Host 拥有网络与密钥、Client 只渲染**；但视频基于 2026-08 的版本（当时为 0.1.0-rc 阶段？README 的依赖写 ^0.1.0-rc.6，未核对精确时间）；不能拿它证明 0.3.0-rc.2 的具体 API；只作为"结构顺序"的二手佐证。[来源：[视频](https://www.youtube.com/watch?v=iieUVcoPjlI)（二手）；[`dsh-mcp-apps package.json`](https://raw.githubusercontent.com/sugarforever/dsh-mcp-apps/HEAD/package.json)（源码）。

---

## 12. 其他生态证据（GitHub / 列表）

- GitHub `topic:dsh-plugin`：实测 API 返回 `total_count=39256`、按 star 前 40 有大量"Dsh 生态"项目（deepseek-harness 官方 295k+、dsh-our-free-model、dsh-market、dsh-desktop、dsh-TUI 等）；但高 star 列表混入不少与插件开发无关的项目（README 主题标注泛化），**star 数不能当质量证据**。[来源：[GitHub API 搜索结果（实测，2026-12-15）](https://api.github.com/search/repositories?q=topic:dsh-plugin&sort=stars&order=desc&per_page=40)（实测）；[GitHub topic 页面](https://github.com/topics/dsh-plugin)（社区/实测抓取）]（访问时 API 匿名限额紧张，曾出现 403；结果已在上文/探针记录）。
- `awesome-dsh-plugin` 列表的收录门槛：能 `dsh plugin add` 安装、声明 `dsh.bundle` 清单、实际做到描述一行的功能、被维护；并明确说"列表不排名也不做质量评审"，安装第三方插件是在你机器上跑代码（可比工具审批更广）。这句话直接支持"插件代码要小、可审计、依赖少"的路线。[来源：[`awesome-dsh-plugin README`](https://raw.githubusercontent.com/awesome-dsh-plugin/awesome-dsh-plugin/HEAD/README.md)（社区/源码）]。
- 安装/使用陷阱的生态例证：`dsh-our-free-model` README 提醒 npm 上裸名 `dsh-our-free-model` 是第三方打包且改了文件（用裸名可能装到非原始发布）；DSH 默认选兼容版本，写精确版本号避免更新跳过。→ v2 发布时用 scoped 包名、写清官方来源、锁定发布文件；不要把"同名"当身份。[来源：[`dsh-our-free-model README`](https://raw.githubusercontent.com/Ebony-Vinyl/dsh-our-free-model/HEAD/README.md)（社区/源码）]（二手/项目说明）。
- 其他教程（如 lgiang517 的《DeepSeek Harness 插件开发指南》与掘金/CSDN 系列）在 2026-08 左右写作，基于 `0.1.0-rc.6` 的代码库，**版本已落后**；该指南自己写明"API 以你安装的实际版本为准"。→ 只当学习材料，不作为 v2 契约依据；本笔记不据其下断语。[来源：[插件开发指南首页](https://lgiang517.github.io/deepseek-harness-plugin-guide/)（二手/实测抓取）]。
- **X（Twitter）取证受阻**：`platform_search platform=x` 报需要 Grok Build 登录（`~/.grok/auth.json not found`）；`r.jina.ai` 镜像 401；Nitter 站点显示因 X Corp 法律要求停止服务的公告。**未取得任何可引用的 X 帖子**；本轮用 YouTube 字幕满足"视频或 X"的来源覆盖要求。[来源：`platform_search(x)` 返回错误（实测）；[nitter.net 页面公告](https://nitter.net/)（实测抓取）]。

---

## 13. 对 v2 的具体建议清单（可直接作为设计输入）

1. **包形态**：单 bundle；`dsh.bundle.patch` 单 patch 单 insert 行；包内 `src/` ESM 分层；Host/Client 两入口；无 `dependencies`，devDep 仅测试/类型所需。`files` 列全运行文件、locale、icon、README、可选详情图；发布前检查 packed 清单。
2. **版本**：顶层 `"engines": { "dsh": "^0.3.0-rc.2" }`（可核对后扩展到实测过的 0.2 系列）；保留 `engines.node`；不要依赖版本豁免；不使用嵌套 `dsh.engines`。
3. **工具**：先定义"最小充分工具集"（台账写 4 + 状态/体检 1 + 检索 1 + 流程 1–2 + 写作/视频 1–2 + 能力探测 1，作为**候选**，以真实使用验证）；把低频多步骤能力作为入口工具内的 op 参数或技能编排；不对每个数据源、每个平台单独开工具；`rd_capability` 报告能力；工具参数 schema 有界、参数规则写在参数上；返回结构化规范值 + 短 `render` 文本；写操作工具与读工具分离。
4. **按需**：技能是唯一按需知识层；常驻工具按 agent 可见性（restrict）或 apply 期 config 开关；**不做每会话动态增删工具**；`deferLoading` 先列为待验证选项不作为依赖。
5. **依赖/凭据**：Python/yt-dlp/ffmpeg 等外部能力不随包，经能力探测显式降级；凭据通过 `ctx.credentials`（缺失则显式 fallback 到环境变量/旧文件并告知来源），Secret 不入 Config、不入返回值、不入日志；旧 `_keys.local.env` 若延续要有迁移/说明，不能当默认凭据存储。
6. **错误**：所有外部调用区分"不可用 / 限流 / 反爬 / 解析失败 / 空结果"；空结果与失败分开；过滤可见；无字幕/无全文不猜；文本/数据边界标记 clear（网页内容视为不可信数据）。
7. **文档**：README 为功能/限制/隐私总入口；locale `meta.*` 写用户可见的稳定说明；工具表、能力表、计数从代码/测试生成；`skills/*.md` 与内联代码只允许一个源，另一为生成物并有 drift 测试；文档不再写当前版本号/项数在正文中而不自动更新；旧 `docs/` 归档一份，不参与声称。
8. **Client**：仅注册 `tool.call.toolview` 的 1–2 个 key（与工具名严格一致）；theme token、无外部包、解析失败回退；不做 permissions/settings 页面除非确有配置需要；不做独立 tab。
9. **测试**：离线纯函数/契约测试（node 内置，零依赖）；harness 契约探针（版本/工具数/slot/config schema）；真实数据留出集（旧 `_holdout` 与真实论文）；干净 profile 安装冒烟；打包清单/无密钥/pii 检查；CI 最小门禁。测试每一项写清 L1/L2/L3 证据边界。
10. **卫生**：先清出工作区的 `_edge_profile/`（本轮看到的 578.8 MB，已 gitignore 但不应留在交付树）；`research/` 是否入库由 lead 决定；旧 key 文件 gitignore 保留；LICENSE + THIRD_PARTY_NOTICES（如果内嵌第三方代码）。

---

## 14. 未验证 / 受阻（必须如实记录）

- UI 渲染（toolview 是否实际显示、locale/图标显示）**未验证**：本轮没有浏览器连接与截图；仅验证 slot 注册树、包资源和 `Tool.listTools`。
- X 帖子未取得（登录要求/镜像 401/Nitter 公告）；用视频替代。
- `deferLoading` 在真实供应商上的效果未验证；仅读官方 README（且其自称 provider 限制见另一包）。
- 真实 token 计量未做：S1-B 是 schema 字符量，不是计费 token。
- 0.2.x 历史内核是否读嵌套 `dsh.engines` 未知（本机仅 0.3.0-rc.2；源码 grep 只针对当前安装版）。
- 本轮未启动/修改 DSH 状态；只用了只读的 `cordis_inspect`、只读 `plugin_manager` 列表、文件读取；没有安装/卸载/升级插件，也没有改 profile。
- 加载完整官方 `docs/` 时发现安装版 app.asar 中没有 `docs/user`；官方 `upgrade-guide` 未展开阅读（仅读索引说明与 `upgrading.md`）；不据此声明升级后果。
