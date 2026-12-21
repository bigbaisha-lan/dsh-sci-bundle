// Fail if src/host/skills.gen.js drifted from skills/*/SKILL.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const genFile = path.join(root, 'src', 'host', 'skills.gen.js');
const skillsDir = path.join(root, 'skills');

function parse(file) {
  // Normalize CRLF so checks are identical on Windows (autocrlf) and POSIX.
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/gu, '\n');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u.exec(text);
  if (m === null) throw new Error(`missing frontmatter: ${file}`);
  const meta = {};
  for (const line of m[1].split(/\r?\n/u)) {
    if (line.trim() === '') continue;
    const i = line.indexOf(':');
    let value = line.slice(i + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    meta[line.slice(0, i).trim()] = value;
  }
  return { name: meta.name, description: meta.description.trim(), content: m[2].trim() + '\n' };
}

const entries = {};
for (const dir of fs.readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
  if (!dir.isDirectory()) continue;
  const skill = parse(path.join(skillsDir, dir.name, 'SKILL.md'));
  entries[skill.name] = { description: skill.description, content: skill.content };
}
const generated = await import(`file://${genFile.replaceAll('\\', '/')}?t=${Date.now()}`);
if (JSON.stringify(generated.SKILLS) !== JSON.stringify(entries)) {
  console.error('skills.gen.js is out of date; run: node scripts/build-skills.mjs');
  process.exit(1);
}
console.log(`skills in sync: ${Object.keys(entries).join(', ')}`);
