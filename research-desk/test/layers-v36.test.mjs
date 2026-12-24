import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { routeAsrModel, inspectLocalAsr } from '../src/adapters/asr-faster-whisper.js';
import { inspectAligner, alignTranscript, clearAlignProbeCache } from '../src/adapters/alignment.js';
import { inspectVlm, clearVlmProbeCache } from '../src/adapters/vlm.js';
import { inspectProfileCookieNames, clearSessionCookieCache, LOGIN_MARKERS, STRICT_LOGIN_SEARCH } from '../src/adapters/session-health.js';
import { searchPlatformBrowser } from '../src/adapters/platform-access.js';

test('L2 routing: zh/en language groups select distinct configured local models', () => {
  const cfg = { asrModelPath: 'C:/models/common', asrZhModelPath: 'C:/models/zh', asrEnModelPath: 'C:/models/en' };
  const exists = (p) => !String(p).replaceAll('\\', '/').endsWith('/models/en');
  const zh = routeAsrModel(cfg, { language: 'zh', existsSync: exists });
  const en = routeAsrModel(cfg, { language: 'en', existsSync: exists });
  assert.equal(zh.group, 'zh');
  assert.equal(zh.modelPath, 'C:/models/zh');
  assert.equal(zh.reason, 'language-route:zh');
  assert.equal(en.group, 'en');
  assert.equal(en.modelPath, 'C:/models/en');
  assert.equal(en.exists, false);
  assert.equal(en.reason, 'language-route:en');
  const off = routeAsrModel({ ...cfg, asrLanguageRoute: 'off' }, { language: 'zh', existsSync: exists });
  assert.equal(off.modelPath, 'C:/models/common');
  assert.equal(off.reason, 'routing-disabled');
  const inspected = inspectLocalAsr({ ...cfg, asrPythonPath: 'C:/missing/python.exe', asrLanguage: 'zh' }, { existsSync: exists, probeRuntime: () => ({ ok: false }) });
  assert.equal(inspected.route.group, 'zh');
});

test('L3 alignment degrades honestly: word-engine when engine words exist, segment otherwise', async () => {
  clearAlignProbeCache();
  const none = await alignTranscript({ segments: [{ tStart: 0, tEnd: 3, text: 'hi' }], wordsTotal: 0, cfg: { alignPythonPath: 'C:/missing/python.exe' } });
  assert.equal(none.timestampQuality, 'segment');
  assert.equal(none.aligner, 'none');
  assert.ok(none.reason);
  const engineWords = await alignTranscript({
    segments: [{ tStart: 0, tEnd: 3, text: 'hi', words: [{ word: 'hi', start: 0.2, end: 0.6 }] }],
    wordsTotal: 1, cfg: { alignPythonPath: 'C:/missing/python.exe' },
  });
  assert.equal(engineWords.timestampQuality, 'word-engine');
  assert.equal(engineWords.aligner, 'faster-whisper');
  assert.equal(inspectAligner({ alignPythonPath: 'C:/missing/python.exe', asrAlignModelDir: 'C:/missing/model' }).ready, false);
});

test('L4 VLM never fabricates when no local vision model is configured', async () => {
  clearVlmProbeCache();
  const v = await inspectVlm({ vlmOllamaUrl: 'http://127.0.0.1:59999' });
  assert.equal(v.ready, false);
  assert.equal(v.status, 'unsupported');
  assert.equal(v.reason, 'no-local-vlm-model');
  const d = await (await import('../src/adapters/vlm.js')).describeFrames(['C:/missing/a.jpg'], { vlmOllamaUrl: 'http://127.0.0.1:59999' });
  assert.equal(d.status, 'unsupported');
  assert.deepEqual(d.results, []);
});

test('L4 VLM uses the configured DSH conversation model when it declares image input', async () => {
  clearVlmProbeCache();
  const { describeFrames } = await import('../src/adapters/vlm.js');
  const ctx = {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek', model: 'vision-chat' }) };
      if (name === 'attachments') return { saveImage: async (x) => ({ attachmentId: 'img-1', mediaType: x.mediaType, bytes: x.data.length, width: 100, height: 100 }) };
      if (name === 'llm') return {
        resolveModelInfo: async () => ({ provider: 'deepseek', id: 'vision-chat', inputModalities: ['text', 'image'] }),
        stream: async function* () { yield { type: 'text-delta', text: '画面是一张设置页面' }; yield { type: 'finish', reason: { kind: 'stop' } }; },
      };
      return null;
    },
  };
  const info = await (await import('../src/adapters/vlm.js')).inspectVlm({}, ctx);
  assert.equal(info.ready, true);
  assert.equal(info.engine, 'host-llm');
  assert.equal(info.model, 'vision-chat');
  const tmp = path.join(os.tmpdir(), 'rd-vlm-test.jpg');
  fs.writeFileSync(tmp, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const r = await describeFrames([tmp], {}, { ctx });
  assert.equal(r.status, 'ok');
  assert.equal(r.results[0].text, '画面是一张设置页面');
  assert.equal(r.results[0].sourceKind, 'model-description');
  fs.unlinkSync(tmp);
});

test('L4 VLM refuses host model without image modality and reports exact reason', async () => {
  clearVlmProbeCache();
  const ctx = {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'deepseek', model: 'text-only' }) };
      if (name === 'llm') return { resolveModelInfo: async () => ({ provider: 'deepseek', id: 'text-only', inputModalities: ['text'] }), stream: async function* () {} };
      if (name === 'attachments') return { saveImage: async () => { throw new Error('must not be called'); } };
      return null;
    },
  };
  const info = await (await import('../src/adapters/vlm.js')).inspectVlm({}, ctx);
  assert.equal(info.ready, false);
  assert.equal(info.reason, 'host-model-no-vision');
  assert.match(info.hint, /vision-capable model/);
});

test('Session health: login markers are checked by name only; Douyin fails fast without session cookie', async () => {
  clearSessionCookieCache();
  assert.ok((LOGIN_MARKERS.douyin ?? []).includes('sessionid'));
  assert.ok(STRICT_LOGIN_SEARCH.has('douyin'));
  const missingProfile = path.join(os.tmpdir(), 'rd-missing-profile-for-test');
  const c = await inspectProfileCookieNames({ browserProfileDir: missingProfile });
  assert.equal(c.available, false);
  const r = await searchPlatformBrowser('douyin', 'faster whisper', { cfg: { browserProfileDir: missingProfile, cdpPort: 59999 } });
  assert.equal(r.status, 'login_required');
  assert.ok((r.diagnostics?.preflightMs ?? 9999) < 2000, 'login wall must fail fast, not after long scrolling');
  assert.match((r.errors?.[0]?.notes ?? []).join(' '), /登录态标记/);
});

test('L3 English alignment: language-aware model dirs and free VLM backend selection', async () => {
  const { alignModelDirs, inspectAligner } = await import('../src/adapters/alignment.js');
  const zhDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-zh-'));
  const enDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rd-en-'));
  const dirs = alignModelDirs({ asrAlignModelDir: zhDir, asrEnAlignModelDir: enDir });
  assert.equal(dirs.zh, path.resolve(zhDir));
  assert.equal(dirs.en, path.resolve(enDir));
  fs.rmSync(zhDir, { recursive: true, force: true });
  fs.rmSync(enDir, { recursive: true, force: true });
  assert.equal(inspectAligner({ alignPythonPath: 'C:/missing/python.exe' }, { language: 'en' }).ready, false);
  const { inspectVlm } = await import('../src/adapters/vlm.js');
  const off = await inspectVlm({ vlmBackend: 'off' }, null);
  assert.equal(off.ready, false);
  assert.equal(off.reason, 'vlm-disabled');
  const ctx = {
    get(name) {
      if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'paid', model: 'expensive-vl' }) };
      if (name === 'attachments') return { saveImage: async () => ({ attachmentId: 'x' }) };
      if (name === 'llm') return {
        listProviders: () => [{ id: 'workbuddy' }, { id: 'paid' }],
        listModels: async (p) => p === 'workbuddy' ? [{ id: 'hy4flash-free', inputModalities: ['text', 'image'] }] : [{ id: 'expensive-vl', inputModalities: ['text', 'image'] }],
        resolveModelInfo: async (p, m) => ({ provider: p, id: m, inputModalities: ['text', 'image'] }),
        stream: async function* () {},
      };
      return null;
    },
  };
  const free = await inspectVlm({ vlmBackend: 'auto' }, ctx);
  assert.equal(free.ready, true);
  assert.equal(free.provider, 'workbuddy');
  assert.equal(free.model, 'hy4flash-free');
  assert.equal(free.free, true);
  const explicit = await inspectVlm({ vlmBackend: 'auto', vlmProvider: 'paid', vlmModel: 'expensive-vl' }, ctx);
  assert.equal(explicit.model, 'expensive-vl');
});
