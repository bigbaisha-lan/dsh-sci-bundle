/**
 * Research Desk · 零依赖 SVG 图表引擎
 * ============================================================================
 *
 * ## 为什么不用 matplotlib
 *
 * 现有 figure.py 依赖 C:\Python314 里的 matplotlib/scipy。
 * 但插件要分享给朋友安装——**不能假设朋友机器有这些**。
 *
 * 这一层用纯字符串拼 SVG，零依赖：
 *   - PRISMA 流程图（识别→筛查→合格→纳入）
 *   - Forest plot（meta 分析的效应量与置信区间）
 *
 * SVG 是文本，浏览器直接看，也能转 PNG（用外部工具，但不强求）。
 * 数字来自真实日志（prisma_counts.json / evidence_table.csv），不手填。
 *
 * @module @research-desk/adapters/svg-figures
 */

/** XML 转义，防止标题里的 < & 破坏 SVG。 */
function esc(value) {
  return String(value ?? '')
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}

/**
 * PRISMA 流程图。
 *
 * @param {object} data 来自 prisma_counts.json 的计数
 * @returns {string} SVG 字符串
 */
export function prismaFlowSvg(data) {
  const id = data?.identification ?? {};
  const screening = data?.screening ?? {};
  const ta = screening['title-abstract'] ?? {};
  const ft = screening['full-text'] ?? {};

  const identified = Number(id.databaseHits ?? 0);
  const taExcluded = Number(ta.exclude ?? 0);
  const taIncluded = Number(ta.include ?? 0);
  const ftExcluded = Number(ft.exclude ?? 0);
  const included = Number(data?.included ?? ft.include ?? 0);

  const W = 620;
  const boxW = 240;
  const boxH = 62;
  const x = (W - boxW) / 2;
  const boxes = [
    { y: 30, label: '识别：数据库检索命中', n: identified, sub: `${id.queries ?? 0} 次检索` },
    { y: 130, label: '筛查：标题与摘要', n: taIncluded + taExcluded, sub: `排除 ${taExcluded} 篇` },
    { y: 230, label: '合格性：全文评估', n: taIncluded, sub: `排除 ${ftExcluded} 篇` },
    { y: 330, label: '纳入：最终纳入研究', n: included, sub: '' },
  ];

  const rects = boxes.map((b, i) => {
    const fill = i === boxes.length - 1 ? '#e6f4ea' : '#f8f9fa';
    const stroke = i === boxes.length - 1 ? '#137333' : '#5f6368';
    return [
      `<rect x="${x}" y="${b.y}" width="${boxW}" height="${boxH}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`,
      `<text x="${x + boxW / 2}" y="${b.y + 25}" text-anchor="middle" font-size="14" fill="#202124">${esc(b.label)}</text>`,
      `<text x="${x + boxW / 2}" y="${b.y + 48}" text-anchor="middle" font-size="18" font-weight="bold" fill="${stroke}">n = ${b.n}</text>`,
      b.sub !== '' ? `<text x="${x + boxW + 12}" y="${b.y + 38}" font-size="12" fill="#5f6368">${esc(b.sub)}</text>` : '',
    ].join('\n');
  });

  const arrows = boxes.slice(0, -1).map((b, i) => {
    const y1 = b.y + boxH;
    const y2 = boxes[i + 1].y;
    return `<line x1="${x + boxW / 2}" y1="${y1}" x2="${x + boxW / 2}" y2="${y2}" stroke="#5f6368" stroke-width="1.5" marker-end="url(#arrow)"/>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="420" viewBox="0 0 ${W} 420">
<defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="5" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#5f6368"/></marker></defs>
<rect width="${W}" height="420" fill="white"/>
<text x="${W / 2}" y="20" text-anchor="middle" font-size="16" font-weight="bold" fill="#202124">PRISMA 研究筛选流程</text>
${arrows.join('\n')}
${rects.join('\n')}
<text x="12" y="405" font-size="10" fill="#80868b">计数来自 screening_log.csv 与 search_log.json，非手工填写</text>
</svg>`;
}

/**
 * Forest plot（随机效应/固定效应的效应量与 95% CI）。
 *
 * @param {Array<{name, effect, low, high}>} studies
 * @param {object} [options]
 * @returns {string} SVG
 */
export function forestPlotSvg(studies, { title = 'Forest plot', logScale = false } = {}) {
  const list = Array.isArray(studies) ? studies : [];
  if (list.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="80"><text x="20" y="40" font-size="14" fill="#999">没有可用的效应量数据，不出图。</text></svg>`;
  }

  const left = 200;
  const right = 560;
  const top = 50;
  const rowH = 34;
  const height = top + list.length * rowH + 70;
  const W = 600;

  const effects = list.flatMap((s) => [Number(s.effect), Number(s.low), Number(s.high)])
    .filter((n) => Number.isFinite(n));
  let min = Math.min(...effects, 0);
  let max = Math.max(...effects, 1);
  const pad = (max - min) * 0.1 || 1;
  min -= pad;
  max += pad;

  const sx = (v) => left + ((v - min) / (max - min)) * (right - left);
  const gridLines = [0, 0.5, 1, 2].filter((v) => v >= min && v <= max);

  const rows = list.map((s, i) => {
    const y = top + i * rowH + rowH / 2;
    const effect = Number(s.effect);
    const low = Number(s.low);
    const high = Number(s.high);
    if (![effect, low, high].every(Number.isFinite)) return '';
    const cx = sx(effect);
    const x1 = sx(low);
    const x2 = sx(high);
    return [
      `<text x="${left - 12}" y="${y + 4}" text-anchor="end" font-size="12" fill="#202124">${esc(s.name).slice(0, 26)}</text>`,
      `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#1a73e8" stroke-width="2"/>`,
      `<line x1="${x1}" y1="${y - 5}" x2="${x1}" y2="${y + 5}" stroke="#1a73e8" stroke-width="1.5"/>`,
      `<line x1="${x2}" y1="${y - 5}" x2="${x2}" y2="${y + 5}" stroke="#1a73e8" stroke-width="1.5"/>`,
      `<rect x="${cx - 4}" y="${y - 4}" width="8" height="8" fill="#1a73e8" transform="rotate(45 ${cx} ${y})"/>`,
      `<text x="${right + 8}" y="${y + 4}" font-size="11" fill="#5f6368">${effect.toFixed(2)} [${low.toFixed(2)}, ${high.toFixed(2)}]</text>`,
    ].join('\n');
  });

  const grids = gridLines.map((v) => {
    const gx = sx(v);
    return `<line x1="${gx}" y1="${top}" x2="${gx}" y2="${top + list.length * rowH}" stroke="#e8eaed" stroke-dasharray="3,3"/>`
      + `<text x="${gx}" y="${top - 8}" text-anchor="middle" font-size="10" fill="#80868b">${v}</text>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}">
<rect width="${W}" height="${height}" fill="white"/>
<text x="${W / 2}" y="24" text-anchor="middle" font-size="15" font-weight="bold" fill="#202124">${esc(title)}</text>
${grids.join('\n')}
<line x1="${sx(1)}" y1="${top}" x2="${sx(1)}" y2="${top + list.length * rowH}" stroke="#999" stroke-width="1"/>
${rows.join('\n')}
<text x="${left}" y="${height - 20}" font-size="10" fill="#80868b">方块=效应量 · 横线=95% CI · 竖线=无效线(OR=1)</text>
<text x="${left}" y="${height - 6}" font-size="10" fill="#80868b">${logScale ? '对数刻度' : '线性刻度'} · 数据来自 evidence_table.csv，非手工填写</text>
</svg>`;
}

/** 保存 SVG 到文件（纯 Node fs）。 */
export async function saveSvg(svg, filePath) {
  const { promises: fs } = await import('node:fs');
  const path = await import('node:path');
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, svg, 'utf8');
  return { file: filePath, bytes: Buffer.byteLength(svg, 'utf8') };
}
