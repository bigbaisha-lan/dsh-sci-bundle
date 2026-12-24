import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  buildArgumentCards, frameArtifactPath, normalizeChapters, buildTranscriptView,
} from '../src/adapters/media.js';
import { registerMediaWritingTools } from '../src/host/media-writing-tools.js';

function localSegment(text, tStart = 0, tEnd = 1, withWords = true) {
  return {
    tStart, tEnd, text, source: 'faster-whisper-local',
    ...(withWords ? { words: [{ tStart, tEnd, text, probability: 0.9 }] } : {}),
    confidence: 'high',
  };
}

test('no transcript: claim, supports and steps are suppressed while raw frames keep their saved path', () => {
  const card = buildArgumentCards({
    url: 'https://example.org/video', title: 'v', platform: 'other', durationSec: 60,
    segments: [], claim: 'plugin claims this without any transcript',
    frameCandidates: [{ t: 20, accepted: true, framePath: 'C:/tmp/frame-20.000.jpg' }],
    provesBy: [{ t: 20, proves: 'shows a result table' }],
    chapters: [{ start_time: 10, end_time: 25, title: 'Demo' }],
    prerequisites: ['basic JavaScript'],
  });
  assert.equal(card.transcript.available, false);
  assert.equal(card.transcript.machine, false);
  assert.equal(card.claim, null);
  assert.deepEqual(card.supports, []);
  assert.deepEqual(card.steps, []);
  assert.equal(card.frames.length, 1);
  assert.equal(card.frames[0].skipped, false);
  assert.equal(card.frames[0].provesBy, 'model');
  assert.equal(card.frames[0].framePath, 'C:/tmp/frame-20.000.jpg');
  assert.equal(card.counts.framesWithProves, 0);
  assert.ok(card.flags.includes('no-transcript'));
  assert.ok(card.flags.includes('claim-suppressed-no-transcript'));
  assert.ok(card.flags.includes('no-provenance-frames'));
  assert.ok(!card.flags.some((f) => f.startsWith('asr-')));
  assert.deepEqual(card.chapters, [{ title: 'Demo', tStart: 10, tEnd: 25 }]);
  assert.deepEqual(card.prerequisites, ['basic JavaScript']);
  assert.deepEqual(card.credibilityFlags, card.flags);
});

test('with transcript: supports/steps carry saved framePath and default provesBy to model, never human', () => {
  const card = buildArgumentCards({
    url: 'https://example.org/video', title: 'v', platform: 'other', durationSec: 100,
    transcriptSource: 'ytdlp',
    segments: [{ tStart: 0, tEnd: 30, text: 'intro' }],
    claim: 'The demo shows the stable path',
    frameCandidates: [
      { t: 30, accepted: true, framePath: 'C:/tmp/frame-30.000.jpg' },
      { t: 60, accepted: true, framePath: 'C:/tmp/frame-60.000.jpg' },
      { t: 3, accepted: false, skipReason: 'flat-full-frame', framePath: 'C:/tmp/frame-3.000.jpg' },
    ],
    provesBy: [
      { t: 30, proves: 'shows the output' },
      { t: 60, by: 'wizard', proves: 'unknown provenance must not become human' },
    ],
  });
  assert.deepEqual(card.claim, { text: 'The demo shows the stable path', evidenceKind: 'video-demonstration' });
  assert.equal(card.frames.length, 3);
  assert.equal(card.frames[0].provesBy, 'model');
  assert.equal(card.frames[1].provesBy, 'model');
  assert.equal(card.frames[2].skipped, true);
  assert.equal(card.frames[2].framePath, 'C:/tmp/frame-3.000.jpg');
  assert.equal(card.supports.length, 2);
  assert.equal(card.supports[0].frameRef, 'https://example.org/video@30');
  assert.equal(card.supports[0].framePath, 'C:/tmp/frame-30.000.jpg');
  assert.equal(card.supports[0].provesBy, 'model');
  assert.equal(card.steps.length, 2);
  assert.equal(card.steps[0].order, 1);
  assert.equal(card.steps[0].text, 'shows the output');
  assert.equal(card.steps[0].framePath, 'C:/tmp/frame-30.000.jpg');
  assert.equal(card.steps[0].provesBy, 'model');
  assert.ok(card.flags.includes('proves-model-asserted'));
  assert.deepEqual(card.credibilityFlags, card.flags);

  const trusted = buildArgumentCards({
    url: 'https://example.org/video', durationSec: 100, segments: [{ tStart: 0, tEnd: 30, text: 'intro' }],
    frameCandidates: [{ t: 30, accepted: true, framePath: 'C:/tmp/f.jpg' }],
    provesBy: [{ t: 30, proves: 'human checked the slide', by: 'human' }],
  });
  assert.equal(trusted.frames[0].provesBy, 'human');
  assert.equal(trusted.supports[0].provesBy, 'human');
  assert.ok(!trusted.flags.includes('proves-model-asserted'));
});

test('word-level flag requires actual complete engine words; partial and capped output are downgraded', () => {
  const complete = buildArgumentCards({
    url: 'https://example.org/v', durationSec: 20, segments: [localSegment('你好', 0, 2), localSegment('世界', 2, 4)],
    transcriptSource: 'faster-whisper-local', asr: { backend: 'faster-whisper', language: 'zh', status: 'ok' },
  });
  assert.equal(complete.transcript.machine, true);
  assert.equal(complete.transcript.timestampPrecision, 'word');
  assert.equal(complete.transcript.wordTimestamps, 'complete');
  assert.equal(complete.transcript.wordsTotal, 2);
  assert.equal(complete.transcript.wordsReturned, 2);
  assert.equal(complete.transcript.segments[0].words[0].text, '你好');
  assert.ok(complete.flags.includes('asr-word-timestamps'));
  assert.ok(!complete.flags.includes('asr-segment-timestamps'));
  assert.ok(!complete.flags.includes('asr-word-timestamps-partial'));

  const partialWords = buildArgumentCards({
    url: 'https://example.org/v', durationSec: 20,
    segments: [localSegment('有词', 0, 2, true), localSegment('无词', 2, 4, false)],
    transcriptSource: 'faster-whisper-local', asr: { backend: 'faster-whisper', status: 'ok' },
  });
  assert.equal(partialWords.transcript.timestampPrecision, 'segment');
  assert.equal(partialWords.transcript.wordTimestamps, 'partial');
  assert.equal(partialWords.transcript.wordsTotal, 1);
  assert.ok(partialWords.flags.includes('asr-segment-timestamps'));
  assert.ok(partialWords.flags.includes('asr-word-timestamps-partial'));
  assert.ok(!partialWords.flags.includes('asr-word-timestamps'));

  const manyWords = Array.from({ length: 2001 }, (_, i) => ({ tStart: i / 1000, tEnd: (i + 1) / 1000, text: '字', probability: 0.9 }));
  const capped = buildArgumentCards({
    url: 'https://example.org/v', durationSec: 20,
    segments: [{ tStart: 0, tEnd: 2, text: '长', source: 'faster-whisper-local', words: manyWords, confidence: 'high' }],
    transcriptSource: 'faster-whisper-local', asr: { backend: 'faster-whisper', status: 'ok' },
  });
  assert.equal(capped.transcript.wordsTotal, 2001);
  assert.equal(capped.transcript.wordsReturned, 2000);
  assert.equal(capped.transcript.wordsTruncated, true);
  assert.equal(capped.transcript.truncated, true);
  assert.equal(capped.transcript.wordTimestamps, 'partial');
  assert.equal(capped.transcript.timestampPrecision, 'segment');
  assert.equal(capped.transcript.segments[0].words.length, 2000);
  assert.ok(capped.flags.includes('asr-transcript-truncated'));
  assert.ok(capped.flags.includes('asr-word-timestamps-partial'));

  const low = buildArgumentCards({
    url: 'https://example.org/v', durationSec: 20, transcriptSource: 'faster-whisper-local',
    segments: [{ ...localSegment('低置信', 0, 2), confidence: 'low', lowConfidenceReasons: ['low-word-probability'] }],
    asr: { backend: 'faster-whisper', status: 'ok', dedupe: { segmentsRemoved: 1, segmentsPatternTrimmed: 2 } },
  });
  assert.equal(low.transcript.lowConfidenceSegments, 1);
  assert.ok(low.flags.includes('asr-low-confidence'));
  assert.ok(low.flags.includes('asr-deduplicated'));
});

test('local ASR trailing VAD silence is not mislabelled as partial transcription', () => {
  const view = buildTranscriptView({
    segments: [localSegment('speech ended early', 0, 10)],
    durationSec: 100,
    transcriptSource: 'faster-whisper-local',
    asr: { backend: 'faster-whisper', status: 'ok', vad: { enabled: true, totalSeconds: 100, speechSeconds: 10 } },
  });
  assert.equal(view.coverage, 0.1);
  assert.equal(view.asrPartial, false);
  assert.equal(view.timestampPrecision, 'word');
});

test('frameArtifactPath is deterministic, absolute and under the session .desk dir', () => {
  const p1 = frameArtifactPath('C:/work/project', 'https://example.org/video?id=1', 30);
  const p2 = frameArtifactPath('C:/work/project', 'https://example.org/video?id=1', 30);
  assert.equal(p1, p2);
  assert.ok(path.isAbsolute(p1));
  assert.match(p1, /\.desk[\\/]rd-video[\\/]frames[\\/][0-9a-f]{16}[\\/]frame-30\.000\.jpg$/u);
  assert.notEqual(p1, frameArtifactPath('C:/work/project', 'https://example.org/video?id=2', 30));
  assert.deepEqual(normalizeChapters([
    { title: ' invalid ' , start_time: -1 },
    { start_time: 12.5, end_time: 20, title: '  Demo  ' },
  ]), [{ title: 'Demo', tStart: 12.5, tEnd: 20 }]);
});

async function rdVideoDefinition(cfg, workdir, overrides = {}) {
  let definition = null;
  const ctx = {
    tools: {
      register(d) { if (d.name === 'rd_video') definition = d; return () => {}; },
    },
    effect(fn) {
      if (typeof fn === 'function') {
        const dispose = fn();
        if (typeof dispose === 'function') dispose();
      }
    },
    get(name) {
      if (name === 'workingDirectory') return { defaultDirectory: workdir };
      return undefined;
    },
    logger: { warn() {} },
  };
  const deps = {
    findBinaries: async () => ({ ytdlp: 'fake-ytdlp', ffmpeg: 'fake-ffmpeg' }),
    ytdlpProbe: async () => ({ status: 'ok', title: 'Test video', durationSec: 100, segments: [], chapters: [] }),
    retrieveByUrl: async () => ({ title: 'Test video', capability: { status: 'ok' }, raw: { durationSec: 100 } }),
    frameStatsAt: async (ffmpeg, source, t, { framePath } = {}) => {
      if (framePath) {
        fs.mkdirSync(path.dirname(framePath), { recursive: true });
        fs.writeFileSync(framePath, 'fake-jpeg');
      }
      return { ok: true, t, std: 42, centerStd: 24, ...(framePath ? { framePath } : {}) };
    },
    ytdlpResolveStream: async () => ({ status: 'ok', url: 'https://example.org/direct' }),
    transcribeWithHostAsr: async () => { throw new Error('host ASR must not be called'); },
    transcribeWithFasterWhisper: async () => { throw new Error('local ASR must not be called'); },
    alignTranscript: async ({ wordsTotal = 0 }) => ({ status: 'ok', timestampQuality: wordsTotal > 0 ? 'word-engine' : 'segment', aligner: wordsTotal > 0 ? 'faster-whisper' : 'none', aligned: false }),
    describeFrames: async () => ({ status: 'unsupported', ok: false, reason: 'no-local-vlm-model', engine: 'none', results: [] }),
    ...overrides,
  };
  registerMediaWritingTools(ctx, { withLedger: async () => ({}), cfg, mediaDeps: deps });
  assert.ok(definition, 'rd_video should be registered');
  return definition;
}

test('rd_video probe never downloads audio or invokes ASR, even when local backend is configured', async (t) => {
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-video-probe-'));
  t.after(() => fsp.rm(workdir, { recursive: true, force: true }));
  let transcribeCalls = 0;
  const def = await rdVideoDefinition({ asr: 'faster-whisper', asrModelPath: 'C:/fake/model', asrPythonPath: 'C:/fake/python.exe' }, workdir, {
    transcribeWithFasterWhisper: async () => { transcribeCalls += 1; throw new Error('must not be called'); },
    transcribeWithHostAsr: async () => { transcribeCalls += 1; throw new Error('must not be called'); },
    ytdlpProbe: async () => ({ status: 'ok', title: 'No subs', durationSec: 100, segments: [], chapters: [{ start_time: 15, end_time: 40, title: 'Demo' }] }),
  });
  const r = await def.execute({ op: 'probe', url: 'https://example.org/video' }, {});
  assert.equal(transcribeCalls, 0);
  assert.equal(r.status, 'ok');
  assert.equal(r.result.transcript.available, false);
  assert.equal(r.result.asr.requested, 'faster-whisper');
  assert.equal(r.result.asr.reason, 'asr-only-on-pack');
  assert.equal(r.result.asr.attempted, false);
  assert.ok(r.result.flags.includes('asr-probe-skipped:asr-only-on-pack'));
  assert.ok(!r.result.flags.some((f) => f.startsWith('asr-unavailable')));
  assert.deepEqual(r.result.chapters, [{ title: 'Demo', tStart: 15, tEnd: 40 }]);
});

test('rd_video pack: subtitles win over local ASR; frame is saved/viewable; model cannot claim human proves', async (t) => {
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-video-subs-'));
  t.after(() => fsp.rm(workdir, { recursive: true, force: true }));
  let transcribeCalls = 0;
  const def = await rdVideoDefinition({ asr: 'faster-whisper', asrLanguage: 'zh' }, workdir, {
    transcribeWithFasterWhisper: async () => { transcribeCalls += 1; throw new Error('must not be called'); },
    ytdlpProbe: async () => ({
      status: 'ok', title: 'Has captions', durationSec: 100,
      segments: [{ tStart: 0, tEnd: 10, text: '字幕优先' }, { tStart: 10, tEnd: 30, text: '不会调用 ASR' }],
      chapters: [{ start_time: 10, end_time: 30, title: '重点' }],
    }),
  });
  const r = await def.execute({
    op: 'pack', url: 'https://example.org/video', claim: '字幕能支撑这个主张',
    frameTimes: [12], proves: [{ t: 12, proves: '画面展示步骤', by: 'human' }],
  }, {});
  assert.equal(transcribeCalls, 0);
  assert.equal(r.status, 'ok');
  assert.equal(r.result.transcript.source, 'ytdlp');
  assert.equal(r.result.asr.reason, 'subtitles-priority');
  assert.equal(r.result.claim.text, '字幕能支撑这个主张');
  assert.equal(r.result.supports.length, 1);
  assert.equal(r.result.frames.length, 1);
  assert.equal(r.result.frames[0].provesBy, 'model');
  assert.equal(r.result.supports[0].provesBy, 'model');
  assert.ok(path.isAbsolute(r.result.frames[0].framePath));
  assert.equal(fs.statSync(r.result.frames[0].framePath).isFile(), true);
  assert.ok(r.result.frames[0].framePath.startsWith(path.join(workdir, '.desk', 'rd-video', 'frames')));
  assert.ok(!r.result.flags.some((f) => f.startsWith('asr-')));
  assert.equal(r.result.steps.length, 1);
  assert.equal(r.result.steps[0].framePath, r.result.frames[0].framePath);
  assert.deepEqual(r.result.chapters, [{ title: '重点', tStart: 10, tEnd: 30 }]);
  assert.deepEqual(r.result.credibilityFlags, r.result.flags);
});

test('rd_video pack integrates local faster-whisper words through to card metadata and steps', async (t) => {
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-video-local-'));
  t.after(() => fsp.rm(workdir, { recursive: true, force: true }));
  let got = null;
  const def = await rdVideoDefinition({ asr: 'local', asrPythonPath: 'fake/python', asrModelPath: 'fake/model', asrLanguage: 'zh', asrTimeoutMs: 99999 }, workdir, {
    transcribeWithFasterWhisper: async (args) => {
      got = args;
      return {
        backend: 'faster-whisper', attempted: true, used: true, status: 'ok', reason: null,
        engine: { name: 'faster-whisper', version: '1.2.1', model: 'faster-whisper-small' },
        language: 'zh', languageProbability: 1, wordsTotal: 2, wordTimestamps: 'complete', lowConfidenceCount: 0,
        dedupe: { segmentsRemoved: 0, segmentsPatternTrimmed: 0 }, vad: { enabled: true, totalSeconds: 100, speechSeconds: 40 },
        inferenceSeconds: 0.4,
        segments: [
          { tStart: 0, tEnd: 2, text: '插件接收上下文', source: 'faster-whisper-local', words: [{ tStart: 0, tEnd: 0.4, text: '插件', probability: 0.9 }, { tStart: 0.4, tEnd: 2, text: '接收上下文', probability: 0.8 }], confidence: 'high' },
          { tStart: 2, tEnd: 5, text: '然后注册工具', source: 'faster-whisper-local', words: [{ tStart: 2, tEnd: 3, text: '然后', probability: 0.9 }, { tStart: 3, tEnd: 5, text: '注册工具', probability: 0.85 }], confidence: 'high' },
        ],
      };
    },
  });
  const r = await def.execute({ op: 'pack', url: 'https://example.org/lecture', claim: '演示注册流程', frameTimes: [4], proves: [{ t: 4, proves: '截图显示工具已注册' }] }, {});
  assert.equal(got.cfg.asr, 'local');
  assert.equal(got.url, 'https://example.org/lecture');
  assert.equal(got.timeoutMs, 99999);
  assert.equal(r.status, 'ok');
  assert.equal(r.result.transcript.source, 'faster-whisper-local');
  assert.equal(r.result.transcript.machine, true);
  assert.equal(r.result.transcript.timestampPrecision, 'word');
  assert.equal(r.result.transcript.wordTimestamps, 'complete');
  assert.equal(r.result.transcript.wordsTotal, 4);
  assert.equal(r.result.transcript.segments.length, 2);
  assert.equal(r.result.asr.used, true);
  assert.ok(r.result.flags.includes('asr-machine-transcript'));
  assert.ok(r.result.flags.includes('asr-word-timestamps'));
  assert.ok(!r.result.flags.includes('asr-segment-timestamps'));
  assert.ok(!r.result.flags.some((f) => f.startsWith('asr-unavailable')));
  assert.equal(r.result.frames[0].framePath, frameArtifactPath(workdir, 'https://example.org/lecture', 4));
  assert.equal(fs.existsSync(r.result.frames[0].framePath), true);
  assert.equal(r.result.supports[0].framePath, r.result.frames[0].framePath);
  assert.equal(r.result.supports[0].provesBy, 'model');
  assert.deepEqual(r.result.credibilityFlags, r.result.flags);
});

test('rd_video pack with VAD-only silence: no transcript -> asr-empty flag, no claim/supports/steps', async (t) => {
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-video-silent-'));
  t.after(() => fsp.rm(workdir, { recursive: true, force: true }));
  const def = await rdVideoDefinition({ asr: 'faster-whisper' }, workdir, {
    transcribeWithFasterWhisper: async () => ({
      backend: 'faster-whisper', attempted: true, used: false, status: 'empty', reason: 'no-speech-after-vad',
      engine: { name: 'faster-whisper', version: '1.2.1', model: 'small' }, segmentsTotal: 0, wordsTotal: 0,
      wordTimestamps: 'none', lowConfidenceCount: 0, vad: { enabled: true, totalSeconds: 100, speechSeconds: 0 },
    }),
  });
  const r = await def.execute({
    op: 'pack', url: 'https://example.org/silent', claim: '不能凭空造主张',
    frameTimes: [20], proves: [{ t: 20, proves: '显示一张图', by: 'human' }],
  }, {});
  assert.equal(r.status, 'partial', 'frames exist but no transcript: honest partial, not complete');
  assert.equal(r.result.transcript.available, false);
  assert.equal(r.result.claim, null);
  assert.deepEqual(r.result.supports, []);
  assert.deepEqual(r.result.steps, []);
  assert.equal(r.result.frames.length, 1);
  assert.equal(r.result.frames[0].provesBy, 'model');
  assert.ok(fs.existsSync(r.result.frames[0].framePath));
  assert.ok(r.result.flags.includes('no-transcript'));
  assert.ok(r.result.flags.includes('claim-suppressed-no-transcript'));
  assert.ok(r.result.flags.includes('asr-empty:no-speech-after-vad'));
  assert.ok(!r.result.flags.some((f) => f.startsWith('asr-unavailable')));
  assert.deepEqual(r.result.credibilityFlags, r.result.flags);
});

test('rd_video pack auto mode (no frameTimes): scene cuts + chapters + grid, OCR text attached to accepted frames', async (t) => {
  const workdir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-video-auto-'));
  t.after(() => fsp.rm(workdir, { recursive: true, force: true }));
  const def = await rdVideoDefinition({ asr: 'off' }, workdir, {
    ytdlpProbe: async () => ({ status: 'ok', title: 'Auto frames', durationSec: 100, segments: [], chapters: [{ start_time: 30, end_time: 50, title: 'Mid' }] }),
    detectSceneCuts: async () => ({ ok: true, times: [12, 55] }),
    ocrImages: async (paths) => ({ ok: true, status: 'ok', engine: 'stub-ocr', results: paths.map((p) => ({ path: p, text: '画面文字', lines: [{ text: '画面文字', confidence: 0.9 }], avgConfidence: 0.9, chars: 4 })) }),
  });
  const r = await def.execute({ op: 'pack', url: 'https://example.org/auto' }, {});
  assert.equal(r.status, 'partial', 'frames exist, no transcript → honest partial');
  assert.ok(r.result.frames.length >= 3, 'auto mode must produce frames without explicit frameTimes');
  const times = r.result.frames.map((f) => f.t);
  assert.ok(times.includes(12) && times.includes(55) && times.includes(30), `scene cuts and chapter start should be present: ${times}`);
  assert.ok(r.result.frames.every((f) => f.ocrText === '画面文字'));
  assert.equal(r.result.counts.framesWithOcr, r.result.frames.length);
  assert.ok(fs.existsSync(r.result.frames[0].framePath));
});
