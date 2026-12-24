/**
 * Argument Ledger · unified yt-dlp channel policy (v3.3)
 * ============================================================================
 * One place for the rules learned from live 9-platform probes:
 *  - anonymous-first cookie policy (blindly reusing work-browser cookies breaks
 *    YouTube format extraction), with a single bounded session fallback;
 *  - platform-shaped DASH format selectors (YouTube numeric IDs such as 160/18
 *    do not exist on Bilibili, whose formats are numeric DASH ids);
 *  - failure classification (captcha / login / cookie-stale / geo / rate_limit /
 *    no-formats / transient) with a circuit breaker: risk gates never retry;
 *  - cookie freshness refresh for session-first platforms (Douyin requires
 *    fresh ttwid/msToken/__ac_nonce issued by a real page visit).
 *
 * Cookies are read only from the dedicated work browser over local CDP, written
 * to a short-lived 0600 temp file for the local yt-dlp child, and deleted in
 * finally. Cookie values are never returned or logged.
 *
 * @module @research-desk/adapters/ytdlp-channel
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';
import { resolveProxyUrl } from './transport.js';
import { platformFromUrl, isHostAllowedForPlatform } from './platform-registry.js';
import { ensureWorkBrowser, newTarget, closeTarget, CdpConnection, browsePage } from './browser-broker.js';
import { runChild, minimalChildEnv, restrictFileToCurrentUser, cleanStaleCookieFiles } from './process-utils.js';
import { ytDlpSourceArgs } from './ytdlp-args.js';

/* --------------------------- format selectors --------------------------- */

export const YTDLP_FORMATS = Object.freeze({
  video: 'bv*[height<=720]+ba/b[height<=720]/bv*[height<=720]/b',
  audio: 'bestaudio/bestaudio[ext=m4a]/best[acodec!=none]/best',
  stream: 'bv*[height<=480]+ba/b[height<=480]/bv*[height<=480]/best[height<=480]/best',
  transcript: null,
});

export function formatArgsFor(kind) {
  if (kind === 'audio') return ['-f', YTDLP_FORMATS.audio];
  if (kind === 'stream') return ['-f', YTDLP_FORMATS.stream];
  if (kind === 'video') return ['-f', YTDLP_FORMATS.video, '--merge-output-format', 'mp4'];
  if (kind === 'transcript') return ['--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', 'zh-Hans,zh-CN,zh-TW,zh,en-US,en-GB,en,all,-live_chat'];
  return ['-f', YTDLP_FORMATS.video];
}

/* --------------------------- cookie helpers ----------------------------- */

/** Serialize browser cookies for the Netscape cookie file used by yt-dlp. */
export function toNetscapeCookies(cookies, targetHost = '', extraDomains = []) {
  const lines = ['# Netscape HTTP Cookie File', '# Temporary file for local yt-dlp session reuse; deleted immediately after use.'];
  const host = String(targetHost || '').toLowerCase();
  const allow = new Set(extraDomains.map((d) => String(d).toLowerCase().replace(/^\./u, '')));
  if (host) allow.add(host.replace(/^\./u, ''));
  for (const c of Array.isArray(cookies) ? cookies : []) {
    const domain = String(c.domain ?? '').toLowerCase();
    if (!domain) continue;
    const bare = domain.replace(/^\./u, '');
    if (allow.size > 0) {
      const related = allow.has(bare) || [...allow].some((d) => bare.endsWith(`.${d}`) || d.endsWith(`.${bare}`));
      if (!related) continue;
    }
    const includeSub = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = Number.isFinite(Number(c.expires)) && Number(c.expires) > 0 ? Math.floor(Number(c.expires)) : 0;
    const value = String(c.value ?? '').replace(/[\t\r\n]/gu, '');
    lines.push([domain, includeSub, String(c.path ?? '/'), secure, String(expiry), String(c.name ?? ''), value].join('\t'));
  }
  return `${lines.join('\n')}\n`;
}

export const COOKIE_DOMAIN_ALIASES = {
  youtube: ['youtube.com', 'google.com'],
  x: ['x.com', 'twitter.com'],
  tiktok: ['tiktok.com'],
  douyin: ['douyin.com', 'iesdouyin.com'],
  facebook: ['facebook.com'],
  bilibili: ['bilibili.com'],
  vimeo: ['vimeo.com'],
  wechat: ['weixin.qq.com', 'mp.weixin.qq.com'],
};

export function sanitizeYtStderr(stderr, cookieFile) {
  let s = String(stderr ?? '');
  if (cookieFile) s = s.split(cookieFile).join('[cookie-file]');
  const kept = s.split(/\r?\n/u).filter((line) => line.trim() !== ''
    && !/UserWarning|cookiejar|Traceback|_warn_unhandled|AssertionError|assert domain_specified|^\s*File "|^\s*\^+$/u.test(line));
  return kept.join('\n').slice(-400);
}

/** Read cookies from the dedicated work browser over local CDP (not printed). */
export async function readDedicatedCookies(cfg = {}, { signal } = {}) {
  let target = null;
  let conn = null;
  if (signal?.aborted) return { ok: false, reason: 'aborted' };
  const browser = await ensureWorkBrowser(cfg, { headless: cfg.browserHeadless === true });
  if (browser.status !== 'ok') return { ok: false, reason: browser.reason ?? browser.status };
  try {
    target = await newTarget(browser.port, 'about:blank');
    conn = new CdpConnection(target.webSocketDebuggerUrl);
    await conn.open();
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    const res = await conn.send('Storage.getCookies', {});
    return { ok: true, cookies: Array.isArray(res.cookies) ? res.cookies : [] };
  } catch (error) {
    return { ok: false, reason: String(error?.message ?? error).slice(0, 160) };
  } finally {
    try { conn?.close(); } catch { /* ignore */ }
    await closeTarget(browser.port, target?.id).catch(() => {});
  }
}

/**
 * Visit the platform home in the dedicated work browser so fresh anti-bot
 * tokens (ttwid / msToken / __ac_nonce) are issued before cookie export.
 * Read-only navigation; never solves a captcha or impersonates a user.
 */
export async function refreshPlatformCookies(url, cfg = {}, { signal } = {}) {
  const def = platformFromUrl(url);
  if (!def || !def.home || cfg.mediaSessionRefresh === false) return { ok: false, reason: 'refresh-disabled' };
  try {
    const r = await browsePage(cfg, { url: def.home, scrollSteps: 0, settleMs: 1200, timeoutMs: 12000, signal });
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    return { ok: r.status === 'ok' || r.status === 'blocked' || r.status === 'login_required', status: r.status, gate: r.gate?.type ?? null };
  } catch (error) {
    return { ok: false, reason: String(error?.message ?? error).slice(0, 160) };
  }
}

/** Create a short-lived, current-user-only Netscape cookie file for one URL. */
export async function createCookieFileForUrl(url, cfg = {}, { signal, refresh = false } = {}) {
  const cleanup = async () => {};
  if (cfg.reuseWorkBrowserSessionForMedia === false) {
    return { file: '', cookieDir: '', cookiesAvailable: false, cookieAccessError: 'disabled', cleanup };
  }
  if (signal?.aborted) return { file: '', cookieDir: '', cookiesAvailable: false, cookieAccessError: 'aborted', cleanup };
  if (refresh) await refreshPlatformCookies(url, cfg, { signal });
  let cookieRead;
  try { cookieRead = await readDedicatedCookies(cfg, { signal }); } catch (error) {
    cookieRead = { ok: false, reason: String(error?.message ?? error).slice(0, 160) };
  }
  if (!cookieRead.ok || !Array.isArray(cookieRead.cookies) || cookieRead.cookies.length === 0) {
    return { file: '', cookieDir: '', cookiesAvailable: false, cookieAccessError: cookieRead.reason ?? 'no-cookies', cleanup };
  }
  let cookieFile = '';
  let cookieDir = '';
  try {
    await cleanStaleCookieFiles(os.tmpdir());
    cookieDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-yt-cookies-'));
    cookieFile = path.join(cookieDir, `cookies-${process.pid}-${crypto.randomBytes(4).toString('hex')}.txt`);
    let targetHost = '';
    try { targetHost = new URL(url).hostname.toLowerCase(); } catch { /* ignore */ }
    const def = platformFromUrl(url);
    await fsp.writeFile(cookieFile, toNetscapeCookies(cookieRead.cookies, targetHost, COOKIE_DOMAIN_ALIASES[def?.id] ?? []), { encoding: 'utf8', mode: 0o600 });
    await restrictFileToCurrentUser(cookieFile);
    await restrictFileToCurrentUser(cookieDir);
  } catch (error) {
    if (cookieFile) { try { await fsp.unlink(cookieFile); } catch { /* ignore */ } }
    if (cookieDir) { try { await fsp.rmdir(cookieDir); } catch { /* ignore */ } }
    return { file: '', cookieDir: '', cookiesAvailable: false, cookieAccessError: String(error?.message ?? error).slice(0, 160), cleanup };
  }
  return {
    file: cookieFile, cookieDir, cookiesAvailable: true, cleanup: async () => {
      try { await fsp.unlink(cookieFile); } catch { /* ignore */ }
      try { await fsp.rmdir(cookieDir); } catch { /* ignore */ }
    },
  };
}

/* --------------------------- failure policy ----------------------------- */

/**
 * Classify a yt-dlp failure into an actionable, non-evasive reason code.
 * Risk gates are terminal: never auto-retry or rotate clients/credentials.
 */
export function classifyYtdlpFailure(stderr = '', { platform = '', cookieState = 'anonymous' } = {}) {
  const text = String(stderr ?? '');
  if (/captcha|human-verification|verify you are (?:a )?human|not a bot|sign in to confirm|confirm you.?re not a bot/iu.test(text)) {
    return { status: STATUS.BLOCKED, reason: 'human-verification', terminal: true, action: 'Open the platform in the dedicated work browser and complete verification by hand; do not retry automatically.' };
  }
  if (/(?:not available in your (?:country|region)|geo(?:graph)?(?:graphic)?[- ]?block|due to (?:copyright|regional) restrictions?)/iu.test(text)) {
    return { status: STATUS.BLOCKED, reason: 'geo_blocked', terminal: true, action: 'Region/licensing restriction. Use an authorized network or an official API; do not bypass.' };
  }
  if (/fresh cookies|sign in|login required|sessionid|sessdata|members[- ]?only|premium member|private video/iu.test(text)) {
    return { status: STATUS.LOGIN_REQUIRED, reason: /fresh cookies/iu.test(text) ? 'cookie-stale' : 'login-required', terminal: /fresh cookies/iu.test(text) && cookieState !== 'anonymous', action: 'Log in or open the platform in the dedicated work browser to refresh the session, then retry.' };
  }
  if (/429|too many requests|rate[- ]?limit/iu.test(text)) {
    return { status: STATUS.RATE_LIMITED, reason: 'rate_limited', terminal: true, action: 'Wait for the platform rate-limit window; do not rotate requests.' };
  }
  if (/no video formats found|requested format is not available/iu.test(text)) {
    // With cookies this is frequently a cookie/PO-token conflict rather than a
    // real absence of formats; allow exactly one anonymous fallback.
    const cookieInduced = cookieState !== 'anonymous';
    return {
      status: STATUS.ERROR,
      reason: cookieInduced ? 'no-formats-with-session' : 'no-formats',
      terminal: !cookieInduced,
      action: cookieInduced ? 'Try the anonymous channel once; reusing login cookies can break public format extraction.' : 'No playable format for this URL/kind; try another media kind or open the page manually.',
    };
  }
  if (/timed? out|temporary failure|connection reset|network is unreachable|unable to download webpage/iu.test(text)) {
    return { status: STATUS.ERROR, reason: 'transient', terminal: false, action: 'Transient network error; one bounded retry is allowed.' };
  }
  return { status: STATUS.ERROR, reason: 'ytdlp-failed', terminal: true, action: 'yt-dlp failed; check version and the detailed stderr.' };
}

/** Platforms where anonymous media extraction is the stable primary channel. */
export const ANONYMOUS_FIRST = Object.freeze(new Set(['youtube', 'bilibili', 'vimeo']));
/** Platforms where a fresh logged-in session is usually required. */
export const SESSION_FIRST = Object.freeze(new Set(['douyin', 'tiktok', 'x', 'facebook']));

export function cookieStatesFor(platform) {
  if (SESSION_FIRST.has(platform)) return ['session-fresh', 'anonymous'];
  if (ANONYMOUS_FIRST.has(platform)) return ['anonymous', 'session'];
  return ['anonymous', 'session'];
}

/**
 * Run yt-dlp across at most two compliant cookie states with a strict circuit
 * breaker. `makeArgs` receives { cookieArgs, formatArgs, proxyArgs, ffmpegPath }
 * and returns the full argv (without the binary).
 */
export async function runYtdlpChannel({
  ytdlpPath, url, cfg = {}, kind = 'video', signal,
  timeoutMs = 300000, makeArgs, ffmpegPath = '',
}, deps = {}) {
  const run = deps.runChild ?? runChild;
  if (!ytdlpPath) return { ok: false, classification: { status: STATUS.UNSUPPORTED, reason: 'yt-dlp-unavailable', terminal: true }, attempts: [] };
  const def = platformFromUrl(url);
  if (!def || !isHostAllowedForPlatform(def, url)) {
    return { ok: false, classification: { status: STATUS.BLOCKED, reason: 'host-not-allowed-for-platform', terminal: true }, attempts: [] };
  }
  const loopback = /^(?:localhost|127\.0\.0\.1|::1|\[::1\])$/iu.test(new URL(url).hostname) || new URL(url).hostname.endsWith('.localhost');
  const proxy = loopback ? '' : await resolveProxyUrl().catch(() => '');
  const env = minimalChildEnv(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy } : {});
  const proxyArgs = loopback ? ['--proxy', ''] : [];
  const states = loopback ? ['anonymous'] : cookieStatesFor(def.id);
  const attempts = [];
  let lastClassification = { status: STATUS.ERROR, reason: 'ytdlp-failed', terminal: true, action: 'No channel succeeded.' };
  for (const cookieState of states) {
    if (signal?.aborted) return { ok: false, classification: { status: STATUS.ERROR, reason: 'aborted', terminal: true }, attempts };
    const useCookies = cookieState !== 'anonymous';
    const cookieSource = useCookies
      ? await createCookieFileForUrl(url, cfg, { signal, refresh: cookieState === 'session-fresh' })
      : { file: '', cookiesAvailable: false, cleanup: async () => {} };
    const cookieArgs = cookieSource.file ? ['--cookies', cookieSource.file] : [];
    const args = makeArgs({
      cookieArgs, formatArgs: formatArgsFor(kind), proxyArgs, ffmpegPath,
      sourceArgs: ytDlpSourceArgs(url),
    });
    let result;
    try {
      result = await run(ytdlpPath, args, { timeoutMs, env, signal });
    } finally {
      await cookieSource.cleanup();
    }
    const attempt = { cookieState, cookiesAvailable: cookieSource.cookiesAvailable, code: result.code, aborted: result.aborted, timedOut: result.timedOut };
    if (result.aborted || signal?.aborted) {
      attempts.push(attempt);
      return { ok: false, classification: { status: STATUS.ERROR, reason: 'aborted', terminal: true, action: 'Operation cancelled.' }, attempts };
    }
    if (result.code === 0) {
      attempts.push({ ...attempt, ok: true });
      return { ok: true, result, attempts, cookieState, cookiesAvailable: cookieSource.cookiesAvailable };
    }
    const classification = classifyYtdlpFailure(`${result.stderr ?? ''}\n${result.stdout ?? ''}`, { platform: def.id, cookieState });
    if (result.timedOut) classification.reason = 'ytdlp-timeout';
    attempts.push({ ...attempt, reason: classification.reason, status: classification.status });
    lastClassification = classification;
    // Circuit breaker: one bounded fallback for cookie-induced format failure
    // or transient errors; never retry captcha / geo / rate-limit gates.
    if (classification.terminal) break;
  }
  return { ok: false, classification: lastClassification, attempts };
}
