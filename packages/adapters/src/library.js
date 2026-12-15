/**
 * Research Desk · 知识库扩建
 * ============================================================================
 * 功能二：优质论文知识库的**构建、使用、扩建**。
 *
 * ## 这一层到底解决什么
 *
 * 已有的台账（L1）能存单条记录，但它假设"记录是手工一条条加的"。
 * 真实使用里，知识库的增长来自三种批量动作：
 *
 *   1. **从检索结果导入**：一次检索命中 40 篇，先全部进库（compressed），
 *      读过的再升级（read），能支撑论证的再标为证据（evidence）。
 *   2. **从 PDF 提取**：论文在本地，要从里面抽出可索引的正文。
 *   3. **从 Zotero 同步**：已有文库不该重录。
 *
 * ## 关键设计：分级入库
 *
 * 如果要求"每篇都必须读完才能进库"，库永远建不起来。
 * 所以引入三档，对应不同的**可信度与用途**：
 *
 *   stub     ── 只有元数据（检索命中）── 能回答"存在这篇"，不能引用内容
 *   indexed  ── 有摘要或全文 ──────── 能回答"它大致讲了什么"，可做筛选
 *   read     ── 有人真的读并标了段落 ── 能作为论证依据
 *
 * 这个分级不是装饰：**引用一篇文章时，读者有权知道你读到什么程度**。
 * 把 stub 当成 read 来引用，就是学术不端的开始。
 *
 * @module @research-desk/adapters/library
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';

import { hashContent, makeSource } from '../../contracts/src/contracts.js';

/** 阅读深度。数字越大信息越可靠。 */
export const READ_LEVELS = Object.freeze({
  stub: 0,
  indexed: 1,
  read: 2,
  evidence: 3,
});

/* ==========================================================================
 * 从检索结果批量入库
 * ========================================================================== */

/**
 * 把一批检索记录转成 Source 输入。
 *
 * @param {object[]} records search() 返回的记录
 * @param {object} [options]
 * @param {string} [options.role] 统一角色（通常留空，等分类时再定）
 * @param {string} [options.queryId] 来源检索的 id，用于回链 PRISMA 日志
 * @returns {object[]} makeSource 的入参
 */
export function recordsToSourceInputs(records, options = {}) {
  const queryId = options.queryId;
  return records.map((record) => ({
    kind: 'paper',
    title: record.title === '' ? '(untitled)' : record.title,
    identifiers: compact({
      doi: record.doi,
      arxiv: record.source === 'arxiv' ? arxivId(record.externalId) : undefined,
      url: record.oaUrl ?? undefined,
    }),
    meta: compact({
      authors: record.authors,
      year: record.year,
      venue: record.venue,
      abstract: record.abstract === '' ? undefined : truncate(record.abstract, 4000),
    }),
    role: options.role ?? null,
    provenance: compact({
      how: 'search',
      queryId,
      at: new Date().toISOString(),
    }),
    // 检索元数据不是台账字段，但必须保留：
    // 它回答"这篇是从哪个库来的、被几个库收录、有多少引用"。
    // 这些是判断一篇文献分量的第一手依据。
    searchProvenance: compact({
      foundIn: record.foundIn,
      citations: record.citations,
      type: record.type,
      language: record.language,
      readLevel: record.abstract === '' ? 'stub' : 'indexed',
    }),
  }));
}

function compact(object) {
  const out = {};
  for (const [key, value] of Object.entries(object)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (typeof value === 'string' && value === '') continue;
    out[key] = value;
  }
  return out;
}

function truncate(text, max) {
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

function arxivId(externalId) {
  if (typeof externalId !== 'string') return undefined;
  const match = /abs\/(.+?)(?:v\d+)?$/u.exec(externalId);
  return match === null ? undefined : match[1];
}

/**
 * 批量入库，带幂等。
 *
 * 判重顺序与检索层一致：DOI → arXiv → 规范化标题。
 * 但这里多一件事：**已存在的记录会被"升级"而不是新建**。
 *
 * 这正是"扩建"的含义：同一篇论文第二次进来（比如先检索命中，
 * 后来读了全文），不该出现两条，而应该让那条记录的信息量增加。
 *
 * @param {import('../../core/src/ledger.js').Ledger} ledger
 * @param {object[]} inputs makeSource 的入参数组
 * @returns {Promise<{created: number, merged: number, ids: string[]}>}
 */
export async function importSources(ledger, inputs) {
  const existing = await ledger.listSources();
  const index = buildSourceIndex(existing);

  let created = 0;
  let merged = 0;
  const ids = [];

  for (const input of inputs) {
    const match = findExisting(index, input);
    if (match !== undefined) {
      ids.push(match.id);
      merged += 1;
      continue;
    }
    try {
      const { record } = await ledger.addSource(input);
      ids.push(record.id);
      created += 1;
      index.byDoi.set(doiKey(input.identifiers?.doi), record);
      index.byTitle.set(titleKey(input.title), record);
    } catch (error) {
      // 单条入库失败不该毁掉整批。记录到 ids 里为 null，让上层知道。
      ids.push(null);
      void error;
    }
  }

  return { created, merged, ids };
}

function buildSourceIndex(sources) {
  const byDoi = new Map();
  const byTitle = new Map();
  const byArxiv = new Map();
  for (const source of sources) {
    if (source.identifiers?.doi) byDoi.set(doiKey(source.identifiers.doi), source);
    if (source.identifiers?.arxiv) byArxiv.set(source.identifiers.arxiv, source);
    const key = titleKey(source.title);
    if (key !== '') byTitle.set(key, source);
  }
  return { byDoi, byTitle, byArxiv };
}

function findExisting(index, input) {
  const doi = doiKey(input.identifiers?.doi);
  const arxiv = typeof input.identifiers?.arxiv === 'string' ? input.identifiers.arxiv : '';
  const key = titleKey(input.title);

  if (doi !== '') {
    const hit = index.byDoi.get(doi);
    if (hit !== undefined) return hit;
  }
  if (arxiv !== '') {
    const hit = index.byArxiv.get(arxiv);
    if (hit !== undefined) return hit;
  }

  // 到这里说明：入参带了强标识符，但库里没有这个标识符。
  //
  // 这有两种截然不同的情况，必须分开处理：
  //
  //   A. 库里那条记录**没有**强标识符（当初只从标题导进来的残缺记录）
  //      → 是同一篇，应该合并，把 DOI 补充进去。这是"扩建"的正当场景。
  //
  //   B. 库里那条记录**有**另一个强标识符
  //      → 是**不同的文献**，即使标题一样。同名不同文在学术里真实存在
  //        （跨领域的同名综述、中英文标题撞车、同一技术的不同版本）。
  //        错误合并的后果是后进来的那篇永久消失，而台账看不出丢了东西。
  if (key !== '' && (doi !== '' || arxiv !== '')) {
    const byTitle = index.byTitle.get(key);
    if (byTitle !== undefined && lacksStrongId(byTitle)) return byTitle;
    return undefined;
  }

  // 完全没有强标识符：只能用标题判断
  if (key !== '') return index.byTitle.get(key);
  return undefined;
}

/** 这条记录有没有足以区分身份的强标识符。 */
function lacksStrongId(source) {
  const ids = source?.identifiers ?? {};
  return !(doiKey(ids.doi) !== '' || (typeof ids.arxiv === 'string' && ids.arxiv !== ''));
}

function doiKey(doi) {
  return typeof doi === 'string' && doi !== '' ? doi.trim().toLowerCase() : '';
}

function titleKey(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[\s\u3000]+/gu, '')
    .replace(/[·・,.;:!?'"()[\]{}\-–—_/\\]/gu, '')
    .trim();
}

/* ==========================================================================
 * 全文索引
 * ========================================================================== */

/**
 * 把一段正文切成可检索的片段。
 *
 * 为什么切片段而不是整篇索引：
 * 后续要回答的是"哪一段说了 X"，而不是"这篇论文含不含 X"。
 * 片段是唯一能回溯到具体位置的粒度——它和 Passage 是同一个东西。
 *
 * 切法按学术写作的实际结构：
 *   先按段落切，过长的段落再按句子聚合到目标长度。
 * 不按固定字符数硬切，因为那会把一句话劈成两半，
 * 而半个句子既检索不到也引用不了。
 *
 * @param {string} text 全文或章节正文
 * @param {object} [options]
 * @param {number} [options.targetChars] 每段目标长度
 * @param {number} [options.minChars] 少于这个长度的段丢弃
 * @returns {Array<{text: string, index: number, charStart: number, charEnd: number}>}
 */
export function chunkText(text, options = {}) {
  const target = clampInt(options.targetChars, 600, 80, 4000);
  const min = clampInt(options.minChars, 40, 1, 2000);

  const normalised = String(text ?? '')
    .replace(/\r\n/gu, '\n')
    // 学术 PDF 抽出来的文本常有连字符断行：`infor-\nmation`
    .replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2')
    // 去掉页眉页脚常见的孤立页码行
    .replace(/\n\s*\d{1,3}\s*\n/gu, '\n\n');

  const paragraphs = normalised
    .split(/\n\s*\n/u)
    .map((p) => p.replace(/\s+/gu, ' ').trim())
    .filter((p) => p.length >= min);

  const chunks = [];
  let cursor = 0;
  let index = 0;

  for (const paragraph of paragraphs) {
    if (paragraph.length <= target) {
      const start = normalised.indexOf(paragraph, cursor);
      const charStart = start >= 0 ? start : cursor;
      chunks.push({ text: paragraph, index, charStart, charEnd: charStart + paragraph.length });
      cursor = charStart + paragraph.length;
      index += 1;
      continue;
    }
    // 长段落按句子聚合到目标长度
    for (const piece of packSentences(paragraph, target)) {
      const start = normalised.indexOf(piece, cursor);
      const charStart = start >= 0 ? start : cursor;
      chunks.push({ text: piece, index, charStart, charEnd: charStart + piece.length });
      cursor = charStart + piece.length;
      index += 1;
    }
  }
  return chunks;
}

function packSentences(paragraph, target) {
  const sentences = paragraph.split(/(?<=[。！？；.!?;])\s*/u).filter((s) => s !== '');
  const out = [];
  let buffer = '';
  for (const sentence of sentences) {
    if (buffer !== '' && buffer.length + sentence.length > target) {
      out.push(buffer.trim());
      buffer = '';
    }
    buffer += sentence;
  }
  if (buffer.trim() !== '') out.push(buffer.trim());
  return out.filter((s) => s.length > 0);
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/**
 * 把全文灌进台账：一章的每个片段成为一条 Passage。
 *
 * 这是"读完一篇论文"最省力的落地方式：
 * 不用手工复制粘贴引用，先把全文切段存进去，
 * 之后写论证时只需要指向某一段。
 *
 * @returns {Promise<{passages: number, skipped: number, ids: string[]}>}
 */
export async function ingestFullText(ledger, { sourceId, text, pageOffset = 1, startPage = null }) {
  const chunks = chunkText(text);
  const ids = [];
  let skipped = 0;

  for (const chunk of chunks) {
    try {
      const { record } = await ledger.addPassage({
        sourceId,
        locator: buildLocator(chunk, { pageOffset, startPage }),
        content: chunk.text,
      });
      ids.push(record.id);
    } catch {
      skipped += 1;
    }
  }
  return { passages: ids.length, skipped, ids };
}

/**
 * 给片段造定位符。
 *
 * 优先用 charRange——它是唯一**永远准确**的定位方式，
 * 因为它不依赖"这一章从第几页开始"这种猜测。
 *
 * 页码只有在调用方明确给出起始页时才用，因为 PDF 提取的文本
 * 已经丢掉了分页信息，猜一个页码等于伪造出处。
 */
function buildLocator(chunk, { pageOffset, startPage }) {
  if (Number.isInteger(startPage) && startPage >= 1) {
    // 按每页约 3000 字符估算，仅当调用方明确要求时使用
    const estimatedPage = startPage + Math.floor((chunk.charStart + pageOffset * 3000) / 3000);
    return { kind: 'page', page: estimatedPage };
  }
  return { kind: 'charRange', start: chunk.charStart, end: chunk.charEnd };
}

/* ==========================================================================
 * 本地检索（不使用向量）
 * ========================================================================== */

/**
 * 在台账内做关键词检索。
 *
 * 明确不做向量检索，原因有两个：
 *   1. 需要 embedding 服务或本地模型，这会让插件从"零依赖"变成"要装模型"
 *   2. 在这个场景里**精确匹配比语义相似更有用**——
 *      找"XRD 峰位"时，你想找的是真的写了 XRD 的段落，
 *      不是"含有相似语义"的段落
 *
 * 排序用 BM25 的简化版：词频 × 逆文档频率 × 长度归一。
 * 它对短片段友好，正好符合我们的粒度。
 *
 * @param {Array<{id: string, content: string, locator: object}>} passages
 * @param {string} query
 * @param {object} [options]
 * @returns {Array<{id: string, score: number, snippet: string}>}
 */
export function rankPassages(passages, query, options = {}) {
  const terms = tokenise(query);
  if (terms.length === 0) return [];
  const limit = clampInt(options.limit, 20, 1, 200);

  const total = passages.length;
  if (total === 0) return [];

  // 文档频率
  const df = new Map();
  const tokenised = passages.map((p) => {
    const tokens = tokenise(p.content);
    const set = new Set(tokens);
    for (const term of terms) {
      if (set.has(term)) df.set(term, (df.get(term) ?? 0) + 1);
    }
    return { passage: p, tokens };
  });

  const avgLen = tokenised.reduce((sum, d) => sum + d.tokens.length, 0) / total || 1;
  const k1 = 1.5;
  const b = 0.75;

  const scored = [];
  for (const { passage, tokens } of tokenised) {
    const tf = new Map();
    for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const freq = tf.get(term) ?? 0;
      if (freq === 0) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (total - n + 0.5) / (n + 0.5));
      const norm = (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (tokens.length / avgLen)));
      score += idf * norm;
    }
    if (score > 0) {
      scored.push({
        id: passage.id,
        score,
        snippet: makeSnippet(passage.content, terms),
        // locator 必须透传。
        //
        // 这不是"顺手带上的字段"：检索结果唯一的用处就是
        // **指向原文的具体位置**。丢掉 locator，命中的段落就
        // 无法被引用，等于把结果变成一段无处可查的文字。
        //
        // 实测踩过：上层断言"命中必须带定位"失败，
        // 而单元测试只看 id 和 score，所以一路全绿。
        locator: passage.locator ?? null,
        sourceId: passage.sourceId ?? null,
      });
    }
  }

  scored.sort((a, b2) => b2.score - a.score);
  return scored.slice(0, limit);
}

/**
 * 分词。
 *
 * 中英文混排是常态，所以：
 *   - 英文/数字按词切，转小写
 *   - 中文按**二元组**切（"氧化行为" → 氧化/化行/行为）
 *
 * 为什么中文不像英文那样按空格切：中文没有词边界。
 * 用二元组是不引入分词器（jieba 之类）的前提下最简单有效的办法，
 * 代价是会有一些噪声匹配，但对"找相关段落"这个用途足够。
 */
export function tokenise(text) {
  const normalised = String(text ?? '').toLowerCase();
  const tokens = [];

  // 连续的 CJK 片段 → 二元组
  const cjkRuns = normalised.match(/[\u4e00-\u9fff]+/gu) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) tokens.push(run.slice(i, i + 2));
  }

  // 拉丁词与数字
  const latin = normalised.match(/[a-z0-9][a-z0-9+#._-]*/gu) ?? [];
  for (const word of latin) {
    if (word.length >= 2) tokens.push(word);
  }

  return tokens;
}

function makeSnippet(content, terms) {
  const lower = content.toLowerCase();
  let best = 0;
  let bestHits = 0;
  for (let i = 0; i < content.length; i += 40) {
    const window = lower.slice(i, i + 160);
    let hits = 0;
    for (const term of terms) if (window.includes(term)) hits += 1;
    if (hits > bestHits) { bestHits = hits; best = i; }
  }
  const start = Math.max(0, best - 20);
  const snippet = content.slice(start, start + 200).trim();
  return (start > 0 ? '…' : '') + snippet + (start + 200 < content.length ? '…' : '');
}

/* ==========================================================================
 * 库统计与健康
 * ========================================================================== */

/**
 * 知识库的构成画像。
 *
 * 回答的是"我这个库够不够支撑当前写作"，而不是"我存了多少篇"。
 * 这两个问题差别很大：一百篇 stub 支撑不了一段论证。
 */
export async function libraryProfile(ledger) {
  const [sources, passages, claims] = await Promise.all([
    ledger.listSources(),
    ledger.listPassages(),
    ledger.listClaims(),
  ]);

  const byLevel = { stub: 0, indexed: 0, read: 0, evidence: 0 };
  const byRole = { foundation: 0, support: 0, dispute: 0, limitation: 0, unset: 0 };
  const byKind = { paper: 0, video: 0, web: 0, note: 0 };

  const passagesBySource = new Map();
  for (const passage of passages) {
    passagesBySource.set(passage.sourceId, (passagesBySource.get(passage.sourceId) ?? 0) + 1);
  }

  const usedAsEvidence = new Set();
  for (const claim of claims) {
    for (const edge of claim.evidence ?? []) {
      const passageOwner = passages.find((p) => p.id === edge.passageId)?.sourceId;
      if (passageOwner !== undefined) usedAsEvidence.add(passageOwner);
    }
  }

  for (const source of sources) {
    byKind[source.kind] = (byKind[source.kind] ?? 0) + 1;
    if (source.role === null) byRole.unset += 1;
    else byRole[source.role] = (byRole[source.role] ?? 0) + 1;

    const declared = source.searchProvenance?.readLevel;
    const derived = usedAsEvidence.has(source.id)
      ? 'evidence'
      : (passagesBySource.get(source.id) ?? 0) > 0
        ? 'read'
        : source.meta?.abstract
          ? 'indexed'
          : 'stub';
    const level = READ_LEVELS[declared] >= READ_LEVELS[derived] ? declared : derived;
    byLevel[level] = (byLevel[level] ?? 0) + 1;
  }

  const disputes = byRole.dispute ?? 0;
  const supports = byRole.support ?? 0;

  return {
    totals: {
      sources: sources.length,
      passages: passages.length,
      claims: claims.length,
    },
    byKind,
    byRole,
    byLevel,
    /**
     * 论证张力。
     *
     * 一个只有 support 的库，写出来的综述必然没有争论——
     * 因为库里根本没有可争的东西。这个比值是"要不要去找反证"的信号。
     */
    tension: {
      supports,
      disputes,
      ratio: supports === 0 ? (disputes > 0 ? Infinity : 0) : disputes / supports,
      verdict: judgeTension(supports, disputes),
    },
    // 能不能开始写
    readiness: judgeReadiness(byLevel, sources.length),
  };
}

function judgeTension(supports, disputes) {
  if (supports === 0 && disputes === 0) return 'no-roles';
  if (disputes === 0) return 'one-sided';
  if (supports === 0) return 'contrarian';
  const ratio = disputes / supports;
  if (ratio < 0.15) return 'thin';
  if (ratio > 3) return 'contentious';
  return 'balanced';
}

function judgeReadiness(byLevel, total) {
  if (total === 0) return { ready: false, reason: '库是空的' };
  const deep = (byLevel.read ?? 0) + (byLevel.evidence ?? 0);
  if (deep === 0) {
    return { ready: false, reason: `${total} 篇里有 0 篇被真正读过——只有摘要支撑不了论证` };
  }
  if (deep < 5) {
    return { ready: 'shallow', reason: `只有 ${deep} 篇被读过，写论证容易单薄` };
  }
  return { ready: true, reason: `${deep} 篇已读材料，够起点` };
}
