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
import { splitSentences, isChinese, sentenceHasJudgement, isEnumerationSentence, analyseGap } from '../core/lint.js';

const PY = `
import sys, json, os, tempfile
try:
    import fitz
except Exception as e:
    print(json.dumps({"status":"unsupported","missing":["pymupdf"],"detail":str(e)}))
    sys.exit(0)
path = sys.argv[1]
doc = fitz.open(path)
raw_toc = [{"level": l, "title": " ".join(t.strip().split()), "page": p} for l, t, p in doc.get_toc(simple=True)]
page_texts = []
headings = []
pageinfo = []
try:
    from rapidocr_onnxruntime import RapidOCR
    _ocr = RapidOCR()
except Exception:
    _ocr = None
OCR_MAX = int(os.environ.get("RD_PDF_OCR_MAX_PAGES", "10"))
ocr_used = 0
OCR_TMP = os.environ.get("RD_PDF_OCR_TMP") or ""
def ocr_page(page):
    try:
        pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
        tmp = os.path.join(OCR_TMP or os.path.dirname(path), "rd-pdf-ocr-%d.png" % os.getpid())
        pix.save(tmp)
        res, _ = _ocr(tmp)
        try: os.unlink(tmp)
        except Exception: pass
        return "\\n".join(str(r[1]) for r in (res or []) if str(r[1]).strip())
    except Exception:
        return ""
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
    page_has_toc = any(h["page"] == i + 1 for h in raw_toc)
    page15 = [l for l in lines[:30]]
    sizes = sorted({l["size"] for l in page15}, reverse=True)
    top = sizes[0] if sizes else 0
    for l in page15:
        if l["size"] >= top and top >= 13 and len(l["text"]) <= 200 and not l["text"].endswith("."):
            headings.append({"page": i + 1, "title": " ".join(l["text"].split()), "size": l["size"]})
    page_text = page.get_text("text")
    used_ocr = False
    if len(page_text.strip()) < 20 and _ocr is not None and ocr_used < OCR_MAX:
        ocr_used += 1
        ocr_text = ocr_page(page)
        if ocr_text.strip():
            page_text = ocr_text
            used_ocr = True
    pageinfo.append({"page": i + 1, "chars": len(page_text.strip()), "lines": page15[:6], "ocr": used_ocr, **({"ocrSkipped": True} if (len(page_text.strip()) < 20 and not used_ocr) else {})})
    page_texts.append(page_text)

def with_body(entries):
    out = []
    for idx, e in enumerate(entries):
        start = int(e["page"])
        end = int(entries[idx + 1]["page"]) if idx + 1 < len(entries) else len(page_texts) + 1
        # Consecutive entries partition the pages: [start, nextStart). Entries
        # sharing a page with the next entry get an empty body (parent nodes).
        text = "\\n".join(page_texts[max(0, start - 1):max(0, end - 1)]) if end > start else ""
        item = dict(e)
        item["body"] = text
        out.append(item)
    return out

toc = with_body(raw_toc)
headings = with_body(headings)
print(json.dumps({"status":"ok","pages":len(doc),"toc":toc,"headings":headings,"pageInfo":pageinfo}, ensure_ascii=False))
`;

function runPython(py, args, timeoutMs = 30000) {
  return new Promise((resolve) => {
    // Windows Python's stdout is often GBK even when Node asks for UTF-8; force
    // UTF-8 so non-ASCII headings/titles survive JSON round-trips.
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...(args[0] && /\.py$/iu.test(String(args[0])) ? { RD_PDF_OCR_TMP: path.dirname(args[0]) } : {}) };
    execFile(py, args, { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8', windowsHide: true, env }, (error, stdout, stderr) => {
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
export async function extractPdfStructure(pdfPath, { pythonPath = '' } = {}) {
  if (typeof pdfPath !== 'string' || !fs.existsSync(pdfPath)) {
    return { status: STATUS.EMPTY, missing: ['file'], reason: 'file-not-found' };
  }
  const py = findPython([pythonPath, process.env.RD_OCR_PYTHON, ...pythonCandidates()].filter((x) => typeof x === 'string' && x !== ''));
  if (py === null) return { status: STATUS.UNSUPPORTED, missing: ['python'] };
  const scriptFile = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? process.env.TMP ?? '/tmp', 'rd-pdf-')), 'extract.py');
  try {
    fs.writeFileSync(scriptFile, PY, 'utf8');
    const r = await runPython(py, [scriptFile, pdfPath], 600000);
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

/* ============================================================================
 * Structure spec statistics (pure functions over page bodies extracted by PY)
 * ============================================================================
 * For every section with body text we measure:
 *   sentenceCount            how much prose the section carries
 *   judgementCount / Ratio   sentences carrying a judgement (see core/lint.js)
 *   judgementGaps / MeanGap  rhythm: sentence-distance between consecutive
 *                            judgement sentences (lower = tighter cadence)
 *   enumerationCount / Ratio "Author (Year) studied ..." sentences (lint.js)
 *   softGapCount / hardGapCount + sentence samples (gap templates)
 * The role is still a heading-keyword heuristic; the numbers never form a score.
 */

const round3 = (x) => (Number.isFinite(x) ? Number(x.toFixed(3)) : null);
const round2 = (x) => (Number.isFinite(x) ? Number(x.toFixed(2)) : null);

function meanOf(values) {
  const nums = (values ?? []).filter((x) => typeof x === 'number' && Number.isFinite(x));
  return nums.length > 0 ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

function stdOf(values) {
  const nums = (values ?? []).filter((x) => typeof x === 'number' && Number.isFinite(x));
  if (nums.length === 0) return null;
  const m = meanOf(nums);
  return Math.sqrt(nums.reduce((a, b) => a + ((b - m) ** 2), 0) / nums.length);
}

function normalizeHeadingText(s) {
  return String(s ?? '').toLowerCase()
    .replace(/^\s*(?:\d+(?:\.\d+)*|[ivxlcdm]+)[\.\)]?\s+/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Remove a leading/early heading line that duplicates the section title. */
export function cleanSectionBody(body, title) {
  let text = String(body ?? '').replace(/\r\n?/gu, '\n').trim();
  if (text === '') return '';
  const lines = text.split('\n');
  const target = normalizeHeadingText(title);
  if (target !== '') {
    for (let i = 0; i < Math.min(lines.length, 8); i += 1) {
      const n = normalizeHeadingText(lines[i]);
      if (n !== '' && (n === target || n.endsWith(` ${target}`) || target.endsWith(` ${n}`))) {
        text = lines.slice(i + 1).join('\n').trim();
        break;
      }
    }
  }
  return text;
}

/** Sentence-level structure statistics for one section body (pure). */
export function analyseSectionText(text) {
  const body = String(text ?? '').trim();
  const sentences = splitSentences(body);
  const lang = isChinese(body) ? 'zh' : 'en';
  const judgementIdx = [];
  const enumIdx = [];
  const softSamples = [];
  const hardSamples = [];
  let softCount = 0;
  let hardCount = 0;
  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    const judged = sentenceHasJudgement(s, lang);
    if (judged) judgementIdx.push(i);
    if (!judged && isEnumerationSentence(s, lang)) enumIdx.push(i);
    const gap = analyseGap(s);
    const softLabels = gap.findings.filter((f) => f.rule === 'soft-gap').map((f) => String(f.evidence).replace(/^matched soft pattern: /u, ''));
    if (softLabels.length > 0) {
      softCount += 1;
      if (softSamples.length < 5) softSamples.push({ sentenceIndex: i + 1, text: s.slice(0, 160), hardness: 'soft', labels: [...new Set(softLabels)] });
    }
    if (gap.hardness === 'hard') {
      hardCount += 1;
      if (hardSamples.length < 5) hardSamples.push({ sentenceIndex: i + 1, text: s.slice(0, 160), hardness: 'hard' });
    }
  }
  const gaps = [];
  for (let k = 1; k < judgementIdx.length; k += 1) gaps.push(judgementIdx[k] - judgementIdx[k - 1]);
  return {
    sentenceCount: sentences.length,
    sentenceChars: body.length,
    judgementCount: judgementIdx.length,
    judgementRatio: sentences.length > 0 ? round3(judgementIdx.length / sentences.length) : 0,
    judgementSentenceIndexes: judgementIdx.map((i) => i + 1),
    judgementGaps: gaps,
    judgementMeanGap: gaps.length > 0 ? round2(meanOf(gaps)) : null,
    enumerationCount: enumIdx.length,
    enumerationRatio: sentences.length > 0 ? round3(enumIdx.length / sentences.length) : 0,
    enumerationSentenceIndexes: enumIdx.map((i) => i + 1),
    softGapCount: softCount,
    hardGapCount: hardCount,
    softGapSamples: softSamples,
    hardGapSamples: hardSamples,
  };
}

/** Build a structure spec from extracted samples (pure, no files). */
export function buildSpec(samples) {
  const usable = samples.filter((s) => s.status === STATUS.OK);
  const sections = [];
  for (const sample of usable) {
    const list = sample.tocAvailable
      ? sample.toc.map((t) => ({ title: t.title, level: t.level, page: t.page, body: t.body }))
      : sample.headings.map((h) => ({ title: h.title, level: 1, page: h.page, body: h.body }));
    for (const item of list) {
      const body = cleanSectionBody(item.body ?? '', item.title);
      const stats = analyseSectionText(body);
      const backMatter = /reference|acknowledg|appendix|appendices|supplement|availability|conflict|ethic/iu.test(String(item.title ?? ''));
      sections.push({
        sample: sample.file,
        title: item.title,
        level: item.level,
        page: item.page,
        role: classifyHeading(item.title),
        backMatter,
        hasBody: stats.sentenceCount > 0,
        ...stats,
      });
    }
  }

  const withBody = sections.filter((s) => s.hasBody);
  // Rhythm statistics describe prose sections; references/appendices would
  // otherwise dominate sentence counts and judgement gaps.
  const proseSections = withBody.filter((s) => !s.backMatter);
  const allGaps = proseSections.flatMap((s) => s.judgementGaps);
  const rhythm = proseSections.length === 0 ? null : {
    sectionsWithBody: proseSections.length,
    sentenceCount: {
      min: Math.min(...proseSections.map((s) => s.sentenceCount)),
      max: Math.max(...proseSections.map((s) => s.sentenceCount)),
      mean: round2(meanOf(proseSections.map((s) => s.sentenceCount))),
    },
    judgementRatio: {
      min: round3(Math.min(...proseSections.map((s) => s.judgementRatio))),
      max: round3(Math.max(...proseSections.map((s) => s.judgementRatio))),
      mean: round3(meanOf(proseSections.map((s) => s.judgementRatio))),
    },
    enumerationRatio: {
      min: round3(Math.min(...proseSections.map((s) => s.enumerationRatio))),
      max: round3(Math.max(...proseSections.map((s) => s.enumerationRatio))),
      mean: round3(meanOf(proseSections.map((s) => s.enumerationRatio))),
    },
    // Rhythm: sentence distance between consecutive judgement sentences.
    judgementGapMean: allGaps.length > 0 ? round2(meanOf(allGaps)) : null,
    judgementGapMin: allGaps.length > 0 ? Math.min(...allGaps) : null,
    judgementGapMax: allGaps.length > 0 ? Math.max(...allGaps) : null,
    judgementGapCount: allGaps.length,
    // Variation across sections (how much the cadence changes from section to section).
    variability: {
      sentenceCountStd: round2(stdOf(proseSections.map((s) => s.sentenceCount))),
      judgementRatioStd: round3(stdOf(proseSections.map((s) => s.judgementRatio))),
      enumerationRatioStd: round3(stdOf(proseSections.map((s) => s.enumerationRatio))),
    },
    softGapSentences: proseSections.reduce((a, s) => a + s.softGapCount, 0),
    hardGapSentences: proseSections.reduce((a, s) => a + s.hardGapCount, 0),
  };

  const roleStats = {};
  for (const s of proseSections) {
    const r = roleStats[s.role] ?? (roleStats[s.role] = { sections: 0, sentences: 0, judgementCount: 0, enumerationCount: 0, softGapCount: 0, hardGapCount: 0 });
    r.sections += 1;
    r.sentences += s.sentenceCount;
    r.judgementCount += s.judgementCount;
    r.enumerationCount += s.enumerationCount;
    r.softGapCount += s.softGapCount;
    r.hardGapCount += s.hardGapCount;
  }
  for (const r of Object.values(roleStats)) {
    r.sentencesMean = round2(r.sentences / Math.max(1, r.sections));
    r.judgementRatio = round3(r.judgementCount / Math.max(1, r.sentences));
    r.enumerationRatio = round3(r.enumerationCount / Math.max(1, r.sentences));
  }

  const softGapSamples = [];
  const hardGapSamples = [];
  for (const s of sections) {
    for (const x of s.softGapSamples) {
      if (softGapSamples.length < 12) softGapSamples.push({ ...x, section: s.title, role: s.role, sample: s.sample });
    }
    for (const x of s.hardGapSamples) {
      if (hardGapSamples.length < 12) hardGapSamples.push({ ...x, section: s.title, role: s.role, sample: s.sample });
    }
  }

  return {
    samplesUsed: usable.length,
    samplesFailed: samples.length - usable.length,
    sections,
    roleCounts: sections.reduce((m, s) => { m[s.role] = (m[s.role] ?? 0) + 1; return m; }, {}),
    rhythm,
    roleStats,
    gapTemplates: { softGapSamples, hardGapSamples },
    note: usable.length < 5 ? `仅 ${usable.length} 篇成功解析（要求 5–10 篇）；规格仅作参考，不可当作结论。` : '基于 5 篇以上范文的 TOC 结构。',
    statsNote: proseSections.length === 0
      ? '未取到章节正文（可能只有 TOC 标题、PDF 无书签且字号标题未识别，或 PDF 解析不可用）；结构统计为空。'
      : `结构统计基于 ${proseSections.length} 个有正文的章节（已排除参考文献/附录等后置部分）；节奏 = 相邻判断句的句距（句数差），判断比例/罗列比例按句计。规则启发式，不是论证质量评分。`,
    limitations: '章节角色由标题关键词启发式分类；正文按句切分，表格、公式与参考文献可能混入句子计数，仅供参考，需人回看原文。',
  };
}
