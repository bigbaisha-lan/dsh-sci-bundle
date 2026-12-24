/**
 * Argument Ledger · L3 forced alignment / timestamp quality (v3.4)
 * ============================================================================
 * Honest, layered timestamp policy:
 *  1. `word-aligned` — optional local wav2vec2 CTC forced alignment via
 *     `align_worker.py` (Viterbi over phoneme/character CTC logits) when
 *     `alignPythonPath`/`asrPythonPath` has transformers+torch+soundfile and
 *     `asrAlignModelDir` points at a local CTC model directory. WhisperX is
 *     also supported when installed. Nothing is downloaded automatically.
 *  2. `word-engine` — the ASR engine already emitted complete word timestamps.
 *  3. `segment` — degradation when neither is available; explicit reason.
 *
 * @module @research-desk/adapters/alignment
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { STATUS } from '../contracts/index.js';
import { runChild, minimalChildEnv } from './process-utils.js';
import { resolveProxyUrl } from './transport.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'align_worker.py');
const inspectCache = new Map();
export function clearAlignProbeCache() { inspectCache.clear(); }

/** Read-only probe of optional forced-alignment runtime + local model dir. */
export function inspectAligner(cfg = {}) {
  const python = String(cfg?.alignPythonPath || cfg?.asrPythonPath || '').trim();
  const modelDir = String(cfg?.asrAlignModelDir || '').trim();
  const key = `${python}|${modelDir}`;
  if (inspectCache.has(key)) return inspectCache.get(key);
  let result = {
    ready: false, status: STATUS.UNSUPPORTED, aligner: 'none',
    reason: !python ? 'align-python-not-configured' : !modelDir ? 'align-model-not-configured' : 'aligner-unavailable',
    hint: 'Optional L3: configure asrAlignModelDir with a local wav2vec2 CTC model and alignPythonPath/asrPythonPath with transformers+torch+soundfile (no automatic download). Without it, engine word timestamps or segment timing are used honestly.',
  };
  if (python && modelDir && fs.existsSync(path.resolve(modelDir))) {
    try {
      const r = { stdout: execFileSync(python, [WORKER, 'probe', '--model-dir', path.resolve(modelDir)], {
        encoding: 'utf8', timeout: 15000, windowsHide: true,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }, stdio: ['ignore', 'pipe', 'ignore'],
      }) };
      const line = String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '';
      const parsed = JSON.parse(line);
      if (parsed?.ok) result = {
        ready: true, status: STATUS.OK, aligner: parsed.engine ?? 'wav2vec2-ctc',
        model: parsed.model ?? path.basename(path.resolve(modelDir)),
        version: parsed.transformers ?? null, python, modelDir: path.resolve(modelDir),
        reason: null,
        hint: `Local forced alignment available (${parsed.engine ?? 'wav2vec2-ctc'}, ${parsed.model ?? ''}); word timestamps are refined by CTC Viterbi alignment.`,
      };
      else result = { ...result, reason: parsed?.reason ?? 'aligner-unavailable', detail: parsed?.detail };
    } catch (e) {
      result = { ...result, reason: 'align-probe-failed', detail: String(e?.message ?? e).slice(0, 160) };
    }
  }
  inspectCache.set(key, result);
  return result;
}

/** Convert a local media file or direct HTTP stream into a 16 kHz mono WAV. */
async function prepareWav(source, ffmpegPath, { timeoutMs = 120000, signal } = {}) {
  if (!source) return null;
  if (/\.wav$/iu.test(String(source)) && fs.existsSync(String(source))) return { path: String(source), tmp: null };
  if (!ffmpegPath) return null;
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-align-'));
  const out = path.join(tmp, 'align.wav');
  const isHttp = /^https?:/iu.test(String(source));
  const proxy = isHttp ? await resolveProxyUrl().catch(() => '') : '';
  const env = minimalChildEnv(proxy ? { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, ALL_PROXY: proxy } : {});
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  if (isHttp) args.push('-user_agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36');
  args.push('-i', String(source), '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', '-t', '600', out);
  const r = await runChild(ffmpegPath, args, { timeoutMs, env, signal, maxStdout: 512, maxStderr: 4096 });
  if (r.aborted || r.timedOut || !fs.existsSync(out) || fs.statSync(out).size < 1000) {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    return null;
  }
  return { path: out, tmp };
}

/**
 * Decide the honest timestamp quality for a transcript and optionally run
 * local CTC forced alignment when configured. Never fabricates word timings.
 */
export async function alignTranscript({ segments = [], wordsTotal = 0, audioPath = '', ffmpegPath = '', language = 'auto', cfg = {}, timeoutMs = 300000, signal } = {}) {
  const aligner = inspectAligner(cfg);
  const hasEngineWords = wordsTotal > 0 && segments.some((s) => Array.isArray(s.words) && s.words.length > 0);
  if (!aligner.ready) {
    return {
      status: STATUS.OK, timestampQuality: hasEngineWords ? 'word-engine' : 'segment',
      aligner: hasEngineWords ? 'faster-whisper' : 'none', alignModel: null, aligned: false,
      reason: hasEngineWords ? null : aligner.reason,
      hint: hasEngineWords ? 'Word timing comes directly from the ASR engine (not CTC-forced alignment).' : aligner.hint,
    };
  }
  if (!audioPath || segments.length === 0) {
    return { status: STATUS.PARTIAL, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: aligner.aligner, alignModel: aligner.model, aligned: false, reason: 'align-input-missing' };
  }
  const prepared = await prepareWav(audioPath, ffmpegPath, { timeoutMs: Math.min(timeoutMs, 120000), signal }).catch(() => null);
  if (!prepared) {
    return { status: STATUS.PARTIAL, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: aligner.aligner, alignModel: aligner.model, aligned: false, reason: 'audio-unavailable-for-alignment' };
  }
  try {
    const payload = JSON.stringify({ segments, language });
    const hfCache = path.join(path.dirname(aligner.modelDir), '.hf-cache');
    const pyTmp = path.join(hfCache, 'tmp');
    fs.mkdirSync(pyTmp, { recursive: true });
    const r = await runChild(aligner.python, [WORKER, 'align', '--model-dir', aligner.modelDir, '--audio', prepared.path, '--payload', payload], {
      timeoutMs, signal,
      env: minimalChildEnv({ PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HF_HOME: hfCache, HF_HUB_CACHE: hfCache, TRANSFORMERS_CACHE: hfCache, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', TMP: pyTmp, TEMP: pyTmp, TMPDIR: pyTmp }),
      maxStdout: 16 * 1024 * 1024, maxStderr: 8192,
    });
    const line = String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '';
    const parsed = JSON.parse(line);
    if (parsed?.ok && Array.isArray(parsed.segments) && parsed.segments.length > 0 && (parsed.wordsAligned ?? 0) > 0) {
      return {
        status: STATUS.OK, timestampQuality: 'word-aligned', aligner: parsed.engine ?? aligner.aligner,
        alignModel: aligner.model, aligned: true, segments: parsed.segments,
        wordsAligned: parsed.wordsAligned, reason: null,
        hint: `Word timestamps refined by ${parsed.engine ?? 'local CTC'} forced alignment; verify names/numbers.`,
      };
    }
    return { status: STATUS.PARTIAL, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: aligner.aligner, alignModel: null, aligned: false, reason: parsed?.reason ?? 'alignment-failed', detail: parsed?.detail ?? null, hint: aligner.hint };
  } catch {
    return { status: STATUS.ERROR, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: aligner.aligner, alignModel: null, aligned: false, reason: 'alignment-invalid-output' };
  } finally {
    if (prepared.tmp) await fsp.rm(prepared.tmp, { recursive: true, force: true }).catch(() => {});
  }
}
