/**
 * Argument Ledger · Host tool for unified platform retrieval (v3).
 * ============================================================================
 * `rd_retrieve` can:
 *  - search a named platform (GitHub API; YouTube/Bilibili/X/Douyin/TikTok/... via the dedicated work browser);
 *  - read a platform URL (public adapters first where stable, otherwise the logged-in work browser);
 *  - open/login in the dedicated work browser (mode=session);
 *  - download audio/video/subtitles with optional local yt-dlp reusing that session (mode=media);
 *  - ask generic web discovery through host tools (platform omitted/auto/web).
 * It never writes the ledger and never returns/logs cookies.
 *
 * @module @research-desk/host/retrieve-tools
 */
import { STATUS } from '../contracts/index.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pruneExpiredArtifacts } from '../core/hygiene.js';
import { retrieveByUrl, retrieveWeb, failedItem, item } from '../adapters/retrieve.js';
import { retrieveViaCdp } from '../adapters/cdp.js';
import { getPlatform, platformFromUrl, PLATFORM_IDS, isHostAllowedForPlatform, countStrictRelevantResults } from '../adapters/platform-registry.js';
import {
  searchGithub, searchPlatformBrowser, retrievePlatformUrl, openPlatformSession, retrievePlatformMedia,
} from '../adapters/platform-access.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';
import { resolveKey, workdirFor } from './search-tools.js';
import { findBinaries } from '../adapters/media.js';
import { ocrImages, ocrPdfPages } from '../adapters/ocr.js';
import { inspectSessionCookies, clearSessionCookieCache, LOGIN_MARKERS } from '../adapters/session-health.js';
import { workBrowserSettings } from '../adapters/browser-broker.js';
import { transportRequest } from '../adapters/transport.js';
import { assertPublicHttpUrl } from '../adapters/url-policy.js';

const HOST_SEARCH_SITE = {
  x: 'site:x.com', douyin: 'site:douyin.com', tiktok: 'site:tiktok.com', facebook: 'site:facebook.com',
  vimeo: 'site:vimeo.com', youtube: 'site:youtube.com', bilibili: 'site:bilibili.com',
};

function hostToolNames(ctx, scope) {
  const tools = ctx.get?.('tools');
  const out = [];
  if (tools === undefined) return out;
  for (const name of ['web_search', 'web_fetch', 'platform_search', 'domain_search', 'multi_search', 'advanced_search']) {
    try {
      if (typeof tools.get === 'function' && tools.get(name, scope) !== undefined) out.push(name);
    } catch { /* ignore */ }
  }
  return out;
}

async function callHostTool(ctx, name, args, exec) {
  const tools = ctx.get?.('tools');
  if (tools === undefined || typeof tools.get !== 'function') return null;
  let def;
  try { def = tools.get(name, exec?.agent); } catch { return null; }
  if (def === undefined || typeof def.execute !== 'function') return null;
  try { return await def.execute(args, exec); } catch (error) { return { error: String(error?.message ?? error) }; }
}

function discoveryResult(ctx, scope) {
  const hostTools = hostToolNames(ctx, scope);
  const guidance = {
    web_search: 'Host web_search({queries:[...]}) -> URLs; then rd_retrieve(mode=url).',
    web_fetch: 'Host web_fetch({url}) returns page text; rd_retrieve(mode=url) for records.',
    platform_search: 'Host platform_search(...) for extra discovery; or rd_retrieve(mode=search, platform=<id>, query=...).',
    domain_search: 'Host domain_search(...) for vertical sources; then rd_retrieve(mode=url).',
  };
  return {
    mode: 'discovery', status: hostTools.length > 0 ? STATUS.OK : STATUS.UNSUPPORTED, item: {},
    discovery: { hostTools, guidance },
    platforms: PLATFORM_IDS.filter((x) => x !== 'web').map((id) => ({ id, name: getPlatform(id).name })),
    errors: hostTools.length > 0 ? [] : [{ status: STATUS.UNSUPPORTED, reason: 'no-host-search-tool', notes: ['Named-platform search still works through rd_retrieve(mode=search, platform=...).'] }],
  };
}

function legacyCdpResult(mode, r) {
  return { mode, status: r.status, item: r.item, discovery: {}, errors: r.status === STATUS.OK || r.status === STATUS.PARTIAL ? [] : [{ status: r.status, reason: r.reason ?? 'cdp-unavailable' }] };
}

export function registerRetrieveTools(ctx, { withLedger, cfg }) {
  registerTool(ctx, {
    name: 'rd_retrieve',
    timeoutMs: 180000,
    description: 'Search/read 9 platforms (public APIs or dedicated work browser); WeChat articles open by URL (no search); yt-dlp media; local OCR (mode=ocr); open login; discovery. No ledger writes.',
    parameters: jsonSchema({
      mode: { type: 'string', enum: ['search', 'url', 'platform', 'discovery', 'session', 'media', 'ocr'], description: 'default url' },
      url: { type: 'string', description: 'URL' },
      platform: { type: 'string', enum: ['auto', ...PLATFORM_IDS], description: 'platform id' },
      scope: { type: 'string', enum: ['auto', 'public', 'user-session'], description: 'default auto' },
      query: { type: 'string', description: 'search query' },
      maxResults: { type: 'number', description: '1-20' },
      mediaKind: { type: 'string', enum: ['video', 'audio', 'transcript'], description: 'default video' },
    }, ['mode']),
    output: {
      schema: jsonSchema({
        mode: { type: 'string' }, status: { type: 'string' }, item: { type: 'object' }, items: { type: 'array' },
        query: { type: 'string' }, engine: { type: 'string' }, platform: { type: 'string' }, discovery: { type: 'object' },
        urls: { type: 'array' }, files: { type: 'array' }, errors: { type: 'array' }, notes: { type: 'array' },
        session: { type: 'object' }, diagnostics: { type: 'object' }, browser: { type: 'object' },
        info: { type: 'object' }, kind: { type: 'string' }, needsUserAction: { type: 'boolean' },
      }),
      render: renderText((v) => {
        if (v.mode === 'discovery') {
          const lines = [`Platforms: ${(v.platforms ?? []).map((p) => p.id).join(', ')}`];
          lines.push(`Host discovery tools: ${v.discovery.hostTools.length > 0 ? v.discovery.hostTools.join(', ') : 'none'}`);
          if (v.discovery.hostTools.length === 0) lines.push('Named-platform search via rd_retrieve(mode=search, platform=...) works without host search tools.');
          else lines.push(...Object.entries(v.discovery.guidance ?? {}).map(([k, g]) => `· ${k}: ${g}`));
          return lines.join('\n');
        }
        if (v.mode === 'session') {
          return [
            `rd_retrieve(session): ${v.status} · ${v.platform ?? ''}${v.sessionReady === true ? ' · 会话已确认就绪' : v.sessionReady === false ? ' · 会话未就绪（等待用户在专用窗口登录）' : ''}`,
            ...(v.notes ?? []).map((n) => `· ${n}`),
            ...(v.errors ?? []).map((e) => `· ${e.status}: ${e.reason}${e.notes ? ` — ${e.notes.join('; ')}` : ''}`),
          ].join('\n');
        }
        if (v.mode === 'media') {
          const out = [`rd_retrieve(media): ${v.status} · ${v.platform ?? '?'} · kind=${v.kind ?? ''}`];
          for (const f of v.files ?? []) out.push(`· ${f.role}: ${f.path} (${f.bytes} bytes, ${f.mime}, sha256=${String(f.sha256).slice(0, 16)}…)`);
          if (v.info?.title) out.push(`标题：${v.info.title}`);
          if (v.session) out.push(`登录态复用：${v.session.cookiesAvailable ? 'yes' : 'no'}${v.session.cookieAccessError ? ` (${v.session.cookieAccessError})` : ''}`);
          for (const e of v.errors ?? []) out.push(`· ${e.status}: ${e.reason}${e.notes ? ` — ${e.notes.join('; ')}` : ''}`);
          for (const n of v.notes ?? []) out.push(`· ${n}`);
          return out.join('\n');
        }
        if (v.mode === 'search') {
          const out = [`rd_retrieve(search) ${v.status} · platform=${v.platform ?? 'auto'} · engine=${v.engine ?? '?'}`];
          if (v.diagnostics?.fallback) out.push(`· host fallback: ${v.diagnostics.fallback}`);
          if (v.diagnostics?.preflightMs !== undefined) out.push(`· preflight: ${v.diagnostics.preflightMs} ms${v.diagnostics.cookieInfo ? ` · cookies ${v.diagnostics.cookieInfo.cookieCount ?? 0}, login=${v.diagnostics.cookieInfo.hasLoginMarkers ? 'yes' : 'no'}` : ''}`);
          for (const e of v.errors ?? []) out.push(`· ${e.status}: ${e.reason}${e.notes ? ` — ${e.notes.join('; ')}` : ''}`);
          for (const it of v.items ?? []) {
            const text = it.content?.text ? ` — ${String(it.content.text).replace(/\s+/g, ' ').slice(0, 160)}` : '';
            out.push(`· ${it.title || '(无标题)'} → ${it.canonicalUrl ?? it.url}${text}`);
          }
          for (const u of v.urls ?? []) out.push(`· ${u}`);
          if ((v.items ?? []).length === 0 && (v.urls ?? []).length === 0 && (v.errors ?? []).length === 0) out.push('未取回条目。');
          return out.join('\n');
        }
        const it = v.item ?? {};
        const lines = [
          `rd_retrieve(${v.mode}) 状态：${v.status}`,
          `平台：${it.platform ?? '?'} · 类型：${it.kind ?? '?'} · 来源强度：${it.provenanceGrade ?? '?'}`,
          `标题：${it.title || '(无标题)'}`,
          it.author ? `作者：${it.author}` : '',
          `URL：${it.canonicalUrl ?? it.url ?? ''}`,
          `方式：${it.via?.method ?? '?'} (${it.via?.provider ?? '?'}; session=${it.via?.session ?? '?'})`,
          it.content?.text ? `\n正文（${it.content.chars} 字符，截断=${it.content.truncated}）：\n${it.content.text.slice(0, 1800)}` : '\n正文：无',
          ...(it.raw?.media?.length ? [`\n页面媒体：${it.raw.media.length} 个（metadata/download via yt-dlp）`] : []),
          ...(it.capability?.notes?.length ? ['', '说明：', ...it.capability.notes.map((n) => `· ${n}`)] : []),
          ...(v.errors?.length ? ['', ...v.errors.map((e) => `· ${e.status}: ${e.reason}${e.notes ? ` — ${e.notes.join('; ')}` : ''}`)] : []),
        ].filter((x) => x !== '');
        return lines.join('\n');
      }),
    },
    execute: async (args, exec) => {
      const mode = args.mode ?? 'url';
      const scope = ['auto', 'public', 'user-session'].includes(args.scope) ? args.scope : 'auto';
      const workdir = workdirFor(ctx, exec?.agent);
      await pruneExpiredArtifacts(workdir, cfg);
      const web = ctx.get?.('web');
      const tokenFor = async (url, platform) => {
        const isGithub = platform === 'github' || /(?:^|\/\/)(?:www\.)?github\.com\//iu.test(String(url ?? ''));
        if (!isGithub) return undefined;
        const resolved = (await resolveKey(ctx, 'GITHUB_TOKEN', workdir)) ?? (await resolveKey(ctx, 'GH_TOKEN', workdir));
        return resolved?.value;
      };
      const fail = (status, reason, notes = [], extra = {}) => ({ mode, status, item: {}, items: [], query: String(args.query ?? ''), platform: args.platform ?? '', discovery: {}, errors: [{ status, reason, notes }], ...extra });
      if (mode === 'discovery') return { ...discoveryResult(ctx, exec?.agent), mode };

      if (mode === 'session') {
        if (!args.platform || getPlatform(args.platform) === null || getPlatform(args.platform).id === 'web') return fail(STATUS.ERROR, 'platform is required for mode=session', [`Supported: ${PLATFORM_IDS.filter((x) => x !== 'web').join(', ')}`]);
        const r = await openPlatformSession(args.platform, cfg);
        const pid = r.platform ?? args.platform;
        const expected = LOGIN_MARKERS[pid] ?? [];
        let sessionReady = false;
        let sessionInfo = null;
        if (r.status === STATUS.OK && expected.length > 0) {
          // Poll cookie *names* only for up to 20s so the user gets immediate
          // confirmation after logging in the dedicated window. Never reads
          // cookie values, passwords or form content.
          for (let i = 0; i < 10; i += 1) {
            clearSessionCookieCache();
            const c = await inspectSessionCookies(cfg, { ttlMs: 0 }).catch(() => null);
            sessionInfo = c?.platforms?.[pid] ?? null;
            if (sessionInfo?.hasLoginMarkers) { sessionReady = true; break; }
            if (exec?.signal?.aborted) break;
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }
        const profile = workBrowserSettings(cfg).profileDir;
        const notes = [
          ...(r.notes ?? []),
          `专用工作浏览器配置目录：${profile}。只在这个窗口登录；日常 Edge 浏览器的登录不会同步到这里。`,
          ...(sessionReady ? [`会话已确认（检测到 ${sessionInfo.loginMarkersPresent.join(', ')}），现在重试检索即可。`] : (expected.length > 0 ? [`尚未检测到 ${pid} 登录态标记（${expected.join(' / ')}）；请在专用窗口完成后再试。`] : [])),
        ];
        return {
          mode, status: r.status, platform: pid, item: {}, discovery: {}, urls: r.url ? [r.url] : [],
          notes, errors: r.status === STATUS.OK ? [] : [{ status: r.status, reason: r.reason ?? 'work-browser-unavailable', notes: r.notes ?? [] }],
          browser: r.browser ?? {}, sessionReady, ...(r.needsUserAction || !sessionReady ? { needsUserAction: true } : {}),
        };
      }

      if (mode === 'media') {
        if (typeof args.url !== 'string' || args.url.trim() === '') return fail(STATUS.ERROR, 'url is required for mode=media');
        const platform = args.platform && args.platform !== 'auto' ? getPlatform(args.platform)?.id : platformFromUrl(args.url)?.id;
        if (!platform) return fail(STATUS.UNSUPPORTED, 'unknown-platform', ['media mode supports URLs from YouTube, Bilibili, X, Douyin, TikTok, Facebook and Vimeo.']);
        const kind = ['video', 'audio', 'transcript'].includes(args.mediaKind) ? args.mediaKind : 'video';
        let bins = { ytdlp: null, ffmpeg: null };
        try { bins = await findBinaries(); } catch { /* optional binaries */ }
        const r = await retrievePlatformMedia(args.url.trim(), { platform, cfg, kind, workdir, signal: exec?.signal, ffmpegPath: bins.ffmpeg ?? '' });
        return { mode, platform, kind, item: {}, discovery: {}, query: '', ...r };
      }

      if (mode === 'ocr') {
        const target = String(args.url ?? '').trim();
        if (target === '') return fail(STATUS.ERROR, 'url is required for mode=ocr (local image path or public image URL)');
        let localPath = target;
        let sourceInfo = { kind: 'local' };
        if (/^https?:\/\//iu.test(target)) {
          let normalized;
          try { normalized = await assertPublicHttpUrl(target); } catch (e) { return fail(STATUS.BLOCKED, String(e?.message ?? e), ['URL refused by outbound policy']); }
          let resp;
          try { resp = await transportRequest(normalized, { timeoutMs: 30000, signal: exec?.signal, maxBytes: 25 * 1024 * 1024 }); } catch (e) { return fail(STATUS.ERROR, 'image-download-failed', [String(e?.message ?? e).slice(0, 160)]); }
          if (resp.statusCode < 200 || resp.statusCode >= 300) return fail(STATUS.ERROR, `image-http-${resp.statusCode}`, ['Image download failed.']);
          const ctype = String(resp.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase();
          const finalUrl = String(resp.finalUrl ?? normalized);
          let extFromUrl = '';
          try { extFromUrl = path.extname(new URL(finalUrl).pathname).toLowerCase(); } catch { /* ignore */ }
          const ext = /^\.(?:png|jpe?g|webp|bmp|tiff?|gif|pdf)$/iu.test(extFromUrl) ? extFromUrl : ctype === 'application/pdf' ? '.pdf' : ctype === 'image/png' ? '.png' : ctype === 'image/webp' ? '.webp' : ctype === 'image/gif' ? '.gif' : ctype === 'image/bmp' ? '.bmp' : '.jpg';
          const dir = path.join(workdir, '.desk', 'retrieval', 'ocr');
          fs.mkdirSync(dir, { recursive: true });
          const name = crypto.createHash('sha1').update(normalized).digest('hex').slice(0, 20);
          localPath = path.join(dir, `${name}${ext}`);
          fs.writeFileSync(localPath, resp.buffer);
          sourceInfo = { kind: 'url', url: finalUrl, bytes: resp.buffer.length, contentType: ctype || null };
        } else if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
          return fail(STATUS.ERROR, 'file-not-found', [target]);
        }
        const localExt = path.extname(localPath).toLowerCase();
        if (localExt === '.pdf') {
          // PDF full-text read: text-layer pages come straight from PyMuPDF;
          // scanned pages (short text layer) are OCR'd locally, bounded.
          const ocrTmp = path.join(workdir, '.desk', 'retrieval', 'ocr', 'tmp');
          fs.mkdirSync(ocrTmp, { recursive: true });
          const pdfOcr = await ocrPdfPages(localPath, cfg, { maxPages: 40, timeoutMs: 420000, signal: exec?.signal, tmpDir: ocrTmp });
          if (pdfOcr.status !== STATUS.OK) {
            return { mode, status: pdfOcr.status, item: failedItem('document', target, { status: pdfOcr.status, reason: pdfOcr.reason ?? 'pdf-ocr-failed', missing: pdfOcr.missing ?? ['ocr'], notes: [pdfOcr.hint ?? pdfOcr.detail ?? pdfOcr.reason ?? 'PDF OCR unavailable'].filter(Boolean) }), info: {}, errors: [{ status: pdfOcr.status, reason: pdfOcr.reason ?? 'pdf-ocr-failed' }] };
          }
          const pages = pdfOcr.pages ?? [];
          const joined = pages.map((p) => `[page ${p.page}${p.source === 'ocr' ? ' · OCR' : ''}]\n${p.text}`).join('\n\n');
          const ocrPages = pages.filter((p) => p.source === 'ocr').length;
          const rel = path.relative(workdir, localPath).replace(/\\/gu, '/');
          const it = item({
            platform: 'document', kind: 'pdf', url: target, canonicalUrl: sourceInfo.url ?? target, title: path.basename(localPath),
            text: joined, contentKind: 'text+ocr',
            via: { method: 'local-pdf-ocr', provider: 'pymupdf+rapidocr', session: 'local' },
            provenanceGrade: 'user-provided', rights: 'local-only',
            capability: { status: STATUS.OK, missing: [], notes: [
              `Pages processed: ${pages.length}/${pdfOcr.pageCount}; text-layer ${pages.length - ocrPages}, OCR ${ocrPages}. OCR may misread names/numbers; verify before citing.`,
              'Recognised locally: the document was not uploaded anywhere.',
            ] },
          });
          it.raw = { engine: pdfOcr.engine, version: pdfOcr.version ?? null, pageCount: pdfOcr.pageCount, processedPages: pdfOcr.processedPages, ocrPages };
          return {
            mode: 'ocr', status: STATUS.OK, item: it,
            info: { engine: pdfOcr.engine, version: pdfOcr.version ?? null, pages: pages.length, pageCount: pdfOcr.pageCount, ocrPages, chars: joined.length },
            files: [{ path: rel, bytes: fs.statSync(localPath).size, mime: 'application/pdf', role: 'document', sha256: crypto.createHash('sha256').update(fs.readFileSync(localPath)).digest('hex') }],
            errors: [], notes: it.capability.notes,
          };
        }
        const r = await ocrImages([localPath], cfg, { timeoutMs: 120000, signal: exec?.signal });
        if (r.status !== STATUS.OK) {
          return { mode, status: r.status, item: failedItem('image', target, { status: r.status, reason: r.reason ?? 'ocr-failed', missing: r.missing ?? ['ocr'], notes: [r.hint ?? r.reason ?? 'OCR unavailable'].filter(Boolean) }), info: {}, errors: [{ status: r.status, reason: r.reason ?? 'ocr-failed', notes: [r.hint ?? ''].filter(Boolean) }] };
        }
        const first = (r.results ?? [])[0] ?? { text: '', lines: [], chars: 0, avgConfidence: null };
        const rel = path.relative(workdir, localPath).replace(/\\/gu, '/');
        const ext = path.extname(localPath).toLowerCase();
        const mime = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff' })[ext] ?? 'application/octet-stream';
        const it = item({
          platform: 'image', kind: 'image', url: target, canonicalUrl: sourceInfo.url ?? target, title: path.basename(localPath),
          text: first.text, contentKind: 'ocr-text',
          via: { method: 'local-ocr', provider: r.engine ?? 'rapidocr', session: 'local' },
          provenanceGrade: 'user-provided', rights: 'local-only',
          capability: { status: STATUS.OK, missing: [], notes: [
            `Local OCR: ${(first.lines ?? []).length} lines, avg confidence ${first.avgConfidence ?? 'n/a'}. OCR may misread names/numbers; verify before citing.`,
            'Recognised locally: the image was not uploaded anywhere.',
          ] },
        });
        it.raw = { engine: r.engine, version: r.version ?? null, avgConfidence: first.avgConfidence ?? null, lineCount: (first.lines ?? []).length };
        return {
          mode: 'ocr', status: STATUS.OK, item: it,
          info: { engine: r.engine, version: r.version ?? null, chars: first.chars ?? 0, lines: (first.lines ?? []).length, avgConfidence: first.avgConfidence ?? null, source: sourceInfo },
          files: [{ path: rel, bytes: fs.statSync(localPath).size, mime, role: 'image', sha256: crypto.createHash('sha256').update(fs.readFileSync(localPath)).digest('hex') }],
          errors: [], notes: it.capability.notes,
        };
      }

      if (mode === 'search') {
        const query = String(args.query ?? '').trim();
        if (query === '') return fail(STATUS.ERROR, 'query is required');
        const platformId = args.platform && !['auto', 'web'].includes(args.platform) ? getPlatform(args.platform)?.id : null;
        if (platformId) {
          const maxResults = Math.min(Math.max(1, Number(args.maxResults) || 10), 20);
          let r;
          if (platformId === 'github') {
            const token = await tokenFor('', 'github');
            r = await searchGithub(query, { maxResults, token, signal: exec?.signal });
            return { mode, status: r.status, platform: 'github', engine: r.engine, items: r.items, query, urls: r.items.map((x) => x.canonicalUrl), discovery: {}, errors: r.errors ?? [], total: r.total ?? null };
          }
          r = await searchPlatformBrowser(platformId, query, { cfg, maxResults, scope, signal: exec?.signal });
          let fallbackDiag = '';
          // If the platform search page is login/captcha-gated or its DOM
          // yields nothing, fall back to host web discovery restricted to the
          // platform's own domain. This is honestly labelled as a lead-only
          // fallback (not a logged-in search and never evidence by itself).
          if ((r.items ?? []).length === 0 || r.status !== STATUS.OK) {
            const fallbackDef = getPlatform(platformId);
            const siteFilter = HOST_SEARCH_SITE[platformId];
            if (fallbackDef && siteFilter && hostToolNames(ctx, exec?.agent).includes('web_search')) {
              try {
                // Quote multi-word phrases so generic site noise ("faster" blog
                // posts) does not drown out actual query matches.
                const phrase = /\s/u.test(query) && !/"/u.test(query) ? `"${query}"` : query;
                const raw = await callHostTool(ctx, 'web_search', { queries: [`${siteFilter} ${phrase}`] }, exec);
                fallbackDiag = raw === null ? 'host-tool-null' : raw?.error ? `host-tool-error:${String(raw.error).slice(0, 120)}` : 'host-results-received';
                const seenFallback = new Set();
                const fallbackItems = [];
                for (const x of collectWebItems(raw)) {
                  // Canonicalize to the platform's content shape when possible;
                  // otherwise keep an allowlisted on-domain URL as a plain lead
                  // (e.g. Vimeo blog posts / help pages returned by web search).
                  let canonical = fallbackDef.canonicalize ? fallbackDef.canonicalize(x.url) : null;
                  if (!canonical) {
                    try { if (isHostAllowedForPlatform(fallbackDef, x.url)) canonical = String(x.url).split('#')[0]; } catch { canonical = null; }
                  }
                  if (!canonical || seenFallback.has(canonical)) continue;
                  seenFallback.add(canonical);
                  fallbackItems.push(item({
                    platform: platformId, kind: fallbackDef.kind, url: canonical, canonicalUrl: canonical,
                    title: x.title || '', text: x.snippet || '', contentKind: 'text',
                    via: { method: 'host-discovery', provider: 'web_search', engine: 'host-web-search-fallback', session: 'anonymous', query },
                    provenanceGrade: 'search-result-lead', rights: 'platform-terms',
                    capability: { status: STATUS.OK, missing: [], notes: [`Host web_search fallback restricted to ${siteFilter}; leads only, not logged-in platform results and not evidence until read.`] },
                  }));
                  if (fallbackItems.length >= maxResults) break;
                }
                if (fallbackItems.length > 0) {
                  const relevant = countStrictRelevantResults(fallbackItems, query);
                  if (relevant < 1) {
                    fallbackDiag += `;off-topic:${fallbackItems.length}`;
                    // Do not return "ok" with irrelevant on-domain leads: that
                    // wastes the user's time and hides the real gate.
                  } else {
                    return {
                      mode, status: STATUS.OK, platform: platformId, engine: 'host-web-search-fallback', items: fallbackItems, query,
                      urls: fallbackItems.map((x) => x.canonicalUrl ?? x.url), discovery: { hostTools: hostToolNames(ctx, exec?.agent) },
                      notes: [`${fallbackDef.name} platform page was unavailable (${r.status}); used host web_search restricted to ${siteFilter}. These are lead-only results, not logged-in search.`],
                      errors: [],
                    };
                  }
                }
                fallbackDiag += `;items:${fallbackItems.length}`;
              } catch (e) { fallbackDiag = `exception:${String(e?.message ?? e).slice(0, 120)}`; /* fall through to honest browser error */ }
            } else {
              fallbackDiag = `skipped:${hostToolNames(ctx, exec?.agent).join(',') || 'no-host-tools'}`;
            }
          }
          return { mode, status: r.status, platform: platformId, engine: r.engine, items: r.items ?? [], query, urls: (r.items ?? []).map((x) => x.canonicalUrl ?? x.url), discovery: {}, errors: r.errors ?? [], diagnostics: { ...(r.diagnostics ?? {}), ...(fallbackDiag ? { fallback: fallbackDiag } : {}) }, ...(r.browser ? { browser: r.browser } : {}), ...(r.needsUserAction ? { needsUserAction: true, sessionPlatform: r.sessionPlatform ?? platformId } : {}) };
        }
        // Generic web discovery: delegate to host discovery tools (never duplicate web search engines).
        const hostTools = hostToolNames(ctx, exec?.agent);
        if (hostTools.length === 0) return fail(STATUS.UNSUPPORTED, 'no-host-search-tool', ['For named platforms use platform=<id>; for generic web search install dsh-free-search or pass url.']);
        const engine = hostTools.includes('web_search') ? 'web_search' : hostTools[0];
        const raw = engine === 'platform_search' ? await callHostTool(ctx, 'platform_search', { platform: args.platform, query, maxResults: args.maxResults ?? 5 }, exec) : await callHostTool(ctx, 'web_search', { queries: [query] }, exec);
        if (raw === null || raw?.error) return fail(STATUS.ERROR, raw?.error ?? 'host tool failed');
        const urls = collectUrls(raw).slice(0, Math.min(Math.max(1, Number(args.maxResults) || 5), 20));
        return { mode, status: urls.length > 0 ? STATUS.OK : STATUS.EMPTY, item: {}, items: [], query, engine, urls, discovery: { hostTools }, errors: [] };
      }

      // mode=url or legacy mode=platform
      const url = typeof args.url === 'string' ? args.url.trim() : '';
      if (url === '') return fail(STATUS.ERROR, 'url is required');
      const def = (args.platform && args.platform !== 'auto' ? getPlatform(args.platform) : null) ?? platformFromUrl(url);
      if (args.scope === 'public' || args.scope === 'auto' || args.scope === undefined) {
        if (args.scope === 'public' || (scope === 'auto' && !def)) {
          // Generic URL or explicit public scope: legacy public path.
          if (!def || def.id === 'web') {
            const token = await tokenFor(url);
            const item = await retrieveByUrl(url, { web, token, signal: exec?.signal });
            return { mode, status: item.capability.status, item, discovery: {}, errors: [] };
          }
        }
      }
      if (!def || def.id === 'web') {
        if (scope === 'user-session') {
          const r = await retrieveViaCdp(url, { port: cfg.cdpPort, allowHosts: cfg.cdpAllowHosts, signal: exec?.signal });
          return legacyCdpResult(mode, r);
        }
        const token = await tokenFor(url);
        const item = await retrieveByUrl(url, { web, token, signal: exec?.signal });
        return { mode, status: item.capability.status, item, discovery: {}, errors: [] };
      }
      if (args.scope === 'user-session' && def.id !== 'github') {
        // still use platform-aware work browser below; legacy CDP only for unknown hosts
      }
      const token = await tokenFor(url, def.id);
      const r = await retrievePlatformUrl(url, { platform: def.id, scope, cfg, token, web, signal: exec?.signal });
      return { mode, status: r.status, platform: def.id, item: r.item, discovery: {}, errors: r.status === STATUS.OK || r.status === STATUS.PARTIAL || r.status === STATUS.EMPTY ? [] : [{ status: r.status, reason: r.item?.capability?.reason ?? r.status, notes: r.item?.capability?.notes ?? [] }], ...(r.browser ? { browser: r.browser } : {}) };
    },
  });
}

/** Extract candidate {url,title,snippet} records from host search tool results (shape-tolerant). */
function collectWebItems(value) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    if (!v || typeof v !== 'object' || typeof v.url !== 'string' || !/^https?:\/\//iu.test(v.url) || seen.has(v.url)) return;
    seen.add(v.url);
    out.push({ url: v.url, title: String(v.title ?? v.name ?? '').slice(0, 300), snippet: String(v.snippet ?? v.description ?? v.summary ?? (typeof v.text === 'string' ? v.text : '')).slice(0, 600) });
  };
  // Host web_search providers often return a rendered markdown block
  // ("- [title](url) — snippet") rather than structured objects. Parse those
  // links so the domain-restricted lead-only fallback actually works.
  const pushMarkdown = (s) => {
    const re = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]+)\)/gu;
    let m;
    while ((m = re.exec(s)) !== null) {
      const url = m[2];
      if (seen.has(url)) continue;
      const after = s.slice(re.lastIndex, s.indexOf('\n', re.lastIndex) === -1 ? undefined : s.indexOf('\n', re.lastIndex)).replace(/^[\s—–-]+/u, '').trim();
      seen.add(url);
      out.push({ url, title: m[1].trim().slice(0, 300), snippet: after.slice(0, 600) });
    }
  };
  const walk = (v, depth = 0) => {
    if (v === null || v === undefined || depth > 6) return;
    if (typeof v === 'string') { if (/\]\(https?:\/\//u.test(v)) pushMarkdown(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v === 'object') {
      if (typeof v.url === 'string') push(v);
      if (Array.isArray(v.results)) for (const r of v.results) push(r);
      if (Array.isArray(v.items)) for (const r of v.items) push(r);
      if (Array.isArray(v.sources)) for (const r of v.sources) push(r);
      for (const [k, val] of Object.entries(v)) {
        if (['content', 'text', 'answer', 'summary'].includes(k)) {
          if (typeof val === 'string' && /\]\(https?:\/\//u.test(val)) pushMarkdown(val);
          else if (Array.isArray(val)) { for (const x of val) { if (typeof x === 'string' && /\]\(https?:\/\//u.test(x)) pushMarkdown(x); else if (x && typeof x === 'object') walk(x, depth + 1); } }
          continue;
        }
        if (typeof val === 'object') walk(val, depth + 1);
      }
    }
  };
  walk(value);
  return out;
}

/** Extract candidate URLs from host search tool results (shape-tolerant). */
function collectUrls(value) {
  const out = [];
  const seen = new Set();
  const push = (u) => {
    if (typeof u !== 'string' || !/^https?:\/\//iu.test(u) || seen.has(u)) return;
    seen.add(u); out.push(u);
  };
  const walk = (v, depth = 0) => {
    if (v === null || v === undefined || depth > 5) return;
    if (typeof v === 'string') {
      if (/^https?:\/\//iu.test(v)) { push(v); return; }
      for (const m of v.matchAll(/\]\((https?:\/\/[^\s)]+)\)/gu)) push(m[1]);
      return;
    }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v === 'object') {
      if (typeof v.url === 'string') push(v.url);
      if (Array.isArray(v.sources)) { for (const s of v.sources) if (s?.url) push(s.url); }
      if (Array.isArray(v.results)) { for (const r of v.results) { if (r?.url) push(r.url); if (r?.link) push(r.link); } }
      for (const [k, val] of Object.entries(v)) {
        if (['content', 'text', 'answer', 'snippet', 'summary'].includes(k)) {
          if (typeof val === 'string') { for (const m of val.matchAll(/\]\((https?:\/\/[^\s)]+)\)/gu)) push(m[1]); }
          else if (Array.isArray(val)) { for (const x of val) { if (typeof x === 'string') { for (const m of x.matchAll(/\]\((https?:\/\/[^\s)]+)\)/gu)) push(m[1]); } else if (x && typeof x === 'object') walk(x, depth + 1); } }
          continue;
        }
        if (typeof val === 'object') walk(val, depth + 1);
      }
    }
  };
  walk(value);
  return out;
}
