/**
 * Research Desk · Host 半边
 * ============================================================================
 * 这一层把四块能力包成模型可调用的工具：
 *
 *   (1) 文献检索      rd_search / rd_search_import
 *   (2) 知识库        rd_library_import / rd_library_status / rd_library_find
 *                     rd_zotero_sync / rd_obsidian_read / rd_obsidian_write
 *   (3) 视频学习      rd_video_probe / rd_video_pack
 *   (4) 范文写作      rd_dissect / rd_draft_prepare / rd_draft_review
 *   (5) 台账与图表    rd_source_add / rd_passage_add / rd_claim_add /
 *                     rd_gap_add / rd_ledger_status / rd_check_paragraph /
 *                     rd_check_manuscript / rd_figure
 *
 * 刻意不做的事：
 *   - 不自己开 HTTP 路由
 *   - 不写死任何路径
 *   - 不吞掉失败：每个工具失败都返回可读原因，而不是抛异常
 *
 * ## 关于"开发与工作分离"
 *
 * 台账默认落在 `<会话工作目录>/kb`，**没有任何默认值指向仓库自身**，
 * 也没有任何代码会往包目录里写东西。`kbDir` 配置可以把台账指到任意位置
 * （比如你的资料盘）。所以：
 *   - 开发时跑测试 → 写在系统临时目录，测试结束就删
 *   - 你真实使用时 → 写在你开会话的那个目录下
 * 两者在物理上不可能相遇。
 *
 * ## API 形状说明（这一条踩过坑）
 *
 * 本文件按 `tools` 服务的真实契约写：`register()` 收一个 `ToolDefinition`，
 * 它 = `ToolSchema`（name/description/parameters）+ `output`（schema+render）
 * + `execute(args, exec)`。
 * 早期我凭印象写成了 `handler()`，那是不存在的形状——
 * 现在所有工具都走 `execute`，并显式提供 `output.render`，
 * 因为模型看到的是 render 出来的内容块，而不是原始 JSON。
 *
 * @module @research-desk/bundle
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GAP_TYPES,
  SCHEMA_VERSION,
  SOURCE_KINDS,
  SOURCE_ROLES,
} from '../contracts/src/contracts.js';
import { openLedger, upsertPassage } from '../core/src/ledger.js';
import { analyseGap, analyseParagraph, diagnoseDocument } from '../core/src/lint.js';

import { search, SEARCH_SOURCE_IDS } from '../adapters/src/search.js';
import {
  importSources,
  ingestFullText,
  libraryProfile,
  rankPassages,
  recordsToSourceInputs,
} from '../adapters/src/library.js';
import { extractPdfStructure, pdfCapability, toRhetoricSample } from '../adapters/src/pdf.js';
import { probeVideo, toVideoPack, videoCapability, platformOf } from '../adapters/src/video.js';
import { probeZotero, zoteroToSourceInputs, probeObsidian, writeObsidianNote, readObsidianNotes } from '../adapters/src/vaults.js';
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
} from '../flows/src/index.js';

// 研究工具集（四个功能的工具入口）单独成文件：
// 它们的共同点是依赖外部能力，且需要在缺失时给出可操作的提示，
// 与台账核心工具（纯本地逻辑）的关注点不同。
import { registerResearchTools } from './research-tools.js';

/**
 * 硬依赖。缺任何一个就不激活——
 * 半激活的插件比不激活的插件更难排查。
 */
export const inject = ['tools', 'skills', 'workingDirectory'];

/**
 * 配置 schema。
 *
 * `@deepseek-ai/schemastery` 由 DSH 宿主提供，因此是 peerDependency，
 * 不能写进 dependencies（否则会出现两份实例，schema 校验会以奇怪的方式失败）。
 *
 * 但这一层的 import 必须是**可降级**的：本仓库的测试要在没有 DSH 的裸环境里跑，
 * 那里解析不到这个包。所以用顶层 await 动态导入 + 回退到一个
 * 结构等价的极简 schema 构造器——它只在测试环境生效，
 * 在真实宿主里永远走真正的 Schemastery。
 */
const z = await loadSchemastery();

async function loadSchemastery() {
  try {
    const mod = await import('@deepseek-ai/schemastery');
    const real = mod.default ?? mod;
    if (real !== undefined && typeof real.object === 'function') return real;
  } catch {
    // 不是从宿主加载的（例如自检脚本），退到最小实现
  }
  return minimalSchema();
}

/**
 * 最小 schema 构造器，只为让模块在没有 Schemastery 时也能被导入。
 *
 * 它实现的是本插件实际用到的那几个方法：string/boolean/object/default/description
 * 以及 validate。**它不追求与 Schemastery 等价**——在真实宿主里根本不会被使用，
 * 存在的唯一目的是让测试能 import 这个模块。
 */
function minimalSchema() {
  const make = (type, initial = {}) => {
    const node = {
      type,
      meta: { ...initial },
      default(value) { this.meta.default = value; return this; },
      description(text) { this.meta.description = text; return this; },
      validate(value) {
        if (value === undefined || value === null) return this.meta.default;
        if (type === 'string' && typeof value !== 'string') return this.meta.default;
        if (type === 'boolean' && typeof value !== 'boolean') return this.meta.default;
        return value;
      },
    };
    return node;
  };
  return {
    string: () => make('string'),
    boolean: () => make('boolean'),
    object(spec) {
      const node = make('object');
      node.meta.spec = spec;
      node.validate = (value) => {
        const source = value !== null && typeof value === 'object' ? value : {};
        const out = {};
        for (const [key, child] of Object.entries(spec)) {
          out[key] = child.validate === undefined ? source[key] : child.validate(source[key]);
        }
        return out;
      };
      return node;
    },
  };
}

export const Config = z.object({
  /**
   * 台账目录的绝对路径。留空 = `<会话工作目录>/kb`。
   *
   * 默认跟随会话目录是刻意的：你的资料应该跟着你的项目走，
   * 而不是在一个全局位置悄悄堆积成一个你找不到的库。
   */
  kbDir: z.string().default('').description(
    '台账目录的绝对路径。留空则在会话工作目录下建 kb/，资料跟着项目走。',
  ),

  /** 关掉后技能不再注册。工具不受影响。 */
  registerSkills: z.boolean().default(true).description(
    '是否注册随包技能（台账纪律 / 范文解剖 / 视频论点卡）。关掉后工具照常可用。',
  ),
});

export function apply(ctx, config) {
  const skillsOn = config?.registerSkills !== false;

  /**
   * 解析某个 agent 的台账目录。
   *
   * ## 为什么需要一道"写进包目录"的警告
   *
   * 实测发生过：我在真实会话里测导入工具，而那个会话的 cwd
   * 恰好就是插件源码目录，于是用户数据被写进了仓库的 `kb/`。
   * 用户明确要求过开发与真实工作必须物理分开。
   *
   * 不能直接拒绝——有人可能真的想在这个目录下工作。
   * 但**必须说出来**：静默写入等于让用户不知道自己的资料在哪。
   *
   * 判据是"台账目录是否落在包目录之内"。包目录由 import.meta.url
   * 反推，不是硬编码路径，所以换机器、换安装位置都成立。
   */
  const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

  const kbDirFor = (agent) => {
    const configured = typeof config?.kbDir === 'string' ? config.kbDir.trim() : '';
    if (configured !== '') return path.resolve(configured);
    let cwd = ctx.workingDirectory?.defaultDirectory;
    try {
      // session 是 Agent 上的只读视图；cwd 由 workingDirectory 服务持有。
      const session = agent?.session ?? agent;
      if (session !== undefined && typeof ctx.workingDirectory?.get === 'function') {
        cwd = ctx.workingDirectory.get(session) || cwd;
      }
    } catch {
      // 取不到就退回部署默认目录，不要因此让工具失败
    }
    return path.join(cwd, 'kb');
  };

  /**
   * 台账目录如果落在包目录里，警告一次。
   *
   * 只警告一次：每次工具调用都刷同一条日志，会把真正的问题淹掉。
   */
  let warned = false;
  const warnIfInsidePackage = (dir) => {
    if (warned) return;
    const relative = path.relative(packageRoot, path.resolve(dir));
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      warned = true;
      ctx.logger?.warn?.(
        `research-desk: 台账目录落在插件包内（${dir}）。`
        + '这会把用户资料和源码混在一起。'
        + '请在 cordis.patch.yml 里把 kbDir 设成插件包之外的路径。',
      );
    }
  };

  const withLedger = async (agent, fn) => {
    const dir = kbDirFor(agent);
    warnIfInsidePackage(dir);
    return fn(await openLedger(dir), dir);
  };

  registerTools(ctx, withLedger);
  registerResearchTools(ctx, withLedger, () => config);
  if (skillsOn) registerSkills(ctx);
  registerService(ctx, withLedger);
}

/* ==========================================================================
 * 输出渲染
 * ========================================================================== */

/**
 * 把结构化结果渲染成内容块。
 *
 * 为什么不直接回 JSON：模型读内容和读 JSON 的成本不同，
 * 而且 JSON 里的引号转义会让中文引用变得难以阅读。
 * 这里给的是"人能直接读、模型也不用解析"的文本。
 */
const renderJson = (label) => (args, value) => [{
  type: 'text',
  text: `${label}\n${JSON.stringify(value, null, 2)}`,
}];

const renderText = (fn) => (args, value) => [{ type: 'text', text: fn(value) }];

/* ==========================================================================
 * 工具
 * ========================================================================== */

function registerTools(ctx, withLedger) {
  const disposers = [];

  const add = (definition) => disposers.push(ctx.tools.register(definition));

  /* ---------------------------------------------------------- 来源入库 */

  add({
    name: 'rd_source_add',
    description:
      'Record a source (paper, video, web page, or personal note) in the evidence ledger. '
      + 'Every passage you record must point at a source id from here. Returns the source id.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'title'],
      properties: {
        kind: {
          type: 'string',
          enum: [...SOURCE_KINDS],
          description: 'What this material is. A video requires identifiers.platform.',
        },
        title: { type: 'string', description: 'The title as it should read in the ledger.' },
        identifiers: {
          type: 'object',
          properties: {
            doi: { type: 'string' },
            arxiv: { type: 'string' },
            pmid: { type: 'string' },
            url: { type: 'string' },
            platform: { type: 'string', description: 'Required for video: youtube, bilibili, douyin, tiktok, x.' },
            nativeId: { type: 'string' },
            durationSec: { type: 'number', description: 'Video length in seconds, so timestamps can be validated later.' },
          },
        },
        meta: {
          type: 'object',
          properties: {
            authors: { type: 'array', items: { type: 'string' } },
            year: { type: 'number' },
            venue: { type: 'string' },
            abstract: { type: 'string' },
          },
        },
        role: {
          type: 'string',
          enum: [...SOURCE_ROLES],
          description:
            'This source\'s role in YOUR argument, not its own subject. '
            + 'foundation = it established what the field takes for granted; '
            + 'support = agrees with your position; '
            + 'dispute = argues against it, handle seriously and never skip; '
            + 'limitation = shows what a method cannot do. '
            + 'A review built only from support sources has no tension and therefore no argument.',
        },
        classification: {
          type: 'object',
          description: 'Pick ONE dimension per section; never mix dimensions within a section.',
          properties: {
            byTheme: { type: 'string' },
            byTheory: { type: 'string' },
            byConclusion: { type: 'string' },
            byMethod: { type: 'string' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          sourceId: { type: 'string' },
          kind: { type: 'string' },
          title: { type: 'string' },
        },
      },
      render: renderText((v) => `记录成功：${v.title}（${v.kind}）\n来源 id：${v.sourceId}`),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const { record } = await ledger.addSource(args);
      return { sourceId: record.id, kind: record.kind, title: record.title };
    }),
  });

  /* ---------------------------------------------------------- 段落入库 */

  add({
    name: 'rd_passage_add',
    description:
      'Quote a specific passage and pin it to a location: a page for a paper, a time range for a video, a character range for a web page. '
      + 'This is the only thing that makes a claim traceable, so quote as close to verbatim as possible. '
      + 'Identical text from the same source returns the existing passage instead of creating a duplicate. Returns the passage id.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['sourceId', 'locator', 'content'],
      properties: {
        sourceId: { type: 'string', description: 'A source id returned by rd_source_add.' },
        locator: {
          type: 'object',
          description:
            'Where this text lives. A locator that does not carry its own required field is rejected rather than silently downgraded to "no location".',
          properties: {
            kind: { type: 'string', enum: ['page', 'timestamp', 'charRange'] },
            page: { type: 'number', description: '1-based page number; required when kind is page.' },
            endPage: { type: 'number' },
            tStart: { type: 'number', description: 'Seconds from start; required when kind is timestamp.' },
            tEnd: { type: 'number' },
            start: { type: 'number' },
            end: { type: 'number' },
          },
        },
        content: { type: 'string', description: 'The quoted text itself.' },
        frameRefs: {
          type: 'array',
          items: { type: 'string' },
          description: 'For video: frames that carry the argument, written as <file>@<seconds>. Only include a frame if it proves something.',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          passageId: { type: 'string' },
          created: { type: 'boolean' },
          locator: { type: 'object' },
        },
      },
      render: renderText((v) => {
        const loc = v.locator.kind === 'page'
          ? `第 ${v.locator.page} 页`
          : v.locator.kind === 'timestamp'
            ? `${v.locator.tStart}s${v.locator.tEnd === undefined ? '' : `–${v.locator.tEnd}s`}`
            : `字符 ${v.locator.start}–${v.locator.end}`;
        return `${v.created ? '新记录' : '已存在，复用'}：${loc}\n段落 id：${v.passageId}`;
      }),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const { passage, created } = await upsertPassage(ledger, args);
      return { passageId: passage.id, created, locator: passage.locator };
    }),
  });

  /* ------------------------------------------------------------ 主张 */

  add({
    name: 'rd_claim_add',
    description:
      'State one claim and bind it to the passages that support, refute, or limit it. '
      + 'A claim is one falsifiable sentence, not a paragraph. '
      + 'You record claims as proposed: confirming a claim requires a human signature and you cannot supply one. '
      + 'Use relation "limits" when a passage supports only part of the claim; '
      + 'recording partial support as full support is the most common kind of unintentional dishonesty.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: {
        text: { type: 'string', description: 'One sentence that could, in principle, be shown false.' },
        evidence: {
          type: 'array',
          description: 'Passages this claim rests on. Leave empty only if you genuinely have none; the claim is then recorded as unsupported.',
          items: {
            type: 'object',
            required: ['passageId'],
            properties: {
              passageId: { type: 'string' },
              relation: {
                type: 'string',
                enum: ['supports', 'refutes', 'limits'],
                description: 'Defaults to supports. limits = only partly supports; refutes = argues against.',
              },
            },
          },
        },
        sectionHint: { type: 'string', description: 'Where this claim is meant to land, e.g. "2.1 分歧".' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          claimId: { type: 'string' },
          status: { type: 'string' },
          evidenceCount: { type: 'number' },
        },
      },
      render: renderText((v) => {
        const lines = [`主张已记录（${v.status}），证据 ${v.evidenceCount} 条`, `主张 id：${v.claimId}`];
        if (v.status === 'unsupported') {
          lines.push('注意：没有绑定证据，已记为 unsupported。拿到段落后再绑。');
        } else {
          lines.push('状态是 proposed——确认需要人签字，你无法代签。');
        }
        return lines.join('\n');
      }),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const evidence = Array.isArray(args.evidence) ? args.evidence : [];
      // 不暴露 authority 参数：从接口层就不给篡权的机会，而不是指望模型自觉不填。
      const { record } = await ledger.addClaim({
        text: args.text,
        evidence,
        sectionHint: args.sectionHint,
        status: evidence.length > 0 ? 'proposed' : 'unsupported',
        authority: 'model',
      });
      return { claimId: record.id, status: record.status, evidenceCount: record.evidence.length };
    }),
  });

  /* ------------------------------------------------------------ 缺口 */

  add({
    name: 'rd_gap_add',
    description:
      'Record a research gap as a three-leg argument: what the field already agrees, what existing work cannot do, and what this study therefore does. '
      + 'All three are required; a gap missing a leg is not a gap, it is an assertion. '
      + 'Write the insufficiency as a concrete inability, never as a soft wish such as "further study is needed". '
      + 'The gap is recorded as pending: whether it holds in this field is the human\'s judgement, not yours.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'consensus', 'insufficiency', 'value'],
      properties: {
        type: {
          type: 'string',
          enum: [...GAP_TYPES],
          description:
            'theoretical = existing theory cannot explain it; '
            + 'methodological = existing methods cannot do it; '
            + 'empirical = the evidence does not exist yet; '
            + 'contextual = it does not hold under different conditions.',
        },
        consensus: { type: 'string', description: 'What the field has established. Skipping this reads as ignorance of the field.' },
        insufficiency: { type: 'string', description: 'What existing work specifically cannot do, and under which conditions.' },
        value: { type: 'string', description: 'What this study therefore does, stated as a consequence of the insufficiency.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          gapId: { type: 'string' },
          ruling: { type: 'string' },
          hardness: { type: 'string' },
          warnings: { type: 'array' },
        },
      },
      render: renderText((v) => {
        const lines = [`缺口已记录（类型 ${v.hardness === 'hard' ? '精确' : v.hardness === 'soft' ? '偏软' : '模糊'}），待裁定`, `缺口 id：${v.gapId}`];
        for (const w of v.warnings ?? []) lines.push(`· ${w}`);
        if ((v.warnings ?? []).length === 0) lines.push('三段式完整，措辞已到"某条件下做不到什么"的精度。');
        return lines.join('\n');
      }),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const { record } = await ledger.addGap({
        type: args.type,
        consensus: args.consensus,
        insufficiency: args.insufficiency,
        value: args.value,
        authority: 'human',
        ruling: 'pending',
      });
      // 入库时就做一次软硬检查：如果措辞还是软话，现在就说，
      // 而不是等人读稿子时才发现。
      const check = analyseGap(
        `${args.consensus} ${args.insufficiency} ${args.value}`,
        args.type,
      );
      const out = { gapId: record.id, ruling: record.ruling, hardness: check.hardness };
      if (check.findings.length > 0) out.warnings = check.findings.map((f) => f.message);
      return out;
    }),
  });

  /* ---------------------------------------------------------- 台账状态 */

  add({
    name: 'rd_ledger_status',
    description:
      'Report what the ledger contains and what needs attention next. '
      + 'Returns counts, a prioritised next action, and any integrity problems. '
      + 'Use this before drafting: it tells you whether the evidence chain is closed enough to write from.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: {
        type: 'object',
        properties: {
          counts: { type: 'object' },
          attention: { type: 'object' },
          nextAction: { type: 'object' },
        },
      },
      render: renderText((v) => {
        const c = v.counts;
        const a = v.attention;
        return [
          `来源 ${c.sources} · 段落 ${c.passages} · 主张 ${c.claims} · 缺口 ${c.gaps}`,
          '',
          `待办：无证据主张 ${a.unsourced} · 待裁缺口 ${a.unresolved} · 待签主张 ${a.unsigned} · 未用材料 ${a.orphans}`,
          '',
          `下一步：${v.nextAction.reason}`,
          ...(v.problems === undefined ? [] : ['', `完整性问题 ${v.problems.length} 处：`, ...v.problems.slice(0, 5).map((p) => `· ${p.message}`)]),
        ].join('\n');
      }),
    },
    execute: async (_args, exec) => withLedger(exec?.agent, async (ledger) => {
      const health = await ledger.health();
      const validation = await ledger.validate();
      const out = {
        counts: health.counts,
        attention: health.attention,
        nextAction: health.nextAction,
      };
      if (!validation.ok) out.problems = validation.problems;
      return out;
    }),
  });

  /* ------------------------------------------------------------ 检查 */

  add({
    name: 'rd_check_paragraph',
    description:
      'Check one paragraph for the two ways a review stops being an argument: sliding back into enumeration '
      + '(a run of "someone studied something" sentences with no conclusion), and citing without arguing '
      + '(many citations, no judgement). '
      + 'Reports findings with their evidence, not a score. A flagged paragraph is not necessarily wrong: '
      + 'you decide whether the finding holds and say so when you disagree.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['text'],
      properties: { text: { type: 'string', description: 'One paragraph of plain text.' } },
    },
    output: {
      schema: { type: 'object', properties: { verdict: { type: 'string' }, findings: { type: 'array' } } },
      render: renderText((v) => {
        if (v.findings.length === 0) return '这一段没有检测到问题。';
        return [
          `判定：${v.verdict}`,
          ...v.findings.map((f) => `· [${f.severity}] ${f.message}\n  依据：${f.evidence}`),
        ].join('\n');
      }),
    },
    execute: async (args) => analyseParagraph(args.text),
  });

  add({
    name: 'rd_check_manuscript',
    description:
      'Check a whole manuscript in Markdown. Splits by heading, analyses each paragraph, and applies the stricter gap rules to the section whose heading contains the gap keyword. '
      + 'Returns per-section findings plus a pointer to the first place worth fixing, so you do not have to read everything. '
      + 'This is a diagnosis, not an edit instruction: rewrite with the finding in mind rather than mechanically satisfying the rule.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['markdown'],
      properties: {
        markdown: { type: 'string' },
        gapHeading: { type: 'string', description: 'Heading keyword marking the gap section. Defaults to 缺口.' },
      },
    },
    output: {
      schema: { type: 'object', properties: { totals: { type: 'object' }, firstAttention: { type: 'object' } } },
      render: renderText((v) => {
        const t = v.totals;
        const lines = [
          `全文 ${t.paragraphs} 段：退回罗列 ${t.regressed} · 缺收束 ${t.weak} · 软缺口 ${t.gapBlocked}`,
        ];
        if (v.firstAttention !== null) {
          lines.push('', `先看这里：「${v.firstAttention.heading}」第 ${v.firstAttention.paragraphIndex + 1} 段 —— ${v.firstAttention.reason}`);
        } else {
          lines.push('', '没有发现需要优先处理的位置。');
        }
        return lines.join('\n');
      }),
    },
    execute: async (args) => diagnoseDocument(args.markdown, { gapHeading: args.gapHeading }),
  });

  // 所有工具随插件卸载一起消失
  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try { dispose(); } catch { /* 已经注销 */ }
    }
  });
}

/* ==========================================================================
 * 技能
 * ========================================================================== */

/**
 * 用 `ctx.skills.register()` 注册，而不是 `registerProvider()`。
 *
 * 原因：`register()` 直接收一份完整定义（content 就在里面），
 * 而 `registerProvider()` 要走 list/get 两段式并提供候选与定位符，
 * 对一个内容固定的随包技能来说，前者是更小的机制。
 * 按 practices 的原则：能用更弱的机制就别用更强的。
 */
function registerSkills(ctx) {
  const disposers = [];
  for (const [name, content] of Object.entries(SKILLS)) {
    try {
      disposers.push(ctx.skills.register({
        name,
        description: SKILL_DESCRIPTIONS[name],
        content,
        source: 'bundled',
        provider: 'research-desk',
        invocation: { modelInvocable: true, userInvocable: true },
      }));
    } catch (error) {
      // 技能注册失败不该让插件不可用
      ctx.logger?.warn?.(`research-desk: skill "${name}" not registered`, error);
    }
  }
  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try { dispose(); } catch { /* ignore */ }
    }
  });
}

const SKILL_DESCRIPTIONS = {
  'research-desk': '论证式写作的台账纪律：先分类后写作、每节必须收束判断、缺口用三段式论证、只有人能签字。',
  'rhetoric-dissect': '解剖范文的论证语法而不是模仿文风：抽结构规格，用指标回测，只学结构不学用词。',
  'video-to-argument': '把视频转成可引用的论点卡而不是逐字稿：章节化采样、画面必须是论据、标注可信度。',
};

/* 技能正文内联在代码里，而不是运行时读 skills/ 目录：
 * 安装后包可能被链接或拷贝到 node_modules，运行时解析相对路径
 * 要考虑打包是否带上目录、符号链接是否被跟随——这一整类问题
 * 用内联一次消掉。代价是改正文要改代码，可接受：
 * 这些文本本来就该随版本走。完整版同时在仓库 skills/ 下供人阅读。 */
const SKILLS = {
  'research-desk': `# 研究台 · 台账纪律

## 三条硬纪律

### 一、先分类，后写作
四维分类（主题/理论视角/结论/方法），同一节只能用一套。分完给每篇一个论证角色：
foundation 奠基 / support 支持 / dispute 相左 / limitation 方法局限。
全是 support 的综述没有张力，等于没有论证。

### 二、每一节必须收束到一个判断
推进顺序：研究主题 → 代表性发现 → 不同观点 → 现有不足 → 与本文的关系。
判断的标志：转折（然而）、归纳（因此）、对比（相比）、局限（未能）、表态（本文）。
检查法：删掉所有作者名和年份，这段还剩什么？什么都不剩就是罗列。

### 三、缺口必须是判断，不是客气话
禁用：尚需深入、有待研究、研究较少、留有空白、有待完善。
必须三段式：已有共识 → 现有 X 路径在 Y 条件下无法回答 Z → 因此本研究做 W。
四类缺口：theoretical / methodological / empirical / contextual。

## 台账链
Source → Passage（页码或时间戳）→ Claim（主张+证据）→ Gap

每条 claim 必须挂 passage，挂不上标 unsupported。
relation 有三种：supports / refutes / limits。别只会用 supports——
把部分支持记成支持，是最常见的一类无意失实。

## 谁签字
你只能 proposed / disputed / unsupported。
**不能**标 verified——那需要人签字。**不能**裁定缺口成立与否。
说"这个缺口很重要"时，正确说法是："我判断这是方法缺口，理由是 X 和 Y，请你裁决。"`,

  'rhetoric-dissect': `# 解剖范文：从模仿到论证语法

模仿 = 觉得写得好就试着写得像。问题：模型只能模仿表面特征（长句、术语密度），
而这些恰恰不是好综述的原因。

论证语法 = 抽出结构规则 → 按规则生成 → 用同样规则检验。

## 三步
1. **切结构、标功能**：立题/划界/分歧/归位/立据。找不到功能的节可能是多余的。
2. **抽推进节奏**：数"有判断的段落"与"罗列的段落"比例，好综述里后者接近零。
   记两个量化特征：判断句间隔、句长分布。
3. **抽缺口写法**：先承认什么共识 → 用什么方式指出不足（"无法""缺少""没有考虑"）
   → 怎么接上自己。抄形状不抄内容。

## 只学结构，不学用词
换领域还能用 = 结构；换领域不能用 = 内容。
严禁抄句式、复用术语、模仿它引用哪些文献。

## 回测
拿没参与解剖的范文，用规格去写，比：罗列段比例、判断句间隔、缺口精度、每节能否标上功能。
判据不是"读起来像不像"，是"结构指标是否在同一区间"。

## 三种误学
学成语气（删掉连接词段落还成立吗）、学成长度（好综述短在只说不重复的话）、
学成引用密度（引用高而判断零，是以引代论）。`,

  'video-to-argument': `# 视频 → 论点卡

产出不是逐字稿。逐字稿是原材料，论点卡才是资产。

## 五个动作
1. **拿内容**（降级阶梯）：平台字幕 → 抽音频转写 → 只要画面+元数据并标注无转录。
   任何一级失败就降级，不要整条链报错。
2. **章节化**：按论点转换点切 5–8 段（语义转折/结构标记/话题跳转/平台章节）。
   不要等间隔抽帧——20 分钟视频每 30 秒抽一次是 40 帧，35 帧是同一个人的脸。
3. **画面必须是论据**：每帧产出一句"它证明了什么"（演示步骤/数据图/代码/结果对比/界面状态）。
   产不出的帧直接丢掉。
4. **写成论点卡**：claim（一句话可证伪）+ supports（帧+时间戳）+ steps + prerequisites
   + confidence + credibilityFlags。
5. **接入台账**：locator 用 timestamp，和论文进同一张台账。

## 值不值得学
有具体操作、有演示、有失败案例 → 值得。
只讲概念、全是形容词 → 不值得，5 分钟就够，不必转录。
关键区分：视频的价值在"别人怎么做的细节"，不在"别人怎么想的结论"。

## 红线
不编造时间戳。不把演示数据当实测数据。不转录就不产论点卡。`,
};

/* ==========================================================================
 * 只读服务（供将来的面板）
 * ========================================================================== */

function registerService(ctx, withLedger) {
  if (typeof ctx.set !== 'function') return;

  const service = {
    /**
     * 只读快照。面板只需要这个——写操作一律走工具，
     * 这样"谁能改数据"始终只有一个答案。
     *
     * ## 为什么快照要包含"论证张力"和"阅读深度"
     *
     * 面板要回答的不是"有多少条记录"，而是**"我能不能开始写了"**。
     * 这两个问题是独立于数量的：
     *   - 100 篇全是支持性文献 → 写不出有争论的综述
     *   - 100 篇全是只有摘要的 → 每一句都缺支撑
     *
     * 所以快照必须带上按角色与按深度的分布，否则面板只能显示
     * 一堆数字，而数字本身不构成判断。
     */
    async snapshot(agent) {
      return withLedger(agent, async (ledger, dir) => {
        const all = await ledger.load();
        const health = await ledger.health();

        // 按论证角色统计来源
        const byRole = { foundation: 0, support: 0, dispute: 0, limitation: 0, unset: 0 };
        for (const source of all.sources) {
          const role = source.role;
          if (role === null || role === undefined || byRole[role] === undefined) byRole.unset += 1;
          else byRole[role] += 1;
        }

        // 按阅读深度统计
        //
        // "作为证据"的判据是：这个来源至少有 1 条段落被某条主张引用过。
        // 这条判据比"有段落"严格，因为它要求段落真的承载了判断。
        const citedPassageIds = new Set();
        for (const claim of all.claims) {
          for (const edge of claim.evidence ?? []) citedPassageIds.add(edge.passageId);
        }
        const citedSourceIds = new Set();
        for (const passage of all.passages) {
          if (citedPassageIds.has(passage.id)) citedSourceIds.add(passage.sourceId);
        }

        const passageCountBySource = new Map();
        for (const passage of all.passages) {
          passageCountBySource.set(passage.sourceId, (passageCountBySource.get(passage.sourceId) ?? 0) + 1);
        }

        const byLevel = { stub: 0, indexed: 0, read: 0, evidence: 0 };
        for (const source of all.sources) {
          if (citedSourceIds.has(source.id)) byLevel.evidence += 1;
          else if ((passageCountBySource.get(source.id) ?? 0) > 0) byLevel.read += 1;
          else if (typeof source.meta?.abstract === 'string' && source.meta.abstract.trim() !== '') byLevel.indexed += 1;
          else byLevel.stub += 1;
        }

        // 张力：支持与相左的比例。
        // 没有一个相左来源的库，写出来的综述必然没有争论。
        const supports = byRole.support + byRole.foundation;
        const disputes = byRole.dispute + byRole.limitation;
        const total = supports + disputes;
        let verdict = 'no-roles';
        let ratio = 0;
        if (total === 0) {
          verdict = 'no-roles';
        } else {
          ratio = supports / total;
          if (disputes === 0) verdict = 'one-sided';
          else if (ratio >= 0.9) verdict = 'thin';
          else if (ratio >= 0.35 && ratio <= 0.75) verdict = 'balanced';
          else if (ratio > 0.75) verdict = 'thin';
          else if (ratio < 0.15) verdict = 'contentious';
          else verdict = 'contrarian';
        }

        // 能不能开写：这条判据必须和 flows 里的 readiness 保持一致口径
        const evidenceSources = byLevel.evidence;
        let readiness;
        if (all.sources.length === 0) {
          readiness = { ready: false, reason: '库是空的' };
        } else if (evidenceSources === 0) {
          readiness = {
            ready: false,
            reason: `${all.sources.length} 篇里有 0 篇被真正读过——只有摘要支撑不了论证`,
          };
        } else if (evidenceSources < 3) {
          readiness = {
            ready: 'shallow',
            reason: `只有 ${evidenceSources} 篇作为证据，综述会显得单薄`,
          };
        } else {
          readiness = { ready: true, reason: `${evidenceSources} 篇已作为证据` };
        }

        return {
          root: dir,
          schemaVersion: SCHEMA_VERSION,
          health,
          totals: {
            sources: all.sources.length,
            passages: all.passages.length,
            claims: all.claims.length,
            gaps: all.gaps.length,
          },
          byRole,
          byLevel,
          tension: { supports, disputes, ratio: Math.round(ratio * 100) / 100, verdict },
          unresolved: {
            gaps: all.gaps.filter((g) => g.ruling?.status !== 'ruled').length,
            claims: all.claims.filter((c) => c.status === 'proposed').length,
          },
          readiness,
          // 只给摘要，不给全文：面板按需再取，避免一次拉全库
          sources: all.sources.map((s) => ({ id: s.id, kind: s.kind, title: s.title, role: s.role })),
          claims: all.claims.map((c) => ({
            id: c.id,
            text: c.text.length > 120 ? `${c.text.slice(0, 120)}…` : c.text,
            status: c.status,
            authority: c.authority,
            evidenceCount: c.evidence.length,
          })),
          gaps: all.gaps.map((g) => ({ id: g.id, type: g.type, ruling: g.ruling })),
        };
      });
    },

    /** 一条记录的全部内容。 */
    async record(agent, id) {
      return withLedger(agent, async (ledger) => {
        for (const get of [ledger.getSource, ledger.getPassage, ledger.getClaim, ledger.getGap]) {
          const found = await get(id);
          if (found !== null) return found;
        }
        return null;
      });
    },
  };

  try {
    ctx.set('researchDesk', service);
  } catch (error) {
    ctx.logger?.warn?.('research-desk: service registration skipped', error);
  }
}
