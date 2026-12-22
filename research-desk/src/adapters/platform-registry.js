/**
 * Argument Ledger · platform registry (v3)
 * ============================================================================
 * 13 supported platforms + generic web. Each definition records:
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
  'github', 'youtube', 'bilibili', 'x', 'douyin', 'tiktok', 'xiaohongshu',
  'zhihu', 'weibo', 'kuaishou', 'facebook', 'wechat', 'vimeo', 'web',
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
function canonicalXhs(href) {
  const m = /xiaohongshu\.com\/(?:explore|discovery\/item)\/([0-9a-zA-Z]+)/u.exec(href);
  return m ? `https://www.xiaohongshu.com/explore/${m[1]}` : null;
}
function canonicalZhihu(href) {
  const m = /zhihu\.com\/(question\/(\d+)(?:\/answer\/(\d+))?|p\/(\d+))/u.exec(href);
  if (!m) return null;
  if (m[4]) return `https://zhuanlan.zhihu.com/p/${m[4]}`;
  return `https://www.zhihu.com/question/${m[2]}${m[3] ? `/answer/${m[3]}` : ''}`;
}
function canonicalWeibo(href) {
  const m = /weibo\.com\/(?:detail|status)\/([0-9A-Za-z]+)/u.exec(href);
  if (m) return `https://weibo.com/detail/${m[1]}`;
  const m2 = /weibo\.(?:com|cn)\/\d+\/([0-9A-Za-z]+)/u.exec(href);
  if (m2) return stripHash(href);
  const m3 = /m\.weibo\.cn\/(?:detail|status)\/([0-9A-Za-z]+)/u.exec(href);
  return m3 ? `https://m.weibo.cn/detail/${m3[1]}` : null;
}
function canonicalKuaishou(href) {
  const m = /kuaishou\.com\/(short-video|photo)\/([0-9A-Za-z_-]+)/u.exec(href);
  return m ? `https://www.kuaishou.com/${m[1]}/${m[2]}` : null;
}
function canonicalWechat(href) {
  if (/mp\.weixin\.qq\.com\/s(?:\?|\/)/u.test(href)) return href;
  if (/weixin\.sogou\.com\/link\?url=/u.test(href)) return href;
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
    canonicalize: null, browserSearch: false, apiSearch: true, detailSelectors: { content: ['article.markdown-body', '.markdown-body', 'main'], title: ['h1'], author: [] },
  },
  youtube: {
    id: 'youtube', name: 'YouTube', kind: 'video', hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'music.youtube.com'],
    home: 'https://www.youtube.com/', loginUrl: 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
    searchUrl: (q) => `https://www.youtube.com/results?search_query=${enc(q)}`,
    canonicalize: canonicalYoutube, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['ytd-watch-metadata #description-inline-expander', '#description-inline-expander', '#description', 'main'], title: ['h1.ytd-watch-metadata yt-formatted-string', 'h1 title', 'h1'], author: ['ytd-video-owner-renderer #channel-name a', '#owner #channel-name a', '#upload-info #owner a'] },
    media: { ytdlp: true, transcript: true },
  },
  bilibili: {
    id: 'bilibili', name: '哔哩哔哩', kind: 'video', hosts: ['bilibili.com', 'www.bilibili.com', 'search.bilibili.com', 'm.bilibili.com', 'b23.tv', 'space.bilibili.com'],
    home: 'https://www.bilibili.com/', loginUrl: 'https://passport.bilibili.com/login',
    searchUrl: (q) => `https://search.bilibili.com/all?keyword=${enc(q)}`,
    canonicalize: canonicalBilibili, browserSearch: true, scrollSteps: 1, settleMs: 4500,
    detailSelectors: { content: ['#v_desc', '.basic-desc-info', '.video-info-container', 'main'], title: ['h1.video-title', 'h1[title]', 'h1'], author: ['.up-name', '.up-info .name', '.up-detail-top .name'] },
    media: { ytdlp: true, transcript: true },
  },
  x: {
    id: 'x', name: 'X (Twitter)', kind: 'post', hosts: ['x.com', 'twitter.com', 'www.x.com', 'www.twitter.com', 'mobile.x.com', 'mobile.twitter.com'],
    home: 'https://x.com/', loginUrl: 'https://x.com/i/flow/login',
    searchUrl: (q) => `https://x.com/search?q=${enc(q)}&src=typed_query&f=top`,
    canonicalize: canonicalX, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['article[data-testid="tweet"]', 'article'], title: ['article[data-testid="tweet"] [data-testid="tweetText"]'], author: ['[data-testid="User-Name"]'] },
    media: { ytdlp: true, transcript: false },
  },
  douyin: {
    id: 'douyin', name: '抖音', kind: 'video', hosts: ['douyin.com', 'www.douyin.com', 'v.douyin.com', 'iesdouyin.com', 'www.iesdouyin.com'],
    home: 'https://www.douyin.com/', loginUrl: 'https://www.douyin.com/',
    searchUrl: (q) => `https://www.douyin.com/search/${enc(q)}?type=video`,
    canonicalize: canonicalDouyin, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['[data-e2e="detail-video-info"]', '[data-e2e="video-desc"]', '[data-e2e="note-desc"]', 'main'], title: ['[data-e2e="video-title"]', '[data-e2e="detail-video-title"]'], author: ['[data-e2e="video-author-name"]', '[data-e2e="user-name"]'] },
    media: { ytdlp: true, transcript: true },
  },
  tiktok: {
    id: 'tiktok', name: 'TikTok', kind: 'video', hosts: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com'],
    home: 'https://www.tiktok.com/', loginUrl: 'https://www.tiktok.com/login',
    searchUrl: (q) => `https://www.tiktok.com/search?q=${enc(q)}`,
    fallbackSearchUrls: [(q) => `https://www.tiktok.com/discover/${enc(q)}`, (q) => `https://www.tiktok.com/tag/${enc(q)}`],
    canonicalize: canonicalTiktok, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['[data-e2e="video-desc"]', '[data-e2e="browse-video-desc"]', '[data-e2e="search-video-desc"]', 'main'], title: ['h1[data-e2e="video-desc"]', 'h1'], author: ['[data-e2e="video-author-name"]', '[data-e2e="browse-username"]', '[data-e2e="user-name"]'] },
    media: { ytdlp: true, transcript: true },
  },
  xiaohongshu: {
    id: 'xiaohongshu', name: '小红书', kind: 'post', hosts: ['xiaohongshu.com', 'www.xiaohongshu.com', 'xhslink.com'],
    home: 'https://www.xiaohongshu.com/', loginUrl: 'https://www.xiaohongshu.com/login',
    searchUrl: (q) => `https://www.xiaohongshu.com/search_result?keyword=${enc(q)}`,
    canonicalize: canonicalXhs, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['#detail-desc', '.note-text', '.note-content', 'main'], title: ['#detail-title', '.note-title'], author: ['.username', '.author-name', '.info .name'] },
  },
  zhihu: {
    id: 'zhihu', name: '知乎', kind: 'article', hosts: ['zhihu.com', 'www.zhihu.com', 'zhuanlan.zhihu.com'],
    home: 'https://www.zhihu.com/', loginUrl: 'https://www.zhihu.com/signin',
    searchUrl: (q) => `https://www.zhihu.com/search?type=content&q=${enc(q)}`,
    canonicalize: canonicalZhihu, browserSearch: true, scrollSteps: 1, settleMs: 4500,
    detailSelectors: { content: ['.RichContent-inner', '.Post-RichText', '.AnswerItem', 'article', 'main'], title: ['.QuestionHeader-title', '.Post-Title', '.ContentItem-title'], author: ['.AuthorInfo-name', '.Post-Author .UserLink-link'] },
  },
  weibo: {
    id: 'weibo', name: '微博', kind: 'post', hosts: ['weibo.com', 'www.weibo.com', 's.weibo.com', 'm.weibo.cn', 'passport.weibo.com', 'passport.weibo.cn'],
    home: 'https://weibo.com/', loginUrl: 'https://weibo.com/login.php',
    searchUrl: (q) => `https://s.weibo.com/weibo?q=${enc(q)}`,
    canonicalize: canonicalWeibo, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['.detail_wbtext', '.WB_text', 'article', '[class*="weibo-text"]', 'main'], title: ['.detail_title', 'h1'], author: ['.username', '.nick-name', '.ProfileHeader_name'] },
  },
  kuaishou: {
    id: 'kuaishou', name: '快手', kind: 'video', hosts: ['kuaishou.com', 'www.kuaishou.com', 'v.kuaishou.com', 'live.kuaishou.com'],
    home: 'https://www.kuaishou.com/', loginUrl: 'https://www.kuaishou.com/',
    searchUrl: (q) => `https://www.kuaishou.com/search/video?searchKey=${enc(q)}`,
    canonicalize: canonicalKuaishou, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['.video-info', '.work-desc', '[class*="video-desc"]', 'main'], title: ['.video-title', 'h1'], author: ['.user-name', '.author-name'] },
  },
  facebook: {
    id: 'facebook', name: 'Facebook', kind: 'post', hosts: ['facebook.com', 'www.facebook.com', 'm.facebook.com', 'mbasic.facebook.com'],
    home: 'https://www.facebook.com/', loginUrl: 'https://www.facebook.com/login',
    searchUrl: (q) => `https://www.facebook.com/search/top?q=${enc(q)}`,
    canonicalize: canonicalFacebook, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['[role="article"]', '[data-ad-preview="message"]', 'main'], title: ['h1', '[role="heading"]'], author: ['[role="article"] h3 a', '[role="article"] h4 a', 'strong a'] },
    media: { ytdlp: true, transcript: false },
  },
  wechat: {
    id: 'wechat', name: '微信公众号', kind: 'article', hosts: ['mp.weixin.qq.com', 'weixin.sogou.com', 'weixin.qq.com', 'www.weixin.qq.com', 'res.wx.qq.com'],
    home: 'https://mp.weixin.qq.com/', loginUrl: 'https://mp.weixin.qq.com/',
    searchUrl: (q) => `https://weixin.sogou.com/weixin?type=2&query=${enc(q)}`,
    canonicalize: canonicalWechat, browserSearch: true, scrollSteps: 0, settleMs: 4500,
    detailSelectors: { content: ['#js_content', '.rich_media_content', 'article', 'main'], title: ['#activity-name', '.rich_media_title', 'h1'], author: ['#js_name', '.rich_media_meta_nickname'] },
  },
  vimeo: {
    id: 'vimeo', name: 'Vimeo', kind: 'video', hosts: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
    home: 'https://vimeo.com/', loginUrl: 'https://vimeo.com/log_in',
    searchUrl: (q) => `https://vimeo.com/search?q=${enc(q)}`,
    canonicalize: canonicalVimeo, browserSearch: true, scrollSteps: 1, settleMs: 5000,
    detailSelectors: { content: ['[data-testid="description"]', '.clip_description', 'main'], title: ['h1[data-testid="title"]', 'h1'], author: ['[data-testid="owner"] a', '.byline a'] },
    media: { ytdlp: true, transcript: true },
  },
  web: {
    id: 'web', name: '通用网页', kind: 'page', hosts: [], home: 'https://example.com/', loginUrl: '',
    searchUrl: null, canonicalize: null, browserSearch: false,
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
const METRIC_LINE = /^(?:\d[\d.,]*[万亿万kKmM]?\s*(?:次播放|播放|观看|views?|likes?|comments?|分享|收藏)?\s*[·•|/]?\s*)+|^\d{1,2}:\d{2}(?::\d{2})?$|^(?:\d+\s*(?:天|小时|分钟|个月|年|周)前|(?:just now|yesterday|\d+\s*(?:days?|hours?|minutes?|months?|years?) ago))$/iu;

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
  const candidates = [link.title, link.text, ...lines].map(meaningfulTitleCandidate).filter(Boolean);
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
    const pick = (sels) => { for (const sel of sels) { let el; try { el = document.querySelector(sel); } catch { el = null; } if (el) { const t = clean(el.innerText || el.textContent || '', 40000); if (t.length > 20) return { text: t, selector: sel }; } } return null; };
    const pickText = (sels) => { for (const sel of sels) { let el; try { el = document.querySelector(sel); } catch { el = null; } if (el) { const t = norm(el.innerText || el.textContent || '').slice(0, 300); if (t.length > 1) return t; } } return ''; };
    const meta = {};
    for (const m of Array.from(document.querySelectorAll('meta[property], meta[name]'))) {
      const k = m.getAttribute('property') || m.getAttribute('name');
      if (k && /^(og:|twitter:|description|author|article:|video:|music:)/i.test(k)) meta[k] = norm(m.content || '').slice(0, 1000);
    }
    const isFacebook = ${def.id === 'facebook'};
    const fbArts = isFacebook ? Array.from(document.querySelectorAll('[role="article"]')) : [];
    const pathKey = location.pathname.replace(/\\/+$/u, '');
    const fbCandidates = isFacebook ? fbArts.filter((a) => { const t = norm(a.innerText); return t.length > 40 && !/(推荐帖子|Suggested for you|相关推荐)/iu.test(t); }) : [];
    const fbPost = isFacebook ? (fbCandidates.find((a) => Array.from(a.querySelectorAll('a[href]')).some((x) => {
      try { return new URL(x.href).pathname.replace(/\\/+$/u, '') === pathKey; } catch { return false; }
    })) || fbCandidates.sort((a, b) => norm(b.innerText).length - norm(a.innerText).length)[0] || null) : null;
    const main = fbPost ? { text: clean(fbPost.innerText || '', 40000), selector: 'facebook-main-post-article' } : pick(${content});
    const fallback = document.querySelector('article, main');
    const text = main ? main.text : clean((fallback && fallback.innerText) || (document.body && document.body.innerText) || '', 40000);
    const title = isFacebook ? norm((document.title || '').replace(/^\\(\\d+\\)\\s*/u, '').replace(/\\s*\\|\\s*Facebook$/iu, '')) : (pickText(${titleSels}) || meta['og:title'] || meta['twitter:title'] || norm(document.title || ''));
    let author = isFacebook ? '' : (pickText(${authorSels}) || meta.author || meta['article:author'] || meta['twitter:creator'] || '');
    if (isFacebook) {
      const lines = (fbPost?.innerText || '').split(/\\n+/u).map((x) => norm(x)).filter(Boolean);
      author = lines.find((l) => l !== '作者' && l !== 'Author' && l.length > 1 && l.length < 120 && !/^\\d|前$|ago$/u.test(l)) || '';
    }
    const timeEl = document.querySelector('meta[property="article:published_time"]');
    const timeTag = document.querySelector('time[datetime]');
    const publishedAt = (timeEl && timeEl.content) || (timeTag && timeTag.getAttribute('datetime')) || '';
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
      selectorUsed: main ? main.selector : null,
      fullText: clean((document.body && document.body.innerText) || '', 40000),
      images, media, links, meta,
      headings: Array.from(document.querySelectorAll('h1,h2,h3')).slice(0, 30).map((h) => norm(h.innerText || '').slice(0, 300)).filter(Boolean),
    };
  })()`;
}

/** Merge title/snippet candidates from a page across duplicate anchors. */
export function cleanBrowserResults(def, page, maxResults) {
  return harvestResults(def, page, maxResults);
}
