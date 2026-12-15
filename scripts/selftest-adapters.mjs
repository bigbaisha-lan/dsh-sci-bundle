/**
 * 检索与知识库自检。
 *
 * 分成两组：
 *   - **离线**（不需要网络）：去重、分词、切段、排序、统计。
 *     这些是纯逻辑，必须每次 CI 都跑。
 *   - **联机**（可选）：真实调用三家 API。
 *     默认跳过，设 RD_LIVE=1 才跑——CI 不能依赖外网，
 *     但开发时需要能验证"API 形状有没有变"。
 *
 * 运行：
 *   node scripts/selftest-adapters.mjs
 *   RD_LIVE=1 node scripts/selftest-adapters.mjs
 */

import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';

import { createSearchLog, dedupe, SEARCH_SOURCE_IDS } from '../packages/adapters/src/search.js';
import {
  READ_LEVELS,
  chunkText,
  importSources,
  ingestFullText,
  libraryProfile,
  rankPassages,
  recordsToSourceInputs,
  tokenise,
} from '../packages/adapters/src/library.js';
import { openLedger } from '../packages/core/src/ledger.js';

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log(`\n[${name}]`);
}

function ok(label, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failures.push({ section: currentSection, label, detail });
    console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}

function eq(label, actual, expected) {
  ok(label, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/* ============================================================ 1. 检索日志 */

section('1. search log');

const log = createSearchLog({ question: 'X 材料的氧化行为', queries: ['ceramic oxidation'] });
eq('three sources are searched by default', log.sources.length, 3);
ok('the log gets an id', typeof log.id === 'string' && log.id.startsWith('qry_'));
eq('hits start empty', Object.keys(log.hits).length, 0);
eq('the log records the question', log.question, 'X 材料的氧化行为');
ok('a timestamp is stamped', typeof log.at === 'string' && log.at.includes('T'));
eq('source ids are the three we implement', SEARCH_SOURCE_IDS.join(','), 'openalex,crossref,arxiv');

/* ================================================================ 2. 去重 */

section('2. dedupe across sources');

const sameDoi = dedupe([
  { source: 'openalex', externalId: 'W1', doi: '10.1/abc', title: 'Paper A', year: 2020, authors: [], citations: 10, abstract: '', foundIn: ['openalex'] },
  { source: 'crossref', externalId: 'x', doi: '10.1/ABC', title: 'Paper A', year: 2020, authors: [], citations: 5, abstract: 'abs', foundIn: ['crossref'] },
]);
eq('the same DOI collapses to one record', sameDoi.unique.length, 1);
eq('the duplicate is counted', sameDoi.duplicates, 1);
eq('both sources are remembered', sameDoi.unique[0].foundIn.length, 2);
eq('the higher citation count wins', sameDoi.unique[0].citations, 10);
eq('the missing abstract is filled in', sameDoi.unique[0].abstract, 'abs');

// 无 DOI 时按标题+年份
const sameTitle = dedupe([
  { source: 'arxiv', externalId: '2401.1', doi: '', title: 'Deep Learning for X', year: 2024, authors: [], citations: 0, abstract: '', foundIn: ['arxiv'] },
  { source: 'openalex', externalId: 'W2', doi: '', title: 'deep  learning for x.', year: 2025, authors: [], citations: 3, abstract: '', foundIn: ['openalex'] },
]);
eq('normalised titles merge within one year', sameTitle.unique.length, 1);

// 不同标题不能合并
const different = dedupe([
  { source: 'openalex', externalId: 'W3', doi: '10.1/a', title: 'Alpha', year: 2020, authors: [], citations: 0, abstract: '', foundIn: [] },
  { source: 'openalex', externalId: 'W4', doi: '10.1/b', title: 'Beta', year: 2020, authors: [], citations: 0, abstract: '', foundIn: [] },
]);
eq('different papers stay separate', different.unique.length, 2);

// 同标题但年份差很多：不能合并（可能是同名不同文）
const farYear = dedupe([
  { source: 'openalex', externalId: 'W5', doi: '', title: 'Same Title', year: 2001, authors: [], citations: 0, abstract: '', foundIn: [] },
  { source: 'openalex', externalId: 'W6', doi: '', title: 'Same Title', year: 2024, authors: [], citations: 0, abstract: '', foundIn: [] },
]);
eq('the same title 23 years apart is not merged', farYear.unique.length, 2);

// 无标题记录不能丢
const noTitle = dedupe([
  { source: 'crossref', externalId: 'z1', doi: '', title: '', year: null, authors: [], citations: 0, abstract: '', foundIn: [] },
]);
eq('a record without a title survives', noTitle.unique.length, 1);

/* ============================================================ 3. 记录转换 */

section('3. record to source input');

const inputs = recordsToSourceInputs([{
  source: 'arxiv',
  externalId: 'http://arxiv.org/abs/2401.12345v2',
  doi: '',
  title: 'A preprint',
  year: 2024,
  authors: ['Zhang, S.', 'Li, M.'],
  venue: 'arXiv',
  abstract: 'We study things.',
  citations: 0,
  oaUrl: 'http://arxiv.org/abs/2401.12345v2',
  type: 'preprint',
  language: 'en',
  foundIn: ['arxiv', 'openalex'],
}], { queryId: 'qry_test' });

const input = inputs[0];
eq('the kind is paper', input.kind, 'paper');
eq('the arxiv id is extracted without the version', input.identifiers.arxiv, '2401.12345');
eq('the query id is carried into provenance', input.provenance.queryId, 'qry_test');
eq('the read level is indexed when an abstract exists', input.searchProvenance.readLevel, 'indexed');
eq('authors survive', input.meta.authors.length, 2);

const noAbstract = recordsToSourceInputs([{ source: 'crossref', externalId: '', doi: '10.1/x', title: 'T', year: 2020, authors: [], venue: null, abstract: '', citations: 0, oaUrl: null, type: null, language: null, foundIn: ['crossref'] }]);
eq('a record without an abstract is only a stub', noAbstract[0].searchProvenance.readLevel, 'stub');

/* ============================================================ 4. 分词 */

section('4. tokenising');

const zhTokens = tokenise('氧化行为与温度梯度');
ok('chinese is split into bigrams', zhTokens.includes('氧化') && zhTokens.includes('化行'), JSON.stringify(zhTokens.slice(0, 6)));
const enTokens = tokenise('XRD peak at 34.2 degrees');
ok('latin words are kept', enTokens.includes('xrd') && enTokens.includes('peak'));
ok('numbers are kept', enTokens.includes('34.2') || enTokens.includes('34'));
ok('mixed text yields both', tokenise('用 XRD 测峰位').length > 2);
eq('empty text yields no tokens', tokenise('').length, 0);

/* ============================================================ 5. 切段 */

section('5. chunking');

const article = [
  'Introduction paragraph one. It introduces the problem.',
  'Second paragraph explains the method used in this study. It is long enough.',
  'Third paragraph reports results with numbers: 34.2 degrees and 3.16 A.',
].join('\n\n');

const chunks = chunkText(article, { minChars: 10 });
ok('paragraphs become chunks', chunks.length >= 3, `got ${chunks.length}`);
ok('every chunk has a char range', chunks.every((c) => Number.isInteger(c.charStart) && c.charEnd > c.charStart));
ok('chunks are ordered', chunks.every((c, i) => i === 0 || c.charStart >= chunks[i - 1].charStart));

// PDF 断字要接回去
const hyphenated = chunkText('The infor-\nmation is clear.\n\nAnother paragraph here for testing.', { minChars: 5 });
ok('hyphenated line breaks are repaired', hyphenated[0].text.startsWith('The information'), hyphenated[0].text);

// 极短段落被丢弃
const tiny = chunkText('ok\n\nThis is a real paragraph that should survive the filter.', { minChars: 20 });
eq('too-short fragments are dropped', tiny.length, 1);

// 长段落被拆
const long = 'A'.repeat(50) + '. ' + 'B'.repeat(50) + '. ' + 'C'.repeat(50) + '.';
const longChunks = chunkText(`${long}\n\nshort paragraph here to keep it valid for the filter`, { targetChars: 100, minChars: 10 });
ok('a long paragraph is split into several chunks', longChunks.length >= 2, `got ${longChunks.length}`);

/* ============================================================ 6. 排序 */

section('6. ranking');

const corpus = [
  { id: 'p1', content: 'The XRD pattern shows a sharp peak at 34.2 degrees.', locator: {} },
  { id: 'p2', content: 'Sintering temperature affects grain growth significantly.', locator: {} },
  { id: 'p3', content: 'We measured the XRD peak positions for all samples.', locator: {} },
  { id: 'p4', content: 'Unrelated content about something else entirely.', locator: {} },
];
const ranked = rankPassages(corpus, 'XRD peak');
ok('relevant passages are returned', ranked.length >= 2, `got ${ranked.length}`);
ok('the most relevant one ranks first', ranked[0].id === 'p1' || ranked[0].id === 'p3', ranked[0]?.id);
ok('irrelevant content is excluded', !ranked.some((r) => r.id === 'p4'));
ok('a snippet is produced', typeof ranked[0].snippet === 'string' && ranked[0].snippet.length > 0);
eq('an empty query returns nothing', rankPassages(corpus, '').length, 0);
eq('an empty corpus returns nothing', rankPassages([], 'XRD').length, 0);

// 中文检索
const zhRanked = rankPassages(
  [
    { id: 'z1', content: '氧化行为受温度影响显著，温度梯度导致应力集中。', locator: {} },
    { id: 'z2', content: '这种方法完全无关，讲的是另一件事。', locator: {} },
  ],
  '氧化 温度',
);
ok('chinese queries work', zhRanked.length >= 1 && zhRanked[0].id === 'z1', JSON.stringify(zhRanked.map((r) => r.id)));

/* ================================================== 7. 台账集成（真 IO） */

section('7. ledger integration');

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-adapters-'));
const ledger = await openLedger(path.join(tmpRoot, 'kb'));

const batch = await importSources(ledger, [
  { kind: 'paper', title: 'Paper One', identifiers: { doi: '10.1/one' } },
  { kind: 'paper', title: 'Paper Two', identifiers: { doi: '10.1/two' } },
  { kind: 'paper', title: 'Paper One', identifiers: { doi: '10.1/ONE' } },
]);
eq('two are created', batch.created, 2);
eq('the duplicate is merged', batch.merged, 1);

// 二次导入相同数据：全部 merge，不新建
const again = await importSources(ledger, [
  { kind: 'paper', title: 'Paper One', identifiers: { doi: '10.1/one' } },
]);
eq('re-importing creates nothing', again.created, 0);
eq('re-importing merges', again.merged, 1);
eq('the ledger still holds two sources', (await ledger.listSources()).length, 2);

// 标题相同但 DOI 不同：不合并
const byTitle = await importSources(ledger, [
  { kind: 'paper', title: 'Paper One', identifiers: { doi: '10.1/three' } },
]);
eq('a different DOI is a different paper even with the same title', byTitle.created, 1);

// 但库里那条若没有强标识符，就必须被合并补全（这是"扩建"的正当场景）
const incomplete = await importSources(ledger, [
  { kind: 'paper', title: 'Only A Title Here' },
]);
eq('a title-only record is created', incomplete.created, 1);
const completing = await importSources(ledger, [
  { kind: 'paper', title: 'Only A Title Here', identifiers: { doi: '10.1/completed' } },
]);
eq('a later record with an identifier completes the incomplete one', completing.created, 0);
eq('and it is counted as merged', completing.merged, 1);

const firstSource = (await ledger.listSources())[0];
const ingest = await ingestFullText(ledger, {
  sourceId: firstSource.id,
  text: 'First paragraph of the full text is here and long enough.\n\nSecond paragraph continues the discussion with more detail.',
});
eq('full text becomes passages', ingest.passages, 2);
eq('no passage is skipped', ingest.skipped, 0);

const passages = await ledger.listPassages({ sourceId: firstSource.id });
ok('passages use charRange locators', passages.every((p) => p.locator.kind === 'charRange'));

/* ============================================================ 8. 库画像 */

section('8. library profile');

const profile = await libraryProfile(ledger);
eq('the profile counts sources', profile.totals.sources, 4);
ok('the profile counts passages', profile.totals.passages >= 2);
ok('read levels are bucketed', typeof profile.byLevel.read === 'number');
ok('roles are bucketed', typeof profile.byRole.unset === 'number');
eq('no roles assigned yet', profile.byRole.unset, 4);
eq('tension reports no roles', profile.tension.verdict, 'no-roles');
eq('readiness is shallow with one read paper', profile.readiness.ready, 'shallow');

const emptyLedger = await openLedger(path.join(tmpRoot, 'kb2'));
const emptyProfile = await libraryProfile(emptyLedger);
eq('an empty library is not ready', emptyProfile.readiness.ready, false);
eq('an empty library says it is empty', emptyProfile.readiness.reason, '库是空的');

await fs.rm(tmpRoot, { recursive: true, force: true });

/* ========================================================== 9. 联机（可选） */

section('9. live APIs (RD_LIVE=1 to enable)');

if (process.env.RD_LIVE === '1') {
  const { search } = await import('../packages/adapters/src/search.js');
  const result = await search({ query: 'ceramic sintering', limit: 5 });
  ok('live search returns records', result.records.length > 0, `${result.records.length} records`);
  ok('records carry a source', result.records.every((r) => typeof r.source === 'string'));
  ok('at least one record has an abstract', result.records.some((r) => r.abstract !== ''));
  ok('at least one record has a year', result.records.some((r) => Number.isInteger(r.year)));
  ok('the log records hits', Object.keys(result.log.hits).length > 0);
  console.log(`  (sources used: ${Object.keys(result.log.hits).join(', ')})`);
  console.log(`  (dedupe removed ${result.log.duplicates})`);
  for (const f of result.failures) console.log(`  (source failed: ${f.source} — ${f.message})`);
} else {
  console.log('  SKIP  set RD_LIVE=1 to call the real APIs');
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
