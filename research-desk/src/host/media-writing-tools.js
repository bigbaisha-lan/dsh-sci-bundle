/**
 * Argument Ledger · Host tools for video argument cards and writing checks (v3).
 * ============================================================================
 *   rd_video   (op=probe|pack)      video metadata/subtitles -> argument card
 *   rd_writing (op=dissect|prepare|review|check)
 *
 * Optional capabilities: yt-dlp for metadata/subtitles, ffmpeg for frames,
 * PyMuPDF for PDF structure. Missing capability -> explicit unsupported status
 * with a hint, never a crash and never an invented timestamp.
 *
 * @module @research-desk/host/media-writing-tools
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';

import { STATUS } from '../contracts/index.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';
import { retrieveByUrl } from '../adapters/retrieve.js';
import {
  computeCoverage, parseSubtitles, buildArgumentCards, candidateTimes,
  findBinaries, ytdlpProbe, frameStatsAt, frameGate, ytdlpResolveStream,
} from '../adapters/media.js';
import { transcribeWithHostAsr } from '../adapters/asr.js';
import { extractPdfStructure, buildSpec } from '../adapters/pdf.js';
import { diagnoseDocument, analyseParagraph, analyseGap, splitSections } from '../core/lint.js';

function workdirFor(ctx, agent) {
  const wd = ctx.get?.('workingDirectory');
  try {
    if (wd !== undefined && agent?.session !== undefined && typeof wd.get === 'function') {
      const cwd = wd.get(agent.session);
      if (cwd) return cwd;
    }
    if (typeof wd?.defaultDirectory === 'string') return wd.defaultDirectory;
  } catch { /* ignore */ }
  return process.cwd();
}

/** Pure decision: which ASR route (if any) is allowed for this rd_video op.
 * Exported for tests; keeps probe cheap even when asr=host is configured. */
export function asrRouteFor({ op, hasSubtitles, asrMode }) {
  if (hasSubtitles) return 'none'; // subtitles win; never transcribe needlessly
  if (op !== 'pack') return 'none'; // probe never downloads/transcribes
  if (asrMode === 'host') return 'host';
  if (asrMode === 'endpoint') return 'endpoint';
  return 'none';
}

export function registerMediaWritingTools(ctx, { withLedger, cfg }) {
  /* ------------------------------------------------------------- rd_video */

  registerTool(ctx, {
    name: 'rd_video',
    description:
      'Video URL -> argument card: probe metadata/subtitles/coverage; pack frame-gated cards requiring proves. ASR opt-in; no invented timestamps.',
    parameters: jsonSchema({
      op: { type: 'string', enum: ['probe', 'pack'] },
      url: { type: 'string', description: 'Video URL.' },
      claim: { type: 'string', description: 'op=pack: falsifiable claim.' },
      frameTimes: {
        type: 'array', items: { type: 'number' },
        description: 'op=pack: frame times (s).',
      },
      proves: {
        type: 'array',
        items: { type: 'object', properties: { t: { type: 'number' }, proves: { type: 'string' }, by: { type: 'string' } }, required: ['t', 'proves'] },
        description: 'op=pack: what each frame proves; only these enter supports.',
      },
    }, ['op', 'url']),
    output: {
      schema: jsonSchema({ op: { type: 'string' }, status: { type: 'string' }, result: { type: 'object' } }),
      render: renderText((v) => {
        const r = v.result;
        const out = [`rd_video(${v.op}) 状态：${v.status}`];
        if (r?.title) out.push(`标题：${r.title}`, `平台：${r.platform} · 时长：${r.durationSec ?? '?'}s`);
        if (r?.transcript) {
          const label = r.transcript.source === 'host-asr' ? '机器转写（宿主 ASR，段级时间）' : '字幕';
          out.push(`${label}：${r.transcript.available ? `${r.transcript.segments?.length ?? 0} 段` : '无'} · 覆盖 ${r.transcript.coverage === null ? '未知' : `${Math.round(r.transcript.coverage * 100)}%`}${r.transcript.captionPartial ? '（部分字幕 captionPartial）' : ''}${r.transcript.asrPartial ? '（部分转写 asrPartial）' : ''}`);
          if (r.transcript.source === 'host-asr') out.push('注意：ASR 为机器转写，时间来自真实音频分块边界（段级，非逐词）；专名、数字与低置信内容需复核，不保证逐字精准。');
        }
        if (r?.asr && r.asr.requested && r.asr.requested !== 'off' && !r.asr.used) {
          out.push(`ASR 未使用（${r.asr.requested}）：${r.asr.reason ?? r.asr.status ?? 'unavailable'}${r.asr.providerId ? `（provider=${r.asr.providerId} phase=${r.asr.phase ?? '?'}）` : ''}`);
        }
        if (r?.frames) {
          out.push(`候选帧 ${r.frames.length}：保留 ${r.frames.filter((f) => !f.skipped).length} · 跳过 ${r.frames.filter((f) => f.skipped).length}（带原因）`);
          for (const f of r.frames.slice(0, 6)) out.push(f.skipped ? `· t=${f.t}s 跳过：${f.skipReason}` : `· t=${f.t}s ${f.proves ? `证明：${f.proves}` : '（无 proves，不进 supports）'}`);
        }
        if (r?.flags) out.push(`标记：${r.flags.length > 0 ? r.flags.join(', ') : '无'}`);
        if (r?.flags?.includes('no-transcript')) out.push('没有转录：不产出口头上的论点卡；可提供字幕文件，或配置 asr=host 并准备就绪的宿主本地 ASR provider。');
        return out.filter(Boolean).join('\n');
      }),
    },
    execute: async (args, exec) => {
      const url = String(args.url ?? '').trim();
      if (url === '') return { op: args.op, status: STATUS.ERROR, result: { error: 'url is required' } };
      try {
        const bins = await findBinaries();
        const yt = await ytdlpProbe(url, { ytdlpPath: bins.ytdlp });
        const subtitleSegments = Array.isArray(yt.segments) ? yt.segments : [];
        let segments = subtitleSegments;
        let transcriptSource = subtitleSegments.length > 0 ? 'ytdlp' : 'none';
        let asrInfo = { requested: cfg.asr ?? 'off', attempted: false, used: false };
        // ASR downloads audio + transcribes; only op=pack is allowed to do that
        // work. A probe stays a cheap metadata/subtitle/coverage check.
        const asrRoute = asrRouteFor({ op: args.op, hasSubtitles: subtitleSegments.length > 0, asrMode: cfg.asr });
        if (asrRoute === 'host') {
          const r = await transcribeWithHostAsr({
            speech: ctx.get?.('speechToText'),
            url,
            ytdlpPath: bins.ytdlp,
            ffmpegPath: bins.ffmpeg,
          });
          const { segments: asrSegments, ...meta } = r;
          asrInfo = { requested: 'host', ...meta };
          if (r.used && Array.isArray(asrSegments) && asrSegments.length > 0) {
            segments = asrSegments;
            transcriptSource = 'host-asr';
          }
        } else if (asrRoute === 'endpoint') {
          asrInfo = { requested: 'endpoint', attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'endpoint-not-implemented' };
        }
        if (args.op === 'probe' && cfg.asr === 'host' && subtitleSegments.length === 0) {
          asrInfo = { requested: 'host', attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'asr-only-on-pack' };
        }
        if (args.op === 'probe') {
          const platform = /youtu/u.test(url) ? 'youtube' : /bilibili|b23\.tv/u.test(url) ? 'bilibili' : 'other';
          const base = await retrieveByUrl(url, { web: ctx.get?.('web') });
          const durationSec = yt.durationSec ?? base.raw?.durationSec ?? 0;
          const coverage = segments.length > 0 ? computeCoverage(segments, durationSec) : { coverage: 0, partial: true };
          const flags = [];
          if (segments.length === 0) flags.push('no-transcript');
          if (transcriptSource === 'host-asr') {
            flags.push('asr-machine-transcript', 'asr-segment-timestamps');
            if (coverage.partial) flags.push('asr-partial');
          } else if (segments.length > 0 && coverage.partial) {
            flags.push('caption-partial');
          }
          if (cfg.asr === 'host' && !asrInfo.used) flags.push(`asr-unavailable:${asrInfo.reason ?? asrInfo.status ?? 'unknown'}`);
          return {
            op: 'probe',
            status: yt.status === STATUS.OK ? STATUS.OK : (base.capability.status === STATUS.OK ? STATUS.PARTIAL : yt.status),
            result: {
              title: yt.title ?? base.title,
              platform,
              durationSec,
              transcript: {
                available: segments.length > 0,
                source: transcriptSource,
                machine: transcriptSource === 'host-asr',
                timestampPrecision: transcriptSource === 'host-asr' ? 'chunk-boundary-segment' : 'cue',
                segments: segments.slice(0, 200),
                coverage: coverage.coverage,
                captionPartial: transcriptSource !== 'host-asr' ? coverage.partial : false,
                asrPartial: transcriptSource === 'host-asr' ? coverage.partial : false,
              },
              asr: asrInfo,
              chapters: [],
              flags,
              bins: { ytdlp: bins.ytdlp ?? null, ffmpeg: bins.ffmpeg ?? null },
            },
          };
        }
        // op=pack
        const durationSec = yt.durationSec ?? 0;
        const times = Array.isArray(args.frameTimes) && args.frameTimes.length > 0
          ? args.frameTimes.map(Number).filter((n) => Number.isFinite(n) && n >= 2)
          : candidateTimes({ segments, durationSec, maxCandidates: 8 });
        const frames = [];
        let gateImplemented = false;
        let frameNote = null;
        if (bins.ffmpeg !== null && times.length > 0) {
          // ffmpeg cannot open a watch page directly; resolve a direct stream
          // URL first (lowest quality is enough for frame statistics).
          let source = url;
          if (/youtube\.com|youtu\.be/iu.test(url)) {
            const stream = await ytdlpResolveStream(url, { ytdlpPath: bins.ytdlp });
            if (stream.status === STATUS.OK) source = stream.url;
            else frameNote = `${stream.status}:${stream.reason ?? 'no-stream'}`;
          }
          if (frameNote === null) {
            for (const t of times) {
              const st = await frameStatsAt(bins.ffmpeg, source, t, { timeoutMs: 15000 });
              if (!st.ok) continue;
              gateImplemented = true;
              const gate = frameGate({ t, std: st.std, centerStd: st.centerStd });
              frames.push({ t, std: st.std, centerStd: st.centerStd, accepted: gate.accepted, skipReason: gate.skipReason });
            }
          }
        }
        const card = buildArgumentCards({
          url,
          title: yt.title ?? '',
          platform: /youtu/u.test(url) ? 'youtube' : /bilibili|b23\.tv/u.test(url) ? 'bilibili' : 'other',
          durationSec,
          segments,
          frameCandidates: frames,
          provesBy: Array.isArray(args.proves) ? args.proves : [],
          claim: args.claim,
          transcriptSource,
        });
        // When frames could not be extracted, say so explicitly (and why).
        if (!gateImplemented) {
          card.flags.push('no-frames-extracted');
          if (frameNote !== null) card.flags.push(`frame-note:${frameNote}`);
          if (bins.ffmpeg === null) card.flags.push('ffmpeg-unavailable');
          card.frames = frames.map((f) => ({ t: f.t, skipped: true, skipReason: 'ffmpeg-unavailable-or-remote-fetch-failed' }));
          card.counts.framesCandidate = frames.length;
        }
        if (cfg.asr === 'host' && !asrInfo.used) card.flags.push(`asr-unavailable:${asrInfo.reason ?? asrInfo.status ?? 'unknown'}`);
        return { op: 'pack', status: STATUS.OK, result: { ...card, asr: asrInfo, sourceStatus: yt.status } };
      } catch (error) {
        return { op: args.op, status: STATUS.ERROR, result: { error: String(error?.message ?? error).slice(0, 300) } };
      }
    },
  });

  /* ----------------------------------------------------------- rd_writing */

  registerTool(ctx, {
    name: 'rd_writing',
    description:
      'Writing: dissect PDFs (TOC first), prepare (needs human-signed claim+evidence), review/check Markdown (zh/en); findings, no scores.',
    parameters: jsonSchema({
      op: { type: 'string', enum: ['dissect', 'prepare', 'review', 'check'] },
      files: { type: 'array', items: { type: 'string' }, description: 'dissect: 5-10 PDF paths.' },
      text: { type: 'string', description: 'check: paragraph/Markdown.' },
      markdown: { type: 'string', description: 'review: full Markdown.' },
      gapHeading: { type: 'string', description: 'Gap heading; default 缺口.' },
      mode: { type: 'string', enum: ['paragraph', 'manuscript'], description: 'check: paragraph (default) or manuscript.' },
    }, ['op']),
    output: {
      schema: jsonSchema({ op: { type: 'string' }, status: { type: 'string' }, result: { type: 'object' } }),
      render: renderText((v) => {
        const r = v.result;
        const out = [`rd_writing(${v.op}) 状态：${v.status}`];
        if (v.op === 'dissect') {
          out.push(`解析成功 ${r.samplesUsed} 篇，失败 ${r.samplesFailed} 篇；节数 ${r.sections.length}`);
          out.push(`角色分布：${JSON.stringify(r.roleCounts)}`);
          if (r.sections.length > 0) out.push('节功能（前 12）：', ...r.sections.slice(0, 12).map((s) => `· [${s.role}] ${s.title} (p.${s.page})`));
          if (r.samplesUsed < 5) out.push('注意：成功解析少于 5 篇，规格仅供参考，不足以作为结论。');
          out.push(r.note);
        } else if (v.op === 'prepare') {
          out.push(r.ready ? '可以准备起草任务。' : '拒绝起草：证据不足。');
          out.push(r.reason);
          if (r.inputs) out.push(`输入：人签主张 ${r.inputs.verifiedClaims} 条，证据段落 ${r.inputs.evidencePassages} 段`);
        } else if (v.op === 'review') {
          const t = r.totals;
          out.push(`全文 ${t.paragraphs} 段：退回罗列 ${t.regressed} · 弱段 ${t.weak} · 软缺口 ${t.gapBlocked}`);
          if (r.firstAttention) out.push(`先看：「${r.firstAttention.heading}」第 ${r.firstAttention.paragraphIndex + 1} 段——${r.firstAttention.reason}`);
          else out.push('没有发现需要优先处理的位置。');
          out.push(r.note);
        } else if (v.op === 'check') {
          out.push(r.verdict ? `判定：${r.verdict}（lang=${r.lang}）` : `全文 ${r.totals?.paragraphs ?? 0} 段`);
          const findings = r.findings ?? [];
          if (findings.length === 0 && r.firstAttention === null) out.push('没有检测到问题。');
          for (const f of findings.slice(0, 8)) out.push(`· [${f.severity}] ${f.message}\n  依据：${f.evidence}`);
          if (r.firstAttention) out.push(`先看：「${r.firstAttention.heading}」第 ${r.firstAttention.paragraphIndex + 1} 段——${r.firstAttention.reason}`);
        }
        return out.join('\n');
      }),
    },
    execute: async (args, exec) => {
      const op = args.op;
      const workdir = workdirFor(ctx, exec?.agent);
      try {
        if (op === 'dissect') {
          const files = Array.isArray(args.files) ? args.files.filter((f) => typeof f === 'string' && f.trim() !== '') : [];
          const samples = [];
          for (const file of files.slice(0, 12)) {
            const r = await extractPdfStructure(file);
            samples.push({ file, ...r });
          }
          const spec = buildSpec(samples);
          return { op, status: samples.some((s) => s.status === STATUS.OK) ? STATUS.OK : STATUS.UNSUPPORTED, result: { ...spec, failures: samples.filter((s) => s.status !== STATUS.OK).map((s) => ({ file: s.file, status: s.status, missing: s.missing ?? null })) } };
        }
        if (op === 'prepare') {
          const opened = await withLedger(exec?.agent, async (ledger) => {
            const all = await ledger.load();
            const verified = all.claims.filter((c) => c.status === 'verified' && c.authority === 'human' && (c.evidence ?? []).length > 0);
            const passageIds = new Set(verified.flatMap((c) => c.evidence.map((e) => e.passageId)));
            const evidencePassages = all.passages.filter((p) => passageIds.has(p.id)).length;
            return { verifiedClaims: verified.length, evidencePassages, sources: all.sources.length, claims: all.claims.length };
          });
          const inputs = opened.result;
          let ready = true;
          const reasons = [];
          if (inputs.verifiedClaims === 0) { ready = false; reasons.push('台账里没有经人签确认且有证据的主张（先用 /sign 确认）'); }
          return { op, status: ready ? STATUS.OK : STATUS.BLOCKED, result: { ready, reason: reasons.join('；') || '证据链已闭合，可以组装起草任务。', inputs } };
        }
        if (op === 'review') {
          const markdown = typeof args.markdown === 'string' ? args.markdown : '';
          if (markdown.trim() === '') return { op, status: STATUS.ERROR, result: { error: 'markdown is required' } };
          const diag = diagnoseDocument(markdown, { gapHeading: args.gapHeading ?? '缺口' });
          return { op, status: STATUS.OK, result: diag };
        }
        if (op === 'check') {
          const text = typeof args.text === 'string' ? args.text : '';
          if (text.trim() === '') return { op, status: STATUS.ERROR, result: { error: 'text is required' } };
          if (args.mode === 'manuscript') {
            return { op, status: STATUS.OK, result: diagnoseDocument(text, { gapHeading: args.gapHeading ?? '缺口' }) };
          }
          const para = analyseParagraph(text);
          const hasGapHint = /缺口|gap/iu.test(text);
          const gap = hasGapHint ? analyseGap(text) : undefined;
          return { op, status: STATUS.OK, result: { ...para, ...(gap ? { gap } : {}) } };
        }
        return { op, status: STATUS.ERROR, result: { error: `unknown op ${String(op)}` } };
      } catch (error) {
        return { op, status: STATUS.ERROR, result: { error: String(error?.message ?? error).slice(0, 300) } };
      }
    },
  });
}
