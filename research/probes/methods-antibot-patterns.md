# 站点反爬 / 地区门禁 / DOM 改版：根因、机制与「每轮全部通过」保障体系（子报告）

## 0. 结论先行

「保证每轮 9 个平台全部通过」在站点侧不可控因素下**不能作为绝对承诺**；可以工程化保证的是**可验证的合规通道 SLA**：每个平台优先走至少一条合规通道，通道通过即成功；全部合规通道失败时输出显式 `blocked` + 原因分类 + 可恢复动作。

## 1. 根因与机制分类

### 1.1 反爬触发信号：一致性评分而非单点检查

- **IP 信誉 / ASN**：数据中心 ASN、代理出口、历史滥用与地理归属是最廉价的初筛。Cloudflare 在 Cache Rules 中直接开放 `ip.src.asnum` 与 `cf.bot_management.score`（1–99）、`ja4`、`js_detection.passed` 等字段 [Cloudflare Bot Fields](https://developers.cloudflare.com/changelog/post/2026-07-16-cache-rules-bot-fields-asn)。Akamai Bot Manager 在边缘注入脚本、给 0–100 Bot Score 并分「谨慎/质疑/抵御」响应 [Akamai Bot Manager](https://akamai.com/zh/products/bot-manager)。
- **TLS / HTTP2 指纹**：JA3/JA4 基于 ClientHello 识别 TLS 客户端，跨 IP、端口、证书稳定；JA4 对扩展排序以便分组 [Cloudflare JA3/JA4](https://developers.cloudflare.com/bots/additional-configurations/ja3-ja4-fingerprint/)。HTTP/2 SETTINGS 帧与请求头顺序同样暴露 HTTP 库。
- **五层一致性模型**：工程实践将信号归为网络身份、TLS 身份、HTTP 身份、运行时身份、行为五层，**层间矛盾**（如 Chrome UA 配 Python TLS 握手）比单一低分信号更致命 [DataDome 五层分析](https://dataimpulse.com/?p=375038)。
- **登录态 / 上下文 / 频率**：缺少 Cookie、Referer、Origin、页面资源加载链，或突发并发、均匀间隔、无鼠标轨迹，都会抬高评分。B 站社区实测显示播放/字幕接口缺 `UA + Referer` 返回 `-412`，`-352` 为风控拦截，AI 字幕需 `SESSDATA` [B 站通道防御手册](https://github.com/ccai40359-wq/video-watch/blob/main/references/bilibili-api.md)。
- **人机验证类型**：Cloudflare Turnstile Managed 按风险自适应选择无感或勾选，token 300 秒过期且一次性 [Turnstile Widget](https://developers.cloudflare.com/turnstile/concepts/widget/)；HUMAN（原 PerimeterX）常见 403、结构化阻塞或 Press & Hold 挑战。诊断须区分 `accepted / content_absent / unexpected_page / policy_review / network_error`，单看状态码无法归因 [HUMAN 诊断](https://www.scrapeless.com/zh/blog/perimeterx-web-scraping)。

### 1.2 地区门禁：四层原因叠加

1. **版权与许可**：YouTube 官方明确部分视频因「所有者仅授权特定国家」或「遵守当地法律」不可播，Data API 的 `contentDetails.regionRestriction.allowed/blocked` 直接给出国家码 [YouTube 帮助](https://support.google.com/youtube/answer/92571?hl=zh-Hans)、[YouTube API 资源](https://developers.google.com/youtube/data/reference/rest/v3/videos)。
2. **法规与政府封锁**：Vimeo 官方列出受制裁地区，并说明中国、印尼封锁访问，仅部分 Enterprise 套餐可通过境内 CDN 向员工交付点播 [Vimeo 地区说明](https://help.vimeo.com/hc/en-us/articles/18332106845329-In-which-countries-is-Vimeo-blocked-)。
3. **CDN 地理路由与内容授权**：B 站番剧常见「仅限中国大陆」或「仅限港澳台」，海外大会员同样被拦，页面可开而 CDN 鉴权拒流 [B 站地区案例](https://homeway.tv/apps/bilibili)；抖音直播与部分内容按 IP 限域，跨境路由波动会被误判为「网络异常」[抖音地区案例](https://yoolink.app/blog/unblock-douyin-region-restriction)。
4. **账号地区与多信号交叉**：TikTok 地区由 IP、SIM、GPS、应用商店地区等综合决定且无通用手动切换 [TikTok 地区机制](https://topqlearn.com/why-cant-change-tiktok-region)；出口 IP 与 DNS/时区/语言不一致会显著放大风控权重。

### 1.3 DOM 改版：为什么选择器必然失效

- **SSR hydration**：React `hydrateRoot` 要求服务端与首次客户端渲染一致，属性差异**不保证被修补**，服务端骨架→客户端数据的替换存在客观时间窗 [React hydrateRoot](https://beta.reactjs.org/reference/react-dom/client/hydrateRoot)；条件渲染、浏览器 API、时间戳是常见诱因 [Next.js Hydration 错误](https://github.com/vercel/next.js/blob/27e225f46872130e83e90f9230592c73438fa74a/errors/react-hydration-error.mdx)。
- **A/B 测试与个性化**：SSR 全量渲染变体、在水合前用内联脚本按 Cookie 删除/隐藏落选变体，同一 URL 会呈现不同 DOM 树 [SSR A/B 实践](https://blog.gitcode.com/e1dc355fabb142ef4f3bd95561d1449b.html)。
- **懒加载 / 虚拟列表 / 骨架屏**：节点按需插入销毁，固定 `sleep` 不可靠，必须等「业务就绪信号」。
- **Shadow DOM**：常规 `querySelector` 无法穿透；CDP `DOMSnapshot.captureSnapshot` 返回扁平化、含 Shadow DOM 的快照 [CDP DOMSnapshot](https://chromedevtools.github.io/devtools-protocol/tot/DOMSnapshot/)。
- **嵌入数据与协议轮换**：YouTube `ytInitialPlayerResponse`/ytcfg 与 player JS 的 nsig 签名持续轮换，yt-dlp 需多客户端（`player_client`）、PO Token 与外部 JS 运行时配合 [yt-dlp 参数](https://yt-dlp-docs.netlify.app/docs/advanced-features/extractor-arguments)、[yt-dlp nsig 指南](https://ytdlp.org/guides/fix-nsig-extraction-failed)。
- **稳定性排序**：官方 API 字段 > JSON-LD / 标准 meta（如 `VideoObject` 的 `name`、`uploadDate`、`regionsAllowed` [Google 结构化数据](https://developers.google.com/search/docs/appearance/structured-data/video)）> 语义文本 / aria / 规范链接 > 嵌入式 JSON 状态 > CSS 类名与层级 XPath（最脆弱）。

## 2. 合规且可持续的保障架构

1. **通道优先级**：官方 API/授权 → 已登录用户专用工作浏览器 CDP（真实配置与登录态；注意 CDP 官方声明第三方直连不受支持、不保证向后兼容，建议用 Puppeteer/ChromeDriver 等受支持产品 [CDP](https://chromedevtools.github.io/devtools-protocol/)）→ yt-dlp 复用登录态（`--cookies-from-browser`、Netscape cookie、地区验证代理 [yt-dlp 认证](https://yt-dlp-docs.netlify.app/docs/authentication/authentication-methods)、[yt-dlp 选项](https://yt-dlp-docs.netlify.app/docs/basic-usage/command-line-options-reference)）→ 用户人工交付。
2. **会话一致性**：单任务固定出口国家、语言、时区、视口、Cookie 与导航链，不跨任务共享会话。
3. **预检与健康度矩阵**：开工前核查凭据、配额余量（GitHub `x-ratelimit-remaining/reset` [GitHub 限流](https://docs.github.com/zh/rest/using-the-rest-api/rate-limits-for-the-rest-api)；Facebook `X-App-Usage` [Graph 限流](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)）、出口地区、登录态、CDP 可达、yt-dlp 版本。
4. **失败分类与隔离熔断**：403 / 429 / 验证码 / 登录墙 / 地区禁播 / 选择器失效分别归因；风控类**禁止自动重试或轮换轰炸**，一次退避后熔断该通道并切下一合规通道。
5. **DOM 三级回退与回归告警**：L1 官方 API + 结构化数据；L2 语义信号 + `DOMSnapshot`；L3 配置文件化选择器。上报命中级别与样本哈希，命中率跌破阈值即告警并更新规则。
6. **合规红线**：遇验证码、登录墙、付费/私有/授权不足立即停下交用户；不绕过、不解验证码、不伪造指纹、不批量刷接口。

## 3. 每平台「风险与通道矩阵」

**GitHub**（[服务条款](https://docs.github.com/site-policy/github-terms/github-terms-of-service)、[robots.txt 镜像](https://github.com/AlexeyPerov/LogKeeper-SwiftUI/blob/master/robots.txt)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| REST/GraphQL API（PAT 或 App） | 未认证 60/h、认证 5000/h、并发≤100、搜索更严 | `x-ratelimit-remaining>0` 且字段齐全；耗尽→等 `x-ratelimit-reset` |
| 已登录 CDP 工作浏览器 | robots.txt 禁 `/search`、`/archive` 等多路径；UI 改版 | 规范 URL + 业务字段命中；禁区→改走 API |
| 本地 git clone | 大仓库超时/限流 | 退出码 0 + 目标文件存在 |

**YouTube**（[API 服务条款](https://developers.google.com/youtube/terms/api-services-terms-of-service-apac?hl=zh-cn)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| Data API v3 | 配额、`regionRestriction`、不含视频流 | 元数据完整；区域不允许→显式 `geo_blocked` |
| yt-dlp + 用户 cookie | nsig / PO Token / SABR 轮换、403 | 至少一条 `player_client` 出可用格式；全败→升级版本后停下 |
| 已登录 CDP | 登录墙、人机验证、A/B DOM | 等 `ytInitialPlayerResponse` 就绪；验证码→交用户 |

**Bilibili**（[开放平台](https://openhome.bilibili.com/doc)、[签名规范](https://open.bilibili.com/doc/4/8673959e-f7bb-56e6-6e68-d225f971b81b)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| 开放平台 API（OAuth+HMAC-SHA256） | 权限与白名单、时间戳 10 分钟、防重放 | code 0 + 字段齐全；签名异常→按官方状态码处理 |
| 已登录 CDP / 网页端点 | `-412`/`-352`、缺 UA+Referer、AI 字幕需 `SESSDATA` | 按端点三级回退；风控→补齐上下文并停止重试 |
| 内容 CDN | 仅大陆/仅港澳台版权锁区；大会员≠地域权限 | 播放鉴权成功；地域不符→`geo_blocked` |

**X / Twitter**（[开发者协议](https://developer.twitter.com/en/developer-terms/agreement)、[开发者政策](https://developer.twitter.com/en/developer-terms/policy)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| 官方 API（按套餐） | 用途审核、速率限制、禁止绕过/转售/训练 | 200 + 授权字段；429→按窗口等待，不换凭据轰炸 |
| 已登录 CDP | 登录墙、时间线懒加载与 DOM 变体 | 业务标记出现；拦截→停下交用户 |

**Douyin**（[开放平台服务协议](https://developer.open-douyin.com/docs/resource/zh-CN/developer/operation-norm/platform-protocol/register-protocol)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| 开放平台 API | 主体资质、权限审核、数据出境限制 | 200 + 签名有效；无权限→`policy_review` |
| 已登录 CDP | 登录/风控、Web 与客户端差异、直播与版权锁区 | 关键文本/链接命中；地区或账号限制→显式 `blocked` |

**TikTok**（[ToS/robots 条款梳理](https://www.cleanproxies.com/blogs/how-to-scrape-tiktok-data)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| Display / Research API | 资格与书面批准、区域与用途限制 | 200 + 授权范围字段；无资格→`policy_review` |
| 已登录 CDP（仅在批准用途） | ToS 禁未批准自动抓取；robots 限搜索/embed；IP/SIM/GPS/时区一致性 | 一致性预检通过且业务标记命中；不满足→停下 |

**Facebook**（[Graph API 限速](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| Graph API | 应用/用户级限速（应用 `200×DAU`）、错误码 4/17/32/613、权限审核 | 无 `error` 且字段齐全；限流→按 header 退避 |
| 已登录 CDP | 登录墙、动态渲染、隐私与地区限制 | 业务字段命中；登录/验证→交用户 |

**WeChat 公众号文章**（[素材接口](https://developers.weixin.qq.com/doc/service/api/material)、[草稿接口](https://developers.weixin.qq.com/doc/service/api/draftbox/draftmanage/api_draft_batchget)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| 公众号服务端 API（`access_token`） | 仅自有/授权公众号、必须服务端调用、凭据过期 | `errcode=0` + `news_item`；40001→刷新 token |
| 已登录 CDP（作者后台） | 扫码/验证码登录、后台 DOM 改版 | 规范标题 + 正文命中；验证→停下交用户 |
| 用户提供的可读链接 | 非自有公众号无 API 权限 | 仅按用户授权范围读取 |

**Vimeo**（[地区限制](https://help.vimeo.com/hc/en-us/articles/18332106845329-In-which-countries-is-Vimeo-blocked-)）

| 通道 | 主要风险 | 通过判定 / 恢复动作 |
|---|---|---|
| 官方 API（oEmbed / Player） | 域名白名单嵌入、隐私与密码、地区封锁 | 合法元数据/可播放状态；隐私→`policy_review` |
| 已登录 CDP | 中国/印尼封锁、受制裁地区、出口与 DNS 不一致 | 播放鉴权成功；封锁→`geo_blocked`，仅 Enterprise 境内 CDN 授权可恢复 |

## 4. 可执行 SLA 与诚实边界

- **可工程化保证**：预检完整率、通道健康度与熔断正确性、DOM 三级回退与回归告警、失败分类准确率、显式 `blocked` 输出、不触碰规避红线。
- **只能靠用户配置/授权达成**：API 凭据与配额、登录态与会员权益、合规出口地区、内容所有权/授权、验证码的人工处理。
- **客观上无法承诺**：站点策略突变、临时封禁、版权区域禁播、接口下线、验证码出现频次与平台可用性（GitHub 等条款亦明示服务「按原样提供」）。
- **建议 SLA 定义**：单轮每平台「至少一条合规通道返回 `accepted` 且业务字段齐全」计为通过；否则返回 `blocked` + 原因分类（auth / captcha / rate_limit / geo / dom_regression / policy）+ 可恢复动作（补 token、登录、切换已授权出口、等待配额重置、人工处理、升级提取器）。以「显式失败可恢复」替代「100% 抓取成功」，才是可持续的工程承诺。
