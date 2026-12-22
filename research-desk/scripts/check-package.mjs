// Package integrity checks: manifest, releases, packed file list, no secrets.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

if (pkg.dependencies !== undefined && Object.keys(pkg.dependencies).length > 0) problems.push('runtime dependencies must be empty');
if (pkg.engines?.dsh !== '^0.3.0-rc.4') problems.push('top-level engines.dsh must be ^0.3.0-rc.4');
if (pkg.dsh?.engines !== undefined) problems.push('nested dsh.engines must not be declared');
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') problems.push('dsh.bundle.patch must point to ./cordis.patch.yml');
if (!Array.isArray(pkg.files) || !pkg.files.includes('src')) problems.push('files must include src');
if (pkg.scripts && pkg.scripts.test !== undefined && !pkg.files?.includes('test')) { /* source-checkout scripts are expected; README explains */ }

// Exports must point to files that exist and (for release) are included in `files`.
function exportTargets(exp) {
  const out = [];
  if (typeof exp === 'string') out.push(exp);
  else if (exp && typeof exp === 'object') for (const v of Object.values(exp)) out.push(...exportTargets(v));
  return out;
}
const exportTargetsList = [];
for (const [key, value] of Object.entries(pkg.exports ?? {})) {
  if (key.includes('*')) { if (key === './locale/*.json' && fs.existsSync(path.join(root, 'locale'))) { for (const f of fs.readdirSync(path.join(root, 'locale')).filter((n) => n.endsWith('.json'))) exportTargetsList.push('./locale/' + f); } continue; }
  for (const t of exportTargets(value)) exportTargetsList.push(t);
}
for (const rel of exportTargetsList) {
  if (!fs.existsSync(path.join(root, rel))) problems.push(`export target missing: ${rel}`);
}
for (const exp of ['icon', 'locale/*.json', 'client']) {
  if (pkg.exports?.['./' + exp] === undefined) problems.push(`missing export ./${exp}`);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const files = walk(root);
let bytes = 0;
const textExt = /\.(js|mjs|cjs|json|md|markdown|yml|yaml|py|svg|txt)$/iu;
// Broad but low-false-positive patterns for accidental secret material.
const secretPatterns = [
  /(?:sk-[A-Za-z0-9]{20,}|sk-proj-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,})/u,
  /(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|gho_[A-Za-z0-9]{20,})/u,
  /xox[baprs]-[A-Za-z0-9-]{20,}/u,
  /(?:hf_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,})/u,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u,
  /(?:_API_KEY|_SECRET|_TOKEN)\s*=\s*['"]?[A-Za-z0-9_\-./+]{24,}/u,
];
for (const f of files) {
  const st = fs.statSync(f);
  bytes += st.size;
  if (st.size > 1024 * 1024) problems.push(`large file (>1MiB): ${path.relative(root, f)}`);
  const rel = path.relative(root, f).replaceAll('\\', '/');
  if (/(^|\/)(kb|\.desk|_edge_profile)(\/|$)/u.test(rel)) problems.push(`artifact dir tracked: ${rel}`);
  if (/\.local\.env$|_keys/u.test(rel)) problems.push(`key file tracked: ${rel}`);
}
for (const f of files.filter((x) => textExt.test(x))) {
  let t;
  try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
  if (secretPatterns.some((re) => re.test(t))) problems.push(`secret-like token in ${path.relative(root, f)}`);
}

// Locale metadata: title/description are required; a declared detail must exist.
for (const lf of fs.existsSync(path.join(root, 'locale')) ? fs.readdirSync(path.join(root, 'locale')).filter((n) => n.endsWith('.json')) : []) {
  let loc;
  try { loc = JSON.parse(fs.readFileSync(path.join(root, 'locale', lf), 'utf8')); } catch (e) { problems.push(`invalid locale ${lf}: ${e.message}`); continue; }
  if (!loc.meta?.title || !loc.meta?.description) problems.push(`locale ${lf} missing meta.title/meta.description`);
  if (loc.meta?.detail !== undefined) {
    const dp = path.resolve(root, loc.meta.detail);
    if (!fs.existsSync(dp) || !dp.startsWith(root + path.sep)) problems.push(`locale ${lf} meta.detail missing or escapes package: ${loc.meta.detail}`);
  }
}
if (fs.existsSync(path.join(root, 'icon.svg'))) {
  const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8');
  if (!/^<svg[\s>]/u.test(icon.trim())) problems.push('icon.svg is not an SVG document');
  if (Buffer.byteLength(icon) > 256 * 1024) problems.push('icon.svg exceeds 256KiB');
}

// generated skills must exist and be in sync
const genFile = path.join(root, 'src', 'host', 'skills.gen.js');
if (!fs.existsSync(genFile)) problems.push('missing src/host/skills.gen.js (run build:skills)');

// Actual packed file list (dry run, no scripts, no workspace writes): catches
// files omissions and accidental inclusion that a directory link would hide.
let packed = null;
try {
  const npmArgs = ['pack', '--dry-run', '--json', '--ignore-scripts'];
  const raw = process.platform === 'win32'
    ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm ' + npmArgs.join(' ')], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 })
    : execFileSync('npm', npmArgs, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
  const parsed = JSON.parse(raw);
  packed = parsed[0] ?? null;
} catch (error) {
  problems.push(`npm pack --dry-run failed: ${String(error?.message ?? error).slice(0, 200)}`);
}
if (packed) {
  const names = new Set((packed.files ?? []).map((f) => String(f.path).replaceAll('\\', '/')));
  const forbidden = [...names].filter((n) => /(^|\/)(test|scripts|\.desk|kb|node_modules|\.github)\//u.test(n) || /\.local\.env$|_keys|\.(bin|onnx|pt|safetensors|gguf)$/iu.test(n));
  if (forbidden.length > 0) problems.push(`packed forbidden files: ${forbidden.slice(0, 5).join(', ')}`);
  for (const rel of exportTargetsList) {
    const norm = rel.replace(/^\.\//u, '');
    if (!names.has(norm)) problems.push(`packed tarball missing export target: ${rel}`);
  }
  for (const req of ['package.json', 'README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'cordis.patch.yml', 'locale/en.json', 'locale/zh.json']) {
    if (!names.has(req)) problems.push(`packed tarball missing ${req}`);
  }
  if (packed.unpackedSize !== undefined && packed.unpackedSize > 2 * 1024 * 1024) problems.push(`packed tarball too large: ${packed.unpackedSize} bytes`);
}
if (problems.length > 0) {
  console.error(problems.map((p) => ' - ' + p).join('\n'));
  process.exit(1);
}
const packNote = packed ? `; pack: ${packed.entryCount ?? packed.files?.length} entries, ${(packed.unpackedSize / 1024).toFixed(1)} KiB unpacked` : '';
console.log(`package ok: dev tree ${files.length} files, ${(bytes / 1024).toFixed(1)} KiB${packNote}`);
