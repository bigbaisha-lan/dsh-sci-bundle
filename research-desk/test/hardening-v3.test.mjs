// v3.1 hardening regressions: argument validation, traversal guards, SSRF
// policy, credential API, ASR workdir env, artifact retention, integrity.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../src/host/index.js';
import { appendSearchLog } from '../src/flows/search-flow.js';
import { resolveKey } from '../src/host/search-tools.js';
import { resolveAsrRuntimeCfg } from '../src/core/asr-env.js';
import { pruneExpiredArtifacts } from '../src/core/hygiene.js';
import { openLedger, buildStatus, signClaim, upsertPassage } from '../src/core/ledger.js';

async function setup(t, cfg = {}) {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-v31-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const tools = new Map();
  const commands = new Map();
  const ctx = {
    tools: { register(d) { tools.set(d.name, d); return () => tools.delete(d.name); } },
    commands: { register(c) { commands.set(c.name, c); return () => commands.delete(c.name); } },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get(name) {
      if (name === 'workingDirectory') return { defaultDirectory: workdir };
      if (name === 'commands') return { register(c) { commands.set(c.name, c); return () => commands.delete(c.name); } };
      if (name === 'skills') return { register() { return () => {}; } };
      return undefined;
    },
    logger: { warn() {} },
  };
  apply(ctx, { registerSkills: false, asr: 'off', proxy: '', ...cfg });
  const call = (name, args = {}) => tools.get(name).execute(args, { agent: undefined });
  return { workdir, tools, commands, call };
}

test('tool wrapper rejects unknown fields, wrong types and invalid enums', async (t) => {
  const { call } = await setup(t);
  await assert.rejects(() => call('rd_search', { op: 'search', query: 'x', id: '../../evil' }), (e) => e.code === 'invalid-arguments');
  await assert.rejects(() => call('rd_snowball', { seed: 'W1', direction: 'sideways' }), (e) => e.code === 'invalid-arguments');
  await assert.rejects(() => call('rd_retrieve', { mode: 'url', url: 'https://example.org/', platform: 'not-a-platform' }), (e) => e.code === 'invalid-arguments');
  await assert.rejects(() => call('rd_search', { op: 'search', query: 42 }), (e) => e.code === 'invalid-arguments');
});

test('traversal-shaped record IDs and review slugs are rejected; /sign never defaults an unknown decision', async (t) => {
  const { workdir, commands } = await setup(t);
  await assert.rejects(() => appendSearchLog(workdir, '../../escape', [{ id: 1 }]), (e) => e.code === 'bad-slug');
  await assert.rejects(() => fs.access(path.join(workdir, '..', 'escape')), 'nothing may be written outside .desk');
  const sign = commands.get('sign');
  assert.ok(sign, '/sign command registered');
  const badDecision = await sign.handler({ agent: undefined, rawInput: 'clm_1 不认可' });
  assert.equal(badDecision.kind, 'error');
  const badId = await sign.handler({ agent: undefined, rawInput: '..\\..\\package verified' });
  assert.equal(badId.kind, 'error');
  const ledger = await openLedger(path.join(workdir, 'kb'));
  await assert.rejects(() => signClaim(path.join(workdir, 'kb'), '..\\..\\package', 'human', {}), (e) => e.code === 'contract-violation');
  await assert.rejects(async () => ledger.addSource({ kind: 'web', title: 'x', id: 'src_../../evil' }), (e) => e.code === 'contract-violation');
});

test('SSRF policy blocks private/loopback targets on fulltext and generic retrieval', async (t) => {
  const { call } = await setup(t);
  const ft = await call('rd_search', { op: 'fulltext', url: 'http://127.0.0.1:9/paper' });
  assert.ok(ft.failures.some((f) => /private-address-blocked/.test(String(f.reason ?? ''))), JSON.stringify(ft.failures));
  const web = await call('rd_retrieve', { mode: 'url', url: 'http://127.0.0.1:9860/internal', platform: 'web' });
  assert.equal(web.status, 'blocked');
  assert.match(JSON.stringify(web), /url-policy-blocked|private-address-blocked/);
});

test('host credentials resolve uses string references (current DSH contract)', async () => {
  const ctx = { get: (name) => (name === 'credentials' ? { resolve: async (ref) => (ref === 'GITHUB_TOKEN' ? { value: 'test-token', source: 'host' } : undefined) } : undefined) };
  const hit = await resolveKey(ctx, 'GITHUB_TOKEN', os.tmpdir());
  assert.equal(hit?.value, 'test-token');
  assert.equal(hit?.source, 'host-credentials');
  const miss = await resolveKey(ctx, 'NO_SUCH_KEY', os.tmpdir());
  assert.equal(miss, null);
});

test('ASR runtime config reads session workdir _keys.local.env even when cwd differs', async (t) => {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-asr-env-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  await fs.writeFile(path.join(workdir, '_keys.local.env'), 'RD_ASR_PYTHON=C:\\fake\\python.exe\nRD_ASR_MODEL=C:\\fake\\model\n', 'utf8');
  const cfg = resolveAsrRuntimeCfg({ asrPythonPath: '', asrModelPath: '' }, workdir);
  assert.equal(cfg.asrPythonPath, 'C:\\fake\\python.exe');
  assert.equal(cfg.asrModelPath, 'C:\\fake\\model');
});

test('artifact retention prunes only old media/frames and keeps audit logs', async (t) => {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-hygiene-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const oldMedia = path.join(workdir, '.desk', 'retrieval', 'media', 'youtube', 'old.m4a');
  const newMedia = path.join(workdir, '.desk', 'retrieval', 'media', 'youtube', 'new.m4a');
  const oldLog = path.join(workdir, '.desk', 'search_log.json');
  await fs.mkdir(path.dirname(oldMedia), { recursive: true });
  await fs.writeFile(oldMedia, 'old');
  await fs.writeFile(newMedia, 'new');
  await fs.writeFile(oldLog, '[]');
  const old = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  await fs.utimes(oldMedia, old, old);
  await fs.utimes(oldLog, old, old);
  const stats = await pruneExpiredArtifacts(workdir, { artifactRetentionDays: 7 });
  assert.equal(stats.filesRemoved, 1);
  await assert.rejects(() => fs.access(oldMedia));
  await fs.access(newMedia);
  await fs.access(oldLog);
});

test('passage SHA-256 and signed evidence digest detect tampering and stale signatures', async (t) => {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-integrity-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const kb = path.join(workdir, 'kb');
  const ledger = await openLedger(kb);
  const { record: source } = await ledger.addSource({ kind: 'web', title: 'Source', meta: { url: 'https://example.org/a' } });
  const { passage } = await upsertPassage(ledger, { sourceId: source.id, locator: { kind: 'charRange', start: 0, end: 12 }, content: 'original quote' });
  assert.match(passage.contentSha256, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(passage.captureMethod, 'model-supplied');
  const { record: claim } = await ledger.addClaim({ text: 'A falsifiable claim.', evidence: [{ passageId: passage.id, relation: 'supports' }] });
  const signed = await ledger.signClaim(claim.id, 'human', { decision: 'verified' });
  assert.match(signed.signedEvidenceDigest, /^sha256:[0-9a-f]{64}$/u);
  let status = buildStatus(await ledger.load());
  assert.equal(status.integrity?.passages?.intact, 1);
  assert.equal(status.integrity?.signedClaims?.ok, 1);
  assert.match(status.readiness, /可以开写/u);
  const file = path.join(kb, 'passages', `${passage.id}.json`);
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  stored.content = 'tampered quote';
  await fs.writeFile(file, JSON.stringify(stored), 'utf8');
  status = buildStatus(await ledger.load());
  assert.equal(status.integrity?.passages?.modified, 1);
  assert.equal(status.integrity?.signedClaims?.stale, 1);
  assert.ok(status.problems.some((p) => p.code === 'evidence-integrity-failed'));
  assert.ok(status.problems.some((p) => p.code === 'signed-evidence-changed'));
  assert.doesNotMatch(status.readiness, /^可以开写/u);
});

test('rd_capability reports real ledger state and dedicated work-browser config', async (t) => {
  const { workdir, call } = await setup(t);
  const before = await call('rd_capability');
  assert.equal(before.ledger.status, 'not-initialized');
  assert.equal(before.capabilities.workBrowser.status, 'configured');
  assert.equal(before.capabilities.cdp.status, 'unsupported');
  // Read-only status must not create the ledger as a side effect.
  await call('rd_status');
  const stillEmpty = await call('rd_capability');
  assert.equal(stillEmpty.ledger.status, 'not-initialized');
  assert.equal(await fs.access(path.join(workdir, 'kb')).then(() => true, () => false), false);
  await call('rd_source_add', { kind: 'web', title: 'Initialize ledger' });
  const after = await call('rd_capability');
  assert.equal(after.ledger.status, 'ok');
  assert.equal(await fs.access(path.join(workdir, 'kb', 'ledger.json')).then(() => true, () => false), true);
});
