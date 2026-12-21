/**
 * Research Desk · Zotero DB-copy fallback (read-only)
 * ============================================================================
 * The local Zotero HTTP API is preferred. When it is unreachable, this adapter
 * reads a *temporary copy* of the user's zotero.sqlite (plus -wal/-shm when
 * present), opened read-only through Node's built-in node:sqlite. It never
 * writes to the original database, never opens a Zotero window and never sends
 * anything over the network. The temporary copy is removed in `finally`.
 *
 * The schema mapping mirrors src/adapters/zotero.js: top-level bibliographic
 * items (no deleted items, no child attachments/notes/annotations) with title,
 * creators, date, venue, DOI, URL, tags, collections and abstract.
 *
 * @module @research-desk/adapters/zotero-db
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';

/** Zotero stores multipart dates as "YYYY-MM-DD <display>"; expose the display part like the local API. */
function displayDate(raw) {
  const value = typeof raw === 'string' ? raw : '';
  const match = /^\d{4}-\d{2}-\d{2} (.+)$/u.exec(value);
  return match ? match[1] : value;
}

/** Normalize a configured data directory (supports ~ expansion and env fallback). */
export function resolveZoteroDataDir(options = {}) {
  const raw = typeof options.dataDir === 'string' ? options.dataDir
    : typeof options.zoteroDataDir === 'string' ? options.zoteroDataDir
      : '';
  let dir = raw.trim();
  if (dir === '') dir = String(process.env.ZOTERO_DATA_DIR ?? '').trim();
  if (dir === '') dir = path.join(os.homedir(), 'Zotero');
  if (dir === '~') return os.homedir();
  if (dir.startsWith('~/') || dir.startsWith('~\\')) dir = path.join(os.homedir(), dir.slice(2));
  return path.resolve(dir);
}

/** Locate the Zotero SQLite database without opening it. */
export function zoteroDbInfo(options = {}) {
  const dataDir = resolveZoteroDataDir(options);
  const dbPath = path.join(dataDir, 'zotero.sqlite');
  let exists = false;
  let size = null;
  try {
    const st = fs.statSync(dbPath);
    exists = st.isFile();
    size = st.size;
  } catch { /* missing or unreadable */ }
  return { dataDir, dbPath, exists, size };
}

const DOI_RE = /^10\.\S+/u;

function toPositiveInt(value, fallback, max) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

function joinCreators(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((c) => {
      if (Number(c.fieldMode) === 1) return String(c.lastName ?? c.firstName ?? '').trim();
      return [c.firstName, c.lastName].filter(Boolean).join(' ').trim();
    })
    .filter(Boolean);
}

function mapItem(db, row) {
  const fields = db.prepare(
    'SELECT f.fieldName AS fieldName, v.value AS value FROM itemData d JOIN fields f ON f.fieldID = d.fieldID JOIN itemDataValues v ON v.valueID = d.valueID WHERE d.itemID = ?',
  ).all(row.itemID);
  const f = Object.fromEntries(fields.map((x) => [x.fieldName, x.value]));
  const creators = joinCreators(db.prepare(
    'SELECT c.firstName AS firstName, c.lastName AS lastName, c.fieldMode AS fieldMode FROM itemCreators ic JOIN creators c ON c.creatorID = ic.creatorID WHERE ic.itemID = ? ORDER BY ic.orderIndex',
  ).all(row.itemID));
    const tags = db.prepare('SELECT t.name AS name FROM itemTags it JOIN tags t ON t.tagID = it.tagID WHERE it.itemID = ? ORDER BY it.rowid')
    .all(row.itemID).map((x) => x.name).filter((x) => typeof x === 'string' && x !== '');
  const collections = db.prepare('SELECT c.key AS key FROM collectionItems ci JOIN collections c ON c.collectionID = ci.collectionID WHERE ci.itemID = ? ORDER BY c.collectionID')
    .all(row.itemID).map((x) => x.key).filter(Boolean);
  const doiRaw = String(f.DOI ?? f.doi ?? '').trim();
  return {
    key: row.key,
    itemType: row.itemType,
    title: (f.title ?? '').trim(),
    creators,
      date: displayDate(f.date),
    venue: (f.publicationTitle || f.bookTitle || f.websiteTitle || f.proceedingsTitle || f.conferenceName || '').trim(),
    doi: DOI_RE.exec(doiRaw)?.[0] ?? null,
    url: f.url ?? null,
    tags,
    collections,
    abstractNote: typeof f.abstractNote === 'string' ? f.abstractNote.slice(0, 4000) : undefined,
  };
}

function matchesQuery(item, query) {
  if (query === '') return true;
  const haystack = `${item.title} ${item.creators.join(' ')} ${item.venue} ${item.abstractNote ?? ''}`.toLowerCase();
  return haystack.includes(query);
}

/**
 * Read top-level bibliographic items from a temporary read-only copy of the
 * Zotero SQLite database. Never throws for expected environment problems;
 * returns the unified status envelope.
 *
 * @param {{ dataDir?: string, zoteroDataDir?: string, dbPath?: string, query?: string, limit?: number }} options
 */
export async function readZoteroFromDbCopy(options = {}) {
  const info = options.dbPath
    ? { dbPath: path.resolve(options.dbPath), dataDir: path.dirname(path.resolve(options.dbPath)) }
    : zoteroDbInfo(options);
  if (!info.dbPath || !fs.existsSync(info.dbPath)) {
    return {
      status: STATUS.UNSUPPORTED, reason: 'zotero-db-not-found', backend: 'db-copy',
      items: [], collections: [],
      note: `找不到 Zotero 数据库（${path.join(info.dataDir ?? '', 'zotero.sqlite')}）。请启动 Zotero 并开启本地 API，或在配置 zoteroDataDir 指向 Zotero 数据目录。`,
    };
  }
  const limit = toPositiveInt(options.limit, 20, 100);
  const query = typeof options.query === 'string' ? options.query.toLowerCase().trim() : '';
  let tempDir = null;
  try {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-zotero-'));
    const copyPath = path.join(tempDir, 'zotero.sqlite');
    await fsp.copyFile(info.dbPath, copyPath);
    for (const suffix of ['-wal', '-shm']) {
      try { await fsp.copyFile(`${info.dbPath}${suffix}`, `${copyPath}${suffix}`); } catch { /* absent or locked: best effort */ }
    }
    let DatabaseSync;
    try {
      ({ DatabaseSync } = await import('node:sqlite'));
    } catch {
      return {
        status: STATUS.UNSUPPORTED, reason: 'node-sqlite-unavailable', backend: 'db-copy',
        items: [], collections: [],
        note: '当前 Node 不支持 node:sqlite，无法读取 Zotero 数据库副本；请启动 Zotero 并开启本地 API。',
      };
    }
    const db = new DatabaseSync(copyPath, { readOnly: true });
    try {
      const rows = db.prepare(`
        SELECT i.itemID AS itemID, i.key AS key, it.typeName AS itemType, i.dateModified AS dateModified
        FROM items i JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
        WHERE i.itemID NOT IN (SELECT itemID FROM deletedItems)
          AND NOT EXISTS (SELECT 1 FROM itemAttachments a WHERE a.itemID = i.itemID AND a.parentItemID IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM itemNotes n WHERE n.itemID = i.itemID AND n.parentItemID IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM itemAnnotations an WHERE an.itemID = i.itemID AND an.parentItemID IS NOT NULL)
          AND it.typeName NOT IN ('attachment', 'note', 'annotation')
        ORDER BY i.dateModified DESC, i.itemID DESC
      `).all();
      const mapped = rows.map((row) => mapItem(db, row)).filter((item) => item.key !== '' && matchesQuery(item, query));
      const items = mapped.slice(0, limit);
      let collections = [];
      try {
        collections = db.prepare(
          'SELECT c.key AS key, c.collectionName AS name FROM collections c WHERE c.collectionID NOT IN (SELECT collectionID FROM deletedCollections) ORDER BY c.collectionID',
        ).all().map((c) => ({ key: c.key, name: c.name })).filter((c) => c.key);
      } catch { /* older schema without deletedCollections */ }
      return {
        status: STATUS.OK, items, collections, backend: 'db-copy',
        note: '只读：Zotero 本地 API 不可用，已读取本地数据库副本（未修改 Zotero）。入账请用 rd_source_add（provenance.how=zotero, zoteroItemKey）。',
      };
    } finally {
      try { db.close(); } catch { /* ignore */ }
    }
  } catch (error) {
    return {
      status: STATUS.ERROR, reason: 'zotero-db-read-failed', backend: 'db-copy',
      items: [], collections: [],
      note: `读取 Zotero 数据库副本失败：${String(error?.message ?? error).slice(0, 200)}`,
    };
  } finally {
    if (tempDir !== null) await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
