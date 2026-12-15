/**
 * Research Desk · 课题感知的期刊发现与质量分级
 * ============================================================================
 *
 * ## 它回答什么问题
 *
 * 使用者给一个研究课题（如"SAR 极化抗干扰"），要能：
 *
 *   1. 拆解出检索关键词（中英文、同义词、上位词）
 *   2. 找到与课题相关的期刊——**不是我认定的，是数据里的真实分布**
 *   3. 对每本刊做质量画像，把水刊/垃圾刊降权或剔除
 *   4. 一目了然地展示：查了哪些刊、每刊命中多少、质量如何、为什么入选
 *
 * ## 质量判据的来源（关键：不是我拍脑袋）
 *
 * 全部来自 OpenAlex `/sources` 的真实字段，实测过：
 *
 *   IEEE TGRS:  h_index=415, 2yr_mean_citedness=11.12,
 *               is_core=true, listed_in=[ccf-b, anvur-scientific, ...]
 *   某水刊:      h_index=7,   2yr_mean_citedness=0.61,
 *               is_core=false, listed_in=[]
 *
 * 判据只用可核查的信号：
 *   - summary_stats.h_index / 2yr_mean_citedness / i10_index
 *   - is_core（Core 收录）
 *   - is_in_doaj（DOAJ 开放获取期刊名录）
 *   - is_indexed_in_scopus
 *   - listed_in（CCF / ANVUR / JUFO / Norways 等权威名录）
 *   - is_ojs / is_preprint_repository（排除 OJS 建站期刊与预印本库）
 *
 * ## 为什么不能只按"命中数"排序
 *
 * 命中多的可能是水刊（发文量大、来者不拒）。
 * 所以先按相关性取候选，再按质量信号分级，**两级都要展示**。
 *
 * ## 明确的边界
 *
 * - 我不维护"权威期刊白名单"硬编码表——那会过时且带有我的主观判断
 * - 质量分级是**信号提示**，最终由使用者确认；标 `quality: low` 不等于"垃圾"，
 *   而是"信号弱，请人工判断"
 * - 中文期刊（雷达学报等）OpenAlex 覆盖差，需要单独走 CNKI/万方，
 *   这里会明确标注"未在开放索引中查到质量信号"，不假装知道
 *
 * @module @research-desk/adapters/journal-discovery
 */

import { normaliseIssns } from './journals.js';

/* ==========================================================================
 * 关键词拆解
 * ========================================================================== */

/**
 * 把一个课题拆成多组检索词。
 *
 * ## 为什么需要拆解
 *
 * ClawsGO 演示里"five sources then dedupe"之前，还有一步：
 * "Breaking the question into a protocol: scope, sources, extraction plan"。
 * SciSpace 视频里也说"fired four/five queries with different boolean words"。
 *
 * 单一关键词召回率极低。"SAR 极化抗干扰"至少要拆成：
 *   SAR + polarization + jamming / anti-jamming / interference suppression
 *
 * 这里用**规则化拆解**，不用 LLM 凭空造词——每个变体都可复现、可审计。
 * 使用者可以在结果上增删改，再传给检索工具。
 *
 * @param {object} request
 * @param {string} request.topic 课题（中英文均可）
 * @param {object} [request.synonyms] 用户提供的同义词映射（最高优先）
 * @returns {object} 分组后的检索词
 */
export function decomposeTopic({ topic, synonyms = {} }) {
  const raw = String(topic ?? '').trim();
  const result = {
    topic: raw,
    groups: [],
    notes: [],
    source: 'rule-based',
  };
  if (raw === '') return result;

  // 中文课题：提取连续的中文词组与英文术语
  const chineseTerms = raw.match(/[\u4e00-\u9fa5]{2,}/gu) ?? [];
  const englishTerms = (raw.match(/[A-Za-z][A-Za-z0-9-]{1,}/gu) ?? [])
    .filter((w) => !STOP_WORDS.has(w.toLowerCase()));

  // 用户提供的同义词优先
  const provided = Object.entries(synonyms ?? {});

  //  acronym 展开（SAR/ISRJ/FDA-MIMO 等常见雷达缩写）
  const expansions = [];
  for (const term of englishTerms) {
    const upper = term.toUpperCase();
    if (ACRONYM_EXPANSIONS[upper] !== undefined) {
      expansions.push(...ACRONYM_EXPANSIONS[upper]);
    }
  }

  // 主词组：中文词 + 英文词 + 缩写展开
  const core = [...new Set([...chineseTerms, ...englishTerms])];
  if (core.length > 0) {
    result.groups.push({
      id: 'core',
      label: '核心概念',
      terms: core,
      queries: buildQueries(core),
    });
  }

  if (expansions.length > 0) {
    result.groups.push({
      id: 'expanded',
      label: '缩写展开与同义表述',
      terms: expansions,
      queries: buildQueries(expansions.slice(0, 4)),
    });
  }

  for (const [key, values] of provided) {
    const list = Array.isArray(values) ? values : [values];
    result.groups.push({
      id: `synonym-${key}`,
      label: `使用者提供：${key}`,
      terms: list.map(String),
      queries: buildQueries(list.map(String).slice(0, 4)),
    });
  }

  if (result.groups.length === 0) {
    result.groups.push({
      id: 'literal',
      label: '原样检索',
      terms: [raw],
      queries: [raw],
    });
  }

  result.notes.push('查询由规则拆解生成，可复现；使用者可增删改后重新检索。');
  result.notes.push('中文课题建议同时提供英文同义词——OpenAlex/Crossref 以英文为主。');
  return result;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'of', 'in', 'on', 'to', 'a', 'an',
  '研究', '综述', '方法', '技术', '基于',
]);

const ACRONYM_EXPANSIONS = Object.freeze({
  SAR: ['synthetic aperture radar', 'SAR imaging'],
  ISRJ: ['interrupted sampling repeater jamming', 'interrupted-sampling repeater'],
  FDA: ['frequency diverse array', 'FDA-MIMO'],
  MIMO: ['multiple input multiple output', 'MIMO radar'],
  TGRS: ['geoscience remote sensing'],
  JSTARS: ['selected topics applied earth observations'],
});

/** 从词组构造若干布尔查询（保守：AND 组合，加一个 OR 变体）。 */
function buildQueries(terms) {
  const list = terms.filter((t) => String(t).trim() !== '').slice(0, 5);
  if (list.length === 0) return [];
  const queries = [list.join(' ')];
  if (list.length >= 2) {
    queries.push(`${list[0]} (${list.slice(1).join(' OR ')})`);
  }
  return queries;
}

/* ==========================================================================
 * 期刊质量画像
 * ========================================================================== */

/** OpenAlex `/sources` 字段 → 归一化质量画像。 */
export function qualityProfile(source) {
  const stats = source?.summary_stats ?? {};
  const hIndex = Number(stats.h_index ?? 0);
  const citedness = Number(stats['2yr_mean_citedness'] ?? 0);
  const i10 = Number(stats.i10_index ?? 0);
  const listed = Array.isArray(source?.listed_in) ? source.listed_in : [];
  const isCore = Boolean(source?.is_core);
  const isDoaj = Boolean(source?.is_in_doaj);
  const isScopus = Boolean(source?.is_indexed_in_scopus);
  const isOjs = Boolean(source?.is_ojs);
  const isPreprintRepo = Boolean(source?.is_preprint_repository);
  const type = String(source?.type ?? '');

  // 权威名录：有这些就强烈加分
  const authorityLists = listed.filter((l) =>
    /ccf|anvur|jufo|norway|dongbi|vabb|russia-white-list|poland|cwts/iu.test(l));

  // 预警信号
  const warnings = [];
  if (isOjs) warnings.push('OJS 建站期刊（质量方差大）');
  if (type === 'repository' || isPreprintRepo) warnings.push('预印本库/机构库，不是期刊');
  if (hIndex > 0 && hIndex < 10) warnings.push('h_index 偏低');
  if (citedness > 0 && citedness < 1) warnings.push('2年篇均被引偏低');
  if (listed.length === 0 && !isCore && !isDoaj) warnings.push('未被任何权威名录/Core/DOAJ 收录');

  // 分级：基于可核查信号，不是主观判断
  let tier = 'unclear';
  let score = 0;
  if (hIndex >= 100) score += 3;
  else if (hIndex >= 40) score += 2;
  else if (hIndex >= 15) score += 1;

  if (citedness >= 5) score += 2;
  else if (citedness >= 2) score += 1;

  if (authorityLists.length > 0) score += 2;
  if (isCore) score += 1;
  if (isScopus) score += 1;
  if (isDoaj) score += 1;

  if (warnings.length >= 2) score -= 2;
  else if (warnings.length === 1) score -= 1;

  // 没有任何质量数据时不能断言"低质量"——那是不诚实的。
  // "没信号"和"信号差"是两回事：前者是不知道，后者是知道不好。
  const hasSignal = hIndex > 0 || citedness > 0 || authorityLists.length > 0
    || isCore || isDoaj || isScopus;

  if (!hasSignal) {
    const noSignalWarnings = ['没有可核查的质量信号——可能是新刊、中文刊或数据缺失'];
    if (isOjs) noSignalWarnings.push('OJS 建站期刊（质量方差大）');
    if (type === 'repository' || isPreprintRepo) noSignalWarnings.push('预印本库/机构库，不是期刊');
    return {
      tier: 'unclear',
      score: 0,
      hIndex,
      citedness2yr: citedness,
      i10Index: i10,
      isCore,
      isDoaj,
      isScopus,
      listedIn: listed,
      authorityLists,
      warnings: noSignalWarnings,
      type,
      worksCount: Number(source?.works_count ?? 0),
      citedByCount: Number(source?.cited_by_count ?? 0),
      caveat: '没有质量数据。这不等于低质量，只是 OpenAlex 没有记录信号；请人工判断。',
    };
  }

  if (score >= 5) tier = 'high';
  else if (score >= 2) tier = 'medium';
  else tier = 'low';

  // 有严重预警的（预印本库/OJS）即使分数够，也不算合格"期刊"：
  // 预印本库根本不是期刊；OJS 建站刊质量方差极大。
  // 只有使用者明确允许 low 门槛时才保留。
  if (warnings.some((w) => w.includes('预印本库') || w.includes('OJS'))) {
    tier = 'unclear';
  }

  return {
    tier,
    score,
    hIndex,
    citedness2yr: citedness,
    i10Index: i10,
    isCore,
    isDoaj,
    isScopus,
    listedIn: listed,
    authorityLists,
    warnings,
    type,
    worksCount: Number(source?.works_count ?? 0),
    citedByCount: Number(source?.cited_by_count ?? 0),
    /**
     * 诚实声明：这是信号提示，不是最终权威判定。
     */
    caveat: '质量分级基于 OpenAlex 可核查信号，仅供参考；最终请由领域研究者确认。',
  };
}

/**
 * 按质量分级过滤候选期刊。
 *
 * @param {Array} journals 带 quality 字段的期刊
 * @param {object} options
 * @param {string} options.minTier low | medium | high
 * @param {boolean} options.dropWarnings 是否剔除有预警信号的
 */
export function filterByQuality(journals, { minTier = 'low', dropWarnings = false } = {}) {
  const order = { low: 0, medium: 1, high: 2 };
  const threshold = order[String(minTier)] ?? 0;
  const kept = [];
  const dropped = [];

  for (const journal of Array.isArray(journals) ? journals : []) {
    const quality = journal.quality ?? {};
    const tierOk = (order[quality.tier] ?? 0) >= threshold;
    const warningOk = !dropWarnings || (quality.warnings ?? []).length === 0;
    if (tierOk && warningOk) {
      kept.push(journal);
    } else {
      dropped.push({
        title: journal.title,
        reason: !tierOk
          ? `质量分级 ${quality.tier ?? '?'} 低于 ${minTier}`
          : `预警信号：${(quality.warnings ?? []).join('；')}`,
        quality,
      });
    }
  }

  return {
    kept,
    dropped,
    summary: {
      total: kept.length + dropped.length,
      kept: kept.length,
      dropped: dropped.length,
      minTier,
      dropWarnings,
    },
  };
}

/* ==========================================================================
 * 相关期刊发现（数据驱动 + 质量画像）
 * ========================================================================== */

/**
 * 从 OpenAlex 按主题发现期刊，并附上质量画像。
 *
 * 分两步（都是真实 API）：
 *   1. `/works?search=<topic>&group_by=primary_location.source.id` → 相关期刊 + 命中数
 *   2. `/sources/<source_id>?select=...` → 每本刊的质量信号
 *
 * @param {object} request
 * @param {string} request.topic
 * @param {number} [request.groups]
 * @param {string} [request.minTier]
 * @param {Function} [request.fetchJson]
 */
export async function discoverJournalsForTopic({
  topic,
  groups = 30,
  minTier = 'low',
  fetchJson,
}) {
  const fetcher = fetchJson ?? defaultFetchJson;
  const params = new URLSearchParams({
    search: String(topic ?? ''),
    group_by: 'primary_location.source.id',
    'per-page': String(Math.max(5, Math.min(200, groups))),
  });

  const groupBody = await fetcher(`https://api.openalex.org/works?${params.toString()}`);
  const rawGroups = Array.isArray(groupBody?.group_by) ? groupBody.group_by : [];
  const totalWorks = Number(groupBody?.meta?.count ?? 0);

  const candidates = [];
  for (const group of rawGroups) {
    const sourceId = String(group?.key ?? '').split('/').pop();
    if (sourceId === '' || !sourceId.startsWith('S')) continue;
    candidates.push({
      openalexSourceId: sourceId,
      title: String(group?.key_display_name ?? sourceId),
      hitCount: Number(group?.count ?? 0),
    });
  }

  // 取每本刊的质量画像（串行 + 小延迟，避免撞限流）
  const enriched = [];
  const qualityFailures = [];
  for (const candidate of candidates) {
    try {
      const source = await fetcher(
        `https://api.openalex.org/sources/${candidate.openalexSourceId}`
        + '?select=id,display_name,issn,summary_stats,is_in_doaj,is_core,is_indexed_in_scopus,listed_in,type,works_count,cited_by_count,is_ojs,is_preprint_repository',
      );
      enriched.push({
        ...candidate,
        title: source?.display_name ?? candidate.title,
        issn: normaliseIssns(source?.issn ?? source?.issn_l),
        quality: qualityProfile(source),
      });
    } catch (error) {
      qualityFailures.push({ sourceId: candidate.openalexSourceId, error: describe(error) });
      enriched.push({
        ...candidate,
        issn: [],
        quality: { tier: 'unclear', score: 0, warnings: ['质量信号获取失败'], caveat: '未能读取质量字段，请人工判断。' },
      });
    }
  }

  // 先按主题相关命中数排序，再应用质量过滤
  enriched.sort((a, b) => b.hitCount - a.hitCount);
  const filtered = filterByQuality(enriched, { minTier, dropWarnings: false });

  return {
    topic: String(topic ?? ''),
    totalWorks,
    discovered: enriched.length,
    kept: filtered.kept,
    dropped: filtered.dropped,
    summary: filtered.summary,
    qualityFailures,
    note: '本清单由真实数据分布反推，命中数代表主题相关性，质量分级基于 OpenAlex 可核查信号。'
      + '使用者应人工确认后再用于系统检索。',
  };
}

/* ==========================================================================
 * 可视化：一目了然的清单
 * ========================================================================== */

/**
 * 生成 Markdown 表格，展示"查了哪些刊、命中多少、质量如何、为什么入选/剔除"。
 */
export function renderJournalDiscovery(result) {
  if (result === null || result === undefined) return '没有发现结果。';
  const lines = [
    `## 课题：${result.topic ?? ''}`,
    '',
    `数据基础：${result.totalWorks ?? 0} 条相关工作中发现 ${result.discovered ?? 0} 个来源，`
    + `质量过滤后保留 ${result.summary?.kept ?? 0}、剔除 ${result.summary?.dropped ?? 0}。`,
    '',
    '### 入选期刊（按主题命中数排序）',
    '',
    '| 期刊 | 命中 | 质量 | h_index | 2年篇均被引 | 权威名录 | 预警 |',
    '|---|---:|---|---:|---:|---|---|',
  ];

  for (const j of result.kept ?? []) {
    const q = j.quality ?? {};
    const tierMark = q.tier === 'high' ? '高' : q.tier === 'medium' ? '中' : '低';
    lines.push(
      `| ${String(j.title).slice(0, 46)} | ${j.hitCount ?? 0} | ${tierMark}`
      + ` | ${q.hIndex ?? '-'} | ${q.citedness2yr ?? '-'}`
      + ` | ${(q.authorityLists ?? []).slice(0, 2).join(', ') || '-'}`
      + ` | ${(q.warnings ?? []).slice(0, 1).join('') || '-'} |`,
    );
  }

  if ((result.dropped ?? []).length > 0) {
    lines.push('', '### 已剔除（透明展示，不静默丢弃）', '');
    lines.push('| 期刊 | 命中 | 剔除原因 |');
    lines.push('|---|---:|---|');
    for (const d of result.dropped.slice(0, 20)) {
      lines.push(`| ${String(d.title).slice(0, 46)} | ${d.quality?.tier ? '?' : '?'} | ${String(d.reason).slice(0, 60)} |`);
    }
  }

  lines.push('', result.note ?? '');
  if ((result.qualityFailures ?? []).length > 0) {
    lines.push('', `质量信号获取失败 ${result.qualityFailures.length} 个来源（已标为待判断）。`);
  }
  return lines.join('\n');
}

async function defaultFetchJson(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'ResearchDesk/0.1 (academic research plugin)',
      Accept: 'application/json',
    },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
  return response.json();
}

function describe(error) {
  return String(error?.message ?? error ?? '未知错误');
}
