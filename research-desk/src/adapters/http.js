/**
 * Shared HTTP helper for search and retrieval adapters.
 * Zero dependencies; uses global fetch (Node 22+/24). Classifies failures into
 * the unified status vocabulary and never includes credentials in messages.
 *
 * @module @research-desk/adapters/http
 */

import { STATUS } from '../contracts/index.js';
import { resolveProxyUrl, transportRequest, setProxySetting } from './transport.js';
import { isPublicHttpUrlShape } from './url-policy.js';

export { setProxySetting };

const UA = 'ArgumentLedger/3.2 (+academic evidence ledger; mailto:research-desk@example.invalid)';
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

async function readResponseText(response, maxBytes) {
  const declared = Number(response.headers?.get?.('content-length') ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw Object.assign(new Error('response-too-large'), { code: 'response-too-large' });
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw Object.assign(new Error('response-too-large'), { code: 'response-too-large' });
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw Object.assign(new Error('response-too-large'), { code: 'response-too-large' });
  return text;
}

/** Map an HTTP status + Retry-After into a unified envelope status. */
export function classifyHttp(status, bodyText = '', headers = {}) {
  const retryAfter = headers?.get?.('retry-after') ?? headers?.['retry-after'] ?? null;
  if (status === 429) {
    const reason = /daily|budget/i.test(bodyText) ? 'daily_budget'
      : /per second|rate limit/i.test(bodyText) ? 'requests_per_second'
        : 'rate_limited';
    return { status: STATUS.RATE_LIMITED, reason, retryAfterSec: parseRetry(retryAfter) };
  }
  if (status === 401 || status === 403) return { status: STATUS.AUTH_REQUIRED, reason: `http_${status}` };
  if (status === 408 || status === 504) return { status: STATUS.TIMEOUT };
  if (status === 404) return { status: STATUS.EMPTY, reason: 'not_found' };
  if (status >= 500) return { status: STATUS.ERROR, reason: `http_${status}` };
  if (status >= 400) return { status: STATUS.BLOCKED, reason: `http_${status}` };
  return { status: STATUS.OK };
}

function parseRetry(value) {
  if (value === null || value === undefined) return undefined;
  const n = Number(value);
  if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  const t = Date.parse(String(value));
  if (Number.isFinite(t)) return Math.max(0, Math.floor((t - Date.now()) / 1000));
  return undefined;
}

/**
 * Fetch one URL as text with a timeout. Never throws for HTTP errors: returns
 * an envelope `{status, httpStatus, text, headers, retryAfterSec, reason}`.
 * Network exceptions map to timeout/error without exposing request headers.
 */
export async function fetchText(url, options = {}) {
  const { headers = {}, timeoutMs = 15000, method = 'GET', body, signal, maxBytes = DEFAULT_MAX_BYTES, allowLoopback = false } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  if (controller.signal.aborted) {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
    return { status: STATUS.ERROR, reason: 'cancelled', message: String(signal?.reason?.message ?? 'aborted').slice(0, 240), text: '', httpStatus: 0 };
  }
  try {
    // When a proxy is configured (plugin setting or proxy env), use the
    // zero-dependency transport so search/retrieval work even when the host
    // process has no NODE_USE_ENV_PROXY. Without a proxy we keep using the
    // process fetch, which mock-based unit tests can replace.
    let proxyUrl = '';
    try { proxyUrl = await resolveProxyUrl(); } catch { proxyUrl = ''; }
    if (proxyUrl !== '') {
      const raw = await transportRequest(url, {
        method, headers: { 'user-agent': UA, ...headers }, body, timeoutMs, signal, maxBytes,
      });
      const responseHeaders = new Headers();
      for (const [k, v] of Object.entries(raw.headers || {})) {
        if (Array.isArray(v)) { for (const one of v) responseHeaders.append(k, String(one)); }
        else if (v !== undefined) responseHeaders.set(k, String(v));
      }
      const classified = classifyHttp(raw.statusCode, raw.text.slice(0, 500), responseHeaders);
      return { ...classified, httpStatus: raw.statusCode, text: raw.text, headers: responseHeaders, finalUrl: raw.finalUrl || url };
    }
    let currentUrl = url;
    let currentMethod = method;
    let currentBody = body;
    let currentHeaders = { 'user-agent': UA, ...headers };
    let response = null;
    for (let hop = 0; hop <= 5; hop += 1) {
      // eslint-disable-next-line no-await-in-loop
      if (!allowLoopback && !isPublicHttpUrlShape(currentUrl)) throw new Error('private-address-blocked');
      // eslint-disable-next-line no-await-in-loop
      response = await fetch(currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        body: currentBody,
        redirect: 'manual',
        signal: controller.signal,
      });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers?.get?.('location');
      if (!location) break;
      if (hop === 5) throw new Error('too-many-redirects');
      const nextUrl = new URL(location, currentUrl).toString();
      if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
        currentHeaders = Object.fromEntries(Object.entries(currentHeaders).filter(([k]) => !/authorization|proxy-authorization|cookie/iu.test(k)));
      }
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET';
        currentBody = undefined;
        delete currentHeaders['content-type'];
        delete currentHeaders['content-length'];
      }
      currentUrl = nextUrl;
    }
    const text = await readResponseText(response, maxBytes);
    if (!allowLoopback && !isPublicHttpUrlShape(response.url || currentUrl)) throw new Error('private-address-blocked');
    const classified = classifyHttp(response.status, text.slice(0, 500), response.headers);
    return {
      ...classified,
      httpStatus: response.status,
      text,
      headers: response.headers,
      finalUrl: response.url || currentUrl,
    };
  } catch (error) {
    const isTimeout = error?.name === 'AbortError' || /timeout|aborted/iu.test(String(error?.message ?? ''));
    const tooLarge = error?.code === 'response-too-large' || /response-too-large/u.test(String(error?.message ?? ''));
    const policy = /private-address-blocked|credentials-in-url-rejected|unsupported-url-scheme|invalid-url|dns-resolution-failed|too-many-redirects/u.test(String(error?.message ?? ''));
    const callerCancelled = signal?.aborted;
    return {
      status: policy || tooLarge ? STATUS.BLOCKED : callerCancelled ? STATUS.ERROR : isTimeout ? STATUS.TIMEOUT : STATUS.ERROR,
      reason: policy ? String(error?.message ?? 'url-policy-blocked') : tooLarge ? 'response-too-large' : callerCancelled ? 'cancelled' : isTimeout ? 'timeout' : 'network',
      message: String(error?.message ?? error).slice(0, 240),
      text: '',
      httpStatus: 0,
    };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function delay(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

function isRetryable(res) {
  if (res.status === STATUS.RATE_LIMITED) return res.reason !== 'daily_budget';
  if (res.status === STATUS.ERROR) {
    return res.httpStatus === 0 || (typeof res.httpStatus === 'number' && res.httpStatus >= 500);
  }
  return false;
}

/**
 * Search-style fetch with bounded retries for transient failures:
 * 429 (except a daily-budget 429), 5xx, and network errors (httpStatus 0).
 * 401/403/404/other 4xx and timeouts are not retried. Retry-After is honored
 * when present, but capped by retryMaxDelayMs so one tool call cannot hang for
 * minutes. `retryAttempts` is the TOTAL number of attempts (default 3).
 */
export async function fetchTextWithRetry(url, options = {}) {
  const {
    retryAttempts = 3, retryBaseMs = 500, retryMaxDelayMs = 5000, ...fetchOptions
  } = options;
  const attempts = Math.min(Math.max(1, Math.floor(Number(retryAttempts) || 3)), 5);
  const baseMs = Math.max(0, Number.isFinite(Number(retryBaseMs)) ? Number(retryBaseMs) : 500);
  const maxMs = Math.max(0, Number.isFinite(Number(retryMaxDelayMs)) ? Number(retryMaxDelayMs) : 5000);
  const totalDeadline = Date.now() + Math.max(0, Number.isFinite(Number(fetchOptions.timeoutMs)) ? Number(fetchOptions.timeoutMs) : 15000) * attempts;
  let res;
  let used = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const remaining = Math.max(1000, totalDeadline - Date.now());
    res = await fetchText(url, { ...fetchOptions, timeoutMs: Math.min(remaining, Number(fetchOptions.timeoutMs) || 15000) });
    used = attempt;
    if (attempt === attempts || !isRetryable(res) || fetchOptions.signal?.aborted) break;
    const retryAfterMs = Number.isFinite(res.retryAfterSec) && res.retryAfterSec >= 0 ? res.retryAfterSec * 1000 : null;
    const backoff = baseMs * (2 ** (attempt - 1));
    const wait = Math.min(maxMs, Math.max(0, totalDeadline - Date.now() - 500), Math.max(retryAfterMs ?? 0, backoff));
    await delay(wait, fetchOptions.signal);
    if (fetchOptions.signal?.aborted || Date.now() >= totalDeadline) break;
  }
  res.attempts = used;
  return res;
}

/** Parse JSON text safely; returns null on failure. */
export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Stable short hash for cache keys and strategy ids (FNV-1a). */
export function shortHash(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Normalise a DOI to bare lower-case form. */
export function normalizeDoi(value) {
  const s = String(value ?? '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, '');
  return /^10\.\d{4,9}\/\S+$/u.test(s) ? s.toLowerCase() : '';
}

export { UA };
