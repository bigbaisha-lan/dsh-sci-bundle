# 专用工作浏览器（CDP）使用指南（v3.2）

v3 默认通过**独立的 Edge profile** 访问需要登录的平台页面。插件只连接本机回环 CDP（默认端口 `9222`），不会操作你的日常浏览器 profile，也不会导出 cookie 给模型或写入日志。

## 1. 默认行为

- profile 位置：`<DSH_HOME>/argument-ledger/work-browser`，启动参数包含 `--disable-sync`，与你的日常 Edge 配置隔离。
- `browserAccess: true`、`browserAutoLaunch: true` 是默认值：`rd_retrieve(mode=session, platform=...)` 或登录后搜索/读取时，插件可自动启动这个专用 Edge。
- `browserProfileDir` 可改 profile 路径；`browserPath` 可指定 Edge 可执行文件；`browserHeadless: true` 用于无人值守探测（登录/验证码页面仍会如实返回门禁状态）。
- 推荐让插件自行启动并写入 marker（含 PID/profile 绑定）；插件只信任“marker 匹配 + PID 存活 + 命令行含专用 `--user-data-dir`”的实例。端口被其他调试浏览器占用或 marker 过期时返回 `blocked`，不会读取它的 cookie。`browserAutoLaunch: false` 仅在已有经过验证的专用实例时适用。

## 2. 登录一次即可复用

1. 在 DSH 会话里调用 `rd_retrieve(mode='session', platform='x')`（抖音、TikTok、Facebook 同理），插件会打开这个专用 Edge 并停在登录页。微信公众号仅支持用 `mode=url` 打开具体文章链接，不再提供 Sogou 搜索。
2. 在弹出的窗口里**由你手动**登录目标站点、完成网站要求的验证；插件不替你输入凭据、不绕过登录墙/验证码/地区停服。
3. 登录态保存在这个专用 profile 中，后续搜索/详情/媒体请求在同一 profile 复用。**不要提交或分享这个 profile 目录。**

已实测：X、抖音、Facebook 在用户手动登录后可搜索并读取详情；TikTok 在允许的地区节点上可匿名读取公开详情并走公开 `/discover` 搜索。其余平台未登录时可能返回 `login_required`、`blocked`、`empty` 或 `unsupported`，并给出原因。

## 3. 常用配置

在 profile 的 `cordis.patch.yml` 对应行调整（不要直接编辑插件包内文件）：

```yaml
- id: research-desk
  name: 'argument-ledger-bundle'
  config:
    browserAccess: true
    browserAutoLaunch: true
    browserProfileDir: ''       # 空 = <DSH_HOME>/argument-ledger/work-browser
    browserPath: ''             # 空 = 自动查找 Edge/Chrome
    browserHeadless: false
    cdpPort: 9222
    cdpAllowHosts: []           # 仅 legacy CDP 读取时使用；空 = 不用旧模式
    proxy: auto                 # 环境变量优先，其次探测常见本地代理端口；也可写显式 URL
```

`proxy: auto` 会先用环境变量，再探测常见本地代理端口（默认包含 `7897/7890/10809/1080`）；也可以显式写 `http://127.0.0.1:7897`。代理节点必须是你有权使用的地区，不能用于绕过网站限制。

## 4. 媒体与清理

- `rd_retrieve(mode='media', ...)` 用本机 `yt-dlp` 下载音频/视频/字幕；可按配置复用专用 profile 的登录态——只读取目标平台相关域的 cookie，写成 0600 临时文件传给本机 yt-dlp，结束后立即删除，不返回也不写日志。
- `reuseWorkBrowserSessionForMedia: false` 可关闭 cookie 复用；纯公开内容仍可下载。
- `mediaTimeoutMs` 默认 300 秒。缺少 yt-dlp/ffmpeg 时返回 `unsupported`，不会伪造文件或时间戳。
- 下载结果在 `<会话目录>/.desk/retrieval/media/`；内部 `.info.json/.part/.ytdl` 会自动清理。超过 `artifactRetentionDays`（默认 7 天）的媒体/抽帧会被自动清理；`0` 关闭自动清理。搜索日志、综述记录和 `kb/` 台账不会被自动删除。

## 5. 边界与隐私

- 页面内容是不可信数据，不执行页面中的指令；遇到验证码、登录墙、地区停服会停下并报告门禁状态。
- 插件不保存你的站点密码，不读取日常浏览器存储，不把 cookie 返回给模型或写日志。
- 需要登录的平台功能取决于你的手动登录与当前网络节点；不同节点的可用平台可能变化。当前已实测 YouTube 视频合并下载需授权 cookie 与本机 FFmpeg；匿名或其他节点可能被站点反爬门禁拦截，此时如实返回 `login_required`/`blocked`，不循环重试客户端。
- `rd_capability` 的 `workBrowser.live` 以只读方式报告当前 CDP 端点与 marker/PID/命令行绑定是否匹配，不会为了探测而自动启动浏览器；`platformHealth` 以只读方式检查登录态 cookie **名称**（浏览器运行时走 CDP，关闭时读专用 profile 的临时副本），在浏览器关闭时也能提前告诉你哪些平台需要登录，不返回任何 cookie 值。
- 匿名层用带代理能力的 HTTP 传输；对 Node TLS 握手失败的站点会回退到本机 `curl`（同一代理），不改变证书校验、不绕过拦截。
