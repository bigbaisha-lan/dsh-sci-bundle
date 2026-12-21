/**
 * Argument Ledger · Host half
 * ============================================================================
 * Registers the tool surface (fixed count, v0 = 7; grows by milestone to 13),
 * the user-only /sign and /rule commands, and bundled skills.
 *
 * Hard dependency: `tools` only. Everything else (skills, commands,
 * workingDirectory, web, agents) is reached through optional `ctx.get()` so
 * the plugin still loads in a minimal profile.
 *
 * @module argument-ledger-bundle
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GAP_TYPES,
  SOURCE_KINDS,
  SOURCE_ROLES,
  STATUS,
  capabilityReport,
} from '../contracts/index.js';
import { openLedger, buildStatus, upsertPassage } from '../core/ledger.js';
import { analyseGap } from '../core/lint.js';
import { SKILLS } from './skills.gen.js';
import { probeCapabilities } from '../adapters/capabilities.js';
import { readZotero } from '../adapters/zotero.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';
import { registerSearchTools } from './search-tools.js';
import { registerRetrieveTools } from './retrieve-tools.js';
import { registerMediaWritingTools } from './media-writing-tools.js';

/** Hard dependencies only. Optional services are read with ctx.get(). */
export const inject = ['tools'];

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Apply the plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ kbDir?: string, registerSkills?: boolean, asr?: string, cdpPort?: number, cdpAllowHosts?: string[], zoteroDataDir?: string, biomodel?: object }} config
 */
export function apply(ctx, config = {}) {
  const cfg = {
    kbDir: typeof config?.kbDir === 'string' ? config.kbDir.trim() : '',
    registerSkills: config?.registerSkills !== false,
    asr: ['off', 'host', 'endpoint'].includes(config?.asr) ? config.asr : 'off',
    cdpPort: Number.isInteger(config?.cdpPort) && config.cdpPort > 0 ? config.cdpPort : 9222,
    cdpAllowHosts: Array.isArray(config?.cdpAllowHosts) ? config.cdpAllowHosts.filter((h) => typeof h === 'string' && h !== '') : [],
    zoteroDataDir: typeof config?.zoteroDataDir === 'string' ? config.zoteroDataDir.trim() : '',
  };

  /** Resolve the kb directory for one agent (session cwd/kb unless configured). */
  const kbDirFor = (agent) => {
    if (cfg.kbDir !== '') return path.resolve(cfg.kbDir);
    const wd = ctx.get?.('workingDirectory');
    let cwd = '';
    try {
      if (wd !== undefined && agent?.session !== undefined && typeof wd.get === 'function') {
        cwd = wd.get(agent.session) || '';
      }
      if (cwd === '' && typeof wd?.defaultDirectory === 'string') cwd = wd.defaultDirectory;
    } catch { /* fall through to process cwd */ }
    if (cwd === '') cwd = process.cwd();
    return path.join(cwd, 'kb');
  };

  /** Guard: never silently write a ledger inside the plugin package. */
  const assertWritableDir = (dir) => {
    const relative = path.relative(PACKAGE_ROOT, path.resolve(dir));
    if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) {
      const error = new Error(
        `kbDir resolves inside the plugin package (${dir}); configure kbDir outside the package`,
      );
      error.code = 'kbdir-inside-package';
      throw error;
    }
  };

  /** Open the ledger for an agent, guarding the path and translating errors. */
  const withLedger = async (agent, fn) => {
    const dir = kbDirFor(agent);
    assertWritableDir(dir);
    const ledger = await openLedger(dir);
    return { dir, ledger, result: await fn(ledger, dir) };
  };

  // ------------------------------------------------------------------ tools
  registerCoreTools(ctx, { withLedger, cfg, kbDirFor });
  registerSearchTools(ctx, { withLedger, cfg });
  registerRetrieveTools(ctx, { withLedger, cfg });
  registerMediaWritingTools(ctx, { withLedger, cfg });

  // ---------------------------------------------------------------- commands
  registerCommands(ctx, { withLedger, cfg });

  // ------------------------------------------------------------------ skills
  if (cfg.registerSkills) registerSkills(ctx);
}

/* ==========================================================================
 * Core tools (v0)
 * ========================================================================== */

function registerCoreTools(ctx, { withLedger, cfg, kbDirFor }) {
  registerTool(ctx, {
    name: 'rd_source_add',
    description:
      'Record a ledger source; returns id. video needs identifiers.platform; role = argument role.',
    parameters: jsonSchema({
      kind: { type: 'string', enum: [...SOURCE_KINDS], description: 'paper|video|web|note.' },
      title: { type: 'string', description: 'Ledger title.' },
      identifiers: {
        type: 'object',
        description: 'IDs; platform for video.',
        properties: {
          doi: { type: 'string' },
          arxiv: { type: 'string' },
          pmid: { type: 'string' },
          pmcid: { type: 'string' },
          url: { type: 'string' },
          platform: { type: 'string', description: 'Platform (video).' },
          nativeId: { type: 'string' },
          durationSec: { type: 'number' },
        },
      },
      meta: {
        type: 'object',
        properties: {
          authors: { type: 'array', items: { type: 'string' } },
          year: { type: 'number' },
          venue: { type: 'string' },
          publisher: { type: 'string' },
          language: { type: 'string' },
          abstract: { type: 'string' },
        },
      },
      role: {
        type: 'string',
        enum: [...SOURCE_ROLES],
        description: 'Argument role.'
      },
      classification: {
        type: 'object',
        description: 'One per section.',
        properties: {
          byTheme: { type: 'string' },
          byTheory: { type: 'string' },
          byConclusion: { type: 'string' },
          byMethod: { type: 'string' },
        },
      },
      tags: { type: 'array', items: { type: 'string' } },
    }, ['kind', 'title']),
    output: {
      schema: jsonSchema({
        sourceId: { type: 'string' },
        kind: { type: 'string' },
        title: { type: 'string' },
      }),
      render: renderText((v) => `记录成功：${v.title}（${v.kind}）\n来源 id：${v.sourceId}`),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const { record } = await ledger.addSource(args);
      return { sourceId: record.id, kind: record.kind, title: record.title };
    }).then((x) => x.result),
  });

  registerTool(ctx, {
    name: 'rd_passage_add',
    description:
      'Quote a passage pinned to page/timestamp/charRange; same text+source dedupes. Returns id.',
    parameters: jsonSchema({
      sourceId: { type: 'string', description: 'From rd_source_add.' },
      locator: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['page', 'timestamp', 'charRange'] },
          page: { type: 'number', description: '1-based.' },
          endPage: { type: 'number' },
          tStart: { type: 'number', description: 'Seconds.' },
          tEnd: { type: 'number' },
          start: { type: 'number' },
          end: { type: 'number' },
        },
        required: ['kind'],
      },
      content: { type: 'string', description: 'Verbatim quote.' },
      frameRefs: {
        type: 'array',
        items: { type: 'string' },
        description: 'Frames file@sec.',
      },
      bbox: {
        type: 'object',
        description: 'PDF page region (points).',
        properties: {
          x0: { type: 'number' }, y0: { type: 'number' }, x1: { type: 'number' }, y1: { type: 'number' },
        },
      },
    }, ['sourceId', 'locator', 'content']),
    output: {
      schema: jsonSchema({
        passageId: { type: 'string' },
        created: { type: 'boolean' },
        locator: { type: 'object' },
      }),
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
    }).then((x) => x.result),
  });

  registerTool(ctx, {
    name: 'rd_claim_add',
    description:
      'Record a falsifiable claim bound to passages (supports|refutes|limits); proposed until a human signs. Empty evidence -> unsupported.',
    parameters: jsonSchema({
      text: { type: 'string', description: 'Falsifiable sentence.' },
      evidence: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            passageId: { type: 'string' },
            relation: {
              type: 'string',
              enum: ['supports', 'refutes', 'limits'],
              description: 'supports|limits|refutes.',
            },
          },
          required: ['passageId'],
        },
      },
      sectionHint: { type: 'string', description: 'Target section.' },
    }, ['text']),
    output: {
      schema: jsonSchema({
        claimId: { type: 'string' },
        status: { type: 'string' },
        evidenceCount: { type: 'number' },
      }),
      render: renderText((v) => {
        const lines = [`主张已记录（${v.status}），证据 ${v.evidenceCount} 条`, `主张 id：${v.claimId}`];
        if (v.status === 'unsupported') lines.push('注意：没有绑定证据，已记为 unsupported。');
        else lines.push('状态是 proposed——确认需要人签字（/sign），你无法代签。');
        return lines.join('\n');
      }),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const evidence = Array.isArray(args.evidence) ? args.evidence : [];
      const { record } = await ledger.addClaim({ ...args, evidence });
      return { claimId: record.id, status: record.status, evidenceCount: record.evidence.length };
    }).then((x) => x.result),
  });

  registerTool(ctx, {
    name: 'rd_gap_add',
    description:
      'Record a gap in three legs (consensus, insufficiency, value); pending until a human rules (/rule). Soft phrases get warnings.',
    parameters: jsonSchema({
      type: { type: 'string', enum: [...GAP_TYPES] },
      consensus: { type: 'string', description: 'Agreed.' },
      insufficiency: { type: 'string', description: 'Cannot answer, under which condition.' },
      value: { type: 'string', description: 'Why it matters.' },
    }, ['type', 'consensus', 'insufficiency', 'value']),
    output: {
      schema: jsonSchema({
        gapId: { type: 'string' },
        ruling: { type: 'string' },
        hardness: { type: 'string' },
        warnings: { type: 'array', items: { type: 'string' } },
      }),
      render: renderText((v) => {
        const lines = [`缺口已记录，状态：${v.ruling}（等待人裁定）`, `缺口 id：${v.gapId}`, `硬度判断：${v.hardness}`];
        if (v.warnings.length > 0) {
          lines.push('', '警告：', ...v.warnings.map((w) => `· ${w}`));
        }
        return lines.join('\n');
      }),
    },
    execute: async (args, exec) => withLedger(exec?.agent, async (ledger) => {
      const { record } = await ledger.addGap(args);
      const check = analyseGap(`${args.consensus} ${args.insufficiency} ${args.value}`, args.type);
      return {
        gapId: record.id,
        ruling: record.ruling,
        hardness: check.hardness,
        warnings: check.findings.map((f) => f.message),
      };
    }).then((x) => x.result),
  });

  registerTool(ctx, {
    name: 'rd_status',
    description:
      'Ledger counts, attention, readiness, roles, tension, next action. No scores.',
    parameters: jsonSchema({}),
    output: {
      schema: jsonSchema({
        counts: { type: 'object' },
        attention: { type: 'object' },
        nextAction: { type: 'object' },
        byRole: { type: 'object' },
        byLevel: { type: 'object' },
        tension: { type: 'string' },
        readiness: { type: 'string' },
        problems: { type: 'array' },
      }),
      render: renderText((v) => {
        const c = v.counts;
        const a = v.attention;
        return [
          `来源 ${c.sources} · 段落 ${c.passages} · 主张 ${c.claims} · 缺口 ${c.gaps}`,
          `待办：无证据主张 ${a.unsourced} · 待裁缺口 ${a.unresolved} · 待签主张 ${a.unsigned} · 未用材料 ${a.orphans}`,
          `张力：${v.tension}`,
          `能否开写：${v.readiness}`,
          `下一步：${v.nextAction.reason}`,
          ...(v.problems.length === 0 ? [] : ['', `完整性问题 ${v.problems.length} 处：`, ...v.problems.slice(0, 5).map((p) => `· ${p.message}`)]),
        ].join('\n');
      }),
      presentationMeta: (_args, value) => ({ rd_status: value }),
    },
    execute: async (_args, exec) => withLedger(exec?.agent, async (ledger) => {
      const all = await ledger.load();
      return buildStatus(all);
    }).then((x) => x.result),
  });

  registerTool(ctx, {
    name: 'rd_library_find',
    description:
      'Ledger search (BM25 + Chinese bigrams); ranked hits with ids, kind, label, score.',
    parameters: jsonSchema({
      query: { type: 'string', description: 'Keywords (en/zh).' },
      kinds: {
        type: 'array',
        items: { type: 'string', enum: ['source', 'passage', 'claim', 'gap'] },
        description: 'Kinds.'
      },
      limit: { type: 'number', description: '1-50; default 8.' },
      source: { type: 'string', enum: ['ledger', 'zotero'], description: 'ledger (default) | zotero (read-only).' },
    }, ['query']),
    output: {
      schema: jsonSchema({
        query: { type: 'string' },
        total: { type: 'number' },
        hits: { type: 'array' },
        source: { type: 'string' },
        status: { type: 'string' },
        note: { type: 'string' },
      }),
      render: renderText((v) => {
        if (v.source === 'zotero') {
          if (v.status !== 'ok') return `Zotero 读取失败：${v.status}${v.note ? `\n${v.note}` : ''}`;
          if (v.hits.length === 0) return `Zotero 没有命中「${v.query}」${v.note ? `\n${v.note}` : ''}`;
          const lines = [`Zotero 命中 ${v.total} 条（只读，未入账；入账用 rd_source_add，provenance zotero + key）：`];
          for (const h of v.hits) {
            lines.push(`· ${h.key}  ${h.title}${h.date ? `  (${h.date})` : ''}  [${h.itemType}]${h.doi ? `  doi:${h.doi}` : ''}`);
            const anns = Array.isArray(h.annotations) ? h.annotations : [];
            if (anns.length > 0) {
              lines.push(`  批注 ${anns.length} 条（只读）：`);
              for (const a of anns.slice(0, 3)) {
                const txt = String(a.text ?? '').replace(/\s+/gu, ' ').trim();
                const snippet = txt.length > 120 ? `${txt.slice(0, 120)}…` : txt;
                const comment = a.comment ? `（评论：${String(a.comment).replace(/\s+/gu, ' ').slice(0, 80)}）` : '';
                lines.push(`  · ${a.type ?? 'annotation'}${a.pageLabel ? ` p.${a.pageLabel}` : ''}：${snippet}${comment}`);
              }
              if (anns.length > 3) lines.push(`  … 另有 ${anns.length - 3} 条批注未显示`);
            }
          }
          lines.push(v.note ?? '');
          return lines.filter(Boolean).join('\n');
        }
        if (v.hits.length === 0) return `没有命中「${v.query}」。`;
        return [
          `命中 ${v.total} 条（显示前 ${v.hits.length} 条）：`,
          ...v.hits.map((h) => `· [${h.kind}] ${h.id}  ${h.label}  (${h.score})`),
        ].join('\n');
      }),
    },
    execute: async (args, exec) => {
      if (args.source === 'zotero') {
        try {
          const r = await readZotero({ query: args.query, limit: Math.min(Math.max(1, Number(args.limit) || 8), 50), dataDir: cfg.zoteroDataDir });
          if (r.status !== STATUS.OK) {
            return { query: args.query, total: 0, hits: [], source: 'zotero', status: r.status, note: r.note ?? r.reason ?? '' };
          }
          const q = String(args.query ?? '').toLowerCase();
          const hits = r.items.filter((it) => q === '' || `${it.title} ${(it.creators ?? []).join(' ')} ${it.venue ?? ''} ${it.abstractNote ?? ''}`.toLowerCase().includes(q));
          return { query: args.query, total: hits.length, hits, source: 'zotero', status: STATUS.OK, note: r.note ?? '' };
        } catch (error) {
          return { query: args.query, total: 0, hits: [], source: 'zotero', status: STATUS.ERROR, note: String(error?.message ?? error).slice(0, 200) };
        }
      }
      const opened = await withLedger(exec?.agent, async (ledger) => ledger.find(args.query, {
        kinds: Array.isArray(args.kinds) ? args.kinds : undefined,
        limit: args.limit,
      }));
      return { ...opened.result, source: 'ledger' };
    },
  });

  registerTool(ctx, {
    name: 'rd_capability',
    description:
      'Capability status (ledger, pdf, video, search, OCR, ASR, CDP, zotero).',
    parameters: jsonSchema({}),
    output: {
      schema: jsonSchema({ capabilities: { type: 'object' }, asr: { type: 'string' }, ledger: { type: 'object' } }),
      render: renderText((v) => {
        const lines = [`台账：${v.ledger.path} (${v.ledger.status})`, `ASR：${v.asr}`];
        for (const [name, cap] of Object.entries(v.capabilities)) {
          if (name === 'hostTools' && cap !== null && typeof cap === 'object') {
            const present = Object.entries(cap).filter(([, x]) => x?.status === STATUS.OK).map(([k]) => k);
            lines.push(`· hostTools: ${present.length > 0 ? present.join(', ') : 'none present'}`);
            continue;
          }
          lines.push(`· ${name}: ${cap.status}${cap.path ? ` — ${cap.path}` : ''}${cap.hint ? ` — ${cap.hint}` : ''}`);
        }
        return lines.join('\n');
      }),
    },
    execute: async (_args, exec) => {
      const dir = kbDirFor(exec?.agent);
      const caps = await probeCapabilities({ ctx, cfg });
      return {
        asr: cfg.asr,
        ledger: { path: dir, status: STATUS.OK },
        capabilities: caps,
      };
    },
  });
}

/* ==========================================================================
 * Commands (user-only)
 * ========================================================================== */

function registerCommands(ctx, { withLedger }) {
  const commands = ctx.get?.('commands');
  if (commands === undefined || typeof commands.register !== 'function') return;

  const disposers = [];

  disposers.push(commands.register({
    name: 'sign',
    description: 'Sign a claim as a human: /sign <claimId> [verified|disputed|unsupported] [note]',
    input: { hint: '<claimId> [verified|disputed|unsupported]' },
    recordInput: true,
    handler: async ({ agent, rawInput }) => {
      const parts = String(rawInput ?? '').trim().split(/\s+/u).filter((s) => s !== '');
      const claimId = parts[0];
      if (claimId === undefined) return { kind: 'error', text: '用法：/sign <claimId> [verified|disputed|unsupported] [note]' };
      const decision = parts[1] && ['verified', 'disputed', 'unsupported'].includes(parts[1]) ? parts[1] : 'verified';
      const note = parts.slice(2).join(' ');
      try {
        const { result } = await withLedger(agent, async (ledger) => ledger.signClaim(claimId, 'human', { decision, note }));
        return { kind: 'success', text: `已由人签字：${claimId} → ${result.status}${note ? `（${note}）` : ''}` };
      } catch (error) {
        return { kind: 'error', text: `签字失败：${error?.message ?? String(error)}（${error?.code ?? 'error'}）` };
      }
    },
  }));

  disposers.push(commands.register({
    name: 'rule',
    description: 'Rule on a gap as a human: /rule <gapId> accept|reject [note]',
    input: { hint: '<gapId> accept|reject' },
    recordInput: true,
    handler: async ({ agent, rawInput }) => {
      const parts = String(rawInput ?? '').trim().split(/\s+/u).filter((s) => s !== '');
      const gapId = parts[0];
      const word = parts[1];
      if (gapId === undefined || word === undefined) return { kind: 'error', text: '用法：/rule <gapId> accept|reject [note]' };
      const ruling = word === 'accept' || word === 'accepted' ? 'accepted' : word === 'reject' || word === 'rejected' ? 'rejected' : null;
      if (ruling === null) return { kind: 'error', text: '裁定只能是 accept 或 reject。' };
      const note = parts.slice(2).join(' ');
      try {
        const { result } = await withLedger(agent, async (ledger) => ledger.ruleGap(gapId, ruling, 'human', { note }));
        return { kind: 'success', text: `缺口已由人裁定：${gapId} → ${result.ruling}` };
      } catch (error) {
        return { kind: 'error', text: `裁定失败：${error?.message ?? String(error)}（${error?.code ?? 'error'}）` };
      }
    },
  }));

  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try { dispose(); } catch { /* ignore */ }
    }
  });
}

/* ==========================================================================
 * Skills
 * ========================================================================== */

function registerSkills(ctx) {
  const skills = ctx.get?.('skills');
  if (skills === undefined || typeof skills.register !== 'function') return;
  const disposers = [];
  for (const [name, entry] of Object.entries(SKILLS)) {
    try {
      disposers.push(skills.register({
        name,
        description: entry.description,
        content: entry.content,
        source: 'bundled',
        provider: 'research-desk',
        invocation: { modelInvocable: true, userInvocable: true },
      }));
    } catch (error) {
      ctx.logger?.warn?.(`research-desk: skill "${name}" not registered`, error);
    }
  }
  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try { dispose(); } catch { /* ignore */ }
    }
  });
}

/** Exported for tests: the package root guard. */
export const __packageRoot = PACKAGE_ROOT;
export { capabilityReport };
