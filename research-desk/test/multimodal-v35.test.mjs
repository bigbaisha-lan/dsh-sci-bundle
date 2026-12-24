import assert from 'node:assert/strict';
import test from 'node:test';
import { uniformTimes, mergeCandidateTimes, frameGate, buildArgumentCards } from '../src/adapters/media.js';
import { inspectOcr, ocrImages, ocrPdfPages, clearOcrProbeCache } from '../src/adapters/ocr.js';
import { classifyGate } from '../src/adapters/browser-broker.js';
import { PLATFORM_DEFS, buildDetailExpression } from '../src/adapters/platform-registry.js';

test('auto frame times: uniform grid stays inside duration and respects 2s floor', () => {
  const grid = uniformTimes(60, 6);
  assert.equal(grid.length, 6);
  assert.ok(grid.every((t) => t >= 2 && t <= 60));
  assert.ok(grid[0] < grid[grid.length - 1]);
  assert.deepEqual(uniformTimes(0, 6), []);
});

test('auto frame times: scene cuts + chapter cues + grid merge, dedupe by gap, cap count', () => {
  const merged = mergeCandidateTimes({ semantic: [0, 5, 20, 40], scene: [12, 12.2, 31.4, 80], durationSec: 60, minGapSec: 6, maxCandidates: 10 });
  assert.ok(merged.every((t) => t >= 2 && t <= 60.5));
  assert.ok(merged.includes(12) && merged.includes(31.4) && merged.includes(40));
  for (let i = 1; i < merged.length; i += 1) assert.ok(merged[i] - merged[i - 1] >= 6, 'gap must hold');
  assert.ok(merged.length <= 10);
  const none = mergeCandidateTimes({ durationSec: 0 });
  assert.deepEqual(none, []);
});

test('argument cards carry per-frame OCR text only for accepted frames', () => {
  const card = buildArgumentCards({
    url: 'https://example.org/v', title: 't', platform: 'other', durationSec: 30,
    segments: [{ tStart: 0, tEnd: 10, text: '开场说明' }],
    frameCandidates: [
      { t: 5, accepted: true, framePath: '/tmp/a.jpg', ocrText: '标题：总览', ocrAvgConfidence: 0.91 },
      { t: 20, accepted: false, skipReason: 'flat-full-frame', framePath: '/tmp/b.jpg', ocrText: '不应出现' },
    ],
  });
  assert.equal(card.frames.find((f) => f.t === 5).ocrText, '标题：总览');
  assert.equal(card.frames.find((f) => f.t === 5).ocrAvgConfidence, 0.91);
  assert.equal(card.frames.find((f) => f.t === 20).ocrText, undefined);
  assert.equal(card.counts.framesWithOcr, 1);
});

test('OCR adapter degrades honestly without an interpreter and rejects empty input', async () => {
  clearOcrProbeCache();
  const missing = inspectOcr({ ocrPythonPath: 'C:\\definitely-missing-python\\python.exe', asrPythonPath: '' });
  // Without config it may discover a system python; without the rapidocr
  // package it must still be an honest unsupported answer rather than a crash.
  assert.equal(typeof missing.ready, 'boolean');
  if (!missing.ready) assert.equal(missing.status, 'unsupported');
  const r = await ocrImages([], { ocrPythonPath: 'C:\\definitely-missing-python\\python.exe' });
  assert.equal(r.status, 'empty');
  const bad = await ocrImages(['C:\\definitely-missing\\nope.png'], { ocrPythonPath: 'C:\\definitely-missing-python\\python.exe', asrPythonPath: '' });
  assert.ok(['unsupported', 'error'].includes(bad.status));
  const pdf = await ocrPdfPages('C:\\definitely-missing\\nope.pdf', { ocrPythonPath: 'C:\\definitely-missing-python\\python.exe', asrPythonPath: '' });
  assert.ok(['unsupported', 'error'].includes(pdf.status));
});

test('gate classifier: login modal with "验证码登录" is login, not captcha', () => {
  const loginModal = classifyGate({
    url: 'https://www.douyin.com/search/faster%20whisper?type=video',
    title: '发现更多精彩视频 - 抖音搜索',
    text: '登录后即可搜索更多精彩视频 扫码登录 如何扫码 验证码登录 密码登录 获取验证码 登录 登录即代表同意用户协议',
  });
  assert.equal(loginModal?.type, 'login');
  assert.equal(loginModal?.reason, 'login-required');
  const realCaptcha = classifyGate({ url: 'https://vimeo.com/search?q=x', title: '请稍候…', text: "Verify to continue To continue, please confirm that you're a human (and not a spambot). Ray ID: abc" });
  assert.equal(realCaptcha?.type, 'captcha');
  assert.equal(realCaptcha?.reason, 'human-verification');
});

test('TikTok and Facebook detail expressions compile with structured-data / cleaned-body fallbacks', () => {
  for (const id of ['tiktok', 'facebook']) {
    const expr = buildDetailExpression(PLATFORM_DEFS[id]);
    assert.doesNotThrow(() => new Function('document', 'location', `return ${expr}`));
  }
  assert.match(buildDetailExpression(PLATFORM_DEFS.facebook), /facebook-cleaned-visible-post/u);
  assert.match(buildDetailExpression(PLATFORM_DEFS.tiktok), /webapp\.video-detail/u);
});
