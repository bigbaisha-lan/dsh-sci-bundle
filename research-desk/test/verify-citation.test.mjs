// Field-level citation verification (rd_search op=verify) with mocked Crossref.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../src/host/index.js';

const ACTUAL = {
  DOI: '10.1234/abcd',
  title: ['Attention Is All You Need'],
  author: [{ given: 'Ashish', family: 'Vaswani' }, { given: 'Noam', family: 'Shazeer' }],
  issued: { 'date-parts': [[2017]] },
};

function mockFetch(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  t.after(() => { globalThis.fetch = original; });
}

async function setup(t) {
  const workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'rd-verify-'));
  t.after(() => fs.rm(workdir, { recursive: true, force: true }));
  const tools = new Map();
  const ctx = {
    tools: { register(definition) { tools.set(definition.name, definition); return () => tools.delete(definition.name); } },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get(name) {
      if (name === 'workingDirectory') return { defaultDirectory: workdir };
      if (name === 'commands') return { register() { return () => {}; } };
      if (name === 'skills') return { register() { return () => {}; } };
      return undefined;
    },
    logger: { warn() {} },
  };
  apply(ctx, { registerSkills: false });
  return { tool: tools.get('rd_search'), workdir };
}

const okJson = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

test('verify: verified citation returns per-field statuses and meta', async (t) => {
  mockFetch(t, async (url) => {
    assert.match(String(url), /^https:\/\/api\.crossref\.org\/works\/10\.1234%2Fabcd$/u);
    return okJson({ message: ACTUAL });
  });
  const { tool } = await setup(t);
  const result = await tool.execute({ op: 'verify', citation: { title: 'Attention Is All You Need', authors: ['Ashish Vaswani', 'Noam Shazeer'], year: 2017, doi: '10.1234/abcd' } }, { agent: undefined });
  assert.equal(result.op, 'verify');
  assert.equal(result.status, 'ok');
  const rec = result.records[0];
  assert.equal(rec.verdict, 'verified');
  assert.deepEqual(Object.fromEntries(Object.entries(rec.fields).map(([k, v]) => [k, v.status])), { title: 'verified', authors: 'verified', year: 'verified', doi: 'verified' });
  assert.deepEqual(rec.differences, []);
  assert.equal(rec.evidence.length, 1);
  assert.equal(rec.evidence[0].source, 'crossref-doi');
  assert.equal(rec.evidence[0].matched, true);
  assert.equal(rec.evidence[0].attempts, 1);
  assert.deepEqual(result.filtered.fieldsCompared, ['title', 'authors', 'year', 'doi']);
  assert.equal(result.filtered.neverAutoFixDoi, true);
  const rendered = tool.output.render({}, result);
  assert.match(rendered[0].text, /判定：verified/);
  assert.match(rendered[0].text, /title: verified/);
});

test('verify: title/year mismatches are reported with a mismatch verdict', async (t) => {
  mockFetch(t, async () => okJson({ message: ACTUAL }));
  const { tool } = await setup(t);
  const result = await tool.execute({ op: 'verify', citation: { title: 'A Completely Different Work', authors: ['Ashish Vaswani'], year: 2020, doi: '10.1234/abcd' } }, { agent: undefined });
  assert.equal(result.status, 'ok');
  const rec = result.records[0];
  assert.equal(rec.verdict, 'mismatch');
  assert.equal(rec.fields.title.status, 'mismatch');
  assert.equal(rec.fields.year.status, 'mismatch');
  assert.equal(rec.fields.authors.status, 'verified');
  assert.equal(rec.fields.doi.status, 'verified');
  assert.deepEqual(rec.differences.map((d) => d.field).sort(), ['title', 'year']);
  assert.equal(rec.fields.title.given, 'A Completely Different Work');
  assert.equal(rec.fields.title.found, 'Attention Is All You Need');
  const rendered = tool.output.render({}, result);
  assert.match(rendered[0].text, /判定：mismatch/);
});

test('verify: a wrong DOI 404 falls back to search and still reports the DOI mismatch', async (t) => {
  mockFetch(t, async (url) => {
    if (String(url).includes('/works/10.9999%2Fwrong')) return new Response('not found', { status: 404 });
    return okJson({ message: { items: [ACTUAL] } });
  });
  const { tool } = await setup(t);
  const result = await tool.execute({ op: 'verify', citation: { title: 'Attention Is All You Need', authors: ['Ashish Vaswani'], year: 2017, doi: '10.9999/wrong' } }, { agent: undefined });
  assert.equal(result.status, 'ok');
  const rec = result.records[0];
  assert.equal(rec.verdict, 'mismatch');
  assert.equal(rec.fields.title.status, 'verified');
  assert.equal(rec.fields.doi.status, 'mismatch');
  assert.equal(rec.fields.doi.found, '10.1234/abcd');
  assert.equal(rec.evidence[0].source, 'crossref-doi');
  assert.equal(rec.evidence[0].status, 'empty');
  assert.equal(rec.evidence[1].source, 'crossref-search');
  assert.equal(rec.evidence[1].matched, true);
});

test('verify: an unrelated search hit is rejected conservatively (empty, no false match)', async (t) => {
  mockFetch(t, async () => okJson({ message: { items: [{ ...ACTUAL, title: ['A Survey of Quantum Error Correction'], author: [{ given: 'Someone', family: 'Else' }] }] } }));
  const { tool } = await setup(t);
  const result = await tool.execute({ op: 'verify', citation: { title: 'Attention Is All You Need', year: 2017 } }, { agent: undefined });
  assert.equal(result.status, 'empty');
  assert.deepEqual(result.records, []);
  assert.match(result.notes.join(' '), /相似度不足/);
});

test('verify: DOI-only citation works (title/authors/year not-given)', async (t) => {
  mockFetch(t, async () => okJson({ message: ACTUAL }));
  const { tool } = await setup(t);
  const result = await tool.execute({ op: 'verify', citation: { doi: '10.1234/abcd' } }, { agent: undefined });
  assert.equal(result.status, 'ok');
  const rec = result.records[0];
  assert.equal(rec.fields.doi.status, 'verified');
  assert.equal(rec.fields.title.status, 'not-given');
  assert.equal(rec.fields.authors.status, 'not-given');
  assert.equal(rec.fields.year.status, 'not-given');
  assert.equal(rec.verdict, 'verified');
});

test('verify: partial author match is inconclusive, not silently verified or mismatch', async (t) => {
  mockFetch(t, async () => okJson({ message: ACTUAL }));
  const { tool } = await setup(t);
  const result = await tool.execute({ op: 'verify', citation: { doi: '10.1234/abcd', authors: ['Ashish Vaswani', 'Carol Lee'] } }, { agent: undefined });
  const rec = result.records[0];
  assert.equal(rec.fields.authors.status, 'partial');
  assert.equal(rec.fields.doi.status, 'verified');
  assert.equal(rec.verdict, 'inconclusive');
  assert.ok(rec.differences.some((d) => d.field === 'authors' && d.status === 'partial'));
  assert.match(result.notes.join(' '), /inconclusive/);
});

test('verify: 429 on the first DOI lookup is retried before comparing', async (t) => {
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    if (calls === 1) return new Response('rate limit exceeded', { status: 429, headers: { 'retry-after': '0' } });
    return okJson({ message: ACTUAL });
  });
  const { tool } = await setup(t);
  const result = await tool.execute({ op: 'verify', citation: { doi: '10.1234/abcd' } }, { agent: undefined });
  assert.equal(result.status, 'ok');
  assert.equal(calls, 2);
  assert.equal(result.records[0].evidence[0].source, 'crossref-doi');
  assert.equal(result.records[0].evidence[0].attempts, 2);
  assert.equal(result.records[0].verdict, 'verified');
});
