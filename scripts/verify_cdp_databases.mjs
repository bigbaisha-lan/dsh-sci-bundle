/**
 * 用 CDP 逐个验证用户学校订阅的数据库清单是否可正常访问 / IP 认证是否生效。
 *
 * 纪律（合规边界）：
 *   - 只读公开入口页（数据库首页），不做登录、不破解验证码、不绕过访问控制
 *   - 每个站点开"新后台标签"，验完关闭，绝不碰用户已打开的标签
 *   - 只抽取标题 / URL / 认证关键词，不下载正文、不记录 cookie
 *
 * 通过浏览器级 CDP 的 Target.createTarget 创建 target，避免替换用户当前页。
 */
import { createCdpClient, cdpEndpoint } from '../packages/adapters/src/cdp.js';

const PORT = 9222;
const WS = globalThis.WebSocket;
if (!WS) throw new Error('Node 运行时没有 WebSocket（需要 Node 22+）');

const SITES = [
  { name: 'IEEE Xplore',        url: 'https://ieeexplore.ieee.org/' },
  { name: 'Web of Science',     url: 'https://www.webofscience.com/wos/woscc/basic-search' },
  { name: 'ScienceDirect',      url: 'https://www.sciencedirect.com/' },
  { name: 'SpringerLink',       url: 'https://link.springer.com/' },
  { name: 'CNKI',               url: 'https://www.cnki.net/' },
  { name: '万方',               url: 'https://www.wanfangdata.com.cn/' },
  { name: '维普',               url: 'http://www.cqvip.com/' },
  { name: 'Engineering Village',url: 'https://www.engineeringvillage.com/' },
  { name: 'ESI',                url: 'https://esi.clarivate.com/' },
  { name: 'InCites',            url: 'https://incites.clarivate.com/' },
];

// 认证/拦截关键词——用于判断 IP 认证是否生效、是否被登录墙/验证码拦住
const AUTH_HINTS = /access provided by|xihua|西华大学|机构认证|校园网|已登录|sign in|log in|请登录|登录|verify you are human|captcha|验证码|not authorized|unauthorized|access denied/i;

async function fetchJson(path, options) {
  const r = await fetch(cdpEndpoint(PORT, path), options);
  return await r.json();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 浏览器级 CDP：用于 create/close target
const version = await fetchJson('/json/version');
const browser = createCdpClient({ WebSocketImpl: WS, timeoutMs: 20000 });
await browser.attach(version.webSocketDebuggerUrl);

const results = [];
for (const site of SITES) {
  let targetId = null;
  try {
    const created = await browser.sendRaw('Target.createTarget', { url: site.url });
    targetId = created.targetId;

    // 等 target 出现在 /json/list 并拿到 webSocketDebuggerUrl
    let wsUrl = null;
    for (let i = 0; i < 20; i += 1) {
      await sleep(500);
      const list = await fetchJson('/json/list');
      const t = list.find((x) => x.id === targetId);
      if (t?.webSocketDebuggerUrl) { wsUrl = t.webSocketDebuggerUrl; break; }
    }
    if (!wsUrl) throw new Error('target 未获得 websocket');

    const page = createCdpClient({ WebSocketImpl: WS, timeoutMs: 20000 });
    await page.attach(wsUrl);

    // 等页面加载出标题
    let title = '';
    for (let i = 0; i < 24; i += 1) {
      await sleep(500);
      try { title = (await page.title()) || ''; } catch { /* 导航中 */ }
      if (title && title !== 'about:blank') break;
    }
    let href = '';
    try { href = (await page.currentUrl()) || ''; } catch { /* ignore */ }

    // 读前 1500 字符找认证关键词
    let snippet = '';
    try {
      snippet = (await page.evaluate(
        "(()=>{const s=document.body?document.body.innerText:'';return s.slice(0,1500)})()",
      )) || '';
    } catch { /* ignore */ }

    const hints = [...new Set((snippet.match(AUTH_HINTS) || []).map((x) => x.toLowerCase()))].slice(0, 6);
    results.push({
      name: site.name, requestedUrl: site.url, finalUrl: href,
      title: title || '(无标题)', authHints: hints,
      status: title ? 'LOADED' : 'EMPTY',
    });
    console.log(`${site.name.padEnd(22)} | ${title ? 'OK' : 'EMPTY'} | ${title || ''} | hints=[${hints.join(',')}]`);
    await page.close();
  } catch (e) {
    results.push({ name: site.name, requestedUrl: site.url, status: 'ERROR', error: String(e?.message ?? e) });
    console.log(`${site.name.padEnd(22)} | ERROR | ${String(e?.message ?? e).slice(0, 80)}`);
  } finally {
    if (targetId) {
      try { await browser.sendRaw('Target.closeTarget', { targetId }); } catch { /* ignore */ }
    }
  }
}

await browser.close();

const fs = await import('node:fs');
fs.writeFileSync('_research/cdp-databases-verification.json', JSON.stringify(results, null, 2), 'utf-8');
const ok = results.filter((r) => r.status === 'LOADED').length;
console.log(`\n=== 可加载 ${ok}/${SITES.length} ===`);
