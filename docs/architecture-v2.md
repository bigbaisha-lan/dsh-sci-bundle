# 研究台 · 骨架架构与开源方案 v2

> 本文回答三个问题：**整体骨架长什么样、凭什么能持续加功能、开源到 GitHub 要满足什么**。
> 所有结论标注来源类型：`[实测]` 本机验证 / `[官方]` DSH 文档与源码 / `[生态]` 社区仓库源码 / `[规则]` 市场收录规则。
> 未验证的部分标 `[待验]`，不写成结论。

---

## 0. 三句话结论

1. **不是"一个插件"，是"一个契约 + 一组可插拔能力 + 一套纪律"**。只有让模型忘掉就会退化的那部分才写成插件代码。
2. **骨架的价值在于冻结 L0 契约层**。这是唯一"改了就废历史数据"的层，其余全部可以在它上面长。
3. **开源不是发布时补的事**：包边界、许可证、peer 依赖范围、CI 门禁、市场收录规则，从第一天就要按公开项目设计。

---

## 1. 先说一个残酷的发现：生态里已经有人做了大半

我把 `topic:dsh-plugin`（31,047 个仓库，大量是蹭标签的非插件）和官方插件索引（139 条）都过了一遍，与本项目直接相关的有：

| 项目 | 它已覆盖的 | 对本项目的意义 |
|---|---|---|
| `@copylee/dsh-academic` `[实测已装]` | 多源检索、OA 全文、引文/BibTeX、参考文献核验、Zotero、11 个学术技能 | 检索与引用**不要重造** |
| `@58catmiao/dsh-sciwork` `[生态]` | 科研库面板、7 阶段预设、12 份期刊档案、引用核查闸门、投稿体检、五层自检脚本 | **与"论文写作"重叠最深的一个** |
| `863683348/dsh-plugin-academic-writing` `[生态]` | 大纲/摘要骨架、GB/T 7714·APA·MLA 引文格式、措辞质检 | 格式与清单层面已被覆盖 |
| `anitman/dsh-plugin-video-player` `[生态]` | yt-dlp 接入、cookies.txt 登录态、B站/YouTube 列表与 Range 流、DASH 合并、agent 推送队列 | **视频"拿得到"这件事已经被解决** |
| `439436269-ctrl/dsh-preview-media` | 侧栏音视频预览 | 播放已解决 |
| `7gzgn/dsh-douyin-publish` | 抖音投稿页操作（默认停手） | 发布侧已有 |

### 那我们还剩什么？

生态里**没有**的，恰好是你方法论里最硬的三块：

| 空白 | 说明 | 为什么别人没做 |
|---|---|---|
| **① 视频 → 结构化论点卡** | 不是"能播""能下"，而是"看完能提炼出可引用的主张、依赖前提、可操作步骤、可信度" | 视频插件都在解决播放和获取，没人解决"学" |
| **② 论证语法 lint + 证据台账** | sciwork 校验的是"引用覆盖率"和"期刊格式"，不是"这一段有没有退回罗列" | 需要语言学+论证结构建模，不是工程活 |
| **③ 论文与视频进同一张台账** | `Source = paper \| video \| web \| note`，`Passage` 定位符对论文是页码、对视频是时间戳 | 所有现有项目都把这两类当两件事 |

**定位一句话**：不做一个"学术插件"，做一个 **证据与论证的中间层**——上游接任何检索/任何视频/任何来源，下游产可审计的稿子。检索、播放、格式都外包给生态。

这个定位有一个巨大的好处：**它不与任何现有插件竞争，反而能消费它们**。

---

## 2. 回答你的问题：到底该不该做成插件？

不是所有东西都该是插件。DSH 里有五种扩展单元 `[官方]`：

| 单元 | 是什么 | 判定 |
|---|---|---|
| Bundle | npm 包 + `cordis.patch.yml`，**安装与升级单位** | 需要一次装齐 → 用 |
| Host 插件行 | `apply(ctx, config)` 模块 | **模型忘掉就会退化的逻辑** → 用 |
| Client 行 | Slot 里的 React 组件 | 用户要看/点 → 用 |
| Skill | 按描述匹配后才加载的说明书 | **需要判断与讲解的** → 用 |
| Agent Preset | 一整套插件组合 | 第一期不用 |

判定规则（建议写进 `AGENTS.md` 作为项目宪法）：

> **模型忘掉就会退化的，写成插件代码；模型理解了就能做好的，写成技能文本。**

按这条规则拆：

| 能力 | 形态 | 理由 |
|---|---|---|
| 台账写入/查询、去重、FTS 索引 | **插件** | 需要确定性和可重放 |
| 论证结构 lint、缺口三段式校验 | **插件** | 纯规则，不能被"这次算了吧"绕过 |
| 证据门（claim ⇄ passage 绑定） | **插件** | 必须代码强制 |
| 视频转写/抽帧/对齐 | **插件**（调外部工具与宿主服务） | 确定性流水线 |
| 什么算好综述、如何拆解范文 | **技能** | 是知识不是代码 |
| 期刊偏好、图表美学 | **技能 + 数据文件** | 会持续增补 |
| 知识库本体 | **工作区明文目录** | 用户资产，必须可读可带走 |
| 面板 | **Client 行** | 需要人看 |

---

## 3. 骨架：五层，一条硬边界

```
┌─────────────────────────────────────────────────────────────┐
│  L5 纪律层  skills/                                           │
│      综述解剖 · 论证写作 · 视频学习 · 图表规范 · 期刊偏好         │
│      ← 只有文本，随理解加载，不进上下文常驻成本                    │
├─────────────────────────────────────────────────────────────┤
│  L4 呈现层  packages/ui                                       │
│      台账浏览 · 论证结构视图 · 视频论点卡 · lint 报告             │
│      ← 只读投影，不写数据                                       │
├─────────────────────────────────────────────────────────────┤
│  L3 编排层  packages/flows                                     │
│      检索流程 · 视频流程 · 写作流程（解剖→骨架→填充→诊断）        │
│      ← 只管顺序与闸门，不含具体实现                                │
├─────────────────────────────────────────────────────────────┤
│  L2 能力层  packages/adapter-*                                │
│      检索源 · 视频源 · ASR · 视觉 · 图表 · 导出                 │
│      ← 全部是适配器，可增删、可替换、可禁用                        │
├─────────────────────────────────────────────────────────────┤
│  L1 核心层  packages/core                                     │
│      台账 · 存储 · 索引 · 去重 · 证据绑定 · 审计                 │
│      ← 唯一有权写 kb/ 的地方                                    │
├─────────────────────────────────────────────────────────────┤
│  L0 契约层  packages/contracts          ★ 最先冻结，改动最贵     │
│      数据类型 · schemaVersion · 迁移 · 适配器接口 · 错误码         │
└─────────────────────────────────────────────────────────────┘
                          ↓
              用户资产：工作区 kb/（明文，可 git，可带走）
```

### 3.1 三条不可逾越的边界

**边界一：只有 L1 能写 `kb/`。**
L2 适配器返回数据，L3 编排顺序，L4 只读——**任何越层写入都是 bug**。这条借鉴 `dsh-sciwork` 的做法：`research.py` 是唯一写入口，面板不直接改索引 `[生态]`。

**边界二：L0 之外的一切都可以随时增删。**
判断标准很硬：**加一个新功能时，需要改 `contracts` 吗？**
- 需要 → 这不是"加功能"，这是"改协议"，要走迁移
- 不需要 → 随便加，加一百个也不影响既有数据

**边界三：技能不写代码，代码不写文案。**
纪律、判断、写作方法全在 `skills/`；一旦写进插件代码里的提示词就会在升级中丢失语境，写进技能里的规则又会随模型遗忘而失效——两者必须各守其位。

### 3.2 为什么这样分层能"持续加功能"

因为**加功能的成本被固定在 L2**。举例：

| 明天想加什么 | 要动哪层 | 影响面 |
|---|---|---|
| 一个新文献源（如 Semantic Scholar） | L2 新增 adapter | 零 |
| 支持小红书视频 | L2 新增 adapter | 零 |
| 换一个更好的 ASR | L2 替换 adapter | 零 |
| 加一种图表后端（Origin / matplotlib / ECharts） | L2 新增 adapter | 零 |
| 加"开题报告"写作流程 | L3 新增 flow | 零 |
| 加一个"论证密度"检查项 | L1 新增 lint 规则 | 零（规则可配置） |
| 台账要存"作者机构"字段 | **L0 改契约** | 需要迁移 |

只有最后一行是要停下来想的。

---

## 4. L0 契约：先把最贵的东西定死

这是整个项目的真正资产。**代码可以重写，契约不能。**

### 4.1 四个核心实体

```jsonc
// Source —— 一切来源的统一入口
{
  "schemaVersion": 1,
  "id": "src_01J...",              // ULID，时间有序
  "kind": "paper | video | web | note",
  "title": "...",
  "identifiers": {                  // 各 kind 自己的定位信息
    "doi": "...",                   // paper
    "arxiv": "...",
    "platform": "douyin",           // video
    "url": "...",
    "durationSec": 723
  },
  "meta": { "authors": [], "year": null, "venue": null, "capturedAt": "..." },
  "role": "foundation | support | dispute | limitation | null",  // 论证角色，人可改
  "classification": {              // 四维，先分类后写作
    "byTheme": null, "byTheory": null, "byConclusion": null, "byMethod": null
  },
  "provenance": { "how": "search | zotero | upload | url", "queryId": "...", "at": "..." }
}

// Passage —— 可回溯的最小证据单元
{
  "schemaVersion": 1,
  "id": "psg_...",
  "sourceId": "src_...",
  "locator": {                     // ★ 论文是页码，视频是时间戳
    "kind": "page | timestamp | charRange",
    "page": 14,                    // paper
    "tStart": 312.5, "tEnd": 341.0,// video
    "snippet": "……"
  },
  "frameRefs": ["frame_07.png@314.2"], // 仅 video：承担论据的画面
  "contentHash": "sha256:..."       // 去重与完整性
}

// Claim —— 一句话判断，台账的核心
{
  "schemaVersion": 1,
  "id": "clm_...",
  "text": "参数化建模在同等精度下比直接建模快约 3 倍",
  "evidence": [
    { "passageId": "psg_...", "relation": "supports | refutes | limits" }
  ],
  "status": "proposed | verified | disputed | unsupported",
  "authority": "model | human",     // ★ 谁签的字，不可伪造
  "signedBy": null                   // 只有 human 能填
}

// Gap —— 缺口判断（方法论三段式的载体）
{
  "schemaVersion": 1,
  "type": "theoretical | methodological | empirical | contextual",
  "consensus": "……已有共识",
  "insufficiency": "……现存不足",
  "value": "……本研究价值",
  "authority": "human",             // ★ 缺口成立性只能由人裁定
  "ruling": "accepted | rejected | pending"
}
```

### 4.2 为什么这些字段是现在就必须定的

| 字段 | 如果以后才加会怎样 |
|---|---|
| `locator.kind` 支持 timestamp | 已录入的视频全部要重切 |
| `authority` / `signedBy` | 无法区分"模型猜的"和"你确认的"，台账直接失去审计价值 |
| `contentHash` | 无法做幂等入库，重复导入会污染 |
| `schemaVersion` | 第一次破坏性变更就会让所有人的库作废 |

`authority` 这个字段值得单独说：它把你说的"认识论分工"变成了**数据结构**。缺口成立性、判断句的证据基础——这些"不能交给模型"的东西，在台账里就表现为 `authority: "human"`。模型可以写 `proposed`，但永远不能自己签 `verified`。**这条规则由 L1 代码强制，不靠提示词自觉。**

---

## 5. L2 适配器：插件化的关键机制

所有外部能力都走同一套接口。这是"能持续加东西"的技术核心。

```ts
// packages/contracts/src/adapter.ts
export interface ResearchAdapter<TIn, TOut> {
  readonly id: string;              // 'semantic-scholar' | 'bilibili' | 'sensevoice'
  readonly kind: AdapterKind;       // 'search' | 'video' | 'asr' | 'vision' | 'chart' | 'export'
  readonly title: string;           // 面板显示
  probe(ctx): Promise<AdapterStatus>;   // ★ 可用性探测，缺失要明确降级
  run(input: TIn, ctx: AdapterContext<TOut>): Promise<TOut>;
}
```

### 为什么 `probe` 是必需的

因为**外部依赖一定会坏**。`[实测]` 本机就没有 yt-dlp、没有 ffmpeg、子进程默认出不了网。如果适配器失败是抛异常，用户看到的是"插件坏了"；如果是 `probe` 返回不可用并给出可读原因，用户看到的是"视频功能未启用：未检测到 yt-dlp，请安装或配置路径"。

这是从 `dsh-plugin-video-player` 学到的设计 `[生态]`：yt-dlp/ffmpeg 的定位顺序是 配置文件 → 环境变量 → PATH → `python -m yt_dlp`，第一个能通过 `--version` 的胜出。**多重降级不是过度设计，是这类插件的生存前提。**

### 适配器清单（第一期只实现标 ★ 的）

| kind | 适配器 | 实现 |
|---|---|---|
| search | `academic-bridge`（消费已装学术插件） | ★ |
| search | `harness-web`（消费宿主 `ctx.web`） | ★ |
| video | `bilibili` | ★ |
| video | `youtube` | ★ |
| video | `douyin` / `tiktok` | 尽力而为，标注不稳定 |
| asr | `harness-speech`（消费 `ctx.speechToText`） | ★ |
| asr | `local-whisper` | 可选 |
| vision | `harness-llm-image`（`ctx.llm.stream` 带图） | ★ 待验 |
| chart | `python-matplotlib` / `origin-bridge` / `client-echarts` | 后两者可选 |
| export | `markdown` / `docx` / `latex` / `bibtex` | ★ |

**注意 `academic-bridge`**：它不实现检索，只是把生态已有的检索能力包成统一接口。这样将来 `@copylee/dsh-academic` 被替换或卸载，只换一个适配器。

---

## 6. 打包形态：一个仓库，多个可独立安装的包

```
dsh-research-desk/                 (monorepo, pnpm workspaces)
├─ packages/
│  ├─ contracts/                   @scope/dsh-research-contracts
│  ├─ core/                        @scope/dsh-research-core
│  ├─ adapter-search-academic/     @scope/dsh-research-adapter-search
│  ├─ adapter-video/               @scope/dsh-research-adapter-video
│  ├─ adapter-media/               ASR + 视觉
│  ├─ adapter-chart/               图表
│  ├─ flows/                       @scope/dsh-research-flows
│  ├─ ui/                          @scope/dsh-research-ui
│  └─ bundle/                      @scope/dsh-research-desk（聚合，用户装的入口）
├─ skills/                         5 个技能
├─ docs/                           架构、契约、贡献、发布
├─ examples/                       示例 kb/，用于回测
└─ .github/workflows/              CI
```

### 这个形态是三个要求的同时满足

| 要求 | 怎么满足 |
|---|---|
| 用户只装一次 | 装 `bundle`，它的 `cordis.patch.yml` 引用所有子包 |
| 市场收录的是单个插件 | 子包各自声明 `dsh.bundle`，可单独上架 `[规则]` |
| 持续迭代不打架 | 每包独立版本、独立 CI、独立发布 |

`dsh-forge-studio` `[生态]` 就是这个结构：根 `package.json` 是 `private: true`，`packages/` 下每个插件独立可发布，开发时用 `DSH_HOME=.dsh-home dsh web --port 3180` 隔离环境，不污染自己的 DSH。

**聚合包要能自己做事**，否则按市场规则不收录纯聚合包 `[规则]`。我们的 bundle 自己会做一件事：**校验子包版本一致性 + 提供统一的配置入口**，因此它是"有行为的包"而不是依赖清单。

---

## 7. 开源：从第一天就按公开项目做

这一节是硬要求，不是建议。以下每一条都有出处。

### 7.1 发布必须满足的（不满足就装不上/上不了架）

| # | 要求 | 出处 / 后果 |
|---|---|---|
| 1 | `package.json` 必须声明 `dsh.bundle.patch` | `[规则]` **最常见被拒原因**：只声明 `dsh.client` 无法安装 |
| 2 | 官方 `@deepseek-ai/*` 放 `peerDependencies`，不放 `dependencies` | `[规则]` 放错会导致重复实例 |
| 3 | **peer 范围必须带显式预发布分支** | `[规则]` 见下方专条 |
| 4 | 仓库添加 `dsh-plugin` topic | `[规则]` 市场扫描依据 |
| 5 | 仓库创建满 1 天 | `[规则]` CI 自动检查 |
| 6 | 描述必须与代码一致 | `[规则]` 会被人工对着源码核 |
| 7 | 图标用 npm `./icon` 或 `package.json.icon`；市场卡片图标必须 GitHub 托管位图 | `[规则]` SVG 与第三方图床会被拒 |
| 8 | `screenshots.json` 放在自己仓库 | `[规则]` 绝对 URL 会静默腐烂 |
| 9 | 有真实可用代码，非占位 | `[规则]` |

**第 3 条单独说明，因为踩坑代价很大：**

node-semver 只有当一个范围里**某个比较符的 `major.minor.patch` 与目标版本完全一致、且自身带预发布标签**时，才放行该预发布版本。所以：

```jsonc
// ✗ 看起来宽，实际匹配不到 0.2.0-rc.1
"@deepseek-ai/dsh-tools": ">=0.1.0 <0.3.0"

// ✓ 显式预发布分支
"@deepseek-ai/dsh-tools": ">=0.1.0 <0.2.0-0 || >=0.2.0-rc.1 <0.3.0-0"
```

写错的后果是用户 `npm install` 撞 `ERESOLVE`，而且**在自己机器上复现不了**（因为你的机器上装着 DSH 的 peer）。

### 7.2 从社区学到、必须防止的三类事故

这三条来自 `dsh-engram` 与 `dsh-sciwork` 的真实复盘 `[生态]`：

| 事故 | 具体形态 | 我们的对策 |
|---|---|---|
| **干净环境装不上** | 一个插件的 15 个版本在干净机器上全部安装失败，原因是 `peerDependenciesMeta` 没全部标 optional | CI 里跑一次**干净容器的安装测试**，不是只跑单测 |
| **大依赖把弱网更新打死** | 300MB 原生依赖导致市场更新超时；后来改随包 WASM（775KB→7.5MB）解决 | 不引入大体量原生依赖；嵌入式能力优先纯 JS/WASM |
| **仓库泄露本机信息** | 推送前带出家目录、用户名、主机名、临时路径 | `scripts/check-local-info.mjs` 做成 CI 门禁，扫描所有被跟踪文件 |

第三条我建议直接照抄这个思路：**把"不能出错的事"做成脚本，而不是写进文档**。

### 7.3 数据格式的耐久设计

用户会长期使用，**数据比代码活得久**。所以：

| 规则 | 原因 |
|---|---|
| 每个实体带 `schemaVersion` | 才有迁移的可能 |
| 迁移脚本随包发、幂等、只前进不后退 | 回退版本不该毁掉新数据 |
| 未知字段必须保留、不得丢弃 | 旧版读到新版数据时不能静默删除 |
| `kb/` 是权威，索引是缓存 | 索引坏了可重建；`dsh-sciwork` 的做法 `[生态]` |
| 提供导出：Markdown / JSON / BibTeX | 用户必须能带着数据走 |

最后一条不是情怀。`dsh-engram` 把"数据可携带"做成了核心卖点（Markdown/JSON 导出 + Obsidian 镜像）`[生态]`，因为**记忆类插件最大的信任成本是"我把东西交给你，将来拿得回来吗"**。

### 7.4 仓库该有的文件

```
LICENSE                    MIT（与生态主流一致）
README.md / README.en.md   双语，先写清"它做什么/不做什么"
README 里必须有：安装命令、前置依赖、已知限制
CHANGELOG.md
CONTRIBUTING.md            含"改契约要提 RFC"这条
SECURITY.md                说明插件代码不沙箱、要求用户自行审阅
THIRD_PARTY_NOTICES.md     外部二进制与依赖的许可证
docs/CONTRACTS.md          L0 契约规范（这是别人给你提 PR 的前提）
docs/ARCHITECTURE.md
docs/RELEASE.md
.github/ISSUE_TEMPLATE/    契约变更 RFC 模板
.github/workflows/ci.yml
screenshots.json
```

`THIRD_PARTY_NOTICES` 不是形式主义：我们调用 yt-dlp（Unlicense）、ffmpeg（LGPL/GPL 视构建）、SenseVoice、matplotlib 等，每一个都要写清楚**我们不打包它们，只调用本机已安装的**。这既是许可证要求，也是免责边界。

### 7.5 合规红线（写进 README，也写进代码注释）

- 不绕过付费墙，不做 DRM 规避
- 视频只处理用户有权访问的内容，登录态只用**用户自己的** cookies
- 不内置任何反爬对抗手段
- 引用元数据一律从注册中心获取，不由模型生成
- 插件代码不受沙箱保护，README 需明确提示用户审查源码

---

## 8. 迭代路线：每个版本都必须能独立使用

关键约束：**不能出现"一半功能没做完就发版"**。所以按"闭环"而不是按"模块"切版本。

| 版本 | 交付闭环 | 用户能做什么 | 依赖 |
|---|---|---|---|
| **v0.1** | 台账最小闭环 | 论文入库 → 标注 passage → 建立 claim → 导出带引用的 Markdown | 无外部依赖 |
| **v0.2** | 论证 lint | 对它写出的稿子做结构体检，输出可读的偏离诊断 | v0.1 |
| **v0.3** | 范文解剖 | 喂 8 篇范文 → 产出 `rhetoric-map` → 回测打分 | v0.2 |
| **v0.4** | 检索台账 | 多源检索 + PRISMA 日志 + 去重纳排 | `academic-bridge` |
| **v0.5** | 视频入口 | 链接 → 转写 → 章节化 → 论点卡 → 入台账 | yt-dlp/ffmpeg、ASR |
| **v0.6** | 面板 | 台账可视化、结构视图、论点卡浏览 | 以上 |
| **v0.7** | 图表 | 规范 + 后端适配器 | Python 或 ECharts |

**v0.1 就能开源**。它小、自洽、有真实价值，而且不依赖任何外部二进制或网络——这对开源第一天至关重要：**别人 clone 下来能跑通**。

---

## 9. 关于"学习优秀仓库和 YouTube"这件事的诚实说明

- **GitHub 侧我做完了**：官方 DSH 文档与源码（`[官方]`）、插件索引 139 条全量解析、`awesome` 收录规则全文、6 个高质量插件源码与 README 精读（扩展名：engram / sciwork / forge-studio / video-player / academic / genui）。
- **YouTube 侧我做不到**：我无法观看视频。`web_search` 当前返回 402（账户余额不足），也无法用它做检索。
  - 这恰好是这个项目要解决的问题本身——**所以第一版做出来之后，你可以直接把开发者分享视频的链接发给它，让它转成论点卡再喂回设计**。这是最快的验证方式。
- **还没学的**：`docs/capability-seams.md`（73KB，官方全部能力接缝）、`cordis-tutorial/`、`cordis-api/`、`docs/cookbook/`。这些是写代码时的必读，不是架构决策的必需，留到 M0 阶段读。

---

## 10. 需要你拍板的四件事

| | 问题 | 我的建议 | 不定的后果 |
|---|---|---|---|
| **A** | 定位是否接受"证据与论证的中间层"，即**不做检索、不做播放、不做格式**，只做台账与论证 | 接受 | 会和 sciwork、academic、video-player 三方正面竞争，工作量翻三倍且必然落后 |
| **B** | 是否接受 **monorepo 多包**（契约/core/适配器/flows/ui/bundle） | 接受 | 单包也能跑，但加第三个适配器时就会开始互相拖累 |
| **C** | L0 契约的四个实体字段是否现在就冻结 | 冻结 `Source`/`Passage`/`Claim`，`Gap` 可留 v0.2 | 越晚冻结，历史数据迁移成本越高 |
| **D** | v0.1 范围是否就定为"论文入库→claim→导出" | 是 | 若一开始就做视频，会卡在 yt-dlp/网络/ASR 三个外部依赖上，无法开源 |

定了这四条，我就可以开始写 `packages/contracts` 的实际代码——那是整个项目唯一需要慎重的一次性投入。
