/**
 * 契约与台账自检。用裸 node 跑，不需要任何依赖。
 *
 * 设计取向：**测试"拒绝"比测试"接受"更重要**。
 * 一个格式校验器最容易写成的样子是"什么都能过"，
 * 所以这里每一条正向测试旁边几乎都有一条对应的反向测试。
 *
 * 运行：node scripts/selftest.mjs
 * 退出码：0 全过；1 有失败
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import {
  AUTHORITIES,
  CLAIM_STATUSES,
  ContractError,
  EVIDENCE_RELATIONS,
  GAP_TYPES,
  LOCATOR_KINDS,
  SCHEMA_VERSION,
  SOURCE_KINDS,
  SOURCE_ROLES,
  hashContent,
  isIdOf,
  ledgerHealth,
  makeClaim,
  makeGap,
  makePassage,
  makeSource,
  migrate,
  newId,
  validateLedger,
} from '../packages/contracts/src/contracts.js';
import { openLedger, upsertPassage, findDuplicatePassages } from '../packages/core/src/ledger.js';

/* ------------------------------------------------------------------ 框架 */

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

/** 断言某个调用会抛出 ContractError，并可指定错误码。 */
function throws(label, fn, expectedCode) {
  try {
    fn();
    ok(label, false, 'expected a throw, nothing was thrown');
  } catch (error) {
    const isContract = error instanceof ContractError;
    const codeMatches = expectedCode === undefined || error?.code === expectedCode;
    ok(label, isContract && codeMatches,
      `expected ContractError(${expectedCode ?? 'any'}), got ${error?.name}(${error?.code}): ${error?.message}`);
  }
}

async function throwsAsync(label, fn, expectedCode) {
  try {
    await fn();
    ok(label, false, 'expected a throw, nothing was thrown');
  } catch (error) {
    const isContract = error instanceof ContractError;
    const codeMatches = expectedCode === undefined || error?.code === expectedCode;
    ok(label, isContract && codeMatches,
      `expected ContractError(${expectedCode ?? 'any'}), got ${error?.name}(${error?.code}): ${error?.message}`);
  }
}

/* ------------------------------------------------------- 1. 契约：枚举与 ID */

section('1. contract · enums and ids');

eq('schema version is 1', SCHEMA_VERSION, 1);
eq('four source kinds', SOURCE_KINDS.length, 4);
eq('four argument roles', SOURCE_ROLES.length, 4);
eq('three locator kinds', LOCATOR_KINDS.length, 3);
eq('three evidence relations', EVIDENCE_RELATIONS.length, 3);
eq('four claim statuses', CLAIM_STATUSES.length, 4);
eq('four gap types', GAP_TYPES.length, 4);
eq('two authorities', AUTHORITIES.length, 2);

const sid = newId('source');
ok('new source id has the right prefix', sid.startsWith('src_'), sid);
ok('isIdOf recognises a source id', isIdOf('source', sid));
ok('isIdOf rejects a passage id', !isIdOf('source', newId('passage')));

// 时间序：先生成的 ID 必须排在后面生成的前面
const first = newId('claim', 1_700_000_000_000);
const later = newId('claim', 1_700_000_001_000);
ok('ids sort by creation time', first < later, `${first} < ${later}`);

throws('unknown record kind is rejected', () => newId('nonsense'));

/* ---------------------------------------------------- 2. 契约：Source 构造 */

section('2. contract · source');

const src = makeSource({
  kind: 'paper',
  title: '  Attention Is All You Need  ',
  identifiers: { doi: '10.5555/3295222.3295349' },
  meta: { authors: ['Vaswani', '  ', 'Shazeer'], year: 2017, venue: 'NeurIPS' },
  role: 'foundation',
  classification: { byTheme: 'sequence modeling' },
});

eq('title is trimmed', src.title, 'Attention Is All You Need');
eq('authors are filtered and trimmed', src.meta.authors.length, 2);
eq('role is kept', src.role, 'foundation');
eq('unknown classification dimensions stay null', src.classification.byMethod, null);
ok('record is frozen', Object.isFrozen(src));

throws('a source without a title is rejected', () => makeSource({ kind: 'paper' }), 'missing-field');
throws('an unknown kind is rejected', () => makeSource({ kind: 'tweet', title: 'x' }), 'unknown-kind');
throws('a video without a platform is rejected',
  () => makeSource({ kind: 'video', title: 'demo' }), 'missing-field');

const vid = makeSource({ kind: 'video', title: '抖音教程', identifiers: { platform: 'douyin', durationSec: 723 } });
eq('video carries its platform', vid.identifiers.platform, 'douyin');
eq('video carries its duration', vid.identifiers.durationSec, 723);

// 未知字段必须保留——这是"数据比代码活得久"的保证
const withFuture = makeSource({ kind: 'note', title: 'n', futureField: { a: 1 } });
ok('unknown fields are preserved', withFuture.futureField !== undefined && withFuture.futureField.a === 1);

/* --------------------------------------------------- 3. 契约：Passage 构造 */

section('3. contract · passage');

const pagePassage = makePassage({
  sourceId: src.id,
  locator: { kind: 'page', page: 3 },
  content: 'the encoder is composed of a stack of six identical layers',
});
eq('page locator keeps the page', pagePassage.locator.page, 3);
ok('content hash is computed', typeof pagePassage.contentHash === 'string' && pagePassage.contentHash.startsWith('fnv1a:'));
eq('no frame refs on a paper passage', pagePassage.frameRefs.length, 0);

const tsPassage = makePassage({
  sourceId: vid.id,
  locator: { kind: 'timestamp', tStart: 312.5, tEnd: 341 },
  content: '参数化建模比直接建模快',
  frameRefs: ['frame_07.png@314.2'],
});
eq('timestamp locator keeps tStart', tsPassage.locator.tStart, 312.5);
eq('frame refs are kept', tsPassage.frameRefs.length, 1);

throws('a passage without a valid source id is rejected',
  () => makePassage({ sourceId: 'nope', locator: { kind: 'page', page: 1 }, content: 'x' }), 'dangling-ref');
throws('a passage without content is rejected',
  () => makePassage({ sourceId: src.id, locator: { kind: 'page', page: 1 } }), 'missing-field');
throws('a page locator without a page number is rejected',
  () => makePassage({ sourceId: src.id, locator: { kind: 'page' }, content: 'x' }), 'bad-locator');
throws('a negative timestamp is rejected',
  () => makePassage({ sourceId: vid.id, locator: { kind: 'timestamp', tStart: -1 }, content: 'x' }), 'bad-locator');
throws('an inverted char range is rejected',
  () => makePassage({ sourceId: src.id, locator: { kind: 'charRange', start: 10, end: 5 }, content: 'x' }), 'bad-locator');
throws('an unknown locator kind is rejected',
  () => makePassage({ sourceId: src.id, locator: { kind: 'paragraph' }, content: 'x' }), 'bad-locator');

/* ----------------------------------------------------- 4. 契约：Claim 构造 */

section('4. contract · claim');

const proposed = makeClaim({ text: '参数化建模在同等精度下更快' });
eq('a new claim starts as proposed', proposed.status, 'proposed');
eq('a proposed claim is authored by the model', proposed.authority, 'model');
eq('a model-authored claim has no signature', proposed.signedBy, null);
ok('a claim without evidence is allowed to exist', proposed.evidence.length === 0);

const withEvidence = makeClaim({
  text: '六层编码器',
  evidence: [{ passageId: pagePassage.id, relation: 'supports' }],
});
eq('evidence is attached', withEvidence.evidence.length, 1);
eq('evidence relation is kept', withEvidence.evidence[0].relation, 'supports');

// 坏证据引用被静默丢弃而不是让整条 claim 失败：
// 因为丢一条边比丢整句话安全，且 validate 会把它暴露出来
const badEvidence = makeClaim({ text: 'x', evidence: [{ passageId: 'bogus', relation: 'supports' }] });
eq('evidence pointing nowhere is dropped', badEvidence.evidence.length, 0);

throws('a claim without text is rejected', () => makeClaim({}), 'missing-field');

/* ------------------------------- 5. 宪法：只有人能确认（这是最关键的一组） */

section('5. constitution · only humans verify');

throws('a model cannot mark a claim verified',
  () => makeClaim({
    text: 'x',
    status: 'verified',
    authority: 'model',
    evidence: [{ passageId: pagePassage.id, relation: 'supports' }],
  }), 'authority-denied');

throws('a verified claim without evidence is rejected',
  () => makeClaim({ text: 'x', status: 'verified', authority: 'human', signedBy: 'me' }), 'no-evidence');

const humanVerified = makeClaim({
  text: '六层编码器',
  status: 'verified',
  authority: 'human',
  signedBy: '张老师',
  evidence: [{ passageId: pagePassage.id, relation: 'supports' }],
});
eq('a human-signed claim is verified', humanVerified.status, 'verified');
eq('the signature is kept', humanVerified.signedBy, '张老师');
ok('a signature carries a timestamp', typeof humanVerified.signedAt === 'string');

// 模型可以否定自己，这不算篡权
const disputed = makeClaim({ text: 'x', status: 'disputed', authority: 'model' });
eq('a model may dispute its own claim', disputed.status, 'disputed');

/* ------------------------------------------------------- 6. 契约：Gap 构造 */

section('6. contract · gap');

const gap = makeGap({
  type: 'methodological',
  consensus: '现有方法在实验室条件下精度足够',
  insufficiency: '但在现场条件下没有可用的标定路径',
  value: '本研究提出一套现场标定流程',
});
eq('gap type is kept', gap.type, 'methodological');
eq('a new gap waits for a ruling', gap.ruling, 'pending');
eq('a pending gap has no ruler', gap.ruledBy, null);

throws('a gap missing one leg is rejected',
  () => makeGap({ type: 'empirical', consensus: 'a', insufficiency: 'b' }), 'missing-field');
throws('an unknown gap type is rejected',
  () => makeGap({ type: 'vibes', consensus: 'a', insufficiency: 'b', value: 'c' }), 'unknown-kind');

const ruledGap = makeGap({
  type: 'empirical',
  consensus: 'a', insufficiency: 'b', value: 'c',
  authority: 'human', ruling: 'accepted', ruledBy: '我',
});
eq('a human ruling is accepted', ruledGap.ruling, 'accepted');

// 缺口成立性不能由模型裁——这是整个方法论里最不能外包的一步
throws('a model cannot rule on a gap',
  () => makeGap({ type: 'empirical', consensus: 'a', insufficiency: 'b', value: 'c', authority: 'model', ruling: 'accepted' }),
  'authority-denied');

/* ----------------------------------------------------- 7. 全局不变量与健康度 */

section('7. invariants and health');

const danglingPassage = makePassage({ sourceId: vid.id, locator: { kind: 'page', page: 1 }, content: 'orphan' });
const brokenLedger = validateLedger({
  sources: [src],
  passages: [pagePassage, danglingPassage],
  claims: [{ id: 'clm_x', text: 'x', evidence: [{ passageId: 'psg_missing', relation: 'supports' }], status: 'proposed', authority: 'model' }],
  gaps: [],
});
ok('dangling evidence is detected', !brokenLedger.ok);
ok('the missing passage is named',
  brokenLedger.problems.some((p) => p.message.includes('psg_missing')));

const goodLedger = validateLedger({
  sources: [src],
  passages: [pagePassage],
  claims: [humanVerified],
  gaps: [ruledGap],
});
ok('a clean ledger validates', goodLedger.ok, JSON.stringify(goodLedger.problems));

const health = ledgerHealth({
  sources: [src],
  passages: [pagePassage, tsPassage, danglingPassage],
  claims: [proposed, humanVerified],
  gaps: [gap],
});
eq('health counts sources', health.counts.sources, 1);
eq('health counts orphans', health.attention.orphans, 2); // tsPassage + danglingPassage
eq('health counts unsourced claims', health.attention.unsourced, 1); // proposed
eq('health counts unresolved gaps', health.attention.unresolved, 1);
// 有 unsourced 时优先补证据，而不是先签字——这是刻意的优先级
eq('next action prioritises missing evidence', health.nextAction.action, 'bind-evidence');

const emptyHealth = ledgerHealth({ sources: [], passages: [], claims: [], gaps: [] });
eq('an empty ledger asks for the first claim', emptyHealth.nextAction.action, 'add-claims');

/* ------------------------------------------------- 8. 哈希与版本迁移 */

section('8. hashing and migration');

eq('the same text hashes the same', hashContent('abc'), hashContent('abc'));
ok('a different text hashes differently', hashContent('abc') !== hashContent('abd'));
ok('the hash encodes the length', hashContent('abc').endsWith(':3'));

eq('a current record passes through migrate', migrate({ schemaVersion: SCHEMA_VERSION }).schemaVersion, SCHEMA_VERSION);
throws('a record from the future is refused',
  () => migrate({ schemaVersion: SCHEMA_VERSION + 1 }), 'schema-version-unsupported');
throws('a record without a version is refused', () => migrate({}), 'schema-version-unsupported');

/* ------------------------------------------------------- 9. 台账落盘（真 IO） */

section('9. ledger on disk');

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-selftest-'));
const kbRoot = path.join(tmpRoot, 'kb');

const ledger = await openLedger(kbRoot);
ok('kb root is created', (await fs.stat(kbRoot)).isDirectory());
ok('sources dir exists', (await fs.stat(path.join(kbRoot, 'sources'))).isDirectory());
ok('ledger.json is written', (await fs.stat(path.join(kbRoot, 'ledger.json'))).isFile());

const s1 = (await ledger.addSource({ kind: 'paper', title: 'Paper A' })).record;
eq('a source is written', (await ledger.listSources()).length, 1);
eq('the source can be read back by id', (await ledger.getSource(s1.id)).title, 'Paper A');
eq('reading a missing source returns null', await ledger.getSource('src_nope'), null);

// 不覆盖：同 id 二次写入必须失败
const raw = { ...s1 };
await fs.writeFile(path.join(kbRoot, 'sources', `${s1.id}.json`), JSON.stringify(raw));
await throwsAsync('writing the same id twice is refused',
  () => ledger.addSource({ ...s1 }), 'contract-violation');

const p1 = (await ledger.addPassage({
  sourceId: s1.id, locator: { kind: 'page', page: 12 }, content: 'XRD peaks at 34.2 degrees',
})).record;
eq('a passage is written', (await ledger.listPassages()).length, 1);
eq('passages can be filtered by source', (await ledger.listPassages({ sourceId: s1.id })).length, 1);
eq('filtering by a different source yields nothing', (await ledger.listPassages({ sourceId: vid.id })).length, 0);

const c1 = (await ledger.addClaim({
  text: 'the sample is phase pure',
  evidence: [{ passageId: p1.id, relation: 'supports' }],
})).record;
eq('a claim is written', (await ledger.listClaims()).length, 1);
eq('claims can be filtered by status', (await ledger.listClaims({ status: 'proposed' })).length, 1);

const all = await ledger.load();
eq('load sees every kind', Object.keys(all).length, 4);
const v = await ledger.validate();
ok('the on-disk ledger validates', v.ok, JSON.stringify(v.problems));

const h = await ledger.health();
eq('on-disk health counts the claim', h.counts.claims, 1);

/* 原子写：不应留下临时文件 */
const sourceDirFiles = await fs.readdir(path.join(kbRoot, 'sources'));
ok('no temp files are left behind', sourceDirFiles.every((n) => n.endsWith('.json')),
  sourceDirFiles.join(','));

/* ------------------------------------------------------------ 10. 幂等入库 */

section('10. idempotent ingestion');

const dupA = await upsertPassage(ledger, {
  sourceId: s1.id, locator: { kind: 'page', page: 20 }, content: 'the lattice constant is 3.16 A',
});
const dupB = await upsertPassage(ledger, {
  sourceId: s1.id, locator: { kind: 'page', page: 21 }, content: 'the lattice constant is 3.16 A',
});
ok('the first ingestion creates', dupA.created);
ok('the second ingestion reuses', !dupB.created);
eq('both point at the same passage', dupA.passage.id, dupB.passage.id);

// 同内容不同来源：必须各自保留，因为"两份独立证据"和"一句话说了两遍"是不同的事
const vidSource = (await ledger.addSource({ kind: 'video', title: 'V', identifiers: { platform: 'bilibili' } })).record;
const crossSource = await upsertPassage(ledger, {
  sourceId: vidSource.id, locator: { kind: 'timestamp', tStart: 12 }, content: 'the lattice constant is 3.16 A',
});
ok('same text from a different source is a new passage', crossSource.created);

const dups = await findDuplicatePassages(ledger, 'the lattice constant is 3.16 A');
eq('two passages share that text', dups.length, 2);

/* --------------------------------------------------------- 11. 版本闸门 */

section('11. schema gate');

const futureRoot = path.join(tmpRoot, 'kb-future');
await fs.mkdir(futureRoot, { recursive: true });
await fs.writeFile(path.join(futureRoot, 'ledger.json'), JSON.stringify({ schemaVersion: 99 }));
await throwsAsync('opening a newer kb is refused rather than silently degrading',
  () => openLedger(futureRoot), 'schema-version-unsupported');

/* ------------------------------------------------------------ 结果汇总 */

await fs.rm(tmpRoot, { recursive: true, force: true });

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
