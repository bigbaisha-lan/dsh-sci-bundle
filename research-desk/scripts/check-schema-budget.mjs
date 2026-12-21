#!/usr/bin/env node
// Fixed tool-surface contract + model-visible schema budget.
//
// Metric: compact (no whitespace) OpenAI-style function tool definition:
//   {"type":"function","function":{"name":...,"description":...,"parameters":...}}
// This is the same measure used for the v2 budget recorded in
// research/IMPLEMENTATION-STATUS.md (v1 35 tools = 29,249 chars; v2 = ~9,944).
// Result schema / render / presentationMeta are NOT part of the model-visible
// tool definition and are excluded.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../src/host/index.js';

export const SCHEMA_BUDGET = 10000;
export const EXPECTED_TOOL_NAMES = [
  'rd_capability',
  'rd_claim_add',
  'rd_gap_add',
  'rd_library_find',
  'rd_passage_add',
  'rd_retrieve',
  'rd_review',
  'rd_search',
  'rd_snowball',
  'rd_source_add',
  'rd_status',
  'rd_video',
  'rd_writing',
];

/** Load the bundle with the minimal host mock (tools only) and return definitions. */
export function loadToolDefinitions() {
  const registered = new Map();
  const ctx = {
    tools: {
      register(definition) {
        if (registered.has(definition.name)) throw new Error(`duplicate tool registration: ${definition.name}`);
        registered.set(definition.name, definition);
        return () => registered.delete(definition.name);
      },
    },
    effect(fn) {
      if (typeof fn === 'function') fn();
    },
    get() {
      return undefined; // no commands / skills / workingDirectory needed at registration time
    },
    logger: { warn() {} },
  };
  apply(ctx, { registerSkills: false });
  return registered;
}

/** Compact, model-visible function schema for one tool. */
export function compactToolSchema(definition) {
  return JSON.stringify({
    type: 'function',
    function: { name: definition.name, description: definition.description, parameters: definition.parameters },
  });
}

/** Measure all registered tools. */
export function measureTools(definitions) {
  const entries = [...definitions.values()].map((definition) => ({
    name: definition.name,
    chars: compactToolSchema(definition).length,
  }));
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { entries, count: entries.length, totalChars: entries.reduce((sum, entry) => sum + entry.chars, 0) };
}

function main() {
  const verbose = process.argv.includes('--verbose') || process.argv.includes('-v');
  let definitions;
  try {
    definitions = loadToolDefinitions();
  } catch (error) {
    console.error(`schema budget check failed to load the bundle: ${error?.stack ?? error}`);
    process.exit(1);
  }
  const { entries, count, totalChars } = measureTools(definitions);
  const problems = [];
  if (count !== EXPECTED_TOOL_NAMES.length) problems.push(`expected ${EXPECTED_TOOL_NAMES.length} tools, got ${count}`);
  const names = entries.map((entry) => entry.name);
  const missing = EXPECTED_TOOL_NAMES.filter((name) => !names.includes(name));
  const extra = names.filter((name) => !EXPECTED_TOOL_NAMES.includes(name));
  if (missing.length > 0) problems.push(`missing tools: ${missing.join(', ')}`);
  if (extra.length > 0) problems.push(`unexpected tools: ${extra.join(', ')}`);
  if (totalChars > SCHEMA_BUDGET) problems.push(`compact schema ${totalChars} chars exceeds budget ${SCHEMA_BUDGET}`);

  if (verbose) {
    for (const entry of entries) console.log(`${String(entry.chars).padStart(6)}  ${entry.name}`);
  }
  if (problems.length > 0) {
    console.error(problems.map((problem) => ` - ${problem}`).join('\n'));
    process.exit(1);
  }
  console.log(`schema budget ok: ${count} tools, ${totalChars} compact chars (limit ${SCHEMA_BUDGET}, headroom ${SCHEMA_BUDGET - totalChars})`);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
