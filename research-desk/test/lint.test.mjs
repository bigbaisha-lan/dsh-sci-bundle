// Lint: Chinese/English branches, gaps, document diagnosis.
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseParagraph, analyseGap, diagnoseDocument, splitSentences, isChinese } from '../src/core/lint.js';

test('Chinese enumeration regression detected', () => {
  const r = analyseParagraph('张三等人（2019）研究了融合。李四等人（2020）提出了方法。王五等人（2021）发现了结果。');
  assert.equal(r.lang, 'zh');
  assert.ok(r.findings.some((f) => f.rule === 'enumeration-regress'));
  assert.equal(r.verdict, 'regressed');
});

test('Chinese enumeration regression also detects 改进/评估 style verbs', () => {
  const r = analyseParagraph('张三（2020）研究了方法A。李四（2021）提出了方法B。王五（2022）改进了方法C。');
  assert.equal(r.lang, 'zh');
  assert.ok(r.findings.some((f) => f.rule === 'enumeration-regress'));
  assert.equal(r.verdict, 'regressed');
});

test('English enumeration regression detected (initials do not split sentences)', () => {
  const r = analyseParagraph('Smith (2019) studied fusion. Jones (2020) proposed a method. Brown (2021) found improved results.');
  assert.equal(r.lang, 'en');
  assert.equal(r.sentences, 3);
  assert.ok(r.findings.some((f) => f.rule === 'enumeration-regress'));
});

test('Judgement markers differ by language branch', () => {
  const en = analyseParagraph('However, we argue this method fails under low temperature.');
  assert.equal(en.findings.length, 0);
  const zh = analyseParagraph('然而，本文认为该方法在低温下失效。');
  assert.equal(zh.findings.length, 0);
});

test('Paragraph without judgement gets a warning, not an error', () => {
  const r = analyseParagraph('这是一句陈述。这是另一句陈述。');
  assert.ok(r.findings.some((f) => f.rule === 'no-judgement' && f.severity === 'warn'));
  assert.equal(r.verdict, 'weak', 'no-judgement alone is weak, not regressed');
});

test('Soft and hard gaps', () => {
  const soft = analyseGap('尚需深入研究该问题。', 'empirical');
  assert.equal(soft.hardness, 'soft');
  assert.ok(soft.findings.some((f) => f.rule === 'soft-gap'));
  const hard = analyseGap('现有方法在低温条件下无法回答该问题。');
  assert.equal(hard.hardness, 'hard');
  const enSoft = analyseGap('Further research is needed in this area.');
  assert.equal(enSoft.hardness, 'soft');
  const enHard = analyseGap('Existing methods cannot answer the question under low temperature.');
  assert.equal(enHard.hardness, 'hard');
});

test('Document diagnosis and first attention pointer', () => {
  const md = '# Background\n\nSmith (2019) studied fusion. Jones (2020) proposed a method. Brown (2021) found improved results.\n\n## 缺口\n\n尚需深入研究该问题。';
  const d = diagnoseDocument(md);
  assert.equal(d.totals.paragraphs, 2);
  assert.equal(d.totals.regressed, 1);
  assert.equal(d.totals.gapBlocked, 1);
  assert.equal(d.firstAttention?.heading, 'Background');
});

test('Sentence splitter and language detection', () => {
  assert.equal(splitSentences('A. Smith studied X. He found Y.').length, 2);
  assert.equal(isChinese('这是一个中文段落，超过二十个字符以便判断语言。'), true);
  assert.equal(isChinese('This is an English paragraph.'), false);
});
