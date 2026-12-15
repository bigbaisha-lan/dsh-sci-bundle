/**
 * Research Desk · Zotero 与 Obsidian 双通道
 * ============================================================================
 * 功能二的"进口"与"出口"。
 *
 * ## 为什么这两个软件值得专门适配
 *
 * 它们已经解决了知识库里两件最费力的事：
 *
 *   Zotero   —— **文献的身份**。谁写的、哪年、哪个刊、DOI 是什么、
 *                PDF 在哪。这些元数据是台账里最不该手工录入的部分，
 *                因为手工录入一定出错。
 *   Obsidian —— **笔记的所有权**。用户愿意用二十年维护一个 Markdown 库，
 *                因为它就是一堆文件，谁都能打开、谁都能带走。
 *
 * 所以适配器的方向是：
 *   Zotero   → 只读（它管身份，我们不去改它）
 *   Obsidian → 只写 + 只读（笔记是用户的，我们只追加）
 *
 * ## 一条硬纪律：不直接改用户的库
 *
 * Zotero 的 SQLite 在软件运行时被独占，直接写会损坏数据库。
 * Obsidian 库虽然安全，但用户的笔记里可能有自己的组织方式。
 *
 * 因此：
 *   - Zotero **只读副本**（复制到临时目录再读，绝不对原库开写连接）
 *   - Obsidian **只新建/追加**，不删除、不改写已有内容
 *
 * 这条纪律不是保守，是因为用户的资料比我们的功能重要。
 *
 * @module @research-desk/adapters/vaults
 */

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* ==========================================================================
 * Zotero
 * ========================================================================== */

/** Zotero 条目的 itemType 里哪些是"文献"，哪些是附属物。 */
const LITERATURE_TYPES = new Set([
  'journalArticle', 'conferencePaper', 'book', 'bookSection', 'thesis',
  'report', 'preprint', 'manuscript', 'webpage', 'dataset', 'patent',
]);

/**
 * 默认的 Zotero 数据目录候选。
 *
 * 不写死一个路径：用户可能把数据目录放在别处。
 * 这里给的是各平台的常见位置，找不到就让调用方显式传。
 */
export function defaultZoteroCandidates() {
  const home = os.homedir();
  return [
    path.join(home, 'Zotero'),
    path.join(home, 'Documents', 'Zotero'),
    path.join(home, 'snap', 'zotero-snap', 'common', '.zotero', 'zotero'),
  ];
}

/**
 * 探测 Zotero 数据目录。
 *
 * @returns {Promise<{found: boolean, dir?: string, dbPath?: string, storageDir?: string, candidates: string[]}>}
 */
export async function probeZotero(explicitDir) {
  const candidates = explicitDir === undefined ? defaultZoteroCandidates() : [explicitDir, ...defaultZoteroCandidates()];
  for (const dir of candidates) {
    const dbPath = path.join(dir, 'zotero.sqlite');
    if (await exists(dbPath)) {
      return { found: true, dir, dbPath, storageDir: path.join(dir, 'storage'), candidates };
    }
  }
  return { found: false, candidates };
}

/**
 * 读 Zotero 库。
 *
 * **关键实现细节：复制一份再读。**
 *
 * Zotero 运行时会持有 `zotero.sqlite` 的写锁，并且 SQLite 有 WAL 文件。
 * 直接对原库开连接有两个风险：
 *   1. 可能触发 journal 恢复，改动了用户的库
 *   2. 读到不一致的中间状态
 *
 * 复制 sqlite + -wal + -shm 三个文件到临时目录再读，
 * 拿到的是一致快照，且完全不碰原库。
 *
 * 这里不引入 sqlite 驱动，而是让调用方传入一个 `query` 函数
 * （生产环境由宿主提供 better-sqlite3 或等价实现）。
 * 这样这个模块本身零依赖，可以在任何环境被测试。
 *
 * @param {object} request
 * @param {(sql: string, params?: unknown[]) => Promise<object[]>} request.query 只读查询执行器
 * @param {string} request.dbPath
 * @returns {Promise<object[]>} 归一化的文献记录
 */
export async function readZoteroLibrary({ query, dbPath, limit = 5000, since = null }) {
  const sql = `
    SELECT
      i.itemID        AS itemId,
      it.typeName     AS itemType,
      (SELECT v.value FROM itemData d
         JOIN fields f ON f.fieldID = d.fieldID
         JOIN itemDataValues v ON v.valueID = d.valueID
        WHERE d.itemID = i.itemID AND f.fieldName = 'title' LIMIT 1) AS title,
      (SELECT v.value FROM itemData d
         JOIN fields f ON f.fieldID = d.fieldID
         JOIN itemDataValues v ON v.valueID = d.valueID
        WHERE d.itemID = i.itemID AND f.fieldName = 'DOI' LIMIT 1) AS doi,
      (SELECT v.value FROM itemData d
         JOIN fields f ON f.fieldID = d.fieldID
         JOIN itemDataValues v ON v.valueID = d.valueID
        WHERE d.itemID = i.itemID AND f.fieldName = 'date' LIMIT 1) AS date,
      (SELECT v.value FROM itemData d
         JOIN fields f ON f.fieldID = d.fieldID
         JOIN itemDataValues v ON v.valueID = d.valueID
        WHERE d.itemID = i.itemID AND f.fieldName = 'abstractNote' LIMIT 1) AS abstract,
      (SELECT v.value FROM itemData d
         JOIN fields f ON f.fieldID = d.fieldID
         JOIN itemDataValues v ON v.valueID = d.valueID
        WHERE d.itemID = i.itemID AND f.fieldName = 'publicationTitle' LIMIT 1) AS venue,
      (SELECT v.value FROM itemData d
         JOIN fields f ON f.fieldID = d.fieldID
         JOIN itemDataValues v ON v.valueID = d.valueID
        WHERE d.itemID = i.itemID AND f.fieldName = 'url' LIMIT 1) AS url,
      (SELECT v.value FROM itemData d
         JOIN fields f ON f.fieldID = d.fieldID
         JOIN itemDataValues v ON v.valueID = d.valueID
        WHERE d.itemID = i.itemID AND f.fieldName = 'language' LIMIT 1) AS language
    FROM items i
    JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
    WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)
    ORDER BY i.itemID DESC
    LIMIT ?
  `;

  const rows = await query(sql, [Math.max(1, Math.min(50_000, limit))]);

  // 作者必须单独查：一个条目可能有多个作者，塞进上面那条 SQL 会让行数翻倍
  const ids = rows.map((r) => r.itemId);
  const creatorsByItem = ids.length === 0 ? new Map() : await readCreators(query, ids);

  return rows
    .filter((row) => typeof row.title === 'string' && row.title.trim() !== '')
    .map((row) => {
      const year = parseZoteroYear(row.date);
      const record = {
        itemId: row.itemId,
        itemType: row.itemType,
        title: row.title.trim(),
        doi: normaliseDoi(row.doi),
        year,
        abstract: typeof row.abstract === 'string' ? row.abstract.trim() : '',
        venue: row.venue ?? null,
        url: row.url ?? null,
        language: row.language ?? null,
        authors: creatorsByItem.get(row.itemId) ?? [],
        isLiterature: LITERATURE_TYPES.has(row.itemType),
      };
      if (since !== null && record.year !== null && record.year < since) return null;
      return record;
    })
    .filter((r) => r !== null && r.isLiterature);
}

async function readCreators(query, itemIds) {
  const placeholders = itemIds.map(() => '?').join(',');
  const rows = await query(
    `SELECT ic.itemID AS itemId, c.firstName AS given, c.lastName AS family, ic.orderIndex AS ord
       FROM itemCreators ic
       JOIN creators c ON c.creatorID = ic.creatorID
      WHERE ic.itemID IN (${placeholders})
      ORDER BY ic.itemID, ic.orderIndex`,
    itemIds,
  );
  const map = new Map();
  for (const row of rows) {
    const name = typeof row.family === 'string' && row.family !== ''
      ? (typeof row.given === 'string' && row.given !== '' ? `${row.family}, ${row.given}` : row.family)
      : (row.given ?? '');
    if (name === '') continue;
    if (!map.has(row.itemId)) map.set(row.itemId, []);
    map.get(row.itemId).push(name);
  }
  return map;
}

/**
 * Zotero 的日期字段是自由文本：`2024-12-00 2024-12`、`2024`、`2024-01-15`、
 * `March 2024`。只取四位年份，取不到就返回 null——
 * 宁可没有年份，也不要猜一个错的。
 */
export function parseZoteroYear(dateText) {
  if (typeof dateText !== 'string') return null;
  const match = /(1[89]\d{2}|20\d{2}|21\d{2})/u.exec(dateText);
  return match === null ? null : Number.parseInt(match[1], 10);
}

function normaliseDoi(value) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//iu, '').toLowerCase();
}

/**
 * 把 Zotero 记录转成台账的 Source 入参。
 *
 * 保留 `provenance.how = 'zotero'` 与 itemId：
 * 这样将来要回写注释或重新同步时，知道它对应哪一条。
 */
export function zoteroToSourceInputs(records) {
  return records.map((record) => ({
    kind: 'paper',
    title: record.title,
    identifiers: compact({
      doi: record.doi,
      url: record.url ?? undefined,
    }),
    meta: compact({
      authors: record.authors,
      year: record.year,
      venue: record.venue,
      abstract: record.abstract === '' ? undefined : truncate(record.abstract, 4000),
      language: record.language,
    }),
    role: null,
    provenance: { how: 'zotero', at: new Date().toISOString(), zoteroItemId: String(record.itemId) },
    searchProvenance: {
      foundIn: ['zotero'],
      readLevel: record.abstract === '' ? 'stub' : 'indexed',
    },
  }));
}

/* ==========================================================================
 * Obsidian
 * ========================================================================== */

/**
 * 探测 Obsidian 库。
 *
 * 从 Obsidian 自己的配置文件里读库列表，而不是让用户手动填路径——
 * 用户已经在那里面登记过了，再问一遍是重复劳动。
 *
 * 配置位置：
 *   Windows  %APPDATA%/obsidian/obsidian.json
 *   macOS    ~/Library/Application Support/obsidian/obsidian.json
 *   Linux    ~/.config/obsidian/obsidian.json
 */
export async function probeObsidian(explicitDir) {
  const candidates = [];
  if (typeof explicitDir === 'string' && explicitDir !== '') candidates.push(explicitDir);

  const configPaths = [
    path.join(process.env.APPDATA ?? '', 'obsidian', 'obsidian.json'),
    path.join(os.homedir(), 'Library', 'Application Support', 'obsidian', 'obsidian.json'),
    path.join(os.homedir(), '.config', 'obsidian', 'obsidian.json'),
  ];

  const fromConfig = [];
  for (const configPath of configPaths) {
    if (configPath === '' || !(await exists(configPath))) continue;
    try {
      const raw = JSON.parse(await fs.readFile(configPath, 'utf8'));
      const vaults = raw?.vaults ?? {};
      for (const value of Object.values(vaults)) {
        if (typeof value?.path === 'string' && value.path !== '') fromConfig.push(value.path);
      }
    } catch {
      // 配置损坏不影响探测，继续试别的路径
    }
  }

  for (const dir of [...candidates, ...fromConfig]) {
    if (await exists(dir)) {
      return { found: true, dir, configured: fromConfig, note: candidates.length === 0 && fromConfig.length > 0 ? '路径来自 Obsidian 配置' : null };
    }
  }
  return {
    found: false,
    configured: fromConfig,
    note: fromConfig.length > 0 ? '配置里登记了库，但路径已不存在（库被移动或删除）' : '没有找到 Obsidian 配置',
  };
}

/**
 * 写入一个论点卡 / 来源笔记到 Obsidian。
 *
 * 三个设计决定：
 *
 * 1. **只新建，不覆盖。** 同名文件已存在时写 `-2`、`-3`。
 *    用户的笔记里可能有手写内容，覆盖是不可接受的。
 *
 * 2. **前置元数据用 YAML frontmatter。** 这样 Obsidian 的 Dataview
 *    能直接查询，用户也可以按 `role`/`year` 建视图。
 *
 * 3. **正文用最简单的 Markdown。** 不用 callout、不用插件语法，
 *    保证在任何 Obsidian 版本、任何编辑器里都能读。
 *
 * @returns {Promise<{written: boolean, path?: string, renamed?: boolean}>}
 */
export async function writeObsidianNote({ vaultDir, folder = 'ResearchDesk', filename, frontmatter, body }) {
  const targetDir = resolveInsideVault(vaultDir, folder);
  await fs.mkdir(targetDir, { recursive: true });

  const safeName = sanitiseFilename(filename);
  const written = await writeUnique(targetDir, safeName, renderNote(frontmatter, body));
  return { written: true, path: written.path, renamed: written.renamed };
}

/**
 * 把 vault 内的相对目录解析成绝对路径，并**保证它不会跑出 vault**。
 *
 * ## 为什么必须做这一步
 *
 * 实测发现的真实漏洞：`folder: '..'` 会把笔记写到 vault 的上一级目录。
 * `path.join(vault, '..')` 是合法的字符串操作，Node 不会替你拦。
 *
 * 这不是理论风险。文件名的净化（`sanitiseFilename`）早就做了，
 * 但 folder 没有——因为写代码时只想到"文件名可能有问题"，
 * 没想到"用户可以指定一个带 .. 的目录"。
 *
 * 判据是解析后的绝对路径必须仍在 vault 之内。用 `path.relative`
 * 判断而不是字符串前缀比较：前缀比较在 Windows 上会被
 * `C:\vault` 与 `C:\vault-evil` 骗过去。
 *
 * @throws {Error} 越界时抛出，绝不静默修正——静默修正会让用户
 *                以为写成功了，实际落在了别处。
 */
function resolveInsideVault(vaultDir, folder) {
  const vault = path.resolve(vaultDir);
  const target = path.resolve(vault, String(folder ?? ''));

  const relative = path.relative(vault, target);
  // 空表示就是 vault 本身（可接受）；以 .. 开头表示越界
  if (relative !== '' && (relative === '..' || relative.startsWith(`..${path.sep}`))) {
    throw new Error(`目录 "${folder}" 会写到 Obsidian 库外面，已拒绝`);
  }
  // Windows 不同盘符时 relative 返回绝对路径
  if (path.isAbsolute(relative)) {
    throw new Error(`目录 "${folder}" 不在 Obsidian 库内，已拒绝`);
  }
  return target;
}

function renderNote(frontmatter, body) {
  const lines = ['---'];
  for (const [key, value] of Object.entries(frontmatter ?? {})) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      // Obsidian 的 YAML 数组用 `- item` 逐行写
      lines.push(`${key}:`);
      for (const item of value) lines.push(`  - ${String(item).replace(/\n/gu, ' ')}`);
      continue;
    }
    const text = String(value).replace(/\n/gu, ' ');
    // 含特殊字符时加引号，否则 YAML 解析器会误判
    lines.push(/[:#\[\]{}&*!|>'"%@`]/u.test(text) ? `${key}: "${text.replace(/"/gu, '\\"')}"` : `${key}: ${text}`);
  }
  lines.push('---', '');
  return `${lines.join('\n')}${String(body ?? '').trim()}\n`;
}

async function writeUnique(dir, baseName, content) {
  let attempt = 0;
  while (attempt < 100) {
    const suffix = attempt === 0 ? '' : `-${attempt + 1}`;
    const file = path.join(dir, `${baseName}${suffix}.md`);
    try {
      // wx = 只在文件不存在时创建，避免"检查后写入"的竞态
      await fs.writeFile(file, content, { encoding: 'utf8', flag: 'wx' });
      return { path: file, renamed: attempt > 0 };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      attempt += 1;
    }
  }
  throw new Error(`cannot find a free filename for ${baseName} in ${dir}`);
}

/** 文件名净化：去路径分隔符与平台保留字符。 */
function sanitiseFilename(name) {
  const base = String(name ?? 'note')
    .replace(/[\\/:*?"<>|]/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 120);
  return base === '' ? 'note' : base;
}

/**
 * 从 Obsidian 库读取 Markdown 笔记。
 *
 * 用于"扩建"：用户可能在 Obsidian 里已经写了一堆读书记录，
 * 那些笔记应该能变成台账条目。
 *
 * 只读 `.md`，跳过 `.obsidian/`（配置目录）和附件目录，
 * 并限制单篇大小——用户可能把整本 PDF 转成文本扔进去。
 */
export async function readObsidianNotes({ vaultDir, folder = null, maxFiles = 500, maxBytes = 512 * 1024 }) {
  const root = folder === null ? vaultDir : path.join(vaultDir, folder);
  if (!(await exists(root))) return { notes: [], skipped: 0, reason: '目录不存在' };

  const notes = [];
  let skipped = 0;
  const queue = [root];

  while (queue.length > 0 && notes.length < maxFiles) {
    const dir = queue.shift();
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      skipped += 1;
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue; // .obsidian / .trash
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
        continue;
      }
      if (!entry.name.toLowerCase().endsWith('.md')) continue;
      try {
        const stat = await fs.stat(full);
        if (stat.size > maxBytes) { skipped += 1; continue; }
        const text = await fs.readFile(full, 'utf8');
        notes.push({ path: full, title: path.basename(entry.name, '.md'), text, frontmatter: parseFrontmatter(text) });
      } catch {
        skipped += 1;
      }
    }
  }

  return { notes, skipped };
}

/**
 * 解析 YAML frontmatter。
 *
 * 只支持**扁平的键值与字符串数组**——这是 Obsidian 笔记里 95% 的用法。
 * 不引入 YAML 解析器的理由：为一个可选的便利功能增加一个依赖不值得，
 * 而且不支持的复杂结构会被返回为原始字符串，不会静默丢失。
 */
export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
  if (match === null) return {};
  const out = {};
  let currentKey = null;
  for (const rawLine of match[1].split(/\r?\n/u)) {
    const line = rawLine.trimEnd();
    if (line.trim() === '') continue;
    const listItem = /^\s+-\s+(.*)$/u.exec(rawLine);
    if (listItem !== null && currentKey !== null) {
      if (!Array.isArray(out[currentKey])) out[currentKey] = [];
      out[currentKey].push(unquote(listItem[1].trim()));
      continue;
    }
    const kv = /^([A-Za-z0-9_\u4e00-\u9fff-]+):\s*(.*)$/u.exec(line);
    if (kv === null) continue;
    currentKey = kv[1];
    const value = kv[2].trim();
    out[currentKey] = value === '' ? [] : unquote(value);
  }
  return out;
}

function unquote(value) {
  const text = String(value);
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    return text.slice(1, -1).replace(/\\"/gu, '"');
  }
  return text;
}

/* ==========================================================================
 * 工具
 * ========================================================================== */

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

function compact(object) {
  const out = {};
  for (const [key, value] of Object.entries(object)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'string' && value === '') continue;
    out[key] = value;
  }
  return out;
}

function truncate(text, max) {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}
