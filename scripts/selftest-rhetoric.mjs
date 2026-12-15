/**
 * 范文学习引擎 + 双库通道 自检。
 *
 * 这一套测试的难点在于：结构分析没有"唯一正确答案"。
 * 所以策略是**构造已知结构的样本**，让期望值可判定：
 *   - 一个刻意写成"罗列"的样本 → 必须被判为罗列
 *   - 一个刻意写成"论证"的样本 → 必须不判为罗列
 *   - 一个三段式完整的缺口 → 必须被抽到
 *
 * 运行：node scripts/selftest-rhetoric.mjs
 */

import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';

import {
  SECTION_FUNCTIONS,
  analyseRhythm,
  backtest,
  classifySection,
  extractGapPattern,
  learnRhetoric,
  parseStructure,
} from '../packages/adapters/src/rhetoric.js';
import {
  parseFrontmatter,
  parseZoteroYear,
  probeObsidian,
  probeZotero,
  readObsidianNotes,
  writeObsidianNote,
  zoteroToSourceInputs,
} from '../packages/adapters/src/vaults.js';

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

/* ======================================================== 1. 结构与功能 */

section('1. structure and function');

const NUMBERED_PAPER = `1. Introduction
Oxidation of ceramics is a long standing problem in high temperature applications. Several groups have studied it.

2. Related Work
Zhang et al. (2019) studied the oxidation behavior of X. Li et al. (2020) proposed a model. Wang and Zhao (2021) reported new data. Sun et al. (2022) measured the products.

3. Research Gap
It is well established that temperature drives oxidation. However, no existing calibration path can hold accuracy under a thermal gradient. Therefore, this study proposes a gradient aware calibration.

4. Method
We used a tube furnace with three zones.

5. Results
The measured peak was at 34.2 degrees.`;

const structure = parseStructure(NUMBERED_PAPER);
eq('five sections are parsed', structure.sections.length, 5, JSON.stringify(structure.sections.map((s) => s.heading)));
eq('parsing succeeds', structure.parsed, true);
eq('the first heading is Introduction', structure.sections[0].heading, 'Introduction');
ok('the section body is captured', structure.sections[4].body.includes('34.2'));

// 功能分类
eq('Introduction is framing', classifySection('Introduction').function, 'framing');
eq('Related Work is positioning', classifySection('Related Work').function, 'positioning');
eq('Research Gap is gap', classifySection('Research Gap').function, 'gap');
eq('Method is justification', classifySection('Method').function, 'justification');
eq('Results is evidence', classifySection('Results').function, 'evidence');
eq('Limitations is limitation', classifySection('Limitations').function, 'limitation');
eq('Discussion is interpretation', classifySection('Discussion').function, 'interpretation');
eq('a chinese heading works', classifySection('研究缺口').function, 'gap');
eq('an unknown heading gets no function', classifySection('Appendix A').function, null);

// 标题命中比正文命中更可信
const titleHit = classifySection('Research Gap', 'nothing relevant here');
const bodyHit = classifySection('Section Seven', 'there is a research gap');
eq('title match is high confidence', titleHit.confidence, 'high');
ok('body-only match is lower confidence', bodyHit.confidence !== 'high', bodyHit.confidence);

// 无结构文本退化
const noStructure = parseStructure('Just a wall of text about ceramics without any headings at all. It goes on and on.');
eq('an unstructured text yields one section', noStructure.sections.length, 1);
eq('and it is marked as unparsed', noStructure.parsed, false);
ok('the reason is stated', typeof noStructure.reason === 'string');

/* ============================================================ 2. 节奏 */

section('2. rhythm');

// 纯罗列：每句一个作者，没有判断
const enumeration = 'Zhang et al. (2019) studied X. Li et al. (2020) proposed Y. Wang and Zhao (2021) found Z. Sun et al. (2022) reported W.';
const enumRhythm = analyseRhythm(enumeration);
eq('four sentences are counted', enumRhythm.sentences, 4);
ok('enumeration ratio is high', enumRhythm.enumerationRatio >= 0.75, String(enumRhythm.enumerationRatio));
eq('no judgement is found', enumRhythm.judgementCount, 0);
eq('the judgement interval is infinite', enumRhythm.judgementEveryNSentences, Infinity);

// 真正的论证：有转折、对比、收束
const argument = 'Zhang (2019) and Li (2020) disagree on the mechanism, attributing it to temperature and grain boundary respectively. Whereas Li controlled the atmosphere, the discrepancy likely comes from measurement conditions. Therefore the current consensus is weaker than it appears. However, none of these studies tested industrial conditions.';
const argRhythm = analyseRhythm(argument);
ok('judgements are detected', argRhythm.judgementCount >= 2, String(argRhythm.judgementCount));
ok('the judgement interval is finite', Number.isFinite(argRhythm.judgementEveryNSentences));
ok('enumeration ratio is low', argRhythm.enumerationRatio <= 0.25, String(argRhythm.enumerationRatio));
ok('citations are counted', argRhythm.citationCount >= 1, String(argRhythm.citationCount));

// 句长变化
eq('a single sentence has no length variation', analyseRhythm('One short sentence.').lengthVariation, 0);
const varied = analyseRhythm('Short one. This is a considerably longer sentence that keeps going for a while. Short again.');
ok('mixed lengths produce variation', varied.lengthVariation > 0.2, String(varied.lengthVariation));

/* ============================================================ 3. 缺口 */

section('3. gap extraction');

const hardGap = 'It is well established that temperature drives oxidation. However, existing calibration methods cannot hold accuracy under a thermal gradient. Therefore, this study proposes a gradient aware calibration procedure.';
const hard = extractGapPattern(hardGap);
eq('all three legs are found', hard.complete, true);
eq('the gap is hard', hard.hardness, 'hard');
ok('a consensus sentence is captured', hard.consensusSentences.length >= 1);
ok('an insufficiency sentence is captured', hard.insufficiencySentences.length >= 1);
ok('a value sentence is captured', hard.valueSentences.length >= 1);
ok('a shape template is provided', typeof hard.shape.consensus === 'string');

const softGap = 'It is known that oxidation happens. However, further research is needed in this area. Therefore we study it.';
const soft = extractGapPattern(softGap);
eq('the soft gap is labelled soft', soft.hardness, 'soft');

const incompleteGap = 'Oxidation is important. We study it here.';
const incomplete = extractGapPattern(incompleteGap);
eq('a gap without insufficiency is incomplete', incomplete.complete, false);

/* ==================================================== 4. 多篇学习 */

section('4. learning from samples');

const sampleA = `1. Introduction
Ceramic oxidation matters for turbines.

2. Related Work
Existing studies approach this by method. Zhang et al. (2019) used thermogravimetry. Li et al. (2020) used mass spectrometry.

3. Research Gap
It is established that temperature matters. However, existing methods cannot resolve the gradient. Therefore this work develops a new approach.

4. Results
We measured a peak at 34.2 degrees and confirmed the model.`;

const sampleB = `1. Introduction
Oxidation limits lifetime.

2. Related Work
Prior work has used several methods. Wang (2018) applied XRD. Sun (2021) applied Raman.

3. Research Gap
Prior work agrees on the mechanism. However, none considered industrial atmospheres. Here we present a field study.

4. Discussion
Our data suggest a mechanism change above 800 C. However, the sample size was small.`;

const sampleC = `1. Introduction
A short introduction about oxidation.

2. Related Work
Zhang et al. (2019) studied it. Li et al. (2020) proposed a method. Wang and Zhao (2021) found results.

3. Research Gap
The field is well studied. Further research is needed here. Therefore we proceed.

4. Results
Measurements were made.`;

const spec = learnRhetoric([
  { id: 'a', title: 'Sample A', text: sampleA },
  { id: 'b', title: 'Sample B', text: sampleB },
  { id: 'c', title: 'Sample C', text: sampleC },
]);

eq('three samples are recorded', spec.sampleCount, 3);
eq('the kind is rhetoric-map', spec.kind, 'rhetoric-map');
ok('an outline is produced', Array.isArray(spec.recommendedOutline) && spec.recommendedOutline.length >= 3);
ok('the outline is ordered by position', spec.recommendedOutline[0].avgPosition <= spec.recommendedOutline[spec.recommendedOutline.length - 1].avgPosition);
ok('function guide is produced', Object.keys(spec.functionGuide).length >= 2);
ok('rhythm targets are produced', typeof spec.rhythmTargets.judgementEveryNSentences === 'number');
ok('gap pattern is summarised', spec.gapPattern.found === true);
ok('the baseline reports average sections', spec.baseline.avgSections > 0);
ok('the language is detected as english', spec.language === 'en', spec.language);
ok('all three samples parsed', spec.baseline.parseFailures === 0);

// 分类维度推断：样本里 "method/approach" 出现最多
ok('a classification dimension is inferred', spec.classificationDimension.dimension !== null || spec.classificationDimension.scores !== undefined);

// 空输入必须报错，不能静默返回空规格
let threw = false;
try { learnRhetoric([]); } catch { threw = true; }
ok('learning from nothing throws', threw);

/* ============================================================ 5. 回测 */

section('5. backtest');

const goodDraft = `1. Introduction
Ceramic oxidation remains a bottleneck for turbine blades.

2. Related Work
Approaches differ mainly by method. Zhang et al. (2019) used thermogravimetry while Li et al. (2020) relied on mass spectrometry. Although both agree that temperature dominates, their measured activation energies differ by a factor of two. Therefore the disagreement likely stems from calibration rather than physics.

3. Research Gap
The field agrees that temperature drives oxidation. However, existing calibration methods cannot hold accuracy under a thermal gradient. Therefore this study develops a gradient aware procedure.

4. Results
A peak at 34.2 degrees was confirmed. However, the sample set remained limited.`;

const goodReport = backtest(spec, goodDraft);
eq('the good draft is parsed', goodReport.parsed, true);
ok('the good draft does not fail on structure', goodReport.verdict !== 'needs-work' || goodReport.findings.every((f) => f.severity !== 'error'),
  JSON.stringify(goodReport.findings));
ok('a report carries sections', goodReport.sections.length >= 3);

const enumDraft = `1. Introduction
Zhang et al. (2019) studied X. Li et al. (2020) proposed Y. Wang and Zhao (2021) found Z. Sun et al. (2022) reported W.`;

const enumReport = backtest(spec, enumDraft);
eq('the enumerating draft needs work', enumReport.verdict, 'needs-work');
ok('enumeration is flagged', enumReport.findings.some((f) => f.rule === 'enumeration-ratio' || f.rule === 'judgement-interval'));

const noGapDraft = `1. Introduction
Ceramics matter. However, they degrade.
2. Related Work
Zhang et al. (2019) studied it. Li et al. (2020) proposed more. Wang (2021) reported results.
3. Results
We measured things. However the data were noisy.`;
const noGapReport = backtest(spec, noGapDraft);
ok('a missing gap section is flagged', noGapReport.findings.some((f) => f.rule === 'missing-gap'));

/* ==================================================== 6. Zotero 辅助 */

section('6. zotero helpers');

eq('a full date is parsed', parseZoteroYear('2024-12-00 2024-12'), 2024);
eq('a bare year is parsed', parseZoteroYear('2019'), 2019);
eq('an english month is parsed', parseZoteroYear('March 2021'), 2021);
eq('garbage yields null', parseZoteroYear('n.d.'), null);
eq('empty yields null', parseZoteroYear(''), null);

const zoteroInputs = zoteroToSourceInputs([{
  itemId: 42,
  itemType: 'journalArticle',
  title: 'Compound radar jamming recognition based on signal source separation',
  doi: '10.1016/j.sigpro.2023.109246',
  year: 2024,
  abstract: 'We propose a method.',
  venue: 'Signal Processing',
  url: null,
  language: 'en',
  authors: ['Zhang, S.', 'Li, M.'],
}]);
eq('one input is produced', zoteroInputs.length, 1);
eq('the source kind is paper', zoteroInputs[0].kind, 'paper');
eq('provenance says zotero', zoteroInputs[0].provenance.how, 'zotero');
eq('the zotero item id is kept', zoteroInputs[0].provenance.zoteroItemId, '42');
eq('the doi is kept', zoteroInputs[0].identifiers.doi, '10.1016/j.sigpro.2023.109246');
eq('a record with an abstract is indexed', zoteroInputs[0].searchProvenance.readLevel, 'indexed');

// 探测：找不到时要给出候选路径，不能只说失败
const zoteroProbe = await probeZotero(undefined);
ok('probing zotero returns candidates', Array.isArray(zoteroProbe.candidates) && zoteroProbe.candidates.length > 0);
ok('the probe reports found or not', typeof zoteroProbe.found === 'boolean');
console.log(`  (zotero probe: found=${zoteroProbe.found}${zoteroProbe.dir === undefined ? '' : ` dir=${zoteroProbe.dir}`})`);

/* ================================================== 7. Obsidian 辅助 */

section('7. obsidian helpers');

const fm = parseFrontmatter('---\ntitle: "A note"\nyear: 2024\ntags:\n  - oxidation\n  - ceramics\n---\n\nBody text.');
eq('frontmatter title is parsed', fm.title, 'A note');
eq('frontmatter year is parsed', fm.year, '2024');
ok('frontmatter array is parsed', Array.isArray(fm.tags) && fm.tags.length === 2);
eq('the first array item is right', fm.tags[0], 'oxidation');
eq('no frontmatter yields an empty object', Object.keys(parseFrontmatter('no frontmatter here')).length, 0);

const tmpVault = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-vault-'));

const note1 = await writeObsidianNote({
  vaultDir: tmpVault,
  folder: 'ResearchDesk',
  filename: 'Zhang 2019 oxidation',
  frontmatter: { title: 'Zhang 2019', year: 2019, role: 'support', tags: ['oxidation'] },
  body: 'This paper found that temperature dominates.',
});
ok('a note is written', note1.written === true);
eq('the first write is not renamed', note1.renamed, false);
const noteText = await fs.readFile(note1.path, 'utf8');
ok('the note carries frontmatter', noteText.startsWith('---\n'));
ok('the note carries the body', noteText.includes('temperature dominates'));
ok('the title is quoted when it needs quoting', noteText.includes('title: "Zhang 2019"') || noteText.includes('title: Zhang 2019'));

// 同名不覆盖
const note2 = await writeObsidianNote({
  vaultDir: tmpVault,
  folder: 'ResearchDesk',
  filename: 'Zhang 2019 oxidation',
  frontmatter: { title: 'second' },
  body: 'Second note.',
});
eq('the second write is renamed', note2.renamed, true);
ok('the two paths differ', note1.path !== note2.path);
const originalStillThere = await fs.readFile(note1.path, 'utf8');
ok('the original is not overwritten', originalStillThere.includes('temperature dominates'));

// 非法文件名字符被净化
const dirty = await writeObsidianNote({
  vaultDir: tmpVault,
  folder: 'ResearchDesk',
  filename: 'bad/name:with*chars?',
  frontmatter: {},
  body: 'x',
});
ok('invalid characters are stripped', !path.basename(dirty.path).includes('/') && !path.basename(dirty.path).includes(':'),
  path.basename(dirty.path));

// 读取回来
const read = await readObsidianNotes({ vaultDir: tmpVault });
ok('notes can be read back', read.notes.length >= 2, String(read.notes.length));
ok('frontmatter survives a round trip', read.notes.some((n) => n.frontmatter.title !== undefined));

const probe = await probeObsidian(tmpVault);
eq('probing an explicit vault finds it', probe.found, true);

await fs.rm(tmpVault, { recursive: true, force: true });

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
