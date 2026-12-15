# 精简高效规则（lean-policy）· v2

> 日期：2026-12-15。依据：`research/notes/s1-plugin-design.md` §3–§10、S2–S5 的建议、v1 的实测教训（35 工具占全局 schema 31.5%、技能双版本、文档漂移等）。
> 本文件是 v2 实现的约束清单，不是建议清单。

---

## 1. 依赖与分发

1. **单 bundle**：一个 `package.json` + 一个 `cordis.patch.yml`（单 insert 行）；不拆多包、不做 monorepo 发布。
2. **零运行时 npm 依赖**（`dependencies: {}`）；宿主 `@deepseek-ai/*` 只作 optional peer；不把 schemastery 放 dependencies。
3. **不随包分发外部二进制**：Python / yt-dlp / ffmpeg / whisper / OCR / 浏览器 只调用本机已有；缺失由 `rd_capability` 明说 `available/path/hint`；插件启动不因外部能力缺失失败。
4. **不引入需要构建/安装脚本的包**；发布物是可直接运行的 ESM；不自带 300MB 级原生依赖。
5. **凭据不进 Config**：用 `ctx.credentials`（缺失时显式回退环境变量/旧 `_keys.local.env` 并告知来源）；错误只回状态码+原因，不回 body，不泄 key。
6. **版本**：顶层 `"engines": { "dsh": "^0.3.0-rc.2" }`（不用嵌套 `dsh.engines`）；`engines.node` 保持 `^22.19.0 || >=24.0.0`；不请求版本豁免。
7. **打包前检查**：`files` 列全运行文件/skills/locale/icon/docs/patch；检查 packed 清单；检查无 `kb/`、`.desk/`、`papers/`、`_edge_profile/`、密钥、大文件残留。

## 2. 工具面纪律

8. **常驻工具 ≤15（候选）**：台账写 4 + `rd_status` + `rd_search` + `rd_snowball` + `rd_review` + `rd_retrieve` + `rd_video` + `rd_writing` + `rd_capability`（+ 按需 0–2：`rd_journal_search`/`rd_figure`/`rd_fulltext` 作为 op 或低频独立，二选一）。
9. **一个来源不单开一个工具**；同类低频操作合并进 `op`（如 review init/log/screen/extract/status → `rd_review(op)`；video probe/pack → `rd_video(op)`；writing dissect/prepare/review → `rd_writing(op)`）。
10. **删除测试**：每个常驻工具必须能说明"删掉它会失去什么"；不能说明就合并或移出常驻。
11. **不做动态注册/注销工具**做按需（会破坏 KV 缓存、使旧会话调用失配）；用 `ctx.tools.restrict()`、op 参数或技能编排。
12. **工具定义**：每个参数规则写在参数说明上；输出有界（id/路径/摘要，不倾倒全文/日志）；错误是普通结果并说缺什么；观测 `exec.signal`；`output.schema` 有界；`render` 永不抛（形状异常时回退说明）。
13. **写入口与读入口分离**；写台账工具不暴露 `authority`/`verified`；人签只能经 user-only command（`/sign`、`/rule`）。
14. **工具 schema 文本总量设预算**：新增/修改工具后统计 `Tool.listTools` 的 schema 字符量，目标显著低于 v1 的 29,249 字符（例如 ≤10,000，待实现后实测校准）；超预算需先合并。

## 3. 代码结构纪律

15. **分层**：contracts（纯数据/纯函数，零宿主依赖）→ core（唯一写 kb）→ adapters（只做 build/parse/classify/ratelimit，不写 kb）→ flows（编排，不直接写 kb）→ host（注册工具/服务/命令）→ client（只读投影）。
16. **适配器薄**：共享 HTTP、重试、单飞、缓存、凭据、scrub；每个源只写 `buildRequest/parseResponse/classifyError/rateLimitFromHeaders`。
17. **一个事实只说一次**：能力状态在 `rd_capability`/`CapabilityReport`；工具描述不复述别的工具；说明写在唯一位置。
18. **删除死代码**：v2 不移植未接线代码（旧 `figure.py`、`video_probe.py` 中未用部分）；每个文件必须有被引用路径。
19. **不硬编码用户机器路径/账号/密钥**；路径从 cwd/配置/import.meta.url 推导；`RD_PYTHON`/`RD_FFMPEG` 环境变量优先，常见路径仅作兜底。
20. **原子写**：temp→fsync→rename；单文件坏不损全局；`kb/` 是真相源，`.index/` 与投影可重建。

## 4. 技能与文档

21. **技能单一源**：`skills/<name>/SKILL.md` 是唯一人工编辑源；host 嵌入由脚本生成并在测试中校验（drift test 失败则 CI 失败）。frontmatter 合法（name kebab-case、布尔小写 `disable-model-invocation`/`user-invocable`）。
22. **技能只写判断与方法**，不写代码/API 细节；必须含"不做什么"红线（不绕验证码/登录墙/付费墙、不伪造、不批量、不读 cookie、不把标题当内容、不把 RetrievedItem 写 kb、只有人能签 verified）。
23. **文档单一真相源**：README 写功能/安装/依赖/限制/隐私/许可；工具表、能力清单、测试计数由代码/测试生成或校验；不在正文写会过期的数字；旧文档归档，不作为声称。
24. **locale**：`meta.title`/`meta.description` 写稳定描述 + 关键限制（功能、怎么用、缺什么、数据去向）；不写工具数量。
25. **语言**：用户可见文案中文为主，工具 description/参数说明按官方要求英文（与旧版一致）或双语按实际规范；技能文本可中文。

## 5. 测试与验收

26. **三层门禁**：
   - 离线单元/契约测试（`node --test`，零网络零模型）——每次改动必跑；
   - 活契约探针（对安装版 DSH：版本、工具数、schema 预算、slot、Config schema、client key == 工具名）——发布前手跑/CI 显式开启；
   - 真实数据集成（真实 API/真实 PDF/真实视频字幕）+ 打包检查（files/无密钥/无大目录）+ 干净 profile 安装冒烟。
27. **不把测试当结论**：每条判断规则需反向样本；判断类逻辑需留出集与独立真值（PDF TOC、人工标注）；测试样本不能用来调参后又当验收。
28. **集成测试必须有数据**（旧坑：空数组不进 `.map()`，字段名不一致只在非空库暴露）。
29. **结果可复现**：检索日志含原样 query、时间、状态、partial、成本、ids；PRISMA 计数只从日志重算；过滤/去重留原因与版本、mergedFrom。
30. **不把 200/空数组当成功**：状态分 `empty/failed/rate_limited/auth_required/blocked/timeout/partial`；拿不到就明说。

## 6. 反模式（禁止在 v2 重演）

- 35 个工具全部常驻；一个平台/来源一个工具；工具参数无界。
- 技能双版本（仓库版与内联版不同）；README 手写数字与代码漂移。
- 动态注册/注销工具做"按需"。
- 默认值导致用户数据写进包目录却无警告（旧坑：kbDir 跟随 cwd 撞上源码目录）。
- 用 `search=` 排序当主题相关性；过滤不可见；拿不准就删。
- 把 `type:other` 全拉黑（Crossref 书章被误删）。
- 绕过验证码/登录墙/付费墙；读 cookie/SESSDATA；伪造 UA/指纹；批量爬取。
- 把标题/封面当内容；把自动字幕当人工校对；把演示数据当实测；把图片元数据当"全部信息"。
- 为"全面"把 WoS/Scopus/Springer 等注册制源塞进核心并默认调用。
- 用正则解析工具中文文本作为 UI 数据源（应读结构化 output）。
- 不保留受阻/未验证清单，或把未验证写成已完成。
