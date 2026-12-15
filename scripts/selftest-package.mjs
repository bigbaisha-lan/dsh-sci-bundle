/**
 * 包完整性自检。
 *
 * 这一步检查的是"能不能被 DSH 装上"这件事本身，而不是业务逻辑。
 * 社区复盘里最常见的装机失败原因有两条：
 *   1. 只声明了 dsh.client，没声明 dsh.bundle.patch → 根本装不上
 *   2. peer 范围没写显式预发布分支 → 用户装的时候撞 ERESOLVE
 * 这里把它们做成断言，而不是写进文档指望人记住。
 *
 * 运行：node scripts/selftest-package.mjs
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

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

const readJson = async (p) => JSON.parse(await fs.readFile(path.join(ROOT, p), 'utf8'));
const exists = async (p) => {
  try { await fs.stat(path.join(ROOT, p)); return true; } catch { return false; }
};

/* ---------------------------------------------------- 1. 清单可装机性 */

section('1. manifest installability');

const pkg = await readJson('package.json');

ok('name is scoped and non-empty', typeof pkg.name === 'string' && pkg.name.startsWith('@'), pkg.name);
ok('version is semver-ish', /^\d+\.\d+\.\d+/.test(pkg.version), pkg.version);
eq('type is module', pkg.type, 'module');

// 市场规则里最常见的被拒原因
ok('dsh.bundle.patch is declared', typeof pkg.dsh?.bundle?.patch === 'string');
eq('the patch path points at a real file', await exists(pkg.dsh.bundle.patch), true);
// 这个包现在有 Client 半边（工具结果的可视化视图）。
//
// 断言从"必须没有 dsh.client"改成了"如果有，必须形状正确"——
// 因为"有没有 UI"是产品决定，而"UI 声明得对不对"是正确性问题。
// 前者会变，后者不会。
if (pkg.dsh?.client !== undefined) {
  eq('dsh.client.platform is web', pkg.dsh.client.platform, 'web');
  ok('dsh.client.inject is an array', Array.isArray(pkg.dsh.client.inject));
  ok('the ./client export points at a real file',
    typeof pkg.exports?.['./client'] === 'string' && await exists(pkg.exports['./client']),
    pkg.exports?.['./client']);
  ok('the client entry is shipped in files',
    (pkg.files ?? []).some((f) => f === 'client' || f.startsWith('client/')),
    JSON.stringify(pkg.files));
} else {
  ok('dsh.client is absent, so this stays a host-only bundle', true);
}

ok('main points at the host entry', await exists(pkg.main));
ok('the exports map exposes the patch', pkg.exports['./cordis.patch.yml'] !== undefined);

// peer 范围：官方包一律 peer，且必须带显式预发布分支
const peers = pkg.peerDependencies ?? {};
const deps = pkg.dependencies ?? {};
const officialInDeps = Object.keys(deps).filter((n) => n.startsWith('@deepseek-ai/'));
eq('no official package sits in dependencies', officialInDeps.length, 0, officialInDeps.join(','));

const engineRange = pkg.dsh?.engines?.dsh;
if (engineRange !== undefined) {
  // 关键断言：范围里必须出现带预发布标签的 && 同一元组分支，
  // 否则 node-semver 会静默排除所有 0.x.y-rc.z 版本。
  const hasPrereleaseBranch = /\d+\.\d+\.\d+-rc\.\d+/.test(engineRange);
  ok('the dsh engine range carries an explicit prerelease branch', hasPrereleaseBranch, engineRange);
}

/* ------------------------------------------------------ 2. 打包完整性 */

section('2. packaging');

const files = pkg.files ?? [];
ok('files includes packages', files.includes('packages'));
ok('files includes skills', files.includes('skills'));
ok('files includes the patch', files.includes('cordis.patch.yml'));
ok('files includes locale', files.includes('locale'));
ok('files includes the icon', files.includes('icon.svg') || pkg.icon !== undefined);

for (const required of ['README.md', 'LICENSE', 'cordis.patch.yml', 'icon.svg']) {
  eq(`${required} exists on disk`, await exists(required), true);
}
ok('the host entry exists', await exists('packages/host/index.js'));
ok('the contracts module exists', await exists('packages/contracts/src/contracts.js'));
ok('the core ledger exists', await exists('packages/core/src/ledger.js'));
ok('the lint module exists', await exists('packages/core/src/lint.js'));
for (const skill of ['research-desk', 'rhetoric-dissect', 'video-to-argument']) {
  eq(`skill ${skill} ships a SKILL.md`, await exists(`skills/${skill}/SKILL.md`), true);
}

/* --------------------------------------------------------- 3. 本地化 */

section('3. locales');

for (const locale of ['zh', 'en']) {
  const file = `locale/${locale}.json`;
  eq(`${file} exists`, await exists(file), true);
  if (await exists(file)) {
    const doc = await readJson(file);
    ok(`${locale} declares meta.title`, typeof doc.meta?.title === 'string' && doc.meta.title !== '');
    ok(`${locale} declares meta.description`, typeof doc.meta?.description === 'string' && doc.meta.description.length > 40);
    // 描述必须说清"做什么/怎么用/限制"，所以不应当只有一句话
    ok(`${locale} description states limits, not only capability`,
      /不联网|不搜索|不做检索|does not search|does not call the network/.test(doc.meta.description));
  }
}

/* ------------------------------------------------------------ 4. 图标 */

section('4. icon');

const iconStat = await fs.stat(path.join(ROOT, 'icon.svg'));
ok('icon is under 256 KiB', iconStat.size < 256 * 1024, `${iconStat.size} bytes`);
const icon = await fs.readFile(path.join(ROOT, 'icon.svg'), 'utf8');
ok('icon is valid SVG', icon.trimStart().startsWith('<svg'));
ok('icon declares a viewBox', /viewBox="[^"]+"/.test(icon));
ok('icon carries an accessible label', /role="img"/.test(icon) && /aria-label="[^"]+"/.test(icon));
// SVG 图标允许用 currentColor 跟着主题走，但不该写死颜色
ok('icon uses currentColor rather than a fixed palette', icon.includes('currentColor'));

/* ------------------------------------------------------ 5. 补丁形状 */

section('5. patch shape');

const patch = await fs.readFile(path.join(ROOT, 'cordis.patch.yml'), 'utf8');
ok('the patch is a top-level array', /^\s*-\s+insert:/m.test(patch));
ok('the patch inserts exactly the research-desk row', /id:\s+research-desk/.test(patch));
ok('the inserted row names this package', new RegExp(`name:\\s+['"]${pkg.name.replace('/', '\\/')}['"]`).test(patch));
// 社区教训：多余的 insert 会造成 duplicate loader entry id
eq('the patch has exactly one insert block', (patch.match(/^\s*-\s+insert:/gm) ?? []).length, 1);
eq('the patch has exactly one row', (patch.match(/^\s+-\s+id:/gm) ?? []).length, 1);

/* ------------------------------------------------------- 6. 不写仓库 */

section('6. no writes into the package');

// 这一节防的是一次**真实发生过的**事故。
//
// 我在真实 DSH 会话里测试 rd_library_import 时，会话的 cwd 恰好
// 就是这个源码目录，于是用户数据被写进了仓库的 `kb/`。
// 而用户明确要求过：开发和真实工作必须物理分开。
//
// 所以这里不只是"检查有没有 kb"，而是把**所有用户数据目录**都查一遍。
const POLLUTION = [
  ['kb', '台账（用户数据）'],
  ['.desk', '工作区中间产物'],
  ['papers', '下载的论文'],
];
for (const [dir, what] of POLLUTION) {
  ok(`the package directory has no ${dir}/ (${what})`, !(await exists(dir)));
}

// 源码里不该出现指向仓库自身的路径
const hostSrc = await fs.readFile(path.join(ROOT, 'packages/host/index.js'), 'utf8');
ok('the host code does not hard-code a repo path',
  !/Desktop[\\/]插件开发|C:\\\\Users/.test(hostSrc));

// 也不该出现绝对路径形式的默认台账位置
ok('the host code does not default kbDir to an absolute path',
  !/kbDir\s*[:=]\s*['"][A-Za-z]:/u.test(hostSrc));

// .gitignore 必须把这些目录排除在外——否则一次手滑就被提交了
const gitignore = await fs.readFile(path.join(ROOT, '.gitignore'), 'utf8').catch(() => '');
for (const [dir] of POLLUTION) {
  ok(`.gitignore excludes ${dir}/`,
    gitignore.split(/\r?\n/u).some((line) => line.trim() === `${dir}/`),
    'missing from .gitignore');
}

/* -------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
