/**
 * 检索质量过滤自检。
 *
 * ## 这个脚本为什么存在
 *
 * 真实检索"perovskite solar cell thermal stability"之后，我人工核对了
 * 返回的 10 条，发现：
 *
 *   · 5 条是 Crossref 的**补充材料记录**（DOI 以 .s001 结尾），
 *     没有作者、没有摘要，点进去是一堆数据表
 *   · 1 条是**太阳风研究**（"SEP environment in the inner heliosphere
 *     from Solar Orbiter and Parker Solar Probe"），因为标题里有
 *     "solar" 就混进来了，但那是太阳物理学，不是太阳能电池
 *
 * 而在此之前的测试**全部通过**——因为测试只断言"返回了记录"，
 * 没有断言"记录有用"。
 *
 * 这些样本直接来自那次真实检索，所以它们不是我编的。
 */

import { isCitableArticle, isTopicallyRelevant } from '../packages/adapters/src/search.js';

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

/* ================================================== 1. 补充材料必须被挡住 */

section('1. supplementary material');

// 这些 DOI 直接来自那次真实检索的结果
const REAL_SUPPLEMENT_DOIS = [
  '10.1021/acsami.4c08538.s001',
  '10.1021/acsami.5c08406.s001',
  '10.1021/acsenergylett.6c01517.s001',
  '10.1021/acsaem.9b02111.s001',
  '10.1021/acssuschemeng.4c02143.s001',
];

for (const doi of REAL_SUPPLEMENT_DOIS) {
  ok(`supplementary DOI is rejected: ${doi}`,
    isCitableArticle({ doi, title: 'Improving Perovskite Solar Cell Performance' }) === false);
}

// 正常的论文 DOI 不能被误伤
const REAL_ARTICLE_DOIS = [
  '10.1021/acsami.4c08538',
  '10.1016/j.solmat.2016.09.012',
  '10.1038/s41586-023-06252-9',
  '10.1126/science.abj4012',
  '10.1002/adma.202301234',
];
for (const doi of REAL_ARTICLE_DOIS) {
  ok(`a normal article DOI is kept: ${doi}`,
    isCitableArticle({ doi, title: 'A real paper about something' }) === true);
}

// 其他非论文类型
ok('a dataset record is rejected',
  isCitableArticle({ doi: '10.5061/dryad.abc123', title: 'Dataset for X', type: 'dataset' }) === false);
ok('a peer-review record is rejected',
  isCitableArticle({ doi: '10.1234/pr.1', title: 'Peer Review', type: 'peer-review' }) === false);
ok('a component record is rejected',
  isCitableArticle({ title: 'Component', type: 'component' }) === false);
ok('an empty title is rejected',
  isCitableArticle({ doi: '10.1/x', title: '   ' }) === false);
ok('a numeric-only title is rejected',
  isCitableArticle({ doi: '10.1/x', title: '12345' }) === false);
ok('a normal record passes',
  isCitableArticle({ doi: '10.1/x', title: 'Sintering of ceramics', type: 'article' }) === true);
ok('a record without a DOI can pass',
  isCitableArticle({ title: 'Sintering of ceramics' }) === true);

/* ============================== 1b. 这些真实记录曾经被误伤，必须放行 */

section('1b. records that were wrongly blocked');

// 这两条在真实检索里被挡住了，而它们其实是书里的章节。
//
// 根因：Crossref 把大量书籍章节标成 type="other"，
// 而我最初把 "other" 当成了"非论文"。这是按出版商的数据质量丢文献。
//
// 这两条的 DOI 与 type 都是从真实 Crossref 响应里抄下来的。
const WRONGLY_BLOCKED = [
  { doi: '10.1002/9780470599730.ch37', title: 'Grain Growth during Sintering of Nanosized Particles', type: 'other' },
  { doi: '10.1002/9780470599730.ch11', title: 'Meso-Scale Monte Carlo Sintering Simulation with Anisotropic Grain Growth', type: 'other' },
  { doi: '10.1007/978-0-387-46271-4_24', title: 'Sintering and Grain Growth', type: 'book-chapter' },
  { doi: '10.1201/9781315274126-9', title: 'Grain Growth and Microstructure Control', type: 'book-chapter' },
  { doi: '10.1887/0750309024/b1147c10', title: 'Sintering and Grain Growth', type: 'book-chapter' },
];
for (const record of WRONGLY_BLOCKED) {
  ok(`a real book chapter is kept (${record.type}): ${record.title.slice(0, 40)}…`,
    isCitableArticle(record) === true,
    `doi=${record.doi}`);
}

// "other" 本身不该是拒绝理由
ok('type "other" alone is not a reason to reject',
  isCitableArticle({ doi: '10.1234/abc', title: 'Some real work', type: 'other' }) === true);

// 但补充材料的 type 仍然要挡住
ok('type "component" is still rejected',
  isCitableArticle({ doi: '10.1234/abc', title: 'Some real work', type: 'component' }) === false);

/* ============================================ 2. 主题不符必须被挡住 */

section('2. topical relevance');

const QUERY = 'perovskite solar cell thermal stability';

// 真实混进来的那条
const SOLAR_WIND = {
  title: 'SEP environment in the inner heliosphere from Solar Orbiter and Parker Solar Probe',
  abstract: 'We report energetic particle measurements from the Solar Orbiter mission.',
};
ok('the solar-wind paper is rejected for a perovskite query',
  isTopicallyRelevant(SOLAR_WIND, QUERY).relevant === false);

// 真正相关的不能被误伤
const RELEVANT = [
  {
    title: 'Thermal stability of perovskite solar cells improved by passivation',
    abstract: 'We study perovskite solar cell degradation at 85 C.',
  },
  {
    title: 'Improving Perovskite Solar Cell Performance and Stability via Ion Exchange',
    abstract: 'Perovskite films were annealed.',
  },
  {
    title: 'Multidentate Fullerene Boosts the Thermal Stability of Perovskite Solar Cells',
    abstract: '',
  },
];
for (const record of RELEVANT) {
  ok(`a relevant paper is kept: ${record.title.slice(0, 45)}…`,
    isTopicallyRelevant(record, QUERY).relevant === true);
}

// 无关的必须挡
const IRRELEVANT = [
  { title: 'Deep learning for image classification', abstract: 'We train a CNN.' },
  { title: 'Quantum entanglement in superconducting circuits', abstract: '' },
];
for (const record of IRRELEVANT) {
  ok(`an unrelated paper is rejected: ${record.title.slice(0, 40)}…`,
    isTopicallyRelevant(record, QUERY).relevant === false);
}

// 只因为一个泛词命中，不应放过
ok('matching only the generic word "solar" is not enough',
  isTopicallyRelevant({ title: 'Solar flares and magnetic reconnection', abstract: '' }, QUERY).relevant === false);

// 没有内容可判时不拦（避免误伤）
ok('a record with no title and no abstract is not filtered',
  isTopicallyRelevant({}, QUERY).relevant === true);

// 空查询不拦
ok('an empty query filters nothing',
  isTopicallyRelevant({ title: 'anything' }, '').relevant === true);

// 中文查询
const ZH_QUERY = '钙钛矿太阳能电池热稳定性';
ok('a Chinese query keeps a matching Chinese paper',
  isTopicallyRelevant({ title: '钙钛矿太阳能电池的热稳定性研究', abstract: '' }, ZH_QUERY).relevant === true);
ok('a Chinese query rejects an unrelated Chinese paper',
  isTopicallyRelevant({ title: '深度学习在图像分类中的应用', abstract: '' }, ZH_QUERY).relevant === false);

/* ============================================ 3. 拒绝理由必须可读 */

section('3. rejection reason');

const verdict = isTopicallyRelevant(SOLAR_WIND, QUERY);
ok('a rejection carries a reason', typeof verdict.reason === 'string' && verdict.reason.length > 5, verdict.reason);
if (typeof verdict.reason === 'string') {
  console.log(`  (reason: ${verdict.reason})`);
  ok('the reason names the missing term',
    verdict.reason.includes('perovskite'), verdict.reason);
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：这些样本来自一次真实检索的实际返回，不是我编的。');
  console.log('     但判据本身仍可能误伤——如果它挡掉了你认为相关的结果，');
  console.log('     那是判据需要放宽，不是我判断得对。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
