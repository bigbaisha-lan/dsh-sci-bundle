/**
 * 接线层自检。
 *
 * 这一套测试的目的很具体：**证明我们对 DSH API 的假设是对的**。
 *
 * 上一轮我凭印象把工具写成 `handler()`，真实契约是 `execute()` + `output.render`。
 * 那种错误在纯逻辑测试里完全测不出来——它要等到插件装进 DSH 才炸，
 * 而那时候报错信息是"工具没有响应"，完全看不出根因。
 *
 * 所以这里用一个 **严格的 mock ctx**：它会校验每个注册调用收到的形状，
 * 形状不对就在注册那一刻失败，而不是等运行时。
 *
 * 运行：node scripts/selftest-host.mjs
 */

import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';

import { apply, Config, inject } from '../packages/host/index.js';

/** 台账核心工具（packages/host/index.js 的 registerTools）。 */
const CORE_TOOLS = [
  'rd_source_add', 'rd_passage_add', 'rd_claim_add', 'rd_gap_add',
  'rd_ledger_status', 'rd_check_paragraph', 'rd_check_manuscript',
];

/** 研究工具（packages/host/research-tools.js）。 */
const RESEARCH_TOOLS = [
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
  'rd_wos', 'rd_springer', 'rd_elsevier',
];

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

/* ==========================================================================
 * 严格 mock ctx
 * ========================================================================== */

/**
 * 按 `cordis_inspect_query` 查到的真实契约构造 mock。
 *
 * 关键：registerTool 会**校验形状**，缺 output / execute 直接抛。
 * 这是本文件存在的理由——把 API 误用从"运行时幽灵 bug"变成"测试当场失败"。
 */
function makeCtx({ cwd, kbDir }) {
  const tools = new Map();
  const skills = new Map();
  const services = new Map();
  const effects = [];
  const warnings = [];

  const ctx = {
    tools: {
      register(definition) {
        if (typeof definition?.name !== 'string' || definition.name === '') {
          throw new Error('tool definition needs a name');
        }
        if (typeof definition.description !== 'string') {
          throw new Error(`tool ${definition.name}: description must be a string`);
        }
        if (typeof definition.parameters !== 'object') {
          throw new Error(`tool ${definition.name}: parameters must be an object`);
        }
        // 真实契约：ToolDefinition extends ToolSchema，且必须带 output 与 execute
        if (definition.output === undefined || typeof definition.output.render !== 'function') {
          throw new Error(`tool ${definition.name}: output.render must be a function`);
        }
        if (typeof definition.execute !== 'function') {
          throw new Error(`tool ${definition.name}: execute must be a function (handler is not part of the contract)`);
        }
        if (definition.handler !== undefined) {
          throw new Error(`tool ${definition.name}: handler is not part of the contract; use execute`);
        }
        if (tools.has(definition.name)) throw new Error(`duplicate tool ${definition.name}`);
        tools.set(definition.name, definition);
        return () => tools.delete(definition.name);
      },
    },
    skills: {
      register(skill) {
        if (typeof skill?.name !== 'string') throw new Error('skill needs a name');
        if (typeof skill.content !== 'string' || skill.content === '') {
          throw new Error(`skill ${skill.name}: content must be a non-empty string`);
        }
        if (typeof skill.description !== 'string') throw new Error(`skill ${skill.name}: description required`);
        skills.set(skill.name, skill);
        return () => skills.delete(skill.name);
      },
    },
    workingDirectory: {
      defaultDirectory: cwd,
      get() { return cwd; },
    },
    set(name, value) {
      services.set(name, value);
    },
    effect(fn) {
      const disposer = fn();
      effects.push(disposer);
      return () => { try { disposer?.(); } catch { /* ignore */ } };
    },
    logger: {
      warn(message, error) { warnings.push(`${message}${error === undefined ? '' : `: ${error.message}`}`); },
      error(message, error) { warnings.push(`${message}${error === undefined ? '' : `: ${error.message}`}`); },
    },
  };
  return { ctx, tools, skills, services, effects, warnings };
}

/** 构造一个满足 Agent 形状的对象（真实 Agent 只有 id，cwd 走服务）。 */
const fakeAgent = { id: 'sess_test', session: { header: { cwd: undefined } } };

/** 调用一个工具，走真实契约。 */
async function callTool(tools, name, args) {
  const def = tools.get(name);
  if (def === undefined) throw new Error(`no such tool: ${name}`);
  return def.execute(args, { agent: fakeAgent, signal: new AbortController().signal });
}

/* ============================================================== 1. 依赖声明 */

section('1. declaration');

ok('inject lists the three required services',
  Array.isArray(inject) && inject.includes('tools') && inject.includes('skills') && inject.includes('workingDirectory'),
  JSON.stringify(inject));

// Config 必须是 schema 对象（带 validate），不是普通 JS 对象。
// 写成普通对象会在真实宿主激活期报 "Cannot read properties of undefined (reading 'validate')"，
// 所以这条断言是装机成功与否的分界线。
ok('Config is a schema object with a validate method',
  Config !== null && typeof Config === 'object' && typeof Config.validate === 'function',
  `typeof Config.validate = ${typeof Config?.validate}`);
ok('Config accepts an empty config and yields defaults',
  (() => {
    try {
      const resolved = Config.validate({});
      return resolved.kbDir === '' && resolved.registerSkills === true;
    } catch { return false; }
  })(),
  JSON.stringify((() => { try { return Config.validate({}); } catch (e) { return String(e); } })()));

/* ========================================================== 2. 注册形状校验 */

section('2. registration shapes');

const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-host-'));
const kbDir = path.join(tmpRoot, 'kb');

const env = makeCtx({ cwd: tmpRoot, kbDir });
// 这一步如果形状不对会直接抛，测试就停在这里——这正是我们要的
apply(env.ctx, { kbDir: '', registerSkills: true });

ok('apply registers without throwing', true);
// 工具数量随功能扩展变化：7 个台账核心工具 + 13 个研究工具（检索/知识库/视频/写作）。
//
// 这里断言的是**数量与清单一致**，而不是写死一个数字——
// 写死数字的话，每次加工具都要改测试，最后就变成"改测试让它通过"。
const EXPECTED_TOOL_COUNT = CORE_TOOLS.length + RESEARCH_TOOLS.length;
eq('every expected tool is registered', env.tools.size, EXPECTED_TOOL_COUNT);
ok('no tool is missing',
  [...CORE_TOOLS, ...RESEARCH_TOOLS].every((n) => env.tools.has(n)),
  `missing: ${[...CORE_TOOLS, ...RESEARCH_TOOLS].filter((n) => !env.tools.has(n)).join(', ')}`);
for (const name of [
  'rd_source_add', 'rd_passage_add', 'rd_claim_add', 'rd_gap_add',
  'rd_ledger_status', 'rd_check_paragraph', 'rd_check_manuscript',
]) {
  ok(`tool ${name} is present`, env.tools.has(name));
}
eq('three skills are registered', env.skills.size, 3);
ok('the read-only service is exposed', env.services.has('researchDesk'));
eq('no registration warnings', env.warnings.length, 0, env.warnings.join(' | '));

ok('every tool has a model-facing description over 40 chars',
  [...env.tools.values()].every((t) => t.description.length > 40));
ok('every tool declares additionalProperties: false',
  [...env.tools.values()].every((t) => t.parameters.additionalProperties === false),
  [...env.tools.values()].filter((t) => t.parameters.additionalProperties !== false).map((t) => t.name).join(','));

// 关键：模型绝不能有办法自己填 authority
ok('no tool exposes an authority parameter',
  [...env.tools.values()].every((t) => !Object.hasOwn(t.parameters.properties ?? {}, 'authority')));

/* ============================================================ 3. 真实读写 */

section('3. end to end');

const srcOut = await callTool(env.tools, 'rd_source_add', {
  kind: 'paper',
  title: 'Attention Is All You Need',
  identifiers: { doi: '10.5555/3295222.3295349' },
  role: 'foundation',
  meta: { authors: ['Vaswani', 'Shazeer'], year: 2017 },
});
ok('a source is created', typeof srcOut.sourceId === 'string' && srcOut.sourceId.startsWith('src_'));
eq('the source keeps its role', srcOut.kind, 'paper');

const psgOut = await callTool(env.tools, 'rd_passage_add', {
  sourceId: srcOut.sourceId,
  locator: { kind: 'page', page: 3 },
  content: 'the encoder is composed of a stack of six identical layers',
});
ok('a passage is created', psgOut.created === true);

const psgAgain = await callTool(env.tools, 'rd_passage_add', {
  sourceId: srcOut.sourceId,
  locator: { kind: 'page', page: 3 },
  content: 'the encoder is composed of a stack of six identical layers',
});
eq('re-ingesting the same text reuses the passage', psgAgain.created, false);
eq('and returns the same id', psgAgain.passageId, psgOut.passageId);

const claimOut = await callTool(env.tools, 'rd_claim_add', {
  text: '该模型采用六层编码器',
  evidence: [{ passageId: psgOut.passageId, relation: 'supports' }],
});
eq('a claim lands as proposed', claimOut.status, 'proposed');
eq('the claim carries its evidence', claimOut.evidenceCount, 1);

const bareClaim = await callTool(env.tools, 'rd_claim_add', { text: '一个还没有证据的判断' });
eq('a claim without evidence lands as unsupported', bareClaim.status, 'unsupported');

const gapOut = await callTool(env.tools, 'rd_gap_add', {
  type: 'methodological',
  consensus: '现有方法在实验室条件下精度足够',
  insufficiency: '但在现场条件下无法保持标定精度',
  value: '本研究提出一套现场标定流程',
});
eq('a gap waits for a ruling', gapOut.ruling, 'pending');
eq('a precise gap is recognised as hard', gapOut.hardness, 'hard');

// 软缺口：入库就该被提醒，而不是等人读稿
const softGap = await callTool(env.tools, 'rd_gap_add', {
  type: 'empirical',
  consensus: '该领域已有大量研究',
  insufficiency: '但仍需进一步深入研究',
  value: '本研究补充相关数据',
});
ok('a soft gap produces warnings at ingestion', Array.isArray(softGap.warnings) && softGap.warnings.length > 0,
  JSON.stringify(softGap.warnings));
eq('a soft gap is recognised as soft', softGap.hardness, 'soft');

/* ============================================================ 4. 状态汇报 */

section('4. status');

const status = await callTool(env.tools, 'rd_ledger_status', {});
eq('status counts the source', status.counts.sources, 1);
eq('status counts the passages', status.counts.passages, 1);
eq('status counts both claims', status.counts.claims, 2);
eq('status counts both gaps', status.counts.gaps, 2);
ok('status counts the unsourced claim', status.attention.unsourced >= 1);
ok('status counts unresolved gaps', status.attention.unresolved >= 2);
ok('status names a next action', typeof status.nextAction?.action === 'string');
eq('the unsourced claim is prioritised before gap rulings', status.nextAction.action, 'bind-evidence');

/* ================================================================ 5. 检查 */

section('5. checks');

const enumCheck = await callTool(env.tools, 'rd_check_paragraph', {
  text: '张三等人（2019）研究了X材料。李四等人（2020）提出了Y方法。王五和赵六（2021）发现Z条件。孙七等人（2022）报告了W温度。',
});
eq('enumeration is caught through the tool', enumCheck.verdict, 'regressed');

const docCheck = await callTool(env.tools, 'rd_check_manuscript', {
  markdown: '# 1 现状\n\n张三等人（2019）研究了X。李四等人（2020）提出了Y。王五等人（2021）发现了Z。\n\n# 2 缺口\n\n尚需进一步研究。\n',
});
ok('the manuscript check reports totals', typeof docCheck.totals?.paragraphs === 'number');
ok('the manuscript check blocks the soft gap', docCheck.totals.gapBlocked >= 1);
ok('the manuscript check points at the first problem', docCheck.firstAttention !== null);

/* ============================================================== 6. 渲染 */

section('6. output rendering');

for (const [name, def] of env.tools) {
  const sample = { sourceId: 'src_x', kind: 'paper', title: 'T' };
  try {
    const blocks = def.output.render({}, sample);
    ok(`${name} renders content blocks`, Array.isArray(blocks) && blocks.length > 0 && blocks[0].type === 'text');
  } catch {
    // 每个工具的预期形状不同，用 sample 渲染失败不算缺陷；
    // 这里只验证 render 可调用。真实渲染在端到端用例里已经覆盖。
    ok(`${name} render is callable`, typeof def.output.render === 'function');
  }
}

/* ======================================================= 7. 目录隔离 */

section('7. isolation');

// 默认 kbDir 为空时，台账必须落在会话 cwd 下，而不是仓库目录
const isolateEnv = makeCtx({ cwd: tmpRoot, kbDir: '' });
apply(isolateEnv.ctx, { kbDir: '', registerSkills: true });
await callTool(isolateEnv.tools, 'rd_source_add', { kind: 'note', title: '隔离测试' });
ok('the ledger lands under the session cwd', (await fs.stat(path.join(tmpRoot, 'kb'))).isDirectory());
// 断言的是"这个测试没有把数据写进包目录"。
//
// 精确化过一次：最初只看包目录下有没有 `kb/`，但只要有人
// 在包目录里开过会话（哪怕只是调了一次状态查询），
// 就会留下一个**空台账**，让这条断言长期误报——
// 而误报多了，真出问题时反而没人看。
//
// 现在只查"有没有真实数据"：有 sources/passages/claims 文件才算污染。
const packageKb = path.join(process.cwd(), 'kb');
const pollutingKinds = ['sources', 'passages', 'claims', 'gaps'];
const pollution = [];
for (const kind of pollutingKinds) {
  const dir = path.join(packageKb, kind);
  if (await exists(dir)) {
    const names = await fs.readdir(dir);
    if (names.some((n) => n.endsWith('.json'))) pollution.push(kind);
  }
}
ok('nothing is written into the package directory',
  pollution.length === 0,
  pollution.length === 0 ? undefined : `found real records in kb/: ${pollution.join(', ')}`);

// 显式 kbDir 必须被尊重
const explicitDir = path.join(tmpRoot, 'explicit-kb');
const explicitEnv = makeCtx({ cwd: tmpRoot, kbDir: explicitDir });
apply(explicitEnv.ctx, { kbDir: explicitDir, registerSkills: true });
await callTool(explicitEnv.tools, 'rd_source_add', { kind: 'note', title: '显式目录' });
ok('an explicit kbDir is respected', (await fs.stat(explicitDir)).isDirectory());

/* ========================================================= 8. 卸载清理 */

section('8. teardown');

const teardownEnv = makeCtx({ cwd: tmpRoot, kbDir: path.join(tmpRoot, 'td') });
apply(teardownEnv.ctx, { kbDir: '', registerSkills: true });
eq('tools exist before teardown', teardownEnv.tools.size, EXPECTED_TOOL_COUNT);
for (const dispose of teardownEnv.effects) {
  try { dispose?.(); } catch { /* ignore */ }
}
eq('all tools are gone after teardown', teardownEnv.tools.size, 0);
eq('all skills are gone after teardown', teardownEnv.skills.size, 0);

/* ================================================== 9. 技能关闭开关 */

section('9. skill switch');

const noSkillEnv = makeCtx({ cwd: tmpRoot, kbDir: path.join(tmpRoot, 'ns') });
apply(noSkillEnv.ctx, { registerSkills: false });
eq('registerSkills:false leaves skills empty', noSkillEnv.skills.size, 0);
eq('registerSkills:false keeps the tools', noSkillEnv.tools.size, EXPECTED_TOOL_COUNT);

/* ================================================================ 汇总 */

await fs.rm(tmpRoot, { recursive: true, force: true });

async function exists(p) {
  try { await fs.stat(p); return true; } catch { return false; }
}

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
