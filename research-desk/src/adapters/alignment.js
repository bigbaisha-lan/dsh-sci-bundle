/**
 * Argument Ledger · L3 forced alignment / timestamp quality (v3.6)
 * ============================================================================
 * Honest, layered timestamp policy:
 *  1. `word-aligned` — local wav2vec2 CTC Viterbi forced alignment via
 *     `align_worker.py` (`local_files_only`, no download). Language-aware:
 *       - `asrAlignModelDir` (zh / default) and `asrEnAlignModelDir` (en)
 *       - mixed zh/en audio is aligned per-segment with BOTH models and merged
 *       - digits/punctuation expand to spoken forms during alignment and are
 *         mapped back to the original word labels (no invented timestamps)
 *  2. `word-engine` — ASR engine already emitted complete word timestamps.
 *  3. `segment` — degradation with explicit reason.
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

/** Return configured local CTC model directories by language group. */
export function alignModelDirs(cfg = {}) {
  const zh = String(cfg?.asrAlignModelDir || '').trim();
  const en = String(cfg?.asrEnAlignModelDir || '').trim();
  return {
    zh: zh && fs.existsSync(path.resolve(zh)) ? path.resolve(zh) : '',
    en: en && fs.existsSync(path.resolve(en)) ? path.resolve(en) : '',
  };
}

/** Read-only probe of one local CTC model directory. */
export function inspectAligner(cfg = {}, { language = 'auto' } = {}) {
  const python = String(cfg?.alignPythonPath || cfg?.asrPythonPath || '').trim();
  const dirs = alignModelDirs(cfg);
  const hint = 'Optional L3: configure asrAlignModelDir (zh) / asrEnAlignModelDir (en) with local wav2vec2 CTC models and alignPythonPath/asrPythonPath with transformers+torch+soundfile (no automatic download). Without it, engine word timestamps or segment timing are used honestly.';
  const unavailable = {
    ready: false, status: STATUS.UNSUPPORTED, aligner: 'none',
    reason: !python ? 'align-python-not-configured' : !dirs.zh && !dirs.en ? 'align-model-not-configured' : 'aligner-unavailable',
    hint,
  };
  if (!python) return unavailable;
  const chosen = language === 'en' ? (dirs.en || dirs.zh) : (dirs.zh || dirs.en);
  if (!chosen) return unavailable;
  const key = `${python}|${chosen}`;
  if (inspectCache.has(key)) return inspectCache.get(key);
  let result = { ...unavailable, reason: 'aligner-unavailable' };
  try {
    const r = { stdout: execFileSync(python, [WORKER, 'probe', '--model-dir', chosen], {
      encoding: 'utf8', timeout: 15000, windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }, stdio: ['ignore', 'pipe', 'ignore'],
    }) };
    const line = String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '';
    const parsed = JSON.parse(line);
    if (parsed?.ok) result = {
      ready: true, status: STATUS.OK, aligner: parsed.engine ?? 'wav2vec2-ctc',
      model: parsed.model ?? path.basename(chosen), modelDir: chosen, dirs,
      version: parsed.transformers ?? null, python, reason: null,
      hint: `Local forced alignment available (${parsed.engine ?? 'wav2vec2-ctc'}, zh=${dirs.zh ? path.basename(dirs.zh) : '-'}, en=${dirs.en ? path.basename(dirs.en) : '-'}).`,
    };
    else result = { ...unavailable, reason: parsed?.reason ?? 'aligner-unavailable', detail: parsed?.detail };
  } catch (e) {
    result = { ...unavailable, reason: 'align-probe-failed', detail: String(e?.message ?? e).slice(0, 160) };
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

/** Detect rough language group of a segment for model routing. */
function segmentLanguage(text) {
  const cjk = (String(text ?? '').match(/[\p{Script=Han}]/gu) ?? []).length;
  const latin = (String(text ?? '').match(/[A-Za-z]/gu) ?? []).length;
  if (cjk === 0 && latin > 0) return 'en';
  if (latin === 0 && cjk > 0) return 'zh';
  return 'mixed';
}

async function runCtcModel({ python, modelDir, wavPath, segments, language, timeoutMs, signal }) {
  const hfCache = path.join(path.dirname(modelDir), '.hf-cache');
  const pyTmp = path.join(hfCache, 'tmp');
  fs.mkdirSync(pyTmp, { recursive: true });
  const payload = JSON.stringify({ segments, language });
  let r;
  try {
    r = await runChild(python, [WORKER, 'align', '--model-dir', modelDir, '--audio', wavPath, '--payload', payload], {
    timeoutMs, signal,
    env: minimalChildEnv({ PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HF_HOME: hfCache, HF_HUB_CACHE: hfCache, TRANSFORMERS_CACHE: hfCache, HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', TMP: pyTmp, TEMP: pyTmp, TMPDIR: pyTmp }),
    maxStdout: 16 * 1024 * 1024, maxStderr: 8192,
    });
  } catch (e) {
    return { ok: false, reason: 'alignment-process-failed', detail: String(e?.message ?? e).slice(0, 200) };
  }
  const line = String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '';
  try { return JSON.parse(line); } catch {
    return { ok: false, reason: 'alignment-invalid-output', detail: `exit=${r.code} timedOut=${Boolean(r.timedOut)} aborted=${Boolean(r.aborted)} stderr=${String(r.stderr ?? '').replace(/\s+/gu, ' ').slice(-220)}` };
  }
}

/**
 * Decide the honest timestamp quality for a transcript and optionally run
 * language-aware local CTC forced alignment. Never fabricates word timings.
 */
export async function alignTranscript({ segments = [], wordsTotal = 0, audioPath = '', ffmpegPath = '', language = 'auto', cfg = {}, timeoutMs = 300000, signal } = {}) {
  const aligner = inspectAligner(cfg, { language });
  const dirs = alignModelDirs(cfg);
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
    // Route each segment only to models whose vocabulary can actually cover it:
    // CJK -> zh model, Latin -> en model, mixed -> both. Keeps CPU work bounded.
    const groups = { zh: [], en: [] };
    for (const seg of segments) {
      const text = String(seg?.text ?? '');
      const hasCjk = /[\p{Script=Han}]/u.test(text);
      const hasLatin = /[A-Za-z]/u.test(text);
      if (hasCjk && dirs.zh) groups.zh.push(seg);
      if (hasLatin && dirs.en) groups.en.push(seg);
      if (!hasCjk && !hasLatin && dirs.zh) groups.zh.push(seg);
    }
    // Bound CPU work per model: longest/most relevant segments first.
    groups.zh = groups.zh.slice(0, 20);
    groups.en = groups.en.sort((a, b) => (String(b?.text ?? '').match(/[A-Za-z]/gu)?.length ?? 0) - (String(a?.text ?? '').match(/[A-Za-z]/gu)?.length ?? 0)).slice(0, 10);
    const all = [];
    const used = [];
    let failures = 0;
    let detail = null;
    const perModelTimeout = Math.min(timeoutMs, 120000);
    for (const [grp, dir] of [['zh', dirs.zh], ['en', dirs.en]]) {
      if (!dir || groups[grp].length === 0) continue;
      const parsed = await runCtcModel({ python: aligner.python, modelDir: dir, wavPath: prepared.path, segments: groups[grp], language: grp, timeoutMs: perModelTimeout, signal }).catch((e) => ({ ok: false, reason: 'ctc-exception', detail: String(e?.message ?? e).slice(0, 160) }));
      if (parsed?.ok && Array.isArray(parsed.segments)) {
        used.push(path.basename(dir));
        all.push(...parsed.segments);
      } else {
        failures += 1;
        detail = parsed?.detail ?? parsed?.reason ?? 'alignment-failed';
      }
    }
    all.sort((a, b) => Number(a.tStart ?? 0) - Number(b.tStart ?? 0));
    const wordsAligned = all.reduce((n, s) => n + (s.words?.length ?? 0), 0);
    if (wordsAligned > 0) {
      return {
        status: failures > 0 && used.length < 2 ? STATUS.PARTIAL : STATUS.OK,
        timestampQuality: 'word-aligned', aligner: 'wav2vec2-ctc',
        alignModel: used.join('+'), aligned: true, segments: all, wordsAligned,
        reason: failures > 0 ? 'partial-alignment' : null, detail,
        hint: `Word timestamps refined by local CTC forced alignment (${used.join(' + ')}); verify names/numbers.`,
      };
    }
    return { status: STATUS.PARTIAL, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: aligner.aligner, alignModel: null, aligned: false, reason: 'alignment-failed', detail, hint: aligner.hint };
  } catch {
    return { status: STATUS.ERROR, timestampQuality: hasEngineWords ? 'word-engine' : 'segment', aligner: aligner.aligner, alignModel: null, aligned: false, reason: 'alignment-invalid-output' };
  } finally {
    if (prepared.tmp) await fsp.rm(prepared.tmp, { recursive: true, force: true }).catch(() => {});
  }
}
