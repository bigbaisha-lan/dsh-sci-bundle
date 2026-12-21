// Contracts and ledger invariants.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  SCHEMA_VERSION, makeSource, makePassage, makeClaim, makeGap, makeEvent,
  validateLedger, ledgerHealth, migrate, hashContent, ContractError, ERROR_CODES,
} from '../src/contracts/index.js';
import { openLedger, upsertPassage, signClaim, ruleGap, buildStatus } from '../src/core/ledger.js';

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'rd-test-'));

test('SCHEMA_VERSION stays 1 and additions are optional', () => {
  assert.equal(SCHEMA_VERSION, 1);
  const s = makeSource({ kind: 'paper', title: 't' });
  assert.deepEqual(s.classification, { byTheme: null, byTheory: null, byConclusion: null, byMethod: null });
  assert.equal('capturedAt' in s.meta, false, 'capturedAt must not be auto-written');
  assert.equal(s.schemaVersion, 1);
});

test('video requires identifiers.platform; missing identifiers object still rejected', () => {
  assert.throws(() => makeSource({ kind: 'video', title: 'v' }), (e) => e instanceof ContractError && e.code === ERROR_CODES.MISSING_FIELD);
  assert.throws(() => makeSource({ kind: 'video', title: 'v', identifiers: {} }), ERROR_CODES.MISSING_FIELD);
  const ok = makeSource({ kind: 'video', title: 'v', identifiers: { platform: 'youtube' } });
  assert.equal(ok.identifiers.platform, 'youtube');
});

test('locator must be self-consistent', () => {
  assert.throws(() => makePassage({ sourceId: 'src_1', locator: { kind: 'page' }, content: 'x' }), ERROR_CODES.BAD_LOCATOR);
  assert.throws(() => makePassage({ sourceId: 'src_1', locator: { kind: 'timestamp' }, content: 'x' }), ERROR_CODES.BAD_LOCATOR);
  assert.throws(() => makePassage({ sourceId: 'src_1', locator: { kind: 'charRange', start: 5, end: 2 }, content: 'x' }), ERROR_CODES.BAD_LOCATOR);
  const p = makePassage({ sourceId: 'src_1', locator: { kind: 'charRange', start: 0, end: 4 }, content: 'abcd' });
  assert.equal(p.contentHash, hashContent('abcd'));
});

test('three-leg gap is mandatory', () => {
  assert.throws(() => makeGap({ type: 'empirical', consensus: 'a', insufficiency: 'b' }), ERROR_CODES.MISSING_FIELD);
  const g = makeGap({ type: 'empirical', consensus: 'a', insufficiency: 'b', value: 'c' });
  assert.equal(g.ruling, 'pending');
  assert.equal(g.createdBy, 'model');
});

test('a model cannot produce a verified claim', () => {
  assert.throws(() => makeClaim({ text: 'x', status: 'verified', authority: 'model' }), ERROR_CODES.AUTHORITY_DENIED);
  assert.throws(() => makeClaim({ text: 'x', status: 'verified', authority: 'human', evidence: [] }), ERROR_CODES.NO_EVIDENCE);
  const ok = makeClaim({ text: 'x', status: 'verified', authority: 'human', evidence: [{ passageId: 'psg_1', relation: 'supports' }] });
  assert.equal(ok.status, 'verified');
});

test('unknown fields are preserved; higher schema version is refused', () => {
  const s = makeSource({ kind: 'web', title: 'w', futureField: { nested: true } });
  assert.deepEqual(s.futureField, { nested: true });
  assert.throws(() => migrate({ schemaVersion: 2 }), (e) => e.code === ERROR_CODES.SCHEMA_VERSION_UNSUPPORTED);
});

test('ledger: write, upsert idempotent, validate, events, human-only sign/rule', async (t) => {
  const dir = path.join(await tmp(), 'kb');
  t.after(() => fs.rm(path.dirname(dir), { recursive: true, force: true }));
  const ledger = await openLedger(dir);
  const { record: src } = await ledger.addSource({ kind: 'paper', title: 'Paper' });
  const first = await upsertPassage(ledger, { sourceId: src.id, locator: { kind: 'page', page: 2 }, content: 'same quote' });
  const second = await upsertPassage(ledger, { sourceId: src.id, locator: { kind: 'page', page: 2 }, content: 'same quote' });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.passage.id, first.passage.id);
  const { record: claim } = await ledger.addClaim({ text: 'a claim', evidence: [{ passageId: first.passage.id, relation: 'limits' }] });
  assert.equal(claim.authority, 'model');
  assert.equal(claim.status, 'proposed');
  const { record: gap } = await ledger.addGap({ type: 'theoretical', consensus: 'c', insufficiency: 'i', value: 'v' });
  assert.equal(gap.ruling, 'pending');

  const health = ledgerHealth(await ledger.load());
  assert.deepEqual(health.counts, { sources: 1, passages: 1, claims: 1, gaps: 1 });
  assert.deepEqual(health.attention, { orphans: 0, unsourced: 0, unsigned: 1, unresolved: 1 });

  await assert.rejects(() => signClaim(dir, claim.id, 'model'), (e) => e.code === ERROR_CODES.AUTHORITY_DENIED);
  await assert.rejects(() => ruleGap(dir, gap.id, 'accepted', 'model'), (e) => e.code === ERROR_CODES.AUTHORITY_DENIED);
  const signed = await signClaim(dir, claim.id, 'human', { decision: 'verified', note: 'ok' });
  assert.equal(signed.status, 'verified');
  assert.equal(signed.authority, 'human');
  const ruled = await ruleGap(dir, gap.id, 'accepted', 'human', { note: 'yes' });
  assert.equal(ruled.ruling, 'accepted');
  assert.equal(ruled.authority, 'human');

  const all = await ledger.load();
  assert.equal(validateLedger(all).ok, true);
  const events = await ledger.events();
  assert.ok(events.length >= 5);
  assert.ok(events.some((e) => e.event === 'sign' && e.by === 'human'));
  assert.ok(events.some((e) => e.event === 'rule' && e.by === 'human'));
  const st = buildStatus(all);
  assert.equal(st.readiness.includes('经人签确认'), true);
});

test('event vocabulary: no import event; via marks imports', () => {
  assert.throws(() => makeEvent({ event: 'import', by: 'model' }));
  const e = makeEvent({ event: 'add', entity: 'source', id: 'src_1', by: 'model', via: 'import' });
  assert.equal(e.via, 'import');
});
