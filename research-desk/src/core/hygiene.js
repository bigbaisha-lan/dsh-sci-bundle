/**
 * Cache retention for regenerable .desk artifacts (media downloads and video
 * frames). Audit records (search logs, review records, ledger under kb/) are
 * NEVER pruned here because they are reproducibility evidence, not cache.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNABLE_DIRS = Object.freeze([
  path.join('.desk', 'retrieval', 'media'),
  path.join('.desk', 'rd-video', 'frames'),
]);

function resolveRetentionDays(cfg) {
  const raw = cfg?.artifactRetentionDays ?? cfg?.mediaRetentionDays ?? 7;
  const days = Number(raw);
  // 0 or negative disables automatic pruning; default is 7 days.
  return Number.isFinite(days) ? days : 7;
}

async function pruneTree(root, cutoffMs, stats) {
  let entries;
  try { entries = await fs.readdir(root, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isSymbolicLink()) continue; // never follow links out of the cache
    if (entry.isDirectory()) {
      await pruneTree(full, cutoffMs, stats);
      // Remove empty directories left behind by pruning.
      try {
        const remaining = await fs.readdir(full);
        if (remaining.length === 0) await fs.rmdir(full);
      } catch { /* raced or non-empty */ }
      continue;
    }
    if (!entry.isFile()) continue;
    try {
      const st = await fs.stat(full);
      if (st.mtimeMs < cutoffMs) {
        await fs.unlink(full);
        stats.filesRemoved += 1;
        stats.bytesRemoved += st.size;
      }
    } catch { /* raced or unreadable; best effort */ }
  }
}

/**
 * Prune regenerable artifacts older than cfg.artifactRetentionDays (default 7).
 * Returns { days, filesRemoved, bytesRemoved }. Best effort; never throws.
 */
export async function pruneExpiredArtifacts(workdir, cfg = {}) {
  const days = resolveRetentionDays(cfg);
  const stats = { days, filesRemoved: 0, bytesRemoved: 0 };
  if (!(days > 0) || typeof workdir !== 'string' || workdir === '') return stats;
  const cutoffMs = Date.now() - days * DAY_MS;
  let base;
  try { base = path.resolve(workdir); } catch { return stats; }
  for (const rel of PRUNABLE_DIRS) {
    // eslint-disable-next-line no-await-in-loop
    await pruneTree(path.join(base, rel), cutoffMs, stats);
  }
  return stats;
}

export const __test__ = { resolveRetentionDays, PRUNABLE_DIRS };
