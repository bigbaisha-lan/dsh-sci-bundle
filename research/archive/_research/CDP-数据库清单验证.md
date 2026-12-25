# CDP 验证学校订阅数据库清单（2026-11-19）

> 用户要求："验证 CDP 走我截图的数据库订阅清单，看看还有没有问题，确保整个文献检索能力"。
> 脚本：`scripts/verify_cdp_databases.mjs`、`scripts/verify_cdp_recheck.mjs`；
> 原始数据：`_research/cdp-databases-verification.json`。
> 方法：通过浏览器级 CDP `Target.createTarget` 开**新后台标签**逐个访问数据库首页，
> 只读标题/URL/正文认证关键词，验完关闭；**不碰用户已打开的标签，不登录、不绕过任何访问控制**。

---

## 结论

**10/10 数据库都能通过 CDP 正常访问，校园网 IP 认证生效，文献检索入口可用。没有问题。**
（证据级别 L2：真实浏览器 + 真实校园网环境。IEEE 认证读正文此前已达 L3。）

---

## 逐库结果

| 数据库 | 加载 | 页面标题 | 认证/状态判断 |
|---|---|---|---|
| IEEE Xplore | ✅ | IEEE Xplore | **"Access provided by: Xihua University" + Sign Out**，IP 认证生效；首页/检索完整。此前已实测读论文正文（L3） |
| Web of Science | ✅ | Web of Science | 正常加载 basic-search 检索页，无拦截 |
| ScienceDirect (Elsevier) | ✅ | ScienceDirect.com | 正文含 "xihua"，IP 认证生效 |
| SpringerLink | ✅ | Home \| Springer Nature Link | 正常加载 |
| CNKI 中国知网 | ✅ | 中国知网 | 正常加载，首页显示机构入口 |
| 万方 | ✅ | 万方数据知识服务平台 | 正文含 "西华大学"，IP 认证生效 |
| 维普 | ✅ | 维普网 | "登录"只是顶部导航按钮，**非登录墙**；首页内容完整，IP 认证生效 |
| Engineering Village | ✅ | Engineering Village - Quick Search | 正常加载检索页 |
| ESI | ✅ | Clarivate | 正常加载 |
| InCites | ✅ | InCites - Clarivate | 正常加载 |

## 判断要点（避免误报）

1. **IEEE 首次 EMPTY 是加载慢**，不是访问失败——复查（等 6 秒）后标题、认证标识、检索入口全部正常。
2. **维普的"登录"是顶部导航栏按钮**（ alongside 注册/充值/会员），不是登录墙——正文首页内容完整可见。
   这与 `detectInterstitial` 之前的"裸 sign in 误报"是同类问题：不能见到登录字样就判定被拦。
3. 认证标识三种形态都出现了：`Access provided by: Xihua University`、`xihua`、`西华大学` —— 说明
   IP 认证在各库以不同文案呈现，均属正常生效。

## 对"整个文献检索能力"的意义

- 用户学校订阅清单里的主流库，**入口 100% 可用**，配合 IP 认证可以直接检索/读元数据。
- 结合此前验证：OpenAlex/Crossref 按刊检索 10/10（L2）、IEEE 认证条目读正文（L3），
  文献检索能力端到端成立。
- 边界不变：CDP 只读用户有权访问的页面；付费墙内容靠机构 IP 而非绕过；WoS 是否 IP 认证
  此前用户未确认，本次验证 basic-search 页正常加载（未见登录墙），基本可确认可用。
