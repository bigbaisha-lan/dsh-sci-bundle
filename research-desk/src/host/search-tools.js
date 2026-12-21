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
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { STATUS } from '../contracts/index.js';
import { fetchText, fetchTextWithRetry, parseJson, normalizeDoi, shortHash } from '../adapters/http.js';
import { runSearch, CORE_SOURCES, ADAPTERS } from '../adapters/search.js';
import {
  dedupeHits,
  filterHits,
  appendSearchLog,
  readSearchLog,
  FILTER_RULE_VERSION,
} from '../flows/search-flow.js';
import {
  reviewInit,
  reviewScreen,
  computePrisma,
  readPrisma,
  prismaSvg,
  SCREEN_REASONS,
} from '../flows/review-flow.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';

const HOST_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_ROOT = path.resolve(HOST_DIR, '..', '..');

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
      const resolved = await credentials.resolve({ key: name });
      const value = resolved?.value ?? resolved?.secret ?? resolved;
      if (typeof value === 'string' && value !== '') return { value, source: 'host-credentials' };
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
function hitToSourceInput(hit) {
  const kind = hit.type === 'video' ? 'video' : 'paper';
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
      ...(hit.authors.length > 0 ? { authors: hit.authors } : {}),
      ...(hit.year ? { year: hit.year } : {}),
      ...(hit.venue ? { venue: hit.venue } : {}),
      ...(hit.abstract ? { abstract: hit.abstract } : {}),
    },
    provenance: { how: 'search' },
  };
}

/* ==========================================================================
 * Registration
 * ========================================================================== */

export function registerSearchTools(ctx, { withLedger, cfg }) {
  /* ------------------------------------------------------------ rd_search */

  registerTool(ctx, {
    name: 'rd_search',
    description:
      'Literature: search (OpenAlex/Crossref/arXiv/Europe PMC; dedupe, filter, log), import, journal, journal_derive, fulltext, verify.',
    parameters: jsonSchema({
      op: {
        type: 'string',
        enum: ['search', 'import', 'journal', 'journal_derive', 'fulltext', 'verify'],
        description: 'default search.',
      },
      query: { type: 'string', description: 'Query; DOI/URL per op.' },
      sources: {
        type: 'array',
        items: { type: 'string', enum: [...CORE_SOURCES] },
        description: 'Default all four.',
      },
      limit: { type: 'number', description: 'Per source, 1-50; default 10.' },
      yearFrom: { type: 'number', description: 'Min year.' },
      topic: { type: 'string', description: 'Topic terms; mismatches filtered.' },
      applyFilter: { type: 'boolean', description: 'Visible filter, default true.' },
      reviewSlug: { type: 'string', description: 'Log slug; omit = .desk/search_log.json.' },
      identifiers: { type: 'array', items: { type: 'string' }, description: 'op=import: hitIds.' },
      citation: {
        type: 'object',
        description: 'op=verify: citation.',
        properties: {
          title: { type: 'string' },
          authors: { type: 'array', items: { type: 'string' } },
          year: { type: 'number' },
          doi: { type: 'string' },
        },
      },
      issn: { type: 'string', description: 'op=journal: ISSN.' },
      doi: { type: 'string', description: 'op=fulltext: DOI.' },
      url: { type: 'string', description: 'op=fulltext: URL.' },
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
        notes: { type: 'array' },
      }),
      render: renderText((v) => {
        const out = [`rd_search(${v.op}) 状态：${v.status}`];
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
        if (v.log) out.push(`检索日志：${v.log}`);
        if (v.notes && v.notes.length > 0) out.push(...v.notes);
        return out.join('\n');
      }),
    },
    execute: async (args, exec) => {
      const op = args.op ?? 'search';
      const workdir = workdirFor(ctx, exec?.agent);
      try {
        if (op === 'search') return await doSearch(ctx, args, exec, workdir);
        if (op === 'import') return await doImport(ctx, args, exec, workdir);
        if (op === 'journal') return await doJournal(ctx, args, workdir);
        if (op === 'journal_derive') return await doJournalDerive(ctx, args, workdir);
        if (op === 'fulltext') return await doFulltext(ctx, args, exec, workdir);
        if (op === 'verify') return await doVerify(ctx, args, workdir);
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
    description:
      'Snowball forward (citing) or backward (references) from DOI/OpenAlex/arXiv id; logs .desk/.',
    parameters: jsonSchema({
      seed: { type: 'string', description: 'DOI, OpenAlex id (W...), or arXiv id.' },
      direction: { type: 'string', enum: ['forward', 'backward'], description: 'forward=citing; backward=references.' },
      limit: { type: 'number', description: '1-50; default 20.' },
      reviewSlug: { type: 'string', description: 'Review slug.' },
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
      const key = await resolveKey(ctx, 'OPENALEX_API_KEY', workdir);
      const seed = String(args.seed ?? '').trim();
      let openAlexId = seed;
      if (/^10\./u.test(seed) || /^arxiv:/iu.test(seed) || /^\d{4}\.\d{4,5}/u.test(seed)) {
        const resolved = /^\d{4}\.\d{4,5}/u.test(seed) ? `https://doi.org/10.48550/arxiv.${seed}` : (normalizeDoi(seed) || seed);
        const r = await fetchText(`https://api.openalex.org/works/https://doi.org/${encodeURIComponent(resolved.replace(/^https?:\/\/doi\.org\//iu, ''))}${key ? `?api_key=${key.value}` : ''}`, { timeoutMs: 12000 });
        const data = parseJson(r.text);
        openAlexId = data?.id ? String(data.id).replace('https://openalex.org/', '') : '';
      }
      if (openAlexId === '') {
        return { status: STATUS.EMPTY, seed, direction: args.direction, records: [], failures: [{ source: 'openalex', status: STATUS.EMPTY, reason: 'seed-not-found' }] };
      }
      const params = new URLSearchParams({ per_page: String(limit) });
      if (key) params.set('api_key', key.value);
      if (args.direction === 'forward') params.set('filter', `cites:${openAlexId}`);
      const url = args.direction === 'forward'
        ? `https://api.openalex.org/works?${params.toString()}`
        : `https://api.openalex.org/works/${openAlexId}?${key ? `api_key=${key.value}` : ''}`;
      let records = [];
      let envStatus = STATUS.OK;
      const failures = [];
      if (args.direction === 'backward') {
        const r = await fetchText(url, { timeoutMs: 12000 });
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
            const br = await fetchText(`https://api.openalex.org/works?${batchParams.toString()}`, { timeoutMs: 15000 });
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
        const r = await fetchText(url, { timeoutMs: 15000 });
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
      let log;
      if (args.reviewSlug) {
        const written = await appendSearchLog(workdir, args.reviewSlug, [{
          id: `snowball-${shortHash(seed + args.direction)}-${Date.now()}`,
          ts: new Date().toISOString(),
          source: 'openalex-snowball',
          endpoint: args.direction === 'forward' ? 'works?filter=cites:' : 'works/{id}.referenced_works',
          query_raw: `${args.direction} ${seed}`,
          strategy_hash: shortHash(`${seed}|${args.direction}|${limit}`),
          filters: null,
          page: 1,
          cursor: null,
          status: envStatus,
          reason: failures[0]?.reason ?? null,
          partial: envStatus !== STATUS.OK,
          cost: null,
          budget_remaining: null,
          result_count: records.length,
        }]);
        log = written.file;
      }
      return {
        status: envStatus,
        seed,
        direction: args.direction,
        records,
        failures,
        ...(log ? { log } : {}),
      };
    },
  });

  /* ----------------------------------------------------------- rd_review */

  registerTool(ctx, {
    name: 'rd_review',
    description:
      'PRISMA review under .desk/reviews/<slug>: init, log, screen, extract, status, figure (SVG).',
    parameters: jsonSchema({
      op: {
        type: 'string',
        enum: ['init', 'log', 'screen', 'extract', 'status', 'figure'],
        description: 'Op.'
      },
      slug: { type: 'string', description: 'Slug [a-z0-9-].' },
      title: { type: 'string', description: 'op=init: title.' },
      question: { type: 'string', description: 'op=init: question.' },
      recordId: { type: 'string', description: 'Record id.' },
      source: { type: 'string' },
      doi: { type: 'string' },
      recordTitle: { type: 'string' },
      decision: { type: 'string', enum: ['include', 'exclude'] },
      reason: { type: 'string', enum: [...SCREEN_REASONS], description: 'Needed if exclude.' },
      stage: { type: 'string', enum: ['title-abstract', 'fulltext'] },
      note: { type: 'string' },
      finding: { type: 'string', description: 'op=extract: finding.' },
      logEntry: { type: 'object', description: 'op=log: log line.' },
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
          }]);
          return { op, status: STATUS.OK, result: written };
        }
        if (op === 'extract') {
          if (!['string', 'undefined'].includes(typeof args.recordId) || !args.recordId) {
            return { op, status: STATUS.ERROR, result: { error: 'recordId is required for extract' } };
          }
          const row = {
            at: new Date().toISOString(),
            recordId: String(args.recordId),
            finding: typeof args.finding === 'string' ? args.finding : '',
            note: typeof args.note === 'string' ? args.note : undefined,
          };
          const dir = path.join(workdir, '.desk', 'reviews', String(args.slug ?? ''));
          await fs.mkdir(dir, { recursive: true });
          await fs.appendFile(path.join(dir, 'extractions.jsonl'), `${JSON.stringify(row)}\n`, 'utf8');
          return { op, status: STATUS.OK, result: row };
        }
        if (op === 'status') {
          const snapshot = await computePrisma(workdir, String(args.slug ?? ''));
          return { op, status: STATUS.OK, result: snapshot };
        }
        if (op === 'figure') {
          const snapshot = (await readPrisma(workdir, String(args.slug ?? ''))) ?? (await computePrisma(workdir, String(args.slug ?? '')));
          return { op, status: STATUS.OK, result: { counts: snapshot.counts, note: snapshot.note }, svg: prismaSvg(snapshot) };
        }
        return { op, status: STATUS.ERROR, result: { error: `unknown op ${op}` } };
      } catch (error) {
        return { op, status: STATUS.ERROR, result: { error: String(error?.message ?? error).slice(0, 300) } };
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
  const sources = Array.isArray(args.sources) && args.sources.length > 0 ? args.sources : [...CORE_SOURCES];
  const { sources: envelopes } = await runSearch(query, {
    sources,
    limit,
    yearFrom: args.yearFrom,
    apiKey: key?.value,
    timeoutMs: 15000,
  });

  const failures = envelopes
    .filter((e) => e.status !== STATUS.OK)
    .map((e) => ({ source: e.source, status: e.status, reason: e.reason ?? null }));
  const partial = failures.length > 0;

  const deduped = dedupeHits(envelopes);
  const filtered = filterHits(deduped.hits, {
    enabled: args.applyFilter !== false,
    topic: typeof args.topic === 'string' && args.topic.trim() !== '' ? args.topic.trim() : undefined,
  });

  // Attach log entries. Partial envelopes still log with partial=true.
  const logEntries = envelopes.map((env, i) => ({
    id: `search-${shortHash(query)}-${i}`,
    ts: new Date().toISOString(),
    source: env.source,
    endpoint: env.endpoint,
    query_raw: query,
    strategy_hash: shortHash(JSON.stringify({ query, sources, yearFrom: args.yearFrom ?? null })),
    filters: { enabled: args.applyFilter !== false, ruleVersion: FILTER_RULE_VERSION, topic: args.topic ?? null },
    page: 1,
    cursor: null,
    status: env.status,
    reason: env.reason ?? null,
    partial: env.partial === true || env.status !== STATUS.OK,
    cost: null,
    budget_remaining: env.budgetRemaining ?? null,
    result_count: env.hits.length,
  }));
  const written = await appendSearchLog(workdir, args.reviewSlug, logEntries);

  const budget = envelopes.map((e) => e.budgetRemaining).find((x) => typeof x === 'number');
  const records = filtered.kept.map((hit) => ({
    ...hit,
    // stable per-result import handle: source:sourceId
    hitId: `${hit.source}:${hit.sourceId || hit.doi || hit.title.slice(0, 40)}`,
  }));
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
    ...(budget !== undefined ? { budgetRemaining: budget } : {}),
    log: written.file,
    notes,
  };
}

async function doImport(ctx, args, exec, workdir) {
  // op=import returns rd_source_add inputs for the chosen records from the
  // last search when identifiers are provided. It does NOT write the ledger.
  const list = Array.isArray(args.identifiers) ? args.identifiers : [];
  if (list.length === 0) {
    return { op: 'import', status: STATUS.EMPTY, records: [], filtered: {}, failures: [], partial: false, notes: ['identifiers 为空：先把 rd_search 结果的 hitId 传进来。'] };
  }
  const opened = await withLedger(exec?.agent, async (ledger) => {
    const out = [];
    for (const id of list) {
      const [source, ...rest] = String(id).split(':');
      const sourceId = rest.join(':');
      const inputs = {
        kind: 'paper',
        title: sourceId || id,
        identifiers: { ...(sourceId.startsWith('10.') ? { doi: sourceId } : {}), ...(/^\d{4}\.\d{4,5}/u.test(sourceId) ? { arxiv: sourceId } : {}) },
        provenance: { how: 'search' },
      };
      out.push({ hitId: id, source, sourceInput: hitToSourceInput({ source, sourceId, title: sourceId, authors: [], type: 'article' }) });
    }
    return out;
  });
  return {
    op: 'import',
    status: opened.result.length > 0 ? STATUS.OK : STATUS.EMPTY,
    records: opened.result,
    filtered: {},
    failures: [],
    partial: false,
    notes: ['op=import 只返回可传给 rd_source_add 的输入（未写台账）；确认后由你调用 rd_source_add。'],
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

async function doFulltext(ctx, args, exec, workdir) {
  const doi = normalizeDoi(args.doi);
  const url = typeof args.url === 'string' && args.url !== '' ? args.url : '';
  if (doi === '' && url === '') return { op: 'fulltext', status: STATUS.ERROR, records: [], filtered: {}, failures: [{ source: 'input', status: STATUS.ERROR, reason: 'doi or url is required' }], partial: true, notes: [] };
  const target = doi !== ''
    ? `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:${encodeURIComponent(doi)}&format=json&resultType=core`
    : '';
  if (target !== '') {
    const r = await fetchText(target, { timeoutMs: 15000 });
    if (r.status === STATUS.OK) {
      const data = parseJson(r.text);
      const it = data?.resultList?.result?.[0];
      if (it?.pmcid) {
        const xmlUrl = `https://www.ebi.ac.uk/europepmc/webservices/rest/${it.pmcid}/fullTextXML`;
        const xr = await fetchText(xmlUrl, { timeoutMs: 20000 });
        if (xr.status === STATUS.OK && xr.text.trim() !== '') {
          const text = xr.text.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim();
          return {
            op: 'fulltext',
            status: STATUS.OK,
            records: [{ doi, pmcid: it.pmcid, source: 'europepmc-jats', chars: text.length, text: text.slice(0, 30000) }],
            filtered: {},
            failures: [],
            partial: false,
            notes: ['正文来自 Europe PMC JATS XML（去标签后的纯文本，最多 30000 字符）。'],
          };
        }
        return { op: 'fulltext', status: xr.status, records: [], filtered: {}, failures: [{ source: 'europepmc-fulltext', status: xr.status, reason: xr.reason ?? null }], partial: true, notes: [] };
      }
      return { op: 'fulltext', status: STATUS.EMPTY, records: [], filtered: {}, failures: [], partial: false, notes: ['该 DOI 在 Europe PMC 没有 PMC 全文记录；可用宿主 paper_read 或按 URL 取回。'] };
    }
    return { op: 'fulltext', status: r.status, records: [], filtered: {}, failures: [{ source: 'europepmc', status: r.status, reason: r.reason ?? null }], partial: true, notes: [] };
  }
  // direct URL: return metadata only; fetching page content is rd_retrieve/web_fetch's job.
  return { op: 'fulltext', status: STATUS.OK, records: [{ url, source: 'direct-url' }], filtered: {}, failures: [], partial: false, notes: ['按 URL 取回请用 rd_retrieve(mode=url) 或宿主 web_fetch。'] };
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

async function doVerify(ctx, args, workdir) {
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
    const res = await fetchTextWithRetry(`https://api.crossref.org/works/${encodeURIComponent(doiNorm)}`, { timeoutMs: 12000 });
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
    const res = await fetchTextWithRetry(`https://api.crossref.org/works?${params.toString()}`, { timeoutMs: 15000 });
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
