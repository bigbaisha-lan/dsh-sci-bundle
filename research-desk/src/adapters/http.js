/**
 * Shared HTTP helper for search and retrieval adapters.
 * Zero dependencies; uses global fetch (Node 22+/24). Classifies failures into
 * the unified status vocabulary and never includes credentials in messages.
 *
 * @module @research-desk/adapters/http
 */

import { STATUS } from '../contracts/index.js';
import { resolveProxyUrl, transportRequest, setProxySetting } from './transport.js';

export { setProxySetting };

const UA = 'ResearchDesk/2.0 (+academic evidence ledger; mailto:research-desk@example.invalid)';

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
  const { headers = {}, timeoutMs = 15000, method = 'GET', body, signal } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    // When a proxy is configured (plugin setting or proxy env), use the
    // zero-dependency transport so search/retrieval work even when the host
    // process has no NODE_USE_ENV_PROXY. Without a proxy we keep using the
    // process fetch, which mock-based unit tests can replace.
    let proxyUrl = '';
    try { proxyUrl = await resolveProxyUrl(); } catch { proxyUrl = ''; }
    if (proxyUrl !== '') {
      const raw = await transportRequest(url, {
        method, headers: { 'user-agent': UA, ...headers }, body, timeoutMs, signal,
      });
      const responseHeaders = new Headers();
      for (const [k, v] of Object.entries(raw.headers || {})) {
        if (Array.isArray(v)) { for (const one of v) responseHeaders.append(k, String(one)); }
        else if (v !== undefined) responseHeaders.set(k, String(v));
      }
      const classified = classifyHttp(raw.statusCode, raw.text.slice(0, 500), responseHeaders);
      return { ...classified, httpStatus: raw.statusCode, text: raw.text, headers: responseHeaders, finalUrl: raw.finalUrl || url };
    }
    const response = await fetch(url, {
      method,
      headers: { 'user-agent': UA, ...headers },
      body,
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await response.text();
    const classified = classifyHttp(response.status, text.slice(0, 500), response.headers);
    return {
      ...classified,
      httpStatus: response.status,
      text,
      headers: response.headers,
      finalUrl: response.url || url,
    };
  } catch (error) {
    const isTimeout = error?.name === 'AbortError' || /timeout|aborted/iu.test(String(error?.message ?? ''));
    return {
      status: isTimeout ? STATUS.TIMEOUT : STATUS.ERROR,
      reason: isTimeout ? 'timeout' : 'network',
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
  let res;
  let used = 0;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    res = await fetchText(url, fetchOptions);
    used = attempt;
    if (attempt === attempts || !isRetryable(res) || fetchOptions.signal?.aborted) break;
    const retryAfterMs = Number.isFinite(res.retryAfterSec) && res.retryAfterSec >= 0 ? res.retryAfterSec * 1000 : null;
    const backoff = baseMs * (2 ** (attempt - 1));
    const wait = Math.min(maxMs, Math.max(retryAfterMs ?? 0, backoff));
    await delay(wait, fetchOptions.signal);
    if (fetchOptions.signal?.aborted) break;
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
