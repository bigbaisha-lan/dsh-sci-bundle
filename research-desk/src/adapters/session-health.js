/**
 * Argument Ledger · fast session health / fail-fast preflight (v3.3)
 * ============================================================================
 * The dedicated work browser can lose a site's login state between days (site
 * cookie expiry, risk control, or a different browser profile being used).
 * Discovering that *after* a long search/scroll loop is the worst possible UX.
 *
 * This module provides:
 *  - `inspectSessionCookies(cfg)` — CDP Storage.getCookies, reading **names and
 *    expiry only** (never values), cached briefly.
 *  - `inspectProfileCookieNames(cfg)` — reads cookie *names* from the dedicated
 *    Edge profile's SQLite DB on a temporary copy, so health is known even when
 *    the browser is closed.
 *  - `preflightBrowserSearch(platform, url, cfg, {signal})` — a single short
 *    page read (~2-6 s, no scroll) reused as the first harvest; on a
 *    login/captcha/geo gate it fails immediately with actionable recovery.
 *  - `platformHealthSnapshot(cfg)` — quick 9-platform readiness summary for
 *    `rd_capability`.
 *
 * @module @research-desk/adapters/session-health
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { STATUS } from '../contracts/index.js';
import { browsePage, CdpConnection, probeWorkBrowserEndpoint, workBrowserSettings } from './browser-broker.js';
import { PLATFORM_IDS } from './platform-registry.js';

/** Login-session cookie names (only names are checked; values are never read). */
export const LOGIN_MARKERS = {
  douyin: ['sessionid', 'sid_tt', 'uid_tt', 'sid_guard'],
  x: ['auth_token', 'ct0'],
  tiktok: ['sessionid', 'sessionid_ss', 'sid_tt', 'uid_tt'],
  facebook: ['c_user', 'xs'],
  bilibili: ['SESSDATA', 'DedeUserID'],
  youtube: ['SID', 'HSID'],
};
/** Platforms whose search is reliably login-walled without session cookies. */
export const STRICT_LOGIN_SEARCH = new Set(['douyin']);

const cookieCache = { at: 0, value: null, key: '' };
const diskCache = { at: 0, value: null, key: '' };
export function clearSessionCookieCache() { cookieCache.at = 0; cookieCache.value = null; diskCache.at = 0; diskCache.value = null; }

function summarizeCookies(cookies) {
  const platforms = {};
  for (const id of PLATFORM_IDS) {
    if (id === 'web') continue;
    const suffix = id === 'wechat' ? 'weixin.qq.com' : id === 'x' ? 'x.com' : `${id}.com`;
    const matching = cookies.filter((c) => String(c?.domain ?? c?.host_key ?? '').toLowerCase().includes(suffix));
    const names = matching.map((c) => String(c.name ?? ''));
    const markers = LOGIN_MARKERS[id] ?? [];
    const present = markers.filter((m) => names.includes(m));
    platforms[id] = {
      cookieCount: matching.length,
      hasLoginMarkers: present.length > 0,
      loginMarkersPresent: present,
      loginMarkersExpected: markers,
      ...(matching.length > 0 ? { note: present.length > 0 ? `login markers: ${present.join(', ')}` : `${matching.length} non-session cookies; no login marker` } : { note: 'no cookies in dedicated profile' }),
    };
  }
  return platforms;
}

/**
 * Read cookie *names* directly from the dedicated Edge profile's SQLite cookie
 * DB via a short-lived local copy. Works when the browser is closed. Cookie
 * values are never selected, logged or returned.
 */
export async function inspectProfileCookieNames(cfg = {}, { ttlMs = 15000 } = {}) {
  const { profileDir } = workBrowserSettings(cfg);
  const key = String(profileDir);
  if (diskCache.value && diskCache.key === key && Date.now() - diskCache.at < ttlMs) return diskCache.value;
  const source = path.join(profileDir, 'Default', 'Network', 'Cookies');
  const fallback = { available: false, profileDir, platforms: {}, reason: 'cookies-file-missing' };
  if (!fs.existsSync(source)) { diskCache.value = fallback; diskCache.key = key; diskCache.at = Date.now(); return fallback; }
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch {
    diskCache.value = { ...fallback, reason: 'node-sqlite-unavailable' }; diskCache.key = key; diskCache.at = Date.now();
    return diskCache.value;
  }
  const copy = path.join(profileDir, `.rd-cookie-check-${process.pid}-${crypto.randomBytes(3).toString('hex')}.db`);
  try {
    fs.copyFileSync(source, copy);
    const db = new DatabaseSync(copy, { readOnly: true });
    let rows = [];
    try { rows = db.prepare('SELECT host_key, name FROM cookies').all(); } finally { db.close(); }
    const out = { available: true, profileDir, platforms: summarizeCookies(rows), totalCookies: rows.length, source: 'profile-db-names-only' };
    diskCache.value = out; diskCache.key = key; diskCache.at = Date.now();
    return out;
  } catch (e) {
    const out = { ...fallback, reason: String(e?.message ?? e).slice(0, 120) };
    diskCache.value = out; diskCache.key = key; diskCache.at = Date.now();
    return out;
  } finally {
    try { fs.unlinkSync(copy); } catch { /* ignore */ }
  }
}

/** Read cookie *names* from the running work browser via CDP (no values). */
export async function inspectSessionCookies(cfg = {}, { ttlMs = 15000 } = {}) {
  const port = Number(cfg?.cdpPort) > 0 ? Number(cfg.cdpPort) : 9222;
  const key = String(port);
  if (cookieCache.value && cookieCache.key === key && Date.now() - cookieCache.at < ttlMs) return cookieCache.value;
  const endpoint = await probeWorkBrowserEndpoint(port);
  if (!endpoint.up || !endpoint.webSocketDebuggerUrl) {
    const out = await inspectProfileCookieNames(cfg, { ttlMs });
    cookieCache.value = out; cookieCache.key = key; cookieCache.at = Date.now();
    return out;
  }
  let conn = null;
  try {
    conn = new CdpConnection(endpoint.webSocketDebuggerUrl);
    await conn.open(5000);
    const r = await conn.send('Storage.getCookies', {}, 6000);
    const cookies = Array.isArray(r?.cookies) ? r.cookies : [];
    const out = { available: true, port, platforms: summarizeCookies(cookies), totalCookies: cookies.length, source: 'cdp-names-only' };
    cookieCache.value = out; cookieCache.key = key; cookieCache.at = Date.now();
    return out;
  } catch {
    const out = await inspectProfileCookieNames(cfg, { ttlMs });
    cookieCache.value = out; cookieCache.key = key; cookieCache.at = Date.now();
    return out;
  } finally {
    try { conn?.close(); } catch { /* ignore */ }
  }
}

/** Human-readable recovery note combining gate reason with cookie diagnostics. */
export function recoveryNote(platform, r, cookieInfo) {
  const gate = r?.gate;
  const base = gate ? [gate.note, ...(gate.action ? [`恢复动作：${gate.action}`] : [])] : [];
  const login = gate?.type === 'login' || r?.status === STATUS.LOGIN_REQUIRED;
  if (login) {
    const mark = cookieInfo?.loginMarkersPresent ?? [];
    const expected = cookieInfo?.loginMarkersExpected ?? LOGIN_MARKERS[platform] ?? [];
    base.push(
      `会话诊断：专用工作浏览器中有 ${cookieInfo?.cookieCount ?? 0} 个 ${platform} cookie，登录态标记 ${mark.length > 0 ? `已存在（${mark.join(', ')}）` : `缺失（需要 ${expected.join(' / ')} 之一）`}。这是独立于日常浏览器的专用 Edge 配置；请在此窗口手工登录一次（rd_retrieve mode=session），不要在日常浏览器登录。`,
    );
  }
  return base.filter(Boolean);
}

/**
 * Fast first-page preflight. Returns `{ status: 'ok'|'login_required'|'blocked'|...,
 * page, gate, cookieInfo, preflightMs, diagnostics }`. When `ok`, the caller can
 * reuse `page` as the first harvest of the real search (zero extra cost).
 */
export async function preflightBrowserSearch(platform, url, cfg = {}, { signal } = {}) {
  const started = Date.now();
  const cookieInfo = await inspectSessionCookies(cfg).catch(() => ({}));
  const info = cookieInfo?.platforms?.[platform] ?? null;
  // Douyin's search page consistently redirects anonymous browsers to a login
  // wall, sometimes only after hydration. Failing on the missing session cookie
  // avoids minutes of scrolling only to be told "not logged in" at the end.
  if (STRICT_LOGIN_SEARCH.has(platform) && (!info || !info.hasLoginMarkers)) {
    return {
      status: STATUS.LOGIN_REQUIRED, reason: 'missing-login-cookie',
      gate: { type: 'login', reason: 'login-required', note: `Dedicated work browser has ${info?.cookieCount ?? 0} ${platform} cookies but no login-session marker (${(info?.loginMarkersExpected ?? LOGIN_MARKERS[platform] ?? []).join('/')}).`, action: 'Log in in the dedicated work browser window, then retry.' },
      cookieInfo: info, preflightMs: Date.now() - started,
      diagnostics: { preflightMs: Date.now() - started, cookieInfo: info, decidedBy: 'cookie-names' },
    };
  }
  const r = await browsePage(cfg, {
    url, scrollSteps: 0, settleMs: 900, timeoutMs: 9000,
    beforeHarvestExpression: '', signal,
  });
  const gateStatus = r.gate?.type === 'login' ? STATUS.LOGIN_REQUIRED
    : r.gate?.type === 'rate_limited' ? STATUS.RATE_LIMITED
      : r.status === STATUS.BLOCKED ? STATUS.BLOCKED : r.status;
  return {
    ...r,
    status: gateStatus,
    cookieInfo: info,
    preflightMs: Date.now() - started,
    diagnostics: { preflightMs: Date.now() - started, cookieInfo: info, decidedBy: 'page-gate' },
  };
}

/** Quick 9-platform readiness snapshot for rd_capability (no full searches). */
export async function platformHealthSnapshot(cfg = {}) {
  const started = Date.now();
  const endpoint = await probeWorkBrowserEndpoint(Number(cfg?.cdpPort) > 0 ? Number(cfg.cdpPort) : 9222).catch(() => ({ up: false }));
  const cookies = endpoint.up
    ? await inspectSessionCookies(cfg, { ttlMs: 5000 }).catch(() => ({ available: false, platforms: {} }))
    : await inspectProfileCookieNames(cfg, { ttlMs: 5000 }).catch(() => ({ available: false, platforms: {} }));
  const platforms = {};
  for (const id of PLATFORM_IDS) {
    if (id === 'web') continue;
    const c = cookies.platforms?.[id] ?? null;
    const needsLogin = ['douyin', 'x', 'facebook'].includes(id);
    platforms[id] = {
      workBrowserReady: endpoint.up,
      sessionSource: cookies.source ?? null,
      ...(c ?? {}),
      sessionRequiredForSearch: needsLogin,
      hint: needsLogin
        ? (c?.hasLoginMarkers ? 'login markers present' : `no login markers in the dedicated profile — log in via rd_retrieve(mode=session, platform=${id}) before searching`)
        : endpoint.up ? 'public channels available' : 'work browser offline; public adapters still available',
    };
  }
  return { status: cookies.platforms ? STATUS.OK : STATUS.UNSUPPORTED, browserLive: endpoint.up, checkedAt: new Date().toISOString(), elapsedMs: Date.now() - started, platforms };
}
