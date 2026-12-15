/**
 * 课题感知期刊发现 + 质量过滤测试。
 *
 * 质量样本来自本轮真实 OpenAlex API 返回：
 *   IEEE TGRS: h_index=415, citedness=11.12, is_core=true, listed_in=[ccf-b,...]
 *   某水刊:    h_index=7,   citedness=0.61,  is_core=false, listed_in=[]
 */

import {
  decomposeTopic,
  discoverJournalsForTopic,
  filterByQuality,
  qualityProfile,
  renderJournalDiscovery,
} from '../packages/adapters/src/journal-discovery.js';

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) { currentSection = name; console.log(`\n[${name}]`); }
function ok(label, condition, detail) {
  if (condition) { passed += 1; console.log(`  PASS  ${label}`); }
  else { failures.push({ section: currentSection, label, detail }); console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`); }
}
function eq(label, actual, expected) {
  ok(label, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/* -------------------------------------------------------- 1. 关键词拆解 */

section('1. topic decomposition');

const dec = decomposeTopic({ topic: 'SAR 极化抗干扰 synthetic aperture radar' });
ok('core group exists', dec.groups.some((g) => g.id === 'core'));
const core = dec.groups.find((g) => g.id === 'core');
ok('chinese terms are kept', core.terms.includes('极化抗干扰'), JSON.stringify(core.terms));
ok('english terms are kept', core.terms.includes('SAR'));
ok('acronym expansion exists', dec.groups.some((g) => g.id === 'expanded'));
const expanded = dec.groups.find((g) => g.id === 'expanded');
ok('SAR expands to full form', expanded.terms.includes('synthetic aperture radar'), JSON.stringify(expanded.terms));
ok('queries are generated', dec.groups.every((g) => g.queries.length > 0));
ok('notes disclose the method', dec.notes.length > 0);

const withSyn = decomposeTopic({
  topic: '极化抗干扰',
  synonyms: { 抗干扰: ['anti-jamming', 'interference suppression'] },
});
ok('user synonyms are incorporated', withSyn.groups.some((g) => g.id === 'synonym-抗干扰'));
eq('empty topic yields no groups', decomposeTopic({ topic: '' }).groups.length, 0);

/* -------------------------------------------------------- 2. 质量画像 */

section('2. quality profile — real API samples');

const highSample = {
  display_name: 'IEEE Transactions on Geoscience and Remote Sensing',
  issn: ['0196-2892', '1558-0644'],
  summary_stats: { '2yr_mean_citedness': 11.12, h_index: 415, i10_index: 17731 },
  is_in_doaj: false, is_core: true, is_indexed_in_scopus: true,
  listed_in: ['anvur-scientific', 'ccf-b', 'cwts-core', 'jufo-3', 'norway-2'],
  type: 'journal', works_count: 27981, cited_by_count: 1389211,
};
const lowSample = {
  display_name: 'International Journal of Life Science and Agriculture Research',
  issn: ['2833-2091', '2833-2105'],
  summary_stats: { '2yr_mean_citedness': 0.61, h_index: 7, i10_index: 3 },
  is_in_doaj: false, is_core: false, is_indexed_in_scopus: false,
  listed_in: [], type: 'journal', works_count: 576, cited_by_count: 366,
};

const highQ = qualityProfile(highSample);
const lowQ = qualityProfile(lowSample);

eq('IEEE TGRS is high tier', highQ.tier, 'high');
eq('the water journal is low tier', lowQ.tier, 'low');
ok('h_index is preserved', highQ.hIndex === 415 && lowQ.hIndex === 7);
ok('authority lists are extracted', highQ.authorityLists.includes('ccf-b'));
eq('the water journal has no authority list', lowQ.authorityLists.length, 0);
ok('the water journal raises warnings', lowQ.warnings.length > 0, JSON.stringify(lowQ.warnings));
ok('the high-quality journal has no warnings', highQ.warnings.length === 0, JSON.stringify(highQ.warnings));
ok('score separates them', highQ.score > lowQ.score, `${highQ.score} vs ${lowQ.score}`);
ok('every profile carries a caveat', typeof highQ.caveat === 'string' && highQ.caveat.includes('仅供参考'));

const ojs = qualityProfile({
  summary_stats: { h_index: 20, '2yr_mean_citedness': 2 },
  is_ojs: true, listed_in: [], type: 'journal',
});
ok('an OJS journal is flagged', ojs.warnings.some((w) => w.includes('OJS')));

const repo = qualityProfile({ summary_stats: {}, is_preprint_repository: true, type: 'repository' });
ok('a preprint repository is flagged as not a journal',
  repo.warnings.some((w) => w.includes('预印本')));

// 真实结果暴露：arXiv(h=1170) 曾被判"中"留在期刊清单里——预印本库不是期刊
const arxivLike = qualityProfile({
  summary_stats: { h_index: 1170, '2yr_mean_citedness': 7.04 },
  is_core: true, listed_in: [], type: 'repository', is_preprint_repository: true,
});
eq('a preprint repository is downgraded to unclear despite high h_index', arxivLike.tier, 'unclear');

const empty = qualityProfile({});
eq('a source with no signals is unclear', empty.tier, 'unclear');

/* -------------------------------------------------------- 3. 质量过滤 */

section('3. quality filtering');

const candidates = [
  { title: 'IEEE TGRS', hitCount: 50, quality: highQ },
  { title: 'Water Journal', hitCount: 200, quality: lowQ },  // 命中多但质量低
];
const filtered = filterByQuality(candidates, { minTier: 'medium' });
eq('only one journal survives', filtered.kept.length, 1);
eq('IEEE TGRS survives despite lower hit count', filtered.kept[0].title, 'IEEE TGRS');
eq('the high-hit water journal is dropped', filtered.dropped[0].title, 'Water Journal');
ok('the drop reason is explicit', String(filtered.dropped[0].reason).includes('low'));
ok('nothing is silently dropped', filtered.summary.total === 2 && filtered.summary.dropped === 1);

const withWarnings = filterByQuality([
  { title: 'OJS', quality: ojs },
  { title: 'Good', quality: highQ },
], { minTier: 'low', dropWarnings: true });
eq('warning-bearing journal is dropped when requested', withWarnings.kept.length, 1);

/* -------------------------------------------------------- 4. 渲染 */

section('4. rendering');

const sampleResult = {
  topic: 'SAR 极化抗干扰',
  totalWorks: 570,
  discovered: 2,
  kept: [{ title: 'IEEE TGRS', hitCount: 50, quality: highQ }],
  dropped: [{ title: 'Water Journal', reason: '质量分级 low 低于 medium', quality: lowQ }],
  summary: { total: 2, kept: 1, dropped: 1, minTier: 'medium' },
  note: '测试说明',
};
const md = renderJournalDiscovery(sampleResult);
ok('the table has a header', md.includes('| 期刊 | 命中 | 质量'));
ok('the kept journal is shown', md.includes('IEEE TGRS'));
ok('the dropped journal is transparently listed', md.includes('已剔除'));
ok('the caveat is visible in the quality signal', highQ.caveat.includes('仅供参考'));
ok('the render output shows kept and dropped journals',
  md.includes('IEEE TGRS') && md.includes('已剔除'));

/* -------------------------------------------------------- 5. 真实网络 */

section('5. live · real topic discovery');

let live = null;
try {
  live = await discoverJournalsForTopic({
    topic: 'polarimetric SAR anti-jamming',
    groups: 20,
    minTier: 'medium',
  });
  ok('live discovery runs', true);
} catch (error) {
  ok('live discovery runs', false, String(error?.message ?? error));
}

if (live !== null) {
  ok('it discovers real journals', live.discovered > 0, `${live.discovered}`);
  ok('every candidate has a quality tier',
    [...live.kept, ...live.dropped].every((j) => (j.quality?.tier ?? '?') !== '?'));
  ok('quality filtering was applied', live.summary.kept + live.summary.dropped === live.discovered);
  console.log(`    ${live.totalWorks} works → ${live.discovered} sources`
    + ` → ${live.summary.kept} kept / ${live.summary.dropped} dropped`);
  for (const j of live.kept.slice(0, 6)) {
    console.log(`      ✓ ${String(j.title).slice(0, 50)} · 命中 ${j.hitCount}`
      + ` · h=${j.quality.hIndex} · ${j.quality.tier}`);
  }
  for (const d of live.dropped.slice(0, 4)) {
    console.log(`      ✗ ${String(d.title).slice(0, 50)} · ${d.reason}`);
  }
  ok('the live result renders', renderJournalDiscovery(live).length > 200);
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：质量判据来自真实 OpenAlex /sources 字段；');
  console.log('     第 5 节走真实网络，展示"命中多但质量低"的刊如何被剔除。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
