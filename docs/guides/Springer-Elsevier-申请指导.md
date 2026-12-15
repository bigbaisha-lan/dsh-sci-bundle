# Springer OA / Elsevier API Key 申请指导（边申请边对照）

> 日期 2026-11-19。配合 `API-KEY-获取指南.md` 使用；本文是"手把手填表"级指导。
> 你学校已订阅 ScienceDirect + Engineering Village（Elsevier 系）、Springer 仅电子图书 + 试用期刊。
> WoS key 已在审批中。

---

## A. Springer Nature API Key（推荐先做，性价比最高）

### A0. 先明白你要申请的是哪一个

Springer 有两套 API，**申请时是在同一个开发者门户注册一个账号、一个 key，但要分别订阅服务**：

| 服务 | 端点 | 给什么 | 你的情况 |
|---|---|---|---|
| **Metadata API** | `https://api.springernature.com/meta/v2/json` | Springer/Nature 全量元数据 | 附加价值 |
| **Open Access API** | `https://api.springernature.com/openaccess/json` | **OA 全文**（BMC/SpringerOpen/Nature OA），JATS/XML | ⭐ **你真正要的**——不依赖学校订阅 |

参数形态（来自我们精读的 Aut_Sci_Write 源码）：
```
GET https://api.springernature.com/meta/v2/json?q=keyword:"..."&api_key=<KEY>&p=5&s=1
```
注意 Springer 的 key 是**放在 URL 参数 `api_key=` 里**（不像 WoS 用请求头），
所以调试输出的报错要做脱敏（源码里专门有 `_scrub_api_key`）——你分享报错给我时也请遮住 key。

### A1. 申请步骤

1. 打开开发者门户：<https://dev.springernature.com/>
2. 右上角 **Register / Sign in**，用你的**教育邮箱**注册（个人邮箱也行，但教育邮箱更顺）。
3. 登录后进入账号页，找到 **API keys / Create a new key**（Spring Nature Dev Portal 的 key 通常在
   "My account" 或 "API Keys" 里生成）。生成一个 key。
4. **订阅服务**：在 key 或服务管理里，勾选：
   - ✅ **Open Access API**（重点，OA 全文）
   - ✅ Metadata API（顺带，元数据）
   如果 OA 端点显示需要单独审批/授权，按提示提交；描述可写：
   ```
   Literature review: retrieve open-access full text (JATS/XML) from
   BMC/SpringerOpen/Nature OA for a university research project.
   ```
5. 复制 key，**别贴进对话**，存进本地文件：

```powershell
@'
WOS_API_KEY=你的wos_key
SPRINGER_API_KEY=你的springer_key
'@ | Set-Content -Path 'C:\Users\Administrator\Desktop\插件开发\_keys.local.env' -Encoding UTF8
```
（已有 WOS_API_KEY 的话把 SPRINGER 那行追加进去，别覆盖。）

### A2. 自测（拿到 key 后）

```powershell
$key = '你的springer_key'
# Metadata 端点（一定可用）
$meta = Invoke-RestMethod -Uri "https://api.springernature.com/meta/v2/json?q=keyword:%22synthetic%20aperture%20radar%22&api_key=$key&p=3&s=1"
$meta | ConvertTo-Json -Depth 4

# OA 端点（需已开通 OA 授权）
$oa = Invoke-RestMethod -Uri "https://api.springernature.com/openaccess/json?q=doi:<某OA论文DOI>&api_key=$key"
$oa | ConvertTo-Json -Depth 4
```
- Metadata 返回 records → 成功；
- OA 返回 403 `API key not authorized for Open Access endpoint` → OA 服务没开通，需要单独申请；
- 把**错误码**（遮住 key）发我，我判断下一步。

---

## B. Elsevier API Key（顺手申，管理预期）

### B0. 现实（再强调一次）

Elsevier 官网原文（2026-11-19 核实）：
> "Registering for or holding an API key does not by itself grant access to Elsevier data or content.
> Access is enabled only after the applicable entitlement or approval has been confirmed."

你学校订阅了 **ScienceDirect + Engineering Village**，所以有真实 entitlement 依据，
但**审核仍需走流程**，且 ScienceDirect 全文下载要单独的 **Insttoken**（机构 token，通常找图书馆要）。

### B1. 申请步骤

1. 打开：<https://dev.elsevier.com/apikey/manage> → 用你的**教育邮箱**注册/登录。
2. 创建 API Key（**Create API Key**），填用途。建议写：
   ```
   Academic literature review at Xihua University (library subscribes to
   ScienceDirect and Engineering Village). Need Scopus/ScienceDirect metadata
   and abstracts. Contact: <你的教育邮箱>.
   ```
   写明学校已订阅这两个库，**有助于 entitlement 审核**。
3. 创建后，在 **My API Key** 页面查看已启用的 API：
   - Scopus Search / Abstract Retrieval → 元数据、摘要（我们要的）
   - ScienceDirect Article Retrieval → 全文（要 Insttoken，暂不强求）
4. 复制 key 存到 `_keys.local.env`（追加 `ELSEVIER_API_KEY=...`）。

### B2. 自测（等 entitlement 通过后）

```powershell
$key = '你的elsevier_key'
$headers = @{ 'X-ELS-APIKey' = $key }
Invoke-RestMethod -Headers $headers `
  -Uri 'https://api.elsevier.com/content/search/scopus?query=TITLE(%22synthetic%20aperture%20radar%22)&count=5' |
  ConvertTo-Json -Depth 5
```
- 200 且有 `search-results` → 成功；
- **401** → key 无效或未激活；
- **403** → entitlement 未通过（最常见，需等审核或联系图书馆）；
- **429** → 超配额（Scopus Search 约 20,000 次/周）。
把**错误码**发我（别贴 key）。

### B3. 如果 entitlement 一直不通过

不影响整体能力——CDP 那条路已经验证可用（见 `_research/CDP-数据库清单验证.md`）：
你在校园网里用 CDP 读 ScienceDirect / Engineering Village 检索页，
是**用学校已订阅的合法访问权限**，不需要 API key。这是 Elsevier API 受限时的可靠替代。

---

## C. 拿到 key 之后统一做什么

1. 都存进 `C:\Users\Administrator\Desktop\插件开发\_keys.local.env`（已 gitignore）。
2. 各自跑上面的自测，把**结果或错误码**发我（遮住 key）。
3. 我开始写 `rd_wos` / `rd_springer` 适配器：
   - 凭据最终走 DSH 凭据服务（`ctx.credentials`），不写进插件配置/patch；
   - 无 key / 无授权时明确提示"本源跳过"，不假装查到、不崩溃。
4. 真实调用验证后更新 `docs/VERIFICATION.md` 的证据级别。
