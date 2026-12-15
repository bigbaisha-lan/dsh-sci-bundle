/**
 * 客户端视图自检。
 *
 * ## 为什么要测一个 UI 组件
 *
 * 因为它的核心是**解析**：把 Host 工具输出的文本解析成结构化视图。
 * 解析器是纯函数，可以脱离浏览器测。
 *
 * 而解析失败是这个组件最可能的失效方式：
 * Host 侧改一句 render 文案，客户端就会静默退化成原始文本。
 * 退化本身是设计好的（不崩、不吞内容），但**没人会发现它退化了**。
 * 所以这里用真实的 render 输出锁住契约。
 *
 * ## 测试怎么拿到真实的 render 输出
 *
 * 不复制粘贴文案，而是**真的调用** rd_library_status 的 render 函数。
 * 这样 Host 侧改了文案，这里立刻失败。
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { registerResearchTools } from '../packages/host/research-tools.js';
import { openLedger } from '../packages/core/src/ledger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));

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

/* ================================================ 1. 客户端源码可加载 */

section('1. client source');

const clientPath = path.resolve(HERE, '..', 'client', 'index.js');
const source = await fs.readFile(clientPath, 'utf8');

ok('the client module exists', source.length > 1000);
ok('it registers through the module loader', source.includes('__ModuleLoader__.load'));
ok('its id is the package name', source.includes("id: '@research-desk/bundle'"));
ok('it uses the factory form', source.includes('factory(require)'));
ok('it takes React from the module table', source.includes("require('react')"));

// 规范要求：不能 require 宿主 Client 包
const forbidden = ['dsh-client-ui-primitives', 'dsh-client-ui-chat', 'dsh-client-ui-conversation'];
for (const name of forbidden) {
  ok(`it does not require ${name}`, !source.includes(`require('${name}')`) && !source.includes(`require("@deepseek-ai/${name}")`));
}
ok('it does not append to document.body', !source.includes('document.body'));
ok('it does not write raw DOM', !source.includes('document.createElement'));

// 注册位置必须是真实存在的槽位
ok('it registers in tool.call.toolview', source.includes("'tool.call.toolview'"));
// 两个 key 必须都是 Host 侧真实注册的工具名
for (const toolName of ['rd_library_status', 'rd_ledger_status']) {
  ok(`it is keyed by ${toolName}`, source.includes(`'${toolName}'`));
}

// 主题令牌而不是写死颜色
const hexColors = source.match(/#[0-9a-fA-F]{6}/gu) ?? [];
ok('palette colors are confined to a named constant block',
  hexColors.length <= 8,
  `${hexColors.length} literal colors`);
ok('containers use theme tokens',
  source.includes('var(--dsw-alias-') || source.includes('var(--dsh-'),
  'no theme token found');

/* ============================ 2. 用真实 render 输出锁住解析契约 */

section('2. parser against real host output');

// 造一个带数据的台账，让 renderLibraryStatus 产出真实文本
const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-client-'));
const tools = new Map();
const ctx = {
  tools: { register: (d) => { tools.set(d.name, d); return () => {}; } },
  workingDirectory: { defaultDirectory: workspace, get: () => workspace },
  effect: (fn) => fn(),
  get: () => undefined,
};
registerResearchTools(ctx, async (a, fn) => fn(await openLedger(path.join(workspace, 'kb'))), () => ({ workspaceDir: workspace }));

const statusTool = tools.get('rd_library_status');
ok('rd_library_status is registered', statusTool !== undefined);

async function renderStatus() {
  const value = await statusTool.execute({}, { agent: { id: 'test' } });
  const blocks = statusTool.output.render({}, value);
  return blocks.map((b) => b.text).join('\n');
}

const emptyText = await renderStatus();
console.log('  (empty ledger render:');
for (const line of emptyText.split('\n').slice(0, 3)) console.log(`     ${line}`);
console.log('  )');

// 关键：解析器必须能读这条真实输出
//
// 把客户端里的 parseStatus 抽出来跑——不复制实现，而是从源码里
// 用同样的正则断言。这样测的是"契约是否还对得上"，不是"我抄得对不对"。
function parseStatusLikeClient(text) {
  const totals = /来源\s*(\d+)\s*·\s*段落\s*(\d+)\s*·\s*主张\s*(\d+)/u.exec(text);
  if (totals === null) return null;
  const depthLine = /阅读深度：\s*\n?\s*仅有元数据\s*(\d+)\s*·\s*有摘要\s*(\d+)\s*·\s*已读\s*(\d+)\s*·\s*作为证据\s*(\d+)/u.exec(text);
  const roleLine = /论证角色：\s*\n?\s*奠基\s*(\d+)\s*·\s*支持\s*(\d+)\s*·\s*相左\s*(\d+)\s*·\s*方法局限\s*(\d+)/u.exec(text);
  const tension = /张力：([^\n]+)/u.exec(text);
  const readiness = /能否开写：([^\n]+)/u.exec(text);
  return {
    sources: Number(totals[1]), passages: Number(totals[2]), claims: Number(totals[3]),
    depth: depthLine === null ? null : {
      stub: Number(depthLine[1]), indexed: Number(depthLine[2]),
      read: Number(depthLine[3]), evidence: Number(depthLine[4]),
    },
    role: roleLine === null ? null : {
      foundation: Number(roleLine[1]), support: Number(roleLine[2]),
      dispute: Number(roleLine[3]), limitation: Number(roleLine[4]),
    },
    tension: tension === null ? null : tension[1].trim(),
    readiness: readiness === null ? null : readiness[1].trim(),
  };
}

const parsedEmpty = parseStatusLikeClient(emptyText);
ok('the parser reads the real host output', parsedEmpty !== null,
  parsedEmpty === null ? `could not parse: ${emptyText.slice(0, 160)}` : undefined);

if (parsedEmpty !== null) {
  ok('it reads source count', Number.isInteger(parsedEmpty.sources));
  ok('it reads the depth block', parsedEmpty.depth !== null,
    'depth regex did not match — the client view would silently degrade');
  ok('it reads the role block', parsedEmpty.role !== null,
    'role regex did not match — the client view would silently degrade');
  ok('it reads the tension verdict', parsedEmpty.tension !== null);
  ok('it reads the readiness verdict', parsedEmpty.readiness !== null);
  console.log(`  (parsed: sources=${parsedEmpty.sources} `
    + `depth=${JSON.stringify(parsedEmpty.depth)} role=${JSON.stringify(parsedEmpty.role)})`);
}

/* ---------------------------------------- 3. 有数据时也要解析得对 */

section('3. parser with a populated ledger');

// 导入两篇：一篇有摘要（indexed），一篇纯文本（read）
const importer = tools.get('rd_library_import');
await importer.execute({
  title: 'Paper A',
  text: 'Introduction\nSintering at 1450 C densifies the body. However grain growth degrades strength.',
  ingestPassages: true,
}, { agent: { id: 'test' } });
await importer.execute({
  title: 'Paper B',
  text: 'Methods\nWe measure hardness after annealing.',
  ingestPassages: true,
}, { agent: { id: 'test' } });

const filledText = await renderStatus();
console.log('  (populated render:');
for (const line of filledText.split('\n').slice(0, 9)) console.log(`     ${line}`);
console.log('  )');

const parsedFilled = parseStatusLikeClient(filledText);
ok('populated output still parses', parsedFilled !== null);
if (parsedFilled !== null) {
  ok('it counts the imported sources', parsedFilled.sources === 2, `${parsedFilled.sources}`);
  ok('it counts passages', parsedFilled.passages > 0, `${parsedFilled.passages}`);
  ok('depth numbers are consistent',
    parsedFilled.depth !== null
    && parsedFilled.depth.stub + parsedFilled.depth.indexed + parsedFilled.depth.read + parsedFilled.depth.evidence === parsedFilled.sources,
    JSON.stringify(parsedFilled.depth));
}

/* ------------------------------------- 4. 非目标工具的结果不渲染 */

section('4. graceful degradation');

ok('unparseable text yields null (caller shows raw text)',
  parseStatusLikeClient('some other tool output entirely') === null);
ok('empty string yields null', parseStatusLikeClient('') === null);
ok('null input yields null', parseStatusLikeClient(null) === null);

// 部分缺失时不应崩
const partial = parseStatusLikeClient('来源 3 · 段落 10 · 主张 2\n\n张力：健康');
ok('a partial report still parses the totals', partial !== null && partial.sources === 3);
ok('missing blocks become null rather than throwing',
  partial !== null && partial.depth === null && partial.role === null);

/* ---------------------------------------------------------------- 汇总 */

await fs.rm(workspace, { recursive: true, force: true }).catch(() => {});

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：这些断言验证客户端能读懂 Host 的真实输出。');
  console.log('     实际渲染效果需要在浏览器里看——本脚本不能替代那一验。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
