/**
 * JATS 结构化全文获取 —— 纯函数 + 真实网络验证。
 *
 * 出处：Aut_Sci_Write harvester/oa_package.py + jats.py，
 * 用真实 PMC OA bucket 验证过（SAR 领域的两篇 OA 论文）。
 */

import {
  countJatsElements,
  extractJatsTitles,
  fetchPmcFullText,
  normalisePmcid,
  pickLatestKey,
  s3ToHttps,
} from '../packages/adapters/src/jats.js';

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

/* ==================================================== 1. PMCID 规范化 */

section('1. pmcid normalisation');

eq('a bare numeric id is rejected (needs PMC prefix)', normalisePmcid('13030024'), '');
eq('a plain PMCID passes through', normalisePmcid('PMC13030024'), 'PMC13030024');
eq('lowercase is uppercased', normalisePmcid('pmc13030024'), 'PMC13030024');
eq('a URL is handled', normalisePmcid('https://pmc.ncbi.nlm.nih.gov/articles/PMC13030024/'), 'PMC13030024');
eq('a version suffix is dropped', normalisePmcid('PMC13030024.1'), 'PMC13030024');
eq('an empty value yields empty', normalisePmcid(''), '');
eq('null yields empty', normalisePmcid(null), '');

/* ==================================================== 2. 版本 key 选择 */

section('2. version key selection');

const LISTING = `<?xml version="1.0"?>
<ListBucketResult>
  <Prefix>PMC13030024.</Prefix>
  <Prefix>PMC13030024.1/</Prefix>
  <CommonPrefixes><Prefix>PMC13030024.1/</Prefix></CommonPrefixes>
</ListBucketResult>`;

const picked = pickLatestKey(LISTING);
ok('a versioned key is found', picked !== null);
eq('the versioned key is selected, not the bare prefix', picked?.key, 'PMC13030024.1');
eq('the version is parsed', picked?.version, 1);

const multi = pickLatestKey('<Prefix>PMC1.1/</Prefix><Prefix>PMC1.2/</Prefix><Prefix>PMC1.10/</Prefix>');
eq('the highest numeric version wins (not lexical)', multi?.key, 'PMC1.10');

eq('a listing without versions yields null', pickLatestKey('<Prefix>PMC123.</Prefix>'), null);
eq('an empty listing yields null', pickLatestKey(''), null);

/* ==================================================== 3. s3 → https */

section('3. s3 url conversion');

eq('an s3 url becomes https',
  s3ToHttps('s3://pmc-oa-opendata/PMC123.1/PMC123.1.xml', 'PMC123.1'),
  'https://pmc-oa-opendata.s3.amazonaws.com/PMC123.1/PMC123.1.xml');

eq('the md5 query string is dropped',
  s3ToHttps('s3://pmc-oa-opendata/PMC123.1/PMC123.1.xml?md5=abc123', 'PMC123.1'),
  'https://pmc-oa-opendata.s3.amazonaws.com/PMC123.1/PMC123.1.xml');

eq('an empty url yields empty', s3ToHttps('', 'PMC123.1'), '');

/* ==================================================== 4. JATS 统计 */

section('4. jats structure counting');

const MINIMAL_JATS = `<?xml version="1.0"?>
<article><front><title>Test</title></front><body>
<sec><title>Introduction</title><p>This is a short paragraph with enough words to count as body text for the test.</p></sec>
<fig><label>Figure 1</label></fig>
<table-wrap><label>Table 1</label></table-wrap>
</body></article>`;

const counts = countJatsElements(MINIMAL_JATS);
eq('section count', counts.sections, 1);
eq('figure count', counts.figures, 1);
eq('table count', counts.tables, 1);
eq('body flag', counts.hasBody, true);
ok('word count is computed', counts.wordCount > 10, `${counts.wordCount}`);

const EMPTY_JATS = '<article><front><title>Only front matter</title></front></article>';
const emptyCounts = countJatsElements(EMPTY_JATS);
eq('an XML with no body is flagged', emptyCounts.hasBody, false);
ok('its word count is low', emptyCounts.wordCount < 10, `${emptyCounts.wordCount}`);

/* ==================================================== 5. 章节标题 */

section('5. jats title extraction');

const titles = extractJatsTitles(MINIMAL_JATS);
eq('titles are extracted', titles.length, 1);
ok('the section title is present', titles.includes('Introduction'), JSON.stringify(titles));

const withEntities = extractJatsTitles(
  '<article><body><sec><title>A &amp; B &lt;C&gt;</title><p>x</p></sec></body></article>',
);
eq('xml entities are decoded', withEntities[0], 'A & B <C>');
eq('an empty xml yields no titles', extractJatsTitles('').length, 0);

// 真实测试暴露的坑：front matter 的 <title> 含作者/ORCID，绝不能当成章节
const frontMatterNoise = `<article><front><title>The Paper Title</title>
  <contrib-group><contrib><name><surname>Chiari</surname></name>
  <email>martin.chiari@dlr.de</email></contrib></contrib-group></front>
  <body><sec><title>1. Introduction</title><p>text</p></sec></body></article>`;
const cleanTitles = extractJatsTitles(frontMatterNoise);
eq('front-matter titles are excluded', cleanTitles.length, 1);
eq('only the real section title survives', cleanTitles[0], '1. Introduction');

/* ============================ 6. 真实网络：SAR 领域 OA 论文 */

section('6. live · SAR paper from PMC OA bucket');

let result = null;
try {
  result = await fetchPmcFullText({ pmcid: 'PMC13030024' });
  ok('fetch runs against the real bucket', true);
} catch (error) {
  ok('fetch runs against the real bucket', false, String(error?.message ?? error));
}

if (result !== null) {
  ok('it reports success', result.ok === true,
    `errors: ${result.errors.join('; ')}`);
  eq('the version key is discovered', result.key, 'PMC13030024.1');
  eq('the format is jats', result.format, 'jats');
  ok('the title is the real SAR paper',
    result.title.includes('Jammers') && result.title.includes('SAR'),
    result.title);
  ok('it resolves the DOI', result.doi === '10.3390/s26061757', result.doi);
  ok('it reports the CC license', result.licenseCode === 'CC BY', result.licenseCode);
  ok('it marks the paper as open access', result.isOpenAccess === true);
  ok('the xml is substantial', result.xml.length > 50_000, `${result.xml.length}`);
  ok('the section count is real', result.counts.sections >= 10, `${result.counts.sections}`);
  ok('the figure count is real', result.counts.figures >= 10, `${result.counts.figures}`);

  const liveTitles = extractJatsTitles(result.xml);
  ok('real chapter titles are extracted', liveTitles.length >= 8, `${liveTitles.length}`);
  ok('the Introduction section is found',
    liveTitles.some((t) => t.includes('Introduction')),
    JSON.stringify(liveTitles.slice(0, 5)));
  ok('a jamming-specific section is found',
    liveTitles.some((t) => /jamm/i.test(t)),
    JSON.stringify(liveTitles.slice(0, 8)));

  console.log(`    ${result.title}`);
  console.log(`    ${result.counts.sections} sections · ${result.counts.figures} figures`
    + ` · ${result.counts.wordCount} words`);
  console.log(`    chapters: ${liveTitles.slice(0, 6).join(' / ')}`);
  console.log(`    图片资源: ${Object.keys(result.media ?? {}).length} 个`);
}

/* ============================ 7. 真实网络：embargo/不存在的情况 */

section('7. live · a PMCID not in the OA subset');

let missing = null;
try {
  // 一个格式合法但不太可能在 OA subset 里的 id
  missing = await fetchPmcFullText({ pmcid: 'PMC99999999' });
  ok('a missing article is handled without throwing', true);
  ok('it reports failure honestly', missing.ok === false);
  ok('it gives a readable reason', missing.errors.length > 0,
    JSON.stringify(missing.errors));
} catch (error) {
  ok('a missing article is handled without throwing', false, String(error?.message ?? error));
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：第 6-7 节走真实 PMC OA bucket。');
  console.log('     第 6 节证明能拿到 SAR 论文的结构化全文（不是 PDF 猜测）；');
  console.log('     第 7 节证明拿不到时会如实报错，不编造内容。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
