/**
 * Research Desk · CDP 浏览器桥（零依赖）
 * ============================================================================
 *
 * ## 用途
 *
 * 通过 CDP（Chrome DevTools Protocol）连接**用户自己启动并登录的 Edge**，
 * 读取用户有权访问的页面（IEEE / CNKI / 国内期刊），抽取可见文本。
 *
 * ## 合规边界（不可妥协）
 *
 * 1. 用户自己启动 Edge、自己登录、自己决定访问哪个 URL
 * 2. 我们不保存密码、不绕过验证码、不破解登录墙
 * 3. 遇到验证码/登录页 → 明确停下，让用户处理
 * 4. 只处理用户明确指定的条目，不做批量爬取
 * 5. 每一步写操作日志，可审计
 *
 * ## 为什么零依赖
 *
 * 插件要分享给朋友安装。Node 24 内置全局 `WebSocket`，
 * 因此不需要 puppeteer / ws 等外部包——朋友装上就能用。
 * 本机已验证：typeof WebSocket === 'function'。
 *
 * @module @research-desk/adapters/cdp
 */

/* ==========================================================================
 * CDP 协议基础
 * ========================================================================== */

/** 默认调试端口。用户启动 Edge 时指定。 */
export const DEFAULT_CDP_PORT = 9222;

/**
 * 构造 CDP HTTP 端点。
 */
export function cdpEndpoint(port = DEFAULT_CDP_PORT, pathname = '/json/list') {
  const p = Number.isInteger(port) && port > 0 ? port : DEFAULT_CDP_PORT;
  return `http://127.0.0.1:${p}${pathname}`;
}

/**
 * 从 /json/list 的返回里挑出可用的页面 target。
 *
 * 只看 type === 'page' 且有 webSocketDebuggerUrl 的，
 * 排除浏览器自身的扩展页/DevTools 页。
 */
export function selectPageTarget(targets, urlHint = '') {
  const list = Array.isArray(targets) ? targets : [];
  const pages = list.filter((t) => t?.type === 'page' && typeof t?.webSocketDebuggerUrl === 'string');
  if (pages.length === 0) return null;
  if (urlHint === '') return pages[0];
  const needle = String(urlHint).toLowerCase();
  return pages.find((t) => String(t.url ?? '').toLowerCase().includes(needle)) ?? null;
}

/**
 * 抽取当前页面可见文本（在页面上下文里执行）。
 *
 * 这段 JS 刻意保守：
 * - 去掉 script/style/noscript
 * - 归一化空白
 * - 限制长度，避免把整个页面塞进上下文
 */
export function extractTextExpression(maxChars = 8000) {
  const cap = Number.isInteger(maxChars) && maxChars > 0 ? maxChars : 8000;
  return `(function(){
    var clone = document.body ? document.body.cloneNode(true) : null;
    if (!clone) return '';
    var bad = clone.querySelectorAll('script,style,noscript,svg,iframe');
    for (var i=0;i<bad.length;i++) bad[i].remove();
    var text = (clone.innerText || clone.textContent || '').replace(/\\s+/g,' ').trim();
    return text.slice(0, ${cap});
  })()`;
}

/**
 * 检测页面是否是登录墙/验证码页。
 *
 * 命中就停下，让用户处理——不自动绕过。
 */
export function detectInterstitial(text, title = '') {
  const body = `${String(title ?? '')}\n${String(text ?? '')}`.toLowerCase();
  const content = String(text ?? '').trim();

  // 保险：真正的登录墙/验证码页正文都很短，且被登录提示主导。
  // 长正文（如 IEEE 论文页顶部导航含 "Personal Sign In"）几乎不可能是登录墙——
  // 这类导航字样出现在正文里是正常站点装饰，2026-11-19 实测 IEEE 就因此误报过。
  const LONG_BODY = 1200;
  const isLongBody = content.length >= LONG_BODY;

  const patterns = [
    { kind: 'captcha',
      re: /验证码|滑块验证|拖动滑块|请勿劫持|captcha|recaptcha|blockpuzzle|verify you are human/i },
    // 英文必须有明确上下文：裸的 "sign in" / "log in" 不能算——
    // IEEE/CNKI 每页导航都有 "Sign In"，那样会把正常论文页误判为登录墙。
    { kind: 'login',
      re: /统一身份认证|请先登录|登录后查看|登录后方可|please sign in|sign in to (continue|view|access)|log in to (continue|view|access)|login required|authentication required/i },
    { kind: 'ip-auth', re: /ip认证|机构认证|校园网认证|校外访问/i },
    { kind: 'empty', re: /^$/ },
  ];
  for (const p of patterns) {
    if (p.kind !== 'empty' && isLongBody) continue; // 长正文不是 interstitial
    if (p.re.test(body.trim() === '' ? '' : body)) return p.kind;
  }
  return null;
}

/**
 * 隐私保护：验证当前 URL 是否允许读取。
 *
 * ## 为什么必须有这一层
 *
 * CDP 权限极高——它能读浏览器里任何标签页，包括网银、邮箱、社交账号。
 * 如果不限制，一个"读论文页面"的工具可能被用来读用户的私人页面。
 *
 * 保护规则（不可妥协）：
 *   1. 禁止 file:// / chrome:// / about: / data: 等本地和内部页面
 *   2. 禁止 localhost（除非用户显式允许）
 *   3. 如果用户给了 allowHosts，只允许这些域名
 *   4. 不读取任何 cookie / 密码 / 表单值（由 extractTextExpression 保证）
 *
 * @param {string} url 当前页面 URL
 * @param {object} options
 * @param {string[]} [options.allowHosts] 允许的域名（精确或后缀匹配）
 * @returns {{allowed: boolean, reason: string|null}}
 */
export function checkReadPolicy(url, { allowHosts = DEFAULT_ALLOW_HOSTS } = {}) {
  let parsed;
  try {
    parsed = new URL(String(url ?? ''));
  } catch {
    return { allowed: false, reason: 'URL 无法解析' };
  }

  const protocol = parsed.protocol.toLowerCase();
  if (!['http:', 'https:'].includes(protocol)) {
    return { allowed: false, reason: `禁止读取非网页协议（${protocol}），包括本地文件/浏览器内部页` };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return { allowed: false, reason: '禁止读取 localhost 页面' };
  }

  if (Array.isArray(allowHosts) && allowHosts.length > 0) {
    const allowed = allowHosts.some((h) => {
      const needle = String(h).toLowerCase().replace(/^\./u, '');
      return host === needle || host.endsWith(`.${needle}`);
    });
    if (!allowed) {
      return { allowed: false, reason: `域名 ${host} 不在允许列表中` };
    }
  }

  return { allowed: true, reason: null };
}

/**
 * 默认允许的学术站点（域名后缀）。
 *
 * 这是"读论文"工具的合理边界：只读这些站点的页面，
 * 即便用户的浏览器开着网银也不会被读到。
 */
export const DEFAULT_ALLOW_HOSTS = Object.freeze([
  'ieeexplore.ieee.org',
  'ieee.org',
  'sciencedirect.com',
  'springer.com',
  'link.springer.com',
  'webofscience.com',
  'cnki.net',
  'kns.cnki.net',
  'wanfangdata.com.cn',
  'cqvip.com',
  'aas.net.cn',
  'jeit.ac.cn',
  'radars.ac.cn',
  'arxiv.org',
  'pubmed.ncbi.nlm.nih.gov',
  'pmc.ncbi.nlm.nih.gov',
  'nature.com',
  'sciencedirect.com',
  'mdpi.com',
  'wiley.com',
  'aclweb.org',
  'acm.org',
]);

/* ==========================================================================
 * CDP 客户端
 * ========================================================================== */

/**
 * 创建一个 CDP 会话。
 *
 * 用法：
 *   const client = await connectCdp({ port: 9222 });
 *   const targets = await client.listTargets();
 *   await client.attach(target.webSocketDebuggerUrl);
 *   const text = await client.evaluate(extractTextExpression());
 *   await client.close();
 */
export function createCdpClient({
  fetchImpl = null,
  WebSocketImpl = null,
  timeoutMs = 15000,
} = {}) {
  const doFetch = fetchImpl ?? ((...args) => fetch(...args));
  const WS = WebSocketImpl ?? (typeof WebSocket !== 'undefined' ? WebSocket : null);
  if (WS === null) {
    throw new Error('当前运行时没有 WebSocket；需要 Node 22+ 或注入 WebSocket 实现');
  }

  let socket = null;
  let nextId = 1;
  const pending = new Map();
  const events = [];

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (socket === null || socket.readyState !== 1) {
      reject(new Error('CDP WebSocket 未连接'));
      return;
    }
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP 命令超时：${method}`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer, method });
    socket.send(JSON.stringify({ id, method, params }));
  });

  const handleMessage = (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const entry = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error !== undefined) {
        entry.reject(new Error(`${entry.method} 失败：${msg.error.message ?? JSON.stringify(msg.error)}`));
      } else {
        entry.resolve(msg.result ?? {});
      }
      return;
    }
    if (msg.method !== undefined) {
      events.push({ at: new Date().toISOString(), method: msg.method });
      if (events.length > 500) events.shift();
    }
  };

  return {
    /**
     * 发送任意 CDP 命令（浏览器级 target 管理用，如 Target.createTarget）。
     * 这是底层出口——业务工具仍应使用下面的具名方法，别直接调它，
     * 只有确实需要 target 级操作时才用。
     */
    sendRaw(method, params = {}) {
      return send(method, params);
    },

    /** 列出浏览器标签页。 */
    async listTargets(port = DEFAULT_CDP_PORT) {
      const url = cdpEndpoint(port, '/json/list');
      const response = await doFetch(url);
      if (!response.ok) {
        throw new Error(`CDP HTTP ${response.status}（请确认 Edge 已用 --remote-debugging-port 启动）`);
      }
      const data = typeof response.json === 'function'
        ? await response.json()
        : JSON.parse(await response.text());
      return { url, targets: Array.isArray(data) ? data : [] };
    },

    /** 连接到一个页面的 debugger WebSocket。 */
    async attach(wsUrl, { onOpen } = {}) {
      if (typeof wsUrl !== 'string' || wsUrl === '') {
        throw new Error('缺少 webSocketDebuggerUrl');
      }
      await new Promise((resolve, reject) => {
        const ws = new WS(wsUrl);
        const timer = setTimeout(() => {
          try { ws.close(); } catch { /* ignore */ }
          reject(new Error('CDP WebSocket 连接超时'));
        }, timeoutMs);
        ws.onopen = () => {
          clearTimeout(timer);
          socket = ws;
          resolve();
        };
        ws.onerror = (error) => {
          clearTimeout(timer);
          reject(new Error(`CDP WebSocket 错误：${error?.message ?? 'unknown'}`));
        };
        ws.onmessage = (event) => handleMessage(event.data);
      });
      if (typeof onOpen === 'function') onOpen();
      return this;
    },

    /** 在页面上下文执行表达式。 */
    async evaluate(expression, { returnByValue = true } = {}) {
      const result = await send('Runtime.evaluate', {
        expression,
        returnByValue,
        awaitPromise: true,
      });
      if (result?.exceptionDetails !== undefined) {
        throw new Error(`页面脚本异常：${result.exceptionDetails.text ?? 'unknown'}`);
      }
      return result?.result?.value ?? null;
    },

    /**
     * 读取当前页面标题。
     *
     * 用 Runtime.evaluate 读 document.title，而不是 Page.getNavigationHistory：
     * 真实 Edge 测试发现 data: URL / 某些页面没有导航历史条目，
     * 返回 null。页面自身的 DOM 才是最可靠的真相。
     */
    async title() {
      return this.evaluate('document.title');
    },

    /** 读取当前页面 URL（同样以 DOM 为准）。 */
    async currentUrl() {
      return this.evaluate('location.href');
    },

    /** 导航到指定 URL（用户明确给出的）。 */
    async navigate(url) {
      const result = await send('Page.navigate', { url });
      return result;
    },

    /** 截取当前视口截图（base64），用于人工确认页面状态。 */
    async screenshot() {
      const result = await send('Page.captureScreenshot', { format: 'png' });
      return result?.data ?? null;
    },

    /** 事件日志（用于审计）。 */
    eventLog() {
      return events.slice();
    },

    /** 关闭连接。 */
    close() {
      if (socket !== null) {
        try { socket.close(); } catch { /* ignore */ }
        socket = null;
      }
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP 会话已关闭'));
      }
      pending.clear();
    },
  };
}

/**
 * 便捷函数：连接到第一个（或 URL 匹配的）页面。
 */
export async function connectToPage({
  port = DEFAULT_CDP_PORT,
  urlHint = '',
  fetchImpl,
  WebSocketImpl,
  timeoutMs,
} = {}) {
  const client = createCdpClient({ fetchImpl, WebSocketImpl, timeoutMs });
  const { url, targets } = await client.listTargets(port);
  const target = selectPageTarget(targets, urlHint);
  if (target === null) {
    client.close();
    return { ok: false, error: `没有可用页面 target（${url}）`, targetCount: targets.length };
  }
  await client.attach(target.webSocketDebuggerUrl);
  return { ok: true, client, target, endpoint: url, targetCount: targets.length };
}
