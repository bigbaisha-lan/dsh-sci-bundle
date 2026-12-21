// Search retry policy: bounded retries, Retry-After cap, no retry on daily budget / 4xx.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchTextWithRetry } from '../src/adapters/http.js';
import { searchCrossref } from '../src/adapters/search.js';

function mockFetch(t, handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  t.after(() => { globalThis.fetch = original; });
}

test('fetchTextWithRetry retries 429 then succeeds and records attempts', async (t) => {
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    return calls === 1
      ? new Response('rate limit exceeded', { status: 429, headers: { 'retry-after': '0' } })
      : new Response('ok', { status: 200 });
  });
  const res = await fetchTextWithRetry('https://example.invalid/x', { retryAttempts: 3, retryBaseMs: 1, retryMaxDelayMs: 5 });
  assert.equal(res.status, 'ok');
  assert.equal(calls, 2);
  assert.equal(res.attempts, 2);
});

test('fetchTextWithRetry retries 5xx up to the total attempt limit, then surfaces the last error', async (t) => {
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    return new Response('service unavailable', { status: 503 });
  });
  const res = await fetchTextWithRetry('https://example.invalid/x', { retryAttempts: 3, retryBaseMs: 1, retryMaxDelayMs: 5 });
  assert.equal(res.status, 'error');
  assert.equal(res.httpStatus, 503);
  assert.equal(calls, 3);
  assert.equal(res.attempts, 3);
});

test('fetchTextWithRetry does not retry a daily-budget 429 or an auth failure', async (t) => {
  let mode = 'budget';
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    if (mode === 'auth') return new Response('forbidden', { status: 403 });
    return new Response('daily budget exceeded for this key', { status: 429 });
  });
  const budget = await fetchTextWithRetry('https://example.invalid/x', { retryAttempts: 3, retryBaseMs: 1, retryMaxDelayMs: 5 });
  assert.equal(budget.status, 'rate_limited');
  assert.equal(budget.reason, 'daily_budget');
  assert.equal(calls, 1);
  assert.equal(budget.attempts, 1);

  mode = 'auth';
  calls = 0;
  const auth = await fetchTextWithRetry('https://example.invalid/x', { retryAttempts: 3, retryBaseMs: 1, retryMaxDelayMs: 5 });
  assert.equal(auth.status, 'auth_required');
  assert.equal(calls, 1);
  assert.equal(auth.attempts, 1);
});

test('fetchTextWithRetry caps Retry-After to retryMaxDelayMs', async (t) => {
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    return calls === 1
      ? new Response('rate limit exceeded', { status: 429, headers: { 'retry-after': '60' } })
      : new Response('ok', { status: 200 });
  });
  const start = performance.now();
  const res = await fetchTextWithRetry('https://example.invalid/x', { retryAttempts: 2, retryBaseMs: 1, retryMaxDelayMs: 20 });
  const elapsed = performance.now() - start;
  assert.equal(res.status, 'ok');
  assert.equal(calls, 2);
  assert.ok(elapsed < 1000, `Retry-After 60 should be capped (elapsed ${elapsed.toFixed(1)}ms)`);
});

test('searchCrossref passes retry options through and returns hits after a 429 retry', async (t) => {
  let calls = 0;
  mockFetch(t, async () => {
    calls += 1;
    if (calls === 1) return new Response('rate limit exceeded', { status: 429, headers: { 'retry-after': '0' } });
    return new Response(JSON.stringify({
      message: {
        items: [{
          DOI: '10.1234/retry-test',
          title: ['Retry Paper'],
          author: [{ given: 'Ada', family: 'Lovelace' }],
          issued: { 'date-parts': [[2024]] },
          type: 'journal-article',
          'container-title': ['Journal of Tests'],
          'is-referenced-by-count': 2,
        }],
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const env = await searchCrossref('retry test', { limit: 2, retryAttempts: 2, retryBaseMs: 1, retryMaxDelayMs: 5 });
  assert.equal(env.status, 'ok');
  assert.equal(env.hits.length, 1);
  assert.equal(env.hits[0].title, 'Retry Paper');
  assert.equal(env.hits[0].doi, '10.1234/retry-test');
  assert.equal(calls, 2);
});
