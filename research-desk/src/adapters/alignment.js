/**
 * Argument Ledger · L3 forced alignment / timestamp quality (v3.3)
 * ============================================================================
 * Honest, layered timestamp policy:
 *  1. `word-aligned` — optional WhisperX phoneme/CTC forced alignment when a
 *     local `whisperx` runtime AND a local language alignment model directory
 *     are configured (`alignPythonPath`, `asrAlignModelDir`). No download.
 *  2. `word-engine` — the ASR engine already emitted complete word timestamps
 *     (faster-whisper CTranslate2); no invented alignment.
 *  3. `segment` — degradation when neither is available; explicit reason.
 *
 * @module @research-desk/adapters/alignment
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS } from '../contracts/index.js';
import { runChild, minimalChildEnv } from './process-utils.js';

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
    hint: 'Optional L3: configure alignPythonPath with whisperx + torch and asrAlignModelDir with a local language CTC model (no automatic download). Without it, engine word timestamps or segment timing are used honestly.',
  };
  if (python && modelDir && fs.existsSync(path.resolve(modelDir))) {
    try {
      const r = { stdout: execFileSync(python, [WORKER, 'probe'], {
        encoding: 'utf8', timeout: 10000, windowsHide: true,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }, stdio: ['ignore', 'pipe', 'ignore'],
      }) };
      const line = String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '';
      const parsed = JSON.parse(line);
      if (parsed?.ok) result = {
        ready: true, status: STATUS.OK, aligner: 'whisperx', python, modelDir: path.resolve(modelDir),
        version: parsed.version ?? null, reason: null,
        hint: `Local WhisperX forced alignment available (${parsed.version ?? 'whisperx'}) with ${path.basename(path.resolve(modelDir))}.`,
      };
      else result = { ...result, reason: parsed?.reason ?? 'whisperx-missing', detail: parsed?.detail };
    } catch (e) {
      result = { ...result, reason: 'align-probe-failed', detail: String(e?.message ?? e).slice(0, 160) };
    }
  }
  inspectCache.set(key, result);
  return result;
}

/**
 * Decide the honest timestamp quality for a transcript and optionally run
 * WhisperX forced alignment when configured. Never fabricates word timings.
 */
export async function alignTranscript({ segments = [], wordsTotal = 0, audioPath = '', language = 'auto', cfg = {}, timeoutMs = 300000, signal } = {}) {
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
  if (!audioPath || !fs.existsSync(audioPath) || segments.length === 0) {
    return { status: STATUS.PARTIAL, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: 'whisperx', alignModel: aligner.modelDir, aligned: false, reason: 'align-input-missing' };
  }
  const payload = JSON.stringify({ segments, language });
  const r = await runChild(aligner.python, [WORKER, 'align', '--model-dir', aligner.modelDir, '--audio', audioPath, '--payload', payload], {
    timeoutMs, signal, env: minimalChildEnv({ PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }), maxStdout: 16 * 1024 * 1024, maxStderr: 8192,
  });
  const line = String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '';
  try {
    const parsed = JSON.parse(line);
    if (parsed?.ok && Array.isArray(parsed.segments) && parsed.segments.length > 0) {
      return {
        status: STATUS.OK, timestampQuality: 'word-aligned', aligner: 'whisperx',
        alignModel: path.basename(aligner.modelDir), aligned: true, segments: parsed.segments,
        wordsAligned: parsed.wordsAligned ?? 0, reason: null,
        hint: 'Word timestamps refined by local WhisperX forced alignment; verify names/numbers.',
      };
    }
    return { status: STATUS.PARTIAL, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: 'whisperx', alignModel: null, aligned: false, reason: parsed?.reason ?? 'alignment-failed', hint: aligner.hint };
  } catch {
    return { status: STATUS.ERROR, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: 'whisperx', alignModel: null, aligned: false, reason: 'alignment-invalid-output' };
  }
}
