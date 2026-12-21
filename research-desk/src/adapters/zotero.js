/**
 * Argument Ledger · Zotero read-only adapter (v4)
 * ============================================================================
 * Prefers the Zotero local HTTP API (default http://127.0.0.1:23119). If it is
 * unreachable or refuses access, falls back to a temporary read-only copy of
 * the Zotero SQLite database (zotero-db.js). Never writes to Zotero, never
 * reads key files or cookies. If both paths fail, reports `unsupported` and
 * the fallback reason honestly.
 *
 * @module @research-desk/adapters/zotero
 */

import { STATUS } from '../contracts/index.js';
import { fetchText, parseJson } from './http.js';
import { readZoteroFromDbCopy } from './zotero-db.js';

const BASE = 'http://127.0.0.1:23119/api/users/0';

function joinCreators(creators) {
  return (Array.isArray(creators) ? creators : [])
    .map((c) => (c.name ? c.name : [c.firstName, c.lastName].filter(Boolean).join(' ')))
    .filter(Boolean);
}

function parseAnnotationPosition(value) {
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' ? value : null;
}

/** Try the read-only DB-copy fallback after a local-API failure. */
async function fallbackOr(primary, options) {
  const fallback = await readZoteroFromDbCopy({
    dataDir: options.dataDir ?? options.zoteroDataDir,
    dbPath: options.dbPath,
    query: options.query,
    limit: options.limit,
  });
  if (fallback.status === STATUS.OK) return fallback;
  return {
    ...primary,
    fallback: fallback.reason ?? fallback.status ?? 'unavailable',
    note: [primary.note, 'DB 副本降级也不可用：', fallback.note ?? fallback.reason ?? '未知原因'].filter(Boolean).join(' '),
  };
}

/**
 * Read Zotero library items (read-only). Returns `{status, items, collections}`.
 * Every item is normalized for later `rd_source_add` / `rd_passage_add`
 * (provenance zoteroItemKey). Not written to the ledger.
 */
export async function readZotero(options = {}) {
  const base = typeof options.baseUrl === 'string' && options.baseUrl !== '' ? options.baseUrl.replace(/\/$/u, '') : BASE;
  const limit = Math.min(Math.max(1, Number(options.limit) || 20), 100);
  const headers = { 'Zotero-API-Version': '3' };
  if (options.apiKey) headers['Zotero-API-Key'] = options.apiKey;
  const collectionsRes = await fetchText(`${base}/collections?limit=100`, { headers, timeoutMs: 5000, signal: options.signal });
  if (collectionsRes.status === STATUS.TIMEOUT || collectionsRes.httpStatus === 0) {
    return fallbackOr({ status: STATUS.UNSUPPORTED, reason: 'zotero-local-api-unreachable', items: [], collections: [], note: 'Zotero is not running or the local API is disabled (Settings → Advanced → Allow other applications on this computer to communicate with Zotero).' }, options);
  }
  if (collectionsRes.status === STATUS.AUTH_REQUIRED || collectionsRes.status === STATUS.BLOCKED) {
    return fallbackOr({ status: STATUS.LOGIN_REQUIRED, reason: `zotero_http_${collectionsRes.httpStatus}`, items: [], collections: [], note: 'Zotero local API refused the request. Enable "Allow other applications on this computer to communicate with Zotero".' }, options);
  }
  const collections = collectionsRes.status === STATUS.OK ? (parseJson(collectionsRes.text) ?? []) : [];
  // qmode=everything so abstract/notes are searched like the DB-copy fallback;
  // the API default (titleCreatorYear) misses abstract-only matches.
  const q = typeof options.query === 'string' && options.query.trim() !== '' ? `&qmode=everything&q=${encodeURIComponent(options.query.trim())}` : '';
  const itemsRes = await fetchText(`${base}/items/top?limit=${limit}${q}`, { headers, timeoutMs: 8000, signal: options.signal });
  if (itemsRes.status !== STATUS.OK) {
    return fallbackOr({ status: itemsRes.status, reason: itemsRes.reason ?? null, items: [], collections: Array.isArray(collections) ? collections : [], note: 'Items endpoint failed; collections (if any) were still read.' }, options);
  }
  const rawItems = Array.isArray(parseJson(itemsRes.text)) ? parseJson(itemsRes.text) : [];
  const items = rawItems.map((it) => {
    const data = it.data ?? it;
    const key = data.key ?? it.key ?? '';
    const doi = /^10\.\S+/u.exec(String(data.DOI ?? data.doi ?? ''))?.[0] ?? null;
    return {
      key,
      itemType: data.itemType ?? 'unknown',
      title: data.title ?? '',
      creators: joinCreators(data.creators),
      date: data.date ?? '',
      venue: data.publicationTitle ?? data.bookTitle ?? data.websiteTitle ?? '',
      doi,
      url: data.url ?? null,
      tags: (Array.isArray(data.tags) ? data.tags.map((t) => t.tag) : []).filter(Boolean),
      collections: Array.isArray(data.collections) ? data.collections : [],
      abstractNote: typeof data.abstractNote === 'string' ? data.abstractNote.slice(0, 4000) : undefined,
      annotations: [],
    };
  }).filter((it) => it.key !== '');
  const topByKey = new Map(items.map((it) => [it.key, it]));
  let annotationsNote;
  if (items.length > 0) {
    const attachmentParents = new Map();
    const attRes = await fetchText(`${base}/items?itemType=attachment&limit=100`, { headers, timeoutMs: 5000, signal: options.signal });
    if (attRes.status === STATUS.OK) {
      const atts = parseJson(attRes.text);
      for (const att of (Array.isArray(atts) ? atts : [])) {
        const d = att.data ?? att;
        if (d.key && d.parentItem) attachmentParents.set(d.key, d.parentItem);
      }
    }
    const annRes = await fetchText(`${base}/items?itemType=annotation&limit=100`, { headers, timeoutMs: 5000, signal: options.signal });
    if (annRes.status === STATUS.OK) {
      const anns = parseJson(annRes.text);
      for (const ann of (Array.isArray(anns) ? anns : [])) {
        const d = ann.data ?? ann;
        const key = d.key;
        const parent = d.parentItem ?? null;
        if (!key || !parent) continue;
        const topKey = topByKey.has(parent) ? parent : attachmentParents.get(parent);
        const target = topKey ? topByKey.get(topKey) : null;
        if (!target) continue;
        target.annotations.push({
          key,
          parentKey: topKey,
          attachmentKey: topByKey.has(parent) ? null : parent,
          type: d.annotationType ?? null,
          text: d.annotationText ?? '',
          comment: d.annotationComment ?? '',
          pageLabel: d.annotationPageLabel ?? null,
          position: parseAnnotationPosition(d.annotationPosition),
        });
      }
      for (const it of items) it.annotations.sort((a, b) => String(a.key).localeCompare(String(b.key)));
    } else {
      annotationsNote = `annotations: ${annRes.status}${annRes.reason ? ` (${annRes.reason})` : ''}`;
    }
  }
  return {
    status: STATUS.OK,
    items,
    collections: (Array.isArray(collections) ? collections : []).map((c) => ({ key: c.key ?? c.data?.key, name: c.data?.name ?? c.name ?? '' })),
    annotationsTotal: items.reduce((n, it) => n + it.annotations.length, 0),
    ...(annotationsNote ? { annotationsNote } : {}),
    note: '只读：数据来自 Zotero 本地 API。入账请用 rd_source_add（provenance.how=zotero, zoteroItemKey）。',
  };
}
