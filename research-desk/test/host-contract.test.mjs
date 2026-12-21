// Host contract: minimal-profile load, fixed tool surface + schema budget,
// optional commands/skills registration, human-only command handlers, and
// the rd_status presentationMeta consumed by the toolview.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../src/host/index.js';
import { openLedger } from '../src/core/ledger.js';
import { ERROR_CODES } from '../src/contracts/index.js';
import {
  SCHEMA_BUDGET, EXPECTED_TOOL_NAMES, loadToolDefinitions, measureTools,
} from '../scripts/check-schema-budget.mjs';

function makeOptionalCtx() {
  const tools = new Map();
  const commands = [];
  const skills = [];
  const ctx = {
    tools: {
      register(definition) {
        if (tools.has(definition.name)) throw new Error(`duplicate tool registration: ${definition.name}`);
        tools.set(definition.name, definition);
        return () => tools.delete(definition.name);
      },
    },
    effect(fn) {
      if (typeof fn === 'function') fn();
    },
    get(name) {
      if (name === 'commands') {
        return { register(definition) { commands.push(definition); return () => {}; } };
      }
      if (name === 'skills') {
        return { register(definition) { skills.push(definition); return () => {}; } };
      }
      return undefined;
    },
    logger: { warn() {} },
  };
  return { ctx, tools, commands, skills };
}

async function tempRoot(t, prefix = 'rd-host-') {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('minimal profile (tools only): fixed 13-tool surface and schema budget', () => {
  const definitions = loadToolDefinitions();
  const names = [...definitions.keys()].sort();
  assert.deepEqual(names, EXPECTED_TOOL_NAMES);
  assert.equal(names.length, 13);
  const measured = measureTools(definitions);
  assert.equal(measured.count, 13);
  assert.ok(measured.totalChars <= SCHEMA_BUDGET, `compact schema ${measured.totalChars} > ${SCHEMA_BUDGET}`);
  assert.equal(typeof definitions.get('rd_status').output.presentationMeta, 'function');
  // Loading must not require commands/skills/workingDirectory (optional services).
  assert.equal(typeof definitions.get('rd_search').execute, 'function');
});

test('optional services: /sign and /rule plus four bundled skills register', async (t) => {
  const root = await tempRoot(t);
  const { ctx, tools, commands, skills } = makeOptionalCtx();
  apply(ctx, { kbDir: path.join(root, 'kb') });
  assert.equal(tools.size, 13);
  assert.deepEqual(commands.map((c) => c.name).sort(), ['rule', 'sign']);
  for (const command of commands) {
    assert.equal(typeof command.handler, 'function');
    assert.equal(command.recordInput, true);
  }
  assert.deepEqual(skills.map((s) => s.name).sort(), [
    'literature-review', 'research-desk', 'rhetoric-dissect', 'video-to-argument',
  ]);
});

test('command handlers always sign/rule as human and persist events', async (t) => {
  const root = await tempRoot(t);
  const kbDir = path.join(root, 'kb');
  const ledger = await openLedger(kbDir);
  const { record: source } = await ledger.addSource({ kind: 'paper', title: 'Command test paper' });
  const { record: passage } = await ledger.addPassage({
    sourceId: source.id,
    locator: { kind: 'page', page: 1 },
    content: 'A supporting passage.',
  });
  const { record: claim } = await ledger.addClaim({
    text: 'A test claim', evidence: [{ passageId: passage.id, relation: 'supports' }],
  });
  const { record: gap } = await ledger.addGap({
    type: 'theoretical', consensus: 'c', insufficiency: 'i', value: 'v',
  });

  const { ctx, commands } = makeOptionalCtx();
  apply(ctx, { kbDir, registerSkills: false });
  const sign = commands.find((c) => c.name === 'sign');
  const rule = commands.find((c) => c.name === 'rule');

  const signed = await sign.handler({ rawInput: `${claim.id} verified 人工核对` });
  assert.equal(signed.kind, 'success');
  assert.match(signed.text, /已由人签字/);
  const afterSign = await openLedger(kbDir);
  const signedClaim = await afterSign.getClaim(claim.id);
  assert.equal(signedClaim.status, 'verified');
  assert.equal(signedClaim.authority, 'human');
  assert.equal(signedClaim.signedBy, 'human');
  assert.equal(signedClaim.signedNote, '人工核对');

  const ruled = await rule.handler({ rawInput: `${gap.id} reject 证据不足` });
  assert.equal(ruled.kind, 'success');
  assert.match(ruled.text, /已由人裁定/);
  const ruledGap = await afterSign.getGap(gap.id);
  assert.equal(ruledGap.ruling, 'rejected');
  assert.equal(ruledGap.authority, 'human');
  assert.equal(ruledGap.ruledBy, 'human');
  assert.equal(ruledGap.rulingNote, '证据不足');

  const events = await afterSign.events();
  const signEvent = events.find((e) => e.event === 'sign' && e.id === claim.id);
  const ruleEvent = events.find((e) => e.event === 'rule' && e.id === gap.id);
  assert.ok(signEvent, 'sign event must exist');
  assert.equal(signEvent.by, 'human');
  assert.equal(signEvent.via, 'command');
  assert.ok(ruleEvent, 'rule event must exist');
  assert.equal(ruleEvent.by, 'human');
  assert.equal(ruleEvent.via, 'command');

  const missing = await sign.handler({ rawInput: 'clm_missing verified' });
  assert.equal(missing.kind, 'error');
  assert.match(missing.text, new RegExp(ERROR_CODES.NOT_FOUND));
  const badRuling = await rule.handler({ rawInput: `${gap.id} maybe` });
  assert.equal(badRuling.kind, 'error');
  assert.match(badRuling.text, /accept 或 reject/);
  assert.equal((await sign.handler({ rawInput: '' })).kind, 'error');
  assert.equal((await rule.handler({ rawInput: gap.id })).kind, 'error');
});

test('rd_status exposes structured presentationMeta for the toolview', async (t) => {
  const root = await tempRoot(t);
  const kbDir = path.join(root, 'kb');
  await openLedger(kbDir);
  const { ctx, tools } = makeOptionalCtx();
  apply(ctx, { kbDir, registerSkills: false });
  const status = tools.get('rd_status');
  const value = await status.execute({}, { agent: undefined });
  assert.equal(typeof value.counts.sources, 'number');
  assert.equal(value.counts.sources, 0);
  assert.equal(value.counts.claims, 0);
  assert.ok(Array.isArray(value.problems));
  assert.equal(typeof value.readiness, 'string');
  const meta = status.output.presentationMeta({}, value);
  assert.deepEqual(Object.keys(meta), ['rd_status']);
  assert.deepEqual(meta.rd_status, value);
  const rendered = status.output.render({}, value);
  assert.ok(Array.isArray(rendered));
  assert.match(rendered[0].text, /来源 0/);
});
