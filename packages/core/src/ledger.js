/**
 * Research Desk · L1 核心层 · 台账
 * ============================================================================
 * 这一层是**唯一有权写 kb/ 的地方**。任何上层（适配器、流程、面板）
 * 想改数据都必须经过这里，不允许自己开第二条写入路径。
 *
 * 为什么这条边界重要：台账的全部价值建立在"每一条记录都能解释自己从哪里来"。
 * 一旦有第二个写入入口，审计就断链了——你会得到一份看起来完整、
 * 但其中某些行没有经过任何校验的数据。这种库比没有库更危险，
 * 因为它伪装成可信。
 *
 * 存储形态选了**每记录一个 JSON 文件**，而不是单个大 JSON 或 SQLite：
 *
 *   - 单文件大 JSON：一次崩溃全库损坏，且 git diff 无法阅读
 *   - SQLite：需要原生依赖/编译，跨平台安装是大型事故来源（见社区复盘）
 *   - 每记录一文件：单条损坏不影响全局，git 能逐条 diff，
 *     用户可以用任何编辑器打开、用任何脚本处理、随时打包带走
 *
 * 代价是列出全部记录时要读很多小文件。用内存索引缓解，
 * 而索引是**可丢弃的派生物**——坏了重建即可，不影响真相源。
 *
 * @module @research-desk/core
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  ContractError,
  ERROR_CODES,
  RECORD_KINDS,
  SCHEMA_VERSION,
  hashContent,
  ledgerHealth,
  makeClaim,
  makeGap,
  makePassage,
  makeSource,
  migrate,
  validateLedger,
} from '../../contracts/src/contracts.js';

/** 台账在磁盘上的目录名。固定，不提供配置——路径一可配，迁移就会出错。 */
export const KB_DIRNAME = 'kb';

/** 各类型记录的目录。名字即含义，用户打开文件夹就能懂。 */
const DIRS = Object.freeze({
  source: 'sources',
  passage: 'passages',
  claim: 'claims',
  gap: 'gaps',
});

/** 索引与派生数据都放这里。删掉整个目录不丢任何真相。 */
const INDEX_DIR = '.index';

/** 元数据文件，记录这个库自己的契约版本。 */
const META_FILE = 'ledger.json';

/**
 * 打开（或初始化）一个台账。
 *
 * 不做"服务类 + 全局状态"，只返回一个普通对象加一组函数。
 * 理由：这个库会被同时用在 Host 工具、面板读取、测试脚本里，
 * 一个可以随意 `openLedger(dir)` 多次的纯函数接口比单例好用得多，
 * 而且测试里天然隔离。
 *
 * @param {string} root 工作区下的 kb 目录绝对路径
 * @returns {Promise<Ledger>}
 */
export async function openLedger(root) {
  const kbRoot = path.resolve(root);
  await ensureLayout(kbRoot);

  const meta = await readMeta(kbRoot);
  if (meta.schemaVersion !== SCHEMA_VERSION) {
    // 这里不自动迁移：迁移是有代价的操作，必须由用户/上层显式触发。
    throw new ContractError(
      `kb was written with schema ${meta.schemaVersion}, this plugin speaks ${SCHEMA_VERSION}; run the migration`,
      ERROR_CODES.SCHEMA_VERSION_UNSUPPORTED,
      { path: path.join(kbRoot, META_FILE), found: meta.schemaVersion },
    );
  }

  return {
    root: kbRoot,
    meta,
    // 读
    getSource: (id) => readRecord(kbRoot, 'source', id),
    getPassage: (id) => readRecord(kbRoot, 'passage', id),
    getClaim: (id) => readRecord(kbRoot, 'claim', id),
    getGap: (id) => readRecord(kbRoot, 'gap', id),
    listSources: (filter) => listRecords(kbRoot, 'source', filter),
    listPassages: (filter) => listRecords(kbRoot, 'passage', filter),
    listClaims: (filter) => listRecords(kbRoot, 'claim', filter),
    listGaps: (filter) => listRecords(kbRoot, 'gap', filter),
    // 写
    addSource: (input) => addRecord(kbRoot, 'source', makeSource(input)),
    addPassage: (input) => addRecord(kbRoot, 'passage', makePassage(input)),
    addClaim: (input) => addRecord(kbRoot, 'claim', makeClaim(input)),
    addGap: (input) => addRecord(kbRoot, 'gap', makeGap(input)),
    // 整体
    load: () => loadAll(kbRoot),
    health: () => loadAll(kbRoot).then((l) => ledgerHealth(l)),
    validate: () => loadAll(kbRoot).then((l) => validateLedger(l)),
  };
}

/**
 * @typedef {Awaited<ReturnType<typeof openLedger>>} Ledger
 */

/* ==========================================================================
 * 布局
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
      // 说明这个库是什么。用户第一次打开 kb/ 时应该看得懂。
      about: 'Research Desk ledger: every claim here is traceable to a passage, and every passage to a source.',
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
 * 单条记录读写
 * ========================================================================== */

/**
 * 写入一条记录。
 *
 * 三条保证：
 *   1. **原子写**：先写临时文件再 rename，崩溃不会留下半个 JSON
 *   2. **不覆盖**：同 id 已存在直接报错，杜绝静默改写历史
 *   3. **幂等提示**：返回 `created: false` 时不报错（调用方可判断）
 *
 * @returns {Promise<{record: object, created: boolean}>}
 */
async function addRecord(kbRoot, kind, record) {
  const dir = path.join(kbRoot, DIRS[kind]);
  const file = path.join(dir, `${record.id}.json`);

  // 不覆盖：同 id 已存在说明调用方复用了 id，这是 bug 而不是正常路径
  try {
    await fs.access(file);
    throw new ContractError(
      `a ${kind} with id ${record.id} already exists; records are immutable once written`,
      ERROR_CODES.CONTRACT_VIOLATION,
      { path: file },
    );
  } catch (error) {
    if (error instanceof ContractError) throw error;
    // ENOENT：正常，继续写
  }

  await writeJsonAtomic(file, record);
  return { record, created: true };
}

async function readRecord(kbRoot, kind, id) {
  if (typeof id !== 'string' || id === '') return null;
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

/**
 * 列出记录。
 *
 * filter 支持：
 *   - `sourceId`   （passage 用）
 *   - `kind`       （source 用）
 *   - `status`     （claim 用）
 *   - `authority`  （claim/gap 用）
 * 都是精确匹配，不做模糊——模糊检索属于上层，不属于存储层。
 */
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
  // 按录入时间排序，让输出稳定且可读
  records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return records;
}

function matches(record, filter) {
  if (filter === undefined || filter === null) return true;
  for (const [key, expected] of Object.entries(filter)) {
    if (expected === undefined) continue;
    if (key === 'kind' && record.kind !== expected) return false;
    else if (key === 'sourceId' && record.sourceId !== expected) return false;
    else if (key === 'status' && record.status !== expected) return false;
    else if (key === 'authority' && record.authority !== expected) return false;
    else if (key === 'ruling' && record.ruling !== expected) return false;
    else if (!['kind', 'sourceId', 'status', 'authority', 'ruling'].includes(key)) {
      if (record[key] !== expected) return false;
    }
  }
  return true;
}

/* ==========================================================================
 * 整体
 * ========================================================================== */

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
 * 底层 IO
 * ========================================================================== */

/**
 * 原子写：写临时文件 → fsync → rename。
 *
 * 为什么要 fsync：rename 是原子的，但它只保证"要么旧内容要么新内容"，
 * 不保证新内容真的落盘。断电时可能得到一个长度正确但内容是零的文件。
 * fsync 之后 rename 才能保证"要么完整旧版，要么完整新版"。
 */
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
 * 去重
 * ========================================================================== */

/**
 * 按内容哈希找重复的 passage。
 *
 * 为什么重要：同一段话在多篇论文里被引用的情形很常见（转述同一结论）。
 * 如果允许无限制重复，台账会膨胀，而且"这个结论有几份独立证据"这个问题
 * 会变得无法回答——因为三份"证据"可能只是同一段话被存了三遍。
 *
 * @param {Ledger} ledger
 * @param {string} content
 * @returns {Promise<Array<object>>} 同内容的既有 passage
 */
export async function findDuplicatePassages(ledger, content) {
  const target = hashContent(content);
  const all = await ledger.listPassages();
  return all.filter((p) => p.contentHash === target);
}

/**
 * 幂等入库：同内容已存在就复用，不新建。
 *
 * 这是"入库是副产品、不是额外动作"的实现点。
 * 上层批量导入论文时不必自己查重，直接调这个即可。
 *
 * @returns {Promise<{passage: object, created: boolean}>}
 */
export async function upsertPassage(ledger, input) {
  const content = typeof input?.content === 'string' ? input.content : '';
  if (content.trim() !== '') {
    const existing = await findDuplicatePassages(ledger, content);
    // 同内容、同来源 → 认为是同一条；同内容、不同来源 → 各自保留（不同出处是不同证据）
    const sameSource = existing.find((p) => p.sourceId === input.sourceId);
    if (sameSource !== undefined) return { passage: sameSource, created: false };
  }
  const { record } = await ledger.addPassage(input);
  return { passage: record, created: true };
}
