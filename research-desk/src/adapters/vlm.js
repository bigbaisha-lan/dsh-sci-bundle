/**
 * Argument Ledger · L4 optional VLM frame description (v3.4)
 * ============================================================================
 * Describes key frames only through an explicitly available vision runtime,
 * in this priority order:
 *  1. `host-llm` — the configured DSH conversation model via `ctx.llm.stream`
 *     + `ctx.attachments.saveImage`, used ONLY when the model's
 *     `inputModalities` includes `image`. No extra key, no extra local model.
 *  2. `ollama-vlm` — local Ollama vision model (`vlmOllamaUrl`/`vlmModel`).
 *  3. `transformers-vlm` — local Python Qwen2.5-VL (`vlmPythonPath` +
 *     `vlmModelPath`) via `vlm_worker.py`.
 *
 * Nothing is downloaded or started automatically. Without a vision-capable
 * model the status is `unsupported` — OCR covers on-screen text, never
 * invented scene descriptions.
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
const PROMPT = 'Describe the scene, charts, tables and visible entities in this frame concisely in the language of the text. Do not invent or guess text; if text is unreadable, say so.';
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

/** Inspect the DSH conversation model for image input support (read-only). */
export async function inspectHostLlmVision(ctx = {}) {
  const selection = typeof ctx?.get === 'function' ? ctx.get('agentDefaultModel')?.currentSelection?.() : null;
  const llm = typeof ctx?.get === 'function' ? ctx.get('llm') : null;
  const attachments = typeof ctx?.get === 'function' ? ctx.get('attachments') : null;
  if (!selection?.provider || !selection?.model || typeof llm?.stream !== 'function' || typeof attachments?.saveImage !== 'function') {
    return { ready: false, reason: 'host-llm-unavailable', provider: selection?.provider ?? null, model: selection?.model ?? null };
  }
  let info = null;
  try {
    if (typeof llm.resolveModelInfo === 'function') info = await llm.resolveModelInfo(selection.provider, selection.model);
    else if (typeof llm.listModels === 'function') info = (await llm.listModels(selection.provider)).find((m) => m?.id === selection.model) ?? null;
  } catch { info = null; }
  const modalities = info?.inputModalities ?? [];
  const vision = Array.isArray(modalities) ? modalities.includes('image') : false;
  return {
    ready: vision, reason: vision ? null : 'host-model-no-vision',
    provider: selection.provider, model: selection.model,
    inputModalities: modalities,
  };
}

/** Read-only inspection of local VLM availability (cached by config). */
export async function inspectVlm(cfg = {}, ctx = null) {
  let host = null;
  if (cfg?.vlmPreferHostModel !== false) {
    host = await inspectHostLlmVision(ctx).catch(() => ({ ready: false, reason: 'host-llm-unavailable' }));
  }
  const key = `${cfg?.vlmOllamaUrl ?? ''}|${cfg?.vlmModel ?? ''}|${cfg?.vlmPythonPath ?? ''}|${cfg?.vlmModelPath ?? ''}|${cfg?.vlmPreferHostModel === false ? 'no-host' : `${host?.provider}:${host?.model}:${host?.reason ?? 'ok'}`}`;
  if (probeCache.has(key)) return probeCache.get(key);
  if (host?.ready) {
    const out = {
      ready: true, status: STATUS.OK, engine: 'host-llm', model: host.model, provider: host.provider,
      hint: `Using the configured DSH conversation model ${host.provider}/${host.model} for key-frame descriptions (model-generated, not OCR-grounded; verify before citing). Set vlmPreferHostModel=false to force a local-only model.`,
    };
    probeCache.set(key, out);
    return out;
  }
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
  const reason = host?.reason === 'host-model-no-vision' ? 'host-model-no-vision' : 'no-local-vlm-model';
  const out = {
    ready: false, status: STATUS.UNSUPPORTED, engine: 'none', model: null, reason,
    hostModel: host?.model ?? null,
    hint: reason === 'host-model-no-vision'
      ? `The configured conversation model ${host.provider}/${host.model} does not declare image input (inputModalities=${JSON.stringify(host.inputModalities ?? [])}). Select a vision-capable model in DSH, or run Ollama with a vision model (vlmOllamaUrl/vlmModel), or configure vlmPythonPath + vlmModelPath for a local Qwen2.5-VL. Nothing is downloaded automatically; OCR still handles text in frames.`
      : 'No vision-capable model verified. Optional: use a vision-capable DSH conversation model, run Ollama with a vision model (vlmOllamaUrl/vlmModel), or configure vlmPythonPath + vlmModelPath for a local Qwen2.5-VL. Nothing is downloaded automatically; OCR handles text in frames, not scene semantics.',
  };
  probeCache.set(key, out);
  return out;
}

function mimeFor(p) {
  const ext = path.extname(String(p)).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/jpeg';
}

async function describeWithHostLlm(imagePaths, inspected, ctx, { signal, timeoutMs = 120000 } = {}) {
  const llm = ctx.get('llm');
  const attachments = ctx.get('attachments');
  const results = [];
  for (const p of imagePaths) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 60000));
    const onAbort = () => controller.abort(signal?.reason);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    try {
      const ref = await attachments.saveImage({ data: new Uint8Array(fs.readFileSync(p)), mediaType: mimeFor(p), name: path.basename(p) });
      let text = '';
      const chunks = llm.stream({
        provider: inspected.provider, model: inspected.model, maxTokens: 220,
        messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'image', attachment: ref }] }],
        signal: controller.signal,
      });
      for await (const chunk of chunks) {
        if (chunk?.type === 'text-delta') text += String(chunk.text ?? '');
        if (chunk?.type === 'finish' && chunk.reason?.kind === 'error') throw new Error(chunk.reason?.failure?.message ?? 'llm-error');
      }
      results.push({ path: p, text: text.trim(), confidence: null, engine: 'host-llm', model: inspected.model, sourceKind: 'model-description' });
    } catch (e) {
      results.push({ path: p, text: '', confidence: null, error: String(e?.message ?? e).slice(0, 160) });
    } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
  }
  return { status: results.some((x) => x.text) ? STATUS.OK : STATUS.ERROR, ok: true, engine: 'host-llm', model: inspected.model, provider: inspected.provider, results };
}

/** Describe local frame images through a configured local VLM; never fabricate. */
export async function describeFrames(imagePaths = [], cfg = {}, { ctx = null, signal, timeoutMs = 120000 } = {}) {
  const list = (Array.isArray(imagePaths) ? imagePaths : [imagePaths]).filter((p) => typeof p === 'string' && p !== '');
  const inspected = await inspectVlm(cfg, ctx);
  if (!inspected.ready) return { status: STATUS.UNSUPPORTED, ok: false, reason: inspected.reason, hint: inspected.hint, results: [] };
  if (list.length === 0) return { status: STATUS.EMPTY, ok: false, reason: 'no-images', results: [] };
  if (inspected.engine === 'host-llm') return describeWithHostLlm(list, inspected, ctx, { signal, timeoutMs });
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
        results.push({ path: p, text, confidence: null, engine: 'ollama-vlm', model: inspected.model, sourceKind: 'model-description' });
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
