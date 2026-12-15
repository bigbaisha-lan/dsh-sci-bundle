/**
 * 跨平台调研探测：AI agent 如何检索论文 + web_search 替代方案
 *
 * ## 为什么要写脚本而不是逐个手点
 *
 * 用户问的是一个**事实问题**："你到底有没有去这些平台"。
 * 唯一可信的回答方式是留下可复核的证据：
 * 每个平台的请求 URL、HTTP 状态、拿到的条数、失败原因。
 *
 * 手点几次然后凭记忆说"我去过"，和"我没去过"在可验证性上没有区别。
 *
 * ## 输出
 *
 * 写 `_research/platform-probe.json` + 同名 .md，
 * 由上层读取。不往 stdout 打大段内容（Windows 控制台会把中文搞乱）。
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('_research');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const report = { at: new Date().toISOString(), platforms: {}, searches: {}, derived: {} };

async function tryFetch(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? 25_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        ...(options.headers ?? {}),
      },
      signal: controller.signal,
      redirect: 'follow',
    });
    const text = await response.text();
    return { ok: true, status: response.status, text, finalUrl: response.url };
  } catch (error) {
    return { ok: false, status: null, error: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}

/* ============================================================ 1. GitHub */

async function probeGitHub() {
  const queries = [
    'AI agent literature search',
    'paper retrieval agent LLM',
    'arxiv mcp server',
    'research agent paper search',
    'systematic review automation LLM',
  ];
  const out = [];
  for (const q of queries) {
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=6`;
    const r = await tryFetch(url, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) {
      out.push({ query: q, ok: false, error: r.error });
      continue;
    }
    try {
      const json = JSON.parse(r.text);
      out.push({
        query: q,
        ok: true,
        total: json.total_count,
        items: (json.items ?? []).map((it) => ({
          name: it.full_name,
          stars: it.stargazers_count,
          updated: (it.pushed_at ?? '').slice(0, 10),
          desc: (it.description ?? '').slice(0, 150),
          url: it.html_url,
        })),
      });
    } catch (error) {
      out.push({ query: q, ok: false, error: `parse: ${error.message}` });
    }
  }
  report.platforms.github = out;
}

/* ============================================================ 2. YouTube */

async function probeYouTube(keyword) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(keyword)}`;
  const r = await tryFetch(url);
  if (!r.ok) return { ok: false, error: r.error, url };
  if (r.status !== 200) return { ok: false, error: `HTTP ${r.status}`, url };

  // 结果嵌在 ytInitialData 里
  const m = /var ytInitialData = (\{.+?\});<\/script>/s.exec(r.text);
  if (m === null) {
    return { ok: false, error: 'ytInitialData not found', bytes: r.text.length, url };
  }
  let json;
  try {
    json = JSON.parse(m[1]);
  } catch (error) {
    return { ok: false, error: `parse: ${error.message}`, url };
  }

  const videos = [];
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return;
    if (node.videoRenderer !== undefined) {
      const v = node.videoRenderer;
      videos.push({
        id: v.videoId,
        title: v.title?.runs?.[0]?.text ?? '',
        channel: v.ownerText?.runs?.[0]?.text ?? '',
        views: v.viewCountText?.simpleText ?? v.shortViewCountText?.simpleText ?? '',
        published: v.publishedTimeText?.simpleText ?? '',
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
      });
      return;
    }
    for (const value of Object.values(node)) walk(value);
  };
  walk(json);
  return { ok: true, url, count: videos.length, videos: videos.slice(0, 12) };
}

/* ============================================================ 3. B 站 */

async function probeBilibili(keyword) {
  // B 站搜索接口需要 referer，否则会被风控挡住
  const url = `https://api.bilibili.com/x/web-interface/wbi/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}`;
  const traditional = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}`;

  for (const target of [traditional, url]) {
    const r = await tryFetch(target, {
      headers: { Referer: 'https://www.bilibili.com/', Origin: 'https://www.bilibili.com' },
    });
    if (!r.ok) continue;
    try {
      const json = JSON.parse(r.text);
      if (json.code !== 0) {
        report.derived.bilibiliNote = `code=${json.code} message=${json.message ?? ''}`;
        continue;
      }
      const list = json.data?.result ?? [];
      return {
        ok: true,
        url: target,
        count: list.length,
        videos: list.slice(0, 12).map((v) => ({
          title: String(v.title ?? '').replace(/<[^>]+>/g, ''),
          author: v.author,
          play: v.play,
          duration: v.duration,
          url: `https://www.bilibili.com/video/${v.bvid ?? v.arcurl ?? ''}`,
        })),
      };
    } catch (error) {
      report.derived.bilibiliParseError = error.message;
    }
  }
  return { ok: false, error: 'all bilibili endpoints failed' };
}

/* ============================================================ 4-6. X / 抖音 / TikTok */

async function probeBlocked(name, url) {
  const r = await tryFetch(url, { timeoutMs: 20_000 });
  if (!r.ok) return { ok: false, platform: name, url, error: r.error };
  const lowered = r.text.toLowerCase();
  const loginWall = /log in|登录|sign in|登录后|请登录/.test(lowered);
  return {
    ok: r.status === 200 && !loginWall,
    platform: name,
    url,
    status: r.status,
    bytes: r.text.length,
    loginWall,
    note: loginWall
      ? '返回登录墙，未登录无法查看搜索结果'
      : r.status === 200
        ? '返回 200，但内容是否含真实结果为未解析'
        : `HTTP ${r.status}`,
    head: r.text.slice(0, 300).replace(/\s+/g, ' '),
  };
}

/* ============================================================ 7-8. 专家讨论源 */

async function probeHackerNews(keyword) {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(keyword)}&hitsPerPage=10`;
  const r = await tryFetch(url);
  if (!r.ok) return { ok: false, error: r.error, url };
  try {
    const json = JSON.parse(r.text);
    return {
      ok: true,
      url,
      count: json.nbHits,
      hits: (json.hits ?? []).slice(0, 10).map((h) => ({
        title: h.title ?? h.story_title ?? '(comment)',
        points: h.points,
        url: h.url ?? `https://news.ycombinator.com/item?id=${h.objectID}`,
        at: (h.created_at ?? '').slice(0, 10),
      })),
    };
  } catch (error) {
    return { ok: false, error: error.message, url };
  }
}

async function probeReddit(keyword) {
  const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(keyword)}&sort=relevance&limit=10`;
  const r = await tryFetch(url, { headers: { Accept: 'application/json' } });
  if (!r.ok) return { ok: false, error: r.error, url };
  if (r.status !== 200) return { ok: false, error: `HTTP ${r.status}`, url };
  try {
    const json = JSON.parse(r.text);
    const children = json?.data?.children ?? [];
    return {
      ok: true,
      url,
      count: children.length,
      posts: children.slice(0, 10).map((c) => ({
        title: c.data?.title,
        sub: c.data?.subreddit,
        score: c.data?.score,
        url: `https://reddit.com${c.data?.permalink ?? ''}`,
      })),
    };
  } catch (error) {
    return { ok: false, error: error.message, url, head: r.text.slice(0, 200) };
  }
}

/* ==================================================== 9. web_search 替代 */

async function probeSearchEngines(keyword) {
  const q = encodeURIComponent(keyword);
  const targets = [
    ['bing-cn', `https://cn.bing.com/search?q=${q}`],
    ['bing-global', `https://www.bing.com/search?q=${q}`],
    ['duckduckgo-html', `https://html.duckduckgo.com/html/?q=${q}`],
    ['duckduckgo-lite', `https://lite.duckduckgo.com/lite/?q=${q}`],
    ['startpage', `https://www.startpage.com/sp/search?query=${q}`],
    ['yandex', `https://yandex.com/search/?text=${q}`],
    ['qwant', `https://api.qwant.com/v3/search/web?q=${q}&count=10&locale=en_US&offset=0&device=desktop`],
    ['brave', `https://search.brave.com/search?q=${q}`],
    ['ecosia', `https://www.ecosia.org/search?q=${q}`],
    ['mojeek', `https://www.mojeek.com/search?q=${q}`],
    ['searx-be', `https://searx.be/search?q=${q}&format=json`],
    ['searx-tiekoetter', `https://searx.tiekoetter.com/search?q=${q}&format=json`],
    ['searxng-site', `https://searxng.site/search?q=${q}&format=json`],
    ['wikipedia-api', `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&format=json`],
    ['openalex', `https://api.openalex.org/works?search=${q}&per-page=3&select=doi,title`],
  ];

  const out = [];
  for (const [name, url] of targets) {
    const r = await tryFetch(url, { timeoutMs: 18_000 });
    if (!r.ok) {
      out.push({ name, url, ok: false, error: r.error });
      continue;
    }
    const blocked = /captcha|robot|自动化|验证|just a moment|access denied|403 forbidden|unusual traffic/i.test(r.text.slice(0, 4000));
    out.push({
      name,
      url,
      ok: r.status === 200 && !blocked,
      status: r.status,
      bytes: r.text.length,
      blocked,
      head: r.text.slice(0, 180).replace(/\s+/g, ' '),
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  return out;
}

/* ============================================================ 主流程 */

const KEYWORD_EN = 'AI agent literature search arxiv';
const KEYWORD_ZH = 'AI 检索论文 agent';

console.log('probing github…');
await probeGitHub();

console.log('probing youtube…');
report.platforms.youtube = await probeYouTube('AI agent literature search arxiv');
report.platforms.youtubeZh = await probeYouTube('AI 智能体 文献检索');

console.log('probing bilibili…');
report.platforms.bilibili = await probeBilibili(KEYWORD_ZH);
report.platforms.bilibiliEn = await probeBilibili('AI agent 论文检索');

console.log('probing x / douyin / tiktok…');
report.platforms.x = await probeBlocked('x', 'https://x.com/search?q=AI%20agent%20paper%20search&src=typed_query');
report.platforms.douyin = await probeBlocked('douyin', `https://www.douyin.com/search/${encodeURIComponent(KEYWORD_ZH)}`);
report.platforms.tiktok = await probeBlocked('tiktok', 'https://www.tiktok.com/search?q=AI%20agent%20literature%20review');

console.log('probing HN / reddit…');
report.platforms.hackernews = await probeHackerNews('literature search agent');
report.platforms.reddit = await probeReddit('AI agent paper search');

console.log('probing search engines…');
report.searches.engines = await probeSearchEngines(KEYWORD_EN);

await fs.mkdir(OUT_DIR, { recursive: true });
await fs.writeFile(path.join(OUT_DIR, 'platform-probe.json'), JSON.stringify(report, null, 2), 'utf8');

// 同时产出一份人可读的摘要
const lines = [`# 跨平台调研探测 · ${report.at}`, ''];
lines.push('## 平台可达性', '');
for (const [name, value] of Object.entries(report.platforms)) {
  const ok = Array.isArray(value) ? value.some((v) => v.ok) : value?.ok;
  lines.push(`- **${name}**: ${ok ? '可达' : '不可达'}`);
}
lines.push('', '## 搜索引擎', '');
for (const engine of report.searches.engines ?? []) {
  lines.push(`- ${engine.name}: ${engine.ok ? `可用 HTTP ${engine.status}` : `不可用 ${engine.error ?? `HTTP ${engine.status}`}${engine.blocked ? ' (反爬)' : ''}`}`);
}
await fs.writeFile(path.join(OUT_DIR, 'platform-probe.md'), lines.join('\n'), 'utf8');

console.log('done → _research/platform-probe.json');
