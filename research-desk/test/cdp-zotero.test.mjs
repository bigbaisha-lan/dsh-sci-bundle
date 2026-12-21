// CDP allowlist/target selection and Zotero adapter behavior (offline).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { hostAllowed, hostKey, selectTarget, retrieveViaCdp, probeCdp } from '../src/adapters/cdp.js';
import { readZotero } from '../src/adapters/zotero.js';

test('CDP host allowlist is exact: no subdomain or wildcard match', () => {
  assert.equal(hostKey('https://www.Example.com/x'), 'www.example.com');
  assert.equal(hostAllowed('https://x.com/a', ['x.com']), true);
  assert.equal(hostAllowed('https://www.x.com/a', ['x.com']), false);
  assert.equal(hostAllowed('https://x.com/a', ['*.x.com']), false);
  assert.equal(hostAllowed('not a url', ['x.com']), false);
});

test('CDP target selection prefers exact URL, never picks another host', () => {
  const targets = [
    { type: 'page', url: 'https://x.com/a', webSocketDebuggerUrl: 'ws://a' },
    { type: 'page', url: 'https://youtube.com/watch?v=1', webSocketDebuggerUrl: 'ws://b' },
    { type: 'service_worker', url: 'https://x.com/sw', webSocketDebuggerUrl: 'ws://c' },
  ];
  const exact = selectTarget(targets, { url: 'https://youtube.com/watch?v=1', allowHosts: ['youtube.com'] });
  assert.equal(exact.target.url, 'https://youtube.com/watch?v=1');
  assert.equal(exact.reason, 'exact-url');
  const none = selectTarget(targets, { url: 'https://bilibili.com/x', allowHosts: ['bilibili.com'] });
  assert.equal(none.target, null);
  assert.equal(none.reason, 'no-matching-tab');
  const first = selectTarget(targets, { url: '', allowHosts: ['x.com'] });
  assert.equal(first.target.url, 'https://x.com/a');
});

test('CDP retrieval refuses unconfigured or non-allowlisted hosts without touching the network', async () => {
  const off = await retrieveViaCdp('https://example.com/a', { port: 9222, allowHosts: [] });
  assert.equal(off.status, 'unsupported');
  assert.equal(off.item.capability.reason, 'cdp-not-configured');
  const blocked = await retrieveViaCdp('https://example.com/a', { port: 9222, allowHosts: ['other.com'] });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.item.capability.reason, 'host-not-allowed');
});

test('CDP probe requires opt-in before checking the endpoint', async () => {
  const r = await probeCdp({ port: 9222, allowHosts: [] });
  assert.equal(r.status, 'unsupported');
  assert.deepEqual(r.missing, ['cdp-opt-in']);
});

test('Zotero adapter reports unsupported when the local API is unreachable', async () => {
  // Point at an unroutable local port rather than depending on Zotero running.
  // Also point the DB fallback at a nonexistent data dir so this test does not
  // depend on a Zotero library being installed on the test machine.
  const r = await readZotero({ baseUrl: 'http://127.0.0.1:9/api/users/0', limit: 2, dataDir: path.join(os.tmpdir(), `rd-no-such-zotero-${process.pid}-${Date.now()}`) });
  assert.equal(r.status, 'unsupported');
  assert.deepEqual(r.items, []);
});
