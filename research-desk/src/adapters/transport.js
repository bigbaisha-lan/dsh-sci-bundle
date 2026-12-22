/**
 * Zero-dependency HTTP transport with optional HTTP(S) proxy support.
 *
 * Node's global fetch ignores conventional proxy environment variables unless
 * the process is started with NODE_USE_ENV_PROXY=1. In DeepSeek Harness host
 * plugins the environment often has no proxy variables even when the user has
 * a local proxy, so network adapters need their own small transport.
 *
 * Rules:
 *  - Never log credentials embedded in a proxy URL.
 *  - Reject non-http(s) URLs and URLs with embedded credentials.
 *  - Only follow up to 5 redirects; strip auth headers on cross-origin hops.
 *  - No magic global patching: proxy setting comes from plugin config
 *    (`proxy`) or, when unset, environment variables.
 *
 * @module @research-desk/adapters/transport
 */
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import zlib from 'node:zlib';

const MAX_REDIRECTS = 5;
const LOCAL_PROXY_PORTS = [7897, 7890, 10809, 1080];

let proxySetting = ''; // '' = env only, 'auto' = env + reachable local proxy, or explicit URL
let autoCache = null;

export function setProxySetting(value) {
  proxySetting = typeof value === 'string' ? value.trim() : '';
  autoCache = null;
}

export function getProxySetting() {
  return proxySetting;
}

function redactProxy(value) {
  return String(value ?? '').replace(/\/\/[^/@]*@/u, '//***@');
}

function normalizeProxyUrl(raw) {
  let s = String(raw ?? '').trim();
  if (s === '') return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//iu.test(s)) s = `http://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString().replace(/\/$/u, '');
  } catch {
    return '';
  }
}

function probePort(port, timeoutMs = 250) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

/** Resolve the proxy to use, or '' for direct. */
export async function resolveProxyUrl({ allowAuto = true } = {}) {
  if (proxySetting !== '' && proxySetting !== 'auto') {
    const explicit = normalizeProxyUrl(proxySetting);
    if (explicit !== '') return explicit;
  }

  const envRaw = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy
    || process.env.HTTP_PROXY || process.env.http_proxy || '';
  const envUrl = normalizeProxyUrl(envRaw);
  if (envUrl !== '') return envUrl;

  if (!allowAuto) return '';
  if (proxySetting === 'auto') {
    if (autoCache !== null) return autoCache;
    for (const port of LOCAL_PROXY_PORTS) {
      // eslint-disable-next-line no-await-in-loop
      if (await probePort(port)) {
        autoCache = `http://127.0.0.1:${port}`;
        return autoCache;
      }
    }
    autoCache = '';
    return '';
  }
  return '';
}

function proxyAuthHeader(proxyUrl) {
  const u = new URL(proxyUrl);
  if (!u.username && !u.password) return '';
  const raw = `${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`;
  return `Basic ${Buffer.from(raw).toString('base64')}`;
}

function connectTunnel(proxyUrl, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    const p = new URL(proxyUrl);
    const headers = { host: `${targetHost}:${targetPort}` };
    const auth = proxyAuthHeader(proxyUrl);
    if (auth) headers['proxy-authorization'] = auth;
    const req = http.request({
      host: p.hostname,
      port: Number(p.port || 80),
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers,
      timeout: timeoutMs,
    });
    req.once('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        reject(new Error(`proxy CONNECT failed (HTTP ${res.statusCode})`));
        return;
      }
      resolve(socket);
    });
    req.once('timeout', () => { req.destroy(new Error('proxy-connect-timeout')); });
    req.once('error', reject);
    req.end();
  });
}

function tlsOverSocket(socket, host, timeoutMs) {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({ socket, servername: host, rejectUnauthorized: true, ALPNProtocols: ['http/1.1'] });
    const timer = setTimeout(() => {
      tlsSocket.destroy();
      reject(new Error('tls-timeout'));
    }, timeoutMs);
    tlsSocket.once('secureConnect', () => { clearTimeout(timer); resolve(tlsSocket); });
    tlsSocket.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
}

function decodeBody(buffer, encoding) {
  const enc = String(encoding ?? '').toLowerCase();
  try {
    if (enc.includes('br')) return zlib.brotliDecompressSync(buffer);
    if (enc.includes('gzip')) return zlib.gunzipSync(buffer);
    if (enc.includes('deflate')) return zlib.inflateSync(buffer);
    return buffer;
  } catch {
    return buffer;
  }
}

function rawRequestOnce(target, { method = 'GET', headers = {}, body, timeoutMs, signal, proxyUrl, maxBytes = 8 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const isHttps = u.protocol === 'https:';
    if (!isHttps && u.protocol !== 'http:') { reject(new Error('unsupported-protocol')); return; }
    if (u.username || u.password) { reject(new Error('credentials-in-url-rejected')); return; }
    const requestHeaders = {
      'accept-encoding': 'gzip, deflate, br',
      'user-agent': 'ArgumentLedger/3.0 (+local evidence ledger)',
      ...headers,
    };
    if (body !== undefined && requestHeaders['content-length'] === undefined && !Buffer.isBuffer(body) && typeof body === 'string') {
      requestHeaders['content-length'] = Buffer.byteLength(body);
    }
    let settled = false;
    let req = null;
    let tlsSocket = null;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { tlsSocket?.destroy(); } catch { /* ignore */ }
      reject(error);
    };
    const onAbort = () => { try { req?.destroy(new Error('aborted')); } catch { /* ignore */ } fail(new Error('aborted')); };
    const timer = setTimeout(() => { try { req?.destroy(new Error('timeout')); } catch { /* ignore */ } fail(new Error('timeout')); }, timeoutMs);
    if (signal?.aborted) { fail(new Error('aborted')); return; }
    signal?.addEventListener('abort', onAbort, { once: true });

    (async () => {
      try {
        let options;
        if (proxyUrl) {
          const p = new URL(proxyUrl);
          if (!isHttps) {
            const proxyHeaders = { ...requestHeaders, host: u.host };
            const auth = proxyAuthHeader(proxyUrl);
            if (auth) proxyHeaders['proxy-authorization'] = auth;
            options = {
              host: p.hostname,
              port: Number(p.port || 80),
              method,
              path: target,
              headers: proxyHeaders,
            };
            req = http.request(options);
          } else {
            const socket = await connectTunnel(proxyUrl, u.hostname, Number(u.port || 443), timeoutMs);
            if (settled) { socket.destroy(); return; }
            tlsSocket = await tlsOverSocket(socket, u.hostname, timeoutMs);
            if (settled) { tlsSocket.destroy(); return; }
            options = {
              host: u.hostname,
              port: Number(u.port || 443),
              method,
              path: `${u.pathname}${u.search}`,
              headers: { ...requestHeaders, host: u.host },
              createConnection: () => tlsSocket,
              agent: false,
            };
            req = https.request(options);
          }
        } else {
          const lib = isHttps ? https : http;
          options = {
            host: u.hostname,
            port: Number(u.port || (isHttps ? 443 : 80)),
            method,
            path: `${u.pathname}${u.search}`,
            headers: { ...requestHeaders, host: u.host },
          };
          req = lib.request(options);
        }
        const chunks = [];
        let total = 0;
        req.on('response', (res) => {
          res.on('data', (chunk) => {
            total += chunk.length;
            if (total > maxBytes) {
              req.destroy(new Error('response-too-large'));
              fail(new Error('response-too-large'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            if (settled) return;
            settled = true;
            cleanup();
            const buf = decodeBody(Buffer.concat(chunks), res.headers['content-encoding']);
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: res.headers,
              rawBuffer: buf,
              location: res.headers.location,
            });
            try { tlsSocket?.destroy(); } catch { /* ignore */ }
          });
          res.on('error', fail);
        });
        req.on('error', fail);
        if (body !== undefined) req.write(body);
        req.end();
      } catch (error) {
        fail(error);
      }
    })();
  });
}

/**
 * Perform an HTTP request (with proxy fallback) and return the raw envelope:
 * {statusCode, headers, text, buffer, finalUrl} or throw on network error.
 */
export async function transportRequest(url, options = {}) {
  const {
    method = 'GET', headers = {}, body, timeoutMs = 15000, signal,
    proxyUrl, maxBytes, maxRedirects = MAX_REDIRECTS,
  } = options;
  const selectedProxy = proxyUrl !== undefined ? normalizeProxyUrl(proxyUrl) : await resolveProxyUrl();
  let currentUrl = String(url);
  let currentMethod = method;
  let currentBody = body;
  let currentHeaders = { ...headers };
  let redirects = 0;
  for (;;) {
    let res;
    try {
      res = await rawRequestOnce(currentUrl, {
        method: currentMethod, headers: currentHeaders, body: currentBody,
        timeoutMs, signal, proxyUrl: selectedProxy, maxBytes,
      });
    } catch (error) {
      if (selectedProxy === '' && proxyUrl === undefined && !signal?.aborted) {
        // Direct attempt failed: if auto probing is allowed, try a detected local proxy once.
        const fallbackProxy = proxySetting === '' ? await resolveProxyUrl({ allowAuto: false }) : '';
        if (fallbackProxy === '') throw error;
        res = await rawRequestOnce(currentUrl, {
          method: currentMethod, headers: currentHeaders, body: currentBody,
          timeoutMs, signal, proxyUrl: fallbackProxy, maxBytes,
        });
      } else {
        throw error;
      }
    }
    const status = res.statusCode;
    if ([301, 302, 303, 307, 308].includes(status) && res.location) {
      if (redirects >= maxRedirects) throw new Error('too-many-redirects');
      redirects += 1;
      const nextUrl = new URL(res.location, currentUrl).toString();
      // Strip auth on cross-origin redirects.
      if (new URL(nextUrl).origin !== new URL(currentUrl).origin) {
        currentHeaders = Object.fromEntries(Object.entries(currentHeaders).filter(([k]) => !/authorization|proxy-authorization|cookie/iu.test(k)));
      }
      if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET';
        currentBody = undefined;
        delete currentHeaders['content-type'];
        delete currentHeaders['content-length'];
      }
      currentUrl = nextUrl;
      continue;
    }
    const text = res.rawBuffer.toString('utf8');
    return { statusCode: status, headers: res.headers, text, buffer: res.rawBuffer, finalUrl: currentUrl, proxy: redactProxy(selectedProxy) };
  }
}

/** Convenience: request text and never throw on network error. */
export async function requestText(url, options = {}) {
  try {
    return await transportRequest(url, options);
  } catch (error) {
    const message = String(error?.message ?? error);
    return {
      statusCode: 0,
      headers: {},
      text: '',
      buffer: Buffer.alloc(0),
      finalUrl: String(url),
      error: message.slice(0, 200),
    };
  }
}
