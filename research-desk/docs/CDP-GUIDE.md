# CDP 用户会话操作指南（可选，按需配合）

`rd_retrieve(scope=user-session)` 已实现为**只读可见文本**：需要你自行启动带 `--remote-debugging-port` 的 Edge、自行登录并把目标页面留在标签页里；把目标 host 加进 `cdpAllowHosts` 后，工具才读取该页面 `document.body.innerText`。插件**不读 Cookie、不读密码、不点按钮、不导航、不绕验证码/登录墙/付费墙**。

## 1. 启动一个独立的 Edge 用户目录

先用**另一个**配置目录（不要复用你日常的浏览器配置），打开远程调试端口。PowerShell：

```powershell
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
Start-Process $edge -ArgumentList @(
  "--remote-debugging-port=9222",
  "--user-data-dir=C:\Users\Administrator\Desktop\插件开发\_edge_profile",
  "https://www.youtube.com/"
)
```

- `_edge_profile/` 含登录态，**不要**提交到 git、不要分享（`.gitignore` 已包含它）。
- 不要用旧测试遗留的 9333 端口；旧 `_edge_profile/` 已在清理时删除，需新建。
- 在当前会话里我们查过 9222 未监听；上面启动后应能访问 <http://127.0.0.1:9222/json/version>。

## 2. 由你登录目标站点

- 在弹出的 Edge 窗口里**自行**登录要用的站点（YouTube / B 站 / X / 抖音 / TikTok…）。
- 我不替你输入凭据，也不读取浏览器存储。
- 登录后停在你想让我读取的页面；需要我读的页面请留在标签页里，**只读当前可见内容**。

## 3. 告诉我要读什么

登录完成后告诉我：目标 URL、你要读的内容范围（例如"这一条 B 站视频的字幕列表"或"这个 X 搜索页的可见帖子"），以及是否允许读取该 host。之后：

- 若 9222 仍未监听或页面不在允许的 host：我会明确说 `unsupported`/`blocked`/`login_required`，并改走“你复制粘贴正文 → `rd_source_add`/`rd_passage_add` 入账”或匿名层（公开 oEmbed/API）。
- 本构建会读取当前已打开标签页的可见文本；只允许 `cdpAllowHosts` 中逐字列出的 host；遇到验证码/付费墙/登录墙立即停下并如实报告。
- 若要真正启用：在 profile 的 `cordis.patch.yml` 里把 `research-desk` 行的 config 改为例如：
  ```yaml
  - id: research-desk
    name: 'argument-ledger-bundle'
    config:
      kbDir: ''
      registerSkills: true
      cdpPort: 9222
      cdpAllowHosts: ['www.youtube.com', 'x.com']
      asr: off
  ```
  空数组 = 关闭 CDP。

## 4. 结束与清理

关闭 Edge 窗口后，可删除 `_edge_profile/`（含登录态）。插件不保留任何 CDP 会话数据。

## 5. 当前构建的边界（诚实说明）

- 匿名层已实现：GitHub REST、YouTube oEmbed + watch 页内嵌、B 站 view/player、X 单帖 oEmbed、通用网页（优先宿主 `web_fetch`）。
- X 搜索/时间线、抖音、TikTok、YouTube 字幕下载、B 站登录接口**需要用户会话或授权 API**，本构建不伪造、不绕过。
- 匿名层用 Node `fetch`（不走系统代理）；若需代理，优先用宿主 `web_fetch`/`dsh-free-search` 的配置。
