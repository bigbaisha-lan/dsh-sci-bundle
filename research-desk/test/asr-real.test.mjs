// Optional real-engine integration tests. Skipped unless RD_ASR_REAL=1.
// They use the isolated workspace venv and local model; no network/download.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { inspectLocalAsr, transcribeAudioWithFasterWhisper, transcribeWithFasterWhisper } from '../src/adapters/asr-faster-whisper.js';
import { findBinaries } from '../src/adapters/media.js';

const ENABLED = process.env.RD_ASR_REAL === '1';
const SKIP = ENABLED ? false : 'set RD_ASR_REAL=1 to run real faster-whisper integration tests';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE = path.resolve(HERE, '..', '..');
const pythonPath = process.env.RD_ASR_PYTHON || path.join(WORKSPACE, '.venv-asr', 'Scripts', 'python.exe');
const modelPath = process.env.RD_ASR_MODEL || path.join(WORKSPACE, 'research', 'asr-eval', 'models', 'faster-whisper-small');
const corpus = path.join(WORKSPACE, 'research', 'asr-eval', 'corpus');
const modelName = path.basename(modelPath);

const cfgFor = (language = 'zh', timeoutMs = 300000) => ({
  asr: 'faster-whisper',
  asrPythonPath: pythonPath,
  asrModelPath: modelPath,
  asrLanguage: language,
  asrTimeoutMs: timeoutMs,
});

test('real local environment: probe is static and sees faster-whisper + VAD + local model as ready', { skip: SKIP }, () => {
  const info = inspectLocalAsr(cfgFor('zh'));
  assert.equal(info.ready, true, `${info.reason ?? 'not ready'}`);
  assert.equal(info.status, 'ok');
  assert.equal(info.backend, 'faster-whisper');
  assert.equal(info.vadFilter, true);
  assert.equal(info.wordTimestamps, true);
  assert.ok(info.engineVersion);
  assert.equal(info.model, modelName);
});

test('real worker: Chinese fixture emits complete engine word timestamps on small/base local model', { skip: SKIP }, async (t) => {
  const started = Date.now();
  const r = await transcribeAudioWithFasterWhisper({
    audioPath: path.join(corpus, 'audio', 'tts-zh-dev.wav'),
    cfg: cfgFor('zh'),
  });
  assert.equal(r.status, 'ok', `${r.reason ?? ''} ${r.detail ?? ''}`);
  assert.equal(r.used, true);
  assert.equal(r.backend, 'faster-whisper');
  assert.equal(r.language, 'zh');
  assert.equal(r.wordTimestamps, 'complete');
  assert.ok(r.wordsTotal >= 5);
  assert.ok(r.segmentsTotal >= 1);
  assert.equal(r.vad.enabled, true);
  assert.ok(r.engine.version);
  assert.equal(r.engine.model, modelName);
  assert.ok(r.inferenceSeconds > 0);
  let previousStart = -1;
  for (const segment of r.segments) {
    assert.ok(segment.tStart >= 0 && segment.tEnd >= segment.tStart);
    assert.ok(Array.isArray(segment.words) && segment.words.length > 0);
    for (const word of segment.words) {
      assert.ok(word.tStart >= 0 && word.tEnd >= word.tStart);
      assert.ok(word.tStart >= previousStart - 0.001, `word starts must not go backwards: ${word.tStart} < ${previousStart}`);
      previousStart = word.tStart;
    }
  }
  t.diagnostic(JSON.stringify({
    fixture: 'tts-zh-dev.wav', model: modelName, wallMs: Date.now() - started,
    inferenceSeconds: r.inferenceSeconds, modelLoadSeconds: r.modelLoadSeconds,
    segments: r.segmentsTotal, words: r.wordsTotal, lowConfidence: r.lowConfidenceCount,
    firstText: r.segments[0].text.slice(0, 80),
  }));
});

test('real worker: human AISHELL sample yields words and explicit low-confidence metadata when present', { skip: SKIP }, async (t) => {
  const fixture = path.join(corpus, 'human', 'BAC009S0770W0259.wav');
  if (!fs.existsSync(fixture)) return t.skip('local AISHELL fixture not present');
  const r = await transcribeAudioWithFasterWhisper({ audioPath: fixture, cfg: cfgFor('zh') });
  assert.equal(r.status, 'ok', `${r.reason ?? ''} ${r.detail ?? ''}`);
  assert.equal(r.used, true);
  assert.equal(r.wordTimestamps, 'complete');
  assert.ok(r.wordsTotal >= 1 && r.segmentsTotal >= 1);
  assert.equal(typeof r.lowConfidenceCount, 'number');
  t.diagnostic(JSON.stringify({
    fixture: 'AISHELL BAC009S0770W0259.wav', model: modelName,
    inferenceSeconds: r.inferenceSeconds, modelLoadSeconds: r.modelLoadSeconds,
    segments: r.segmentsTotal, words: r.wordsTotal, lowConfidence: r.lowConfidenceCount,
    firstText: r.segments[0].text.slice(0, 80),
  }));
});

test('real worker: silence negative control is blocked by VAD and produces no transcript', { skip: SKIP }, async (t) => {
  const r = await transcribeAudioWithFasterWhisper({
    audioPath: path.join(corpus, 'audio', 'silence.wav'),
    cfg: cfgFor('en'),
  });
  assert.equal(r.used, false);
  assert.equal(r.status, 'empty');
  assert.equal(r.reason, 'no-speech-after-vad');
  assert.equal(r.segmentsTotal, 0);
  assert.equal(r.wordsTotal, 0);
  assert.equal(r.wordTimestamps, 'none');
  assert.equal(r.vad.enabled, true);
  assert.equal(r.vad.speechSeconds, 0);
  assert.equal(r.segments, undefined);
  t.diagnostic(JSON.stringify({ fixture: 'silence.wav', model: modelName, status: r.status, reason: r.reason, vad: r.vad }));
});

test('real worker helper: consecutive loop duplicates and repeated phrase patterns are collapsed conservatively', { skip: SKIP }, () => {
  const workerDir = path.join(WORKSPACE, 'research-desk', 'src', 'adapters');
  const code = [
    'import sys',
    'from types import SimpleNamespace as NS',
    `sys.path.insert(0, ${JSON.stringify(workerDir)})`,
    'from asr_worker import normalize_segments',
    'raw = [NS(text="谢谢观看", start=0, end=1), NS(text="谢谢观看", start=1, end=2), NS(text="hello world hello world hello world hello world", start=2, end=5), NS(text="不确定", start=5, end=6, avg_logprob=-1.5, no_speech_prob=0.8, words=[NS(word="不", start=5, end=5.5, probability=0.1)])]',
    'out, dedupe = normalize_segments(raw)',
    'assert len(out) == 3, (len(out), out)',
    'assert dedupe == {"segmentsRemoved": 1, "segmentsPatternTrimmed": 1}, dedupe',
    'assert out[0]["text"] == "谢谢观看"',
    'assert out[1]["text"] == "hello world"',
    'assert out[2]["confidence"] == "low"',
    'assert set(out[2]["lowConfidenceReasons"]) == {"low-avg-logprob", "high-no-speech-prob", "low-word-probability"}',
    'print("dedupe-ok")',
  ].join('\n');
  const out = execFileSync(pythonPath, ['-B', '-c', code], {
    encoding: 'utf8', timeout: 15000, windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', HF_HUB_OFFLINE: '1' },
  });
  assert.match(out, /dedupe-ok/);
});

test('real end-to-end seam: yt-dlp loopback download -> local worker -> card-ready words', { skip: SKIP }, async (t) => {
  const bins = await findBinaries();
  if (!bins.ytdlp) return t.skip('yt-dlp not found');
  const audioFile = path.join(corpus, 'audio', 'tts-zh-dev.wav');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': fs.statSync(audioFile).size });
    fs.createReadStream(audioFile).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const started = Date.now();
  try {
    const port = server.address().port;
    const r = await transcribeWithFasterWhisper({
      cfg: cfgFor('zh'),
      url: `http://127.0.0.1:${port}/tts-zh-dev.wav`,
      ytdlpPath: bins.ytdlp,
    });
    assert.equal(r.status, 'ok', `${r.reason ?? ''} ${r.detail ?? ''}`);
    assert.equal(r.used, true);
    assert.equal(r.backend, 'faster-whisper');
    assert.equal(r.wordTimestamps, 'complete');
    assert.ok(r.segmentsTotal >= 1 && r.wordsTotal >= 5);
    assert.equal(r.vad.enabled, true);
    t.diagnostic(JSON.stringify({ seam: 'http-loopback -> yt-dlp -> worker', model: modelName, wallMs: Date.now() - started, inferenceSeconds: r.inferenceSeconds, words: r.wordsTotal }));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
