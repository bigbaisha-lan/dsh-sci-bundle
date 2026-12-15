/**
 * 真实 Edge CDP 端到端验证。
 *
 * 只做安全的事：
 *   - 启动一个独立的 Edge 实例（全新 user-data-dir，放在工作区内）
 *   - 打开一个 data: URL 测试页（不是任何真实网站）
 *   - 通过 CDP 读取标题和可见文本
 *   - 关闭 Edge
 *
 * 不碰用户的日常浏览器、不登录任何网站、不访问 IEEE/CNKI。
 */

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  connectToPage,
  detectInterstitial,
  extractTextExpression,
} from '../packages/adapters/src/cdp.js';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;

let passed = 0;
const failures = [];
function ok(label, condition, detail) {
  if (condition) { passed += 1; console.log(`  PASS  ${label}`); }
  else { failures.push({ label, detail }); console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`); }
}

async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function waitForCdp(port, tries = 40) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    await sleep(500);
  }
  return false;
}

console.log('[real edge cdp e2e]');

const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-edge-cdp-'));
let edge = null;

try {
  edge = spawn(EDGE, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--headless=new',
    'data:text/html,<html><head><title>ResearchDesk CDP Test</title></head>'
      + '<body><h1>SAR anti-jamming test page</h1><p>Visible paragraph for extraction.</p>'
      + '<script>var hiddenSecret="should-not-appear";</script></body></html>',
  ], { stdio: 'ignore', detached: false });

  const ready = await waitForCdp(PORT);
  ok('a real Edge instance exposes CDP', ready === true);

  if (ready) {
    const conn = await connectToPage({ port: PORT, urlHint: 'data:text/html' });
    ok('connectToPage attaches to the real Edge tab', conn.ok === true,
      conn.error ?? `${conn.targetCount ?? 0} targets`);

    if (conn.ok === true) {
      await sleep(500);
      const title = await conn.client.title();
      ok('the real page title is read via CDP',
        String(title).includes('ResearchDesk CDP Test'),
        String(title));

      const text = await conn.client.evaluate(extractTextExpression(2000));
      ok('visible text is extracted', String(text).includes('SAR anti-jamming test page'));
      ok('visible paragraph is extracted', String(text).includes('Visible paragraph for extraction.'));
      ok('script content is NOT extracted', !String(text).includes('hiddenSecret'));

      const interstitial = detectInterstitial(text, title);
      ok('a normal test page is not flagged as interstitial', interstitial === null);

      const url = await conn.client.currentUrl();
      ok('currentUrl reads the data: url', String(url).startsWith('data:text/html'));

      const shot = await conn.client.screenshot();
      ok('a screenshot is available (base64 png)', typeof shot === 'string' && shot.length > 100);

      const events = conn.client.eventLog();
      ok('CDP events are logged for audit', Array.isArray(events));

      conn.client.close();
    }
  }
} catch (error) {
  ok('the e2e flow completes', false, String(error?.message ?? error));
} finally {
  if (edge !== null && !edge.killed) {
    try { edge.kill(); } catch { /* ignore */ }
  }
  // 等一小会儿让 Edge 退出，再清理临时 profile
  await sleep(800);
  try {
    await fs.rm(profileDir, { recursive: true, force: true });
  } catch { /* ignore */ }
}

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：这是一个独立、无登录、只访问 data: URL 的 Edge 实例。');
  console.log('     它证明 CDP 桥在真实浏览器上可用，但没有触及任何真实网站。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · ${f.label} — ${f.detail ?? ''}`);
process.exit(1);
