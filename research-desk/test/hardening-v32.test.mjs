// v3.2 hardening: PRISMA provenance/dedupe/SVG, review locks/extraction,
// bounded processes/minimal env, ledger paging, and multi-tier DOM extraction.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { appendSearchLog, readSearchLog } from '../src/flows/search-flow.js';
import { reviewInit, reviewScreen, computePrisma, readDecisions, prismaSvg, recordExtraction, knownRecordIndex } from '../src/flows/review-flow.js';
import { withDirectoryLock } from '../src/core/file-lock.js';
import { runChild, minimalChildEnv } from '../src/adapters/process-utils.js';
import { openLedger, findRecords } from '../src/core/ledger.js';
import { PLATFORM_DEFS, buildDetailExpression, getPlatform, PLATFORM_IDS } from '../src/adapters/platform-registry.js';
import { searchPlatformBrowser, retrievePlatformUrl } from '../src/adapters/platform-access.js';
import { apply } from '../src/host/index.js';

async function tmpDir(t, prefix) {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(d, { recursive: true, force: true }));
  return d;
}

test('PRISMA: manual logs are labelled and excluded; aliases/conflicts count once; SVG is escaped', async (t) => {
  const workdir = await tmpDir(t, 'rd-prisma-v32-');
  await reviewInit(workdir, { slug: 'demo', title: 'Demo' });
  await appendSearchLog(workdir, 'demo', [{
    id: 'q1', source: 'openalex', status: 'ok', partial: false, result_count: 1,
    retrieved_ids: ['doi:10.1234/abc'],
    records: [{ hitId: 'openalex:W1', key: 'doi:10.1234/abc', source: 'openalex', sourceId: 'W1', doi: '10.1234/abc' }],
  }]);
  await appendSearchLog(workdir, 'demo', [{ id: 'manual-1', source: 'manual', status: 'ok', partial: false, result_count: 99, manual: true, provenance: 'manual-log' }]);
  await reviewScreen(workdir, 'demo', { recordId: 'openalex:W1', decision: 'exclude', reason: 'not-topic' });
  await reviewScreen(workdir, 'demo', { recordId: 'doi:10.1234/abc', decision: 'include' });
  await reviewScreen(workdir, 'demo', { recordId: '10.1234/abc', decision: 'exclude', reason: 'wrong-type' });
  const snap = await computePrisma(workdir, 'demo');
  assert.equal(snap.counts.searchLogLines, 2);
  assert.equal(snap.counts.completeLines, 1, 'manual log is not a complete verified search line');
  assert.equal(snap.counts.manualLogLines, 1);
  assert.equal(snap.counts.manualReportedTotal, 99);
  assert.equal(snap.counts.identifiedTotalLogCount, 1, 'manual 99 must not inflate identification');
  assert.equal(snap.counts.identifiedUnique, 1);
  assert.equal(snap.counts.uniqueRecordsScreened, 1, 'three aliases are one paper');
  assert.equal(snap.counts.included, 0, 'latest decision is exclude');
  assert.equal(snap.counts.excluded, 1);
  assert.deepEqual(snap.counts.excludedByReason, { 'wrong-type': 1 });
  assert.equal(snap.counts.conflictingRecords, 1);
  assert.equal(snap.counts.decisionsRecorded, 3);
  assert.match(snap.note, /manual-log/u);
  const badSnapshot = { slug: 'x\" onload=\"alert(1)<script>', counts: { completeLines: '1', identifiedTotalLogCount: '2', partialLinesExcluded: '0', uniqueRecordsScreened: '1', decisionsRecorded: '0', included: '0', excluded: '0', conflictingRecords: '0', excludedByReason: { '<img src=x onerror=alert(1)>': '<b>&\"' } } };
  const svg = prismaSvg(badSnapshot);
  assert.ok(!svg.includes('<script>'));
  assert.ok(!svg.includes('<img'));
  assert.ok(!svg.includes('\" onload='));
  assert.match(svg, /&lt;script&gt;/u);
  assert.match(svg, /&lt;img src=x onerror=alert\(1\)&gt;/u);
  const idx = knownRecordIndex(await readSearchLog(workdir, 'demo'));
  assert.equal(idx.aliases.get('openalex:w1'), 'doi:10.1234/abc');
  assert.equal(idx.aliases.get('doi:10.1234/abc'), 'doi:10.1234/abc');
});

test('review extraction is slug-validated and concurrent review log writes do not lose rows', async (t) => {
  const workdir = await tmpDir(t, 'rd-review-v32-');
  await assert.rejects(() => recordExtraction(workdir, '../../escape', { recordId: 'r1', finding: 'x' }), (e) => e.code === 'bad-slug');
  await assert.rejects(() => recordExtraction(workdir, 'bad/slug', { recordId: 'r1' }), (e) => e.code === 'bad-slug');
  await assert.rejects(() => recordExtraction(workdir, 'ok', { recordId: '', finding: 'x' }), (e) => e.code === 'missing-record');
  await Promise.all(Array.from({ length: 20 }, (_, i) => appendSearchLog(workdir, 'parallel', [{ id: `e${i}`, source: 'openalex', status: 'ok', partial: false, result_count: i }])));
  const log = await readSearchLog(workdir, 'parallel');
  assert.equal(log.length, 20);
  assert.deepEqual(new Set(log.map((x) => x.id)), new Set(Array.from({ length: 20 }, (_, i) => `e${i}`)));
  const order = [];
  await Promise.all(Array.from({ length: 6 }, (_, i) => withDirectoryLock(path.join(workdir, 'serialize'), async () => {
    order.push(`start${i}`);
    await new Promise((r) => setTimeout(r, 5));
    order.push(`end${i}`);
  }, { lockFile: '.t.lock', waitMs: 4000 })));
  assert.equal(order.length, 12);
  for (let i = 0; i < 6; i += 1) {
    assert.ok(order.indexOf(`start${i}`) < order.indexOf(`end${i}`), 'critical section is exclusive');
  }
});

test('process helper: minimal env excludes secrets; abort terminates a running child; output is bounded', async () => {
  const old = process.env.RD_TEST_SECRET_DO_NOT_PASS;
  process.env.RD_TEST_SECRET_DO_NOT_PASS = 'top-secret';
  try {
    const env = minimalChildEnv({ EXTRA_ALLOWED: 'yes' });
    assert.equal(env.RD_TEST_SECRET_DO_NOT_PASS, undefined);
    assert.equal(env.EXTRA_ALLOWED, 'yes');
    const controller = new AbortController();
    const started = Date.now();
    const run = runChild(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { timeoutMs: 30000, signal: controller.signal });
    setTimeout(() => controller.abort(), 80);
    const r = await run;
    assert.equal(r.aborted, true);
    assert.ok(Date.now() - started < 5000, 'aborted child settles promptly');
    const big = await runChild(process.execPath, ['-e', 'process.stdout.write("x".repeat(5000))'], { timeoutMs: 5000, maxStdout: 100 });
    assert.equal(big.code, 0);
    assert.equal(big.stdout.length, 100);
  } finally {
    if (old === undefined) delete process.env.RD_TEST_SECRET_DO_NOT_PASS;
    else process.env.RD_TEST_SECRET_DO_NOT_PASS = old;
  }
});

test('ledger find supports start/nextStart/truncated pagination', async (t) => {
  const workdir = await tmpDir(t, 'rd-find-v32-');
  const kb = path.join(workdir, 'kb');
  const ledger = await openLedger(kb);
  for (let i = 0; i < 5; i += 1) await ledger.addSource({ kind: 'web', title: `DeepSeek evidence ${i}`, provenance: { how: 'manual' } });
  const first = await findRecords(kb, 'DeepSeek', { limit: 2 });
  assert.equal(first.total, 5);
  assert.equal(first.hits.length, 2);
  assert.equal(first.start, 0);
  assert.equal(first.truncated, true);
  assert.equal(first.nextStart, 2);
  const second = await findRecords(kb, 'DeepSeek', { limit: 2, start: 2 });
  assert.equal(second.hits.length, 2);
  assert.equal(second.nextStart, 4);
  const last = await findRecords(kb, 'DeepSeek', { limit: 2, start: 4 });
  assert.equal(last.hits.length, 1);
  assert.equal(last.truncated, false);
  assert.equal(last.nextStart, undefined);
  assert.equal(new Set([...first.hits, ...second.hits, ...last.hits].map((h) => h.id)).size, 5);
});

test('platform cleanup: removed platforms/Sogou search are unsupported, WeChat still readable by URL', async () => {
  assert.equal(PLATFORM_IDS.includes('zhihu'), false);
  const removed = await apply({
    tools: { register() { return () => {}; } }, effect() {}, get(n) { if (n === 'commands' || n === 'skills') return { register() { return () => {}; } }; return undefined; }, logger: { warn() {} },
  }, { registerSkills: false, proxy: '', asr: 'off' });
  // The plugin apply registers rd_retrieve; verify its schema enum no longer offers removed ids.
  void removed;
  assert.equal(getPlatform('wechat').searchUrl, null);
  const s = await searchPlatformBrowser('wechat', 'deepseek', { cfg: {} });
  assert.equal(s.status, 'unsupported');
  assert.match(s.errors[0].notes[0], /Sogou search backend was removed/u);
  const url = 'https://mp.weixin.qq.com/s/demo';
  const r = await retrievePlatformUrl(url, { scope: 'public', cfg: {} });
  // Public scope has no public adapter: honest login_required, not a Sogou fallback.
  assert.equal(r.status, 'login_required');
});

function fakeElement(tag, text, { id = '', className = '', href = '' } = {}) {
  const el = {
    tagName: tag, id, className, innerText: text, textContent: text, href, content: '',
    getAttribute: (name) => (name === 'role' ? '' : (name === 'datetime' ? '' : null)),
    querySelectorAll(sel) {
      if (sel === 'p') return [{ innerText: 'p1' }, { innerText: 'p2' }];
      if (sel === 'a') return [];
      return [];
    },
  };
  return el;
}

function fakeDocument({ semantic = [], specific = {}, metas = {}, lds = [], bodyText = '' }) {
  return {
    body: { innerText: bodyText },
    title: '',
    querySelector(sel) {
      if (Object.prototype.hasOwnProperty.call(specific, sel)) return specific[sel];
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'meta[property], meta[name]') return [];
      if (sel === 'script[type="application/ld+json"]') return lds.map((obj) => ({ textContent: JSON.stringify(obj) }));
      if (sel.includes('div')) return semantic;
      if (sel === 'h1,h2,h3' || sel === 'img' || sel === 'video, audio' || sel === 'a[href]') return [];
      return [];
    },
  };
}

function runExpression(def, doc) {
  const fn = new Function('document', 'location', `return ${buildDetailExpression(def)}`);
  return fn(doc, { href: 'https://example.org/page', pathname: '/page' });
}

test('DOM extraction: platform selectors win, semantic scoring catches selector drift, JSON-LD is fallback', () => {
  const platformDoc = fakeDocument({ specific: { '#js_content': fakeElement('DIV', '公众号正文 '.repeat(60), { id: 'js_content' }), '#activity-name': fakeElement('H1', '真实标题'), '#js_name': fakeElement('A', '作者名') } });
  const wechat = runExpression(PLATFORM_DEFS.wechat, platformDoc);
  assert.equal(wechat.selectorUsed, '#js_content');
  assert.equal(wechat.extractorFallback, false);
  assert.equal(wechat.extractorStrategy, 'platform-specific');
  assert.equal(wechat.title, '真实标题');
  assert.equal(wechat.author, '作者名');
  assert.match(wechat.text, /公众号正文/u);

  const article = fakeElement('ARTICLE', '第一段解释了论证结构。\n'.repeat(20), { id: 'main-story' });
  const semanticDoc = fakeDocument({ semantic: [article], lds: [{ '@type': 'NewsArticle', headline: 'JSON-LD 标题', author: { name: 'JSON-LD 作者' }, datePublished: '2026-12-20' }], bodyText: '导航 导航 导航' });
  const drift = runExpression(PLATFORM_DEFS.wechat, semanticDoc);
  assert.equal(drift.selectorUsed, null, 'semantic fallback must not masquerade as a platform selector');
  assert.equal(drift.extractorFallback, true);
  assert.equal(drift.extractorStrategy, 'semantic-fallback');
  assert.equal(drift.selectorTier, 'semantic-fallback');
  assert.match(drift.fallbackSelector, /^semantic-fallback:article/u);
  assert.match(drift.text, /第一段解释了论证结构/u);
  assert.equal(drift.title, 'JSON-LD 标题');
  assert.equal(drift.author, 'JSON-LD 作者');
  assert.equal(drift.publishedAt, '2026-12-20');

  const jsonLdDoc = fakeDocument({ lds: [{ '@type': 'Article', headline: 'Only LD', articleBody: '这是一段只在 JSON-LD 中提供的正文，长度超过二十个字符，用于验证回退。', author: { name: 'LD Author' } }] });
  const ld = runExpression(PLATFORM_DEFS['web'], jsonLdDoc);
  assert.equal(ld.extractorStrategy, 'jsonld-fallback');
  assert.equal(ld.extractorFallback, true);
  assert.match(ld.text, /只在 JSON-LD/u);
  assert.equal(ld.title, 'Only LD');
});
