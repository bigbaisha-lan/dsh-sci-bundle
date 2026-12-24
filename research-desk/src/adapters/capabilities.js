/**
 * Argument Ledger · capability probes (no network, no mutation)
 * ============================================================================
 * Each probe answers "is this available on this machine right now" without
 * calling the network or installing anything. Statuses use the unified
 * retrieval vocabulary from contracts.
 *
 * @module @research-desk/adapters/capabilities
 */

import fs from 'node:fs';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';
import { zoteroDbInfo } from './zotero-db.js';
import { canonicalAsrMode, inspectLocalAsr } from './asr-faster-whisper.js';
import { inspectWorkBrowser } from './browser-broker.js';
import { runChild, minimalChildEnv } from './process-utils.js';
import { resolveProxyUrl } from './transport.js';
import { ANONYMOUS_FIRST, SESSION_FIRST } from './ytdlp-channel.js';
import { inspectOcr } from './ocr.js';
import { platformHealthSnapshot } from './session-health.js';
import { inspectAligner } from './alignment.js';
import { inspectVlm } from './vlm.js';

async function tryBin(name, args = ['--version']) {
  const r = await runChild(name, args, { timeoutMs: 4000, env: minimalChildEnv(), maxStderr: 256 });
  return r.code === 0
    ? { ok: true, version: String(r.stdout).trim().split(/\r?\n/u)[0] ?? '' }
    : { ok: false, error: String(r.stderr ?? '').slice(0, 160) };
}

async function pythonProbe() {
  const candidates = ['python', 'python3', 'py'];
  for (const bin of candidates) {
    try {
      const r = await runChild(bin, ['-c', 'import sys; print(sys.version.split()[0])'], { timeoutMs: 5000, env: minimalChildEnv() });
      if (r.code !== 0) continue;
      const version = String(r.stdout).trim();
      const check = await runChild(bin, ['-c', 'import importlib.util as u; print(",".join(n for n in ["fitz","yt_dlp","numpy"] if u.find_spec(n)))'], { timeoutMs: 8000, env: minimalChildEnv() });
      const modules = check.code === 0 ? String(check.stdout).trim().split(',').filter(Boolean) : [];
      return { ok: true, path: bin, version, modules };
    } catch { /* try next */ }
  }
  return { ok: false };
}

async function imageioFfmpeg(py) {
  try {
    // imageio_ffmpeg ships a bundled binary; the path is discoverable via python.
    if (!py.ok) return null;
    const r = await runChild(py.path, ['-c', 'import importlib.util as u; s=u.find_spec("imageio_ffmpeg"); print(s.origin if s else "")'], { timeoutMs: 8000, env: minimalChildEnv() });
    const origin = String(r.stdout).trim();
    if (origin === '') return null;
    return { found: true, note: 'imageio_ffmpeg available via python', origin };
  } catch {
    return null;
  }
}

/** Probe host tools the free-search plugin may have registered. */
function hostTools(ctx, scope) {
  const tools = ctx?.get?.('tools');
  const names = ['web_search', 'web_fetch', 'platform_search', 'domain_search', 'multi_search', 'advanced_search', 'paper_search', 'scholar_fulltext', 'scholar_citations', 'research', 'cache_search'];
  const out = {};
  for (const name of names) {
    let present = false;
    try {
      const def = tools !== undefined && typeof tools.get === 'function' ? tools.get(name, scope) : undefined;
      present = typeof def?.execute === 'function';
    } catch { present = false; }
    out[name] = present ? { status: STATUS.OK } : { status: STATUS.UNSUPPORTED, missing: ['host-tool'] };
  }
  return out;
}

/**
 * Probe all capabilities. Async for a uniform call signature.
 * @param {{ ctx?: any, cfg?: any }} options
 */
export async function probeCapabilities({ ctx, cfg, scope } = {}) {
  const caps = {};

  const ffmpeg = await tryBin('ffmpeg', ['-version']);
  if (ffmpeg.ok) {
    caps.ffmpeg = { status: STATUS.OK, path: 'ffmpeg', version: ffmpeg.version };
  } else {
    const py = await pythonProbe();
    const bundled = await imageioFfmpeg(py);
    caps.ffmpeg = bundled !== null
      ? { status: STATUS.OK, path: 'imageio_ffmpeg', hint: bundled.note }
      : { status: STATUS.UNSUPPORTED, missing: ['ffmpeg'], hint: 'Install ffmpeg or imageio_ffmpeg; video frame extraction will be skipped.' };
    caps.python = py.ok
      ? { status: STATUS.OK, path: py.path, version: py.version }
      : { status: STATUS.UNSUPPORTED, missing: ['python'] };
    caps.pymupdf = py.ok && py.modules.includes('fitz')
      ? { status: STATUS.OK, path: py.path }
      : { status: STATUS.UNSUPPORTED, missing: ['python', 'fitz'], hint: 'Install PyMuPDF for PDF TOC extraction.' };
  }

  const ytdlp = await tryBin('yt-dlp', ['--version']);
  caps.ytdlp = ytdlp.ok
    ? { status: STATUS.OK, path: 'yt-dlp', version: ytdlp.version }
    : { status: STATUS.UNSUPPORTED, missing: ['yt-dlp'], hint: 'Optional: metadata and subtitles for sites without public endpoints.' };

  if (!caps.python) {
    const py = await pythonProbe();
    caps.python = py.ok
      ? { status: STATUS.OK, path: py.path, version: py.version }
      : { status: STATUS.UNSUPPORTED, missing: ['python'] };
    caps.pymupdf = py.ok && py.modules.includes('fitz')
      ? { status: STATUS.OK, path: py.path }
      : { status: STATUS.UNSUPPORTED, missing: ['python', 'fitz'] };
  }

  // OCR / VLM: not available locally unless the host exposes something we can see; never claim it.
  const ocr = inspectOcr(cfg ?? {});
  caps.ocr = ocr.ready
    ? { status: STATUS.OK, engine: ocr.engine, version: ocr.version ?? null, pythonPath: ocr.python, hint: ocr.hint }
    : { status: STATUS.UNSUPPORTED, missing: ['ocr'], reason: ocr.reason, hint: ocr.hint };
  caps.vlm = await inspectVlm(cfg ?? {}, ctx).catch((error) => ({ ready: false, status: STATUS.ERROR, reason: String(error?.message ?? error).slice(0, 120) }));
  caps.alignment = inspectAligner(cfg ?? {});

  // Read-only access-channel preflight (no platform requests). Documents the
  // anti-bot / geo / DOM resilience rules active in this installation.
  const proxy = await resolveProxyUrl().catch(() => '');
  caps.accessPolicy = {
    status: STATUS.OK,
    proxy: proxy ? 'configured' : 'direct',
    anonymousFirst: [...ANONYMOUS_FIRST],
    sessionFirst: [...SESSION_FIRST],
    circuitBreaker: 'captcha / geo_blocked / rate_limited gates are terminal; at most 2 compliant yt-dlp cookie channels; no client/credential rotation',
    domResilience: 'business-ready signal wait + expand visible controls + platform selector / structured-data / denoised semantic fallback + relevance gate',
    hint: 'Verified by node research/probes/platform-round.mjs each round; site-side gates stay explicit and recoverable.',
  };

  // ASR: report read-only facts for both explicit local backends. Host
  // Transcript has no timestamps; faster-whisper is probed without loading the
  // model or transcribing. Neither probe downloads/prepares anything.
  const speech = ctx?.get?.('speechToText');
  let speechProviders = [];
  try { speechProviders = typeof speech?.listProviders === 'function' ? speech.listProviders() : []; } catch { speechProviders = []; }
  let speechSnapshot = null;
  try { speechSnapshot = typeof speech?.snapshot === 'function' ? speech.snapshot() : null; } catch { speechSnapshot = null; }
  let speechCatalog = null;
  try {
    const speechController = ctx?.get?.('speechController');
    if (speechController && typeof speechController.catalog === 'function') speechCatalog = speechController.catalog();
  } catch { speechCatalog = null; }
  if (speechCatalog && typeof speechCatalog.then === 'function') {
    speechCatalog.catch(() => {});
    speechCatalog = null;
  }
  const providerViews = Array.isArray(speechSnapshot?.providers) ? speechSnapshot.providers : [];
  const providerInfo = providerViews.length > 0 ? providerViews : (Array.isArray(speechProviders) ? speechProviders : []);
  const providerSummary = providerInfo.map((p) => ({
    id: String(p.id ?? ''),
    name: String(p.name ?? p.id ?? ''),
    location: p.location ?? null,
    languages: Array.isArray(p.languages) ? p.languages.map(String) : [],
    preparation: p.preparation?.phase ?? null,
    setupEstimate: p.setupEstimate ?? null,
    downloadSources: Array.isArray(p.downloadSources) ? p.downloadSources.length : undefined,
  }));
  const catalogLimits = speechCatalog && typeof speechCatalog === 'object' && speechCatalog.maxAudioBytes !== undefined
    ? {
      maxAudioBytes: speechCatalog.maxAudioBytes ?? null,
      maxDurationSeconds: speechCatalog.maxDurationSeconds ?? null,
      selection: speechCatalog.selection ?? null,
    }
    : null;
  const asrMode = canonicalAsrMode(cfg?.asr);
  const localProviders = providerSummary.filter((p) => p.location === 'host-local' || p.id === 'sensevoice-local');
  const readyLocal = localProviders.find((p) => p.preparation === 'ready');
  const providerListText = providerSummary.length > 0
    ? providerSummary.map((p) => {
      const est = p.setupEstimate && typeof p.setupEstimate === 'object'
        ? `; setup disk=${(Number(p.setupEstimate.recommendedDiskBytes) / 1048576).toFixed(0)}MiB mem=${(Number(p.setupEstimate.expectedMemoryBytes) / 1048576).toFixed(0)}MiB ${p.setupEstimate.minimumMinutes}-${p.setupEstimate.maximumMinutes}min`
        : '';
      return `${p.id} [${p.location ?? '?'}${p.preparation ? `; ${p.preparation}` : ''}; ${p.languages.join('/') || 'lang?'}${est}]`;
    }).join('; ')
    : 'none';
  caps.asrHost = {
    status: asrMode !== 'host' ? STATUS.UNSUPPORTED
      : readyLocal ? STATUS.OK : localProviders.length > 0 ? STATUS.PARTIAL : STATUS.UNSUPPORTED,
    ...(asrMode === 'off' ? { missing: ['asr-disabled'] } : {}),
    ...(asrMode === 'endpoint' ? { missing: ['asr-endpoint-not-implemented'] } : {}),
    ...(asrMode === 'faster-whisper' ? { missing: ['asr-host-not-selected'] } : {}),
    ...(asrMode === 'host' && !readyLocal ? { missing: [localProviders.length > 0 ? 'host-asr-provider-not-ready' : 'no-host-local-provider'] } : {}),
    mode: asrMode,
    ...(providerSummary.length > 0 ? { providers: providerSummary } : {}),
    ...(catalogLimits !== null ? { limits: catalogLimits } : {}),
    hint: asrMode === 'off'
      ? `ASR is disabled by this configuration (asr=off). Enable with asr=host (coarse host-local) or asr=faster-whisper/local (local Python worker). Host providers: ${providerListText}. Host timestamps are 45s chunk boundaries, not word-level.`
      : asrMode === 'endpoint'
        ? 'asr=endpoint is not implemented; use asr=host or asr=faster-whisper, or keep captions/user transcripts.'
        : asrMode === 'faster-whisper'
          ? `asr=faster-whisper is active; the host provider branch is not selected. Host providers: ${providerListText}.`
          : readyLocal
            ? `Host ASR fallback enabled (asr=host); ready local provider ${readyLocal.id}. Machine transcript only, chunk-boundary timestamps (45s); verify names/numbers and do not treat it as word-level precision.`
            : `Host ASR fallback is configured (asr=host) but no host-local provider is ready. Local: ${localProviders.map((p) => `${p.id} [${p.preparation ?? '?'}]`).join(', ') || 'none'}. Prepare/load the provider in DSH speech settings first; no audio is sent until it is ready.`,
  };
  const localInspect = inspectLocalAsr(cfg ?? {});
  const localEnabled = asrMode === 'faster-whisper';
  const localMissing = localEnabled
    ? localInspect.missing
    : [...new Set([...(localInspect.missing ?? []), 'asr-local-not-enabled'])];
  caps.asrLocal = {
    ...localInspect,
    machineReady: localInspect.ready,
    ready: localEnabled && localInspect.ready,
    status: localEnabled ? localInspect.status : STATUS.UNSUPPORTED,
    reason: localEnabled ? localInspect.reason : 'asr-local-not-enabled',
    missing: localMissing,
    hint: !localEnabled
      ? `Local faster-whisper is not enabled in this configuration: set asr=faster-whisper (alias local) and configure asrPythonPath/asrModelPath. Machine readiness right now: ${localInspect.ready ? 'ready' : localInspect.reason}. No model is downloaded automatically.`
      : localInspect.ready
        ? `Local faster-whisper enabled; model ${localInspect.model} (${localInspect.engineVersion}). Words are reported only when emitted by the engine; VAD is always on. Subtitles still win over ASR.`
        : `asr=faster-whisper is configured but not ready (${localInspect.reason}). Configure an isolated Python with faster-whisper at asrPythonPath and a local CTranslate2 model directory at asrModelPath (see docs/ASR-SETUP.md); nothing was downloaded or transcribed.`,
  };

  // Legacy opt-in CDP: config only (no socket probing to avoid noise).
  caps.cdp = (cfg?.cdpPort > 0 && Array.isArray(cfg?.cdpAllowHosts) && cfg.cdpAllowHosts.length > 0)
    ? { status: 'configured', port: cfg.cdpPort, hosts: cfg.cdpAllowHosts, hint: 'Legacy path configured; reachability is checked only when actually used.' }
    : { status: STATUS.UNSUPPORTED, missing: ['cdp-opt-in'], hint: 'Start Edge with --remote-debugging-port and list allowed hosts in cdpAllowHosts.' };
  // v3 dedicated work browser: static config summary; live process/login state
  // is checked by rd_retrieve(mode=session/platform), not by this read-only probe.
  const browserOn = cfg?.browserAccess !== false;
  caps.workBrowser = browserOn
    ? { status: 'configured', autoLaunch: cfg?.browserAutoLaunch !== false, headless: cfg?.browserHeadless === true,
        live: await inspectWorkBrowser(cfg).catch((error) => ({ status: STATUS.ERROR, reason: String(error?.message ?? error).slice(0, 120) })),
        hint: 'Dedicated Edge profile (default <DSH_HOME>/argument-ledger/work-browser). live reports endpoint/marker; platformHealth reports login-cookie state (names only).' }
    : { status: STATUS.UNSUPPORTED, missing: ['browser-access-disabled'], hint: 'browserAccess is false in plugin config.' };
  caps.platformHealth = browserOn
    ? await platformHealthSnapshot(cfg).catch((error) => ({ status: STATUS.ERROR, reason: String(error?.message ?? error).slice(0, 120) }))
    : { status: STATUS.UNSUPPORTED, missing: ['browser-access-disabled'], hint: 'browserAccess is false in plugin config.' };

  // Zotero local API: short local probe; no Zotero window is opened here.
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 700);
    let reachable = false;
    try {
      const res = await fetch('http://127.0.0.1:23119/api/users/0/collections?limit=1', { signal: controller.signal });
      reachable = res.status === 200;
    } finally { clearTimeout(timer); }
    if (reachable) {
      caps.zotero = { status: STATUS.OK, path: 'http://127.0.0.1:23119', hint: 'Read-only via rd_library_find(source=zotero).' };
    } else {
      const db = zoteroDbInfo({ dataDir: cfg?.zoteroDataDir });
      caps.zotero = db.exists
        ? { status: STATUS.OK, path: db.dbPath, hint: 'Local API unreachable; read-only DB-copy fallback available via rd_library_find(source=zotero).' }
        : { status: STATUS.UNSUPPORTED, missing: ['zotero-local-api'], hint: 'Start Zotero and enable Settings → Advanced → Allow other applications on this computer to communicate with Zotero.' };
    }
  } catch {
    const db = zoteroDbInfo({ dataDir: cfg?.zoteroDataDir });
    caps.zotero = db.exists
      ? { status: STATUS.OK, path: db.dbPath, hint: 'Local API unreachable; read-only DB-copy fallback available via rd_library_find(source=zotero).' }
      : { status: STATUS.UNSUPPORTED, missing: ['zotero-local-api'], hint: 'Zotero local API is not reachable (Zotero not running or access disabled).' };
  }

  caps.hostTools = hostTools(ctx, scope);
  return caps;
}
