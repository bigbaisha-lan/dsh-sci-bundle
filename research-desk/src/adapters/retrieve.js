/**
 * Argument Ledger · retrieval adapters (L1, thin, zero-dependency)
 * ============================================================================
 * One normalized item shape for every platform:
 *   RetrievedItem { platform, kind, url, canonicalUrl?, title, author?,
 *     publishedAt?, fetchedAt, via{method, provider, endpoint, engine?, session},
 *     content{kind, text?, segments?, truncated, chars}, raw?, rights?,
 *     provenanceGrade, capability{status, reason?, missing?, notes?} }
 *
 * This module is the anonymous/public adapter layer only. Logged-in work-browser
 * access lives in `platform-access.js` / `browser-broker.js`; when a public
 * adapter cannot read a gated page it reports `login_required`/`blocked` with a
 * hint. Credentials/cookies are never read or logged here.
 *
 * @module @research-desk/adapters/retrieve
 */

import { STATUS } from '../contracts/index.js';
import { fetchText, parseJson } from './http.js';
import { assertPublicHttpUrl, isPublicHttpUrlShape } from './url-policy.js';

export const PLATFORMS = Object.freeze(['github', 'youtube', 'bilibili', 'x', 'web', 'douyin', 'tiktok', 'auto']);

export const PROVENANCE_GRADES = Object.freeze([
  'official-api', 'official-oembed', 'official-page-embedded', 'public-page-html',
  'user-session-visible', 'user-provided', 'third-party',
]);

export function item(partial) {
  return {
    platform: partial.platform,
    kind: partial.kind ?? 'page',
    url: partial.url,
    canonicalUrl: partial.canonicalUrl ?? partial.url,
    title: partial.title ?? '',
    author: partial.author ?? undefined,
    publishedAt: partial.publishedAt ?? undefined,
    fetchedAt: new Date().toISOString(),
    via: partial.via ?? { method: 'none', provider: 'research-desk' },
    content: {
      kind: partial.contentKind ?? 'text',
      text: partial.text ?? undefined,
      segments: partial.segments ?? undefined,
      truncated: partial.truncated === true,
      chars: typeof partial.text === 'string' ? partial.text.length : 0,
    },
    ...(partial.raw !== undefined ? { raw: partial.raw } : {}),
    ...(partial.rights !== undefined ? { rights: partial.rights } : {}),
    provenanceGrade: partial.provenanceGrade ?? 'public-page-html',
    capability: partial.capability ?? { status: STATUS.OK, missing: [], notes: [] },
  };
}

export function failedItem(platform, url, capability) {
  return item({ platform, url, title: '', provenanceGrade: 'third-party', capability });
}

/* ------------------------------ GitHub ------------------------------ */

function parseRepo(url) {
  const m = /github\.com\/([^/]+)\/([^/#?]+)(?:\/(?:blob|tree)\/([^/?#]+)\/(.*))?/u.exec(url);
  if (m === null) {
    const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/u.exec(url);
    return short === null ? null : { owner: short[1], repo: short[2], ref: null, subpath: null };
  }
  return { owner: m[1], repo: m[2].replace(/\.git$/u, ''), ref: m[3] ?? null, subpath: m[4] ?? null };
}

/**
 * Retrieve GitHub content: repo metadata, README, specific file, or issue.
 * Anonymous REST: 60 requests/hour; rate-limit headers surface reset time.
 */
export async function retrieveGithub(url, options = {}) {
  const repo = parseRepo(url);
  if (repo === null) {
    return failedItem('github', url, { status: STATUS.UNSUPPORTED, missing: ['repo-path'], notes: ['Expected a github.com/<owner>/<repo> URL.'] });
  }
  const base = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
  const headers = { accept: 'application/vnd.github+json' };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  const res = await fetchText(base, { headers, timeoutMs: 12000, signal: options.signal });
  if (res.status !== STATUS.OK) {
    const reset = res.headers?.get?.('x-ratelimit-reset');
    return failedItem('github', url, {
      status: res.status,
      reason: res.reason ?? null,
      missing: [],
      notes: [
        ...(reset ? [`rate limit reset: ${new Date(Number(reset) * 1000).toISOString()}`] : []),
        'Anonymous GitHub REST: 60 req/h; search 10 req/min.',
      ],
    });
  }
  const repoData = parseJson(res.text);
  if (repoData === null) {
    return failedItem('github', url, { status: STATUS.ERROR, reason: 'invalid_json', missing: [], notes: [] });
  }
  let text = [
    `# ${repoData.full_name}`,
    repoData.description ? `\n${repoData.description}` : '',
    `\nstars: ${repoData.stargazers_count} · forks: ${repoData.forks_count} · language: ${repoData.language ?? 'n/a'}`,
    repoData.license?.spdx_id ? `license: ${repoData.license.spdx_id}` : '',
    repoData.archived ? 'archived: true' : '',
  ].filter(Boolean).join('\n');

  if (repo.subpath) {
    const rawUrl = `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${repo.ref ?? repoData.default_branch ?? 'HEAD'}/${repo.subpath}`;
    const raw = await fetchText(rawUrl, { timeoutMs: 12000, signal: options.signal });
    if (raw.status === STATUS.OK) {
      text = raw.text.slice(0, 30000);
      return item({
        platform: 'github', kind: 'file', url,
        canonicalUrl: `https://github.com/${repo.owner}/${repo.repo}/blob/${repo.ref ?? repoData.default_branch ?? 'HEAD'}/${repo.subpath}`,
        title: `${repo.owner}/${repo.repo}: ${repo.subpath}`,
        author: repoData.owner?.login,
        text, truncated: raw.text.length > 30000,
        via: { method: 'raw', provider: 'github', endpoint: rawUrl },
        provenanceGrade: 'official-api',
        raw: { repo: { full_name: repoData.full_name, stars: repoData.stargazers_count } },
        rights: 'github-terms',
      });
    }
    return failedItem('github', url, { status: raw.status, reason: raw.reason ?? null, missing: [], notes: ['Subpath fetch failed; repo metadata was readable.'] });
  }

  // README (best-effort)
  const readme = await fetchText(`${base}/readme`, { headers, timeoutMs: 12000, signal: options.signal });
  let readmeText = '';
  if (readme.status === STATUS.OK) {
    const rd = parseJson(readme.text);
    if (rd?.content) {
      try {
        readmeText = Buffer.from(String(rd.content).replace(/\s/gu, ''), 'base64').toString('utf8');
      } catch { readmeText = ''; }
    }
  }
  if (readmeText !== '') {
    text += `\n\n---\nREADME:\n${readmeText.slice(0, 24000)}`;
  }
  return item({
    platform: 'github', kind: 'repo', url,
    canonicalUrl: repoData.html_url ?? url,
    title: repoData.full_name,
    author: repoData.owner?.login,
    publishedAt: repoData.created_at,
    text: text.slice(0, 30000),
    truncated: text.length > 30000,
    via: { method: 'rest', provider: 'github', endpoint: base },
    provenanceGrade: 'official-api',
    raw: {
      stars: repoData.stargazers_count,
      forks: repoData.forks_count,
      openIssues: repoData.open_issues_count,
      license: repoData.license?.spdx_id ?? null,
      defaultBranch: repoData.default_branch,
      hasReadme: readmeText !== '',
    },
    rights: 'github-terms',
  });
}

/* ------------------------------ YouTube ------------------------------ */

export async function retrieveYoutube(url, options = {}) {
  const videoId = (() => {
    const m = /(?:v=|youtu\.be\/|youtube\.com\/shorts\/)([A-Za-z0-9_-]{11})/u.exec(url);
    return m === null ? null : m[1];
  })();
  if (videoId === null) {
    return failedItem('youtube', url, { status: STATUS.UNSUPPORTED, missing: ['video-id'], notes: ['Expected a YouTube video URL.'] });
  }
  const oembed = await fetchText(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`, { timeoutMs: 12000, signal: options.signal });
  const meta = oembed.status === STATUS.OK ? parseJson(oembed.text) : null;
  if (meta === null) {
    return failedItem('youtube', url, {
      status: oembed.status,
      reason: oembed.reason ?? 'oembed-failed',
      missing: [],
      notes: ['YouTube oEmbed unavailable; video may be private or the network blocked.'],
    });
  }
  const watch = await fetchText(`https://www.youtube.com/watch?v=${videoId}&hl=en`, { timeoutMs: 15000, signal: options.signal });
  let player = null;
  if (watch.status === STATUS.OK) {
    const m = /ytInitialPlayerResponse\s*=\s*(\{[\s\S]*?\});/u.exec(watch.text);
    if (m !== null) player = parseJson(m[1]);
  }
  const details = player?.videoDetails;
  const captionTracks = (player?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []).map((t) => ({
    language: t.languageCode,
    kind: t.kind === 'asr' ? 'auto' : 'manual',
    name: t.name?.simpleText ?? t.name?.runs?.map((r) => r.text).join('') ?? '',
    // Subtitle download usually requires a session/yt-dlp; report availability only.
    downloadable: false,
  }));
  const text = [
    `# ${details?.title ?? meta.title ?? videoId}`,
    `author: ${details?.author ?? meta.author_name ?? ''}`,
    details?.lengthSeconds ? `duration: ${details.lengthSeconds}s` : '',
    details?.shortDescription ? `\n${details.shortDescription}` : '',
    captionTracks.length > 0 ? `\ncaption tracks: ${captionTracks.length} (subtitles need yt-dlp/rd_video)` : '\ncaption tracks: none found in watch page',
  ].filter(Boolean).join('\n');

  const notes = [];
  let status = STATUS.OK;
  if (watch.status !== STATUS.OK) {
    status = watch.status === STATUS.RATE_LIMITED ? STATUS.RATE_LIMITED : STATUS.PARTIAL;
    notes.push('oEmbed worked but the watch page was unavailable; only oEmbed metadata returned.');
  } else if (watch.text.includes('Sign in to confirm you') || watch.text.includes('bot check')) {
    status = STATUS.BLOCKED;
    notes.push('YouTube showed a bot/consent check in the anonymous watch page.');
  }
  if (captionTracks.length === 0) notes.push('No caption track metadata found; transcript not available anonymously.');
  return item({
    platform: 'youtube', kind: 'video', url,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    title: details?.title ?? meta.title ?? '',
    author: details?.author ?? meta.author_name ?? undefined,
    publishedAt: player?.microformat?.playerMicroformatRenderer?.publishDate,
    text: text.slice(0, 20000),
    truncated: text.length > 20000,
    via: { method: player ? 'oembed+watch-embedded' : 'oembed', provider: 'youtube', endpoint: 'oembed + watch page' },
    provenanceGrade: player ? 'official-page-embedded' : 'official-oembed',
    raw: {
      videoId,
      durationSec: details?.lengthSeconds ? Number(details.lengthSeconds) : undefined,
      captionTracks,
      hasCaptions: captionTracks.length > 0,
    },
    capability: { status, reason: status === STATUS.OK ? null : 'partial', missing: [], notes },
    rights: 'youtube-tos',
  });
}

/* ------------------------------ Bilibili ------------------------------ */

export async function retrieveBilibili(url, options = {}) {
  const bvid = /(BV[0-9A-Za-z]{10})/u.exec(url)?.[1] ?? null;
  const aid = /\/av(\d+)/iu.exec(url)?.[1] ?? null;
  if (bvid === null && aid === null) {
    return failedItem('bilibili', url, { status: STATUS.UNSUPPORTED, missing: ['bv-or-av'], notes: ['Expected a bilibili video URL.'] });
  }
  const params = bvid !== null ? `bvid=${bvid}` : `aid=${aid}`;
  const res = await fetchText(`https://api.bilibili.com/x/web-interface/view?${params}`, {
    timeoutMs: 12000,
    headers: { referer: 'https://www.bilibili.com/' },
    signal: options.signal,
  });
  if (res.status !== STATUS.OK) {
    return failedItem('bilibili', url, {
      status: res.status,
      reason: res.reason ?? null,
      missing: [],
      notes: ['Bilibili web-interface view rejected; may be rate-limited (412) or the video removed.'],
    });
  }
  const data = parseJson(res.text);
  const d = data?.data;
  if (!d) {
    return failedItem('bilibili', url, { status: STATUS.EMPTY, reason: `code_${data?.code ?? 'unknown'}`, missing: [], notes: [String(data?.message ?? 'no data')] });
  }
  const text = [
    `# ${d.title}`,
    `up: ${d.owner?.name ?? ''}`,
    `duration: ${d.duration ?? '?'}s · views: ${d.stat?.view ?? '?'}`,
    d.desc ? `\n${d.desc}` : '',
  ].filter(Boolean).join('\n');
  // Subtitle list via player/v2 usually returns empty without a session.
  const cid = d.cid;
  let subtitleCount = 0;
  if (cid !== undefined) {
    const p = await fetchText(`https://api.bilibili.com/x/player/v2?${bvid !== null ? `bvid=${bvid}` : `aid=${aid}`}&cid=${cid}`, {
      timeoutMs: 10000,
      headers: { referer: url },
      signal: options.signal,
    });
    if (p.status === STATUS.OK) {
      const pd = parseJson(p.text);
      subtitleCount = (pd?.data?.subtitle?.subtitles ?? []).length;
    }
  }
  return item({
    platform: 'bilibili', kind: 'video', url,
    canonicalUrl: `https://www.bilibili.com/video/${bvid ?? `av${aid}`}`,
    title: d.title ?? '',
    author: d.owner?.name,
    publishedAt: d.pubdate ? new Date(d.pubdate * 1000).toISOString() : undefined,
    text: text.slice(0, 16000),
    truncated: text.length > 16000,
    via: { method: 'view', provider: 'bilibili', endpoint: 'x/web-interface/view' },
    provenanceGrade: 'official-api',
    raw: { bvid, aid, cid, durationSec: d.duration, subtitleCount },
    capability: {
      status: STATUS.OK,
      missing: [],
      notes: subtitleCount === 0
        ? ['Anonymous subtitle list is empty (needs login or yt-dlp/rd_video).']
        : ['Subtitle tracks listed; downloading them requires a session or rd_video.'],
    },
    rights: 'bilibili-terms',
  });
}

/* ------------------------------ X (Twitter) ------------------------------ */

export async function retrieveX(url, options = {}) {
  const idMatch = /(?:twitter\.com|x\.com)\/[^/]+\/status\/(\d+)/u.exec(url);
  if (idMatch === null) {
    return failedItem('x', url, {
      status: STATUS.LOGIN_REQUIRED,
      reason: 'x-search-or-profile',
      missing: [],
      notes: ['Public oEmbed covers single posts only; X search/timelines/profiles need the dedicated logged-in work browser (rd_retrieve mode=search platform=x or scope=user-session).'],
    });
  }
  const postUrl = `https://twitter.com/i/status/${idMatch[1]}`;
  const oembedUrl = `https://publish.twitter.com/oembed?url=${encodeURIComponent(postUrl)}&omit_script=1&dnt=true`;
  const res = await fetchText(oembedUrl, { timeoutMs: 12000, signal: options.signal });
  if (res.status !== STATUS.OK) {
    return failedItem('x', url, {
      status: res.status === STATUS.EMPTY ? STATUS.LOGIN_REQUIRED : res.status,
      reason: res.reason ?? 'oembed-failed',
      missing: [],
      notes: ['Post may be deleted/protected or the anonymous oEmbed endpoint refused the request.'],
    });
  }
  const data = parseJson(res.text);
  if (data === null) {
    return failedItem('x', url, { status: STATUS.ERROR, reason: 'invalid_json', missing: [], notes: [] });
  }
  const html = String(data.html ?? '');
  const text = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&mdash;/gu, '—')
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&#39;/gu, "'")
    .replace(/&quot;/gu, '"')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n\s+/gu, '\n')
    .trim();
  return item({
    platform: 'x', kind: 'post', url,
    canonicalUrl: postUrl,
    title: text.split('\n')[0]?.slice(0, 120) ?? '',
    author: data.author_name,
    text,
    via: { method: 'oembed', provider: 'x', endpoint: 'publish.twitter.com/oembed' },
    provenanceGrade: 'official-oembed',
    raw: { authorUrl: data.author_url, oembedUrl },
    rights: 'x-terms',
  });
}

/* ------------------------------ Generic web ------------------------------ */

export async function retrieveWeb(url, options = {}) {
  let text = '';
  let status = STATUS.OK;
  let via = { method: 'host-web-fetch', provider: 'host', endpoint: 'ctx.web.fetch' };
  const notes = [];
  const web = options.web;
  try {
    await assertPublicHttpUrl(url);
  } catch (error) {
    return failedItem('web', url, { status: STATUS.BLOCKED, reason: 'url-policy-blocked', missing: [], notes: [`URL refused by outbound policy: ${String(error?.message ?? error)}`] });
  }
  if (web !== undefined && typeof web.fetch === 'function') {
    try {
      const res = await web.fetch({ url }, options.signal);
      const finalUrl = typeof res?.url === 'string' ? res.url : (typeof res?.finalUrl === 'string' ? res.finalUrl : '');
      if (finalUrl !== '') {
        try { await assertPublicHttpUrl(finalUrl); } catch (error) {
          return failedItem('web', url, { status: STATUS.BLOCKED, reason: 'url-policy-blocked-final', missing: [], notes: [`Final URL refused by outbound policy: ${String(error?.message ?? error)}`] });
        }
      }
      if (res?.body && typeof res.body.content === 'string') {
        text = res.body.content;
        if (res.statusCode && res.statusCode >= 400) {
          status = res.statusCode === 404 ? STATUS.EMPTY : res.statusCode === 401 ? STATUS.AUTH_REQUIRED : res.statusCode === 403 ? STATUS.BLOCKED : STATUS.ERROR;
        }
      } else {
        status = STATUS.ERROR;
        notes.push('web.fetch returned no body');
      }
    } catch (error) {
      status = STATUS.ERROR;
      notes.push(`web.fetch failed: ${String(error?.message ?? error).slice(0, 160)}`);
    }
  } else {
    const res = await fetchText(url, { timeoutMs: 15000, signal: options.signal });
    via = { method: 'native-http', provider: 'research-desk', endpoint: 'fetch' };
    if (res.finalUrl && !isPublicHttpUrlShape(res.finalUrl)) {
      return failedItem('web', url, { status: STATUS.BLOCKED, reason: 'url-policy-blocked-final', missing: [], notes: ['Final URL refused by outbound policy.'] });
    }
    if (res.status !== STATUS.OK) {
      status = res.status;
      notes.push('Native transport failed; check the proxy setting or configure host web_fetch.');
    } else {
      text = res.text;
    }
  }
  if (status !== STATUS.OK) {
    return failedItem('web', url, { status, reason: null, missing: [], notes });
  }
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/iu.exec(text);
  const isHtml = /<html|<body|<div/iu.test(text.slice(0, 4000));
  const plain = isHtml
    ? text
      .replace(/<script[\s\S]*?<\/script>/giu, ' ')
      .replace(/<style[\s\S]*?<\/style>/giu, ' ')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&nbsp;/gu, ' ')
      .replace(/&amp;/gu, '&')
      .replace(/&lt;/gu, '<')
      .replace(/&gt;/gu, '>')
      .replace(/\s+/gu, ' ')
      .trim()
    : text.trim();
  return item({
    platform: 'web', kind: 'page', url,
    title: titleMatch === null ? '' : titleMatch[1].replace(/\s+/gu, ' ').trim(),
    text: plain.slice(0, 24000),
    truncated: plain.length > 24000,
    contentKind: isHtml ? 'text' : 'text',
    via,
    provenanceGrade: 'public-page-html',
    capability: { status: STATUS.OK, missing: [], notes },
    rights: 'public-web',
  });
}

/** Dispatch by hostname. */
export async function retrieveByUrl(url, options = {}) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* invalid */ }
  if (host === 'github.com' || host === 'raw.githubusercontent.com' || host.endsWith('githubusercontent.com')) {
    return retrieveGithub(url, options);
  }
  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'youtu.be' || host === 'm.youtube.com') {
    return retrieveYoutube(url, options);
  }
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'b23.tv') {
    return retrieveBilibili(url, options);
  }
  if (host === 'x.com' || host === 'twitter.com' || host.endsWith('twitter.com') || host.endsWith('x.com')) {
    return retrieveX(url, options);
  }
  if (host === 'douyin.com' || host.endsWith('.douyin.com') || host === 'v.douyin.com') {
    return failedItem('douyin', url, {
      status: STATUS.LOGIN_REQUIRED,
      reason: 'needs-user-session',
      missing: ['user-session'],
      notes: ['Douyin pages need a logged-in browser session; no anonymous adapter is shipped.'],
    });
  }
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    return failedItem('tiktok', url, {
      status: STATUS.LOGIN_REQUIRED,
      reason: 'needs-user-session',
      missing: ['user-session'],
      notes: ['TikTok needs a logged-in session or an authorized API; no anonymous adapter is shipped.'],
    });
  }
  return retrieveWeb(url, options);
}
