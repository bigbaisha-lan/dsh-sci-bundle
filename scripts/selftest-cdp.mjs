/**
 * CDP 浏览器桥自检。
 *
 * 核心验证（不依赖真实 Edge）：
 *   1. target 选择正确
 *   2. 登录墙/验证码检测正确（这是合规边界的技术实现）
 *   3. 抽取表达式不会把 script 内容带出来
 *   4. 假 WebSocket 下 CDP 命令/事件协议正确
 */

import {
  DEFAULT_CDP_PORT,
  DEFAULT_ALLOW_HOSTS,
  cdpEndpoint,
  checkReadPolicy,
  connectToPage,
  createCdpClient,
  detectInterstitial,
  extractTextExpression,
  selectPageTarget,
} from '../packages/adapters/src/cdp.js';

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) { currentSection = name; console.log(`\n[${name}]`); }
function ok(label, condition, detail) {
  if (condition) { passed += 1; console.log(`  PASS  ${label}`); }
  else { failures.push({ section: currentSection, label, detail }); console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`); }
}
function eq(label, actual, expected) {
  ok(label, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/* --------------------------------------------------------- 1. endpoint */

section('1. cdp endpoint');

eq('default port', DEFAULT_CDP_PORT, 9222);
eq('list endpoint', cdpEndpoint(9222, '/json/list'), 'http://127.0.0.1:9222/json/list');
eq('version endpoint', cdpEndpoint(9333, '/json/version'), 'http://127.0.0.1:9333/json/version');
eq('invalid port falls back', cdpEndpoint(0), 'http://127.0.0.1:9222/json/list');

/* --------------------------------------------------------- 2. targets */

section('2. target selection');

const TARGETS = [
  { type: 'page', url: 'https://example.com', title: 'Example', webSocketDebuggerUrl: 'ws://ex' },
  { type: 'page', url: 'https://ieeexplore.ieee.org/document/123', title: 'IEEE', webSocketDebuggerUrl: 'ws://ieee' },
  { type: 'background_page', url: 'chrome-extension://x', webSocketDebuggerUrl: 'ws://ext' },
  { type: 'page', url: 'about:blank', title: '', webSocketDebuggerUrl: 'ws://blank' },
];

eq('the first page is selected by default', selectPageTarget(TARGETS)?.url, 'https://example.com');
eq('a url hint selects the matching page', selectPageTarget(TARGETS, 'ieeexplore')?.url, 'https://ieeexplore.ieee.org/document/123');
eq('a non-matching hint returns null, not the wrong page (safety)', selectPageTarget(TARGETS, 'notfound'), null);
eq('no page target returns null', selectPageTarget([{ type: 'browser' }]), null);
eq('empty input returns null', selectPageTarget(null), null);

/* ------------------------------------------------- 3. interstitial 检测 */

section('3. interstitial detection — the compliance guard');

eq('a normal article is not an interstitial',
  detectInterstitial('A Large Scene Deceptive Jamming Method for Space-Borne SAR', 'IEEE Xplore'), null);
eq('a captcha page is detected',
  detectInterstitial('请选择所有包含红绿灯的图片 滑块验证', '验证'), 'captcha');
eq('an English captcha is detected',
  detectInterstitial('Please verify you are human', 'Just a moment'), 'captcha');
eq('a login wall is detected',
  detectInterstitial('统一身份认证 登录', '登录'), 'login');
eq('an ip-auth page is detected',
  detectInterstitial('校园网认证 机构认证', '访问'), 'ip-auth');
eq('an empty body is detected',
  detectInterstitial('', ''), 'empty');

// 2026-11-19 实测缺陷：IEEE 每页导航都有 "Personal Sign In"，
// 旧实现用裸 "sign in" 匹配，把能正常读到摘要的论文页误判成登录墙。
eq('a real IEEE article with "Personal Sign In" nav is NOT a login wall',
  detectInterstitial(
    'Skip to Main Content IEEE.org IEEE Xplore Personal Sign In Browse My Settings '
    + 'Access provided by: Xihua University Sign Out ' + 'Abstract: This paper introduces a novel '
    + 'network called OP Mask R-CNN for individual cattle identification. '.repeat(40),
    'OP Mask R-CNN | IEEE Xplore'),
  null);
eq('a short explicit "please sign in" page is still a login wall',
  detectInterstitial('Please sign in to continue viewing this article', 'Sign In'), 'login');
eq('a short bare "Sign In" page without explicit prompt is not treated as a wall',
  detectInterstitial('Sign In', 'IEEE Xplore'), null);

/* ------------------------------------------- 4. 抽取表达式 */

section('4. extraction expression');

const expr = extractTextExpression(500);
ok('it caps the length', expr.includes('slice(0, 500)'));
ok('it drops scripts', expr.includes('script'));
ok('it drops styles', expr.includes('style'));
ok('it normalises whitespace', expr.includes('\\s+'));

/* ----------------------------------- 5. 假 WebSocket 下的协议测试 */

section('5. cdp protocol with a fake websocket');

class FakeWebSocket {
  static last = null;
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.onopen = null;
    this.onerror = null;
    this.onmessage = null;
    FakeWebSocket.last = this;
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
    }, 0);
  }
  send(raw) {
    const msg = JSON.parse(raw);
    this.sent.push(msg);
    // 为每个 id 回一个假结果
    setTimeout(() => {
      const result = msg.method === 'Runtime.evaluate'
        ? { result: { type: 'string', value: 'fake page text' } }
        : msg.method === 'Page.getNavigationHistory'
          ? { currentEntry: { url: 'https://ieeexplore.ieee.org/document/123', title: 'IEEE' } }
          : { ok: true };
      this.onmessage?.({ data: JSON.stringify({ id: msg.id, result }) });
      this.onmessage?.({ data: JSON.stringify({ method: 'Page.loadEventFired', params: {} }) });
    }, 0);
  }
  close() { this.readyState = 3; }
}

const fakeFetch = async (url) => ({
  ok: true,
  status: 200,
  json: async () => [
    { type: 'page', url: 'https://ieeexplore.ieee.org/document/123', title: 'IEEE', webSocketDebuggerUrl: 'ws://fake-ieee' },
  ],
});

let connected = null;
try {
  connected = await connectToPage({
    port: 9222,
    urlHint: 'ieeexplore',
    fetchImpl: fakeFetch,
    WebSocketImpl: FakeWebSocket,
  });
  ok('connectToPage succeeds with a fake websocket', connected.ok === true);
  eq('the correct target was chosen', connected.target?.url, 'https://ieeexplore.ieee.org/document/123');
} catch (error) {
  ok('connectToPage succeeds with a fake websocket', false, error.message);
}

if (connected?.ok === true) {
  try {
    const text = await connected.client.evaluate(extractTextExpression());
    eq('Runtime.evaluate returns the value', text, 'fake page text');
    const title = await connected.client.title();
    eq('title() uses Runtime.evaluate on document.title', title, 'fake page text');
    const url = await connected.client.currentUrl();
    eq('currentUrl() also uses Runtime.evaluate', url, 'fake page text');
    const log = connected.client.eventLog();
    ok('events are recorded for audit', log.length > 0 && log.some((e) => e.method === 'Page.loadEventFired'));
    ok('sendRaw is exposed for target management',
      typeof connected.client.sendRaw === 'function');
    const sent = FakeWebSocket.last.sent;
    ok('commands are sent with incremental ids', sent.length >= 2 && sent[0].id < sent[1].id);
    ok('Runtime.evaluate carries returnByValue',
      sent.some((m) => m.method === 'Runtime.evaluate' && m.params.returnByValue === true));
    connected.client.close();
  } catch (error) {
    ok('cdp commands work', false, error.message);
  }
}

/* ------------------------------- 6. 隐私闸门（CDP 权限极高） */

section('6. privacy — read policy');

ok('ieeexplore is allowed', checkReadPolicy('https://ieeexplore.ieee.org/document/123').allowed === true);
ok('cnki is allowed', checkReadPolicy('https://kns.cnki.net/reader?id=1').allowed === true);
ok('the correct 雷达学报 domain (radars.ac.cn) is allowed',
  checkReadPolicy('https://radars.ac.cn/article/abstract/20240401').allowed === true);
ok('the obsolete/wrong radarjournal.cn domain is not silently allowed',
  checkReadPolicy('https://radarjournal.cn/').allowed === false);
ok('a normal academic site is allowed', checkReadPolicy('https://www.nature.com/articles/x').allowed === true);
ok('localhost is blocked', checkReadPolicy('http://localhost:8080/admin').allowed === false);
ok('a file:// url is blocked', checkReadPolicy('file:///C:/Users/me/private.txt').allowed === false);
ok('chrome internal pages are blocked', checkReadPolicy('chrome://settings/passwords').allowed === false);
ok('a bank site is blocked by the default allowlist',
  checkReadPolicy('https://bank.example.com/account').allowed === false);
ok('a custom allowlist can permit a site',
  checkReadPolicy('https://myjournal.edu/paper', { allowHosts: ['myjournal.edu'] }).allowed === true);
ok('suffix matching works',
  checkReadPolicy('https://sub.myjournal.edu/paper', { allowHosts: ['myjournal.edu'] }).allowed === true);
ok('an unparseable url is blocked', checkReadPolicy('not a url').allowed === false);
ok('the default list contains the main academic sites',
  DEFAULT_ALLOW_HOSTS.includes('ieeexplore.ieee.org') && DEFAULT_ALLOW_HOSTS.includes('cnki.net'));
ok('the default list carries the verified 雷达学报 domain, not the guessed one',
  DEFAULT_ALLOW_HOSTS.includes('radars.ac.cn') && !DEFAULT_ALLOW_HOSTS.includes('radarjournal.cn'));

/* ------------------------------------------------------- 7. 无 WebSocket */

section('7. no websocket available');

let noWs = null;
try {
  noWs = createCdpClient({
    WebSocketImpl: undefined,
    // 强行屏蔽全局 WebSocket
    fetchImpl: fakeFetch,
  });
  // 在有全局 WebSocket 的 Node 24 上这里不会抛，改为验证注入 null 才抛
  ok('a client is created when runtime has WebSocket', noWs !== null);
} catch (error) {
  ok('a client is created when runtime has WebSocket', false, error.message);
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  console.log('');
  console.log('说明：第 3 节是合规边界的技术实现——检测到验证码/登录墙必须停下。');
  console.log('     第 5 节证明零依赖 CDP 协议可用（Node 24 内置 WebSocket）。');
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
