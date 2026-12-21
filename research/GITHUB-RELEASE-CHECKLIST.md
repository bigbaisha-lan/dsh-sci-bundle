# M3 GitHub 发布检查清单（2026-12-21）

> 用户决定：**M3 发布先放到我们的 GitHub 仓库；后续可公开并放入 DSH 插件市场。版本随 DSH 更新而更新。**
> 当前状态（2026-12-21 实测）：本地仓库 `master` 提交历史完整（本轮改动提交后 `git log -1` 即最新）；**未配置 git remote**（`git remote -v` 为空）；本机未安装 `gh` CLI；环境无 `GITHUB_TOKEN`/`GH_TOKEN`。因此**不能自动 push**，需要你提供 GitHub 仓库 URL 并确保本机有推送凭据（Git Credential Manager / SSH key / 你在终端完成登录）。

## 1. 发布前已做准备

- [x] 根目录 [README.md](../README.md)（项目概览、插件位置、检查命令、隐私边界）
- [x] [CHANGELOG.md](../CHANGELOG.md)（Unreleased 条目，不改版本号 2.0.0）
- [x] GitHub Actions [.github/workflows/ci.yml](../.github/workflows/ci.yml)（windows-latest、Node 24、`npm run check`）
- [x] `.gitignore` 覆盖 `_keys.local.env`、`kb/`、`.desk/`、`papers/`、`_edge_profile/`、`_holdout/`、`_research/sources/`、`research/eval/corpus/`、`.memsearch/`
- [x] `check-package` 确认发布包无密钥/kb/.desk/大文件；`research/eval/corpus` 未入 git

## 2. 推送前的检查（本地执行）

```powershell
cd C:\Users\Administrator\Desktop\插件开发
git status --short                          # 应为空（提交后）
git ls-files | Select-String -Pattern '_keys\.local\.env|^kb/|^\.desk/|_edge_profile|_holdout|research/eval/corpus|\.pdf$'   # 应无输出
cd research-desk
npm run check                               # 58 tests → 以后以当次为准
```

- 确认没有把 `research/eval/corpus/`（PDF 本地约 48MB）、`kb/`、`_keys.local.env`、`_edge_profile/` 加入暂存区。
- `research/eval/annotations` 里是助手草稿标注（无用户隐私），可以入库；如你不希望公开研究语料元数据，可在公开前调整。

## 3. 推送到 GitHub（需你提供/登录）

1. 在 GitHub 创建空仓库（先 **Private** 更稳；不要勾选自动生成 README/LICENSE，避免首次推送冲突）。
2. 把仓库 URL 告诉我；或你在终端自行执行：
   ```powershell
   cd C:\Users\Administrator\Desktop\插件开发
   git remote add origin https://github.com/<your-account>/<repo>.git
   git push -u origin master
   ```
   首次推送会要求 GitHub 登录/凭据（由你完成；不要发我令牌/密码）。
3. 推送后确认 CI（`.github/workflows/ci.yml`）在 Actions 上通过；若失败，把日志或报错发我。
4. 私下仓库可先邀请协作者 review；README、CHANGELOG、research/ 文档可作为发布依据。

## 4. 后续公开 + DSH 插件市场（尚未执行）

- [ ] 决定公开时机与包名（`research-desk-bundle` 还是改回 `@research-desk/bundle`；用户尚未最终决定）
- [ ] 复核 `THIRD_PARTY_NOTICES.md`、MIT LICENSE、第三方来源与评测语料许可证
- [ ] 把仓库从 Private 改为 Public（需你在 GitHub 页面确认；这是一次公开可见性变更）
- [ ] 在仓库创建一个版本 tag / GitHub Release（版本随 DSH 更新；当前仍是 2.0.0，不擅自升 2.1.0）
- [ ] 按 DSH 插件市场要求补充发布元数据/描述/截图（如需要）
- [ ] 发布后跑一次公开仓库 CI + 干净 profile 安装冒烟

## 5. 当前阻塞

- **没有 GitHub 仓库 URL 与推送凭据**：无法执行 `git remote add` / `git push`。在得到 URL 之前，本仓库只能停在本地 `master`。

## 6. 本轮已完成的替代验证

- 本地 `master` 工作区 clean，提交历史完整（可随时推送）。
- 根 README/CHANGELOG/CI/Release 清单已准备；发布包检查通过（50 files / 380.7 KiB；schema 13/9,944）。
- 推送后会使用户仓库可见性发生变化，按权限规则需要用户确认；本轮没有创建任何 GitHub 仓库或修改可见性。
