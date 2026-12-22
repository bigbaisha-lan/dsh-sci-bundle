// Ledger integrity v3: dangling-reference guards, locator-aware upsert, and
// provenance pass-through through the host tool contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../src/host/index.js';
import { openLedger, upsertPassage, signClaim } from '../src/core/ledger.js';
import { ContractError, ERROR_CODES, PROVENANCE_HOW } from '../src/contracts/index.js';

const isCode = (code) => (error) => error instanceof ContractError && error.code === code;
const missingPassage = 'psg_missing_0000000000';
const missingSource = 'src_missing_0000000000';

async function tempKb(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-ledger-v3-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const kb = path.join(root, 'kb');
  return { root, kb, ledger: await openLedger(kb) };
}

test('ledger v3: addPassage rejects a missing source and writes no passage or event', async (t) => {
  const { kb, ledger } = await tempKb(t);
  const input = { sourceId: missingSource, locator: { kind: 'page', page: 1 }, content: 'A quote.' };
  await assert.rejects(ledger.addPassage(input), isCode(ERROR_CODES.DANGLING_REF));
  await assert.rejects(upsertPassage(ledger, input), isCode(ERROR_CODES.DANGLING_REF));
  assert.deepEqual((await ledger.load()).passages, []);
  assert.deepEqual(await ledger.events(), []);
  assert.deepEqual(await fs.readdir(path.join(kb, 'passages')), []);

  const { record: source } = await ledger.addSource({ kind: 'web', title: 'Existing source' });
  const { record: passage } = await ledger.addPassage({ ...input, sourceId: source.id });
  assert.equal(passage.sourceId, source.id);
  assert.equal((await ledger.load()).passages.length, 1);
});

test('ledger v3: addClaim rejects any dangling evidence passage reference', async (t) => {
  const { ledger } = await tempKb(t);
  const { record: source } = await ledger.addSource({ kind: 'paper', title: 'Paper' });
  const { record: passage } = await ledger.addPassage({
    sourceId: source.id, locator: { kind: 'page', page: 2 }, content: 'Real evidence.',
  });
  const before = (await ledger.events()).length;

  await assert.rejects(
    ledger.addClaim({
      text: 'Mixed real and fake refs.',
      evidence: [
        { passageId: passage.id, relation: 'supports' },
        { passageId: missingPassage, relation: 'refutes' },
      ],
    }),
    (error) => error?.code === ERROR_CODES.DANGLING_REF
      && error.details?.passageIds?.includes(missingPassage),
  );
  assert.deepEqual((await ledger.load()).claims, []);
  assert.equal((await ledger.events()).length, before, 'failed claim must not append an event');

  const { record: claim } = await ledger.addClaim({
    text: 'Only real refs.', evidence: [{ passageId: passage.id, relation: 'supports' }],
  });
  assert.equal(claim.evidence.length, 1);
  assert.equal((await ledger.load()).claims.length, 1);
});

test('ledger v3: verified signing refuses a legacy claim with dangling evidence', async (t) => {
  const { kb, ledger } = await tempKb(t);
  const { record: source } = await ledger.addSource({ kind: 'paper', title: 'Paper' });
  const { record: passage } = await ledger.addPassage({
    sourceId: source.id, locator: { kind: 'page', page: 1 }, content: 'Evidence.',
  });
  const { record: claim } = await ledger.addClaim({
    text: 'Claim with legacy dangling edge', evidence: [{ passageId: passage.id, relation: 'supports' }],
  });

  // Simulate a record written before write-time integrity checks existed.
  const claimPath = path.join(kb, 'claims', `${claim.id}.json`);
  const legacy = JSON.parse(await fs.readFile(claimPath, 'utf8'));
  legacy.evidence.push({ passageId: missingPassage, relation: 'supports' });
  await fs.writeFile(claimPath, `${JSON.stringify(legacy, null, 2)}\n`, 'utf8');
  const eventsBefore = (await ledger.events()).length;

  await assert.rejects(
    signClaim(kb, claim.id, 'human', { decision: 'verified' }),
    (error) => error?.code === ERROR_CODES.DANGLING_REF
      && error.details?.passageIds?.includes(missingPassage),
  );
  const afterReject = await ledger.getClaim(claim.id);
  assert.equal(afterReject.status, 'proposed');
  assert.equal(afterReject.authority, 'model');
  assert.equal(afterReject.signedAt, null);
  assert.equal((await ledger.events()).length, eventsBefore, 'refused signature must not append an event');

  const disputed = await signClaim(kb, claim.id, 'human', { decision: 'disputed', note: 'Rejected.' });
  assert.equal(disputed.status, 'disputed');
  assert.equal(disputed.authority, 'human');
});

test('ledger v3: upsertPassage dedupes on source + content + all locator fields', async (t) => {
  const { ledger } = await tempKb(t);
  const { record: source } = await ledger.addSource({ kind: 'web', title: 'Source A' });
  const { record: other } = await ledger.addSource({ kind: 'web', title: 'Source B' });
  const content = 'A sentence that appears at more than one location.';
  const add = (locator, sourceId = source.id) => upsertPassage(ledger, { sourceId, locator, content });

  const first = await add({ kind: 'page', page: 2 });
  const repeat = await add({ kind: 'page', page: 2 });
  assert.equal(first.created, true);
  assert.equal(repeat.created, false);
  assert.equal(repeat.passage.id, first.passage.id);

  const otherPage = await add({ kind: 'page', page: 3 });
  const pageRange = await add({ kind: 'page', page: 2, endPage: 3 });
  const explicitEndPage = await add({ kind: 'page', page: 2, endPage: 2 });
  const charRange = await add({ kind: 'charRange', start: 0, end: 4 });
  const charRepeat = await add({ kind: 'charRange', start: 0, end: 4 });
  const otherChars = await add({ kind: 'charRange', start: 1, end: 5 });
  const timestamp = await add({ kind: 'timestamp', tStart: 1, tEnd: 2 });
  const timestampRepeat = await add({ kind: 'timestamp', tStart: 1, tEnd: 2 });
  const otherTimestamp = await add({ kind: 'timestamp', tStart: 1, tEnd: 3 });
  const otherSource = await add({ kind: 'page', page: 2 }, other.id);

  for (const created of [otherPage, pageRange, explicitEndPage, charRange, otherChars, timestamp, otherTimestamp, otherSource]) {
    assert.equal(created.created, true);
    assert.notEqual(created.passage.id, first.passage.id);
  }
  assert.equal(charRepeat.created, false);
  assert.equal(charRepeat.passage.id, charRange.passage.id);
  assert.equal(timestampRepeat.created, false);
  assert.equal(timestampRepeat.passage.id, timestamp.passage.id);
  const all = await ledger.listPassages();
  assert.equal(all.length, 9);
  assert.equal(new Set(all.map((p) => p.id)).size, 9);
});

test('ledger v3: rd_source_add exposes provenance and forwards it to the record', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-host-ledger-v3-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const kbDir = path.join(root, 'kb');
  const registered = new Map();
  const ctx = {
    tools: {
      register(definition) {
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
    },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get() { return undefined; },
    logger: { warn() {} },
  };
  apply(ctx, { kbDir, registerSkills: false });
  const tool = registered.get('rd_source_add');
  const provenanceSchema = tool.parameters.properties.provenance;
  assert.equal(provenanceSchema?.type, 'object');
  assert.deepEqual(provenanceSchema.properties.how.enum, [...PROVENANCE_HOW]);
  for (const key of ['queryId', 'zoteroItemKey', 'zoteroAnnotationKey']) {
    assert.equal(provenanceSchema.properties[key]?.type, 'string');
  }

  const value = await tool.execute({
    kind: 'paper',
    title: 'Zotero-imported paper',
    provenance: {
      how: 'zotero',
      queryId: 'search-42',
      zoteroItemKey: 'ITEMKEY1',
      zoteroAnnotationKey: 'ANNKEY2',
    },
  }, { agent: undefined });
  const ledger = await openLedger(kbDir);
  const source = await ledger.getSource(value.sourceId);
  assert.equal(source.provenance.how, 'zotero');
  assert.equal(source.provenance.queryId, 'search-42');
  assert.equal(source.provenance.zoteroItemKey, 'ITEMKEY1');
  assert.equal(source.provenance.zoteroAnnotationKey, 'ANNKEY2');
  assert.ok(Number.isFinite(Date.parse(source.provenance.at)));

  const manual = await tool.execute({ kind: 'web', title: 'No provenance given' }, { agent: undefined });
  assert.equal((await ledger.getSource(manual.sourceId)).provenance.how, 'manual');
});
