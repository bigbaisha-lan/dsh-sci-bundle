/**
 * 留出集自动验证。
 *
 * ## 与 holdout-rhetoric.mjs 的分工
 *
 *   holdout-rhetoric.mjs  诊断用：输出明细供人核对，不做通过/失败判定
 *   这个脚本              门禁用：对**结构性事实**做断言，可进 CI
 *
 * 为什么能自动判定：结构提取的正确性有客观标准——
 * 一篇论文里"Introduction / Results / Conclusion"这些小节
 * 如果没被认出来，就是错的，不需要人来判断。
 *
 * 而"这一节属于什么论证功能"没有唯一答案，所以那部分留在诊断脚本里。
 *
 * ## 断言的设计原则
 *
 * 只断言**不可能是错的**那些：
 *   · 必须认出 Introduction
 *   · 必须认出 References 或 Bibliography
 *   · 不能把表格单元格当标题（如 "BERTBASE"、"EN-DE"）
 *   · 节的顺序必须与原文一致
 *
 * 不断言"必须认出 12 节"——不同论文节数本来就不同。
 *
 * 运行：
 *   node scripts/holdout-pdf.mjs
 *   没装 PyMuPDF 时自动跳过并说明（不静默通过）
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { extractPdfStructure, pdfCapability, toRhetoricSample } from '../packages/adapters/src/pdf.js';
import { analyseRhythm, parseStructure } from '../packages/adapters/src/rhetoric.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOLDOUT = path.resolve(HERE, '..', '_holdout');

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

/* ---------------------------------------------------------------- 前置检查 */

section('0. capability');

const capability = await pdfCapability();
console.log(`  python: ${capability.python ?? '(not found)'}`);
console.log(`  engine: ${capability.engineExists ? '存在' : '缺失'}`);

if (!capability.available) {
  console.log('\n  SKIP  PDF 提取不可用，本套验证跳过');
  console.log(`  ${capability.hint ?? ''}`);
  console.log('  注意：跳过不等于通过。装了 PyMuPDF 之后必须重跑。');
  process.exit(0);
}

ok('a python with PyMuPDF is available', capability.available === true);
ok('the engine script exists', capability.engineExists === true);

/* ------------------------------------------------------------ 准备留出集 */

let pdfs = [];
try {
  pdfs = (await fs.readdir(HOLDOUT)).filter((n) => n.endsWith('.pdf'));
} catch {
  console.log(`\n  SKIP  留出集目录不存在：${HOLDOUT}`);
  process.exit(0);
}

if (pdfs.length === 0) {
  console.log('\n  SKIP  留出集里没有 PDF');
  process.exit(0);
}

section(`1. structure on ${pdfs.length} real papers`);

/** 每篇论文的断言。键是文件名片段，值是必须出现/不得出现的标题。 */
const EXPECTATIONS = {
  '1706.03762': {
    mustHave: ['introduction', 'conclusion', 'references', 'model architecture'],
    mustNotHave: ['en-de', 'en-fr', 'wsj', 'layer type', 'operations'],
  },
  '1810.04805': {
    mustHave: ['introduction', 'related work', 'conclusion', 'references'],
    mustNotHave: ['bertbase', 'bertlarge', 'sst-2', 'sts-b'],
  },
  '2005.14165': {
    mustHave: ['introduction', 'results', 'conclusion', 'limitations'],
    mustNotHave: ['lambada', 'anli', 'gpt-3 xl', 'triviaqa'],
  },
};

for (const file of pdfs) {
  const key = Object.keys(EXPECTATIONS).find((k) => file.includes(k));
  const full = path.join(HOLDOUT, file);

  const result = await extractPdfStructure(full);

  ok(`${file}: extraction succeeds`, result.ok === true, result.error);
  if (result.ok !== true) continue;

  ok(`${file}: structure is parsed`, result.parsed === true, result.reason);
  ok(`${file}: a body font size is detected`, typeof result.bodySize === 'number' && result.bodySize > 0);

  const headings = (result.headingsSeen ?? []).map((h) => String(h).toLowerCase());
  const sections = Array.isArray(result.sections) ? result.sections : [];

  ok(`${file}: sections are produced`, sections.length >= 3, `got ${sections.length}`);
  ok(`${file}: every section carries its heading`, sections.every((s) => typeof s.heading === 'string' && s.heading !== ''));
  ok(`${file}: every section carries its body`, sections.every((s) => typeof s.body === 'string' && s.body.length > 0));
  ok(`${file}: every section records its font size`, sections.every((s) => typeof s.fontSize === 'number'));

  const expectation = key === undefined ? null : EXPECTATIONS[key];
  if (expectation !== null) {
    for (const needle of expectation.mustHave) {
      ok(`${file}: recognises "${needle}"`,
        headings.some((h) => h.includes(needle)),
        `headings: ${headings.slice(0, 8).join(' | ')}`);
    }
    for (const needle of expectation.mustNotHave) {
      ok(`${file}: does not mistake "${needle}" for a heading`,
        !headings.some((h) => h.includes(needle)),
        `found in: ${headings.filter((h) => h.includes(needle)).slice(0, 3).join(' | ')}`);
    }
  }

  // 页码单调不降：结构顺序必须与原文档一致
  const pages = sections.map((s) => s.page);
  ok(`${file}: section order follows the document`,
    pages.every((p, i) => i === 0 || p >= pages[i - 1]),
    `pages: ${pages.join(',')}`);

  // 桥接到 rhetoric 层后仍然可用
  const sample = toRhetoricSample(result, { title: file });
  ok(`${file}: bridges to a rhetoric sample`, sample !== null);
  if (sample !== null) {
    const parsed = parseStructure(sample.text);
    ok(`${file}: the bridged text re-parses`, parsed.parsed === true && parsed.sections.length >= 3,
      `got ${parsed.sections.length}`);
  }
}

/* ------------------------------------------------- 节奏指标不能明显违背事实 */

section('2. rhythm sanity');

// 真实论文学到的节奏必须落在常识区间内：
// 没有判断句 = 切句失败；罗列比例超过 60% = 判据错配
for (const file of pdfs) {
  const full = path.join(HOLDOUT, file);
  const result = await extractPdfStructure(full);
  if (result.ok !== true) continue;

  const fullText = (result.sections ?? []).map((s) => s.body).join('\n\n');
  if (fullText.trim() === '') continue;

  const rhythm = analyseRhythm(fullText);
  ok(`${file}: sentences are split`, rhythm.sentences > 20, `got ${rhythm.sentences}`);
  ok(`${file}: judgement sentences are found`,
    Number.isFinite(rhythm.judgementEveryNSentences),
    'no judgement found in a whole paper');
  ok(`${file}: enumeration ratio stays plausible`,
    rhythm.enumerationRatio < 0.6,
    `${(rhythm.enumerationRatio * 100).toFixed(0)}%`);

  console.log(`  (${file}: ${rhythm.sentences} sentences, judgement every `
    + `${rhythm.judgementEveryNSentences}, enumeration ${(rhythm.enumerationRatio * 100).toFixed(1)}%)`);
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('说明：这些断言只覆盖"结构是否被正确识别"这类客观事实。');
  console.log('     功能分类的合理性仍需人工核对（见 holdout-rhetoric.mjs）。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
