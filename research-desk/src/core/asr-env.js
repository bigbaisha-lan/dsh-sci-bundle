/** Session-aware lookup for non-secret local ASR runtime paths.
 * Precedence: process env > <session workdir>/_keys.local.env > plugin config
 * (the plugin config was already populated from cwd/package local env at load).
 */
import fs from 'node:fs';
import path from 'node:path';

function fileSetting(workdir, name) {
  if (typeof workdir !== 'string' || workdir.trim() === '') return '';
  const file = path.join(workdir, '_keys.local.env');
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/u)) {
      const i = line.indexOf('=');
      if (i < 0 || line.slice(0, i).trim() !== name) continue;
      const value = line.slice(i + 1).trim().replace(/^["']|["']$/gu, '');
      if (value !== '') return value;
    }
  } catch { /* missing or unreadable */ }
  return '';
}

export function resolveAsrRuntimeCfg(cfg, workdir) {
  const envPython = typeof process.env.RD_ASR_PYTHON === 'string' ? process.env.RD_ASR_PYTHON.trim() : '';
  const envModel = typeof process.env.RD_ASR_MODEL === 'string' ? process.env.RD_ASR_MODEL.trim() : '';
  const filePython = fileSetting(workdir, 'RD_ASR_PYTHON');
  const fileModel = fileSetting(workdir, 'RD_ASR_MODEL');
  return {
    ...cfg,
    asrPythonPath: envPython || filePython || cfg?.asrPythonPath || '',
    asrModelPath: envModel || fileModel || cfg?.asrModelPath || '',
  };
}

export function readLocalEnvSetting(workdir, name) {
  return fileSetting(workdir, name);
}
