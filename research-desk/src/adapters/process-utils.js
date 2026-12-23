/**
 * Argument Ledger · bounded child processes and minimal environments
 * ============================================================================
 * External helpers (yt-dlp, ffmpeg, Python ASR worker) are untrusted optional
 * binaries. They receive only OS/PATH/TEMP plus explicitly allowed variables,
 * so API keys and unrelated secrets never leak into their environment. Every
 * call supports a hard timeout, AbortSignal and whole-process-tree shutdown.
 *
 * @module @research-desk/adapters/process-utils
 */
import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';

const ENV_ALLOWLIST = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'WINDIR', 'SystemDrive',
  'ComSpec', 'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
  'HOME', 'USER', 'LOGNAME', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramFiles(x86)',
  'ProgramData', 'OS', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'PYTHONIOENCODING', 'PYTHONUTF8', 'HF_HUB_OFFLINE',
  'TRANSFORMERS_OFFLINE', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME',
];

/** Build a child environment without API keys/cookies/proxy credentials. */
export function minimalChildEnv(extra = {}) {
  const out = {};
  for (const key of ENV_ALLOWLIST) {
    if (typeof process.env[key] === 'string') out[key] = process.env[key];
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (typeof value === 'string' && value !== '') out[key] = value;
  }
  return out;
}

/** Kill a child and every descendant it spawned. */
export function killProcessTree(child) {
  const pid = Number(child?.pid);
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    try {
      const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const killer = spawn(taskkill, ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
      killer.on('error', () => { try { child.kill(); } catch { /* ignore */ } });
      killer.unref();
      return;
    } catch { /* fall through */ }
  } else {
    try { process.kill(-pid, 'SIGKILL'); return; } catch { /* maybe not a group leader */ }
  }
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
}

/**
 * Spawn one child with bounded stdout/stderr, timeout and AbortSignal.
 * Resolves (never rejects) with { code, stdout, stderr, timedOut, aborted }.
 */
export function runChild(bin, args, {
  timeoutMs = 20000, signal, env, maxStdout = 8 * 1024 * 1024, maxStderr = 64 * 1024, cwd, rawStdout = false,
} = {}) {
  return new Promise((resolve) => {
    const outValue = (chunks) => (rawStdout ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8'));
    if (signal?.aborted) {
      resolve({ code: -1, stdout: rawStdout ? Buffer.alloc(0) : '', stderr: 'aborted', timedOut: false, aborted: true });
      return;
    }
    let child;
    try {
      child = spawn(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: env ?? minimalChildEnv(),
        ...(process.platform !== 'win32' ? { detached: true } : {}),
        ...(cwd ? { cwd } : {}),
      });
    } catch (error) {
      resolve({ code: -1, stdout: rawStdout ? Buffer.alloc(0) : '', stderr: String(error?.message ?? error), timedOut: false, aborted: false });
      return;
    }
    const out = []; const err = [];
    let outLen = 0; let errLen = 0;
    let timedOut = false; let aborted = false; let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      resolve(payload);
    };
    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, timeoutMs);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    child.stdout?.on('data', (d) => {
      if (outLen < maxStdout) {
        const size = Math.max(0, Math.min(d.length, maxStdout - outLen));
        out.push(size === d.length ? d : d.subarray(0, size));
        outLen += size;
      }
    });
    child.stderr?.on('data', (d) => {
      if (errLen < maxStderr) {
        const size = Math.max(0, Math.min(d.length, maxStderr - errLen));
        err.push(size === d.length ? d : d.subarray(0, size));
        errLen += size;
      }
    });
    child.once('error', (error) => {
      finish({ code: -1, stdout: outValue(out), stderr: String(error?.message ?? error), timedOut, aborted });
    });
    child.once('close', (code) => {
      finish({ code: code ?? -1, stdout: outValue(out), stderr: Buffer.concat(err).toString('utf8'), timedOut, aborted });
    });
    // If a grandchild inherits the stdout/stderr pipes after the direct child
    // dies, Node's 'close' event can hang indefinitely. Settle once the direct
    // child has exited and the kill was forced (timeout/abort).
    child.once('exit', () => {
      if ((timedOut || aborted) && !settled) {
        setTimeout(() => finish({ code: child.exitCode ?? -1, stdout: outValue(out), stderr: Buffer.concat(err).toString('utf8'), timedOut, aborted }), 300).unref();
      }
    });
  });
}

/** On Windows chmod(mode) is mostly ignored; apply an explicit current-user-only ACL. */
export async function restrictFileToCurrentUser(file) {
  try {
    if (process.platform !== 'win32') {
      const st = await fsp.stat(file);
      await fsp.chmod(file, st.isDirectory() ? 0o700 : 0o600);
      return true;
    }
    const domain = process.env.USERDOMAIN;
    const user = process.env.USERNAME;
    if (!user) return false;
    const principal = domain ? `${domain}\\${user}` : user;
    const icacls = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe');
    const r = await runChild(icacls, [file, '/inheritance:r', '/grant:r', `${principal}:F`], { timeoutMs: 6000, env: minimalChildEnv() });
    return r.code === 0;
  } catch { return false; }
}

/** Best-effort periodic cleanup of stale cookie temp files from crashed runs. */
export async function cleanStaleCookieFiles(dir, maxAgeMs = 60 * 60 * 1000) {
  try {
    const names = await fsp.readdir(dir);
    const now = Date.now();
    for (const name of names) {
      const isFile = /^rd-(?:asr-)?(?:yt-)?cookies-.*\.txt$/u.test(name);
      const isDir = /^rd-(?:asr-)?(?:yt-)?cookies-[a-z0-9]{6,}$/u.test(name);
      if (!isFile && !isDir) continue;
      const file = path.join(dir, name);
      try {
        const st = await fsp.stat(file);
        if (now - st.mtimeMs > maxAgeMs) {
          if (isDir) await fsp.rm(file, { recursive: true, force: true });
          else await fsp.unlink(file);
        }
      } catch { /* raced */ }
    }
  } catch { /* ignore */ }
}
