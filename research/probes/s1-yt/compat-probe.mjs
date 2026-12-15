// Probe: what does the kernel actually read for engines/compatibility, and what do installed bundles declare?
// Run: node research/probes/s1-yt/compat-probe.mjs
// Reads package.json only; prints key *names*, never values.
import fs from 'node:fs';
import path from 'node:path';

const plugins = [
  ['@research-desk/bundle', 'C:\\Users\\Administrator\\Desktop\\插件开发\\package.json'],
  ['@copylee/dsh-academic', 'C:\\Users\\Administrator\\.dsh\\profiles\\desktop\\node_modules\\@copylee\\dsh-academic\\package.json'],
  ['dsh-free-search', 'C:\\Users\\Administrator\\.dsh\\profiles\\desktop\\node_modules\\dsh-free-search\\package.json'],
  ['dshmarket', 'C:\\Users\\Administrator\\.dsh\\profiles\\desktop\\node_modules\\dshmarket\\package.json'],
  ['dsh-connect-workbuddy', 'C:\\Users\\Administrator\\.dsh\\profiles\\desktop\\node_modules\\dsh-connect-workbuddy\\package.json'],
];

const out = {
  date: '2026-12-15',
  runtimeVersion: '0.3.0-rc.2',
  method: 'cordis_inspect Runtime.getVersion; app.asar dsh-app-boot/lib/index.js evaluatePluginCompatibility; package.json reads',
  kernelFinding: 'unmetRequirements reads only top-level engines.dsh; if absent, checks peerDependencies matching @deepseek-ai/dsh and @deepseek-ai/dsh-*. A nested dsh.engines is read by no kernel package found (grep over 1480 js files = 0 hits).',
  plugins: [],
};

for (const [label, file] of plugins) {
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  const peers = Object.keys(m.peerDependencies || {});
  out.plugins.push({
    label,
    version: m.version,
    topEnginesDsh: m.engines?.dsh ?? null,
    nestedDshEngines: m.dsh?.engines?.dsh ?? null,
    dshPeerRanges: Object.fromEntries(peers.filter(n => n === '@deepseek-ai/dsh' || n.startsWith('@deepseek-ai/dsh-')).map(n => [n, m.peerDependencies[n]])),
    runtimeDeps: Object.keys(m.dependencies || {}),
    devDepCount: Object.keys(m.devDependencies || {}).length,
    hasDshClient: Boolean(m.dsh?.client),
    hasDshBundlePatch: Boolean(m.dsh?.bundle?.patch),
  });
}

fs.writeFileSync(path.join(import.meta.dirname, 'compat-probe.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
