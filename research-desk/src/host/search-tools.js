/**
 * Argument Ledger · Host tools for literature search, snowballing and reviews (v1)
 * ============================================================================
 * Tool surface:
 *   rd_search    (op=search|import|journal|journal_derive|fulltext|verify)
 *   rd_snowball  (forward/backward citations)
 *   rd_review    (op=init|log|screen|extract|status|figure)
 *
 * Network calls are isolated per adapter; every outcome maps to the unified
 * status vocabulary. API keys are read from env, then an optional local key
 * file; key values are never logged or returned.
 *
 * @module @research-desk/host/search-tools
 */

import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import { pruneExpiredArtifacts } from '../core/hygiene.js';
import { assertPublicHttpUrl } from '../adapters/url-policy.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS } from '../contracts/index.js';
import { fetchText, fetchTextWithRetry, parseJson, normalizeDoi, shortHash } from '../adapters/http.js';
import { runSearch, CORE_SOURCES, ADAPTERS } from '../adapters/search.js';
import { QUERY_PLAN_VERSION } from '../adapters/query-plan.js';
import {
  dedupeHits,
  filterHits,
  appendSearchLog,
  readSearchLog,
  logEntriesFor,
  hitIdOf,
  canonicalHitKey,
  hitRecordSummary,
  FILTER_RULE_VERSION,
} from '../flows/search-flow.js';
import {
  reviewInit,
  reviewScreen,
  computePrisma,
  recordExtraction,
  prismaSvg,
  SCREEN_REASONS,
} from '../flows/review-flow.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';

const HOST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(HOST_DIR, '..', '..');
const FULLTEXT_MAX_CHARS = 30000;
const SEARCH_CACHE_DIR = 'searches';

/* ==========================================================================
 * Credentials (names only; values never returned)
 * ========================================================================== */

async function readKeyFromLocalFile(name, workdir) {
  const candidates = [
    path.join(workdir, '_keys.local.env'),
    path.join(PACKAGE_ROOT, '..', '_keys.local.env'),
    path.join(PACKAGE_ROOT, '_keys.local.env'),
  ];
  for (const file of candidates) {
    try {
      const raw = await fs.readFile(file, 'utf8');
      for (const line of raw.split(/\r?\n/u)) {
        const i = line.indexOf('=');
        if (i < 0) continue;
        if (line.slice(0, i).trim() !== name) continue;
        const value = line.slice(i + 1).trim().replace(/^["']|["']$/gu, '');
        if (value !== '') return { value, source: `file:${path.basename(file)}` };
      }
    } catch { /* next candidate */ }
  }
  return null;
}

/** Resolve one credential: ctx.credentials (if available) → env → workdir key file. */
export async function resolveKey(ctx, name, workdir) {
  const credentials = ctx.get?.('credentials');
  if (credentials !== undefined && typeof credentials.resolve === 'function') {
    try {
      // Current DSH credentials service resolves a string/branded reference
      // (credentialRef(name)); older mock-only callers used { key }.
      let resolved = await credentials.resolve(name);
      let value = resolved?.value ?? resolved?.secret ?? resolved;
      if (typeof value === 'string' && value !== '') return { value, source: 'host-credentials' };
      try {
        resolved = await credentials.resolve({ key: name });
        value = resolved?.value ?? resolved?.secret ?? resolved;
        if (typeof value === 'string' && value !== '') return { value, source: 'host-credentials' };
      } catch { /* no legacy object-reference support */ }
    } catch { /* fall through */ }
  }
  if (typeof process.env[name] === 'string' && process.env[name] !== '') {
    return { value: process.env[name], source: 'env' };
  }
  const local = await readKeyFromLocalFile(name, workdir);
  if (local !== null) return local;
  return null;
}

/* ==========================================================================
 * Helpers
 * ========================================================================== */

export function workdirFor(ctx, agent) {
  const wd = ctx.get?.('workingDirectory');
  try {
    if (wd !== undefined && agent?.session !== undefined && typeof wd.get === 'function') {
      const cwd = wd.get(agent.session);
      if (cwd) return cwd;
    }
    if (typeof wd?.defaultDirectory === 'string' && wd.defaultDirectory !== '') return wd.defaultDirectory;
  } catch { /* ignore */ }
  return process.cwd();
}

function summarizeEnvelope(env) {
  return {
    source: env.source,
    status: env.status,
    reason: env.reason ?? null,
    partial: env.partial === true || env.status !== 'ok',
    hits: env.hits.length,
    budgetRemaining: env.budgetRemaining ?? null,
    rateLimit: env.rateLimit ?? null,
  };
}

/** Convert a SearchHit into an rd_source_add input, without writing the ledger. */
function hitToSourceInput(hit, options = {}) {
  const kind = hit.type === 'video' ? 'video' : 'paper';
  const authors = Array.isArray(hit.authors) ? hit.authors : [];
  return {
    kind,
    title: hit.title || hit.sourceId || 'Untitled',
    identifiers: {
      ...(hit.doi ? { doi: hit.doi } : {}),
      ...(hit.arxivId ? { arxiv: hit.arxivId } : {}),
      ...(hit.pmid ? { pmid: hit.pmid } : {}),
      ...(hit.pmcid ? { pmcid: hit.pmcid } : {}),
      ...(hit.oaUrl ? { url: hit.oaUrl } : {}),
      ...(kind === 'video' ? { platform: 'unknown' } : {}),
    },
    meta: {
      ...(authors.length > 0 ? { authors } : {}),
      ...(hit.year ? { year: hit.year } : {}),
      ...(hit.venue ? { venue: hit.venue } : {}),
      ...(hit.abstract ? { abstract: hit.abstract } : {}),
    },
    provenance: { how: 'search', ...(options.queryId ? { queryId: options.queryId } : {}) },
  };
}

/* ==========================================================================
 * Last-search cache (what rd_search(op=import) reads)
 * ========================================================================== */

async function writeFileAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, text, 'utf8');
  await fs.rename(tmp, file);
}

/**
 * Persist one search/snowball snapshot: a per-query file plus `last.json`
 * when the snapshot actually contains records (a failed or empty query must
 * not destroy the previous usable search).
 */
async function writeSearchCache(workdir, snapshot) {
  const dir = path.join(workdir, '.desk', SEARCH_CACHE_DIR);
  const body = `${JSON.stringify(snapshot, null, 2)}\n`;
  const file = path.join(dir, `${snapshot.queryId}.json`);
  await writeFileAtomic(file, body);
  const last = path.join(dir, 'last.json');
  if (Array.isArray(snapshot.records) && snapshot.records.length > 0) await writeFileAtomic(last, body);
  else if (!(await fs.access(last).then(() => true, () => false))) await writeFileAtomic(last, body);
  // Per-query snapshots are disposable caches (op=import reads only last.json).
  // Keep the newest few for short-term debugging, prune older ones and any
  // stale atomic-write temp files so every search leaves the cache bounded.
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const queryFiles = [];
    for (const e of entries) {
      if (!e.isFile()) continue;
      const full = path.join(dir, e.name);
      if (e.name.endsWith('.json') && e.name !== 'last.json') {
        try { queryFiles.push({ full, mtimeMs: (await fs.stat(full)).mtimeMs }); } catch { /* raced */ }
      } else if (e.name.endsWith('.tmp')) {
        try {
          const st = await fs.stat(full);
          if (Date.now() - st.mtimeMs > 60 * 60 * 1000) await fs.unlink(full);
        } catch { /* raced or unreadable */ }
      }
    }
    queryFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const old of queryFiles.slice(10)) {
      try { await fs.unlink(old.full); } catch { /* raced */ }
    }
  } catch { /* cache pruning is best-effort; never fail the search */ }
  return file;
}

async function readLastSearchCache(workdir) {
  try {
    const raw = await fs.readFile(path.join(workdir, '.desk', SEARCH_CACHE_DIR, 'last.json'), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.records)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function readSearchCache(workdir, queryId) {
  const id = typeof queryId === 'string' ? queryId.trim() : '';
  if (id === '') return readLastSearchCache(workdir);
  // queryId is a file stem under .desk/searches; reject separators and dots
  // that could escape the cache directory.
  if (!/^[A-Za-z0-9_-]+$/u.test(id)) return null;
  try {
    const raw = await fs.readFile(path.join(workdir, '.desk', SEARCH_CACHE_DIR, `${id}.json`), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.records)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Find a cached record by hitId / sourceId / DOI / arXiv id / PMID / PMCID / canonical key. */
function resolveCachedRecord(cache, identifier) {
  const needle = String(identifier ?? '').trim();
  if (needle === '') return null;
  const lower = needle.toLowerCase();
  for (const rec of cache.records ?? []) {
    const aliases = [hitIdOf(rec), rec.sourceId, rec.doi, rec.arxivId, rec.pmid, rec.pmcid, canonicalHitKey(rec)];
    if (aliases.some((a) => a !== undefined && a !== null && String(a) !== '' && (String(a) === needle || String(a).toLowerCase() === lower))) return rec;
  }
  return null;
}

/* ==========================================================================
 * Registration
 * ========================================================================== */

export function registerSearchTools(ctx, { withLedger, cfg }) {
  /* ------------------------------------------------------------ rd_search */

  registerTool(ctx, {
    name: 'rd_search',
    timeoutMs: 180000,
    description: 'Literature search (OpenAlex/Crossref/arXiv/Europe PMC), import, journal, journal_derive, fulltext, verify.',
    parameters: jsonSchema({
      op: {
        type: 'string',
        enum: ['search', 'import', 'journal', 'journal_derive', 'fulltext', 'verify'],
        description: 'default search',
      },
      query: { type: 'string', description: 'Query; DOI/URL per op' },
      sources: {
        type: 'array',
        items: { type: 'string', enum: [...CORE_SOURCES] },
        description: 'default all four',
      },
      limit: { type: 'number', description: 'Per source 1-50; default 10' },
      page: { type: 'number', description: 'Per source, 1-based' },
      yearFrom: { type: 'number', description: 'Min year' },
      topic: { type: 'string', description: 'Topic filter terms' },
      applyFilter: { type: 'boolean', description: 'Visible filter; default true' },
      reviewSlug: { type: 'string', description: 'Log slug; default .desk/search_log.json' },
      identifiers: { type: 'array', items: { type: 'string' }, description: 'import: hitIds' },
      queryId: { type: 'string', description: 'import: saved queryId; default last' },
      citation: {
        type: 'object',
        description: 'verify: citation',
        properties: {
          title: { type: 'string' },
          authors: { type: 'array', items: { type: 'string' } },
          year: { type: 'number' },
          doi: { type: 'string' },
        },
      },
      issn: { type: 'string', description: 'journal: ISSN' },
      doi: { type: 'string', description: 'fulltext: DOI' },
      url: { type: 'string', description: 'fulltext: URL' },
    }, ['op']),
    output: {
      schema: jsonSchema({
        op: { type: 'string' },
        status: { type: 'string' },
        records: { type: 'array' },
        filtered: { type: 'object' },
        failures: { type: 'array' },
        partial: { type: 'boolean' },
        budgetRemaining: { type: 'number' },
        log: { type: 'string' },
        queryId: { type: 'string' },
        cache: { type: 'string' },
        queryPlan: { type: 'object' },
        fusion: { type: 'object' },
        emptyState: { type: 'object' },
        notes: { type: 'array' },
      }),
      render: renderText((v) => {
        const out = [`rd_search(${v.op}) 状态：${v.status}`];
        if (v.op === 'search' && v.queryPlan?.sources) {
          for (const plan of v.queryPlan.sources) {
            if (plan.planned !== plan.raw || (plan.warnings?.length ?? 0) > 0) {
              out.push(`· 检索词计划 ${plan.source}: ${plan.planned}${plan.warnings?.length ? `（${plan.warnings.join('; ')}）` : ''}`);
            }
          }
        }
        if (v.op === 'verify' && v.records.length > 0 && v.records[0].fields !== undefined) {
          const rec = v.records[0];
          out.push(`判定：${rec.verdict}`);
          for (const [name, f] of Object.entries(rec.fields)) {
            if (f.status === 'not-given') continue;
            const fmt = (x) => (Array.isArray(x) ? x.join('; ') : String(x));
            out.push(`· ${name}: ${f.status}${f.given !== undefined ? ` · given=${fmt(f.given)}` : ''}${f.found !== undefined ? ` · found=${fmt(f.found)}` : ''}`);
          }
          if (rec.differences.length > 0) {
            out.push(`差异 ${rec.differences.length} 项：`, ...rec.differences.map((d) => `· ${d.field}: ${d.status} (${d.confidence})`));
          }
          out.push('证据：', ...rec.evidence.map((e) => `· ${e.source}: ${e.status}${e.reason ? ` (${e.reason})` : ''}${e.attempts ? ` [attempts=${e.attempts}]` : ''}`));
        } else if (v.records.length > 0) {
          out.push(`结果 ${v.records.length} 条：`);
          v.records.slice(0, 15).forEach((r, i) => {
            const id = r.sourceId || r.doi || r.arxivId || r.pmid || '?';
            const year = r.year ? ` (${r.year})` : '';
            const src = r.mergedFrom && r.mergedFrom.length > 1
              ? ` [${r.mergedFrom.map((m) => m.source).join('+')}]` : ` [${r.source}]`;
            out.push(`· ${i + 1}. ${id}${src} ${r.title}${year}`);
          });
          if (v.records.length > 15) out.push(`… 另有 ${v.records.length - 15} 条未显示`);
        }
        if (v.filtered !== undefined && v.filtered !== null) {
          out.push(`过滤：删除 ${v.filtered.removed?.total ?? 0} 条，${JSON.stringify(v.filtered.removed?.byReason ?? {})}（规则 ${v.filtered.filter?.ruleVersion ?? FILTER_RULE_VERSION}）`);
        }
        if (v.failures.length > 0) {
          out.push('失败/降级：', ...v.failures.map((f) => `· ${f.source}: ${f.status}${f.reason ? ` (${f.reason})` : ''}`));
        }
        if (v.budgetRemaining !== undefined && v.budgetRemaining !== null) out.push(`剩余额度：${v.budgetRemaining}`);
        if (v.fusion) {
          out.push(`融合：原始 ${v.fusion.retrievedHits} 条 → 去重后 ${v.fusion.uniqueHits} 条（合并 ${v.fusion.mergedDuplicates} 条），可见过滤移除 ${v.fusion.removedByFilter} 条，元数据冲突 ${v.fusion.metadataConflicts} 处；保留各源排序，未做跨源质量排名。`);
        }
        if (v.emptyState) out.push(`空结果说明：${v.emptyState.message}`);
        if (v.log) out.push(`检索日志：${v.log}`);
        if (v.queryId) out.push(`检索 id：${v.queryId}`);
        if (v.notes && v.notes.length > 0) out.push(...v.notes);
        return out.join('\n');
      }),
    },
    execute: async (args, exec) => {
      const op = args.op ?? 'search';
      const workdir = workdirFor(ctx, exec?.agent);
      await pruneExpiredArtifacts(workdir, cfg);
      try {
        if (op === 'search') return await doSearch(ctx, args, exec, workdir);
        if (op === 'import') return await doImport(ctx, args, exec, workdir);
        if (op === 'journal') return await doJournal(ctx, args, workdir);
        if (op === 'journal_derive') return await doJournalDerive(ctx, args, workdir);
        if (op === 'fulltext') return await doFulltext(ctx, args, exec, workdir);
        if (op === 'verify') return await doVerify(ctx, args, workdir, exec?.signal);
        return { op, status: STATUS.ERROR, records: [], filtered: {}, failures: [{ source: 'rd_search', status: STATUS.ERROR, reason: `unknown op ${op}` }], partial: true, notes: [] };
      } catch (error) {
        return {
          op,
          status: STATUS.ERROR,
          records: [],
          filtered: {},
          failures: [{ source: 'rd_search', status: STATUS.ERROR, reason: String(error?.message ?? error).slice(0, 200) }],
          partial: true,
          notes: [],
        };
      }
    },
  });

  /* --------------------------------------------------------- rd_snowball */

  registerTool(ctx, {
    name: 'rd_snowball',
    timeoutMs: 120000,
    description:
      'Snowball forward (citing) or backward (references) from DOI/OpenAlex/arXiv id; logs to .desk.',
    parameters: jsonSchema({
      seed: { type: 'string', description: 'DOI, OpenAlex W id, or arXiv id' },
      direction: { type: 'string', enum: ['forward', 'backward'] },
      limit: { type: 'number', description: '1-50; default 20' },
      reviewSlug: { type: 'string', description: 'Review slug' },
    }, ['seed', 'direction']),
    output: {
      schema: jsonSchema({
        status: { type: 'string' },
        seed: { type: 'string' },
        direction: { type: 'string' },
        records: { type: 'array' },
        failures: { type: 'array' },
        log: { type: 'string' },
      }),
      render: renderText((v) => {
        const out = [`rd_snowball(${v.direction}) 状态：${v.status}`, `记录 ${v.records.length} 条：`];
        v.records.slice(0, 15).forEach((r, i) => out.push(`· ${i + 1}. ${r.sourceId || r.doi || r.arxivId || '?'} ${r.title}${r.year ? ` (${r.year})` : ''}`));
        if (v.failures.length > 0) out.push('失败：', ...v.failures.map((f) => `· ${f.source}: ${f.status}${f.reason ? ` (${f.reason})` : ''}`));
        if (v.log) out.push(`检索日志：${v.log}`);
        return out.join('\n');
      }),
    },
    execute: async (args, exec) => {
      const workdir = workdirFor(ctx, exec?.agent);
      const limit = Math.min(Math.max(1, Number(args.limit) || 20), 50);
      const seed = String(args.seed ?? '').trim();
      const direction = String(args.direction ?? '');
      if (direction !== 'forward' && direction !== 'backward') {
        return { status: STATUS.ERROR, seed, direction, records: [], failures: [{ source: 'input', status: STATUS.ERROR, reason: 'direction must be forward or backward' }] };
      }
      if (seed === '') {
        return { status: STATUS.ERROR, seed, direction, records: [], failures: [{ source: 'input', status: STATUS.ERROR, reason: 'seed is required' }] };
      }
      const key = await resolveKey(ctx, 'OPENALEX_API_KEY', workdir);
      let openAlexId = seed;
      if (/^10\./u.test(seed) || /^arxiv:/iu.test(seed) || /^\d{4}\.\d{4,5}/u.test(seed)) {
        const resolved = /^\d{4}\.\d{4,5}/u.test(seed) ? `https://doi.org/10.48550/arxiv.${seed}` : (normalizeDoi(seed) || seed);
        const r = await fetchText(`https://api.openalex.org/works/https://doi.org/${encodeURIComponent(resolved.replace(/^https?:\/\/doi\.org\//iu, ''))}${key ? `?api_key=${key.value}` : ''}`, { timeoutMs: 12000, signal: exec?.signal });
        const data = parseJson(r.text);
        openAlexId = data?.id ? String(data.id).replace('https://openalex.org/', '') : '';
      }
      let records = [];
      let envStatus = STATUS.OK;
      const failures = [];
      if (openAlexId === '') {
        envStatus = STATUS.EMPTY;
        failures.push({ source: 'openalex', status: STATUS.EMPTY, reason: 'seed-not-found' });
      } else {
      const params = new URLSearchParams({ per_page: String(limit) });
      if (key) params.set('api_key', key.value);
      if (direction === 'forward') params.set('filter', `cites:${openAlexId}`);
      const url = direction === 'forward'
        ? `https://api.openalex.org/works?${params.toString()}`
        : `https://api.openalex.org/works/${openAlexId}?${key ? `api_key=${key.value}` : ''}`;
      if (direction === 'backward') {
        const r = await fetchText(url, { timeoutMs: 12000, signal: exec?.signal });
        if (r.status !== STATUS.OK) {
          envStatus = r.status;
          failures.push({ source: 'openalex', status: r.status, reason: r.reason ?? null });
        } else {
          const data = parseJson(r.text);
          const refs = Array.isArray(data?.referenced_works) ? data.referenced_works.slice(0, limit) : [];
          if (refs.length > 0) {
            const ids = refs.map((x) => String(x).replace('https://openalex.org/', '')).join('|');
            const batchParams = new URLSearchParams({ filter: `openalex_id:${ids}`, per_page: String(limit) });
            if (key) batchParams.set('api_key', key.value);
            const br = await fetchText(`https://api.openalex.org/works?${batchParams.toString()}`, { timeoutMs: 15000, signal: exec?.signal });
            if (br.status === STATUS.OK) {
              const bd = parseJson(br.text);
              records = (bd?.results ?? []).map((w) => ({
                source: 'openalex',
                sourceId: String(w.id ?? '').replace('https://openalex.org/', ''),
                doi: normalizeDoi(w.doi) || undefined,
                title: w.title ?? w.display_name ?? '',
                authors: (w.authorships ?? []).map((a) => a.author?.display_name).filter(Boolean).slice(0, 20),
                year: w.publication_year ?? undefined,
                venue: w.primary_location?.source?.display_name ?? undefined,
                type: w.type ?? undefined,
                citedBy: w.cited_by_count ?? undefined,
              }));
            } else {
              failures.push({ source: 'openalex-batch', status: br.status, reason: br.reason ?? null });
              envStatus = br.status;
            }
          }
        }
      } else {
        const r = await fetchText(url, { timeoutMs: 15000, signal: exec?.signal });
        if (r.status !== STATUS.OK) {
          envStatus = r.status;
          failures.push({ source: 'openalex', status: r.status, reason: r.reason ?? null });
        } else {
          const data = parseJson(r.text);
          records = (data?.results ?? []).map((w) => ({
            source: 'openalex',
            sourceId: String(w.id ?? '').replace('https://openalex.org/', ''),
            doi: normalizeDoi(w.doi) || undefined,
            title: w.title ?? w.display_name ?? '',
            authors: (w.authorships ?? []).map((a) => a.author?.display_name).filter(Boolean).slice(0, 20),
            year: w.publication_year ?? undefined,
            venue: w.primary_location?.source?.display_name ?? undefined,
            type: w.type ?? undefined,
              citedBy: w.cited_by_count ?? undefined,
          }));
        }
      }
      }
      records = records.map((r) => ({ ...r, hitId: hitIdOf(r) }));
      const qid = `snow-${Date.now().toString(36)}-${shortHash(`${seed}|${direction}`)}`;
      const ts = new Date().toISOString();
      const keys = [...new Set(records.map(canonicalHitKey))];
      // Snowball results always land in the search log (default
      // .desk/search_log.json when no reviewSlug) with IDs and metadata so
      // PRISMA can recompute and rd_search(op=import) can resolve them.
      const written = await appendSearchLog(workdir, args.reviewSlug, [{
        id: qid,
        query_id: qid,
        ts,
        source: 'openalex-snowball',
        endpoint: direction === 'forward' ? 'works?filter=cites:' : 'works/{id}.referenced_works',
        query_raw: `${direction} ${seed}`,
        strategy_hash: shortHash(`${seed}|${direction}|${limit}`),
        filters: null,
        page: 1,
        cursor: null,
        status: envStatus,
        reason: failures[0]?.reason ?? null,
        partial: envStatus !== STATUS.OK,
        cost: null,
        budget_remaining: null,
        result_count: records.length,
        retrieved_ids: keys,
        records: records.map(hitRecordSummary),
        deduped_ids: keys,
        deduped_count: keys.length,
        kept_ids: keys,
        kept_count: keys.length,
        removed_ids: [],
        removed_count: 0,
        removed_by_reason: {},
      }]);
      const cacheFile = await writeSearchCache(workdir, {
        schemaVersion: 1,
        kind: 'snowball',
        queryId: qid,
        ts,
        query: `${direction} ${seed}`,
        args: { seed, direction, limit, reviewSlug: args.reviewSlug ?? null },
        records,
      });
      return {
        status: envStatus,
        seed,
        direction,
        records,
        failures,
        log: written.file,
        queryId: qid,
        cache: cacheFile,
      };
    },
  });

  /* ----------------------------------------------------------- rd_review */

  registerTool(ctx, {
    name: 'rd_review',
    description:
      'PRISMA review under .desk/reviews/<slug>: init, log, screen, extract, status, figure.',
    parameters: jsonSchema({
      op: {
        type: 'string',
        enum: ['init', 'log', 'screen', 'extract', 'status', 'figure'],
        description: 'Operation'
      },
      slug: { type: 'string', description: 'Slug [a-z0-9-]' },
      title: { type: 'string', description: 'init: title' },
      question: { type: 'string', description: 'init: question' },
      recordId: { type: 'string', description: 'Record id' },
      source: { type: 'string' },
      doi: { type: 'string' },
      recordTitle: { type: 'string' },
      decision: { type: 'string', enum: ['include', 'exclude'] },
      reason: { type: 'string', enum: [...SCREEN_REASONS], description: 'Needed if exclude' },
      stage: { type: 'string', enum: ['title-abstract', 'fulltext'] },
      note: { type: 'string' },
      finding: { type: 'string', description: 'extract: finding' },
      logEntry: { type: 'object', description: 'log: line' },
    }, ['op']),
    output: {
      schema: jsonSchema({
        op: { type: 'string' },
        status: { type: 'string' },
        result: { type: 'object' },
        svg: { type: 'string' },
      }),
      render: renderText((v) => {
        const out = [`rd_review(${v.op}) 状态：${v.status}`];
        if (v.result !== null && v.result !== undefined) out.push(JSON.stringify(v.result, null, 2));
        if (v.svg) out.push('', 'PRISMA SVG 已生成（见结构化输出 svg 字段，可保存为 .svg 文件）。');
        return out.join('\n');
      }),
    },
    execute: async (args, exec) => {
      const workdir = workdirFor(ctx, exec?.agent);
      const op = args.op;
      try {
        if (op === 'init') {
          const res = await reviewInit(workdir, { slug: args.slug, title: args.title, question: args.question });
          return { op, status: STATUS.OK, result: res };
        }
        if (op === 'screen') {
          const row = await reviewScreen(workdir, args.slug, {
            recordId: args.recordId,
            source: args.source,
            doi: args.doi,
            title: args.recordTitle,
            decision: args.decision,
            reason: args.reason,
            stage: args.stage,
            note: args.note,
          });
          return { op, status: STATUS.OK, result: row };
        }
        if (op === 'log') {
          if (typeof args.slug !== 'string' || !/^[a-z0-9][a-z0-9-]{1,62}$/u.test(args.slug)) {
            return { op, status: STATUS.ERROR, result: { error: 'valid review slug is required for op=log', code: 'bad-slug' } };
          }
          const entry = args.logEntry ?? {};
          const written = await appendSearchLog(workdir, args.slug, [{
            id: entry.id ?? `manual-${Date.now()}`,
            ts: entry.ts ?? new Date().toISOString(),
            source: entry.source ?? 'manual',
            endpoint: entry.endpoint ?? 'manual',
            query_raw: entry.query_raw ?? '',
            strategy_hash: entry.strategy_hash ?? shortHash(String(entry.query_raw ?? '')),
            filters: entry.filters ?? null,
            page: entry.page ?? 1,
            cursor: entry.cursor ?? null,
            status: entry.status ?? STATUS.OK,
            reason: entry.reason ?? null,
            partial: entry.partial === true,
            cost: entry.cost ?? null,
            budget_remaining: entry.budget_remaining ?? null,
            result_count: entry.result_count ?? 0,
            manual: true,
            provenance: 'manual-log',
            note: 'Recorded via rd_review(op=log); reported separately and excluded from recomputed PRISMA counts.',
          }]);
          return { op, status: STATUS.OK, result: written };
        }
        if (op === 'extract') {
          const row = await recordExtraction(workdir, args.slug, { recordId: args.recordId, finding: args.finding, note: args.note });
          return { op, status: STATUS.OK, result: row };
        }
        if (op === 'status') {
          const snapshot = await computePrisma(workdir, String(args.slug ?? ''));
          return { op, status: STATUS.OK, result: snapshot };
        }
        if (op === 'figure') {
          // Always recompute from the logs/decisions; never serve a stale cached prisma.json.
          const snapshot = await computePrisma(workdir, String(args.slug ?? ''));
          return { op, status: STATUS.OK, result: { counts: snapshot.counts, note: snapshot.note }, svg: prismaSvg(snapshot) };
        }
        return { op, status: STATUS.ERROR, result: { error: `unknown op ${op}` } };
      } catch (error) {
        return { op, status: STATUS.ERROR, result: { error: String(error?.message ?? error).slice(0, 300), code: error?.code ?? null } };
      }
    },
  });
}

/* ==========================================================================
 * rd_search operations
 * ========================================================================== */

async function doSearch(ctx, args, exec, workdir) {
  const query = String(args.query ?? '').trim();
  if (query === '') return { op: 'search', status: STATUS.ERROR, records: [], filtered: {}, failures: [{ source: 'input', status: STATUS.ERROR, reason: 'query is required' }], partial: true, notes: [] };

  const key = await resolveKey(ctx, 'OPENALEX_API_KEY', workdir);
  const notes = [];
  if (key === null) {
    notes.push('未找到 OPENALEX_API_KEY：OpenAlex 使用共享额度（约 $0.10/天），可能很快 429；申请免费 key 可获 $1/天。');
  }
  const limit = Math.min(Math.max(1, Number(args.limit) || 10), 50);
  const pageNum = Number(args.page);
  const page = Number.isFinite(pageNum) && pageNum >= 1 ? Math.floor(pageNum) : 1;
  const sources = Array.isArray(args.sources) && args.sources.length > 0 ? args.sources : [...CORE_SOURCES];
  const queryId = `q-${Date.now().toString(36)}-${shortHash(query)}-${Math.random().toString(36).slice(2, 8)}`;
  const { sources: envelopes } = await runSearch(query, {
    sources,
    limit,
    page,
    yearFrom: args.yearFrom,
    apiKey: key?.value,
    timeoutMs: 15000,
    signal: exec?.signal,
  });

  const failures = envelopes
    .filter((e) => e.status !== STATUS.OK)
    .map((e) => ({ source: e.source, status: e.status, reason: e.reason ?? null }));
  const partial = failures.length > 0;
  const queryPlan = {
    version: envelopes[0]?.queryPlan?.version ?? QUERY_PLAN_VERSION,
    sources: envelopes.map((e) => e.queryPlan ?? { source: e.source, raw: query, normalized: query, planned: query, rewrites: [], warnings: [], syntax: 'plain' }),
  };

  const deduped = dedupeHits(envelopes);
  const filtered = filterHits(deduped.hits, {
    enabled: args.applyFilter !== false,
    topic: typeof args.topic === 'string' && args.topic.trim() !== '' ? args.topic.trim() : undefined,
  });

  // Log entries carry raw IDs + deduped / kept / removed ID sets (partial
  // envelopes still log with partial=true), so PRISMA can recompute from IDs.
  const logEntries = logEntriesFor({
    envelopes,
    query,
    queryId,
    retrievedAt: new Date().toISOString(),
    options: {
      sources,
      yearFrom: args.yearFrom ?? null,
      page,
      filter: { enabled: args.applyFilter !== false, ruleVersion: FILTER_RULE_VERSION, topic: args.topic ?? null },
      deduped,
      filtered,
    },
  });
  const written = await appendSearchLog(workdir, args.reviewSlug, logEntries);

  const retrievedHits = envelopes.reduce((n, e) => n + (Array.isArray(e.hits) ? e.hits.length : 0), 0);
  const fusion = {
    retrievedHits,
    uniqueHits: deduped.hits.length,
    mergedDuplicates: retrievedHits - deduped.hits.length,
    visibleAfterFilter: filtered.kept.length,
    removedByFilter: filtered.removed.total,
    metadataConflicts: deduped.hits.reduce((n, h) => n + (h.metadataConflicts?.length ?? 0), 0),
    ranking: 'source-order-union (no cross-source quality ranking)',
  };
  let emptyState = null;
  if (filtered.kept.length === 0) {
    const okSources = envelopes.filter((e) => e.status === STATUS.OK).length;
    if (okSources === 0) {
      emptyState = { kind: 'sources-unavailable', message: '所有来源都未成功返回（见 failures）；这是来源不可用，不等于没有匹配文献。如实报告状态并稍后重试，不要换词硬撞限流。' };
    } else if (deduped.hits.length > 0) {
      emptyState = { kind: 'filtered-out', message: `原始命中 ${deduped.hits.length} 条，但都被可见过滤移除了；检查 topic/yearFrom 或关闭过滤后重试一次，不要谎称数据库为空。` };
    } else {
      emptyState = { kind: 'no-match', message: '检索词没有命中记录。先用更宽泛或同义的关键词重试一次；仍为空就如实告诉用户“没有匹配到”，不要把无结果说成有结果。' };
    }
    notes.push(emptyState.message);
  }

  const budget = envelopes.map((e) => e.budgetRemaining).find((x) => typeof x === 'number');
  const records = filtered.kept.map((hit) => ({
    ...hit,
    // stable per-result import handle: source:sourceId
    hitId: hitIdOf(hit),
  }));
  // Cache the exact result list so rd_search(op=import) can return real
  // metadata later (never re-typed or guessed from the hitId string).
  const cache = await writeSearchCache(workdir, {
    schemaVersion: 1,
    kind: 'search',
    queryId,
    ts: new Date().toISOString(),
    query,
    queryPlan,
    fusion,
    args: {
      sources, limit, page,
      yearFrom: args.yearFrom ?? null,
      topic: typeof args.topic === 'string' ? args.topic : null,
      applyFilter: args.applyFilter !== false,
      reviewSlug: args.reviewSlug ?? null,
    },
    records,
    filtered: { removed: filtered.removed, filter: filtered.filter, suspectedDuplicates: deduped.suspectedPairs },
  });
  return {
    op: 'search',
    status: partial ? STATUS.PARTIAL : STATUS.OK,
    records,
    filtered: {
      removed: filtered.removed,
      filter: filtered.filter,
      suspectedDuplicates: deduped.suspectedPairs,
    },
    failures,
    partial,
    queryId,
    queryPlan,
    fusion,
    ...(emptyState ? { emptyState } : {}),
    ...(budget !== undefined ? { budgetRemaining: budget } : {}),
    log: written.file,
    cache,
    notes,
  };
}

async function doImport(ctx, args, exec, workdir) {
  // op=import resolves the requested hitIds against the cached result list of
  // the last search (or snowball) and returns real rd_source_add inputs.
  // It does NOT write the ledger and does not need a ledger at all.
  const list = (Array.isArray(args.identifiers) ? args.identifiers : [])
    .filter((id) => typeof id === 'string' && id.trim() !== '');
  if (list.length === 0) {
    return { op: 'import', status: STATUS.EMPTY, records: [], filtered: {}, failures: [], partial: false, notes: ['identifiers 为空：先把 rd_search 结果的 hitId 传进来。'] };
  }
  const requestedQueryId = typeof args.queryId === 'string' ? args.queryId.trim() : '';
  const cache = await readSearchCache(workdir, requestedQueryId);
  if (cache === null) {
    return {
      op: 'import',
      status: STATUS.EMPTY,
      records: [],
      filtered: {},
      failures: [{ source: 'cache', status: STATUS.EMPTY, reason: requestedQueryId ? 'cached-search-not-found' : 'no-cached-search', ...(requestedQueryId ? { queryId: requestedQueryId } : {}) }],
      partial: false,
      notes: [requestedQueryId
        ? `没有找到 queryId=${requestedQueryId} 的搜索快照（只保留最新 10 个；也可省略 queryId 用 last.json）。`
        : '缓存里没有上一次检索结果：先调用 rd_search(op=search)（或 rd_snowball），再传它返回的 hitId。'],
    };
  }
  const out = [];
  const failures = [];
  const seen = new Set();
  for (const raw of list) {
    const id = String(raw).trim();
    if (seen.has(id)) continue;
    seen.add(id);
    const hit = resolveCachedRecord(cache, id);
    if (hit === null) {
      failures.push({ source: 'cache', status: STATUS.EMPTY, reason: 'not-in-cached-search', hitId: id });
      continue;
    }
    out.push({
      hitId: hitIdOf(hit),
      source: hit.source ?? '',
      sourceInput: hitToSourceInput(hit, { queryId: cache.queryId }),
    });
  }
  const status = out.length === 0 ? STATUS.EMPTY : failures.length > 0 ? STATUS.PARTIAL : STATUS.OK;
  return {
    op: 'import',
    status,
    records: out,
    filtered: { queryId: cache.queryId, cachedAt: cache.ts ?? null, requested: list.length, resolved: out.length, unresolved: failures.length },
    failures,
    partial: failures.length > 0,
    notes: [
      `从缓存检索 ${cache.queryId} 解析 ${out.length}/${list.length} 条真实元数据（未写台账）；确认后把 sourceInput 传给 rd_source_add（已带 provenance.how=search, queryId=${cache.queryId}）。`,
      ...(failures.length > 0 ? ['未在缓存检索里找到的 id 列在 failures，不回退到猜测元数据。'] : []),
    ],
  };
}

/* journal endpoints (builtin minimal list; user list can extend later) */
const BUILTIN_JOURNALS = [
  { title: 'Nature', issn: '0028-0836' },
  { title: 'Science', issn: '0036-8075' },
  { title: 'IEEE Transactions on Geoscience and Remote Sensing', issn: '0196-2892' },
];

async function doJournal(ctx, args, workdir) {
  const issn = String(args.issn ?? '').trim();
  if (issn === '') return { op: 'journal', status: STATUS.ERROR, records: [], filtered: {}, failures: [{ source: 'input', status: STATUS.ERROR, reason: 'issn is required' }], partial: true, notes: [] };
  const key = await resolveKey(ctx, 'OPENALEX_API_KEY', workdir);
  const params = new URLSearchParams({ filter: `primary_location.source.issn:${issn}`, per_page: '5' });
  if (key) params.set('api_key', key.value);
  const res = await fetchText(`https://api.openalex.org/works?${params.toString()}`, { timeoutMs: 15000 });
  if (res.status !== STATUS.OK) {
    return { op: 'journal', status: res.status, records: [], filtered: {}, failures: [{ source: 'openalex', status: res.status, reason: res.reason ?? null }], partial: true, notes: ['OpenAlex 按 ISSN 过滤要用 primary_location.source.issn（简写 issn: 会 400）。'] };
  }
  const data = parseJson(res.text);
  const meta = data?.meta;
  let coverage = 'empty';
  if ((meta?.count ?? 0) > 0) coverage = 'covered';
  const records = (data?.results ?? []).map((w) => ({
    source: 'openalex',
    sourceId: String(w.id ?? '').replace('https://openalex.org/', ''),
    doi: normalizeDoi(w.doi) || undefined,
    title: w.title ?? '',
    year: w.publication_year ?? undefined,
  }));
  return { op: 'journal', status: STATUS.OK, records, filtered: { coverage: { issn, state: coverage, count: meta?.count ?? 0 } }, failures: [], partial: false, notes: [] };
}

async function doJournalDerive(ctx, args, workdir) {
  // Journal discovery from a seed topic: candidate venues that appear in
  // OpenAlex results; must be human-reviewed before being trusted.
  const topic = String(args.query ?? '').trim();
  if (topic === '') return { op: 'journal_derive', status: STATUS.ERROR, records: [], filtered: {}, failures: [{ source: 'input', status: STATUS.ERROR, reason: 'query is required' }], partial: true, notes: [] };
  const key = await resolveKey(ctx, 'OPENALEX_API_KEY', workdir);
  const params = new URLSearchParams({ search: topic, per_page: String(Math.min(Number(args.limit) || 10, 25)) });
  if (key) params.set('api_key', key.value);
  const res = await fetchText(`https://api.openalex.org/works?${params.toString()}`, { timeoutMs: 15000 });
  if (res.status !== STATUS.OK) {
    return { op: 'journal_derive', status: res.status, records: [], filtered: {}, failures: [{ source: 'openalex', status: res.status, reason: res.reason ?? null }], partial: true, notes: [] };
  }
  const data = parseJson(res.text);
  const venues = new Map();
  for (const w of data?.results ?? []) {
    const src = w.primary_location?.source;
    const name = src?.display_name;
    if (!name) continue;
    const entry = venues.get(name) ?? { title: name, issn: src.issn_l ?? null, hits: 0 };
    entry.hits += 1;
    venues.set(name, entry);
  }
  return {
    op: 'journal_derive',
    status: STATUS.OK,
    records: [...venues.values()],
    filtered: { source: 'derived-from-openalex', requiresHumanReview: true, builtinCount: BUILTIN_JOURNALS.length },
    failures: [],
    partial: false,
    notes: ['期刊发现是候选（derived），需人工确认后才值得信任；不要静默并入内置清单。'],
  };
}

/* ------------------------- fulltext fetch + extraction ------------------------- */

const HTML_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™',
};

function decodeEntities(text) {
  return String(text ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/giu, (match, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      try { return Number.isFinite(code) ? String.fromCodePoint(code) : match; } catch { return match; }
    }
    const value = HTML_ENTITIES[body.toLowerCase()];
    return value ?? match;
  });
}

/** HTML / JATS XML -> readable plain text (keeps paragraph breaks, drops script/style/nav). */
export function markupToText(input) {
  let s = String(input ?? '');
  s = s.replace(/<!--[\s\S]*?-->/gu, ' ');
  s = s.replace(/<(script|style|noscript|svg|template|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, ' ');
  s = s.replace(/<\/(?:p|div|section|article|li|tr|h[1-6]|title|abstract|figcaption|blockquote|dd|dt|table|thead|tbody|ul|ol)>/giu, '\n');
  s = s.replace(/<br\s*\/?>/giu, '\n');
  s = s.replace(/<[^>]+>/gu, ' ');
  s = decodeEntities(s);
  return s.split(/\r?\n/u)
    .map((line) => line.replace(/[ \t\f\v]+/gu, ' ').trim())
    .filter((line) => line !== '')
    .join('\n')
    .trim();
}

const PDF_TEXT_SCRIPT = `
import sys, json
try:
    import fitz
except Exception:
    print(json.dumps({"ok": False, "reason": "pymupdf-unavailable"}))
    sys.exit(0)
try:
    doc = fitz.open(sys.argv[1])
    text = "\\n".join(page.get_text("text") for page in doc)
    print(json.dumps({"ok": True, "pages": len(doc), "text": text}, ensure_ascii=False))
except Exception as e:
    print(json.dumps({"ok": False, "reason": "pdf-open-failed", "detail": str(e)[:200]}))
`;

async function findPythonBinary() {
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const candidate of candidates) {
    const ok = await new Promise((resolve) => {
      try {
        execFile(candidate, ['-c', 'import sys; print(sys.version.split()[0])'], { timeout: 4000, windowsHide: true }, (error) => resolve(error === null));
      } catch { resolve(false); }
    });
    if (ok) return candidate;
  }
  return null;
}

/** Optional PDF text extraction through Python + PyMuPDF (same optional capability as dissect). */
async function extractPdfText(buffer) {
  if (!buffer || buffer.length < 5) return { ok: false, reason: 'not-a-pdf' };
  const py = await findPythonBinary();
  if (py === null) return { ok: false, reason: 'python-unavailable' };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-ft-'));
  try {
    const pdfPath = path.join(dir, 'paper.pdf');
    const scriptPath = path.join(dir, 'extract.py');
    await fs.writeFile(pdfPath, buffer);
    await fs.writeFile(scriptPath, PDF_TEXT_SCRIPT, 'utf8');
    const out = await new Promise((resolve) => {
      execFile(py, [scriptPath, pdfPath], {
        timeout: 30000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
    });
    if (out.error) return { ok: false, reason: 'pdf-extract-failed', detail: String(out.stderr || out.error.message || out.error).slice(0, 200) };
    const last = String(out.stdout).trim().split(/\r?\n/u).pop() ?? '';
    let data;
    try { data = JSON.parse(last); } catch { return { ok: false, reason: 'invalid-json' }; }
    if (!data.ok) return { ok: false, reason: data.reason ?? 'pdf-extract-failed', detail: data.detail };
    return { ok: true, text: String(data.text ?? ''), pages: data.pages ?? null };
  } finally {
    try { await fs.rm(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

async function fetchFulltextResource(url, { timeoutMs = 20000, signal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const maxBytes = 15 * 1024 * 1024;
  try {
    let currentUrl = url;
    let res;
    for (let hops = 0; hops <= 5; hops += 1) {
      // Validate every URL, including redirect targets, against private/loopback addresses.
      // eslint-disable-next-line no-await-in-loop
      currentUrl = await assertPublicHttpUrl(currentUrl);
      // eslint-disable-next-line no-await-in-loop
      res = await fetch(currentUrl, {
        method: 'GET',
        headers: {
          'user-agent': 'ArgumentLedger/3.1 (+academic evidence ledger; mailto:research-desk@example.invalid)',
          accept: 'text/html,application/xhtml+xml,application/xml,application/pdf,*/*',
        },
        redirect: 'manual',
        signal: controller.signal,
      });
      if (![301, 302, 303, 307, 308].includes(res.status)) break;
      const location = res.headers?.get?.('location');
      if (!location) break;
      if (hops === 5) return { ok: false, status: res.status, contentType: '', reason: 'too-many-redirects' };
      currentUrl = new URL(location, currentUrl).toString();
    }
    const contentType = String(res.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (res.status < 200 || res.status >= 400) return { ok: false, status: res.status, contentType, reason: `http_${res.status}` };
    // Read with a hard byte cap: PDFs are often served as octet-stream/without
    // a .pdf suffix, so decode as bytes first, but never read an unbounded body.
    const declaredLength = Number(res.headers?.get?.('content-length') ?? 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) return { ok: false, status: res.status, contentType, reason: 'response-too-large' };
    const chunks = [];
    let total = 0;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      for (;;) {
        // eslint-disable-next-line no-await-in-loop
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { try { await reader.cancel(); } catch { /* ignore */ } return { ok: false, status: res.status, contentType, reason: 'response-too-large' }; }
        chunks.push(Buffer.from(value));
      }
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > maxBytes) return { ok: false, status: res.status, contentType, reason: 'response-too-large' };
      chunks.push(buf);
    }
    const buffer = Buffer.concat(chunks);
    const isPdf = buffer.subarray(0, 5).toString('latin1') === '%PDF-';
    if (isPdf) return { ok: true, status: res.status, contentType, isPdf, buffer, text: '' };
    const declaredPdf = contentType === 'application/pdf' || /\.pdf(?:[?#]|$)/iu.test(currentUrl);
    if (declaredPdf) return { ok: true, status: res.status, contentType, isPdf: false, buffer: null, text: '', reason: 'declared-pdf-but-not-pdf-bytes' };
    return { ok: true, status: res.status, contentType, isPdf: false, buffer: null, text: buffer.toString('utf8') };
  } catch (error) {
    const message = String(error?.message ?? error);
    const policyReason = /private-address-blocked|credentials-in-url-rejected|unsupported-url-scheme|invalid-url|dns-resolution-failed/u.test(message) ? message : null;
    return {
      ok: false, status: 0,
      reason: policyReason ?? (/abort|timeout/iu.test(message) ? 'timeout' : 'network'),
      detail: message.slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

async function extractResourceText(resource) {
  if (resource.isPdf) {
    const pdf = await extractPdfText(resource.buffer ?? Buffer.alloc(0));
    if (!pdf.ok) return { ok: false, reason: pdf.reason ?? 'pdf-extract-failed', detail: pdf.detail };
    return { ok: true, kind: 'pdf', text: pdf.text, pages: pdf.pages ?? null };
  }
  const text = markupToText(resource.text ?? '');
  const kind = String(resource.contentType ?? '').includes('xml') ? 'xml' : 'html';
  return { ok: text.length > 0, kind, text, pages: null };
}

async function tryFetchFulltext(url, label, failures, signal) {
  const res = await fetchFulltextResource(url, { signal });
  if (!res.ok) {
    const status = res.status === 0 ? (res.reason === 'timeout' ? STATUS.TIMEOUT : STATUS.ERROR) : STATUS.ERROR;
    failures.push({ source: label, url, status, reason: res.reason ?? `http_${res.status}` });
    return null;
  }
  const ex = await extractResourceText(res);
  if (!ex.ok || ex.text.trim().length < 200) {
    failures.push({ source: label, url, status: ex.ok ? STATUS.EMPTY : STATUS.UNSUPPORTED, reason: ex.reason ?? 'empty-or-too-short-text' });
    return null;
  }
  return {
    url, source: label, contentType: res.contentType || null,
    ...(ex.pages ? { pages: ex.pages } : {}),
    chars: ex.text.length, text: ex.text,
  };
}

async function doFulltext(ctx, args, exec, workdir) {
  const doi = normalizeDoi(args.doi);
  const url = typeof args.url === 'string' && args.url.trim() !== '' ? args.url.trim() : '';
  if (doi === '' && url === '') return { op: 'fulltext', status: STATUS.ERROR, records: [], filtered: {}, failures: [{ source: 'input', status: STATUS.ERROR, reason: 'doi or url is required' }], partial: true, notes: [] };
  const failures = [];
  const notes = [];

  // ---- direct URL: actually fetch and extract the body (HTML / XML / PDF).
  if (doi === '') {
    const res = await fetchFulltextResource(url, { signal: exec?.signal });
    if (!res.ok) {
      const status = res.status === 0 ? (res.reason === 'timeout' ? STATUS.TIMEOUT : STATUS.ERROR) : STATUS.ERROR;
      return {
        op: 'fulltext', status, records: [], filtered: { url },
        failures: [{ source: 'direct-url', url, status, reason: res.reason ?? `http_${res.status}` }],
        partial: true,
        notes: ['按 URL 取全文失败；不把 URL 元数据当作正文返回。'],
      };
    }
    const ex = await extractResourceText(res);
    if (!ex.ok) {
      return {
        op: 'fulltext', status: STATUS.UNSUPPORTED, records: [], filtered: { url },
        failures: [{ source: 'direct-url', url, status: STATUS.UNSUPPORTED, reason: ex.reason ?? 'no-extractable-text' }],
        partial: true,
        notes: ['该 URL 返回的内容无法抽取正文（可能是动态页面、扫描 PDF 或缺少 Python/PyMuPDF）。'],
      };
    }
    const truncated = ex.text.length > FULLTEXT_MAX_CHARS;
    return {
      op: 'fulltext',
      status: STATUS.OK,
      records: [{
        url,
        source: ex.kind === 'pdf' ? 'direct-url-pdf' : 'direct-url',
        contentType: res.contentType || null,
        ...(ex.pages ? { pages: ex.pages } : {}),
        chars: ex.text.length,
        text: ex.text.slice(0, FULLTEXT_MAX_CHARS),
      }],
      filtered: { url, charsReturned: Math.min(ex.text.length, FULLTEXT_MAX_CHARS), truncated },
      failures: [],
      partial: false,
      notes: [`正文来自直接 URL（${ex.kind}，去标签纯文本，最多 ${FULLTEXT_MAX_CHARS} 字符）。`],
    };
  }

  // ---- DOI: Europe PMC (JATS) first.
  let record = null;
  const target = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:${encodeURIComponent(doi)}&format=json&resultType=core`;
  const r = await fetchText(target, { timeoutMs: 15000, signal: exec?.signal });
  if (r.status === STATUS.OK) {
    const data = parseJson(r.text);
    const it = data?.resultList?.result?.[0];
    if (it?.pmcid) {
      const xmlUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/${it.pmcid}/fullTextXML`;
      const xr = await fetchText(xmlUrl, { timeoutMs: 20000, signal: exec?.signal });
      if (xr.status === STATUS.OK && xr.text.trim() !== '') {
        const text = markupToText(xr.text);
        if (text.length > 0) record = { doi, pmcid: it.pmcid, via: 'europepmc', source: 'europepmc-jats', url: xmlUrl, chars: text.length, text };
        else failures.push({ source: 'europepmc-fulltext', status: STATUS.EMPTY, reason: 'empty-jats-text' });
      } else {
        failures.push({ source: 'europepmc-fulltext', status: xr.status, reason: xr.reason ?? null });
      }
    } else {
      failures.push({ source: 'europepmc', status: STATUS.EMPTY, reason: 'no-pmcid' });
    }
  } else {
    failures.push({ source: 'europepmc', status: r.status, reason: r.reason ?? null });
  }

  // ---- DOI fallback: OpenAlex oa_url / best OA location / arXiv HTML & PDF.
  if (record === null) {
    const key = await resolveKey(ctx, 'OPENALEX_API_KEY', workdir);
    const oaUrl = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}${key ? `?api_key=${key.value}` : ''}`;
    const oa = await fetchText(oaUrl, { timeoutMs: 15000, signal: exec?.signal });
    if (oa.status === STATUS.OK) {
      const w = parseJson(oa.text);
      const candidates = [];
      const push = (u, label) => {
        if (typeof u !== 'string' || !/^https?:\/\//iu.test(u)) return;
        if (!candidates.some((c) => c.url === u)) candidates.push({ url: u, label });
      };
      push(w?.open_access?.oa_url, 'openalex-oa');
      push(w?.best_oa_location?.landing_page_url, 'openalex-landing');
      push(w?.best_oa_location?.pdf_url, 'openalex-pdf');
      let arxivId = null;
      for (const v of Object.values(w?.ids ?? {})) {
        const m = /arxiv\.org\/abs\/([^/?#]+)/iu.exec(String(v));
        if (m) { arxivId = m[1]; break; }
      }
      if (arxivId === null) {
        for (const loc of [...(w?.locations ?? []), w?.best_oa_location, w?.primary_location]) {
          const v = String(loc?.landing_page_url ?? loc?.pdf_url ?? '');
          const m = /arxiv\.org\/(?:abs|pdf)\/([^/?#]+?)(?:\.pdf)?(?:[?#]|$)/iu.exec(v);
          if (m) { arxivId = m[1]; break; }
        }
      }
      if (arxivId !== null) {
        push(`https://arxiv.org/html/${arxivId}`, 'arxiv-html');
        push(`https://ar5iv.labs.arxiv.org/html/${arxivId}`, 'ar5iv-html');
        push(`https://arxiv.org/pdf/${arxivId}`, 'arxiv-pdf');
      }
      if (candidates.length === 0) failures.push({ source: 'openalex', status: STATUS.EMPTY, reason: 'no-oa-url' });
      for (const cand of candidates) {
        const got = await tryFetchFulltext(cand.url, cand.label, failures, exec?.signal);
        if (got !== null) { record = { doi, oaUrl: cand.url, via: 'oa-fallback', ...got }; break; }
      }
    } else {
      failures.push({ source: 'openalex', status: oa.status, reason: oa.reason ?? null });
    }
  }

  if (record === null) {
    return {
      op: 'fulltext', status: STATUS.EMPTY, records: [], filtered: { doi }, failures, partial: false,
      notes: ['未找到可取的开放获取正文（Europe PMC 无 PMCID，OpenAlex/arXiv 回退均失败）；不把元数据当正文返回。'],
    };
  }
  const truncated = record.text.length > FULLTEXT_MAX_CHARS;
  notes.push(record.source === 'europepmc-jats'
    ? `正文来自 Europe PMC JATS XML（去标签后的纯文本，最多 ${FULLTEXT_MAX_CHARS} 字符）。`
    : `正文来自开放获取回退（${record.source}${record.oaUrl ? `，url=${record.oaUrl}` : ''}）；纯文本，最多 ${FULLTEXT_MAX_CHARS} 字符。`);
  return {
    op: 'fulltext',
    status: STATUS.OK,
    records: [{ ...record, text: record.text.slice(0, FULLTEXT_MAX_CHARS) }],
    filtered: { doi, charsReturned: Math.min(record.text.length, FULLTEXT_MAX_CHARS), truncated, via: record.via ?? 'europepmc' },
    failures,
    partial: false,
    notes,
  };
}

/** Normalize a title for comparison: case/punctuation/diacritics-insensitive. */
function normalizeTitleForCompare(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim();
}

/** Jaccard similarity over normalized title tokens (0..1). */
function titleSimilarity(left, right) {
  const a = normalizeTitleForCompare(left);
  const b = normalizeTitleForCompare(right);
  if (a === '' || b === '') {
    const rawA = String(left ?? '').trim().toLowerCase();
    const rawB = String(right ?? '').trim().toLowerCase();
    return rawA !== '' && rawA === rawB ? 1 : 0;
  }
  if (a === b) return 1;
  const ta = new Set(a.split(' ').filter(Boolean));
  const tb = new Set(b.split(' ').filter(Boolean));
  let inter = 0;
  for (const token of ta) if (tb.has(token)) inter += 1;
  const union = ta.size + tb.size - inter;
  return union === 0 ? 0 : inter / union;
}

function personTokens(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim().split(/\s+/u).filter(Boolean);
}

/** Loose personal-name match: same last name + compatible first name/initial. */
function personMatches(given, actual) {
  const g = personTokens(given);
  const a = personTokens(actual);
  if (g.length === 0 || a.length === 0) return false;
  const gLast = g[g.length - 1];
  const aLast = a[a.length - 1];
  if (gLast !== aLast) return false;
  const gf = g[0];
  const af = a[0];
  return gf === af || gf.startsWith(af) || af.startsWith(gf) || (gf.length === 1 && af[0] === gf);
}

function compareAuthors(givenInput, actualInput) {
  const given = Array.isArray(givenInput) ? givenInput.map(String).filter((x) => x.trim() !== '') : [];
  const actual = Array.isArray(actualInput) ? actualInput.map(String).filter((x) => x.trim() !== '') : [];
  if (given.length === 0) return { status: 'not-given', confidence: 'high' };
  if (actual.length === 0) return { status: 'unknown', confidence: 'low', matched: 0, givenCount: given.length, foundCount: 0 };
  const matched = given.filter((g) => actual.some((a) => personMatches(g, a))).length;
  const firstMatches = personMatches(given[0], actual[0]);
  if (firstMatches && matched === given.length) return { status: 'verified', confidence: 'medium', matched, givenCount: given.length, foundCount: actual.length };
  if (matched > 0) return { status: 'partial', confidence: 'medium', matched, givenCount: given.length, foundCount: actual.length };
  return { status: 'mismatch', confidence: 'medium', matched, givenCount: given.length, foundCount: actual.length };
}

function crossrefActual(found) {
  return {
    title: Array.isArray(found.title) ? found.title[0] : (found.title ?? ''),
    authors: (found.author ?? []).map((a) => [a.given, a.family].filter(Boolean).join(' ')).filter(Boolean),
    year: found.issued?.['date-parts']?.[0]?.[0] ?? null,
    doi: found.DOI ?? null,
  };
}

async function doVerify(ctx, args, workdir, signal) {
  const citation = args.citation ?? {};
  const key = await resolveKey(ctx, 'CROSSREF_API_KEY', workdir);
  const title = typeof citation.title === 'string' ? citation.title.trim() : '';
  const givenDoi = typeof citation.doi === 'string' ? citation.doi.trim() : '';
  const givenAuthors = Array.isArray(citation.authors) ? citation.authors.map(String).filter((x) => x.trim() !== '') : [];
  const givenYear = citation.year !== undefined && citation.year !== null && citation.year !== '' && Number.isFinite(Number(citation.year)) ? Number(citation.year) : undefined;
  const query = [title, givenAuthors.join(' '), givenYear].filter(Boolean).join(' ');
  if (title === '' && givenDoi === '') {
    return { op: 'verify', status: STATUS.ERROR, records: [], filtered: {}, failures: [{ source: 'input', status: STATUS.ERROR, reason: 'citation.title or doi is required' }], partial: true, notes: [] };
  }
  const evidence = [];
  let found = null;
  if (givenDoi !== '') {
    const doiNorm = normalizeDoi(givenDoi) || givenDoi.toLowerCase();
    const res = await fetchTextWithRetry(`https://api.crossref.org/works/${encodeURIComponent(doiNorm)}`, { timeoutMs: 12000, signal });
    if (res.status === STATUS.OK) {
      const data = parseJson(res.text);
      found = data?.message ?? null;
      evidence.push({ source: 'crossref-doi', status: res.status, matched: found !== null, attempts: res.attempts });
    } else {
      evidence.push({ source: 'crossref-doi', status: res.status, reason: res.reason ?? null, attempts: res.attempts });
    }
  }
  if (found === null) {
    const params = new URLSearchParams({ query: query || title || givenDoi, rows: '5' });
    if (key?.value) params.set('api_key', key.value);
    const res = await fetchTextWithRetry(`https://api.crossref.org/works?${params.toString()}`, { timeoutMs: 15000, signal });
    if (res.status === STATUS.OK) {
      const data = parseJson(res.text);
      const items = Array.isArray(data?.message?.items) ? data.message.items : [];
      const candidates = items.map((candidate) => {
        const actual = crossrefActual(candidate);
        return { found: candidate, actual, sim: title === '' ? null : titleSimilarity(title, actual.title) };
      });
      if (title !== '') {
        candidates.sort((a, b) => {
          const simDiff = (b.sim ?? 0) - (a.sim ?? 0);
          if (simDiff !== 0) return simDiff;
          const ay = givenYear !== undefined && Number(a.actual.year) === givenYear ? 1 : 0;
          const by = givenYear !== undefined && Number(b.actual.year) === givenYear ? 1 : 0;
          return by - ay;
        });
        const best = candidates[0] ?? null;
        if (best !== null && (best.sim ?? 0) >= 0.7) found = best.found;
        evidence.push({ source: 'crossref-search', status: res.status, matched: found !== null, candidates: candidates.length, bestTitleSimilarity: best?.sim !== null && best?.sim !== undefined ? Number(best.sim.toFixed(3)) : null, attempts: res.attempts });
      } else {
        found = candidates[0]?.found ?? null;
        evidence.push({ source: 'crossref-search', status: res.status, matched: found !== null, candidates: candidates.length, attempts: res.attempts });
      }
    } else {
      evidence.push({ source: 'crossref-search', status: res.status, reason: res.reason ?? null, attempts: res.attempts });
    }
  }
  if (found === null) {
    return { op: 'verify', status: STATUS.EMPTY, records: [], filtered: {}, failures: [], partial: false, notes: ['Crossref 未找到可靠匹配（标题相似度不足或无结果）；不自动补 DOI。'] };
  }
  const actual = crossrefActual(found);
  const fields = {};
  if (title === '') {
    fields.title = { status: 'not-given', confidence: 'high' };
  } else if (actual.title === '') {
    fields.title = { status: 'unknown', confidence: 'low', given: title };
  } else {
    const sim = titleSimilarity(title, actual.title);
    fields.title = { status: sim === 1 ? 'verified' : 'mismatch', confidence: sim >= 0.6 ? 'medium' : 'high', given: title, found: actual.title, similarity: Number(sim.toFixed(3)) };
  }
  const authorCheck = compareAuthors(givenAuthors, actual.authors);
  fields.authors = { ...authorCheck, ...(givenAuthors.length > 0 ? { given: givenAuthors } : {}), found: actual.authors };
  if (givenYear === undefined) {
    fields.year = { status: 'not-given', confidence: 'high' };
  } else if (actual.year === null || actual.year === undefined) {
    fields.year = { status: 'unknown', confidence: 'low', given: givenYear };
  } else {
    fields.year = { status: Number(actual.year) === givenYear ? 'verified' : 'mismatch', confidence: 'high', given: givenYear, found: actual.year };
  }
  if (givenDoi === '') {
    fields.doi = { status: 'not-given', confidence: 'high' };
  } else if (!actual.doi) {
    fields.doi = { status: 'unknown', confidence: 'low', given: givenDoi };
  } else {
    const g = normalizeDoi(givenDoi) || givenDoi.toLowerCase();
    const a = normalizeDoi(actual.doi) || String(actual.doi).toLowerCase();
    fields.doi = { status: g === a ? 'verified' : 'mismatch', confidence: 'high', given: givenDoi, found: actual.doi };
  }
  const differences = [];
  for (const [field, f] of Object.entries(fields)) {
    if (f.status === 'mismatch' || f.status === 'partial') {
      differences.push({ field, status: f.status, given: f.given, found: f.found, confidence: f.confidence, ...(f.similarity !== undefined ? { similarity: f.similarity } : {}) });
    }
  }
  const compared = Object.entries(fields).filter(([, f]) => f.status !== 'not-given');
  const hasMismatch = compared.some(([, f]) => f.status === 'mismatch');
  const hasUncertain = compared.some(([, f]) => f.status === 'partial' || f.status === 'unknown');
  const allVerified = compared.length > 0 && compared.every(([, f]) => f.status === 'verified');
  const verdict = hasMismatch ? 'mismatch' : allVerified ? 'verified' : 'inconclusive';
  const notes = ['字段级比对永不自动改 DOI；阈值与不确定性原样返回，由人裁决。'];
  if (!hasMismatch && (hasUncertain || !allVerified)) notes.push('存在 partial/unknown 字段：判定 inconclusive，需人工核对。');
  return {
    op: 'verify',
    status: STATUS.OK,
    records: [{ citation, matched: actual, verdict, fields, differences, evidence }],
    filtered: { fieldsCompared: ['title', 'authors', 'year', 'doi'], neverAutoFixDoi: true },
    failures: [],
    partial: false,
    notes,
  };
}
