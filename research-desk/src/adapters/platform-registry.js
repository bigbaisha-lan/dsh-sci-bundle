/**
 * Argument Ledger · platform registry (v3)
 * ============================================================================
 * 9 supported platforms + generic web. Each definition records:
 *  - hosts: exact domains this platform adapter may drive in the work browser;
 *  - loginUrl/home: where the user logs in by hand;
 *  - searchUrl(query): a normal platform search URL (same as typing in the UI);
 *  - result canonicalization + title/snippet derivation;
 *  - detail content/title/author selectors for DOM harvesting.
 *
 * The registry is pure data + pure functions so it can be unit tested offline.
 * @module @research-desk/adapters/platform-registry
 */

export const PLATFORM_IDS = Object.freeze([
  'github', 'youtube', 'bilibili', 'x', 'douyin', 'tiktok',
  'facebook', 'wechat', 'vimeo', 'web',
]);

const enc = encodeURIComponent;
const stripHash = (s) => String(s).split('#')[0].replace(/\/+$/u, '');

function canonicalYoutube(href) {
  const m = /(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/u.exec(href);
  if (m) return `https://www.youtube.com/watch?v=${m[1]}`;
  return null;
}
function canonicalBilibili(href) {
  const m = /\/(?:video|bangumi\/play)\/(BV[0-9A-Za-z]{10}|av\d+)/u.exec(href);
  if (m) return `https://www.bilibili.com/video/${m[1]}/`;
  return null;
}
function canonicalX(href) {
  const m = /(?:x|twitter)\.com\/([^/]+)\/status\/(\d+)/u.exec(href);
  return m ? `https://x.com/${m[1]}/status/${m[2]}` : null;
}
function canonicalDouyin(href) {
  const m = /douyin\.com\/(video|note)\/(\d+)/u.exec(href);
  return m ? `https://www.douyin.com/${m[1]}/${m[2]}` : null;
}
function canonicalTiktok(href) {
  const m = /tiktok\.com\/(@[^/]+)\/video\/(\d+)/u.exec(href);
  return m ? `https://www.tiktok.com/${m[1]}/video/${m[2]}` : null;
}
function canonicalWechat(href) {
  if (/mp\.weixin\.qq\.com\/s(?:\?|\/)/u.test(href)) return href;
  return null;
}
function canonicalVimeo(href) {
  const m = /vimeo\.com\/(?:channels\/[^/]+\/|groups\/[^/]+\/videos\/|video\/)?(\d{5,})/u.exec(href);
  return m ? `https://vimeo.com/${m[1]}` : null;
}
function canonicalFacebook(href) {
  try {
    const u = new URL(href);
    const hostOk = /(?:^|\.)facebook\.com$/iu.test(u.hostname);
    if (!hostOk) return null;
    const path = u.pathname;
    const reserved = /^(?:search|reel|watch|marketplace|share|permalink\.php|story\.php|photo\.php)$/iu;
    const first = path.split('/').filter(Boolean)[0] ?? '';
    const content = (/^\/(?:groups\/[^/]+\/posts\/[^/]+|[^/]+\/(?:posts|photos|videos)\/[^/]+)/u.test(path) && !reserved.test(first))
      || (/^\/reel\/\d+/u.test(path))
      || (/^\/share\/[A-Za-z0-9]+/u.test(path))
      || (/^\/(?:permalink|story|photo)\.php$/u.test(path) && (u.searchParams.has('story_fbid') || u.searchParams.has('fbid')))
      || (/^\/watch\/?$/u.test(path) && /^\d+$/u.test(u.searchParams.get('v') ?? ''));
    if (!content) return null;
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|__cft__|__tn__|ref$|mibextid$|rdid$)/iu.test(k)) u.searchParams.delete(k);
    return u.toString().replace(/\/$/u, '');
  } catch { return stripHash(href); }
}

export const PLATFORM_DEFS = Object.freeze({
  github: {
    id: 'github', name: 'GitHub', kind: 'repo', hosts: ['github.com', 'api.github.com', 'raw.githubusercontent.com', 'gist.github.com'],
    home: 'https://github.com/', loginUrl: 'https://github.com/login',
    searchUrl: (q) => `https://github.com/search?q=${enc(q)}&type=repositories`,
    canonicalize: null, browserSearch: false, apiSearch: true,
    detailReadySelectors: ['article.markdown-body', '.markdown-body'], searchReadySelectors: ['[data-testid="results-list"]'],
    detailSelectors: { content: ['article.markdown-body', '.markdown-body', 'main'], title: ['h1'], author: [] },
  },
  youtube: {
    id: 'youtube', name: 'YouTube', kind: 'video', hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'music.youtube.com'],
    home: 'https://www.youtube.com/', loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
    searchUrl: (q) => `https://www.youtube.com/results?search_query=${enc(q)}`,
    canonicalize: canonicalYoutube, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailReadySelectors: ['ytd-watch-metadata', '#description-inline-expander'], searchReadySelectors: ['ytd-video-renderer'],
    detailSelectors: { content: ['ytd-watch-metadata #description-inline-expander', '#description-inline-expander', '#description', 'main'], title: ['h1.ytd-watch-metadata yt-formatted-string', 'h1 title', 'h1'], author: ['ytd-video-owner-renderer #channel-name a', '#owner #channel-name a', '#upload-info #owner a'] },
    media: { ytdlp: true, transcript: true },
  },
  bilibili: {
    id: 'bilibili', name: '哔哩哔哩', kind: 'video', hosts: ['bilibili.com', 'www.bilibili.com', 'search.bilibili.com', 'm.bilibili.com', 'b23.tv', 'space.bilibili.com'],
    home: 'https://www.bilibili.com/', loginUrl: 'https://passport.bilibili.com/login',
    searchUrl: (q) => `https://search.bilibili.com/all?keyword=${enc(q)}`,
    canonicalize: canonicalBilibili, browserSearch: true, scrollSteps: 1, settleMs: 4500,
    detailReadySelectors: ['#v_desc', '.video-info-container', 'h1.video-title'], searchReadySelectors: ['.bili-video-card', '.video-item'],
    detailSelectors: { content: ['#v_desc', '.basic-desc-info', '.video-info-container', 'main'], title: ['h1.video-title', 'h1[title]', 'h1'], author: ['.up-name', '.up-info .name', '.up-detail-top .name'] },
    media: { ytdlp: true, transcript: true },
  },
  x: {
    id: 'x', name: 'X (Twitter)', kind: 'post', hosts: ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com', 'mobile.x.com', 'mobile.twitter.com'],
    home: 'https://x.com/', loginUrl: 'https://x.com/i/flow/login',
    searchUrl: (q) => `https://x.com/search?q=${enc(q)}&src=typed_query&f=top`,
    canonicalize: canonicalX, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailReadySelectors: ['article[data-testid="tweet"]'], searchReadySelectors: ['article[data-testid="tweet"]'],
    detailSelectors: { content: ['article[data-testid="tweet"]', 'article'], title: ['article[data-testid="tweet"] [data-testid="tweetText"]'], author: ['[data-testid="User-Name"]'] },
    media: { ytdlp: true, transcript: false },
  },
  douyin: {
    id: 'douyin', name: '抖音', kind: 'video', hosts: ['douyin.com', 'www.douyin.com', 'v.douyin.com', 'iesdouyin.com', 'www.iesdouyin.com'],
    home: 'https://www.douyin.com/', loginUrl: 'https://www.douyin.com/',
    searchUrl: (q) => `https://www.douyin.com/search/${enc(q)}?type=video`,
    canonicalize: canonicalDouyin, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailReadySelectors: ['[data-e2e="detail-video-info"]', '[data-e2e="video-desc"]'], searchReadySelectors: ['[data-e2e="search-card-container"]', '[data-e2e="search-video-item"]'],
    detailSelectors: { content: ['[data-e2e="detail-video-info"]', '[data-e2e="video-desc"]', '[data-e2e="note-desc"]', 'main'], title: ['[data-e2e="video-title"]', '[data-e2e="detail-video-title"]'], author: ['[data-e2e="video-author-name"]', '[data-e2e="user-name"]'] },
    media: { ytdlp: true, transcript: true },
  },
  tiktok: {
    id: 'tiktok', name: 'TikTok', kind: 'video', hosts: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com'],
    home: 'https://www.tiktok.com/', loginUrl: 'https://www.tiktok.com/login',
    searchUrl: (q) => `https://www.tiktok.com/search?q=${enc(q)}`,
    fallbackSearchUrls: [(q) => `https://www.tiktok.com/discover/${enc(q)}`, (q) => `https://www.tiktok.com/tag/${enc(q)}`],
    canonicalize: canonicalTiktok, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailReadySelectors: ['[data-e2e="video-desc"]', '[data-e2e="browse-video-desc"]'], searchReadySelectors: ['[data-e2e="search-video-item"]', '[data-e2e="video-card"]'],
    detailSelectors: { content: ['[data-e2e="video-desc"]', '[data-e2e="browse-video-desc"]', '[data-e2e="search-video-desc"]', 'main'], title: ['h1[data-e2e="video-desc"]', 'h1'], author: ['[data-e2e="video-author-name"]', '[data-e2e="browse-username"]', '[data-e2e="user-name"]'] },
    media: { ytdlp: true, transcript: true },
  },
  facebook: {
    id: 'facebook', name: 'Facebook', kind: 'post', hosts: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'mbasic.facebook.com'],
    home: 'https://www.facebook.com/', loginUrl: 'https://www.facebook.com/login',
    searchUrl: (q) => `https://www.facebook.com/search/top?q=${enc(q)}`,
    fallbackSearchUrls: [
      (q) => `https://www.facebook.com/search/posts/?q=${enc(q)}`,
      (q) => `https://www.facebook.com/search/videos/?q=${enc(q)}`,
    ],
    canonicalize: canonicalFacebook, browserSearch: true, scrollSteps: 3, settleMs: 5000,
    detailReadySelectors: ['[role="article"]'], searchReadySelectors: ['[role="article"]'],
    detailSelectors: { content: ['[role="article"]', '[data-ad-preview="message"]', 'main'], title: ['h1', '[role="heading"]'], author: ['[role="article"] h3 a', '[role="article"] h4 a', 'strong a'] },
    media: { ytdlp: true, transcript: false },
  },
  wechat: {
    id: 'wechat', name: '微信公众号', kind: 'article', hosts: ['mp.weixin.qq.com', 'weixin.qq.com', 'www.weixin.qq.com', 'res.wx.qq.com'],
    home: 'https://mp.weixin.qq.com/', loginUrl: 'https://mp.weixin.qq.com/',
    searchUrl: null,
    canonicalize: canonicalWechat, browserSearch: false, scrollSteps: 0, settleMs: 4500,
    detailReadySelectors: ['#js_content', '.rich_media_content'], searchReadySelectors: [],
    detailSelectors: { content: ['#js_content', '.rich_media_content', 'article', 'main'], title: ['#activity-name', '.rich_media_title', 'h1'], author: ['#js_name', '.rich_media_meta_nickname'] },
  },
  vimeo: {
    id: 'vimeo', name: 'Vimeo', kind: 'video', hosts: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
    home: 'https://vimeo.com/', loginUrl: 'https://vimeo.com/log_in',
    searchUrl: (q) => `https://vimeo.com/search?q=${enc(q)}`,
    canonicalize: canonicalVimeo, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailReadySelectors: ['[data-testid="description"]', '.clip_description'], searchReadySelectors: ['[data-testid="clip-card"]', 'a[href*="/"]'],
    detailSelectors: { content: ['[data-testid="description"]', '.clip_description', 'main'], title: ['h1[data-testid="title"]', 'h1'], author: ['[data-testid="owner"] a', '.byline a'] },
    media: { ytdlp: true, transcript: true },
  },
  web: {
    id: 'web', name: '通用网页', kind: 'page', hosts: [], home: 'https://example.com/', loginUrl: '',
    searchUrl: null, canonicalize: null, browserSearch: false,
    detailReadySelectors: ['article', 'main'], searchReadySelectors: [],
    detailSelectors: { content: ['article', 'main', 'body'], title: ['h1'], author: [] },
  },
});

export function getPlatform(name) {
  const id = String(name ?? '').toLowerCase();
  if (id === 'twitter') return PLATFORM_DEFS.x;
  if (id === 'b站' || id === 'bilibili') return PLATFORM_DEFS.bilibili;
  if (id === '公众号' || id === 'weixin') return PLATFORM_DEFS.wechat;
  const def = PLATFORM_DEFS[id];
  return def ?? null;
}

export function platformFromHost(hostname) {
  const h = String(hostname ?? '').toLowerCase().replace(/\.$/u, '');
  for (const def of Object.values(PLATFORM_DEFS)) {
    if (def.id === 'web') continue;
    for (const allowed of def.hosts) {
      if (h === allowed || h.endsWith(`.${allowed}`)) return def;
    }
  }
  return null;
}

export function platformFromUrl(url) {
  try { return platformFromHost(new URL(url).hostname); } catch { return null; }
}

export function isHostAllowedForPlatform(platformId, url) {
  const def = typeof platformId === 'string' ? getPlatform(platformId) : platformId;
  if (!def) return false;
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  if (host === '127.0.0.1' || host === 'localhost' || host === '::1') return false;
  return def.hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

const UI_NOISE = new Set([
  '登录', '注册', '首页', '首页 Home', 'Watch now', '正在播放', '现在播放', '观看', '赞', '评论', '分享', '收藏', '更多', '关注', '已关注', '订阅', '已订阅', '分享到', '复制链接', '打开APP', '打开 App', '立即下载', '播放', '重播', '全屏', 'Settings', 'Sign in', 'Log in', 'Sign up', 'Subscribe', 'Like', 'Comment', 'Share', 'Save', 'Follow', 'Following', 'More', 'Play', 'Pause', 'Home', 'Shorts', 'Videos', 'Live', 'Playlists', '全部', '视频', '直播', '番剧', '影视', '专栏', '用户', '综合',
]);
const METRIC_LINE = /^(?:\d[\d.,]*[万亿万kKmM]?\s*(?:次播放|播放|观看|views?|likes?|comments?|分享|收藏)?\s*[·•|/]?\s*)+|^\d{1,2}:\d{2}(?::\d{2})?$|^(?:\d+\s*(?:天|小时|分钟|个月|年|周)前|(?:just now|yesterday|\d+\s*(?:days?|hours?|minutes?|months?|years?) ago))$|^@[A-Za-z0-9_]{2,30}$|^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}$/iu;

export function meaningfulTitleCandidate(s) {
  const t = String(s ?? '').replace(/[\u200b\ufeff]/gu, '').replace(/\s+/gu, ' ').trim();
  if (t.length < 4) return '';
  if (UI_NOISE.has(t)) return '';
  if (METRIC_LINE.test(t)) return '';
  return t;
}

export function deriveResultFromLink(link, def) {
  const canonical = def.canonicalize ? def.canonicalize(link.href) : link.href;
  if (!canonical) return null;
  const lines = String(link.context || '').split(/\n+/u).map((s) => s.replace(/\s+/gu, ' ').trim()).filter(Boolean);
  const candidates = [link.title, link.text, ...lines]
    .map(meaningfulTitleCandidate)
    .filter((c) => !/^(?:https?:\/\/|www\.)/iu.test(c));
  // Prefer the longest non-noise line that is not a URL; titles are usually the most informative line.
  let title = candidates.find((c) => c.length >= 8) ?? candidates[0] ?? '';
  if (title.length > 160) title = title.slice(0, 160);
  const snippet = lines.filter((l) => l !== title && !UI_NOISE.has(l) && !METRIC_LINE.test(l) && l.length > 2).slice(0, 3).join(' · ').slice(0, 260);
  return { canonical, title, snippet, rawHref: link.href };
}

export function harvestResults(def, page, maxResults = 10) {
  const out = [];
  const seen = new Map();
  for (const link of page?.links ?? []) {
    let r;
    try { r = deriveResultFromLink(link, def); } catch { r = null; }
    if (!r) continue;
    if (!isHostAllowedForPlatform(def, r.canonical)) continue;
    if (seen.has(r.canonical)) {
      const existing = seen.get(r.canonical);
      if (r.title.length > existing.title.length) existing.title = r.title;
      if (r.snippet.length > existing.snippet.length) existing.snippet = r.snippet;
      continue;
    }
    const entry = { ...r, context: link.context || '', author: undefined, publishedAt: undefined };
    seen.set(r.canonical, entry);
    out.push(entry);
    if (out.length >= maxResults * 3) break;
  }
  return out.slice(0, maxResults).map(({ context, rawHref, ...rest }) => rest);
}

export function buildDetailExpression(def) {
  const d = def.detailSelectors || {};
  const content = JSON.stringify(d.content || ['article', 'main', 'body']);
  const titleSels = JSON.stringify(d.title || ['h1']);
  const authorSels = JSON.stringify(d.author || []);
  return `(() => {
    const clean = (s, n) => String(s || '').replace(/\\r/g, '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, n);
    const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
    const GENERIC = new Set(['main', 'article', 'body', 'article, main']);
    const pick = (sels, min = 80) => {
      for (const sel of sels) {
        let el; try { el = document.querySelector(sel); } catch { el = null; }
        if (!el) continue;
        const t = clean(el.innerText || el.textContent || '', 60000);
        if (t.length > min) return { text: t, selector: sel, tier: GENERIC.has(sel) ? 'generic-selector' : 'platform-specific' };
      }
      return null;
    };
    const pickText = (sels) => { for (const sel of sels) { let el; try { el = document.querySelector(sel); } catch { el = null; } if (el) { const t = norm(el.innerText || el.textContent || '').slice(0, 300); if (t.length > 1) return t; } } return ''; };
    const meta = {};
    for (const m of Array.from(document.querySelectorAll('meta[property], meta[name]'))) {
      const k = m.getAttribute('property') || m.getAttribute('name');
      if (k && /^(og:|twitter:|description|author|article:|video:|music:)/i.test(k)) meta[k] = norm(m.content || '').slice(0, 1000);
    }
    const jsonLdNodes = [];
    const collectLd = (v) => {
      if (Array.isArray(v)) { for (const x of v) collectLd(x); return; }
      if (v && typeof v === 'object') { jsonLdNodes.push(v); if (v['@graph']) collectLd(v['@graph']); }
    };
    for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
      try { collectLd(JSON.parse(script.textContent || '')); } catch { /* invalid JSON-LD */ }
    }
    const ldFind = (keys, max = 1000) => {
      const ordered = [...jsonLdNodes].sort((a, b) => {
        const score = (n) => (/^(Article|NewsArticle|BlogPosting|SocialMediaPosting|TechArticle|Report)$/iu.test(String(n['@type'] ?? '')) ? 0 : 1);
        return score(a) - score(b);
      });
      for (const node of ordered) {
        for (const key of keys) {
          const v = node[key];
          if (typeof v === 'string' && v.trim() !== '') return norm(v).slice(0, max);
          if (v && typeof v === 'object' && typeof v.name === 'string' && v.name.trim() !== '') return norm(v.name).slice(0, max);
          if (Array.isArray(v) && v[0] && typeof v[0].name === 'string') return norm(v[0].name).slice(0, max);
        }
      }
      return '';
    };
    const semanticPick = () => {
      let best = null;
      const nodes = Array.from(document.querySelectorAll('article, main, [role="main"], [data-testid="article"], [data-testid="messageText"], .article-content, .post-content, .entry-content, .rich_media_content, #js_content, .content, div')).slice(0, 1600);
      for (const el of nodes) {
        const tag = String(el.tagName || '').toUpperCase();
        if (/^(NAV|HEADER|FOOTER|ASIDE|FORM|SCRIPT|STYLE|NOSCRIPT)$/u.test(tag)) continue;
        const role = typeof el.getAttribute === 'function' ? String(el.getAttribute('role') || '') : '';
        if (/navigation|contentinfo|complementary/u.test(role)) continue;
        let t = '';
        try { t = clean(el.innerText || el.textContent || '', 50000); } catch { continue; }
        if (t.length < 120) continue;
        let linkLen = 0;
        for (const a of Array.from(el.querySelectorAll('a')).slice(0, 80)) linkLen += norm(a.innerText || a.textContent || '').length;
        const density = 1 - Math.min(0.85, linkLen / Math.max(1, t.length));
        if (density < 0.45) continue;
        const pCount = el.querySelectorAll('p').length;
        const anchorCount = el.querySelectorAll('a[href]').length;
        const ldDesc = ldFind(['description', 'articleBody'], 1000);
        const titleHint = norm(meta['og:title'] || document.title || '').slice(0, 80).toLowerCase();
        const overlap = (hint) => {
          if (!hint || hint.length < 8) return 0;
          let hits = 0;
          for (let i = 0; i < Math.min(hint.length - 3, 80); i += 2) {
            const g = hint.slice(i, i + 4);
            if (g.trim().length >= 3 && t.toLowerCase().includes(g)) hits += 1;
          }
          return hits;
        };
        let score = Math.min(t.length, 12000) * density + pCount * 60 + overlap(titleHint) * 40 + overlap(ldDesc) * 40;
        score -= anchorCount * 25;
        const label = (String(el.id || '') + ' ' + String(el.className || '')).toLowerCase();
        if (/nav|menu|footer|header|sidebar|comment|recommend|related|share|login|banner|feed|for-you|guess/u.test(label)) score *= 0.35;
        const navLike = Array.from(el.querySelectorAll('nav, aside, header, footer')).slice(0, 12).length;
        if (navLike > 0) score *= Math.max(0.2, 1 - navLike * 0.12);
        if (/^(ARTICLE|MAIN)$/u.test(tag)) score *= 1.15;
        if (tag === 'DIV' && !el.id && !el.className) score *= 0.6;
        if (!best || score > best.score) best = { score, text: t, selector: 'semantic-fallback:' + tag.toLowerCase() + (el.id ? '#' + el.id : ''), tier: 'semantic-fallback' };
      }
      return best && best.score >= 180 ? best : null;
    };
    const isFacebook = ${def.id === 'facebook'};
    const fbArts = isFacebook ? Array.from(document.querySelectorAll('[role="article"]')) : [];
    const pathKey = location.pathname.replace(/\\/+$/u, '');
    const fbCandidates = isFacebook ? fbArts.filter((a) => { const t = norm(a.innerText); return t.length > 40 && !/(推荐帖子|Suggested for you|相关推荐)/iu.test(t); }) : [];
    const fbPost = isFacebook ? (fbCandidates.find((a) => Array.from(a.querySelectorAll('a[href]')).some((x) => {
      try { return new URL(x.href).pathname.replace(/\\/+$/u, '') === pathKey; } catch { return false; }
    })) || fbCandidates.sort((a, b) => norm(b.innerText).length - norm(a.innerText).length)[0] || null) : null;
    const structured = () => {
      let s = null;
      try { s = document.querySelector('script#__UNIVERSAL_DATA_FOR_REHYDRATION__'); } catch { /* ignore */ }
      if (s) {
        try {
          const d = JSON.parse(s.textContent || '{}');
          const item = d?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct;
          const desc = norm(item?.desc || '').slice(0, 8000);
          if (desc.length >= 10) return { text: clean(desc, 50000), selector: 'embedded:tiktok-itemStruct.desc', tier: 'structured-data' };
        } catch { /* ignore invalid embedded JSON */ }
      }
      const ldBody = ldFind(['articleBody'], 50000);
      if (ldBody.length >= 40) return { text: clean(ldBody, 50000), selector: 'jsonld:articleBody', tier: 'jsonld-fallback' };
      const ldDesc = ldFind(['description'], 50000);
      if (ldDesc.length >= 40) return { text: clean(ldDesc, 50000), selector: 'jsonld:description', tier: 'structured-data' };
      const md = norm(meta['og:description'] || meta['twitter:description'] || meta['description'] || '').slice(0, 800);
      if (md.length >= 40) return { text: md, selector: 'meta:description', tier: 'structured-data' };
      return null;
    };
    const fbMessage = isFacebook ? pick(['[data-ad-preview="message"]', '[role="article"]'], 40) : null;
    const fbCleanBody = () => {
      const raw = String(document.body && document.body.innerText || '');
      const drop = /^(?:查找好友|未读通知数量|\\d+|Reels?|关注|已关注|·|…|收起|隐藏翻译|展开|See all|See more|Follow|Following|Like|Comment|Share|Send|\\d+(?:\\.\\d+)?[万kKmM]?)$/iu;
      const kept = raw.split(/\\n+/u).map((l) => norm(l)).filter((l) => l !== '' && !drop.test(l));
      const joined = kept.join('\\n').trim();
      return joined.length >= 20 ? joined : '';
    };
    let main = fbPost ? { text: clean(fbPost.innerText || '', 60000), selector: 'facebook-main-post-article', tier: 'platform-specific' }
      : fbMessage || (isFacebook && fbCleanBody() !== '' ? { text: fbCleanBody(), selector: 'facebook-cleaned-visible-post', tier: 'platform-cleaned' } : null) || pick(${content});
    if (!isFacebook && (!main || main.tier === 'generic-selector')) {
      const sd = structured();
      if (sd) main = sd;
      const semantic = semanticPick();
      const semNoisy = Boolean(semantic && /(?:猜你喜欢|Suggested for you|For You|相关推荐|推荐视频)/iu.test(semantic.text));
      if (semantic && !semNoisy && (!main || main.tier === 'structured-data' || (main.tier === 'jsonld-fallback' && semantic.text.length >= main.text.length * 2))) main = semantic;
    }
    let text = main ? main.text : '';
    // Restore URLs that innerText line-wrapped (common on X/Twitter cards).
    const linkFixes = [];
    for (const a of Array.from(document.querySelectorAll('a[href]'))) {
      const href = a.href || '';
      if (!/^https?:/i.test(href)) continue;
      const raw = norm(a.innerText || '');
      if (raw.length >= 8 && (raw.includes('://') || /(?:github\\.com|youtu\\.be|bilibili\\.com)/i.test(raw))) linkFixes.push([raw, href]);
    }
    for (const [raw, href] of linkFixes.slice(0, 40)) {
      if (text.includes(raw)) text = text.split(raw).join(href);
    }
    let tier = main ? main.tier : 'body-text';
    if (text.length < 20) {
      const ldBody = ldFind(['articleBody'], 50000);
      if (ldBody.length >= 20) { text = ldBody; tier = 'jsonld-fallback'; }
    }
    if (text.length === 0) {
      text = clean((document.body && document.body.innerText) || '', 40000);
      tier = 'body-text';
    }
    const titlePlat = pickText(${titleSels});
    const title = isFacebook ? norm((document.title || '').replace(/^\\(\\d+\\)\\s*/u, '').replace(/\\s*\\|\\s*Facebook$/iu, ''))
      : (titlePlat || meta['og:title'] || meta['twitter:title'] || ldFind(['headline', 'name'], 300) || norm(document.title || ''));
    const titleTier = isFacebook ? 'facebook-title' : (titlePlat ? 'platform-specific' : 'meta-or-fallback');
    const authorPlat = pickText(${authorSels});
    let author = isFacebook ? '' : (authorPlat || meta.author || meta['article:author'] || meta['twitter:creator'] || ldFind(['author', 'creator'], 300) || '');
    const authorTier = isFacebook ? 'facebook-post' : (authorPlat ? 'platform-specific' : (author ? 'meta-or-fallback' : 'absent'));
    if (isFacebook) {
      const lines = String(fbPost && fbPost.innerText || '').split(/\\n+/u).map((x) => norm(x)).filter(Boolean);
      author = lines.find((l) => l !== '作者' && l !== 'Author' && l.length > 1 && l.length < 120 && !/^\\d|前$|ago$/u.test(l)) || '';
    }
    const timeEl = document.querySelector('meta[property="article:published_time"]');
    const timeTag = document.querySelector('time[datetime]');
    const publishedAt = (timeEl && timeEl.content) || (timeTag && timeTag.getAttribute('datetime')) || ldFind(['datePublished', 'dateCreated'], 80) || '';
    const images = [];
    for (const img of Array.from(document.querySelectorAll('img'))) {
      const src = img.currentSrc || img.src || img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-actualsrc') || '';
      if (!/^https?:/i.test(src)) continue;
      images.push({ src, alt: norm(img.getAttribute('alt') || '').slice(0, 200), width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
      if (images.length >= 80) break;
    }
    const media = [];
    for (const el of Array.from(document.querySelectorAll('video, audio'))) {
      const sources = Array.from(el.querySelectorAll('source')).map((s) => s.src).filter(Boolean);
      media.push({ tag: el.tagName.toLowerCase(), src: el.currentSrc || el.src || '', sources, poster: el.poster || '', durationSec: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) / 1000 : null, width: el.videoWidth || 0, height: el.videoHeight || 0 });
      if (media.length >= 20) break;
    }
    const links = [];
    for (const a of Array.from(document.querySelectorAll('a[href]'))) {
      const href = a.href || '';
      if (!/^https?:/i.test(href)) continue;
      links.push({ href, text: norm(a.innerText || '').slice(0, 200) });
      if (links.length >= 500) break;
    }
    return {
      title, author, publishedAt, url: location.href, text,
      selectorUsed: main && main.tier === 'platform-specific' ? main.selector : null,
      selectorTier: tier,
      fallbackSelector: main && main.tier !== 'platform-specific' ? main.selector : (tier === 'jsonld-fallback' ? 'jsonld:articleBody' : null),
      extractorFallback: !(main && main.tier === 'platform-specific'),
      extractorStrategy: tier,
      fieldProvenance: { title: titleTier, author: authorTier, content: tier },
      fullText: clean((document.body && document.body.innerText) || '', 40000),
      images, media, links, meta,
      headings: Array.from(document.querySelectorAll('h1,h2,h3')).slice(0, 30).map((h) => norm(h.innerText || '').slice(0, 300)).filter(Boolean),
    };
  })()`;
}

/**
 * Bounded, business-signal-driven pre-harvest expression: waits for the
 * platform's own content marker instead of a fixed sleep, then expands visible
 * "Show more / 展开" controls (user-visible UI only, no automation evasion).
 */
export function buildBeforeHarvestExpression(def, mode = 'detail') {
  const sels = JSON.stringify(mode === 'search' ? (def.searchReadySelectors ?? []) : (def.detailReadySelectors ?? []));
  const expand = mode === 'detail';
  return `(async () => {
    const sels = ${sels};
    const ready = () => sels.some((s) => { try { return Boolean(document.querySelector(s)); } catch { return false; } });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 8 && !ready(); i += 1) await wait(250);
    ${expand ? `const moreRe = /^(?:展开|查看更多|显示全部|显示更多|Show more|See more|Read more|更多)$/iu;
    for (let k = 0; k < 3; k += 1) {
      const btn = Array.from(document.querySelectorAll('button, [role="button"], a')).find((el) => {
        const t = String(el.innerText || el.getAttribute('aria-label') || '').trim();
        return t.length <= 30 && moreRe.test(t) && el.offsetParent !== null;
      });
      if (!btn) break;
      btn.click();
      await wait(200);
    }` : ''}
    return true;
  })()`;
}

/** Query tokens for relevance gating (CJK bigrams + Latin/alphanumeric words). */
export function queryTokens(query) {
  const s = String(query ?? '').toLowerCase();
  const words = s.match(/[a-z0-9_]{3,}/gu) ?? [];
  const cjk = s.match(/[\u4e00-\u9fff]{2,}/gu) ?? [];
  const bigrams = [];
  for (const run of cjk) {
    for (let i = 0; i + 2 <= run.length; i += 1) bigrams.push(run.slice(i, i + 2));
  }
  return [...new Set([...words, ...bigrams])];
}

/**
 * Relevance gate for discovery/search results: a result counts as relevant
 * when at least one query token appears in its title or snippet. Prevents
 * "ok" statuses on completely off-topic discovery fallbacks.
 */
export function countRelevantResults(items, query) {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return (items ?? []).length;
  return (items ?? []).filter((it) => {
    const hay = String(`${it?.title ?? ''} ${it?.snippet ?? ''} ${it?.content?.text ?? ''}`).toLowerCase();
    return tokens.some((t) => hay.includes(t));
  }).length;
}

/** Strict relevance for lead-only fallbacks: require every query token. */
export function countStrictRelevantResults(items, query) {
  const tokens = queryTokens(query);
  if (tokens.length === 0) return (items ?? []).length;
  return (items ?? []).filter((it) => {
    const hay = String(`${it?.title ?? ''} ${it?.snippet ?? ''} ${it?.content?.text ?? ''}`).toLowerCase();
    return tokens.every((t) => hay.includes(t));
  }).length;
}

/** Merge title/snippet candidates from a page across duplicate anchors. */
export function cleanBrowserResults(def, page, maxResults) {
  return harvestResults(def, page, maxResults);
}
