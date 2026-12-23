// v3 search/PRISMA fixes: cached import, ID-based PRISMA, screen validation,
// snowball logging/hitId, fulltext URL + OA fallback, and pagination params.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../src/host/index.js';
import { runSearch } from '../src/adapters/search.js';
import { appendSearchLog } from '../src/flows/search-flow.js';
import { reviewInit, reviewScreen, computePrisma } from '../src/flows/review-flow.js';
import { markupToText } from '../src/host/search-tools.js';

const jsonOk = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const htmlOk = (body) => new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
const LONG_BODY = Array.from({ length: 30 }, (_, i) => `<p>Paragraph ${i + 1}: this open-access body sentence carries enough real text to be extracted as full text.</p>`).join('\n');

async function setup(t) {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-v3-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const tools = new Map();
  const ctx = {
    tools: { register(d) { tools.set(d.name, d); return () => tools.delete(d.name); } },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get(name) {
      if (name === 'workingDirectory') return { defaultDirectory: workdir };
      if (name === 'commands') return { register() { return () => {}; } };
      if (name === 'skills') return { register() { return () => {}; } };
      return undefined;
    },
    logger: { warn() {} },
  };
  apply(ctx, { kbDir: path.join(workdir, 'kb'), registerSkills: false });
  const call = (name, args = {}) => tools.get(name).execute(args, { agent: undefined });
  return { workdir, tools, call };
}

function mockFetch(t, handler) {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push(String(url));
    return handler(String(url), init);
  };
  t.after(() => { globalThis.fetch = original; });
  return requests;
}

const OPENALEX_WORK = {
  id: 'https://openalex.org/W123',
  doi: 'https://doi.org/10.1234/abc',
  title: 'A Great Paper',
  publication_year: 2020,
  type: 'article',
  authorships: [{ author: { display_name: 'A Smith' } }],
  primary_location: { source: { display_name: 'J One' } },
  abstract: 'An informative abstract.',
  open_access: { is_oa: true, oa_url: 'https://example.org/oa.html' },
  ids: {},
};

/** Mock for a two-source search: one DOI duplicated across OpenAlex/Europe PMC + one Europe PMC-only preprint. */
function searchHandler() {
  return (url) => {
    if (url.startsWith('https://api.openalex.org/works')) return jsonOk({ results: [OPENALEX_WORK] });
    if (url.startsWith('https://www.ebi.ac.uk/europepmc/webservices/rest/search')) {
      return jsonOk({ resultList: { result: [
        { id: '34700001', source: 'MED', pmid: '34700001', doi: '10.1234/abc', title: 'A Great Paper', authorString: 'Smith A', pubYear: 2020, journalTitle: 'J One', abstractText: 'abs' },
        { id: 'PPR999', source: 'PPR', title: 'Preprint without DOI', authorString: 'Lee B', pubYear: 2024, journalTitle: 'medRxiv' },
      ] } });
    }
    if (url.startsWith('https://api.crossref.org/works')) return jsonOk({ message: { items: [] } });
    if (url.startsWith('https://export.arxiv.org/api/query')) return new Response('<feed></feed>', { status: 200 });
    return new Response('not found', { status: 404 });
  };
}

test('search caches real results; import resolves hitIds from cache (no withLedger crash)', async (t) => {
  const { workdir, call } = await setup(t);
  mockFetch(t, searchHandler());
  const s = await call('rd_search', { op: 'search', query: 'great paper', sources: ['openalex', 'europepmc'] });
  assert.equal(s.status, 'ok');
  assert.equal(s.records.length, 2);
  assert.ok(typeof s.queryId === 'string' && s.queryId.length > 0);
  const byHit = Object.fromEntries(s.records.map((r) => [r.hitId, r]));
  assert.ok(byHit['openalex:W123'], 'openalex hitId');
  assert.ok(byHit['europepmc:PPR999'], 'Europe PMC preprint keeps its own unique id (not the source code PPR)');
  assert.equal(byHit['europepmc:PPR999'].title, 'Preprint without DOI');
  assert.equal(byHit['europepmc:PPR999'].sourceId, 'PPR999');

  // Log carries IDs + deduped/kept/removed sets, not just counts.
  const log = JSON.parse(await fs.readFile(s.log, 'utf8'));
  assert.equal(log.length, 2);
  const oaLine = log.find((l) => l.source === 'openalex');
  const epmcLine = log.find((l) => l.source === 'europepmc');
  assert.deepEqual(oaLine.retrieved_ids, ['doi:10.1234/abc']);
  assert.deepEqual(epmcLine.retrieved_ids.sort(), ['doi:10.1234/abc', 'europepmc:PPR999']);
  assert.deepEqual(oaLine.kept_ids, ['doi:10.1234/abc']);
  assert.deepEqual(epmcLine.kept_ids.sort(), ['doi:10.1234/abc', 'europepmc:PPR999']);
  assert.equal(epmcLine.records.length, 2);
  assert.equal(epmcLine.records[1].hitId, 'europepmc:PPR999');
  assert.equal(oaLine.result_count, 1);
  assert.ok(Array.isArray(oaLine.removed_ids));
  assert.ok(Array.isArray(oaLine.deduped_ids));

  // Cache file exists and last.json points at the same snapshot.
  const cached = JSON.parse(await fs.readFile(s.cache, 'utf8'));
  assert.equal(cached.queryId, s.queryId);
  const last = JSON.parse(await fs.readFile(path.join(workdir, '.desk', 'searches', 'last.json'), 'utf8'));
  assert.equal(last.queryId, s.queryId);

  // Import returns REAL metadata from the cached hits (not title=sourceId).
  const imp = await call('rd_search', { op: 'import', identifiers: ['openalex:W123', 'europepmc:PPR999'] });
  assert.equal(imp.status, 'ok');
  assert.equal(imp.records.length, 2);
  const oaInput = imp.records.find((r) => r.hitId === 'openalex:W123').sourceInput;
  assert.equal(oaInput.title, 'A Great Paper');
  assert.deepEqual(oaInput.meta.authors, ['A Smith']);
  assert.equal(oaInput.meta.year, 2020);
  assert.equal(oaInput.meta.venue, 'J One');
  assert.equal(oaInput.meta.abstract, 'abs', 'merged duplicate fills the abstract when the winning source had none');
  assert.equal(oaInput.identifiers.doi, '10.1234/abc');
  assert.equal(oaInput.provenance.how, 'search');
  assert.equal(oaInput.provenance.queryId, s.queryId);
  const epmcInput = imp.records.find((r) => r.hitId === 'europepmc:PPR999').sourceInput;
  assert.equal(epmcInput.title, 'Preprint without DOI');
  assert.deepEqual(epmcInput.meta.authors, ['Lee B']);
  assert.equal(epmcInput.meta.venue, 'medRxiv');
  assert.equal(epmcInput.identifiers.doi, undefined);

  // Unknown ids are reported, never guessed.
  const partial = await call('rd_search', { op: 'import', identifiers: ['openalex:W123', 'openalex:NOPE'] });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.records.length, 1);
  assert.equal(partial.failures.length, 1);
  assert.equal(partial.failures[0].reason, 'not-in-cached-search');
});

test('import without cache fails honestly; a failed search does not clobber the last good cache', async (t) => {
  const { call } = await setup(t);
  mockFetch(t, searchHandler());
  const none = await call('rd_search', { op: 'import', identifiers: ['openalex:W123'] });
  assert.equal(none.status, 'empty');
  assert.equal(none.records.length, 0);
  assert.equal(none.failures[0].reason, 'no-cached-search');

  const ok = await call('rd_search', { op: 'search', query: 'great paper', sources: ['openalex'] });
  assert.equal(ok.status, 'ok');
  // Next fetch fails with a non-retryable 401 => no records; cache must survive.
  mockFetch(t, () => new Response('unauthorized', { status: 401 }));
  const failed = await call('rd_search', { op: 'search', query: 'again', sources: ['openalex'] });
  assert.notEqual(failed.status, 'ok');
  assert.equal(failed.records.length, 0);
  const imp = await call('rd_search', { op: 'import', identifiers: [ok.records[0].hitId] });
  assert.equal(imp.status, 'ok');
  assert.equal(imp.filtered.queryId, ok.queryId);
});

test('PRISMA recomputes unique/deduped from log ID sets; screen validates recordId; figure is never stale', async (t) => {
  const { workdir, call } = await setup(t);
  mockFetch(t, searchHandler());
  const init = await call('rd_review', { op: 'init', slug: 'demo', title: 'Demo', question: 'q' });
  assert.equal(init.status, 'ok');
  const search = await call('rd_search', { op: 'search', query: 'great paper', sources: ['openalex', 'europepmc'], reviewSlug: 'demo' });
  assert.equal(search.status, 'ok');

  // Before any screening: figure recomputes from logs (0 included, unique 2).
  const fig0 = await call('rd_review', { op: 'figure', slug: 'demo' });
  assert.equal(fig0.status, 'ok');
  assert.equal(fig0.result.counts.included, 0);
  assert.equal(fig0.result.counts.identifiedUnique, 2);
  assert.match(fig0.svg, /unique: 2/);

  // Valid recordIds are accepted by hitId and by DOI alias.
  const inc = await call('rd_review', { op: 'screen', slug: 'demo', recordId: 'europepmc:PPR999', decision: 'include', source: 'europepmc', recordTitle: 'Preprint without DOI' });
  assert.equal(inc.status, 'ok');
  const exc = await call('rd_review', { op: 'screen', slug: 'demo', recordId: '10.1234/abc', decision: 'exclude', reason: 'not-topic' });
  assert.equal(exc.status, 'ok');
  // Unknown recordId is rejected with a coded error.
  const bad = await call('rd_review', { op: 'screen', slug: 'demo', recordId: 'openalex:W_DOES_NOT_EXIST', decision: 'include' });
  assert.equal(bad.status, 'error');
  assert.equal(bad.result.code, 'unknown-record');

  const st = await call('rd_review', { op: 'status', slug: 'demo' });
  assert.equal(st.status, 'ok');
  const c = st.result.counts;
  assert.equal(c.identifiedTotalLogCount, 3, 'raw per-source log count still reported');
  assert.equal(c.identifiedUnique, 2, 'unique IDs across sources/queries');
  assert.equal(c.duplicatesRemoved, 1);
  assert.equal(c.keptUnique, 2);
  assert.equal(c.filterRemoved, 0);
  assert.equal(c.uniqueRecordsScreened, 2);
  assert.equal(c.screenedInLog, 2);
  assert.equal(c.unknownRecordIds, 0);
  assert.equal(c.included, 1);
  assert.equal(c.excluded, 1);
  assert.deepEqual(c.excludedByReason, { 'not-topic': 1 });

  // Decision made after the last status: figure must recompute, not reuse prisma.json.
  const inc2 = await call('rd_review', { op: 'screen', slug: 'demo', recordId: 'doi:10.1234/abc', decision: 'include' });
  assert.equal(inc2.status, 'ok');
  const fig1 = await call('rd_review', { op: 'figure', slug: 'demo' });
  assert.equal(fig1.result.counts.included, 2, 'same paper via DOI alias is included once, using the latest decision');
  assert.equal(fig1.result.counts.excluded, 0, 'latest decision supersedes earlier exclude; never counts one paper as both');
  assert.equal(fig1.result.counts.conflictingRecords, 1);
  assert.equal(fig1.result.counts.decisionsRecorded, 3);

  // A review with no search log refuses screening.
  await call('rd_review', { op: 'init', slug: 'empty-one', title: 'Empty' });
  const noLog = await call('rd_review', { op: 'screen', slug: 'empty-one', recordId: 'whatever', decision: 'include' });
  assert.equal(noLog.status, 'error');
  assert.equal(noLog.result.code, 'no-search-log');

  // Legacy logs without IDs keep working but cannot yield a unique count.
  await appendSearchLog(workdir, 'legacy', [{ id: 'l1', source: 'openalex', status: 'ok', partial: false, result_count: 5 }]);
  const legacyRow = await reviewScreen(workdir, 'legacy', { recordId: 'anything', decision: 'include' });
  assert.equal(legacyRow.decision, 'include');
  const legacy = await computePrisma(workdir, 'legacy');
  assert.equal(legacy.counts.identifiedTotalLogCount, 5);
  assert.equal(legacy.counts.identifiedUnique, null);
  assert.equal(legacy.counts.unknownRecordIds, 0);
});

test('snowball validates direction, returns hitId, always logs IDs, and its cache is importable', async (t) => {
  const { workdir, call } = await setup(t);
  const requests = mockFetch(t, (url) => {
    if (url.includes('/works/W999') && !url.includes('filter=')) return jsonOk({ id: 'https://openalex.org/W999', referenced_works: ['https://openalex.org/W2001', 'https://openalex.org/W2002'] });
    if (url.includes('openalex_id%3A') || url.includes('openalex_id:')) {
      return jsonOk({ results: [
        { id: 'https://openalex.org/W2001', doi: 'https://doi.org/10.2001/ref', title: 'Referenced One', publication_year: 2015, authorships: [{ author: { display_name: 'R One' } }], type: 'article' },
        { id: 'https://openalex.org/W2002', title: 'Referenced Two', publication_year: 2016, authorships: [], type: 'article' },
      ] });
    }
    if (url.includes('filter=cites')) {
      return jsonOk({ results: [
        { id: 'https://openalex.org/W1001', doi: 'https://doi.org/10.1000/citing', title: 'Citing Paper', publication_year: 2024, authorships: [{ author: { display_name: 'C Citing' } }], type: 'article' },
      ] });
    }
    return new Response('not found', { status: 404 });
  });
  await assert.rejects(
    () => call('rd_snowball', { seed: 'W999', direction: 'sideways' }),
    (error) => error?.code === 'invalid-arguments' && /direction/.test(error.message),
  );

  const fwd = await call('rd_snowball', { seed: 'W999', direction: 'forward' });
  assert.equal(fwd.status, 'ok');
  assert.equal(fwd.records.length, 1);
  assert.equal(fwd.records[0].hitId, 'openalex:W1001');
  assert.ok(fwd.log.endsWith(path.join('.desk', 'search_log.json')), 'snowball logs even without reviewSlug');
  const log = JSON.parse(await fs.readFile(fwd.log, 'utf8'));
  assert.equal(log.length, 1);
  assert.equal(log[0].source, 'openalex-snowball');
  assert.deepEqual(log[0].retrieved_ids, ['doi:10.1000/citing']);
  assert.deepEqual(log[0].kept_ids, ['doi:10.1000/citing']);
  assert.equal(log[0].records[0].hitId, 'openalex:W1001');

  const imp = await call('rd_search', { op: 'import', identifiers: ['openalex:W1001'] });
  assert.equal(imp.status, 'ok');
  assert.equal(imp.records[0].sourceInput.title, 'Citing Paper');
  assert.equal(imp.records[0].sourceInput.identifiers.doi, '10.1000/citing');
  assert.equal(imp.records[0].sourceInput.provenance.queryId, fwd.queryId);

  const bwd = await call('rd_snowball', { seed: 'W999', direction: 'backward' });
  assert.equal(bwd.status, 'ok');
  assert.deepEqual(bwd.records.map((r) => r.hitId), ['openalex:W2001', 'openalex:W2002']);
  const bwdImp = await call('rd_search', { op: 'import', identifiers: ['openalex:W2002'] });
  assert.equal(bwdImp.status, 'ok');
  assert.equal(bwdImp.records[0].sourceInput.title, 'Referenced Two');
  assert.ok(requests.length >= 3);
});

test('fulltext: direct URL fetches real body; DOI without PMCID falls back to OpenAlex OA / arXiv HTML', async (t) => {
  const { call } = await setup(t);
  let mode = 'url';
  mockFetch(t, (url) => {
    if (mode === 'url') {
      return htmlOk('<html><head><style>.x{color:red}</style><script>var hidden=1;</script></head><body><nav>site menu</nav><article><h1>Paper Title</h1><p>Paragraph one &amp; more.</p>' + LONG_BODY + '</article></body></html>');
    }
    if (mode === 'notfound') return new Response('missing', { status: 404 });
    if (mode === 'oa') {
      if (url.includes('europepmc/webservices/rest/search')) return jsonOk({ resultList: { result: [{ id: '1', source: 'MED', doi: '10.5555/oa', title: 'OA Paper' }] } });
      if (url.startsWith('https://api.openalex.org/works/https://doi.org/')) return jsonOk({ open_access: { oa_url: 'https://example.org/oa.html' }, best_oa_location: null, ids: {}, locations: [] });
      if (url === 'https://example.org/oa.html') return htmlOk('<html><body><h1>OA Paper</h1>' + LONG_BODY + '</body></html>');
      return new Response('not found', { status: 404 });
    }
    if (mode === 'arxiv') {
      if (url.includes('europepmc/webservices/rest/search')) return jsonOk({ resultList: { result: [] } });
      if (url.startsWith('https://api.openalex.org/works/https://doi.org/')) return jsonOk({ open_access: { oa_url: null }, best_oa_location: null, ids: { arxiv: 'https://arxiv.org/abs/2401.12345' }, locations: [] });
      if (url === 'https://arxiv.org/html/2401.12345') return htmlOk('<html><body><h1>arXiv HTML</h1>' + LONG_BODY + '</body></html>');
      return new Response('not found', { status: 404 });
    }
    if (mode === 'jats') {
      if (url.includes('europepmc/webservices/rest/search')) return jsonOk({ resultList: { result: [{ id: '2', source: 'MED', pmid: '2', pmcid: 'PMC123', doi: '10.5555/jats', title: 'JATS Paper' }] } });
      if (url.includes('PMC123/fullTextXML')) return new Response('<article><body><sec><title>Intro</title><p>' + LONG_BODY + '</p></sec></body></article>', { status: 200, headers: { 'content-type': 'application/xml' } });
      return new Response('not found', { status: 404 });
    }
    return new Response('not found', { status: 404 });
  });

  // 1) Direct URL really fetches and cleans the body.
  const direct = await call('rd_search', { op: 'fulltext', url: 'https://example.org/paper.html' });
  assert.equal(direct.status, 'ok');
  assert.equal(direct.records[0].source, 'direct-url');
  assert.ok(direct.records[0].chars > 200);
  assert.match(direct.records[0].text, /Paragraph one & more\./);
  assert.match(direct.records[0].text, /Paragraph 30/);
  assert.equal(/site menu|var hidden|color:red/.test(direct.records[0].text), false, 'script/style/nav stripped');

  // 2) URL failure is an error, not a fake OK record.
  mode = 'notfound';
  const bad = await call('rd_search', { op: 'fulltext', url: 'https://example.org/missing.html' });
  assert.equal(bad.status, 'error');
  assert.equal(bad.records.length, 0);

  // 3) DOI with no PMCID: OpenAlex oa_url fallback actually returns body text.
  mode = 'oa';
  const oa = await call('rd_search', { op: 'fulltext', doi: '10.5555/oa' });
  assert.equal(oa.status, 'ok');
  assert.equal(oa.records[0].via, 'oa-fallback');
  assert.equal(oa.records[0].source, 'openalex-oa');
  assert.equal(oa.records[0].url, 'https://example.org/oa.html');
  assert.match(oa.records[0].text, /OA Paper/);
  assert.ok(oa.failures.some((f) => f.source === 'europepmc' && f.reason === 'no-pmcid'));

  // 4) No OA url but an arXiv id: arxiv.org/html fallback.
  mode = 'arxiv';
  const ax = await call('rd_search', { op: 'fulltext', doi: '10.5555/arxiv' });
  assert.equal(ax.status, 'ok');
  assert.equal(ax.records[0].source, 'arxiv-html');
  assert.equal(ax.records[0].url, 'https://arxiv.org/html/2401.12345');
  assert.match(ax.records[0].text, /arXiv HTML/);

  // 5) Europe PMC JATS path still works.
  mode = 'jats';
  const jats = await call('rd_search', { op: 'fulltext', doi: '10.5555/jats' });
  assert.equal(jats.status, 'ok');
  assert.equal(jats.records[0].source, 'europepmc-jats');
  assert.equal(jats.records[0].pmcid, 'PMC123');
  assert.match(jats.records[0].text, /Paragraph 30/);

  // 6) markupToText decoding / paragraph cleaning.
  assert.equal(markupToText('<p>A &amp; B &#39;quoted&#39; &#x4e2d;&#x6587;</p><script>x()</script><p>C</p>'), "A & B 'quoted' 中文\nC");
});

test('search pagination maps page=2 to each source offset/cursor parameter', async (t) => {
  const seen = [];
  mockFetch(t, (url) => {
    seen.push(new URL(url));
    if (url.startsWith('https://api.openalex.org/')) return jsonOk({ results: [] });
    if (url.startsWith('https://api.crossref.org/')) return jsonOk({ message: { items: [] } });
    if (url.startsWith('https://export.arxiv.org/')) return new Response('<feed></feed>', { status: 200 });
    if (url.startsWith('https://www.ebi.ac.uk/')) return jsonOk({ resultList: { result: [] } });
    return new Response('not found', { status: 404 });
  });
  const { sources } = await runSearch('test query', { limit: 10, page: 2, yearFrom: 2020 });
  assert.equal(sources.length, 4);
  const byHost = Object.fromEntries(seen.map((u) => [u.host, u.searchParams]));
  assert.equal(byHost['api.openalex.org'].get('page'), '2');
  assert.equal(byHost['api.openalex.org'].get('filter'), 'from_publication_date:2020-01-01');
  assert.equal(byHost['api.crossref.org'].get('offset'), '10');
  assert.equal(byHost['export.arxiv.org'].get('start'), '10');
  assert.equal(byHost['www.ebi.ac.uk'].get('page'), '2');
  // Default page remains first page.
  seen.length = 0;
  await runSearch('test query', { limit: 10 });
  const defaultHosts = Object.fromEntries(seen.map((u) => [u.host, u.searchParams]));
  assert.equal(defaultHosts['api.openalex.org'].get('page'), null);
  assert.equal(defaultHosts['api.crossref.org'].get('offset'), null);
  assert.equal(defaultHosts['export.arxiv.org'].get('start'), '0');
  assert.equal(defaultHosts['www.ebi.ac.uk'].get('page'), null);
});

test('reviewInit remains importable and computePrisma flags legacy entries without IDs', async (t) => {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-v3-legacy-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const init = await reviewInit(workdir, { slug: 'old', title: 'Old' });
  assert.equal(init.created, true);
  await appendSearchLog(workdir, 'old', [
    { id: 'a', source: 'openalex', status: 'ok', partial: false, result_count: 3 },
    { id: 'b', source: 'arxiv', status: 'rate_limited', partial: true, result_count: 0 },
  ]);
  const snap = await computePrisma(workdir, 'old');
  assert.equal(snap.counts.identifiedTotalLogCount, 3);
  assert.equal(snap.counts.identifiedUnique, null);
  assert.equal(snap.counts.partialLinesExcluded, 1);
  assert.match(snap.note, /partial/);
});

test('per-query search cache stays bounded while last.json remains importable', async (t) => {
  const { workdir, call } = await setup(t);
  mockFetch(t, searchHandler());
  for (let i = 0; i < 13; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    const r = await call('rd_search', { op: 'search', query: `great paper ${i}`, sources: ['openalex', 'europepmc'] });
    assert.equal(r.status, 'ok');
  }
  const dir = path.join(workdir, '.desk', 'searches');
  const files = (await fs.readdir(dir)).filter((name) => name.endsWith('.json') && name !== 'last.json');
  assert.ok(files.length <= 10, `expected <=10 per-query cache files, got ${files.length}`);
  assert.ok(files.length >= 5, 'newest query caches should remain');
  const last = JSON.parse(await fs.readFile(path.join(dir, 'last.json'), 'utf8'));
  assert.equal(last.query, 'great paper 12');
  const imp = await call('rd_search', { op: 'import', identifiers: [last.records[0].hitId] });
  assert.equal(imp.filtered.queryId, last.queryId);
  assert.equal(imp.records.length, 1);
  const impById = await call('rd_search', { op: 'import', queryId: last.queryId, identifiers: [last.records[0].hitId] });
  assert.equal(impById.filtered.queryId, last.queryId);
  assert.equal(impById.records.length, 1);
});
