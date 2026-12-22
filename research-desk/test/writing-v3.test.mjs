// v3 writing checks: sentence-level judgement, wider enumeration detection,
// soft gaps anywhere, explicit ruleVerdict/limitations, real dissect stats
// from project PDFs, and a real prepare task from human-signed claims.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../src/host/index.js';
import { openLedger, signClaim } from '../src/core/ledger.js';
import {
  analyseParagraph, analyseGap, diagnoseDocument,
} from '../src/core/lint.js';
import { analyseSectionText, buildSpec } from '../src/adapters/pdf.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_PARENT = path.resolve(TEST_DIR, '..', '..');

async function setup(t) {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-writing-v3-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const kbDir = path.join(workdir, 'kb');
  const tools = new Map();
  const ctx = {
    tools: { register(d) { tools.set(d.name, d); return () => tools.delete(d.name); } },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get(name) {
      if (name === 'workingDirectory') return { defaultDirectory: workdir };
      if (name === 'commands') return { register() { return () => {}; } };
      if (name === 'skills') return { register() { return () => {}; } };
      return undefined;
    },
    logger: { warn() {} },
  };
  apply(ctx, { kbDir, registerSkills: false });
  const write = (args) => tools.get('rd_writing').execute(args, { agent: undefined });
  const render = (args, result) => tools.get('rd_writing').output.render(args, result);
  return { workdir, kbDir, tools, write, render };
}

test('ruleVerdict / limitations make "no rule hit" explicit while legacy verdict stays compatible', () => {
  const arg = analyseParagraph('However, we argue this method fails under low temperature.');
  assert.equal(arg.verdict, 'ok', 'legacy field kept');
  assert.equal(arg.ruleVerdict, 'no-rule-hit');
  assert.match(arg.limitations, /不等于论证成立/);
  assert.ok(Array.isArray(arg.judgementSentenceIndexes) && arg.judgementSentenceIndexes.length === 1);

  const weak = analyseParagraph('这是一句陈述。这是另一句陈述。');
  assert.equal(weak.verdict, 'weak');
  assert.equal(weak.ruleVerdict, 'weak');
  assert.match(weak.limitations, /ruleVerdict=no-rule-hit/);

  const hardGap = analyseGap('现有方法在低温条件下无法回答该问题。');
  assert.equal(hardGap.hardness, 'hard');
  assert.equal(hardGap.ruleVerdict, 'no-rule-hit');
  assert.ok(hardGap.limitations.length > 0);
  const softGap = analyseGap('尚需深入研究该问题。');
  assert.equal(softGap.hardness, 'soft');
  assert.equal(softGap.ruleVerdict, 'blocked');
  assert.ok(softGap.findings.some((f) => f.rule === 'soft-gap'));

  const doc = diagnoseDocument('# A\n\nHowever, we argue this method fails under low temperature.');
  assert.equal(doc.totals.regressed, 0);
  assert.equal(doc.ruleVerdict, 'no-rule-hit');
  assert.match(doc.note, /不代表论证成立/);
  assert.ok(doc.limitations.length > 0);
});

test('judgement is sentence-level: a connective alone is not a judgement, real arguments pass', () => {
  const weakCases = [
    'However, the dataset was released in 2020. It contains 500 images.',
    '然而，该数据集于2020年发布。它包含500张图像。',
    'The benchmark was released in 2020, but it contains 500 images. The file size is 2 GB.',
  ];
  for (const text of weakCases) {
    const r = analyseParagraph(text);
    assert.equal(r.verdict, 'weak', `expected weak (no judgement): ${text}`);
    assert.ok(r.findings.some((f) => f.rule === 'no-judgement'));
    assert.equal(r.judgementSentenceIndexes.length, 0);
    assert.equal(r.findings.some((f) => f.rule === 'enumeration-regress'), false);
  }

  const argumentCases = [
    'However, we argue this method fails under low temperature. Our experiments support this claim.',
    'Although prior work has mapped fusion dynamics in tokamaks, these studies cannot explain the rapid loss of confinement. We therefore propose a boundary-condition model that accounts for it.',
    '已有研究多关注稳态条件下的约束，然而这些方法在快速瞬变的低温场景下无法解释观测到的损失。因此，本文提出一个新的框架，并说明其适用边界。',
    '尽管已有综述梳理了相关方法，但这些方法在跨尺度条件下失效，未能回答精度如何保持的问题。本文认为，需要把数据约束纳入统一框架。',
  ];
  for (const text of argumentCases) {
    const r = analyseParagraph(text);
    assert.equal(r.findings.length, 0, `real argument must not be flagged: ${text} -> ${JSON.stringify(r.findings.map((f) => f.rule))}`);
    assert.equal(r.ruleVerdict, 'no-rule-hit');
    assert.ok(r.judgementSentenceIndexes.length >= 1);
    assert.equal(r.findings.some((f) => f.rule === 'enumeration-regress'), false);
  }

  // A paragraph that mixes a summary sentence with judged sentences is argument, not a listing run.
  const mixed = 'Smith (2019) studied fusion. Jones (2020) proposed a method, but its assumptions fail at low temperature. Brown (2021) found improved results, yet these were not replicated outside one device.';
  const r = analyseParagraph(mixed);
  assert.equal(r.findings.some((f) => f.rule === 'enumeration-regress'), false);
  assert.equal(r.verdict, 'ok');
  assert.deepEqual(r.enumerationSentenceIndexes, [1]);
});

test('enumeration detection covers passive voice, year-initial and year-less English/Chinese forms', () => {
  const cases = {
    'year-initial EN': 'In 2019 Smith studied fusion. In 2020 Jones proposed a method. In 2021 Brown found improved results.',
    'passive EN': 'Fusion was studied by Smith (2019). A method was proposed by Jones (2020). Improved results were found by Brown (2021).',
    'year-less EN': 'Smith studied fusion. Jones proposed a method. Brown found improved results.',
    'passive year-less EN': 'Fusion was studied by Smith. A method was proposed by Jones. Improved results were found by Brown.',
    'year-less ZH': '张三研究了融合方法。李四提出了新的框架。王五发现了显著结果。',
    'year-less ZH with leads': '首先，张三研究了融合方法。其次，李四提出了新的框架。最后，王五发现了显著结果。',
  };
  for (const [name, text] of Object.entries(cases)) {
    const r = analyseParagraph(text);
    assert.equal(r.findings.some((f) => f.rule === 'enumeration-regress'), true, `${name} should regress: ${JSON.stringify(r.findings.map((f) => f.rule))}`);
    assert.equal(r.enumerationSentenceIndexes.length, 3, name);
    assert.equal(r.ruleVerdict, 'regressed', name);
  }
  // Non-author subjects starting with 本文 / 现有方法 are not author listings.
  const notListing = '本文提出了一个新的框架。现有方法存在明显局限。该模型在实验中表现稳定。';
  const r = analyseParagraph(notListing);
  assert.equal(r.findings.some((f) => f.rule === 'enumeration-regress'), false);
  assert.deepEqual(r.enumerationSentenceIndexes, []);
});

test('soft gaps are detected in any paragraph/section, not only under a heading spelled 缺口/gap', async (t) => {
  for (const text of ['尚需深入研究该问题。', '相关研究仍然不足。', '关于该问题的研究目前还很薄弱。', 'Existing evidence remains weak on this question.']) {
    const g = analyseGap(text);
    assert.equal(g.hardness, 'soft', text);
    assert.ok(g.findings.some((f) => f.rule === 'soft-gap'), text);
  }

  const md = [
    '# Introduction',
    '',
    '关于该问题的研究目前还很薄弱。相关研究仍然不足。',
    '',
    '## Background',
    '',
    'However, we argue prior methods fail under rapid transients. Our approach therefore targets this regime.',
    '',
    '## 缺口',
    '',
    '尚需深入研究该问题。',
  ].join('\n');
  const d = diagnoseDocument(md);
  assert.ok(d.totals.gapBlocked >= 2, `soft gaps outside gap sections must be counted: ${JSON.stringify(d.totals)}`);
  const intro = d.sections.find((s) => s.heading === 'Introduction').paragraphs[0];
  assert.equal(intro.gap?.verdict, 'blocked');
  assert.equal(intro.gap?.hardness, 'soft');
  assert.ok(intro.gapFindings.length >= 1);
  assert.ok(intro.findings.some((f) => f.rule === 'soft-gap'));
  assert.equal(intro.gapFindings.every((f) => f.rule === 'soft-gap'), true);
  const bg = d.sections.find((s) => s.heading === 'Background').paragraphs[0];
  assert.equal(bg.findings.some((f) => f.rule === 'soft-gap'), false);
  assert.equal(bg.verdict, 'ok');
  assert.equal(d.firstAttention.reason, '缺口用了软表述');
  assert.equal(d.firstAttention.heading, 'Introduction');

  // Tool handler: check always analyses gaps and surfaces soft-gap; render wording is explicit.
  const { write, render } = await setup(t);
  const softCheck = await write({ op: 'check', text: '关于该问题的研究目前还很薄弱。' });
  assert.equal(softCheck.status, 'ok');
  assert.equal(softCheck.result.verdict, 'regressed');
  assert.equal(softCheck.result.ruleVerdict, 'regressed');
  assert.ok(softCheck.result.findings.some((f) => f.rule === 'soft-gap'));
  assert.equal(softCheck.result.gap.hardness, 'soft');
  const softText = render({ op: 'check' }, softCheck)[0].text;
  assert.match(softText, /规则判定：regressed/);
  assert.match(softText, /局限：/);
  assert.match(softText, /soft-gap|软表述|软缺口/);

  const okCheck = await write({ op: 'check', text: 'However, we argue this method fails under low temperature.' });
  assert.equal(okCheck.result.verdict, 'ok');
  assert.equal(okCheck.result.ruleVerdict, 'no-rule-hit');
  const okText = render({ op: 'check' }, okCheck)[0].text;
  assert.match(okText, /规则判定：no-rule-hit/);
  assert.match(okText, /规则未命中/);
  assert.match(okText, /不代表论证成立/);

  const review = await write({ op: 'review', markdown: md });
  assert.equal(review.status, 'ok');
  assert.ok(review.result.totals.gapBlocked >= 2);
  const reviewText = render({ op: 'review' }, review)[0].text;
  assert.match(reviewText, /局限：/);
  assert.match(reviewText, /偏离清单/);
});

test('dissect returns real section statistics (sentences, judgement rhythm, enumeration ratio, gap samples)', async (t) => {
  // Pure unit check with a hand-computable mixed paragraph:
  // 3 enumeration sentences + 3 judgement sentences => ratio 0.5, judgement gaps [1, 1].
  const sampleText = '张三研究了方法A。李四提出了方法B。王五发现了方法C。然而，这些方法在低温条件下均无法解释观测结果。因此，本文提出一个新的框架。我们认为该框架在快速瞬变条件下更可靠。关于该问题的研究目前还很薄弱。';
  const stats = analyseSectionText(sampleText);
  assert.equal(stats.sentenceCount, 7);
  assert.equal(stats.enumerationCount, 3);
  assert.equal(stats.enumerationRatio, 0.429);
  assert.equal(stats.judgementCount, 3);
  assert.deepEqual(stats.judgementGaps, [1, 1]);
  assert.equal(stats.judgementMeanGap, 1);
  assert.equal(stats.softGapCount, 1);
  assert.equal(stats.softGapSamples[0].hardness, 'soft');
  assert.match(stats.softGapSamples[0].text, /很薄弱/);

  const { write, render } = await setup(t);
  const pdfCandidates = [
    path.join(PLUGIN_PARENT, '_holdout', '1706.03762.pdf'),
    path.join(PLUGIN_PARENT, '_holdout', '1810.04805.pdf'),
    path.join(PLUGIN_PARENT, 'research', 'eval', 'corpus', 'holdout', '2511.20872.pdf'),
    path.join(PLUGIN_PARENT, 'research', 'eval', 'corpus', 'holdout', '2512.11374.pdf'),
    path.join(PLUGIN_PARENT, 'research', 'eval', 'corpus', 'holdout', '2607.20430.pdf'),
  ];
  const existing = [];
  for (const f of pdfCandidates) {
    try { await fs.access(f); existing.push(f); } catch { /* skip missing */ }
  }
  if (existing.length < 5) {
    t.skip('real project PDFs are not available next to the plugin checkout');
    return;
  }
  const res = await write({ op: 'dissect', files: existing });
  assert.equal(res.status, 'ok');
  assert.equal(res.result.samplesUsed, 5);
  assert.equal(res.result.samplesFailed, 0);
  const r = res.result;
  assert.ok(r.sections.length > 20, 'TOC sections are listed');
  const withBody = r.sections.filter((s) => s.hasBody);
  assert.ok(withBody.length > 10, `most sections carry body statistics (got ${withBody.length})`);
  assert.ok(r.rhythm, 'rhythm aggregate present');
  assert.ok(r.rhythm.sectionsWithBody > 5);
  assert.ok(r.rhythm.judgementRatio.mean > 0 && r.rhythm.judgementRatio.mean <= 1);
  assert.ok(Number.isFinite(r.rhythm.judgementGapMean));
  assert.ok(Number.isFinite(r.rhythm.variability.sentenceCountStd));
  assert.ok(Number.isFinite(r.rhythm.variability.judgementRatioStd));
  assert.ok(Array.isArray(r.gapTemplates.softGapSamples) && Array.isArray(r.gapTemplates.hardGapSamples));
  assert.ok(r.gapTemplates.softGapSamples.length + r.gapTemplates.hardGapSamples.length > 0, 'gap sentence templates are extracted from real papers');
  assert.match(r.statsNote, /结构统计基于/);
  assert.ok(r.limitations.length > 0);
  assert.ok(r.sections.some((s) => s.role === 'introduction' && s.hasBody));
  assert.ok(r.sections.some((s) => s.role === 'methods' && s.hasBody));
  for (const s of withBody) {
    assert.ok(s.sentenceCount > 0);
    assert.ok(s.judgementCount + s.enumerationCount <= s.sentenceCount);
    assert.ok(s.enumerationRatio >= 0 && s.enumerationRatio <= 1);
    if (s.judgementCount >= 2) assert.ok(Number.isFinite(s.judgementMeanGap));
    assert.ok(Array.isArray(s.softGapSamples) && Array.isArray(s.hardGapSamples));
  }
  // Back-matter is excluded from rhythm aggregation.
  const refs = r.sections.find((s) => s.hasBody && s.backMatter === true);
  if (refs) assert.equal(r.rhythm.sectionsWithBody <= withBody.filter((s) => !s.backMatter).length, true);
  const text = render({ op: 'dissect' }, res)[0].text;
  assert.match(text, /结构统计/);
  assert.match(text, /变化度/);
  assert.match(text, /局限：/);

  // buildSpec stays compatible with old-shaped samples that have no body.
  const oldSpec = buildSpec([{ status: 'ok', file: 'x.pdf', tocAvailable: true, toc: [{ title: '1 Introduction', level: 1, page: 1 }] }, { status: 'unsupported', file: 'y.pdf', missing: ['pymupdf'] }]);
  assert.equal(oldSpec.sections.length, 1);
  assert.equal(oldSpec.sections[0].role, 'introduction');
  assert.equal(oldSpec.sections[0].hasBody, false);
  assert.equal(oldSpec.rhythm, null);
  assert.match(oldSpec.statsNote, /未取到章节正文/);
  assert.equal(oldSpec.samplesFailed, 1);
});

test('prepare refuses without signed claims and explains what is missing', async (t) => {
  const { kbDir, write, render } = await setup(t);
  // Empty ledger.
  const empty = await write({ op: 'prepare' });
  assert.equal(empty.status, 'blocked');
  assert.equal(empty.result.ready, false);
  assert.equal(empty.result.task, undefined);
  assert.ok(empty.result.missing.some((m) => m.code === 'no-verified-claims'));
  assert.deepEqual(empty.result.missing.find((m) => m.code === 'no-verified-claims').candidates, []);
  const emptyText = render({ op: 'prepare' }, empty)[0].text;
  assert.match(emptyText, /拒绝起草/);
  assert.match(emptyText, /缺失说明/);

  const ledger = await openLedger(kbDir);
  const { record: src1 } = await ledger.addSource({ kind: 'paper', title: 'Fusion Review', identifiers: { doi: '10.1000/fusion' }, meta: { authors: ['A Smith'], year: 2020 } });
  const { record: src2 } = await ledger.addSource({ kind: 'video', title: 'Low-temperature demo talk', identifiers: { platform: 'youtube' } });
  const { record: p1 } = await ledger.addPassage({ sourceId: src1.id, locator: { kind: 'page', page: 3 }, content: 'Method X cannot answer the rapid transient regime.' });
  const { record: p2 } = await ledger.addPassage({ sourceId: src2.id, locator: { kind: 'timestamp', tStart: 65, tEnd: 90 }, content: 'The demo fails at low temperature.', frameRefs: ['talk@65'] });
  const { record: c1 } = await ledger.addClaim({ text: 'Method X fails under rapid transients.', sectionHint: '引言', evidence: [{ passageId: p1.id, relation: 'limits' }] });
  const { record: c2 } = await ledger.addClaim({ text: 'Video frame shows failure at low temperature.', sectionHint: 'Discussion', evidence: [{ passageId: p2.id, relation: 'supports' }] });
  const { record: c3 } = await ledger.addClaim({ text: 'Unsigned claim must not enter the task.', sectionHint: '引言', evidence: [{ passageId: p1.id, relation: 'supports' }] });
  const { record: c4 } = await ledger.addClaim({ text: 'Claim without a section hint.', evidence: [{ passageId: p2.id, relation: 'supports' }] });

  // Signed? No: all are proposed. Refuse and list candidates.
  const proposed = await write({ op: 'prepare' });
  assert.equal(proposed.status, 'blocked');
  assert.equal(proposed.result.ready, false);
  const missing = proposed.result.missing.find((m) => m.code === 'no-verified-claims');
  assert.ok(missing);
  assert.ok(missing.candidates.some((c) => c.claimId === c1.id && c.status === 'proposed'));
  assert.ok(missing.candidates.some((c) => c.claimId === c2.id));
  assert.equal(proposed.result.task, undefined);
  const refusedText = render({ op: 'prepare' }, proposed)[0].text;
  assert.match(refusedText, /拒绝起草/);
  assert.match(refusedText, /no-verified-claims|候选/);

  // A human signs c1, c2, c4 (not c3).
  await signClaim(kbDir, c1.id, 'human', { decision: 'verified', note: 'checked p3' });
  await signClaim(kbDir, c2.id, 'human', { decision: 'verified' });
  await signClaim(kbDir, c4.id, 'human', { decision: 'verified' });

  const ready = await write({ op: 'prepare' });
  assert.equal(ready.status, 'ok');
  assert.equal(ready.result.ready, true);
  assert.match(ready.result.reason, /证据链已闭合/);
  assert.equal(ready.result.missing.length, 0);
  const inputs = ready.result.inputs;
  assert.equal(inputs.verifiedClaims, 3);
  assert.equal(inputs.evidencePassages, 2);
  assert.equal(inputs.evidenceEdges, 3);
  assert.equal(inputs.sources, 2);
  assert.equal(inputs.claims, 4);

  const task = ready.result.task;
  assert.ok(task && Array.isArray(task.sections));
  assert.equal(task.sections.length, 3, 'grouped by sectionHint with a fallback group');
  const intro = task.sections.find((s) => s.sectionHint === '引言');
  const discussion = task.sections.find((s) => s.sectionHint === 'Discussion');
  const fallback = task.sections.find((s) => s.sectionHint === '（未指定章节）');
  assert.ok(intro && discussion && fallback);
  assert.deepEqual(intro.claims.map((c) => c.claimId), [c1.id], 'unsigned c3 excluded');
  assert.equal(intro.evidenceCount, 1);
  assert.deepEqual(intro.sourceIds, [src1.id]);
  const claim1 = intro.claims[0];
  assert.equal(claim1.text, 'Method X fails under rapid transients.');
  assert.equal(claim1.signedBy, 'human');
  assert.ok(typeof claim1.signedAt === 'string');
  assert.equal(claim1.signedNote, 'checked p3');
  assert.equal(claim1.evidence.length, 1);
  const ev1 = claim1.evidence[0];
  assert.equal(ev1.passageId, p1.id);
  assert.equal(ev1.relation, 'limits');
  assert.equal(ev1.sourceId, src1.id);
  assert.equal(ev1.sourceTitle, 'Fusion Review');
  assert.equal(ev1.sourceKind, 'paper');
  assert.equal(ev1.sourceIdentifiers.doi, '10.1000/fusion');
  assert.deepEqual(ev1.locator, { kind: 'page', page: 3 });
  assert.equal(ev1.quote, 'Method X cannot answer the rapid transient regime.');
  assert.equal(ev1.contentTruncated, false);

  const ev2 = discussion.claims[0].evidence[0];
  assert.equal(ev2.locator.kind, 'timestamp');
  assert.equal(ev2.locator.tStart, 65);
  assert.equal(ev2.locator.tEnd, 90);
  assert.deepEqual(ev2.frameRefs, ['talk@65']);
  assert.equal(ev2.sourceTitle, 'Low-temperature demo talk');
  assert.equal(discussion.evidenceCount, 1);
  assert.deepEqual(fallback.claims.map((c) => c.claimId), [c4.id]);
  assert.equal(fallback.claims[0].evidence[0].relation, 'supports');

  assert.equal(task.constraints.length, 5);
  assert.ok(task.constraints.some((x) => /只能使用/.test(x)));
  assert.ok(task.constraints.some((x) => /refutes|limits/.test(x)));
  assert.ok(task.constraints.some((x) => /ruleVerdict=no-rule-hit/.test(x)));
  assert.deepEqual(task.coverage, { sections: 3, claims: 3, evidencePassages: 2, evidenceEdges: 3, sources: 2 });

  const readyText = render({ op: 'prepare' }, ready)[0].text;
  assert.match(readyText, /可以起草：任务已按 sectionHint 分组/);
  assert.match(readyText, /起草任务：3 节/);
  assert.match(readyText, /硬约束 5 条/);
  assert.match(readyText, /\[引言\]/);

  // If a referenced passage disappears after signing, prepare refuses with a precise missing entry.
  await fs.rm(path.join(kbDir, 'passages', `${p2.id}.json`));
  const dangling = await write({ op: 'prepare' });
  assert.equal(dangling.status, 'blocked');
  assert.equal(dangling.result.ready, false);
  assert.equal(dangling.result.task, undefined);
  const missingPassages = dangling.result.missing.find((m) => m.code === 'evidence-passages-missing');
  assert.ok(missingPassages);
  assert.ok(missingPassages.count >= 2);
  assert.ok(missingPassages.refs.some((r) => r.passageId === p2.id));
});
