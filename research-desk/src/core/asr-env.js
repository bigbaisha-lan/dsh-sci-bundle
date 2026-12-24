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
  const envAlignPython = typeof process.env.RD_ALIGN_PYTHON === 'string' ? process.env.RD_ALIGN_PYTHON.trim() : '';
  const envAlignModel = typeof process.env.RD_ALIGN_MODEL_DIR === 'string' ? process.env.RD_ALIGN_MODEL_DIR.trim() : '';
  const envAlignEnModel = typeof process.env.RD_ALIGN_EN_MODEL_DIR === 'string' ? process.env.RD_ALIGN_EN_MODEL_DIR.trim() : '';
  const filePython = fileSetting(workdir, 'RD_ASR_PYTHON');
  const fileModel = fileSetting(workdir, 'RD_ASR_MODEL');
  const fileAlignPython = fileSetting(workdir, 'RD_ALIGN_PYTHON');
  const fileAlignModel = fileSetting(workdir, 'RD_ALIGN_MODEL_DIR');
  const fileAlignEnModel = fileSetting(workdir, 'RD_ALIGN_EN_MODEL_DIR');
  return {
    ...cfg,
    asrPythonPath: envPython || filePython || cfg?.asrPythonPath || '',
    asrModelPath: envModel || fileModel || cfg?.asrModelPath || '',
    alignPythonPath: envAlignPython || fileAlignPython || cfg?.alignPythonPath || '',
    asrAlignModelDir: envAlignModel || fileAlignModel || cfg?.asrAlignModelDir || '',
    asrEnAlignModelDir: envAlignEnModel || fileAlignEnModel || cfg?.asrEnAlignModelDir || '',
  };
}

export function readLocalEnvSetting(workdir, name) {
  return fileSetting(workdir, name);
}
