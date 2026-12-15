/**
 * 精读改进的验证：arXiv id 反推、id 规范化、批量解析。
 *
 * ## 这些改动的来源
 *
 * 不是我想出来的，是读完 `dsebastien/ai-skill-scholar` 三个脚本源码后
 * 发现自己缺的东西。每一条都有具体后果：
 *
 *   - 反推 arXiv id：不做就会把"有免费预印本"的付费墙论文当成不可读
 *   - id 规范化：不做则裸 arXiv id 输入直接失败（最常见的一种输入）
 *   - 批量解析：不做则 50 条参考文献要发 50 个请求（10 秒）
 *
 * 测试分两部分：纯函数用构造数据，批量解析走真实网络。
 */

import {
  batchResolveWorks,
  extractArxivId,
  normalizePaperId,
} from '../packages/adapters/src/search.js';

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

/* ============================================ 1. arXiv id 反推 */

section('1. arxiv id extraction');

// 来源一：arXiv 注册的 DOI 惯例
eq('the arxiv DOI convention is recognised',
  extractArxivId({ doi: 'https://doi.org/10.48550/arXiv.2103.00020' }),
  '2103.00020');

eq('a version suffix is stripped',
  extractArxivId({ doi: 'https://doi.org/10.48550/arXiv.2103.00020v2' }),
  '2103.00020');

eq('a 5-digit id works',
  extractArxivId({ doi: 'https://doi.org/10.48550/arxiv.2508.04604' }),
  '2508.04604');

// 来源二：source 是 arXiv 时从 landing url 抓
eq('it falls back to the landing url when the source is arxiv',
  extractArxivId({
    doi: null,
    primary_location: {
      source: { display_name: 'arXiv' },
      landing_page_url: 'https://arxiv.org/abs/1706.03762',
    },
  }),
  '1706.03762');

eq('a normal journal paper yields null',
  extractArxivId({
    doi: 'https://doi.org/10.1109/tgrs.2013.2259178',
    primary_location: {
      source: { display_name: 'IEEE Transactions on Geoscience and Remote Sensing' },
      landing_page_url: 'https://doi.org/10.1109/tgrs.2013.2259178',
    },
  }),
  null);

eq('an arxiv landing url without the arxiv source is ignored',
  extractArxivId({
    doi: null,
    primary_location: { source: { display_name: 'Some Journal' }, landing_page_url: 'https://arxiv.org/abs/1234.5678' },
  }),
  null);

eq('null input yields null', extractArxivId(null), null);
eq('a non-object yields null', extractArxivId('nope'), null);

/* ============================================ 2. id 规范化 */

section('2. paper id normalisation');

eq('an openalex url becomes a bare W id',
  normalizePaperId('https://openalex.org/W1974340448'), 'W1974340448');
eq('a bare W id is uppercased', normalizePaperId('w1974340448'), 'W1974340448');
eq('a doi url becomes doi:',
  normalizePaperId('https://doi.org/10.1109/TGRS.2013.2259178'), 'doi:10.1109/TGRS.2013.2259178');
eq('a bare doi gains the prefix',
  normalizePaperId('10.1109/tgrs.2013.2259178'), 'doi:10.1109/tgrs.2013.2259178');

// 这一条是关键：我原来的实现会在这里失败
eq('a bare arxiv id becomes the arxiv DOI convention',
  normalizePaperId('2103.00020'), 'doi:10.48550/arxiv.2103.00020');
eq('an arxiv id with a version becomes the DOI convention',
  normalizePaperId('2103.00020v2'), 'doi:10.48550/arxiv.2103.00020v2');
eq('an old-style arxiv id is handled',
  normalizePaperId('hep-th/9901001'), 'doi:10.48550/arxiv.hep-th/9901001');
eq('an arxiv: prefix is converted',
  normalizePaperId('arxiv:2508.04604'), 'doi:10.48550/arxiv.2508.04604');

eq('a pmid prefix passes through', normalizePaperId('pmid:12345678'), 'pmid:12345678');
eq('an unknown value passes through', normalizePaperId('something-else'), 'something-else');
eq('an empty value stays empty', normalizePaperId(''), '');
eq('null becomes empty', normalizePaperId(null), '');

/* ================================ 3. 真实网络：批量解析 */

section('3. live · batch resolve');

let batch = null;
try {
  batch = await batchResolveWorks(
    ['W1974340448', 'W2047029664', 'W2008542193'],
    (work) => ({ id: String(work?.id ?? ''), title: work?.title ?? '' }),
  );
  ok('batch resolve runs against the real API', true);
} catch (error) {
  ok('batch resolve runs against the real API', false, String(error?.message ?? error));
}

if (batch !== null) {
  ok('it resolves more than one work in a single call', batch.length >= 2, `${batch.length} resolved`);
  ok('every resolved work has a title', batch.every((w) => typeof w.title === 'string' && w.title.length > 0));
  ok('ids are preserved as openalex urls', batch.every((w) => w.id.startsWith('https://openalex.org/W')));

  // 顺序必须与输入一致——这是批量解析最容易出错的地方
  const titles = batch.map((w) => w.title);
  ok('the original order is preserved',
    batch[0]?.title === 'A Large Scene Deceptive Jamming Method for Space-Borne SAR',
    `first title was ${JSON.stringify(titles[0]?.slice(0, 50))}`);

  for (const work of batch) {
    console.log(`    · ${work.title.slice(0, 66)}`);
  }
}

// 空输入不该发请求
const empty = await batchResolveWorks([], (w) => w);
eq('an empty id list resolves to an empty result', empty.length, 0);

const badIds = await batchResolveWorks(['W1', 'not-an-id'], (w) => w);
ok('a bogus id is skipped rather than throwing', Array.isArray(badIds));

/* ------------------------------ 4. 真实：付费墙论文能否找到 arXiv 版 */

section('4. live · does a paywalled paper have a free arxiv twin?');

/**
 * 这一节验证的正是使用者关心的"能不能读到内容"。
 * 取一条真实 IEEE 记录，看能不能反推出免费全文入口。
 */
let found = 0;
let total = 0;
try {
  const body = await (await fetch(
    'https://api.openalex.org/works?filter=primary_location.source.issn:0196-2892,title.search:jamming'
    + '&per-page=8&select=id,doi,title,primary_location,open_access',
    { headers: { 'User-Agent': 'ResearchDesk/0.1', Accept: 'application/json' } },
  )).json();

  for (const work of body?.results ?? []) {
    total += 1;
    const arxivId = extractArxivId(work);
    const oaUrl = work?.open_access?.oa_url ?? null;
    const hasFree = arxivId !== null || oaUrl !== null;
    if (hasFree) found += 1;
    console.log(`    ${hasFree ? '✓' : '·'} ${String(work?.title).slice(0, 52)}`);
    console.log(`      arxiv=${arxivId ?? '-'} oa=${oaUrl === null ? '-' : oaUrl.slice(0, 44)}`);
  }
  ok('the probe ran against real IEEE TGRS records', total > 0, `${total} records`);
  console.log(`    ${found}/${total} 有免费全文入口（arXiv 或 OA）`);
  console.log('    注意：这个比例本身不是结论。它说明探测逻辑工作，');
  console.log('          不说明整个领域的开放获取比例。');
} catch (error) {
  ok('the probe ran against real IEEE TGRS records', false, String(error?.message ?? error));
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：第 1-2 节是纯函数；第 3-4 节走真实 OpenAlex。');
  console.log('     第 4 节回答的正是"付费墙论文有没有免费全文"这个问题。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
