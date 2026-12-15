/**
 * Research Desk · 检索适配器
 * ============================================================================
 * 功能一：文献全面检索。
 *
 * ## 为什么自己写而不复用别的插件
 *
 * 已装的学术插件（`@copylee/dsh-academic`）能搜，但它把结果直接交给模型，
 * 不落检索日志。而学术检索缺的恰恰不是"能搜到"——是**能复现**：
 *
 *   评审问"你为什么没纳入某某研究"，
 *   你需要拿出"我用了哪些检索式、在哪个库、哪一天、命中多少、筛掉多少"。
 *
 * 所以这一层的产物不是"一堆文献"，是一份**可复现的检索记录**。
 *
 * ## 设计约束
 *
 * 1. **每个源独立失败**：Crossref 限流不能让整个检索挂掉。
 *    这是学术 API 的常态，不是异常。
 * 2. **不做全量下载**：只取元数据与摘要，正文留给后续按需读取。
 * 3. **每条结果带出处**：`source` 字段记录它来自哪个索引、用什么检索式。
 * 4. **去重必须跨源**：同一篇论文在 OpenAlex/Crossref/arXiv 各有一条，
 *    合并时按 DOI 优先、标题规范化兜底。
 *
 * @module @research-desk/adapters/search
 */

import { isRateLimitError, throttleFor } from './throttle.js';

const USER_AGENT = 'ResearchDesk/0.1 (academic research plugin; +https://github.com/research-desk)';

/**
 * 支持的检索源。
 *
 * 每个源声明自己的能力，因为**它们不等价**：
 * OpenAlex 有摘要倒排索引，Crossref 没有；arXiv 只有当天的 preprint。
 * 上层据此判断"这个结论有没有被某个源覆盖到"。
 */
export const SEARCH_SOURCES = Object.freeze({
  openalex: {
    id: 'openalex',
    title: 'OpenAlex',
    hasAbstract: true,
    hasCitations: true,
    coversArxiv: true,
  },
  crossref: {
    id: 'crossref',
    title: 'Crossref',
    hasAbstract: false,
    hasCitations: true,
    coversArxiv: false,
  },
  arxiv: {
    id: 'arxiv',
    title: 'arXiv',
    hasAbstract: true,
    hasCitations: false,
    coversArxiv: true,
  },
});

export const SEARCH_SOURCE_IDS = Object.freeze(Object.keys(SEARCH_SOURCES));

/**
 * 一次检索的完整记录。
 *
 * 就是 PRISMA 流程图需要的那几个数：
 *   识别（每个库命中多少）→ 去重 → 筛选 → 纳入
 *
 * 少了任何一步，"可复现"就不成立。
 */
export function createSearchLog({ question, queries, sources, at }) {
  return {
    kind: 'search-log',
    schemaVersion: 1,
    id: `qry_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    question: question ?? '',
    at: at ?? new Date().toISOString(),
    queries: Array.isArray(queries) ? queries : [],
    sources: Array.isArray(sources) ? sources : SEARCH_SOURCE_IDS,
    // 每个 (query, source) 的原始命中数，用于 PRISMA 的 identification 行
    hits: {},
    // 去重后的记录数
    afterDedup: 0,
    // 被排除的记录及原因
    excluded: [],
    // 最终纳入的 source id（填进台账的）
    included: [],
  };
}

/**
 * 执行一次多源检索。
 *
 * @param {object} request
 * @param {string} request.query 检索式
 * @param {string[]} [request.sources] 限定源；缺省全部
 * @param {number} [request.limit] 每个源的条数上限（默认 25）
 * @param {number} [request.yearFrom] 起始年
 * @param {number} [request.yearTo] 结束年
 * @param {(msg: string) => void} [request.onProgress]
 * @returns {Promise<{records: object[], log: object, failures: object[]}>}
 */
export async function search(request) {
  const sources = normaliseSources(request.sources);
  const limit = clampLimit(request.limit);
  const log = createSearchLog({
    question: request.question ?? request.query,
    queries: [request.query],
    sources,
  });
  const failures = [];
  const records = [];

  for (const sourceId of sources) {
    const key = `${sourceId}::${request.query}`;
    try {
      const found = await SEARCH_IMPL[sourceId]({
        query: request.query,
        limit,
        yearFrom: request.yearFrom,
        yearTo: request.yearTo,
      });
      log.hits[key] = found.length;
      records.push(...found);
      request.onProgress?.(`${SEARCH_SOURCES[sourceId].title}: ${found.length} 条`);
    } catch (error) {
      // 一个源失败不是整体失败。这是学术 API 的常态：
      // Crossref 会 429，arXiv 会超时，OpenAlex 有日配额。
      log.hits[key] = 0;
      failures.push({ source: sourceId, message: describe(error) });
      request.onProgress?.(`${SEARCH_SOURCES[sourceId].title}: 失败（${describe(error)}）`);
    }
  }

  // ---- 质量过滤 ----
  //
  // 这一步在去重**之前**：先去噪再去重，否则噪声会参与合并判断，
  // 把一条正经记录和一条补充材料合并成一个"有 DOI 有摘要"的怪东西。
  const citable = [];
  const dropped = { nonArticle: 0, offTopic: 0 };
  const droppedSamples = [];

  for (const record of records) {
    if (!isCitableArticle(record)) {
      dropped.nonArticle += 1;
      if (droppedSamples.length < 5) {
        droppedSamples.push({ why: '不是可引论文（补充材料/数据集/勘误等）', title: record.title });
      }
      continue;
    }
    const relevance = isTopicallyRelevant(record, String(request.query ?? ''));
    if (!relevance.relevant) {
      dropped.offTopic += 1;
      if (droppedSamples.length < 5) {
        droppedSamples.push({ why: relevance.reason ?? '主题不符', title: record.title });
      }
      continue;
    }
    citable.push(record);
  }

  const { unique, duplicates } = dedupe(citable);
  log.afterDedup = unique.length;
  log.duplicates = duplicates;
  log.dropped = dropped;

  return {
    records: unique,
    log,
    failures,
    /**
     * 被过滤掉的东西也要报出来。
     *
     * 如果只是静默丢弃，用户会以为"这个主题只有 5 篇文献"，
     * 而实际上是被我们的判据挡掉了 12 篇。过滤必须可见，
     * 否则它就变成了一个看不见的作者。
     */
    filtered: {
      ...dropped,
      samples: droppedSamples,
    },
  };
}

function normaliseSources(input) {
  if (!Array.isArray(input) || input.length === 0) return [...SEARCH_SOURCE_IDS];
  const valid = input.filter((s) => typeof s === 'string' && SEARCH_SOURCES[s] !== undefined);
  return valid.length > 0 ? valid : [...SEARCH_SOURCE_IDS];
}

/* ==========================================================================
 * arXiv id 反推：从付费墙里救出免费全文
 * ========================================================================== */

const ARXIV_DOI_PATTERN = /10\.48550\/arxiv\.(\S+?)(?:v\d+)?$/iu;
const ARXIV_URL_PATTERN = /arxiv\.org\/abs\/([^\s?#/]+)/iu;

/**
 * 从一条 OpenAlex 记录反推它的 arXiv id。
 *
 * ## 为什么这一条很重要
 *
 * 使用者问过"能不能进期刊读内容"。答案是付费墙进不去。
 * **但很多付费墙论文同时有 arXiv 预印本**——那是合法免费的全文。
 *
 * 如果我只记 DOI 就去要全文，会撞墙；
 * 如果我能看出"这篇其实是 arXiv:2103.xxxxx"，就能直接读。
 *
 * ## 两个来源（取自 ai-skill-scholar 的实现）
 *
 * 1. arXiv 向 Crossref 注册的 DOI 惯例：`10.48550/arxiv.XXXX.XXXXX`
 * 2. `primary_location.source.display_name === "arxiv"` 时，
 *    从 `landing_page_url` 里抓 `arxiv.org/abs/<id>`
 *
 * 我原来的实现只看 arXiv 自己返回的记录，**漏掉了"OpenAlex 记录里
 * 藏着 arXiv 版本"这种情况**，于是把可读的论文当成不可读。
 *
 * @param {object} work OpenAlex 原始工作对象
 * @returns {string|null}
 */
export function extractArxivId(work) {
  if (work === null || typeof work !== 'object') return null;

  const doi = String(work?.doi ?? '').toLowerCase();
  const byDoi = ARXIV_DOI_PATTERN.exec(doi);
  if (byDoi !== null) return byDoi[1];

  const location = work?.primary_location ?? {};
  const source = location?.source ?? {};
  if (String(source?.display_name ?? '').toLowerCase() === 'arxiv') {
    const byUrl = ARXIV_URL_PATTERN.exec(String(location?.landing_page_url ?? ''));
    if (byUrl !== null) return byUrl[1];
  }

  return null;
}

/**
 * 把各种 id 形式规范化成 OpenAlex 能接受的形式。
 *
 * 取自 ai-skill-scholar 的 `normalize_paper_id`，它处理 7 种输入。
 * 我原来只认 `W...` 和原样 DOI，**裸 arXiv id 会直接失败**——
 * 而那是最常见的一种输入。
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizePaperId(raw) {
  const value = String(raw ?? '').trim();
  if (value === '') return '';

  // OpenAlex URL → W...
  const openalexUrl = /openalex\.org\/(W\d+)/iu.exec(value);
  if (openalexUrl !== null) return openalexUrl[1].toUpperCase();

  // DOI URL → doi:...
  const doiUrl = /doi\.org\/(10\.[^\s]+)/iu.exec(value);
  if (doiUrl !== null) return `doi:${doiUrl[1]}`;

  // 裸 W-id
  if (/^W\d+$/iu.test(value)) return value.toUpperCase();

  // 已带前缀
  for (const prefix of ['doi:', 'pmid:', 'pmcid:', 'mag:', 'arxiv:']) {
    if (value.toLowerCase().startsWith(prefix)) {
      const tail = value.slice(prefix.length);
      // arXiv id 要转成 arXiv 的 DOI 惯例，否则 OpenAlex 查不到
      if (prefix === 'arxiv:') return `doi:10.48550/arxiv.${tail}`;
      return `${prefix}${tail}`;
    }
  }

  // 裸 DOI
  if (value.startsWith('10.') && value.includes('/')) return `doi:${value}`;

  // 裸 arXiv id → 转成 DOI 惯例
  if (/^(\d{4}\.\d{4,5}(v\d+)?|[a-z-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?)$/iu.test(value)) {
    return `doi:10.48550/arxiv.${value}`;
  }

  return value;
}

/* ==========================================================================
 * 批量解析
 * ========================================================================== */

/**
 * 一次请求解析最多 50 个 OpenAlex id。
 *
 * ## 为什么需要批量
 *
 * 后向引文追溯要解析几十个参考文献。逐个 `GET /works/<id>` 是 N 次请求，
 * 按 5 req/s 算，50 条要 10 秒。用 `filter=openalex_id:A|B|C` 只要 1 次。
 *
 * ## 为什么必须保持顺序
 *
 * 参考文献的顺序是有信息的——它反映作者如何组织文献（先讲什么、后讲什么）。
 * 批量接口返回顺序不保证与原序一致，所以**必须按原 ids 重排**。
 *
 * 这两点都取自 ai-skill-scholar 的 `scholar_citations.py`。
 *
 * @param {string[]} ids OpenAlex 短 id（W...）
 * @param {Function} mapper 把原始对象转成记录的函数
 * @returns {Promise<object[]>} 按输入顺序排列
 */
export async function batchResolveWorks(ids, mapper) {
  const list = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id !== '') : [];
  if (list.length === 0) return [];

  const resolved = new Map();
  const chunkSize = 50;

  for (let index = 0; index < list.length; index += chunkSize) {
    const chunk = list.slice(index, index + chunkSize);
    const shortIds = chunk.map((id) => stripPrefix(id) ?? id);
    const params = new URLSearchParams({
      filter: `openalex_id:${shortIds.join('|')}`,
      'per-page': String(chunk.length),
      select: 'id,doi,title,display_name,publication_year,publication_date,authorships,primary_location,open_access,cited_by_count,abstract_inverted_index,type,language',
    });

    try {
      const body = await getJson(`https://api.openalex.org/works?${params.toString()}`);
      for (const work of Array.isArray(body?.results) ? body.results : []) {
        resolved.set(String(work?.id ?? ''), work);
      }
    } catch (error) {
      // 一个批次失败不该让整次追溯崩掉；失败的条目会被跳过并计数
      resolved.set(`__error__${index}`, { error: describe(error) });
    }
  }

  // 按输入顺序重排，跳过拿不到的
  const out = [];
  for (const rawId of list) {
    const key = rawId.startsWith('https://') ? rawId : `https://openalex.org/${stripPrefix(rawId)}`;
    const work = resolved.get(key);
    if (work === undefined || work?.error !== undefined) continue;
    out.push(mapper === undefined ? work : mapper(work));
  }
  return out;
}

/* ==========================================================================
 * 按期刊系统检索
 * ========================================================================== */

/**
 * 按一份期刊清单逐刊检索，并报告覆盖率。
 *
 * ## 这和外层 `search()` 有什么不同
 *
 * `search()` 是"在三个库里搜这个词"——你得到一堆结果，
 * 但不知道这些结果来自哪几本刊，也不知道漏了哪几本。
 *
 * 这个函数是"我知道该查这 N 本刊，逐个查，报告每本命中多少"。
 * 这是系统综述（PRISMA）要求的可审计检索。
 *
 * ## 为什么逐刊串行而不是并发
 *
 * OpenAlex 与 Crossref 的免鉴权额度都很紧（实测 OpenAlex 会直接返回
 * 429 并提示"共享同一个 IP 的每日免费额度"）。并发会更快撞上限，
 * 一撞上限整个检索就废了。串行 + 小延迟能把清单跑完，
 * 代价是慢——但一次系统检索本来就该花几分钟。
 *
 * ## 失败的处理
 *
 * 单刊失败不中断整批，记录到 `error` 里。
 * 报告里 failed 的数量必须显式呈现——静默跳过会让覆盖率虚高。
 *
 * @param {object} request
 * @param {string} request.query 主题词
 * @param {import('./journals.js').Journal[]} request.journals 期刊清单
 * @param {number} [request.perJournal] 每刊取多少条
 * @param {number} [request.yearFrom]
 * @param {number} [request.yearTo]
 * @param {boolean} [request.titleOnly] 把主题词限定在标题
 * @param {Function} [request.onProgress]
 * @returns {Promise<object>}
 */
export async function searchJournals(request) {
  const journals = Array.isArray(request.journals) ? request.journals : [];
  const perJournal = clampLimit(request.perJournal ?? 50);
  const results = {};
  const records = [];
  const failures = [];
  let index = 0;

  for (const journal of journals) {
    index += 1;
    const issn = journal.issn?.[0];
    if (typeof issn !== 'string' || issn === '') continue;

    request.onProgress?.(`${index}/${journals.length} ${journal.title}`);

    try {
      const found = await searchOpenAlex({
        query: request.query,
        limit: perJournal,
        yearFrom: request.yearFrom,
        yearTo: request.yearTo,
        issn,
        titleOnly: request.titleOnly === true,
      });

      results[issn] = { hits: found.length, error: null, yearRange: yearRangeOf(found) };
      records.push(...found.map((r) => ({ ...r, journalIssn: issn })));
    } catch (error) {
      results[issn] = { hits: 0, error: describe(error), yearRange: null };
      failures.push({ issn, journal: journal.title, message: describe(error) });
    }

    // 间隔由 throttleFor('openalex') 统一管理，不再在这里固定 sleep。
    // 固定 sleep 的问题：同时跑两个检索时，各自的 sleep 加起来仍会超限。
  }

  return { records, results, failures };
}

function yearRangeOf(records) {
  const years = records.map((r) => r.year).filter((y) => Number.isInteger(y));
  if (years.length === 0) return null;
  return { from: Math.min(...years), to: Math.max(...years) };
}

/* ==========================================================================
 * 引文滚雪球
 * ========================================================================== */

/**
 * 从一个种子文献出发，向两个方向滚雪球。
 *
 * ## 为什么必须有这一步
 *
 * 关键词检索只能找到"标题/摘要里出现了这些词"的论文。
 * 而一篇开创性工作可能完全不用这个术语（早年叫法不同），
 * 或者关键词太通用被噪声淹没。这两种情况只有引文追溯能补上。
 *
 * 这是 Cochrane / PRISMA 里的 citation searching，实测端点：
 *
 *   前向（谁引用了它）  OpenAlex filter=cites:W2047637254
 *   后向（它引用了谁）  OpenAlex 作品的 referenced_works 字段
 *
 * ## 为什么前向用 OpenAlex 而不是 Crossref
 *
 * Crossref 的 `is-referenced-by-count` 只给数量，不给列表。
 * OpenAlex 的 `cites:` 过滤器能直接拿到引用了它的工作列表。
 *
 * @param {object} request
 * @param {string} request.seed OpenAlex work id（W 开头）或 DOI
 * @param {'forward'|'backward'|'both'} [request.direction]
 * @param {number} [request.limit]
 * @returns {Promise<object>}
 */
export async function snowball(request) {
  const direction = request.direction ?? 'both';
  const limit = clampLimit(request.limit ?? 50);
  const seed = String(request.seed ?? '').trim();
  if (seed === '') {
    return { ok: false, error: '需要 seed（OpenAlex work id 或 DOI）' };
  }

  const out = { ok: true, seed, forward: [], backward: [], forwardTotal: null, failures: [] };

  // 先解析种子，拿到 OpenAlex id 与它引用的工作
  let workId = seed.startsWith('W') ? seed : null;
  let referencedWorks = [];

  try {
    const url = workId !== null
      ? `https://api.openalex.org/works/${workId}?select=id,doi,title,referenced_works,display_name`
      : `https://api.openalex.org/works/doi:${encodeURIComponent(seed)}?select=id,doi,title,referenced_works,display_name`;
    const body = await getJson(url);
    workId = stripPrefix(body?.id) ?? workId;
    referencedWorks = Array.isArray(body?.referenced_works) ? body.referenced_works : [];
    out.seedTitle = body?.title ?? body?.display_name ?? null;
    out.seedDoi = stripDoi(body?.doi);
  } catch (error) {
    out.failures.push(`解析种子失败：${describe(error)}`);
    return out;
  }

  out.seedId = workId;

  // 前向：谁引用了它
  if (direction === 'forward' || direction === 'both') {
    try {
      const forward = await searchOpenAlex({ limit, cites: workId });
      out.forward = forward;
      out.forwardTotal = forward.length;
    } catch (error) {
      out.failures.push(`前向追溯失败：${describe(error)}`);
    }
  }

  // 后向：它引用了谁
  if (direction === 'backward' || direction === 'both') {
    const ids = referencedWorks.slice(0, limit);
    for (const refId of ids) {
      try {
        const body = await getJson(
          `https://api.openalex.org/works/${stripPrefix(refId)}?select=id,doi,title,display_name,publication_year,authorships,primary_location,cited_by_count,type`
          + '',
        );
        out.backward.push(normaliseRecord({
          sourceId: 'openalex',
          externalId: stripPrefix(body?.id),
          doi: stripDoi(body?.doi),
          title: body?.title ?? body?.display_name ?? '',
          year: body?.publication_year ?? null,
          authors: (body?.authorships ?? []).map((a) => a?.author?.display_name).filter(Boolean),
          venue: body?.primary_location?.source?.display_name ?? null,
          citations: body?.cited_by_count ?? 0,
          type: body?.type ?? null,
        }));
      } catch (error) {
        out.failures.push(`后向 ${refId} 失败：${describe(error)}`);
      }
      // 后向追溯同样走 getJson 的共享限速器，不额外 sleep。
    }
    out.backwardTotal = referencedWorks.length;
  }

  return out;
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 25;
  return Math.max(1, Math.min(200, Math.floor(n)));
}

/* ==========================================================================
 * 各源的实现
 * ========================================================================== */

const SEARCH_IMPL = {
  openalex: searchOpenAlex,
  crossref: searchCrossref,
  arxiv: searchArxiv,
};

/**
 * OpenAlex。
 *
 * 它的摘要不是明文，而是**倒排索引** `{word: [positions]}`——
 * 这是为了省存储。必须还原成文本，否则摘要字段全是空的。
 * 很多实现漏了这一步，结果拿到的是一堆"看起来成功但没摘要"的记录。
 *
 * ## 三个可选过滤维度（实测均可用）
 *
 *   issn       只查某本期刊：filter=primary_location.source.issn:0196-2892
 *              实测 IEEE TGRS → 27852 条
 *   titleOnly  只匹配标题：filter=...title.search:jamming
 *              实测 TGRS 内 jamming → 27 条
 *   cites      引文追溯：filter=cites:W2047637254
 *              实测过滤器被接受（该 id 本身无引用者，返回 count 0）
 *
 * 全部走 `filter`，可以自由组合。这是"按期刊系统检索"的基础。
 */
async function searchOpenAlex({ query, limit, yearFrom, yearTo, issn, titleOnly, cites }) {
  const params = new URLSearchParams({
    // 按期刊或引文检索时不需要全局 search，避免把结果限制在"全文命中"
    ...(typeof query === 'string' && query !== '' && issn === undefined && cites === undefined
      ? { search: query }
      : {}),
    'per-page': String(limit),
    // 只取需要的字段，减少响应体积
    select: 'id,doi,title,display_name,publication_year,publication_date,authorships,primary_location,open_access,cited_by_count,abstract_inverted_index,type,language',
  });

  const filters = [];
  if (Number.isInteger(yearFrom)) filters.push(`from_publication_date:${yearFrom}-01-01`);
  if (Number.isInteger(yearTo)) filters.push(`to_publication_date:${yearTo}-12-31`);

  // 期刊定向：支持传入单个 ISSN
  if (typeof issn === 'string' && issn !== '') {
    filters.push(`primary_location.source.issn:${issn}`);
  }

  // 引文追溯：查"谁引用了这篇"
  if (typeof cites === 'string' && cites !== '') {
    filters.push(`cites:${cites}`);
  }

  // 标题限定：按期刊检索时，把主题词限定在标题，避免正文顺带提及
  if (titleOnly === true && typeof query === 'string' && query !== '') {
    filters.push(`title.search:${query}`);
  }

  if (filters.length > 0) params.set('filter', filters.join(','));

  const body = await getJson(`https://api.openalex.org/works?${params.toString()}`);
  const items = Array.isArray(body?.results) ? body.results : [];

  return items.map((w) => normaliseRecord({
    sourceId: 'openalex',
    externalId: stripPrefix(w?.id),
    doi: stripDoi(w?.doi),
    title: w?.title ?? w?.display_name ?? '',
    year: w?.publication_year ?? null,
    authors: (w?.authorships ?? []).map((a) => a?.author?.display_name).filter(Boolean),
    venue: w?.primary_location?.source?.display_name ?? null,
    abstract: reconstructAbstract(w?.abstract_inverted_index),
    citations: w?.cited_by_count ?? 0,
    oaUrl: w?.open_access?.oa_url ?? null,
    type: w?.type ?? null,
    language: w?.language ?? null,
  }));
}

/** 把倒排索引还原成文本。位次可能不连续，按位次回填。 */
function reconstructAbstract(inverted) {
  if (inverted === null || typeof inverted !== 'object') return '';
  const positions = [];
  for (const [word, indexes] of Object.entries(inverted)) {
    if (!Array.isArray(indexes)) continue;
    for (const i of indexes) {
      if (Number.isInteger(i) && i >= 0) positions.push([i, word]);
    }
  }
  positions.sort((a, b) => a[0] - b[0]);
  return positions.map(([, word]) => word).join(' ').trim();
}

/**
 * Crossref。
 *
 * 它非常容易 429。处理方式是**一次退避重试**，不是无限重试：
 * 检索是交互式操作，让人等 30 秒不如快速返回"这个源这次没响应"，
 * 其他源的结果仍然可用。
 */
async function searchCrossref({ query, limit, yearFrom, yearTo, issn }) {
  const params = new URLSearchParams({
    rows: String(limit),
    select: 'DOI,title,author,issued,container-title,abstract,is-referenced-by-count,type,URL',
  });

  // 按期刊检索时不用 bibliographic 查询，否则会把"刊内全部文章"限制成
  // "全库里匹配这些词的文章"，反而漏掉刊内的重要工作。
  // 这是系统综述里 handsearching 的做法：先取全刊，再逐条筛。
  if (typeof issn === 'string' && issn !== '') {
    params.set('filter', '');
  } else if (typeof query === 'string' && query !== '') {
    params.set('query.bibliographic', query);
  }

  const filters = [];
  if (Number.isInteger(yearFrom)) filters.push(`from-pub-date:${yearFrom}-01-01`);
  if (Number.isInteger(yearTo)) filters.push(`until-pub-date:${yearTo}-12-31`);
  // 期刊定向（实测 filter=issn:0196-2892 → 27774 条）
  if (typeof issn === 'string' && issn !== '') filters.push(`issn:${issn}`);
  if (filters.length > 0) params.set('filter', filters.join(','));
  else params.delete('filter');

  const url = `https://api.crossref.org/works?${params.toString()}`;
  let body;
  try {
    body = await getJson(url);
  } catch (error) {
    if (!String(error?.message ?? '').includes('429')) throw error;
    await sleep(1200);
    body = await getJson(url);
  }

  const items = Array.isArray(body?.message?.items) ? body.message.items : [];
  return items.map((it) => normaliseRecord({
    sourceId: 'crossref',
    externalId: it?.DOI ?? '',
    doi: normaliseDoi(it?.DOI),
    title: Array.isArray(it?.title) ? (it.title[0] ?? '') : (it?.title ?? ''),
    year: pickYear(it?.issued),
    authors: (it?.author ?? []).map(formatCrossrefAuthor).filter(Boolean),
    venue: Array.isArray(it?.['container-title']) ? (it['container-title'][0] ?? null) : null,
    abstract: stripJats(it?.abstract),
    citations: it?.['is-referenced-by-count'] ?? 0,
    oaUrl: null,
    type: it?.type ?? null,
    language: null,
  }));
}

function pickYear(issued) {
  const parts = issued?.['date-parts'];
  if (!Array.isArray(parts) || !Array.isArray(parts[0])) return null;
  const year = parts[0][0];
  return Number.isInteger(year) ? year : null;
}

function formatCrossrefAuthor(author) {
  if (author === null || typeof author !== 'object') return '';
  if (typeof author.family === 'string' && author.family !== '') {
    return typeof author.given === 'string' && author.given !== ''
      ? `${author.family}, ${author.given}`
      : author.family;
  }
  return typeof author.name === 'string' ? author.name : '';
}

/** Crossref 的摘要带 JATS 标签，要剥掉，否则会污染后续处理。 */
function stripJats(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * arXiv。
 *
 * 返回 Atom XML，用正则提取而不是引入 XML 解析器：
 * 这个响应结构十年没变，为它加一个依赖不值得。
 * 但**必须处理命名空间前缀的两种写法**（带 arxiv: 和不带），
 * 否则换一个镜像就全空。
 */
async function searchArxiv({ query, limit, yearFrom, yearTo }) {
  // arXiv 的检索语法：all: 表示全字段
  const search = encodeURIComponent(`all:${query}`);
  const url = `http://export.arxiv.org/api/query?search_query=${search}&start=0&max_results=${limit}&sortBy=relevance`;
  const xml = await getText(url);

  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gu)].map((m) => m[1]);
  return entries.map((raw) => {
    const published = tag(raw, 'published');
    const year = published === '' ? null : Number.parseInt(published.slice(0, 4), 10);
    const authors = [...raw.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/gu)]
      .map((m) => decodeXml(m[1]).trim())
      .filter(Boolean);
    return normaliseRecord({
      sourceId: 'arxiv',
      externalId: tag(raw, 'id'),
      doi: normaliseDoi(tag(raw, 'doi')),
      title: collapse(tag(raw, 'title')),
      year: Number.isInteger(year) ? year : null,
      authors,
      venue: 'arXiv',
      abstract: collapse(tag(raw, 'summary')),
      citations: 0,
      oaUrl: tag(raw, 'id'),
      type: 'preprint',
      language: 'en',
    });
  }).filter((r) => {
    // arXiv 没有年份过滤参数，所以服务端拿回来后在本地过滤
    if (Number.isInteger(yearFrom) && r.year !== null && r.year < yearFrom) return false;
    if (Number.isInteger(yearTo) && r.year !== null && r.year > yearTo) return false;
    return true;
  });
}

/** 取一个标签的内容，兼容带不带命名空间前缀两种写法。 */
function tag(raw, name) {
  const re = new RegExp(`<(?:[\\w]+:)?${name}[^>]*>([\\s\\S]*?)</(?:[\\w]+:)?${name}>`, 'u');
  const match = re.exec(raw);
  return match === null ? '' : decodeXml(match[1]).trim();
}

function decodeXml(text) {
  return text
    .replace(/&lt;/gu, '<').replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"').replace(/&apos;/gu, "'")
    .replace(/&amp;/gu, '&');
}

function collapse(text) {
  return text.replace(/\s+/gu, ' ').trim();
}

/* ==========================================================================
 * 归一化与去重
 * ========================================================================== */

/**
 * 把各源的形状统一成一种记录。
 *
 * `sourceId` 与 `externalId` 必须保留：它们回答"这条记录是从哪查来的"，
 * 是 PRISMA 日志与后续核验的基础。合并去重之后也不能丢。
 */
function normaliseRecord(input) {
  return {
    source: input.sourceId,
    externalId: input.externalId ?? '',
    doi: input.doi ?? '',
    title: collapse(input.title ?? ''),
    year: Number.isInteger(input.year) ? input.year : null,
    authors: Array.isArray(input.authors) ? input.authors : [],
    venue: input.venue ?? null,
    abstract: input.abstract ?? '',
    citations: Number.isFinite(input.citations) ? input.citations : 0,
    oaUrl: input.oaUrl ?? null,
    type: input.type ?? null,
    language: input.language ?? null,
    // 这条记录在哪些源里出现过。合并后仍要能回答"它被几个库收录"，
    // 这对判断一篇文献的重要性有实际意义。
    foundIn: [input.sourceId],
  };
}

function stripPrefix(value) {
  return typeof value === 'string' ? value.replace(/^https?:\/\/openalex\.org\//u, '') : '';
}

function stripDoi(value) {
  return typeof value === 'string' ? value.replace(/^https?:\/\/doi\.org\//u, '') : '';
}

function normaliseDoi(value) {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//iu, '')
    .replace(/^doi:\s*/iu, '')
    .toLowerCase();
}

/* ==========================================================================
 * 结果质量过滤
 *
 * ## 为什么必须有这一层
 *
 * 真实检索"perovskite solar cell thermal stability"之后人工核对，
 * 发现两类无用结果混在里面：
 *
 *   1. **补充材料记录**。Crossref 会把论文的 supporting information
 *      单独注册成一条 DOI（`10.1021/acsami.4c08538.s001`），
 *      它没有作者、没有摘要，点进去是一堆数据表。
 *      10 条结果里有 5 条是这种东西。
 *
 *   2. **词面命中但主题无关**。搜"perovskite solar cell"，
 *      arXiv 把"SEP environment in the inner heliosphere from
 *      Solar Orbiter and Parker Solar Probe"也放进来了——
 *      因为标题里有 "solar"，但那是太阳物理学，不是太阳能电池。
 *
 * "返回了 N 条"不等于"返回了 N 条有用的"。
 * 如果不在这里挡住，用户要么被噪声淹没，要么把它当成检索到了。
 * ========================================================================== */

/** 补充材料/数据集/勘误这类"不是论文本身"的 DOI 后缀。
 *
 * 注意 `[ce]\d{1,3}` 只匹配**单字母加数字**的短后缀（如 `.s001`、`.c12`），
 * 且有锚定 `$`。这是有意的：不加锚定会把
 * `10.1039/c9ce01234e` 这种正常 DOI 里的 `c9ce` 也判成补充材料。
 */
const NON_ARTICLE_DOI = /\.(s\d{1,3}|c\d{1,3}|e\d{1,3}|suppl|supp|fig\d*|tab\d*)$/iu;

/**
 * Crossref 里**确定不是研究性作品**的类型。
 *
 * ## 这个名单必须很短，而且只收"确定不是"
 *
 * 实测教训：最初把 `other` 也放了进来，结果挡掉了两篇真实的书籍章节：
 *
 *   type="other"  doi="10.1002/9780470599730.ch37"
 *   → "Grain Growth during Sintering of Nanosized Particles"
 *
 * Crossref 里大量**书籍章节**被标成 `other`——这是 Crossref 的分类不足，
 * 不是"这篇不是论文"。用它做过滤等于按出版商的数据质量来丢文献。
 *
 * 原则：**名单只收"任何情况下都不该出现在文献综述里"的类型**。
 * 拿不准的一律放行——漏掉一篇的表现是"少一条"，用户能察觉；
 * 误删一篇的表现是"这篇不存在"，用户无法察觉。
 */
const NON_ARTICLE_TYPES = new Set([
  'component',      // Crossref 的补充材料/部件
  'dataset',
  'peer-review',
  'grant',
  'journal-issue',
  'journal-volume',
  'journal',
  'book-series',    // 丛书本身，不是其中某一章
  'proceedings',    // 会议录整体
  'standard',
]);

/**
 * 剔除"不是一篇可引论文"的记录。
 *
 * 判据都是客观的（DOI 形态、类型字段），不涉及"这篇好不好"。
 * 后者不该由代码判断。
 */
export function isCitableArticle(record) {
  const doi = normaliseDoi(record?.doi ?? '');
  if (doi !== '' && NON_ARTICLE_DOI.test(doi)) return false;

  const type = String(record?.type ?? '').toLowerCase();
  if (type !== '' && NON_ARTICLE_TYPES.has(type)) return false;

  // 标题为空或只像编号的，不是可引条目
  const title = String(record?.title ?? '').trim();
  if (title === '' || /^[\d\s._-]+$/u.test(title)) return false;

  return true;
}

/**
 * 判断一条记录和查询是否**主题相关**。
 *
 * ## 做法为什么这么保守
 *
 * 只做一件事：查询里的实词应该在标题或摘要里出现。
 * 这能挡住"因为一个 solar 就混进来"的情况，又不会误伤
 * 用了同义词或缩写的正常结果。
 *
 * ## 中文必须单独处理
 *
 * 英文按空格分词就够了。中文没有空格，整句会被当成一个词，
 * 结果所有中文查询都判"不相关"——实测就是这样：
 * "钙钛矿太阳能电池热稳定性" 被当成一个 11 字的词，
 * 标题里当然不会原样出现。
 *
 * 所以中文用**二字组（bigram）**：把"钙钛矿太阳能电池"
 * 拆成 钙钛/钛矿/矿太/太阳/阳能/能电/电池。
 * 只要有一定比例的二字组命中，就算相关。
 * 这和 library.js 里的检索用同一套做法，保持一致。
 *
 * @param {object} record
 * @param {string} query
 * @returns {{relevant: boolean, reason?: string}}
 */
export function isTopicallyRelevant(record, query) {
  const raw = String(query ?? '');
  if (raw.trim() === '') return { relevant: true };

  const haystack = `${record?.title ?? ''} ${record?.abstract ?? ''}`.toLowerCase();
  if (haystack.trim() === '') return { relevant: true }; // 没内容可判，不拦

  // ---- 中文：二字组匹配 ----
  const chineseRuns = raw.match(/[\u4e00-\u9fff]{2,}/gu) ?? [];
  if (chineseRuns.length > 0) {
    const grams = new Set();
    for (const run of chineseRuns) {
      for (let i = 0; i + 1 < run.length; i += 1) grams.add(run.slice(i, i + 2));
    }
    const list = [...grams];
    const hit = list.filter((g) => haystack.includes(g));
    // 命中一半以上二字组即算相关。
    // 阈值不能是"全部"：多一个修饰词就会掉到阈值外。
    const ratio = list.length === 0 ? 0 : hit.length / list.length;
    if (ratio >= 0.5) return { relevant: true };
    return {
      relevant: false,
      reason: `中文主题词命中不足（${hit.length}/${list.length} 个二字组）`,
    };
  }

  // ---- 英文：按词 ----
  const terms = contentWords(raw);
  if (terms.length === 0) return { relevant: true };

  const significant = terms.filter((t) => t.length >= 5);
  if (significant.length === 0) {
    const shortMatched = terms.filter((t) => haystack.includes(t));
    return shortMatched.length >= Math.ceil(terms.length / 2)
      ? { relevant: true }
      : { relevant: false, reason: '没有命中查询中的实词' };
  }

  // 核心规则：**第一个显著实词（通常是主题词）必须命中**。
  //
  // 实测例子：搜 "perovskite solar cell thermal stability"，
  // 太阳风那篇命中了 "solar"，但没命中 "perovskite"。
  // 要求主题词命中就能挡住它，而不需要判断"哪个词更重要"。
  const primary = significant[0];
  if (haystack.includes(primary)) return { relevant: true };

  // 主题词没命中，但其他显著词命中够多，也放过
  const matched = significant.filter((t) => haystack.includes(t));
  if (matched.length >= Math.ceil(significant.length / 2)) return { relevant: true };

  return {
    relevant: false,
    reason: `标题与摘要都没有出现主题词「${primary}」`,
  };
}

/** 取查询里的实词（去掉常见虚词与单字）。 */
function contentWords(query) {
  const STOP = new Set([
    'the', 'a', 'an', 'of', 'for', 'and', 'or', 'in', 'on', 'at', 'to', 'with',
    'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
    '研究', '分析', '方法', '基于', '及其', '一种', '关于', '的', '和', '与', '及',
  ]);
  return String(query ?? '')
    .toLowerCase()
    .split(/[\s,;.!?()[\]{}:、"“”'’/\\|-]+/u)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

/**
 * 跨源去重。
 *
 * 三级判据，从严到宽：
 *   1. DOI 相同 → 同一篇（DOI 是唯一标识，不用再猜）
 *   2. 无 DOI 但有 arXiv id → 同一篇
 *   3. 标题规范化后相同 + 年份差 ≤1 → 大概率同一篇
 *
 * 第 3 条故意保留"年份差 1"的容差：preprint 与正式发表常差一年，
 * 而它们确实是同一项工作。宁可合并（会丢一个版本号），
 * 也不要同一篇论文在台账里出现两次——后者会让"已有 N 项研究支持"
 * 这个判断直接虚高。
 *
 * @returns {{unique: object[], duplicates: number}}
 */
export function dedupe(records) {
  const byKey = new Map();
  let duplicates = 0;

  for (const record of records) {
    const key = dedupeKey(record);
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, { ...record });
      continue;
    }
    duplicates += 1;
    mergeInto(existing, record);
  }

  // 标题兜底：没有 DOI 的记录用规范化标题再合并一次
  const byTitle = new Map();
  for (const record of byKey.values()) {
    const key = titleKey(record);
    if (key === '') {
      // 没有可用标题的记录单独保留，不能因为无标题就丢掉
      byTitle.set(`_noid_${record.externalId || Math.random()}`, record);
      continue;
    }
    const existing = byTitle.get(key);
    if (existing === undefined) {
      byTitle.set(key, record);
      continue;
    }
    if (Math.abs((existing.year ?? 0) - (record.year ?? 0)) <= 1 || existing.year === null || record.year === null) {
      duplicates += 1;
      mergeInto(existing, record);
    } else {
      byTitle.set(`${key}#${record.year}`, record);
    }
  }

  return { unique: [...byTitle.values()], duplicates };
}

function dedupeKey(record) {
  if (record.doi !== '') return `doi:${record.doi}`;
  if (record.source === 'arxiv' && record.externalId !== '') return `arxiv:${record.externalId}`;
  return `src:${record.source}:${record.externalId || record.title}`;
}

/** 标题规范化：去标点、去空白、转小写。 */
function titleKey(record) {
  return String(record.title ?? '')
    .toLowerCase()
    .replace(/[\s\u3000]+/gu, '')
    .replace(/[·・,.;:!?'"()[\]{}\-–—_/\\]/gu, '')
    .trim();
}

/** 合并：保留更完整的元数据，并记下它出现在哪些源。 */
function mergeInto(target, incoming) {
  for (const source of incoming.foundIn ?? []) {
    if (!target.foundIn.includes(source)) target.foundIn.push(source);
  }
  if (target.abstract === '' && incoming.abstract !== '') target.abstract = incoming.abstract;
  if (target.doi === '' && incoming.doi !== '') target.doi = incoming.doi;
  if (target.year === null && incoming.year !== null) target.year = incoming.year;
  if (target.venue === null && incoming.venue !== null) target.venue = incoming.venue;
  if (target.oaUrl === null && incoming.oaUrl !== null) target.oaUrl = incoming.oaUrl;
  if (target.authors.length === 0 && incoming.authors.length > 0) target.authors = incoming.authors;
  if ((incoming.citations ?? 0) > (target.citations ?? 0)) target.citations = incoming.citations;
  if ((incoming.title ?? '').length > (target.title ?? '').length) target.title = incoming.title;
}

/* ==========================================================================
 * HTTP
 * ========================================================================== */

/**
 * 从 URL 判断是哪个 API，用于选择限速器。
 *
 * 为什么按 URL 而不是让每个调用方传参：`getJson` 是这一层唯一的出口，
 * 在这里判断能保证**所有**打某个 API 的请求都共用同一个限速器。
 * 让调用方各自管，一定会漏。
 */
function apiIdOf(url) {
  if (url.includes('api.openalex.org')) return 'openalex';
  if (url.includes('api.crossref.org')) return 'crossref';
  if (url.includes('arxiv.org')) return 'arxiv';
  return 'default';
}

async function getJson(url) {
  const throttle = throttleFor(apiIdOf(url));
  await throttle.acquire();
  try {
    const response = await fetchWithRetry(url, 'application/json');
    throttle.onSuccess();
    return JSON.parse(response);
  } catch (error) {
    // 撞限流就进入退避窗口，后续请求会自动排队等它过去。
    //
    // 这与"失败后重试一次"是互补的：重试解决抖动，
    // 退避解决"对端真的在限流我"。
    if (isRateLimitError(error)) throttle.onRateLimit();
    throw error;
  }
}

/** 供诊断：报告当前各 API 的限速状态。 */
export function throttleStatus() {
  const out = {};
  for (const apiId of ['openalex', 'crossref', 'arxiv']) {
    out[apiId] = throttleFor(apiId).state();
  }
  return out;
}

async function getText(url) {
  return fetchWithRetry(url, 'application/atom+xml');
}

/**
 * 带一次重试的 GET。
 *
 * 重试只针对 5xx 与网络错误——4xx 重试没有意义（尤其是 429 已经在
 * 调用方单独处理过）。超时设 20 秒：学术 API 在负载高时会慢，
 * 但让人等一分钟不如快速失败。
 */
async function fetchWithRetry(url, accept, attempt = 0) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      signal: controller.signal,
    });
    if (response.status === 429) {
      const error = new Error('HTTP 429 rate limited');
      error.status = 429;
      throw error;
    }
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status} ${response.statusText}`);
      error.status = response.status;
      throw error;
    }
    return await response.text();
  } catch (error) {
    const retryable = attempt === 0 && (error?.status === undefined || error.status >= 500 || error.name === 'AbortError');
    if (retryable) {
      await sleep(600);
      return fetchWithRetry(url, accept, attempt + 1);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function describe(error) {
  if (error === null || error === undefined) return 'unknown error';
  if (error.name === 'AbortError') return 'timeout';
  return String(error.message ?? error).slice(0, 160);
}
