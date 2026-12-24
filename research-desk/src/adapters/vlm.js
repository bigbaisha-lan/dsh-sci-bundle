/**
 * Argument Ledger · L4 optional local VLM frame description (v3.3)
 * ============================================================================
 * Describes key frames only through an explicitly configured local vision
 * runtime:
 *   - Ollama (`vlmOllamaUrl`, default http://127.0.0.1:11434) with a vision
 *     model (`vlmModel`, auto-detected from /api/tags);
 *   - a local Python `transformers` Qwen2.5-VL model (`vlmPythonPath` +
 *     `vlmModelPath`) via `vlm_worker.py`.
 *
 * No model is downloaded or started automatically. With no local VLM the
 * status is `unsupported` — OCR covers on-screen text, never invented scene
 * descriptions.
 *
 * @module @research-desk/adapters/vlm
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS } from '../contracts/index.js';
import { runChild, minimalChildEnv } from './process-utils.js';

const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vlm_worker.py');
const VISION_HINT = /llava|qwen2?\.?5?-vl|qwen-vl|moondream|vision|internvl|pixtral|gemma3/i;
const probeCache = new Map();

export function clearVlmProbeCache() { probeCache.clear(); }

async function ollamaModels(url, timeoutMs = 1500) {
  const base = String(url || 'http://127.0.0.1:11434').replace(/\/+$/u, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`${base}/api/tags`, { signal: controller.signal });
    if (!r.ok) return { base, models: [] };
    const d = await r.json();
    return { base, models: Array.isArray(d?.models) ? d.models : [] };
  } catch {
    return { base, models: [] };
  } finally { clearTimeout(timer); }
}

/** Read-only inspection of local VLM availability (cached by config). */
export async function inspectVlm(cfg = {}) {
  const key = `${cfg?.vlmOllamaUrl ?? ''}|${cfg?.vlmModel ?? ''}|${cfg?.vlmPythonPath ?? ''}|${cfg?.vlmModelPath ?? ''}`;
  if (probeCache.has(key)) return probeCache.get(key);
  const ollama = cfg?.vlmEnabled === false ? { base: '', models: [] } : await ollamaModels(cfg?.vlmOllamaUrl);
  const chosen = typeof cfg?.vlmModel === 'string' && cfg.vlmModel.trim() !== ''
    ? ollama.models.find((m) => String(m.name) === cfg.vlmModel.trim())
    : ollama.models.find((m) => VISION_HINT.test(String(m.name ?? '')));
  if (chosen) {
    const out = {
      ready: true, status: STATUS.OK, engine: 'ollama-vlm', model: chosen.name,
      hint: `Local Ollama vision model ${chosen.name} available at ${ollama.base}; key frames can be described (still verify before citing).`,
    };
    probeCache.set(key, out);
    return out;
  }
  const py = String(cfg?.vlmPythonPath || '').trim();
  const dir = String(cfg?.vlmModelPath || '').trim();
  if (py && dir && fs.existsSync(path.resolve(dir))) {
    try {
      const r = await runChild(py, [WORKER, 'probe', '--model-dir', dir], { timeoutMs: 12000, env: minimalChildEnv({ PYTHONUTF8: '1' }) });
      const parsed = JSON.parse(String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '{}');
      if (parsed?.ok) {
        const out = {
          ready: true, status: STATUS.OK, engine: 'transformers-vlm', model: path.basename(path.resolve(dir)), python: py,
          hint: `Local Python VLM ${path.basename(path.resolve(dir))} available; key frames can be described (verify before citing).`,
        };
        probeCache.set(key, out);
        return out;
      }
    } catch { /* fall through to unsupported */ }
  }
  const out = {
    ready: false, status: STATUS.UNSUPPORTED, engine: 'none', model: null,
    reason: 'no-local-vlm-model',
    hint: 'No local vision model verified. Optional: run Ollama with a vision model (set vlmOllamaUrl/vlmModel), or configure vlmPythonPath + vlmModelPath for a local Qwen2.5-VL model. Nothing is downloaded automatically; OCR handles text in frames, not scene semantics.',
  };
  probeCache.set(key, out);
  return out;
}

/** Describe local frame images through a configured local VLM; never fabricate. */
export async function describeFrames(imagePaths = [], cfg = {}, { signal, timeoutMs = 120000 } = {}) {
  const list = (Array.isArray(imagePaths) ? imagePaths : [imagePaths]).filter((p) => typeof p === 'string' && p !== '');
  const inspected = await inspectVlm(cfg);
  if (!inspected.ready) return { status: STATUS.UNSUPPORTED, ok: false, reason: inspected.reason, hint: inspected.hint, results: [] };
  if (list.length === 0) return { status: STATUS.EMPTY, ok: false, reason: 'no-images', results: [] };
  if (inspected.engine === 'ollama-vlm') {
    const results = [];
    const base = String(cfg?.vlmOllamaUrl || 'http://127.0.0.1:11434').replace(/\/+$/u, '');
    for (const p of list) {
      const b64 = fs.readFileSync(p).toString('base64');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 60000));
      const onAbort = () => controller.abort(signal?.reason);
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      try {
        const r = await fetch(`${base}/api/chat`, {
          method: 'POST', signal: controller.signal, headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: inspected.model, stream: false, messages: [{ role: 'user', content: 'Describe the scene, charts and visible entities in this frame concisely. Do not invent text.', images: [b64] }] }),
        });
        const d = await r.json();
        const text = String(d?.message?.content ?? '').trim();
        results.push({ path: p, text, confidence: null, engine: 'ollama-vlm', model: inspected.model });
      } catch (e) {
        results.push({ path: p, text: '', confidence: null, error: String(e?.message ?? e).slice(0, 160) });
      } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
    }
    return { status: results.some((x) => x.text) ? STATUS.OK : STATUS.ERROR, ok: true, engine: inspected.engine, model: inspected.model, results };
  }
  const r = await runChild(inspected.python, [WORKER, 'describe', '--model-dir', cfg.vlmModelPath, '--images', ...list], {
    timeoutMs, signal, env: minimalChildEnv({ PYTHONUTF8: '1' }), maxStdout: 8 * 1024 * 1024,
  });
  try {
    const parsed = JSON.parse(String(r.stdout ?? '').trim().split(/\r?\n/u).pop() ?? '{}');
    return { ...parsed, status: parsed?.ok ? STATUS.OK : STATUS.ERROR };
  } catch {
    return { status: STATUS.ERROR, ok: false, reason: 'vlm-invalid-output', results: [] };
  }
}
