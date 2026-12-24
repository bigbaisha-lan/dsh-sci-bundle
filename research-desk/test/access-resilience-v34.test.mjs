import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  YTDLP_FORMATS, formatArgsFor, classifyYtdlpFailure, cookieStatesFor,
  ANONYMOUS_FIRST, SESSION_FIRST,
} from '../src/adapters/ytdlp-channel.js';
import { downloadPlatformMedia } from '../src/adapters/platform-media.js';
import { classifyGate } from '../src/adapters/browser-broker.js';
import {
  PLATFORM_DEFS, PLATFORM_IDS, buildDetailExpression, buildBeforeHarvestExpression,
  countRelevantResults, queryTokens, meaningfulTitleCandidate,
} from '../src/adapters/platform-registry.js';

test('yt-dlp channel: platform-neutral DASH selectors and transcript mode', () => {
  assert.match(YTDLP_FORMATS.video, /bv\*\[height<=720\]\+ba/u);
  assert.match(YTDLP_FORMATS.stream, /bv\*\[height<=480\]/u);
  assert.doesNotMatch(JSON.stringify(YTDLP_FORMATS), /'(?:160|18)'/u);
  assert.deepEqual(formatArgsFor('video').slice(-1), ['mp4']);
  assert.match(formatArgsFor('audio').join(' '), /bestaudio/u);
  assert.match(formatArgsFor('transcript').join(' '), /--write-auto-subs/u);
  assert.match(formatArgsFor('transcript').join(' '), /-live_chat/u);
  assert.equal(cookieStatesFor('youtube')[0], 'anonymous');
  assert.equal(cookieStatesFor('douyin')[0], 'session-fresh');
  assert.ok(ANONYMOUS_FIRST.has('youtube') && SESSION_FIRST.has('douyin'));
});

test('yt-dlp failure classifier: risk gates terminal, cookie-only format failure retryable once', () => {
  const captcha = classifyYtdlpFailure('ERROR: Sign in to confirm you are not a bot');
  assert.equal(captcha.reason, 'human-verification');
  assert.equal(captcha.terminal, true);
  const geo = classifyYtdlpFailure('ERROR: Video is not available in your country');
  assert.equal(geo.reason, 'geo_blocked');
  assert.equal(geo.terminal, true);
  const rate = classifyYtdlpFailure('ERROR: 429 Too Many Requests');
  assert.equal(rate.reason, 'rate_limited');
  assert.equal(rate.terminal, true);
  const stale = classifyYtdlpFailure('ERROR: Fresh cookies are needed', { cookieState: 'session-fresh' });
  assert.equal(stale.reason, 'cookie-stale');
  assert.equal(stale.terminal, true);
  const withCookie = classifyYtdlpFailure('ERROR: No video formats found!', { cookieState: 'session' });
  assert.equal(withCookie.reason, 'no-formats-with-session');
  assert.equal(withCookie.terminal, false);
  const anon = classifyYtdlpFailure('ERROR: No video formats found!', { cookieState: 'anonymous' });
  assert.equal(anon.reason, 'no-formats');
  assert.equal(anon.terminal, true);
});

test('browser gate classifier: reason codes and recovery actions for anti-bot / geo / rate limit', () => {
  const cap = classifyGate({ url: 'https://www.douyin.com/search/x', title: '验证码中间页', text: '' });
  assert.equal(cap.reason, 'human-verification');
  assert.match(cap.action, /by hand|手动|dedicated work browser/u);
  const geo = classifyGate({ url: 'https://www.tiktok.com/hk/about', title: 'TikTok', text: 'discontinued operating TikTok in Hong Kong' });
  assert.equal(geo.reason, 'geo_blocked');
  assert.equal(geo.type, 'region');
  const rate = classifyGate({ url: 'https://x.com/search', title: 'Too Many Requests', text: '' });
  assert.equal(rate.type, 'rate_limited');
  assert.equal(rate.reason, 'rate_limited');
  assert.equal(classifyGate({ url: 'https://example.org', title: '文章', text: '这是一篇正常文章，讲解европейский 与正常内容。' }), null);
});

test('DOM resilience: all 9 platform expressions compile, wait for ready signals and expand visible text', () => {
  for (const id of PLATFORM_IDS) {
    const def = PLATFORM_DEFS[id];
    assert.doesNotThrow(() => new Function('document', 'location', `return ${buildDetailExpression(def)}`), `detail expression for ${id}`);
    assert.doesNotThrow(() => new Function(`return ${buildBeforeHarvestExpression(def, 'detail')}`), `detail before-harvest for ${id}`);
    assert.doesNotThrow(() => new Function(`return ${buildBeforeHarvestExpression(def, 'search')}`), `search before-harvest for ${id}`);
  }
  const expr = buildBeforeHarvestExpression(PLATFORM_DEFS.facebook, 'detail');
  assert.match(expr, /querySelector/u);
  assert.match(expr, /Show more|展开/u);
  assert.match(expr, /setTimeout/u);
});

test('DOM harvest: JSON-LD description beats nav noise and line-wrapped URLs are restored', () => {
  const ld = [{ '@type': 'VideoObject', name: '真实标题', description: '这是视频简介中的真实描述内容，长度超过四十个字符，用于验证结构化数据优先于导航与推荐列表。' }];
  const doc = {
    title: '真实标题',
    querySelectorAll: (sel) => {
      if (sel === 'script[type="application/ld+json"]') return ld.map((o) => ({ textContent: JSON.stringify(o) }));
      if (sel === 'a[href]') return [{ href: 'https://github.com/SYSTRAN/faster-whisper', innerText: 'https:// github.com/SYSTRAN/faster-whisper' }];
      return [];
    },
    querySelector: () => null,
    body: { innerText: '导航 推荐 登录 猜你喜欢' },
  };
  const out = new Function('document', 'location', `return ${buildDetailExpression(PLATFORM_DEFS.web)}`)(doc, { href: 'https://example.org/v', pathname: '/v' });
  assert.match(out.text, /视频简介中的真实描述/u);
  assert.equal(out.extractorFallback, true);
  assert.match(out.extractorStrategy, /structured-data|jsonld/u);
});

test('relevance gate: CJK bigrams and Latin tokens reject off-topic discovery results', () => {
  const tokens = queryTokens('faster whisper 语音识别');
  assert.ok(tokens.includes('faster') && tokens.includes('语音') && tokens.includes('音识'));
  assert.equal(countRelevantResults([{ title: 'Faster Whisper 教程' }, { title: '宠物视频合集' }], 'faster whisper'), 1);
  assert.equal(countRelevantResults([{ title: '俄语搞笑视频' }, { title: '小狗日常' }], 'faster whisper'), 0);
  assert.equal(meaningfulTitleCandidate('@BeiJincaishen'), '');
  assert.equal(meaningfulTitleCandidate('Dec 31, 2025'), '');
  assert.ok(meaningfulTitleCandidate('OpenAI Whisper 教程'));
});

test('media download returns schema-safe info object even when sidecar metadata exists', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-media-schema-'));
  let writes = 0;
  const fakeRunChild = async (_bin, args) => {
    const out = args[args.indexOf('-o') + 1];
    const base = out.replace('%(id)s', 'jNQXAC9IVRw').replace('%(ext)s', '');
    fs.writeFileSync(`${base}.info.json`, JSON.stringify({ id: 'jNQXAC9IVRw', title: 'Fixture Title', duration: 19 }));
    writes += 1;
    if (writes === 1) fs.writeFileSync(`${base}.en.vtt`, 'WEBVTT\n');
    return { code: 0, stdout: '', stderr: '' };
  };
  try {
    const r = await downloadPlatformMedia('https://www.youtube.com/watch?v=jNQXAC9IVRw', {
      cfg: { reuseWorkBrowserSessionForMedia: false }, workdir: temp, kind: 'transcript',
      deps: { runChild: fakeRunChild },
    });
    assert.equal(r.status, 'ok', JSON.stringify({ errors: r.errors ?? [], attempts: r.session?.channelsTried }));
    assert.equal(typeof r.info, 'object');
    assert.notEqual(r.info, null);
    assert.equal(r.info.title, 'Fixture Title');
    assert.equal(r.files.length, 1);
    assert.equal(r.files[0].role, 'subtitle');
    assert.equal((r.errors ?? []).length, 0);
    // A second yt-dlp run that skips already-downloaded files must reuse the
    // cache instead of falsely reporting empty.
    const old = new Date(Date.now() - 60000);
    for (const name of fs.readdirSync(path.join(temp, '.desk', 'retrieval', 'media', 'youtube'))) {
      const f = path.join(temp, '.desk', 'retrieval', 'media', 'youtube', name);
      fs.utimesSync(f, old, old);
    }
    const cached = await downloadPlatformMedia('https://www.youtube.com/watch?v=jNQXAC9IVRw', {
      cfg: { reuseWorkBrowserSessionForMedia: false }, workdir: temp, kind: 'transcript',
      deps: { runChild: async () => ({ code: 0, stdout: '', stderr: '' }) },
    });
    assert.equal(cached.status, 'ok');
    assert.equal(cached.files.length, 1);
    assert.equal(cached.info.id, 'jNQXAC9IVRw');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
