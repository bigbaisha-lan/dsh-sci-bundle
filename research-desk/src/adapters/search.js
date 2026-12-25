/**
 * Argument Ledger · L1 search adapters (four core sources)
 * ============================================================================
 * Thin adapters that normalise OpenAlex, Crossref, arXiv and Europe PMC into
 * one SearchHit shape. Each adapter returns `{ status, reason?, hits, partial,
 * budgetRemaining?, rateLimit?, endpoint, queryRaw }`. No LLM, no ranking
 * beyond source order; deduplication/filtering lives in search-flow.
 *
 * @module @research-desk/adapters/search
 */

import { STATUS } from '../contracts/index.js';
import { fetchTextWithRetry, parseJson, normalizeDoi } from './http.js';
import { planSourceQuery, summarizeQueryPlan, QUERY_PLAN_VERSION } from './query-plan.js';

/** Core sources in priority order. */
export const CORE_SOURCES = Object.freeze(['openalex', 'crossref', 'arxiv', 'europepmc']);

const ENDPOINTS = Object.freeze({
  openalex: 'https://api.openalex.org/works',
  crossref: 'https://api.crossref.org/works',
  arxiv: 'https://export.arxiv.org/api/query',
  europepmc: 'https://www.ebi.ac.uk/europepmc/webservices/rest/search',
});

function baseEnvelope(source, queryRaw, endpoint, plan = planSourceQuery(source, queryRaw)) {
  return {
    source,
    endpoint,
    queryRaw,
    queryPlanned: plan.query,
    queryPlan: summarizeQueryPlan(plan),
    hits: [],
    partial: false,
    status: STATUS.OK,
  };
}

/** Pass through optional retry overrides (tests / tuning); undefined = helper defaults. */
function retryOptions(options) {
  return {
    retryAttempts: options.retryAttempts,
    retryBaseMs: options.retryBaseMs,
    retryMaxDelayMs: options.retryMaxDelayMs,
  };
}

function makeHit(partial) {
  return {
    source: partial.source,
    sourceId: partial.sourceId ?? '',
    doi: partial.doi ?? undefined,
    arxivId: partial.arxivId ?? undefined,
    pmid: partial.pmid ?? undefined,
    pmcid: partial.pmcid ?? undefined,
    title: partial.title ?? '',
    authors: partial.authors ?? [],
    year: partial.year ?? undefined,
    venue: partial.venue ?? undefined,
    abstract: partial.abstract ?? undefined,
    type: partial.type ?? undefined,
    citedBy: partial.citedBy ?? undefined,
    isOa: partial.isOa ?? undefined,
    oaUrl: partial.oaUrl ?? undefined,
    isRetracted: partial.isRetracted ?? undefined,
    mergedFrom: [],
  };
}

/* ------------------------------ OpenAlex ------------------------------ */

export async function searchOpenAlex(query, options = {}) {
  const limit = Math.min(options.limit ?? 10, 50);
  const plan = planSourceQuery('openalex', query);
  const params = new URLSearchParams({ search: plan.query, per_page: String(limit) });
  if (options.yearFrom) params.set('filter', `from_publication_date:${options.yearFrom}-01-01`);
  if (Number.isInteger(options.page) && options.page > 1) params.set('page', String(options.page));
  if (options.apiKey) params.set('api_key', options.apiKey);
  const endpoint = ENDPOINTS.openalex;
  const env = baseEnvelope('openalex', query, endpoint, plan);
  const res = await fetchTextWithRetry(`${endpoint}?${params.toString()}`, {
    headers: options.apiKey ? {} : {},
    timeoutMs: options.timeoutMs ?? 15000,
    signal: options.signal,
    ...retryOptions(options),
  });
  if (res.status !== STATUS.OK) {
    env.status = res.status;
    if (res.reason) env.reason = res.reason;
    if (res.retryAfterSec !== undefined) env.rateLimit = { retryAfterSec: res.retryAfterSec };
    return env;
  }
  // Budget headers (OpenAlex reports remaining daily budget in headers when present).
  const budget = res.headers?.get?.('x-ratelimit-remaining') ?? res.headers?.get?.('ratelimit-remaining');
  if (budget !== null && budget !== undefined && Number.isFinite(Number(budget))) env.budgetRemaining = Number(budget);

  const data = parseJson(res.text);
  if (data === null || !Array.isArray(data.results)) {
    env.status = STATUS.ERROR;
    env.reason = 'invalid_json';
    return env;
  }
  for (const w of data.results) {
    const doi = normalizeDoi(w.doi);
    const arxivId = Object.values(w.ids ?? {})
      .map((v) => /arxiv\.org\/abs\/([^/?#]+)/iu.exec(String(v))?.[1])
      .find(Boolean);
    env.hits.push(makeHit({
      source: 'openalex',
      sourceId: String(w.id ?? '').replace('https://openalex.org/', ''),
      doi: doi || undefined,
      arxivId,
      title: w.title ?? w.display_name ?? '',
      authors: (w.authorships ?? []).map((a) => a.author?.display_name).filter(Boolean).slice(0, 20),
      year: w.publication_year ?? undefined,
      venue: w.primary_location?.source?.display_name ?? undefined,
      type: w.type ?? undefined,
      citedBy: w.cited_by_count ?? undefined,
      isOa: w.open_access?.is_oa ?? undefined,
      oaUrl: w.open_access?.oa_url ?? undefined,
      isRetracted: w.is_retracted ?? undefined,
    }));
  }
  return env;
}

/* ------------------------------ Crossref ------------------------------ */

export async function searchCrossref(query, options = {}) {
  const limit = Math.min(options.limit ?? 10, 50);
  const plan = planSourceQuery('crossref', query);
  const params = new URLSearchParams({ query: plan.query, rows: String(limit), mailto: 'research-desk@example.invalid' });
  if (options.yearFrom) params.set('filter', `from-pub-date:${options.yearFrom}-01-01`);
  if (Number.isInteger(options.page) && options.page > 1) params.set('offset', String((options.page - 1) * limit));
  const endpoint = ENDPOINTS.crossref;
  const env = baseEnvelope('crossref', query, endpoint, plan);
  const res = await fetchTextWithRetry(`${endpoint}?${params.toString()}`, { timeoutMs: options.timeoutMs ?? 15000, signal: options.signal, ...retryOptions(options) });
  if (res.status !== STATUS.OK) {
    env.status = res.status;
    if (res.reason) env.reason = res.reason;
    if (res.retryAfterSec !== undefined) env.rateLimit = { retryAfterSec: res.retryAfterSec };
    return env;
  }
  const data = parseJson(res.text);
  const items = data?.message?.items;
  if (!Array.isArray(items)) {
    env.status = STATUS.ERROR;
    env.reason = 'invalid_json';
    return env;
  }
  for (const it of items) {
    env.hits.push(makeHit({
      source: 'crossref',
      sourceId: it.DOI ?? '',
      doi: normalizeDoi(it.DOI) || undefined,
      title: Array.isArray(it.title) ? it.title[0] : (it.title ?? ''),
      authors: (it.author ?? []).map((a) => [a.given, a.family].filter(Boolean).join(' ')).filter(Boolean),
      year: it.issued?.['date-parts']?.[0]?.[0] ?? undefined,
      venue: Array.isArray(it['container-title']) ? it['container-title'][0] : (it['container-title'] ?? undefined),
      type: it.type ?? undefined,
      citedBy: it['is-referenced-by-count'] ?? undefined,
    }));
  }
  return env;
}

/* ------------------------------ arXiv ------------------------------ */

export async function searchArxiv(query, options = {}) {
  const limit = Math.min(options.limit ?? 10, 50);
  const start = Number.isInteger(options.page) && options.page > 1 ? (options.page - 1) * limit : 0;
  const plan = planSourceQuery('arxiv', query);
  const params = new URLSearchParams({ search_query: plan.query, start: String(start), max_results: String(limit) });
  const endpoint = ENDPOINTS.arxiv;
  const env = baseEnvelope('arxiv', query, endpoint, plan);
  const res = await fetchTextWithRetry(`${endpoint}?${params.toString()}`, { timeoutMs: options.timeoutMs ?? 15000, signal: options.signal, ...retryOptions(options) });
  if (res.status !== STATUS.OK) {
    env.status = res.status;
    if (res.reason) env.reason = res.reason;
    if (res.retryAfterSec !== undefined) env.rateLimit = { retryAfterSec: res.retryAfterSec };
    return env;
  }
  const entries = res.text.split(/<entry>/u).slice(1);
  for (const raw of entries) {
    const block = raw.split(/<\/entry>/u)[0] ?? '';
    const tag = (name) => {
      const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'u').exec(block);
      return m === null ? '' : m[1].replace(/<[^>]+>/gu, '').replace(/\s+/gu, ' ').trim();
    };
    const idUrl = tag('id');
    const arxivId = /arxiv\.org\/abs\/([^/?#]+)/iu.exec(idUrl)?.[1];
    const authors = [...block.matchAll(/<author>\s*<name>([^<]+)<\/name>/gu)].map((m) => m[1].trim());
    env.hits.push(makeHit({
      source: 'arxiv',
      sourceId: arxivId ?? idUrl,
      arxivId,
      title: tag('title'),
      authors,
      year: Number(tag('published').slice(0, 4)) || undefined,
      venue: 'arXiv',
      abstract: tag('summary') || undefined,
      type: 'preprint',
      oaUrl: idUrl || undefined,
    }));
  }
  return env;
}

/* ------------------------------ Europe PMC ------------------------------ */

export async function searchEuropePmc(query, options = {}) {
  const limit = Math.min(options.limit ?? 10, 50);
  const plan = planSourceQuery('europepmc', query);
  const params = new URLSearchParams({ query: plan.query, format: 'json', pageSize: String(limit), resultType: 'core' });
  if (Number.isInteger(options.page) && options.page > 1) params.set('page', String(options.page));
  const endpoint = ENDPOINTS.europepmc;
  const env = baseEnvelope('europepmc', query, endpoint, plan);
  const res = await fetchTextWithRetry(`${endpoint}?${params.toString()}`, { timeoutMs: options.timeoutMs ?? 15000, signal: options.signal, ...retryOptions(options) });
  if (res.status !== STATUS.OK) {
    env.status = res.status;
    if (res.reason) env.reason = res.reason;
    if (res.retryAfterSec !== undefined) env.rateLimit = { retryAfterSec: res.retryAfterSec };
    return env;
  }
  const data = parseJson(res.text);
  const list = data?.resultList?.result;
  if (!Array.isArray(list)) {
    env.status = STATUS.ERROR;
    env.reason = 'invalid_json';
    return env;
  }
  for (const it of list) {
    env.hits.push(makeHit({
      source: 'europepmc',
      // Europe PMC `source` is the database code (MED/PPR/PMC...), NOT a
      // record id; using it would collapse every hit to the same handle.
      sourceId: it.id ?? it.source ?? '',
      doi: normalizeDoi(it.doi) || undefined,
      pmid: it.pmid ?? undefined,
      pmcid: it.pmcid ?? undefined,
      title: it.title ?? '',
      authors: it.authorString ? it.authorString.split(/,\s*/u).slice(0, 20) : [],
      year: Number(it.pubYear) || undefined,
      venue: it.journalTitle ?? undefined,
      abstract: it.abstractText ?? undefined,
      type: it.pubType ?? undefined,
      citedBy: Number(it.citedByCount) || undefined,
      isOa: it.isOpenAccess === 'Y' || undefined,
      isRetracted: it.isRetracted === 'Y' || undefined,
    }));
  }
  return env;
}

/** Adapter table. */
export const ADAPTERS = Object.freeze({
  openalex: searchOpenAlex,
  crossref: searchCrossref,
  arxiv: searchArxiv,
  europepmc: searchEuropePmc,
});

/** Run one query across the requested sources in parallel. Per-source failure is isolated. */
export async function runSearch(query, options = {}) {
  const sources = (Array.isArray(options.sources) && options.sources.length > 0 ? options.sources : [...CORE_SOURCES])
    .filter((s) => ADAPTERS[s] !== undefined);
  const results = await Promise.all(sources.map(async (source) => {
    const plan = planSourceQuery(source, query);
    try {
      const env = await ADAPTERS[source](query, options);
      if (env.queryPlan === undefined) {
        env.queryPlanned = plan.query;
        env.queryPlan = summarizeQueryPlan(plan);
      }
      return env;
    } catch (error) {
      const env = baseEnvelope(source, query, ENDPOINTS[source], plan);
      env.status = STATUS.ERROR;
      env.reason = String(error?.message ?? error).slice(0, 160);
      return env;
    }
  }));
  return { query, queryPlanVersion: QUERY_PLAN_VERSION, sources: results };
}
