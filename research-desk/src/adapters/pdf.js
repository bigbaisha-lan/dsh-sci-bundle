/**
 * Argument Ledger · PDF structure adapter (TOC first, font-size fallback)
 * ============================================================================
 * Uses the system Python + PyMuPDF when present. No npm dependency; when
 * PyMuPDF is missing the caller gets `unsupported(missing:['pymupdf'])`.
 * TOC bookmarks are the ground truth for section roles; heading font size is
 * only the fallback. Line breaks inside a heading are joined before comparison.
 *
 * @module @research-desk/adapters/pdf
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { STATUS } from '../contracts/index.js';

const PY = `
import sys, json
try:
    import fitz
except Exception as e:
    print(json.dumps({"status":"unsupported","missing":["pymupdf"],"detail":str(e)}))
    sys.exit(0)
path = sys.argv[1]
doc = fitz.open(path)
toc = [{"level": l, "title": " ".join(t.strip().split()), "page": p} for l, t, p in doc.get_toc(simple=True)]
pages = []
headings = []
for i, page in enumerate(doc):
    d = page.get_text("dict")
    lines = []
    for b in d.get("blocks", []):
        for ln in b.get("lines", []):
            txt = "".join(s.get("text", "") for s in ln.get("spans", [])).strip()
            if not txt:
                continue
            sizes = [round(s.get("size", 0), 1) for s in ln.get("spans", []) if s.get("text", "").strip()]
            lines.append({"text": txt, "size": max(sizes) if sizes else 0, "y": round(ln.get("bbox", [0,0,0,0])[1], 1)})
    page_has_toc = any(h["page"] == i + 1 for h in toc)
    page15 = [l for l in lines[:30]]
    sizes = sorted({l["size"] for l in page15}, reverse=True)
    top = sizes[0] if sizes else 0
    for l in page15:
        if l["size"] >= top and top >= 13 and len(l["text"]) <= 200 and not l["text"].endswith("."):
            headings.append({"page": i + 1, "title": " ".join(l["text"].split()), "size": l["size"]})
    pages.append({"page": i + 1, "chars": page.get_text("text").strip().__len__(), "lines": page15[:6]})
print(json.dumps({"status":"ok","pages":len(doc),"toc":toc,"headings":headings,"pageInfo":pages}, ensure_ascii=False))
`;

function runPython(py, args, timeoutMs = 30000) {
  return new Promise((resolve) => {
    // Windows Python's stdout is often GBK even when Node asks for UTF-8; force
    // UTF-8 so non-ASCII headings/titles survive JSON round-trips.
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
    execFile(py, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', windowsHide: true, env }, (error, stdout, stderr) => {
      if (error) resolve({ ok: false, error: String(stderr || error.message || error).slice(0, 400) });
      else resolve({ ok: true, stdout, stderr });
    });
  });
}

function pythonCandidates() {
  return process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
}

function findPython(pyList) {
  for (const py of pyList) {
    try {
      const r = runSync(py, ['-c', 'import sys; print(sys.version.split()[0])']);
      if (r.ok) return py;
    } catch { /* next */ }
  }
  return null;
}

import { execFileSync } from 'node:child_process';
function runSync(bin, args) {
  try {
    const out = execFileSync(bin, args, { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    return { ok: true, out: String(out).trim() };
  } catch { return { ok: false }; }
}

/**
 * Extract { status, pages, toc[], headings[], pageInfo[] } from a PDF path.
 * TOC entries carry their own page numbers; headings are font-size fallback.
 */
export async function extractPdfStructure(pdfPath) {
  if (typeof pdfPath !== 'string' || !fs.existsSync(pdfPath)) {
    return { status: STATUS.EMPTY, missing: ['file'], reason: 'file-not-found' };
  }
  const py = findPython(pythonCandidates());
  if (py === null) return { status: STATUS.UNSUPPORTED, missing: ['python'] };
  const scriptFile = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? process.env.TMP ?? '/tmp', 'rd-pdf-')), 'extract.py');
  try {
    fs.writeFileSync(scriptFile, PY, 'utf8');
    const r = await runPython(py, [scriptFile, pdfPath]);
    if (!r.ok) return { status: STATUS.ERROR, reason: 'python-failed', detail: r.error };
    let data;
    try { data = JSON.parse(r.stdout.trim().split(/\r?\n/u).pop() ?? ''); } catch { return { status: STATUS.ERROR, reason: 'invalid-json', detail: r.stdout.slice(0, 200) }; }
    if (data.status !== 'ok') return data;
    // TOC is the trusted section list; when empty, flag that headings are fallback.
    return {
      status: STATUS.OK,
      pages: data.pages,
      toc: data.toc,
      tocAvailable: data.toc.length > 0,
      headings: data.headings,
      headingsAreFallback: data.toc.length === 0,
      pageInfo: data.pageInfo,
    };
  } finally {
    try { fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/** Classify a heading into a functional section role (heuristic, evidence kept). */
export function classifyHeading(title) {
  const t = String(title ?? '').toLowerCase();
  const rules = [
    ['other', /reference|acknowledg|appendix|appendices|supplement|availability|code release|data release|ethics|ethic|reproducib|prompt|checklist|conflict/u],
    ['related-work', /related work|related works|literature|literature review|相关工作|文献综述|背景|background|research progress/u],
    ['introduction', /introduction|引言|绪论/u],
    ['methods', /method|approach|methodolog|方法|framework|algorithm|architecture|system overview|formulation|problem definition|preliminar|data collection|corpus|dataset|annotation|annotat|extraction|mapping|learning|implementation|construction|operationaliz|models? used|\bdata\b|框架|算法|系统|数据集|语料|标注/u],
    ['results', /result|experiment|evaluation|结果|实验|case study|comparison|error analysis|analysis|validation|findings|benchmark|ablation|对比|分析|验证|案例/u],
    ['discussion', /discussion|讨论/u],
    ['limitations', /limitation|局限|不足/u],
    ['future-work', /future|展望|趋势/u],
    ['conclusion', /conclusion|结论|总结/u],
    ['related-work', /related work|literature|相关工作|文献综述/u],
    ['gap', /缺口|研究空白|gap/u],
  ];
  for (const [role, re] of rules) if (re.test(t)) return role;
  return 'other';
}

/** Build a structure spec from extracted samples (pure, no files). */
export function buildSpec(samples) {
  const usable = samples.filter((s) => s.status === STATUS.OK);
  const sections = [];
  for (const sample of usable) {
    const list = sample.tocAvailable
      ? sample.toc.map((t) => ({ title: t.title, level: t.level, page: t.page }))
      : sample.headings.map((h) => ({ title: h.title, level: 1, page: h.page }));
    for (const item of list) sections.push({ sample: sample.file, ...item, role: classifyHeading(item.title) });
  }
  return {
    samplesUsed: usable.length,
    samplesFailed: samples.length - usable.length,
    sections,
    roleCounts: sections.reduce((m, s) => { m[s.role] = (m[s.role] ?? 0) + 1; return m; }, {}),
    note: usable.length < 5 ? `仅 ${usable.length} 篇成功解析（要求 5–10 篇）；规格仅作参考，不可当作结论。` : '基于 5 篇以上范文的 TOC 结构。',
  };
}
