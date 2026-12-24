/**
 * Argument Ledger · optional local OCR adapter (v3.3)
 * ============================================================================
 * Local-only optical character recognition through RapidOCR (ONNX Runtime) and
 * PyMuPDF in an isolated Python environment. Nothing is uploaded; missing
 * packages/config are reported honestly as `unsupported`.
 *
 * Config: `ocrPythonPath` or `asrPythonPath` (or env RD_OCR_PYTHON) pointing at
 * an interpreter with `rapidocr_onnxruntime` installed. PyMuPDF is only needed
 * for PDF OCR; plain image OCR works without it.
 *
 * @module @research-desk/adapters/ocr
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS } from '../contracts/index.js';
import { runChild, minimalChildEnv } from './process-utils.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ocr_worker.py');
const PY_ENV = { PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
const probeCache = new Map();

function pythonCandidates(cfg = {}) {
  const raw = [cfg?.ocrPythonPath, cfg?.asrPythonPath, process.env.RD_OCR_PYTHON].filter((x) => typeof x === 'string' && x.trim() !== '').map((x) => x.trim());
  const fallback = process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python'];
  return [...new Set([...raw, ...fallback])];
}

function probePython(python, { timeoutMs = 12000 } = {}) {
  if (probeCache.has(python)) return probeCache.get(python);
  let result;
  try {
    const stdout = execFileSync(python, [WORKER, 'probe'], {
      encoding: 'utf8', timeout: timeoutMs, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, ...PY_ENV },
    });
    const line = String(stdout).trim().split(/\r?\n/u).pop() ?? '';
    const parsed = JSON.parse(line);
    result = parsed?.ok
      ? { ok: true, engine: parsed.engine ?? 'rapidocr', version: parsed.version ?? null, python }
      : { ok: false, reason: parsed?.reason ?? 'ocr-probe-failed', python };
  } catch (error) {
    result = { ok: false, reason: 'ocr-python-unavailable', detail: String(error?.message ?? error).slice(0, 160), python };
  }
  probeCache.set(python, result);
  return result;
}

/** Read-only capability inspection (cached per python path). */
export function inspectOcr(cfg = {}) {
  const candidates = pythonCandidates(cfg);
  let last = { ok: false, reason: 'ocr-python-unavailable' };
  for (const python of candidates) {
    const p = probePython(python);
    if (p.ok) return { ...p, status: STATUS.OK, ready: true, hint: `Local OCR ready (${p.engine}${p.version ? ` ${p.version}` : ''}) via ${python}; images and scanned PDFs are recognised locally.` };
    last = p;
  }
  return {
    ok: false, status: STATUS.UNSUPPORTED, ready: false, reason: last.reason ?? 'ocr-not-configured',
    missing: ['ocr'], hint: 'No local OCR engine. Optional: pip install rapidocr_onnxruntime (and pymupdf for PDFs) into a Python environment and point ocrPythonPath/asrPythonPath at it.',
  };
}

export function clearOcrProbeCache() { probeCache.clear(); }

async function runWorker(python, args, { timeoutMs = 120000, signal, tmpDir = '' } = {}) {
  const r = await runChild(python, [WORKER, ...args], {
    timeoutMs, signal, env: minimalChildEnv({ ...PY_ENV, ...(tmpDir ? { RD_OCR_TMP: tmpDir } : {}) }), maxStdout: 16 * 1024 * 1024, maxStderr: 8192,
  });
  if (r.aborted) return { ok: false, status: STATUS.ERROR, reason: 'aborted' };
  if (r.timedOut) return { ok: false, status: STATUS.TIMEOUT, reason: 'ocr-timeout' };
  const line = String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '';
  try {
    const parsed = JSON.parse(line);
    if (!parsed.ok) return { ...parsed, status: parsed.reason === 'rapidocr-missing' || parsed.reason === 'pymupdf-missing' ? STATUS.UNSUPPORTED : STATUS.ERROR };
    return parsed;
  } catch {
    return { ok: false, status: STATUS.ERROR, reason: 'ocr-invalid-output', detail: String(r.stderr ?? r.stdout ?? '').slice(-400) || `empty-output(exit=${r.code})` };
  }
}

/**
 * Recognize text in one or more local image files. Returns per-image lines
 * with confidence + bounding boxes and the concatenated text in reading order.
 */
export async function ocrImages(paths, cfg = {}, { timeoutMs = 120000, signal } = {}) {
  const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && p !== '');
  if (list.length === 0) return { status: STATUS.EMPTY, ok: false, reason: 'no-images', results: [] };
  const inspected = inspectOcr(cfg);
  if (!inspected.ready) return { status: STATUS.UNSUPPORTED, ok: false, reason: inspected.reason, hint: inspected.hint, results: [] };
  const timeout = Math.min(600000, Math.max(30000, timeoutMs * list.length));
  const r = await runWorker(inspected.python, ['images', ...list], { timeoutMs: timeout, signal });
  if (r.ok === false && (r.status === STATUS.UNSUPPORTED || r.status === STATUS.TIMEOUT)) return r;
  if (!r.ok) return { status: STATUS.ERROR, ok: false, reason: r.reason ?? 'ocr-failed', results: [] };
  const results = Array.isArray(r.results) ? r.results : [];
  const totalChars = results.reduce((n, x) => n + (Number(x.chars) || 0), 0);
  return {
    status: results.length > 0 ? STATUS.OK : (Array.isArray(r.errors) && r.errors.length > 0 ? STATUS.ERROR : STATUS.EMPTY),
    ok: true, engine: r.engine, version: r.version ?? null, results, errors: r.errors ?? [], chars: totalChars,
    ...(results.length === 0 && (r.errors ?? []).length === 0 ? { reason: 'no-text-detected' } : {}),
  };
}

/** OCR the pages of a local PDF whose text layer is empty/short. */
export async function ocrPdfPages(pdfPath, cfg = {}, { maxPages = 30, minTextChars = 20, zoom = 2.0, timeoutMs = 300000, signal, tmpDir = '' } = {}) {
  const inspected = inspectOcr(cfg);
  if (!inspected.ready) return { status: STATUS.UNSUPPORTED, ok: false, reason: inspected.reason, hint: inspected.hint, pages: [] };
  const r = await runWorker(inspected.python, ['pdf', pdfPath, '--max-pages', String(maxPages), '--min-text-chars', String(minTextChars), '--zoom', String(zoom)], { timeoutMs, signal, tmpDir });
  if (!r.ok) return { status: r.status ?? STATUS.ERROR, ok: false, reason: r.reason ?? 'pdf-ocr-failed', detail: r.detail, pages: [] };
  return { status: STATUS.OK, ok: true, engine: r.engine, version: r.version ?? null, pages: r.pages ?? [], pageCount: r.pageCount ?? 0, processedPages: r.processedPages ?? 0 };
}
