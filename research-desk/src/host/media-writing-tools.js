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

import { promises as fs, existsSync, statSync } from 'node:fs';
import path from 'node:path';

import { STATUS } from '../contracts/index.js';
import { pruneExpiredArtifacts } from '../core/hygiene.js';
import { resolveAsrRuntimeCfg } from '../core/asr-env.js';
import { assertPublicHttpUrl } from '../adapters/url-policy.js';
import { registerTool, renderText, jsonSchema } from './tool-kit.js';
import { retrieveByUrl } from '../adapters/retrieve.js';
import {
  buildArgumentCards, candidateTimes, detectSceneCuts, mergeCandidateTimes,
  findBinaries, ytdlpProbe, frameStatsAt, frameGate, ytdlpResolveStream,
  frameArtifactPath, normalizeChapters, buildTranscriptView,
} from '../adapters/media.js';
import { transcribeWithHostAsr, transcribeWithFasterWhisper, canonicalAsrMode } from '../adapters/asr.js';
import { routeAsrModel } from '../adapters/asr-faster-whisper.js';
import { inspectAligner, alignTranscript } from '../adapters/alignment.js';
import { describeFrames } from '../adapters/vlm.js';
import { ocrImages } from '../adapters/ocr.js';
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

/** Find a previously downloaded media file for this video (used by L3 alignment). */
function findCachedMedia(workdir, url) {
  const s = String(url ?? '');
  const bv = /\b(BV[0-9A-Za-z]{8,})\b/u.exec(s)?.[1];
  const yt = /[?&]v=([A-Za-z0-9_-]{6,})/u.exec(s)?.[1];
  const id = bv ?? yt;
  if (!id) return '';
  const platform = bv ? 'bilibili' : yt ? 'youtube' : '';
  if (!platform) return '';
  const dir = path.join(workdir, '.desk', 'retrieval', 'media', platform);
  for (const ext of ['.m4a', '.mp3', '.wav', '.mp4', '.webm']) {
    const p = path.join(dir, `${id}${ext}`);
    try { if (existsSync(p) && statSync(p).size > 1000) return p; } catch { /* next */ }
  }
  return '';
}

/** Pure decision: which ASR route (if any) is allowed for this rd_video op.
 * Exported for tests; keeps probe cheap even when asr=host is configured. */
export function asrRouteFor({ op, hasSubtitles, asrMode }) {
  if (hasSubtitles) return 'none'; // subtitles win; never transcribe needlessly
  if (op !== 'pack') return 'none'; // probe never downloads/transcribes
  if (asrMode === 'host') return 'host';
  if (asrMode === 'faster-whisper' || asrMode === 'local') return 'faster-whisper';
  if (asrMode === 'endpoint') return 'endpoint';
  return 'none';
}

function asrReason(asrInfo) {
  return asrInfo?.reason ?? asrInfo?.status ?? null;
}

export function registerMediaWritingTools(ctx, { withLedger, cfg, mediaDeps = {} }) {
  // Seams for offline tests: production callers need not pass mediaDeps.
  const deps = {
    findBinaries, ytdlpProbe, retrieveByUrl, frameStatsAt, ytdlpResolveStream,
    detectSceneCuts, transcribeWithHostAsr, transcribeWithFasterWhisper, ocrImages,
    alignTranscript, describeFrames, ...mediaDeps,
  };
  /* ------------------------------------------------------------- rd_video */

  registerTool(ctx, {
    name: 'rd_video',
    timeoutMs: (Number(cfg.asrTimeoutMs) > 0 ? Number(cfg.asrTimeoutMs) : 1800000) + 60000,
    description:
      'Video URL to argument card: probe metadata/subtitles/coverage; pack frame-gated claims needing proves; ASR optional; no invented timestamps.',
    parameters: jsonSchema({
      op: { type: 'string', enum: ['probe', 'pack'] },
      url: { type: 'string', description: 'Video URL' },
      claim: { type: 'string', description: 'pack: falsifiable claim' },
      frameTimes: {
        type: 'array', items: { type: 'number' },
        description: 'pack: frame times (s)',
      },
      proves: {
        type: 'array',
        items: { type: 'object', properties: { t: { type: 'number' }, proves: { type: 'string' }, by: { type: 'string' } }, required: ['t', 'proves'] },
        description: 'pack: frame proof; enters supports',
      },
    }, ['op', 'url']),
    output: {
      schema: jsonSchema({ op: { type: 'string' }, status: { type: 'string' }, result: { type: 'object' } }),
      render: renderText((v) => {
        const r = v.result;
        const out = [`rd_video(${v.op}) 状态：${v.status}`];
        if (r?.error) out.push(`错误：${r.error}`);
        if (r?.title) out.push(`标题：${r.title}`, `平台：${r.platform} · 时长：${r.durationSec ?? '?'}s`);
        if (r?.transcript) {
          const label = r.transcript.source === 'host-asr'
            ? '机器转写（宿主 ASR，段级时间）'
            : r.transcript.source === 'faster-whisper-local' ? '机器转写（本地 faster-whisper）' : '字幕';
          out.push(`${label}：${r.transcript.available ? `${r.transcript.segments?.length ?? 0} 段` : '无'} · 覆盖 ${r.transcript.coverage === null ? '未知' : `${Math.round(r.transcript.coverage * 100)}%`}${r.transcript.captionPartial ? '（部分字幕 captionPartial）' : ''}${r.transcript.asrPartial ? '（部分转写 asrPartial）' : ''}`);
          if (r.transcript.available && r.transcript.machine) {
            const timing = r.transcript.timestampPrecision === 'word'
              ? '词级时间（引擎实际输出）'
              : r.transcript.timestampPrecision === 'segment' ? '引擎段级时间' : '真实音频分块边界（段级，非逐词）';
            out.push(`注意：ASR 为机器转写，时间来自${timing}；专名、数字与低置信内容需复核，不保证逐字精准。${r.transcript.lowConfidenceSegments > 0 ? ` 低置信段 ${r.transcript.lowConfidenceSegments} 条。` : ''}${r.transcript.truncated ? ' 输出已截断，见 wordsTruncated/truncated。' : ''}`);
          }
        }
        if (r?.asr && r.asr.requested && r.asr.requested !== 'off' && !r.asr.used) {
          out.push(`ASR 未使用（${r.asr.requested}）：${r.asr.reason ?? r.asr.status ?? 'unavailable'}${r.asr.providerId ? `（provider=${r.asr.providerId} phase=${r.asr.phase ?? '?'}）` : ''}`);
        }
        if (r?.frames) {
          out.push(`候选帧 ${r.frames.length}：保留 ${r.frames.filter((f) => !f.skipped).length} · 跳过 ${r.frames.filter((f) => f.skipped).length}（带原因）`);
          for (const f of r.frames.slice(0, 6)) {
            const ocrBit = typeof f.ocrText === 'string' && f.ocrText.trim() !== '' ? ` · OCR: ${String(f.ocrText).replace(/\s+/gu, ' ').slice(0, 80)}` : '';
            const vlmBit = typeof f.vlmDescription === 'string' && f.vlmDescription.trim() !== '' ? ` · VLM[${f.vlmEngine ?? 'model'}]: ${String(f.vlmDescription).replace(/\s+/gu, ' ').slice(0, 100)}` : '';
            out.push(f.skipped ? `· t=${f.t}s 跳过：${f.skipReason}${f.framePath ? ` · 帧：${f.framePath}` : ''}` : `· t=${f.t}s ${f.proves ? `证明（${f.provesBy ?? 'model'}）：${f.proves}` : '（无 proves，不进 supports）'}${f.framePath ? ` · 帧：${f.framePath}` : ''}${ocrBit}${vlmBit}`);
          }
        }
        if (r?.flags) out.push(`标记：${r.flags.length > 0 ? r.flags.join(', ') : '无'}`);
        if (r?.layerReport) {
          const L = r.layerReport;
          out.push(`分层读取：L0 ${L.L0_media.status} · L1 字幕 ${L.L1_subtitles.status}(${L.L1_subtitles.segments}) · L2 ASR ${L.L2_asr.status}[route=${L.L2_asr.route?.group ?? 'none'}/${L.L2_asr.route?.model ?? '-'}, ${L.L2_asr.route?.reason ?? '-'}] · L3 时间 ${L.L3_alignment.timestampQuality}(${L.L3_alignment.aligner}${L.L3_alignment.reason ? `, ${L.L3_alignment.reason}` : ''}${L.L3_alignment.detail ? `: ${L.L3_alignment.detail.slice(0, 120)}` : ''}, words=${L.L3_alignment.wordsAligned ?? '-'}) · L4 帧 ${L.L4_visual.framesAccepted} / OCR ${L.L4_visual.ocr.engine} / VLM ${L.L4_visual.vlm.status}(${L.L4_visual.vlm.frames}) · L5 融合 ${L.L5_fusion.selectedTranscript}`);
        }
        if (r?.chapters?.length > 0) out.push(`章节 ${r.chapters.length}：${r.chapters.slice(0, 8).map((c) => `${c.title}@${c.tStart}s`).join('；')}`);
        if (r?.steps?.length > 0) out.push(`步骤 ${r.steps.length}：`, ...r.steps.slice(0, 6).map((s) => `· ${s.order}. [${s.tStart}s] ${s.text}（${s.provesBy}）`));
        if (r?.flags?.includes('no-transcript')) out.push('没有转录：不产出 claim/supports/steps；可提供字幕文件，或配置 asr=host / asr=faster-whisper 后重试 op=pack。');
        return out.filter(Boolean).join('\n');
      }),
    },
    execute: async (args, exec) => {
      const signal = exec?.signal;
      const url = String(args.url ?? '').trim();
      if (url === '') return { op: args.op, status: STATUS.ERROR, result: { error: 'url is required' } };
      try { await assertPublicHttpUrl(url); } catch (error) {
        return { op: args.op, status: STATUS.BLOCKED, result: { error: `url refused by outbound policy: ${error?.message ?? error}` } };
      }
      try {
        const workdir = workdirFor(ctx, exec?.agent);
        const runtimeCfg = resolveAsrRuntimeCfg(cfg, workdir);
        const asrMode = canonicalAsrMode(runtimeCfg?.asr);
        const bins = await deps.findBinaries();
        const yt = await deps.ytdlpProbe(url, { ytdlpPath: bins.ytdlp, signal, cfg: runtimeCfg });
        const subtitleSegments = Array.isArray(yt.segments) ? yt.segments : [];
        let segments = subtitleSegments;
        let transcriptSource = subtitleSegments.length > 0 ? 'ytdlp' : 'none';
        let asrInfo = { requested: asrMode, attempted: false, used: false };
        // ASR downloads audio + transcribes; only op=pack is allowed to do that
        // work. A probe stays a cheap metadata/subtitle/coverage check.
        const asrRoute = asrRouteFor({ op: args.op, hasSubtitles: subtitleSegments.length > 0, asrMode });
        if (asrRoute === 'host') {
          const r = await deps.transcribeWithHostAsr({
            speech: ctx.get?.('speechToText'),
            url,
            ytdlpPath: bins.ytdlp,
            ffmpegPath: bins.ffmpeg,
            language: runtimeCfg.asrLanguage && runtimeCfg.asrLanguage !== 'auto' ? runtimeCfg.asrLanguage : undefined,
            signal,
          });
          const { segments: asrSegments, ...meta } = r;
          asrInfo = { requested: 'host', ...meta };
          if (r.used && Array.isArray(asrSegments) && asrSegments.length > 0) {
            segments = asrSegments;
            transcriptSource = 'host-asr';
          }
        } else if (asrRoute === 'faster-whisper') {
          const r = await deps.transcribeWithFasterWhisper({
            cfg: runtimeCfg,
            url,
            ytdlpPath: bins.ytdlp,
            language: runtimeCfg.asrLanguage,
            timeoutMs: runtimeCfg.asrTimeoutMs,
            signal: exec?.signal,
          });
          const { segments: asrSegments, ...meta } = r;
          asrInfo = { requested: 'faster-whisper', ...meta };
          if (r.used && Array.isArray(asrSegments) && asrSegments.length > 0) {
            segments = asrSegments;
            transcriptSource = 'faster-whisper-local';
          }
        } else if (asrRoute === 'endpoint') {
          asrInfo = { requested: 'endpoint', attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'endpoint-not-implemented' };
        }
        if (asrRoute === 'none') {
          if (subtitleSegments.length > 0 && asrMode !== 'off') {
            asrInfo = { requested: asrMode, attempted: false, used: false, reason: 'subtitles-priority' };
          } else if (args.op === 'probe' && asrMode !== 'off') {
            asrInfo = { requested: asrMode, attempted: false, used: false, status: STATUS.UNSUPPORTED, reason: 'asr-only-on-pack' };
          }
        }
        if (args.op === 'probe') {
          const platform = /youtu/u.test(url) ? 'youtube' : /bilibili|b23\.tv/u.test(url) ? 'bilibili' : 'other';
          const base = await deps.retrieveByUrl(url, { web: ctx.get?.('web'), signal });
          const durationSec = yt.durationSec ?? base.raw?.durationSec ?? 0;
          const transcript = buildTranscriptView({
            segments,
            durationSec,
            transcriptSource,
            asr: asrInfo,
            asrPartial: asrInfo.status === STATUS.PARTIAL || (Array.isArray(asrInfo.failures) && asrInfo.failures.length > 0),
          });
          const flags = [];
          if (!transcript.available) flags.push('no-transcript');
          else if (!transcript.machine && transcript.captionPartial) flags.push('caption-partial');
          if (!transcript.available && asrReason(asrInfo)) flags.push(`asr-probe-skipped:${asrReason(asrInfo)}`);
          return {
            op: 'probe',
            status: yt.status === STATUS.OK ? STATUS.OK : (base.capability.status === STATUS.OK ? STATUS.PARTIAL : yt.status),
            result: {
              title: yt.title ?? base.title,
              platform,
              durationSec,
              transcript,
              asr: asrInfo,
              chapters: normalizeChapters(yt.chapters ?? []),
              flags,
              bins: { ytdlp: bins.ytdlp ?? null, ffmpeg: bins.ffmpeg ?? null },
            },
          };
        }
        // op=pack
        const durationSec = yt.durationSec ?? 0;
        const chapters = normalizeChapters(yt.chapters ?? []);
        const requestedTimes = Array.isArray(args.frameTimes) ? args.frameTimes.map(Number).filter((n) => Number.isFinite(n) && n >= 0) : [];
        if (requestedTimes.length > 12) {
          return { op: 'pack', status: STATUS.ERROR, result: { error: 'frameTimes accepts at most 12 timestamps per call.' } };
        }
        const uniqueTimes = [...new Set(requestedTimes.map((n) => Math.round(n * 100) / 100))].sort((a, b) => a - b)
          .filter((n) => n >= 2 && (durationSec <= 0 || n <= durationSec + 1));
        if (requestedTimes.length > 0 && uniqueTimes.length === 0) {
          return { op: 'pack', status: STATUS.ERROR, result: { error: 'frameTimes contains no valid timestamps (need >= 2s and <= video duration); pass none to auto-select candidates.' } };
        }
        const explicitTimes = uniqueTimes.length > 0;
        let times = explicitTimes
          ? uniqueTimes
          : candidateTimes({ chapters, segments, durationSec, maxCandidates: 8 });
        await pruneExpiredArtifacts(workdir, cfg);
        const frames = [];
        let gateImplemented = false;
        let frameNote = null;
        const frameDeadline = Date.now() + 180000;
        let resolvedSource = url;
        if (bins.ffmpeg !== null && times.length > 0) {
          // ffmpeg cannot open a watch page directly; resolve a direct stream
          // URL first (lowest quality is enough for frame statistics).
          {
            const stream = await deps.ytdlpResolveStream(url, { ytdlpPath: bins.ytdlp, timeoutMs: Math.max(1000, frameDeadline - Date.now()), signal, cfg: runtimeCfg });
            if (stream.status === STATUS.OK) resolvedSource = stream.url;
            else frameNote = `${stream.status}:${stream.reason ?? 'no-stream'}`;
          }
          if (frameNote === null) {
            if (!explicitTimes) {
              // Auto mode: real scene cuts + chapters/turn cues + uniform grid,
              // merged with a minimum gap and capped (see mergeCandidateTimes).
              const semantic = candidateTimes({ chapters, segments, durationSec, minGapSec: 6, maxCandidates: 12 });
              const scene = await deps.detectSceneCuts(bins.ffmpeg, resolvedSource, {
                timeoutMs: Math.max(1000, Math.min(45000, frameDeadline - Date.now())), signal,
              }).catch(() => ({ times: [] }));
              times = mergeCandidateTimes({ semantic, scene: scene?.times ?? [], durationSec, minGapSec: 6, maxCandidates: 10 });
              if (times.length === 0) times = candidateTimes({ chapters, segments, durationSec, maxCandidates: 8 });
            }
            for (const t of times) {
              if (signal?.aborted || Date.now() >= frameDeadline) { frameNote ??= signal?.aborted ? 'error:aborted' : 'error:frame-budget-exhausted'; break; }
              const framePath = frameArtifactPath(workdir, url, t);
              const st = await deps.frameStatsAt(bins.ffmpeg, resolvedSource, t, { timeoutMs: Math.max(1000, Math.min(15000, frameDeadline - Date.now())), framePath, referer: url, signal });
              if (!st.ok) continue;
              gateImplemented = true;
              const gate = frameGate({ t, std: st.std, centerStd: st.centerStd });
              frames.push({
                t, std: st.std, centerStd: st.centerStd,
                accepted: gate.accepted, skipReason: gate.skipReason,
                ...(typeof st.framePath === 'string' && st.framePath !== '' ? { framePath: st.framePath } : {}),
              });
            }
          }
        }
        // Optional local OCR over the accepted frame images (on-screen text,
        // slides, captions burned into video). Missing OCR → frames stay as-is.
        if (frames.some((f) => f.accepted && typeof f.framePath === 'string' && f.framePath !== '')) {
          try {
            const ocr = await deps.ocrImages(frames.filter((f) => f.accepted && f.framePath).map((f) => f.framePath), runtimeCfg, { timeoutMs: 120000, signal });
            if (ocr?.ok) {
              const byPath = new Map((ocr.results ?? []).map((x) => [x.path, x]));
              for (const f of frames) {
                const hit = f.framePath ? byPath.get(f.framePath) : null;
                if (hit && typeof hit.text === 'string' && hit.text.trim() !== '') {
                  f.ocrText = hit.text;
                  if (Number.isFinite(hit.avgConfidence)) f.ocrAvgConfidence = hit.avgConfidence;
                }
              }
            }
          } catch { /* OCR is optional; frames remain usable without it */ }
        }
        // L4 optional VLM descriptions (host conversation model or local VLM).
        // Must run before buildArgumentCards so descriptions reach card.frames.
        const acceptedPaths = frames.filter((f) => f.accepted && typeof f.framePath === 'string' && f.framePath !== '').map((f) => f.framePath);
        let vlmInfo = { status: STATUS.UNSUPPORTED, engine: 'none', model: null, reason: 'no-local-vlm-model', results: [] };
        if (acceptedPaths.length > 0 && runtimeCfg.vlmEnabled !== false && runtimeCfg.vlmBackend !== 'off') {
          try {
            const v = await deps.describeFrames(acceptedPaths.slice(0, 4), runtimeCfg, { ctx, signal, timeoutMs: 120000 });
            vlmInfo = { ...v, results: (v.results ?? []).map(({ path: p, text, confidence, error, engine, model, sourceKind }) => ({ path: p, text, ...(confidence !== undefined ? { confidence } : {}), ...(engine ? { engine } : {}), ...(model ? { model } : {}), ...(sourceKind ? { sourceKind } : {}), ...(error ? { error } : {}) })) };
            const byPath = new Map((v.results ?? []).map((x) => [x.path, x]));
            for (const f of frames) {
              const hit = f.framePath ? byPath.get(f.framePath) : null;
              if (hit && typeof hit.text === 'string' && hit.text.trim() !== '') {
                f.vlmDescription = hit.text;
                f.vlmSourceKind = hit.sourceKind ?? 'model-description';
                if (hit.engine) f.vlmEngine = hit.engine;
              }
            }
          } catch { /* VLM is optional; never invent a description */ }
        }
        // rd_video is called by the model: a `proves` string and its `by` are
        // model-authored tool input, so the host never stamps them as human.
        // Pure buildArgumentCards callers with trusted provenance may still
        // pass `by: 'human' | 'vlm'` explicitly.
        const provesBy = Array.isArray(args.proves)
          ? args.proves.map((p) => (p && typeof p === 'object' ? { ...p, by: 'model' } : p))
          : [];
        const card = buildArgumentCards({
          url,
          title: yt.title ?? '',
          platform: /youtu/u.test(url) ? 'youtube' : /bilibili|b23\.tv/u.test(url) ? 'bilibili' : 'other',
          durationSec,
          segments,
          frameCandidates: frames,
          provesBy,
          claim: args.claim,
          transcriptSource,
          chapters,
          asr: asrInfo,
          asrPartial: asrInfo.status === STATUS.PARTIAL || (Array.isArray(asrInfo.failures) && asrInfo.failures.length > 0),
        });
        const acceptedFrames = frames.filter((f) => f && f.accepted !== false && typeof f.framePath === 'string' && f.framePath !== '').length;
        // L2 language routing audit (which local model was selected by language).
        const textSample = segments.slice(0, 8).map((s) => String(s.text ?? '')).join(' ');
        const cjkChars = (textSample.match(/[\p{Script=Han}]/gu) ?? []).length;
        const latinChars = (textSample.match(/[A-Za-z]/gu) ?? []).length;
        const detectedLanguage = runtimeCfg.asrLanguage && runtimeCfg.asrLanguage !== 'auto'
          ? runtimeCfg.asrLanguage
          : (cjkChars > latinChars ? 'zh' : latinChars > cjkChars ? 'en' : 'auto');
        const routed = routeAsrModel(runtimeCfg, { language: detectedLanguage });
        const asrLanguageRoute = {
          language: routed.language, group: routed.group, mode: routed.mode,
          engine: asrRoute === 'host' ? 'host-local' : asrRoute === 'faster-whisper' ? 'faster-whisper' : 'none',
          model: routed.modelPath ? path.basename(routed.modelPath) : null,
          source: routed.source, reason: routed.reason,
          detectedFrom: runtimeCfg.asrLanguage && runtimeCfg.asrLanguage !== 'auto' ? 'config' : (detectedLanguage === 'auto' ? 'auto' : 'transcript-sample'),
          appliedToThisRun: Boolean(runtimeCfg.asrLanguage && runtimeCfg.asrLanguage !== 'auto'),
        };
        // L3 forced alignment / honest timestamp quality.
        const alignerInfo = inspectAligner(runtimeCfg);
        const alignment = await deps.alignTranscript({
          segments, wordsTotal: card.transcript?.wordsTotal ?? 0,
          audioPath: findCachedMedia(workdir, url) || resolvedSource, ffmpegPath: bins.ffmpeg ?? '',
          language: routed.language, cfg: runtimeCfg, signal,
        }).catch(() => ({ status: STATUS.PARTIAL, timestampQuality: 'segment', aligner: 'none', aligned: false, reason: 'alignment-error' }));
        if (alignment.timestampQuality === 'segment' && card.transcript) card.transcript.timestampPrecision = 'segment';
        // L5 fusion: source-kind priority + OCR-to-ASR hotword suggestion.
        // Hotwords are *suggested*, not silently re-decoded in the same pass.
        const ocrTerms = [...new Set(
          frames.flatMap((f) => String(f.ocrText ?? '').split(/\s+/u))
            .map((s) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
            .filter((s) => /[\p{Script=Han}]/u.test(s) && s.length >= 2 && s.length <= 12),
        )].slice(0, 20);
        const fusion = {
          priority: ['human-cc', 'platform-original-auto-cc', 'local-asr', 'ocr-frame-text', 'vlm-frame-description'],
          selectedTranscript: transcriptSource,
          ocrLines: frames.filter((f) => typeof f.ocrText === 'string').length,
          ocrAvgConfidence: (() => {
            const c = frames.filter((f) => Number.isFinite(f.ocrAvgConfidence)).map((f) => f.ocrAvgConfidence);
            return c.length > 0 ? Number((c.reduce((a, b) => a + b, 0) / c.length).toFixed(4)) : null;
          })(),
          vlmFrames: frames.filter((f) => typeof f.vlmDescription === 'string').length,
          suggestedAsrHotwords: ocrTerms.join(', ').slice(0, 800) || null,
          note: 'OCR terms are suggested as ASR hotwords for a future second decode, not silently applied; no layer scores are invented.',
        };
        const layerReport = {
          L0_media: { status: yt.status === STATUS.OK ? STATUS.OK : yt.status, engine: 'yt-dlp', durationSec, chapters: chapters.length },
          L1_subtitles: { status: subtitleSegments.length > 0 ? STATUS.OK : STATUS.EMPTY, source: subtitleSegments.length > 0 ? 'ytdlp' : 'none', segments: subtitleSegments.length },
          L2_asr: { status: asrInfo.used ? STATUS.OK : (asrInfo.status ?? STATUS.EMPTY), route: asrLanguageRoute, coverage: card.transcript?.coverage ?? null, used: Boolean(asrInfo.used) },
          L3_alignment: { status: alignment.status ?? STATUS.UNSUPPORTED, timestampQuality: alignment.timestampQuality ?? 'segment', aligner: alignment.aligner ?? 'none', aligned: Boolean(alignment.aligned), reason: alignment.reason ?? null, detail: alignment.detail ?? null, wordsAligned: alignment.wordsAligned ?? null, probe: alignerInfo.status },
          L4_visual: {
            status: acceptedFrames.length > 0 ? STATUS.OK : STATUS.EMPTY,
            mode: explicitTimes ? 'explicit' : 'auto(scene+semantic+uniform)',
            framesAccepted: acceptedFrames, framesCandidate: frames.length,
            ocr: { status: fusion.ocrLines > 0 ? STATUS.OK : STATUS.UNSUPPORTED, engine: fusion.ocrLines > 0 ? 'rapidocr' : 'none', lines: fusion.ocrLines, avgConfidence: fusion.ocrAvgConfidence },
            vlm: { status: vlmInfo.status, engine: vlmInfo.engine ?? 'none', model: vlmInfo.model ?? null, frames: fusion.vlmFrames, reason: vlmInfo.reason ?? null },
          },
          L5_fusion: fusion,
        };
        // When frames could not be extracted, say so explicitly (and why).
        if (!gateImplemented) {
          card.flags.push('no-frames-extracted');
          if (frameNote !== null) card.flags.push(`frame-note:${frameNote}`);
          if (bins.ffmpeg === null) card.flags.push('ffmpeg-unavailable');
          card.frames = frames.map((f) => ({ t: f.t, skipped: true, skipReason: 'ffmpeg-unavailable-or-remote-fetch-failed' }));
          card.counts.framesCandidate = frames.length;
        }
        if (asrRoute !== 'none' && !asrInfo.used) {
          const reason = asrInfo.reason ?? asrInfo.status ?? 'unknown';
          card.flags.push(asrInfo.status === STATUS.EMPTY ? `asr-empty:${reason}` : `asr-unavailable:${reason}`);
        }
        card.credibilityFlags = [...card.flags];
        const degraded = [];
        if (segments.length === 0) degraded.push('no-transcript');
        if (acceptedFrames === 0) degraded.push('no-accepted-frames');
        const packStatus = degraded.length === 0 ? STATUS.OK : degraded.length === 2 ? STATUS.UNSUPPORTED : STATUS.PARTIAL;
        return { op: 'pack', status: packStatus, result: { ...card, asr: asrInfo, sourceStatus: yt.status, degraded, acceptedFrames, asrLanguageRoute, alignment, layerReport } };
      } catch (error) {
        return { op: args.op, status: STATUS.ERROR, result: { error: String(error?.message ?? error).slice(0, 300) } };
      }
    },
  });

  /* ----------------------------------------------------------- rd_writing */

  registerTool(ctx, {
    name: 'rd_writing',
    description:
      'Writing: dissect PDFs (TOC first), prepare (human-signed claim+evidence), review/check Markdown; findings only, no scores.',
    parameters: jsonSchema({
      op: { type: 'string', enum: ['dissect', 'prepare', 'review', 'check'] },
      files: { type: 'array', items: { type: 'string' }, description: 'dissect: 5-10 PDF paths' },
      text: { type: 'string', description: 'check: paragraph/Markdown' },
      markdown: { type: 'string', description: 'review: full Markdown' },
      gapHeading: { type: 'string', description: 'Gap heading; default 缺口' },
      mode: { type: 'string', enum: ['paragraph', 'manuscript'], description: 'check: paragraph or manuscript' },
    }, ['op']),
    output: {
      schema: jsonSchema({ op: { type: 'string' }, status: { type: 'string' }, result: { type: 'object' } }),
      render: renderText((v) => {
        const r = v.result;
        const out = [`rd_writing(${v.op}) 状态：${v.status}`];
        if (v.op === 'dissect') {
          out.push(`解析成功 ${r.samplesUsed} 篇，失败 ${r.samplesFailed} 篇；节数 ${r.sections.length}`);
          out.push(`角色分布：${JSON.stringify(r.roleCounts)}`);
          if (r.rhythm) {
            out.push(`结构统计（${r.rhythm.sectionsWithBody} 个正文节，已排除后置部分）：句数均值 ${r.rhythm.sentenceCount.mean}（${r.rhythm.sentenceCount.min}–${r.rhythm.sentenceCount.max}） · 判断句比例均值 ${r.rhythm.judgementRatio.mean} · 平均判断句距 ${r.rhythm.judgementGapMean ?? '—'} 句 · 罗列句比例均值 ${r.rhythm.enumerationRatio.mean}`);
            out.push(`变化度：句数 std ${r.rhythm.variability.sentenceCountStd} · 判断比例 std ${r.rhythm.variability.judgementRatioStd} · 罗列比例 std ${r.rhythm.variability.enumerationRatioStd} · 软缺口句 ${r.rhythm.softGapSentences} · 硬缺口句 ${r.rhythm.hardGapSentences}`);
          } else {
            out.push('结构统计：无（未取到章节正文）');
          }
          if (r.sections.length > 0) {
            out.push('节功能与统计（前 12）：', ...r.sections.slice(0, 12).map((s) => `· [${s.role}] ${s.title} (p.${s.page})${s.hasBody ? ` 句${s.sentenceCount} 判断${s.judgementCount}(${s.judgementRatio}) 罗列${s.enumerationCount}(${s.enumerationRatio}) 句距${s.judgementMeanGap ?? '—'} 软缺口${s.softGapCount} 硬缺口${s.hardGapCount}` : '（无正文）'}`));
          }
          if (r.gapTemplates?.softGapSamples?.length > 0) {
            out.push('软缺口句样例（前 3）：', ...r.gapTemplates.softGapSamples.slice(0, 3).map((x) => `· [${x.section}] ${x.text}`));
          }
          if (r.gapTemplates?.hardGapSamples?.length > 0) {
            out.push('硬缺口句样例（前 2）：', ...r.gapTemplates.hardGapSamples.slice(0, 2).map((x) => `· [${x.section}] ${x.text}`));
          }
          if (r.samplesUsed < 5) out.push('注意：成功解析少于 5 篇，规格仅供参考，不足以作为结论。');
          out.push(r.note);
          if (r.statsNote) out.push(r.statsNote);
          if (r.limitations) out.push(`局限：${r.limitations}`);
        } else if (v.op === 'prepare') {
          out.push(r.ready ? '可以起草：任务已按 sectionHint 分组。' : '拒绝起草：证据不足。');
          out.push(r.reason);
          if (r.inputs) out.push(`输入：人签主张 ${r.inputs.verifiedClaims} 条，证据段落 ${r.inputs.evidencePassages} 段`);
          if (Array.isArray(r.missing) && r.missing.length > 0) {
            out.push('缺失说明：', ...r.missing.slice(0, 6).map((m) => `· [${m.code}] ${m.message}${Array.isArray(m.candidates) && m.candidates.length > 0 ? `（候选：${m.candidates.map((c) => `${c.claimId}/${c.status}`).join(', ')}）` : ''}`));
          }
          if (r.task) {
            out.push(`起草任务：${r.task.sections.length} 节 · 主张 ${r.task.coverage.claims} 条 · 证据段落 ${r.task.coverage.evidencePassages} 段 · 来源 ${r.task.coverage.sources} 个`);
            for (const sec of r.task.sections.slice(0, 8)) out.push(`· [${sec.sectionHint}] ${sec.claims.length} 条人签主张 / ${sec.evidenceCount} 条证据`);
            out.push(`硬约束 ${r.task.constraints.length} 条（全文见结构化输出 task.constraints；证据原文见 task.sections[].claims[].evidence[].quote）。`);
          }
        } else if (v.op === 'review') {
          const t = r.totals;
          out.push(`全文 ${t.paragraphs} 段：退回罗列 ${t.regressed} · 弱段 ${t.weak} · 软缺口 ${t.gapBlocked}`);
          if (r.firstAttention) out.push(`先看：「${r.firstAttention.heading}」第 ${r.firstAttention.paragraphIndex + 1} 段——${r.firstAttention.reason}`);
          else out.push('规则未命中需要优先处理的位置（ruleVerdict=no-rule-hit ≠ 全文论证成立）。');
          out.push(r.note);
          if (r.limitations) out.push(`局限：${r.limitations}`);
        } else if (v.op === 'check') {
          const rv = r.ruleVerdict ?? (r.verdict === 'ok' ? 'no-rule-hit' : r.verdict);
          out.push(r.verdict ? `规则判定：${rv}（legacy verdict=${r.verdict}，lang=${r.lang ?? 'n/a'}）` : `全文 ${r.totals?.paragraphs ?? 0} 段 · 规则判定：${rv}`);
          const findings = r.findings ?? [];
          if (findings.length === 0 && (r.firstAttention === null || r.firstAttention === undefined)) out.push('规则未命中（no-rule-hit）：只表示关键词/句式规则没有命中，不代表论证成立。');
          for (const f of findings.slice(0, 8)) out.push(`· [${f.severity}] ${f.message}\n  依据：${f.evidence}`);
          if (r.firstAttention) out.push(`先看：「${r.firstAttention.heading}」第 ${r.firstAttention.paragraphIndex + 1} 段——${r.firstAttention.reason}`);
          if (r.limitations) out.push(`局限：${r.limitations}`); else if (r.note) out.push(r.note);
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
            const r = await extractPdfStructure(file, { pythonPath: cfg.ocrPythonPath || cfg.asrPythonPath || '' });
            samples.push({ file, ...r });
          }
          const spec = buildSpec(samples);
          return { op, status: samples.some((s) => s.status === STATUS.OK) ? STATUS.OK : STATUS.UNSUPPORTED, result: { ...spec, failures: samples.filter((s) => s.status !== STATUS.OK).map((s) => ({ file: s.file, status: s.status, missing: s.missing ?? null })) } };
        }
        if (op === 'prepare') {
          const opened = await withLedger(exec?.agent, async (ledger) => {
            const all = await ledger.load();
            const verified = all.claims.filter((c) => c.status === 'verified' && c.authority === 'human' && (c.evidence ?? []).length > 0);
            const passagesById = new Map(all.passages.map((p) => [p.id, p]));
            const sourcesById = new Map(all.sources.map((s) => [s.id, s]));
            const candidates = all.claims
              .filter((c) => c.status !== 'verified')
              .map((c) => ({ claimId: c.id, status: c.status, text: String(c.text ?? '').slice(0, 80) }));
            return { all, verified, passagesById, sourcesById, candidates };
          });
          const { all, verified, passagesById, sourcesById, candidates } = opened.result;
          const missing = [];
          const reasons = [];
          const referencedPassages = new Set();
          const sourcesUsed = new Set();
          const evidenceByClaim = new Map();
          const missingRefs = [];
          let evidenceEdges = 0;
          for (const c of verified) {
            const ev = [];
            for (const e of c.evidence ?? []) {
              const p = passagesById.get(e.passageId);
              if (p === undefined) {
                missingRefs.push({ claimId: c.id, passageId: e.passageId });
                continue;
              }
              const source = sourcesById.get(p.sourceId);
              referencedPassages.add(p.id);
              sourcesUsed.add(p.sourceId);
              evidenceEdges += 1;
              const content = typeof p.content === 'string' ? p.content : '';
              ev.push({
                passageId: p.id,
                relation: e.relation ?? 'supports',
                sourceId: p.sourceId,
                sourceTitle: source?.title ?? null,
                sourceKind: source?.kind ?? null,
                sourceIdentifiers: source?.identifiers ?? null,
                locator: p.locator,
                quote: content.slice(0, 2000),
                contentTruncated: content.length > 2000,
                ...(Array.isArray(p.frameRefs) && p.frameRefs.length > 0 ? { frameRefs: p.frameRefs } : {}),
                ...(p.bbox ? { bbox: p.bbox } : {}),
              });
            }
            if (ev.length > 0) evidenceByClaim.set(c.id, ev);
            else if (!missingRefs.some((r) => r.claimId === c.id)) missingRefs.push({ claimId: c.id, passageId: null, reason: 'no-existing-evidence-passage' });
          }
          if (verified.length === 0) {
            missing.push({
              code: 'no-verified-claims',
              message: '台账里没有经人签确认（/sign verified）且有证据的主张；模型写的 proposed/disputed/unsupported 不能直接用于起草。',
              candidates: candidates.slice(0, 8),
            });
            reasons.push('没有经人签确认且有证据的主张（先用 /sign 确认；只有 verified 且 authority=human 且有证据才算）');
          }
          if (missingRefs.length > 0) {
            missing.push({
              code: 'evidence-passages-missing',
              message: '人签主张引用的证据段落不存在或为空；台账引用完整性受损，不能据此组装起草任务。',
              count: missingRefs.length,
              refs: missingRefs.slice(0, 20),
            });
            reasons.push(`${missingRefs.length} 条人签主张缺少可用的证据段落`);
          }
          const inputs = {
            verifiedClaims: verified.length,
            evidencePassages: referencedPassages.size,
            evidenceEdges,
            sources: all.sources.length,
            claims: all.claims.length,
          };
          const ready = verified.length > 0 && missingRefs.length === 0;
          let task = null;
          if (ready) {
            const groups = new Map();
            const order = [];
            for (const c of verified) {
              const ev = evidenceByClaim.get(c.id) ?? [];
              const hint = (typeof c.sectionHint === 'string' && c.sectionHint.trim() !== '') ? c.sectionHint.trim() : '（未指定章节）';
              if (!groups.has(hint)) {
                groups.set(hint, { sectionHint: hint, claims: [], evidenceCount: 0, sourceIds: new Set() });
                order.push(hint);
              }
              const g = groups.get(hint);
              g.claims.push({
                claimId: c.id,
                text: c.text,
                status: c.status,
                signedBy: c.signedBy ?? 'human',
                signedAt: c.signedAt ?? null,
                ...(c.signedNote ? { signedNote: c.signedNote } : {}),
                evidence: ev,
              });
              g.evidenceCount += ev.length;
              for (const x of ev) g.sourceIds.add(x.sourceId);
            }
            const sections = order.map((hint) => {
              const g = groups.get(hint);
              return {
                sectionHint: g.sectionHint,
                claims: g.claims,
                evidenceCount: g.evidenceCount,
                sourceIds: [...g.sourceIds],
              };
            });
            const constraints = [
              '只能使用本任务列出的已签主张与已绑定证据；未签主张（proposed/disputed/unsupported）不得写入正文。',
              '每条写入正文的判断都要能回溯到 claimId 与 passageId，并保留原定位符（页码/时间戳/字符区间）；不得改写引文原文。',
              'relation=refutes 或 limits 的证据不得被表述为对主张的支持。',
              '缺口表述必须三段式（共识 → 现有路径在何条件下做不到什么 → 研究价值）并经人裁定（/rule）；不得使用“尚需研究/研究不足/还很薄弱”等软缺口。',
              '写作体检是确定性规则启发式：ruleVerdict=no-rule-hit 只表示未命中规则，不代表论证成立；成稿需人复核。',
            ];
            task = {
              generatedAt: new Date().toISOString(),
              sections,
              constraints,
              coverage: {
                sections: sections.length,
                claims: verified.length,
                evidencePassages: referencedPassages.size,
                evidenceEdges,
                sources: sourcesUsed.size,
              },
            };
          }
          return {
            op,
            status: ready ? STATUS.OK : STATUS.BLOCKED,
            result: {
              ready,
              reason: ready ? '证据链已闭合，可以按 sectionHint 组装起草任务。' : reasons.join('；'),
              inputs,
              missing,
              ...(task ? { task } : {}),
            },
          };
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
          // Gap analysis always runs now: soft-gap phrases are detected in any
          // paragraph, not only when the literal word "缺口/gap" appears.
          const gap = analyseGap(text);
          return { op, status: STATUS.OK, result: { ...para, gap } };
        }
        return { op, status: STATUS.ERROR, result: { error: `unknown op ${String(op)}` } };
      } catch (error) {
        return { op, status: STATUS.ERROR, result: { error: String(error?.message ?? error).slice(0, 300) } };
      }
    },
  });
}
