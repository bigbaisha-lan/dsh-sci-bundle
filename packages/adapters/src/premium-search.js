/**
 * Research Desk · 付费/注册制检索源适配器
 * ============================================================================
 * 三个需要 API key 的检索源：Web of Science Starter、Springer Nature、
 * Elsevier（Scopus / ScienceDirect）。
 *
 * ## 为什么单独一个模块
 *
 * 这三个源和 `search.js` 里的免费源（OpenAlex/Crossref/arXiv）不同：
 *   - 需要凭据，且凭据**不能进配置/会话日志**
 *   - 字段结构各家不同，且**官方文档会过时**——本模块全部按 2026-11-21
 *     真实调用验证过的结构解析，不照抄记忆或第三方源码
 *
 * ## 关键：fetch 可注入，凭据由调用方传入
 *
 * 所有导出函数都接受 `{ fetchImpl, ... }`，凭据作为参数传入而非在模块里读环境。
 * 这样：(1) 自检可以用假 fetch 验证解析逻辑；(2) 真实 key 只在 Host 层
 * 从 `ctx.credentials` 解析后传入，绝不落盘、绝不进日志。
 *
 * ## 真实调用验证（2026-11-21，证据级别 L2）
 *
 * - WoS: `/v1/documents`，命中字段 `citations.count`（不是过时的 `timesCited`），
 *   DOI 在 `identifiers.doi`，刊名在 `source.sourceTitle`；实测一篇 SAR 论文 citations=65。
 * - Springer OA: `/openaccess/json`，key 放 URL 参数 `api_key=`，记录数组在 `records`；
 *   实测返回真实 OA 论文。Meta 端点 `/meta/v2/json` 结构类似（records）。
 * - Elsevier: `https://api.elsevier.com/content/search/scopus`，请求头 `X-ELS-APIKey`，
 *   总数在 `search-results['opensearch:totalResults']`，条目在 `search-results.entry`；
 *   实测 "synthetic aperture radar" 返回 8638 条。
 *
 * @module @research-desk/adapters/premium-search
 */

const UA = 'ResearchDesk/0.1 (academic research plugin)';

const defaultFetch = (...args) => fetch(...args);

/** 把上游 HTTP 错误变成带状态码的可读错误，且不泄漏 key。 */
async function readJson(response) {
  if (!response.ok) {
    let body = '';
    try { body = String(await response.text()).slice(0, 200); } catch { /* ignore */ }
    const error = new Error(`HTTP ${response.status}${body ? `: ${body}` : ''}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

/* ==========================================================================
 * Web of Science Starter
 * ========================================================================== */

export const WOS_ENDPOINT = 'https://api.clarivate.com/apis/wos-starter/v1/documents';

/**
 * 在 WoS 核心合集检索。
 *
 * @param {object} input
 * @param {string} input.query 主题词（走 TS= 字段检索）
 * @param {string} input.apiKey 从 ctx.credentials 解析出的 key
 * @param {number} [input.limit] 1-50
 * @param {Function} [input.fetchImpl]
 * @returns {Promise<{source, query, total, records, note}>}
 */
export async function searchWos({ query, apiKey, limit = 10, fetchImpl = defaultFetch }) {
  if (!apiKey) {
    return { source: 'wos', query, total: 0, records: [], note: '未配置 WoS API key，本源跳过' };
  }
  const q = `TS=(${String(query ?? '').trim()})`;
  const url = `${WOS_ENDPOINT}?q=${encodeURIComponent(q)}&db=WOS&limit=${Math.min(Math.max(limit, 1), 50)}&page=1`;
  const response = await fetchImpl(url, {
    headers: { 'X-ApiKey': apiKey, Accept: 'application/json', 'User-Agent': UA },
  });
  const data = await readJson(response);
  const hits = Array.isArray(data.hits) ? data.hits : [];
  const records = hits.map((hit) => {
    const names = hit.names;
    const authors = names && typeof names === 'object' && Array.isArray(names.authors)
      ? names.authors.map((a) => a.displayName).filter(Boolean)
      : [];
    const identifiers = hit.identifiers ?? {};
    const source = hit.source ?? {};
    return {
      title: hit.title ?? '',
      authors,
      year: source.publishYear != null ? String(source.publishYear) : '',
      venue: source.sourceTitle ?? '',
      doi: identifiers.doi ?? '',
      // ★ 真实结构：citations.count；不要读 timesCited（已过时）
      citations: hit.citations && Number.isFinite(hit.citations.count) ? hit.citations.count : null,
      uid: hit.uid ?? '',
      source: 'wos',
    };
  });
  return {
    source: 'wos',
    query: q,
    total: Number.isFinite(data.total) ? data.total : Number.isFinite(data.recordsFound) ? data.recordsFound : records.length,
    records,
    note: null,
  };
}

/* ==========================================================================
 * Springer Nature（Metadata + Open Access）
 * ========================================================================== */

export const SPRINGER_META_ENDPOINT = 'https://api.springernature.com/meta/v2/json';
export const SPRINGER_OA_ENDPOINT = 'https://api.springernature.com/openaccess/json';

/** 解析 Springer 的 records 数组（meta 与 OA 端点共用这个形状）。 */
function parseSpringerRecords(data) {
  const records = Array.isArray(data.records) ? data.records : [];
  return records.map((rec) => {
    const creators = Array.isArray(rec.creators) ? rec.creators.map((c) => c.fullName).filter(Boolean) : [];
    const firstLink = Array.isArray(rec.url) ? rec.url.find((u) => u.format === 'pdf') ?? rec.url[0] : null;
    return {
      title: rec.title ?? '',
      authors: creators,
      year: rec.publicationDate ? String(rec.publicationDate).slice(0, 4) : '',
      venue: rec.publicationName ?? '',
      doi: rec.doi ?? '',
      pdfUrl: firstLink?.value ?? '',
      // OA 端点才有正文片段；meta 没有
      abstract: rec.abstract ?? '',
      source: 'springer',
    };
  });
}

/**
 * 在 Springer 检索。OA 与 meta 是两个独立 key（见用户截图）。
 *
 * @param {object} input
 * @param {string} input.query
 * @param {string} input.apiKey OA 或 meta 的 key
 * @param {'oa'|'meta'} [input.variant] 默认 oa（OA 全文价值更高）
 * @param {number} [input.limit]
 * @param {Function} [input.fetchImpl]
 */
export async function searchSpringer({ query, apiKey, variant = 'oa', limit = 10, fetchImpl = defaultFetch }) {
  if (!apiKey) {
    return { source: `springer-${variant}`, query, total: 0, records: [], note: `未配置 Springer ${variant} key，本源跳过` };
  }
  const endpoint = variant === 'meta' ? SPRINGER_META_ENDPOINT : SPRINGER_OA_ENDPOINT;
  const q = `keyword:"${String(query ?? '').trim().replace(/"/g, '')}"`;
  const url = `${endpoint}?q=${encodeURIComponent(q).replace(/%22/g, '"')}`
    + `&api_key=${encodeURIComponent(apiKey)}&p=${Math.min(Math.max(limit, 1), 25)}&s=1`;
  const response = await fetchImpl(url, { headers: { Accept: 'application/json', 'User-Agent': UA } });
  const data = await readJson(response);
  const records = parseSpringerRecords(data);
  const totalRaw = data.resultTotal ?? data.total ?? records.length;
  return {
    source: `springer-${variant}`,
    query: q,
    total: Number.isFinite(Number(totalRaw)) ? Number(totalRaw) : records.length,
    records,
    // 显式说明：OA 端点可能没授权（403），此时 readJson 已抛错交给上层降级
    note: variant === 'oa' ? '仅返回开放获取（OA）内容' : null,
  };
}

/* ==========================================================================
 * Elsevier（Scopus 检索）
 * ========================================================================== */

export const ELSEVIER_SCOPUS_ENDPOINT = 'https://api.elsevier.com/content/search/scopus';

/**
 * 在 Scopus 检索（Elsevier 的抽象与引文索引）。
 *
 * @param {object} input
 * @param {string} input.query 标题/主题检索词
 * @param {string} input.apiKey
 * @param {number} [input.limit]
 * @param {Function} [input.fetchImpl]
 */
export async function searchElsevier({ query, apiKey, limit = 10, fetchImpl = defaultFetch }) {
  if (!apiKey) {
    return { source: 'elsevier', query, total: 0, records: [], note: '未配置 Elsevier API key，本源跳过' };
  }
  const q = `TITLE("${String(query ?? '').trim().replace(/"/g, '')}")`;
  const url = `${ELSEVIER_SCOPUS_ENDPOINT}?query=${encodeURIComponent(q).replace(/%22/g, '"')}`
    + `&count=${Math.min(Math.max(limit, 1), 25)}&view=STANDARD`;
  const response = await fetchImpl(url, {
    headers: { 'X-ELS-APIKey': apiKey, Accept: 'application/json', 'User-Agent': UA },
  });
  const data = await readJson(response);
  const sr = data['search-results'] ?? {};
  const entries = Array.isArray(sr.entry) ? sr.entry : [];
  const records = entries.map((e) => {
    const dc = e['dc:creator'] ?? e.author ?? [];
    const authors = Array.isArray(dc) ? dc.map((a) => (typeof a === 'string' ? a : a?.['authname'] ?? a?.['dc:creator'] ?? '')).filter(Boolean)
      : dc?.['authname'] ? [dc['authname']] : [];
    return {
      title: e['dc:title'] ?? '',
      authors,
      year: e['prism:coverDate'] ? String(e['prism:coverDate']).slice(0, 4) : '',
      venue: e['prism:publicationName'] ?? '',
      doi: e['prism:doi'] ?? '',
      citations: e['citedby-count'] != null ? Number(e['citedby-count']) : null,
      source: 'elsevier',
    };
  });
  return {
    source: 'elsevier',
    query: q,
    total: Number(sr['opensearch:totalResults'] ?? records.length),
    records,
    note: null,
  };
}
