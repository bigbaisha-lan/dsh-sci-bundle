import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  inspectLocalAsr, normalizeWorkerResult, transcribeAudioWithFasterWhisper,
  transcribeWithFasterWhisper, canonicalAsrMode, LOCAL_MODEL_FILES,
} from '../src/adapters/asr-faster-whisper.js';
import { asrRouteFor } from '../src/host/media-writing-tools.js';
import { probeCapabilities } from '../src/adapters/capabilities.js';

const READY = {
  backend: 'faster-whisper', mode: 'faster-whisper', ready: true, status: 'ok', reason: null,
  pythonPath: 'fake/python', modelPath: 'fake/model', model: 'faster-whisper-small',
  engineVersion: '1.2.1', language: 'zh', timeoutMs: 180000, missing: [],
};

function workerResult(overrides = {}) {
  return {
    protocolVersion: 1,
    backend: 'faster-whisper-local',
    engine: { name: 'faster-whisper', version: '1.2.1', model: 'faster-whisper-small', device: 'cpu', computeType: 'int8', beamSize: 5 },
    language: 'zh',
    languageProbability: 1,
    durationSec: 2.4,
    durationAfterVadSec: 1.9,
    inferenceSeconds: 0.25,
    modelLoadSeconds: 0.5,
    vad: { enabled: true, totalSeconds: 2.4, speechSeconds: 1.9 },
    dedupe: { segmentsRemoved: 0, segmentsPatternTrimmed: 0 },
    segments: [{
      tStart: 0,
      tEnd: 1.2,
      text: '你好',
      words: [
        { tStart: 0, tEnd: 0.4, text: '你', probability: 0.91 },
        { tStart: 0.4, tEnd: 0.8, text: '好', probability: 0.88 },
      ],
      confidence: 'high',
      avgLogProb: -0.2,
      noSpeechProb: 0.02,
    }],
    ...overrides,
  };
}

test('inspectLocalAsr: missing config/model degrades honestly and never starts a worker', () => {
  let probed = 0;
  const first = inspectLocalAsr({}, { probeRuntime: () => { probed += 1; return { ok: true, version: 'x' }; } });
  assert.equal(probed, 0);
  assert.equal(first.ready, false);
  assert.equal(first.status, 'unsupported');
  assert.equal(first.reason, 'local-asr-not-configured');

  const runtimeReady = () => ({ ok: true, version: '1.2.1', vad: true });
  const noPython = inspectLocalAsr({ asr: 'faster-whisper', asrPythonPath: 'C:/definitely/missing/python.exe', asrModelPath: 'C:/missing/model' });
  assert.equal(noPython.ready, false);
  assert.equal(noPython.reason, 'local-python-unavailable');

  const withRuntime = inspectLocalAsr({ asr: 'faster-whisper', asrPythonPath: 'C:/definitely/missing/python.exe', asrModelPath: 'C:/missing/model' }, {
    probeRuntime: runtimeReady,
    existsSync: (p) => String(p).endsWith('python.exe'),
  });
  assert.equal(withRuntime.ready, false);
  assert.equal(withRuntime.status, 'partial');
  assert.equal(withRuntime.reason, 'model-not-found');
  assert.ok(withRuntime.missing.includes('asrModelPath'));
});

test('inspectLocalAsr: local alias and complete local model become ready without network/model load', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-asr-inspect-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const py = path.join(root, 'python.exe');
  const model = path.join(root, 'faster-whisper-small');
  fs.mkdirSync(model, { recursive: true });
  fs.writeFileSync(py, 'not-a-real-python');
  for (const file of LOCAL_MODEL_FILES) fs.writeFileSync(path.join(model, file), 'x');

  let probedPath = null;
  const r = inspectLocalAsr({
    asr: 'local', asrPythonPath: py, asrModelPath: model, asrLanguage: 'zh', asrTimeoutMs: 123456,
  }, { probeRuntime: (p) => { probedPath = p; return { ok: true, version: '1.2.1', vad: true }; } });
  assert.equal(probedPath, py);
  assert.equal(r.mode, 'faster-whisper');
  assert.equal(r.backend, 'faster-whisper');
  assert.equal(r.ready, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.engineVersion, '1.2.1');
  assert.equal(r.model, 'faster-whisper-small');
  assert.equal(r.language, 'zh');
  assert.equal(r.timeoutMs, 123456);

  fs.rmSync(path.join(model, 'model.bin'));
  const incomplete = inspectLocalAsr({ asr: 'faster-whisper', asrPythonPath: py, asrModelPath: model }, {
    probeRuntime: () => ({ ok: true, version: '1.2.1', vad: true }),
  });
  assert.equal(incomplete.ready, false);
  assert.equal(incomplete.reason, 'model-incomplete');
  assert.deepEqual(incomplete.missingModelFiles, ['model.bin']);

  assert.equal(canonicalAsrMode('local'), 'faster-whisper');
  assert.equal(canonicalAsrMode('faster-whisper'), 'faster-whisper');
  assert.equal(canonicalAsrMode('off'), 'off');
});

test('inspectLocalAsr: missing VAD asset or invalid language is not reported ready', () => {
  const cfg = { asr: 'faster-whisper', asrPythonPath: 'C:/fake/python.exe', asrModelPath: 'C:/fake/model' };
  const noVad = inspectLocalAsr(cfg, {
    existsSync: () => true,
    probeRuntime: () => ({ ok: false, reason: 'vad-asset-missing', version: '1.2.1' }),
  });
  assert.equal(noVad.ready, false);
  assert.equal(noVad.reason, 'vad-asset-missing');
  const badLanguage = inspectLocalAsr({ ...cfg, asrLanguage: 'zh-CN' }, { existsSync: () => true });
  assert.equal(badLanguage.ready, false);
  assert.equal(badLanguage.reason, 'invalid-language');
});

test('transcribeWithFasterWhisper: missing model preflight blocks download and worker', async () => {
  let downloads = 0;
  let workers = 0;
  const r = await transcribeWithFasterWhisper({ cfg: { asr: 'faster-whisper', asrModelPath: 'C:/missing/model' }, url: 'https://example.org/v', ytdlpPath: 'fake-ytdlp' }, {
    inspectLocalAsr: () => ({ ready: false, reason: 'model-not-found', missing: ['asrModelPath'], model: 'missing-model' }),
    downloadAudio: async () => { downloads += 1; return { code: 0, filePath: 'x' }; },
    runWorker: async () => { workers += 1; return { code: 0 }; },
  });
  assert.equal(downloads, 0);
  assert.equal(workers, 0);
  assert.equal(r.backend, 'faster-whisper');
  assert.equal(r.attempted, false);
  assert.equal(r.used, false);
  assert.equal(r.status, 'unsupported');
  assert.equal(r.reason, 'model-not-found');
  assert.ok(r.missing.includes('asrModelPath'));
});

test('transcribeWithFasterWhisper: real backend seam returns normalized engine words, no silent host fallback', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-asr-local-unit-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const audio = path.join(root, 'audio.wav');
  fs.writeFileSync(audio, 'fake-audio');
  let workerArgs = null;
  let downloads = 0;
  const r = await transcribeWithFasterWhisper({
    cfg: { asr: 'local', asrPythonPath: 'fake/python', asrModelPath: 'fake/model', asrLanguage: 'zh', asrTimeoutMs: 99999 },
    url: 'https://example.org/v', ytdlpPath: 'fake-ytdlp',
  }, {
    inspectLocalAsr: (cfg) => ({ ...READY, mode: 'faster-whisper', language: cfg.asrLanguage }),
    downloadAudio: async () => { downloads += 1; return { code: 0, stdout: '', stderr: '', filePath: audio }; },
    runWorker: async (args) => { workerArgs = args; return { code: 0, timedOut: false, stdout: '', stderr: '', result: workerResult() }; },
  });
  assert.equal(downloads, 1);
  assert.equal(workerArgs.audioPath, audio);
  assert.equal(workerArgs.modelPath, 'fake/model');
  assert.equal(workerArgs.pythonPath, 'fake/python');
  assert.equal(workerArgs.language, 'zh');
  assert.ok(workerArgs.timeoutMs <= 99999 && workerArgs.timeoutMs > 99000, 'worker receives remaining total budget');
  assert.equal(r.attempted, true);
  assert.equal(r.used, true);
  assert.equal(r.status, 'ok');
  assert.equal(r.backend, 'faster-whisper');
  assert.equal(r.wordTimestamps, 'complete');
  assert.equal(r.wordsTotal, 2);
  assert.equal(r.segmentsTotal, 1);
  assert.equal(r.lowConfidenceCount, 0);
  assert.equal(r.vad.enabled, true);
  assert.equal(r.segments[0].source, 'faster-whisper-local');
  assert.deepEqual(r.segments[0].words[0], { tStart: 0, tEnd: 0.4, text: '你', probability: 0.91 });
  assert.equal(r.engine.version, '1.2.1');
});

test('transcribeWithFasterWhisper: VAD silence returns empty/no-speech-after-vad, never fabricated text', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-asr-local-silence-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const audio = path.join(root, 'silence.wav');
  fs.writeFileSync(audio, 'fake-silence');
  const r = await transcribeWithFasterWhisper({
    cfg: { asr: 'faster-whisper', asrTimeoutMs: 60000 }, url: 'https://example.org/v', ytdlpPath: 'fake-ytdlp',
  }, {
    inspectLocalAsr: () => READY,
    downloadAudio: async () => ({ code: 0, filePath: audio, stdout: '', stderr: '' }),
    runWorker: async () => ({
      code: 0, timedOut: false, stdout: '', stderr: '',
      result: workerResult({ segments: [], durationSec: 5, durationAfterVadSec: 0, vad: { enabled: true, totalSeconds: 5, speechSeconds: 0 } }),
    }),
  });
  assert.equal(r.used, false);
  assert.equal(r.status, 'empty');
  assert.equal(r.reason, 'no-speech-after-vad');
  assert.equal(r.segmentsTotal, 0);
  assert.equal(r.wordsTotal, 0);
  assert.equal(r.wordTimestamps, 'none');
  assert.equal(r.segments, undefined);
  assert.match(r.note, /VAD/);
});

test('worker normalization: partial/missing words and low confidence are never overstated', () => {
  const partial = normalizeWorkerResult(workerResult({
    segments: [
      { tStart: 0, tEnd: 1, text: '有词', words: [{ tStart: 0, tEnd: 0.3, text: '有', probability: 0.2 }, { tStart: 0.3, tEnd: 0.6, text: '词' }], confidence: 'low', lowConfidenceReasons: ['low-word-probability'] },
      { tStart: 1.1, tEnd: 1.5, text: '无词', confidence: 'high' },
    ],
  }));
  assert.equal(partial.ok, true);
  assert.equal(partial.wordTimestamps, 'partial');
  assert.equal(partial.lowConfidenceCount, 1);
  assert.equal(partial.segments[0].confidence, 'low');
  assert.equal(partial.segments[0].words[1].probability, undefined);
  assert.equal(partial.segments[1].words, undefined);

  const none = normalizeWorkerResult(workerResult({ segments: [{ tStart: 0, tEnd: 1, text: '只有段', confidence: 'high' }] }));
  assert.equal(none.wordTimestamps, 'none');
  assert.equal(normalizeWorkerResult({}).ok, false);
  assert.equal(normalizeWorkerResult(null).reason, 'invalid-worker-output');
});

test('local backend failures map to explicit timeout/error statuses and stay local', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-asr-local-fail-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const audio = path.join(root, 'audio.wav');
  fs.writeFileSync(audio, 'fake');
  const base = async (runWorker) => transcribeWithFasterWhisper({ cfg: { asr: 'faster-whisper', asrTimeoutMs: 1000 }, url: 'https://example.org/v', ytdlpPath: 'fake-ytdlp' }, {
    inspectLocalAsr: () => READY,
    downloadAudio: async () => ({ code: 0, filePath: audio, stdout: '', stderr: '' }),
    runWorker,
  });
  const timed = await base(async () => ({ code: -1, timedOut: true, aborted: false, stdout: '', stderr: '' }));
  assert.equal(timed.status, 'timeout');
  assert.equal(timed.reason, 'asr-timeout');
  assert.equal(timed.used, false);

  const failed = await base(async () => ({ code: 2, timedOut: false, aborted: false, stdout: '', stderr: 'asr-worker-error: boom' }));
  assert.equal(failed.status, 'error');
  assert.equal(failed.reason, 'local-asr-failed');
  assert.match(failed.detail, /boom/);

  const invalid = await base(async () => ({ code: 0, timedOut: false, aborted: false, stdout: '', stderr: '', result: {} }));
  assert.equal(invalid.status, 'error');
  assert.equal(invalid.reason, 'invalid-worker-output');
});

test('asrRouteFor accepts faster-whisper and local alias, but probe/subtitles remain hard precedence', () => {
  for (const mode of ['faster-whisper', 'local']) {
    assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: false, asrMode: mode }), 'faster-whisper');
    assert.equal(asrRouteFor({ op: 'probe', hasSubtitles: false, asrMode: mode }), 'none');
    assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: true, asrMode: mode }), 'none');
  }
  assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: false, asrMode: 'host' }), 'host');
  assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: false, asrMode: 'endpoint' }), 'endpoint');
  assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: false, asrMode: 'off' }), 'none');
});

test('capabilities expose asrLocal readiness without invoking transcription', async () => {
  const off = await probeCapabilities({ cfg: { asr: 'off' } });
  assert.equal(off.asrLocal.backend, 'faster-whisper');
  assert.equal(off.asrLocal.status, 'unsupported');
  assert.equal(off.asrLocal.reason, 'asr-local-not-enabled');
  assert.equal(off.asrLocal.ready, false);
  assert.equal(off.asrHost.mode, 'off');

  const local = await probeCapabilities({ cfg: { asr: 'local', asrPythonPath: 'C:/definitely/missing/python.exe', asrModelPath: 'C:/definitely/missing/model' } });
  assert.equal(local.asrLocal.mode, 'faster-whisper');
  assert.equal(local.asrLocal.status, 'unsupported');
  assert.equal(local.asrLocal.reason, 'local-python-unavailable');
  assert.equal(local.asrLocal.ready, false);
  assert.equal(local.asrHost.status, 'unsupported');
  assert.ok(local.asrHost.missing.includes('asr-host-not-selected'));
});

test('optional worker keeps VAD/word timestamps/offline/local loop guard mandatory', () => {
  const source = fs.readFileSync(new URL('../src/adapters/asr_worker.py', import.meta.url), 'utf8');
  assert.match(source, /local_files_only=True/);
  assert.match(source, /"vad_filter": True/);
  assert.match(source, /"word_timestamps": True/);
  assert.match(source, /"condition_on_previous_text": False/);
  assert.match(source, /"hallucination_silence_threshold": 2\.0/);
  assert.doesNotMatch(source, /pip install|huggingface_hub|snapshot_download/);
});
