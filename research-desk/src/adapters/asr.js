/**
 * Optional ASR facade for rd_video.
 *
 * Two explicit local backends live behind this facade:
 * - `host`: the host speechToText registry (existing 45 s fallback);
 * - `faster-whisper` (alias `local`): the optional Python worker in
 *   `asr-faster-whisper.js` / `asr_worker.py`.
 *
 * Neither backend is selected implicitly and neither downloads a model.
 * The host backend contract is:
 *
 * Contract (DSH speechToText registry):
 *   snapshot().providers[] -> { id, location, preparation: { phase } }
 *   resolve({ audio: Uint8Array, providerId, language? }) -> SpeechSpec
 *   transcribe(spec, AbortSignal) -> { text, audioSeconds, inferenceSeconds }
 *
 * The host transcript has NO timestamps. We split the real audio into 45 s WAV
 * chunks and use each chunk's actual audio duration to attach a segment-level
 * boundary. This is never presented as word-level timing, and no audio is sent
 * to a cloud provider: only a ready `host-local` provider is eligible.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';
import { runChild, minimalChildEnv } from './process-utils.js';

export const HOST_ASR_CHUNK_SECONDS = 45;
const TARGET_SAMPLE_RATE = 16000;
const WAV_HEADER_BYTES = 44;
const WAV_BYTES_PER_SEC = TARGET_SAMPLE_RATE * 2; // mono PCM16

function round3(n) {
  return Math.round(Number(n) * 1000) / 1000;
}

function run(bin, args, { timeoutMs = 180000, signal } = {}) {
  return runChild(bin, args, { timeoutMs, signal, env: minimalChildEnv(), maxStdout: 2 * 1024 * 1024, maxStderr: 8192 });
}

/** Read only local host providers; cloud providers are deliberately excluded. */
export function inspectHostSpeech(speech) {
  const available = Boolean(speech && typeof speech.resolve === 'function' && typeof speech.transcribe === 'function');
  let providers = [];
  try {
    if (available && typeof speech.snapshot === 'function') {
      const snap = speech.snapshot();
      if (Array.isArray(snap?.providers)) providers = snap.providers;
    }
    if (providers.length === 0 && available && typeof speech.listProviders === 'function') {
      const list = speech.listProviders();
      if (Array.isArray(list)) providers = list;
    }
  } catch { providers = []; }
  const local = providers.filter((p) => p && typeof p === 'object'
    && (p.location === 'host-local' || p.id === 'sensevoice-local'));
  const chosen = local.find((p) => p.id === 'sensevoice-local') ?? local[0] ?? null;
  const phase = chosen ? (chosen.preparation?.phase ?? chosen.phase ?? null) : null;
  return {
    available,
    providerId: chosen?.id ?? null,
    providerName: chosen?.name ?? chosen?.id ?? null,
    phase,
    ready: Boolean(chosen && phase === 'ready'),
    localProviderCount: local.length,
  };
}

/**
 * Transcribe already-split WAV chunks sequentially and build segment-boundary
 * timeline entries. Exported for tests and for future non-host backends.
 *
 * @param {object} speech - host speechToText registry
 * @param {Array<{audio: Uint8Array, durationSec?: number}>} chunks
 * @param {{ providerId: string, language?: string, timeoutMs?: number }} options
 */
export async function transcribeChunks(speech, chunks, { providerId, language, timeoutMs = 120000, signal } = {}) {
  const segments = [];
  const failures = [];
  let cursor = 0;
  if (signal?.aborted) return { segments, failures, chunksTotal: chunks.length, chunksTranscribed: 0, aborted: true };
  for (let i = 0; i < chunks.length; i += 1) {
    if (signal?.aborted) return { segments, failures, chunksTotal: chunks.length, chunksTranscribed: segments.length, aborted: true };
    const chunk = chunks[i];
    const estimated = chunk && Number.isFinite(Number(chunk.durationSec)) && Number(chunk.durationSec) > 0
      ? Number(chunk.durationSec)
      : (chunk?.audio?.byteLength > WAV_HEADER_BYTES ? (chunk.audio.byteLength - WAV_HEADER_BYTES) / WAV_BYTES_PER_SEC : 0);
    const start = cursor;
    let duration = estimated;
    let audioSeconds = null;
    let inferenceSeconds = null;
    let text = '';
    let failure = null;
    try {
      if (!chunk?.audio || chunk.audio.byteLength === 0) throw new Error('empty-audio-chunk');
      const request = { audio: chunk.audio, providerId };
      if (language) request.language = language;
      const spec = speech.resolve(request);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onAbort = () => controller.abort(signal?.reason);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      try {
        const tr = await speech.transcribe(spec, controller.signal);
        text = String(tr?.text ?? '').trim();
        if (Number.isFinite(Number(tr?.audioSeconds)) && Number(tr.audioSeconds) > 0) audioSeconds = Number(tr.audioSeconds);
        if (Number.isFinite(Number(tr?.inferenceSeconds))) inferenceSeconds = Number(tr.inferenceSeconds);
      } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
    } catch (error) {
      failure = String(error?.message ?? error).slice(0, 200);
    }
    if (audioSeconds !== null) duration = audioSeconds;
    const end = start + (Number.isFinite(duration) && duration > 0 ? duration : 0);
    if (text !== '') {
      segments.push({
        tStart: round3(start),
        tEnd: round3(end),
        text,
        source: 'host-asr',
        chunk: i,
        ...(inferenceSeconds !== null ? { inferenceSeconds } : {}),
      });
    }
    if (failure !== null) failures.push({ chunk: i, tStart: round3(start), reason: failure });
    cursor = end;
  }
  return { segments, failures, chunksTotal: chunks.length, chunksTranscribed: segments.length };
}

/**
 * Audio -> host-local ASR fallback. Returns an explicit status envelope; never
 * fabricates timestamps, never falls back to a cloud provider, and never
 * triggers model preparation/download itself.
 */
export async function transcribeWithHostAsr({
  speech, url, ytdlpPath, ffmpegPath, language, chunkSeconds = HOST_ASR_CHUNK_SECONDS, timeoutMs = 180000, transcribeTimeoutMs = 120000, signal,
} = {}) {
  const inspected = inspectHostSpeech(speech);
  if (!inspected.available) {
    return { attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'host-speech-service-unavailable' };
  }
  if (!inspected.providerId) {
    return { attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'no-host-local-provider' };
  }
  if (!inspected.ready) {
    return {
      attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'provider-not-ready',
      providerId: inspected.providerId, phase: inspected.phase,
      note: `宿主本地 ASR provider ${inspected.providerId} 当前为 ${inspected.phase ?? 'unknown'}；请先在 DSH 语音/ASR 设置中准备或加载模型。本次未转写、未下载模型，也没有生成时间戳。`,
    };
  }
  if (!ytdlpPath) return { attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'ytdlp-unavailable', providerId: inspected.providerId, phase: inspected.phase };
  if (!ffmpegPath) return { attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'ffmpeg-unavailable', providerId: inspected.providerId, phase: inspected.phase };

  let tempDir = null;
  try {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-asr-'));
    const dl = await run(ytdlpPath, [
      '--ignore-config', '--no-playlist', '--no-warnings', '-f', 'bestaudio/bestaudio[ext=m4a]/best[acodec!=none]',
      '-o', path.join(tempDir, 'audio.%(ext)s'), '--', url,
    ], { timeoutMs });
    if (dl.aborted) return { attempted: true, used: false, status: STATUS.ERROR, reason: 'asr-cancelled', providerId: inspected.providerId, phase: inspected.phase };
    if (dl.code !== 0) {
      const blocked = /sign in|login|cookies|bot|challenge/iu.test(dl.stderr);
      return {
        attempted: true, used: false, status: blocked ? STATUS.BLOCKED : STATUS.ERROR,
        reason: blocked ? 'bot-or-login' : 'audio-download-failed', detail: dl.stderr.slice(0, 300),
        providerId: inspected.providerId, phase: inspected.phase,
      };
    }
    const audioFiles = fs.readdirSync(tempDir).filter((f) => /^audio\./u.test(f));
    if (audioFiles.length === 0) {
      return { attempted: true, used: false, status: STATUS.ERROR, reason: 'audio-download-missing', providerId: inspected.providerId, phase: inspected.phase };
    }
    const audioPath = path.join(tempDir, audioFiles[0]);
    const sp = await run(ffmpegPath, [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', audioPath, '-vn',
      '-ac', '1', '-ar', String(TARGET_SAMPLE_RATE), '-c:a', 'pcm_s16le',
      '-f', 'segment', '-segment_time', String(chunkSeconds), '-reset_timestamps', '1',
      path.join(tempDir, 'chunk-%03d.wav'),
    ], { timeoutMs });
    if (sp.aborted) return { attempted: true, used: false, status: STATUS.ERROR, reason: 'asr-cancelled', providerId: inspected.providerId, phase: inspected.phase };
    if (sp.code !== 0) {
      return { attempted: true, used: false, status: STATUS.ERROR, reason: 'audio-split-failed', detail: sp.stderr.slice(0, 300), providerId: inspected.providerId, phase: inspected.phase };
    }
    const chunkFiles = fs.readdirSync(tempDir).filter((f) => /^chunk-\d+\.wav$/u.test(f)).sort();
    const chunks = [];
    for (const f of chunkFiles) {
      const buf = await fsp.readFile(path.join(tempDir, f));
      const durationSec = buf.length > WAV_HEADER_BYTES ? (buf.length - WAV_HEADER_BYTES) / WAV_BYTES_PER_SEC : 0;
      chunks.push({ audio: new Uint8Array(buf), durationSec });
    }
    if (chunks.length === 0) {
      return { attempted: true, used: false, status: STATUS.ERROR, reason: 'no-audio-chunks', providerId: inspected.providerId, phase: inspected.phase };
    }
    if (signal?.aborted) return { attempted: true, used: false, status: STATUS.ERROR, reason: 'asr-cancelled', providerId: inspected.providerId, phase: inspected.phase };
    const result = await transcribeChunks(speech, chunks, { providerId: inspected.providerId, language, timeoutMs: transcribeTimeoutMs, signal });
    const base = {
      attempted: true, providerId: inspected.providerId, phase: inspected.phase, chunkSeconds,
      chunksTotal: result.chunksTotal, ...(result.failures.length > 0 ? { failures: result.failures.slice(0, 3) } : {}),
    };
    if (result.segments.length === 0) {
      return { ...base, used: false, status: result.failures.length > 0 ? STATUS.ERROR : STATUS.EMPTY, reason: result.failures.length > 0 ? 'transcription-failed' : 'empty-transcript' };
    }
    return {
      ...base,
      used: true,
      status: result.failures.length > 0 ? STATUS.PARTIAL : STATUS.OK,
      reason: result.failures.length > 0 ? 'partial-transcription-failed' : null,
      chunksTranscribed: result.chunksTranscribed,
      segments: result.segments,
      note: '机器转写：时间来自真实音频分块边界（段级，非逐词）；专名、数字、低置信内容需人工或画面复核，不保证逐字精准。',
    };
  } catch (error) {
    return { attempted: true, used: false, status: STATUS.ERROR, reason: 'asr-error', detail: String(error?.message ?? error).slice(0, 300), providerId: inspected.providerId, phase: inspected.phase };
  } finally {
    if (tempDir !== null) { try { await fsp.rm(tempDir, { recursive: true, force: true }); } catch { /* ignore cleanup error */ } }
  }
}

export {
  canonicalAsrMode,
  normalizeAsrLanguage,
  normalizeAsrTimeout,
  inspectLocalAsr,
  normalizeWorkerResult,
  transcribeAudioWithFasterWhisper,
  transcribeWithFasterWhisper,
} from './asr-faster-whisper.js';
