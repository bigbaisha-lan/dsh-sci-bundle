/**
 * 按期刊系统检索与引文追溯 —— 真实联机验证。
 *
 * ## 这个脚本验证的是"能力是否存在"，不是"代码是否自洽"
 *
 * 我上一轮承认过：功能一叫"全面检索"是过度宣称。
 * 这个脚本就是那条宣称要过的关：
 *
 *   1. 能不能按 ISSN 定向查一本期刊
 *   2. 能不能报告每本刊的覆盖率（含失败与无命中）
 *   3. 能不能做引文前向/后向追溯
 *   4. 清单来源是否被如实分开（manual / derived / builtin）
 *
 * 全部走真实网络。网络不通时报错而不是假装通过。
 *
 * 运行：node scripts/selftest-journals.mjs
 */

import {
  BUILTIN_JOURNALS,
  buildJournalList,
  deriveJournalsFromTopic,
  groupJournalsByTopic,
  journalCoverage,
  normaliseIssns,
} from '../packages/adapters/src/journals.js';
import { searchJournals, snowball } from '../packages/adapters/src/search.js';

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

/* ====================================================== 1. ISSN 规范化 */

section('1. issn normalisation');

eq('a dashed issn passes through', normaliseIssns(['0196-2892'])[0], '0196-2892');
eq('an undashed issn gains its dash', normaliseIssns(['01962892'])[0], '0196-2892');
eq('lowercase x is uppercased', normaliseIssns(['1558-057x'])[0], '1558-057X');
eq('spaces are stripped', normaliseIssns([' 0196 2892 '])[0], '0196-2892');
eq('a short value is rejected', normaliseIssns(['0196-289']).length, 0);
eq('an empty value is rejected', normaliseIssns(['']).length, 0);
eq('a non-string is rejected', normaliseIssns([null]).length, 0);
ok('duplicates collapse', normaliseIssns(['0196-2892', '01962892']).length === 1);

/* ====================================================== 2. 清单合并 */

section('2. journal list merge');

const merged = buildJournalList([
  {
    source: 'manual',
    journals: [{ title: 'My TGRS', issn: ['0196-2892'], source: 'manual' }],
  },
  {
    source: 'derived',
    journals: [{ title: 'IEEE TGRS (derived)', issn: ['0196-2892'], source: 'derived' }],
  },
]);
eq('a duplicate issn merges', merged.journals.length, 1);
eq('the higher-trust title wins', merged.journals[0].title, 'My TGRS');
eq('the higher-trust source wins', merged.journals[0].source, 'manual');
ok('the lower-trust title is kept as an alias',
  merged.journals[0].aliases.includes('IEEE TGRS (derived)'),
  JSON.stringify(merged.journals[0].aliases));
eq('the merge is counted', merged.duplicatesMerged, 1);

// 使用者清单优先于内置清单——这是核心规矩
const manualOverBuiltin = buildJournalList([
  { source: 'manual', journals: [{ title: '只有这一本', issn: ['0196-2892'], source: 'manual' }] },
  { source: 'builtin', journals: BUILTIN_JOURNALS },
]);
eq('a manual list does not get silently unioned with builtins',
  manualOverBuiltin.journals.length, BUILTIN_JOURNALS.length);
ok('the manual entry keeps its source',
  manualOverBuiltin.journals.find((j) => j.issn[0] === '0196-2892')?.source === 'manual');

ok('builtins are all marked builtin',
  BUILTIN_JOURNALS.every((j) => j.source === 'builtin'));
ok('every builtin carries a note explaining why it is there',
  BUILTIN_JOURNALS.every((j) => typeof j.note === 'string' && j.note.length > 4));

/* ====================================================== 3. 覆盖率报告 */

section('3. coverage report');

const coverage = journalCoverage(
  [
    { title: 'A', issn: ['1111-1111'], source: 'manual', scope: 'x' },
    { title: 'B', issn: ['2222-2222'], source: 'manual', scope: 'x' },
    { title: 'C', issn: ['3333-3333'], source: 'builtin', scope: 'x' },
  ],
  {
    '1111-1111': { hits: 10, error: null, yearRange: { from: 2010, to: 2024 } },
    '2222-2222': { hits: 0, error: null, yearRange: null },
    '3333-3333': { hits: 0, error: 'HTTP 429', yearRange: null },
  },
);
eq('total counts every journal', coverage.total, 3);
eq('covered counts journals with hits', coverage.covered, 1);
eq('empty counts journals with no hits', coverage.empty, 1);
eq('failed counts journals that errored', coverage.failed, 1);
eq('hits are summed', coverage.totalHits, 10);
ok('failures are visible, not silently dropped', coverage.failed > 0);
ok('the caveat explains that empty does not mean absent',
  typeof coverage.caveat === 'string' && coverage.caveat.includes('不代表'));
ok('sources are reported separately',
  coverage.bySource.manual.total === 2 && coverage.bySource.builtin.total === 1,
  JSON.stringify(coverage.bySource));

/* ============================================ 4. 真实网络：按期刊检索 */

section('4. live · journal-targeted search');

// 用 TGRS（ISSN 0196-2892）真查一次
const TGRS = { title: 'IEEE TGRS', issn: ['0196-2892'], source: 'manual', scope: 'sar-radar', note: 'test' };

let journalResult = null;
try {
  journalResult = await searchJournals({
    query: 'jamming',
    journals: [TGRS],
    perJournal: 5,
    titleOnly: true,
    onProgress: (m) => console.log(`    ${m}`),
  });
  ok('journal search runs against the real API', true);
} catch (error) {
  ok('journal search runs against the real API', false, String(error?.message ?? error));
}

if (journalResult !== null) {
  ok('it returns records', journalResult.records.length > 0, `${journalResult.records.length}`);
  ok('every record carries its journal ISSN',
    journalResult.records.every((r) => r.journalIssn === '0196-2892'));
  ok('it records per-journal result counts',
    journalResult.results['0196-2892'] !== undefined,
    JSON.stringify(Object.keys(journalResult.results)));
  eq('no journal failed', journalResult.failures.length, 0);

  const coverageLive = journalCoverage([TGRS], journalResult.results);
  eq('live coverage reports the journal as covered', coverageLive.covered, 1);
  ok('live coverage reports hits', coverageLive.totalHits > 0, `${coverageLive.totalHits}`);

  for (const record of journalResult.records.slice(0, 3)) {
    console.log(`    · ${record.title?.slice(0, 70)} (${record.year ?? '?'})`);
  }
}

/* ============================================ 5. 真实网络：引文追溯 */

section('5. live · citation snowball');

// 用一个确定有引用的 SAR 工作做种子
const SEED = 'https://doi.org/10.1109/tgrs.2013.2259178';
let snow = null;
try {
  snow = await snowball({ seed: SEED, direction: 'forward', limit: 5 });
  ok('snowball resolves a DOI seed', snow.ok === true && snow.seedId !== undefined,
    snow.failures?.join('; '));
} catch (error) {
  ok('snowball resolves a DOI seed', false, String(error?.message ?? error));
}

if (snow !== null && snow.ok === true) {
  eq('the seed is resolved to an openalex id', snow.seedId?.startsWith('W'), true, snow.seedId);
  ok('it found the seed title', typeof snow.seedTitle === 'string' && snow.seedTitle !== '');
  console.log(`    seed: ${snow.seedTitle?.slice(0, 60)} → ${snow.seedId}`);
  ok('forward citations are retrieved', Array.isArray(snow.forward) && snow.forward.length > 0,
    `${snow.forward?.length ?? 0} citing works`);
  if (snow.forward.length > 0) {
    console.log(`    ${snow.forward.length} papers cite it, e.g.:`);
    for (const r of snow.forward.slice(0, 2)) console.log(`      · ${r.title?.slice(0, 60)} (${r.year})`);
  }
}

/* ============================== 6. 真实网络：从主题反推期刊 */

section('6. live · derive journals from topic');

let derived = null;
try {
  derived = await deriveJournalsFromTopic({ query: 'polarimetric SAR anti-jamming', sample: 200 });
  ok('topic derivation runs', true);
} catch (error) {
  ok('topic derivation runs', false, String(error?.message ?? error));
}

if (derived !== null) {
  ok('it samples works', derived.sampled > 0, `${derived.sampled}`);
  ok('it produces journal candidates', derived.journals.length > 0, `${derived.journals.length}`);
  ok('every candidate is marked derived',
    derived.journals.every((j) => j.source === 'derived'));
  ok('every candidate carries a hit count',
    derived.journals.every((j) => Number.isInteger(j.hitCount)));
  console.log(`    sampled ${derived.sampled} works → ${derived.journals.length} journals`);
  for (const j of derived.journals.slice(0, 6)) {
    console.log(`      ${String(j.hitCount).padStart(3)} × ${j.title?.slice(0, 60)} (${j.issn[0]})`);
  }
  ok('candidates are sorted by hit count',
    derived.journals.every((j, i) => i === 0 || j.hitCount <= derived.journals[i - 1].hitCount));
}

/* ============================ 7. 真实网络：group_by 服务端聚合 */

section('7. live · group_by aggregation');

/**
 * 这一节验证 group_by —— 从 yy/scholar-kit 的 openalex_client.py 学到的方法。
 *
 * 它的价值：一次请求拿到整个期刊分布，而且命中数是服务端数的，
 * 不是我从采样里推的。这是"清单是否全面"最可靠的证据来源。
 */
let grouped = null;
try {
  grouped = await groupJournalsByTopic({ query: 'polarimetric SAR jamming', groups: 50 });
  ok('group_by runs against the real API', true);
} catch (error) {
  ok('group_by runs against the real API', false, String(error?.message ?? error));
}

if (grouped !== null) {
  ok('it returns journal groups in one request', grouped.journals.length > 5,
    `${grouped.journals.length} groups`);
  ok('every group carries a hit count',
    grouped.journals.every((j) => Number.isInteger(j.hitCount) && j.hitCount > 0));
  ok('every group is marked derived', grouped.journals.every((j) => j.source === 'derived'));
  ok('groups are sorted by hit count',
    grouped.journals.every((j, i) => i === 0 || j.hitCount <= grouped.journals[i - 1].hitCount));

  console.log(`    ${grouped.totalWorks} works → ${grouped.journals.length} sources`);
  for (const j of grouped.journals.slice(0, 8)) {
    console.log(`      ${String(j.hitCount).padStart(4)} × ${j.title.slice(0, 56)}`);
  }

  // 关键的诚实性检查：分组之和往往小于总数（会议论文/预印本无来源登记）
  const ungrouped = grouped.totalWorks - grouped.groupedWorks;
  ok('the ungrouped remainder is computed', Number.isInteger(ungrouped));
  ok('the ungrouped remainder is reported, not hidden', ungrouped >= 0,
    `${ungrouped} works have no registered source`);
  console.log(`    未登记来源的工作：${ungrouped} / ${grouped.totalWorks}`);

  // 这份真实分布里应该出现内置清单没有的刊
  const titles = grouped.journals.map((j) => j.title.toLowerCase()).join(' | ');
  const builtinTitles = BUILTIN_JOURNALS.map((j) => j.title.toLowerCase());
  const notInBuiltin = grouped.journals
    .filter((j) => !builtinTitles.some((b) => j.title.toLowerCase().includes(b) || b.includes(j.title.toLowerCase())))
    .slice(0, 5);
  ok('the data reveals sources the builtin list misses (or matches them all)',
    notInBuiltin.length > 0 || grouped.journals.length <= builtinTitles.length,
    `${notInBuiltin.length} sources not in the builtin list`);
  if (notInBuiltin.length > 0) {
    console.log('    内置清单没有、但真实数据里有的来源（证明内置清单不完整）：');
    for (const j of notInBuiltin) console.log(`      · ${j.title.slice(0, 60)} (${j.hitCount})`);
  }
}

/* ---------------------------------------------------------------- 汇总 */
console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：第 4-6 节走真实网络。它们证明"按期刊检索"与"引文追溯"');
  console.log('     这两个能力确实存在，而不是我在文档里声称存在。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
