// Search flow: dedupe, visibility filter, PRISMA recompute, media helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dedupeHits, filterHits, appendSearchLog, readSearchLog, FILTER_RULE_VERSION } from '../src/flows/search-flow.js';
import { reviewInit, reviewScreen, computePrisma, readPrisma, prismaSvg } from '../src/flows/review-flow.js';
import { computeCoverage, parseSubtitles, frameGate, buildArgumentCards, candidateTimes } from '../src/adapters/media.js';
import { classifyHttp } from '../src/adapters/http.js';

const hit = (over = {}) => ({
  source: 'openalex', sourceId: 'W1', title: 'A paper', authors: ['A Smith'], year: 2020, type: 'article', mergedFrom: [], ...over,
});

test('dedupe merges DOI across sources and keeps mergedFrom', () => {
  const envs = [
    { source: 'openalex', hits: [hit({ doi: '10.1/x' })] },
    { source: 'crossref', hits: [hit({ source: 'crossref', sourceId: 'cr1', doi: '10.1/x', title: 'A paper' })] },
  ];
  const d = dedupeHits(envs);
  assert.equal(d.hits.length, 1);
  assert.deepEqual(d.hits[0].mergedFrom.map((m) => m.source).sort(), ['crossref', 'openalex']);
});

test('title+year+first-author pile stays separate and is flagged', () => {
  const envs = [{ source: 'openalex', hits: [hit({ sourceId: 'W1' }), hit({ sourceId: 'W2', title: 'a  paper!' })] }];
  const d = dedupeHits(envs);
  assert.equal(d.hits.length, 2);
  assert.equal(d.suspectedPairs, 1);
  assert.ok(d.hits.every((h) => Array.isArray(h.suspectedDuplicateWith)));
});

test('filter is visible and counts by reason', () => {
  const hits = [
    hit({ sourceId: 'W1', type: 'article' }),
    hit({ sourceId: 'W2', type: 'dataset' }),
    hit({ sourceId: 'W3', type: 'article', isRetracted: true }),
    hit({ sourceId: 'W4', type: 'article', title: 'Quantum biology', abstract: 'Quantum effects in biology' }),
  ];
  const out = filterHits(hits, { enabled: true, topic: 'quantum biology' });
  assert.equal(out.kept.length, 1);
  assert.equal(out.removed.total, 3);
  assert.equal(out.removed.byReason['excluded-type'], 1);
  assert.equal(out.removed.byReason.retraction, 1);
  assert.equal(out.removed.byReason.topic, 1);
  assert.equal(out.filter.ruleVersion, FILTER_RULE_VERSION);
  assert.ok(out.filter.samples.length >= 1);
  const off = filterHits(hits, { enabled: false });
  assert.equal(off.kept.length, 4);
  assert.equal(off.filter.enabled, false);
});

test('PRISMA counts recomputed from logs; partial lines excluded', async (t) => {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-review-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  await reviewInit(workdir, { slug: 'demo', title: 'Demo' });
  await appendSearchLog(workdir, 'demo', [
    { id: '1', source: 'openalex', status: 'ok', partial: false, result_count: 10 },
    { id: '2', source: 'arxiv', status: 'rate_limited', partial: true, result_count: 0 },
    { id: '3', source: 'crossref', status: 'ok', partial: false, result_count: 5 },
  ]);
  await reviewScreen(workdir, 'demo', { recordId: 'r1', decision: 'include' });
  await reviewScreen(workdir, 'demo', { recordId: 'r2', decision: 'exclude', reason: 'wrong-type' });
  await assert.rejects(() => reviewScreen(workdir, 'demo', { recordId: 'r3', decision: 'exclude' }));
  const snap = await computePrisma(workdir, 'demo');
  assert.equal(snap.counts.searchLogLines, 3);
  assert.equal(snap.counts.completeLines, 2);
  assert.equal(snap.counts.partialLinesExcluded, 1);
  assert.equal(snap.counts.identifiedTotalLogCount, 15);
  assert.equal(snap.counts.included, 1);
  assert.equal(snap.counts.excluded, 1);
  assert.deepEqual(snap.counts.excludedByReason, { 'wrong-type': 1 });
  assert.ok(snap.note.includes('partial'));
  const again = await readPrisma(workdir, 'demo');
  assert.equal(again.counts.included, 1);
  assert.match(prismaSvg(snap), /<svg/);
});

test('search log defaults to .desk/search_log.json without slug', async (t) => {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-log-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const w = await appendSearchLog(workdir, undefined, [{ id: 'x', source: 'openalex', status: 'ok', partial: false, result_count: 1 }]);
  assert.ok(w.file.endsWith(path.join('.desk', 'search_log.json')));
  const log = await readSearchLog(workdir);
  assert.equal(log.length, 1);
});

test('media: coverage, subtitle parsing, frame gate', () => {
  const segs = parseSubtitles('WEBVTT\n\n00:00:00.000 --> 00:00:03.500\n你好\n\n00:00:04.000 --> 00:00:10.000\n世界\n');
  assert.equal(segs.length, 2);
  assert.equal(segs[1].tEnd, 10);
  const cov = computeCoverage([{ tEnd: 73.04 }], 241);
  assert.equal(cov.partial, true);
  assert.equal(cov.coverage, 0.303);
  const covOk = computeCoverage([{ tEnd: 200 }], 241);
  assert.equal(covOk.partial, false);
  // Flat full-frame rejected (std < 8)
  assert.equal(frameGate({ t: 30, std: 40.9, centerStd: 1.2 }).accepted, false);
  assert.equal(frameGate({ t: 30, std: 5, centerStd: 30 }).accepted, false);
  assert.equal(frameGate({ t: 1, std: 40, centerStd: 20 }).accepted, false);
  assert.equal(frameGate({ t: 30, std: 40, centerStd: 20 }).accepted, true);
});

test('argument cards: frames without proves never enter supports', () => {
  const card = buildArgumentCards({
    url: 'https://youtu.be/x', title: 'v', platform: 'youtube', durationSec: 100,
    segments: [{ tStart: 0, tEnd: 30, text: 'a' }, { tStart: 30, tEnd: 80, text: 'b' }],
    frameCandidates: [{ t: 20, accepted: true }, { t: 40, accepted: false, skipReason: 'flat-center' }],
    provesBy: [{ t: 20, proves: 'shows the pipeline', by: 'human' }],
  });
  assert.equal(card.supports.length, 1);
  assert.equal(card.supports[0].proves, 'shows the pipeline');
  assert.equal(card.counts.framesSkipped, 1);
  assert.equal(card.transcript.coverage, 0.8);
});

test('candidateTimes picks boundaries with min gap', () => {
  const times = candidateTimes({ segments: [{ tStart: 30, tEnd: 50, text: 'however' }, { tStart: 31, tEnd: 50, text: 'x' }, { tStart: 3, tEnd: 9, text: 'first' }], durationSec: 100 });
  assert.deepEqual(times, [30]);
});

test('HTTP classification maps 429/401/403/5xx to unified statuses', () => {
  assert.equal(classifyHttp(429, 'daily budget').status, 'rate_limited');
  assert.equal(classifyHttp(429, 'daily budget').reason, 'daily_budget');
  assert.equal(classifyHttp(401).status, 'auth_required');
  assert.equal(classifyHttp(403).status, 'auth_required');
  assert.equal(classifyHttp(503).status, 'error');
  assert.equal(classifyHttp(200).status, 'ok');
});
