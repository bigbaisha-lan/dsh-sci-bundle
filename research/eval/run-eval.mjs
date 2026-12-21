#!/usr/bin/env node
/**
 * Research Desk · M2 evaluation harness (local-only corpus; zero npm deps)
 *
 * Usage:
 *   node research/eval/run-eval.mjs [--fetch] [--out <dir>]
 *
 * What it measures:
 *   1. corpus manifest integrity (files present, sizes; optional SHA-256; --fetch fills missing PDFs)
 *   2. model set: rd_writing(dissect) inputs -> extractPdfStructure + buildSpec (6 PDFs target 5–10)
 *   3. holdout set: TOC availability / section counts (24 PDFs); TOC extraction uses PDF bookmarks as input
 *   4. section role draft agreement: classifyHeading(title) vs assistant-draft annotations
 *      (draft labels are NOT human-reviewed; this is a smoke/agreement metric, not official accuracy)
 *   5. zh/en lint controls: analyseParagraph / analyseGap vs hand-written expected labels
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { extractPdfStructure, buildSpec, classifyHeading } from '../../research-desk/src/adapters/pdf.js';
import { analyseParagraph, analyseGap } from '../../research-desk/src/core/lint.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE);
const args = process.argv.slice(2);
const DO_FETCH = args.includes('--fetch');
const outIdx = args.indexOf('--out');
const OUT_DIR = outIdx >= 0 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : path.join(ROOT, 'reports');

async function ensureCorpus(manifest) {
  const missing = [];
  for (const e of manifest.entries) {
    const abs = path.join(ROOT, e.file);
    try { await fs.access(abs); continue; } catch { missing.push(e); }
    if (!DO_FETCH) continue;
    console.log(`fetching ${e.id} ...`);
    const r = await fetch(e.pdfUrl, { headers: { 'user-agent': 'Mozilla/5.0 research-desk-eval' } });
    if (r.status !== 200) throw new Error(`${e.id}: HTTP ${r.status}`);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error(`${e.id}: not a PDF`);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (e.sha256 && sha !== e.sha256) throw new Error(`${e.id}: sha256 mismatch (manifest ${e.sha256}, fetched ${sha})`);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, buf);
    console.log(`saved ${e.file} (${buf.length} bytes, sha256 ok)`);
  }
  return missing;
}

function pct(n, d) { return d === 0 ? '0.0%' : `${((n / d) * 100).toFixed(1)}%`; }
function round3(x) { return Math.round(x * 1000) / 1000; }
function sortedUnique(arr) { return [...new Set(arr)].sort(); }

async function main() {
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'manifest.json'), 'utf8'));
  const missing = await ensureCorpus(manifest);
  if (missing.length > 0) throw new Error(`corpus incomplete: ${missing.length} missing (${missing.slice(0, 5).map((e) => e.id).join(', ')}${missing.length > 5 ? ', ...' : ''}); rerun with --fetch`);

  const summary = { evaluatedAt: new Date().toISOString(), harness: 'research/eval/run-eval.mjs', corpus: {}, model: {}, holdout: {}, roles: {}, lint: {} };

  // 1. corpus integrity
  const integrity = [];
  let totalBytes = 0;
  for (const e of manifest.entries) {
    const abs = path.join(ROOT, e.file);
    const buf = await fs.readFile(abs);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    totalBytes += buf.length;
    integrity.push({ id: e.id, bytes: buf.length, expectedBytes: e.bytes, sizeOk: buf.length === e.bytes, sha256Ok: !e.sha256 || sha === e.sha256, license: e.licenseLabel ?? null });
  }
  summary.corpus = {
    totalEntries: manifest.entries.length,
    modelCount: manifest.entries.filter((e) => e.group === 'model').length,
    holdoutCount: manifest.entries.filter((e) => e.group === 'holdout').length,
    totalBytes,
    sizeOk: integrity.every((x) => x.sizeOk),
    sha256Ok: integrity.every((x) => x.sha256Ok),
    licenses: integrity.reduce((m, x) => { const k = x.license ?? 'unknown'; m[k] = (m[k] ?? 0) + 1; return m; }, {}),
  };

  // 2. model set: rd_writing(dissect) equivalent (extractPdfStructure + buildSpec)
  const modelSamples = [];
  for (const e of manifest.entries.filter((x) => x.group === 'model')) {
    const s = await extractPdfStructure(path.join(ROOT, e.file));
    modelSamples.push({ file: e.file, ...s });
  }
  const spec = buildSpec(modelSamples);
  summary.model = {
    samplesUsed: spec.samplesUsed, samplesFailed: spec.samplesFailed,
    totalSections: spec.sections.length, roleCounts: spec.roleCounts, note: spec.note,
    perFile: modelSamples.map((s) => ({ file: s.file, status: s.status, pages: s.pages ?? null, tocAvailable: s.tocAvailable ?? false, tocCount: s.toc?.length ?? 0, headingsCount: s.headings?.length ?? 0 })),
  };

  // 3. holdout: TOC extraction availability + counts
  const holdoutStructures = new Map();
  for (const e of manifest.entries.filter((x) => x.group === 'holdout')) {
    const s = await extractPdfStructure(path.join(ROOT, e.file));
    holdoutStructures.set(e.arxivId, s);
  }
  const holdoutList = [...holdoutStructures.values()];
  summary.holdout = {
    papers: holdoutList.length,
    tocAvailable: holdoutList.filter((s) => s.tocAvailable).length,
    totalTocEntries: holdoutList.reduce((n, s) => n + (s.toc?.length ?? 0), 0),
    totalTopLevelEntries: holdoutList.reduce((n, s) => n + (s.toc?.filter((t) => t.level === 1).length ?? 0), 0),
    note: 'TOC is read from embedded PDF bookmarks by definition here; these counts are an availability/plumbing check, not detection accuracy.',
  };

  // 4. section role draft agreement
  const annLines = (await fs.readFile(path.join(ROOT, 'annotations/sections.draft.jsonl'), 'utf8')).split(/\r?\n/).filter((l) => l.trim() !== '');
  const annotations = annLines.map((l) => JSON.parse(l));
  const rolePreds = [];
  for (const a of annotations) {
    const label = (typeof a.roleFinal === 'string' && a.roleFinal !== '') ? a.roleFinal : a.roleDraft;
    const s = holdoutStructures.get(a.arxivId);
    const toc = s?.toc?.[a.tocIndex];
    if (!toc) { rolePreds.push({ id: a.id, draft: label, predicted: null, title: a.title, note: 'tocIndex missing' }); continue; }
    rolePreds.push({ id: a.id, arxivId: a.arxivId, draft: label, predicted: classifyHeading(toc.title), title: toc.title, level: toc.level });
  }
  const valid = rolePreds.filter((r) => r.predicted !== null);
  const agree = valid.filter((r) => r.draft === r.predicted).length;
  const roles = sortedUnique([...valid.map((r) => r.draft), ...valid.map((r) => r.predicted)]);
  const perRole = {};
  for (const role of roles) {
    const tp = valid.filter((r) => r.draft === role && r.predicted === role).length;
    const fp = valid.filter((r) => r.draft !== role && r.predicted === role).length;
    const fn = valid.filter((r) => r.draft === role && r.predicted !== role).length;
    const support = valid.filter((r) => r.draft === role).length;
    perRole[role] = { support, tp, fp, fn, precision: tp + fp ? round3(tp / (tp + fp)) : null, recall: tp + fn ? round3(tp / (tp + fn)) : null, f1: tp + fp + fn === 0 ? null : round3((2 * tp) / (2 * tp + fp + fn)) };
  }
  const disagreements = valid.filter((r) => r.draft !== r.predicted);
  summary.roles = {
    annotationsTotal: annotations.length,
    reviewedHuman: annotations.filter((a) => a.reviewStatus === 'human-reviewed').length,
    roleFinalSet: annotations.filter((a) => typeof a.roleFinal === 'string' && a.roleFinal !== '').length,
    draftPendingReview: annotations.filter((a) => a.reviewStatus !== 'human-reviewed').length,
    papersCovered: new Set(annotations.map((a) => a.arxivId)).size,
    labelsMode: 'assistant-keyword-draft-v1 (pending human review)',
    agreement: valid.length ? round3(agree / valid.length) : null,
    agreementPct: pct(agree, valid.length),
    compared: valid.length,
    perRole,
    disagreements: disagreements.map((r) => ({ id: r.id, arxivId: r.arxivId, title: r.title, draft: r.draft, predicted: r.predicted })),
    note: 'Draft labels are assistant-proposed and NOT human-reviewed. Agreement is a smoke metric; do not cite as gold accuracy.',
  };

  // 5. lint controls
  const lintLines = (await fs.readFile(path.join(ROOT, 'lint-controls.zh-en.jsonl'), 'utf8')).split(/\r?\n/).filter((l) => l.trim() !== '');
  const failures = [];
  let lintPass = 0;
  for (const line of lintLines) {
    const c = JSON.parse(line);
    const r = c.kind === 'gap' ? analyseGap(c.text, c.declaredType) : analyseParagraph(c.text);
    const rules = sortedUnique(r.findings.map((f) => f.rule));
    const expectedRules = sortedUnique(c.expectedRules ?? []);
    const checks = {
      verdict: r.verdict === c.expectedVerdict,
      lang: r.lang === c.lang,
      rules: JSON.stringify(rules) === JSON.stringify(expectedRules),
      ...(c.kind === 'gap' ? { hardness: r.hardness === c.expectedHardness } : {}),
    };
    const ok = Object.values(checks).every(Boolean);
    if (ok) lintPass += 1;
    else failures.push({ id: c.id, expected: { verdict: c.expectedVerdict, rules: expectedRules, hardness: c.expectedHardness ?? null }, actual: { verdict: r.verdict, rules, hardness: r.hardness ?? null }, checks });
  }
  summary.lint = { total: lintLines.length, passed: lintPass, failed: failures.length, failures, byLang: lintLines.reduce((m, l) => { const c = JSON.parse(l); m[c.lang] = (m[c.lang] ?? 0) + 1; return m; }, {}) };

  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.writeFile(path.join(OUT_DIR, 'eval-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  const md = [];
  md.push('# Research Desk M2 评测集运行报告');
  md.push('');
  md.push(`- 运行时点：${summary.evaluatedAt}`);
  md.push('- Harness：`research/eval/run-eval.mjs`');
  md.push('');
  md.push('## 1. 语料完整性');
  md.push('');
  md.push(`- 条目：${summary.corpus.totalEntries} = 范文 ${summary.corpus.modelCount} + 留出 ${summary.corpus.holdoutCount}；总字节 ${totalBytes.toLocaleString()}；size 全部正确：${summary.corpus.sizeOk}；SHA-256 全部正确：${summary.corpus.sha256Ok}`);
  md.push(`- 许可证分布（arXiv abs 页解析）：${Object.entries(summary.corpus.licenses).map(([k, v]) => `${k} ${v}`).join('；')}`);
  md.push('- PDF 本体只放在本地 `research/eval/corpus/`（gitignored），不进插件包；重分发前须复核许可证。');
  md.push('');
  md.push('## 2. 范文集（rd_writing(dissect) 输入）');
  md.push('');
  md.push(`- 解析成功 ${summary.model.samplesUsed} 篇、失败 ${summary.model.samplesFailed} 篇；节合计 ${summary.model.totalSections}；note：${summary.model.note}`);
  md.push(`- 角色分布（heuristic）：${JSON.stringify(summary.model.roleCounts)}`);
  md.push('- 逐篇：');
  for (const f of summary.model.perFile) md.push(`  - ${path.basename(f.file)}: status=${f.status}, pages=${f.pages}, tocAvailable=${f.tocAvailable}, toc=${f.tocCount}, headings=${f.headingsCount}`);
  md.push('');
  md.push('## 3. 留出集 TOC 可用性');
  md.push('');
  md.push(`- ${summary.holdout.papers} 篇；tocAvailable ${summary.holdout.tocAvailable}/${summary.holdout.papers}；TOC 条目总数 ${summary.holdout.totalTocEntries}；顶层条目总数 ${summary.holdout.totalTopLevelEntries}`);
  md.push(`- 说明：${summary.holdout.note}`);
  md.push('');
  md.push('## 4. 章节角色：草稿标注一致性（非人工金标）');
  md.push('');
  md.push(`- 标注条目 ${summary.roles.annotationsTotal} 条，覆盖 ${summary.roles.papersCovered} 篇；人工已复核 ${summary.roles.reviewedHuman} 条，已填写 roleFinal ${summary.roles.roleFinalSet} 条，待人工复核 ${summary.roles.draftPendingReview} 条。`);
  md.push(`- 标注方式：${summary.roles.labelsMode}。`);
  md.push(`- 与插件 classifyHeading 的草稿一致率：${summary.roles.agreementPct}（${Math.round(summary.roles.agreement * summary.roles.compared)}/${summary.roles.compared}）。**这不是官方准确率**，只是发现分类差异的 smoke 指标。`);
  md.push('');
  md.push('| role | support(draft) | precision | recall | F1 | tp/fp/fn |');
  md.push('|---|---:|---:|---:|---:|---|');
  for (const role of roles) { const p = perRole[role]; md.push(`| ${role} | ${p.support} | ${p.precision ?? '—'} | ${p.recall ?? '—'} | ${p.f1 ?? '—'} | ${p.tp}/${p.fp}/${p.fn} |`); }
  md.push('');
  md.push(`- 不一致条目 ${disagreements.length} 条，完整列表见 ` + '`eval-summary.json` 的 `roles.disagreements`；前 12 条：');
  for (const d of disagreements.slice(0, 12)) md.push(`  - [${d.draft} → ${d.predicted}] ${d.arxivId}：${d.title}`);
  md.push('');
  md.push('## 5. 中英 lint 对照集');
  md.push('');
  md.push(`- 用例 ${summary.lint.total}（zh ${summary.lint.byLang.zh ?? 0} / en ${summary.lint.byLang.en ?? 0}）；通过 ${summary.lint.passed}/${summary.lint.total}；失败 ${summary.lint.failed}。`);
  md.push('- 判定字段：verdict、语言分支、规则集合完全一致；gap 用例另核对 hardness。');
  if (failures.length > 0) {
    md.push('- 失败项：');
    for (const f of failures) md.push(`  - ${f.id}: expected ${JSON.stringify(f.expected)} actual ${JSON.stringify(f.actual)}`);
  } else md.push('- 无失败项。');
  md.push('');
  md.push('## 6. 说明与下一步');
  md.push('');
  md.push('- 本轮已收集 6 篇范文、24 篇留出 PDF（均有嵌入 TOC）与 36 条中英 lint 对照；`sections.draft.jsonl` 的 171 条角色标签是**助手关键字草稿**，需要人工复核后才可作为金标。');
  md.push('- 下一阶段：人工/评审者复核 171 条草稿角色标签；视需要把留出集拆成 dev/test；补充 TOC 缺失的反例与更多 lint 反向样本；把评测集结果接入固定回归。');
  await fs.writeFile(path.join(OUT_DIR, 'eval-report.md'), md.join('\n') + '\n', 'utf8');
  console.log(`corpus: ${summary.corpus.totalEntries} entries (${summary.corpus.modelCount} model, ${summary.corpus.holdoutCount} holdout), bytes=${totalBytes}, sizeOk=${summary.corpus.sizeOk}, shaOk=${summary.corpus.sha256Ok}`);
  console.log(`model dissect: ${summary.model.samplesUsed} used, ${summary.model.samplesFailed} failed, sections=${summary.model.totalSections}, roles=${JSON.stringify(summary.model.roleCounts)}, note="${summary.model.note}"`);
  console.log(`holdout: ${summary.holdout.tocAvailable}/${summary.holdout.papers} tocAvailable, toc=${summary.holdout.totalTocEntries}, top=${summary.holdout.totalTopLevelEntries}`);
  console.log(`roles: annotations=${summary.roles.annotationsTotal}, pendingHumanReview=${summary.roles.draftPendingReview}, draftAgreement=${summary.roles.agreementPct} (${summary.roles.compared - summary.roles.disagreements.length}/${summary.roles.compared}), disagreements=${summary.roles.disagreements.length}`);
  console.log(`lint: ${summary.lint.passed}/${summary.lint.total} pass, failed=${summary.lint.failed}`);
  console.log(`wrote ${path.join(OUT_DIR, 'eval-summary.json')} and eval-report.md`);
}
main().catch((e) => { console.error('EVAL FAILED:', e?.stack ?? e); process.exit(1); });
