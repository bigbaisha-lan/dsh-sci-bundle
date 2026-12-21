# 事件调查：2026-12-21 运行期间模型请求 429（model_busy / 14003）

## 结论（先看这里）

- 你看到的 `已重试模型请求（1/5）… 重试延迟：479毫秒 … 429 … 模型繁忙 … code 14003 … requestId 5d577a6e-8bd4-4cf3-b36f-0254a65a4dca` 是 **DSH 宿主对上游模型提供方 `workbuddy` 的模型请求做自动重试**，被请求模型为 **`deepseek-v4.1-flash`**。
- 失败类型是上游返回的 **模型负载高**（`type:"model_busy"`, `code:"model_busy"`, HTTP 429，上游 code `14003`），**不是本插件（research-desk）的搜索重试，也不是插件发出的 HTTP 请求**；失败发生在 LLM 推理请求阶段（`assistant/attempt` 的 finish error），当时尚未执行任何工具调用。
- 上游报错文字明确：不是账号被限流、与积分/额度无关；同一凭据下换一个模型即可正常使用。DSH 按策略自动重试 5 次；本次展示的 (1/5) 在 1 次重试后即恢复（约 6 秒后同一 step 成功返回 `pwsh` 工具调用）。
- 同一会话这一时段不止一次：15:31–15:49 共记录 **18 次 `llm/retry`**；其中 15:39:40–15:40:12（turn 25 / step 35）连续 5 次重试耗尽，`turn/end` 以 `RATE_LIMIT` 错误结束；随后 15:47 的 turn 26 step 1 重试 2 次后恢复，15:49:13 step 6 重试 1 次后恢复，turn 26 最终于 15:54:40 `completed`。

## 证据（本机 DSH 会话日志，只读解析）

- 文件：`C:\Users\Administrator\.dsh\sessions\--C-Users-Administrator-Desktop-~63D2~4EF6~5F00~53D1--\session-80ea4131-2a03-451d-87b7-620a8e8bbaaa\session.v4.jsonl.zstd`（DSH env `DSH_SESSION_ID` 对应）。
- 该会话日志时序（2026-12-21 Asia/Shanghai）：
  - **15:49:13** `assistant/attempt` seq 8339，turn 26 / step 6：finish error `{"type":"model_busy","code":"model_busy"}`，message 含 `code 14003`、`requestId 5d577a6e-8bd4-4cf3-b36f-0254a65a4dca`，failure `{code:"RATE_LIMIT", status:429}`。
  - **15:49:13** `llm/retry` seq 8340：`provider:"workbuddy"`, `retry:1`, `maxRetries:5`, `delayMs:479.1923…`, `failure.status:429`, `failure.code:"RATE_LIMIT"`；`policyKey:"[\"normal\",5,[\"EMPTY_RESPONSE\",\"INVALID_TOOL_ARGUMENTS\",\"RATE_LIMIT\",\"SERVER\",\"TIMEOUT\",\"TRANSPORT\"],500,10000,0.1]"`。
  - **15:49:14.365** `llm/retry-started` seq 8341。
  - **15:49:19.424** `assistant/message` seq 8342（同 turn/step 6）：`provider:"workbuddy"`, `model:"deepseek-v4.1-flash"`，成功发出 `pwsh` 工具调用；之后 `rd_status` 等步骤继续，turn 26 于 **15:54:40** `completed`。
  - 早前 turn 25 / step 35：seq 8271/8274/8277/8280/8283 连续重试 1..5 次（15:39:40–15:40:01），seq 8285 最终 attempt 仍 error，**seq 8287 `turn/end` turn 25 `error`（`RATE_LIMIT`）15:40:12**。
  - 15:47:10–15:47:12：turn 26 / step 1 重试 1（453ms）、重试 2（992ms），之后继续执行；说明恢复后同一 turn 正常完成。
- 统计：该会话日志共 8,520 条事件；`llm/retry` 共 **18 条**，发生在 turn 25（15 次）与 turn 26（3 次），全部 provider=`workbuddy`，全部为 RATE_LIMIT/model_busy；模型均为 `deepseek-v4.1-flash`。

## 与插件的边界

- 插件 `research-desk` 的 `fetchTextWithRetry` 只包裹**学术搜索适配器**（OpenAlex / Crossref / arXiv / Europe PMC）的 HTTP fetch，用来重试这些外部索引的 429/5xx/网络错误；它不参与模型推理，也不控制 DSH 选择哪个模型或重试几次。
- 本次事件没有触发任何 `rd_*` 工具 429；失败事件在模型层面，插件无可修复的代码路径。因此本次没有修改插件重试逻辑；不需要因这次 429 修改 `fetchTextWithRetry`。
- DSH 重试策略由宿主 profile/模型配置决定（本次 `RATE_LIMIT` 纳入重试，maxRetries 5，退避基准 500ms、上限 10,000ms、jitter 0.1，实际首延迟 479ms）；如需改变模型选择/重试策略，属于 DSH 配置而非本插件。

## 建议处理

1. 偶发 `(1/5)` 自动恢复：无需操作，等它重试完成。
2. 连续多次或某轮耗尽 5 次：按上游提示**等约 1 分钟**再发，或在 DSH 模型选择里**切换到负载较低的模型**（插件不切换账号/模型）。
3. 若后续要避免长任务中断：在重要轮次前后保留中间结果（本插件台账/文件已在磁盘）；不要把 model_busy 当作账号/额度问题，也不要改 `_keys.local.env` 或重复加 API 配额。
