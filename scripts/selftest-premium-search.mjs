/**
 * premium-search 自检：用假 fetch 验证字段解析（不依赖 key/网络），
 * 再用 _keys.local.env 里的真实 key 跑 live 调用（RD_LIVE=1 或 key 存在时）。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  searchWos,
  searchSpringer,
  searchElsevier,
  WOS_ENDPOINT,
  SPRINGER_OA_ENDPOINT,
  ELSEVIER_SCOPUS_ENDPOINT,
} from '../packages/adapters/src/premium-search.js';

let passed = 0;
const failures = [];
let currentSection = '';
const section = (name) => { currentSection = name; console.log(`\n[${name}]`); };
const ok = (label, cond, detail) => {
  if (cond) { passed += 1; console.log(`  PASS  ${label}`); }
  else { failures.push(`${currentSection}/${label}: ${detail ?? ''}`); console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};
const eq = (label, a, b) => ok(label, a === b, `expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);

const fakeFetch = (handler) => async (url, opts) => ({
  ok: true,
  status: 200,
  json: async () => handler(url, opts),
  text: async () => '',
});

/* ------------------------------- 1. WoS ------------------------------- */
section('1. WoS');
{
  const seen = {};
  const data = {
    hits: [{
      uid: 'WOS:0001',
      title: 'A SAR jamming paper',
      names: { authors: [{ displayName: 'Zhang, S.' }, { displayName: 'Li, Y.' }] },
      identifiers: { doi: '10.1109/x.2020.1' },
      source: { sourceTitle: 'IEEE TGRS', publishYear: 2020 },
      citations: { db: 'WOS', count: 65 },
    }],
  };
  const f = fakeFetch((url, opts) => {
    seen.url = url; seen.headers = opts.headers; return data;
  });
  const r = await searchWos({ query: 'sar jamming', apiKey: 'k', fetchImpl: f });
  eq('uses /v1/documents endpoint', seen.url.startsWith(WOS_ENDPOINT), true);
  eq('sends X-ApiKey header', seen.headers['X-ApiKey'], 'k');
  eq('query uses TS=(...)', decodeURIComponent(seen.url).includes('TS=(sar jamming)'), true);
  eq('title parsed', r.records[0].title, 'A SAR jamming paper');
  eq('authors parsed', r.records[0].authors.join(';'), 'Zhang, S.;Li, Y.');
  eq('year parsed', r.records[0].year, '2020');
  eq('venue parsed', r.records[0].venue, 'IEEE TGRS');
  eq('doi parsed', r.records[0].doi, '10.1109/x.2020.1');
  eq('★ citations from citations.count, not timesCited', r.records[0].citations, 65);
  const noKey = await searchWos({ query: 'x', apiKey: '', fetchImpl: f });
  eq('no key => honest skip, no fetch', noKey.records.length, 0);
}

/* ----------------------------- 2. Springer ----------------------------- */
section('2. Springer');
{
  const seen = {};
  const data = {
    resultTotal: 1234,
    records: [{
      title: 'An OA radar paper',
      creators: [{ fullName: 'Wang, J.' }],
      publicationDate: '2023-05-01',
      publicationName: 'Remote Sensing',
      doi: '10.3390/rs1501',
      url: [{ format: 'pdf', value: 'https://link.springer.com/content/pdf/x.pdf' }],
      abstract: 'Open access abstract.',
    }],
  };
  const f = fakeFetch((url) => { seen.url = url; return data; });
  const r = await searchSpringer({ query: 'radar', apiKey: 'oa-key', variant: 'oa', fetchImpl: f });
  eq('uses OA endpoint', seen.url.startsWith(SPRINGER_OA_ENDPOINT), true);
  eq('api_key is in URL params', seen.url.includes('api_key=oa-key'), true);
  eq('total parsed', r.total, 1234);
  eq('title parsed', r.records[0].title, 'An OA radar paper');
  eq('author parsed', r.records[0].authors[0], 'Wang, J.');
  eq('year parsed', r.records[0].year, '2023');
  eq('pdfUrl parsed', r.records[0].pdfUrl, 'https://link.springer.com/content/pdf/x.pdf');
  eq('note marks OA-only', /OA/.test(r.note), true);
}

/* ---------------------------- 3. Elsevier ---------------------------- */
section('3. Elsevier');
{
  const seen = {};
  const data = {
    'search-results': {
      'opensearch:totalResults': '8638',
      entry: [{
        'dc:title': 'A review on SAR',
        'dc:creator': [{ authname: 'Chen, X.' }],
        'prism:coverDate': '2021-03-01',
        'prism:publicationName': 'Remote Sensing',
        'prism:doi': '10.1016/j.rse.2021.1',
        'citedby-count': '42',
      }],
    },
  };
  const f = fakeFetch((url, opts) => { seen.url = url; seen.headers = opts.headers; return data; });
  const r = await searchElsevier({ query: 'synthetic aperture radar', apiKey: 'els-key', fetchImpl: f });
  eq('uses Scopus endpoint', seen.url.startsWith(ELSEVIER_SCOPUS_ENDPOINT), true);
  eq('sends X-ELS-APIKey header', seen.headers['X-ELS-APIKey'], 'els-key');
  eq('total parsed', r.total, 8638);
  eq('title parsed', r.records[0].title, 'A review on SAR');
  eq('author parsed', r.records[0].authors[0], 'Chen, X.');
  eq('year parsed', r.records[0].year, '2021');
  eq('citations parsed', r.records[0].citations, 42);
}

/* ---------------------- 4. 错误不泄漏 key ---------------------- */
section('4. errors never leak key');
{
  const f = async () => ({ ok: false, status: 403, text: async () => 'not authorized for Open Access endpoint' });
  let err;
  try { await searchSpringer({ query: 'x', apiKey: 'SUPER_SECRET', fetchImpl: f }); }
  catch (e) { err = e; }
  ok('throws on 403', Boolean(err));
  ok('error message has no key', err && !String(err.message).includes('SUPER_SECRET'), err?.message);
}

/* ------------------------- 5. live（有 key 才跑） ------------------------- */
section('5. live (real keys)');
const keyFile = path.resolve('_keys.local.env');
const keys = {};
if (fs.existsSync(keyFile)) {
  for (const line of fs.readFileSync(keyFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/);
    if (m) keys[m[1]] = m[2];
  }
}
if (keys.WOS_API_KEY) {
  try {
    const r = await searchWos({ query: 'synthetic aperture radar jamming', apiKey: keys.WOS_API_KEY, limit: 2 });
    ok('live WoS returns records', r.records.length > 0, `total=${r.total}`);
    // 只断言形状，不断言具体字段值：citations 随响应波动（实测 65 / 1 / 缺失都有），
    // 解析正确性已由第 1 节的 mock（citations.count=65 → 65）覆盖。
    // 拿易变的上游数据做断言，正是 VERIFICATION.md 警告的"用 API 当测试判据"。
    ok('live WoS records have stable shape',
      r.records.every((x) => typeof x.title === 'string' && typeof x.doi === 'string' && 'citations' in x));
  } catch (e) { ok('live WoS', false, e.message); }
} else console.log('  SKIP  live WoS (no key)');

if (keys.SPRINGER_OA_API_KEY || keys.SPRINGER_API_KEY) {
  try {
    const r = await searchSpringer({ query: 'radar', apiKey: keys.SPRINGER_OA_API_KEY || keys.SPRINGER_API_KEY, variant: 'oa', limit: 2 });
    ok('live Springer OA returns records', r.records.length > 0, `total=${r.total}`);
  } catch (e) { ok('live Springer OA', false, e.message); }
} else console.log('  SKIP  live Springer (no key)');

if (keys.ELSEVIER_API_KEY) {
  try {
    const r = await searchElsevier({ query: 'synthetic aperture radar', apiKey: keys.ELSEVIER_API_KEY, limit: 2 });
    ok('live Elsevier returns records', r.records.length > 0, `total=${r.total}`);
    ok('live Elsevier total is positive', r.total > 0);
  } catch (e) { ok('live Elsevier', false, e.message); }
} else console.log('  SKIP  live Elsevier (no key)');

console.log('\n────────────────────────────────────────────────────────────');
if (failures.length === 0) console.log(`PASS  ${passed} checks, 0 failed`);
else { console.log(`FAIL  ${passed} passed, ${failures.length} failed`); for (const f of failures) console.log('  · ' + f); process.exitCode = 1; }
