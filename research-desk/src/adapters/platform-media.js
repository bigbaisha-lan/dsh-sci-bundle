/**
 * Argument Ledger · optional yt-dlp media access using the dedicated work
 * browser session. Channel policy (anonymous-first cookies, platform-shaped
 * format selectors, failure classification and circuit breaker) lives in
 * `ytdlp-channel.js` so every yt-dlp caller obeys the same rules.
 *
 * @module @research-desk/adapters/platform-media
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';
import { platformFromUrl, isHostAllowedForPlatform } from './platform-registry.js';
import { withDirectoryLock } from '../core/file-lock.js';
import {
  runYtdlpChannel, sanitizeYtStderr,
  toNetscapeCookies, COOKIE_DOMAIN_ALIASES, readDedicatedCookies, createCookieFileForUrl,
} from './ytdlp-channel.js';

export {
  toNetscapeCookies, COOKIE_DOMAIN_ALIASES, sanitizeYtStderr,
  readDedicatedCookies, createCookieFileForUrl,
};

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

export async function downloadPlatformMedia(url, { platform, cfg = {}, kind = 'video', workdir = process.cwd(), maxBytes = 500 * 1024 * 1024, signal, ffmpegPath = '', deps = {} } = {}) {
  return withDirectoryLock(path.resolve(workdir), async () => downloadPlatformMediaLocked(url, { platform, cfg, kind, workdir, maxBytes, signal, ffmpegPath, deps }), {
    lockFile: '.desk/.media.lock', waitMs: 300000, staleMs: 300000, timeoutCode: 'media-busy',
  });
}

async function downloadPlatformMediaLocked(url, { platform, cfg = {}, kind = 'video', workdir = process.cwd(), maxBytes = 500 * 1024 * 1024, signal, ffmpegPath = '', deps = {} } = {}) {
  const def = platformFromUrl(url);
  if (!def || (platform && def.id !== platform) || !isHostAllowedForPlatform(def, url)) {
    return { status: STATUS.BLOCKED, platform: platform ?? 'unknown', files: [], errors: [{ status: STATUS.BLOCKED, reason: 'host-not-allowed-for-platform' }] };
  }
  if (!['video', 'audio', 'transcript'].includes(kind)) kind = 'video';
  if (signal?.aborted) return { status: STATUS.ERROR, platform: def.id, kind, files: [], errors: [{ status: STATUS.ERROR, reason: 'aborted', notes: ['Operation cancelled before download.'] }] };
  const ytdlp = process.env.RD_YTDLP || 'yt-dlp';
  const safeWorkdir = path.resolve(workdir);
  const outDir = path.join(safeWorkdir, '.desk', 'retrieval', 'media', def.id);
  fs.mkdirSync(outDir, { recursive: true });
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

  const channel = await runYtdlpChannel({
    ytdlpPath: ytdlp, url, cfg, kind, signal, ffmpegPath,
    timeoutMs: Number(cfg.mediaTimeoutMs) > 0 ? Number(cfg.mediaTimeoutMs) : 300000,
    makeArgs: ({ cookieArgs, formatArgs, proxyArgs, sourceArgs }) => [
      '--ignore-config', '--no-playlist', '--no-progress', '--no-warnings', '--newline',
      '--max-filesize', String(maxBytes), '--write-info-json',
      ...cookieArgs, ...proxyArgs, ...formatArgs,
      ...(kind === 'video' && ffmpegPath ? ['--ffmpeg-location', ffmpegPath] : []),
      ...sourceArgs, '-o', path.join(outDir, '%(id)s.%(ext)s'), '--', url,
    ],
  }, deps);

  if (!channel.ok) {
    cleanupFreshSidecars();
    const classification = channel.classification;
    const status = classification.status === STATUS.BLOCKED || classification.status === STATUS.LOGIN_REQUIRED || classification.status === STATUS.RATE_LIMITED
      ? classification.status
      : STATUS.ERROR;
    const stderr = sanitizeYtStderr(channel.result?.stderr ?? '', '');
    return {
      status, platform: def.id, kind, files: [], info: {},
      errors: [{
        status,
        reason: classification.reason,
        notes: [classification.action, ...(stderr ? [stderr] : [])],
      }],
      session: {
        cookiesAvailable: channel.attempts.some((a) => a.cookiesAvailable),
        channelsTried: channel.attempts.map((a) => `${a.cookieState}:${a.reason ?? 'ok'}`),
      },
    };
  }
  const result = channel.result;
  // Parse yt-dlp's sidecar metadata BEFORE cleanup: the output schema requires
  // `info` to be an object, never null. A missing/invalid info.json yields {}.
  const infoFiles = fs.readdirSync(outDir)
    .filter((name) => name.endsWith('.info.json'))
    .map((name) => path.join(outDir, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  let info = {};
  const prioritizedInfo = [
    ...infoFiles.filter((f) => fs.statSync(f).mtimeMs >= startedAt - 1000),
    ...infoFiles.slice(0, 5),
  ];
  for (const f of prioritizedInfo) {
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (parsed && typeof parsed === 'object') info = parsed;
      if (info.id) break;
    } catch { /* keep {} */ }
  }
  const entries = fs.readdirSync(outDir, { withFileTypes: true }).filter((e) => e.isFile() && !/\.(?:info\.json|part|ytdl)$/u.test(e.name));
  const fresh = entries.map((e) => path.join(outDir, e.name)).filter((f) => fs.statSync(f).mtimeMs >= startedAt - 1000);
  // yt-dlp skips re-downloading files that already exist in the cache. Treat
  // matching cached artifacts for the same video id as a valid cache hit
  // instead of falsely reporting `empty / no-media-files-produced`.
  const subtitleExts = new Set(['.vtt', '.srt', '.json3', '.ass', '.lrc', '.srv3', '.srv2', '.srv1', '.ttml']);
  const audioExts = new Set(['.m4a', '.mp3', '.opus', '.ogg', '.wav']);
  const videoExts = new Set(['.mp4', '.webm', '.mkv']);
  const wantedExts = kind === 'transcript' ? subtitleExts : kind === 'audio' ? audioExts : videoExts;
  let expectedId = '';
  try {
    const u = new URL(url);
    expectedId = String(u.searchParams.get('v') || u.pathname.split('/').filter(Boolean).pop() || '')
      .replace(/\.(?:mp4|m4a|mp3|webm|html?)$/iu, '');
  } catch { /* ignore */ }
  const idPrefix = info.id || expectedId;
  const cached = fresh.length === 0 && idPrefix
    ? entries.map((e) => path.join(outDir, e.name))
      .filter((f) => path.basename(f).startsWith(`${idPrefix}.`) && wantedExts.has(path.extname(f).toLowerCase()))
    : [];
  const selected = fresh.length > 0 ? fresh : cached;
  const cacheHit = fresh.length === 0 && cached.length > 0;
  if (!info.id && cached.length > 0) info.id = path.basename(cached[0]).replace(/\..*$/u, '');
  const totalBytes = selected.reduce((sum, f) => sum + fs.statSync(f).size, 0);
  if (maxBytes > 0 && totalBytes > maxBytes) {
    cleanupFreshSidecars();
    for (const f of selected) { try { fs.unlinkSync(f); } catch { /* ignore */ } }
    return { status: STATUS.BLOCKED, platform: def.id, kind, files: [], info: {}, errors: [{ status: STATUS.BLOCKED, reason: 'response-too-large', notes: [`Downloaded artifacts exceed the configured ${maxBytes}-byte budget.`] }], session: { cookiesAvailable: channel.cookiesAvailable } };
  }
  cleanupFreshSidecars();
  const files = [];
  for (const f of selected) {
    const st = fs.statSync(f); const ext = path.extname(f).toLowerCase();
    files.push({
      path: path.relative(safeWorkdir, f).replace(/\\/gu, '/'), bytes: st.size, mime: mimeFor(ext.slice(1)),
      sha256: await sha256File(f), role: subtitleExts.has(ext) ? 'subtitle' : /^audio\//u.test(mimeFor(ext.slice(1))) ? 'audio' : /^video\//u.test(mimeFor(ext.slice(1))) ? 'video' : 'file',
    });
  }
  if (files.length === 0) {
    return { status: STATUS.EMPTY, platform: def.id, kind, files: [], info: { id: info.id ?? null, title: info.title ?? null, durationSec: info.duration ?? null }, errors: [{ status: STATUS.EMPTY, reason: 'no-media-files-produced', notes: ['yt-dlp reported success but produced no files; it may be a transcript-only or unsupported format.'] }], session: { cookiesAvailable: channel.cookiesAvailable } };
  }
  return {
    status: STATUS.OK, platform: def.id, kind, files,
    info: { id: info.id ?? null, title: info.title ?? null, uploader: info.uploader ?? info.channel ?? null, durationSec: info.duration ?? null, webpageUrl: info.webpage_url ?? url, extractor: info.extractor ?? null },
    session: { cookiesAvailable: channel.cookiesAvailable, cookieState: channel.cookieState, channelsTried: channel.attempts.map((a) => `${a.cookieState}:${a.reason ?? 'ok'}`) },
    notes: [cacheHit ? 'Media reused from .desk/retrieval/media cache (yt-dlp skipped an existing identical file).' : 'Media saved under .desk/retrieval/media (a deletable cache).', 'Cookies were used only inside this local yt-dlp process and never returned or logged.'],
  };
}
