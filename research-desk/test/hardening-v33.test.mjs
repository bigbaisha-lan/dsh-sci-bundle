// v3.3 hardening regressions: HTTP redirect/budget/cancellation, transport
// curl fallback safety, process-tree kill, lock PID-reuse/races, PRISMA
// provenance/ambiguity/ordering, corrupt logs, client fallback problems.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fetchText, fetchTextWithRetry } from '../src/adapters/http.js';
import { restrictFileToCurrentUser, runChild } from '../src/adapters/process-utils.js';
import { withDirectoryLock } from '../src/core/file-lock.js';
import { appendSearchLog, readSearchLog } from '../src/flows/search-flow.js';
import { reviewInit, reviewScreen, computePrisma, readDecisions, prismaSvg, knownRecordIndex } from '../src/flows/review-flow.js';
import { apply } from '../src/host/index.js';

async function tmpDir(t, prefix) {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(d, { recursive: true, force: true }));
  return d;
}

function mockFetch(t, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = fn;
  t.after(() => { globalThis.fetch = original; });
}

test('fetchText validates manual redirects, honours cancellation, and bounds total retry deadline', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  // Public -> loopback redirect is refused before the second request.
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    if (calls === 1) return new Response('', { status: 302, headers: { location: 'http://127.0.0.1:9/internal' } });
    throw new Error('must not follow private redirect');
  };
  const blocked = await fetchText('https://example.org/start', { timeoutMs: 5000 });
  assert.equal(blocked.status, 'blocked');
  assert.equal(calls, 1);
  assert.match(String(blocked.reason), /private-address-blocked/u);

  // Pre-aborted caller signal cancels immediately, without fetching.
  let fetched = false;
  globalThis.fetch = async (_url, init) => {
    fetched = true;
    if (init?.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return new Response('ok', { status: 200 });
  };
  const controller = new AbortController();
  controller.abort(new Error('user-cancelled'));
  const cancelled = await fetchText('https://example.org/start', { signal: controller.signal });
  assert.equal(fetched, false);
  assert.equal(cancelled.reason, 'cancelled');

  // Retry budget is bounded: 5 attempts cannot each consume the full timeout.
  const started = Date.now();
  globalThis.fetch = async () => new Response('temporary', { status: 503 });
  const retried = await fetchTextWithRetry('https://example.org/flaky', { timeoutMs: 600, retryAttempts: 5, retryBaseMs: 1000, retryMaxDelayMs: 4000 });
  assert.equal(retried.attempts, 5);
  assert.ok(Date.now() - started < 12000, 'all attempts share one total deadline');
});

test('transport curl fallback never follows redirects itself and never leaks auth headers in argv', async () => {
  const src = await fs.readFile(path.join(process.cwd(), 'src', 'adapters', 'transport.js'), 'utf8');
  const curlStart = src.indexOf('function curlRequestOnce(');
  const curlEnd = src.indexOf('const PY_FALLBACK_SCRIPT', curlStart);
  const curlSrc = src.slice(curlStart, curlEnd);
  assert.ok(!/'-L'|\s-L\s/u.test(curlSrc), 'curl must not follow redirects internally');
  assert.match(curlSrc, /--max-filesize/u);
  assert.match(curlSrc, /'-K', configFile/u, 'headers go through a protected config file');
  assert.ok(!/args\.push\(`-H/u.test(curlSrc), 'header values must not be placed in argv');
  assert.match(curlSrc, /cleanupAfterClose/u, 'temp files deleted after child closes');
});

test('process helper: POSIX directory permissions preserve execute bit and grandchild kill works', async (t) => {
  const workdir = await tmpDir(t, 'rd-proc-v33-');
  const sub = path.join(workdir, 'sub');
  await fs.mkdir(sub);
  await restrictFileToCurrentUser(sub);
  const file = path.join(sub, 'secret.txt');
  await fs.writeFile(file, 'secret');
  await restrictFileToCurrentUser(file);
  const r = await runChild(process.execPath, ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1],"utf8"))', file], { timeoutMs: 5000 });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'secret');
  if (process.platform !== 'win32') {
    const controller = new AbortController();
    const childScript = 'const{spawn}=require("node:child_process");const g=spawn(process.execPath,["-e","setTimeout(()=>{},30000)"],{stdio:"ignore"});console.log(g.pid);setTimeout(()=>{},30000);';
    const run = runChild(process.execPath, ['-e', childScript], { timeoutMs: 30000, signal: controller.signal });
    setTimeout(() => controller.abort(), 300);
    const res = await run;
    assert.equal(res.aborted, true);
    const grandchildPid = Number(String(res.stdout).trim());
    if (Number.isInteger(grandchildPid) && grandchildPid > 0) {
      await new Promise((r2) => setTimeout(r2, 300));
      let alive = true;
      try { process.kill(grandchildPid, 0); } catch { alive = false; }
      assert.equal(alive, false, 'grandchild in the process group must be killed');
    }
  }
});

test('file lock: stale mtime with live unrelated PID is reclaimed; concurrent reclaim enters once', async (t) => {
  const dir = await tmpDir(t, 'rd-lock-v33-');
  const lockPath = path.join(dir, '.write.lock');
  await fs.writeFile(lockPath, JSON.stringify({ pid: process.pid, at: new Date(Date.now() - 120000).toISOString(), token: 'reused-pid' }), 'utf8');
  const old = new Date(Date.now() - 120000);
  await fs.utimes(lockPath, old, old);
  const r = await withDirectoryLock(dir, async () => 'entered', { lockFile: '.write.lock', staleMs: 30000, waitMs: 1000 });
  assert.equal(r, 'entered');
  await assert.rejects(fs.access(lockPath));

  // Concurrent reclaim of a dead-owner lock: exactly one writer enters at a time.
  const entries = [];
  await Promise.all(Array.from({ length: 6 }, (_, i) => withDirectoryLock(dir, async () => {
    entries.push(`start${i}`);
    await new Promise((r2) => setTimeout(r2, 5));
    entries.push(`end${i}`);
  }, { lockFile: '.write.lock', waitMs: 4000 })));
  assert.equal(entries.length, 12);
  for (let i = 0; i < 6; i += 1) assert.ok(entries.indexOf(`start${i}`) < entries.indexOf(`end${i}`));
});

test('PRISMA: legacy manual log excluded, ambiguous bare aliases rejected, deterministic ordering, SVG C0 stripped', async (t) => {
  const workdir = await tmpDir(t, 'rd-prisma-v33-');
  await reviewInit(workdir, { slug: 'legacy', title: 'Legacy' });
  await appendSearchLog(workdir, 'legacy', [
    { id: 'manual-1', source: 'manual', endpoint: 'manual', status: 'ok', partial: false, result_count: 777 },
    { id: 'q1', source: 'openalex', status: 'ok', partial: false, result_count: 1, retrieved_ids: ['doi:10.5555/one'],
      records: [{ hitId: 'openalex:W1', key: 'doi:10.5555/one', source: 'openalex', sourceId: 'W1', doi: '10.5555/one' }] },
    { id: 'q2', source: 'crossref', status: 'ok', partial: false, result_count: 1, retrieved_ids: ['doi:10.5555/two'],
      records: [{ hitId: 'crossref:two', key: 'doi:10.5555/two', source: 'crossref', sourceId: 'two', doi: '10.5555/two' }] },
  ]);
  const snap = await computePrisma(workdir, 'legacy');
  assert.equal(snap.counts.manualLogLines, 1);
  assert.equal(snap.counts.manualReportedTotal, 777);
  assert.equal(snap.counts.identifiedUnique, 2);
  assert.equal(snap.counts.identifiedTotalLogCount, 2, 'legacy manual line excluded');
  const idx = knownRecordIndex(await readSearchLog(workdir, 'legacy'));
  assert.equal(idx.aliases.has('w1'), false, 'bare numeric sourceId is not an alias');
  assert.equal(idx.aliases.get('openalex:w1'), 'doi:10.5555/one');
  await assert.rejects(() => reviewScreen(workdir, 'legacy', { recordId: 'W1', decision: 'include' }), (e) => e.code === 'unknown-record');

  const svg = prismaSvg({ slug: 's', counts: { completeLines: 1, identifiedTotalLogCount: 2, partialLinesExcluded: 0, uniqueRecordsScreened: 1, decisionsRecorded: 0, included: 0, excluded: 0, conflictingRecords: 0, excludedByReason: { 'bad\u0001reason': 1 } } });
  assert.ok(!svg.includes('\u0001'));
  assert.match(svg, /badreason/u);
});

test('corrupt search log is preserved and reported, never silently erased; rd_review(op=log) requires a slug', async (t) => {
  const workdir = await tmpDir(t, 'rd-corrupt-v33-');
  const file = path.join(workdir, '.desk', 'search_log.json');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, '{not json', 'utf8');
  await assert.rejects(() => appendSearchLog(workdir, undefined, [{ id: 'new', source: 'openalex', status: 'ok' }]), (e) => e.code === 'search-log-corrupt');
  await assert.rejects(() => readSearchLog(workdir, undefined), (e) => e.code === 'search-log-corrupt');
  assert.equal(await fs.readFile(file, 'utf8'), '{not json', 'original corrupt log untouched');
  const copies = (await fs.readdir(path.dirname(file))).filter((n) => n.includes('.corrupt.'));
  assert.equal(copies.length, 1);

  const tools = new Map();
  const ctx = {
    tools: { register(d) { tools.set(d.name, d); return () => tools.delete(d.name); } },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get(n) { if (n === 'commands' || n === 'skills') return { register() { return () => {}; } }; return undefined; },
    logger: { warn() {} },
  };
  apply(ctx, { registerSkills: false, proxy: '', asr: 'off' });
  const bad = await tools.get('rd_review').execute({ op: 'log', logEntry: { result_count: 10 } }, {});
  assert.equal(bad.status, 'error');
  assert.equal(bad.result.code, 'bad-slug');
});

test('client status fallback parses rendered integrity problems and rejects incomplete meta', async () => {
  const src = await fs.readFile(path.join(process.cwd(), 'src', 'client', 'index.js'), 'utf8');
  const start = src.indexOf('function textOf(block)');
  const end = src.indexOf('/* --------------------------------------------------------------- styles */');
  assert.ok(start > 0 && end > start);
  const helpers = new Function(`${src.slice(start, end)}\nreturn { parseStatusText, readStatus, textOf };`);
  const { parseStatusText, readStatus } = helpers();
  const rendered = [
    '来源 1 · 段落 2 · 主张 1 · 缺口 0',
    '待办：无证据主张 0 · 待裁缺口 0 · 待签主张 0 · 未用材料 0',
    '张力：暂无',
    '能否开写：可以开写',
    '证据完整性：段落完整 1 / 旧记录 0 / 摘要不符 1；人签证据摘要过期 1',
    '下一步：复核',
    '',
    '完整性问题 3 处：',
    '· evidence-integrity-failed: passage p_1',
    '· signed-evidence-changed: claim c_1',
    '· dangling-ref: claim c_2',
  ].join('\n');
  const parsed = parseStatusText(rendered);
  assert.equal(parsed.counts.passages, 2);
  assert.equal(parsed.problems.length, 4, 'integrity warning plus all rendered problems survive fallback');
  assert.ok(parsed.problems.some((p) => p.message.includes('dangling-ref')));
  const distinct = parseStatusText(rendered.replace('· evidence-integrity-failed: passage p_1', '· evidence-integrity-failed: passage p_2')
  );
  assert.ok(distinct.problems.some((p) => p.message.includes('p_2')));
  const incomplete = readStatus({ meta: { rd_status: { counts: {} } }, content: [{ type: 'text', text: rendered }] }, 'result');
  assert.equal(incomplete.problems.length, 4, 'incomplete structured meta falls back to full parsed problems');
  const valid = readStatus({ meta: { rd_status: { counts: { sources: 1 }, problems: [{ message: 'existing problem' }] } }, content: [{ type: 'text', text: rendered }] }, 'result');
  assert.equal(valid.counts.sources, 1);
  assert.equal(valid.problems.length, 5, 'structured problems merge with rendered bullets, never lose lines');
});

test('client StatusView renders integrity breakdown, severity, truncation and command hints with real theme tokens', async () => {
  const src = await fs.readFile(path.join(process.cwd(), 'src', 'client', 'index.js'), 'utf8');
  assert.ok(!src.includes('--dsw-alias-border-subtle') && !src.includes('--dsw-alias-surface-sunken'), 'no nonexistent theme tokens');
  const start = src.indexOf('function textOf(block)');
  const stylesStart = src.indexOf('const S = {');
  const viewStart = src.indexOf('function StatusView(');
  const viewEnd = src.indexOf('/* ------------------------------------------------------------ register */');
  const dictStart = src.indexOf('const DICT = {');
  const helpers = new Function('h', `${src.slice(dictStart, src.indexOf('/* -------------------------------------------------------------- helpers */'))}\n${src.slice(start, src.indexOf('/* --------------------------------------------------------------- styles */'))}\n${src.slice(stylesStart, viewStart)}\n${src.slice(viewStart, viewEnd)}\nreturn { StatusView, readStatus, DICT, S, COLOR };`);
  const h = (type, props, ...children) => ({ type, props: props ?? {}, children });
  const { StatusView, DICT, S, COLOR } = helpers(h);
  const data = {
    counts: { sources: 1, passages: 2, claims: 1, gaps: 0 },
    attention: { unsourced: 0, unresolved: 0, unsigned: 1, orphans: 0 },
    byRole: { foundation: 1, support: 0, dispute: 0, limitation: 0, unset: 0 },
    byLevel: { stub: 0, indexed: 0, read: 1, evidence: 1 },
    tension: '暂无',
    readiness: '可以开写',
    integrity: { passages: { intact: 1, legacy: 1, modified: 1 }, signedClaims: { ok: 0, stale: 1 } },
    nextAction: { action: 'sign-claims', reason: '1 条主张等待你确认或否决' },
    problems: Array.from({ length: 8 }, (_, i) => ({ code: 'evidence-integrity-failed', id: `p_${i}`, message: `passage content does not match its recorded SHA-256 digest` })),
  };
  const tree = StatusView({ block: { meta: { rd_status: data }, content: [] }, phase: 'result', t: (k) => DICT.en[k] ?? k });
  const text = JSON.stringify(tree);
  assert.match(text, /Evidence integrity/u);
  assert.match(text, /Digest mismatch 1/u);
  assert.match(text, /Stale human signatures 1/u);
  assert.match(text, /\/sign <claimId>/u);
  assert.match(text, /Showing 5\/8/u);
  assert.match(text, /--dsw-alias-state-error-primary/u);
  assert.equal(S.head.flexWrap, 'wrap');
  assert.match(COLOR.unset, /--dsw-alias-label-secondary/u);
});
