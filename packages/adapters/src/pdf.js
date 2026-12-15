/**
 * Research Desk · PDF 桥接
 * ============================================================================
 * 把字体驱动的 PDF 结构提取器接到 Node 侧。
 *
 * ## 为什么这一步单独成模块
 *
 * PDF 结构提取必须用 Python（PyMuPDF 能拿到字号），
 * 而插件是 Node。跨语言调用的坑比逻辑本身多：
 *
 *   1. Windows 默认 stdout 编码是 GBK，论文里的 ∗ ﬁ Ł 会抛
 *      UnicodeEncodeError 并**丢掉整个结果**
 *   2. JSON 里的 Windows 路径经 PowerShell 管道会被二次转义
 *   3. 找到哪个 Python 因机器而异（本机就有两个，一个没装 PyMuPDF）
 *
 * 这三条都是"只有真实调用才会遇到"的问题。集中在这里处理，
 * 上层就只需要 `await extractPdfStructure(path)`。
 *
 * @module @research-desk/adapters/pdf
 */

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promises as fs } from 'node:fs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// 引擎在 packages/adapters/engine/，本文件在 packages/adapters/src/。
// 这两个目录是并列的，不是嵌套——早期写成 src/engine 导致
// 所有调用都报"文件不存在"，而单元测试因为没真正调用引擎而全绿。
const ENGINE = path.join(HERE, '..', 'engine', 'pdf_structure.py');

/**
 * 候选 Python 解释器。
 *
 * 顺序是有讲究的：
 *   1. 环境变量 RD_PYTHON —— 让用户显式指定，永远优先
 *   2. 本机装了 PyMuPDF 的那个 —— 实测 C:\Python314 有，DSH 自带那个没有
 *   3. PATH 上的 python
 *
 * 不写死一个路径，因为用户换机器就失效。
 */
export function pythonCandidates() {
  const list = [];
  if (typeof process.env.RD_PYTHON === 'string' && process.env.RD_PYTHON !== '') {
    list.push(process.env.RD_PYTHON);
  }
  if (process.platform === 'win32') {
    list.push('C:\\Python314\\python.exe', 'C:\\Python313\\python.exe', 'C:\\Python312\\python.exe');
  }
  list.push('python3', 'python');
  return list;
}

/** 缓存探测结果，避免每次调用都 spawn 一次 probe。 */
let cachedPython;

/**
 * 找一个能跑通 PyMuPDF 的 Python。
 *
 * 只检查 `import fitz` 是否成功——这是唯一的能力要求。
 * 找到就缓存，找不到返回 null（调用方给出可读的降级说明）。
 */
export async function findPython() {
  if (cachedPython !== undefined) return cachedPython;

  for (const candidate of pythonCandidates()) {
    const result = await run(candidate, ['-c', 'import fitz; print("ok")'], { timeoutMs: 20_000 });
    if (result.ok && result.stdout.includes('ok')) {
      cachedPython = candidate;
      return candidate;
    }
  }
  cachedPython = null;
  return null;
}

/**
 * 提取 PDF 结构。
 *
 * @param {string} pdfPath 绝对路径
 * @param {object} [options]
 * @param {number} [options.minSectionChars] 一节至少多少字才算数
 * @returns {Promise<object>} 引擎的原始结果（ok/parsed/sections/...）
 */
export async function extractPdfStructure(pdfPath, options = {}) {
  const python = await findPython();
  if (python === null) {
    return {
      ok: false,
      error: '没有找到带 PyMuPDF 的 Python',
      hint: '安装：pip install pymupdf；或设置环境变量 RD_PYTHON 指向可用的解释器',
    };
  }

  if (!(await exists(pdfPath))) {
    return { ok: false, error: `文件不存在：${pdfPath}` };
  }

  const args = [ENGINE, pdfPath];
  if (Number.isInteger(options.minSectionChars)) {
    args.push(String(options.minSectionChars));
  }

  const result = await run(python, args, { timeoutMs: options.timeoutMs ?? 120_000 });
  if (!result.ok) {
    return { ok: false, error: `提取失败：${result.stderr || result.error || '未知错误'}`.slice(0, 500) };
  }

  // 引擎约定：末行是 JSON 结果，前面可能有警告
  const lines = result.stdout.trim().split(/\r?\n/u).filter((l) => l.trim() !== '');
  const lastLine = lines[lines.length - 1];
  if (lastLine === undefined) {
    return { ok: false, error: '引擎没有任何输出' };
  }

  try {
    return JSON.parse(lastLine);
  } catch {
    return {
      ok: false,
      error: `引擎输出不是 JSON：${lastLine.slice(0, 200)}`,
    };
  }
}

/**
 * 把引擎的结果转成 rhetoric.js 能吃的样本格式。
 *
 * 关键：**保留字号信息**，因为它是"这一行为什么被认成标题"的证据。
 * 去掉它，后续就无法解释判断依据。
 */
export function toRhetoricSample(extracted, meta = {}) {
  if (extracted?.ok !== true) {
    return null;
  }
  const sections = Array.isArray(extracted.sections) ? extracted.sections : [];
  if (sections.length === 0) return null;

  // 拼回一篇"结构已知"的纯文本：用 `N. 标题` 的形式，
  // 这样 rhetoric.js 的 parseStructure 能原样吃下（它认这个形状）。
  const body = sections
    .map((section, index) => `${index + 1}. ${section.heading}\n${section.body}`)
    .join('\n\n');

  return {
    id: meta.id ?? path.basename(String(extracted.path ?? 'document'), '.pdf'),
    title: meta.title ?? sections[0]?.heading ?? 'untitled',
    text: body,
    /** 引擎给出的原始结构，供审计"这个结构是怎么来的" */
    structure: sections.map((s) => ({
      heading: s.heading,
      page: s.page,
      fontSize: s.fontSize,
      charCount: s.charCount,
    })),
    bodySize: extracted.bodySize,
    pageCount: extracted.pageCount,
  };
}

/* ==========================================================================
 * 子进程
 * ========================================================================== */

/**
 * 跑一个子进程并收结果。
 *
 * 用 `spawn` 而不是 `exec`：
 *   - exec 把输出拼成字符串再给你，大论文（240KB 文本）会撞 maxBuffer
 *   - spawn 流式收，自己拼，不设上限
 *
 * 同时设置 `PYTHONIOENCODING=utf-8`：
 * 这一条是为了兜住那些没有自己 reconfigure 的 Python 脚本。
 */
function run(command, args, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    let child;
    try {
      child = spawn(command, args, {
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
      });
    } catch (error) {
      finish({ ok: false, error: String(error?.message ?? error) });
      return;
    }

    const outChunks = [];
    const errChunks = [];

    child.stdout?.on('data', (chunk) => outChunks.push(chunk));
    child.stderr?.on('data', (chunk) => errChunks.push(chunk));

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* 已经退出 */ }
      finish({ ok: false, error: `超时（${timeoutMs}ms）` });
    }, timeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      finish({ ok: false, error: String(error?.message ?? error) });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      finish({
        ok: code === 0,
        code,
        stdout: Buffer.concat(outChunks).toString('utf8'),
        stderr: Buffer.concat(errChunks).toString('utf8').slice(0, 2000),
      });
    });
  });
}

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

/** 供诊断：报告当前环境能不能做 PDF 提取。 */
export async function pdfCapability() {
  const python = await findPython();
  return {
    available: python !== null,
    python,
    engine: ENGINE,
    engineExists: await exists(ENGINE),
    platform: process.platform,
    candidates: pythonCandidates(),
    hint: python === null
      ? '需要带 PyMuPDF 的 Python：pip install pymupdf'
      : null,
  };
}

/** 临时目录工具，测试与调试用。 */
export function tempDir() {
  return path.join(os.tmpdir(), 'research-desk');
}
