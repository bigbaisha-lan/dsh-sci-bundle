import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLATFORM_IDS, PLATFORM_DEFS, getPlatform, platformFromUrl, isHostAllowedForPlatform,
  harvestResults, buildDetailExpression,
} from '../src/adapters/platform-registry.js';
import { searchGithub, retrievePlatformUrl, openPlatformSession, retrievePlatformMedia } from '../src/adapters/platform-access.js';
import { classifyGate, workBrowserSettings } from '../src/adapters/browser-broker.js';
import { toNetscapeCookies } from '../src/adapters/platform-media.js';
import { apply } from '../src/host/index.js';

test('platform registry covers the 9 kept platforms plus web and drops removed ones', () => {
  assert.equal(PLATFORM_IDS.length, 10);
  for (const id of ['github', 'youtube', 'bilibili', 'x', 'douyin', 'tiktok', 'facebook', 'wechat', 'vimeo', 'web']) {
    assert.ok(PLATFORM_DEFS[id], `missing platform ${id}`);
  }
  for (const id of ['xiaohongshu', 'zhihu', 'weibo', 'kuaishou']) {
    assert.equal(PLATFORM_DEFS[id], undefined, `${id} must be removed`);
    assert.equal(getPlatform(id), null);
  }
  assert.equal(platformFromUrl('https://www.zhihu.com/question/123'), null);
  assert.equal(platformFromUrl('https://weixin.sogou.com/weixin?type=2&query=x'), null);
  assert.equal(PLATFORM_DEFS.wechat.searchUrl, null, 'Sogou/WeChat search is removed');
  assert.equal(isHostAllowedForPlatform('wechat', 'https://weixin.sogou.com/weixin?type=2&query=x'), false);
  assert.ok(!PLATFORM_IDS.includes('reddit'), 'reddit was replaced by facebook');
  assert.equal(getPlatform('twitter').id, 'x');
  const ttFallbacks = PLATFORM_DEFS.tiktok.fallbackSearchUrls.map((fn) => fn('deepseek'));
  assert.deepEqual(ttFallbacks, ['https://www.tiktok.com/discover/deepseek', 'https://www.tiktok.com/tag/deepseek']);
});

test('host allowlist is exact per platform and rejects lookalike/private hosts', () => {
  assert.equal(isHostAllowedForPlatform('youtube', 'https://www.youtube.com/watch?v=x'), true);
  assert.equal(isHostAllowedForPlatform('youtube', 'https://youtube.com.evil.example/watch?v=x'), false);
  assert.equal(isHostAllowedForPlatform('x', 'https://x.com/a/status/1'), true);
  assert.equal(isHostAllowedForPlatform('x', 'https://twitter.com/a/status/1'), true);
  assert.equal(isHostAllowedForPlatform('wechat', 'https://mp.weixin.qq.com/s/abc'), true);
  assert.equal(isHostAllowedForPlatform('github', 'http://127.0.0.1:9222/json'), false);
  assert.equal(platformFromUrl('https://www.douyin.com/video/123').id, 'douyin');
  assert.equal(platformFromUrl('https://example.com/a'), null);
});

test('harvestResults canonicalizes, dedupes and drops navigation noise', () => {
  const ytLinks = [
    { href: 'https://www.youtube.com/', text: 'YouTube 首页', context: '' },
    { href: 'https://www.youtube.com/watch?v=NnCy-3KjnaY&pp=abc', title: 'DeepSeek Harness: An AI Agent Guide', text: '13:01 正在播放', context: '13:01 正在播放\nDeepSeek Harness: An AI Agent Guide\nCottonByte AI\n1个月前' },
    { href: 'https://www.youtube.com/watch?v=NnCy-3KjnaY&t=3', text: '重复链接', context: 'DeepSeek Harness: An AI Agent Guide' },
    { href: 'https://www.youtube.com/@CottonByte', text: '前往频道：CottonByte AI', context: '' },
  ];
  const out = harvestResults(PLATFORM_DEFS.youtube, { links: ytLinks }, 10);
  assert.equal(out.length, 1);
  assert.equal(out[0].canonical, 'https://www.youtube.com/watch?v=NnCy-3KjnaY');
  assert.match(out[0].title, /DeepSeek Harness/);

  const xLinks = [
    { href: 'https://x.com/alice/status/123456789?ref=abc', text: 'A real post title from X', context: 'A real post title from X\nposted 2h ago' },
    { href: 'https://x.com/alice/status/123456789', text: 'duplicate' },
  ];
  const xout = harvestResults(PLATFORM_DEFS.x, { links: xLinks }, 10);
  assert.equal(xout.length, 1);
  assert.equal(xout[0].canonical, 'https://x.com/alice/status/123456789');

  const bili = harvestResults(PLATFORM_DEFS.bilibili, { links: [
    { href: 'https://www.bilibili.com/video/BV1i24P6rEmt/?spm=abc', text: '689.2万 03:20', context: '689.2万 03:20\n大家好，这里是 DeepSeek Harness，正式入驻 B 站！\n11月2日' },
    { href: 'https://www.bilibili.com/', text: '首页', context: '' },
  ] }, 10);
  assert.equal(bili.length, 1);
  assert.equal(bili[0].canonical, 'https://www.bilibili.com/video/BV1i24P6rEmt/');
  assert.match(bili[0].title, /DeepSeek Harness/);

  const fb = harvestResults(PLATFORM_DEFS.facebook, { links: [
    { href: 'https://www.facebook.com/reel/?s=tab', title: 'Reels' },
    { href: 'https://www.facebook.com/search/videos/?q=deepseek', title: 'Marketplace' },
    { href: 'https://www.facebook.com/alandaonet/posts/pfbid02syZ4FqPWSa8MPQEXxefNNcNnbV9aDYsst5hjZi7ahYTzBP9jvCvRkyfRX33BWRyul', title: 'Alan Dao', context: 'DeepSeek post' },
    { href: 'https://www.facebook.com/permalink.php?story_fbid=pfbid123&id=61577175485744', title: 'Nova Buddy Bytes' },
  ] }, 10);
  assert.equal(fb.length, 2);
  assert.ok(fb.some((x) => x.canonical.includes('/alandaonet/posts/pfbid02')));
  assert.ok(fb.some((x) => x.canonical.includes('/permalink.php?story_fbid=pfbid123')));
});

test('detail expression is a self-contained browser expression with platform selectors', () => {
  const expr = buildDetailExpression(PLATFORM_DEFS.wechat);
  assert.equal(typeof expr, 'string');
  assert.match(expr, /#js_content/);
  assert.match(expr, /#activity-name/);
  assert.match(expr, /return \{/);
});

test('searchGithub maps REST results and surfaces auth/rate-limit failures', async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://api.github.com/search/repositories')) {
      const auth = new Headers(init.headers).get('authorization');
      if (auth === 'Bearer bad-token') return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 });
      return new Response(JSON.stringify({ total_count: 1, incomplete_results: false, items: [{ full_name: 'Octo/Test', html_url: 'https://github.com/Octo/Test', description: 'fixture', stargazers_count: 5, forks_count: 2, language: 'JavaScript', owner: { login: 'Octo' }, created_at: '2020-01-01T00:00:00Z' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
  const ok = await searchGithub('harness', { maxResults: 3, token: 'good-token' });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.engine, 'github-rest');
  assert.equal(ok.items[0].platform, 'github');
  assert.equal(ok.items[0].title, 'Octo/Test');
  assert.equal(ok.items[0].provenanceGrade, 'official-api');
  assert.equal(ok.items[0].author, 'Octo');
  const bad = await searchGithub('harness', { maxResults: 3, token: 'bad-token' });
  assert.equal(bad.status, 'auth_required');
  assert.equal(bad.items.length, 0);
  assert.ok(bad.errors.length > 0);
});

test('public scope reports login_required for session-only platforms without launching a browser', async () => {
  for (const url of ['https://www.douyin.com/video/123', 'https://www.tiktok.com/@a/video/1', 'https://www.facebook.com/a/posts/1']) {
    const r = await retrievePlatformUrl(url, { scope: 'public', cfg: {} });
    assert.equal(r.status, 'login_required', url);
    assert.equal(r.item.capability.status, 'login_required');
  }
});

test('classifyGate detects login, captcha, region and network blocks with honest notes', () => {
  assert.equal(classifyGate({ url: 'https://x.com/i/flow/login', title: 'Login', text: '' }).type, 'login');
  assert.equal(classifyGate({ url: 'https://x.com/i/jf/onboarding/web?redirect_after_login=%2Fsearch&mode=login', title: 'X', text: '登录' }).type, 'login');
  assert.equal(classifyGate({ url: 'https://www.douyin.com/search/x', title: '验证码中间页', text: '' }).type, 'captcha');
  assert.equal(classifyGate({ url: 'https://www.tiktok.com/hk/about', title: 'TikTok', text: 'We regret to inform you that we have discontinued operating TikTok in Hong Kong.' }).type, 'region');
  assert.equal(classifyGate({ url: 'chrome-error://chromewebdata/', title: 'x.com', text: '拒绝访问 HTTP ERROR 403' }).type, 'network');
  // Negative control: a normal detail page is not gated just because it has navigation labels.
  assert.equal(classifyGate({ url: 'https://www.bilibili.com/video/BV1i24P6rEmt/', title: '视频', text: '首页 登录 注册 这是一个正常视频页面，介绍了 DeepSeek Harness 插件的设计与用法。' }), null);
});

test('work browser settings are dedicated and cdpPort/access are honored', () => {
  const s = workBrowserSettings({ cdpPort: 9333, browserProfileDir: 'D:/profiles/ledger', browserAccess: true, browserAutoLaunch: false });
  assert.equal(s.port, 9333);
  assert.match(s.profileDir, /ledger$/);
  assert.equal(s.autoLaunch, false);
  assert.equal(s.enabled, true);
  const d = workBrowserSettings({});
  assert.match(d.profileDir, /argument-ledger[\\/]work-browser$/);
});

test('Netscape cookie serialization filters domains and never emits invalid includeSub flags', () => {
  const cookies = [
    { domain: '.youtube.com', name: 'SID', value: 'v1', path: '/', secure: true, expires: 2000000000 },
    { domain: 'www.youtube.com', name: 'PREF', value: 'v2', path: '/', secure: false, expires: -1 },
    { domain: '.example.com', name: 'OTHER', value: 'do-not-include', path: '/', secure: true, expires: 0 },
  ];
  const text = toNetscapeCookies(cookies, 'www.youtube.com', ['youtube.com', 'google.com']);
  const lines = text.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(lines.length, 2);
  for (const line of lines) {
    const cols = line.split('\t');
    assert.equal(cols[1], cols[0].startsWith('.') ? 'TRUE' : 'FALSE');
  }
  assert.equal(text.includes('do-not-include'), false);
});

test('session/media helpers report honest unsupported states without side effects', async () => {
  const s = await openPlatformSession('unknown-platform', {});
  assert.equal(s.status, 'unsupported');
  const m = await retrievePlatformMedia('https://weixin.sogou.com/weixin?type=2&query=x', { platform: 'wechat', cfg: {}, kind: 'audio' });
  // WeChat has no yt-dlp media adapter: report unsupported, never pretend.
  assert.equal(m.status, 'unsupported');
});

test('named-platform search falls back to domain-restricted host discovery and labels leads honestly', async () => {
  const tools = new Map();
  const hostTools = {
    web_search: { execute: async () => ({ sources: [
      { url: 'https://x.com/jack/status/20?ref=abc', title: 'jack on X', snippet: 'just setting up my twitter (twttr)' },
      { url: 'https://example.com/not-x', title: 'wrong domain', snippet: 'should be filtered' },
    ] }) },
  };
  const toolsService = {
    register(d) { tools.set(d.name, d); return () => tools.delete(d.name); },
    get(name) { return hostTools[name]; },
  };
  const ctx = {
    tools: toolsService,
    effect(fn) { if (typeof fn === 'function') fn(); },
    get(n) {
      if (n === 'tools') return toolsService;
      if (n === 'commands' || n === 'skills') return { register() { return () => {}; } };
      return undefined;
    },
    logger: { warn() {} },
  };
  apply(ctx, { registerSkills: false, proxy: '', asr: 'off' });
  const r = await tools.get('rd_retrieve').execute({ mode: 'search', platform: 'x', scope: 'public', query: 'jack twitter', maxResults: 3 }, { agent: {} });
  assert.equal(r.status, 'ok');
  assert.equal(r.engine, 'host-web-search-fallback');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].url, 'https://x.com/jack/status/20');
  assert.equal(r.items[0].provenanceGrade, 'search-result-lead');
  assert.match(r.items[0].capability.notes[0], /leads only/i);
  assert.match(r.notes[0], /not logged-in search/i);
});
