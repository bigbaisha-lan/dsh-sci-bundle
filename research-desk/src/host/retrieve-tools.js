/**
 * Argument Ledger · Host tool for general-purpose retrieval (v2).
 * ============================================================================
 * `rd_retrieve` retrieves one URL through the thin public adapters, or reports
 * honestly that a platform needs a user session. It reuses host discovery
 * (web_search / platform_search / web_fetch) when present, never duplicates
 * search engines, and never writes to the ledger: callers turn a RetrievedItem
 * into a Source/Passage via rd_source_add / rd_passage_add.
 *
 * @module @research-desk/host/retrieve-tools
 */

import { STATUS } from '../contracts/index.js';
import { retrieveByUrl, retrieveGithub, retrieveYoutube, retrieveBilibili, retrieveX, retrieveWeb, failedItem } from '../adapters/retrieve.js';
import { retrieveViaCdp, probeCdp } from '../adapters/cdp.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';
import { resolveKey, workdirFor } from './search-tools.js';

const PLATFORM_FNS = {
  github: retrieveGithub,
  youtube: retrieveYoutube,
  bilibili: retrieveBilibili,
  x: retrieveX,
  web: retrieveWeb,
  douyin: (url) => failedItem('douyin', url, { status: STATUS.LOGIN_REQUIRED, reason: 'needs-user-session', missing: ['user-session'], notes: ['Douyin needs a logged-in browser session.'] }),
  tiktok: (url) => failedItem('tiktok', url, { status: STATUS.LOGIN_REQUIRED, reason: 'needs-user-session', missing: ['user-session'], notes: ['TikTok needs a logged-in session or authorized API.'] }),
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

/** Invoke one host tool through the same registry the Agent uses. */
async function callHostTool(ctx, name, args, exec) {
  const tools = ctx.get?.('tools');
  if (tools === undefined || typeof tools.get !== 'function') return null;
  let def;
  try { def = tools.get(name, exec?.agent); } catch { return null; }
  if (def === undefined || typeof def.execute !== 'function') return null;
  try {
    return await def.execute(args, exec);
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}

function discoveryResult(ctx, scope) {
  const hostTools = hostToolNames(ctx, scope);
  const guidance = {
    web_search: 'Host web_search({queries:[...]}) -> result URLs; then rd_retrieve(mode=url).',
    web_fetch: 'Host web_fetch({url}) returns page text; rd_retrieve(mode=url) for records.',
    platform_search: 'Host platform_search({platform, query, maxResults}) -> URLs; then rd_retrieve(mode=url).',
    domain_search: 'Host domain_search(...) for vertical sources; then rd_retrieve(mode=url).',
    multi_search: 'Host multi_search({query}) cross-source merged results.',
    advanced_search: 'Host advanced_search({query, timeRange}) time-filtered results.',
  };
  return {
    mode: 'discovery',
    status: hostTools.length > 0 ? STATUS.OK : STATUS.UNSUPPORTED,
    item: {},
    discovery: { hostTools, guidance },
    errors: hostTools.length > 0 ? [] : [{ status: STATUS.UNSUPPORTED, reason: 'no-host-search-tool' }],
  };
}

export function registerRetrieveTools(ctx, { withLedger, cfg }) {
  registerTool(ctx, {
    name: 'rd_retrieve',
    description:
      'Retrieve public web info by URL/platform (GitHub/YouTube/Bilibili/X/web); discovery/search use host tools. Returns RetrievedItem; never writes the ledger; no cookies; honest login_required/blocked.',
    parameters: jsonSchema({
      mode: { type: 'string', enum: ['search', 'url', 'platform', 'discovery'], description: 'default url; search=host discovery/retrieve.' },
      url: { type: 'string', description: 'Public page URL.' },
      platform: { type: 'string', enum: Object.keys(PLATFORM_FNS), description: 'mode=platform adapter.' },
      scope: { type: 'string', enum: ['public', 'user-session'], description: 'user-session -> login_required.' },
      query: { type: 'string', description: 'mode=search: query.' },
      maxResults: { type: 'number', description: 'mode=search: max URLs, 1-20.' },
    }, ['mode']),
    output: {
      schema: jsonSchema({
        mode: { type: 'string' },
        status: { type: 'string' },
        item: { type: 'object' },
        items: { type: 'array' },
        query: { type: 'string' },
        engine: { type: 'string' },
        discovery: { type: 'object' },
        urls: { type: 'array' },
        errors: { type: 'array' },
      }),
      render: renderText((v) => {
        if (v.mode === 'discovery') {
          const lines = [`可用宿主发现工具：${v.discovery.hostTools.length > 0 ? v.discovery.hostTools.join(', ') : '无（干净 profile）'}`];
          if (v.discovery.hostTools.length === 0) lines.push('宿主没有搜索工具：请直接给 URL 用 mode=url，或安装 dsh-free-search 等搜索插件。');
          else lines.push('调用宿主工具做发现（不要在本工具里输入关键词搜索）；拿到 URL 后再用 rd_retrieve(mode=url)。');
          if (v.discovery.guidance) lines.push(...Object.entries(v.discovery.guidance).map(([k, g]) => `· ${k}: ${g}`));
          return lines.join('\n');
        }
        if (v.mode === 'search') {
          const out = [`rd_retrieve(search) 状态：${v.status} · engine=${v.engine ?? '?'}`];
          if ((v.errors ?? []).length > 0) out.push(...v.errors.map((e) => `· ${e.status}: ${e.reason}${e.notes ? ` — ${e.notes.join('; ')}` : ''}`));
          if ((v.items ?? []).length > 0) {
            for (const it of v.items) out.push(`· ${it.platform} ${it.title || it.url} → ${it.capability?.status}`);
          }
          if ((v.urls ?? []).length > 0) {
            out.push(`候选 URL ${v.urls.length} 条（取回请用 mode=url）：`, ...v.urls.map((u) => `· ${u}`));
          }
          if ((v.items ?? []).length === 0 && (v.urls ?? []).length === 0) {
            out.push('未取回条目：搜索工具的候选 URL 需要逐个传给 rd_retrieve(mode=url)。');
          }
          return out.join('\n');
        }
        const it = v.item;
        const lines = [
          `rd_retrieve(${v.mode}) 状态：${v.status}`,
          `平台：${it.platform} · 类型：${it.kind} · 来源强度：${it.provenanceGrade}`,
          `标题：${it.title || '(无标题)'}`,
          it.author ? `作者：${it.author}` : '',
          `URL：${it.canonicalUrl ?? it.url}`,
          `方式：${it.via?.method ?? '?'} (${it.via?.provider ?? '?'})`,
          it.content?.text ? `\n正文（${it.content.chars} 字符，截断=${it.content.truncated}）：\n${it.content.text.slice(0, 1200)}` : '\n正文：无',
          ...(it.capability?.notes?.length ? ['', '说明：', ...it.capability.notes.map((n) => `· ${n}`)] : []),
          ...(it.raw?.captionTracks?.length ? ['', `字幕轨 ${it.raw.captionTracks.length} 条（下载需 yt-dlp 或用户会话）`] : []),
        ].filter((x) => x !== '');
        return lines.join('\n');
      }),
    },
    execute: async (args, exec) => {
      const mode = args.mode ?? 'url';
      // Optional GitHub token (credentials → env → local key file; never logged
      // or returned). Only resolved for GitHub URLs; anonymous stays the default.
      const tokenFor = async (url, platform) => {
        const isGithub = platform === 'github' || /(?:^|\/\/)(?:www\.)?github\.com\//iu.test(String(url ?? ''));
        if (!isGithub) return undefined;
        const workdir = workdirFor(ctx, exec?.agent);
        const resolved = (await resolveKey(ctx, 'GITHUB_TOKEN', workdir)) ?? (await resolveKey(ctx, 'GH_TOKEN', workdir));
        return resolved?.value;
      };
      // User-session path: read the visible text of a page the user opened in
      // their own opted-in browser. Default deny unless cdpAllowHosts lists it.
      const userSession = async (url, label) => {
        if (typeof url !== 'string' || url.trim() === '') {
          return { mode, status: STATUS.ERROR, item: {}, discovery: {}, errors: [{ status: STATUS.ERROR, reason: 'url is required for user-session' }] };
        }
        const r = await retrieveViaCdp(url.trim(), { port: cfg.cdpPort, allowHosts: cfg.cdpAllowHosts });
        return { mode, status: r.status, item: r.item, discovery: {}, errors: r.status === STATUS.OK || r.status === STATUS.PARTIAL ? [] : [{ status: r.status, reason: r.reason ?? 'cdp-unavailable' }] };
      };
      if (mode === 'discovery') {
        return { ...discoveryResult(ctx, exec?.agent), mode };
      }
      if (mode === 'search') {
        // L0 discovery is delegated to the host's own tools (no engine duplicated
        // here). A host tool result is a candidate list; rd_retrieve fetches
        // the chosen URL when the caller asks for it. We keep URLs only.
        const query = String(args.query ?? '').trim();
        if (query === '') {
          return { mode, status: STATUS.ERROR, item: {}, items: [], query, engine: 'host', discovery: {}, errors: [{ status: STATUS.ERROR, reason: 'query is required' }] };
        }
        const hostTools = hostToolNames(ctx, exec?.agent);
        if (hostTools.length === 0) {
          return { mode, status: STATUS.UNSUPPORTED, item: {}, items: [], query, engine: 'none', discovery: discoveryResult(ctx, exec?.agent).discovery, errors: [{ status: STATUS.UNSUPPORTED, reason: 'no-host-search-tool', notes: ['Host has no search tool; pass a URL with mode=url, or install a search plugin (e.g. dsh-free-search).'] }] };
        }
        // Prefer host platform_search when a platform is named, else web_search.
        const engine = args.platform && hostTools.includes('platform_search') ? 'platform_search' : hostTools.includes('web_search') ? 'web_search' : hostTools[0];
        const raw = engine === 'platform_search'
          ? await callHostTool(ctx, 'platform_search', { platform: args.platform, query, maxResults: args.maxResults ?? 5 }, exec)
          : await callHostTool(ctx, 'web_search', { queries: [query] }, exec);
        if (raw === null || raw?.error) {
          return { mode, status: STATUS.ERROR, item: {}, items: [], query, engine, discovery: {}, errors: [{ status: STATUS.ERROR, reason: raw?.error ?? 'host tool failed' }] };
        }
        const urls = collectUrls(raw).slice(0, Math.min(Math.max(1, Number(args.maxResults) || 5), 20));
        const items = [];
        if (args.url) {
          const token = await tokenFor(String(args.url));
          const it = await retrieveByUrl(String(args.url), { web: ctx.get?.('web'), token });
          items.push(it);
        }
        return { mode, status: urls.length > 0 || items.length > 0 ? STATUS.OK : STATUS.EMPTY, item: {}, items, query, engine, urls, discovery: { hostTools }, errors: [] };
      }
      if (mode === 'platform') {
        const platform = args.platform;
        if (!platform || PLATFORM_FNS[platform] === undefined) {
          return { mode, status: STATUS.ERROR, item: {}, discovery: {}, errors: [{ status: STATUS.ERROR, reason: `unknown platform ${String(platform)}` }] };
        }
        if (args.scope === 'user-session' || args.session === 'user-session') {
          return await userSession(args.url, `platform:${platform}`);
        }
        if (!args.url) {
          return { mode, status: STATUS.UNSUPPORTED, item: failedItem(platform, '', { status: STATUS.UNSUPPORTED, reason: 'url-required', missing: ['url'], notes: ['Provide url; keyword discovery uses mode=search with host tools, not rd_retrieve.'] }), discovery: {}, errors: [] };
        }
        const web = ctx.get?.('web');
        const token = await tokenFor(args.url, platform);
        const item = await PLATFORM_FNS[platform](args.url, { web, token });
        return { mode, status: item.capability.status, item, discovery: {}, errors: [] };
      }
      if (mode === 'url') {
        if (typeof args.url !== 'string' || args.url.trim() === '') {
          return { mode, status: STATUS.ERROR, item: {}, discovery: {}, errors: [{ status: STATUS.ERROR, reason: 'url is required' }] };
        }
        if (args.scope === 'user-session' || args.session === 'user-session') {
          return await userSession(args.url, 'url');
        }
        const web = ctx.get?.('web');
        const token = await tokenFor(args.url);
        const item = await retrieveByUrl(args.url.trim(), { web, token });
        return { mode, status: item.capability.status, item, discovery: {}, errors: [] };
      }
      return { mode, status: STATUS.ERROR, item: {}, discovery: {}, errors: [{ status: STATUS.ERROR, reason: `unknown mode ${mode}` }] };
    },
  });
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
