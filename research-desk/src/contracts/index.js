/**
 * Argument Ledger · L0 contracts
 * ============================================================================
 * The most durable asset of this project: how the world can be described.
 * Pure data and pure functions, zero dependencies; imported by Host and tests.
 *
 * Design rules:
 *   1. A contract is not a field list; it is how the world can be described.
 *      Every distinction that could be lost forever needs a field before the
 *      first write (the clearest case: `authority`).
 *   2. Unknown fields are preserved: a newer record read by an older plugin
 *      must round-trip unchanged.
 *   3. Human-only authority is enforced here, in code, not in a prompt.
 *   4. Schema version 1 stays unchanged (all v2 additions are optional).
 *      Destructive changes must bump SCHEMA_VERSION and add a migration.
 *
 * @module @research-desk/contracts
 */
import { createHash } from 'node:crypto';

/** Current contract version. Bump + migrate only for destructive changes. */
export const SCHEMA_VERSION = 1;

/** One ledger record kind. |
 */
export const RECORD_KINDS = Object.freeze(['source', 'passage', 'claim', 'gap']);

/** Source forms: any material can enter the ledger. */
export const SOURCE_KINDS = Object.freeze(['paper', 'video', 'web', 'note']);

/** Locator kinds: page for papers, timestamp for video, charRange for web. */
export const LOCATOR_KINDS = Object.freeze(['page', 'timestamp', 'charRange']);

/** Argument roles. Classification precedes writing. */
export const SOURCE_ROLES = Object.freeze([
  'foundation', // foundational work
  'support',    // supports this manuscript's position
  'dispute',    // argues against it; handle seriously
  'limitation', // shows what a method cannot do
]);

/** Evidence-to-claim relations. `limits` gives partial support its own slot. */
export const EVIDENCE_RELATIONS = Object.freeze(['supports', 'refutes', 'limits']);

/**
 * Claim state machine:
 *   proposed --human--> verified
 *   proposed --human--> disputed
 *   proposed --human--> unsupported (when the signer rejects it)
 * `unsupported` is an honest intermediate: no evidence bound yet.
 */
export const CLAIM_STATUSES = Object.freeze([
  'proposed',
  'verified',
  'disputed',
  'unsupported',
]);

/** Who signed. Enforced by assertAuthorityConsistent(): only human produces verified. */
export const AUTHORITIES = Object.freeze(['model', 'human']);

/** Gap typology. */
export const GAP_TYPES = Object.freeze([
  'theoretical',    // current theory cannot explain
  'methodological', // current paths cannot do it
  'empirical',      // evidence is missing
  'contextual',     // holds only under changed conditions
]);

/** Gap rulings. Only a human may move a gap off pending. */
export const GAP_RULINGS = Object.freeze(['pending', 'accepted', 'rejected']);

/** Provenance kinds (how a source entered). */
export const PROVENANCE_HOW = Object.freeze(['search', 'zotero', 'upload', 'url', 'manual']);

/* ==========================================================================
 * IDs
 * ========================================================================== */

const ID_PREFIX = Object.freeze({
  source: 'src',
  passage: 'psg',
  claim: 'clm',
  gap: 'gap',
});

/**
 * Record id: `<prefix>_<time-ordered base32>_<random>`.
 * Time-ordered so sorting by id approximates insertion order; random suffix so
 * two exported ledgers merged on another machine do not collide.
 */
export function newId(kind, now = Date.now()) {
  const prefix = ID_PREFIX[kind];
  if (prefix === undefined) throw new ContractError(`unknown record kind: ${kind}`, ERROR_CODES.UNKNOWN_KIND);
  return `${prefix}_${encodeTime(now)}_${randomSuffix()}`;
}

function encodeTime(ms) {
  const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
  let out = '';
  let n = Math.floor(ms);
  for (let i = 0; i < 10; i += 1) {
    out = ALPHABET[n % 32] + out;
    n = Math.floor(n / 32);
  }
  return out;
}

function randomSuffix() {
  const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
  let out = '';
  const cryptoObj = globalThis.crypto;
  if (cryptoObj !== undefined && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    cryptoObj.getRandomValues(bytes);
    for (const b of bytes) out += ALPHABET[b % 32];
    return out;
  }
  for (let i = 0; i < 6; i += 1) out += ALPHABET[Math.floor(Math.random() * 32)];
  return out;
}

/** Shape check for an id of the given kind (does not check existence). */
export function isIdOf(kind, value) {
  const prefix = ID_PREFIX[kind];
  if (prefix === undefined || typeof value !== 'string') return false;
  if (!value.startsWith(`${prefix}_`)) return false;
  const suffix = value.slice(prefix.length + 1);
  // IDs are used as file stems under kb/<dir>; forbid dots, separators,
  // whitespace and other path/path-pattern characters while keeping old
  // timestamp+random IDs valid.
  return suffix.length >= 1 && suffix.length <= 80 && /^[A-Za-z0-9_-]+$/u.test(suffix);
}

function recordId(kind, supplied) {
  if (supplied === undefined || supplied === null) return newId(kind);
  if (!isIdOf(kind, supplied)) {
    throw new ContractError(`invalid ${kind} id: ${String(supplied).slice(0, 80)}`, ERROR_CODES.CONTRACT_VIOLATION);
  }
  return supplied;
}

/* ==========================================================================
 * Errors
 * ========================================================================== */

/** Stable error codes; callers branch on code, never on a translated message. */
export class ContractError extends Error {
  constructor(message, code = 'contract-violation', details = undefined) {
    super(message);
    this.name = 'ContractError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export const ERROR_CODES = Object.freeze({
  CONTRACT_VIOLATION: 'contract-violation',
  MISSING_FIELD: 'missing-field',
  UNKNOWN_KIND: 'unknown-kind',
  BAD_LOCATOR: 'bad-locator',
  AUTHORITY_DENIED: 'authority-denied',
  DANGLING_REF: 'dangling-ref',
  NO_EVIDENCE: 'no-evidence',
  SCHEMA_VERSION_UNSUPPORTED: 'schema-version-unsupported',
  NOT_FOUND: 'not-found',
  READ_ONLY_FIELD: 'read-only-field',
  LEDGER_LOCKED: 'ledger-locked',
});

/* ==========================================================================
 * Constructors
 * ========================================================================== */

/**
 * A Source: what this material is. Its locators live in Passage.
 * `classification` is optional (v2): omitted fields stay null, never a default.
 * `meta.capturedAt` is only written when given (v2): time belongs to provenance.at.
 */
export function makeSource(input) {
  const kind = input?.kind;
  if (!SOURCE_KINDS.includes(kind)) {
    throw new ContractError(
      `source kind must be one of ${SOURCE_KINDS.join('|')}, got ${String(kind)}`,
      ERROR_CODES.UNKNOWN_KIND,
    );
  }
  const title = trim(input.title);
  if (title === '') throw new ContractError('source.title is required', ERROR_CODES.MISSING_FIELD);

  const record = {
    schemaVersion: SCHEMA_VERSION,
    id: recordId('source', input.id),
    kind,
    title,
    identifiers: cleanIdentifiers(kind, input.identifiers),
    meta: cleanMeta(input.meta),
    role: SOURCE_ROLES.includes(input.role) ? input.role : null,
    classification: cleanClassification(input.classification),
    provenance: cleanProvenance(input.provenance),
    tags: Array.isArray(input.tags) ? input.tags.filter((t) => typeof t === 'string') : [],
  };
  return preserveUnknown(input, record);
}

function cleanIdentifiers(kind, ids) {
  const out = {};
  if (ids !== null && typeof ids === 'object') {
    const STRING_FIELDS = ['doi', 'arxiv', 'pmid', 'pmcid', 'isbn', 'url', 'platform', 'nativeId'];
    for (const field of STRING_FIELDS) {
      const value = trim(ids[field]);
      if (value !== '') out[field] = value;
    }
    const duration = ids.durationSec;
    if (Number.isFinite(duration) && duration > 0) out.durationSec = duration;
  }
  // Checked outside the object guard on purpose: a video without any
  // identifiers object must still be refused.
  if (kind === 'video' && out.platform === undefined) {
    throw new ContractError('video source requires identifiers.platform', ERROR_CODES.MISSING_FIELD);
  }
  return out;
}

function cleanMeta(meta) {
  const out = {};
  if (meta === null || typeof meta !== 'object') return out;
  out.authors = Array.isArray(meta.authors)
    ? meta.authors.filter((a) => typeof a === 'string' && a.trim() !== '').map((a) => a.trim())
    : [];
  const year = meta.year;
  out.year = Number.isInteger(year) && year > 1000 && year < 3000 ? year : null;
  for (const field of ['venue', 'publisher', 'language', 'abstract']) {
    const value = trim(meta[field]);
    if (value !== '') out[field] = value;
  }
  // v2: do not auto-write capturedAt; only keep an explicitly supplied value.
  if (typeof meta.capturedAt === 'string' && meta.capturedAt.trim() !== '') out.capturedAt = meta.capturedAt;
  return out;
}

function cleanClassification(c) {
  const out = { byTheme: null, byTheory: null, byConclusion: null, byMethod: null };
  if (c === null || typeof c !== 'object') return out;
  for (const field of Object.keys(out)) {
    const value = trim(c[field]);
    if (value !== '') out[field] = value;
  }
  return out;
}

function cleanProvenance(p) {
  const out = { how: 'manual', at: new Date().toISOString() };
  if (p !== null && typeof p === 'object') {
    if (PROVENANCE_HOW.includes(p.how)) out.how = p.how;
    if (typeof p.queryId === 'string' && p.queryId !== '') out.queryId = p.queryId;
    if (typeof p.at === 'string') out.at = p.at;
    for (const field of ['zoteroItemKey', 'zoteroAnnotationKey']) {
      const value = trim(p[field]);
      if (value !== '') out[field] = value;
    }
  }
  return out;
}

/**
 * A Passage: the smallest traceable evidence unit.
 * The locator must be self-consistent; a declared page without a page number
 * is rejected rather than silently downgraded to "no location".
 */
export function makePassage(input) {
  const sourceId = input?.sourceId;
  if (!isIdOf('source', sourceId)) {
    throw new ContractError(
      `passage.sourceId must be a source id, got ${String(sourceId)}`,
      ERROR_CODES.DANGLING_REF,
    );
  }
  const content = typeof input.content === 'string' ? input.content : '';
  if (content.trim() === '') {
    throw new ContractError('passage.content is required (the quoted text itself)', ERROR_CODES.MISSING_FIELD);
  }

  const locator = cleanLocator(input.locator);
  const record = {
    schemaVersion: SCHEMA_VERSION,
    id: recordId('passage', input.id),
    sourceId,
    locator,
    content,
    contentHash: hashContent(content),
    contentSha256: sha256Content(content),
    captureMethod: ['captured', 'machine-transcript', 'model-supplied'].includes(input?.captureMethod)
      ? input.captureMethod : 'model-supplied',
    frameRefs: Array.isArray(input.frameRefs)
      ? input.frameRefs.filter((f) => typeof f === 'string' && f !== '')
      : [],
    addedAt: typeof input.addedAt === 'string' ? input.addedAt : new Date().toISOString(),
  };
  const bbox = cleanBbox(input.bbox);
  if (bbox !== undefined) record.bbox = bbox;
  return preserveUnknown(input, record);
}

function cleanLocator(locator) {
  if (locator === null || typeof locator !== 'object') {
    throw new ContractError('passage.locator is required', ERROR_CODES.MISSING_FIELD);
  }
  const kind = locator.kind;
  if (!LOCATOR_KINDS.includes(kind)) {
    throw new ContractError(
      `locator.kind must be one of ${LOCATOR_KINDS.join('|')}, got ${String(kind)}`,
      ERROR_CODES.BAD_LOCATOR,
    );
  }
  if (kind === 'page') {
    const page = locator.page;
    if (!Number.isInteger(page) || page < 1) {
      throw new ContractError('page locator requires a positive integer page', ERROR_CODES.BAD_LOCATOR);
    }
    const out = { kind: 'page', page };
    if (Number.isInteger(locator.endPage) && locator.endPage >= page) out.endPage = locator.endPage;
    return out;
  }
  if (kind === 'timestamp') {
    const tStart = locator.tStart;
    if (!Number.isFinite(tStart) || tStart < 0) {
      throw new ContractError('timestamp locator requires a non-negative tStart (seconds)', ERROR_CODES.BAD_LOCATOR);
    }
    const out = { kind: 'timestamp', tStart };
    if (Number.isFinite(locator.tEnd) && locator.tEnd >= tStart) out.tEnd = locator.tEnd;
    return out;
  }
  const start = locator.start;
  const end = locator.end;
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) {
    throw new ContractError('charRange locator requires integers with end > start', ERROR_CODES.BAD_LOCATOR);
  }
  return { kind: 'charRange', start, end };
}

function cleanBbox(bbox) {
  if (bbox === null || typeof bbox !== 'object') return undefined;
  const out = {};
  for (const field of ['x0', 'y0', 'x1', 'y1']) {
    const value = bbox[field];
    if (!Number.isFinite(value)) return undefined;
    out[field] = value;
  }
  if (out.x1 < out.x0 || out.y1 < out.y0) return undefined;
  return out;
}

/**
 * A Claim: one falsifiable sentence + evidence + who signed.
 * `authority` defaults to `model`; verified is rejected unless a human signed.
 */
export function makeClaim(input) {
  const text = trim(input?.text);
  if (text === '') throw new ContractError('claim.text is required', ERROR_CODES.MISSING_FIELD);

  const evidence = Array.isArray(input.evidence)
    ? input.evidence.map((e) => cleanEvidenceRef(e)).filter((e) => e !== null)
    : [];

  const status = CLAIM_STATUSES.includes(input.status) ? input.status : 'proposed';
  const authority = AUTHORITIES.includes(input.authority) ? input.authority : 'model';

  const record = {
    schemaVersion: SCHEMA_VERSION,
    id: recordId('claim', input.id),
    text,
    evidence,
    status,
    authority,
    signedBy: authority === 'human' ? trim(input.signedBy) || null : null,
    signedAt: authority === 'human' ? input.signedAt ?? new Date().toISOString() : null,
    sectionHint: trim(input.sectionHint) || null,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
  };
  if (authority === 'human' && typeof input.signedNote === 'string' && input.signedNote.trim() !== '') {
    record.signedNote = input.signedNote.trim();
  }
  const frozen = preserveUnknown(input, record);
  assertAuthorityConsistent(frozen);
  return frozen;
}

function cleanEvidenceRef(ref) {
  if (ref === null || typeof ref !== 'object') return null;
  if (!isIdOf('passage', ref.passageId)) return null;
  const relation = EVIDENCE_RELATIONS.includes(ref.relation) ? ref.relation : 'supports';
  return { passageId: ref.passageId, relation };
}

/** The constitutional rule: only a human may mark a claim verified. */
export function assertAuthorityConsistent(claim) {
  if (claim.status === 'verified' && claim.authority !== 'human') {
    throw new ContractError(
      'a claim may only be marked verified by a human authority; models may propose and dispute, never confirm',
      ERROR_CODES.AUTHORITY_DENIED,
    );
  }
  if (claim.status === 'verified' && claim.evidence.length === 0) {
    throw new ContractError(
      'a verified claim must carry at least one evidence passage',
      ERROR_CODES.NO_EVIDENCE,
    );
  }
}

/**
 * A Gap: three-leg argument (consensus / insufficiency / value) + ruling.
 * `createdBy` records who created the gap text; only a human can rule.
 * `ruling` stays `pending` until a human decision.
 */
export function makeGap(input) {
  const type = input?.type;
  if (!GAP_TYPES.includes(type)) {
    throw new ContractError(
      `gap.type must be one of ${GAP_TYPES.join('|')}, got ${String(type)}`,
      ERROR_CODES.UNKNOWN_KIND,
    );
  }
  const consensus = trim(input.consensus);
  const insufficiency = trim(input.insufficiency);
  const value = trim(input.value);
  const missing = [
    ['consensus', consensus],
    ['insufficiency', insufficiency],
    ['value', value],
  ].filter(([, v]) => v === '').map(([k]) => k);
  if (missing.length > 0) {
    throw new ContractError(
      `a gap needs all three legs (consensus / insufficiency / value); missing: ${missing.join(', ')}`,
      ERROR_CODES.MISSING_FIELD,
    );
  }

  const ruling = GAP_RULINGS.includes(input.ruling) ? input.ruling : 'pending';
  const createdBy = AUTHORITIES.includes(input.createdBy)
    ? input.createdBy
    : (AUTHORITIES.includes(input.authority) ? input.authority : 'model');
  const authority = AUTHORITIES.includes(input.authority) ? input.authority : createdBy;
  const record = {
    schemaVersion: SCHEMA_VERSION,
    id: recordId('gap', input.id),
    type,
    consensus,
    insufficiency,
    value,
    authority,
    createdBy,
    ruling,
    ruledBy: ruling === 'pending' ? null : trim(input.ruledBy) || null,
    ruledAt: ruling === 'pending' ? null : input.ruledAt ?? new Date().toISOString(),
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
  };
  if (record.ruledBy === null) delete record.ruledBy;
  if (record.ruledAt === null) delete record.ruledAt;
  const frozen = preserveUnknown(input, record);
  if (frozen.authority !== 'human' && frozen.ruling !== 'pending') {
    throw new ContractError(
      'only a human may rule on whether a gap holds',
      ERROR_CODES.AUTHORITY_DENIED,
    );
  }
  return frozen;
}

/**
 * Keep unknown fields untouched. Only keys this schema owns are rebuilt.
 */
function preserveUnknown(input, record) {
  if (input === null || typeof input !== 'object') return Object.freeze(record);
  const owned = new Set(Object.keys(record));
  for (const key of Object.keys(input)) {
    if (owned.has(key)) continue;
    if (key === 'schemaVersion') continue;
    record[key] = input[key];
  }
  return Object.freeze(record);
}

/* ==========================================================================
 * Validation and shared health
 * ========================================================================== */

/** Validate cross-record invariants of a whole ledger. */
export function validateLedger(ledger) {
  const sources = new Map((ledger.sources ?? []).map((s) => [s.id, s]));
  const passages = new Map((ledger.passages ?? []).map((p) => [p.id, p]));
  const problems = [];

  for (const source of ledger.sources ?? []) {
    if (source.kind === 'video' && source.identifiers?.platform === undefined) {
      problems.push({
        code: ERROR_CODES.MISSING_FIELD,
        id: source.id,
        message: 'video source has no identifiers.platform',
      });
    }
  }

  for (const passage of passages.values()) {
    if (!sources.has(passage.sourceId)) {
      problems.push({
        code: ERROR_CODES.DANGLING_REF,
        id: passage.id,
        message: `passage points at a source that does not exist: ${passage.sourceId}`,
      });
    }
    if (typeof passage.content === 'string') {
      const actualSha = sha256Content(passage.content);
      const actualFnv = hashContent(passage.content);
      if (passage.contentSha256 !== undefined && passage.contentSha256 !== actualSha) {
        problems.push({
          code: 'evidence-integrity-failed',
          id: passage.id,
          message: 'passage content does not match its recorded SHA-256 digest',
        });
      } else if (passage.contentSha256 === undefined && passage.contentHash !== undefined && passage.contentHash !== actualFnv) {
        problems.push({
          code: 'evidence-integrity-failed',
          id: passage.id,
          message: 'legacy passage content does not match its recorded contentHash',
        });
      }
    }
  }

  for (const claim of ledger.claims ?? []) {
    for (const edge of claim.evidence ?? []) {
      if (!passages.has(edge.passageId)) {
        problems.push({
          code: ERROR_CODES.DANGLING_REF,
          id: claim.id,
          message: `claim cites a passage that does not exist: ${edge.passageId}`,
        });
      }
    }
    if (claim.status === 'verified' && claim.authority !== 'human') {
      problems.push({
        code: ERROR_CODES.AUTHORITY_DENIED,
        id: claim.id,
        message: 'a verified claim is not signed by a human',
      });
    }
    if (claim.status === 'verified' && (claim.evidence ?? []).length === 0) {
      problems.push({
        code: ERROR_CODES.NO_EVIDENCE,
        id: claim.id,
        message: 'a verified claim carries no evidence passage',
      });
    }
    if (claim.authority === 'human' && typeof claim.signedEvidenceDigest === 'string' && claim.signedEvidenceDigest !== '') {
      const currentDigest = evidenceDigest(claim.evidence, passages);
      if (currentDigest !== claim.signedEvidenceDigest) {
        problems.push({
          code: 'signed-evidence-changed',
          id: claim.id,
          message: 'signed claim evidence has changed since the human signature',
        });
      }
    }
  }

  for (const gap of ledger.gaps ?? []) {
    if (gap.ruling !== 'pending' && gap.authority !== 'human') {
      problems.push({
        code: ERROR_CODES.AUTHORITY_DENIED,
        id: gap.id,
        message: 'a gap ruling is not signed by a human',
      });
    }
  }

  return { ok: problems.length === 0, problems };
}

/**
 * Ledger health: counts + the next action to take, never a score.
 *   orphans   -> passages not used by any claim (read but not written)
 *   unsourced -> claims without evidence
 *   unsigned  -> proposed claims waiting for a human
 *   unresolved-> pending gaps waiting for a human ruling
 */
export function ledgerHealth(ledger) {
  const usedPassages = new Set();
  for (const claim of ledger.claims ?? []) {
    for (const edge of claim.evidence ?? []) usedPassages.add(edge.passageId);
  }
  const passages = ledger.passages ?? [];
  const claims = ledger.claims ?? [];
  const gaps = ledger.gaps ?? [];

  const orphans = passages.filter((p) => !usedPassages.has(p.id)).length;
  const unsourced = claims.filter((c) => (c.evidence ?? []).length === 0).length;
  const unsigned = claims.filter((c) => c.status === 'proposed').length;
  const unresolved = gaps.filter((g) => g.ruling === 'pending').length;

  return {
    counts: {
      sources: (ledger.sources ?? []).length,
      passages: passages.length,
      claims: claims.length,
      gaps: gaps.length,
    },
    attention: { orphans, unsourced, unsigned, unresolved },
    nextAction: pickNextAction({ orphans, unsourced, unsigned, unresolved, claims: claims.length }),
  };
}

function pickNextAction(a) {
  if (a.claims === 0) return { action: 'add-claims', reason: '台账里还没有任何主张，先写下第一条判断' };
  if (a.unsourced > 0) {
    return { action: 'bind-evidence', reason: `${a.unsourced} 条主张没有证据绑定，这是最该先处理的` };
  }
  if (a.unresolved > 0) {
    return { action: 'rule-on-gaps', reason: `${a.unresolved} 个缺口等着你裁定是否成立` };
  }
  if (a.unsigned > 0) {
    return { action: 'sign-claims', reason: `${a.unsigned} 条主张等待你确认或否决` };
  }
  if (a.orphans > 0) {
    return { action: 'write-from-passages', reason: `${a.orphans} 段已读材料还没有被任何主张使用` };
  }
  return { action: 'draft', reason: '证据链已闭合，可以开始成稿' };
}

/* ==========================================================================
 * Utilities
 * ========================================================================== */

function trim(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Content hash: FNV-1a over UTF-16 code units, plus length.
 * Used for idempotent passage insertion, integrity, and change detection.
 */
export function hashContent(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `fnv1a:${h.toString(16).padStart(8, '0')}:${text.length}`;
}

/** Cryptographic content digest (SHA-256 over UTF-8) for passage/signature checks. */
export function sha256Content(text) {
  return `sha256:${createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex')}`;
}

/** Digest of the evidence set a human signed (current passage text + edge relation). */
export function evidenceDigest(evidence, passageById) {
  const parts = (Array.isArray(evidence) ? evidence : []).map((edge) => {
    const p = passageById.get(edge.passageId);
    return [edge.passageId, edge.relation ?? 'supports', p ? sha256Content(p.content ?? '') : 'missing'];
  }).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return `sha256:${createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex')}`;
}

/** Migration entry point. v1 is the only supported version. */
export function migrate(record) {
  const version = record?.schemaVersion;
  if (version === SCHEMA_VERSION) return record;
  if (!Number.isInteger(version)) {
    throw new ContractError('record has no schemaVersion', ERROR_CODES.SCHEMA_VERSION_UNSUPPORTED);
  }
  if (version > SCHEMA_VERSION) {
    throw new ContractError(
      `record was written by a newer plugin (schema ${version} > ${SCHEMA_VERSION}); upgrade the plugin instead of downgrading the data`,
      ERROR_CODES.SCHEMA_VERSION_UNSUPPORTED,
    );
  }
  return record;
}

/* ==========================================================================
 * Events (append-only audit trail)
 * ========================================================================== */

/** Allowed append-only event names. Imports are recorded as `add` with via=import. */
export const EVENT_NAMES = Object.freeze(['add', 'bind', 'sign', 'rule']);

/** Build one audit event. `at` and `id` default to now / record id. */
export function makeEvent(input) {
  if (!EVENT_NAMES.includes(input?.event)) {
    throw new ContractError(`event must be one of ${EVENT_NAMES.join('|')}`, ERROR_CODES.UNKNOWN_KIND);
  }
  if (!AUTHORITIES.includes(input.by)) {
    throw new ContractError('event.by must be model or human', ERROR_CODES.CONTRACT_VIOLATION);
  }
  const out = {
    at: typeof input.at === 'string' ? input.at : new Date().toISOString(),
    event: input.event,
    entity: RECORD_KINDS.includes(input.entity) ? input.entity : null,
    id: typeof input.id === 'string' ? input.id : null,
    by: input.by,
    via: typeof input.via === 'string' && input.via !== '' ? input.via : (input.by === 'human' ? 'command' : 'tool'),
    detail: input.detail === undefined ? null : input.detail,
  };
  return Object.freeze(out);
}

/**
 * Unified status vocabulary across retrieval / fetch / media layers.
 * Sub-reasons live in `reason` / `missing[]`, never in a second enum.
 */
export const STATUS = Object.freeze({
  OK: 'ok',
  EMPTY: 'empty',
  PARTIAL: 'partial',
  RATE_LIMITED: 'rate_limited',
  AUTH_REQUIRED: 'auth_required',
  LOGIN_REQUIRED: 'login_required',
  BLOCKED: 'blocked',
  TIMEOUT: 'timeout',
  ERROR: 'error',
  UNSUPPORTED: 'unsupported',
  NO_TRANSCRIPT: 'no_transcript',
});

export const STATUS_VALUES = Object.freeze(Object.values(STATUS));

/** Build a capability report entry with the unified status vocabulary. */
export function capabilityReport(status, extra = {}) {
  const value = STATUS_VALUES.includes(status) ? status : STATUS.ERROR;
  return { status: value, ...extra };
}
