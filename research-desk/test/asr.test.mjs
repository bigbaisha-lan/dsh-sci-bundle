import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectHostSpeech, transcribeChunks, transcribeWithHostAsr } from '../src/adapters/asr.js';
import { buildArgumentCards } from '../src/adapters/media.js';
import { asrRouteFor } from '../src/host/media-writing-tools.js';

test('host ASR selects only a local provider and reports readiness', () => {
  const speech = {
    snapshot: () => ({ providers: [
      { id: 'deepseek-asr', location: 'cloud', preparation: { phase: 'ready' } },
      { id: 'sensevoice-local', location: 'host-local', preparation: { phase: 'standby' } },
    ] }),
    resolve() {}, transcribe() {},
  };
  const a = inspectHostSpeech(speech);
  assert.equal(a.available, true);
  assert.equal(a.providerId, 'sensevoice-local');
  assert.equal(a.phase, 'standby');
  assert.equal(a.ready, false);
  assert.equal(a.localProviderCount, 1);

  speech.snapshot = () => ({ providers: [{ id: 'sensevoice-local', location: 'host-local', preparation: { phase: 'ready' } }] });
  const b = inspectHostSpeech(speech);
  assert.equal(b.ready, true);
  assert.equal(b.phase, 'ready');

  speech.snapshot = () => ({ providers: [{ id: 'deepseek-asr', location: 'cloud', preparation: { phase: 'ready' } }] });
  const c = inspectHostSpeech(speech);
  assert.equal(c.providerId, null);
  assert.equal(c.ready, false);
});

test('transcribeChunks builds real chunk-boundary timestamps and marks failed chunks', async () => {
  const calls = [];
  const speech = {
    resolve(request) {
      calls.push(request);
      return { request };
    },
    async transcribe(spec, signal) {
      assert.ok(signal);
      const i = spec.request.__i;
      if (spec.request.audio.byteLength === 30) throw new Error('provider busy');
      return { text: `part-${spec.request.audio.byteLength}`, audioSeconds: spec.request.audio.byteLength / 10, inferenceSeconds: 0.2 };
    },
  };
  const chunks = [
    { audio: new Uint8Array(20), durationSec: 2.0 },
    { audio: new Uint8Array(30), durationSec: 4.0 },
    { audio: new Uint8Array(12), durationSec: 5.0 },
  ];
  const r = await transcribeChunks(speech, chunks, { providerId: 'sensevoice-local', language: 'zh', timeoutMs: 1000 });
  assert.equal(r.chunksTotal, 3);
  assert.equal(r.chunksTranscribed, 2);
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].chunk, 1);
  assert.equal(r.segments[0].tStart, 0);
  assert.equal(r.segments[0].tEnd, 2);
  assert.equal(r.segments[0].text, 'part-20');
  assert.equal(r.segments[0].source, 'host-asr');
  assert.equal(r.segments[1].tStart, 6); // 2 + failed chunk's actual duration 4
  assert.equal(r.segments[1].tEnd, 7.2); // provider-reported audioSeconds 1.2
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.providerId === 'sensevoice-local' && c.language === 'zh'));
});

test('transcribeWithHostAsr does not transcribe or download when provider is not ready', async () => {
  let called = 0;
  const speech = {
    snapshot: () => ({ providers: [{ id: 'sensevoice-local', location: 'host-local', preparation: { phase: 'standby' } }] }),
    resolve() { called += 1; return {}; },
    async transcribe() { called += 1; return { text: 'should not happen' }; },
  };
  const r = await transcribeWithHostAsr({ speech, url: 'https://example.org/v', ytdlpPath: 'C:/no/yt-dlp', ffmpegPath: 'C:/no/ffmpeg' });
  assert.equal(called, 0);
  assert.equal(r.attempted, false);
  assert.equal(r.used, false);
  assert.equal(r.reason, 'provider-not-ready');
  assert.equal(r.providerId, 'sensevoice-local');
  assert.equal(r.phase, 'standby');
  assert.match(r.note, /未转写/);
});

test('buildArgumentCards marks host-asr transcript as machine/segment-boundary, never caption cues', () => {
  const card = buildArgumentCards({
    url: 'https://example.org/v', title: 'v', platform: 'other', durationSec: 100,
    transcriptSource: 'host-asr',
    segments: [{ tStart: 0, tEnd: 45, text: 'hello', source: 'host-asr' }, { tStart: 45, tEnd: 90, text: 'world', source: 'host-asr' }],
    frameCandidates: [{ t: 50, accepted: true }],
    provesBy: [{ t: 50, proves: 'shows the slide', by: 'human' }],
    claim: 'demo',
  });
  assert.equal(card.transcript.source, 'host-asr');
  assert.equal(card.transcript.machine, true);
  assert.equal(card.transcript.timestampPrecision, 'chunk-boundary-segment');
  assert.equal(card.transcript.captionPartial, false);
  assert.ok(card.flags.includes('asr-machine-transcript'));
  assert.ok(card.flags.includes('asr-segment-timestamps'));
  assert.ok(!card.flags.includes('caption-partial'));
});

test('asrRouteFor: probe never transcribes; subtitles win; only pack+host is eligible', () => {
  assert.equal(asrRouteFor({ op: 'probe', hasSubtitles: false, asrMode: 'host' }), 'none');
  assert.equal(asrRouteFor({ op: 'probe', hasSubtitles: false, asrMode: 'endpoint' }), 'none');
  assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: true, asrMode: 'host' }), 'none');
  assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: false, asrMode: 'off' }), 'none');
  assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: false, asrMode: 'host' }), 'host');
  assert.equal(asrRouteFor({ op: 'pack', hasSubtitles: false, asrMode: 'endpoint' }), 'endpoint');
});
