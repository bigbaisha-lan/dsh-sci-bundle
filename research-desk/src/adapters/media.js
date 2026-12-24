/**
 * Argument Ledger · media helpers (subtitle coverage, frame gate, video cards)
 * ============================================================================
 * Pure functions are separated from process calls so they can be unit-tested
 * offline. Process calls are optional capabilities: missing ffmpeg/yt-dlp
 * produce honest `unsupported` statuses rather than a broken tool.
 *
 * @module @research-desk/adapters/media
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';
import { resolveProxyUrl } from './transport.js';
import { runChild, minimalChildEnv } from './process-utils.js';
import { runYtdlpChannel } from './ytdlp-channel.js';

export const TRANSCRIPT_SEGMENT_LIMIT = 200;
export const TRANSCRIPT_WORD_LIMIT = 2000;
export const MACHINE_TRANSCRIPT_SOURCES = Object.freeze(['host-asr', 'faster-whisper-local']);

/** Whether a transcript source came from a local/machine ASR backend. */
export function isMachineTranscriptSource(source) {
  return MACHINE_TRANSCRIPT_SOURCES.includes(source);
}

/** Deterministic, viewable JPEG destination for an extracted frame. */
export function frameArtifactPath(workdir, url, t) {
  const key = createHash('sha1').update(String(url ?? '')).digest('hex').slice(0, 16);
  const seconds = Number.isFinite(Number(t)) && Number(t) >= 0 ? Number(t).toFixed(3) : '0.000';
  return path.resolve(String(workdir ?? process.cwd()), '.desk', 'rd-video', 'frames', key, `frame-${seconds}.jpg`);
}

/** Normalize yt-dlp/caller chapter objects without inventing timestamps. */
export function normalizeChapters(chapters) {
  if (!Array.isArray(chapters)) return [];
  const out = [];
  for (const item of chapters) {
    if (item === null || typeof item !== 'object') continue;
    const start = Number(item.tStart ?? item.start ?? item.start_time);
    if (!Number.isFinite(start) || start < 0) continue;
    const end = Number(item.tEnd ?? item.end ?? item.end_time);
    const title = String(item.title ?? item.text ?? '').trim() || `Chapter ${out.length + 1}`;
    out.push({
      title,
      tStart: start,
      ...(Number.isFinite(end) && end >= start ? { tEnd: end } : {}),
    });
  }
  return out;
}

function normalizePrerequisites(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => x.trim());
}

/** Derive truthful word-level completeness from actual engine words. */
export function deriveWordTimestamps(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return 'none';
  const withWords = segments.filter((s) => Array.isArray(s.words) && s.words.length > 0).length;
  if (withWords === 0) return 'none';
  return withWords === segments.length ? 'complete' : 'partial';
}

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
 * Build the transcript view shared by probe and pack. Only actual engine words
 * earn word-level markers; truncation downgrades the returned view to partial
 * so callers cannot mistake a capped prefix for a complete word transcript.
 */
export function buildTranscriptView({
  segments = [], durationSec, transcriptSource, asr = null, engineWordTimestamps, asrPartial, dedupe = null,
} = {}) {
  const rawSegments = (Array.isArray(segments) ? segments : [])
    .filter((s) => s !== null && typeof s === 'object' && typeof s.text === 'string' && s.text.trim() !== '');
  const coverage = computeCoverage(rawSegments, durationSec);
  const source = transcriptSource ?? (rawSegments.length > 0 ? 'platform-or-ytdlp' : 'none');
  const machine = isMachineTranscriptSource(source);
  const rawWordStatus = machine ? (engineWordTimestamps ?? deriveWordTimestamps(rawSegments)) : 'none';
  const wordsTotal = machine
    ? rawSegments.reduce((sum, s) => sum + (Array.isArray(s.words) ? s.words.length : 0), 0)
    : 0;
  const segmentsTruncated = rawSegments.length > TRANSCRIPT_SEGMENT_LIMIT;

  let wordsReturned = 0;
  let wordsTruncated = false;
  const displaySegments = rawSegments.slice(0, TRANSCRIPT_SEGMENT_LIMIT).map((segment) => {
    const copy = { ...segment };
    if (Array.isArray(segment.words) && segment.words.length > 0) {
      const remaining = TRANSCRIPT_WORD_LIMIT - wordsReturned;
      if (remaining <= 0) {
        wordsTruncated = true;
        delete copy.words;
      } else if (segment.words.length > remaining) {
        copy.words = segment.words.slice(0, remaining).map((w) => ({ ...w }));
        wordsReturned += remaining;
        wordsTruncated = true;
      } else {
        copy.words = segment.words.map((w) => ({ ...w }));
        wordsReturned += segment.words.length;
      }
    }
    return copy;
  });
  if (wordsReturned < wordsTotal) wordsTruncated = true;
  const truncated = segmentsTruncated || wordsTruncated;

  let wordTimestamps = 'none';
  if (machine) {
    if (rawWordStatus === 'complete') wordTimestamps = truncated ? 'partial' : 'complete';
    else if (rawWordStatus === 'partial') wordTimestamps = 'partial';
  }
  let timestampPrecision = 'cue';
  if (machine) {
    if (source === 'host-asr') timestampPrecision = 'chunk-boundary-segment';
    else timestampPrecision = wordTimestamps === 'complete' ? 'word' : 'segment';
  }
  const backendPartial = asrPartial === true || asr?.status === STATUS.PARTIAL || (Array.isArray(asr?.failures) && asr.failures.length > 0);
  const machinePartial = source === 'host-asr' ? (backendPartial || coverage.partial) : backendPartial;
  const lowConfidenceCount = rawSegments.filter((s) => s.confidence === 'low').length;
  const dedupeInfo = dedupe && typeof dedupe === 'object' ? dedupe : (asr?.dedupe && typeof asr.dedupe === 'object' ? asr.dedupe : null);

  return {
    available: rawSegments.length > 0,
    source,
    machine,
    ...(machine && asr?.backend ? { backend: asr.backend } : {}),
    timestampPrecision,
    ...(machine ? { wordTimestamps } : {}),
    coverage: coverage.coverage,
    captionPartial: !machine && coverage.partial,
    asrPartial: machine && machinePartial,
    ...(asr?.language ? { language: asr.language } : {}),
    ...(Number.isFinite(Number(asr?.languageProbability)) ? { languageProbability: Number(asr.languageProbability) } : {}),
    segmentsTotal: rawSegments.length,
    segmentsReturned: displaySegments.length,
    wordsTotal,
    wordsReturned,
    wordsTruncated,
    truncated,
    ...(machine ? { lowConfidenceSegments: lowConfidenceCount } : {}),
    ...(dedupeInfo && machine ? { dedupe: dedupeInfo } : {}),
    segments: displaySegments,
  };
}

function proofByOf(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'human' || normalized === 'vlm') return normalized;
  return 'model';
}

/**
 * Build an argument card from subtitle/ASR segments + enough info to cite.
 * No transcript -> no claim, supports or steps. A frame only enters supports
 * with a `proves` statement; `proves` defaults to `model` provenance and never
 * impersonates a human review. Frames keep their saved, viewable `framePath`.
 */
export function buildArgumentCards(input = {}) {
  const {
    url, title, platform, durationSec, segments = [], frameCandidates = [], provesBy = [],
    chapters = [], prerequisites = [], asr = null,
  } = input;
  const transcriptSource = input.transcriptSource ?? (segments.length > 0 ? 'platform-or-ytdlp' : 'none');
  const transcript = buildTranscriptView({
    segments,
    durationSec,
    transcriptSource,
    asr,
    engineWordTimestamps: input.engineWordTimestamps,
    asrPartial: input.asrPartial,
    dedupe: input.dedupe,
  });
  const hasTranscript = transcript.available;
  const frames = [];
  for (const cand of frameCandidates) {
    // Candidates may arrive already gated (accepted/skipReason) or with raw
    // std/centerStd stats; both shapes are accepted.
    const gate = typeof cand.accepted === 'boolean'
      ? { accepted: cand.accepted, skipReason: cand.accepted ? null : (cand.skipReason ?? 'rejected') }
      : frameGate(cand);
    const framePath = typeof cand.framePath === 'string' && cand.framePath.trim() !== '' ? cand.framePath : null;
    if (!gate.accepted) {
      frames.push({ t: cand.t, skipped: true, skipReason: gate.skipReason, ...(framePath ? { framePath } : {}) });
      continue;
    }
    const proof = provesBy.find((p) => p && Math.abs(Number(p.t) - Number(cand.t)) <= 1 && typeof p.proves === 'string' && p.proves.trim() !== '');
    frames.push({
      t: cand.t,
      skipped: false,
      ...(framePath ? { framePath } : {}),
      ...(typeof cand.ocrText === 'string' && cand.ocrText.trim() !== '' ? {
        ocrText: cand.ocrText,
        ...(Number.isFinite(cand.ocrAvgConfidence) ? { ocrAvgConfidence: cand.ocrAvgConfidence } : {}),
      } : {}),
      ...(typeof cand.vlmDescription === 'string' && cand.vlmDescription.trim() !== '' ? {
        vlmDescription: cand.vlmDescription,
        ...(cand.vlmEngine ? { vlmEngine: cand.vlmEngine } : {}),
        ...(cand.vlmSourceKind ? { vlmSourceKind: cand.vlmSourceKind } : {}),
      } : {}),
      ...(proof ? { proves: proof.proves.trim(), provesBy: proofByOf(proof.by) } : {}),
    });
  }
  const usableFrames = hasTranscript
    ? frames.filter((f) => !f.skipped && typeof f.proves === 'string')
    : [];
  const claimText = typeof input.claim === 'string' ? input.claim.trim() : '';
  const claim = hasTranscript && claimText !== '' ? { text: claimText, evidenceKind: 'video-demonstration' } : null;
  const supports = usableFrames.map((f) => ({
    tStart: f.t,
    tEnd: f.t,
    frameRef: `${url}@${f.t}`,
    ...(f.framePath ? { framePath: f.framePath } : {}),
    proves: f.proves,
    provesBy: f.provesBy,
  }));
  const steps = supports.map((s, index) => ({
    order: index + 1,
    tStart: s.tStart,
    tEnd: s.tEnd,
    text: s.proves,
    frameRef: s.frameRef,
    ...(s.framePath ? { framePath: s.framePath } : {}),
    provesBy: s.provesBy,
  }));

  const flags = [];
  if (hasTranscript && transcript.machine) {
    flags.push('asr-machine-transcript');
    flags.push(transcript.timestampPrecision === 'word' ? 'asr-word-timestamps' : 'asr-segment-timestamps');
    if (transcript.wordTimestamps === 'partial') flags.push('asr-word-timestamps-partial');
    if (transcript.asrPartial) flags.push('asr-partial');
    if (transcript.lowConfidenceSegments > 0) flags.push('asr-low-confidence');
    if (transcript.dedupe && (transcript.dedupe.segmentsRemoved > 0 || transcript.dedupe.segmentsPatternTrimmed > 0)) flags.push('asr-deduplicated');
    if (transcript.truncated) flags.push('asr-transcript-truncated');
  } else if (hasTranscript && transcript.captionPartial) {
    flags.push('caption-partial');
  }
  if (!hasTranscript) {
    flags.push('no-transcript');
    if (claimText !== '') flags.push('claim-suppressed-no-transcript');
  }
  if (usableFrames.length === 0) flags.push('no-provenance-frames');
  if (usableFrames.some((f) => f.provesBy === 'model')) flags.push('proves-model-asserted');

  return {
    platform,
    url,
    title,
    durationSec,
    chapters: normalizeChapters(chapters),
    transcript,
    claim,
    supports,
    steps,
    prerequisites: normalizePrerequisites(prerequisites),
    frames,
    counts: {
      segments: transcript.segmentsTotal,
      words: transcript.wordsTotal,
      wordsReturned: transcript.wordsReturned,
      framesCandidate: frameCandidates.length,
      framesSkipped: frames.filter((f) => f.skipped).length,
      framesWithOcr: frames.filter((f) => !f.skipped && typeof f.ocrText === 'string').length,
      framesWithProves: usableFrames.length,
      steps: steps.length,
    },
    flags,
    credibilityFlags: [...flags],
    note: '不造总分；没有转录时不产生 claim/supports/steps；没有 proves 的帧只作为 raw frame，不进 supports；provesBy 缺省为 model，不冒充人工。',
  };
}

/* ==========================================================================
 * Process helpers (optional capabilities)
 * ========================================================================== */

function run(bin, args, { timeoutMs = 20000, env, signal, maxBytes = 8 * 1024 * 1024, maxStderr = 8192 } = {}) {
  return runChild(bin, args, {
    timeoutMs, env: env ?? minimalChildEnv(), signal, maxStdout: maxBytes, maxStderr,
  });
}

function isLoopbackUrl(url) {
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h.endsWith('.localhost');
  } catch { return false; }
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
export async function ytdlpResolveStream(url, { ytdlpPath, timeoutMs = 40000, signal, cfg } = {}) {
  if (!ytdlpPath) return { status: STATUS.UNSUPPORTED, missing: ['yt-dlp'] };
  if (signal?.aborted) return { status: STATUS.ERROR, reason: 'aborted', detail: 'Operation cancelled.' };
  const channel = await runYtdlpChannel({
    ytdlpPath, url, cfg, kind: 'stream', signal, timeoutMs,
    makeArgs: ({ cookieArgs, formatArgs, proxyArgs, sourceArgs }) => [
      '--ignore-config', ...cookieArgs, ...proxyArgs, ...formatArgs, ...sourceArgs,
      '--no-playlist', '--no-warnings', '-g', '--', url,
    ],
  });
  if (channel.ok) {
    const streamUrl = channel.result.stdout.split(/\r?\n/u).map((x) => x.trim()).find((x) => /^https?:\/\//iu.test(x)) ?? '';
    if (streamUrl !== '') return { status: STATUS.OK, url: streamUrl, cookieState: channel.cookieState };
    return { status: STATUS.ERROR, reason: 'stream-resolve-failed', detail: 'yt-dlp -g returned no HTTP(S) stream URL' };
  }
  const c = channel.classification;
  return { status: c.status, reason: c.reason, detail: [c.action, String(channel.result?.stderr ?? '').slice(0, 200)].filter(Boolean).join(' | ') };
}

/** Optional yt-dlp metadata+auto subtitles probe. Returns envelope-like result. */
export async function ytdlpProbe(url, { ytdlpPath, timeoutMs = 40000, signal, cfg } = {}) {
  if (!ytdlpPath) return { status: STATUS.UNSUPPORTED, missing: ['yt-dlp'], note: 'yt-dlp not found' };
  if (signal?.aborted) return { status: STATUS.ERROR, reason: 'aborted', detail: 'Operation cancelled.' };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-yt-'));
  try {
    // First pass: metadata JSON only (fast).
    const deadline = Date.now() + timeoutMs;
    const common = ({ cookieArgs, proxyArgs, sourceArgs }) => [
      '--ignore-config', ...cookieArgs, ...proxyArgs, ...sourceArgs, '--no-warnings',
    ];
    const metaChannel = await runYtdlpChannel({
      ytdlpPath, url, cfg, kind: 'transcript', signal, timeoutMs,
      makeArgs: (ctx) => [...common(ctx), '--dump-single-json', '--skip-download', '--', url],
    });
    if (!metaChannel.ok) {
      const c = metaChannel.classification;
      return { status: c.status, reason: c.reason, detail: (metaChannel.result?.stderr || metaChannel.result?.stdout || c.action || '').slice(0, 300) };
    }
    const metaRes = metaChannel.result;
    let data;
    try { data = JSON.parse(metaRes.stdout); } catch { return { status: STATUS.ERROR, reason: 'invalid-json' }; }
    const subs = { ...(data.subtitles ?? {}), ...(data.automatic_captions ?? {}) };
    // Second pass: download one subtitle track if any (vtt preferred).
    let segments = [];
    let usedLang = null;
    if (Object.keys(subs).length > 0) {
      const remaining = Math.max(500, deadline - Date.now());
      const subChannel = await runYtdlpChannel({
        ytdlpPath, url, cfg, kind: 'transcript', signal, timeoutMs: remaining,
        makeArgs: (ctx) => [...common(ctx), '--skip-download', '--write-subs', '--write-auto-subs', '--sub-format', 'vtt', '--sub-langs', Object.keys(subs).slice(0, 3).join(','), '-o', path.join(tmpDir, '%(id)s.%(ext)s'), '--', url],
      });
      if (subChannel.ok) {
        const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.vtt'));
        for (const f of files) {
          const parsed = parseSubtitles(fs.readFileSync(path.join(tmpDir, f), 'utf8'));
          if (parsed.length > segments.length) { segments = parsed; usedLang = f; }
        }
      }
    }
    return {
      status: STATUS.OK,
      cookieState: metaChannel.cookieState,
      title: data.title ?? '',
      uploader: data.uploader ?? data.channel ?? '',
      durationSec: data.duration ?? undefined,
      publishedAt: data.upload_date ? `${data.upload_date.slice(0, 4)}-${data.upload_date.slice(4, 6)}-${data.upload_date.slice(6, 8)}` : undefined,
      thumbnails: Array.isArray(data.thumbnails) ? data.thumbnails.length : 0,
      subtitleLanguages: Object.keys(subs),
      segments,
      subtitleLanguage: usedLang,
      chapters: normalizeChapters(data.chapters ?? []),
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

function runFrameProcess(ffmpegPath, args, { timeoutMs = 15000, env, signal } = {}) {
  return runChild(ffmpegPath, args, {
    timeoutMs, env: env ?? minimalChildEnv(), signal, rawStdout: true,
    maxStdout: 160 * 90 * 4, maxStderr: 4000,
  });
}

/**
 * Extract one frame's grayscale stats. When `framePath` is provided, also save
 * a viewable JPEG there; stats-only callers keep the old return shape.
 */
export async function frameStatsAt(ffmpegPath, source, t, { timeoutMs = 15000, framePath = null, referer = '', signal } = {}) {
  if (!ffmpegPath) return { ok: false, status: STATUS.UNSUPPORTED, missing: ['ffmpeg'] };
  if (signal?.aborted) return { ok: false, status: STATUS.ERROR, reason: 'aborted', detail: 'Operation cancelled.' };
  const width = 160;
  const height = 90;
  const proxy = /^https?:/iu.test(String(source)) && !isLoopbackUrl(String(source)) ? await resolveProxyUrl().catch(() => '') : '';
  const ffEnv = minimalChildEnv(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy, https_proxy: proxy, http_proxy: proxy, all_proxy: proxy } : {});
  const headerArgs = /^https?:/iu.test(String(source))
    ? ['-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', ...(referer ? ['-referer', referer] : [])]
    : [];
  const statsRun = await runFrameProcess(ffmpegPath, [
    '-v', 'error', ...headerArgs, '-ss', String(t), '-i', source, '-frames:v', '1',
    '-vf', `scale=${width}:${height},format=gray`, '-f', 'rawvideo', 'pipe:1',
  ], { timeoutMs, env: ffEnv, signal });
  if (statsRun.aborted) return { ok: false, status: STATUS.ERROR, reason: 'aborted', detail: 'Operation cancelled.' };
  if (statsRun.code !== 0 || statsRun.stdout.length < width * height) {
    return {
      ok: false,
      status: STATUS.ERROR,
      detail: statsRun.stderr.slice(0, 200) || `ffmpeg exit ${statsRun.code}`,
    };
  }
  const stats = computeGrayStats(statsRun.stdout.subarray(0, width * height), width, height);
  if (framePath === null) return { ok: true, t, ...stats };

  try {
    fs.mkdirSync(path.dirname(framePath), { recursive: true });
    try { fs.rmSync(framePath, { force: true }); } catch { /* overwrite below */ }
  } catch (error) {
    return { ok: false, status: STATUS.ERROR, detail: `frame-dir-failed: ${String(error?.message ?? error).slice(0, 160)}` };
  }
  const saveRun = await runFrameProcess(ffmpegPath, [
    '-hide_banner', '-loglevel', 'error', ...headerArgs, '-y', '-ss', String(t), '-i', source,
    '-frames:v', '1', '-vf', 'scale=960:-2', '-q:v', '2', framePath,
  ], { timeoutMs, env: ffEnv, signal });
  let saved = false;
  try { saved = saveRun.code === 0 && fs.existsSync(framePath) && fs.statSync(framePath).size > 0; } catch { saved = false; }
  if (!saved) {
    return {
      ok: false,
      status: STATUS.ERROR,
      detail: saveRun.stderr.slice(0, 200) || `frame-save-failed: ffmpeg exit ${saveRun.code}`,
    };
  }
  return { ok: true, t, ...stats, framePath };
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

/** Evenly spaced grid times (uniform coverage fallback between scene cuts). */
export function uniformTimes(durationSec, count = 6) {
  const d = Number(durationSec);
  if (!Number.isFinite(d) || d <= 2 || count <= 0) return [];
  const out = [];
  const usable = d - 2.5;
  for (let k = 0; k < count; k += 1) {
    const t = 2 + (count === 1 ? usable / 2 : (usable * k) / (count - 1));
    out.push(Number(Math.min(d - 0.5, Math.max(2, t)).toFixed(1)));
  }
  return out;
}

/**
 * Merge chapter/turn candidates, scene cuts and the uniform grid into one
 * deterministic, gap-separated set. Scene cuts and chapter boundaries keep
 * priority over the uniform grid; no frame timestamp is ever invented beyond
 * the real duration.
 */
export function mergeCandidateTimes({ semantic = [], scene = [], durationSec = 0, minGapSec = 6, maxCandidates = 10 }) {
  const d = Number(durationSec);
  const limit = Number.isFinite(d) && d > 0 ? d + 0.5 : Infinity;
  const out = [];
  const ok = (t) => Number.isFinite(t) && t >= 2 && t <= limit && !out.some((x) => Math.abs(x - t) < minGapSec);
  for (const t of [...scene, ...semantic, ...uniformTimes(d, 6)]) {
    const n = Number(t);
    if (ok(n)) out.push(Number(n.toFixed(1)));
    if (out.length >= maxCandidates) break;
  }
  return out.sort((a, b) => a - b);
}

/**
 * Detect real scene cuts with ffmpeg's scene score + showinfo timestamps.
 * Bounded by maxScanSec (default 600 s) so long recordings stay cheap; a
 * missing/broken ffmpeg returns an honest empty list, never a guess.
 */
export async function detectSceneCuts(ffmpegPath, source, { threshold = 0.3, maxScanSec = 600, timeoutMs = 45000, signal } = {}) {
  if (!ffmpegPath || !source) return { ok: false, times: [], reason: 'ffmpeg-or-source-missing' };
  const isHttp = /^https?:/iu.test(String(source));
  const proxy = isHttp && !isLoopbackUrl(String(source)) ? await resolveProxyUrl().catch(() => '') : '';
  const env = minimalChildEnv(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy } : {});
  const args = ['-hide_banner', '-nostats', '-v', 'info'];
  if (isHttp) args.push('-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36');
  if (Number.isFinite(Number(maxScanSec)) && Number(maxScanSec) > 0) args.push('-t', String(Number(maxScanSec)));
  args.push('-i', source, '-an', '-vf', `select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-');
  const r = await runChild(ffmpegPath, args, { timeoutMs, env, signal, maxStdout: 2048, maxStderr: 1024 * 1024 });
  if (r.aborted) return { ok: false, times: [], reason: 'aborted' };
  const times = [];
  const re = /pts_time:\s*([0-9]+(?:\.[0-9]+)?)/gu;
  let m;
  while ((m = re.exec(String(r.stderr ?? ''))) !== null) {
    const t = Number(m[1]);
    if (Number.isFinite(t) && t >= 2) times.push(Number(t.toFixed(1)));
  }
  // Some ffmpeg builds report no pts_time in stderr; derive nothing in that case.
  return { ok: r.code === 0 || times.length > 0, times: [...new Set(times)].sort((a, b) => a - b), ...(r.code !== 0 && times.length === 0 ? { reason: 'scene-detect-failed' } : {}) };
}
