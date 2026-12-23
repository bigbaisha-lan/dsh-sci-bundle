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
import { pruneExpiredArtifacts } from '../core/hygiene.js';
import { retrieveByUrl, retrieveWeb, failedItem, item } from '../adapters/retrieve.js';
import { retrieveViaCdp } from '../adapters/cdp.js';
import { getPlatform, platformFromUrl, PLATFORM_IDS } from '../adapters/platform-registry.js';
import {
  searchGithub, searchPlatformBrowser, retrievePlatformUrl, openPlatformSession, retrievePlatformMedia,
} from '../adapters/platform-access.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';
import { resolveKey, workdirFor } from './search-tools.js';
import { findBinaries } from '../adapters/media.js';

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
    description: 'Search/read 9 platforms (public APIs or dedicated work browser); WeChat articles open by URL (no search); yt-dlp media; open login; discovery. No ledger writes.',
    parameters: jsonSchema({
      mode: { type: 'string', enum: ['search', 'url', 'platform', 'discovery', 'session', 'media'], description: 'default url' },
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
          return [`rd_retrieve(session): ${v.status} · ${v.platform ?? ''}`, ...(v.notes ?? []).map((n) => `· ${n}`), ...(v.errors ?? []).map((e) => `· ${e.status}: ${e.reason}${e.notes ? ` — ${e.notes.join('; ')}` : ''}`)].join('\n');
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
        return { mode, status: r.status, platform: r.platform ?? args.platform, item: {}, discovery: {}, urls: r.url ? [r.url] : [], notes: r.notes ?? [], errors: r.status === STATUS.OK ? [] : [{ status: r.status, reason: r.reason ?? 'work-browser-unavailable', notes: r.notes ?? [] }], browser: r.browser ?? {}, ...(r.needsUserAction ? { needsUserAction: true } : {}) };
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
          // If the platform search page is login/captcha-gated or its DOM
          // yields nothing, fall back to host web discovery restricted to the
          // platform's own domain. This is honestly labelled as a lead-only
          // fallback (not a logged-in search and never evidence by itself).
          if ((r.items ?? []).length === 0 || r.status !== STATUS.OK) {
            const fallbackDef = getPlatform(platformId);
            const siteFilter = HOST_SEARCH_SITE[platformId];
            if (fallbackDef && siteFilter && hostToolNames(ctx, exec?.agent).includes('web_search')) {
              try {
                const raw = await callHostTool(ctx, 'web_search', { queries: [`${siteFilter} ${query}`] }, exec);
                const seenFallback = new Set();
                const fallbackItems = [];
                for (const x of collectWebItems(raw)) {
                  const canonical = fallbackDef.canonicalize ? fallbackDef.canonicalize(x.url) : null;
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
                  return {
                    mode, status: STATUS.OK, platform: platformId, engine: 'host-web-search-fallback', items: fallbackItems, query,
                    urls: fallbackItems.map((x) => x.canonicalUrl ?? x.url), discovery: { hostTools: hostToolNames(ctx, exec?.agent) },
                    notes: [`${fallbackDef.name} platform page was unavailable (${r.status}); used host web_search restricted to ${siteFilter}. These are lead-only results, not logged-in search.`],
                    errors: [],
                  };
                }
              } catch { /* fall through to honest browser error */ }
            }
          }
          return { mode, status: r.status, platform: platformId, engine: r.engine, items: r.items ?? [], query, urls: (r.items ?? []).map((x) => x.canonicalUrl ?? x.url), discovery: {}, errors: r.errors ?? [], ...(r.diagnostics ? { diagnostics: r.diagnostics } : {}), ...(r.browser ? { browser: r.browser } : {}) };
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
  const walk = (v, depth = 0) => {
    if (v === null || v === undefined || depth > 6) return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v === 'object') {
      if (typeof v.url === 'string') push(v);
      if (Array.isArray(v.results)) for (const r of v.results) push(r);
      if (Array.isArray(v.items)) for (const r of v.items) push(r);
      if (Array.isArray(v.sources)) for (const r of v.sources) push(r);
      for (const [k, val] of Object.entries(v)) {
        if (['content', 'text', 'answer', 'summary'].includes(k)) continue;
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
    if (typeof v === 'string') { if (/^https?:\/\//iu.test(v)) push(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (typeof v === 'object') {
      if (typeof v.url === 'string') push(v.url);
      if (Array.isArray(v.sources)) { for (const s of v.sources) if (s?.url) push(s.url); }
      if (Array.isArray(v.results)) { for (const r of v.results) { if (r?.url) push(r.url); if (r?.link) push(r.link); } }
      for (const [k, val] of Object.entries(v)) {
        if (['content', 'text', 'answer', 'snippet', 'summary'].includes(k)) continue;
        if (typeof val === 'object') walk(val, depth + 1);
      }
    }
  };
  walk(value);
  return out;
}
