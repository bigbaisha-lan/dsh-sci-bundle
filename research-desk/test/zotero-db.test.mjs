// Zotero DB-copy fallback: offline fixture with the relevant Zotero tables.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readZoteroFromDbCopy, zoteroDbInfo } from '../src/adapters/zotero-db.js';
import { readZotero } from '../src/adapters/zotero.js';

async function makeFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-zdb-test-'));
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
      (1,1,'2026-01-01','2026-01-02 00:00:00','KEYAAAA1'),
      (2,1,'2026-01-01','2026-01-03 00:00:00','KEYBBBB2'),
      (3,2,'2026-01-01','2026-01-03 00:00:00','KEYATT03'),
      (4,3,'2026-01-01','2026-01-03 00:00:00','KEYNOT04'),
      (5,4,'2026-01-01','2026-01-03 00:00:00','KEYANN05'),
      (6,1,'2026-01-01','2026-01-04 00:00:00','KEYDEL06'),
      (7,1,'2025-05-01','2025-05-01 00:00:00','KEYCCCC7');
    INSERT INTO fields VALUES
      (1,'title'),(2,'DOI'),(3,'date'),(4,'publicationTitle'),(5,'abstractNote'),(6,'url'),(7,'bookTitle'),(8,'conferenceName');
    INSERT INTO itemDataValues VALUES
      (1,'Quantum Biology Survey'),(2,'10.1234/qbio'),(3,'2020'),(4,'Journal of Quantum'),(5,'Quantum effects in biological systems.'),(6,'https://example.org/qbio'),
      (7,'Attention Revisited'),(8,'10.5555/attn'),(9,'2017'),(10,'Proceedings of NeurIPS'),(11,'We revisit attention mechanisms.'),(12,'https://example.org/attn'),
      (13,'Unrelated Method'),(14,'2021-00-00 2021'),(15,'Journal of Methods'),(16,'A method without the keyword.');
    INSERT INTO itemData VALUES
      (1,1,1),(1,2,2),(1,3,3),(1,4,4),(1,5,5),(1,6,6),
      (2,1,7),(2,2,8),(2,3,9),(2,4,10),(2,5,11),(2,6,12),
      (7,1,13),(7,3,14),(7,4,15),(7,5,16);
    INSERT INTO creators VALUES
      (1,'Alice','Smith',0),(2,'Bob','Jones',0),(3,'Carol','Lee',0),(4,'','Research Group',1);
    INSERT INTO creatorTypes VALUES (1,'author');
    INSERT INTO itemCreators VALUES (1,1,1,0),(1,2,1,1),(2,3,1,0),(7,4,1,0);
    INSERT INTO collections VALUES (1,'Reading','COLKEY01'),(2,'Old','DELCOL02');
    INSERT INTO deletedCollections VALUES (2);
    INSERT INTO collectionItems VALUES (1,1,0),(1,2,1),(1,7,2);
    INSERT INTO tags VALUES (1,'quantum'),(2,'review'),(3,'methods');
    INSERT INTO itemTags VALUES (1,1,0),(1,2,0),(7,3,0);
    INSERT INTO itemAttachments VALUES (3,2,0,'application/pdf','storage:paper.pdf');
    INSERT INTO itemNotes VALUES (4,1,'A note','Note title');
    INSERT INTO itemAnnotations VALUES (5,3,1,'highlighted text','','p. 2','{"pageIndex":1,"rects":[]}');
    INSERT INTO deletedItems VALUES (6);
  `);
  db.close();
  return { root, dataDir, dbPath: path.join(dataDir, 'zotero.sqlite') };
}

test('Zotero DB-copy fallback: read-only copy maps top-level bibliographic items', async (t) => {
  const { dataDir } = await makeFixture(t);
  const before = (await fs.readdir(os.tmpdir())).filter((n) => n.startsWith('rd-zotero-')).length;
  const info = zoteroDbInfo({ dataDir });
  assert.equal(info.exists, true);
  assert.equal(info.dbPath, path.join(dataDir, 'zotero.sqlite'));
  const r = await readZoteroFromDbCopy({ dataDir, limit: 10 });
  assert.equal(r.status, 'ok');
  assert.equal(r.backend, 'db-copy');
  assert.deepEqual(r.collections, [{ key: 'COLKEY01', name: 'Reading' }]);
  assert.deepEqual(r.items.map((it) => it.key), ['KEYBBBB2', 'KEYAAAA1', 'KEYCCCC7']);
  const [attention, quantum, method] = r.items;
  assert.equal(attention.title, 'Attention Revisited');
  assert.equal(attention.itemType, 'journalArticle');
  assert.equal(attention.doi, '10.5555/attn');
  assert.equal(attention.venue, 'Proceedings of NeurIPS');
  assert.deepEqual(attention.creators, ['Carol Lee']);
  assert.deepEqual(attention.collections, ['COLKEY01']);
  assert.equal(r.annotationsTotal, 1);
  assert.deepEqual(attention.annotations, [{
    key: 'KEYANN05',
    parentKey: 'KEYBBBB2',
    attachmentKey: 'KEYATT03',
    type: 'highlight',
    text: 'highlighted text',
    comment: '',
    pageLabel: 'p. 2',
    position: { pageIndex: 1, rects: [] },
  }]);
  assert.equal(quantum.annotations.length, 0);
  assert.equal(quantum.title, 'Quantum Biology Survey');
  assert.equal(quantum.date, '2020');
  assert.equal(quantum.venue, 'Journal of Quantum');
  assert.equal(quantum.doi, '10.1234/qbio');
  assert.equal(quantum.url, 'https://example.org/qbio');
  assert.deepEqual(quantum.creators, ['Alice Smith', 'Bob Jones']);
  assert.deepEqual(quantum.tags, ['quantum', 'review']);
  assert.equal(quantum.abstractNote, 'Quantum effects in biological systems.');
  assert.deepEqual(method.creators, ['Research Group']);
  assert.equal(method.date, '2021', 'multipart date prefix must be stripped to match the local API');
  // child attachment, child note, child annotation and deleted item must not appear
  for (const hidden of ['KEYATT03', 'KEYNOT04', 'KEYANN05', 'KEYDEL06']) {
    assert.equal(r.items.some((it) => it.key === hidden), false, `${hidden} must be excluded`);
  }
  const after = (await fs.readdir(os.tmpdir())).filter((n) => n.startsWith('rd-zotero-')).length;
  assert.equal(after, before, 'temporary DB copy must be cleaned up');
});

test('Zotero DB-copy fallback: query, limit and missing-database behavior', async (t) => {
  const { dataDir, root } = await makeFixture(t);
  const q = await readZoteroFromDbCopy({ dataDir, query: 'quantum', limit: 10 });
  assert.equal(q.status, 'ok');
  assert.deepEqual(q.items.map((it) => it.key), ['KEYAAAA1']);
  const byAuthor = await readZoteroFromDbCopy({ dataDir, query: 'carol', limit: 10 });
  assert.deepEqual(byAuthor.items.map((it) => it.key), ['KEYBBBB2']);
  const limited = await readZoteroFromDbCopy({ dataDir, limit: 1 });
  assert.deepEqual(limited.items.map((it) => it.key), ['KEYBBBB2']);
  const missing = await readZoteroFromDbCopy({ dataDir: path.join(root, 'missing'), limit: 5 });
  assert.equal(missing.status, 'unsupported');
  assert.equal(missing.reason, 'zotero-db-not-found');
  assert.deepEqual(missing.items, []);
});

test('readZotero prefers the local API but falls back to the DB copy when unreachable', async (t) => {
  const { dataDir, root } = await makeFixture(t);
  const r = await readZotero({ baseUrl: 'http://127.0.0.1:9/api/users/0', dataDir, limit: 10 });
  assert.equal(r.status, 'ok');
  assert.equal(r.backend, 'db-copy');
  assert.equal(r.items.length, 3);
  assert.match(r.note, /数据库副本/);
  const unavailable = await readZotero({ baseUrl: 'http://127.0.0.1:9/api/users/0', dataDir: path.join(root, 'missing'), limit: 2 });
  assert.equal(unavailable.status, 'unsupported');
  assert.equal(unavailable.reason, 'zotero-local-api-unreachable');
  assert.equal(unavailable.fallback, 'zotero-db-not-found');
  assert.deepEqual(unavailable.items, []);
});

test('readZotero uses the local API and sends qmode=everything when a query is given', async (t) => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, version: new Headers(init.headers).get('zotero-api-version') });
    if (u.includes('/collections?')) {
      return new Response(JSON.stringify([{ key: 'COLAPI01', data: { key: 'COLAPI01', name: 'Reading API' } }]), { status: 200 });
    }
    if (u.includes('/items/top?')) {
      return new Response(JSON.stringify([{
        key: 'ITEMAPI1',
        data: {
          key: 'ITEMAPI1',
          itemType: 'journalArticle',
          title: 'API Item',
          creators: [{ firstName: 'Alice', lastName: 'Smith' }, { name: 'Research Group' }],
          date: '2025',
          publicationTitle: 'API Journal',
          DOI: '10.1234/api',
          url: 'https://example.org/api',
          tags: [{ tag: 't1' }],
          collections: ['COLAPI01'],
          abstractNote: 'abstract',
        },
      }]), { status: 200 });
    }
    if (u.includes('/items?itemType=attachment')) {
      return new Response(JSON.stringify([{ key: 'ATT1', data: { key: 'ATT1', itemType: 'attachment', parentItem: 'ITEMAPI1' } }]), { status: 200 });
    }
    if (u.includes('/items?itemType=annotation')) {
      return new Response(JSON.stringify([{ key: 'ANN1', data: {
        key: 'ANN1', itemType: 'annotation', parentItem: 'ATT1', annotationType: 'highlight',
        annotationText: 'a highlight', annotationComment: 'note', annotationPageLabel: 'p. 1', annotationPosition: '{"pageIndex":0,"rects":[]}',
      } }]), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  t.after(() => { globalThis.fetch = original; });

  const r = await readZotero({ query: 'attention', limit: 2 });
  assert.equal(r.status, 'ok');
  assert.equal(r.backend, undefined, 'local API result must not be marked db-copy');
  assert.match(r.note, /本地 API/);
  assert.deepEqual(r.collections, [{ key: 'COLAPI01', name: 'Reading API' }]);
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.equal(it.key, 'ITEMAPI1');
  assert.equal(it.title, 'API Item');
  assert.deepEqual(it.creators, ['Alice Smith', 'Research Group']);
  assert.equal(it.venue, 'API Journal');
  assert.equal(it.doi, '10.1234/api');
  assert.deepEqual(it.tags, ['t1']);
  assert.deepEqual(it.collections, ['COLAPI01']);
  assert.equal(r.annotationsTotal, 1);
  assert.deepEqual(it.annotations, [{
    key: 'ANN1',
    parentKey: 'ITEMAPI1',
    attachmentKey: 'ATT1',
    type: 'highlight',
    text: 'a highlight',
    comment: 'note',
    pageLabel: 'p. 1',
    position: { pageIndex: 0, rects: [] },
  }]);
  const itemsCall = calls.find((c) => c.url.includes('/items/top?'));
  assert.ok(itemsCall.url.includes('qmode=everything'));
  assert.ok(itemsCall.url.includes('q=attention'));
  assert.ok(itemsCall.url.includes('limit=2'));
  assert.equal(itemsCall.version, '3');
});
