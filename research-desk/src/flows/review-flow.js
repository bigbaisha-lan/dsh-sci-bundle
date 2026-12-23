/**
 * Argument Ledger · PRISMA review records
 * ============================================================================
 * The review flow stores everything under `.desk/reviews/<slug>/`:
 *   review.json        - identity + stage metadata
 *   search_log.json    - per-query audit lines (written by search-flow)
 *   decisions.jsonl    - screening inclusions/exclusions with mandatory reasons
 *   prisma.json        - derived snapshot (recomputed from logs + decisions)
 *
 * Counts are always recomputed from the logs/decisions; nothing is hand-typed.
 *
 * @module @research-desk/flows/review-flow
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { deskRootFor, readSearchLog } from './search-flow.js';
import { withDirectoryLock } from '../core/file-lock.js';

export const SCREEN_REASONS = Object.freeze([
  'not-topic', 'wrong-type', 'duplicate', 'not-accessible', 'no-fulltext', 'other',
]);

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/u;

function assertSlug(slug) {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    throw Object.assign(new Error(`review slug must be lowercase letters/digits/hyphen (2-63 chars), got: ${String(slug)}`), { code: 'bad-slug' });
  }
}

function reviewDir(workdir, slug) {
  return deskRootFor(workdir, slug);
}

/**
 * Collect every identifier a screening decision may legitimately use, from
 * the structured search log (hitId / canonical key / sourceId / strong ids).
 * Legacy log lines without IDs cannot be validated; `hasStructured` stays
 * false for them so old logs keep working.
 */
export function collectKnownIds(log) {
  const ids = new Set();
  let hasStructured = false;
  const add = (value) => {
    if (value === null || value === undefined) return;
    const text = String(value).trim();
    if (text === '') return;
    ids.add(text);
    ids.add(text.toLowerCase());
  };
  for (const line of Array.isArray(log) ? log : []) {
    if (line === null || typeof line !== 'object') continue;
    const structured = ['retrieved_ids', 'deduped_ids', 'kept_ids', 'removed_ids']
      .some((k) => Array.isArray(line[k])) || Array.isArray(line.records);
    if (!structured) continue;
    hasStructured = true;
    for (const key of ['retrieved_ids', 'deduped_ids', 'kept_ids', 'removed_ids']) {
      for (const id of Array.isArray(line[key]) ? line[key] : []) add(id);
    }
    for (const rec of Array.isArray(line.records) ? line.records : []) {
      if (rec === null || typeof rec !== 'object') continue;
      for (const field of ['hitId', 'key', 'sourceId', 'doi', 'arxivId', 'pmid', 'pmcid']) add(rec[field]);
      if (rec.source && rec.sourceId) add(`${rec.source}:${rec.sourceId}`);
    }
  }
  return { ids, hasStructured };
}

function stripDoiPrefix(doi) {
  return String(doi ?? '').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, '').replace(/^doi:/iu, '');
}

/**
 * Build the canonical-record index used for PRISMA counting. Every alias
 * (hitId, DOI, DOI-key, arXiv/PMID/PMCID, raw source id) maps to the same
 * canonical key so duplicate decisions on one paper are never counted twice.
 */
export function knownRecordIndex(log) {
  const aliases = new Map();
  const ambiguous = new Set();
  const canonicalKeys = new Set();
  const ids = new Set();
  let hasStructured = false;
  const put = (alias, canonical) => {
    if (alias === null || alias === undefined) return;
    const text = String(alias).trim();
    if (text === '') return;
    ids.add(text); ids.add(text.toLowerCase());
    if (!canonical) return;
    const key = text.toLowerCase();
    const existing = aliases.get(key);
    if (existing === undefined) aliases.set(key, canonical);
    else if (existing !== canonical) {
      aliases.delete(key);
      ambiguous.add(key);
    }
  };
  for (const line of Array.isArray(log) ? log : []) {
    if (line === null || typeof line !== 'object') continue;
    const structured = ['retrieved_ids', 'deduped_ids', 'kept_ids', 'removed_ids'].some((k) => Array.isArray(line[k])) || Array.isArray(line.records);
    if (!structured) continue;
    hasStructured = true;
    for (const key of ['retrieved_ids', 'deduped_ids', 'kept_ids', 'removed_ids']) {
      for (const id of Array.isArray(line[key]) ? line[key] : []) put(id, String(id));
    }
    for (const rec of Array.isArray(line.records) ? line.records : []) {
      if (rec === null || typeof rec !== 'object') continue;
      const recKey = String(rec.key ?? '').trim() || `${rec.source ?? ''}:${rec.sourceId ?? rec.doi ?? ''}`;
      if (recKey.trim() === ':' || recKey === '') continue;
      canonicalKeys.add(recKey);
      put(recKey, recKey);
      put(rec.hitId, recKey);
      const rawDoi = stripDoiPrefix(rec.doi);
      put(rec.doi, recKey);
      if (rawDoi) { put(rawDoi, recKey); put(`doi:${rawDoi.toLowerCase()}`, recKey); }
      if (rec.arxivId) { put(rec.arxivId, recKey); put(`arxiv:${rec.arxivId}`, recKey); }
      if (rec.pmid) { put(rec.pmid, recKey); put(`pmid:${rec.pmid}`, recKey); }
      if (rec.pmcid) { put(rec.pmcid, recKey); put(`pmcid:${String(rec.pmcid).toLowerCase()}`, recKey); }
      if (rec.source && rec.sourceId) put(`${rec.source}:${rec.sourceId}`, recKey);
    }
  }
  return { aliases, ambiguous, canonicalKeys, ids, hasStructured };
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 10)}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await fs.rename(tmp, file);
}

/** Create (or return) a review by slug. */
export async function reviewInit(workdir, { slug, title, question }) {
  assertSlug(slug);
  const dir = reviewDir(workdir, slug);
  const file = path.join(dir, 'review.json');
  return withDirectoryLock(dir, async () => {
    const existing = await readJson(file, null);
    if (existing !== null) return { created: false, review: existing };
    const review = {
      slug,
      title: typeof title === 'string' ? title : slug,
      question: typeof question === 'string' ? question : '',
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
    };
    await writeJson(file, review);
    return { created: true, review };
  }, { lockFile: '.review.lock', timeoutCode: 'review-busy' });
}

/** Read a review's metadata or null. */
export async function reviewGet(workdir, slug) {
  assertSlug(slug);
  return readJson(path.join(reviewDir(workdir, slug), 'review.json'), null);
}

/**
 * Record one screening decision. Excluding REQUIRES a reason.
 * Decision: { recordId, source, doi?, title?, decision:'include'|'exclude', reason?, stage:'title-abstract'|'fulltext', note? }
 */
export async function reviewScreen(workdir, slug, entry) {
  assertSlug(slug);
  const dir = reviewDir(workdir, slug);
  const decision = entry?.decision;
  if (!['include', 'exclude'].includes(decision)) {
    throw Object.assign(new Error('decision must be include or exclude'), { code: 'bad-decision' });
  }
  if (decision === 'exclude' && !SCREEN_REASONS.includes(entry.reason)) {
    throw Object.assign(
      new Error(`exclusion requires a reason: one of ${SCREEN_REASONS.join('|')}`),
      { code: 'missing-reason' },
    );
  }
  if (typeof entry.recordId !== 'string' || entry.recordId.trim() === '') {
    throw Object.assign(new Error('recordId is required'), { code: 'missing-record' });
  }
  // Screen only records that actually appear in this review's search log.
  // (Search must have been run with reviewSlug=<slug> for the log to land here.)
  const log = await readSearchLog(workdir, slug);
  if (log.length === 0) {
    throw Object.assign(
      new Error(`no search log for review "${slug}": run rd_search(op=search, reviewSlug="${slug}") before screening`),
      { code: 'no-search-log' },
    );
  }
  const known = knownRecordIndex(log);
  const rawId = entry.recordId.trim();
  const lower = rawId.toLowerCase();
  if (known.hasStructured && known.ambiguous.has(lower)) {
    throw Object.assign(new Error(`recordId "${rawId}" is ambiguous across records in review "${slug}"; use a stronger identifier such as hitId or DOI`), { code: 'ambiguous-record' });
  }
  if (known.hasStructured && !known.ids.has(rawId) && !known.ids.has(lower)) {
    throw Object.assign(
      new Error(`recordId "${rawId}" is not in the search log of review "${slug}" (use the hitId/sourceId/DOI returned by rd_search)`),
      { code: 'unknown-record' },
    );
  }
  return withDirectoryLock(dir, async () => {
    const existing = await readDecisions(workdir, slug);
    const row = {
      seq: existing.length + 1,
      at: new Date().toISOString(),
      recordId: rawId,
      canonicalKey: known.aliases.get(lower) ?? rawId,
      source: typeof entry.source === 'string' ? entry.source : '',
      doi: typeof entry.doi === 'string' ? entry.doi : undefined,
      title: typeof entry.title === 'string' ? entry.title.slice(0, 300) : undefined,
      stage: entry.stage === 'fulltext' ? 'fulltext' : 'title-abstract',
      decision,
      reason: decision === 'exclude' ? entry.reason : undefined,
      note: typeof entry.note === 'string' ? entry.note.slice(0, 1000) : undefined,
    };
    await fs.appendFile(path.join(dir, 'decisions.jsonl'), `${JSON.stringify(row)}\n`, 'utf8');
    return row;
  }, { lockFile: '.review.lock', timeoutCode: 'review-busy' });
}

/** Read all screening decisions. */
export async function readDecisions(workdir, slug) {
  assertSlug(slug);
  try {
    const raw = await fs.readFile(path.join(reviewDir(workdir, slug), 'decisions.jsonl'), 'utf8');
    return raw.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

/** Append one extraction row under a validated slug, serialized by review lock. */
export async function recordExtraction(workdir, slug, entry = {}) {
  assertSlug(slug);
  const dir = reviewDir(workdir, slug);
  const row = {
    at: new Date().toISOString(),
    recordId: String(entry.recordId ?? '').trim(),
    finding: typeof entry.finding === 'string' ? entry.finding.slice(0, 4000) : '',
    note: typeof entry.note === 'string' ? entry.note.slice(0, 2000) : undefined,
  };
  if (row.recordId === '') throw Object.assign(new Error('recordId is required for extract'), { code: 'missing-record' });
  return withDirectoryLock(dir, async () => {
    await fs.appendFile(path.join(dir, 'extractions.jsonl'), `${JSON.stringify(row)}\n`, 'utf8');
    return row;
  }, { lockFile: '.review.lock', timeoutCode: 'review-busy' });
}

/**
 * Recompute PRISMA counts from the search log + decisions. Lines with
 * `partial: true` are excluded from counts and reported separately; the count
 * is never silently typed by a caller.
 */
export async function computePrisma(workdir, slug) {
  assertSlug(slug);
  const log = await readSearchLog(workdir, slug);
  const decisions = await readDecisions(workdir, slug);
  const isManual = (line) => line?.manual === true || line?.provenance === 'manual-log'
    || (line?.source === 'manual' && line?.endpoint === 'manual')
    || /^manual-/u.test(String(line?.id ?? ''));
  const complete = log.filter((l) => l.partial !== true && l.status === 'ok' && !isManual(l));
  const manualLines = log.filter((l) => isManual(l));

  // "identified": complete lines only. `identifiedTotalLogCount` keeps the
  // legacy per-source sum (useful for old logs); when log lines carry ID sets
  // we also recompute unique / duplicates-removed / kept from those sets.
  const bySource = {};
  for (const line of complete) {
    bySource[line.source] = (bySource[line.source] ?? 0) + (line.result_count ?? 0);
  }
  const structuredLines = complete.filter((l) => Array.isArray(l.retrieved_ids) || Array.isArray(l.records));
  const hasIds = structuredLines.length > 0;
  let identifiedUnique = null;
  let duplicatesRemoved = null;
  let keptUnique = null;
  let filterRemoved = null;
  if (hasIds) {
    const identifiedSet = new Set();
    let retrievedTotal = 0;
    const keptSet = new Set();
    const removedSet = new Set();
    let hasKept = false;
    let hasRemoved = false;
    for (const line of structuredLines) {
      const ids = Array.isArray(line.retrieved_ids)
        ? line.retrieved_ids
        : (Array.isArray(line.records) ? line.records.map((r) => r?.key).filter(Boolean) : []);
      for (const id of ids) { identifiedSet.add(id); retrievedTotal += 1; }
      if (Array.isArray(line.kept_ids) || Array.isArray(line.deduped_ids)) {
        hasKept = true;
        for (const id of (Array.isArray(line.kept_ids) ? line.kept_ids : line.deduped_ids)) keptSet.add(id);
      }
      if (Array.isArray(line.removed_ids)) {
        hasRemoved = true;
        for (const id of line.removed_ids) removedSet.add(id);
      }
    }
    identifiedUnique = identifiedSet.size;
    duplicatesRemoved = retrievedTotal - identifiedSet.size;
    keptUnique = hasKept ? keptSet.size : null;
    filterRemoved = hasRemoved ? removedSet.size : null;
  }
  const index = knownRecordIndex(log);
  const resolve = (recordId) => {
    const raw = String(recordId ?? '').trim();
    return index.aliases.get(raw.toLowerCase()) ?? raw;
  };
  // Canonicalize aliases (hitId/DOI/sourceId) to one record, take the latest
  // decision per record, and report conflicts instead of double-counting one
  // paper as both included and excluded.
  const canonicalDecisions = decisions.map((d, index) => ({ ...d, canonicalKey: d.canonicalKey ?? resolve(d.recordId), _index: index }));
  // Deterministic ordering: explicit seq, then timestamp, then append order.
  canonicalDecisions.sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0)
    || String(a.at ?? '').localeCompare(String(b.at ?? '')) || a._index - b._index);
  const screenedIds = new Set(canonicalDecisions.map((d) => d.canonicalKey.toLowerCase()));
  const unknownSet = new Set();
  for (const d of canonicalDecisions) {
    const raw = String(d.recordId ?? '').trim();
    if (index.hasStructured && !index.ids.has(raw) && !index.ids.has(raw.toLowerCase())) unknownSet.add(d.canonicalKey.toLowerCase());
  }
  const unknownRecordIds = [...unknownSet];
  const latest = new Map();
  const seenDecisions = new Map();
  for (const d of canonicalDecisions) {
    const key = d.canonicalKey.toLowerCase();
    latest.set(key, d);
    seenDecisions.set(key, new Set([...(seenDecisions.get(key) ?? []), d.decision]));
  }
  const latestRows = [...latest.values()];
  const included = latestRows.filter((d) => d.decision === 'include');
  const excluded = latestRows.filter((d) => d.decision === 'exclude');
  const conflictingKeys = [...seenDecisions.entries()].filter(([, set]) => set.has('include') && set.has('exclude')).map(([key]) => key);
  const byReason = {};
  for (const d of excluded) byReason[d.reason] = (byReason[d.reason] ?? 0) + 1;
  const manualReportedTotal = manualLines.reduce((sum, l) => sum + (Number.isFinite(Number(l.result_count)) ? Number(l.result_count) : 0), 0);

  const counts = {
    searchLogLines: log.length,
    completeLines: complete.length,
    partialLinesExcluded: log.length - complete.length - manualLines.length,
    manualLogLines: manualLines.length,
    manualReportedTotal,
    manualLogExcludedFromCounts: true,
    identifiedBySource: bySource,
    identifiedTotalLogCount: Object.values(bySource).reduce((a, b) => a + b, 0),
    identifiedUnique,
    duplicatesRemoved,
    keptUnique,
    filterRemoved,
    decisionsRecorded: decisions.length,
    includedDecisionRows: decisions.filter((d) => d.decision === 'include').length,
    excludedDecisionRows: decisions.filter((d) => d.decision === 'exclude').length,
    conflictingRecords: conflictingKeys.length,
    conflictingRecordIds: conflictingKeys,
    latestDecisionApplied: true,
    uniqueRecordsScreened: screenedIds.size,
    screenedInLog: screenedIds.size - unknownRecordIds.length,
    unknownRecordIds: unknownRecordIds.length,
    included: included.length,
    excluded: excluded.length,
    excludedByReason: byReason,
  };
  const snapshot = {
    slug,
    computedAt: new Date().toISOString(),
    counts,
    note: [
      ...(counts.partialLinesExcluded > 0 ? [`${counts.partialLinesExcluded} 条检索日志为 partial/失败，未计入上述计数；它们原样保留在 search_log.json。`] : []),
      ...(manualLines.length > 0 ? [`${manualLines.length} 条 manual-log 手工记录（合计报告 ${manualReportedTotal} 条）单独列出，不计入 PRISMA 识别/筛选计数。`] : []),
      ...(conflictingKeys.length > 0 ? [`${conflictingKeys.length} 条记录同时出现过 include 与 exclude；按最后一条决定计数，冲突 ID 见 conflictingRecordIds。`] : []),
      ...(hasIds
        ? ['identifiedUnique 为检索日志 retrieved_ids 的跨源/跨查询去重并集。']
        : ['该日志无 retrieved_ids，无法给出去重后的唯一数。']),
      ...(manualLines.length === 0 && counts.partialLinesExcluded === 0 && conflictingKeys.length === 0 && hasIds ? ['所有检索日志均为完整状态。'] : []),
    ].join(' '),
  };
  await writeJson(path.join(reviewDir(workdir, slug), 'prisma.json'), snapshot);
  return snapshot;
}

/** Read the last computed PRISMA snapshot or null. */
export async function readPrisma(workdir, slug) {
  assertSlug(slug);
  return readJson(path.join(reviewDir(workdir, slug), 'prisma.json'), null);
}

/**
 * Generate an SVG PRISMA-like flow diagram from counts. Pure string builder.
 * Kept intentionally simple; boxes are labelled with computed numbers only.
 */
export function prismaSvg(snapshot) {
  const c = snapshot?.counts ?? {};
  const stripXmlIllegal = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu, '');
  const esc = (s) => stripXmlIllegal(s).replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;').replace(/'/gu, '&#39;');
  const n = (v) => esc(Number.isFinite(Number(v)) ? String(Number(v)) : '0');
  const lines = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 340" width="640" height="340" font-family="sans-serif">',
    '<rect width="640" height="340" fill="#ffffff"/>',
    `<text x="20" y="28" font-size="16" font-weight="600" fill="#123a57">PRISMA flow · ${esc(snapshot.slug)}</text>`,
    '<rect x="20" y="48" width="260" height="56" rx="6" fill="#eef4f9" stroke="#4a7fbf"/>',
    `<text x="32" y="70" font-size="12" fill="#123a57">Identified (complete log lines: ${n(c.completeLines)})</text>`,
    `<text x="32" y="90" font-size="12" fill="#123a57">Total results: ${n(c.identifiedTotalLogCount)}${typeof c.identifiedUnique === 'number' ? ` · unique: ${n(c.identifiedUnique)} · duplicates removed: ${n(c.duplicatesRemoved)}` : ''} · partial excluded: ${n(c.partialLinesExcluded)}</text>`,
    '<path d="M150 104 L150 132" stroke="#4a7fbf" stroke-width="2" marker-end="url(#arrow)"/>',
    '<defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#4a7fbf"/></marker></defs>',
    '<rect x="20" y="134" width="260" height="56" rx="6" fill="#eef4f9" stroke="#4a7fbf"/>',
    `<text x="32" y="156" font-size="12" fill="#123a57">Screened records: ${n(c.uniqueRecordsScreened)}</text>`,
    `<text x="32" y="176" font-size="12" fill="#123a57">Decisions: ${n(c.decisionsRecorded)} (include ${n(c.included)} / exclude ${n(c.excluded)}; conflicts ${n(c.conflictingRecords)})</text>`,
    '<path d="M150 190 L150 218" stroke="#4a7fbf" stroke-width="2" marker-end="url(#arrow)"/>',
    '<rect x="20" y="220" width="260" height="56" rx="6" fill="#eaf5ee" stroke="#3f9d5a"/>',
    `<text x="32" y="242" font-size="12" fill="#123a57">Included: ${n(c.included)}</text>`,
    `<text x="32" y="262" font-size="12" fill="#123a57">Excluded: ${n(c.excluded)}</text>`,
    '<rect x="340" y="134" width="280" height="142" rx="6" fill="#f7f7f7" stroke="#8a8f98"/>',
    '<text x="352" y="156" font-size="12" font-weight="600" fill="#123a57">Exclusion reasons</text>',
  ];
  let y = 178;
  const entries = Object.entries(c.excludedByReason ?? {});
  if (entries.length === 0) lines.push(`<text x="352" y="${y}" font-size="12" fill="#123a57">(none recorded)</text>`);
  for (const [reason, count] of entries) {
    lines.push(`<text x="352" y="${y}" font-size="12" fill="#123a57">${esc(reason)}: ${n(count)}</text>`);
    y += 20;
  }
  lines.push('</svg>');
  return lines.join('\n');
}
