/**
 * Argument Ledger · per-round 9-platform access probe (v2, compliance SLA)
 * ============================================================================
 * A round is PASS only when every platform delivers its *supported*
 * capabilities through at least one compliant channel, with business fields
 * present and no blind DOM fallback:
 *
 *   - GitHub / YouTube / Bilibili / X / Douyin / TikTok / Facebook / Vimeo:
 *       search (>= 2 query-relevant leads) + detail read (platform selector,
 *       structured data from the platform's own page, or an official API).
 *   - WeChat Official Accounts: THERE IS NO SEARCH CAPABILITY by design
 *       (Sogou backend removed per user decision); a round requires the
 *       article-URL read channel only.
 *
 * Browser-side cold starts / hydration flakiness are retried inside the
 * adapters (bounded, same compliant channel). Captcha / login / region /
 * rate-limit gates are never retried with evasion: they surface as explicit
 * `login_required` / `blocked` with a recovery action.
 *
 * Usage: node research/probes/platform-round.mjs [--query="..."] [--soft]
 * Exit code: 0 = every platform PASS; 1 = at least one platform degraded.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setProxySetting } from '../../research-desk/src/adapters/transport.js';
import { searchGithub, searchPlatformBrowser, retrievePlatformUrl } from '../../research-desk/src/adapters/platform-access.js';
import { PLATFORM_IDS } from '../../research-desk/src/adapters/platform-registry.js';
import { ensureWorkBrowser } from '../../research-desk/src/adapters/browser-broker.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOFT = process.argv.includes('--soft');
const QUERY = (process.argv.find((a) => a.startsWith('--query=')) ?? '').slice(8) || 'faster whisper';
const NINE = PLATFORM_IDS.filter((id) => id !== 'web');
const URLS = {
  github: 'https://github.com/SYSTRAN/faster-whisper',
  youtube: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
  bilibili: 'https://www.bilibili.com/video/BV1LiUfzYEUT/',
  x: 'https://x.com/MarkBaii/status/2134260056028053517',
  douyin: 'https://www.douyin.com/video/7695788511827365130',
  tiktok: 'https://www.tiktok.com/@pinos781/video/7695876638248078612',
  facebook: 'https://www.facebook.com/reel/1850356815969468',
  wechat: 'https://mp.weixin.qq.com/s/xqyrRaiBpIcf0jeJzP7W0g',
  vimeo: 'https://vimeo.com/76979871',
};
/** Platforms whose supported capability set does NOT include keyword search. */
const NO_SEARCH = new Set(['wechat']);
/** Non-blind detail extraction strategies accepted for PASS. */
const OK_STRATEGIES = new Set(['platform-specific', 'structured-data', 'platform-cleaned']);
const cfg = { proxy: 'auto', cdpPort: 9222, browserAccess: true, browserAutoLaunch: true };

setProxySetting('auto');

function tokens(q) {
  return String(q).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3);
}
function relevance(items, q) {
  const ts = tokens(q);
  if (ts.length === 0) return null;
  const perItem = items.map((x) => {
    const hay = String(`${x.title ?? ''} ${x.content?.text ?? ''}`).toLowerCase();
    const hit = ts.filter((t) => hay.includes(t)).length;
    return Number((hit / ts.length).toFixed(2));
  });
  const relevant = perItem.filter((r) => r >= 0.5).length;
  return { relevant, of: items.length, ratios: perItem };
}

const startedAt = new Date().toISOString();
// Warm the dedicated work browser so the first platform is not penalised by a
// cold Edge launch (the main cause of transient empty searches).
let warm = null;
try {
  const b = await ensureWorkBrowser(cfg, { headless: cfg.browserHeadless === true });
  warm = { status: b.status ?? 'unknown', launched: b.launched === true, port: b.port ?? null };
} catch (e) {
  warm = { status: 'error', error: String(e?.message ?? e).slice(0, 160) };
}
process.stdout.write(`work-browser warm-up: ${warm.status}${warm.launched ? ' (launched)' : ''}\n`);

const rows = [];
for (const platform of NINE) {
  const row = { platform, query: QUERY, requires: NO_SEARCH.has(platform) ? ['detail'] : ['search', 'detail'], search: null, detail: null, verdict: null, recovery: [] };
  if (!NO_SEARCH.has(platform)) {
    try {
      if (platform === 'github') {
        const r = await searchGithub(QUERY, { maxResults: 5 });
        row.search = {
          status: r.status, engine: r.engine, count: r.items.length,
          titles: r.items.map((x) => x.title),
          relevance: relevance(r.items, QUERY),
          errors: r.errors ?? [],
        };
      } else {
        const r = await searchPlatformBrowser(platform, QUERY, { cfg, maxResults: 5, scope: 'auto' });
        row.search = {
          status: r.status, engine: r.engine, count: r.items.length,
          titles: r.items.map((x) => x.title),
          relevance: relevance(r.items, QUERY),
          errors: r.errors ?? [],
          notes: r.notes ?? [],
        };
      }
    } catch (e) {
      row.search = { status: 'error', error: String(e?.message ?? e).slice(0, 200) };
    }
  } else {
    row.search = { status: 'not-applicable', engine: 'none', count: 0, relevance: null, errors: [], notes: ['WeChat search is intentionally unsupported (Sogou backend removed).'] };
  }
  try {
    const r = await retrievePlatformUrl(URLS[platform], { platform, scope: 'auto', cfg });
    const it = r.item ?? {};
    row.detail = {
      status: r.status, via: it.raw?.extractorStrategy ?? null, title: it.title ?? '',
      chars: it.content?.chars ?? 0, truncated: it.content?.truncated ?? false,
      extractorStrategy: it.raw?.extractorStrategy ?? null,
      extractorFallback: it.raw?.extractorFallback ?? false,
      fieldProvenance: it.raw?.fieldProvenance ?? null,
      notes: it.capability?.notes ?? [],
    };
  } catch (e) {
    row.detail = { status: 'error', error: String(e?.message ?? e).slice(0, 200) };
  }
  const reasons = [];
  if (row.requires.includes('search')) {
    if (row.search.status !== 'ok') {
      reasons.push(`search:${row.search.status}`);
      for (const e of row.search.errors ?? []) if (e?.notes) row.recovery.push(...e.notes.filter((n) => typeof n === 'string').slice(0, 2));
    } else if ((row.search.relevance?.relevant ?? 0) < 2) reasons.push('search:relevance-drift');
  }
  const viaApi = ['rest', 'view', 'oembed', 'oembed+watch-embedded'].includes(row.detail.via);
  if (row.detail.status !== 'ok') {
    reasons.push(`detail:${row.detail.status}`);
    for (const n of row.detail.notes ?? []) if (/恢复动作|Log in|authorized /iu.test(n)) row.recovery.push(n);
  } else if (!viaApi && !OK_STRATEGIES.has(row.detail.extractorStrategy) && row.detail.extractorStrategy !== null) {
    reasons.push(`detail:blind-fallback(${row.detail.extractorStrategy})`);
  }
  row.verdict = reasons.length === 0 ? 'pass' : `degraded:${reasons.join(',')}`;
  rows.push(row);
  const engine = row.search.engine ?? '-';
  const strat = row.detail.extractorStrategy ?? row.detail.via ?? '-';
  process.stdout.write(`${platform.padEnd(9)} search=${row.search.status}${row.requires.includes('search') ? `(${engine})` : ''} detail=${row.detail.status}(${strat}) → ${row.verdict}\n`);
}

const report = {
  generatedAt: new Date().toISOString(), startedAt, query: QUERY, warm,
  passCount: rows.filter((r) => r.verdict === 'pass').length,
  total: rows.length, rows,
};
fs.writeFileSync(path.join(HERE, 'platform-round.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
fs.appendFileSync(path.join(HERE, 'platform-round-history.jsonl'), `${JSON.stringify({ generatedAt: report.generatedAt, query: QUERY, passCount: report.passCount, total: report.total, verdicts: rows.map((r) => [r.platform, r.verdict]) })}\n`, 'utf8');
const md = [
  `# 9 平台每轮访问探针（${report.generatedAt}）`,
  '',
  `查询：\`${QUERY}\`｜严格通过：**${report.passCount}/${report.total}**｜work-browser warm-up：${warm.status}`,
  '',
  '| 平台 | 要求 | 检索状态/引擎 | 检索相关性 | 详情状态/抽取策略 | 判定 |',
  '|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.platform} | ${r.requires.join('+')} | ${r.search.status} / ${r.search.engine ?? '-'} | ${r.search.relevance ? `${r.search.relevance.relevant}/${r.search.relevance.of}` : '-'} | ${r.detail.status} / ${r.detail.extractorStrategy ?? r.detail.via ?? '-'} | ${r.verdict} |`),
  '',
];
fs.writeFileSync(path.join(HERE, 'platform-round.md'), md.join('\n'), 'utf8');
if (!SOFT && report.passCount !== report.total) process.exitCode = 1;
