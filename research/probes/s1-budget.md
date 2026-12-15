# 探针 S1-B：工具数量 × 每请求 Schema 成本（Schema 预算实测）

- 日期：2026-12-15
- 目的：给"工具数量与粒度纪律"一个本机可核对的量级；不是评分，也不是模型实测的 token 计费。
- 方法：`cordis_inspect` Host `Tool.listTools` 返回当前 Agent 可见的**全部**工具定义（name/description/parameters JSON Schema，无 execute）。把结果保存后（工具输出溢出文件：`…\dsh-spill-8PfnqJ\session-696cd0851fa2\c90a0a225f21-cordis_inspect.txt`），用脚本按 `JSON.stringify(tool).length` 统计字符数并分组。**未调用任何模型**，所以下面是"schema 文本量"而非实测 token；粗估 token≈字符/4，仅作量级参考（英文 JSON 常约 3–4 字符/token；中文描述另计）。
- 可重复：重跑 `cordis_inspect Tool.listTools` 并用同一脚本（摘要已存 `research/probes/s1-yt/tool-schema-cost.probe.json`）。注意工具列表会随插件/作用域变化。

## 实测（活系统）

| 组 | 工具数 | schema JSON 字符 | 均值/工具 | 最大单工具 |
|---|---:|---:|---:|---:|
| 本插件 `rd_*` | 35 | 29,249 | 836 | 1,797（`rd_source_add`） |
| 社区学术 `zotero_* / paper_* / reference_verify` | 16 | 14,033 | 877 | 2,064 |
| 搜索/通用检索（`web_search`、`advanced_search`、`platform_search`、`research` 等 12 个） | 12 | 8,973 | 748 | 2,157 |
| 其他/核心（含 harness 自带 42 个） | 42 | 40,637 | 968 | 3,495 |
| **合计** | **105** | **92,892** | 885 | 3,495 |

- `rd_*` 前五大：`rd_source_add` 1,797、`rd_passage_add` 1,402、`rd_journal_search` 1,400、`rd_gap_add` 1,269、`rd_browser_read` 1,267。
- 35 个 `rd_*` 占全部可见工具 schema 字符的 **31.5%**（29,249/92,892）。命名不受 key 冲突（105 个中唯一）。
- 官方模型体验口径（L2，源码 README）：`dsh-tools` README L179"Fixed per-request cost proportional to the visible definitions. Restrictions that hide tools remove their entire schema cost for that agent." 与 L183"Prefix-stable while visible definitions and their order are unchanged. Registration, disposal, or scoped restriction may invalidate reuse from the first changed schema token."
- 这是**为什么工具数量要克制**：每个常驻工具都增加固定前缀成本，并影响缓存复用；模型还更容易选错。

## 另有 `deferLoading`（官方源码，L2）

- `dsh-tools` README L212：`defineTool()`、注册表 schema 投影、系统提示词组装保留 `deferLoading: true`；它请求延迟加载定义，不产生 `tool-addition` 记录；具体 provider 执行限制见 `dsh-llm` 的已知限制。**本次未在活系统验证某个工具 `deferLoading: true` 的实际生效**（未改插件）。

## 结论 / 建议（实测 + 官方口径 → 设计选择）

1. 旧包的 35 个常驻工具是最大一笔"固定注意力/前缀税"；v2 若保持同等能力，优先把"低频/多步骤"工具合并或收进 1–2 个入口工具（例如用 enum/op 分支代替多个一次性工具），并让 `rd_capability` 之外的低频扩展可被按需限制/隐藏（`ctx.tools.restrict()` / 每 agent 作用域，官方 practices）。
2. 不要为了"看起来完整"注册工具：先证明每个工具都值得固定 schema 成本；一个重要的事实是 35 个 `rd_*` 中有若干（如 `rd_obsidian_read`、`rd_obsidian_write`、`rd_wos`、`rd_springer`、`rd_elsevier`）在没有配置/没有 key 时只能失败或跳过，这些更适合合并进一个统一入口或以可选服务暴露。
3. 不把 105 个工具/92,892 字符这个数字当模型 token 实测；它是本机 schema 文本的可复现量级。若要真实 token，需在无其他变量的会话中做一次请求计量（未做）。
4. 影响缓存的纪律：工具注册/注销/限制会从第一个变化的 schema token 起使 KV 缓存失效；不把每会话变化的工具定义、动态描述放进 schema（README L183）。
