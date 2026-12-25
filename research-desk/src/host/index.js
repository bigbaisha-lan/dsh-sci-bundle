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

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GAP_TYPES,
  PROVENANCE_HOW,
  SOURCE_KINDS,
  SOURCE_ROLES,
  STATUS,
  capabilityReport,
} from '../contracts/index.js';
import { openLedger, peekLedger, buildStatus, upsertPassage } from '../core/ledger.js';
import { analyseGap } from '../core/lint.js';
import { SKILLS } from './skills.gen.js';
import { probeCapabilities } from '../adapters/capabilities.js';
import { readZotero } from '../adapters/zotero.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';
import { registerSearchTools } from './search-tools.js';
import { registerRetrieveTools } from './retrieve-tools.js';
import { registerMediaWritingTools } from './media-writing-tools.js';
import { setProxySetting } from '../adapters/transport.js';
import { resolveAsrRuntimeCfg } from '../core/asr-env.js';

/** Hard dependencies only. Optional services are read with ctx.get(). */
export const inject = ['tools'];

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Read a non-secret local runtime setting from env or the gitignored local env file. */
function localRuntimeSetting(name) {
  if (typeof process.env[name] === 'string' && process.env[name].trim() !== '') return process.env[name].trim();
  for (const file of [path.join(process.cwd(), '_keys.local.env'), path.join(PACKAGE_ROOT, '..', '_keys.local.env'), path.join(PACKAGE_ROOT, '_keys.local.env')]) {
    try {
      for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/u)) {
        const i = line.indexOf('=');
        if (i < 0 || line.slice(0, i).trim() !== name) continue;
        const value = line.slice(i + 1).trim().replace(/^["']|["']$/gu, '');
        if (value !== '') return value;
      }
    } catch { /* next candidate */ }
  }
  return '';
}

/**
 * Apply the plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ kbDir?: string, registerSkills?: boolean, asr?: string, asrPythonPath?: string, asrModelPath?: string, asrLanguage?: string, asrPrompt?: string, asrHotwords?: string, asrTimeoutMs?: number, ocrPythonPath?: string, asrZhModelPath?: string, asrEnModelPath?: string, asrLanguageRoute?: string, alignPythonPath?: string, asrAlignModelDir?: string, asrEnAlignModelDir?: string, vlmEnabled?: boolean, vlmBackend?: string, vlmPreferFree?: boolean, vlmProvider?: string, vlmModel?: string, vlmOllamaUrl?: string, vlmOllamaModel?: string, vlmPythonPath?: string, vlmModelPath?: string, proxy?: string, cdpPort?: number, cdpAllowHosts?: string[], zoteroDataDir?: string, browserAccess?: boolean, browserAutoLaunch?: boolean, browserHeadless?: boolean, browserProfileDir?: string, artifactRetentionDays?: number, mediaTimeoutMs?: number }} config
 */
export function apply(ctx, config = {}) {
  const cfg = {
    kbDir: typeof config?.kbDir === 'string' ? config.kbDir.trim() : '',
    registerSkills: config?.registerSkills !== false,
    asr: (() => {
      const raw = ['off', 'host', 'endpoint', 'faster-whisper', 'local'].includes(config?.asr) ? config.asr : 'off';
      return raw === 'local' ? 'faster-whisper' : raw;
    })(),
    asrPythonPath: (typeof config?.asrPythonPath === 'string' && config.asrPythonPath.trim() !== '' ? config.asrPythonPath.trim() : localRuntimeSetting('RD_ASR_PYTHON')),
    asrModelPath: (typeof config?.asrModelPath === 'string' && config.asrModelPath.trim() !== '' ? config.asrModelPath.trim() : localRuntimeSetting('RD_ASR_MODEL')),
    asrLanguage: typeof config?.asrLanguage === 'string' && config.asrLanguage.trim() !== '' ? config.asrLanguage.trim() : 'auto',
    asrPrompt: typeof config?.asrPrompt === 'string' ? config.asrPrompt.trim().slice(0, 800) : '',
    asrHotwords: typeof config?.asrHotwords === 'string' ? config.asrHotwords.trim().slice(0, 800) : '',
    asrTimeoutMs: Number.isFinite(Number(config?.asrTimeoutMs)) && Number(config.asrTimeoutMs) > 0 ? Number(config.asrTimeoutMs) : 30 * 60 * 1000,
    ocrPythonPath: typeof config?.ocrPythonPath === 'string' ? config.ocrPythonPath.trim() : localRuntimeSetting('RD_OCR_PYTHON'),
    asrZhModelPath: typeof config?.asrZhModelPath === 'string' ? config.asrZhModelPath.trim() : '',
    asrEnModelPath: typeof config?.asrEnModelPath === 'string' ? config.asrEnModelPath.trim() : '',
    asrLanguageRoute: config?.asrLanguageRoute === 'off' ? 'off' : 'auto',
    alignPythonPath: typeof config?.alignPythonPath === 'string' ? config.alignPythonPath.trim() : '',
    asrAlignModelDir: typeof config?.asrAlignModelDir === 'string' ? config.asrAlignModelDir.trim() : '',
    asrEnAlignModelDir: typeof config?.asrEnAlignModelDir === 'string' ? config.asrEnAlignModelDir.trim() : '',
    vlmEnabled: config?.vlmEnabled !== false,
    vlmBackend: typeof config?.vlmBackend === 'string' ? config.vlmBackend.trim().toLowerCase() : 'auto',
    vlmProvider: typeof config?.vlmProvider === 'string' ? config.vlmProvider.trim() : '',
    vlmPreferFree: config?.vlmPreferFree !== false,
    vlmOllamaModel: typeof config?.vlmOllamaModel === 'string' ? config.vlmOllamaModel.trim() : '',
    vlmOllamaUrl: typeof config?.vlmOllamaUrl === 'string' ? config.vlmOllamaUrl.trim() : '',
    vlmModel: typeof config?.vlmModel === 'string' ? config.vlmModel.trim() : '',
    vlmPythonPath: typeof config?.vlmPythonPath === 'string' ? config.vlmPythonPath.trim() : '',
    vlmModelPath: typeof config?.vlmModelPath === 'string' ? config.vlmModelPath.trim() : '',
    cdpPort: Number.isInteger(config?.cdpPort) && config.cdpPort > 0 ? config.cdpPort : 9222,
    cdpAllowHosts: Array.isArray(config?.cdpAllowHosts) ? config.cdpAllowHosts.filter((h) => typeof h === 'string' && h !== '') : [],
    zoteroDataDir: typeof config?.zoteroDataDir === 'string' ? config.zoteroDataDir.trim() : '',
    proxy: typeof config?.proxy === 'string' ? config.proxy.trim() : '',
    browserAccess: config?.browserAccess !== false,
    browserAutoLaunch: config?.browserAutoLaunch !== false,
    browserProfileDir: typeof config?.browserProfileDir === 'string' ? config.browserProfileDir.trim() : '',
    browserPath: typeof config?.browserPath === 'string' ? config.browserPath.trim() : '',
    browserHeadless: config?.browserHeadless === true,
    reuseWorkBrowserSessionForMedia: config?.reuseWorkBrowserSessionForMedia !== false,
    mediaTimeoutMs: Number.isFinite(Number(config?.mediaTimeoutMs)) ? Number(config.mediaTimeoutMs) : 300000,
    artifactRetentionDays: Number.isFinite(Number(config?.artifactRetentionDays)) ? Number(config.artifactRetentionDays) : 7,
  };
  // HTTP transport follows env by default; the bundle patch sets proxy:'auto' to
  // also probe common local proxy ports (or an explicit URL can be configured).
  try { setProxySetting(cfg.proxy); } catch { /* ignore */ }

  /** Resolve the session working directory for one agent. */
  const workdirFor = (agent) => {
    const wd = ctx.get?.('workingDirectory');
    let cwd = '';
    try {
      if (wd !== undefined && agent?.session !== undefined && typeof wd.get === 'function') {
        cwd = wd.get(agent.session) || '';
      }
      if (cwd === '' && typeof wd?.defaultDirectory === 'string') cwd = wd.defaultDirectory;
    } catch { /* fall through to process cwd */ }
    if (cwd === '') cwd = process.cwd();
    return cwd;
  };
  /** Resolve the kb directory for one agent (session cwd/kb unless configured). */
  const kbDirFor = (agent) => (cfg.kbDir !== '' ? path.resolve(cfg.kbDir) : path.join(workdirFor(agent), 'kb'));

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
  registerCoreTools(ctx, { withLedger, cfg, kbDirFor, workdirFor, assertWritableDir });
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

function registerCoreTools(ctx, { withLedger, cfg, kbDirFor, workdirFor, assertWritableDir }) {
  registerTool(ctx, {
    name: 'rd_source_add',
    description:
      'Record source; returns id. video needs identifiers.platform.',
    parameters: jsonSchema({
      kind: { type: 'string', enum: [...SOURCE_KINDS] },
      title: { type: 'string' },
      identifiers: {
        type: 'object',
        properties: {
          doi: { type: 'string' },
          arxiv: { type: 'string' },
          pmid: { type: 'string' },
          pmcid: { type: 'string' },
          url: { type: 'string' },
          platform: { type: 'string' },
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
      },
      provenance: {
        type: 'object',
        properties: {
          how: { type: 'string', enum: [...PROVENANCE_HOW] },
          queryId: { type: 'string' },
          zoteroItemKey: { type: 'string' },
          zoteroAnnotationKey: { type: 'string' },
        },
      },
      classification: {
        type: 'object',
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
      const { record } = await ledger.addSource({ ...args, provenance: args.provenance });
      return { sourceId: record.id, kind: record.kind, title: record.title };
    }).then((x) => x.result),
  });

  registerTool(ctx, {
    name: 'rd_passage_add',
    description:
      'Quote with locator; dedupes by source+locator+text.',
    parameters: jsonSchema({
      sourceId: { type: 'string', description: 'Source id' },
      locator: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['page', 'timestamp', 'charRange'] },
          page: { type: 'number', description: '1-based' },
          endPage: { type: 'number' },
          tStart: { type: 'number', description: 'Seconds' },
          tEnd: { type: 'number' },
          start: { type: 'number' },
          end: { type: 'number' },
        },
        required: ['kind'],
      },
      content: { type: 'string', description: 'Quote' },
      captureMethod: { type: 'string', enum: ['captured', 'machine-transcript', 'model-supplied'] },
      frameRefs: {
        type: 'array',
        items: { type: 'string' },
        description: 'Frames file@sec',
      },
      bbox: {
        type: 'object',
        description: 'PDF region (pt)',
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
      'Record claim with evidence refs; human must sign.',
    parameters: jsonSchema({
      text: { type: 'string', description: 'Falsifiable sentence' },
      evidence: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            passageId: { type: 'string' },
            relation: {
              type: 'string',
              enum: ['supports', 'refutes', 'limits'],
            },
          },
          required: ['passageId'],
        },
      },
      sectionHint: { type: 'string', description: 'Target section' },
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
      'Record a three-leg gap (consensus, insufficiency, value); pending human /rule; soft phrases warn.',
    parameters: jsonSchema({
      type: { type: 'string', enum: [...GAP_TYPES] },
      consensus: { type: 'string', description: 'Agreed' },
      insufficiency: { type: 'string', description: 'Cannot answer; condition' },
      value: { type: 'string', description: 'Why it matters' },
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
      integrity: { type: 'object' },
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
          ...(v.integrity ? [`证据完整性：段落完整 ${v.integrity.passages?.intact ?? 0} / 旧记录 ${v.integrity.passages?.legacy ?? 0} / 摘要不符 ${v.integrity.passages?.modified ?? 0}；人签证据摘要过期 ${v.integrity.signedClaims?.stale ?? 0}`] : []),
          `下一步：${v.nextAction.reason}`,
          ...(v.problems.length === 0 ? [] : [
            '',
            `完整性问题 ${v.problems.length} 处：`,
            ...v.problems.slice(0, 5).map((p) => `· ${p.code ?? 'problem'}${p.id ? `:${p.id}` : ''} — ${p.message}`),
            ...(v.problems.length > 5 ? [`… 其余 ${v.problems.length - 5} 条见 rd_status 结构化结果`] : []),
          ]),
        ].join('\n');
      }),
      presentationMeta: (_args, value) => ({ rd_status: value }),
    },
    execute: async (_args, exec) => {
      const ledger = await peekLedger(kbDirFor(exec?.agent));
      const all = await ledger.load();
      return buildStatus(all);
    },
  });

  registerTool(ctx, {
    name: 'rd_library_find',
    description:
      'Ledger search (BM25 + Chinese bigrams); zotero read-only.',
    parameters: jsonSchema({
      query: { type: 'string', description: 'Keywords' },
      kinds: {
        type: 'array',
        items: { type: 'string', enum: ['source', 'passage', 'claim', 'gap'] },
        description: 'Kinds'
      },
      limit: { type: 'number', description: '1-50; default 8' },
      start: { type: 'number', description: 'Offset' },
      source: { type: 'string', enum: ['ledger', 'zotero'] },
    }, ['query']),
    output: {
      schema: jsonSchema({
        query: { type: 'string' },
        total: { type: 'number' },
        hits: { type: 'array' },
        source: { type: 'string' },
        status: { type: 'string' },
        note: { type: 'string' },
        start: { type: 'number' },
        truncated: { type: 'boolean' },
        annotationsTruncated: { type: 'boolean' },
        attachmentsTruncated: { type: 'boolean' },
        nextStart: { type: 'number' },
      }),
      render: renderText((v) => {
        if (v.source === 'zotero') {
          if (v.status !== 'ok') return `Zotero 读取失败：${v.status}${v.note ? `\n${v.note}` : ''}`;
          if (v.hits.length === 0) return `Zotero 没有命中「${v.query}」${v.note ? `\n${v.note}` : ''}`;
          const lines = [`Zotero 命中 ${v.total} 条${v.start ? `（从 ${v.start} 起）` : ''}（只读，未入账；入账用 rd_source_add，provenance zotero + key）：`];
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
          if (v.truncated) lines.push(`… 结果已截断${Number.isInteger(v.nextStart) ? `；下一页 start=${v.nextStart}` : ''}`);
          if (v.annotationsTruncated) lines.push('… 批注索引未拉全，批注可能缺失。');
          if (v.attachmentsTruncated) lines.push('… 附件索引未拉全，附件关联可能缺失。');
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
          const limit = Math.min(Math.max(1, Number(args.limit) || 8), 50);
          const start = Number.isFinite(Number(args.start)) && Number(args.start) > 0 ? Math.floor(Number(args.start)) : 0;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(new Error('zotero-budget-exceeded')), 25000);
          if (exec?.signal) {
            if (exec.signal.aborted) controller.abort(exec.signal.reason);
            else exec.signal.addEventListener('abort', () => controller.abort(exec.signal.reason), { once: true });
          }
          let r;
          try {
            r = await readZotero({ query: args.query, limit, start, dataDir: cfg.zoteroDataDir, signal: controller.signal });
          } finally {
            clearTimeout(timer);
          }
          if (r.status !== STATUS.OK) {
            return { query: args.query, total: 0, hits: [], source: 'zotero', status: r.status, note: r.note ?? r.reason ?? '', start, truncated: false };
          }
          // readZotero already applied Zotero's qmode=everything server-side (or
          // the tokenized DB-copy matcher). Do not re-filter here: annotations
          // and tags are valid hits and are absent from the old local haystack.
          const rawHits = Array.isArray(r.items) ? r.items : [];
          const total = Number.isInteger(r.total) ? r.total : rawHits.length;
          // Output budget: keep the tool result bounded even when one Zotero
          // item carries hundreds of annotations; tell the caller when trimmed.
          const MAX_HIT_CHARS = 300000;
          const MAX_ANNOTATIONS_PER_HIT = 50;
          const hits = [];
          let usedChars = 0;
          let annotationsTruncated = r.annotationsTruncated === true;
          for (const h of rawHits) {
            let clean = h;
            if (Array.isArray(h?.annotations) && h.annotations.length > MAX_ANNOTATIONS_PER_HIT) {
              clean = { ...h, annotations: h.annotations.slice(0, MAX_ANNOTATIONS_PER_HIT) };
              annotationsTruncated = true;
            }
            const size = JSON.stringify(clean).length;
            if (size > MAX_HIT_CHARS && Array.isArray(clean.annotations)) {
              clean = { ...clean, annotations: [] };
              annotationsTruncated = true;
            }
            const finalSize = JSON.stringify(clean).length;
            if (hits.length > 0 && usedChars + finalSize > MAX_HIT_CHARS) break;
            usedChars += finalSize;
            hits.push(clean);
          }
          const pageTruncated = hits.length < rawHits.length;
          const truncated = r.truncated === true || pageTruncated;
          const nextStart = start + hits.length;
          return {
            query: args.query,
            total,
            hits,
            source: 'zotero',
            status: STATUS.OK,
            note: r.note ?? '',
            start: Number.isInteger(r.start) ? r.start : start,
            truncated,
            ...(truncated ? { nextStart: pageTruncated ? nextStart : (r.nextStart ?? nextStart) } : {}),
            ...(annotationsTruncated ? { annotationsTruncated: true } : {}),
            ...(r.attachmentsTruncated === true ? { attachmentsTruncated: true } : {}),
          };
        } catch (error) {
          return { query: args.query, total: 0, hits: [], source: 'zotero', status: STATUS.ERROR, note: String(error?.message ?? error).slice(0, 200), truncated: false };
        }
      }
      const ledger = await peekLedger(kbDirFor(exec?.agent));
      const result = await ledger.find(args.query, {
        kinds: Array.isArray(args.kinds) ? args.kinds : undefined,
        limit: args.limit,
        start: args.start,
      });
      return { ...result, source: 'ledger', status: STATUS.OK };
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
        const lines = [`台账：${v.ledger.path} (${v.ledger.status})${v.ledger.note ? ` — ${v.ledger.note}` : ''}`, `ASR：${v.asr}`];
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
      const runtimeCfg = resolveAsrRuntimeCfg(cfg, workdirFor(exec?.agent));
      const caps = await probeCapabilities({ ctx, cfg: runtimeCfg, scope: exec?.agent });
      let ledgerStatus = 'not-initialized';
      let ledgerNote = 'Ledger is not created yet; the first write will initialize kb/.';
      try {
        assertWritableDir(dir);
        if (fs.existsSync(path.join(dir, 'ledger.json'))) {
          const ledger = await openLedger(dir);
          const st = buildStatus(await ledger.load());
          ledgerStatus = st.problems.length === 0 ? STATUS.OK : STATUS.PARTIAL;
          ledgerNote = st.problems.length === 0 ? 'Readable ledger.' : `${st.problems.length} integrity problem(s); see rd_status.`;
        }
      } catch (error) {
        ledgerStatus = STATUS.ERROR;
        ledgerNote = String(error?.message ?? error).slice(0, 200);
      }
      return {
        asr: runtimeCfg.asr,
        ledger: { path: dir, status: ledgerStatus, note: ledgerNote },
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
      const allowed = ['verified', 'disputed', 'unsupported'];
      if (parts.length >= 2 && !allowed.includes(parts[1])) {
        return { kind: 'error', text: `签字决定只能是 verified、disputed 或 unsupported；收到“${parts[1]}”。本次未写入任何签字。` };
      }
      const decision = parts.length >= 2 ? parts[1] : 'verified';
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
