# 研究台（Research Desk）· 契约层

> **这个文件比代码长寿。任何改动都需要一次显式的迁移。**

## 为什么有这一层

代码可以重写，契约不能。一旦某个维度没被数据结构容纳，后来所有数据都得重录——而学术资料的重录成本是小时的量级。

所以这个仓库把"世界可以用什么方式被描述"单独抽成一层，冻结在 `packages/contracts`，并规定：**加功能时如果不需要改这一层，就可以放心加；需要改，那就是改协议，要走迁移。**

## 四个实体

### 1. Source —— 来源

回答"这是什么"。四种形态：

| kind | 用于 | 必需标识 |
|---|---|---|
| `paper` | 论文、预印本、学位论文 | 建议 DOI / arXiv |
| `video` | 任何平台的视频 | **必须** `identifiers.platform` |
| `web` | 网页、博客、文档 | 建议 url |
| `note` | 你自己的札记、会议记录 | 无 |

**为什么视频必须写 platform**：没有平台标识的视频无法构造可回溯的时间戳引用，会变成一条"声称有出处但永远查不到原片"的记录。这条规则由构造器强制，不是建议。

其余字段：

- `role` — 论证角色：`foundation`（奠基）/ `support`（支持）/ `dispute`（相左）/ `limitation`（方法局限）。这是"分类先于写作"的落点。
- `classification` — 四维分类：`byTheme` / `byTheory` / `byConclusion` / `byMethod`。留 null 表示未分类，**不填默认值**。
- `provenance` — 怎么进来的：`search` / `zotero` / `upload` / `url` / `manual`，带上查询 id（若有）。

### 2. Passage —— 可回溯的最小证据单元

回答"它的第几页 / 第几秒说了什么"。这是全库唯一能兑现"每句话都有出处"的东西。

定位符三种，**每种只保留它能表达的字段**，且声明与内容必须自洽：

| kind | 必需字段 | 用于 |
|---|---|---|
| `page` | `page`（正整数） | 论文 |
| `timestamp` | `tStart`（非负秒） | 视频 |
| `charRange` | `start`, `end`（end > start） | 网页 / 文本 |

声明是 `page` 却没有页码 → **报错**，不会悄悄降级成"无定位"。因为"无定位的 passage"等于"没有出处"，而"没有出处"和"有出处但忘了写"在审计上必须分开。

同时含 `contentHash`（用于幂等入库与完整性校验）与 `frameRefs`（视频里承担论据的画面）。

### 3. Claim —— 主张

回答"我们主张什么，凭什么"。台账的核心。

```jsonc
{
  "text": "参数化建模在同等精度下比直接建模快约 3 倍",
  "evidence": [ { "passageId": "psg_...", "relation": "supports" } ],
  "status": "proposed | verified | disputed | unsupported",
  "authority": "model | human",
  "signedBy": "张老师",     // 只有 human 有
  "signedAt": "..."
}
```

**`relation` 有三种，不是两种**：`supports` / `refutes` / `limits`。第三种存在的理由是——把"部分支持"记成"支持"是最常见的一类学术不诚实，而它不是故意的，是数据结构没给它位置。

### 4. Gap —— 缺口判断

回答"为什么这项研究值得做"。三段式是硬结构：

```jsonc
{
  "type": "theoretical | methodological | empirical | contextual",
  "consensus": "……已有共识",
  "insufficiency": "……现存不足",
  "value": "……本研究价值",
  "authority": "human",
  "ruling": "accepted | rejected | pending"
}
```

三段缺任何一段，构造器直接拒绝——因为缺口不是一句话，是一个论证。

## 宪法：谁能签字

这是整个设计里唯一不可协商的部分，写在代码里而不是提示词里。

| 规则 | 由谁强制 | 违反时 |
|---|---|---|
| 只有 `human` 能把 claim 标成 `verified` | `assertAuthorityConsistent()` | 抛 `authority-denied` |
| `verified` 的 claim 必须至少有一条证据 | 同上 | 抛 `no-evidence` |
| 只有 `human` 能对 gap 做出裁定 | `makeGap()` | 抛 `authority-denied` |

模型可以：提出、举证、否定自己（`disputed`）、标记无据（`unsupported`）。
模型不可以：宣布某个判断已被确认、裁定某个缺口成立。

**为什么不用提示词实现**：提示词会被遗忘、被升级覆盖、被更长的上下文挤掉。这个判断不能依赖模型的自觉。

## 版本与迁移

- 每条记录都带 `schemaVersion`。
- 读到**更高**版本的记录 → 拒绝并提示升级，**不降级读取**。静默丢弃未知字段会让用户换个旧版打开一次就永久丢数据。
- 未知字段一律保留（`preserveUnknown`）。这是"数据比代码活得久"的机械保证。
- 破坏性变更必须 `+1` 并提供迁移函数。

## 不变量与健康度

`validateLedger()` 检查跨记录的一致性：passage 指向的 source 存在吗、claim 引用的 passage 存在吗、有没有 model 签的 verified。

`ledgerHealth()` 不输出分数，输出**下一步该做什么**：

| 计数 | 含义 | 优先级 |
|---|---|---|
| `unsourced` | 有主张但没证据 | 最高——一句没有根据的断言躺在库里 |
| `unresolved` | 有缺口等人裁 | 次高 |
| `unsigned` | 有待你确认的主张 | 第三 |
| `orphans` | 有材料没被任何主张使用 | 最后 |

**为什么不给分数**：分数会诱导人去优化分数而不是优化论证。输出的应该是一份可读的偏离清单。

## 加新功能时的判断

> 问自己：**需要改这个文件吗？**
> - 不需要 → 随便加。新文献源、新视频平台、换 ASR、加图表后端、加写作流程，全都不影响既有数据。
> - 需要 → 停下。这不是"加功能"，这是"改协议"，要写迁移、要升版本、要发 RFC。
