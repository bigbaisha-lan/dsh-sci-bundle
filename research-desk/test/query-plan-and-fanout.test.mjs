// v3.7 retrieval improvements: per-source query plans, fusion provenance,
// bounded multi-platform fan-out and empty-result diagnostics.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../src/host/index.js';
import { normalizeQuery, planSourceQuery, QUERY_PLAN_VERSION } from '../src/adapters/query-plan.js';
import { runSearch } from '../src/adapters/search.js';
import { dedupeHits } from '../src/flows/search-flow.js';
import {
  planPlatformSearch, mapWithConcurrency, aggregateFanoutStatus,
  RETRIEVAL_ROLES, MAX_FANOUT_PLATFORMS,
} from '../src/adapters/retrieval-plan.js';

const jsonOk = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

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

async function setup(t) {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-v37-'));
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

/* ------------------------------ query plan ------------------------------ */

test('normalizeQuery applies NFKC, curly quotes, control chars and whitespace', () => {
  assert.equal(normalizeQuery('  Faster\t whisper  '), 'Faster whisper');
  assert.equal(normalizeQuery('“Faster　whisper”'), '"Faster whisper"');
  assert.equal(normalizeQuery('ﬁne'), 'fine');
});

test('arxiv plan turns a plain query into fielded AND terms; advanced syntax is preserved', () => {
  const plain = planSourceQuery('arxiv', 'faster whisper');
  assert.equal(plain.version, QUERY_PLAN_VERSION);
  assert.equal(plain.raw, 'faster whisper');
  assert.equal(plain.query, 'all:"faster" AND all:"whisper"');
  assert.equal(plain.syntax, 'arxiv-all-terms');
  assert.equal(plain.rewrites.at(-1).rule, 'arxiv-all-terms');

  const advanced = planSourceQuery('arxiv', 'ti:"diffusion model" AND au:hinton');
  assert.equal(advanced.query, 'ti:"diffusion model" AND au:hinton');
  assert.equal(advanced.syntax, 'arxiv-advanced');

  const zh = planSourceQuery('arxiv', '语音识别');
  assert.ok(zh.warnings.some((w) => w.includes('English')));

  const oa = planSourceQuery('openalex', '  Faster　whisper ');
  assert.equal(oa.query, 'Faster whisper');
  assert.equal(oa.syntax, 'plain');
  assert.equal(oa.raw, '  Faster　whisper ');
});

test('runSearch sends each source its planned query and exposes the plan', async (t) => {
  const requests = mockFetch(t, (url) => {
    if (url.startsWith('https://api.openalex.org/works')) return jsonOk({ results: [] });
    if (url.startsWith('https://api.crossref.org/works')) return jsonOk({ message: { items: [] } });
    if (url.startsWith('https://www.ebi.ac.uk/europepmc/webservices/rest/search')) return jsonOk({ resultList: { result: [] } });
    if (url.startsWith('https://export.arxiv.org/api/query')) return new Response('<feed></feed>', { status: 200 });
    return new Response('not found', { status: 404 });
  });
  const { sources } = await runSearch('  Faster & whisper  ', { sources: ['arxiv', 'openalex', 'crossref', 'europepmc'] });
  const arxiv = sources.find((s) => s.source === 'arxiv');
  assert.equal(arxiv.queryPlanned, 'all:"Faster" AND all:"whisper"');
  assert.equal(arxiv.queryPlan.syntax, 'arxiv-all-terms');
  assert.equal(arxiv.queryPlan.raw, '  Faster & whisper  ');
  const arxivUrl = new URL(requests.find((u) => u.startsWith('https://export.arxiv.org/api/query')));
  assert.equal(arxivUrl.searchParams.get('search_query'), 'all:"Faster" AND all:"whisper"');
  const oaUrl = new URL(requests.find((u) => u.startsWith('https://api.openalex.org/works')));
  assert.equal(oaUrl.searchParams.get('search'), 'Faster & whisper');
  const epmcUrl = new URL(requests.find((u) => u.startsWith('https://www.ebi.ac.uk/europepmc')));
  assert.equal(epmcUrl.searchParams.get('query'), 'Faster & whisper');
  for (const env of sources) {
    assert.equal(env.queryPlan.version, QUERY_PLAN_VERSION);
    assert.equal(env.queryRaw, '  Faster & whisper  ');
  }
});

/* ------------------------------ fusion provenance ------------------------------ */

test('dedupe keeps per-source rank, field attribution and metadata conflicts', () => {
  const envs = [
    { source: 'openalex', queryPlanned: 'all:"x"', hits: [{ source: 'openalex', sourceId: 'W1', doi: '10.1/x', title: 'A Paper', authors: ['A Smith'], year: 2020, venue: 'J One', isRetracted: false }] },
    { source: 'crossref', queryPlanned: 'all:"x"', hits: [{ source: 'crossref', sourceId: 'cr1', doi: '10.1/x', title: 'A Preprint Paper!', authors: ['A Smith'], year: 2021, venue: 'J One', abstract: 'crs abs', isRetracted: true }] },
  ];
  const d = dedupeHits(envs);
  assert.equal(d.hits.length, 1);
  const h = d.hits[0];
  assert.deepEqual(h.retrievedFrom.map((m) => [m.source, m.rank]), [['openalex', 1], ['crossref', 1]]);
  assert.ok(h.retrievedFrom.every((m) => m.queryPlanned === 'all:"x"'));
  assert.equal(h.fieldSources.title, 'openalex');
  assert.equal(h.fieldSources.abstract, 'crossref');
  assert.equal(h.fieldSources.isRetracted, 'crossref');
  assert.equal(h.abstract, 'crs abs');
  assert.equal(h.isRetracted, true, 'retraction flag is monotonic and never dropped from a later source');
  const fields = h.metadataConflicts.map((c) => c.field).sort();
  assert.deepEqual(fields, ['isRetracted', 'title', 'year']);
  const titleConflict = h.metadataConflicts.find((c) => c.field === 'title');
  assert.equal(titleConflict.kept.source, 'openalex');
  assert.equal(titleConflict.other.source, 'crossref');
});

/* ------------------------------ retrieval plan ------------------------------ */

test('role plans expand to complementary platforms and enforce the cap', () => {
  const all = planPlatformSearch({ roles: ['code', 'talks'] });
  assert.deepEqual(all.platforms, ['github', 'youtube', 'bilibili', 'vimeo']);
  assert.equal(all.platforms.length, MAX_FANOUT_PLATFORMS);

  const capped = planPlatformSearch({ roles: ['talks', 'clips'] });
  assert.deepEqual(capped.platforms, ['youtube', 'bilibili', 'vimeo', 'douyin']);
  assert.deepEqual(capped.dropped, [{ platform: 'tiktok', origin: 'role:clips', reason: 'plan-limit' }]);
  assert.ok(capped.warnings.some((w) => w.includes('only the first')));

  const filtered = planPlatformSearch({ platforms: ['wechat', 'web', 'bogus', 'twitter', 'github'] });
  assert.deepEqual(filtered.platforms, ['x', 'github']);
  assert.deepEqual(filtered.dropped.map((d) => [d.platform, d.reason]), [
    ['wechat', 'read-only-by-url'], ['web', 'not-a-search-platform'], ['bogus', 'unknown-or-unsupported-platform'],
  ]);

  assert.deepEqual(Object.keys(RETRIEVAL_ROLES), ['code', 'talks', 'clips', 'discourse']);
  assert.deepEqual(planPlatformSearch({ roles: ['nope'] }).platforms, []);
});

test('mapWithConcurrency preserves order and respects its limit', async () => {
  let active = 0; let peak = 0;
  const order = [];
  const out = await mapWithConcurrency([30, 5, 20, 1], 1, async (ms) => {
    active += 1; peak = Math.max(peak, active); order.push(ms);
    await new Promise((resolve) => setTimeout(resolve, ms));
    active -= 1;
    return ms;
  });
  assert.deepEqual(out, [30, 5, 20, 1]);
  assert.equal(peak, 1);
  assert.deepEqual(order, [30, 5, 20, 1]);

  const out2 = await mapWithConcurrency([10, 10, 10, 10], 2, async (n) => { await new Promise((r) => setTimeout(r, n)); return n * 2; });
  assert.deepEqual(out2, [20, 20, 20, 20]);
});

test('aggregateFanoutStatus handles ok/partial/empty/failed mixes', () => {
  assert.equal(aggregateFanoutStatus([{ status: 'ok' }, { status: 'ok' }]), 'ok');
  assert.equal(aggregateFanoutStatus([{ status: 'ok' }, { status: 'empty' }]), 'partial');
  assert.equal(aggregateFanoutStatus([{ status: 'empty' }, { status: 'empty' }]), 'empty');
  assert.equal(aggregateFanoutStatus([{ status: 'empty' }, { status: 'login_required' }]), 'partial');
  assert.equal(aggregateFanoutStatus([{ status: 'login_required' }, { status: 'blocked' }]), 'login_required');
  assert.equal(aggregateFanoutStatus([]), 'unsupported');
});

/* ------------------------------ tool integration ------------------------------ */

const OPENALEX_WORK = {
  id: 'https://openalex.org/W123', doi: 'https://doi.org/10.1234/abc', title: 'A Great Paper',
  publication_year: 2020, type: 'article', authorships: [{ author: { display_name: 'A Smith' } }],
  primary_location: { source: { display_name: 'J One' } }, ids: {},
};

test('rd_search returns query plans, fusion diagnostics and provenance-aware records', async (t) => {
  mockFetch(t, (url) => {
    if (url.startsWith('https://api.openalex.org/works')) return jsonOk({ results: [OPENALEX_WORK] });
    if (url.startsWith('https://www.ebi.ac.uk/europepmc/webservices/rest/search')) {
      return jsonOk({ resultList: { result: [{
        id: '34700001', source: 'MED', pmid: '34700001', doi: '10.1234/abc', title: 'A Great Paper, EPMC', authorString: 'Smith A', pubYear: 2020, journalTitle: 'J One', abstractText: 'abs',
      }] } });
    }
    if (url.startsWith('https://export.arxiv.org/api/query')) return new Response('<feed></feed>', { status: 200 });
    return new Response('not found', { status: 404 });
  });
  const { call, tools } = await setup(t);
  const s = await call('rd_search', { op: 'search', query: 'great paper', sources: ['openalex', 'europepmc', 'arxiv'] });
  assert.equal(s.status, 'ok');
  assert.equal(s.records.length, 1);
  assert.deepEqual(s.queryPlan.sources.map((p) => p.source), ['openalex', 'europepmc', 'arxiv']);
  assert.equal(s.queryPlan.sources.find((p) => p.source === 'arxiv').planned, 'all:"great" AND all:"paper"');
  assert.equal(s.fusion.retrievedHits, 2);
  assert.equal(s.fusion.mergedDuplicates, 1);
  assert.equal(s.fusion.metadataConflicts, 1);
  assert.equal(s.records[0].fieldSources.abstract, 'europepmc');
  assert.deepEqual(s.records[0].retrievedFrom.map((m) => m.source), ['openalex', 'europepmc']);
  assert.equal(s.records[0].metadataConflicts[0].field, 'title');
  assert.equal(s.emptyState, undefined);

  const log = JSON.parse(await fs.readFile(s.log, 'utf8'));
  const arxivLine = log.find((l) => l.source === 'arxiv');
  assert.equal(arxivLine.query_planned, 'all:"great" AND all:"paper"');
  assert.equal(arxivLine.query_plan.syntax, 'arxiv-all-terms');
  assert.equal(new Set(log.map((l) => l.strategy_hash)).size, 1);
  const cached = JSON.parse(await fs.readFile(s.cache, 'utf8'));
  assert.equal(cached.queryPlan.version, QUERY_PLAN_VERSION);
  const rendered = tools.get('rd_search').output.render({}, s)[0].text;
  assert.ok(rendered.includes('检索词计划 arxiv: all:"great" AND all:"paper"'));
  assert.ok(rendered.includes('融合：原始 2 条'));
});

test('rd_search empty result reports a no-match emptyState (not described as evidence absence)', async (t) => {
  mockFetch(t, (url) => {
    if (url.startsWith('https://api.openalex.org/works')) return jsonOk({ results: [] });
    return new Response('not found', { status: 404 });
  });
  const { call } = await setup(t);
  const s = await call('rd_search', { op: 'search', query: 'zzzz-no-such-topic', sources: ['openalex'] });
  assert.equal(s.records.length, 0);
  assert.equal(s.emptyState.kind, 'no-match');
  assert.ok(s.notes.some((n) => n.includes('没有匹配')));
});

test('rd_retrieve fan-out: explicit platforms are bounded, wechat is dropped honestly, GitHub runs via REST', async (t) => {
  const requests = mockFetch(t, (url) => {
    if (url.startsWith('https://api.github.com/search/repositories')) {
      return jsonOk({ total_count: 1, incomplete_results: false, items: [{
        full_name: 'Octo/Whisper', html_url: 'https://github.com/Octo/Whisper', description: 'fixture', stargazers_count: 5, forks_count: 2,
        language: 'JavaScript', owner: { login: 'Octo' }, created_at: '2020-01-01T00:00:00Z',
      }] });
    }
    return new Response('not found', { status: 404 });
  });
  const { call, tools } = await setup(t);
  const r = await call('rd_retrieve', { mode: 'search', platforms: ['github', 'wechat', 'bogus'], query: 'whisper', maxResults: 2 });
  assert.equal(r.status, 'ok');
  assert.equal(r.platform, 'multi');
  assert.equal(r.engine, 'multi-platform-plan');
  assert.deepEqual(r.plan.platforms, ['github']);
  assert.deepEqual(r.plan.dropped.map((d) => [d.platform, d.reason]), [['wechat', 'read-only-by-url'], ['bogus', 'unknown-or-unsupported-platform']]);
  assert.equal(r.results.length, 1);
  assert.equal(r.results[0].platform, 'github');
  assert.equal(r.results[0].status, 'ok');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].provenanceGrade, 'official-api');
  assert.ok(r.notes.some((n) => n.includes('不是跨平台混合排名')));
  assert.ok(requests.some((u) => u.startsWith('https://api.github.com/search/repositories')));
  const rendered = tools.get('rd_retrieve').output.render({}, r)[0].text;
  assert.ok(rendered.includes('rd_retrieve(search-plan): ok'));
  assert.ok(rendered.includes('【github】ok'));

  const d = await call('rd_retrieve', { mode: 'discovery' });
  assert.deepEqual(d.roles.map((x) => x.id), ['code', 'talks', 'clips', 'discourse']);
  assert.equal(d.fanout.maxPlatforms, MAX_FANOUT_PLATFORMS);
});

test('rd_retrieve fan-out keeps per-platform status when one channel succeeds and another is gated', async (t) => {
  mockFetch(t, (url) => {
    if (url.startsWith('https://api.github.com/search/repositories')) {
      return jsonOk({ total_count: 1, incomplete_results: false, items: [{
        full_name: 'Octo/Whisper', html_url: 'https://github.com/Octo/Whisper', description: 'fixture', stargazers_count: 5, forks_count: 2,
        language: 'JavaScript', owner: { login: 'Octo' }, created_at: '2020-01-01T00:00:00Z',
      }] });
    }
    return new Response('not found', { status: 404 });
  });
  const { call } = await setup(t);
  const r = await call('rd_retrieve', { mode: 'search', platforms: ['github', 'youtube'], scope: 'public', query: 'whisper', maxResults: 1 });
  assert.equal(r.status, 'partial');
  assert.deepEqual(r.results.map((x) => [x.platform, x.status]), [['github', 'ok'], ['youtube', 'login_required']]);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].platform, 'github');
  assert.equal(r.errors.length, 1);
  assert.equal(r.errors[0].platform, 'youtube');
  assert.equal(r.plan.ordering, 'platform-plan-order (concatenated, not cross-platform ranked)');
});
