/**
 * Argument Ledger · media helpers (subtitle coverage, frame gate, video cards)
 * ============================================================================
 * Pure functions are separated from process calls so they can be unit-tested
 * offline. Process calls are optional capabilities: missing ffmpeg/yt-dlp
 * produce honest `unsupported` statuses rather than a broken tool.
 *
 * @module @research-desk/adapters/media
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';

/* ==========================================================================
 * Pure functions
 * ========================================================================== */

/** Coverage = max(tEnd)/duration. Below 0.6 is a partial caption set. */
export function computeCoverage(segments, durationSec) {
  if (!Array.isArray(segments) || segments.length === 0) return { coverage: 0, partial: true, maxEnd: 0 };
  let maxEnd = 0;
  for (const s of segments) {
    const end = Number(s.tEnd ?? s.tStart ?? 0);
    if (Number.isFinite(end) && end > maxEnd) maxEnd = end;
  }
  const d = Number(durationSec);
  if (!Number.isFinite(d) || d <= 0) return { coverage: null, partial: true, maxEnd, reason: 'unknown-duration' };
  const coverage = Math.min(1, maxEnd / d);
  return { coverage: Number(coverage.toFixed(3)), partial: coverage < 0.6, maxEnd };
}

/** Parse a WebVTT/SRT subtitle text into timestamp segments. */
export function parseSubtitles(text) {
  if (typeof text !== 'string' || text.trim() === '') return [];
  const lines = text.replace(/\r\n?/gu, '\n').split('\n');
  const segments = [];
  const timeRe = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{3})/u;
  let current = null;
  let buf = [];
  const flush = () => {
    if (current !== null) {
      const t = buf.join(' ').replace(/<[^>]+>/gu, '').replace(/\s+/gu, ' ').trim();
      if (t !== '') segments.push({ ...current, text: t });
    }
    current = null;
    buf = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    const m = timeRe.exec(line);
    if (m !== null) {
      flush();
      const toSec = (h, mnt, s, ms) => (Number(h || 0) * 3600) + (Number(mnt) * 60) + Number(s) + Number(ms) / 1000;
      current = { tStart: toSec(m[1], m[2], m[3], m[4]), tEnd: toSec(m[5], m[6], m[7], m[8]) };
    } else if (line === '') {
      flush();
    } else if (current !== null && !/^WEBVTT|^NOTE/iu.test(line)) {
      buf.push(line);
    }
  }
  flush();
  return segments;
}

/**
 * Frame quality gate over grayscale frame stats: full-frame std and centre
 * region std. Rejects near-uniform frames (black/white slides) that the old
 * engine passed. Returns accepted/rejected with reasons.
 */
export function frameGate(candidate, options = {}) {
  const fullThreshold = options.fullStdMin ?? 8;
  const centerThreshold = options.centerStdMin ?? 4;
  const minTimeSec = options.minTimeSec ?? 2;
  const reasons = [];
  if (!(Number(candidate.std) >= fullThreshold)) reasons.push('flat-full-frame');
  if (!(Number(candidate.centerStd) >= centerThreshold)) reasons.push('flat-center');
  if (Number.isFinite(candidate.t) && candidate.t < minTimeSec) reasons.push('intro-too-early');
  const accepted = reasons.length === 0;
  return { accepted, skipReason: accepted ? null : reasons.join(',') };
}

/**
 * Build an argument card from subtitle segments + enough info to cite.
 * A card without a human or VLM `proves` is kept as a raw frame, never as
 * support. Returns counts and the card list (no invented timestamps).
 */
export function buildArgumentCards(input) {
  const { url, title, platform, durationSec, segments = [], frameCandidates = [], provesBy = [] } = input;
  const coverage = computeCoverage(segments, durationSec);
  const transcriptSource = input.transcriptSource ?? (segments.length > 0 ? 'platform-or-ytdlp' : 'none');
  const isAsr = transcriptSource === 'host-asr';
  const frames = [];
  for (const cand of frameCandidates) {
    // Candidates may arrive already gated (accepted/skipReason) or with raw
    // std/centerStd stats; both shapes are accepted.
    const gate = typeof cand.accepted === 'boolean'
      ? { accepted: cand.accepted, skipReason: cand.accepted ? null : (cand.skipReason ?? 'rejected') }
      : frameGate(cand);
    if (!gate.accepted) {
      frames.push({ t: cand.t, skipped: true, skipReason: gate.skipReason });
      continue;
    }
    const proof = provesBy.find((p) => Math.abs(Number(p.t) - Number(cand.t)) <= 1 && typeof p.proves === 'string' && p.proves.trim() !== '');
    frames.push({ t: cand.t, skipped: false, ...(proof ? { proves: proof.proves.trim(), provesBy: proof.by ?? 'human' } : {}) });
  }
  const usableFrames = frames.filter((f) => !f.skipped && typeof f.proves === 'string');
  const claimText = input.claim ?? '';
  const supports = usableFrames.map((f) => ({ tStart: f.t, tEnd: f.t, frameRef: `${url}@${f.t}`, proves: f.proves }));
  return {
    platform,
    url,
    title,
    durationSec,
    transcript: {
      available: segments.length > 0,
      source: transcriptSource,
      machine: isAsr,
      timestampPrecision: isAsr ? 'chunk-boundary-segment' : 'cue',
      coverage: coverage.coverage,
      captionPartial: !isAsr && coverage.partial,
      asrPartial: isAsr && coverage.partial,
      segments: segments.slice(0, 200),
    },
    claim: claimText ? { text: claimText, evidenceKind: 'video-demonstration' } : null,
    supports,
    frames,
    counts: {
      segments: segments.length,
      framesCandidate: frameCandidates.length,
      framesSkipped: frames.filter((f) => f.skipped).length,
      framesWithProves: usableFrames.length,
    },
    flags: [
      ...(coverage.partial && segments.length > 0 ? [isAsr ? 'asr-partial' : 'caption-partial'] : []),
      ...(isAsr ? ['asr-machine-transcript', 'asr-segment-timestamps'] : []),
      ...(segments.length === 0 ? ['no-transcript'] : []),
      ...(usableFrames.length === 0 ? ['no-provenance-frames'] : []),
    ],
    note: '不造总分；没有 proves 的帧只作为 raw frame，不进 supports。',
  };
}

/* ==========================================================================
 * Process helpers (optional capabilities)
 * ========================================================================== */

function run(bin, args, { timeoutMs = 20000, env, maxBytes = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: env ?? process.env, windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error?.message ?? error) });
      return;
    }
    let outLen = 0;
    let errLen = 0;
    const out = [];
    const err = [];
    const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, timeoutMs);
    child.stdout.on('data', (d) => {
      if (outLen < maxBytes) { out.push(d); outLen += d.length; }
    });
    child.stderr.on('data', (d) => {
      // Keep only the head of stderr: truncating the tail is the old bug that
      // dropped scene timestamps; callers read our whole-file JSON instead.
      if (errLen < 8192) { err.push(d); errLen += d.length; }
    });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: -1, stdout: '', stderr: String(error?.message ?? error) }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
  });
}

function which(bin) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    run(cmd, [bin], { timeoutMs: 4000 }).then((r) => resolve(r.code === 0 ? r.stdout.split(/\r?\n/u)[0].trim() : null));
  });
}

export async function findBinaries() {
  const ytdlp = await which('yt-dlp');
  let ffmpeg = await which('ffmpeg');
  if (ffmpeg === null) {
    // Fall back to imageio-ffmpeg's bundled binary when Python has it. This is
    // the same binary the capability probe reports as "ok".
    for (const py of ['python', 'python3', 'py']) {
      const r = await run(py, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], { timeoutMs: 8000 });
      if (r.code === 0) {
        const candidate = r.stdout.trim().split(/\r?\n/u).pop() ?? '';
        if (candidate !== '' && fs.existsSync(candidate)) { ffmpeg = candidate; break; }
      }
    }
  }
  return { ytdlp, ffmpeg };
}

/** Resolve a direct media URL for a page URL (yt-dlp -g) before probing frames. */
export async function ytdlpResolveStream(url, { ytdlpPath, timeoutMs = 40000 } = {}) {
  if (!ytdlpPath) return { status: STATUS.UNSUPPORTED, missing: ['yt-dlp'] };
  // Pick a low-resolution video-bearing format first; on this YouTube
  // deployment only explicit video-only formats resolve without a JS runtime,
  // so fall back through a short list and accept the first direct URL.
  const selectors = ['160', '133', '18', 'worst[height<=240][vcodec!=none]', 'best[height<=240]', 'best'];
  let lastDetail = '';
  for (const selector of selectors) {
    const r = await run(ytdlpPath, ['--no-playlist', '--no-warnings', '-f', selector, '-g', url], { timeoutMs });
    if (r.code === 0) {
      const streamUrl = r.stdout.split(/\r?\n/u).map((x) => x.trim()).find((x) => /^https?:\/\//iu.test(x)) ?? '';
      if (streamUrl !== '') return { status: STATUS.OK, url: streamUrl };
    }
    lastDetail = r.stderr.slice(0, 200);
  }
  const blocked = /sign in|login|cookies|bot|challenge/i.test(lastDetail);
  return { status: blocked ? STATUS.BLOCKED : STATUS.ERROR, reason: blocked ? 'bot-or-login' : 'stream-resolve-failed', detail: lastDetail };
  if (r.code !== 0) {
    const blocked = /sign in|login|cookies|bot|challenge/i.test(r.stderr);
    return { status: blocked ? STATUS.BLOCKED : STATUS.ERROR, reason: blocked ? 'bot-or-login' : 'stream-resolve-failed', detail: r.stderr.slice(0, 300) };
  }
  const streamUrl = r.stdout.split(/\r?\n/u).map((x) => x.trim()).find((x) => /^https?:\/\//iu.test(x)) ?? '';
  if (streamUrl === '') return { status: STATUS.ERROR, reason: 'no-stream-url' };
  return { status: STATUS.OK, url: streamUrl };
}

/** Optional yt-dlp metadata+auto subtitles probe. Returns envelope-like result. */
export async function ytdlpProbe(url, { ytdlpPath, timeoutMs = 40000, cookiesFile } = {}) {
  if (!ytdlpPath) return { status: STATUS.UNSUPPORTED, missing: ['yt-dlp'], note: 'yt-dlp not found' };
  const args = ['--dump-single-json', '--skip-download', '--no-warnings', '--write-auto-subs', '--write-subs', '--sub-format', 'vtt', '--sub-langs', 'zh.*,en.*', '-o', '%(id)s.%(ext)s', url];
  // Path: use a temp dir; remove after reading.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-yt-'));
  const argsWithOut = args.map((a) => (a === '%(id)s.%(ext)s' ? path.join(tmpDir, '%(id)s.%(ext)s') : a));
  if (cookiesFile) argsWithOut.push('--cookies', cookiesFile);
  try {
    // First pass: metadata JSON only (fast).
    const metaRes = await run(ytdlpPath, ['--dump-single-json', '--skip-download', '--no-warnings', url], { timeoutMs });
    if (metaRes.code !== 0) {
      const blocked = /sign in|login|cookies|bot/i.test(metaRes.stderr + metaRes.stdout);
      return { status: blocked ? STATUS.BLOCKED : STATUS.ERROR, reason: blocked ? 'bot-or-login' : 'ytdlp-meta-failed', detail: (metaRes.stderr || metaRes.stdout).slice(0, 300) };
    }
    let data;
    try { data = JSON.parse(metaRes.stdout); } catch { return { status: STATUS.ERROR, reason: 'invalid-json' }; }
    const subs = { ...(data.subtitles ?? {}), ...(data.automatic_captions ?? {}) };
    // Second pass: download one subtitle track if any (vtt preferred).
    let segments = [];
    let usedLang = null;
    if (Object.keys(subs).length > 0) {
      const subRes = await run(ytdlpPath, ['--skip-download', '--no-warnings', '--write-subs', '--write-auto-subs', '--sub-format', 'vtt', '--sub-langs', Object.keys(subs).slice(0, 3).join(','), '-o', path.join(tmpDir, '%(id)s.%(ext)s'), url], { timeoutMs });
      if (subRes.code === 0) {
        const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.vtt'));
        for (const f of files) {
          const parsed = parseSubtitles(fs.readFileSync(path.join(tmpDir, f), 'utf8'));
          if (parsed.length > segments.length) { segments = parsed; usedLang = f; }
        }
      }
    }
    return {
      status: STATUS.OK,
      title: data.title ?? '',
      uploader: data.uploader ?? data.channel ?? '',
      durationSec: data.duration ?? undefined,
      publishedAt: data.upload_date ? `${data.upload_date.slice(0, 4)}-${data.upload_date.slice(4, 6)}-${data.upload_date.slice(6, 8)}` : undefined,
      thumbnails: Array.isArray(data.thumbnails) ? data.thumbnails.length : 0,
      subtitleLanguages: Object.keys(subs),
      segments,
      subtitleLanguage: usedLang,
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/**
 * Extract one grayscale frame at time t (seconds) from a local file or URL
 * using ffmpeg rawvideo output. Computes full std and centre-region std in JS.
 * Returns { ok, t, std, centerStd } or { ok:false, status }.
 */
export function computeGrayStats(buffer, width = 160, height = 90) {
  if (!buffer || buffer.length < width * height) return null;
  const total = width * height;
  let sum = 0;
  for (let i = 0; i < total; i += 1) sum += buffer[i];
  const mean = sum / total;
  let sq = 0;
  for (let i = 0; i < total; i += 1) { const d = buffer[i] - mean; sq += d * d; }
  const std = Math.sqrt(sq / total);
  const x0 = Math.floor(width * 0.25);
  const x1 = Math.ceil(width * 0.75);
  const y0 = Math.floor(height * 0.25);
  const y1 = Math.ceil(height * 0.75);
  let csum = 0;
  let ccount = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) { csum += buffer[y * width + x]; ccount += 1; }
  const cmean = csum / ccount;
  let csq = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) { const d = buffer[y * width + x] - cmean; csq += d * d; }
  return { std: Number(std.toFixed(2)), centerStd: Number(Math.sqrt(csq / ccount).toFixed(2)) };
}

export async function frameStatsAt(ffmpegPath, source, t, { timeoutMs = 15000 } = {}) {
  if (!ffmpegPath) return { ok: false, status: STATUS.UNSUPPORTED, missing: ['ffmpeg'] };
  return new Promise((resolve) => {
    const width = 160;
    const height = 90;
    let child;
    try {
      child = spawn(ffmpegPath, ['-v', 'error', '-ss', String(t), '-i', source, '-frames:v', '1', '-vf', `scale=${width}:${height},format=gray`, '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (error) {
      resolve({ ok: false, status: STATUS.ERROR, detail: String(error?.message ?? error) });
      return;
    }
    const chunks = [];
    let len = 0;
    let err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, timeoutMs);
    child.stdout.on('data', (d) => { if (len < width * height) { chunks.push(d); len += d.length; } });
    child.stderr.on('data', (d) => { if (err.length < 2000) err += d.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, status: STATUS.ERROR, detail: String(e?.message ?? e) }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || len < width * height) {
        resolve({ ok: false, status: STATUS.ERROR, detail: err.slice(0, 200) || `ffmpeg exit ${code}` });
        return;
      }
      const stats = computeGrayStats(Buffer.concat(chunks).subarray(0, width * height), width, height);
      resolve({ ok: true, t, ...stats });
    });
  });
}

/** Candidate times: around chapter/turn boundaries with a minimum gap. */
export function candidateTimes({ chapters = [], segments = [], durationSec = 0, minGapSec = 8, maxCandidates = 12 }) {
  const times = [];
  const push = (t) => {
    const n = Number(t);
    if (!Number.isFinite(n) || n < 2) return;
    if (durationSec > 0 && n > durationSec) return;
    if (times.some((x) => Math.abs(x - n) < minGapSec)) return;
    times.push(Number(n.toFixed(1)));
  };
  for (const c of chapters) push(c.tStart ?? c.start ?? 0);
  // Semantic turn cues in subtitle text (Chinese/English).
  const cue = /然而|但是|因此|所以|结果|总结|相反|第一步|第二步|however|therefore|in summary|the result|in contrast|firstly|secondly/iu;
  for (let i = 0; i < segments.length; i += 1) {
    if (cue.test(segments[i].text ?? '')) push(segments[i].tStart);
  }
  if (times.length === 0 && durationSec > 0) {
    for (let k = 1; k <= Math.min(maxCandidates, 6); k += 1) push((durationSec * k) / (Math.min(maxCandidates, 6) + 1));
  }
  return times.slice(0, maxCandidates);
}
