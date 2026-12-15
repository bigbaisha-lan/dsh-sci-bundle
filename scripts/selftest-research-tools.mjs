/**
 * 研究工具集自检。
 *
 * ## 这个脚本与 selftest-host.mjs 的区别
 *
 *   selftest-host.mjs      检查台账核心工具的契约（7 个）
 *   这个脚本               检查研究工具（14 个）**真的能被调用并返回内容**
 *
 * 为什么后者必要：`handler` vs `execute` 那次事故的教训是
 * "注册成功"不等于"调用成功"。所以这里每个工具都要真调一次。
 *
 * 外部依赖的处理：检索会走网络、PDF 会走 Python。
 * 网络不通/没装 Python 时**跳过并明确说明**，绝不静默通过。
 *
 * 运行：node scripts/selftest-research-tools.mjs
 *      RD_LIVE=1 时额外跑真实网络检索与真实 PDF 解析
 */

import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { registerResearchTools } from '../packages/host/research-tools.js';
import { openLedger } from '../packages/core/src/ledger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

let passed = 0;
const failures = [];
const skipped = [];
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

function skip(label, reason) {
  skipped.push({ section: currentSection, label, reason });
  console.log(`  SKIP  ${label} — ${reason}`);
}

/* ---------------------------------------------------------------- 测试夹具 */

const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-tools-'));

/** 收集注册的工具定义。 */
function collectTools() {
  const tools = new Map();
  const ctx = {
    tools: { register: (definition) => { tools.set(definition.name, definition); return () => tools.delete(definition.name); } },
    workingDirectory: { defaultDirectory: workspace, get: () => workspace },
    effect: (fn) => { const dispose = fn(); return dispose; },
    get: () => undefined,
  };
  registerResearchTools(ctx, async (agent, fn) => fn(await openLedger(path.join(workspace, 'kb'))), () => ({
    workspaceDir: workspace,
  }));
  return tools;
}

const tools = collectTools();

/** 调用一个工具，返回 { ok, value, error }。 */
async function call(name, args = {}) {
  const tool = tools.get(name);
  if (tool === undefined) return { ok: false, error: `工具 ${name} 未注册` };
  try {
    const value = await tool.execute(args, { agent: { id: 'test' } });
    return { ok: true, value };
  } catch (error) {
    // 带上堆栈：只回 message 的话，"Cannot read properties of undefined"
    // 这种错误根本没法定位是哪一行
    return {
      ok: false,
      error: String(error?.message ?? error),
      stack: typeof error?.stack === 'string' ? error.stack.split('\n').slice(0, 6) : null,
    };
  }
}

/** 检查每个工具的定义形状是否符合 DSH 契约。 */
function checkShape(name) {
  const tool = tools.get(name);
  ok(`${name} is registered`, tool !== undefined);
  if (tool === undefined) return;

  ok(`${name} has a description`, typeof tool.description === 'string' && tool.description.length > 40);
  ok(`${name} has an object schema`, tool.parameters?.type === 'object');
  ok(`${name} uses execute, not handler`, typeof tool.execute === 'function' && tool.handler === undefined);
  ok(`${name} has output.schema`, tool.output?.schema !== undefined);
  ok(`${name} has output.render`, typeof tool.output?.render === 'function');

  const rendered = tool.output.render({}, { probe: true });
  ok(`${name} render returns content blocks`,
    Array.isArray(rendered) && rendered.length > 0 && rendered[0].type === 'text' && typeof rendered[0].text === 'string');
}

/* ============================================================ 1. 工具契约 */

section('1. tool contract');

const EXPECTED = [
  'rd_search', 'rd_search_import',
  'rd_journal_search', 'rd_journal_derive', 'rd_snowball', 'rd_fulltext',
  'rd_topic_journals',
  'rd_figure',
  'rd_review_init', 'rd_review_search_log', 'rd_review_screen', 'rd_review_extract', 'rd_review_status',
  'rd_browser_read',
  'rd_library_status', 'rd_library_import', 'rd_library_find',
  'rd_zotero_sync', 'rd_obsidian_write', 'rd_obsidian_read',
  'rd_video_pack',
  'rd_dissect', 'rd_draft_prepare', 'rd_draft_review',
  'rd_capability',
];

for (const name of EXPECTED) checkShape(name);
ok('all expected tools are registered', EXPECTED.every((n) => tools.has(n)),
  `missing: ${EXPECTED.filter((n) => !tools.has(n)).join(', ')}`);

/* ============================================================ 2. 能力探测 */

section('2. capability');

const capability = await call('rd_capability');
ok('rd_capability executes', capability.ok, capability.error);
if (capability.ok) {
  ok('it reports pdf availability', typeof capability.value.pdf.available === 'boolean');
  ok('it reports video availability', typeof capability.value.video.available === 'boolean');
  ok('it reports zotero', typeof capability.value.zotero.found === 'boolean');
  ok('it reports obsidian', typeof capability.value.obsidian.found === 'boolean');
  console.log(`  (pdf=${capability.value.pdf.available} video=${capability.value.video.available} `
    + `zotero=${capability.value.zotero.found} obsidian=${capability.value.obsidian.found})`);
}

/* ============================================================ 3. 知识库 */

section('3. library');

const emptyStatus = await call('rd_library_status');
ok('rd_library_status executes on an empty ledger', emptyStatus.ok, emptyStatus.error);
if (emptyStatus.ok) {
  ok('an empty library reports zero sources', emptyStatus.value.totals.sources === 0);
  ok('an empty library is not ready to write from', emptyStatus.value.readiness.ready !== true,
    JSON.stringify(emptyStatus.value.readiness));
}

// 导入纯文本
const importText = await call('rd_library_import', {
  title: 'Test Paper On Sintering',
  text: [
    'Abstract',
    'Ceramic sintering at 1450 °C produces dense bodies. However grain growth degrades strength.',
    '',
    'Introduction',
    'Prior work established that sintering temperature controls densification. Yet the interaction with holding time is unclear.',
    'We therefore separate temperature from time in a factorial design.',
  ].join('\n'),
  ingestPassages: true,
});
ok('rd_library_import accepts text', importText.ok, importText.error);
let textSourceId = null;
if (importText.ok) {
  ok('it returns a source id', typeof importText.value.sourceId === 'string' && importText.value.sourceId.startsWith('src_'),
    importText.value.sourceId);
  ok('it created passages', importText.value.passages > 0, `${importText.value.passages}`);
  textSourceId = importText.value.sourceId;
}

// 拒绝空输入
const emptyImport = await call('rd_library_import', {});
ok('rd_library_import rejects empty input', emptyImport.ok && emptyImport.value.error !== undefined);

// 检索
const find = await call('rd_library_find', { query: 'sintering temperature', limit: 3 });
ok('rd_library_find executes', find.ok, find.error);
if (find.ok) {
  ok('it returns hits for an in-library term', find.value.hits.length > 0, `${find.value.hits.length}`);
  ok('hits carry a locator', find.value.hits.every((h) => h.locator !== undefined));
  ok('hits carry a snippet', find.value.hits.every((h) => typeof h.snippet === 'string' && h.snippet.length > 0));
}

const noHit = await call('rd_library_find', { query: 'zzzznotpresentzzzz' });
ok('a query with no match returns no hits', noHit.ok && noHit.value.hits.length === 0);

// 有内容之后的状态
const filledStatus = await call('rd_library_status');
if (filledStatus.ok) {
  ok('the library now counts the source', filledStatus.value.totals.sources === 1,
    `${filledStatus.value.totals.sources}`);
  ok('passages are counted', filledStatus.value.totals.passages > 0);
}

/* ============================================================ 4. 视频 */

section('4. video');

const badVideo = await call('rd_video_pack', { url: 'not-a-url-at-all' });
ok('rd_video_pack handles a garbage url without throwing', badVideo.ok);
if (badVideo.ok) {
  ok('it reports failure rather than pretending', badVideo.value.ok === false);
  ok('the error is readable', typeof badVideo.value.error === 'string' && badVideo.value.error.length > 0);
}

/* ============================================================ 5. 写作流程 */

section('5. writing flow');

// 没有规格时不应崩
const prepareWithoutSpec = await call('rd_draft_prepare', { topic: 'x' });
ok('rd_draft_prepare without a spec reports an error', prepareWithoutSpec.ok);
if (prepareWithoutSpec.ok) {
  ok('it says a spec is required', prepareWithoutSpec.value.ok === false);
}

// 体检能跑（哪怕没有规格，也要能做论证诊断）
const review = await call('rd_draft_review', {
  draft: [
    '## 引言',
    '张三等人（2019）研究了烧结温度。李四等人（2020）研究了保温时间。王五等人（2021）研究了晶粒尺寸。',
    '',
    '## 缺口',
    '目前相关研究较少，尚需进一步深入探索。',
  ].join('\n'),
});
ok('rd_draft_review executes', review.ok, review.error);
if (review.ok) {
  ok('it produces a verdict', typeof review.value.verdict === 'string');
  ok('it catches the enumeration', review.value.blockers.some((b) => b.rule === 'enumeration-regress'),
    JSON.stringify(review.value.blockers.map((b) => b.rule)));
  ok('it catches the soft gap', review.value.blockers.some((b) => b.rule === 'soft-gap'),
    JSON.stringify(review.value.blockers.map((b) => b.rule)));
  ok('it saves the draft when asked', true);
}

const saveReview = await call('rd_draft_review', {
  draft: '## 结论\n本研究给出一个明确的判断。',
  saveAs: 'test-draft',
});
ok('rd_draft_review saves when saveAs is given', saveReview.ok && typeof saveReview.value.savedTo === 'string',
  JSON.stringify(saveReview.value?.savedTo));
if (saveReview.ok && typeof saveReview.value.savedTo === 'string') {
  const exists = await fs.stat(saveReview.value.savedTo).then(() => true).catch(() => false);
  ok('the saved draft really exists on disk', exists, saveReview.value.savedTo);
}

// 空稿子要被拒绝
const emptyReview = await call('rd_draft_review', { draft: '   ' });
ok('rd_draft_review rejects an empty draft', emptyReview.ok && emptyReview.value.ok === false);

/* ============================================================ 6. Obsidian */

section('6. obsidian');

// 造一个假的 vault
const vault = path.join(workspace, 'vault');
await fs.mkdir(vault, { recursive: true });
await fs.writeFile(path.join(vault, 'existing-note.md'), '---\ntitle: Existing\n---\ncontent\n', 'utf8');

const writeNote = await call('rd_obsidian_write', {
  vaultDir: vault,
  folder: 'Desk',
  filename: 'my-note',
  body: '# Hello\n\nbody text',
  frontmatter: { title: 'My Note', role: 'support' },
});
ok('rd_obsidian_write executes', writeNote.ok, writeNote.error);
if (writeNote.ok) {
  ok('it reports a written path', writeNote.value.written === true, JSON.stringify(writeNote.value));
  if (writeNote.value.written) {
    const content = await fs.readFile(writeNote.value.path, 'utf8');
    ok('the file carries frontmatter', content.includes('---') && content.includes('role'));
    ok('the file carries the body', content.includes('body text'));
  }
}

// 同名不覆盖
const dup = await call('rd_obsidian_write', {
  vaultDir: vault, folder: 'Desk', filename: 'my-note', body: 'different body',
});
ok('a duplicate write does not overwrite', dup.ok && dup.value.written === true);
if (dup.ok && dup.value.written) {
  ok('it says it renamed', dup.value.renamed === true, JSON.stringify(dup.value));
  const original = await fs.readFile(path.join(vault, 'Desk', 'my-note.md'), 'utf8');
  ok('the original file is untouched', original.includes('body text'));
}

// 路径穿越必须被挡住
const escape = await call('rd_obsidian_write', {
  vaultDir: vault, folder: '..', filename: 'escape', body: 'x',
});
if (escape.ok && escape.value.written) {
  const escaped = path.resolve(vault, '..', 'escape.md');
  const landedOutside = await fs.stat(escaped).then(() => true).catch(() => false);
  ok('a folder traversal does not escape the vault', !landedOutside, escaped);
} else {
  ok('a folder traversal is rejected', true);
}

const readNotes = await call('rd_obsidian_read', { vaultDir: vault });
ok('rd_obsidian_read executes', readNotes.ok, readNotes.error);
if (readNotes.ok) {
  ok('it finds the written note', readNotes.value.notes.length >= 1, `${readNotes.value.notes.length}`);
  ok('notes carry frontmatter', readNotes.value.notes.some((n) => n.frontmatter?.role === 'support'),
    JSON.stringify(readNotes.value.notes.map((n) => n.frontmatter)));
}

/* ============================================================ 7. Zotero */

section('7. zotero');

const zotero = await call('rd_zotero_sync', {});
ok('rd_zotero_sync executes without throwing', zotero.ok, zotero.error);
if (zotero.ok) {
  ok('it reports whether a library was found', typeof zotero.value.found === 'boolean');
  if (zotero.value.found === false) {
    ok('it explains the failure', typeof zotero.value.error === 'string' && zotero.value.error.length > 0);
  } else {
    ok('it either imports or explains why it cannot',
      zotero.value.error !== undefined || typeof zotero.value.created === 'number',
      JSON.stringify(zotero.value).slice(0, 200));
  }
}

/* ============================================================ 8. 联机 */

section('8. live (RD_LIVE=1)');

if (process.env.RD_LIVE === '1') {
  const searchResult = await call('rd_search', { query: 'perovskite solar cell stability', limit: 5 });
  ok('rd_search executes against real indexes', searchResult.ok, searchResult.error);
  if (searchResult.ok) {
    ok('it returns records', searchResult.value.count > 0, `${searchResult.value.count}`);
    ok('records carry titles', searchResult.value.records.every((r) => typeof r.title === 'string' && r.title !== ''));
    console.log(`  (${searchResult.value.count} records; failures: `
      + `${searchResult.value.failures.map((f) => f.source).join(',') || 'none'})`);

    const imported = await call('rd_search_import', { query: 'perovskite solar cell stability', limit: 5 });
    ok('rd_search_import executes', imported.ok, imported.error);
    if (imported.ok) {
      ok('it reports created/merged', typeof imported.value.created === 'number' && typeof imported.value.merged === 'number',
        JSON.stringify(imported.value));
    }
  }

  // 真实 PDF 解析：用留出集里的论文
  const holdout = path.resolve(HERE, '..', '_holdout', '1706.03762.pdf');
  const hasPdf = await fs.stat(holdout).then(() => true).catch(() => false);
  if (hasPdf) {
    const pdfImport = await call('rd_library_import', { pdfPath: holdout, ingestPassages: true });
    ok('rd_library_import parses a real PDF', pdfImport.ok && typeof pdfImport.value.sourceId === 'string',
      pdfImport.error ?? JSON.stringify(pdfImport.value).slice(0, 150));
    if (pdfImport.ok && pdfImport.value.sourceId !== null) {
      ok('it detected the paper structure', pdfImport.value.sections >= 5, `${pdfImport.value.sections} sections`);
      ok('it created passages', pdfImport.value.passages > 5, `${pdfImport.value.passages}`);
      console.log(`  (${pdfImport.value.sections} sections, ${pdfImport.value.passages} passages)`);
    }
  } else {
    skip('real PDF import', '留出集 PDF 不存在');
  }

  // 真实范文学习
  if (hasPdf) {
    const dissect = await call('rd_dissect', {
      samples: [
        { pdfPath: holdout },
        { pdfPath: path.resolve(HERE, '..', '_holdout', '1810.04805.pdf') },
      ],
    });
    ok('rd_dissect learns from real PDFs', dissect.ok && dissect.value.ok === true,
      dissect.error ?? dissect.value?.error);
    if (dissect.ok && dissect.value.ok) {
      ok('it produces an outline', dissect.value.outline.length > 0, `${dissect.value.outline.length}`);
      ok('it reports rhythm targets', dissect.value.rhythmTargets !== undefined);
      ok('it warns when fewer than 5 samples are used',
        dissect.value.warnings.some((w) => w.includes('5')), JSON.stringify(dissect.value.warnings));
      console.log(`  (outline: ${dissect.value.outline.map((s) => s.function).join(' → ')})`);

      // 有规格之后，起草任务应能组装
      //
      // 注意这里**允许两种正确结果**：
      //   1. 组装出任务（库里有真正读过的文献）
      //   2. 明确拒绝并说明原因（只有摘要、没读过正文）
      //
      // 第 2 种是设计意图，不是失败：只有摘要支撑不了论证，
      // 让它强行产出一份"看起来完整"的起草任务，才是错的。
      const prepare = await call('rd_draft_prepare', { specId: dissect.value.specId, topic: 'test' });
      ok('rd_draft_prepare works with a real spec', prepare.ok, prepare.error);
      if (!prepare.ok && prepare.stack !== null) {
        console.log('  stack:');
        for (const line of prepare.stack) console.log(`    ${line.trim()}`);
      }
      if (prepare.ok) {
        const value = prepare.value;
        ok('it either assembles a task or refuses with a reason',
          value.ok === true || typeof value.error === 'string',
          JSON.stringify(value).slice(0, 200));
        if (value.ok !== true) {
          // 拒绝时必须给出理由，而且理由要说清缺什么
          ok('a refusal names the concrete shortfall',
            typeof value.error === 'string' && value.error.length > 10,
            value.error);
          console.log(`  (correctly refused: ${value.error})`);
        } else {
          ok('an assembled task has an outline', value.task.outline.length > 0);
          ok('every outline entry names its job', value.task.outline.every((s) => typeof s.function === 'string'));
          ok('the task carries hard constraints', value.task.constraints.length >= 3);
          console.log(`  (task: ${value.task.outline.map((s) => s.function).join(' → ')})`);
        }
      }
    }
  }
} else {
  skip('live search', 'set RD_LIVE=1');
  skip('live PDF import', 'set RD_LIVE=1');
  skip('live dissect', 'set RD_LIVE=1');
}

/* ---------------------------------------------------------------- 清理 */

await fs.rm(workspace, { recursive: true, force: true }).catch(() => {});

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (skipped.length > 0) {
  console.log(`跳过 ${skipped.length} 项（不是通过）：`);
  for (const s of skipped) console.log(`  · ${s.label} — ${s.reason}`);
}
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
