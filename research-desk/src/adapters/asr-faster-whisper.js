/**
 * Optional local faster-whisper backend for rd_video.
 *
 * Node never imports a Python module: it probes the configured isolated
 * interpreter/model read-only, then runs a one-shot offline worker. Python,
 * faster-whisper and weights are not bundled; nothing is installed or
 * downloaded here.
 *
 * Config consumed by this module (passed through by host/index.js):
 *   asr: 'faster-whisper' | 'local'   (local is an alias)
 *   asrPythonPath: string             absolute isolated interpreter path
 *   asrModelPath: string              one local CTranslate2 model directory
 *   asrLanguage?: 'auto' | code       'zh' enables the Simplified Chinese prompt
 *   asrTimeoutMs?: number             worker wall-clock timeout (default 30 min)
 */
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS } from '../contracts/index.js';
import { resolveProxyUrl } from './transport.js';
import { readDedicatedCookies, toNetscapeCookies, COOKIE_DOMAIN_ALIASES, sanitizeYtStderr } from './platform-media.js';
import { platformFromUrl } from './platform-registry.js';
import { ytDlpSourceArgs } from './ytdlp-args.js';

export const DEFAULT_ASR_TIMEOUT_MS = 30 * 60 * 1000;
export const LOCAL_MODEL_FILES = Object.freeze(['model.bin', 'config.json', 'tokenizer.json', 'vocabulary.txt']);
const WORKER_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'asr_worker.py');
const MAX_RESULT_BYTES = 64 * 1024 * 1024;
const MAX_STDERR_CHARS = 8192;
const MAX_STDOUT_CHARS = 65536;

const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
const finite = (n) => (Number.isFinite(Number(n)) ? Number(n) : null);

export function canonicalAsrMode(mode) {
  if (mode === 'local' || mode === 'faster-whisper') return 'faster-whisper';
  if (mode === 'host' || mode === 'endpoint' || mode === 'off') return mode;
  return 'off';
}

/** Returns { value: language code | null, raw, reason }. */
export function normalizeAsrLanguage(input) {
  const raw = String(input ?? '').trim().toLowerCase();
  if (raw === '' || raw === 'auto') return { value: null, raw: 'auto', reason: null };
  if (!/^[a-z]{2,3}$/u.test(raw)) return { value: null, raw, reason: 'invalid-language' };
  return { value: raw, raw, reason: null };
}

export function normalizeAsrTimeout(input) {
  const n = finite(input);
  return n !== null && n > 0 ? Math.floor(n) : DEFAULT_ASR_TIMEOUT_MS;
}

function defaultRuntimeProbe(pythonPath) {
  const script = [
    'import importlib.metadata as m',
    'import importlib.util as u',
    'import json',
    'from pathlib import Path',
    'spec = u.find_spec("faster_whisper")',
    'if spec is None or not spec.origin:',
    '    print(json.dumps({"ok": False}))',
    'else:',
    '    root = Path(spec.origin).parent',
    '    vad = any(root.joinpath("assets").glob("silero_vad*.onnx"))',
    '    print(json.dumps({"ok": True, "version": m.version("faster-whisper"), "vad": bool(vad)}))',
  ].join('\n');
  let stdout = '';
  try {
    stdout = execFileSync(pythonPath, ['-B', '-c', script], {
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' },
    });
  } catch (error) {
    return { ok: false, reason: 'faster-whisper-missing', detail: String(error?.message ?? error).slice(0, 200) };
  }
  const line = String(stdout).trim().split(/\r?\n/u).pop() ?? '';
  try {
    const parsed = JSON.parse(line);
    if (!parsed?.ok) return { ok: false, reason: 'faster-whisper-missing' };
    if (!parsed.vad) return { ok: false, reason: 'vad-asset-missing', version: String(parsed.version ?? '') };
    return { ok: true, version: String(parsed.version ?? ''), vad: true };
  } catch {
    return { ok: false, reason: 'local-runtime-probe-failed' };
  }
}

/**
 * Read-only inspection. Never starts the worker, loads a model, downloads or
 * transcribes. Missing config/files is an honest capability answer.
 */
export function inspectLocalAsr(cfg = {}, { probeRuntime = defaultRuntimeProbe, existsSync = fs.existsSync } = {}) {
  const mode = canonicalAsrMode(cfg?.asr);
  const pythonRaw = typeof cfg?.asrPythonPath === 'string' ? cfg.asrPythonPath.trim() : '';
  const modelRaw = typeof cfg?.asrModelPath === 'string' ? cfg.asrModelPath.trim() : '';
  const languageInfo = normalizeAsrLanguage(cfg?.asrLanguage);
  const timeoutMs = normalizeAsrTimeout(cfg?.asrTimeoutMs);
  const base = {
    backend: 'faster-whisper',
    mode,
    configured: Boolean(pythonRaw || modelRaw),
    ready: false,
    status: STATUS.UNSUPPORTED,
    reason: null,
    missing: [],
    pythonPath: pythonRaw ? path.resolve(pythonRaw) : null,
    pythonVersion: null,
    engineVersion: null,
    model: modelRaw ? path.basename(path.resolve(modelRaw)) : null,
    modelPath: modelRaw ? path.resolve(modelRaw) : null,
    missingModelFiles: [],
    language: languageInfo.value ?? 'auto',
    timeoutMs,
    vadFilter: true,
    wordTimestamps: true,
  };
  if (languageInfo.reason) return { ...base, reason: 'invalid-language', missing: ['asrLanguage'] };
  if (!pythonRaw) return { ...base, reason: 'local-asr-not-configured', missing: ['asrPythonPath', ...(modelRaw ? [] : ['asrModelPath'])] };
  if (!existsSync(base.pythonPath)) return { ...base, reason: 'local-python-unavailable', missing: ['asrPythonPath'], modelPath: base.modelPath };

  let runtime;
  try { runtime = probeRuntime(base.pythonPath); } catch (error) {
    return { ...base, reason: 'local-runtime-probe-failed', detail: String(error?.message ?? error).slice(0, 200) };
  }
  if (!runtime?.ok) {
    return { ...base, reason: runtime?.reason ?? 'faster-whisper-missing', engineVersion: runtime?.version ?? null };
  }
  const withRuntime = { ...base, engineVersion: runtime.version ?? null, pythonVersion: runtime.pythonVersion ?? null };
  if (!modelRaw) return { ...withRuntime, status: STATUS.PARTIAL, reason: 'model-not-configured', missing: ['asrModelPath'] };
  if (!existsSync(withRuntime.modelPath)) {
    return { ...withRuntime, status: STATUS.PARTIAL, reason: 'model-not-found', missing: ['asrModelPath'] };
  }
  const missingFiles = LOCAL_MODEL_FILES.filter((name) => name !== 'vocabulary.txt' && !existsSync(path.join(withRuntime.modelPath, name)));
  // Newer converted models (e.g. large-v3-turbo) ship vocabulary.json;
  // older ones ship vocabulary.txt. Either satisfies the tokenizer vocabulary.
  if (!existsSync(path.join(withRuntime.modelPath, 'vocabulary.txt')) && !existsSync(path.join(withRuntime.modelPath, 'vocabulary.json'))) {
    missingFiles.push('vocabulary.txt|vocabulary.json');
  }
  if (missingFiles.length > 0) {
    return { ...withRuntime, status: STATUS.PARTIAL, reason: 'model-incomplete', missing: ['asrModelPath'], missingModelFiles: missingFiles };
  }
  return { ...withRuntime, ready: true, status: STATUS.OK, reason: null, missing: [] };
}

export function normalizeWorkerResult(result, { engineFallback = {}, timeoutMs = DEFAULT_ASR_TIMEOUT_MS } = {}) {
  if (result === null || typeof result !== 'object' || !Array.isArray(result.segments)) {
    return { ok: false, reason: 'invalid-worker-output' };
  }
  const segments = [];
  for (const raw of result.segments) {
    if (raw === null || typeof raw !== 'object') continue;
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    if (text === '') continue;
    const tStartRaw = finite(raw.tStart ?? raw.start);
    const tStart = tStartRaw !== null && tStartRaw >= 0 ? round3(tStartRaw) : 0;
    const tEndRaw = finite(raw.tEnd ?? raw.end);
    const tEnd = tEndRaw !== null && tEndRaw >= tStart ? round3(tEndRaw) : tStart;
    const words = [];
    for (const word of Array.isArray(raw.words) ? raw.words : []) {
      if (word === null || typeof word !== 'object') continue;
      const wordText = typeof word.text === 'string' ? word.text.trim() : '';
      if (wordText === '') continue;
      const wsRaw = finite(word.tStart ?? word.start);
      const ws = wsRaw !== null && wsRaw >= 0 ? round3(wsRaw) : tStart;
      const weRaw = finite(word.tEnd ?? word.end);
      const we = weRaw !== null && weRaw >= ws ? round3(weRaw) : ws;
      const probability = finite(word.probability);
      words.push({
        tStart: ws,
        tEnd: we,
        text: wordText,
        ...(probability !== null && probability >= 0 && probability <= 1 ? { probability: round3(probability) } : {}),
      });
    }
    const reasons = Array.isArray(raw.lowConfidenceReasons)
      ? raw.lowConfidenceReasons.filter((x) => typeof x === 'string' && x.trim() !== '')
      : [];
    const record = {
      tStart,
      tEnd,
      text,
      source: 'faster-whisper-local',
      ...(words.length > 0 ? { words } : {}),
      ...(raw.confidence === 'low' || reasons.length > 0 ? { confidence: 'low', lowConfidenceReasons: reasons } : {}),
      ...(finite(raw.avgLogProb) !== null ? { avgLogProb: finite(raw.avgLogProb) } : {}),
      ...(finite(raw.noSpeechProb) !== null ? { noSpeechProb: finite(raw.noSpeechProb) } : {}),
    };
    segments.push(record);
  }
  const rawEngine = result.engine && typeof result.engine === 'object' ? result.engine : {};
  const engine = {
    name: 'faster-whisper',
    version: String(rawEngine.version ?? engineFallback.version ?? ''),
    model: String(rawEngine.model ?? engineFallback.model ?? ''),
    device: String(rawEngine.device ?? engineFallback.device ?? 'cpu'),
    computeType: String(rawEngine.computeType ?? engineFallback.computeType ?? 'int8'),
    beamSize: finite(rawEngine.beamSize ?? engineFallback.beamSize) ?? 5,
  };
  const segmentsWithWords = segments.filter((s) => Array.isArray(s.words) && s.words.length > 0).length;
  const wordTimestamps = segments.length === 0 || segmentsWithWords === 0 ? 'none'
    : (segmentsWithWords === segments.length ? 'complete' : 'partial');
  const wordsTotal = segments.reduce((sum, s) => sum + (Array.isArray(s.words) ? s.words.length : 0), 0);
  const dedupeRaw = result.dedupe && typeof result.dedupe === 'object' ? result.dedupe : {};
  const dedupe = {
    segmentsRemoved: Math.max(0, Math.trunc(Number(dedupeRaw.segmentsRemoved) || 0)),
    segmentsPatternTrimmed: Math.max(0, Math.trunc(Number(dedupeRaw.segmentsPatternTrimmed) || 0)),
  };
  const durationSec = finite(result.durationSec);
  const durationAfterVadSec = finite(result.durationAfterVadSec ?? result.vad?.speechSeconds);
  const lowConfidenceCount = segments.filter((s) => s.confidence === 'low').length;
  const language = typeof result.language === 'string' && result.language.trim() !== '' ? result.language.trim() : null;
  const languageProbability = finite(result.languageProbability);
  return {
    ok: true,
    backend: 'faster-whisper',
    timeoutMs,
    segments,
    engine,
    language,
    languageProbability,
    durationSec,
    durationAfterVadSec,
    inferenceSeconds: finite(result.inferenceSeconds),
    modelLoadSeconds: finite(result.modelLoadSeconds),
    vad: {
      enabled: true,
      totalSeconds: finite(result.vad?.totalSeconds ?? durationSec),
      speechSeconds: finite(result.vad?.speechSeconds ?? durationAfterVadSec),
    },
    segmentsTotal: segments.length,
    wordsTotal,
    wordTimestamps,
    lowConfidenceCount,
    dedupe,
  };
}

function localFailure(meta, status, reason, extra = {}) {
  return {
    backend: 'faster-whisper',
    requested: 'faster-whisper',
    attempted: meta?.attempted ?? false,
    used: false,
    status,
    reason,
    ...(meta?.engineVersion ? { engine: { name: 'faster-whisper', version: meta.engineVersion, model: meta.model ?? '', ...(meta.device ? { device: meta.device } : {}) } } : {}),
    ...extra,
  };
}

function envelopeFromNormalized(normalized, meta) {
  const common = {
    backend: 'faster-whisper',
    requested: 'faster-whisper',
    attempted: true,
    engine: normalized.engine,
    language: normalized.language,
    ...(normalized.languageProbability !== null ? { languageProbability: round3(normalized.languageProbability) } : {}),
    ...(normalized.inferenceSeconds !== null ? { inferenceSeconds: round3(normalized.inferenceSeconds) } : {}),
    ...(normalized.modelLoadSeconds !== null ? { modelLoadSeconds: round3(normalized.modelLoadSeconds) } : {}),
    ...(normalized.durationSec !== null ? { audioSeconds: normalized.durationSec } : {}),
    vad: normalized.vad,
    wordTimestamps: normalized.wordTimestamps,
    segmentsTotal: normalized.segmentsTotal,
    wordsTotal: normalized.wordsTotal,
    lowConfidenceCount: normalized.lowConfidenceCount,
    dedupe: normalized.dedupe,
  };
  if (normalized.segments.length === 0) {
    return {
      ...common,
      used: false,
      status: STATUS.EMPTY,
      reason: normalized.vad.speechSeconds !== null && normalized.vad.speechSeconds <= 0 ? 'no-speech-after-vad' : 'empty-transcript',
      note: 'VAD 门禁后无可转写语音；未生成文本，也未生成时间戳。',
    };
  }
  return {
    ...common,
    used: true,
    status: STATUS.OK,
    reason: null,
    segments: normalized.segments,
    note: '机器转写：time 来自本地 faster-whisper 实际输出；VAD 已开启，低置信段已标记，专名、数字与低置信内容仍需人工或画面复核，不保证逐字精准。',
  };
}

function buildWorkerArgs({ modelPath, audioPath, language, device = 'cpu', computeType = 'int8', beamSize = 5, prompt = '', hotwords = '' }) {
  const args = [
    '-B', '-u', WORKER_PATH,
    '--model', modelPath,
    '--audio', audioPath,
    '--out', '-',
    '--language', language ?? 'auto',
    '--device', device,
    '--compute-type', computeType,
    '--beam-size', String(beamSize),
  ];
  if (typeof prompt === 'string' && prompt.trim() !== '') args.push('--prompt', prompt.trim().slice(0, 800));
  if (typeof hotwords === 'string' && hotwords.trim() !== '') args.push('--hotwords', hotwords.trim().slice(0, 800));
  return args;
}

function spawnCollected(bin, args, { timeoutMs = 5000, env, maxStderr = MAX_STDERR_CHARS, maxStdout = MAX_STDOUT_CHARS, signal } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: env ?? process.env,
      });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: String(error?.message ?? error), timedOut: false, aborted: false });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve(payload);
    };
    const onAbort = () => {
      aborted = true;
      try { child.kill(); } catch { /* ignore */ }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* ignore */ }
    }, timeoutMs);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    child.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (stdout.length > maxStdout) stdout = stdout.slice(-maxStdout);
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderr = (stderr + text).slice(-maxStderr);
    });
    child.on('error', (error) => {
      finish({ code: -1, stdout, stderr: String(error?.message ?? error), timedOut, aborted });
    });
    child.on('close', (code) => {
      finish({ code: code ?? -1, stdout, stderr, timedOut, aborted });
    });
  });
}

async function defaultRunWorker({ pythonPath, modelPath, audioPath, language, timeoutMs, signal, prompt = '', hotwords = '' }) {
  const env = {
    ...process.env,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
  };
  const r = await spawnCollected(pythonPath, buildWorkerArgs({ modelPath, audioPath, language, prompt, hotwords }), {
    timeoutMs, env, signal, maxStderr: MAX_STDERR_CHARS, maxStdout: MAX_RESULT_BYTES + 1024 * 1024,
  });
  if (r.timedOut || r.aborted || r.code !== 0) return r;
  try {
    if (r.stdout.length > MAX_RESULT_BYTES) return { ...r, code: -1, stderr: 'worker-result-too-large' };
    const result = JSON.parse(r.stdout.trim());
    return { ...r, result };
  } catch (error) {
    return { ...r, code: -1, stderr: `invalid-worker-output: ${String(error?.message ?? error).slice(0, 160)}` };
  }
}

/** Run the worker on a local file. Exported for real integration tests. */
export async function transcribeAudioWithFasterWhisper({
  audioPath, cfg = {}, timeoutMs, signal, runWorker = defaultRunWorker, probeRuntime = defaultRuntimeProbe, _inspected,
} = {}) {
  const inspected = _inspected ?? inspectLocalAsr(cfg, { probeRuntime });
  if (!inspected.ready) {
    return localFailure({ ...inspected, attempted: false }, STATUS.UNSUPPORTED, inspected.reason ?? 'local-asr-not-ready', {
      ...(inspected.missing?.length ? { missing: inspected.missing } : {}),
      ...(inspected.missingModelFiles?.length ? { missingModelFiles: inspected.missingModelFiles } : {}),
      ...(inspected.model ? { model: inspected.model } : {}),
    });
  }
  const effectiveTimeout = normalizeAsrTimeout(timeoutMs ?? cfg.asrTimeoutMs);
  try {
    const r = await runWorker({
      pythonPath: inspected.pythonPath,
      modelPath: inspected.modelPath,
      audioPath,
      language: inspected.language === 'auto' ? null : inspected.language,
      timeoutMs: effectiveTimeout,
      signal,
      prompt: typeof cfg?.asrPrompt === 'string' ? cfg.asrPrompt : '',
      hotwords: typeof cfg?.asrHotwords === 'string' ? cfg.asrHotwords : '',
    });
    if (r?.timedOut) return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.TIMEOUT, 'asr-timeout', { timeoutMs: effectiveTimeout });
    if (r?.aborted) return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.ERROR, 'asr-cancelled');
    if (r?.code !== 0) {
      return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.ERROR, 'local-asr-failed', { detail: String(r?.stderr ?? '').trim().slice(-300) });
    }
    const normalized = normalizeWorkerResult(r?.result, {
      engineFallback: { version: inspected.engineVersion ?? '', model: inspected.model ?? '' },
      timeoutMs: effectiveTimeout,
    });
    if (!normalized.ok) {
      return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.ERROR, normalized.reason);
    }
    return envelopeFromNormalized(normalized, inspected);
  } catch (error) {
    return localFailure({ attempted: true, engineVersion: inspected?.engineVersion, model: inspected?.model }, STATUS.ERROR, 'local-asr-failed', {
      detail: String(error?.message ?? error).slice(0, 300),
    });
  }
}

async function defaultDownloadAudio({ ytdlpPath, url, tempDir, timeoutMs, signal, cfg = {} }) {
  const env = { ...process.env };
  const args = [
    '--ignore-config', '--no-playlist', '--no-warnings', '-f', 'bestaudio/bestaudio[ext=m4a]/best[acodec!=none]',
    '--write-info-json',
  ];
  let isLoopback = false;
  try {
    const h = new URL(url).hostname.toLowerCase();
    isLoopback = h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h.endsWith('.localhost');
  } catch { /* treat as remote */ }
  // A proxy must never intercept explicit loopback media (local server tests,
  // localhost downloads); doing so yields a proxy 502/forwarding failure.
  const proxy = isLoopback ? '' : await resolveProxyUrl().catch(() => '');
  // Pass an explicit empty --proxy for loopback so a Windows system proxy
  // (yt-dlp reads the registry, unlike Node fetch) cannot intercept localhost.
  if (isLoopback) args.push('--proxy', '');
  else if (proxy) args.push('--proxy', proxy);
  let cookieFile = '';
  // Reuse the dedicated work browser session when configured (same consent as
  // platform-media): only the target platform's cookies, in a 0600 temp file
  // passed to the local yt-dlp child and deleted in finally. Never logged.
  if (!isLoopback && cfg && cfg.reuseWorkBrowserSessionForMedia !== false) {
    try {
      const c = await readDedicatedCookies(cfg);
      if (c.ok && Array.isArray(c.cookies) && c.cookies.length > 0) {
        let host = '';
        try { host = new URL(url).hostname.toLowerCase(); } catch { /* ignore */ }
        const def = platformFromUrl(url);
        cookieFile = path.join(os.tmpdir(), `rd-asr-cookies-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.txt`);
        await fsp.writeFile(cookieFile, toNetscapeCookies(c.cookies, host, COOKIE_DOMAIN_ALIASES[def?.id] ?? []), { encoding: 'utf8', mode: 0o600 });
        args.push('--cookies', cookieFile);
      }
    } catch { /* cookie reuse is best-effort; yt-dlp may still download anonymously */ }
  }
  args.push(...ytDlpSourceArgs(url));
  args.push('-o', path.join(tempDir, 'audio.%(ext)s'), '--', url);
  let r;
  try {
    r = await spawnCollected(ytdlpPath, args, { timeoutMs, env, signal });
  } finally {
    if (cookieFile !== '') { try { await fsp.unlink(cookieFile); } catch { /* ignore */ } }
  }
  if (r.timedOut || r.aborted || r.code !== 0) return { ...r, stderr: sanitizeYtStderr(r.stderr, cookieFile), filePath: null };
  const files = fs.readdirSync(tempDir).filter((f) => /^audio\./u.test(f) && !f.endsWith('.info.json')).sort();
  return { ...r, filePath: files.length > 0 ? path.join(tempDir, files[0]) : null };
}

/**
 * Download audio with yt-dlp and transcribe it with the local faster-whisper
 * worker. Preflight happens before any download; failures never trigger a
 * silent fallback to another backend.
 */
export async function transcribeWithFasterWhisper({
  cfg = {}, url, ytdlpPath, language, timeoutMs, signal,
} = {}, deps = {}) {
  const inspectLocal = deps.inspectLocalAsr ?? inspectLocalAsr;
  const downloadAudio = deps.downloadAudio ?? defaultDownloadAudio;
  const runWorker = deps.runWorker ?? defaultRunWorker;
  const probeRuntime = deps.probeRuntime ?? defaultRuntimeProbe;
  const inspected = inspectLocal(cfg, { probeRuntime });
  if (!inspected.ready) {
    return localFailure({ attempted: false, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.UNSUPPORTED, inspected.reason ?? 'local-asr-not-ready', {
      ...(inspected.missing?.length ? { missing: inspected.missing } : {}),
      ...(inspected.missingModelFiles?.length ? { missingModelFiles: inspected.missingModelFiles } : {}),
      ...(inspected.model ? { model: inspected.model } : {}),
      ...(inspected.status === STATUS.PARTIAL ? { phase: inspected.reason } : {}),
    });
  }
  if (!ytdlpPath) {
    return localFailure({ attempted: false, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.UNSUPPORTED, 'ytdlp-unavailable');
  }
  const effectiveTimeout = normalizeAsrTimeout(timeoutMs ?? cfg.asrTimeoutMs);
  let tempDir = null;
  try {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-asr-local-'));
    const dl = await downloadAudio({
      ytdlpPath, url, tempDir,
      timeoutMs: Math.min(effectiveTimeout, 180000),
      signal,
      cfg,
    });
    if (dl?.timedOut) {
      return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.TIMEOUT, 'audio-download-timeout');
    }
    if (dl?.aborted) {
      return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.ERROR, 'audio-download-cancelled');
    }
    if (dl?.code !== 0) {
      const blocked = /sign in|login|cookies|bot|challenge/iu.test(`${dl?.stderr ?? ''}\n${dl?.stdout ?? ''}`);
      return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, blocked ? STATUS.BLOCKED : STATUS.ERROR, blocked ? 'bot-or-login' : 'audio-download-failed', {
        detail: String(dl?.stderr ?? dl?.stdout ?? '').slice(0, 300),
      });
    }
    if (!dl?.filePath || !fs.existsSync(dl.filePath)) {
      return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.ERROR, 'audio-download-missing');
    }
    const result = await transcribeAudioWithFasterWhisper({
      audioPath: dl.filePath,
      cfg: { ...cfg, ...(language !== undefined ? { asrLanguage: language } : {}) },
      timeoutMs: effectiveTimeout,
      signal,
      runWorker,
      _inspected: { ...inspected, language: normalizeAsrLanguage(language ?? cfg.asrLanguage).value ?? 'auto' },
    });
    return result;
  } catch (error) {
    return localFailure({ attempted: true, engineVersion: inspected.engineVersion, model: inspected.model }, STATUS.ERROR, 'local-asr-failed', {
      detail: String(error?.message ?? error).slice(0, 300),
    });
  } finally {
    if (tempDir !== null) { try { await fsp.rm(tempDir, { recursive: true, force: true }); } catch { /* ignore cleanup error */ } }
  }
}
