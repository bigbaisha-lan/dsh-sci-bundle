/**
 * 研究流程记录层自检。
 *
 * 核心验证：
 *   1. 文件真的落在 .desk/reviews/<slug>/，不污染 kb/ 或包目录
 *   2. 没有理由的 exclude 必须被拒绝（silent drop 防线）
 *   3. PRISMA 计数来自真实日志，不是手填
 *   4. CSV 引号/逗号正确转义
 */

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendSearch,
  initReview,
  recordEvidence,
  recordScreen,
  recomputePrisma,
  reviewLayout,
  reviewStatus,
} from '../packages/flows/src/review-process.js';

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

let root;
let slug;

section('setup');
try {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-review-'));
  slug = 'sar-polarimetric-review';
  ok('a temp workspace is created', true);
} catch (error) {
  ok('a temp workspace is created', false, error.message);
}

/* ---------------------------------------------------------- 1. 初始化 */

section('1. init review');

let init;
try {
  init = await initReview({
    root,
    slug,
    question: 'SAR 极化抗干扰研究综述',
    sources: ['OpenAlex', 'IEEE Xplore', 'CNKI'],
    include: ['2020-2026', '极化/抗干扰主题'],
    exclude: ['会议摘要', '非雷达领域'],
  });
  ok('init runs', init.ok === true);
} catch (error) {
  ok('init runs', false, error.message);
}

if (init?.ok === true) {
  const layout = init.layout;
  eq('the review dir lives under .desk/reviews',
    path.relative(root, layout.dir).replaceAll('\\', '/'),
    `.desk/reviews/${slug}`);
  ok('protocol.md exists', (await fs.stat(layout.protocol)).size > 100);
  ok('protocol contains the question',
    (await fs.readFile(layout.protocol, 'utf8')).includes('SAR 极化抗干扰'));
  ok('protocol contains inclusion criteria',
    (await fs.readFile(layout.protocol, 'utf8')).includes('2020-2026'));
  ok('screening_log has a header',
    (await fs.readFile(layout.screeningLog, 'utf8')).startsWith('doc_id,stage'));
  ok('evidence_table has a header',
    (await fs.readFile(layout.evidenceTable, 'utf8')).startsWith('doc_id,field'));

  // 关键隔离检查
  ok('no kb/ directory was created by the review process',
    !(await fs.stat(path.join(root, 'kb')).catch(() => null)));
}

/* ---------------------------------------------------------- 2. 检索日志 */

section('2. search log');

try {
  await appendSearch({ root, slug, source: 'OpenAlex', query: 'polarimetric SAR jamming', hits: 570, returned: 200 });
  await appendSearch({ root, slug, source: 'Crossref', query: 'SAR anti-jamming', hits: 312, returned: 100 });
  const log = JSON.parse(await fs.readFile(reviewLayout(root, slug).searchLog, 'utf8'));
  eq('two queries recorded', log.queries.length, 2);
  ok('the openalex query is preserved', log.queries[0].query === 'polarimetric SAR jamming');
  ok('hit counts are recorded', log.queries[0].hits === 570 && log.queries[1].hits === 312);
} catch (error) {
  ok('search logging works', false, error.message);
}

/* ------------------------------------------- 3. 筛查：理由不可省略 */

section('3. screening — reason is mandatory');

try {
  const noReason = await recordScreen({ root, slug, docId: 'W1', decision: 'exclude' });
  ok('an exclusion without a reason is REJECTED', noReason.ok === false);
  ok('the error explains why', String(noReason.error).includes('理由'));
} catch (error) {
  ok('an exclusion without a reason is REJECTED', false, error.message);
}

try {
  await recordScreen({ root, slug, docId: 'W1', stage: 'title-abstract', decision: 'include', reason: '标题直接命中极化抗干扰主题', source: 'OpenAlex' });
  await recordScreen({ root, slug, docId: 'W2', stage: 'title-abstract', decision: 'exclude', reason: '研究主题为医学影像，与雷达无关', source: 'OpenAlex' });
  await recordScreen({ root, slug, docId: 'W1', stage: 'full-text', decision: 'include', reason: '全文方法部分给出完整的极化压制公式，可作为主证据', source: 'PMC' });
  await recordScreen({ root, slug, docId: 'W3', stage: 'full-text', decision: 'exclude', reason: '全文 PDF 仅 2 页会议摘要，数据不足', source: 'IEEE' });

  const text = await fs.readFile(reviewLayout(root, slug).screeningLog, 'utf8');
  ok('reasons are written to disk', text.includes('极化压制公式'));
  ok('exclusion reasons are written too', text.includes('医学影像'));
} catch (error) {
  ok('screen decisions are recorded', false, error.message);
}

/* ------------------------------------------- 4. CSV 转义 */

section('4. csv escaping');

try {
  await recordScreen({
    root, slug, docId: 'W4', stage: 'title-abstract', decision: 'exclude',
    reason: '标题含逗号, 与引号"test"，需要正确转义', source: 'Crossref',
  });
  const text = await fs.readFile(reviewLayout(root, slug).screeningLog, 'utf8');
  ok('a comma in the reason is quoted', text.includes('"标题含逗号, 与引号'));
  ok('embedded quotes are doubled', text.includes('""test""'));
} catch (error) {
  ok('csv escaping works', false, error.message);
}

/* ------------------------------------------- 5. 证据抽取 */

section('5. evidence extraction');

try {
  await recordEvidence({ root, slug, docId: 'W1', field: 'method', value: 'Double Polarization Radar Deception Jamming', locator: 'JATS sec 2', confidence: 'high' });
  await recordEvidence({ root, slug, docId: 'W1', field: 'limitation', value: '依赖精确极化测量，失配时性能下降', locator: 'JATS sec 4, 含逗号, 需转义', confidence: 'medium' });
  const text = await fs.readFile(reviewLayout(root, slug).evidenceTable, 'utf8');
  ok('evidence rows are written', text.includes('Double Polarization'));
  ok('locator with comma is quoted', text.includes('"JATS sec 4, 含逗号'));
} catch (error) {
  ok('evidence extraction works', false, error.message);
}

/* ------------------------------------------- 6. PRISMA 重算 */

section('6. prisma recomputation');

try {
  const result = await recomputePrisma({ root, slug });
  ok('prisma recomputation runs', result.ok === true);
  eq('identification hits come from the search log', result.counts.identification.databaseHits, 882);
  eq('query count comes from the log', result.counts.identification.queries, 2);
  eq('title-abstract includes are counted', result.counts.screening['title-abstract'].include, 1);
  eq('title-abstract excludes are counted', result.counts.screening['title-abstract'].exclude, 2);
  eq('full-text includes are counted', result.counts.screening['full-text'].include, 1);
  eq('included count comes from full-text stage', result.counts.included, 1);
  eq('extracted fields are counted', result.counts.extractedFields, 2);

  // 关键：手改日志后重算，数字必须跟着变
  await recordScreen({ root, slug, docId: 'W5', stage: 'full-text', decision: 'include', reason: '新增补充证据，重算后 included 应变 2' });
  const again = await recomputePrisma({ root, slug });
  eq('included count tracks the log, not a hardcoded value', again.counts.included, 2);
} catch (error) {
  ok('prisma recomputation works', false, error.message);
}

/* ------------------------------------------- 7. 状态摘要 */

section('7. review status');

try {
  const status = await reviewStatus({ root, slug });
  ok('status reports all six files', Object.keys(status.files).length === 6);
  ok('all files exist', Object.values(status.files).every((f) => f.exists));
  ok('protocol has meaningful bytes', status.files.protocol.bytes > 100);
} catch (error) {
  ok('review status works', false, error.message);
}

/* ------------------------------------------- 8. 隔离复核 */

section('8. isolation');

try {
  const entries = await fs.readdir(root);
  ok('only .desk was created at the workspace root',
    entries.length === 1 && entries[0] === '.desk',
    JSON.stringify(entries));
  const deskEntries = await fs.readdir(path.join(root, '.desk'));
  ok('reviews/ is the only .desk child',
    deskEntries.length === 1 && deskEntries[0] === 'reviews',
    JSON.stringify(deskEntries));
} catch (error) {
  ok('isolation holds', false, error.message);
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：所有文件写在临时工作区的 .desk/reviews/ 下。');
  console.log('     核心断言是"无理由的排除必须被拒绝"与"PRISMA 数字来自日志"。');
  if (root) await fs.rm(root, { recursive: true, force: true });
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
if (root) await fs.rm(root, { recursive: true, force: true });
process.exit(1);
