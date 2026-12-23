/**
 * Argument Ledger · cross-process directory lock
 * ============================================================================
 * A small exclusive-create lock file with:
 *  - heartbeat (mtime refresh) while the holder runs, so a live slow writer
 *    is not mistaken for a crashed one;
 *  - stale/dead-owner reclaim: reclaim when the recorded PID is dead OR the
 *    heartbeat is older than staleMs (covers PID reuse by an unrelated process);
 *  - serialized reclamation via a short `.reclaim` mutex, re-reading the lock
 *    identity before rename so two waiters cannot both enter;
 *  - token-checked release and heartbeat, so a waiter can never delete or
 *    refresh a successor's lock.
 *
 * @module @research-desk/core/file-lock
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

const RETRY_MS = 25;

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return error?.code === 'EPERM';
  }
}

function safeRandom() {
  return Math.random().toString(36).slice(2, 10);
}

async function readLockInfo(lockPath) {
  try {
    const raw = await fs.readFile(lockPath, 'utf8');
    const stat = await fs.stat(lockPath);
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { /* legacy text lock */ }
    return {
      stat,
      raw,
      pid: Number.isInteger(parsed?.pid) ? parsed.pid : null,
      token: typeof parsed?.token === 'string' ? parsed.token : null,
    };
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

function isStale(info, staleMs) {
  if (!info) return false;
  const age = Date.now() - info.stat.mtimeMs;
  if (info.pid === null) return age > staleMs; // legacy tokenless lock
  return !pidAlive(info.pid) || age > staleMs; // dead owner OR PID reuse / lost heartbeat
}

/**
 * Run fn while holding an exclusive lock file in `dir`.
 * @param {string} dir existing or auto-created directory
 * @param {() => Promise<any>} fn critical section
 */
export async function withDirectoryLock(dir, fn, {
  lockFile = '.lock', waitMs = 5000, staleMs = 30000, heartbeatMs = Math.max(1000, Math.floor(staleMs / 4)),
  timeoutCode = 'lock-busy', timeoutMessage = null, allowReclaim = true,
} = {}) {
  await fs.mkdir(dir, { recursive: true });
  const lockPath = path.join(dir, lockFile);
  await fs.mkdir(path.dirname(lockPath), { recursive: true });
  const reclaimFile = `${lockFile}.reclaim`;
  const started = Date.now();
  let handle = null;
  let token = '';
  for (;;) {
    try {
      // eslint-disable-next-line no-await-in-loop
      handle = await fs.open(lockPath, 'wx');
      break;
    } catch (error) {
      // On Windows an exclusive open of a lock that another writer is
      // creating/releasing can surface EPERM/EACCES/EBUSY rather than EEXIST.
      if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
      // eslint-disable-next-line no-await-in-loop
      let info;
      try { info = await readLockInfo(lockPath); } catch (statError) {
        if (statError?.code === 'ENOENT') {
          if (error?.code === 'EEXIST') continue;
          throw error;
        }
        throw statError;
      }
      if (allowReclaim && isStale(info, staleMs)) {
        // Serialize reclamation so two waiters cannot both rename the same
        // lock or steal a freshly acquired successor lock.
        const reclaimed = await withDirectoryLock(dir, async () => {
          const current = await readLockInfo(lockPath);
          if (!isStale(current, staleMs)) return false;
          const stalePath = `${lockPath}.stale.${process.pid}.${Date.now()}.${safeRandom()}`;
          try {
            await fs.rename(lockPath, stalePath);
          } catch (renameError) {
            if (renameError?.code === 'ENOENT') return false;
            throw renameError;
          }
          // Only delete the stale file if it still carries the identity we
          // decided was stale; never delete a successor's lock.
          const moved = await readLockInfo(stalePath).catch(() => null);
          if (!moved || (current.token && moved.token === current.token) || (!current.token && moved.raw === current.raw)) {
            await fs.unlink(stalePath).catch(() => {});
          }
          return true;
        }, { lockFile: reclaimFile, waitMs: Math.min(waitMs, 3000), staleMs, heartbeatMs, timeoutCode: 'reclaim-busy', allowReclaim: false }).catch(() => false);
        if (reclaimed) continue;
      }
      if (Date.now() - started >= waitMs) {
        const detail = info?.pid !== null && info?.pid !== undefined ? ` (owner pid ${info.pid})` : '';
        throw Object.assign(new Error(timeoutMessage ?? `resource is busy: another writer holds ${lockPath}${detail}; retry later`), { code: timeoutCode });
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
  let heartbeat = null;
  try {
    token = `${process.pid}-${Date.now()}-${safeRandom()}`;
    try {
      await handle.writeFile(`${JSON.stringify({ pid: process.pid, at: new Date().toISOString(), token })}\n`, 'utf8');
    } catch { /* diagnostic content only */ }
    let heartbeatAlive = true;
    heartbeat = setInterval(() => {
      if (!heartbeatAlive) return;
      readLockInfo(lockPath).then((info) => {
        // Never refresh a lock that no longer carries our token.
        if (!info || info.token !== token) { heartbeatAlive = false; return; }
        const now = new Date();
        return fs.utimes(lockPath, now, now);
      }).catch(() => {});
    }, heartbeatMs);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();
    return await fn();
  } finally {
    if (heartbeat !== null) clearInterval(heartbeat);
    try { await handle.close(); } catch { /* ignore */ }
    try {
      const info = await readLockInfo(lockPath);
      if (info && info.token === token) await fs.unlink(lockPath);
    } catch { /* missing or unreadable: nothing to release */ }
  }
}
