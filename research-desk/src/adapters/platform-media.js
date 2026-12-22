/**
 * Argument Ledger · optional yt-dlp media access using the dedicated work
 * browser session. Cookies are never returned, logged, or sent off-device:
 * they are read from the dedicated profile over local CDP, written to a
 * short-lived 0600 temp file for the local yt-dlp child, and deleted.
 *
 * @module @research-desk/adapters/platform-media
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';
import { ytDlpSourceArgs } from './ytdlp-args.js';
import { resolveProxyUrl } from './transport.js';
import { ensureWorkBrowser, newTarget, closeTarget, CdpConnection } from './browser-broker.js';
import { platformFromUrl, isHostAllowedForPlatform } from './platform-registry.js';

function run(bin, args, { timeoutMs = 300000, env = process.env } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error?.message ?? error), timedOut: false });
      return;
    }
    const out = []; const err = [];
    let outLen = 0; let errLen = 0; let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* ignore */ } }, timeoutMs);
    child.stdout.on('data', (d) => { if (outLen < 1024 * 1024) { out.push(d); outLen += d.length; } });
    child.stderr.on('data', (d) => { if (errLen < 16384) { err.push(d); errLen += d.length; } });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: -1, stdout: Buffer.concat(out).toString('utf8'), stderr: String(error?.message ?? error), timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut }); });
  });
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function mimeFor(ext) {
  const e = String(ext).toLowerCase();
  return ({ mp4: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', m4a: 'audio/mp4', mp3: 'audio/mpeg', opus: 'audio/opus', ogg: 'audio/ogg', wav: 'audio/wav', vtt: 'text/vtt', srt: 'application/x-subrip', json3: 'application/json', jpg: 'image/jpeg', png: 'image/png' })[e] || 'application/octet-stream';
}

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
    // Netscape requires the include-subdomains flag to equal whether the
    // domain begins with a dot (python http.cookiejar asserts this).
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
export async function readDedicatedCookies(cfg = {}) {
  let target = null;
  let conn = null;
  const browser = await ensureWorkBrowser(cfg);
  if (browser.status !== 'ok') return { ok: false, reason: browser.reason ?? browser.status };
  try {
    target = await newTarget(browser.port, 'about:blank');
    conn = new CdpConnection(target.webSocketDebuggerUrl);
    await conn.open();
    const res = await conn.send('Storage.getCookies', {});
    return { ok: true, cookies: Array.isArray(res.cookies) ? res.cookies : [] };
  } catch (error) {
    return { ok: false, reason: String(error?.message ?? error).slice(0, 160) };
  } finally {
    try { conn?.close(); } catch { /* ignore */ }
    await closeTarget(browser.port, target?.id).catch(() => {});
  }
}

export async function downloadPlatformMedia(url, { platform, cfg = {}, kind = 'video', workdir = process.cwd(), maxBytes = 500 * 1024 * 1024 } = {}) {
  const def = platformFromUrl(url);
  if (!def || (platform && def.id !== platform) || !isHostAllowedForPlatform(def, url)) {
    return { status: STATUS.BLOCKED, platform: platform ?? 'unknown', files: [], errors: [{ status: STATUS.BLOCKED, reason: 'host-not-allowed-for-platform' }] };
  }
  if (!['video', 'audio', 'transcript'].includes(kind)) kind = 'video';
  const ytdlp = process.env.RD_YTDLP || 'yt-dlp';
  const proxy = await resolveProxyUrl().catch(() => '');
  const safeWorkdir = path.resolve(workdir);
  const outDir = path.join(safeWorkdir, '.desk', 'retrieval', 'media', def.id);
  fs.mkdirSync(outDir, { recursive: true });
  let cookieFile = '';
  let cookieRead = { ok: false, reason: 'disabled' };
  if (cfg.reuseWorkBrowserSessionForMedia !== false) cookieRead = await readDedicatedCookies(cfg);
  const args = [
    '--ignore-config', '--no-playlist', '--no-progress', '--no-warnings', '--newline',
    '--max-filesize', String(maxBytes),
    '--write-info-json',
  ];
  if (proxy) args.push('--proxy', proxy);
  if (cookieRead.ok && cookieRead.cookies.length > 0) {
    cookieFile = path.join(os.tmpdir(), `rd-yt-cookies-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`);
    let targetHost = '';
    try { targetHost = new URL(url).hostname.toLowerCase(); } catch { /* ignore */ }
    await fsp.writeFile(cookieFile, toNetscapeCookies(cookieRead.cookies, targetHost, COOKIE_DOMAIN_ALIASES[def.id] ?? []), { encoding: 'utf8', mode: 0o600 });
    args.push('--cookies', cookieFile);
  }
  if (kind === 'audio') args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best');
  else if (kind === 'video') args.push('-f', 'b[height<=720]/b');
  else args.push('--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', 'zh-Hans,zh-CN,zh-TW,zh,en-US,en-GB,en');
  args.push(...ytDlpSourceArgs(url));
  args.push('-o', path.join(outDir, '%(id)s.%(ext)s'), '--', url);
  if (kind === 'transcript') {
    // Avoid downloading the full media list of automatic formats: yt-dlp may produce several subtitle files; fine.
  }
  const startedAt = Date.now();
  const cleanupFreshSidecars = () => {
    try {
      for (const name of fs.readdirSync(outDir)) {
        if (!/\.(?:info\.json|part|ytdl)$/u.test(name)) continue;
        const f = path.join(outDir, name);
        if (fs.statSync(f).mtimeMs >= startedAt - 1000) fs.unlinkSync(f);
      }
    } catch { /* best effort */ }
  };
  let result;
  try {
    result = await run(ytdlp, args, { timeoutMs: Number(cfg.mediaTimeoutMs) > 0 ? Number(cfg.mediaTimeoutMs) : 300000 });
  } finally {
    if (cookieFile) { try { await fsp.unlink(cookieFile); } catch { /* ignore */ } }
  }
  if (result.code !== 0) {
    // Remove this run's internal metadata/partial leftovers; keep previously
    // completed media files and report the failure honestly.
    cleanupFreshSidecars();
    const status = result.timedOut ? STATUS.TIMEOUT : STATUS.ERROR;
    let stderr = sanitizeYtStderr(result.stderr, cookieFile);
    if (/invalid Netscape format cookies file/iu.test(stderr)) stderr = 'yt-dlp could not parse the temporary session file.';
    const loginHint = /sign in|login|not a bot|confirm you're not a bot|sign in to confirm|captcha|challenge/iu.test(stderr);
    return {
      status: loginHint ? STATUS.LOGIN_REQUIRED : status, platform: def.id, kind, files: [],
      errors: [{ status: loginHint ? STATUS.LOGIN_REQUIRED : status, reason: result.timedOut ? 'ytdlp-timeout' : loginHint ? 'login-required-or-verified-required' : 'ytdlp-failed', notes: [stderr || 'yt-dlp exited with a non-zero status.'] }],
      session: { cookiesAvailable: cookieRead.ok && cookieRead.cookies.length > 0 },
    };
  }
  const entries = fs.readdirSync(outDir, { withFileTypes: true }).filter((e) => e.isFile());
  const fresh = entries.map((e) => path.join(outDir, e.name)).filter((f) => fs.statSync(f).mtimeMs >= startedAt - 1000);
  const infoFiles = fresh.filter((f) => f.endsWith('.info.json'));
  let info = null;
  for (const f of infoFiles) { try { info = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* ignore */ } }
  // info.json/part/ytdl are internal yt-dlp sidecars; their useful fields are
  // returned below, so remove them instead of leaving cache junk next to media.
  cleanupFreshSidecars();
  const subtitleExts = new Set(['.vtt', '.srt', '.json3', '.ass', '.lrc', '.srv3', '.srv2', '.srv1', '.ttml']);
  const files = fresh.filter((f) => !f.endsWith('.info.json') && !f.endsWith('.part') && !/\.ytdl$/u.test(f)).map((f) => {
    const st = fs.statSync(f); const ext = path.extname(f).toLowerCase();
    return {
      path: path.relative(safeWorkdir, f).replace(/\\/gu, '/'), bytes: st.size, mime: mimeFor(ext.slice(1)),
      sha256: sha256File(f), role: subtitleExts.has(ext) ? 'subtitle' : /^audio\//u.test(mimeFor(ext.slice(1))) ? 'audio' : /^video\//u.test(mimeFor(ext.slice(1))) ? 'video' : 'file',
    };
  });
  if (files.length === 0) {
    return { status: STATUS.EMPTY, platform: def.id, kind, files: [], info: info ? { id: info.id ?? null, title: info.title ?? null, durationSec: info.duration ?? null } : null, errors: [{ status: STATUS.EMPTY, reason: 'no-media-files-produced', notes: ['yt-dlp reported success but produced no files; it may be a transcript-only or unsupported format.'] }], session: { cookiesAvailable: cookieRead.ok && cookieRead.cookies.length > 0 } };
  }
  return {
    status: STATUS.OK, platform: def.id, kind, files,
    info: info ? { id: info.id ?? null, title: info.title ?? null, uploader: info.uploader ?? info.channel ?? null, durationSec: info.duration ?? null, webpageUrl: info.webpage_url ?? url, extractor: info.extractor ?? null } : null,
    session: { cookiesAvailable: cookieRead.ok && cookieRead.cookies.length > 0, cookieAccessError: cookieRead.ok ? undefined : cookieRead.reason },
    notes: ['Media saved under .desk/retrieval/media (a deletable cache). Cookies were used only inside this local yt-dlp process and never returned or logged.'],
  };
}
