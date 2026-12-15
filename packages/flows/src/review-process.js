/**
 * Research Desk · 研究流程记录层
 * ============================================================================
 *
 * ## 为什么需要这一层
 *
 * ClawsGO 演示的系统综述流程里，最有价值的不是"检索了多少篇"，
 * 而是中间那些**判断记录**：
 *
 *   protocol.md           研究协议（范围、来源、纳入/排除标准）
 *   screening_log.csv     每条 include/exclude + 理由
 *   evidence_table.csv    每篇按列抽取的结构化证据
 *   prisma_counts.json    各阶段计数
 *
 * 我之前的插件只有 identification（命中数）和去重，
 * 缺的正是这层。**没有它们，就无法回答"为什么这篇被排除"。**
 *
 * ## 设计原则
 *
 * 1. 放在 `.desk/reviews/<slug>/`——流程中间产物，可删，不和 kb/ 长期资产混
 * 2. 文件人类可读（md/csv/json），用户可以打开检查、手工修改
 * 3. 每条决策必须带理由和来源，拒绝"silent drop"
 * 4. slug 从研究问题生成，但由调用方确认，避免重名覆盖
 *
 * @module @research-desk/flows/review-process
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';

/** 研究流程目录布局。 */
export function reviewLayout(root, slug) {
  const base = path.resolve(root);
  const safeSlug = safeName(slug) || `review-${Date.now()}`;
  const dir = path.join(base, '.desk', 'reviews', safeSlug);
  return {
    root: base,
    slug: safeSlug,
    dir,
    protocol: path.join(dir, 'protocol.md'),
    searchLog: path.join(dir, 'search_log.json'),
    screeningLog: path.join(dir, 'screening_log.csv'),
    evidenceTable: path.join(dir, 'evidence_table.csv'),
    prismaCounts: path.join(dir, 'prisma_counts.json'),
    browserLog: path.join(dir, 'browser_log.json'),
  };
}

function safeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60);
}

/** CSV 转义：字段里有逗号/引号/换行时加引号。 */
function csvField(value) {
  const text = String(value ?? '');
  if (/[",\n\r]/u.test(text)) {
    return `"${text.replace(/"/gu, '""')}"`;
  }
  return text;
}

/** 读 CSV 表头与行（简单实现，支持引号包裹的字段）。 */
function parseCsv(text) {
  const lines = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === '\n' && !inQuotes) {
      lines.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current !== '') lines.push(current);
  if (lines.length === 0) return { header: [], rows: [] };
  const header = lines[0].split(',').map((s) => s.trim());
  const rows = lines.slice(1).filter((l) => l.trim() !== '').map((line) => {
    const cells = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = !quoted;
        }
      } else if (ch === ',' && !quoted) {
        cells.push(cell.trim());
        cell = '';
      } else {
        cell += ch;
      }
    }
    cells.push(cell.trim());
    const row = {};
    header.forEach((h, i2) => { row[h] = cells[i2] ?? ''; });
    return row;
  });
  return { header, rows };
}

/**
 * 初始化一个研究任务。
 *
 * @param {object} request
 * @param {string} request.root 工作区根目录（cwd）
 * @param {string} request.question 研究问题
 * @param {string[]} [request.sources] 计划检索的源
 * @param {string[]} [request.include] 纳入标准
 * @param {string[]} [request.exclude] 排除标准
 * @param {string} [request.slug] 指定目录名
 */
export async function initReview(request) {
  const layout = reviewLayout(request.root, request.slug ?? request.question);
  await fs.mkdir(layout.dir, { recursive: true });

  // 已存在且与本问题不同 → 拒绝覆盖
  try {
    const existing = await fs.readFile(layout.protocol, 'utf8');
    if (existing.trim() !== '' && !existing.includes(String(request.question ?? ''))) {
      return { ok: false, error: `目录已存在另一个研究：${layout.slug}`, layout };
    }
  } catch {
    // 不存在，正常
  }

  const now = new Date().toISOString();
  const sources = Array.isArray(request.sources) ? request.sources : [];
  const include = Array.isArray(request.include) ? request.include : [];
  const exclude = Array.isArray(request.exclude) ? request.exclude : [];

  const protocol = [
    `# 研究协议：${request.question ?? '(未命名)'}`,
    '',
    `创建时间：${now}`,
    '',
    '## 研究问题',
    '',
    String(request.question ?? ''),
    '',
    '## 检索来源',
    '',
    ...(sources.length > 0 ? sources.map((s) => `- ${s}`) : ['- （未指定）']),
    '',
    '## 纳入标准',
    '',
    ...(include.length > 0 ? include.map((s) => `- ${s}`) : ['- （未指定，需在筛选前补充）']),
    '',
    '## 排除标准',
    '',
    ...(exclude.length > 0 ? exclude.map((s) => `- ${s}`) : ['- （未指定，需在筛选前补充）']),
    '',
    '---',
    '',
    '这份协议是筛选的判据。修改它之后，已完成的筛查应当重新审视。',
  ].join('\n');

  await fs.writeFile(layout.protocol, protocol, 'utf8');

  await fs.writeFile(layout.searchLog, `${JSON.stringify({
    question: request.question,
    created: now,
    queries: [],
  }, null, 2)}\n`, 'utf8');

  await fs.writeFile(layout.screeningLog, 'doc_id,stage,decision,reason,source,at\n', 'utf8');
  await fs.writeFile(layout.evidenceTable, 'doc_id,field,value,locator,confidence\n', 'utf8');
  await fs.writeFile(layout.prismaCounts, `${JSON.stringify({
    identification: {},
    screening: {},
    eligibility: {},
    included: 0,
    updated: now,
  }, null, 2)}\n`, 'utf8');

  await fs.writeFile(layout.browserLog, `${JSON.stringify({
    note: 'CDP 浏览器访问审计日志：只记元信息，不记正文',
    entries: [],
  }, null, 2)}\n`, 'utf8');

  return { ok: true, layout, created: now };
}

/**
 * 记录一次检索。
 */
export async function appendSearch(request) {
  const layout = reviewLayout(request.root, request.slug);
  const log = JSON.parse(await fs.readFile(layout.searchLog, 'utf8'));
  log.queries.push({
    at: new Date().toISOString(),
    source: request.source ?? '(unknown)',
    query: request.query ?? '',
    filters: request.filters ?? null,
    hits: Number(request.hits ?? 0),
    returned: Number(request.returned ?? 0),
    note: request.note ?? '',
  });
  await fs.writeFile(layout.searchLog, `${JSON.stringify(log, null, 2)}\n`, 'utf8');
  return { ok: true, count: log.queries.length };
}

/**
 * 记录一条筛查决策。
 *
 * 关键：`reason` 不能空。没有理由的 exclude 等同于 silent drop。
 */
export async function recordScreen(request) {
  const layout = reviewLayout(request.root, request.slug);
  const decision = String(request.decision ?? '').toLowerCase();
  if (!['include', 'exclude'].includes(decision)) {
    return { ok: false, error: 'decision 必须是 include 或 exclude' };
  }
  const reason = String(request.reason ?? '').trim();
  if (reason === '') {
    return { ok: false, error: '必须写明理由——没有理由的排除等于静默丢弃' };
  }
  const row = [
    request.docId ?? '',
    request.stage ?? 'title-abstract',
    decision,
    csvField(reason),
    request.source ?? '',
    new Date().toISOString(),
  ].join(',');
  await fs.appendFile(layout.screeningLog, `${row}\n`, 'utf8');
  return { ok: true };
}

/**
 * 记录一条证据抽取。
 */
export async function recordEvidence(request) {
  const layout = reviewLayout(request.root, request.slug);
  const row = [
    request.docId ?? '',
    request.field ?? '',
    csvField(request.value ?? ''),
    csvField(request.locator ?? ''),
    request.confidence ?? 'medium',
  ].join(',');
  await fs.appendFile(layout.evidenceTable, `${row}\n`, 'utf8');
  return { ok: true };
}

/**
 * 从日志重算 PRISMA 计数。
 *
 * 数字必须来自真实日志，不能手填。
 */
export async function recomputePrisma(request) {
  const layout = reviewLayout(request.root, request.slug);

  const search = JSON.parse(await fs.readFile(layout.searchLog, 'utf8'));
  const identificationHits = (search.queries ?? []).reduce(
    (sum, q) => sum + (Number(q.hits) || 0), 0,
  );

  const screeningText = await fs.readFile(layout.screeningLog, 'utf8');
  const { rows } = parseCsv(screeningText);
  const byStage = {};
  for (const row of rows) {
    const stage = row.stage ?? '(unknown)';
    const decision = row.decision ?? '(unknown)';
    byStage[stage] ??= { include: 0, exclude: 0 };
    byStage[stage][decision] = (byStage[stage][decision] ?? 0) + 1;
  }

  const evidenceText = await fs.readFile(layout.evidenceTable, 'utf8');
  const evidence = parseCsv(evidenceText).rows.length;

  const counts = {
    identification: {
      databaseHits: identificationHits,
      queries: (search.queries ?? []).length,
    },
    screening: byStage,
    included: byStage['full-text']?.include ?? 0,
    extractedFields: evidence,
    updated: new Date().toISOString(),
  };
  await fs.writeFile(layout.prismaCounts, `${JSON.stringify(counts, null, 2)}\n`, 'utf8');
  return { ok: true, counts, layout };
}

/** 追加一条 CDP 浏览器访问审计记录（只记元信息，不记正文）。 */
export async function appendBrowserLog(request) {
  const layout = reviewLayout(request.root, request.slug);
  let log;
  try {
    log = JSON.parse(await fs.readFile(layout.browserLog, 'utf8'));
  } catch {
    log = { note: 'CDP 浏览器访问审计日志：只记元信息，不记正文', entries: [] };
  }
  log.entries.push(request.entry ?? {});
  await fs.writeFile(layout.browserLog, `${JSON.stringify(log, null, 2)}\n`, 'utf8');
  return { ok: true, count: log.entries.length };
}

/** 读取某研究的全部流程文件摘要。 */
export async function reviewStatus(request) {
  const layout = reviewLayout(request.root, request.slug);
  const out = { ok: true, layout, files: {} };
  for (const [name, file] of Object.entries({
    protocol: layout.protocol,
    searchLog: layout.searchLog,
    screeningLog: layout.screeningLog,
    evidenceTable: layout.evidenceTable,
    prismaCounts: layout.prismaCounts,
    browserLog: layout.browserLog,
  })) {
    try {
      const stat = await fs.stat(file);
      out.files[name] = { exists: true, bytes: stat.size };
    } catch {
      out.files[name] = { exists: false, bytes: 0 };
    }
  }
  return out;
}
