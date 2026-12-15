/** 零依赖 SVG 图表测试。 */

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  forestPlotSvg,
  prismaFlowSvg,
  saveSvg,
} from '../packages/adapters/src/svg-figures.js';

let passed = 0;
const failures = [];
function ok(label, condition, detail) {
  if (condition) { passed += 1; console.log(`  PASS  ${label}`); }
  else { failures.push({ label, detail }); console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`); }
}

console.log('[svg figures — zero dependency]\n');

const prisma = prismaFlowSvg({
  identification: { databaseHits: 1360, queries: 5 },
  screening: {
    'title-abstract': { include: 302, exclude: 585 },
    'full-text': { include: 214, exclude: 88 },
  },
  included: 214,
});
ok('PRISMA svg is generated', prisma.startsWith('<svg') && prisma.includes('</svg>'));
ok('PRISMA shows the real numbers', prisma.includes('n = 1360') && prisma.includes('n = 214'));
ok('PRISMA shows exclusion reasons count', prisma.includes('排除 585 篇'));
ok('PRISMA discloses the data source', prisma.includes('非手工填写'));
ok('PRISMA has no unescaped raw text issues', !prisma.includes('undefined'));

const escTest = prismaFlowSvg({ identification: { databaseHits: 1 }, screening: {}, included: 1 });
ok('an empty screening does not crash', escTest.includes('<svg'));

const forest = forestPlotSvg([
  { name: 'Study A', effect: 1.8, low: 1.2, high: 2.7 },
  { name: 'Study B', effect: 0.9, low: 0.6, high: 1.35 },
  { name: 'Study C <bad>', effect: 2.4, low: 1.5, high: 3.8 },
], { title: 'Efficacy OR' });
ok('forest plot is generated', forest.startsWith('<svg'));
ok('the title is present', forest.includes('Efficacy OR'));
ok('effect sizes are shown', forest.includes('1.80'));
ok('xml in study name is escaped', forest.includes('Study C &lt;bad&gt;') && !forest.includes('<bad>'));
ok('the no-effect line is drawn', forest.includes('stroke="#999"'));
ok('forest plot discloses the data source', forest.includes('evidence_table.csv'));

const emptyForest = forestPlotSvg([], { title: 'empty' });
ok('no data produces an honest message, not a fake chart', emptyForest.includes('没有可用的效应量数据'));
ok('no fake numbers appear on empty chart', !emptyForest.includes('n = 0'));

// 保存测试
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-svg-'));
const target = path.join(tmp, 'nested', 'fig.svg');
const saved = await saveSvg(prisma, target);
ok('saveSvg creates parent directories', saved.bytes > 100);
ok('the file exists on disk', (await fs.stat(target)).size === saved.bytes);
await fs.rm(tmp, { recursive: true, force: true });

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：零依赖，纯字符串 SVG。朋友安装插件即可用，无需 matplotlib。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · ${f.label} — ${f.detail ?? ''}`);
process.exit(1);
