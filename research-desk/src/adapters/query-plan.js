/**
 * Argument Ledger · per-source query planning (pure, zero-dependency)
 * ============================================================================
 * One user intent is not one query string. Each scholarly index has its own
 * syntax: arXiv expects fielded `all:"term" AND all:"term"` expressions, while
 * OpenAlex / Crossref / Europe PMC take natural-language query text.
 *
 * This layer only performs conservative, deterministic rewrites. It never
 * expands or translates terms on its own: any semantic expansion must be an
 * explicit caller decision, and the raw query is always preserved next to the
 * planned query in logs and diagnostics so a search can be reproduced.
 *
 * @module @research-desk/adapters/query-plan
 */

export const QUERY_PLAN_VERSION = 'rd-query-plan-1';
export const PLANNED_SOURCES = Object.freeze(['openalex', 'crossref', 'arxiv', 'europepmc']);

// Explicit arXiv field/boolean syntax (or a caller-supplied quoted phrase) is
// treated as an advanced query and preserved verbatim apart from whitespace.
const ARXIV_ADVANCED_RE = /(?:^|\s)(?:all|ti|au|abs|co|jr|cat|rn|id):|(?:^|\s)(?:AND|OR|ANDNOT)(?=\s|$)|[()"]/u;
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/u;

/**
 * Deterministic text normalisation shared by every source: Unicode compatibility
 * forms (full-width punctuation, ligatures), curly quotes, control characters
 * and repeated whitespace. Accents and letter case are preserved.
 */
export function normalizeQuery(raw) {
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u201a\u201b]/gu, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/gu, '"')
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Split a plain query into terms for arXiv's fielded syntax. */
function arxivTerms(normalized) {
  return normalized
    .split(/\s+/u)
    .map((term) => term.replace(/^["']+|["']+$/gu, '').replace(/[.,;!?]+$/u, ''))
    .filter((term) => term !== '' && /[\p{L}\p{N}]/u.test(term));
}

/**
 * Plan the query string for one source.
 * @param {'openalex'|'crossref'|'arxiv'|'europepmc'|string} source
 * @param {string} rawQuery
 * @returns {{source:string, version:string, raw:string, normalized:string, query:string,
 *   rewrites:Array<{rule:string,before:string,after:string}>, warnings:string[], syntax:string}}
 */
export function planSourceQuery(source, rawQuery) {
  const id = String(source ?? '').toLowerCase();
  const raw = String(rawQuery ?? '');
  const normalized = normalizeQuery(raw);
  const rewrites = [];
  const warnings = [];
  let query = normalized;
  let syntax = 'plain';

  if (raw !== normalized) {
    rewrites.push({ rule: 'normalize-whitespace', before: raw, after: normalized });
  }

  if (id === 'arxiv' && normalized !== '') {
    if (ARXIV_ADVANCED_RE.test(normalized)) {
      syntax = 'arxiv-advanced';
    } else {
      const terms = arxivTerms(normalized);
      if (terms.length > 0) {
        query = terms.map((term) => `all:"${term.replace(/"/gu, '')}"`).join(' AND ');
        syntax = 'arxiv-all-terms';
        if (query !== normalized) {
          rewrites.push({ rule: 'arxiv-all-terms', before: normalized, after: query });
        }
      }
    }
    if (CJK_RE.test(normalized)) {
      warnings.push('arXiv metadata is mostly English; a Chinese-only query may return few results.');
    }
  }

  return {
    source: id,
    version: QUERY_PLAN_VERSION,
    raw,
    normalized,
    query,
    rewrites,
    warnings,
    syntax,
  };
}

/** Compact plan for tool output, logs and cache diagnostics. */
export function summarizeQueryPlan(plan) {
  return {
    source: plan.source,
    version: plan.version,
    raw: plan.raw,
    normalized: plan.normalized,
    planned: plan.query,
    syntax: plan.syntax,
    rewrites: plan.rewrites,
    warnings: plan.warnings,
  };
}
