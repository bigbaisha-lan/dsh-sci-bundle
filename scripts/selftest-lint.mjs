/**
 * 论证 lint 自检。
 *
 * 测试策略与前面的契约测试不同：这里测的是**判断力**，
 * 所以必须有正反样本对——同一段论证，改掉一个特征，
 * 结论就必须翻转。只测"罗列会被抓"是不够的，
 * 还要测"真正的论证不会被误伤"，否则这个 lint 会把好稿子也打回。
 *
 * 运行：node scripts/selftest-lint.mjs
 */

import {
  analyseGap,
  analyseParagraph,
  diagnoseDocument,
} from '../packages/core/src/lint.js';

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

/* ------------------------------------------------ 1. 罗列的典型形态必须被抓 */

section('1. enumeration must be caught');

// 这是最典型的"逐篇概括"：每句一个作者、一个年份、一个动作，没有收束
const pureEnumeration = [
  '张三等人（2019）研究了X材料的氧化行为。',
  '李四等人（2020）提出了Y方法用于测量氧化速率。',
  '王五和赵六（2021）发现Z条件下氧化速率显著提高。',
  '孙七等人（2022）报告了W温度的氧化产物组成。',
].join('');

const enumResult = analyseParagraph(pureEnumeration);
ok('pure enumeration is flagged as regressed', enumResult.verdict === 'regressed', enumResult.verdict);
const enumFinding = enumResult.findings.find((f) => f.rule === 'enumeration-regress');
ok('the enumeration rule fires', enumFinding !== undefined);
ok('the finding names which sentences', Array.isArray(enumFinding?.sentenceIndexes) && enumFinding.sentenceIndexes.length >= 3);
ok('the finding gives evidence, not just a verdict', typeof enumFinding?.evidence === 'string' && enumFinding.evidence.length > 0);

/* ------------------------------------- 2. 同样长度的真正论证不能被误伤 */

section('2. genuine argument must not be caught');

// 同样的信息量，但每一句都在推进判断：有转折、有对比、有收束
const genuineArgument = [
  '张三等人（2019）与李四等人（2020）对X材料氧化行为的结论并不一致：前者认为速率受温度主导，后者归因于晶界密度。',
  '这一分歧的根源可能在于两者采用的气氛条件不同，而相比之下，王五（2021）在相同气氛下复现了张三的结果。',
  '因此，现有研究的分歧更可能来自测量条件而非材料本身的差异。',
  '然而，这些工作都在实验室尺度完成，尚无人验证其在现场条件下的适用性。',
].join('');

const argResult = analyseParagraph(genuineArgument);
ok('a genuine argument is not marked regressed', argResult.verdict !== 'regressed', argResult.verdict);

/* ---------------------------------------- 3. 无收束判断的段落要提醒 */

section('3. paragraph without a closing judgement');

const noJudgement = [
  '氧化行为受温度影响。',
  '湿度也被认为是一个因素。',
].join('');

const nj = analyseParagraph(noJudgement);
ok('a flat two-sentence paragraph is weak', nj.verdict === 'weak', nj.verdict);
ok('the no-judgement rule fires', nj.findings.some((f) => f.rule === 'no-judgement'));

// 加一个转折词就该变成有判断
const withTurning = '氧化行为受温度影响。湿度也被认为是一个因素，但两者的交互作用尚未被量化。';
const tj = analyseParagraph(withTurning);
ok('adding a real judgement clears the warning', tj.verdict !== 'weak', tj.verdict);

/* ----------------------------------------------- 4. 以引代论要被识别 */

section('4. citation replacing argument');

const citationDense = '氧化行为已有大量研究[1][2][3][4]。';
const cd = analyseParagraph(citationDense);
ok('citation density without argument is flagged',
  cd.findings.some((f) => f.rule === 'citation-dense-no-argument'));

/* ------------------------------------------------ 5. 缺口：软表述必须拦截 */

section('5. gap · soft wording is blocked');

const SOFT_CASES = [
  '该领域尚需进一步研究。',
  '相关机制有待深入探讨。',
  '目前这方面的研究较少。',
  '现有方法仍有待完善。',
];
for (const text of SOFT_CASES) {
  const r = analyseGap(text);
  eq(`soft gap is blocked: "${text.slice(0, 12)}…"`, r.verdict, 'blocked');
  ok(`soft gap is labelled soft: "${text.slice(0, 12)}…"`, r.hardness === 'soft');
}

/* ------------------------------------------------ 6. 缺口：硬表述要通过 */

section('6. gap · hard wording passes');

const HARD_CASES = [
  '现有标定方法在现场条件下无法回答温度梯度如何影响测量精度的问题。',
  '现有研究没有考虑长时间暴露后的晶界演化。',
  '缺少针对工业气氛条件的实证数据。',
];
for (const text of HARD_CASES) {
  const r = analyseGap(text);
  eq(`hard gap is not blocked: "${text.slice(0, 12)}…"`, r.verdict !== 'blocked', true);
  eq(`hard gap is labelled hard: "${text.slice(0, 12)}…"`, r.hardness, 'hard');
}

/* ------------------------------------------ 7. 缺口类型与措辞是否一致 */

section('7. gap type consistency');

const methodMismatch = analyseGap('现有理论无法解释这一现象。', 'methodological');
ok('a type mismatch is flagged',
  methodMismatch.findings.some((f) => f.rule === 'gap-type-mismatch'),
  JSON.stringify(methodMismatch.findings.map((f) => f.rule)));

const methodMatch = analyseGap('现有测量方法在现场条件下无法使用。', 'methodological');
ok('a matching type is not flagged',
  !methodMatch.findings.some((f) => f.rule === 'gap-type-mismatch'));

/* ------------------------------------------- 8. 整篇诊断：分节与指针 */

section('8. whole document');

const doc = `# 1 引言

氧化行为研究已有数十年历史。

# 2 研究现状

张三等人（2019）研究了X材料。李四等人（2020）提出了Y方法。王五等人（2021）发现Z条件。孙七等人（2022）报告了W温度。

综上所述，现有研究在实验尺度上已相当充分，但没有任何一项工作把气氛与温度放在同一模型里考察。

# 3 研究缺口

现有方法尚需进一步深入研究。

# 4 结论

本文提出一套联合模型。
`;

const diagnosis = diagnoseDocument(doc);
eq('every section is analysed', diagnosis.sections.length, 4);
ok('the enumeration section is flagged',
  diagnosis.sections.some((s) => s.heading.includes('研究现状') && s.summary.regressed > 0));
ok('the gap section is recognised as a gap section',
  diagnosis.sections.some((s) => s.isGapSection === true));
ok('the soft gap blocks the document',
  diagnosis.totals.gapBlocked >= 1, `gapBlocked=${diagnosis.totals.gapBlocked}`);
ok('a first-attention pointer is produced', diagnosis.firstAttention !== null);
ok('the pointer names a section', typeof diagnosis.firstAttention?.heading === 'string');

/* ------------------------------------- 9. 干净文档不应产生任何严重问题 */

section('9. a clean document stays clean');

const clean = `# 1 研究现状

张三（2019）与李四（2020）对同一现象的结论相反，前者归因于温度，后者归因于晶界。这一分歧的根源在于两者采用的气氛不同，因此现有结论不能直接迁移到工业条件下。

# 2 研究缺口

现有标定方法在存在温度梯度的现场条件下无法保证测量精度，缺少针对该条件的实证数据。
`;

const cleanDiag = diagnoseDocument(clean);
eq('a clean document has no regressions', cleanDiag.totals.regressed, 0);
eq('a clean document has no blocked gaps', cleanDiag.totals.gapBlocked, 0);

/* ------------------------------------------------------------ 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
