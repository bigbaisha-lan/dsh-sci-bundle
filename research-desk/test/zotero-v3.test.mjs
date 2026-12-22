// Zotero v3: tokenized AND search over DB-copy annotations/tags, start-based
// pagination, complete attachment/annotation indexes, and host pass-through
// of annotation hits without a lossy second filter.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { apply } from '../src/host/index.js';
import { readZotero } from '../src/adapters/zotero.js';
import { readZoteroFromDbCopy } from '../src/adapters/zotero-db.js';

async function makeFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-zv3-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'zotero');
  await fs.mkdir(dataDir);
  const db = new DatabaseSync(path.join(dataDir, 'zotero.sqlite'));
  db.exec(`
    CREATE TABLE itemTypes (itemTypeID INTEGER PRIMARY KEY, typeName TEXT);
    CREATE TABLE items (itemID INTEGER PRIMARY KEY, itemTypeID INTEGER, dateAdded TEXT, dateModified TEXT, key TEXT);
    CREATE TABLE fields (fieldID INTEGER PRIMARY KEY, fieldName TEXT);
    CREATE TABLE itemDataValues (valueID INTEGER PRIMARY KEY, value TEXT);
    CREATE TABLE itemData (itemID INTEGER, fieldID INTEGER, valueID INTEGER);
    CREATE TABLE creators (creatorID INTEGER PRIMARY KEY, firstName TEXT, lastName TEXT, fieldMode INTEGER);
    CREATE TABLE creatorTypes (creatorTypeID INTEGER PRIMARY KEY, creatorType TEXT);
    CREATE TABLE itemCreators (itemID INTEGER, creatorID INTEGER, creatorTypeID INTEGER, orderIndex INTEGER);
    CREATE TABLE itemAttachments (itemID INTEGER, parentItemID INTEGER, linkMode INTEGER, contentType TEXT, path TEXT);
    CREATE TABLE itemNotes (itemID INTEGER, parentItemID INTEGER, note TEXT, title TEXT);
    CREATE TABLE itemAnnotations (itemID INTEGER, parentItemID INTEGER, type INTEGER, text TEXT, comment TEXT, pageLabel TEXT, position TEXT);
    CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, key TEXT);
    CREATE TABLE deletedCollections (collectionID INTEGER PRIMARY KEY);
    CREATE TABLE collectionItems (collectionID INTEGER, itemID INTEGER, orderIndex INTEGER);
    CREATE TABLE tags (tagID INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE itemTags (itemID INTEGER, tagID INTEGER, type INTEGER);
    CREATE TABLE deletedItems (itemID INTEGER PRIMARY KEY);
  `);
  db.exec(`
    INSERT INTO itemTypes VALUES (1,'journalArticle'),(2,'attachment'),(3,'note'),(4,'annotation');
    INSERT INTO items VALUES
      (1,1,'2026-01-01','2026-01-05','KEYQUAN1'),
      (2,1,'2026-01-01','2026-01-04','KEYATTN2'),
      (3,1,'2026-01-01','2026-01-03','KEYZH003'),
      (4,1,'2026-01-01','2026-01-02','KEYOTHR4'),
      (10,2,'2026-01-01','2026-01-04','ATTACH10'),
      (11,4,'2026-01-01','2026-01-04','ANN00011'),
      (12,4,'2026-01-01','2026-01-03','ANN00012');
    INSERT INTO fields VALUES
      (1,'title'),(2,'DOI'),(3,'date'),(4,'publicationTitle'),(5,'abstractNote'),(6,'url');
    INSERT INTO itemDataValues VALUES
      (1,'Quantum Biology Survey'),(2,'10.1234/qbio'),(3,'2020'),(4,'Journal of Quantum'),
      (5,'Quantum effects in biological systems.'),(6,'https://example.org/qbio'),
      (7,'Attention Revisited'),(8,'10.5555/attn'),(9,'2017'),(10,'Neural Systems'),
      (11,'We revisit attention mechanisms.'),(12,'https://example.org/attn'),
      (13,'量子生物综述'),(14,'10.5678/zhbio'),(15,'2024'),(16,'生物物理学报'),
      (17,'讨论量子计算与生物系统的交叉。'),(18,'https://example.org/zhbio'),
      (19,'Unrelated Method'),(20,'2026'),(21,'A method without the keyword.'),(22,'https://example.org/other');
    INSERT INTO itemData VALUES
      (1,1,1),(1,2,2),(1,3,3),(1,4,4),(1,5,5),(1,6,6),
      (2,1,7),(2,2,8),(2,3,9),(2,4,10),(2,5,11),(2,6,12),
      (3,1,13),(3,2,14),(3,3,15),(3,4,16),(3,5,17),(3,6,18),
      (4,1,19),(4,3,20),(4,5,21),(4,6,22);
    INSERT INTO creators VALUES (1,'Alice','Smith',0),(2,'','Research Group',1);
    INSERT INTO creatorTypes VALUES (1,'author');
    INSERT INTO itemCreators VALUES (1,1,1,0),(2,2,1,0);
    INSERT INTO collections VALUES (1,'Reading','COLREAD1');
    INSERT INTO collectionItems VALUES (1,1,0);
    INSERT INTO tags VALUES (1,'quantum'),(2,'系统综述'),(3,'systematic-review');
    INSERT INTO itemTags VALUES (1,1,0),(3,2,0),(4,3,0);
    INSERT INTO itemAttachments VALUES (10,2,0,'application/pdf','storage:b.pdf');
    INSERT INTO itemAnnotations VALUES
      (11,10,1,'quantum entanglement in bilayer graphene','cross-field note','p. 4','{"pageIndex":3,"rects":[]}'),
      (12,3,1,'关键批注：蛋白质折叠','方法局限','p. 2','{"pageIndex":1,"rects":[]}');
  `);
  db.close();
  return { root, dataDir };
}

/**
 * Run one DB-copy read with its own TEMP directory so this file does not race
 * the legacy Zotero test's global "rd-zotero-*" temp-directory cleanup count.
 */
async function isolatedDbCopy(options) {
  const ownRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-zv3-tmp-'));
  const keys = ['TEMP', 'TMP', 'TMPDIR'];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) process.env[key] = ownRoot;
  try {
    return await readZoteroFromDbCopy(options);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await fs.rm(ownRoot, { recursive: true, force: true });
  }
}

test('zotero v3 DB copy: multi-word/CJK AND tokens hit metadata, tags and annotations', async (t) => {
  const { dataDir } = await makeFixture(t);
  const keys = async (query) => (await isolatedDbCopy({ dataDir, query, limit: 10 })).items.map((it) => it.key);

  assert.deepEqual(await keys('quantum attention'), ['KEYATTN2'], 'tokens may hit title/abstract and an annotation separately');
  assert.deepEqual(await keys('quantum journal'), ['KEYQUAN1'], 'tokens may hit title and venue separately');
  assert.deepEqual(await keys('cross-field note'), ['KEYATTN2'], 'comment tokens');
  assert.deepEqual(await keys('systematic'), ['KEYOTHR4'], 'tag-only hit');
  assert.deepEqual(await keys('量子 折叠'), ['KEYZH003'], 'CJK across title and annotation');
  assert.deepEqual(await keys('量子生物'), ['KEYZH003'], 'contiguous CJK bigrams');
  assert.deepEqual(await keys('quantum nonexistent'), [], 'all tokens are required');
  assert.deepEqual(await keys('量子 不存在'), [], 'all CJK tokens are required');

  const annotationHit = await isolatedDbCopy({ dataDir, query: 'entanglement', limit: 10 });
  assert.deepEqual(annotationHit.items.map((it) => it.key), ['KEYATTN2']);
  assert.equal(annotationHit.items[0].annotationsTotal, 1);
  assert.equal(annotationHit.items[0].annotations[0].attachmentKey, 'ATTACH10');
  assert.match(annotationHit.items[0].annotations[0].text, /quantum entanglement/);

  const page1 = await isolatedDbCopy({ dataDir, limit: 2 });
  assert.deepEqual(page1.items.map((it) => it.key), ['KEYQUAN1', 'KEYATTN2']);
  assert.equal(page1.total, 4);
  assert.equal(page1.start, 0);
  assert.equal(page1.truncated, true);
  assert.equal(page1.nextStart, 2);
  const page2 = await isolatedDbCopy({ dataDir, limit: 2, start: 2 });
  assert.deepEqual(page2.items.map((it) => it.key), ['KEYZH003', 'KEYOTHR4']);
  assert.equal(page2.total, 4);
  assert.equal(page2.start, 2);
  assert.equal(page2.truncated, false);
  assert.equal(page2.nextStart, undefined);
});

function jsonResponse(value, { total, status = 200 } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (total !== undefined) headers.set('Total-Results', String(total));
  return new Response(JSON.stringify(value), { status, headers });
}

test('zotero v3 local API: start/Total-Results and full multi-page attachment/annotation indexes', async (t) => {
  const original = globalThis.fetch;
  const calls = [];
  const top = ['Z1', 'Z2', 'Z3', 'Z4', 'Z5'].map((key) => ({
    key, data: { key, itemType: 'journalArticle', title: `Item ${key}`, creators: [], date: '2025', abstractNote: 'abstract' },
  }));
  const attachments = [
    { key: 'ATT1', data: { key: 'ATT1', itemType: 'attachment', parentItem: 'Z3' } },
    { key: 'ATT2', data: { key: 'ATT2', itemType: 'attachment', parentItem: 'Z4' } },
    { key: 'ATT3', data: { key: 'ATT3', itemType: 'attachment', parentItem: 'Z4' } },
  ];
  const annotations = [
    { key: 'A1', data: { key: 'A1', itemType: 'annotation', parentItem: 'Z3', annotationType: 'highlight', annotationText: 'a1' } },
    { key: 'A2', data: { key: 'A2', itemType: 'annotation', parentItem: 'Z4', annotationType: 'highlight', annotationText: 'a2' } },
    { key: 'A3', data: { key: 'A3', itemType: 'annotation', parentItem: 'ATT1', annotationType: 'highlight', annotationText: 'a3' } },
    { key: 'A4', data: { key: 'A4', itemType: 'annotation', parentItem: 'ATT3', annotationType: 'highlight', annotationText: 'a4' } },
    { key: 'A5', data: { key: 'A5', itemType: 'annotation', parentItem: 'Z3', annotationType: 'highlight', annotationText: 'a5' } },
  ];
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    const params = Object.fromEntries(u.searchParams);
    calls.push({ pathname: u.pathname, params });
    if (u.pathname.endsWith('/collections')) return jsonResponse([]);
    if (u.pathname.endsWith('/items/top')) {
      const start = Number(params.start ?? 0);
      const limit = Number(params.limit ?? 25);
      return jsonResponse(top.slice(start, start + limit), { total: top.length });
    }
    if (u.pathname.endsWith('/items')) {
      const all = params.itemType === 'attachment' ? attachments : params.itemType === 'annotation' ? annotations : null;
      if (all !== null) {
        const start = Number(params.start ?? 0);
        const limit = Number(params.limit ?? 25);
        return jsonResponse(all.slice(start, start + limit), { total: all.length });
      }
    }
    return new Response('not found', { status: 404 });
  };
  t.after(() => { globalThis.fetch = original; });

  const r = await readZotero({ baseUrl: 'http://mock.local/api/users/0', query: 'anything', limit: 2, start: 2, pageSize: 2 });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.items.map((it) => it.key), ['Z3', 'Z4']);
  assert.equal(r.total, 5);
  assert.equal(r.start, 2);
  assert.equal(r.truncated, true);
  assert.equal(r.nextStart, 4);
  assert.equal(r.annotationsTruncated, undefined);
  assert.equal(r.attachmentsTruncated, undefined);
  assert.equal(r.annotationsTotal, 5);
  const z3 = r.items.find((it) => it.key === 'Z3');
  const z4 = r.items.find((it) => it.key === 'Z4');
  assert.deepEqual(z3.annotations.map((a) => a.key), ['A1', 'A3', 'A5']);
  assert.deepEqual(z4.annotations.map((a) => a.key), ['A2', 'A4']);
  assert.equal(z3.annotationsTotal, 3);
  assert.equal(z4.annotationsTotal, 2);
  assert.equal(z3.annotations.find((a) => a.key === 'A3').attachmentKey, 'ATT1');
  assert.equal(z4.annotations.find((a) => a.key === 'A4').attachmentKey, 'ATT3');

  const itemCalls = calls.filter((c) => c.pathname.endsWith('/items'));
  const attStarts = itemCalls.filter((c) => c.params.itemType === 'attachment').map((c) => c.params.start);
  const annStarts = itemCalls.filter((c) => c.params.itemType === 'annotation').map((c) => c.params.start);
  assert.deepEqual(attStarts, ['0', '2']);
  assert.deepEqual(annStarts, ['0', '2', '4']);
  assert.ok(itemCalls.every((c) => c.params.limit === '2'));

  calls.length = 0;
  const limited = await readZotero({ baseUrl: 'http://mock.local/api/users/0', limit: 1, pageSize: 2, maxPages: 1 });
  assert.equal(limited.items.length, 1);
  assert.equal(limited.annotationsTruncated, true, 'annotation index cap must be visible');
  assert.equal(limited.attachmentsTruncated, true, 'attachment index cap must be visible');
  assert.equal(limited.truncated, true);
  assert.equal(limited.nextStart, 1);
});

test('zotero v3 host: annotation-only hits survive the tool and markers propagate', async (t) => {
  const original = globalThis.fetch;
  const calls = [];
  const topItem = {
    key: 'ZHOST1',
    data: { key: 'ZHOST1', itemType: 'journalArticle', title: 'Attention Revisited', creators: [], date: '2025', abstractNote: 'Nothing relevant here' },
  };
  globalThis.fetch = async (url) => {
    const u = new URL(String(url));
    calls.push(u);
    if (u.pathname.endsWith('/collections')) return jsonResponse([]);
    if (u.pathname.endsWith('/items/top')) return jsonResponse([topItem], { total: 3 });
    if (u.pathname.endsWith('/items') && u.searchParams.get('itemType') === 'attachment') {
      return jsonResponse([], { total: 0 });
    }
    if (u.pathname.endsWith('/items') && u.searchParams.get('itemType') === 'annotation') {
      const start = Number(u.searchParams.get('start') ?? 0);
      if (start === 0) {
        return jsonResponse([{
          key: 'AZ1',
          data: {
            key: 'AZ1', itemType: 'annotation', parentItem: 'ZHOST1', annotationType: 'highlight',
            annotationText: 'quantum entanglement in bilayer graphene', annotationComment: 'annotation-only hit',
          },
        }], { total: 2 });
      }
      return new Response('boom', { status: 500 });
    }
    return new Response('not found', { status: 404 });
  };
  t.after(() => { globalThis.fetch = original; });

  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-zv3-host-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tools = new Map();
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition);
        return () => tools.delete(definition.name);
      },
    },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get() { return undefined; },
    logger: { warn() {} },
  };
  apply(ctx, { kbDir: path.join(root, 'kb'), registerSkills: false, zoteroDataDir: path.join(root, 'no-db') });
  const tool = tools.get('rd_library_find');
  const value = await tool.execute({ query: 'quantum', source: 'zotero', limit: 1, start: 1 }, { agent: undefined });

  assert.equal(value.status, 'ok');
  assert.equal(value.total, 3);
  assert.equal(value.start, 1);
  assert.equal(value.truncated, true);
  assert.equal(value.nextStart, 2);
  assert.equal(value.annotationsTruncated, true);
  assert.equal(value.hits.length, 1, 'the host must not filter out an annotation-only hit');
  assert.equal(value.hits[0].key, 'ZHOST1');
  assert.equal(value.hits[0].annotations.length, 1);
  assert.match(value.hits[0].annotations[0].text, /quantum entanglement/);
  assert.match(value.hits[0].annotations[0].comment, /annotation-only hit/);

  const topCall = calls.find((u) => u.pathname.endsWith('/items/top'));
  assert.equal(topCall.searchParams.get('q'), 'quantum');
  assert.equal(topCall.searchParams.get('qmode'), 'everything');
  assert.equal(topCall.searchParams.get('limit'), '1');
  assert.equal(topCall.searchParams.get('start'), '1');
  const rendered = tool.output.render({}, value)[0].text;
  assert.match(rendered, /命中 3 条/);
  assert.match(rendered, /下一页 start=2/);
  assert.match(rendered, /批注索引未拉全/);
});
