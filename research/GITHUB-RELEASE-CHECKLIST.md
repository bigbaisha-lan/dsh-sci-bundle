# M3 GitHub 发布检查清单（2026-12-21）

> 用户决定：**M3 发布先放到我们的 GitHub 仓库；后续可公开并放入 DSH 插件市场。版本随 DSH 更新而更新。**
> 当前状态（2026-12-21 实测）：用户已创建仓库并给出 URL `https://github.com/bigbaisha-lan/dsh-sci-bundle.git`；已配置 `origin` 并成功执行 `git push -u origin master`（远程 `refs/heads/master`，remote HEAD 指向 `refs/heads/master`，本地 `master` 跟踪 `origin/master`）。本机未安装 `gh` CLI、环境无 `GITHUB_TOKEN`/`GH_TOKEN`，但本次使用本机既有 git 凭据推送成功。
> **重要**：GitHub API 实测仓库 `private: false`、`visibility: "public"`——**当前已是公开仓库**（不是 Private）；如果原本打算先私下发布，请到仓库 Settings 改为 Private。首轮 CI（run 50751603529 / commit 17d5461）失败：Windows runner 的 `autocrlf` 把 SKILL.md 转成 CRLF，导致 `check:skills` 报 `skills.gen.js is out of date`。已在 `build-skills.mjs`/`check-skills.mjs` 做 CRLF→LF 归一化、新增 `.gitattributes`、升级 Actions 并加回归步骤；修复提交 `22482df` 的 CI run **50754239835 已成功（success）**。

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

## 3. 已完成的推送与待确认项

1. [x] 用户创建仓库 `https://github.com/bigbaisha-lan/dsh-sci-bundle.git`；已配置 `origin`。
2. [x] `git push -u origin master` 成功：`* [new branch] master -> master`，`branch 'master' set up to track 'origin/master'`；`git ls-remote --symref origin HEAD` 显示 remote HEAD → `refs/heads/master`。
3. [x] 推送前检查：`git ls-files` 无密钥/kb/desk/PDF/评测语料；工作区 clean。
4. [x] 修复后的 CI（`.github/workflows/ci.yml`）已确认成功：run 50754239835 / commit 22482df（前一条首轮 run 50751603529 失败原因：Windows autocrlf 行尾；已修复并有 CRLF 回归步骤）。之后仅文档提交会再次触发 CI。
5. [x] 后续提交 `2a9e957`（docs）CI run 50755096873 success；ASR 回退提交 `abc4202` CI run 50756799445 success（62 测试通过）。远端 `origin/master` = `abc4202`（推送后文档提交会再触发 CI）。
5. [ ] 如仓库仍是 Private，可先邀请协作者 review；README、CHANGELOG、research/ 文档可作为发布依据。

## 4. 后续公开 + DSH 插件市场（尚未执行）

- [x] 包名已决定并更新为 `argument-ledger-bundle`（2026-12-21 用户选择，展示名 Argument Ledger / 论证台）
- [ ] 复核 `THIRD_PARTY_NOTICES.md`、MIT LICENSE、第三方来源与评测语料许可证
- [ ] 把仓库从 Private 改为 Public（需你在 GitHub 页面确认；这是一次公开可见性变更）
- [ ] 在仓库创建一个版本 tag / GitHub Release（版本随 DSH 更新；当前仍是 2.0.0，不擅自升 2.1.0）
- [ ] 按 DSH 插件市场要求补充发布元数据/描述/截图（如需要）
- [ ] 发布后跑一次公开仓库 CI + 干净 profile 安装冒烟

## 5. 当前阻塞 / 待确认

- **不再是阻塞**：远端推送已完成。剩余待确认的是 GitHub Actions CI 结果、仓库可见性（Private/Public）、公开后 DSH 市场发布（见 §4）。

## 6. 本轮已完成的替代验证

- 本地 `master` 工作区 clean，已推送至 `origin/master`（最新提交以 `git log -1` 为准）。
- 根 README/CHANGELOG/CI/Release 清单已准备；发布包检查通过（50 files / 388.3 KiB；schema 13/9,944）。
- 本轮没有创建 GitHub 仓库、没有修改仓库可见性、没有创建 tag/Release。
