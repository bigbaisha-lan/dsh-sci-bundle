/**
 * Argument Ledger · dedicated work-browser broker (CDP, zero dependencies)
 * ============================================================================
 * The work browser is a SEPARATE Edge/Chromium profile dedicated to the
 * plugin. The user logs in there by hand once; the plugin then opens tabs in
 * that same profile, navigates to platform pages, scrolls to load content and
 * extracts what is visible. This broker never reads cookies/passwords/storage,
 * never exports cookies to the model and never submits posts or changes
 * account state. (The optional local yt-dlp media helper separately reads the
 * dedicated profile's cookies over local CDP, only to hand them to its child
 * process in a short-lived temp file that is deleted immediately.)
 *
 * If a platform shows a captcha / login wall / permission wall, the caller must
 * stop and report it to the user. This module does not try to bypass anything.
 *
 * @module @research-desk/adapters/browser-broker
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { resolveProxyUrl, setProxySetting } from './transport.js';

export const WORK_BROWSER_PROFILE_NAME = 'work-browser';
const MARKER_FILE = 'work-browser.json';

export function defaultWorkBrowserProfileDir() {
  const home = os.homedir();
  const dshHome = process.env.DSH_HOME || path.join(home, '.dsh');
  return path.join(dshHome, 'argument-ledger', WORK_BROWSER_PROFILE_NAME);
}

export function browserCandidates(cfg = {}) {
  const list = [];
  if (typeof cfg.browserPath === 'string' && cfg.browserPath.trim() !== '') list.push(cfg.browserPath.trim());
  if (process.env.RD_BROWSER_PATH) list.push(process.env.RD_BROWSER_PATH);
  if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
    for (const root of roots) {
      list.push(path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
      list.push(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge');
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    list.push('/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  return [...new Set(list)];
}

export function findBrowserExecutable(cfg = {}) {
  return browserCandidates(cfg).find((p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  }) ?? null;
}

function localJson(port, pathname, method = 'GET', timeoutMs = 2500) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => { if (chunks.reduce((n, x) => n + x.length, 0) < 2 * 1024 * 1024) chunks.push(c); });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = null;
        try { data = JSON.parse(text); } catch { /* not json */ }
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, statusCode: res.statusCode, data, text });
      });
    });
    req.once('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.once('error', (error) => resolve({ ok: false, error: String(error?.message ?? error) }));
    req.end();
  });
}

export async function probeWorkBrowserEndpoint(port) {
  const version = await localJson(Number(port), '/json/version', 'GET', 900);
  if (!version.ok) return { up: false, error: version.error ?? `http-${version.statusCode}` };
  return { up: true, browser: version.data?.Browser ?? null, protocolVersion: version.data?.ProtocolVersion ?? null, webSocketDebuggerUrl: version.data?.webSocketDebuggerUrl ?? '' };
}

function readMarker(profileDir) {
  try { return JSON.parse(fs.readFileSync(path.join(profileDir, MARKER_FILE), 'utf8')); } catch { return null; }
}

function writeMarker(profileDir, data) {
  try {
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, MARKER_FILE), JSON.stringify(data, null, 2), 'utf8');
  } catch { /* best effort */ }
}

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function processCommandLine(pid) {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) { resolve(''); return; }
    if (process.platform !== 'win32') {
      try { resolve(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ')); } catch { resolve(''); }
      return;
    }
    let child;
    try {
      const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      child = spawn(ps, ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue).CommandLine`], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch { resolve(''); return; }
    const out = []; let settled = false;
    const finish = (v) => { if (settled) return; settled = true; resolve(v); };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } finish(''); }, 6000);
    child.stdout.on('data', (d) => { if (out.length < 32) out.push(d); });
    child.once('error', () => { clearTimeout(timer); finish(''); });
    child.once('close', () => { clearTimeout(timer); finish(Buffer.concat(out).toString('utf8')); });
  });
}

async function markerMatchesProcess(marker, settings) {
  if (!marker || Number(marker.port) !== Number(settings.port)) return false;
  const pid = Number(marker.pid);
  if (!isPidAlive(pid)) return false;
  const markedProfile = typeof marker.profileDir === 'string' ? marker.profileDir : '';
  if (markedProfile === '' || path.resolve(markedProfile).toLowerCase() !== path.resolve(settings.profileDir).toLowerCase()) return false;
  const cmd = await processCommandLine(pid);
  if (!cmd) return false;
  const norm = (s) => s.replaceAll('/', '\\').toLowerCase();
  return norm(cmd).includes(`--user-data-dir=${norm(settings.profileDir).replace(/^"|"$/gu, '')}`);
}

export function workBrowserSettings(cfg = {}) {
  const port = Number.isInteger(cfg.cdpPort) && cfg.cdpPort > 0 ? cfg.cdpPort : 9222;
  const profileDir = typeof cfg.browserProfileDir === 'string' && cfg.browserProfileDir.trim() !== ''
    ? path.resolve(cfg.browserProfileDir.trim())
    : defaultWorkBrowserProfileDir();
  const autoLaunch = cfg.browserAutoLaunch !== false;
  const enabled = cfg.browserAccess !== false;
  return { port, profileDir, autoLaunch, enabled };
}

/**
 * Ensure the dedicated work browser is running. Launches it if configured to
 * auto-launch. Returns a structured status; never throws on unavailability.
 */
export async function ensureWorkBrowser(cfg = {}, { openUrl = '', headless = false } = {}) {
  const settings = workBrowserSettings(cfg);
  if (!settings.enabled) return { status: 'unsupported', reason: 'browser-access-disabled', ...settings };
  let endpoint = await probeWorkBrowserEndpoint(settings.port);
  if (endpoint.up) {
    const marker = readMarker(settings.profileDir);
    if (!(await markerMatchesProcess(marker, settings))) {
      return {
        status: 'blocked', reason: 'port-in-use-by-other-browser', ...settings,
        notes: [`Port ${settings.port} has a DevTools endpoint whose process/marker could not be verified as this plugin's dedicated work browser (stale marker, wrong PID or different --user-data-dir). Close it or launch via the plugin (browserAutoLaunch: true).`],
      };
    }
    return { status: 'ok', launched: false, browser: endpoint.browser, ...settings };
  }
  if (!settings.autoLaunch) {
    return { status: 'unsupported', reason: 'work-browser-not-running', ...settings, hint: `Start Edge with --remote-debugging-port=${settings.port} --user-data-dir="${settings.profileDir}" and log in yourself.` };
  }
  const exe = findBrowserExecutable(cfg);
  if (!exe) return { status: 'unsupported', reason: 'browser-executable-not-found', ...settings };
  // If a stale marker exists and the old process is gone, we may reuse the port.
  const marker = readMarker(settings.profileDir);
  if (marker && Number(marker.port) !== settings.port && isPidAlive(Number(marker.pid))) {
    return { status: 'blocked', reason: 'work-browser-already-running-on-other-port', ...settings, markerPort: marker.port };
  }
  const proxy = await resolveProxyUrl().catch(() => '');
  fs.mkdirSync(settings.profileDir, { recursive: true });
  const args = [
    `--remote-debugging-port=${settings.port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${settings.profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-mode',
    '--disable-sync',
    ...(headless ? ['--headless=new', '--disable-gpu'] : ['--start-maximized']),
    ...(proxy ? [`--proxy-server=${proxy}`] : []),
    ...(openUrl ? [openUrl] : ['about:blank']),
  ];
  let child;
  try {
    child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: headless });
    child.unref();
  } catch (error) {
    return { status: 'error', reason: 'browser-launch-failed', detail: String(error?.message ?? error).slice(0, 160), ...settings };
  }
  for (let i = 0; i < 40; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await delay(500);
    // eslint-disable-next-line no-await-in-loop
    endpoint = await probeWorkBrowserEndpoint(settings.port);
    if (endpoint.up) {
      writeMarker(settings.profileDir, { port: settings.port, pid: child.pid, startedAt: new Date().toISOString(), profileDir: settings.profileDir });
      return { status: 'ok', launched: true, browser: endpoint.browser, pid: child.pid, proxy: proxy ? 'configured' : 'direct', ...settings };
    }
  }
  return { status: 'error', reason: 'browser-did-not-start', ...settings };
}

/** Read-only live status: never launches/restarts the work browser. */
export async function inspectWorkBrowser(cfg = {}) {
  const settings = workBrowserSettings(cfg);
  if (!settings.enabled) return { status: 'unsupported', reason: 'browser-access-disabled', port: settings.port };
  const endpoint = await probeWorkBrowserEndpoint(settings.port);
  if (!endpoint.up) return { status: 'not-running', port: settings.port };
  const marker = readMarker(settings.profileDir);
  if (!(await markerMatchesProcess(marker, settings))) return { status: 'blocked', reason: 'stale-or-unverified-marker', port: settings.port };
  return { status: 'ok', port: settings.port, pid: Number(marker.pid), browser: endpoint.browser ?? null, profileBound: true };
}

class CdpConnection {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
  }
  async open(timeoutMs = 8000) {
    if (typeof WebSocket !== 'function') throw new Error('no-websocket-global');
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('cdp-connect-timeout')), timeoutMs);
      try {
        this.ws = new WebSocket(this.wsUrl);
      } catch (error) { clearTimeout(timer); reject(error); return; }
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
      this.ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('cdp-socket-error')); });
      this.ws.addEventListener('close', () => { this.closed = true; for (const p of this.pending.values()) p.reject(new Error('cdp-closed')); this.pending.clear(); });
      this.ws.addEventListener('message', (event) => {
        let msg;
        try { msg = JSON.parse(String(event.data)); } catch { return; }
        if (msg.id !== undefined) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || 'cdp-error'));
          else p.resolve(msg.result);
        } else if (msg.method) {
          const list = this.listeners.get(msg.method);
          if (list) for (const fn of list) { try { fn(msg.params); } catch { /* ignore */ } }
        }
      });
    });
  }
  send(method, params = {}, timeoutMs = 20000) {
    if (this.closed) return Promise.reject(new Error('cdp-closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`cdp-timeout:${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  once(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const fn = (params) => { clearTimeout(timer); const list = this.listeners.get(method) || []; this.listeners.set(method, list.filter((x) => x !== fn)); resolve(params); };
      const timer = setTimeout(() => { const list = this.listeners.get(method) || []; this.listeners.set(method, list.filter((x) => x !== fn)); reject(new Error(`cdp-event-timeout:${method}`)); }, timeoutMs);
      const list = this.listeners.get(method) || [];
      list.push(fn); this.listeners.set(method, list);
    });
  }
  close() { try { this.ws?.close(); } catch { /* ignore */ } }
}

async function newTarget(port, url = 'about:blank') {
  const res = await localJson(port, `/json/new?${encodeURIComponent(url)}`, 'PUT', 5000);
  if (!res.ok || !res.data?.webSocketDebuggerUrl) throw new Error(`could not create browser tab: ${res.error ?? res.statusCode}`);
  return res.data;
}

async function closeTarget(port, id) {
  if (!id) return;
  await localJson(port, `/json/close/${encodeURIComponent(id)}`, 'GET', 1500);
}

function classifyGate({ url = '', title = '', text = '' }) {
  const rawText = String(text || '');
  const short = `${title}\n${rawText}`.slice(0, 6000);
  const rateHit = /(?:too many requests|rate[- ]?limit|访问过于频繁|请求过于频繁|try again later)/iu.test(`${url}\n${title}`)
    || (rawText.length < 2500 && /(?:too many requests|rate[- ]?limit|访问过于频繁|请求过于频繁)/iu.test(rawText));
  if (rateHit) {
    return {
      type: 'rate_limited', reason: 'rate_limited',
      note: 'Platform rate-limited this session. Wait for the window to reset; do not rotate requests or retry automatically.',
      action: 'Wait for the platform rate-limit window, then retry once.',
    };
  }
  // Strip login-form vocabulary before looking for a captcha: "验证码登录" /
  // "获取验证码" / "扫码登录" are ordinary login UI, not a human-verification
  // wall (e.g. Douyin search shows a login modal with a "验证码登录" tab).
  const rawNoLoginUi = rawText.replace(/验证码登录|密码登录|获取验证码|短信验证码|扫码登录|手机号登录|一键登录/gu, '');
  const captchaRe = /(captcha|验证码|滑块验证|安全验证|人机验证|verify you are (?:a )?human|are you a robot|not a robot|verify to continue|确认您不是机器人|异常访问|访问过于频繁|访问异常|安全限制|当前网络存在风险|access denied|checkpoint|请求存在异常)/iu;
  // A long article may discuss captchas/login without being a gate. Only apply
  // text-only signals to short pages; URL/title signals always count.
  const captchaHit = captchaRe.test(`${url}\n${title}`) || (rawText.length < 2500 && captchaRe.test(rawNoLoginUi));
  if (captchaHit) {
    return {
      type: 'captcha', reason: 'human-verification',
      note: 'Platform shows a captcha, network-risk or human-verification page. Stop here and ask the user to complete it manually in the work browser; do not retry with evasion.',
      action: 'Open this platform in the dedicated work browser, finish verification by hand, then retry.',
    };
  }
  if (/^chrome-error:/iu.test(url) || (/拒绝访问|HTTP ERROR 40[0-9]/iu.test(short) && rawText.length < 2500)) {
    return {
      type: 'network', reason: 'network-denied',
      note: 'The browser received an access-denied/network error for this page (for example HTTP 403). This is not something the plugin can bypass; try an authorized network/session or an official API.',
      action: 'Check the authorized network/session or use an official API.',
    };
  }
  if (/(not available in your (?:region|country)|discontinued operating|无法在当前地区|当前地区暂不提供)/iu.test(`${url}\n${title}\n${rawText.slice(0, 2500)}`) && rawText.length < 2500) {
    return {
      type: 'region', reason: 'geo_blocked',
      note: 'Platform says the service is unavailable in this network region. This is a regional restriction, not a login problem; try another authorized network or use an official API.',
      action: 'Switch to an authorized network/region for this content, or use an official API.',
    };
  }
  const urlLogin = /\/(?:i\/flow\/login|i\/jf\/onboarding|login|signin|sign_in|accounts\/login|passport\/login|signin\?)/iu.test(url) || /[?&]mode=login(?:&|$)/iu.test(url);
  const textLogin = /(?:please )?sign in to (?:continue|view|search)|log in to (?:continue|view|search)|登录后(?:即可|可查看|可继续|可搜索|查看|继续|使用|搜索)|请先登录|请登录|扫码登录|登录以继续|登录即可/iu.test(short);
  if (urlLogin || (textLogin && rawText.length < 2500)) {
    return {
      type: 'login', reason: 'login-required',
      note: 'Platform asks for login. Ask the user to log in in the dedicated work browser window, then retry.',
      action: 'Log in in the dedicated work browser window, then retry.',
    };
  }
  return null;
}

const HARVEST_EXPRESSION = `(() => {
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  const clean = (s, n) => String(s || '').replace(/\\r/g, '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, n);
  const links = [];
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    const href = a.href || '';
    if (!/^https?:/i.test(href)) continue;
    const txt = norm(a.innerText || a.getAttribute('aria-label') || a.getAttribute('title') || '');
    const imgAlt = norm((a.querySelector('img') && a.querySelector('img').getAttribute('alt')) || '');
    const text = (imgAlt.length > txt.length ? imgAlt : txt).slice(0, 300);
    let context = '';
    const holder = a.closest('article, li, [data-testid="tweet"], [data-testid="result"], [role="article"], .news-list li, .result, .note-item, .Card, .video-card, .bili-video-card, [data-e2e="search-card-container"], [data-e2e="search_video-item"], [data-e2e*="video-item"]');
    if (holder && holder !== a) context = clean(holder.innerText || '', 500);
    if (!context || context === text || (context.length < text.length + 8 && text.length < 40)) {
      let p = a.parentElement;
      for (let i = 0; i < 7 && p; i++) {
        const t = clean(p.innerText || '', 600);
        const nt = norm(t);
        if (nt && nt.length >= Math.max(txt.length + 8, 24)) {
          context = t;
          if (nt.length >= Math.min(120, txt.length + 40)) break;
        }
        p = p.parentElement;
      }
    }
    links.push({ href, text, title: norm(a.getAttribute('title') || '').slice(0, 200), context });
    if (links.length >= 3000) break;
  }
  const images = [];
  for (const img of Array.from(document.querySelectorAll('img'))) {
    const src = img.currentSrc || img.src || img.getAttribute('data-src') || '';
    if (!/^https?:/i.test(src) && !src.startsWith('data:image')) continue;
    images.push({ src, alt: norm(img.getAttribute('alt') || '').slice(0, 200), width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
    if (images.length >= 120) break;
  }
  const media = [];
  for (const el of Array.from(document.querySelectorAll('video, audio'))) {
    const sources = Array.from(el.querySelectorAll('source')).map((s) => s.src).filter(Boolean);
    media.push({ tag: el.tagName.toLowerCase(), src: el.currentSrc || el.src || '', sources, poster: el.poster || '', durationSec: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) / 1000 : null, width: el.videoWidth || 0, height: el.videoHeight || 0, title: norm(el.getAttribute('title') || '') });
    if (media.length >= 30) break;
  }
  const meta = {};
  for (const m of Array.from(document.querySelectorAll('meta[property], meta[name]'))) {
    const k = m.getAttribute('property') || m.getAttribute('name');
    if (k && /^(og:|twitter:|description|author|article:|video:|music:)/i.test(k)) meta[k] = norm(m.content || '').slice(0, 800);
  }
  const headings = Array.from(document.querySelectorAll('h1,h2,h3')).slice(0, 30).map((h) => norm(h.innerText || '').slice(0, 300)).filter(Boolean);
  return {
    title: document.title || '', url: location.href, readyState: document.readyState,
    text: clean(document.body ? document.body.innerText : '', 60000),
    links, images, media, meta, headings,
  };
})()`;

async function evaluateValue(conn, expression, timeoutMs = 30000) {
  const result = await conn.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: false }, timeoutMs);
  if (result.exceptionDetails) throw new Error(`page-evaluate-error:${result.exceptionDetails.text || 'unknown'}`);
  return result.result?.value;
}

/**
 * Open a URL in a new tab of the dedicated work browser, optionally scroll,
 * harvest the page, and close the tab. Returns a structured result; does not
 * attempt to bypass any gate.
 */
export async function browsePage(cfg = {}, {
  url, scrollSteps = 0, settleMs = 2500, timeoutMs = 30000, harvestExpression = HARVEST_EXPRESSION,
  keepOpen = false, beforeHarvestExpression = '', harvestEachScroll = false, signal,
} = {}) {
  const pause = (ms) => {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(finish, ms);
      function finish() { clearTimeout(timer); signal?.removeEventListener('abort', finish); resolve(); }
      signal?.addEventListener('abort', finish, { once: true });
    });
  };
  const checkAbort = () => {
    if (signal?.aborted) throw new Error('aborted');
  };
  if (signal?.aborted) return { status: 'error', reason: 'aborted', detail: 'Operation cancelled.' };
  let target = null;
  const browser = await ensureWorkBrowser(cfg, { headless: cfg.browserHeadless === true });
  if (browser.status !== 'ok') return { status: browser.status, reason: browser.reason, notes: browser.notes, browser };
  const { port } = browser;
  let conn = null;
  try {
    target = await newTarget(port, 'about:blank');
    conn = new CdpConnection(target.webSocketDebuggerUrl);
    await conn.open();
    await conn.send('Page.enable').catch(() => {});
    await conn.send('Runtime.enable').catch(() => {});
    const nav = conn.send('Page.navigate', { url }, timeoutMs).catch((e) => ({ error: String(e.message) }));
    await Promise.race([nav, pause(Math.min(timeoutMs, 12000))]);
    checkAbort();
    const deadline = Date.now() + timeoutMs;
    let ready = '';
    while (Date.now() < deadline) {
      checkAbort();
      // eslint-disable-next-line no-await-in-loop
      await pause(500);
      try {
        // eslint-disable-next-line no-await-in-loop
        ready = await evaluateValue(conn, 'document.readyState', 5000).catch(() => '');
        if (ready === 'complete') break;
      } catch { /* navigating */ }
    }
    await pause(Math.min(Math.max(settleMs, 0), timeoutMs));
    checkAbort();
    if (typeof beforeHarvestExpression === 'string' && beforeHarvestExpression.trim() !== '') {
      await evaluateValue(conn, beforeHarvestExpression, timeoutMs).catch(() => null);
    }
    // Virtualized/lazy feeds recycle earlier DOM nodes as we scroll; when
    // `harvestEachScroll` is on, merge links seen at every step (deduped by
    // href, keeping the richest context) instead of only the final viewport.
    const merged = harvestEachScroll ? new Map() : null;
    const addLinks = (arr) => {
      for (const l of arr ?? []) {
        if (!l?.href) continue;
        const prev = merged.get(l.href);
        if (!prev || String(l.context ?? '').length > String(prev.context ?? '').length) merged.set(l.href, l);
      }
    };
    for (let i = 0; i < Math.max(0, scrollSteps); i += 1) {
      await evaluateValue(conn, 'window.scrollBy(0, Math.max(window.innerHeight * 0.9, 500)); true', 5000).catch(() => false);
      // eslint-disable-next-line no-await-in-loop
      await pause(1800);
      checkAbort();
      if (merged) {
        // eslint-disable-next-line no-await-in-loop
        const snap = await evaluateValue(conn, harvestExpression, Math.min(timeoutMs, 10000)).catch(() => null);
        addLinks(snap?.links);
      }
    }
    checkAbort();
    const data = await evaluateValue(conn, harvestExpression, timeoutMs);
    if (!data || typeof data !== 'object') throw new Error('empty-page-harvest');
    if (merged) {
      addLinks(data.links);
      if (merged.size > 0) data.links = [...merged.values()];
    }
    const gate = classifyGate({ url: String(data.url || url), title: String(data.title || ''), text: String(data.text || '') });
    return { status: gate ? (gate.type === 'login' ? 'login_required' : 'blocked') : 'ok', gate, page: data, finalUrl: data.url || url, browser: { port, launched: browser.launched, proxy: browser.proxy } };
  } catch (error) {
    const aborted = signal?.aborted || /aborted/u.test(String(error?.message ?? error));
    return { status: 'error', reason: aborted ? 'aborted' : 'browse-failed', detail: aborted ? 'Operation cancelled.' : String(error?.message ?? error).slice(0, 240) };
  } finally {
    try { conn?.close(); } catch { /* ignore */ }
    if (!keepOpen) await closeTarget(port, target?.id).catch(() => {});
  }
}

export { classifyGate, HARVEST_EXPRESSION, evaluateValue, CdpConnection, newTarget, closeTarget };
