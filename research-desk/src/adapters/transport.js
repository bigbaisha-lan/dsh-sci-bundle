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
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { minimalChildEnv, killProcessTree, restrictFileToCurrentUser } from './process-utils.js';
import { isPublicHttpUrlShape } from './url-policy.js';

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

function connectTunnel(proxyUrl, targetHost, targetPort, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('aborted')); return; }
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
        signal?.removeEventListener('abort', onAbort);
        reject(new Error(`proxy CONNECT failed (HTTP ${res.statusCode})`));
        return;
      }
      signal?.removeEventListener('abort', onAbort);
      resolve(socket);
    });
    const onAbort = () => { req.destroy(new Error('aborted')); reject(new Error('aborted')); };
    signal?.addEventListener('abort', onAbort, { once: true });
    req.once('timeout', () => { req.destroy(new Error('proxy-connect-timeout')); reject(new Error('proxy-connect-timeout')); });
    req.once('error', (error) => { signal?.removeEventListener('abort', onAbort); reject(error); });
    req.end();
  });
}

function tlsOverSocket(socket, host, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { socket.destroy(); reject(new Error('aborted')); return; }
    const tlsSocket = tls.connect({ socket, servername: host, rejectUnauthorized: true, ALPNProtocols: ['http/1.1'] });
    const timer = setTimeout(() => {
      tlsSocket.destroy();
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('tls-timeout'));
    }, timeoutMs);
    const onAbort = () => { clearTimeout(timer); tlsSocket.destroy(); reject(new Error('aborted')); };
    signal?.addEventListener('abort', onAbort, { once: true });
    tlsSocket.once('secureConnect', () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(tlsSocket); });
    tlsSocket.once('error', (err) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); reject(err); });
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
    const onAbort = () => {
      try { req?.destroy(new Error('aborted')); } catch { /* ignore */ }
      try { tlsSocket?.destroy(); } catch { /* ignore */ }
      fail(new Error('aborted'));
    };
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
            const socket = await connectTunnel(proxyUrl, u.hostname, Number(u.port || 443), timeoutMs, signal);
            if (settled) { socket.destroy(); return; }
            tlsSocket = await tlsOverSocket(socket, u.hostname, timeoutMs, signal);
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
 * Some origins (observed with Vimeo/YouTube on this network) reset Node's TLS
 * handshake but accept the OS curl client through the same proxy. Fall back to
 * a local curl process only for transport errors, never for HTTP errors.
 * Returns null when curl is unavailable; otherwise the same raw response shape.
 */
function curlRequestOnce(target, { method = 'GET', headers = {}, body, timeoutMs, signal, proxyUrl, maxBytes = 8 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-curl-'));
    const headerFile = path.join(tmp, 'headers.txt');
    const bodyFile = path.join(tmp, 'body.bin');
    const requestFile = path.join(tmp, 'request.bin');
    const configFile = path.join(tmp, 'curl.config');
    const cleanup = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } };
    const u = new URL(target);
    if (u.username || u.password) { cleanup(); reject(new Error('credentials-in-url-rejected')); return; }
    const args = [
      // No -L: transportRequest performs per-hop URL policy checks on redirects.
      '-sS', '--compressed', '--max-time', String(Math.max(1, Math.ceil(timeoutMs / 1000))),
      '-D', headerFile, '-o', bodyFile,
      '-w', '\n__RD_META__%{http_code} %{url_effective}\n',
    ];
    args.push('--proto', '=http,https', '--proto-redir', '=http,https');
    if (maxBytes && maxBytes > 0) args.push('--max-filesize', String(maxBytes));
    // Headers travel in a current-user-only config file, never in argv:
    // Authorization/Cookie values must not be visible to other local processes.
    const configLines = [];
    for (const [k, v] of Object.entries(headers)) {
      if (/^(accept-encoding|content-length|host)$/iu.test(k) || v === undefined) continue;
      const value = String(v).replace(/[\r\n]/gu, ' ');
      configLines.push(`-H ${JSON.stringify(`${k}: ${value}`)}`);
    }
    if (proxyUrl) configLines.push(`--proxy ${JSON.stringify(proxyUrl)}`);
    fs.writeFileSync(configFile, `${configLines.join('\n')}\n`, { mode: 0o600 });
    restrictFileToCurrentUser(configFile).catch(() => {});
    args.push('-K', configFile);
    if (method !== 'GET') args.push('-X', method);
    if (body !== undefined) {
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
      fs.writeFileSync(requestFile, buf);
      args.push('--data-binary', `@${requestFile}`);
    }
    args.push('--', target);
    let child;
    try {
      const childEnv = minimalChildEnv(proxyUrl ? {
        // Proxy URL is also supplied via configFile; env is a fallback for curl proxies.
        HTTPS_PROXY: proxyUrl, HTTP_PROXY: proxyUrl, ALL_PROXY: proxyUrl,
        https_proxy: proxyUrl, http_proxy: proxyUrl, all_proxy: proxyUrl,
      } : {});
      child = spawn('curl', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: childEnv });
    } catch (error) {
      cleanup();
      reject(error);
      return;
    }
    const out = []; const err = [];
    let settled = false;
    let onAbort = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const cleanupAfterClose = (fn, value) => {
      // On abort, wait for child exit before deleting temp headers/cookies;
      // Windows can refuse to delete files still held by the child.
      if (signal?.aborted && child.exitCode === null) {
        const timer = setTimeout(() => { cleanup(); finish(fn, value); }, 1500);
        child.once('close', () => { clearTimeout(timer); cleanup(); finish(fn, value); });
        return;
      }
      cleanup();
      finish(fn, value);
    };
    onAbort = () => { killProcessTree(child); cleanupAfterClose(reject, new Error('aborted')); };
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => { if (out.length < 64 && out.reduce((n, x) => n + x.length, 0) < 65536) out.push(d); });
    child.stderr.on('data', (d) => { if (err.length < 32) err.push(d); });
    child.once('error', (error) => cleanupAfterClose(reject, error?.code === 'ENOENT' ? new Error('curl-unavailable') : error));
    child.once('close', (code) => {
      if (settled) return;
      try {
        const meta = Buffer.concat(out).toString('utf8');
        const marker = meta.lastIndexOf('__RD_META__');
        if (code !== 0 || marker < 0) {
          const msg = Buffer.concat(err).toString('utf8').slice(-300);
          if (code === 63 || /maximum file size|too large/iu.test(msg)) return finish(reject, new Error('response-too-large'));
          return cleanupAfterClose(reject, new Error(`curl-failed(${code}): ${msg.replace(/\s+/gu, ' ').slice(0, 200)}`));
        }
        const tail = meta.slice(marker + '__RD_META__'.length).trim().split(/\s+/u);
        const statusCode = Number(tail[0]) || 0;
        const finalUrl = tail.slice(1).join(' ') || target;
        const rawHeaders = fs.existsSync(headerFile) ? fs.readFileSync(headerFile, 'utf8') : '';
        const blocks = rawHeaders.split(/\r?\n\r?\n/u).filter((b) => /^HTTP\//u.test(b.trim()));
        const last = blocks.at(-1) ?? '';
        const hdrs = {};
        for (const line of last.split(/\r?\n/u).slice(1)) {
          const i = line.indexOf(':');
          if (i > 0) hdrs[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
        }
        const declared = Number(hdrs['content-length'] ?? 0);
        if (maxBytes && Number.isFinite(declared) && declared > maxBytes) return cleanupAfterClose(reject, new Error('response-too-large'));
        const fileSize = fs.existsSync(bodyFile) ? fs.statSync(bodyFile).size : 0;
        if (maxBytes && fileSize > maxBytes) return cleanupAfterClose(reject, new Error('response-too-large'));
        let rawBuffer = fileSize > 0 ? fs.readFileSync(bodyFile) : Buffer.alloc(0);
        if (hdrs['content-encoding'] && !/identity/iu.test(hdrs['content-encoding'])) {
          // curl --compressed normally decodes, but handle a server-declared encoding defensively.
          const decoded = decodeBody(rawBuffer, hdrs['content-encoding']);
          if (maxBytes && decoded.length > maxBytes) return cleanupAfterClose(reject, new Error('response-too-large'));
          if (decoded !== rawBuffer) { rawBuffer = decoded; delete hdrs['content-encoding']; }
        }
        cleanupAfterClose(resolve, { statusCode, headers: hdrs, rawBuffer, location: hdrs.location, finalUrl });
      } catch (error) {
        cleanupAfterClose(reject, error);
      }
    });
  });
}

const PY_FALLBACK_SCRIPT = String.raw`
import json, ssl, sys, urllib.request, urllib.error
opts = json.load(open(sys.argv[1], encoding="utf-8"))
out_path = sys.argv[2]
url = opts["url"]
method = opts.get("method", "GET")
headers = {k: v for k, v in (opts.get("headers") or {}).items() if k.lower() != "accept-encoding"}
headers["Accept-Encoding"] = "identity"
body = None
if opts.get("bodyFile"):
    body = open(opts["bodyFile"], "rb").read()
proxy = opts.get("proxyUrl") or ""
handler = urllib.request.ProxyHandler({"http": proxy, "https": proxy} if proxy else {})
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None
opener = urllib.request.build_opener(handler, NoRedirect)
req = urllib.request.Request(url, data=body, headers=headers, method=method)
max_bytes = int(opts.get("maxBytes") or 8 * 1024 * 1024)
try:
    try:
        resp = opener.open(req, timeout=float(opts.get("timeoutMs", 15000)) / 1000.0)
    except urllib.error.HTTPError as err:
        resp = err
    data = resp.read(max_bytes + 1)
    if len(data) > max_bytes:
        print("response-too-large", file=sys.stderr)
        sys.exit(3)
    open(out_path, "wb").write(data)
    meta = {"statusCode": resp.getcode(), "headers": dict(resp.headers.items()), "finalUrl": resp.geturl()}
    open(out_path + ".json", "w", encoding="utf-8").write(json.dumps(meta))
except Exception as exc:
    print(str(exc).replace("\n", " ")[:300], file=sys.stderr)
    sys.exit(2)
`;

async function pythonRequestOnce(target, { method = 'GET', headers = {}, body, timeoutMs, signal, proxyUrl, maxBytes = 8 * 1024 * 1024 }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-py-http-'));
  const scriptFile = path.join(tmp, 'request.py');
  const optsFile = path.join(tmp, 'options.json');
  const bodyFile = path.join(tmp, 'request.bin');
  const outFile = path.join(tmp, 'response.bin');
  const cleanup = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ } };
    const u = new URL(target);
    if (u.username || u.password) { cleanup(); return Promise.reject(new Error('credentials-in-url-rejected')); }
    if (signal?.aborted) { cleanup(); return Promise.reject(new Error('aborted')); }
  const bodyBuf = body === undefined ? null : (Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
  if (bodyBuf !== null) fs.writeFileSync(bodyFile, bodyBuf);
  const opts = {
    url: target, method, headers,
    bodyFile: bodyBuf !== null ? bodyFile : null,
    proxyUrl: proxyUrl || '', timeoutMs, maxBytes,
  };
  fs.writeFileSync(optsFile, JSON.stringify(opts), { mode: 0o600 });
  fs.writeFileSync(scriptFile, PY_FALLBACK_SCRIPT, 'utf8');
  await restrictFileToCurrentUser(tmp);
  await restrictFileToCurrentUser(optsFile);
  const candidates = process.platform === 'win32' ? [{ bin: 'python', prefix: [] }, { bin: 'py', prefix: ['-3'] }, { bin: 'python3', prefix: [] }] : [{ bin: 'python3', prefix: [] }, { bin: 'python', prefix: [] }];
  return new Promise((resolve, reject) => {
    const tryNext = (index) => {
      if (signal?.aborted) { cleanup(); reject(new Error('aborted')); return; }
      if (index >= candidates.length) { cleanup(); reject(new Error('python-unavailable')); return; }
      const { bin, prefix } = candidates[index];
      let child;
      try {
        child = spawn(bin, [...prefix, '-B', scriptFile, optsFile, outFile], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, env: minimalChildEnv() });
      } catch (error) {
        if (error?.code === 'ENOENT') { tryNext(index + 1); return; }
        cleanup(); reject(error); return;
      }
      const err = [];
      let settled = false;
      let timer = null;
      const onAbort = () => { killProcessTree(child); finish(reject, new Error('aborted')); };
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        cleanup();
        fn(value);
      };
      if (signal?.aborted) { finish(reject, new Error('aborted')); return; }
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => { killProcessTree(child); finish(reject, new Error('timeout')); }, timeoutMs + 1500);
      child.stderr.on('data', (d) => { if (err.length < 16) err.push(d); });
      child.once('error', (error) => {
        if (error?.code === 'ENOENT') {
          if (timer) clearTimeout(timer);
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          tryNext(index + 1);
          return;
        }
        finish(reject, error);
      });
      child.once('close', (code) => {
        if (settled) return;
        if (code === 0 && fs.existsSync(outFile) && fs.existsSync(`${outFile}.json`)) {
          try {
            const meta = JSON.parse(fs.readFileSync(`${outFile}.json`, 'utf8'));
            const rawBuffer = fs.readFileSync(outFile);
            if (maxBytes && rawBuffer.length > maxBytes) { killProcessTree(child); return finish(reject, new Error('response-too-large')); }
            const headers = {};
            for (const [k, v] of Object.entries(meta.headers ?? {})) headers[String(k).toLowerCase()] = v;
            return finish(resolve, { statusCode: meta.statusCode, headers, rawBuffer, location: headers.location, finalUrl: meta.finalUrl ?? target });
          } catch (error) { return finish(reject, error); }
        }
        const msg = Buffer.concat(err).toString('utf8').slice(-300);
        if (code === 3 || /response-too-large/iu.test(msg)) return finish(reject, new Error('response-too-large'));
        return finish(reject, new Error(`python-http-failed(${code}): ${msg.replace(/\s+/gu, ' ').slice(0, 200)}`));
      });
    };
    tryNext(0);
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
  let effectiveProxy = selectedProxy;
  try {
    const h = new URL(String(url)).hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '::1' || h === '[::1]') effectiveProxy = '';
  } catch { /* caller validates URL elsewhere */ }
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
        timeoutMs, signal, proxyUrl: effectiveProxy, maxBytes,
      });
    } catch (error) {
      const message = String(error?.message ?? error);
      const canCurlFallback = !signal?.aborted && /ECONNRESET|socket hang up|EPIPE|ECONNREFUSED|ENOTFOUND|tls-/u.test(message)
        && message !== 'timeout' && message !== 'tls-timeout';
      if (canCurlFallback) {
        try {
          res = await curlRequestOnce(currentUrl, {
            method: currentMethod, headers: currentHeaders, body: currentBody,
        timeoutMs, signal, proxyUrl: effectiveProxy, maxBytes,
          });
        } catch (curlError) {
          if (String(curlError?.message ?? '').startsWith('curl-unavailable')) {
            try {
              res = await pythonRequestOnce(currentUrl, {
                method: currentMethod, headers: currentHeaders, body: currentBody,
        timeoutMs, signal, proxyUrl: effectiveProxy, maxBytes,
              });
            } catch (pythonError) {
              if (!String(pythonError?.message ?? '').startsWith('python-unavailable')) throw pythonError;
              // both curl and Python are unavailable; fall through to original error
            }
          } else {
            throw curlError;
          }
        }
      }
  if (res === undefined && effectiveProxy === '' && proxyUrl === undefined && !signal?.aborted) {
        // Direct attempt failed: if auto probing is allowed, try a detected local proxy once.
        const fallbackProxy = proxySetting === '' ? await resolveProxyUrl({ allowAuto: false }) : '';
        if (fallbackProxy === '') throw error;
        res = await rawRequestOnce(currentUrl, {
          method: currentMethod, headers: currentHeaders, body: currentBody,
          timeoutMs, signal, proxyUrl: fallbackProxy, maxBytes,
        });
      } else if (res === undefined) {
        throw error;
      }
    }
    if (res === undefined) throw new Error('transport-no-response');
    const status = res.statusCode;
    if ([301, 302, 303, 307, 308].includes(status) && res.location) {
      if (redirects >= maxRedirects) throw new Error('too-many-redirects');
      redirects += 1;
      const nextUrl = new URL(res.location, currentUrl).toString();
      if (!isPublicHttpUrlShape(nextUrl)) throw new Error('private-address-blocked');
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
    return { statusCode: status, headers: res.headers, text, buffer: res.rawBuffer, finalUrl: res.finalUrl ?? currentUrl, proxy: redactProxy(effectiveProxy) };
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
