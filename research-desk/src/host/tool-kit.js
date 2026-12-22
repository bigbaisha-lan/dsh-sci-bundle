/**
 * Argument Ledger · Host tool kit helpers
 * Small shared helpers so each tool module registers the same way and the
 * returned value renders as plain, readable text plus structured output.
 *
 * @module @research-desk/host/tool-kit
 */

/** Render helper: text content blocks from a formatter over the structured value. */
export function renderText(fn) {
  return (args, value) => [{ type: 'text', text: fn(value, args) }];
}

/** Object-rooted raw JSON Schema from a properties map. */
export function jsonSchema(properties, required = []) {
  const schema = { type: 'object', properties };
  if (required.length > 0) schema.required = [...required];
  return schema;
}

/**
 * Recursively make a tool result lossless-JSON-safe: drop object properties
 * whose value is undefined/function/symbol, map non-finite numbers and
 * undefined array holes to null, and break cycles defensively. DSH rejects
 * any tool result that does not survive a JSON round trip.
 */
export function toLosslessJson(value, seen = new WeakSet()) {
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? value : null;
  if (t === 'bigint') return value.toString();
  if (t === 'undefined' || t === 'function' || t === 'symbol') return undefined;
  if (typeof value !== 'object') return undefined;
  if (seen.has(value)) return null;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const out = [];
      for (const item of value) {
        const v = toLosslessJson(item, seen);
        out.push(v === undefined ? null : v);
      }
      return out;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      // Date is the only built-in we emit; everything else becomes a string
      // or is dropped rather than leaking a class instance into JSON.
      if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
      return String(value);
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const clean = toLosslessJson(v, seen);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Register one raw tool definition with an effect-owned disposer. */
export function registerTool(ctx, definition) {
  const inner = definition.execute;
  const wrapped = {
    ...definition,
    execute: async (args, exec) => {
      const errors = validateAgainstSchema(definition.parameters, args ?? {}, '$');
      if (errors.length > 0) {
        const error = new Error(`invalid arguments: ${errors.slice(0, 4).join('; ')}`);
        error.code = 'invalid-arguments';
        throw error;
      }
      const value = await inner(args ?? {}, exec);
      return toLosslessJson(value);
    },
  };
  const dispose = ctx.tools.register(wrapped);
  ctx.effect(() => () => {
    try { dispose(); } catch { /* already unregistered */ }
  });
  return dispose;
}

/** Lightweight runtime validation matching the JSON Schema subset used by tools. */
export function validateAgainstSchema(schema, value, at = '$') {
  if (!schema || typeof schema !== 'object') return [];
  const errors = [];
  const type = schema.type;
  if (type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return [`${at} must be an object`];
    if (schema.properties === undefined) return [];
    for (const key of schema.required ?? []) {
      if (value[key] === undefined || value[key] === null) errors.push(`${at}.${key} is required`);
    }
    for (const [k, v] of Object.entries(value)) {
      const prop = schema.properties?.[k];
      if (!prop) {
        if (schema.additionalProperties !== true) errors.push(`${at}.${k} is not allowed`);
        continue;
      }
      if (v === undefined) continue;
      errors.push(...validateAgainstSchema(prop, v, `${at}.${k}`));
    }
    return errors;
  }
  if (type === 'array') {
    if (!Array.isArray(value)) return [`${at} must be an array`];
    for (let i = 0; i < value.length; i += 1) {
      if (schema.items) errors.push(...validateAgainstSchema(schema.items, value[i], `${at}[${i}]`));
    }
    return errors;
  }
  if (type === 'string' && typeof value !== 'string') return [`${at} must be a string`];
  if (type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) return [`${at} must be a finite number`];
  if (type === 'boolean' && typeof value !== 'boolean') return [`${at} must be a boolean`];
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return [`${at} must be one of: ${schema.enum.join('|')}`];
  return [];
}

/** Build a coded error without leaking a stack in tool output. */
export function fail(message, code = 'rd-error') {
  const error = new Error(message);
  error.code = code;
  return error;
}
