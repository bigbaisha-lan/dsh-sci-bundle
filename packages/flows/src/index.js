/**
 * Research Desk · 流程编排层
 * ============================================================================
 * 这一层只做一件事：**把确定性步骤串成一条可重放的流水线**，
 * 并把"需要判断的地方"标出来交给模型。
 *
 * ## 为什么要有编排层
 *
 * 有了适配器之后，仍然存在一个失败的形态：
 * 模型拿到工具，想起什么调什么，最后产出一份残缺的稿子。
 *
 * 编排层的价值不是"帮模型省事"，而是：
 *   1. **定义前置条件**：没有 5 篇已读文献就不要开始写
 *   2. **记录每一步的产物**：哪一步产出了什么，可以回看
 *   3. **在正确的位置停下来让人决策**：缺口成立性、主张签字
 *
 * 这三条都必须是代码，不能是提示词——因为它们要**拒绝**做一些事。
 *
 * @module @research-desk/flows
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';

import { learnRhetoric, backtest, parseStructure } from '../../adapters/src/rhetoric.js';
import { extractPdfStructure, toRhetoricSample, findPython } from '../../adapters/src/pdf.js';
import { libraryProfile, rankPassages } from '../../adapters/src/library.js';
import { diagnoseDocument } from '../../core/src/lint.js';

/* ==========================================================================
 * 流程一：从范文学到结构规格
 * ========================================================================== */

/**
 * 输入 5–10 篇范文（PDF 路径或纯文本），产出可执行的写作规格。
 *
 * ## 为什么要求至少 5 篇
 *
 * 1–2 篇学出来的是"这一篇的写法"，不是"这类论文的写法"。
 * 实测：用 1 篇学出来的规格，回测另一篇时结构差异极大。
 * 5 篇是让共性浮现的最低下限。
 *
 * @param {object[]} samples [{ path?: string, text?: string, title?: string }]
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function dissectSamples(samples, options = {}) {
  const list = Array.isArray(samples) ? samples : [];
  if (list.length === 0) {
    return { ok: false, error: '没有提供范文' };
  }

  const python = await findPython();
  const collected = [];
  const problems = [];

  for (const [index, sample] of list.entries()) {
    // 优先用 PDF 路径：字体信息能让结构提取准确得多
    if (typeof sample?.path === 'string' && sample.path !== '') {
      if (python === null) {
        problems.push({ index, path: sample.path, reason: '没有可用的 Python，无法解析 PDF' });
        continue;
      }
      const extracted = await extractPdfStructure(sample.path, options);
      if (extracted.ok !== true || extracted.parsed !== true) {
        problems.push({
          index,
          path: sample.path,
          reason: extracted.error ?? extracted.reason ?? '结构未识别',
        });
        continue;
      }
      const converted = toRhetoricSample(extracted, { title: sample.title });
      if (converted !== null) {
        collected.push({
          id: converted.id,
          title: sample.title ?? converted.title,
          text: converted.text,
          structure: converted.structure,
          source: 'pdf',
        });
      }
      continue;
    }

    if (typeof sample?.text === 'string' && sample.text.trim() !== '') {
      collected.push({
        id: sample.id ?? `text-${index + 1}`,
        title: sample.title ?? `sample-${index + 1}`,
        text: sample.text,
        structure: null,
        source: 'text',
      });
      continue;
    }

    problems.push({ index, reason: '既没有 path 也没有 text' });
  }

  if (collected.length === 0) {
    return {
      ok: false,
      error: '没有一篇范文被成功解析',
      problems,
    };
  }

  const spec = learnRhetoric(collected, { language: options.language });

  // 诊断：样本够不够、结构清不清楚
  const warnings = [];
  if (collected.length < 5) {
    warnings.push(
      `只解析了 ${collected.length} 篇范文。1–2 篇学到的是"这一篇的写法"，`
      + `不是"这类论文的写法"；建议至少 5 篇。`,
    );
  }
  const unparsed = collected.filter((c) => c.source === 'text').length;
  if (unparsed > 0) {
    warnings.push(
      `${unparsed} 篇用的是纯文本（没有 PDF 字体信息），结构提取会明显不如 PDF 准。`,
    );
  }
  if (spec.baseline.parseFailures > 0) {
    warnings.push(`${spec.baseline.parseFailures} 篇范文的结构没有被正确识别。`);
  }

  return {
    ok: true,
    spec,
    used: collected.map((c) => ({ id: c.id, title: c.title, source: c.source, sections: c.structure?.length ?? null })),
    problems,
    warnings,
  };
}

/* ==========================================================================
 * 流程二：按规格起草（这是需要模型参与的步骤）
 * ========================================================================== */

/**
 * 准备"起草任务"。
 *
 * ## 关键设计：这一步不生成正文
 *
 * 它产出的是一份**任务说明**：分几节、每节什么功能、
 * 每节可以参考哪些证据段落、节奏目标是多少。
 *
 * 正文由模型按这份说明写。这样：
 *   - 结构是确定的（来自规格），不是模型自由发挥的
 *   - 证据是确定的（来自台账），不是模型编的
 *   - 模型只负责"把材料组织成句子"这一件它擅长的事
 *
 * @param {object} request
 * @param {object} request.spec learnRhetoric 的产物
 * @param {object} request.profile libraryProfile 的产物
 * @param {object[]} request.passages 可用的证据段落
 * @returns {object}
 */
export function prepareDraftingTask({ spec, profile, passages, topic }) {
  if (spec === undefined || spec === null) {
    return { ok: false, error: '缺少写作规格，先运行 dissectSamples' };
  }

  const readiness = profile?.readiness;
  if (readiness?.ready === false) {
    return {
      ok: false,
      error: `证据不足，不能开始起草：${readiness.reason}`,
      hint: '先补充已读文献，或降低对初稿完整度的预期',
    };
  }

  const outline = (spec.recommendedOutline ?? []).map((entry, index) => {
    const guide = spec.functionGuide?.[entry.function] ?? {};
    return {
      order: index + 1,
      function: entry.function,
      label: guide.label ?? entry.function,
      guidance: guide.label ?? '',
      targetRhythm: guide.typicalRhythm ?? spec.rhythmTargets,
      /** 这一节可以参考的证据：按功能匹配角色 */
      suggestedSources: suggestSourcesFor(entry.function, profile),
    };
  });

  // 注意字段名：gatherMaterial 产出的段落用的是 `content`，
  // 不是 `text`。早期这里写 `p.text.length`，只要库里真有一篇
  // 读过的文献就会 TypeError——而空库时它是 `[]`，不会进 map，
  // 所以"库是空的"这个最常见的情形反而掩盖了这个 bug。
  //
  // 这就是为什么集成测试必须**在有数据的状态下**跑一遍：
  // 空输入能过，不代表有输入能过。
  const material = (Array.isArray(passages) ? passages : []).map((p) => {
    const body = String(p.content ?? p.text ?? '');
    return {
      id: p.id,
      text: body.length > 400 ? `${body.slice(0, 400)}…` : body,
      locator: p.locator ?? null,
      role: p.role ?? null,
      sourceTitle: p.title ?? '',
    };
  });

  return {
    ok: true,
    task: {
      topic: topic ?? null,
      outline,
      rhythmTargets: spec.rhythmTargets,
      gapPattern: spec.gapPattern,
      material,
      /** 硬约束：这些是写完必须过的检查 */
      constraints: [
        '每一节必须收束到一个判断，不能只陈述"谁做了什么"',
        '每个关于文献的陈述都要挂到具体的 passage id',
        '缺口段必须三段式：共识 → 具体做不到什么 → 本研究做什么',
        '禁用软表述：尚需深入 / 有待研究 / 研究较少 / 留有空白',
        `节奏目标：每 ${spec.rhythmTargets?.judgementEveryNSentences ?? '?'} 句一个判断`,
      ],
    },
  };
}

/**
 * 按功能给建议的证据来源。
 *
 * 逻辑很直接但很重要：写"分歧"那一节时，
 * 应该拿 `dispute` 角色的来源，而不是随便拿。
 * 这正是"分类先于写作"落到操作层的样子。
 */
function suggestSourcesFor(fn, profile) {
  if (profile === undefined || profile === null) return [];
  const byRole = profile.byRole ?? {};
  switch (fn) {
    case 'disagreement':
      return byRole.dispute > 0 ? ['角色为 dispute 的来源'] : ['库里没有 dispute 来源——这一节会写不出现张力'];
    case 'scoping':
      return byRole.foundation > 0 ? ['角色为 foundation 的来源'] : ['建议标几个 foundation'];
    case 'limitation':
      return byRole.limitation > 0 ? ['角色为 limitation 的来源'] : ['建议标几个 limitation'];
    case 'positioning':
      return ['support 与 dispute 都要，只写 support 会显得偏颇'];
    default:
      return [];
  }
}

/* ==========================================================================
 * 流程三：体检与回测
 * ========================================================================== */

/**
 * 对一份初稿做双重检查。
 *
 * 两个检查回答的是不同问题，缺一不可：
 *
 *   **结构回测**（backtest）：这份稿子像不像学过的范文？
 *     判据是节奏指标是否落在同一区间。
 *
 *   **论证体检**（diagnoseDocument）：这份稿子有没有退回罗列？
 *     判据是段落级的论证特征。
 *
 * 只做其中一个会漏：一份稿子可能节奏像范文，
 * 但某一节仍然在罗列；也可能没有罗列，但整体节奏完全不像学术写作。
 *
 * @param {object} request
 * @returns {object}
 */
export function reviewDraft({ draft, spec, gapHeading }) {
  const text = String(draft ?? '');
  if (text.trim() === '') {
    return { ok: false, error: '稿子是空的' };
  }

  const structural = spec === undefined || spec === null ? null : backtest(spec, text);
  const diagnostic = diagnoseDocument(text, { gapHeading });

  // 合并成一个"该先改哪里"的结论
  const blockers = [];
  if (structural !== null) {
    for (const finding of structural.findings) {
      if (finding.severity === 'error') {
        blockers.push({ source: 'structure', rule: finding.rule, message: finding.message });
      }
    }
  }
  for (const section of diagnostic.sections) {
    for (const paragraph of section.paragraphs) {
      if (paragraph.verdict === 'regressed') {
        blockers.push({
          source: 'argument',
          rule: 'enumeration-regress',
          message: `「${section.heading}」第 ${paragraph.index + 1} 段退回了罗列`,
        });
      }
      if (paragraph.gap?.verdict === 'blocked') {
        blockers.push({
          source: 'argument',
          rule: 'soft-gap',
          message: `「${section.heading}」第 ${paragraph.index + 1} 段的缺口用了软表述`,
        });
      }
    }
  }

  return {
    ok: true,
    structural,
    diagnostic,
    blockers,
    verdict: blockers.length === 0 ? 'pass' : 'needs-work',
    /** 先看哪里——不要让人从头读一遍 */
    firstAttention: diagnostic.firstAttention,
  };
}

/* ==========================================================================
 * 工作区
 * ========================================================================== */

/**
 * 一次写作会话的工作目录布局。
 *
 * 刻意与 `kb/`（台账，用户资产）分开：
 *   kb/        长期资产，跨会话累积
 *   .desk/     本次流程的中间产物，可以删
 *
 * 混在一起会让用户不敢清理临时文件，因为它和真资料在同一个地方。
 */
export function workspaceLayout(root) {
  const base = path.resolve(root);
  return {
    root: base,
    kb: path.join(base, 'kb'),
    desk: path.join(base, '.desk'),
    samples: path.join(base, '.desk', 'samples'),
    specs: path.join(base, '.desk', 'specs'),
    drafts: path.join(base, '.desk', 'drafts'),
    figures: path.join(base, '.desk', 'figures'),
    reviews: path.join(base, '.desk', 'reviews'),
  };
}

/** 确保工作区目录存在。 */
export async function ensureWorkspace(root) {
  const layout = workspaceLayout(root);
  for (const dir of [layout.kb, layout.desk, layout.samples, layout.specs, layout.drafts, layout.figures, layout.reviews]) {
    await fs.mkdir(dir, { recursive: true });
  }
  return layout;
}

/** 存一份规格到磁盘，供后续起草与回测使用。 */
export async function saveSpec(root, spec) {
  const layout = await ensureWorkspace(root);
  const file = path.join(layout.specs, `${spec.id}.json`);
  await fs.writeFile(file, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
  return { file, id: spec.id };
}

/** 读回一份规格。 */
export async function loadSpec(root, id) {
  const layout = workspaceLayout(root);
  const file = path.join(layout.specs, `${id}.json`);
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** 列出已有的规格。 */
export async function listSpecs(root) {
  const layout = workspaceLayout(root);
  try {
    const names = (await fs.readdir(layout.specs)).filter((n) => n.endsWith('.json'));
    return names.map((n) => n.replace(/\.json$/u, ''));
  } catch {
    return [];
  }
}

/** 存一份稿子。 */
export async function saveDraft(root, name, markdown) {
  const layout = await ensureWorkspace(root);
  const safe = String(name).replace(/[\\/:*?"<>|]/gu, '-').slice(0, 80) || 'draft';
  const file = path.join(layout.drafts, `${safe}.md`);
  await fs.writeFile(file, markdown, 'utf8');
  return { file };
}

/* ==========================================================================
 * 辅助：从台账里挑素材
 * ========================================================================== */

/**
 * 为起草准备材料：按功能取最相关的证据段落。
 *
 * 这是一个"用确定的方式挑材料"的例子：
 * 不把所有段落都丢给模型（上下文放不下，注意力也会散），
 * 而是按每一节的功能，取最相关的一小批。
 */
export async function gatherMaterial(ledger, spec, options = {}) {
  const [passages, sources, claims] = await Promise.all([
    ledger.listPassages(),
    ledger.listSources(),
    ledger.listClaims(),
  ]);

  const sourceById = new Map(sources.map((s) => [s.id, s]));

  // 优先取被 claim 引用过的段落——它们已经承载了判断
  const cited = new Set();
  for (const claim of claims) {
    for (const edge of claim.evidence ?? []) cited.add(edge.passageId);
  }

  const enriched = passages.map((p) => {
    const source = sourceById.get(p.sourceId);
    return {
      id: p.id,
      sourceId: p.sourceId,
      content: p.content,
      locator: p.locator,
      role: source?.role ?? null,
      kind: source?.kind ?? null,
      title: source?.title ?? '',
      cited: cited.has(p.id),
    };
  });

  // 按节的功能配材料
  const perSection = {};
  for (const entry of spec?.recommendedOutline ?? []) {
    const wanted = roleForFunction(entry.function);
    let pool = enriched;
    if (wanted.length > 0) {
      const filtered = enriched.filter((p) => wanted.includes(p.role));
      // 角色匹配的优先，但不要因为筛选后为空就让这一节没材料
      pool = filtered.length >= 2 ? filtered : enriched;
    }
    // 已承载判断的段落优先
    pool = [...pool].sort((a, b) => Number(b.cited) - Number(a.cited));
    perSection[entry.function] = pool.slice(0, options.perSection ?? 6);
  }

  return { perSection, totals: { passages: passages.length, sources: sources.length, claims: claims.length } };
}

function roleForFunction(fn) {
  switch (fn) {
    case 'disagreement': return ['dispute'];
    case 'scoping': return ['foundation'];
    case 'limitation': return ['limitation'];
    case 'positioning': return ['foundation', 'support', 'dispute'];
    default: return [];
  }
}

/**
 * 在全文里按关键词找段落。
 *
 * 写某一节时，用它的主题去找材料，比"把所有材料堆进去"精确得多。
 */
export function searchMaterial(passages, query, limit = 8) {
  return rankPassages(passages, query, { limit });
}
