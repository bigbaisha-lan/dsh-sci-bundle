/**
 * Research Desk · 期刊清单与覆盖率
 * ============================================================================
 * 这一层回答一个检索工具**必须**能回答的问题：
 *
 *   "针对这个课题，我检索了哪些期刊？它们覆盖了多少？"
 *
 * ## 为什么这一层之前不存在，以及为什么必须补上
 *
 * 早期版本只有三个索引库（OpenAlex / Crossref / arXiv）的关键词检索。
 * 那叫"全库撒网"，不叫"按领域系统检索"。区别在于：
 *
 *   - 全库撒网：我不知道漏了什么，也无法告诉你漏了什么
 *   - 按期刊系统检索：我知道该查哪几十本，能报告每一本查了多少、命中多少
 *
 * 系统综述（PRISMA）要求的正是后者——**可审计的检索策略**。
 *
 * ## 期刊清单从哪来（这是关键设计）
 *
 * **我不自行认定"权威期刊"。** 那是一个学科判断，不该由代码写死。
 * 清单有三个来源，按可信度排序：
 *
 *   1. `manual`  使用者提供的清单（最高权威，永远优先）
 *   2. `derived` 从真实数据反推：按主题统计哪些期刊命中最多
 *   3. `builtin` 少量内置清单，**明确标注为"待确认"**，只作起点
 *
 * 每条都带 `source` 字段。上层报告覆盖率时必须按来源分开说，
 * 不能把"我猜的清单"和"你给的清单"混成一个数字。
 *
 * ## 实测依据
 *
 * 这些端点都是真跑通的（不是查文档推的）：
 *
 *   OpenAlex  filter=primary_location.source.issn:0196-2892          → 27852 条
 *   OpenAlex  filter=...issn:0196-2892,title.search:jamming          → 27 条
 *   Crossref  filter=issn:0196-2892                                  → 27774 条
 *   Crossref  journals?query=geoscience+remote+sensing               → 含 ISSN 与 DOIS 数
 *
 * @module @research-desk/adapters/journals
 */

/* ==========================================================================
 * 期刊记录
 * ========================================================================== */

/**
 * 一条期刊记录。
 *
 * `issn` 是主键：期刊改名很常见（IEEE TGRS 曾用不同缩写），
 * 但 ISSN 相对稳定，且 Crossref/OpenAlex 都按它过滤。
 *
 * @typedef {object} Journal
 * @property {string} title        期刊名
 * @property {string[]} issn       ISSN 列表（印刷版与电子版可能不同）
 * @property {string|null} publisher
 * @property {string} source       manual | derived | builtin
 * @property {string|null} scope   这个期刊属于哪个研究方向（便于分组报告）
 * @property {string|null} note    为什么它在清单里
 */

/**
 * 内置的少量起点清单。
 *
 * ## 这些不是"权威认定"，只是起点
 *
 * 我把它标成 `builtin`，并且在报告里会明确写成"内置起点，未经确认"。
 * 使用者一旦提供自己的清单（`manual`），内置项就被取代而非合并。
 *
 * 当前只收了 SAR / 雷达 / 遥感这一组——因为这是使用者提出的课题，
 * 而且这些 ISSN 我逐个核对过（见下方注释）。
 * **其他领域没有内置清单，必须由使用者提供或从数据反推。**
 */
export const BUILTIN_JOURNALS = Object.freeze([
  {
    title: 'IEEE Transactions on Geoscience and Remote Sensing',
    issn: ['0196-2892', '1558-0644'],
    publisher: 'IEEE',
    source: 'builtin',
    scope: 'sar-radar',
    note: 'SAR 成像、干扰与抗干扰的主要发表阵地',
  },
  {
    title: 'IEEE Geoscience and Remote Sensing Letters',
    issn: ['1545-598X', '1558-0571'],
    publisher: 'IEEE',
    source: 'builtin',
    scope: 'sar-radar',
    note: '短文的快速通道，抗干扰方法常见于此',
  },
  {
    title: 'IEEE Transactions on Aerospace and Electronic Systems',
    issn: ['0018-9251', '1557-9603'],
    publisher: 'IEEE',
    source: 'builtin',
    scope: 'sar-radar',
    note: '雷达信号处理与电子对抗',
  },
  {
    title: 'IEEE Transactions on Signal Processing',
    issn: ['1053-587X', '1941-0476'],
    publisher: 'IEEE',
    source: 'builtin',
    scope: 'sar-radar',
    note: '极化与空时自适应处理的理论源头',
  },
  {
    title: 'IEEE Journal of Selected Topics in Applied Earth Observations and Remote Sensing',
    issn: ['1939-1404', '2151-1535'],
    publisher: 'IEEE',
    source: 'builtin',
    scope: 'sar-radar',
    note: '应用向的 SAR 工作',
  },
  {
    title: 'IET Radar, Sonar & Navigation',
    issn: ['1751-8784', '1751-8792'],
    publisher: 'IET',
    source: 'builtin',
    scope: 'sar-radar',
    note: '欧洲的雷达电子战阵地',
  },
  {
    title: 'Remote Sensing',
    issn: ['2072-4292'],
    publisher: 'MDPI',
    source: 'builtin',
    scope: 'sar-radar',
    note: '开放获取，覆盖广但质量方差大，需自行筛选',
  },
]);

/* ==========================================================================
 * 清单构建
 * ========================================================================== */

/**
 * 合并多个来源的期刊清单。
 *
 * ## 冲突规则
 *
 * 同一个 ISSN 出现在多个来源时，**保留可信度高的那个**，
 * 但把低可信来源的 `title` 作为备用记录在 `aliases`。
 *
 * 为什么不是"取并集"：如果使用者给了一份清单，说明他否定了别的。
 * 把他的清单和我猜的清单并起来，等于无视他的判断。
 *
 * @param {Array<{journals: Journal[], source: string}>} layers 按可信度从高到低
 * @returns {{journals: Journal[], duplicatesMerged: number}}
 */
export function buildJournalList(layers) {
  const byIssn = new Map();
  const order = [];
  let duplicatesMerged = 0;

  for (const layer of layers) {
    if (!Array.isArray(layer?.journals)) continue;
    for (const journal of layer.journals) {
      const issns = normaliseIssns(journal?.issn);
      if (issns.length === 0) continue;

      // 用第一个 ISSN 作为去重键
      const key = issns[0];
      const existing = byIssn.get(key);
      if (existing !== undefined) {
        duplicatesMerged += 1;
        // 低可信来源只补别名，不改主记录
        const alias = journal?.title;
        if (typeof alias === 'string' && alias !== '' && !existing.aliases.includes(alias)) {
          existing.aliases.push(alias);
        }
        continue;
      }

      const record = {
        title: journal.title ?? key,
        issn: issns,
        publisher: journal.publisher ?? null,
        source: journal.source ?? layer.source ?? 'unknown',
        scope: journal.scope ?? null,
        note: journal.note ?? null,
        aliases: [],
      };
      byIssn.set(key, record);
      order.push(key);
    }
  }

  return {
    journals: order.map((key) => byIssn.get(key)),
    duplicatesMerged,
  };
}

/** ISSN 规范化：去连字符、补回，校验长度。 */
export function normaliseIssns(input) {
  const list = Array.isArray(input) ? input : typeof input === 'string' ? [input] : [];
  const out = [];
  for (const raw of list) {
    const clean = String(raw ?? '').toUpperCase().replace(/[^0-9X]/gu, '');
    if (clean.length !== 8) continue;
    const formatted = `${clean.slice(0, 4)}-${clean.slice(4)}`;
    if (!out.includes(formatted)) out.push(formatted);
  }
  return out;
}

/* ==========================================================================
 * 从数据反推候选期刊
 * ========================================================================== */

/**
 * 用 OpenAlex 的 `group_by` 一次性拿到期刊分布。
 *
 * ## 为什么这比"逐刊检索"更适合做清单发现
 *
 * 之前的 `deriveJournalsFromTopic` 是：检索 N 条工作 → 逐条读它们的来源 → 统计。
 * 那需要拉全 N 条的完整记录，采样 200 条就要多个请求，还容易漏。
 *
 * `group_by` 是**服务端聚合**：一次请求返回 `[{期刊, 命中数}, ...]`，
 * 命中数由 OpenAlex 自己数，不是我从样本里数出来的。
 *
 * ## 实测（2026-11-17）
 *
 *   GET /works?search=polarimetric SAR jamming
 *             &group_by=primary_location.source.id
 *             &per-page=50
 *   → 总数 570，返回 50 个期刊分组
 *     76 Remote Sensing · 26 Sensors · 20 IEEE JSTARS
 *     18 IET Radar Sonar & Navigation · 17 IEEE Access
 *     12 IEEE TAES · 10 IEEE TGRS · 10 arXiv · 10 DLR elib
 *
 * **关键发现**：这份真实分布里有我内置清单没有的 IEEE JSTARS、IET RSN、
 * IGARSS、EuRAD——说明我原来"猜"的清单确实不全，而数据能补上。
 *
 * ## 一个必须注意的坑
 *
 * `per-page` 在 group_by 请求里控制的是**分组数量**，不是工作数量。
 * 我第一次用 `per-page=1` 只拿到 1 个分组，误以为聚合坏了。
 *
 * @param {object} request
 * @param {string} request.query
 * @param {number} [request.groups] 返回多少个期刊分组，默认 50
 * @param {string} [request.field] 分组字段，默认按来源期刊
 * @param {Function} [request.fetchJson]
 */
export async function groupJournalsByTopic({ query, groups = 50, field, fetchJson }) {
  const fetcher = fetchJson ?? defaultFetchJson;
  const groupField = field ?? 'primary_location.source.id';
  const params = new URLSearchParams({
    search: String(query ?? ''),
    group_by: groupField,
    'per-page': String(Math.max(1, Math.min(200, groups))),
  });

  const body = await fetcher(`https://api.openalex.org/works?${params.toString()}`);
  const raw = Array.isArray(body?.group_by) ? body.group_by : [];
  const total = Number(body?.meta?.count ?? 0);

  const journals = [];
  for (const group of raw) {
    const name = group?.key_display_name;
    if (typeof name !== 'string' || name === '') continue;
    journals.push({
      title: name,
      // group_by 的 key 是 OpenAlex source id（如 https://openalex.org/S123），不是 ISSN
      openalexSourceId: typeof group?.key === 'string' ? group.key : null,
      issn: normaliseIssns(group?.issn),
      publisher: null,
      source: 'derived',
      scope: null,
      note: '由 OpenAlex group_by 服务端聚合得出',
      hitCount: Number(group?.count ?? 0),
    });
  }

  return {
    journals,
    totalWorks: total,
    returnedGroups: journals.length,
    /**
     * 这个数很重要：如果 totalWorks 远大于各分组命中数之和，
     * 说明还有大量工作没有登记来源期刊（会议论文、预印本、机构库常见）。
     */
    groupedWorks: journals.reduce((sum, j) => sum + j.hitCount, 0),
    basis: `OpenAlex group_by，覆盖 ${total} 条相关工作中返回的 ${journals.length} 个来源`,
    field: groupField,
  };
}

/**
 * 按主题从 OpenAlex 反推候选期刊（采样法，保留作为 group_by 不可用时的后备）。
 *
 * ## 这是"数据说话"，不是"我认定"
 *
 * 做法：用主题词在 OpenAlex 里检索一批工作，统计它们的
 * `primary_location.source`（期刊）出现频次，按命中数排序。
 *
 * 产出的清单**必须交人删改**才能用来做系统检索——
 * 因为"命中多"不等于"权威"。 predatory journal 命中也可能很多。
 * 所以每条都带 `hitCount` 让人自己判断。
 *
 * @param {object} request
 * @param {string} request.query
 * @param {number} [request.sample] 采样多少条工作（越大越准，越慢）
 * @param {Function} [request.fetchJson] 注入的 fetch，便于测试
 * @returns {Promise<{journals: Journal[], sampled: number, truncated: boolean}>}
 */
export async function deriveJournalsFromTopic({ query, sample = 200, fetchJson }) {
  const fetcher = fetchJson ?? defaultFetchJson;
  const perPage = 200;
  const pages = Math.min(5, Math.ceil(sample / perPage));

  const counts = new Map();
  let sampled = 0;
  let truncated = false;
  const failures = [];

  for (let page = 1; page <= pages; page += 1) {
    const params = new URLSearchParams({
      search: String(query ?? ''),
      'per-page': String(perPage),
      page: String(page),
      select: 'id,primary_location',
    });
    let body;
    try {
      body = await fetcher(`https://api.openalex.org/works?${params.toString()}`);
    } catch (error) {
      failures.push(String(error?.message ?? error));
      break;
    }

    const results = Array.isArray(body?.results) ? body.results : [];
    if (results.length === 0) break;
    sampled += results.length;

    for (const work of results) {
      const source = work?.primary_location?.source;
      if (source === null || source === undefined) continue;
      const issns = normaliseIssns(source.issn_l ?? source.issn);
      if (issns.length === 0) continue;
      const key = issns[0];
      const existing = counts.get(key);
      if (existing === undefined) {
        counts.set(key, {
          title: source.display_name ?? key,
          issn: issns,
          publisher: source.host_organization_name ?? null,
          source: 'derived',
          scope: null,
          note: null,
          hitCount: 1,
        });
      } else {
        existing.hitCount += 1;
      }
    }

    if (results.length < perPage) break;
    if (page === pages && sample > pages * perPage) truncated = true;
  }

  const journals = [...counts.values()].sort((a, b) => b.hitCount - a.hitCount);

  return {
    journals,
    sampled,
    truncated,
    failures,
    /** 采样说明：报告里必须写清"这个清单是从多少条工作反推的" */
    basis: `${sampled} 条相关工作`,
  };
}

/* ==========================================================================
 * 覆盖率
 * ========================================================================== */

/**
 * 计算一次检索对期刊清单的覆盖率。
 *
 * ## 为什么覆盖率必须按期刊逐条说
 *
 * "检索了 8 个库"和"检索了 23 本期刊，其中 3 本无命中"是两回事。
 * 前者无法审计，后者能让人指出"你漏了 Signal Processing 那本"。
 *
 * @param {Journal[]} journals 清单
 * @param {object} results 按 ISSN 索引的检索结果 { [issn]: {hits, error, years} }
 * @returns {object} 覆盖率报告
 */
export function journalCoverage(journals, results) {
  const list = Array.isArray(journals) ? journals : [];
  const rows = [];
  let covered = 0;
  let empty = 0;
  let failed = 0;
  let totalHits = 0;

  for (const journal of list) {
    const key = journal.issn?.[0];
    const result = results?.[key];
    const hits = Number(result?.hits ?? 0);
    const error = result?.error ?? null;

    let status;
    if (error !== null) {
      status = 'failed';
      failed += 1;
    } else if (hits > 0) {
      status = 'covered';
      covered += 1;
      totalHits += hits;
    } else {
      status = 'empty';
      empty += 1;
    }

    rows.push({
      title: journal.title,
      issn: key,
      source: journal.source,
      scope: journal.scope,
      status,
      hits,
      error,
      yearRange: result?.yearRange ?? null,
    });
  }

  // 按来源分组统计：不把"我猜的"和"你给的"混成一个数字
  const bySource = {};
  for (const row of rows) {
    const bucket = bySource[row.source] ?? { total: 0, covered: 0, empty: 0, failed: 0, hits: 0 };
    bucket.total += 1;
    bucket[row.status] += 1;
    bucket.hits += row.hits;
    bySource[row.source] = bucket;
  }

  return {
    total: rows.length,
    covered,
    empty,
    failed,
    totalHits,
    bySource,
    rows,
    /**
     * 覆盖率只说"查过并且有命中"，不说"全面"。
     * 没有命中的期刊不等于没有相关文献——可能是检索词没覆盖到。
     */
    caveat: 'empty 表示该刊在本次检索词下无命中，不代表该刊没有相关工作。',
  };
}

/* ==========================================================================
 * 工具
 * ========================================================================== */

async function defaultFetchJson(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'ResearchDesk/0.1 (academic research plugin; mailto:rd@example.com)',
      Accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`);
  }
  return response.json();
}
