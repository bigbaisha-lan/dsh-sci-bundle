/**
 * Argument Ledger · L1 core · ledger store
 * ============================================================================
 * The ONLY module allowed to write kb/. Every tool and command goes through it.
 *
 * Storage: one JSON file per record under kb/{sources,passages,claims,gaps}/,
 * plus kb/ledger.json (meta), kb/events.jsonl (append-only audit), and
 * kb/.index/ (disposable). Atomic write: temp -> fsync -> rename.
 *
 * Writers take a short-lived exclusive kb/.write.lock (waits up to 3 s; a
 * lock older than 30 s is treated as stale and reclaimed). Readers are
 * lock-free. This serializes writers sharing one kb directory; it is not a
 * database transaction across multiple records.
 *
 * @module @research-desk/core/ledger
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  ContractError,
  ERROR_CODES,
  RECORD_KINDS,
  SCHEMA_VERSION,
  hashContent,
  isIdOf,
  evidenceDigest,
  sha256Content,
  ledgerHealth,
  makeClaim,
  makeEvent,
  makeGap,
  makePassage,
  makeSource,
  migrate,
  validateLedger,
} from '../contracts/index.js';

export const KB_DIRNAME = 'kb';
const DIRS = Object.freeze({ source: 'sources', passage: 'passages', claim: 'claims', gap: 'gaps' });
const META_FILE = 'ledger.json';
const EVENTS_FILE = 'events.jsonl';
const LOCK_FILE = '.write.lock';
const LOCK_WAIT_MS = 3000;
const LOCK_STALE_MS = 30000;
const LOCK_RETRY_MS = 25;

/** Serialize mutations with a short-lived exclusive lock file in kb/. */
async function withWriteLock(kbRoot, fn) {
  const lockPath = path.join(kbRoot, LOCK_FILE);
  const started = Date.now();
  let handle = null;
  let token = '';
  for (;;) {
    try {
      handle = await fs.open(lockPath, 'wx');
      break;
    } catch (error) {
      // On Windows an exclusive open of a lock file that another writer is
      // concurrently creating/releasing can surface EPERM/EACCES/EBUSY instead
      // of EEXIST. Treat those as contention only when the lock path exists;
      // if it vanished, retry the exclusive create. Other errors still throw.
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
      let stat;
      try {
        stat = await fs.stat(lockPath);
      } catch (statError) {
        if (statError?.code === 'ENOENT') {
          if (error?.code === 'EEXIST') continue;
          throw error;
        }
        throw statError;
      }
      if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
        // Move the stale lock aside atomically before deleting it so a waiter
        // cannot unlink a fresh lock another waiter just acquired.
        const stalePath = `${lockPath}.stale.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
        try {
          await fs.rename(lockPath, stalePath);
          await fs.unlink(stalePath).catch(() => {});
        } catch (renameError) {
          if (renameError?.code !== 'ENOENT') throw renameError;
        }
        continue;
      }
      if (Date.now() - started >= LOCK_WAIT_MS) {
        throw new ContractError(`ledger is busy: another writer holds ${lockPath}; retry later`, ERROR_CODES.LEDGER_LOCKED);
      }
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
    }
  }
  try {
    token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      await handle.writeFile(`${JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token })}\n`, 'utf8');
    } catch { /* lock content is diagnostic only */ }
    return await fn();
  } finally {
    try { await handle.close(); } catch { /* ignore */ }
    try {
      const raw = await fs.readFile(lockPath, 'utf8');
      let ours = false;
      try { ours = JSON.parse(raw).token === token; } catch { /* not ours */ }
      if (ours) await fs.unlink(lockPath);
    } catch { /* missing or unreadable: nothing to release */ }
  }
}

/** Open (or initialize) a ledger rooted at an absolute kb directory. */
export async function openLedger(root) {
  const kbRoot = path.resolve(root);
  await ensureLayout(kbRoot);
  const meta = await readMeta(kbRoot);

  return {
    root: kbRoot,
    meta,
    getSource: (id) => readRecord(kbRoot, 'source', id),
    getPassage: (id) => readRecord(kbRoot, 'passage', id),
    getClaim: (id) => readRecord(kbRoot, 'claim', id),
    getGap: (id) => readRecord(kbRoot, 'gap', id),
    listSources: (filter) => listRecords(kbRoot, 'source', filter),
    listPassages: (filter) => listRecords(kbRoot, 'passage', filter),
    listClaims: (filter) => listRecords(kbRoot, 'claim', filter),
    listGaps: (filter) => listRecords(kbRoot, 'gap', filter),
    addSource: (input) => addRecord(kbRoot, 'source', makeSource(input), 'add'),
    addPassage: (input, options = {}) => {
      const record = makePassage(input);
      return addRecord(kbRoot, 'passage', record, 'add', async () => {
        if (await readRecord(kbRoot, 'source', record.sourceId) === null) {
          throw new ContractError(
            `passage.sourceId points at a source that does not exist: ${record.sourceId}`,
            ERROR_CODES.DANGLING_REF,
            { sourceId: record.sourceId },
          );
        }
      }, options);
    },
    addClaim: (input) => {
      const record = makeClaim({
        ...input,
        authority: 'model',
        status: input?.status === 'unsupported' || input?.status === 'disputed' ? input.status : 'proposed',
      });
      return addRecord(kbRoot, 'claim', record, 'add', async () => {
        const missing = await missingPassageIds(kbRoot, record.evidence);
        if (missing.length > 0) {
          throw new ContractError(
            `claim cites evidence passages that do not exist: ${missing.join(', ')}`,
            ERROR_CODES.DANGLING_REF,
            { passageIds: missing },
          );
        }
      });
    },
    addGap: (input) => addRecord(kbRoot, 'gap', makeGap({ ...input, authority: 'model', createdBy: 'model', ruling: 'pending' }), 'add'),
    load: () => loadAll(kbRoot),
    health: () => loadAll(kbRoot).then((l) => ledgerHealth(l)),
    validate: () => loadAll(kbRoot).then((l) => validateLedger(l)),
    signClaim: (claimId, by, meta) => signClaim(kbRoot, claimId, by, meta),
    ruleGap: (gapId, ruling, by, meta) => ruleGap(kbRoot, gapId, ruling, by, meta),
    events: () => readEvents(kbRoot),
    find: (query, options) => findRecords(kbRoot, query, options),
    withLock: (fn) => withWriteLock(kbRoot, fn),
  };
}

/* ==========================================================================
 * Layout
 * ========================================================================== */

async function ensureLayout(kbRoot) {
  await fs.mkdir(kbRoot, { recursive: true });
  for (const dir of Object.values(DIRS)) {
    await fs.mkdir(path.join(kbRoot, dir), { recursive: true });
  }
  const metaPath = path.join(kbRoot, META_FILE);
  try {
    await fs.access(metaPath);
  } catch {
    await writeJsonAtomic(metaPath, {
      schemaVersion: SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      about: 'Argument Ledger ledger: every claim here is traceable to a passage, and every passage to a source. Only a human signs claims or rules on gaps.',
    });
  }
}

async function readMeta(kbRoot) {
  const metaPath = path.join(kbRoot, META_FILE);
  try {
    return migrate(JSON.parse(await fs.readFile(metaPath, 'utf8')));
  } catch (error) {
    if (error instanceof ContractError) throw error;
    throw new ContractError(
      `cannot read ledger metadata at ${metaPath}: ${error instanceof Error ? error.message : String(error)}`,
      ERROR_CODES.CONTRACT_VIOLATION,
    );
  }
}

/* ==========================================================================
 * Record IO
 * ========================================================================== */

async function addRecord(kbRoot, kind, record, eventName, validate = null, { locked = false } = {}) {
  const write = async () => {
    if (typeof validate === 'function') await validate();
    const dir = path.join(kbRoot, DIRS[kind]);
    const file = path.join(dir, `${record.id}.json`);
    try {
      await fs.access(file);
      throw new ContractError(
        `a ${kind} with id ${record.id} already exists; records are immutable once written`,
        ERROR_CODES.CONTRACT_VIOLATION,
        { path: file },
      );
    } catch (error) {
      if (error instanceof ContractError) throw error;
    }
    await writeJsonAtomic(file, record);
    await appendEvent(kbRoot, makeEvent({
      event: eventName,
      entity: kind,
      id: record.id,
      by: 'model',
      via: 'tool',
      detail: null,
    }));
    return { record, created: true };
  };
  return locked ? write() : withWriteLock(kbRoot, write);
}

async function readRecord(kbRoot, kind, id) {
  if (typeof id !== 'string' || id === '') return null;
  if (!isIdOf(kind, id)) {
    throw new ContractError(`invalid ${kind} id`, ERROR_CODES.CONTRACT_VIOLATION);
  }
  const file = path.join(kbRoot, DIRS[kind], `${id}.json`);
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    return migrate(parsed);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw new ContractError(
      `cannot read ${kind} ${id}: ${error instanceof Error ? error.message : String(error)}`,
      ERROR_CODES.CONTRACT_VIOLATION,
    );
  }
}

async function missingPassageIds(kbRoot, evidence) {
  const missing = [];
  for (const edge of Array.isArray(evidence) ? evidence : []) {
    if (await readRecord(kbRoot, 'passage', edge.passageId) === null) missing.push(edge.passageId);
  }
  return [...new Set(missing)];
}

async function writeRecord(kbRoot, kind, record) {
  if (!isIdOf(kind, record?.id)) {
    throw new ContractError(`invalid ${kind} id`, ERROR_CODES.CONTRACT_VIOLATION);
  }
  const file = path.join(kbRoot, DIRS[kind], `${record.id}.json`);
  await writeJsonAtomic(file, record);
  return record;
}

async function listRecords(kbRoot, kind, filter) {
  const dir = path.join(kbRoot, DIRS[kind]);
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const records = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const record = await readRecord(kbRoot, kind, name.slice(0, -5));
    if (record === null) continue;
    if (matches(record, filter)) records.push(record);
  }
  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return records;
}

function matches(record, filter) {
  if (filter === undefined || filter === null) return true;
  for (const [key, expected] of Object.entries(filter)) {
    if (expected === undefined) continue;
    if (!Object.hasOwn(record, key) || record[key] !== expected) return false;
  }
  return true;
}

async function loadAll(kbRoot) {
  const [sources, passages, claims, gaps] = await Promise.all([
    listRecords(kbRoot, 'source'),
    listRecords(kbRoot, 'passage'),
    listRecords(kbRoot, 'claim'),
    listRecords(kbRoot, 'gap'),
  ]);
  return { sources, passages, claims, gaps };
}

/* ==========================================================================
 * Atomic IO
 * ========================================================================== */

async function writeJsonAtomic(file, value) {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  const body = `${JSON.stringify(value, null, 2)}\n`;
  const handle = await fs.open(tmp, 'w');
  try {
    await handle.writeFile(body, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmp, file);
}

/* ==========================================================================
 * Events
 * ========================================================================== */

async function appendEvent(kbRoot, event) {
  const line = `${JSON.stringify(event)}\n`;
  await appendFileDurable(path.join(kbRoot, EVENTS_FILE), line);
}

async function appendFileDurable(file, text) {
  const handle = await fs.open(file, 'a');
  try {
    await handle.appendFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function readEvents(kbRoot) {
  try {
    const raw = await fs.readFile(path.join(kbRoot, EVENTS_FILE), 'utf8');
    return raw.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

/* ==========================================================================
 * Idempotent passage upsert
 * ========================================================================== */

/** Stable locator key preserving every cleaned locator field. */
export function locatorKey(locator) {
  if (locator === null || typeof locator !== 'object') return '';
  if (locator.kind === 'page') {
    return `page:${locator.page}${locator.endPage !== undefined ? `:${locator.endPage}` : ''}`;
  }
  if (locator.kind === 'timestamp') {
    return `timestamp:${locator.tStart}${locator.tEnd !== undefined ? `:${locator.tEnd}` : ''}`;
  }
  if (locator.kind === 'charRange') return `charRange:${locator.start}:${locator.end}`;
  return '';
}

/**
 * Same content + same source + same locator = same passage. Repeating a quote
 * on another page/timestamp/character range is a distinct evidence unit.
 */
export async function upsertPassage(ledger, input) {
  const normalized = makePassage(input);
  const targetLocator = locatorKey(normalized.locator);
  // Check + insert under one directory lock so concurrent writers cannot both
  // create the same source+locator+content passage.
  const run = async ({ locked }) => {
    const all = await ledger.listPassages({ sourceId: normalized.sourceId });
    const same = all.find((p) => p.contentHash === normalized.contentHash && locatorKey(p.locator) === targetLocator);
    if (same !== undefined) return { passage: same, created: false };
    const { record } = await ledger.addPassage(normalized, { locked });
    return { passage: record, created: true };
  };
  if (typeof ledger.withLock === 'function') return ledger.withLock(() => run({ locked: true }));
  return run({ locked: false });
}

export async function findDuplicatePassages(ledger, content) {
  const target = hashContent(content);
  const all = await ledger.listPassages();
  return all.filter((p) => p.contentHash === target);
}

/* ==========================================================================
 * Human-only signature and ruling (called only by slash commands)
 * ========================================================================== */

/**
 * Sign a claim. `by` must be exactly `'human'`; this is the single write path
 * for verified / disputed / unsupported claims.
 */
export async function signClaim(kbRoot, claimId, by, meta = {}) {
  if (by !== 'human') {
    throw new ContractError('only a human may sign a claim', ERROR_CODES.AUTHORITY_DENIED);
  }
  return withWriteLock(kbRoot, async () => {
    const existing = await readRecord(kbRoot, 'claim', claimId);
    if (existing === null) {
      throw new ContractError(`claim not found: ${claimId}`, ERROR_CODES.NOT_FOUND);
    }
    const decision = meta.decision ?? 'verified';
    if (!['verified', 'disputed', 'unsupported'].includes(decision)) {
      throw new ContractError(
        `sign decision must be verified|disputed|unsupported, got ${String(decision)}`,
        ERROR_CODES.CONTRACT_VIOLATION,
      );
    }
    if (decision === 'verified' && (existing.evidence ?? []).length === 0) {
      throw new ContractError(
        'a verified claim must carry at least one evidence passage',
        ERROR_CODES.NO_EVIDENCE,
      );
    }
    if (decision === 'verified') {
      const missing = await missingPassageIds(kbRoot, existing.evidence);
      if (missing.length > 0) {
        throw new ContractError(
          `cannot verify claim ${claimId}: evidence passages do not exist: ${missing.join(', ')}`,
          ERROR_CODES.DANGLING_REF,
          { passageIds: missing },
        );
      }
    }
    const updated = {
      ...existing,
      status: decision,
      authority: 'human',
      signedBy: typeof meta.signedBy === 'string' && meta.signedBy.trim() !== '' ? meta.signedBy.trim() : 'human',
      signedAt: new Date().toISOString(),
      signedEvidenceDigest: evidenceDigest(existing.evidence, new Map((await listRecords(kbRoot, 'passage')).map((p) => [p.id, p]))),
      signedEvidenceCount: (existing.evidence ?? []).length,
    };
    if (typeof meta.note === 'string' && meta.note.trim() !== '') updated.signedNote = meta.note.trim();
    await writeRecord(kbRoot, 'claim', updated);
    await appendEvent(kbRoot, makeEvent({
      event: 'sign',
      entity: 'claim',
      id: claimId,
      by: 'human',
      via: 'command',
      detail: { decision, signedBy: updated.signedBy, signedEvidenceDigest: updated.signedEvidenceDigest },
    }));
    return updated;
  });
}

/** Rule on a gap. Only a human may move a gap off pending. */
export async function ruleGap(kbRoot, gapId, ruling, by, meta = {}) {
  if (by !== 'human') {
    throw new ContractError('only a human may rule on a gap', ERROR_CODES.AUTHORITY_DENIED);
  }
  return withWriteLock(kbRoot, async () => {
    const existing = await readRecord(kbRoot, 'gap', gapId);
    if (existing === null) {
      throw new ContractError(`gap not found: ${gapId}`, ERROR_CODES.NOT_FOUND);
    }
    if (!['accepted', 'rejected', 'pending'].includes(ruling)) {
      throw new ContractError(
        `ruling must be accepted|rejected|pending, got ${String(ruling)}`,
        ERROR_CODES.CONTRACT_VIOLATION,
      );
    }
    const updated = {
      ...existing,
      ruling,
      authority: 'human',
      ruledBy: ruling === 'pending'
        ? undefined
        : (typeof meta.ruledBy === 'string' && meta.ruledBy.trim() !== '' ? meta.ruledBy.trim() : 'human'),
      ruledAt: ruling === 'pending' ? undefined : new Date().toISOString(),
    };
    if (updated.ruledBy === undefined) delete updated.ruledBy;
    if (updated.ruledAt === undefined) delete updated.ruledAt;
    if (typeof meta.note === 'string' && meta.note.trim() !== '') updated.rulingNote = meta.note.trim();
    await writeRecord(kbRoot, 'gap', updated);
    await appendEvent(kbRoot, makeEvent({
      event: 'rule',
      entity: 'gap',
      id: gapId,
      by: 'human',
      via: 'command',
      detail: { ruling },
    }));
    return updated;
  });
}

/* ==========================================================================
 * Status projection (pure reads)
 * ========================================================================== */

/** Compute the full status view from a loaded ledger. */
export function buildStatus(ledger) {
  const health = ledgerHealth(ledger);
  const validation = validateLedger(ledger);
  const modifiedPassageIds = new Set((validation.problems ?? []).filter((p) => p.code === 'evidence-integrity-failed').map((p) => p.id));
  const staleClaimIds = new Set((validation.problems ?? []).filter((p) => p.code === 'signed-evidence-changed').map((p) => p.id));
  const integrity = {
    passages: { intact: 0, legacy: 0, modified: 0 },
    signedClaims: { ok: 0, stale: staleClaimIds.size },
  };
  for (const p of ledger.passages ?? []) {
    if (modifiedPassageIds.has(p.id)) integrity.passages.modified += 1;
    else if (typeof p.contentSha256 === 'string' && p.contentSha256 === sha256Content(p.content ?? '')) integrity.passages.intact += 1;
    else integrity.passages.legacy += 1;
  }
  for (const c of ledger.claims ?? []) {
    if (c.authority === 'human' && typeof c.signedEvidenceDigest === 'string' && !staleClaimIds.has(c.id)) integrity.signedClaims.ok += 1;
  }
  const used = new Set();
  for (const claim of ledger.claims ?? []) {
    for (const edge of claim.evidence ?? []) used.add(edge.passageId);
  }
  const passagesBySource = new Map();
  for (const p of ledger.passages ?? []) {
    if (!passagesBySource.has(p.sourceId)) passagesBySource.set(p.sourceId, []);
    passagesBySource.get(p.sourceId).push(p);
  }

  const byRole = { foundation: 0, support: 0, dispute: 0, limitation: 0, unset: 0 };
  const byLevel = { stub: 0, indexed: 0, read: 0, evidence: 0 };
  for (const source of ledger.sources ?? []) {
    if (source.role === null || source.role === undefined) byRole.unset += 1;
    else byRole[source.role] += 1;
    const ps = passagesBySource.get(source.id) ?? [];
    if (ps.length === 0) {
      if (source.meta?.abstract !== undefined && source.meta?.abstract !== '') byLevel.indexed += 1;
      else byLevel.stub += 1;
    } else if (ps.some((p) => used.has(p.id))) {
      byLevel.evidence += 1;
    } else {
      byLevel.read += 1;
    }
  }

  const roleTotal = (byRole.foundation + byRole.support + byRole.dispute + byRole.limitation);
  let tension = '尚无任何来源可判断张力';
  if (roleTotal > 0) {
    if (byRole.dispute === 0 && byRole.limitation === 0) {
      tension = '单向——只有奠基/支持来源，没有相左或方法局限，等于还没有论证';
    } else if (byRole.support === 0 && byRole.foundation === 0) {
      tension = '全是对立面——没有奠基或支持来源，缺少可站立的位置';
    } else {
      tension = '有张力——存在相左/局限来源，可用于建立论证对立面';
    }
  }

  const readCount = byLevel.read + byLevel.evidence;
  let readiness = '不行 —— 台账里还没有任何已读来源';
  if (readCount > 0 && byLevel.evidence === 0) {
    readiness = '不行 —— 有已读段落但还没有任何主张以证据方式引用它们';
  } else if (readCount > 0 && byLevel.evidence > 0) {
    readiness = (ledger.claims ?? []).some((c) => c.status === 'verified' && !staleClaimIds.has(c.id))
      ? '可以开写 —— 已有经人签确认并有证据的主张'
      : '谨慎开写 —— 证据链已有骨架，但主张尚未经人签确认';
  }

  return {
    counts: health.counts,
    attention: health.attention,
    nextAction: health.nextAction,
    byRole,
    byLevel,
    tension,
    readiness,
    integrity,
    problems: validation.ok ? [] : validation.problems,
  };
}

/* ==========================================================================
 * In-ledger search (BM25 + CJK bigrams)
 * ========================================================================== */

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/u;

/** Tokenize: lowercase alphanumeric words (length>=2) + Chinese character bigrams. */
export function tokenize(text) {
  const tokens = [];
  const s = String(text ?? '').toLowerCase();
  const words = s.match(/[a-z0-9]{2,}/gu) ?? [];
  for (const w of words) tokens.push(w);
  const cjkRuns = s.match(/[\u3400-\u9fff\uf900-\ufaff]+/gu) ?? [];
  for (const run of cjkRuns) {
    const chars = [...run];
    for (let i = 0; i < chars.length; i += 1) {
      tokens.push(chars[i]);
      if (i + 1 < chars.length) tokens.push(chars[i] + chars[i + 1]);
    }
  }
  return tokens;
}

function docOf(kind, record) {
  if (kind === 'source') {
    return {
      id: record.id,
      kind,
      label: `[${record.kind}] ${record.title}`,
      text: [record.title, record.meta?.abstract, record.meta?.venue, record.meta?.authors?.join(' '), record.identifiers?.doi, record.identifiers?.url].filter(Boolean).join('\n'),
    };
  }
  if (kind === 'passage') {
    const loc = record.locator?.kind === 'page'
      ? `p.${record.locator.page}`
      : record.locator?.kind === 'timestamp'
        ? `${record.locator.tStart}s`
        : `chars ${record.locator?.start}-${record.locator?.end}`;
    return { id: record.id, kind, label: `${record.sourceId} @ ${loc}`, text: record.content };
  }
  if (kind === 'claim') {
    return { id: record.id, kind, label: `[${record.status}] ${record.text.slice(0, 60)}`, text: record.text };
  }
  return {
    id: record.id,
    kind,
    label: `[${record.ruling}] ${record.consensus.slice(0, 50)}`,
    text: [record.consensus, record.insufficiency, record.value].join('\n'),
  };
}

/** BM25 over sources/passages/claims/gaps. Returns hits sorted by score. */
export async function findRecords(kbRoot, query, options = {}) {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return { query: query ?? '', hits: [], total: 0 };
  const kinds = Array.isArray(options.kinds) && options.kinds.length > 0
    ? options.kinds.filter((k) => RECORD_KINDS.includes(k))
    : [...RECORD_KINDS];
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 50) : 8;
  const all = await loadAll(kbRoot);
  const docs = [];
  for (const kind of kinds) {
    const list = all[`${kind}s`];
    for (const record of list) docs.push(docOf(kind, record));
  }
  const N = docs.length;
  const df = new Map();
  const docTokens = docs.map((d) => {
    const toks = tokenize(d.text);
    for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
    return toks;
  });
  const avgLen = docs.reduce((sum, _, i) => sum + docTokens[i].length, 0) / Math.max(1, N);
  const k1 = 1.2;
  const b = 0.75;
  const uniqueQ = [...new Set(qTokens)];
  const hits = [];
  for (let i = 0; i < docs.length; i += 1) {
    const toks = docTokens[i];
    const tf = new Map();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    const matched = [];
    for (const t of uniqueQ) {
      const f = tf.get(t) ?? 0;
      if (f === 0) continue;
      const n = df.get(t) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)))));
      matched.push(t);
    }
    if (score > 0) hits.push({ ...docs[i], score: Number(score.toFixed(4)), matched });
  }
  hits.sort((a, b2) => b2.score - a.score || (a.id < b2.id ? -1 : 1));
  return { query: query ?? '', hits: hits.slice(0, limit), total: hits.length };
}
