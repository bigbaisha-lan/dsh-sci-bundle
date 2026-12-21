# M0 验收收口记录（2026-12-21）

> 对应规划：[SELF-REVIEW-2026-12-21.md](SELF-REVIEW-2026-12-21.md) §E（M0）与 §F。
> 范围：**只改脚本/测试/文档/package scripts，不改运行时源码**。代码基线 `64ce0e7`；本轮起点 `3a80516`。
> 环境：Windows；DSH runtime **0.3.0-rc.4**（会话中实测）；Node v24.14.0；bundled pnpm 11.28.5；网络直连可用。

## 1. 本轮改动（改动范围）

| 文件 | 类型 | 内容 |
|---|---|---|
| `research-desk/scripts/check-schema-budget.mjs` | 新增 | 固定 13 工具名单 + 紧凑 schema 预算 ≤10,000 字符硬校验；可 `--verbose` 看每工具字符数；加载时只用 tools（最小 profile 模拟） |
| `research-desk/test/host-contract.test.mjs` | 新增 | 4 项测试：最小 profile 13 工具与预算；可选服务注册 `/sign` `/rule` + 4 技能；命令 handler 仅以 human 签/裁并写 events；`rd_status` 的 `presentationMeta`/render |
| `research-desk/scripts/check-schema-budget.mjs` + `package.json` | 改 | 新增 `check:schema` 脚本；`check` 链变为 `check:skills && check:package && check:schema && test` |
| `research-desk/test/contracts-ledger.test.mjs`、`test/flows-media.test.mjs` | 改 | 既有测试的临时目录增加 `t.after` 清理（消除 `rd-test-*` / `rd-review-*` / `rd-log-*` 残留） |
| `research-desk/README.md` | 改 | Develop 段加入 `node scripts/check-schema-budget.mjs` |
| `research/IMPLEMENTATION-STATUS.md` | 改 | 纠偏：`/sign` `/rule` live 成功、OpenAlex key 已配置、CDP 已实现、toolview 证据、GitHub 配额、rc.4 版本、测试/文件数；新增 2026-12-21 复核段 |
| `research/M0-VERIFICATION-2026-12-21.md` | 新增 | 本记录 |

未改：`src/**` 运行时代码、契约/schemaVersion、13 工具名称与参数、skills 源、依赖。

## 2. 验证结果（2026-12-21）

| 检查 | 命令 | 结果 |
|---|---|---|
| 技能同步 | `node scripts/check-skills.mjs` | `skills in sync: literature-review, research-desk, rhetoric-dissect, video-to-argument` |
| 包检查 | `node scripts/check-package.mjs` | `package ok: 43 files, 323.6 KiB` |
| schema 预算 | `node scripts/check-schema-budget.mjs --verbose` | `schema budget ok: 13 tools, 9944 compact chars (limit 10000, headroom 56)`；逐工具（189 rd_capability … 1437 rd_search） |
| 全量离线测试 | `node --test test/*.test.mjs` | **tests 33 / pass 33 / fail 0**；duration ≈246 ms（新增 4 项 + 原 29 项） |
| 临时文件 | `Get-ChildItem $env:TEMP -Filter 'rd-*'` | 测试后为空（既有测试的 temp 清理已补齐） |

**schema 预算口径**（写入 `check-schema-budget.mjs` 顶部注释）：`{"type":"function","function":{"name","description","parameters"}}` 紧凑序列化（不含 output schema/render/presentationMeta），与 2026-12-15 记录的 9,944 字符一致；v1 旧 35 工具为 29,249 字符。

**新增 host contract 测试覆盖点**：
1. 最小 profile（ctx 只提供 `tools`，无 `commands`/`skills`/`workingDirectory`）仍能加载 13 工具，名单与 `EXPECTED_TOOL_NAMES` 完全一致，schema ≤10,000。
2. 有可选服务时注册 `sign`、`rule` 两命令（handler、recordInput）和 4 个 bundled skills（literature-review、research-desk、rhetoric-dissect、video-to-argument）。
3. `/sign <id> verified 人工核对` → `kind=success`，claim `status=verified`、`authority=human`、`signedBy=human`、`signedNote=人工核对`；`/rule <id> reject 证据不足` → gap `ruling=rejected`、`authority=human`、`ruledBy=human`；`events` 各有一条 `by=human, via=command` 的 `sign` / `rule`。不存在 ID 返回 `not-found` 错误；非法裁定词/缺参返回用法错误。
4. `rd_status.execute` 返回结构化对象；`output.presentationMeta({}, value)` === `{ rd_status: value }`（toolview 依赖的 `meta.rd_status`）；`output.render` 返回文本块且含“来源 0”。

## 3. 干净 profile 安装冒烟（独立临时 DSH_HOME，不触碰 desktop/web）

**步骤与输出**：
1. 在 `%TEMP%\rd-clean-home-<随机>` 创建独立 `DSH_HOME`；调用安装版 CLI（`...\@deepseek-ai\dsh\lib\bin.js`，Electron as Node）：
   `dsh --profile rdclean --from-default-profile web --dump-config` → **exit 0**；生成 `profiles/rdclean/{package.json,cordis.yml,cordis.patch.yml,pnpm-workspace.yaml}`，初始 `dependencies:{}`，`bundles:["@deepseek-ai/dsh-base","@deepseek-ai/dsh-web-app"]`。
2. 因临时 shell 的 PATH 无 `pnpm`，在临时 home 建 `pnpm.cmd` shim 指向 bundled `node.exe` + `pnpm.mjs`（pnpm 11.28.5）；然后：
   `dsh plugin --profile rdclean add C:\Users\Administrator\Desktop\插件开发\research-desk` → **exit 0**；输出 `+ research-desk-bundle 2.0.0 <- ...\research-desk`（link）。peerDependencies 警告：linked package 的 optional peer `@deepseek-ai/schemastery` 不从目标 node_modules 解析（本包零运行时依赖，不影响；记录在案）。
3. profile `package.json` 变为：`dependencies: {"research-desk-bundle": "link:C:/Users/Administrator/Desktop/插件开发/research-desk"}`；`dsh.profile.bundles` 追加 `research-desk-bundle`。
4. `dsh --profile rdclean --dump-config` → exit 0；组合配置出现：
   ```yaml
   # == research-desk-bundle
   - id: research-desk
     name: research-desk-bundle
     config:
       kbDir: ''
       registerSkills: true
       cdpPort: 9222
       cdpAllowHosts: []
       asr: off
   ```
5. `profiles/rdclean/node_modules/research-desk-bundle` 为指向工作区 `research-desk` 的符号链接。
6. 测试后删除整个临时 `%TEMP%\rd-clean-home-*`。

**结论**：干净 profile 的**安装与配置组合**通过（原验收缺口的可执行部分关闭）。**未做**：在干净 profile 启动后真实调用工具——临时 profile 无登录凭据，且按约束不启动新 DSH 实例；留待用户允许时用真实干净 profile 做一次 live 调用。

**过程中的一次意外（已清理）**：准备临时 DSH_HOME 时误用 PowerShell 自动只读变量 `$home`（解析为 `C:\Users\Administrator`），导致 CLI 在 `C:\Users\Administrator\profiles\rdclean` 生成了一份临时 profile；立即核对 `C:\Users\Administrator\profiles` 仅包含本次新建的 `rdclean` 并删除 `rdclean` 与该空父目录。`.dsh\profiles` 的 desktop/web 未被修改（创建时间仍为 2026-11-06 / 2026-11-24）；随后改用 `$cleanHome` 在 `%TEMP%` 完成上述正式测试。除此之外无用户目录残留。

## 4. 与验收基准的对照（M0）

| M0 项 | 结果 | 证据 |
|---|---|---|
| toolview 展开后真实卡片 | **待用户**（本轮无法代点/GUI 需用户） | slot active、`meta.rd_status` 已确认；新增 host 测试验证 `presentationMeta` 输出 |
| 干净 profile 安装冒烟 | **通过（安装/组合配置）**；live 启动未做 | §3 |
| IMPLEMENTATION-STATUS 纠偏 | 完成 | 本记录 §1；状态文档 2026-12-21 段 |
| schema 预算自动检查 | 完成 | `check:schema` 脚本；9,944 ≤ 10,000 |
| rc.4 回归 | 部分：`rd_status`、`rd_capability` 实测成功；测试 33 通过 | 会话调用；本轮测试；完整 UI/命令/客户端回归待做 |
| 自动化：命令 handler、toolview meta | 完成 | 新增 4 项测试；总 33 通过 |
| 临时文件卫生 | 完成 | 既有/新增测试清理；TEMP `rd-*` 为空 |

## 5. 剩余问题与下一步

- **需用户**：① 展开“已完成，用时…”的折叠组（或设 Work details=Verbose）确认 `rd_status` 为卡片并截图；② 若要做 Zotero：启动 Zotero 并开启本地 API；③ 若要做 CDP：按 `docs/CDP-GUIDE.md` 启动 9222 Edge、登录留标签、配置白名单。
- **待决策（M1/M2）**：Zotero DB 副本降级、检索重试/锁、ASR 可选层、5–10 范文 + 20+ 留出集 + 标注投入、发布/包名。见 `SELF-REVIEW-2026-12-21.md` §G；未获决策前不扩工具、不引入运行时依赖。
- **技术债（记录，不在 M0 做）**：`rd_status` 视图在 `preparing`/`start` 阶段返回空；host 集成测试用的是 mock，不是 DSH 真 `ctx`；`check-package` 统计的 43 文件包含 scripts/tests（非 npm `files` 清单本身）。

## 6. 回滚点

- 本轮起点：`3a80516`（自审报告）。
- 本轮提交后：`git log --oneline -1` 记录的 commit；若回滚仅需 `git revert <commit>` 或 `git reset --hard 3a80516`（不带用户数据；`kb/` 未跟踪、不受影响）。
