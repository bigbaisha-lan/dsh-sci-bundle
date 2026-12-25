/**
 * Argument Ledger · search flow: dedupe, visible filtering, audit log.
 * ============================================================================
 * Pure transformations over normalized SearchHit[] plus the append-only search
 * log. Every filter decision is counted and attributable to a rule version.
 *
 * @module @research-desk/flows/search-flow
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { shortHash } from '../adapters/http.js';
import { withDirectoryLock } from '../core/file-lock.js';

/** Version of the visibility filter rule set; recorded in every log line. */
export const FILTER_RULE_VERSION = 'rd-filter-1';

/** Excluded publication types (retraction notices are also excluded after double-check). */
export const EXCLUDED_TYPES = Object.freeze([
  'component', 'dataset', 'peer-review', 'journal-issue', 'retraction',
]);

const CJK = /[\u3400-\u9fff]/u;

function titleKey(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ');
}

function bigrams(text) {
  const s = String(text ?? '').toLowerCase();
  const out = new Set();
  const words = s.match(/[a-z0-9]{3,}/gu) ?? [];
  for (const w of words) out.add(w);
  for (const run of s.match(/[\u3400-\u9fff]+/gu) ?? []) {
    const chars = [...run];
    for (let i = 0; i + 1 < chars.length; i += 1) out.add(chars[i] + chars[i + 1]);
  }
  return out;
}

/**
 * Canonical identity of a SearchHit across sources/queries. Strong identifiers
 * win; otherwise fall back to `source:sourceId`. This is the key persisted in
 * the search log (`retrieved_ids` / `deduped_ids` / `kept_ids`) so PRISMA
 * counts can be recomputed from ID sets instead of summed per-source totals.
 */
export function canonicalHitKey(hit) {
  if (hit === null || typeof hit !== 'object') return '';
  if (hit.doi) return `doi:${String(hit.doi).toLowerCase()}`;
  if (hit.arxivId) return `arxiv:${hit.arxivId}`;
  if (hit.pmid) return `pmid:${hit.pmid}`;
  if (hit.pmcid) return `pmcid:${String(hit.pmcid).toLowerCase()}`;
  return `${hit.source ?? ''}:${hit.sourceId || hit.doi || String(hit.title ?? '').slice(0, 40)}`;
}

/** Stable per-result handle returned to the caller (`source:sourceId`). */
export function hitIdOf(hit) {
  return `${hit.source ?? ''}:${hit.sourceId || hit.doi || String(hit.title ?? '').slice(0, 40)}`;
}

/** Compact metadata record kept in the log so screening/import can resolve it later. */
export function hitRecordSummary(hit) {
  return {
    hitId: hitIdOf(hit),
    key: canonicalHitKey(hit),
    source: hit.source ?? '',
    sourceId: hit.sourceId ?? '',
    doi: hit.doi ?? null,
    arxivId: hit.arxivId ?? null,
    pmid: hit.pmid ?? null,
    pmcid: hit.pmcid ?? null,
    title: String(hit.title ?? '').slice(0, 300),
    year: hit.year ?? null,
  };
}

/**
 * Deduplicate hits across sources.
 * 1. Strong identifiers: DOI, arXiv id, PMID, PMCID (when at least 2 sources agree on the same id, merge).
 * 2. Title normalisation + year within ±1 + same first author → "suspected duplicate" kept separate.
 * Merged records keep every contributing source in `mergedFrom`.
 */
export function dedupeHits(envelopes) {
  const flat = [];
  for (const env of envelopes) {
    let rank = 0;
    for (const hit of env.hits ?? []) {
      rank += 1;
      const own = { source: hit.source, sourceId: hit.sourceId, rank };
      const from = { ...own, ...(env.queryPlanned ? { queryPlanned: env.queryPlanned } : {}) };
      flat.push({
        ...hit,
        mergedFrom: [own],
        retrievedFrom: [from],
        fieldSources: initialFieldSources(hit),
        metadataConflicts: [],
      });
    }
  }
  const byId = new Map();
  const kept = [];
  for (const hit of flat) {
    const keys = [];
    if (hit.doi) keys.push(`doi:${hit.doi}`);
    if (hit.arxivId) keys.push(`arxiv:${hit.arxivId}`);
    if (hit.pmid) keys.push(`pmid:${hit.pmid}`);
    if (hit.pmcid) keys.push(`pmcid:${hit.pmcid.toLowerCase()}`);
    let merged = false;
    for (const key of keys) {
      if (byId.has(key)) {
        const target = byId.get(key);
        mergeProvenance(target, hit);
        merged = true;
        break;
      }
    }
    if (merged) continue;
    kept.push(hit);
    for (const key of keys) byId.set(key, hit);
  }

  // Suspected duplicates by title+year+first-author (kept, flagged).
  const suspected = [];
  for (let i = 0; i < kept.length; i += 1) {
    for (let j = i + 1; j < kept.length; j += 1) {
      const a = kept[i];
      const b = kept[j];
      if (titleKey(a.title) === '' || titleKey(a.title) !== titleKey(b.title)) continue;
      const ya = a.year ?? 0;
      const yb = b.year ?? 0;
      if (Math.abs(ya - yb) > 1) continue;
      const fa = (a.authors[0] ?? '').toLowerCase();
      const fb = (b.authors[0] ?? '').toLowerCase();
      if (fa === '' || fa !== fb) continue;
      if (!suspected.some((pair) => pair.includes(a) && pair.includes(b))) suspected.push([a, b]);
    }
  }
  for (const [a, b] of suspected) {
    for (const hit of [a, b]) {
      if (!hit.suspectedDuplicateWith) hit.suspectedDuplicateWith = [a === hit ? b : a].map((x) => ({ source: x.source, sourceId: x.sourceId }));
    }
  }
  return { hits: kept, suspectedPairs: suspected.length };
}

/** Fields whose winning value is attributable to one contributing source. */
export const FUSION_TRACKED_FIELDS = Object.freeze([
  'title', 'authors', 'year', 'venue', 'type', 'doi', 'arxivId', 'pmid', 'pmcid',
  'abstract', 'citedBy', 'isOa', 'oaUrl', 'isRetracted',
]);

/** Fields compared across sources after a merge; disagreements are surfaced, never hidden. */
export const FUSION_COMPARE_FIELDS = Object.freeze(['title', 'year', 'isRetracted']);

function present(value) {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function initialFieldSources(hit) {
  const out = {};
  for (const field of FUSION_TRACKED_FIELDS) {
    if (present(hit[field])) out[field] = hit.source ?? '';
  }
  return out;
}

function normalizeTitleForCompare(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function fieldValuesAgree(field, a, b) {
  if (field === 'title') return normalizeTitleForCompare(a) === normalizeTitleForCompare(b);
  if (field === 'year') return Number(a) === Number(b);
  return a === b;
}

/**
 * Merge a duplicate hit into the first (highest-priority) record.
 * - The first non-empty value wins and is attributed in `fieldSources`.
 * - Every contributing occurrence keeps its source order (`retrievedFrom`).
 * - `isRetracted` is monotonic: any source saying true keeps the record flagged.
 * - Title/year/retraction disagreements are appended to `metadataConflicts`.
 */
function mergeProvenance(target, hit) {
  const sameSource = target.retrievedFrom.some((m) => m.source === hit.source && m.sourceId === hit.sourceId);
  if (!sameSource) {
    const own = hit.mergedFrom?.[0] ?? { source: hit.source, sourceId: hit.sourceId };
    target.mergedFrom.push({ source: hit.source, sourceId: hit.sourceId, ...(own.rank !== undefined ? { rank: own.rank } : {}) });
    target.retrievedFrom.push(...(hit.retrievedFrom ?? [{ source: hit.source, sourceId: hit.sourceId }]));
  }
  for (const field of FUSION_TRACKED_FIELDS) {
    const incoming = hit[field];
    if (!present(incoming)) continue;
    if (!present(target[field])) {
      target[field] = incoming;
      target.fieldSources[field] = hit.source ?? '';
      continue;
    }
    if (field === 'isRetracted' && target[field] !== incoming) {
      const keptBefore = target[field];
      target.metadataConflicts.push({
        field,
        kept: { source: target.fieldSources[field] ?? '', value: keptBefore },
        other: { source: hit.source ?? '', value: incoming },
      });
      if (incoming === true) {
        target.isRetracted = true;
        target.fieldSources[field] = hit.source ?? '';
      }
      continue;
    }
    if (FUSION_COMPARE_FIELDS.includes(field) && !fieldValuesAgree(field, target[field], incoming)) {
      target.metadataConflicts.push({
        field,
        kept: { source: target.fieldSources[field] ?? '', value: target[field] },
        other: { source: hit.source ?? '', value: incoming },
      });
    }
  }
}

/**
 * Visible filtering. Returns kept hits plus per-reason counts and a small
 * sample of removed items. Filters can be disabled (`enabled: false`).
 */
export function filterHits(hits, options = {}) {
  const enabled = options.enabled !== false;
  if (!enabled) {
    return {
      kept: hits,
      removed: { total: 0, byReason: {} },
      removedItems: [],
      filter: { ruleVersion: FILTER_RULE_VERSION, enabled: false, samples: [] },
    };
  }
  const kept = [];
  const byReason = {};
  const samples = [];
  const topicTokens = options.topic ? bigrams(options.topic) : null;
  const removed = [];

  for (const hit of hits) {
    const type = String(hit.type ?? '').toLowerCase();
    if (EXCLUDED_TYPES.some((t) => type === t || type.includes(t))) {
      byReason[type === 'retraction' ? 'retraction' : 'excluded-type'] = (byReason[type === 'retraction' ? 'retraction' : 'excluded-type'] ?? 0) + 1;
      removed.push({ hit, reason: `excluded-type:${type}` });
      continue;
    }
    if (hit.isRetracted === true) {
      byReason.retraction = (byReason.retraction ?? 0) + 1;
      removed.push({ hit, reason: 'retracted' });
      continue;
    }
    if (topicTokens !== null && topicTokens.size > 0) {
      const hay = bigrams(`${hit.title} ${hit.abstract ?? ''}`);
      let overlap = 0;
      for (const t of topicTokens) if (hay.has(t)) overlap += 1;
      if (overlap === 0) {
        byReason.topic = (byReason.topic ?? 0) + 1;
        removed.push({ hit, reason: 'topic-mismatch' });
        continue;
      }
      hit.topicMatches = overlap;
      hit.topicFields = [hit.title && bigrams(hit.title), hit.abstract && bigrams(hit.abstract)]
        .map((set, i) => (set && [...topicTokens].some((t) => set.has(t)) ? (i === 0 ? 'title' : 'abstract') : null))
        .filter(Boolean);
    }
    kept.push(hit);
  }
  for (const r of removed.slice(0, 3)) {
    samples.push({ title: r.hit.title, source: r.hit.source, reason: r.reason });
  }
  return {
    kept,
    removed: { total: removed.length, byReason },
    removedItems: removed.map((r) => ({
      hitId: hitIdOf(r.hit),
      key: canonicalHitKey(r.hit),
      source: r.hit.source ?? '',
      reason: r.reason,
    })),
    filter: { ruleVersion: FILTER_RULE_VERSION, enabled: true, samples },
  };
}

/* ==========================================================================
 * Audit log
 * ========================================================================== */

/** Default log location relative to the working directory (`.desk/`). */
export const DESK_DIRNAME = '.desk';
const REVIEW_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/u;

export function deskRootFor(workdir, reviewSlug) {
  const root = path.join(workdir, DESK_DIRNAME);
  if (reviewSlug === undefined || reviewSlug === null || reviewSlug === '') return root;
  if (typeof reviewSlug !== 'string' || !REVIEW_SLUG_RE.test(reviewSlug)) {
    throw Object.assign(new Error(`review slug must be lowercase letters/digits/hyphen (2-63 chars), got: ${String(reviewSlug).slice(0, 80)}`), { code: 'bad-slug' });
  }
  return path.join(root, 'reviews', reviewSlug);
}

/**
 * Build one search-log entry per query/source. Fields follow the blueprint:
 * id, ts, source, endpoint, query_raw, strategy_hash, filters, page/cursor,
 * status, partial, cost, budget_remaining, result_count, retrieved_ids.
 */
export function logEntriesFor({ envelopes, query, options = {}, retrievedAt, queryId }) {
  const ts = retrievedAt ?? new Date().toISOString();
  const strategyHash = shortHash(JSON.stringify({
    query,
    sources: options.sources ?? envelopes.map((e) => e.source),
    yearFrom: options.yearFrom ?? null,
    filters: options.filter ?? null,
    ruleVersion: FILTER_RULE_VERSION,
    queryPlans: envelopes.map((e) => ({ source: e.source, plan: e.queryPlan ?? null })),
  }));
  const deduped = options.deduped ?? null;
  const filtered = options.filtered ?? null;
  const contributes = (hit, source) => hit.source === source
    || (Array.isArray(hit.mergedFrom) && hit.mergedFrom.some((m) => m.source === source));
  const unique = (list) => [...new Set(list.filter((x) => typeof x === 'string' && x !== ''))];
  return envelopes.map((env, i) => {
    const rawHits = Array.isArray(env.hits) ? env.hits : [];
    const retrievedIds = unique(rawHits.map(canonicalHitKey));
    const records = rawHits.map(hitRecordSummary);
    // Deduped / kept / removed sets are attributable to each source: a merged
    // record is attributed to every source that contributed to it.
    const dedupedIds = deduped === null ? null
      : unique(deduped.hits.filter((h) => contributes(h, env.source)).map(canonicalHitKey));
    const keptIds = filtered === null ? null
      : unique(filtered.kept.filter((h) => contributes(h, env.source)).map(canonicalHitKey));
    const removedIds = filtered === null ? null
      : unique((filtered.removedItems ?? [])
        .filter((r) => contributes(r.hit ?? r, env.source))
        .map((r) => r.key));
    const removedByReason = {};
    if (filtered !== null && removedIds !== null) {
      for (const r of filtered.removedItems ?? []) {
        if (!contributes(r.hit ?? r, env.source)) continue;
        const reason = String(r.reason ?? 'unknown').split(':')[0];
        removedByReason[reason] = (removedByReason[reason] ?? 0) + 1;
      }
    }
    return {
      id: `${queryId ?? shortHash(query + ts)}-${i}`,
      query_id: queryId ?? null,
      ts,
      source: env.source,
      endpoint: env.endpoint,
      query_raw: query,
      query_planned: env.queryPlanned ?? query,
      query_plan: env.queryPlan ?? null,
      strategy_hash: strategyHash,
      filters: options.filter ?? null,
      page: options.page ?? 1,
      cursor: null,
      status: env.status,
      reason: env.reason ?? null,
      partial: env.partial === true || env.status !== 'ok',
      cost: env.cost ?? null,
      budget_remaining: env.budgetRemaining ?? null,
      http_status: env.httpStatus ?? null,
      rate_limit: env.rateLimit ?? null,
      result_count: rawHits.length,
      // Repro-friendly IDs (raw per-source hits + post-dedupe/post-filter sets).
      retrieved_ids: retrievedIds,
      records,
      ...(dedupedIds !== null ? { deduped_ids: dedupedIds, deduped_count: dedupedIds.length } : {}),
      ...(keptIds !== null ? { kept_ids: keptIds, kept_count: keptIds.length } : {}),
      ...(removedIds !== null ? { removed_ids: removedIds, removed_count: removedIds.length, removed_by_reason: removedByReason } : {}),
    };
  });
}

/** Append log entries to the review log (or the default `.desk/search_log.json`). */
export async function appendSearchLog(workdir, reviewSlug, entries) {
  const dir = deskRootFor(workdir, reviewSlug);
  const file = path.join(dir, 'search_log.json');
  return withDirectoryLock(dir, async () => {
    let existing = [];
    try {
      existing = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') existing = [];
      else {
        // Never silently erase a corrupted audit log: preserve a copy and fail.
        try { await fs.copyFile(file, `${file}.corrupt.${Date.now()}`); } catch { /* best effort */ }
        throw Object.assign(new Error(`search log is corrupted at ${file}; preserved a .corrupt copy`), { code: 'search-log-corrupt' });
      }
    }
    if (!Array.isArray(existing)) {
      throw Object.assign(new Error(`search log at ${file} must be a JSON array`), { code: 'search-log-corrupt' });
    }
    existing.push(...entries);
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 10)}.tmp`;
    await fs.writeFile(tmp, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');
    await fs.rename(tmp, file);
    return { file, entries: entries.length, total: existing.length };
  }, { lockFile: '.search.lock', timeoutCode: 'search-log-busy' });
}

/** Read search logs for a workdir (optionally one review). */
export async function readSearchLog(workdir, reviewSlug) {
  const file = path.join(deskRootFor(workdir, reviewSlug), 'search_log.json');
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!Array.isArray(data)) throw Object.assign(new Error(`search log at ${file} must be a JSON array`), { code: 'search-log-corrupt' });
    return data;
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    if (error?.code === 'search-log-corrupt') throw error;
    throw Object.assign(new Error(`cannot read search log at ${file}: ${String(error?.message ?? error).slice(0, 160)}`), { code: 'search-log-corrupt' });
  }
}
