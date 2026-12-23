/**
 * Argument Ledger · optional yt-dlp media access using the dedicated work
 * browser session. Cookies are never returned, logged, or sent off-device:
 * they are read from the dedicated profile over local CDP, written to a
 * short-lived 0600 temp file for the local yt-dlp child, and deleted.
 *
 * @module @research-desk/adapters/platform-media
 */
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
import { runChild, minimalChildEnv, restrictFileToCurrentUser, cleanStaleCookieFiles } from './process-utils.js';
import { withDirectoryLock } from '../core/file-lock.js';

async function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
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
 * Create a short-lived, current-user-only Netscape cookie file for one URL's
 * platform. Shared by platform media/ASR/probe paths; callers must await
 * cleanup() in finally. Cookie values never leave this local temp file.
 */
export async function createCookieFileForUrl(url, cfg = {}, { signal } = {}) {
  const cleanup = async () => {};
  if (cfg.reuseWorkBrowserSessionForMedia === false) {
    return { file: '', cookieDir: '', cookiesAvailable: false, cookieAccessError: 'disabled', cleanup };
  }
  if (signal?.aborted) return { file: '', cookieDir: '', cookiesAvailable: false, cookieAccessError: 'aborted', cleanup };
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

export async function downloadPlatformMedia(url, { platform, cfg = {}, kind = 'video', workdir = process.cwd(), maxBytes = 500 * 1024 * 1024, signal, ffmpegPath = '' } = {}) {
  return withDirectoryLock(path.resolve(workdir), async () => downloadPlatformMediaLocked(url, { platform, cfg, kind, workdir, maxBytes, signal, ffmpegPath }), {
    lockFile: '.desk/.media.lock', waitMs: 300000, staleMs: 300000, timeoutCode: 'media-busy',
  });
}

async function downloadPlatformMediaLocked(url, { platform, cfg = {}, kind = 'video', workdir = process.cwd(), maxBytes = 500 * 1024 * 1024, signal, ffmpegPath = '' } = {}) {
  const def = platformFromUrl(url);
  if (!def || (platform && def.id !== platform) || !isHostAllowedForPlatform(def, url)) {
    return { status: STATUS.BLOCKED, platform: platform ?? 'unknown', files: [], errors: [{ status: STATUS.BLOCKED, reason: 'host-not-allowed-for-platform' }] };
  }
  if (!['video', 'audio', 'transcript'].includes(kind)) kind = 'video';
  if (signal?.aborted) return { status: STATUS.ERROR, platform: def.id, kind, files: [], errors: [{ status: STATUS.ERROR, reason: 'aborted', notes: ['Operation cancelled before download.'] }] };
  const ytdlp = process.env.RD_YTDLP || 'yt-dlp';
  const proxy = await resolveProxyUrl().catch(() => '');
  const safeWorkdir = path.resolve(workdir);
  const outDir = path.join(safeWorkdir, '.desk', 'retrieval', 'media', def.id);
  fs.mkdirSync(outDir, { recursive: true });
  let cookieFile = '';
  let cookieRead = { ok: false, reason: 'disabled' };
  const cookieSource = await createCookieFileForUrl(url, cfg, { signal });
  cookieFile = cookieSource.file;
  cookieRead = { ok: cookieSource.cookiesAvailable, reason: cookieSource.cookieAccessError };
  const hasCookies = cookieSource.cookiesAvailable && cookieFile !== '';
  const args = [
    '--ignore-config', '--no-playlist', '--no-progress', '--no-warnings', '--newline',
    '--max-filesize', String(maxBytes),
    '--write-info-json',
  ];
  if (cookieSource.cookiesAvailable && cookieFile !== '') args.push('--cookies', cookieFile);
  if (kind === 'audio') args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best');
  else if (kind === 'video') {
    args.push('-f', 'bv*[height<=720]+ba/b[height<=720]/bv*[height<=720]/b', '--merge-output-format', 'mp4');
    if (ffmpegPath) args.push('--ffmpeg-location', ffmpegPath);
  }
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
    // Proxy (including any credentials) travels only in the child env, never argv.
    const childEnv = minimalChildEnv(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy } : {});
    result = await runChild(ytdlp, args, { timeoutMs: Number(cfg.mediaTimeoutMs) > 0 ? Number(cfg.mediaTimeoutMs) : 300000, env: childEnv, signal });
  } finally {
    await cookieSource.cleanup();
  }
  if (result.code !== 0) {
    // Remove this run's internal metadata/partial leftovers; keep previously
    // completed media files and report the failure honestly.
    cleanupFreshSidecars();
    const status = result.aborted ? STATUS.ERROR : result.timedOut ? STATUS.TIMEOUT : STATUS.ERROR;
    let stderr = sanitizeYtStderr(result.stderr, cookieFile);
    if (/invalid Netscape format cookies file/iu.test(stderr)) stderr = 'yt-dlp could not parse the temporary session file.';
    const loginHint = /sign in|login|not a bot|confirm you're not a bot|sign in to confirm|captcha|challenge/iu.test(stderr);
    return {
      status: loginHint ? STATUS.LOGIN_REQUIRED : status, platform: def.id, kind, files: [],
      errors: [{ status: loginHint ? STATUS.LOGIN_REQUIRED : status, reason: result.aborted ? 'aborted' : result.timedOut ? 'ytdlp-timeout' : loginHint ? 'login-required-or-verified-required' : 'ytdlp-failed', notes: [result.aborted ? 'Operation cancelled.' : stderr || 'yt-dlp exited with a non-zero status.'] }],
      session: { cookiesAvailable: hasCookies },
    };
  }
  const entries = fs.readdirSync(outDir, { withFileTypes: true }).filter((e) => e.isFile() && !/\.(?:info\.json|part|ytdl)$/u.test(e.name));
  const fresh = entries.map((e) => path.join(outDir, e.name)).filter((f) => fs.statSync(f).mtimeMs >= startedAt - 1000);
  const totalBytes = fresh.reduce((sum, f) => sum + fs.statSync(f).size, 0);
  if (maxBytes > 0 && totalBytes > maxBytes) {
    cleanupFreshSidecars();
    for (const f of fresh) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
    return { status: STATUS.BLOCKED, platform: def.id, kind, files: [], errors: [{ status: STATUS.BLOCKED, reason: 'response-too-large', notes: [`Downloaded artifacts exceed the configured ${maxBytes}-byte budget.`] }], session: { cookiesAvailable: hasCookies } };
  }
  const infoFiles = fresh.filter((f) => f.endsWith('.info.json'));
  let info = null;
  for (const f of infoFiles) { try { info = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* ignore */ } }
  // info.json/part/ytdl are internal yt-dlp sidecars; their useful fields are
  // returned below, so remove them instead of leaving cache junk next to media.
  cleanupFreshSidecars();
  const subtitleExts = new Set(['.vtt', '.srt', '.json3', '.ass', '.lrc', '.srv3', '.srv2', '.srv1', '.ttml']);
  const files = [];
  for (const f of fresh) {
    const st = fs.statSync(f); const ext = path.extname(f).toLowerCase();
    files.push({
      path: path.relative(safeWorkdir, f).replace(/\\/gu, '/'), bytes: st.size, mime: mimeFor(ext.slice(1)),
      sha256: await sha256File(f), role: subtitleExts.has(ext) ? 'subtitle' : /^audio\//u.test(mimeFor(ext.slice(1))) ? 'audio' : /^video\//u.test(mimeFor(ext.slice(1))) ? 'video' : 'file',
    });
  }
  if (files.length === 0) {
    return { status: STATUS.EMPTY, platform: def.id, kind, files: [], info: info ? { id: info.id ?? null, title: info.title ?? null, durationSec: info.duration ?? null } : null, errors: [{ status: STATUS.EMPTY, reason: 'no-media-files-produced', notes: ['yt-dlp reported success but produced no files; it may be a transcript-only or unsupported format.'] }], session: { cookiesAvailable: hasCookies } };
  }
  return {
    status: STATUS.OK, platform: def.id, kind, files,
    info: info ? { id: info.id ?? null, title: info.title ?? null, uploader: info.uploader ?? info.channel ?? null, durationSec: info.duration ?? null, webpageUrl: info.webpage_url ?? url, extractor: info.extractor ?? null } : null,
    session: { cookiesAvailable: hasCookies, cookieAccessError: cookieRead.ok ? undefined : cookieRead.reason },
    notes: ['Media saved under .desk/retrieval/media (a deletable cache). Cookies were used only inside this local yt-dlp process and never returned or logged.'],
  };
}
