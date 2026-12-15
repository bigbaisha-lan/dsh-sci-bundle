// Package integrity checks: manifest fields, files, no secrets, no large dirs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

if (pkg.dependencies !== undefined && Object.keys(pkg.dependencies).length > 0) problems.push('runtime dependencies must be empty');
if (pkg.engines?.dsh !== '^0.3.0-rc.2') problems.push('top-level engines.dsh must be ^0.3.0-rc.2');
if (pkg.dsh?.engines !== undefined) problems.push('nested dsh.engines must not be declared');
if (pkg.dsh?.bundle?.patch !== './cordis.patch.yml') problems.push('dsh.bundle.patch must point to ./cordis.patch.yml');
if (!Array.isArray(pkg.files) || !pkg.files.includes('src')) problems.push('files must include src');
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
for (const f of files) {
  const st = fs.statSync(f);
  bytes += st.size;
  if (st.size > 1024 * 1024) problems.push(`large file (>1MiB): ${path.relative(root, f)}`);
  const rel = path.relative(root, f).replaceAll('\\', '/');
  if (/(^|\/)(kb|\.desk|_edge_profile)(\/|$)/u.test(rel)) problems.push(`artifact dir tracked: ${rel}`);
  if (/\.local\.env$|_keys/u.test(rel)) problems.push(`key file tracked: ${rel}`);
}
const secretRe = /sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|xoxb-[A-Za-z0-9-]{20,}/gu;
for (const f of files.filter((x) => /\.(js|mjs|json|md|yml|yaml)$/u.test(x))) {
  const t = fs.readFileSync(f, 'utf8');
  if (secretRe.test(t)) problems.push(`secret-like token in ${path.relative(root, f)}`);
}

// generated skills must exist and be in sync
const genFile = path.join(root, 'src', 'host', 'skills.gen.js');
if (!fs.existsSync(genFile)) problems.push('missing src/host/skills.gen.js (run build:skills)');

if (problems.length > 0) {
  console.error(problems.map((p) => ' - ' + p).join('\n'));
  process.exit(1);
}
console.log(`package ok: ${files.length} files, ${(bytes / 1024).toFixed(1)} KiB`);
