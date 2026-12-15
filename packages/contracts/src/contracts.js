/**
 * Research Desk · L0 契约层
 * ============================================================================
 * 这个文件是整个项目里**最贵的资产**。它比任何代码都长寿。
 *
 * 设计原则（读之前先读这三条，否则后面的取舍看不懂）：
 *
 *   1. 契约不是"字段列表"，是"世界可以用什么方式被描述"。
 *      一旦某个维度没被容纳，后来所有数据都得重录。
 *
 *   2. 每个可能永久丢失的区分，必须在**第一次写入之前**就有字段承载。
 *      最典型的就是 `authority`：model 猜的 与 人确认的，一旦混在同一列里，
 *      这个库就永远无法自证可信。所以它是必填，不是可选。
 *
 *   3. 未知字段必须被保留。旧版本读到新版本写的数据时，
 *      要能原样带过去，而不是"我不认识就丢掉"。
 *
 * 本文件零依赖，纯数据与纯函数，可以被任何一侧引入（Host / Client / 测试）。
 *
 * @module @research-desk/contracts
 */

/** 当前契约版本。任何破坏性变更都必须 +1 并提供迁移。 */
export const SCHEMA_VERSION = 1;

/** 一条台账记录的类型。/ 迁移脚本按这个分配。 */
export const RECORD_KINDS = Object.freeze(['source', 'passage', 'claim', 'gap']);

/** 来源的四种形态。这是"任何东西都能进台账"的基础。 */
export const SOURCE_KINDS = Object.freeze(['paper', 'video', 'web', 'note']);

/** 定位符的种类。论文用页码，视频用时间戳，网页用字符区间。 */
export const LOCATOR_KINDS = Object.freeze(['page', 'timestamp', 'charRange']);

/**
 * 论证角色。这是"分类先于写作"的落地。
 *
 * 取自你方法论里的四维分类（主题/理论/结论/方法）中的**角色**维度，
 * 因为角色是唯一直接参与论证结构的维度；其余三维留作自由标签。
 */
export const SOURCE_ROLES = Object.freeze([
  'foundation', // 奠基性研究
  'support',    // 支持本文立场
  'dispute',    // 与本文立场相左
  'limitation', // 提供方法局限
]);

/** 证据与主张之间的关系。注意 `limits`：它让"部分支持"不被误记成"支持"。 */
export const EVIDENCE_RELATIONS = Object.freeze(['supports', 'refutes', 'limits']);

/**
 * 主张的状态机。
 *
 *   proposed  ──人确认──▶ verified
 *       │                     │
 *       └──人否决──▶ disputed  └──新证据反驳──▶ disputed
 *
 * `unsupported` 是一个**诚实的中间态**：这句话有来源但没有证据绑定，
 * 或绑定失败了。它必须存在，否则人们只能把"没有证据"写成"有证据"。
 */
export const CLAIM_STATUSES = Object.freeze([
  'proposed',
  'verified',
  'disputed',
  'unsupported',
]);

/**
 * 谁签的字。这是"认识论分工"的唯一实现点。
 *
 * 规则由代码强制（见 assertHumanAuthority）：
 *   - 只有 human 能产生 verified
 *   - model 永远不能自我提升
 */
export const AUTHORITIES = Object.freeze(['model', 'human']);

/** 缺口类型学。四类，按你方法论里给的口径。 */
export const GAP_TYPES = Object.freeze([
  'theoretical',   // 理论缺口：现有理论无法解释
  'methodological',// 方法缺口：现有路径做不到
  'empirical',     // 实证缺口：缺少相应证据
  'contextual',    // 情境缺口：换条件下不成立
]);

/* ==========================================================================
 * ID
 * ========================================================================== */

const ID_PREFIX = Object.freeze({
  source: 'src',
  passage: 'psg',
  claim: 'clm',
  gap: 'gap',
});

/**
 * 生成记录 ID：`<prefix>_<时间序 base32>_<随机>`。
 *
 * 为什么不用自增：台账会被导出、合并、在别人的机器上重放。
 * 自增 ID 在两个库合并时必然撞车，前缀 + 时间序则天然可排序且不撞。
 *
 * 为什么含时间：**按 ID 排序 ≈ 按录入顺序排序**，
 * 这让"最近加了什么"不需要额外的 created_at 索引。
 */
export function newId(kind, now = Date.now()) {
  const prefix = ID_PREFIX[kind];
  if (prefix === undefined) throw new ContractError(`unknown record kind: ${kind}`);
  return `${prefix}_${encodeTime(now)}_${randomSuffix()}`;
}

/** 时间序 base32（10 位字符编码毫秒时间戳，够用 1000 年）。 */
function encodeTime(ms) {
  const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32
  let out = '';
  let n = Math.floor(ms);
  for (let i = 0; i < 10; i += 1) {
    out = ALPHABET[n % 32] + out;
    n = Math.floor(n / 32);
  }
  return out;
}

/** 随机后缀。用 crypto 可用时的强随机，否则退化到 Math.random。 */
function randomSuffix() {
  const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
  let out = '';
  const cryptoObj = typeof globalThis.crypto === 'object' ? globalThis.crypto : undefined;
  if (cryptoObj !== undefined && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(6);
    cryptoObj.getRandomValues(bytes);
    for (const b of bytes) out += ALPHABET[b % 32];
    return out;
  }
  for (let i = 0; i < 6; i += 1) out += ALPHABET[Math.floor(Math.random() * 32)];
  return out;
}

/** 判断一个 ID 的形状（不校验存在性）。 */
export function isIdOf(kind, value) {
  const prefix = ID_PREFIX[kind];
  if (prefix === undefined || typeof value !== 'string') return false;
  return value.startsWith(`${prefix}_`);
}

/* ==========================================================================
 * 错误
 * ========================================================================== */

/**
 * 契约错误。带稳定的 `code`，因为上层（面板/工具/测试）要按码分支，
 * 而不是匹配错误消息里的中文——消息会翻译，码不会。
 */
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
});

/* ==========================================================================
 * 构造器
 * ========================================================================== */

/**
 * 一个 Source（来源）。
 *
 * 关键设计：`locator` 的能力在 Passage 里，不在 Source 里。
 * Source 只回答"这是什么"，Passage 回答"它的第几页/第几秒说了什么"。
 *
 * @param {object} input
 * @returns {object} 冻结的 Source 记录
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
    id: input.id ?? newId('source'),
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
  // 注意：这里的早退**不能**越过下面的 kind 检查。
  // 曾经的写法是在 `ids` 非对象时直接 return，于是「视频没写 platform」
  // 在 identifiers 整体缺失时反而不报错——最该拦的那种情况恰好漏过去了。
  // 现在把结构校验放在清洗之外，任何入参形状都绕不过它。
  if (ids !== null && typeof ids === 'object') {
    const STRING_FIELDS = ['doi', 'arxiv', 'pmid', 'isbn', 'url', 'platform', 'nativeId'];
    for (const field of STRING_FIELDS) {
      const value = trim(ids[field]);
      if (value !== '') out[field] = value;
    }
    const duration = ids.durationSec;
    if (Number.isFinite(duration) && duration > 0) out.durationSec = duration;
  }
  // kind 与它最重要的标识符必须匹配，否则一条视频可能被当成论文，
  // 而论文的"页码定位"套到视频上会产生一条永远无法回溯的证据。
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
  out.capturedAt = typeof meta.capturedAt === 'string' ? meta.capturedAt : new Date().toISOString();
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
  const HOW = ['search', 'zotero', 'upload', 'url', 'manual'];
  const out = { how: 'manual', at: new Date().toISOString() };
  if (p !== null && typeof p === 'object') {
    if (HOW.includes(p.how)) out.how = p.how;
    if (typeof p.queryId === 'string' && p.queryId !== '') out.queryId = p.queryId;
    if (typeof p.at === 'string') out.at = p.at;
  }
  return out;
}

/**
 * 一个 Passage（可回溯的最小证据单元）。
 *
 * 这是全库唯一能回答"这句话出自哪里"的东西。
 * 它必须同时容纳论文和视频，否则两类来源就无法进同一张台账。
 *
 * @param {object} input
 * @returns {object} 冻结的 Passage 记录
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
    id: input.id ?? newId('passage'),
    sourceId,
    locator,
    content,
    contentHash: hashContent(content),
    frameRefs: Array.isArray(input.frameRefs)
      ? input.frameRefs.filter((f) => typeof f === 'string' && f !== '')
      : [],
    addedAt: typeof input.addedAt === 'string' ? input.addedAt : new Date().toISOString(),
  };
  return preserveUnknown(input, record);
}

/**
 * 定位符归一化。
 *
 * 每种 kind 只保留它能表达的字段，并**强制语义一致性**：
 * 声明是 page 却没有页码，就是一个失败，不能悄悄降级成"无定位"。
 * 因为无定位的 passage 等于没有出处，而"没有出处"和"有出处但忘了写"
 * 在审计上必须分开。
 */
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
  // charRange
  const start = locator.start;
  const end = locator.end;
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) {
    throw new ContractError('charRange locator requires integers with end > start', ERROR_CODES.BAD_LOCATOR);
  }
  return { kind: 'charRange', start, end };
}

/**
 * 一个 Claim（主张）。
 *
 * 这是台账的核心，也是"论证"的最小单位：
 * 一句话 + 支撑它的证据 + 谁签的字。
 *
 * @param {object} input
 * @returns {object} 冻结的 Claim 记录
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
    id: input.id ?? newId('claim'),
    text,
    evidence,
    status,
    authority,
    signedBy: authority === 'human' ? trim(input.signedBy) || null : null,
    signedAt: authority === 'human' ? input.signedAt ?? new Date().toISOString() : null,
    sectionHint: trim(input.sectionHint) || null,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
  };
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

/**
 * 谁有权把一条主张标成 verified。
 *
 * 这不是"建议"，是这台机器的宪法：
 * 模型可以提出、可以举证、可以自我否定，
 * 但**不能自己宣布一句话已经被确认**。
 *
 * 之所以写成代码而不是写进提示词：提示词会被遗忘、被升级覆盖、
 * 被更长的上下文挤掉；这个判断不能依赖模型的自觉。
 *
 * @param {object} claim
 */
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
 * 一个 Gap（缺口判断）。
 *
 * 三段式是硬结构，不是文风建议：
 * 共识 → 不足 → 本研究价值。缺任何一段，缺口就是没有论证过的断言。
 *
 * 注意：缺口**只能由人裁定**。这是整个方法论里最不能外包的一步，
 * 因为"这个缺口在本领域是否成立、是否值得做"是认识论责任。
 *
 * @param {object} input
 * @returns {object} 冻结的 Gap 记录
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

  const ruling = ['accepted', 'rejected', 'pending'].includes(input.ruling) ? input.ruling : 'pending';
  const record = {
    schemaVersion: SCHEMA_VERSION,
    id: input.id ?? newId('gap'),
    type,
    consensus,
    insufficiency,
    value,
    authority: AUTHORITIES.includes(input.authority) ? input.authority : 'human',
    ruling,
    ruledBy: ruling === 'pending' ? null : trim(input.ruledBy) || null,
    ruledAt: ruling === 'pending' ? null : input.ruledAt ?? new Date().toISOString(),
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : new Date().toISOString(),
  };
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
 * 保留未知字段。
 *
 * 这条规则看起来很小，但它是"数据比代码活得久"的机械保证：
 * 一个较老的插件版本读到较新版本写下的记录时，
 * 不认识 `futureField` 也必须原样带回去，否则用户只要用旧版打开一次，
 * 新版写入的信息就永久消失了。
 *
 * 只跳过我们**明确拥有**的键，其余全部搬运。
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
 * 校验与不变量
 * ========================================================================== */

/**
 * 校验一个台账的完整性。
 *
 * 检查的是**跨记录**的不变量，单条记录自己的校验在构造时已经做完了：
 *   - 每条 passage 都指向真实存在的 source
 *   - 每条 claim 的每个 evidence 都指向真实存在的 passage
 *   - 没有 verified 的 claim 出自 model
 *
 * 存在的意义：台账散落成文件之后，人会手改、会合并、会迁移。
 * 这个函数是"出手前最后一道体检"。
 *
 * @param {{sources?: object[], passages?: object[], claims?: object[], gaps?: object[]}} ledger
 * @returns {{ok: boolean, problems: Array<{code: string, message: string, id?: string}>}}
 */
export function validateLedger(ledger) {
  const sources = new Map((ledger.sources ?? []).map((s) => [s.id, s]));
  const passages = new Map((ledger.passages ?? []).map((p) => [p.id, p]));
  const problems = [];

  for (const passage of passages.values()) {
    if (!sources.has(passage.sourceId)) {
      problems.push({
        code: ERROR_CODES.DANGLING_REF,
        id: passage.id,
        message: `passage points at a source that does not exist: ${passage.sourceId}`,
      });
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
 * 台账健康度。不是"分数好看"，是给出**下一步该做什么**。
 *
 * 每一项都对应一个真实动作，而不是一个抽象指标：
 *   orphans   → 有 passage 但没有 claim 引用它（读了没写）
 *   unsourced → 有 claim 但没有 evidence（写了没证）
 *   unsigned  → 有 proposed 的 claim 等着人签
 *   unresolved→ 有 pending 的 gap 等着人裁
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

/**
 * 挑下一个该做的动作。
 *
 * 顺序不是随意的：先补证据（unsourced 最危险，它是一句没有根据的断言在库里躺着），
 * 再签字（unsigned 是把已有判断固化成可信记录），
 * 再裁缺口，最后才是"读了没写"的孤儿。
 */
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
 * 工具
 * ========================================================================== */

function trim(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 内容哈希。
 *
 * 用途有三个，都很实际：
 *   1. 幂等入库——同一段话重复导入不会变成两条
 *   2. 完整性——导出再导入能验证没坏
 *   3. 变更检测——引用内容被改了要能发现（这会影响已绑定的主张）
 *
 * 用 FNV-1a 而不是 SHA-256：这个函数要能在浏览器和 Node 里同步运行，
 * 且不需要异步 crypto。碰撞风险对"检测无意的重复与篡改"足够。
 */
export function hashContent(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `fnv1a:${h.toString(16).padStart(8, '0')}:${text.length}`;
}

/** 迁移入口。为将来的破坏性变更预留，现在只做版本校验。 */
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
  // version < SCHEMA_VERSION：将来在这里逐版本升级，现在只有 v1。
  return record;
}
