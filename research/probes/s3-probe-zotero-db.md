# 探针 s3-probe-zotero-db：本机 Zotero 本地 API 与 DB 副本（只读）

- 日期：2026-12-15
- 环境：Windows；`%USERPROFILE%\Zotero` 存在；Python 3.14.3（stdlib `sqlite3`）
- 原则：**只读**；复制到 temp 后查询；**未读取、未输出任何 API key 或凭据**；未写 Zotero；未访问外部网络

## 1) 本地 API 探测（失败 → 说明 U 未开/未运行）

```
GET http://127.0.0.1:23119/api/                     -> URLError [WinError 10061] 目标计算机积极拒绝
GET http://127.0.0.1:23119/api/users/0/items?limit=2 -> 同上
GET http://127.0.0.1:23119/connector/ping            -> 同上
```
→ 结论：本机当前 **Zotero 未运行**（或本地 API 未开），所以"本地 API 读 Zotero"这条路径**本轮未实测**；需在 Zotero 运行并打开 Settings → Advanced 的 "Allow other applications on this computer to communicate with Zotero" 后复测（官方文档见 [S3]）。

## 2) DB 副本（复制 `zotero.sqlite` + `-wal` + `-shm` 到 `%TEMP%\zprobe_copy*.sqlite`）

目录内容（只列名字/大小）：`zotero.sqlite`（1,224,704 B）、`zotero.sqlite-wal`（0 B）、`zotero.sqlite-shm`（32,768 B）、`zotero.sqlite.bak`、`zotero.sqlite.1.bak`、`fulltext.sqlite`（1,376,256 B）、`storage/`、`styles/`、`translators/`、`logs/`。

库规模（副本查询）：

| 表 | 行数 |
|---|---:|
| items | 11 |
| itemData | 46 |
| itemDataValues | 57 |
| fields | 123 |
| itemTypes | 40 |
| creators | 18 |
| itemCreators | 14 |
| itemAttachments | 7 |
| itemNotes | 0 |
| collections | 1 |
| collectionItems | 3 |
| tags / itemTags | 8 / 5 |
| itemAnnotations | 1 |
| deletedItems | 0 |

`items` 按类型：attachment 7、journalArticle 3、annotation 1。
`version` 表：userdata=131，translators=1794214445，styles=1794214445 等（版本号本地化）。

### 2.1 关键表结构（实测列名）

- `itemAnnotations(itemID, parentItemID, type, authorName, text, comment, color, pageLabel, sortIndex, position, isExternal, textNormalized, commentNormalized)`
- `itemAttachments(itemID, parentItemID, linkMode, contentType, charsetID, path, syncState, storageModTime, storageHash, lastProcessedModificationTime, lastRead)`
- `itemNotes(itemID, parentItemID, note, title)`
- `fulltextItems(itemID, indexedPages, totalPages, indexedChars, totalChars, version, synced)`
- `retractedItems` 表存在（本轮未查内容）
- `itemData` 是 EAV：`fields.fieldName`（如 `DOI`、`abstractNote`、`date`、`citationKey`、`publicationTitle`、`ISSN`、`url`、`pages`、`volume`、`rights`、`language`、`libraryCatalog`、`journalAbbreviation`）。

### 2.2 样本观察（内容为论文元数据，不含凭据）

- **`citationKey` 已在 `itemData` 里**（例：`cenSARJammingRecognition2024`、`chenSINROptimalPolarimetricFiltering2026`、`XiongHuiJiHuaKangYouYuanGanRaoFangFa2020`）→ 与 BBT 主页"Zotero 8 起 citekey 原生化"一致（[S6]）。v2 取 citekey 不必依赖 BBT。
- 一篇 journalArticle（item 6）**挂 5 个附件**：除 `...LR_dual.pdf` 外，还有 `...no_watermark.zh-CN.LR_dual.pdf`、`...no_watermark.zh-CN.mono.pdf`、`...no_watermark...` 等（应是 OCR/翻译派生件）。→ v2 选"主 PDF"不能默认取第一个，应按 `contentType` + 文件名/大小/是否有 `LR_dual|mono|translated` 等派生标记挑选，并**把选择依据报给用户**。
- 唯一 1 条 annotation：`type=1`、`text='res of the proposed (a) JRSNet, (b) DBA mod'`、`comment=None`、`color='#2ea8e5'`、`pageLabel='5217415'`、`sortIndex='00005|000075|00392'`、`position='{"pageIndex":5,"rects":[[101.744,392.574,254.155,399.484]]}'`。
  - **`pageLabel` 不是连续页码**（样本里是 "5217415" 之类的合并串），**不能直接当页码用**；`position.pageIndex` 是 0-based，+1 才能对 1-based 的 `page` 定位（PyMuPDF `get_toc` 的 page 也是 1-based，见 [S5]）。
  - `text` 被截断为片段（"res of the proposed..."）→ annotation 文本是"高亮选区"的**片段**，不一定语义完整；要当 Passage 必须让用户/模型确认或扩上下文。
- `fulltextItems` 7 行都有 `indexedPages == totalPages`（15/15、15/15、4/4 等）→ 说明 Zotero 已索引了 PDF 全文；但本地 API 的 `/fulltext` 返回纯文本、无页码切分（[S4]）。
- 附件 `path` 形如 `storage:<文件名>`；真正磁盘路径应在 `<zoteroDir>/storage/<attachmentKey>/<文件名>`（**本轮未验证该拼法是否与 v1 `vaults.js` 一致**）。

### 2.3 未做的事（避免越界）

- 未读写 `_keys.local.env`，未读取 `settings` 表里的凭据类内容；未查询 `settings`/`users` 表的值。
- 未启动 Zotero；未访问 `api.zotero.org`（需 key/网络）。
- 未尝试写 Zotero。

## 3) 对 v2 的启示

1. **本地 API 优先、DB 副本降级**：本地 API 是官方通道（[S3]），但要用户开着 Zotero 并开开关——本机这次就是"没开"的状态，必须能优雅降级并告知。
2. **`itemAnnotations` 可作"已读证据"**：v1 的阅读深度 `read` 只是"有 passage"；Zotero 的 annotation 是**人对具体页/选区的真实操作**，可作更强的"读过"信号（但注意 `text` 截断、`pageLabel` 不可靠 → 用 `pageIndex+1`）。
3. **附件多份**：一源多附件是常态；选主文件要把"为什么选这个"说清。
4. **citekey 原生化**：不必依赖 BBT；BBT 仍可作为"pull export / JSON-RPC"可选加速（[S7][S8]）。
5. **映射建议**：`annotation → Passage{sourceId, locator:{kind:'page', page: pageIndex+1, ...}, content: text}`；`itemAnnotationKey/id` 进 `provenance.zoteroAnnotationKey`（v1 的 `provenance` 现无此字段，会靠 `preserveUnknown` 兜住但无人认——v2 显式化）。

## 复现

临时脚本 `%TEMP%\zdb.py` / `zdb2.py` / `zdb3.py`（未入库）。核心是 `shutil.copy2(zotero.sqlite, tmpdir)` 后 `sqlite3.connect(tmp)` 只读查询。
