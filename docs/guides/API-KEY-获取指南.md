# 免费 API Key 获取与接入指南

> 面向使用者（你）的操作指南。配套插件包的 `rd_wos` / `rd_springer` 适配器**尚未实现**——
> 本指南只解决"拿到 key、放对地方、验证可用"，拿到 key 后我再写适配器接进去。
> 所有官方页面均于 2026-11-19 实际抓取核对；与旧交接文档不一致处以本文件为准。

---

## 0. 先说结论（少走弯路）

| Key | 免费？ | 拿到后能做什么 | 拿不到/受限的真实原因 |
|---|---|---|---|
| **WoS Starter** | 免费申请 | Web of Science 核心合集的**书目元数据 + 被引次数** | 需要有效机构邮箱；只给元数据，**不碰全文** |
| **Springer OA** | 免费申请 | **OA 全文**（BMC / SpringerOpen / Nature OA），JATS 结构化 | OA 端点常需单独授权；非 OA 内容拿不到 |
| **Elsevier** | key 本身免费注册 | 元数据/摘要 | ⚠️ **2026 年现行政策：光有 key 不给数据**，必须机构 entitlement 审核通过 |

**重要修正**：旧交接文档写"Elsevier 免费 Article Retrieval API（元数据）"——
现在官网原文是：

> "Registering for or holding an API key does not by itself grant access to Elsevier data or content.
> Access is enabled only after the applicable entitlement or approval has been confirmed."
> "New API keys do not provide data or content access by default."

来源：[Elsevier API Key Settings](https://dev.elsevier.com/api_key_settings.html)、[Elsevier Developer Portal](https://dev.elsevier.com/)。

**2026-11-19 用户实际情况补充**：用户所在学校（西华大学）已订阅 **Elsevier ScienceDirect**
与 **Engineering Village**（用户提供的图书馆数据库清单截图）。所以 entitlement 有真实依据，
**Elsevier 这条从"别抱期望"改为"值得申请"**——但仍须经审核，且 ScienceDirect 全文下载
需要单独的 Insttoken（机构 token），大概率要联系图书馆。申请时用机构邮箱、在用途里写明学校已订阅，
有助于审核。

---

## 1. WoS Starter API（最推荐，先做这个）

**官方页**：<https://developer.clarivate.com/apis/wos-starter>

我实测抓取到的页面事实：
- 认证方式：`key-auth`
- API 端点：`https://api.clarivate.com/apis/wos-starter/v1` 和 `/v2`
- 官方总描述：实时核对 DOI、作者、来源刊名等书目元数据，并可返回被引次数（times-cited）

⚠️ **2026-11-19 实测更正（看订阅页面才发现）**：「能返回被引次数」是 **API 整体**能力，
不等于**每个免费套餐**都有。订阅页实际列出的套餐是：

| 套餐 | 是否返回被引次数 | 限额 | 批准条件 |
|---|---|---|---|
| **Free Trial Plan**（免费试用） | ❌ **不返回** | 1 次/秒、50 次/天，仅个人用途 | 需开发者账号用**机构邮箱**，需审批 |
| **Free Institutional Member Plan**（免费机构成员） | ✅ 返回 | 5 次/秒、5000 次/天 | 机构订阅了 WoS + 机构邮箱，需审批 |
| Free Institutional Integration Plan | ✅ 返回（第三方整合用） | 5 次/秒、20000 次/天 | 机构订阅了 WoS，需审批 |

**结论**：有机构邮箱且学校订了 WoS → 选**第 2 档**（才有引用数，这是我们做质量筛选的核心字段）；
只有机构邮箱但没订 WoS → 选第 1 档，接受无引用数，适配器会如实把该字段标为不可用，**不伪造**。
三档都显示 **Needs Approval: Yes**，提交后 key 不一定立刻出现，等批准邮件。

### 操作步骤

1. 打开上面的官方页 → 右上角 **Sign In / Register**。
2. 用**你所在学校/机构的邮箱**注册一个 Clarivate 账号
   （个人邮箱有时也能注册，但免费套餐常要求学术邮箱，用机构邮箱最稳）。
3. 登录后进入 **My Applications / Create Application**：
   - Application Name：随便起，例如 `research-desk`
   - 描述：写清楚用途（文献元数据与引用计数，不下载全文）
4. 创建后，在应用的 **Subscribed APIs** 里添加/订阅 **Web of Science Starter API**，
   按上表选套餐：**有机构 WoS 订阅就选 Free Institutional Member Plan**（返回引用数），
   否则选 Free Trial Plan（无引用数）。
5. 订阅获批后，应用详情页会出现 **API Key**——复制保存好。
6. 自测（把 `<KEY>` 换成你的 key）：

```powershell
$headers = @{ 'X-ApiKey' = '<KEY>'; 'Accept' = 'application/json' }
$uri = 'https://api.clarivate.com/apis/wos-starter/v1/documents?' +
       'q=' + [uri]::EscapeDataString('TS=(synthetic aperture radar jamming)') +
       '&db=WOS&limit=3&page=1'
$r = Invoke-RestMethod -Headers $headers -Uri $uri
$h = $r.hits | Select-Object -First 1
"TITLE=$($h.title); CITATIONS=$($h.citations.count); DOI=$($h.identifiers.doi)"
```
> 端点/参数依据我们精读的 Aut_Sci_Write 源码 `_research/sources/Aut_Sci_Write/skills/sci-search/sci_search.py::WoSFetcher`
> （真实端点 `/v1/documents`，请求头 `X-ApiKey`，参数 `q=TS=(...)`、`db=WOS`、`limit`、`page`）。
> 我最初给的 `/v1/search` 是错的，已更正。
>
> **2026-11-21 真实调用再更正**：引用数在 **`hits[].citations.count`**（实测一篇 SAR 论文返回 65），
> **不是** `timesCited`——Aut_Sci_Write 源码里读 `hit.get("timesCited")` 已过时。
> 字段名是 `citations`（形如 `{db:"WOS", count:65}`），DOI 在 `identifiers.doi`，刊名在 `source.sourceTitle`。
能返回 `hits` 且 `citations.count` 有数值即成功——机构档生效。

**2026-11-21 用户实测**：WoS key 已拿到并自测通过，返回真实 SAR 论文
（*Recent advances in extra-wide-band polarimetry...*, DOI 10.1049/ip-rsn:20030566, citations.count=65）。
**WoS 源 L2 验证通过，可接入适配器。**

> 注意：请求头是 `X-ApiKey`，不是 `Authorization`。这是 WoS Starter 的约定。

### 它能做 / 不能做
- ✅ 按 DOI / 作者 / 刊名核对元数据、取被引次数
- ❌ 不提供论文全文；不提供大规模主题检索导出（Starter 档有调用额度限制）

---

## 2. Springer Nature API（Metadata + OA 两个端点）

**官方页**：<https://dev.springernature.com/>

Springer 有**两套 API**，申请时可能要分别开通：

| 端点 | 路径 | 给什么 |
|---|---|---|
| Metadata API | `/meta/v2/json` | Springer/Nature 全量内容的**元数据**（期刊+图书） |
| Open Access API | `/openaccess/json` | **OA 全文**（BMC、SpringerOpen、Nature OA），JATS/XML |

参考（来自我们已精读的 Aut_Sci_Write 源码 `_research/sources/Aut_Sci_Write/skills/sci-search/SKILL.md`）：
`SPRINGER_API_KEY` 对应 Metadata；`SPRINGER_OA_API_KEY` 对应 OA（未设时回退到 `SPRINGER_API_KEY`）。
但源码里也写了：`API key not authorized for Open Access endpoint` —— **OA 端点常需要单独申请授权**，
不是注册就自动有。

**2026-11-19 用户实际情况补充**：学校图书馆清单里 Springer 只有**电子图书**，电子期刊在"试用资源"栏
（即非长期订阅）。所以走 **OA API 是最合适的路**——OA 全文本来就不依赖学校订阅，申请 key 时
重点勾 OA 服务即可，不必等图书馆开通。

### 操作步骤

1. 打开 <https://dev.springernature.com/> → 注册/登录账号（个人邮箱即可）。
2. 进入 **API keys / My account**，创建一个 key。
3. 查看该 key 已订阅的服务：
   - 若只有 **Metadata API**：先够用（元数据）。
   - 若要 **Open Access API**：按官网指引发起申请/勾选 OA 服务；审核后才会开通。
4. 自测 Metadata：

```powershell
Invoke-RestMethod -Uri 'https://api.springernature.com/meta/v2/json?q=doi:10.1038/s41586-023-06600-9&api_key=<KEY>' |
  ConvertTo-Json -Depth 4
```
5. 自测 OA（需已开通）：

```powershell
Invoke-RestMethod -Uri 'https://api.springernature.com/openaccess/json?q=doi:<某篇OA论文的DOI>&api_key=<KEY>' |
  ConvertTo-Json -Depth 4
```

> 接口基址是 `api.springernature.com`（开发者门户是 `dev.springernature.com`，两者别混）。

---

## 3. Elsevier（key 免费，但数据要机构授权——先看清现实）

**官方页**：<https://dev.elsevier.com/> → **I want an API Key** <https://dev.elsevier.com/apikey/manage>

### 真实情况（2026-11-19 官网核实）

- 注册/持有 key **免费**，但官网明说：**key 本身不授予数据访问权限**；
  必须 **entitlement（机构订阅）或 approved integration 审核通过** 才有数据。
- **Scopus Search / Abstract Retrieval**、**ScienceDirect Article Retrieval** 这类都受此约束。
- 一旦授权，配额按周重置；Scopus Search 约 20,000 次/周，Article Retrieval 约 50,000 次/周（见官网配额表）。

### 操作步骤（值得做，但管理预期）

1. 打开 <https://dev.elsevier.com/apikey/manage> → 用机构邮箱注册账号。
2. 创建 key，填写用途（文献元数据与摘要，用于研究综述）。
3. 在 **My API Key** 页面查看哪些 API 已启用：
   - 若显示无 entitlement → 你需要通过机构图书馆/Elsevier 销售申请授权；
     或走下面替代路径。
4. 若有授权，自测（Scopus Search 为例）：

```powershell
$headers = @{ 'X-ELS-APIKey' = '<KEY>' }
Invoke-RestMethod -Headers $headers `
  -Uri 'https://api.elsevier.com/content/search/scopus?query=TITLE(%22synthetic%20aperture%20radar%22)&count=5' |
  ConvertTo-Json -Depth 4
```
> 请求头是 `X-ELS-APIKey`。全文实体访问还需要 **Insttoken**（机构 token），那是另一回事。

### 拿不到数据时的替代（合法、免费）

- **OpenAlex / Crossref / arXiv**：我们已经接入，免 key，元数据+摘要够用。
- **Unpaywall**：只需要你的邮箱，能查一篇 DOI 是否有合法 OA 版本 → <https://unpaywall.org/>
- **Semantic Scholar / Europe PMC**：免 key，我们已部分接入。
- **CDP 浏览器**：你在已登录的学校网络里自己打开 ScienceDirect 条目，用 `rd_browser_read` 读——
  这是"用你自己的访问权限"，不是绕过付费墙（详见 CDP 指南）。

---

## 4. 拿到 key 之后放在哪里

### 现在（适配器未实现前）
先**你自己保管好**，不要贴进对话、不要提交进 git。建议放一个本地文件（不进版本库）：

```
C:\Users\Administrator\Desktop\插件开发\_keys.local.env   # 已在 .gitignore，别改用途
```
内容示例（纯本地）：
```
WOS_API_KEY=xxxx
SPRINGER_API_KEY=xxxx
SPRINGER_OA_API_KEY=xxxx
ELSEVIER_API_KEY=xxxx
```

### 适配器实现后（DSH 的正确做法）
按 DSH 官方 `configuration.md`：
- **不要用插件 Config 存 key**（Config 会被写进 profile 的 patch，等于明文进配置）。
- 用 **`ctx.credentials.modifyRecord()`** 存成凭据记录（DSH 的凭据服务），
  插件运行时 `ctx.get('credentials')` 读取。
- 这是"密钥不进配置、不进日志"的硬性要求，我会照此实现 `rd_wos` / `rd_springer`。

我会先做 **WoS**（最稳）和 **Springer OA**（OA 全文价值高），
**Elsevier** 等你确认是否真的有机构授权再决定做不做——不做"能调用但永远 401"的假功能。

---

## 5. 我接下来要做的（你不用管）

1. 把 `rd_wos` / `rd_springer` 适配器写进 `packages/adapters`，加自检。
2. 凭据走 DSH credentials，不写进配置。
3. 无 key 时明确提示"未配置 WoS key，本源跳过"，不假装查到，也不崩溃。
4. 真实调用验证后更新 `docs/VERIFICATION.md` 的证据级别。

在此之前，你只要把上面三个 key 拿到并**自己留存**即可，拿到后告诉我"WoS key 拿到了"之类，
我就开始接对应的适配器。
