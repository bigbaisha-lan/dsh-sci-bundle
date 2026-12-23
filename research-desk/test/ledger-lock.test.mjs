// Ledger write lock: concurrent adds serialize; stale locks are reclaimed;
// a live lock held by another writer fails with ledger-locked after the wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openLedger } from '../src/core/ledger.js';
import { ERROR_CODES } from '../src/contracts/index.js';

async function tempKb(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-lock-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const kb = path.join(root, 'kb');
  const ledger = await openLedger(kb);
  return { kb, ledger };
}

test('ledger lock serializes concurrent adds and leaves no lock file', async (t) => {
  const { kb, ledger } = await tempKb(t);
  const second = await openLedger(kb);
  await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? ledger : second).addSource({ kind: 'web', title: `T${i}` })));
  const check = await openLedger(kb);
  const all = await check.load();
  assert.equal(all.sources.length, 12);
  assert.equal(new Set(all.sources.map((s) => s.id)).size, 12);
  const events = await check.events();
  assert.equal(events.filter((e) => e.event === 'add' && e.entity === 'source').length, 12);
  await assert.rejects(fs.access(path.join(kb, '.write.lock')));
});

test('ledger lock reclaims a stale lock file', async (t) => {
  const { kb, ledger } = await tempKb(t);
  const lockPath = path.join(kb, '.write.lock');
  await fs.writeFile(lockPath, 'stale lock\n', 'utf8');
  const old = new Date(Date.now() - 60_000);
  await fs.utimes(lockPath, old, old);
  const result = await ledger.addSource({ kind: 'web', title: 'after stale' });
  assert.match(result.record.id, /^src_/);
  await assert.rejects(fs.access(lockPath));
});

test('ledger lock reports ledger-locked while another writer holds an active lock', async (t) => {
  const { kb, ledger } = await tempKb(t);
  const lockPath = path.join(kb, '.write.lock');
  await fs.writeFile(lockPath, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token: 'other-writer' }), 'utf8');
  const started = Date.now();
  try {
    await assert.rejects(
      ledger.addSource({ kind: 'web', title: 'blocked' }),
      (error) => error?.code === ERROR_CODES.LEDGER_LOCKED,
    );
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 2800, `should wait ~3s before failing (waited ${elapsed}ms)`);
    assert.ok(elapsed < 8000, `should not wait forever (waited ${elapsed}ms)`);
    const all = await ledger.load();
    assert.equal(all.sources.length, 0);
    assert.equal(await fs.readFile(lockPath, 'utf8').then((s) => s.includes('other-writer')), true, 'active lock belongs to the other writer and must remain');
  } finally {
    await fs.rm(lockPath, { force: true });
  }
});

test('ledger lock reclaims a dead-owner lock immediately', async (t) => {
  const { kb, ledger } = await tempKb(t);
  const lockPath = path.join(kb, '.write.lock');
  await fs.writeFile(lockPath, JSON.stringify({ pid: 999999, at: new Date().toISOString(), token: 'dead' }), 'utf8');
  const r = await ledger.addSource({ kind: 'web', title: 'after dead owner' });
  assert.match(r.record.id, /^src_/);
  await assert.rejects(fs.access(lockPath));
});
