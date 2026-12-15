/**
 * Research Desk · 研究工具集
 * ============================================================================
 * 四个功能的工具入口。与 `registerTools`（台账核心工具）分开文件级管理，
 * 因为这一批工具的共同特征是**都有外部依赖**：
 *
 *   检索   → 网络
 *   知识库 → 本地文件 / Zotero / Obsidian
 *   视频   → Python + yt-dlp + ffmpeg
 *   写作   → Python + PyMuPDF + matplotlib
 *
 * 每条外部依赖都可能缺失。所以这一层的统一原则是：
 * **先探测，再执行；缺什么就说清缺什么，绝不半途失败。**
 *
 * @module @research-desk/host/research-tools
 */

import path from 'node:path';

import {
  SEARCH_SOURCE_IDS,
  search,
} from '../adapters/src/search.js';
import {
  importSources,
  ingestFullText,
  libraryProfile,
  rankPassages,
  recordsToSourceInputs,
} from '../adapters/src/library.js';
import { extractPdfStructure, pdfCapability, toRhetoricSample } from '../adapters/src/pdf.js';
import { probeVideo, toVideoPack, videoCapability } from '../adapters/src/video.js';
import {
  probeZotero,
  zoteroToSourceInputs,
  probeObsidian,
  writeObsidianNote,
  readObsidianNotes,
} from '../adapters/src/vaults.js';
import {
  BUILTIN_JOURNALS,
  buildJournalList,
  deriveJournalsFromTopic,
  groupJournalsByTopic,
  journalCoverage,
} from '../adapters/src/journals.js';
import { fetchPmcFullText, extractJatsTitles } from '../adapters/src/jats.js';
import {
  decomposeTopic,
  discoverJournalsForTopic,
  renderJournalDiscovery,
} from '../adapters/src/journal-discovery.js';
import { prismaFlowSvg, forestPlotSvg, saveSvg } from '../adapters/src/svg-figures.js';
import {
  connectToPage,
  detectInterstitial,
  extractTextExpression,
  checkReadPolicy,
  DEFAULT_ALLOW_HOSTS,
  DEFAULT_CDP_PORT,
} from '../adapters/src/cdp.js';
import { searchJournals, snowball } from '../adapters/src/search.js';
import {
  searchWos,
  searchSpringer,
  searchElsevier,
} from '../adapters/src/premium-search.js';
import {
  dissectSamples,
  prepareDraftingTask,
  reviewDraft,
  gatherMaterial,
  ensureWorkspace,
  saveSpec,
  loadSpec,
  listSpecs,
  saveDraft,
  workspaceLayout,
} from '../flows/src/index.js';
import {
  appendSearch,
  initReview,
  recordEvidence,
  recordScreen,
  recomputePrisma,
  reviewStatus,
} from '../flows/src/review-process.js';

const text = (value) => [{ type: 'text', text: value }];

/**
 * 注册全部研究工具。
 *
 * @param {object} ctx cordis 上下文
 * @param {Function} withLedger 台账访问器
 * @param {Function} getConfig 读取当前配置
 */
export function registerResearchTools(ctx, withLedger, getConfig) {
  const disposers = [];
  const add = (definition) => disposers.push(ctx.tools.register(definition));

  /**
   * 从 DSH 凭据服务解析 API key —— 凭据不进插件配置、不进会话日志。
   *
   * 优先级：
   *   1. ctx.credentials（DSH 凭据库，用 credentialRef 风格的名字）
   *   2. 进程环境变量（development / 用户显式设置时）
   * 两者都没有时返回 undefined，工具会诚实提示"未配置，本源跳过"。
   * 值永不写进返回结构或日志——只用于发请求。
   */
  const resolveApiKey = async (ref, agent) => {
    // 1) DSH 凭据服务（正式做法，密钥不进任何文件）
    try {
      if (ctx.credentials?.resolve) {
        const hit = await ctx.credentials.resolve(ref);
        if (hit && typeof hit.value === 'string' && hit.value.trim() !== '') return hit.value.trim();
      }
    } catch { /* 凭据服务不可用则退回下一层 */ }
    // 2) 进程环境变量
    const env = typeof process !== 'undefined' ? process.env?.[ref] : undefined;
    if (typeof env === 'string' && env.trim() !== '') return env.trim();
    // 3) 工作区本地密钥文件（用户当前用法；已 gitignore，不进版本库）
    //    这是 Aut_Sci_Write 也采用的 .env 模式——密钥在用户自己的文件里，
    //    既不进插件配置，也不进会话日志。
    try {
      const fs = await import('node:fs/promises');
      const root = rootOf(agent);
      const file = path.join(root, '_keys.local.env');
      const content = await fs.readFile(file, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/u);
        if (m && m[1] === ref && m[2] !== '') return m[2].trim();
      }
    } catch { /* 文件不存在或无权限 => 视为未配置 */ }
    return undefined;
  };

  /** 解析工作区根目录：与会话 cwd 绑定，可被配置覆盖。 */
  const rootOf = (agent) => {
    const config = getConfig() ?? {};
    const configured = typeof config.workspaceDir === 'string' ? config.workspaceDir.trim() : '';
    if (configured !== '') return path.resolve(configured);
    let cwd = ctx.workingDirectory?.defaultDirectory ?? process.cwd();
    try {
      const session = agent?.session ?? agent;
      if (session !== undefined && typeof ctx.workingDirectory?.get === 'function') {
        cwd = ctx.workingDirectory.get(session) || cwd;
      }
    } catch { /* 取不到就用默认 */ }
    return cwd;
  };

  /* ======================================================================
   * 功能一：文献全面检索
   * ==================================================================== */

  add({
    name: 'rd_search',
    description:
      'Search OpenAlex, Crossref and arXiv at once and return deduplicated records with abstracts and citation counts. '
      + 'Each source fails independently: a rate-limited index is reported, not fatal. '
      + 'The result carries a reproducible search log (per-query hit counts and how many duplicates were removed), '
      + 'which is what makes a literature search auditable later. '
      + 'This only searches; use rd_search_import to put results into the ledger.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search string. Use the field\'s own terms, not a question.' },
        sources: {
          type: 'array',
          items: { type: 'string', enum: [...SEARCH_SOURCE_IDS] },
          description: `Which indexes to use. Omit for all: ${SEARCH_SOURCE_IDS.join(', ')}.`,
        },
        limit: { type: 'number', description: 'Records per source, 1-200. Defaults to 25.' },
        yearFrom: { type: 'number' },
        yearTo: { type: 'number' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, records: { type: 'array' } } },
      render: safe((_args, value) => text(renderSearchResult(value))),
    },
    execute: async (args) => {
      const result = await search({
        query: args.query,
        sources: args.sources,
        limit: args.limit,
        yearFrom: args.yearFrom,
        yearTo: args.yearTo,
      });
      return {
        count: result.records.length,
        log: result.log,
        failures: result.failures,
        // 过滤掉的东西必须可见：静默丢弃会让用户以为"这个主题只有这么点文献"
        filtered: result.filtered,
        // 只回前 30 条的摘要信息：避免一次灌满上下文
        records: result.records.slice(0, 30).map((r) => ({
          title: r.title,
          year: r.year,
          authors: r.authors.slice(0, 3),
          venue: r.venue,
          doi: r.doi,
          citations: r.citations,
          foundIn: r.foundIn,
          hasAbstract: r.abstract !== '',
        })),
        totalRecords: result.records.length,
        note: result.records.length > 30
          ? `还有 ${result.records.length - 30} 条未列出；要入库请直接用 rd_search_import 重跑同一检索`
          : null,
      };
    },
  });

  add({
    name: 'rd_search_import',
    description:
      'Run a search and put every result straight into the ledger as a source, deduplicated against what is already there. '
      + 'Returns how many were newly created versus merged into an existing record. '
      + 'New sources land at read level "stub" or "indexed" (depending on whether an abstract came back); '
      + 'they are not evidence yet until you read them and record passages.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string' },
        sources: { type: 'array', items: { type: 'string', enum: [...SEARCH_SOURCE_IDS] } },
        limit: { type: 'number' },
        yearFrom: { type: 'number' },
        yearTo: { type: 'number' },
        role: {
          type: 'string',
          enum: ['foundation', 'support', 'dispute', 'limitation'],
          description: 'Optional: tag every imported source with this argument role.',
        },
      },
    },
    output: {
      schema: { type: 'object', properties: { created: { type: 'number' }, merged: { type: 'number' } } },
      render: safe((_args, value) => text(
        value?.error
          ? `检索入库失败：${value.error}`
          : `检索入库完成：新增 ${value.created} 条，已存在 ${value.merged} 条`
            + `${(value.failures ?? []).length > 0 ? `\n失败源：${value.failures.map((f) => `${f.source}(${f.message})`).join(', ')}` : ''}`,
      )),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const result = await search({
        query: args.query,
        sources: args.sources,
        limit: args.limit,
        yearFrom: args.yearFrom,
        yearTo: args.yearTo,
      });
      const inputs = recordsToSourceInputs(result.records, { queryId: result.log.id, role: args.role });
      const imported = await importSources(ledger, inputs);
      return {
        created: imported.created,
        merged: imported.merged,
        queryId: result.log.id,
        failures: result.failures,
      };
    }),
  });

  /* ======================================================================
   * 功能一（续）：按期刊系统检索 与 引文追溯
   *
   * 这两个工具补的是"全面"这个词真正需要的能力：
   *   rd_journal_search  按一份期刊清单逐刊检索，报告每刊覆盖率
   *   rd_snowball        从一个种子文献向两个方向滚雪球
   *
   * 之前只有"三库关键词检索"，那是全库撒网——无法回答
   * "我查了哪些刊、漏了哪些刊"。这两个工具让检索变得可审计。
   * ==================================================================== */

  add({
    name: 'rd_journal_search',
    description:
      'Search a supplied list of journals one by one and report per-journal coverage. '
      + 'This is what makes a search auditable: instead of "I searched three indexes", you get '
      + '"I searched 23 journals, 20 returned hits, 1 errored, 2 were empty" — the shape PRISMA needs. '
      + 'Journals are addressed by ISSN. '
      + 'The list can come from the user (most authoritative), from topic derivation (rd_journal_derive), '
      + 'or from a small builtin starting set that is explicitly marked as unconfirmed. '
      + 'A journal returning nothing does NOT mean it has no relevant work: the query may simply not cover its vocabulary.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Topic terms to look for inside each journal.' },
        journals: {
          type: 'array',
          description: 'The journal list. Omit to use the builtin SAR/radar starting set (unconfirmed).',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              issn: { type: 'array', items: { type: 'string' } },
            },
          },
        },
        perJournal: { type: 'number', description: 'How many records per journal, 1-200. Defaults to 50.' },
        yearFrom: { type: 'number' },
        yearTo: { type: 'number' },
        titleOnly: {
          type: 'boolean',
          description: 'Match the topic words against titles only. Recommended for journal sweeps: '
            + 'it avoids pulling in papers that merely mention the term in passing.',
        },
      },
    },
    output: {
      schema: { type: 'object', properties: { coverage: { type: 'object' } } },
      render: safe((_args, value) => text(renderJournalCoverage(value))),
    },
    execute: async (args) => {
      // 清单来源：使用者给的优先，否则用内置起点（并明确标注）
      const supplied = Array.isArray(args.journals) && args.journals.length > 0;
      const layers = supplied
        ? [{ source: 'manual', journals: args.journals.map((j) => ({ ...j, source: 'manual' })) }]
        : [{ source: 'builtin', journals: BUILTIN_JOURNALS }];

      const list = buildJournalList(layers);

      const result = await searchJournals({
        query: args.query,
        journals: list.journals,
        perJournal: args.perJournal ?? 50,
        yearFrom: args.yearFrom,
        yearTo: args.yearTo,
        titleOnly: args.titleOnly !== false,
      });

      const coverage = journalCoverage(list.journals, result.results);

      return {
        query: args.query,
        listSource: supplied ? 'manual' : 'builtin',
        listWasSupplied: supplied,
        duplicatesMerged: list.duplicatesMerged,
        coverage,
        sample: result.records.slice(0, 40).map((r) => ({
          title: r.title,
          year: r.year,
          doi: r.doi,
          journalIssn: r.journalIssn,
          citations: r.citations,
        })),
        recordCount: result.records.length,
        failures: result.failures,
        note: supplied
          ? null
          : '使用的是内置起点清单，未经确认。请提供你自己的权威期刊清单，或先用 rd_journal_derive 从数据反推。',
      };
    },
  });

  add({
    name: 'rd_journal_derive',
    description:
      'Derive candidate journals for a topic by sampling real works and counting which journals they come from. '
      + 'This is data talking, not me designating authority: a journal appearing often does NOT make it authoritative, '
      + 'so every candidate carries its hit count and the list must be edited by a human before it drives a systematic search. '
      + 'Feed the result into rd_journal_search after reviewing it.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string' },
        sample: { type: 'number', description: 'How many works to sample, 50-1000. Defaults to 200.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { journals: { type: 'array' } } },
      render: safe((_args, value) => text(renderDerivedJournals(value))),
    },
    execute: async (args) => {
      // 优先用 group_by：服务端聚合，一次请求拿到完整分布
      // 采样法作为后备（group_by 不可用或需要更细的字段时）
      try {
        const grouped = await groupJournalsByTopic({
          query: args.query,
          groups: Math.max(10, Math.min(200, args.sample ?? 50)),
        });
        if (grouped.journals.length > 0) {
          return {
            query: args.query,
            method: 'group_by',
            sampled: grouped.totalWorks,
            basis: grouped.basis,
            journalCount: grouped.journals.length,
            journals: grouped.journals.slice(0, 40),
            /** 这个缺口必须暴露：没登记来源的工作有多少 */
            ungroupedWorks: grouped.totalWorks - grouped.groupedWorks,
            failures: [],
            caveat: '命中多不等于权威。这份清单必须由人删改后才能用于系统检索。'
              + '未登记来源期刊的工作（会议论文、预印本、机构库）不在此统计中。',
          };
        }
      } catch (error) {
        // 落到采样法
      }

      const derived = await deriveJournalsFromTopic({
        query: args.query,
        sample: Math.max(50, Math.min(1000, args.sample ?? 200)),
      });
      return {
        query: args.query,
        method: 'sampling',
        sampled: derived.sampled,
        basis: derived.basis,
        journalCount: derived.journals.length,
        journals: derived.journals.slice(0, 40),
        failures: derived.failures,
        caveat: '命中多不等于权威。这份清单必须由人删改后才能用于系统检索。',
      };
    },
  });

  add({
    name: 'rd_snowball',
    description:
      'Follow citations from one seed paper in both directions: who cites it (forward) and what it cites (backward). '
      + 'This catches what keyword search cannot — a foundational paper that never uses the current term, '
      + 'or one whose title is too generic to surface. '
      + 'Seed with a DOI or an OpenAlex work id (W...). '
      + 'Forward uses OpenAlex\'s cites: filter because Crossref only reports a citation count, not the list.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['seed'],
      properties: {
        seed: { type: 'string', description: 'A DOI, or an OpenAlex work id starting with W.' },
        direction: { type: 'string', enum: ['forward', 'backward', 'both'], description: 'Defaults to both.' },
        limit: { type: 'number', description: 'Max records per direction. Defaults to 50.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_args, value) => text(renderSnowball(value))),
    },
    execute: async (args) => {
      const result = await snowball({
        seed: args.seed,
        direction: args.direction ?? 'both',
        limit: args.limit ?? 50,
      });
      return result;
    },
  });

  add({
    name: 'rd_fulltext',
    description:
      'Read machine-readable structured full text from open-access sources. '
      + 'Uses the PMC Open Access cloud bucket (no API key) to fetch JATS XML — '
      + 'a structured format where sections, figures, tables and references '
      + 'are already separated, far more reliable than guessing sections from PDF font sizes. '
      + 'Give a PMCID (e.g. PMC13030024) or a DOI/URL that contains one. '
      + 'Honestly returns a failure reason when the paper is not in the OA subset '
      + 'or is under embargo; never substitutes a made-up summary.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'A PMCID, or a DOI/URL containing one.' },
        includeTitles: { type: 'boolean', description: 'Also list the body section titles.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_args, value) => text(renderFulltext(value))),
    },
    execute: async (args) => {
      const result = await fetchPmcFullText({ pmcid: args.id });
      // 在替换掉 xml 之前先抽出章节标题——几十万字符的 XML 不进 output，
      // 但结构化的章节列表对使用者是有价值的。
      const sectionTitles = args.includeTitles !== false
        ? extractJatsTitles(result.xml)
        : [];
      return {
        ...result,
        xml: result.xml === '' ? '' : `<JATS XML · ${result.xml.length} 字符>`,
        sectionTitles,
      };
    },
  });

  /* ======================================================================
   * 功能一（续）：研究流程记录层
   *
   * protocol / search_log / screening_log / evidence_table / prisma_counts
   * 这五份文件补的正是系统综述中间的"判断层"——
   * 没有它们就无法回答"为什么这篇被排除"。
   * ==================================================================== */

  add({
    name: 'rd_topic_journals',
    description:
      'Derive the authoritative journals relevant to a research topic, with transparent quality filtering. '
      + 'Decomposes the topic into search terms, discovers journals from real OpenAlex data by topic, '
      + 'profiles each journal with verifiable quality signals (h_index, 2yr citedness, CCF/ANVUR '
      + 'listings, DOAJ/Core), and DROPS low-quality/predatory venues with an explicit reason. '
      + 'Shows every journal searched, hit count, quality tier and why it was kept or dropped — '
      + 'nothing is silently discarded. Use this BEFORE rd_journal_search to choose the journal list.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['topic'],
      properties: {
        topic: { type: 'string', description: 'Research topic, Chinese or English (e.g. SAR 极化抗干扰).' },
        groups: { type: 'number', description: 'How many journal candidates to discover, 5-200. Default 30.' },
        minTier: { type: 'string', enum: ['low', 'medium', 'high'], description: 'Minimum quality tier to keep. Default medium.' },
        synonyms: { type: 'object', description: 'Optional user-supplied synonym map for topic decomposition.' },
      },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(v?.markdown ?? '期刊发现失败')) },
    execute: async (args) => {
      const decomposition = decomposeTopic({ topic: args.topic, synonyms: args.synonyms ?? {} });
      const result = await discoverJournalsForTopic({
        topic: args.topic,
        groups: Math.max(5, Math.min(200, args.groups ?? 30)),
        minTier: args.minTier ?? 'medium',
      });
      const markdown = renderJournalDiscovery(result);
      return {
        ok: true,
        topic: args.topic,
        decomposedQueries: decomposition.groups.flatMap((g) => g.queries),
        decompositionNotes: decomposition.notes,
        totalWorks: result.totalWorks,
        discovered: result.discovered,
        kept: result.kept,
        dropped: result.dropped,
        summary: result.summary,
        markdown,
      };
    },
  });

  add({
    name: 'rd_figure',
    description:
      'Generate figures from review data as zero-dependency SVG (no matplotlib needed). '
      + 'type=prisma reads prisma_counts.json from a review and draws the PRISMA flow diagram — '
      + 'all numbers come from the logs. type=forest draws a forest plot from supplied '
      + 'effect sizes with 95% CI. With no data it honestly reports "no data" instead of '
      + 'drawing a fake chart. SVG is saved under <workspace>/.desk/reviews/<slug>/figures/.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['type'],
      properties: {
        type: { type: 'string', enum: ['prisma', 'forest'] },
        slug: { type: 'string', description: 'Review slug (required for prisma, optional for forest).' },
        studies: {
          type: 'array',
          description: 'For forest: [{name, effect, low, high}].',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' }, effect: { type: 'number' },
              low: { type: 'number' }, high: { type: 'number' },
            },
          },
        },
        title: { type: 'string' },
      },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(
        v?.ok !== true
          ? `绘图失败：${v?.error ?? ''}`
          : `已生成 ${v.type} 图：${v.file}\n${v.bytes} 字节 · 零依赖 SVG，浏览器可直接打开。`,
      )) },
    execute: async (args, exec) => {
      const root = rootOf(exec?.agent);
      let svg;
      let name;
      if (args.type === 'prisma') {
        if (typeof args.slug !== 'string' || args.slug === '') {
          return { ok: false, error: 'prisma 图需要 slug（读取对应研究的 prisma_counts.json）' };
        }
        const { reviewLayout } = await import('../flows/src/review-process.js');
        const layout = reviewLayout(root, args.slug);
        let counts;
        try {
          counts = JSON.parse(await (await import('node:fs/promises')).readFile(layout.prismaCounts, 'utf8'));
        } catch {
          return { ok: false, error: '找不到 prisma_counts.json，请先运行 rd_review_status' };
        }
        svg = prismaFlowSvg(counts);
        name = 'fig1_prisma_flow.svg';
      } else {
        svg = forestPlotSvg(args.studies ?? [], { title: args.title ?? 'Forest plot' });
        name = 'fig2_forest_plot.svg';
      }
      const slug = args.slug ?? 'standalone';
      const { reviewLayout } = await import('../flows/src/review-process.js');
      const layout = reviewLayout(root, slug);
      const file = path.join(layout.dir, 'figures', name);
      const saved = await saveSvg(svg, file);
      return { ok: true, type: args.type, ...saved };
    },
  });

  add({
    name: 'rd_review_init',
    description:
      'Initialize a review task directory with a research protocol: scope, sources, '
      + 'inclusion and exclusion criteria. Creates protocol.md, search_log.json, '
      + 'screening_log.csv, evidence_table.csv and prisma_counts.json under '
      + '<workspace>/.desk/reviews/<slug>/. These are process artifacts ( deletable ), '
      + 'kept separate from the long-term kb/ evidence ledger.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['question'],
      properties: {
        question: { type: 'string', description: 'The research question.' },
        slug: { type: 'string', description: 'Optional directory name; derived from the question if omitted.' },
        sources: { type: 'array', items: { type: 'string' } },
        include: { type: 'array', items: { type: 'string' }, description: 'Inclusion criteria.' },
        exclude: { type: 'array', items: { type: 'string' }, description: 'Exclusion criteria.' },
      },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(renderReviewInit(v))) },
    execute: async (args, exec) => {
      const result = await initReview({ ...args, root: rootOf(exec?.agent) });
      return result;
    },
  });

  add({
    name: 'rd_review_search_log',
    description:
      'Append one search action to a review\'s search_log.json. '
      + 'Record the source, query, filters, total hits and how many were returned. '
      + 'This is what makes identification reproducible.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['slug', 'source', 'query'],
      properties: {
        slug: { type: 'string' },
        source: { type: 'string' },
        query: { type: 'string' },
        filters: { type: 'string' },
        hits: { type: 'number' },
        returned: { type: 'number' },
        note: { type: 'string' },
      },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(`检索日志已追加：${v?.ok ? `共 ${v.count} 次检索` : '失败'}`)) },
    execute: async (args, exec) => appendSearch({ ...args, root: rootOf(exec?.agent) }),
  });

  add({
    name: 'rd_review_screen',
    description:
      'Record one screening decision (include/exclude) with a MANDATORY reason. '
      + 'A decision without a reason is rejected — silent exclusion makes a review '
      + 'irreproducible. Stage is usually "title-abstract" or "full-text".',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['slug', 'docId', 'decision', 'reason'],
      properties: {
        slug: { type: 'string' },
        docId: { type: 'string', description: 'DOI, OpenAlex id, or a stable local id.' },
        stage: { type: 'string', description: 'title-abstract | full-text.' },
        decision: { type: 'string', enum: ['include', 'exclude'] },
        reason: { type: 'string', description: 'Why — required, cannot be empty.' },
        source: { type: 'string' },
      },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(v?.ok === true
        ? `已记录：${v.decision ?? '决策'}`
        : `未记录：${v?.error ?? '失败'}`)) },
    execute: async (args, exec) => {
      const result = await recordScreen({ ...args, root: rootOf(exec?.agent) });
      return { ...result, decision: args.decision };
    },
  });

  add({
    name: 'rd_review_extract',
    description:
      'Record one structured evidence extraction into evidence_table.csv: '
      + 'a field (e.g. method, sample, limitation, effect_size), its value, '
      + 'a locator (e.g. "JATS sec 3" or a page), and a confidence level.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['slug', 'docId', 'field', 'value'],
      properties: {
        slug: { type: 'string' },
        docId: { type: 'string' },
        field: { type: 'string' },
        value: { type: 'string' },
        locator: { type: 'string' },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
      },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(v?.ok === true ? '证据字段已记录' : '记录失败')) },
    execute: async (args, exec) => recordEvidence({ ...args, root: rootOf(exec?.agent) }),
  });

  add({
    name: 'rd_review_status',
    description:
      'Recompute PRISMA counts from the actual logs and report the review status. '
      + 'All numbers come from the logs — never hand-filled. '
      + 'This is the basis for a PRISMA flow diagram.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['slug'],
      properties: { slug: { type: 'string' } },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(renderReviewStatus(v))) },
    execute: async (args, exec) => {
      const root = rootOf(exec?.agent);
      const prisma = await recomputePrisma({ ...args, root });
      const status = await reviewStatus({ ...args, root });
      return { ...status, prisma: prisma.counts };
    },
  });

  add({
    name: 'rd_browser_read',
    description:
      'Read the currently active tab in a user-launched Edge via CDP. '
      + 'The USER starts Edge with --remote-debugging-port, logs in if needed, '
      + 'and navigates to the page they are authorized to view. This tool only '
      + 'reads the visible text of the specified tab — it never logs in, never '
      + 'solves CAPTCHAs, and never bypasses access controls. If a login wall or '
      + 'CAPTCHA is detected it STOPS and asks the user to handle it in the browser. '
      + 'Use urlHint to select which tab (a substring of its URL); an unmatched hint '
      + 'fails safely instead of reading the wrong tab.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: {
        port: { type: 'number', description: `CDP port of the user's Edge. Defaults to ${DEFAULT_CDP_PORT}.` },
        urlHint: { type: 'string', description: 'Substring of the tab URL to select, e.g. "ieeexplore" or "cnki".' },
        maxChars: { type: 'number', description: 'Max visible characters to extract. Default 8000.' },
        slug: { type: 'string', description: 'Optional review slug to log the access into browser_log.json.' },
        allowHosts: { type: 'array', items: { type: 'string' }, description: 'Override the default academic-site allowlist. Use with care — the wider the list, the more private pages become readable.' },
      },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_a, v) => text(renderBrowserRead(v))) },
    execute: async (args, exec) => {
      const conn = await connectToPage({
        port: args.port ?? DEFAULT_CDP_PORT,
        urlHint: args.urlHint ?? '',
        maxChars: args.maxChars ?? 8000,
      });
      if (conn.ok !== true) return conn;

      let result;
      try {
        const title = await conn.client.title();
        const url = await conn.client.currentUrl();

        // 隐私闸门：在读正文之前先验证这个页面是否允许读
        const policy = checkReadPolicy(url, {
          allowHosts: Array.isArray(args.allowHosts) ? args.allowHosts : DEFAULT_ALLOW_HOSTS,
        });
        if (!policy.allowed) {
          return {
            ok: false,
            stopped: true,
            reason: 'privacy',
            title,
            url,
            message: `隐私保护：${policy.reason}。本工具只允许读取学术站点；`
              + '不会读取你的网银/邮箱/社交等私人页面。',
            at: new Date().toISOString(),
          };
        }

        const body = await conn.client.evaluate(extractTextExpression(args.maxChars ?? 8000));
        const interstitial = detectInterstitial(body, title);
        const at = new Date().toISOString();

        if (interstitial !== null) {
          result = {
            ok: false,
            stopped: true,
            reason: interstitial,
            title,
            url,
            message: interstitial === 'captcha'
              ? '检测到验证码。请在你的 Edge 里手动完成，然后重试。我不会自动破解。'
              : interstitial === 'login'
                ? '检测到登录墙。请在你的 Edge 里手动登录，然后重试。'
                : interstitial === 'ip-auth'
                  ? '检测到机构/IP 认证页。请在你的 Edge 里完成认证，然后重试。'
                  : '页面正文为空。可能仍在加载，或该页面没有可见文本。',
            at,
          };
        } else {
          result = {
            ok: true,
            title,
            url,
            text: body,
            chars: String(body ?? '').length,
            at,
            note: '这是页面上你有权访问的可见文本，不是我对论文的总结。',
          };
        }

        // 审计日志：只记元信息，不记正文（正文进台账由使用者决定）
        if (typeof args.slug === 'string' && args.slug !== '') {
          try {
            const { appendBrowserLog } = await import('../flows/src/review-process.js');
            await appendBrowserLog({
              root: rootOf(exec?.agent),
              slug: args.slug,
              entry: { at, url, title, ok: result.ok, stopped: result.stopped ?? false, reason: result.reason ?? null },
            });
          } catch { /* 日志失败不影响读取结果 */ }
        }
      } finally {
        conn.client.close();
      }
      return result;
    },
  });

  /* ======================================================================
   * 功能二：知识库
   * ==================================================================== */

  add({
    name: 'rd_library_status',
    description:
      'Report what the knowledge base actually contains and whether it is strong enough to write from. '
      + 'Beyond counts, it reports read levels (stub / indexed / read / evidence), argument roles, '
      + 'and an argument-tension verdict: a library made only of support sources cannot produce a review with any tension in it. '
      + 'Use this before drafting to see what is missing.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: { type: 'object', properties: { totals: { type: 'object' }, readiness: { type: 'object' } } },
      render: safe((_args, value) => text(renderLibraryStatus(value))),
    },
    execute: async (_args, exec) => withLedger(exec?.agent, async (ledger) => {
      const profile = await libraryProfile(ledger);
      return profile;
    }),
  });

  add({
    name: 'rd_library_import',
    description:
      'Put a local PDF or a block of text into the ledger as a source, optionally splitting the full text into passages so it can be cited later. '
      + 'For a PDF it reads the structure from the document\'s own font sizes (page, section headings), which is far more reliable than guessing from plain text. '
      + 'Passages are located by character range, so a citation always points at text that really exists.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pdfPath: { type: 'string', description: 'Absolute path to a PDF. Give this or text.' },
        title: { type: 'string', description: 'Override the detected title.' },
        text: { type: 'string', description: 'Raw text to import instead of a PDF.' },
        ingestPassages: {
          type: 'boolean',
          description: 'Split the body into passages so it becomes citable. Defaults to true for a PDF.',
        },
        role: { type: 'string', enum: ['foundation', 'support', 'dispute', 'limitation'] },
      },
    },
    output: {
      schema: { type: 'object', properties: { sourceId: { type: 'string' }, passages: { type: 'number' } } },
      render: safe((_args, value) => text(
        value?.error
          ? `导入失败：${value.error}`
          : `已入库：${value.title}\n来源 id：${value.sourceId}\n`
            + `段落：${value.passages} 条${value.skipped > 0 ? `（跳过 ${value.skipped}）` : ''}`
            + `${value.sections === null ? '' : `\n识别到 ${value.sections} 个小节`}`
            + `${value.note === undefined || value.note === null ? '' : `\n${value.note}`}`,
      )),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      if (typeof args.pdfPath === 'string' && args.pdfPath !== '') {
        const extracted = await extractPdfStructure(args.pdfPath);
        if (extracted.ok !== true) {
          return { error: extracted.error ?? 'PDF 解析失败', sourceId: null, passages: 0, title: '', sections: null };
        }
        const sample = toRhetoricSample(extracted, { title: args.title });
        const title = args.title ?? sample?.title ?? path.basename(args.pdfPath, '.pdf');

        const { record } = await ledger.addSource({
          kind: 'paper',
          title,
          identifiers: {},
          meta: { abstract: extracted.preamble?.slice(0, 2000) ?? '' },
          role: args.role ?? null,
          provenance: { how: 'upload', at: new Date().toISOString() },
          searchProvenance: { foundIn: ['local-pdf'], readLevel: 'read' },
          pdfPath: args.pdfPath,
          pageCount: extracted.pageCount,
        });

        let passageCount = 0;
        let skipped = 0;
        if (args.ingestPassages !== false) {
          for (const section of extracted.sections ?? []) {
            const body = `${section.heading}\n${section.body}`;
            const result = await ingestFullText(ledger, { sourceId: record.id, text: body });
            passageCount += result.passages;
            skipped += result.skipped;
          }
        }
        return {
          sourceId: record.id,
          title,
          passages: passageCount,
          skipped,
          sections: (extracted.sections ?? []).length,
          note: extracted.parsed === false ? `结构未识别：${extracted.reason}` : null,
        };
      }

      if (typeof args.text === 'string' && args.text.trim() !== '') {
        const title = args.title ?? '(imported text)';
        const { record } = await ledger.addSource({
          kind: 'note',
          title,
          role: args.role ?? null,
          provenance: { how: 'upload', at: new Date().toISOString() },
        });
        let passageCount = 0;
        let skipped = 0;
        if (args.ingestPassages !== false) {
          const result = await ingestFullText(ledger, { sourceId: record.id, text: args.text });
          passageCount = result.passages;
          skipped = result.skipped;
        }
        return { sourceId: record.id, title, passages: passageCount, skipped, sections: null };
      }

      return { error: '需要 pdfPath 或 text 之一', sourceId: null, passages: 0, title: '', sections: null };
    }),
  });

  add({
    name: 'rd_library_find',
    description:
      'Search inside the knowledge base and return the passages most relevant to a query, with their locations. '
      + 'Ranking is keyword based (BM25-style), not embedding based: when you look for "XRD peak", '
      + 'you want passages that actually say it, not passages that are semantically nearby. '
      + 'Chinese is handled with bigrams, so a Chinese query works without extra configuration.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string' },
        limit: { type: 'number', description: 'How many passages, 1-50. Defaults to 10.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { hits: { type: 'array' } } },
      render: safe((_args, value) => text(
        (value?.hits ?? []).length === 0
          ? '库里没有匹配的段落。'
          : value.hits.map((h, i) => `${i + 1}. [${locatorText(h.locator)}] ${h.snippet}`).join('\n\n'),
      )),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const passages = await ledger.listPassages();
      const ranked = rankPassages(
        passages.map((p) => ({ id: p.id, content: p.content, locator: p.locator, sourceId: p.sourceId })),
        args.query,
        { limit: args.limit ?? 10 },
      );
      return {
        hits: ranked.map((r) => ({
          id: r.id,
          score: r.score,
          snippet: r.snippet,
          locator: r.locator,
          sourceId: r.sourceId,
        })),
      };
    }),
  });

  add({
    name: 'rd_zotero_sync',
    description:
      'Read the local Zotero library and import its items into the ledger. Zotero holds what you already consider relevant, '
      + 'so this is usually the fastest way to seed the knowledge base. '
      + 'The plugin never writes to Zotero: it copies the database aside and reads the copy, because Zotero holds a write lock while running. '
      + 'Requires a database reader (better-sqlite3); when that is unavailable the tool says so instead of failing silently.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        zoteroDir: { type: 'string', description: 'Zotero data directory. Omit to auto-detect.' },
        limit: { type: 'number', description: 'Maximum items to read. Defaults to 500.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { found: { type: 'boolean' } } },
      render: safe((_args, value) => text(renderZoteroResult(value))),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const probe = await probeZotero(args.zoteroDir);
      if (probe.found !== true) {
        return {
          found: false,
          error: '没有找到 Zotero 数据目录',
          candidates: probe.candidates,
          hint: '在 Zotero 里查看 设置 → 高级 → 文件和文件夹 的数据目录位置',
        };
      }

      const reader = ctx.get === undefined ? undefined : ctx.get('sqliteReader');
      if (reader === undefined || typeof reader?.query !== 'function') {
        return {
          found: true,
          dir: probe.dir,
          error: '没有可用的 SQLite 读取器',
          hint: 'Zotero 库是 SQLite 数据库。需要宿主提供 better-sqlite3 或等价读取器。'
            + '作为替代，可以先从 Zotero 导出 BibTeX/CSL JSON 再导入。',
        };
      }

      const records = await reader.readZotero({ dbPath: probe.dbPath, limit: args.limit ?? 500 });
      const inputs = zoteroToSourceInputs(records);
      const imported = await importSources(ledger, inputs);
      return {
        found: true,
        dir: probe.dir,
        read: records.length,
        created: imported.created,
        merged: imported.merged,
      };
    }),
  });

  add({
    name: 'rd_obsidian_write',
    description:
      'Write a note into an Obsidian vault so the argument stays readable where you already work. '
      + 'Never overwrites: an existing file with the same name gets a numeric suffix. '
      + 'Frontmatter is YAML, so Obsidian\'s Dataview can query it by role, year or status.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['filename', 'body'],
      properties: {
        vaultDir: { type: 'string', description: 'Vault directory. Omit to auto-detect from Obsidian config.' },
        folder: { type: 'string', description: 'Sub-folder inside the vault. Defaults to ResearchDesk.' },
        filename: { type: 'string' },
        body: { type: 'string', description: 'Markdown body.' },
        frontmatter: { type: 'object', description: 'YAML frontmatter fields, e.g. {title, role, year, tags}.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { written: { type: 'boolean' } } },
      render: safe((_args, value) => text(
        value?.written
          ? `已写入：${value.path}${value.renamed ? '\n（同名文件已存在，使用了新文件名，原文未被覆盖）' : ''}`
          : `写入失败：${value?.error ?? '未知原因'}`,
      )),
    },
    execute: async (args) => {
      const probe = await probeObsidian(args.vaultDir);
      if (probe.found !== true) {
        return { written: false, error: `没有找到 Obsidian 库${probe.note === null ? '' : `（${probe.note}）`}` };
      }
      try {
        const result = await writeObsidianNote({
          vaultDir: probe.dir,
          folder: args.folder ?? 'ResearchDesk',
          filename: args.filename,
          frontmatter: args.frontmatter ?? {},
          body: args.body,
        });
        return { written: true, path: result.path, renamed: result.renamed, vault: probe.dir };
      } catch (error) {
        // 越界目录之类的拒绝会抛异常。这里转成可读结果，
        // 而不是让工具崩掉——用户需要看到"为什么没写成"。
        return { written: false, error: String(error?.message ?? error), vault: probe.dir };
      }
    },
  });

  add({
    name: 'rd_obsidian_read',
    description:
      'Read Markdown notes from an Obsidian vault. Useful when reading notes already exist there and should become ledger entries. '
      + 'Only reads .md files, skips the config folder, and caps file size so a huge note cannot blow up the context.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        vaultDir: { type: 'string' },
        folder: { type: 'string', description: 'Limit to a sub-folder.' },
        maxFiles: { type: 'number', description: 'Defaults to 100.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { notes: { type: 'array' } } },
      render: safe((_args, value) => text(
        (value?.notes ?? []).length === 0
          ? `没有读到笔记${value?.reason === undefined ? '' : `（${value.reason}）`}`
          : `读到 ${value.notes.length} 篇笔记：\n`
            + value.notes.map((n, i) => `${i + 1}. ${n.title}${n.frontmatter?.role ? ` [${n.frontmatter.role}]` : ''}`).join('\n'),
      )),
    },
    execute: async (args) => {
      const probe = await probeObsidian(args.vaultDir);
      if (probe.found !== true) {
        return { notes: [], reason: probe.note ?? '没有找到 Obsidian 库' };
      }
      const result = await readObsidianNotes({
        vaultDir: probe.dir,
        folder: args.folder ?? null,
        maxFiles: args.maxFiles ?? 100,
      });
      return {
        vault: probe.dir,
        skipped: result.skipped,
        reason: result.reason,
        notes: result.notes.slice(0, 50).map((n) => ({
          title: n.title,
          path: n.path,
          frontmatter: n.frontmatter,
          excerpt: n.text.slice(0, 300),
        })),
        total: result.notes.length,
      };
    },
  });

  /* ======================================================================
   * 功能三：视频学习
   * ==================================================================== */

  add({
    name: 'rd_video_pack',
    description:
      'Turn a video (YouTube, Bilibili, Douyin, TikTok, X, or anything yt-dlp supports) into argument material. '
      + 'It fetches metadata, platform subtitles, and key frames, then segments the transcript into argument-sized pieces '
      + 'and pairs each piece with the frame that carries it. '
      + 'Frames are chosen by chapter marks, semantic turns and scene changes — not by fixed intervals — '
      + 'and blank frames are filtered out and retried rather than shipped. '
      + 'You then write one claim per segment; the video and its frames enter the same ledger as papers, located by timestamp.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['url'],
      properties: {
        url: { type: 'string' },
        maxFrames: { type: 'number', description: 'Frame budget, 1-20. Defaults to 8.' },
        targetSegments: { type: 'number', description: 'How many argument segments to aim for. Defaults to 7.' },
        wantAudio: {
          type: 'boolean',
          description: 'When there are no subtitles, also extract audio for transcription. Defaults to false.',
        },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, segments: { type: 'array' } } },
      render: safe((_args, value) => text(renderVideoPack(value))),
    },
    execute: async (args) => {
      const probe = await probeVideo(args.url, {
        frames: true,
        maxFrames: args.maxFrames ?? 8,
        audio: args.wantAudio === true,
      });
      const pack = toVideoPack(probe, { targetSegments: args.targetSegments ?? 7 });
      return pack;
    },
  });

  /* ======================================================================
   * 功能四：范文学习 → 起草 → 体检
   * ==================================================================== */

  add({
    name: 'rd_dissect',
    description:
      'Learn the argument grammar of 5-10 model papers the user supplied, and return an executable writing spec. '
      + 'It reads each PDF\'s structure from its own font sizes, labels every section by the job it does in the argument '
      + '(framing / scoping / disagreement / positioning / gap / evidence / limitation / conclusion), '
      + 'measures paragraph rhythm, and extracts how the gap was argued. '
      + 'This produces structure, not style: what transfers between fields is the sequence of jobs and the rhythm, not the wording.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['samples'],
      properties: {
        samples: {
          type: 'array',
          description: 'Model papers. Prefer pdfPath: PDF font data makes structure detection far more reliable than plain text.',
          items: {
            type: 'object',
            properties: {
              pdfPath: { type: 'string' },
              text: { type: 'string' },
              title: { type: 'string' },
            },
          },
        },
        label: { type: 'string', description: 'Name for this spec, so it can be reused later.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      render: safe((_args, value) => text(renderDissect(value))),
    },
    execute: async (args, exec) => {
      const state = await ensureWorkspace(rootOf(exec?.agent));
      const result = await dissectSamples(
        (args.samples ?? []).map((s) => ({ path: s.pdfPath, text: s.text, title: s.title })),
      );
      if (result.ok !== true) {
        return { ok: false, error: result.error, problems: result.problems ?? [] };
      }
      const saved = await saveSpec(state.root, result.spec);
      return {
        ok: true,
        specId: result.spec.id,
        savedTo: saved.file,
        label: args.label ?? null,
        sampleCount: result.spec.sampleCount,
        outline: result.spec.recommendedOutline,
        rhythmTargets: result.spec.rhythmTargets,
        gapPattern: {
          found: result.spec.gapPattern.found,
          hardness: result.spec.gapPattern.hardness,
          shape: result.spec.gapPattern.shape,
        },
        classificationDimension: result.spec.classificationDimension,
        warnings: result.warnings,
        problems: result.problems,
        used: result.used,
      };
    },
  });

  add({
    name: 'rd_draft_prepare',
    description:
      'Assemble the drafting task: which sections to write, what job each does, which evidence passages go with which section, '
      + 'and the hard constraints the draft must satisfy. It deliberately does NOT write prose — you do that, '
      + 'because organizing material into sentences is the part you are good at, while deciding the structure and '
      + 'finding the evidence are the parts code should decide. '
      + 'Refuses when the library is too thin to support an argument.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        specId: { type: 'string', description: 'A spec id from rd_dissect. Omit to use the most recent one.' },
        topic: { type: 'string', description: 'What this draft is about.' },
        perSection: { type: 'number', description: 'Material passages per section. Defaults to 6.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, task: { type: 'object' } } },
      render: safe((_args, value) => text(renderDraftTask(value))),
    },
    execute: async (args, exec) => {
      const layout = workspaceLayout(rootOf(exec?.agent));
      let spec = null;
      if (typeof args.specId === 'string' && args.specId !== '') {
        spec = await loadSpec(layout.root, args.specId);
      } else {
        const ids = await listSpecs(layout.root);
        if (ids.length > 0) spec = await loadSpec(layout.root, ids[ids.length - 1]);
      }
      if (spec === null) {
        return { ok: false, error: '没有可用的写作规格，请先运行 rd_dissect' };
      }

      return withLedger(exec?.agent, async (ledger) => {
        const profile = await libraryProfile(ledger);
        const material = await gatherMaterial(ledger, spec, { perSection: args.perSection ?? 6 });

        // 把各节材料摊平成一个列表传给 prepareDraftingTask（它只用来数数量）。
        //
        // 这里踩过一次：`Object.values(...)` 在 perSection 为空对象时
        // 得到 `[]`，`.flat()` 没问题；但 perSection 的某个值是 undefined
        // 时 `.flat()` 会得到 `[undefined]`，后面读 `.length` 就崩。
        // 所以要过滤而不是想当然。
        const flat = Object.values(material?.perSection ?? {})
          .filter((list) => Array.isArray(list))
          .flat();

        const prepared = prepareDraftingTask({
          spec,
          profile,
          passages: flat,
          topic: args.topic,
        });
        if (prepared.ok !== true) return prepared;
        return {
          ok: true,
          specId: spec.id,
          task: {
            ...prepared.task,
            materialBySection: material?.perSection ?? {},
          },
        };
      });
    },
  });

  add({
    name: 'rd_draft_review',
    description:
      'Check a draft two ways at once: does it still read like the model papers (rhythm backtest), '
      + 'and did any section slide back into enumeration or use a soft gap (argument diagnosis). '
      + 'Returns a prioritised list of blockers and a pointer to the first place worth fixing, so you do not have to re-read everything. '
      + 'Results are a diagnosis, not an edit instruction: rewrite with the finding in mind.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['draft'],
      properties: {
        draft: { type: 'string', description: 'The draft in Markdown.' },
        specId: { type: 'string' },
        gapHeading: { type: 'string', description: 'Heading keyword that marks the gap section. Defaults to 缺口.' },
        saveAs: { type: 'string', description: 'If given, also save the draft under this name.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { verdict: { type: 'string' }, blockers: { type: 'array' } } },
      render: safe((_args, value) => text(renderDraftReview(value))),
    },
    execute: async (args, exec) => {
      const layout = workspaceLayout(rootOf(exec?.agent));
      let spec = null;
      if (typeof args.specId === 'string' && args.specId !== '') {
        spec = await loadSpec(layout.root, args.specId);
      } else {
        const ids = await listSpecs(layout.root);
        if (ids.length > 0) spec = await loadSpec(layout.root, ids[ids.length - 1]);
      }

      const review = reviewDraft({ draft: args.draft, spec, gapHeading: args.gapHeading });
      if (review.ok !== true) return review;

      if (typeof args.saveAs === 'string' && args.saveAs !== '') {
        const saved = await saveDraft(layout.root, args.saveAs, args.draft);
        review.savedTo = saved.file;
      }
      return review;
    },
  });

  /* ======================================================================
   * 能力探测
   * ==================================================================== */

  add({
    name: 'rd_capability',
    description:
      'Report which external capabilities are actually available right now: PDF extraction, video, charting, Zotero. '
      + 'Call this first when something fails, because the usual cause is a missing dependency rather than a bug, '
      + 'and this tool names the exact command that fixes it.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: { type: 'object', properties: { pdf: { type: 'object' }, video: { type: 'object' } } },
      render: safe((_args, value) => text(renderCapability(value))),
    },
    execute: async () => {
      const [pdf, video] = await Promise.all([pdfCapability(), videoCapability()]);
      const zotero = await probeZotero(undefined);
      const obsidian = await probeObsidian(undefined);
      return {
        pdf: { available: pdf.available, python: pdf.python, hint: pdf.hint },
        video: {
          available: video.available,
          python: video.python,
          ytDlp: video.ytDlp,
          ffmpeg: video.ffmpeg,
          pillow: video.pillow,
          hint: video.hint,
        },
        zotero: { found: zotero.found, dir: zotero.dir ?? null },
        obsidian: { found: obsidian.found, dir: obsidian.dir ?? null, note: obsidian.note ?? null },
      };
    },
  });

  /* ======================================================================
   * 需要 API key 的检索源：WoS / Springer OA / Elsevier
   * 凭据来自 ctx.credentials（或环境变量），绝不进配置、不进日志、不进返回值。
   * ==================================================================== */

  /** 三个源共用的结果渲染：不显示任何 key 信息。 */
  const premiumRender = (_args, value) => {
    if (value.skipped) return text(value.note ?? '本源未配置，已跳过。');
    const lines = [
      `${value.sourceLabel} 检索：${value.query}`,
      `命中 ${value.total} 条，返回 ${value.records.length} 条：`,
    ];
    for (const r of value.records) {
      const bits = [r.year, r.venue].filter(Boolean).join(' · ');
      const cite = Number.isFinite(r.citations) ? ` · 被引 ${r.citations}` : '';
      const doi = r.doi ? ` · ${r.doi}` : '';
      lines.push(`- ${r.title}${bits ? `（${bits}）` : ''}${cite}${doi}`);
    }
    if (value.note) lines.push('', `说明：${value.note}`);
    if (value.total > value.records.length) {
      lines.push('', `还有 ${value.total - value.records.length} 条未列出；调大 limit 或收窄检索式。`);
    }
    return text(lines.join('\n'));
  };

  /** 共用的工具执行壳：解析 key → 调适配器 → 统一错误降级（不泄漏 key）。 */
  const runPremium = async ({ ref, sourceLabel, fn, agent }) => {
    let apiKey;
    try { apiKey = await resolveApiKey(ref, agent); }
    catch { apiKey = undefined; }
    if (!apiKey) {
      return { skipped: true, sourceLabel, query: '', total: 0, records: []
        , note: `未配置 ${sourceLabel} 的 API key（凭据名 ${ref}），本源跳过——不影响其他检索源。` };
    }
    try {
      const result = await fn(apiKey);
      return { ...result, skipped: false, sourceLabel };
    } catch (error) {
      const status = error?.status ?? '';
      // 只回错误类别与状态码，不回 body（body 可能含回显的 key）
      return { skipped: true, sourceLabel, query: fn.query ?? '', total: 0, records: []
        , note: `${sourceLabel} 调用失败${status ? `（HTTP ${status}）` : ''}：${error?.message ?? '未知错误'}。本源跳过，不影响其他检索源。` };
    }
  };

  add({
    name: 'rd_wos',
    description:
      'Search the Web of Science Starter API (Core Collection) by topic and return bibliographic metadata '
      + 'with times-cited counts. Needs a configured WOS_API_KEY credential; without it the tool reports a '
      + 'clean skip instead of failing. Searches TS=(...) and returns DOI, authors, venue and citations.count. '
      + 'Metadata only — never full text.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Topic terms; searched as TS=(query).' },
        limit: { type: 'number', description: 'Records to return, 1-50. Defaults to 10.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, records: { type: 'array' } } },
      render: safe(premiumRender),
    },
    execute: async (args, exec) => {
      const query = String(args.query ?? '').trim();
      const agent = exec?.agent ?? exec?.session ?? null;
      const call = (key) => { const p = searchWos({ query, apiKey: key, limit: args.limit ?? 10 }); p.query = p.query ?? query; return p; };
      const result = await runPremium({ ref: 'WOS_API_KEY', sourceLabel: 'Web of Science', fn: call, agent });
      return { ...result, count: result.records.length };
    },
  });

  add({
    name: 'rd_springer',
    description:
      'Search Springer Nature via its Open Access API (default) or Metadata API. '
      + 'The OA variant returns open-access content from BMC/SpringerOpen/Nature OA with PDF links; '
      + 'the meta variant returns metadata for all Springer Nature content. '
      + 'OA and Meta use separate keys; needs SPRINGER_OA_API_KEY / SPRINGER_API_KEY credentials. '
      + 'Without a key it reports a clean skip instead of failing.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Topic terms; matched against keywords.' },
        variant: { type: 'string', enum: ['oa', 'meta'], description: 'oa = open access (default), meta = all metadata.' },
        limit: { type: 'number', description: 'Records to return, 1-25. Defaults to 10.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, records: { type: 'array' } } },
      render: safe(premiumRender),
    },
    execute: async (args, exec) => {
      const query = String(args.query ?? '').trim();
      const agent = exec?.agent ?? exec?.session ?? null;
      const variant = args.variant === 'meta' ? 'meta' : 'oa';
      const ref = variant === 'meta' ? 'SPRINGER_API_KEY' : 'SPRINGER_OA_API_KEY';
      const label = variant === 'meta' ? 'Springer Metadata' : 'Springer OA';
      const call = (key) => { const p = searchSpringer({ query, apiKey: key, variant, limit: args.limit ?? 10 }); p.query = p.query ?? query; return p; };
      const result = await runPremium({ ref, sourceLabel: label, fn: call, agent });
      return { ...result, count: result.records.length };
    },
  });

  add({
    name: 'rd_elsevier',
    description:
      'Search Scopus (Elsevier) by title/topic and return metadata with citation counts. '
      + 'Needs a configured ELSEVIER_API_KEY credential; without it the tool reports a clean skip. '
      + 'Data access depends on an institution entitlement — a 403 is reported honestly, not faked. '
      + 'Metadata and abstracts only; full text needs a separate institutional token.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Title/topic terms; searched as TITLE(query).' },
        limit: { type: 'number', description: 'Records to return, 1-25. Defaults to 10.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { count: { type: 'number' }, records: { type: 'array' } } },
      render: safe(premiumRender),
    },
    execute: async (args, exec) => {
      const query = String(args.query ?? '').trim();
      const agent = exec?.agent ?? exec?.session ?? null;
      const call = (key) => { const p = searchElsevier({ query, apiKey: key, limit: args.limit ?? 10 }); p.query = p.query ?? query; return p; };
      const result = await runPremium({ ref: 'ELSEVIER_API_KEY', sourceLabel: 'Elsevier/Scopus', fn: call, agent });
      return { ...result, count: result.records.length };
    },
  });

  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try { dispose(); } catch { /* 已经注销 */ }
    }
  });
}

/* ==========================================================================
 * 渲染
 *
 * ## 一条硬规矩：render 不许崩
 *
 * render 是在**工具已经执行完之后**跑的。如果它抛异常，
 * 用户看到的是"工具失败"，但实际数据已经拿到了——
 * 这会把一次成功伪装成失败，而且丢掉了真实原因。
 *
 * 实测踩过：rd_search 的 render 直接 `value.records.entries()`，
 * 传进一个没有 records 的对象就 TypeError。
 * 真实场景里这会发生——模型重试、参数不全、上游降级，
 * 都可能让 render 拿到的形状不完整。
 *
 * 所以每个 render 都在最外层包一层守卫：
 * 形状不对就如实说明"渲染失败 + 原始值"，绝不抛。
 * ========================================================================== */

/** 包住一个 render，保证它永不抛异常。 */
const safe = (fn) => (args, value) => {
  try {
    return fn(args, value);
  } catch (error) {
    return text(
      `渲染结果时出错（工具本身可能已成功）：${String(error?.message ?? error)}\n`
      + `原始值：${JSON.stringify(value)?.slice(0, 800) ?? String(value)}`,
    );
  }
};

function renderSearchResult(value) {
  const records = Array.isArray(value?.records) ? value.records : [];
  const failures = Array.isArray(value?.failures) ? value.failures : [];
  const lines = [`检索到 ${value?.count ?? records.length} 条（去重后）`, ''];
  if (records.length === 0) {
    lines.push('没有检索到记录。');
  }
  for (const [index, record] of records.entries()) {
    const authors = Array.isArray(record.authors) && record.authors.length > 0
      ? record.authors.join(', ')
      : '(无作者信息)';
    lines.push(`${index + 1}. ${record.title ?? '(无标题)'}`);
    lines.push(`   ${authors}${record.year == null ? '' : ` · ${record.year}`}${record.venue ? ` · ${record.venue}` : ''}`);
    lines.push(`   DOI: ${record.doi || '(无)'} · 被引 ${record.citations ?? 0} · 来源 ${(record.foundIn ?? []).join('/') || '?'}`);
    if (record.hasAbstract === false) lines.push('   （无摘要）');
    lines.push('');
  }
  if (failures.length > 0) {
    lines.push('失败的源：');
    for (const failure of failures) lines.push(`  · ${failure.source}：${failure.message}`);
  }
  const filtered = value?.filtered;
  if (filtered !== undefined && filtered !== null) {
    const total = (filtered.nonArticle ?? 0) + (filtered.offTopic ?? 0);
    if (total > 0) {
      lines.push('');
      lines.push(`已过滤 ${total} 条：`);
      lines.push(`  · ${filtered.nonArticle ?? 0} 条不是可引论文（补充材料/数据集/勘误）`);
      lines.push(`  · ${filtered.offTopic ?? 0} 条与查询主题不符`);
      for (const sample of filtered.samples ?? []) {
        lines.push(`    - ${clip(sample.title, 60)}（${sample.why}）`);
      }
      lines.push('  如果上面有你认为相关的结果被挡掉了，请告诉我判据需要放宽。');
    }
  }
  if (value?.note !== null && value?.note !== undefined) lines.push(String(value.note));
  return lines.join('\n');
}

function renderJournalCoverage(value) {
  const coverage = value?.coverage ?? {};
  const lines = [
    `按期刊检索：「${value?.query ?? ''}」`,
    `清单来源：${value?.listWasSupplied === true ? '你提供的清单' : '内置起点（未经确认）'}`
    + ` · ${coverage.total ?? 0} 本刊`,
    '',
    `有命中 ${coverage.covered ?? 0} · 无命中 ${coverage.empty ?? 0} · 失败 ${coverage.failed ?? 0}`
    + ` · 共 ${coverage.totalHits ?? 0} 条记录`,
    '',
  ];

  const rows = Array.isArray(coverage.rows) ? coverage.rows : [];
  if (rows.length > 0) {
    lines.push('逐刊结果：');
    for (const row of rows) {
      const mark = row.status === 'covered' ? '✓' : row.status === 'failed' ? '✗' : '·';
      const detail = row.status === 'failed'
        ? `失败（${row.error}）`
        : row.status === 'empty'
          ? '无命中'
          : `${row.hits} 条${row.yearRange ? ` · ${row.yearRange.from}–${row.yearRange.to}` : ''}`;
      lines.push(`  ${mark} ${clip(row.title, 46)} [${row.source}] ${detail}`);
    }
    lines.push('');
  }

  const sample = Array.isArray(value?.sample) ? value.sample : [];
  if (sample.length > 0) {
    lines.push('抽样记录：');
    for (const [i, record] of sample.slice(0, 12).entries()) {
      lines.push(`  ${i + 1}. ${clip(record.title, 70)}`
        + `${record.year ? ` (${record.year})` : ''}`
        + `${record.citations ? ` · 被引 ${record.citations}` : ''}`);
    }
    lines.push('');
  }

  if (coverage.caveat !== undefined) lines.push(`注意：${coverage.caveat}`);
  if (value?.note !== null && value?.note !== undefined) lines.push(value.note);
  if (Array.isArray(value?.failures) && value.failures.length > 0) {
    lines.push('', '失败的刊：');
    for (const f of value.failures) lines.push(`  · ${f.journal ?? f.issn}：${f.message}`);
  }
  return lines.join('\n');
}

function renderDerivedJournals(value) {
  const journals = Array.isArray(value?.journals) ? value.journals : [];
  const method = value?.method === 'group_by'
    ? 'OpenAlex group_by 服务端聚合（一次请求）'
    : '抽样统计';
  const lines = [
    `从主题反推期刊：「${value?.query ?? ''}」`,
    `方法：${method}`,
    `基数 ${value?.sampled ?? 0} 条相关工作 → ${value?.journalCount ?? journals.length} 本候选刊`,
    '',
  ];

  if (journals.length === 0) {
    lines.push('没有反推出任何期刊（这些工作可能没有登记来源期刊）。');
  } else {
    for (const journal of journals.slice(0, 30)) {
      lines.push(`  ${String(journal.hitCount ?? 0).padStart(4)} × ${clip(journal.title, 56)}`);
    }
    lines.push('');

    // 未登记来源的必须暴露——否则会让人误以为这就是全部
    const ungrouped = Number(value?.ungroupedWorks ?? 0);
    if (ungrouped > 0) {
      lines.push(`另有 ${ungrouped} 条工作未登记来源期刊（会议论文、预印本、机构库），`);
      lines.push('不在这份统计里。');
      lines.push('');
    }

    lines.push('这份清单是候选，不是权威认定。删掉不相关的、补上你知道的，');
    lines.push('再把确定的清单传给 rd_journal_search。');
  }

  if (value?.caveat !== undefined) lines.push('', `注意：${value.caveat}`);
  if (Array.isArray(value?.failures) && value.failures.length > 0) {
    lines.push('', `采样过程中有 ${value.failures.length} 次失败：${clip(value.failures[0], 120)}`);
  }
  return lines.join('\n');
}

function renderSnowball(value) {
  if (value?.ok !== true) {
    return `引文追溯失败：${value?.error ?? '未知原因'}`;
  }

  const forward = Array.isArray(value.forward) ? value.forward : [];
  const backward = Array.isArray(value.backward) ? value.backward : [];
  const lines = [
    `种子：${clip(value.seedTitle ?? value.seedId, 70)}`,
    `${value.seedDoi ? `DOI ${value.seedDoi} · ` : ''}${value.seedId ?? ''}`,
    '',
    `前向（谁引用了它）：${forward.length} 条`,
    `后向（它引用了谁）：${backward.length} 条${value.backwardTotal ? `（共 ${value.backwardTotal} 条参考文献）` : ''}`,
    '',
  ];

  if (forward.length > 0) {
    lines.push('前向结果：');
    for (const [i, record] of forward.slice(0, 15).entries()) {
      lines.push(`  ${i + 1}. ${clip(record.title, 68)}`
        + `${record.year ? ` (${record.year})` : ''}`
        + `${record.citations ? ` · 被引 ${record.citations}` : ''}`);
    }
    lines.push('');
  }

  if (backward.length > 0) {
    lines.push('后向结果：');
    for (const [i, record] of backward.slice(0, 15).entries()) {
      lines.push(`  ${i + 1}. ${clip(record.title, 68)}${record.year ? ` (${record.year})` : ''}`);
    }
    lines.push('');
  }

  if (forward.length === 0 && backward.length === 0) {
    lines.push('两个方向都没有取到记录。可能是种子太新尚无引用，或该工作没有开放的引文数据。');
    lines.push('');
  }

  if (Array.isArray(value.failures) && value.failures.length > 0) {
    lines.push(`部分失败 ${value.failures.length} 次：${clip(value.failures[0], 120)}`);
  }
  return lines.join('\n');
}

function renderBrowserRead(value) {
  if (value?.ok !== true) {
    if (value?.stopped === true) {
      return [
        `已停下：${value.reason ?? '检测到需要人工处理的页面'}`,
        value.message ?? '',
        '',
        `页面：${value.title ?? ''}`,
        `URL：${value.url ?? ''}`,
        '',
        '请在你自己的 Edge 里处理，然后重试 rd_browser_read。',
      ].join('\n');
    }
    return `浏览器读取失败：${value?.error ?? '未知原因'}`;
  }
  return [
    `已读取：${value.title ?? ''}`,
    `URL：${value.url ?? ''}`,
    `时间：${value.at ?? ''}`,
    `正文：${value.chars ?? 0} 字符`,
    '',
    clip(String(value.text ?? ''), 1600),
    '',
    value.note ?? '',
  ].join('\n');
}

function renderReviewInit(value) {
  if (value?.ok !== true) return `研究目录创建失败：${value?.error ?? '未知原因'}`;
  const layout = value.layout ?? {};
  return [
    '研究流程目录已建立',
    `  目录：${layout.dir ?? ''}`,
    '',
    '已创建六个文件：',
    '  protocol.md          研究协议（范围/来源/纳入排除标准）',
    '  search_log.json      检索日志',
    '  screening_log.csv    筛查决策（每条必须带理由）',
    '  evidence_table.csv   结构化证据表',
    '  prisma_counts.json   PRISMA 计数（由日志重算）',
    '  browser_log.json     CDP 浏览器访问审计日志',
    '',
    '下一步：用 rd_review_search_log 记录检索，用 rd_review_screen 逐条筛查。',
  ].join('\n');
}

function renderReviewStatus(value) {
  if (value?.ok !== true) return `读取研究状态失败：${value?.error ?? '未知原因'}`;
  const files = value.files ?? {};
  const lines = [
    `研究目录：${value.layout?.dir ?? ''}`,
    '',
    '文件状态：',
  ];
  for (const [name, info] of Object.entries(files)) {
    lines.push(`  ${info.exists ? '✓' : '·'} ${name.padEnd(16)} ${info.exists ? `${info.bytes}B` : '尚未创建'}`);
  }
  const p = value.prisma ?? {};
  if (p.identification !== undefined) {
    lines.push('', 'PRISMA 计数（来自日志，非手填）：');
    lines.push(`  识别：${p.identification.databaseHits ?? 0} 条命中 / ${p.identification.queries ?? 0} 次检索`);
    for (const [stage, counts] of Object.entries(p.screening ?? {})) {
      lines.push(`  ${stage}：纳入 ${counts.include ?? 0} / 排除 ${counts.exclude ?? 0}`);
    }
    lines.push(`  最终纳入：${p.included ?? 0} 篇`);
    lines.push(`  已抽字段：${p.extractedFields ?? 0} 条`);
  }
  return lines.join('\n');
}

function renderFulltext(value) {
  if (value?.ok !== true) {
    const lines = [
      `结构化全文获取失败：${value?.pmcid ?? '(无效 PMCID)'}`,
      ...(Array.isArray(value?.errors) ? value.errors : []).map((e) => `  · ${e}`),
    ];
    lines.push('');
    lines.push('这不是论文不存在，只是它不在 PMC 开放获取子集中（或处于禁运期）。');
    lines.push('可以尝试 DOI + Unpaywall，或直接读摘要。');
    return lines.join('\n');
  }

  const lines = [
    `结构化全文：${clip(value.title, 72)}`,
    `${value.doi ? `DOI ${value.doi} · ` : ''}${value.pmcid} · 许可 ${value.licenseCode || '未标注'}`,
    `来源：${value.source} · 格式 ${value.format}`,
    '',
    `XML 规模：${value.xml}` ,
  ];

  if (value.counts !== undefined) {
    const c = value.counts;
    lines.push(`结构：${c.sections} 节 · ${c.figures} 图 · ${c.tables} 表 · ${c.wordCount} 词`);
  }

  const titles = Array.isArray(value.sectionTitles) ? value.sectionTitles : [];
  if (titles.length > 0) {
    lines.push('', '章节：');
    for (const title of titles.slice(0, 30)) lines.push(`  · ${clip(title, 66)}`);
  }

  if (Array.isArray(value.attempts) && value.attempts.length > 0) {
    lines.push('', `获取路径（${value.attempts.length} 步）：`);
    for (const a of value.attempts.slice(0, 8)) lines.push(`  · ${clip(a, 90)}`);
  }

  lines.push('', '注意：这是结构化 XML 的骨架与章节，不是对论文内容的总结。');
  lines.push('需要逐节正文时，请基于 JATS 源按需读取，不要用我转述的版本代替原文。');
  return lines.join('\n');
}

function renderLibraryStatus(profile) {
  const t = profile.totals;
  const lines = [
    `来源 ${t.sources} · 段落 ${t.passages} · 主张 ${t.claims}`,
    '',
    '阅读深度：',
    `  仅有元数据 ${profile.byLevel.stub ?? 0} · 有摘要 ${profile.byLevel.indexed ?? 0} · `
    + `已读 ${profile.byLevel.read ?? 0} · 作为证据 ${profile.byLevel.evidence ?? 0}`,
    '',
    '论证角色：',
    `  奠基 ${profile.byRole.foundation ?? 0} · 支持 ${profile.byRole.support ?? 0} · `
    + `相左 ${profile.byRole.dispute ?? 0} · 方法局限 ${profile.byRole.limitation ?? 0} · 未标注 ${profile.byRole.unset ?? 0}`,
    '',
    `张力：${tensionText(profile.tension.verdict)}`,
    `能否开写：${profile.readiness.ready === true ? '可以' : profile.readiness.ready === 'shallow' ? '勉强' : '不行'} —— ${profile.readiness.reason}`,
  ];
  return lines.join('\n');
}

function tensionText(verdict) {
  switch (verdict) {
    case 'one-sided': return '单向——库里没有 dispute 来源，写出来的综述不会有争论';
    case 'thin': return '偏薄——反证太少，容易显得没有认真处理对立观点';
    case 'balanced': return '健康——支持与反证都有';
    case 'contrarian': return '偏反——几乎全是对立证据，需要补充支持性工作';
    case 'contentious': return '争议激烈——反证远多于支持，需要说明为什么';
    case 'no-roles': return '未标注——还没给任何来源分配论证角色';
    default: return verdict;
  }
}

function renderZoteroResult(value) {
  if (value.found !== true) {
    return [`没有找到 Zotero 库`, value.error ?? '', value.hint ?? '',
      value.candidates?.length ? `候选路径：\n${value.candidates.map((c) => `  · ${c}`).join('\n')}` : '']
      .filter(Boolean).join('\n');
  }
  if (value.error !== undefined) {
    return [`找到 Zotero 库：${value.dir}`, value.error, value.hint ?? ''].filter(Boolean).join('\n');
  }
  return `Zotero 同步完成：读到 ${value.read} 条，新增 ${value.created}，已存在 ${value.merged}\n目录：${value.dir}`;
}

function renderVideoPack(pack) {
  if (pack.ok !== true) {
    return `视频处理失败：${pack.error ?? '未知原因'}\n提示：先用 rd_capability 检查视频链路是否可用。`;
  }
  const lines = [
    `《${pack.source.title}》`,
    `平台 ${pack.source.identifiers.platform} · 时长 ${pack.source.identifiers.durationSec ?? '?'} 秒`
    + `${pack.source.meta.authors[0] ? ` · ${pack.source.meta.authors[0]}` : ''}`,
    '',
    `转录：${pack.transcript.available ? `${pack.transcript.language ?? '未知语言'}${pack.transcript.automatic ? '（自动生成）' : '（人工）'}` : '不可用'}`,
    pack.transcript.note ? `  ${pack.transcript.note}` : '',
    `分段：${pack.stats.segments} 段 · 帧：${pack.stats.frames} 张可用`
    + `${pack.stats.skippedFrames > 0 ? ` · ${pack.stats.skippedFrames} 张无内容已跳过` : ''}`,
    '',
  ].filter((l) => l !== '');

  for (const [index, segment] of pack.segments.entries()) {
    lines.push(`── 第 ${index + 1} 段 [${fmtTime(segment.tStart)} – ${fmtTime(segment.tEnd)}] · ${segment.reason}`);
    lines.push(`   ${segment.text.slice(0, 400)}${segment.text.length > 400 ? '…' : ''}`);
    if (segment.frame !== null) {
      lines.push(`   帧：${path.basename(segment.frame.file)} @ ${fmtTime(segment.frame.t)}（${segment.frame.reason}）`);
    }
    lines.push('');
  }
  lines.push('下一步：为每一段写一条 claim，locator 用时间戳，帧作为 supports。');
  return lines.join('\n');
}

function renderDissect(value) {
  if (value.ok !== true) {
    return `学习失败：${value.error}\n${(value.problems ?? []).map((p) => `  · 第 ${p.index + 1} 篇：${p.reason}`).join('\n')}`;
  }
  const lines = [
    `从 ${value.sampleCount} 篇范文学到写作规格`,
    `规格 id：${value.specId}`,
    '',
    '推荐结构：',
    ...value.outline.map((s, i) => `  ${i + 1}. ${s.function}（出现于 ${s.count} 篇）`),
    '',
    '节奏目标：',
    `  每 ${value.rhythmTargets.judgementEveryNSentences ?? '?'} 句一个判断 · `
    + `罗列比例上限 ${((value.rhythmTargets.enumerationRatio ?? 0) * 100).toFixed(1)}%`,
    '',
    `缺口论证：${value.gapPattern.found ? `已抽到（硬度 ${value.gapPattern.hardness}）` : '这批范文里没找到缺口段'}`,
    value.classificationDimension?.dimension ? `分类维度：${value.classificationDimension.dimension}` : '',
    ...(value.warnings ?? []).map((w) => `\n注意：${w}`),
    ...(value.problems ?? []).map((p) => `\n未解析：第 ${p.index + 1} 篇（${p.reason}）`),
    '',
    '下一步：用 rd_draft_prepare 组装起草任务。',
  ];
  return lines.filter((l) => l !== '').join('\n');
}

function renderDraftTask(value) {
  if (value.ok !== true) {
    return `无法开始起草：${value.error}${value.hint ? `\n${value.hint}` : ''}`;
  }
  const task = value.task;
  const lines = [
    `起草任务${task.topic ? `：${task.topic}` : ''}`,
    `规格：${value.specId}`,
    '',
    '要写的节：',
  ];
  for (const section of task.outline) {
    lines.push(`${section.order}. ${section.label}`);
    if (section.suggestedSources?.length > 0) lines.push(`   证据建议：${section.suggestedSources.join('；')}`);
  }
  lines.push('', '硬约束：');
  for (const constraint of task.constraints) lines.push(`  · ${constraint}`);
  lines.push('', `可用材料：${task.material.length} 段`);
  lines.push('', '写完用 rd_draft_review 体检。');
  return lines.join('\n');
}

function renderDraftReview(value) {
  const lines = [];
  if (value.verdict === 'pass') {
    lines.push('体检通过：结构上像范文，段落上没有退回罗列。');
  } else {
    lines.push(`体检发现 ${value.blockers.length} 处需要处理的问题：`, '');
    for (const [index, blocker] of value.blockers.entries()) {
      lines.push(`${index + 1}. [${blocker.source}] ${blocker.message}`);
    }
  }
  if (value.firstAttention !== null && value.firstAttention !== undefined) {
    lines.push('', `建议先看：「${value.firstAttention.heading}」第 ${value.firstAttention.paragraphIndex + 1} 段 —— ${value.firstAttention.reason}`);
  }
  if (value.savedTo !== undefined) lines.push('', `已保存：${value.savedTo}`);
  lines.push('', '注意：这是诊断，不是改写指令。按发现重写，不要机械满足规则。');
  return lines.join('\n');
}

function renderCapability(value) {
  const mark = (ok) => (ok ? '✓' : '✗');
  return [
    '外部能力：',
    `${mark(value.pdf.available)} PDF 解析${value.pdf.python ? `（${value.pdf.python}）` : ''}${value.pdf.hint ? ` —— ${value.pdf.hint}` : ''}`,
    `${mark(value.video.available)} 视频${value.video.ytDlp ? '（yt-dlp 已装）' : '（缺 yt-dlp）'}${value.video.hint ? ` —— ${value.video.hint}` : ''}`,
    `  ffmpeg：${value.video.ffmpeg ?? '无'}`,
    `${mark(value.zotero.found)} Zotero${value.zotero.dir ? `（${value.zotero.dir}）` : ''}`,
    `${mark(value.obsidian.found)} Obsidian${value.obsidian.dir ? `（${value.obsidian.dir}）` : ''}${value.obsidian.note ? ` —— ${value.obsidian.note}` : ''}`,
  ].join('\n');
}

/* ------------------------------------------------------------------ 工具函数 */

/** 截断长文本，用于列表行。 */
function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/gu, ' ').trim();
  return text.length <= max ? text : `${text.slice(0, max)}…`;
}

function locatorText(locator) {
  if (locator === undefined || locator === null) return '无定位';
  if (locator.kind === 'page') return `第 ${locator.page} 页`;
  if (locator.kind === 'timestamp') return `${fmtTime(locator.tStart)}${locator.tEnd === undefined ? '' : `–${fmtTime(locator.tEnd)}`}`;
  if (locator.kind === 'charRange') return `字符 ${locator.start}–${locator.end}`;
  return '无定位';
}

function fmtTime(seconds) {
  if (!Number.isFinite(seconds)) return '?';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}
