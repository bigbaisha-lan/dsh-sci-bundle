// GitHub token plumbing: resolved from host credentials, sent only for GitHub
// requests, and never present in the tool result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from '../src/host/index.js';

function makeCtx(credentials) {
  const tools = new Map();
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition);
        return () => tools.delete(definition.name);
      },
    },
    effect(fn) { if (typeof fn === 'function') fn(); },
    get(name) {
      if (name === 'credentials') return credentials;
      if (name === 'commands') return { register() { return () => {}; } };
      if (name === 'skills') return { register() { return () => {}; } };
      return undefined;
    },
    logger: { warn() {} },
  };
  return { ctx, tools };
}

test('rd_retrieve uses a resolved GitHub token and never returns or leaks it', async (t) => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), authorization: new Headers(init.headers).get('authorization') });
    const u = String(url);
    if (u === 'https://api.github.com/repos/Octo/Test') {
      return new Response(JSON.stringify({
        full_name: 'Octo/Test',
        description: 'token plumbing fixture',
        stargazers_count: 1,
        forks_count: 0,
        open_issues_count: 0,
        language: 'JavaScript',
        license: { spdx_id: 'MIT' },
        archived: false,
        default_branch: 'main',
        html_url: 'https://github.com/Octo/Test',
        owner: { login: 'Octo' },
        created_at: '2020-01-01T00:00:00Z',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  const { ctx, tools } = makeCtx({
    resolve: async ({ key }) => (key === 'GITHUB_TOKEN' ? { value: 'test-token-should-not-leak' } : undefined),
  });
  apply(ctx, { registerSkills: false });
  const result = await tools.get('rd_retrieve').execute({ mode: 'url', url: 'https://github.com/Octo/Test' }, { agent: undefined });
  assert.equal(result.status, 'ok');
  assert.equal(result.item.platform, 'github');
  assert.equal(result.item.title, 'Octo/Test');
  assert.ok(requests.length >= 1);
  assert.equal(requests[0].url, 'https://api.github.com/repos/Octo/Test');
  assert.equal(requests[0].authorization, 'Bearer test-token-should-not-leak');
  assert.equal(JSON.stringify(result).includes('test-token-should-not-leak'), false, 'token must not appear in the tool result');
});
