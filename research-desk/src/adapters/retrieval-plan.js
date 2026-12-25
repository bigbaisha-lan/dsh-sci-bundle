/**
 * Argument Ledger · bounded multi-platform search planning (pure)
 * ============================================================================
 * Multi-platform search is facet-driven, not a broadcast:
 *   - `roles` expand into complementary platforms (code / talks / clips / discourse);
 *   - explicit `platforms` may be supplied instead;
 *   - the union is deduplicated, validated and capped (default 4) so one call
 *     never fans out to every platform at once.
 *
 * This module never touches the network. It only turns a request into a plan
 * with visible drops, and provides small deterministic helpers for executing
 * and aggregating the plan.
 *
 * @module @research-desk/adapters/retrieval-plan
 */

/** Maximum platforms in one fan-out call. */
export const MAX_FANOUT_PLATFORMS = 4;

/** Evidence-role templates for `rd_retrieve(mode=search, roles=[...])`. */
export const RETRIEVAL_ROLES = Object.freeze({
  code: Object.freeze({ label: '代码与仓库', platforms: Object.freeze(['github']) }),
  talks: Object.freeze({ label: '长视频与讲座', platforms: Object.freeze(['youtube', 'bilibili', 'vimeo']) }),
  clips: Object.freeze({ label: '短视频', platforms: Object.freeze(['douyin', 'tiktok']) }),
  discourse: Object.freeze({ label: '公开讨论与帖子', platforms: Object.freeze(['x', 'facebook']) }),
});

/** Platforms that are searchable at all (WeChat is read-only by URL). */
export const SEARCHABLE_PLATFORMS = Object.freeze([
  'github', 'youtube', 'bilibili', 'x', 'douyin', 'tiktok', 'facebook', 'vimeo',
]);

const PLATFORM_ALIASES = Object.freeze({ twitter: 'x', bilibili: 'bilibili', 'b站': 'bilibili', weixin: 'wechat', 公众号: 'wechat' });

function normalizePlatformId(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (raw === '') return '';
  return PLATFORM_ALIASES[raw] ?? raw;
}

/**
 * Resolve a multi-platform search request into a bounded plan.
 * @param {{platforms?: string[], roles?: string[], maxPlatforms?: number}} request
 */
export function planPlatformSearch(request = {}) {
  const maxPlatforms = Math.min(MAX_FANOUT_PLATFORMS, Math.max(1, Number.isFinite(Number(request.maxPlatforms)) ? Math.floor(Number(request.maxPlatforms)) : MAX_FANOUT_PLATFORMS));
  const warnings = [];
  const dropped = [];
  const selected = [];
  const see = new Set();

  const add = (value, origin) => {
    const id = normalizePlatformId(value);
    if (id === '') return;
    if (id === 'wechat') {
      dropped.push({ platform: id, origin, reason: 'read-only-by-url' });
      return;
    }
    if (id === 'web') {
      dropped.push({ platform: id, origin, reason: 'not-a-search-platform' });
      return;
    }
    if (!SEARCHABLE_PLATFORMS.includes(id)) {
      dropped.push({ platform: id, origin, reason: 'unknown-or-unsupported-platform' });
      return;
    }
    if (see.has(id)) return;
    see.add(id);
    if (selected.length >= maxPlatforms) {
      dropped.push({ platform: id, origin, reason: 'plan-limit' });
      return;
    }
    selected.push(id);
  };

  const explicit = Array.isArray(request.platforms) ? request.platforms : [];
  for (const value of explicit) add(value, 'platforms');

  const roles = Array.isArray(request.roles) ? request.roles.map((r) => String(r ?? '').trim().toLowerCase()).filter(Boolean) : [];
  const appliedRoles = [];
  for (const role of roles) {
    const def = RETRIEVAL_ROLES[role];
    if (def === undefined) {
      warnings.push(`unknown role: ${role}`);
      continue;
    }
    appliedRoles.push(role);
    for (const platform of def.platforms) add(platform, `role:${role}`);
  }

  if (dropped.some((d) => d.reason === 'read-only-by-url')) {
    warnings.push('wechat is read-only by URL; it is not part of search fan-out.');
  }
  if (dropped.some((d) => d.reason === 'plan-limit')) {
    warnings.push(`only the first ${maxPlatforms} platforms were kept; narrow the roles/platforms or call again with the rest.`);
  }
  if (selected.length === 0) warnings.push('no searchable platform selected');

  return { roles: appliedRoles, platforms: selected, dropped, warnings, maxPlatforms };
}

/**
 * Run an async worker over items with a fixed concurrency limit, preserving
 * input order in the result array.
 */
export async function mapWithConcurrency(items, limit, worker) {
  const list = Array.isArray(items) ? items : [];
  const results = new Array(list.length);
  if (list.length === 0) return results;
  const width = Math.max(1, Math.min(Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 1, list.length));
  let next = 0;
  const runners = Array.from({ length: width }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= list.length) return;
      results[index] = await worker(list[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Aggregate per-platform statuses for a fan-out result:
 *   all ok -> ok; some ok -> partial (unless all ok);
 *   all empty -> empty; some empty -> partial; otherwise first failure status.
 */
export function aggregateFanoutStatus(results) {
  const list = Array.isArray(results) ? results : [];
  if (list.length === 0) return 'unsupported';
  const statuses = list.map((r) => r?.status ?? 'error');
  if (statuses.every((s) => s === 'ok')) return 'ok';
  if (statuses.some((s) => s === 'ok')) return 'partial';
  if (statuses.every((s) => s === 'empty')) return 'empty';
  if (statuses.some((s) => s === 'empty')) return 'partial';
  return statuses.find((s) => s !== 'ok' && s !== 'empty') ?? 'partial';
}
