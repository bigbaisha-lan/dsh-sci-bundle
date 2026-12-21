/**
 * Argument Ledger · opt-in user-session retrieval over Chrome DevTools Protocol
 * ============================================================================
 * Reads the VISIBLE TEXT of a page the user has opened in their own browser.
 * It never reads cookies, passwords, form values or storage, never bypasses a
 * login wall/captcha, and never clicks or types. Default deny: the target
 * page's host must be listed in `cdpAllowHosts`. The endpoint is local only
 * (http://127.0.0.1:<port>).
 *
 * @module @research-desk/adapters/cdp
 */

import { STATUS } from '../contracts/index.js';

/** The allowlist key for a URL: its hostname (or scheme for hostless URLs). */
export function hostKey(url) {
  try {
    const u = new URL(url);
    return (u.hostname || u.protocol).toLowerCase();
  } catch {
    return '';
  }
}

/** True when a URL's host is explicitly allowed. No wildcard, no subdomain match. */
export function hostAllowed(url, allowHosts) {
  const key = hostKey(url);
  if (key === '') return false;
  return (Array.isArray(allowHosts) ? allowHosts : []).some((h) => String(h).toLowerCase() === key);
}

/**
 * Choose a CDP page target for `url`. Exact URL match first, then (when no
 * URL is given) the first page on an allowed host. Targets are never selected
 * by title or by reading page bodies.
 */
export function selectTarget(targets, { url, allowHosts }) {
  const pages = (Array.isArray(targets) ? targets : []).filter((t) => t?.type === 'page' && typeof t.webSocketDebuggerUrl === 'string');
  if (typeof url === 'string' && url !== '') {
    const wanted = url.replace(/\/+$/u, '');
    const exact = pages.find((t) => String(t.url ?? '').replace(/\/+$/u, '') === wanted);
    if (exact !== undefined) return { target: exact, reason: 'exact-url' };
    const sameHost = pages.filter((t) => hostKey(t.url) === hostKey(url) && hostAllowed(t.url, allowHosts));
    if (sameHost.length > 0) {
      return { target: sameHost[0], reason: 'same-host-tab', note: `No tab open at the exact URL; reading the open tab ${sameHost[0].url}.` };
    }
    return { target: null, reason: 'no-matching-tab' };
  }
  const allowed = pages.find((t) => hostAllowed(t.url, allowHosts));
  return allowed === undefined ? { target: null, reason: 'no-allowed-tab' } : { target: allowed, reason: 'first-allowed-tab' };
}

async function fetchJson(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return { ok: false, httpStatus: response.status };
    return { ok: true, data: await response.json() };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}

/** Probe the local endpoint (no page content is read). */
export async function probeCdp({ port, allowHosts = [], timeoutMs = 800 } = {}) {
  const p = Number(port);
  if (!Number.isInteger(p) || p <= 0) return { status: STATUS.UNSUPPORTED, missing: ['cdp-port'] };
  if (!Array.isArray(allowHosts) || allowHosts.length === 0) {
    return { status: STATUS.UNSUPPORTED, missing: ['cdp-opt-in'], hint: 'Set cdpAllowHosts to the exact host(s) you want to allow.' };
  }
  const version = await fetchJson(`http://127.0.0.1:${p}/json/version`, timeoutMs);
  if (!version.ok) {
    return { status: STATUS.UNSUPPORTED, missing: ['cdp-endpoint'], hint: `No DevTools endpoint on 127.0.0.1:${p}. Start Edge with --remote-debugging-port=${p} and log in yourself.` };
  }
  const list = await fetchJson(`http://127.0.0.1:${p}/json/list`, timeoutMs);
  const targets = list.ok && Array.isArray(list.data) ? list.data.filter((t) => t?.type === 'page') : [];
  const allowed = targets.filter((t) => hostAllowed(t.url, allowHosts));
  return {
    status: allowed.length > 0 ? STATUS.OK : STATUS.UNSUPPORTED,
    port: p,
    browser: version.data?.Browser ?? null,
    targets: targets.length,
    allowedTargets: allowed.length,
    ...(allowed.length === 0 ? { missing: ['allowed-tab-open'], hint: 'Open a page on an allowed host in that browser window.' } : {}),
  };
}

/** Read visible text from one CDP page target over a short-lived WebSocket. */
export function readVisibleText(wsUrl, { timeoutMs = 12000, maxChars = 30000 } = {}) {
  return new Promise((resolve) => {
    if (typeof WebSocket !== 'function') {
      resolve({ status: STATUS.UNSUPPORTED, reason: 'no-websocket-global' });
      return;
    }
    let socket;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket?.close(); } catch { /* ignore */ }
      resolve(result);
    };
    const timer = setTimeout(() => finish({ status: STATUS.TIMEOUT, reason: 'cdp-timeout' }), timeoutMs);
    try {
      socket = new WebSocket(wsUrl);
    } catch (error) {
      finish({ status: STATUS.ERROR, reason: 'websocket-open-failed', detail: String(error?.message ?? error).slice(0, 160) });
      return;
    }
    socket.addEventListener('open', () => {
      const expression = `(() => ({ title: document.title || '', url: location.href, text: (document.body ? document.body.innerText : '') || '' }))()`;
      socket.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, returnByValue: true, awaitPromise: false },
      }));
    });
    socket.addEventListener('message', (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      if (message.id !== 1) return;
      if (message.error !== undefined) {
        finish({ status: STATUS.ERROR, reason: 'cdp-evaluate-error', detail: String(message.error?.message ?? '').slice(0, 200) });
        return;
      }
      const value = message.result?.result?.value;
      if (value === null || typeof value !== 'object') {
        finish({ status: STATUS.ERROR, reason: 'cdp-empty-result' });
        return;
      }
      const rawText = String(value.text ?? '');
      const text = rawText.slice(0, maxChars);
      finish({
        status: STATUS.OK,
        url: String(value.url ?? ''),
        title: String(value.title ?? ''),
        text,
        chars: rawText.length,
        truncated: rawText.length > text.length,
      });
    });
    socket.addEventListener('error', () => finish({ status: STATUS.ERROR, reason: 'cdp-socket-error' }));
    socket.addEventListener('close', () => finish({ status: STATUS.ERROR, reason: 'cdp-closed-before-result' }));
  });
}

/**
 * Retrieve one public URL through the user's logged-in browser tab.
 * @returns {{ item: object }} a RetrievedItem, or a failed item with a clear status.
 */
export async function retrieveViaCdp(url, { port, allowHosts, timeoutMs = 12000 } = {}) {
  const platform = 'web';
  const p = Number(port);
  if (!Number.isInteger(p) || p <= 0 || !Array.isArray(allowHosts) || allowHosts.length === 0) {
    return {
      status: STATUS.UNSUPPORTED,
      reason: 'cdp-not-configured',
      item: failed(platform, url, { status: STATUS.UNSUPPORTED, reason: 'cdp-not-configured', missing: ['cdp-opt-in'], notes: ['User-session CDP is opt-in: set cdpPort and cdpAllowHosts, then open the page yourself in that browser.'] }),
    };
  }
  if (!hostAllowed(url, allowHosts)) {
    return {
      status: STATUS.BLOCKED,
      reason: 'host-not-allowed',
      item: failed(platform, url, { status: STATUS.BLOCKED, reason: 'host-not-allowed', missing: [], notes: [`Host "${hostKey(url)}" is not in cdpAllowHosts. Add it explicitly if you want this page read.`] }),
    };
  }
  const list = await fetchJson(`http://127.0.0.1:${p}/json/list`, Math.min(timeoutMs, 2000));
  if (!list.ok) {
    return {
      status: STATUS.UNSUPPORTED,
      reason: 'cdp-unreachable',
      item: failed(platform, url, { status: STATUS.UNSUPPORTED, reason: 'cdp-unreachable', missing: ['cdp-endpoint'], notes: [`No DevTools endpoint on 127.0.0.1:${p}. Start Edge with --remote-debugging-port=${p}; this plugin does not start or log in to a browser.`] }),
    };
  }
  const targets = Array.isArray(list.data) ? list.data : [];
  const anySameUrl = targets.some((t) => t?.type === 'page' && String(t.url ?? '').replace(/\/+$/u, '') === url.replace(/\/+$/u, ''));
  if (!anySameUrl) {
    const sameHost = targets.filter((t) => t?.type === 'page' && hostKey(t.url) === hostKey(url));
    if (sameHost.length === 0) {
      return {
        status: STATUS.LOGIN_REQUIRED,
        reason: 'no-open-tab',
        item: failed(platform, url, { status: STATUS.LOGIN_REQUIRED, reason: 'no-open-tab', missing: ['user-session'], notes: ['Open the exact page in the opted-in browser window and log in yourself, then ask again. No tab was clicked or navigated by this plugin.'] }),
      };
    }
  }
  const selection = selectTarget(targets, { url, allowHosts });
  if (selection.target === null) {
    return {
      status: STATUS.BLOCKED,
      reason: selection.reason,
      item: failed(platform, url, { status: STATUS.BLOCKED, reason: selection.reason, missing: [], notes: ['No open page on an allowed host matched this URL.'] }),
    };
  }
  const read = await readVisibleText(selection.target.webSocketDebuggerUrl, { timeoutMs });
  if (read.status !== STATUS.OK) {
    return {
      status: read.status,
      reason: read.reason,
      item: failed(platform, url, { status: read.status, reason: read.reason, missing: [], notes: ['CDP read failed; no page text was captured.'] }),
    };
  }
  const notes = [
    'Read-only: this is the visible text (document.body.innerText) of a page the user opened in their own browser.',
    ...(selection.note ? [selection.note] : []),
    ...(read.text.trim() === '' ? ['The page had no visible text; it may be canvas/SVG or still loading.'] : []),
  ];
  return {
    status: read.text.trim() === '' ? STATUS.PARTIAL : STATUS.OK,
    reason: null,
    item: {
      platform,
      kind: 'page',
      url,
      canonicalUrl: read.url || selection.target.url || url,
      title: read.title || selection.target.title || '',
      author: undefined,
      publishedAt: undefined,
      fetchedAt: new Date().toISOString(),
      via: { method: 'cdp-visible-text', provider: 'user-session', endpoint: `http://127.0.0.1:${p}`, session: 'user-session' },
      content: { kind: 'text', text: read.text, truncated: read.truncated === true, chars: read.chars ?? read.text.length },
      provenanceGrade: 'user-session-visible',
      rights: 'user-visible-content',
      capability: { status: read.text.trim() === '' ? STATUS.PARTIAL : STATUS.OK, missing: [], notes },
    },
  };
}

function failed(platform, url, capability) {
  return {
    platform,
    kind: 'page',
    url,
    canonicalUrl: url,
    title: '',
    fetchedAt: new Date().toISOString(),
    via: { method: 'none', provider: 'cdp', session: 'user-session' },
    content: { kind: 'text', truncated: false, chars: 0 },
    provenanceGrade: 'user-session-visible',
    capability,
  };
}
