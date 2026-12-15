/**
 * Research Desk · 论证结构 lint
 * ============================================================================
 * 这个文件是用户方法论里最核心的一条的机械实现：
 *
 *   「综述不是读过的文献的总结，是论证。"
 *
 * 模型天然会退回"逐篇概括"的模式，因为那是它最熟悉的形状。
 * 提示词能缓解，但缓解不了——提示词会被遗忘、被更长的上下文挤掉、
 * 被升级覆盖。**所以把这条写成代码。**
 *
 * 设计原则，与常见 linter 不同：
 *
 *   1. **只报告，不自动改。** 一句"这看起来像罗列"的判断需要人来裁决，
 *      自动改写会把论证变成另一种模板。
 *   2. **每条诊断必须给出依据。** 不是"这段话不好"，
 *      而是"连续 5 句以作者名开头，第 2/3/4/5 句没有比较动词"。
 *      人能据此判断"它说得对不对"，而不是只能相信或不信。
 *   3. **不评分。** 分数会诱导优化分数而非优化论证。
 *      输出的是一份可读的偏离清单，不是一个数字。
 *
 * @module @research-desk/core/lint
 */

/* ==========================================================================
 * 规则：退回罗列（the enumeration regress）
 * ========================================================================== */

/**
 * 段落推进顺序（来自方法论的显式规定）：
 *
 *   研究主题 → 代表性发现 → 不同观点 → 现有不足 → 与本文的关系
 *
 * 一段合格的综述段落结束时**必须收束到一个判断**。
 * 如果一段只是在陈述"谁做了什么"，它就只是把文献摆出来，
 * 而没有织成布。
 *
 * 所以这里的检测不是"句子写得好不好"，而是：
 * **这一段有没有产生一个属于作者自己的判断？**
 */

/** 表示"作者自己的判断"的语言标记。命中任一即认为该段有收束。 */
const JUDGEMENT_MARKERS = [
  // 转折 + 评价
  /然而|但是|但|不过|可是/u,
  // 归纳收束
  /因此|所以|因而|由此|综上|可见|这说明|这意味着|由此看来/u,
  // 对比评判
  /相比|相较|相比之下|与.{0,12}不同|不同于/u,
  // 指出局限
  /局限|不足|未能|无法|难以|仍有待|尚未解决|没有回答/u,
  // 明确表态
  /本文|本研究|我们(认为|主张|提出|采用)|笔者/u,
  // 让步后再判断
  /尽管|虽然|固然/u,
];

/** 罗列信号：这些是"把文献摆出来"的典型句式。 */
const ENUMERATION_MARKERS = [
  // 「张三等人（2019）研究了…」/「Zhang et al. (2019) proposed…」
  // 关键点：作者锚必须是**句首**，且后面紧跟年份或"等人/et al"这类文献锚。
  // 早期版本把 `(等人)` 写成捕获组，但中文里作者与年份之间常有全角括号，
  // 于是「张三等人（2019）」这种最常见的形态反而匹配不上。
  /^(?:[^，。；：\s]{1,24})(?:等人|等|等学者|et\s+al\.?)[\s（(]*\d{4}/u,
  /^[^，。；：\s]{1,24}(?:等人|等学者|et\s+al\.?)[^。]{0,20}(研究|提出|发现|认为|指出|表明|报告|证明|探讨)/u,
  // 「王五和赵六（2021）发现…」——多人合著**不一定**写"等人"。
  // 这一条曾漏判：只有"姓+姓名/连接词+（年份）+ 研究动词"才算，
  // 所以把"作者名 + 年份括号 + 文献动词"这个更本质的形状单独列出来。
  /^[^，。；：\s]{2,24}[（(]\s*\d{4}[）)][^。]{0,20}(研究|提出|发现|认为|指出|表明|报告|证明|探讨|构建|开发|设计)/u,
  /^[^，。；：]{1,24}(?:在|于)\s*\d{4}\s*年[^。]{0,20}(研究|提出|发现|认为|指出|表明|报告)/u,
  // 「有学者认为…」「许多研究指出…」
  /^(有学者|一些学者|许多研究|部分研究|已有研究|不少研究|多数研究)(认为|指出|提出|发现|表明|报告)/u,
  // 「首先…其次…另外…」这种串行结构本身不是罪，但与文献陈述同句时是罗列信号
  /^(首先|其次|再次|另外|此外|同时)[，,]?\s*[^。]{0,24}(研究|提出|发现|表明|报告)/u,
];

/**
 * 分析一段文本。
 *
 * @param {string} text 一个自然段（不含标题）
 * @returns {object} 诊断结果
 */
export function analyseParagraph(text) {
  const sentences = splitSentences(text);
  const findings = [];

  if (sentences.length === 0) {
    return { sentences: 0, findings, verdict: 'empty' };
  }

  // --- 规则 1：段落是否有收束判断 ---
  const hasJudgement = JUDGEMENT_MARKERS.some((re) => re.test(text));
  if (!hasJudgement && sentences.length >= 2) {
    findings.push({
      rule: 'no-judgement',
      severity: 'warn',
      message: '这一段没有收束到一个判断，读者（以及模型自己）失去了进入下一段的理由',
      evidence: `共 ${sentences.length} 句，未出现转折/归纳/对比/局限类的判断标记`,
    });
  }

  // --- 规则 2：连续罗列 ---
  const enumHits = [];
  for (let i = 0; i < sentences.length; i += 1) {
    if (ENUMERATION_MARKERS.some((re) => re.test(sentences[i]))) enumHits.push(i);
  }
  const run = longestConsecutiveRun(enumHits);
  if (run.length >= 3) {
    findings.push({
      rule: 'enumeration-regress',
      severity: 'error',
      message: `连续 ${run.length} 句是"某人研究了什么"的句式，这一段退回了罗列模式`,
      evidence: `第 ${run.map((i) => i + 1).join('、')} 句均匹配文献陈述句式`,
      sentenceIndexes: run,
    });
  }

  // --- 规则 3：引文密度远高于论点密度 ---
  //     这是一条量化旁证：如果一段里引文标记比判断句还多，它很可能在罗列。
  const citationCount = (text.match(/\[\d+\]|\[\^?\d+\]|\([\w\s.&]+,\s*\d{4}\)/gu) ?? []).length;
  const judgementCount = countMatches(text, JUDGEMENT_MARKERS);
  if (citationCount >= 3 && judgementCount === 0) {
    findings.push({
      rule: 'citation-dense-no-argument',
      severity: 'warn',
      message: `这一段有 ${citationCount} 处引用但没有一处判断——引文在代替论证`,
      evidence: '引文密度高而判断标记为零，是"以引代论"的典型形态',
    });
  }

  return {
    sentences: sentences.length,
    findings,
    verdict: findings.some((f) => f.severity === 'error') ? 'regressed' : findings.length > 0 ? 'weak' : 'ok',
  };
}

/* ==========================================================================
 * 规则：缺口表述的软硬
 * ========================================================================== */

/**
 * 软表述：这些词让一个缺口变成一句客气话。
 *
 * 方法论里明确点名要拦截的类型。它们的共同点是：
 * **说了一件事急需研究，但没说清楚"现有路径在什么条件下做不到什么"**。
 */
const SOFT_GAP_PATTERNS = [
  // 「尚需（进一步）深入/研究/探讨」及其变体。
  // 这里刻意用「深入」和「研究」的交替而不是固定顺序：
  // 真实写法有"尚需深入研究""仍需进一步深入研究""有待深入探讨"等多种组合，
  // 早期版本把顺序写死，于是"仍需进一步深入研究"整句漏过——
  // 恰恰是最典型的那一种软话。
  { re: /尚需[a-zA-Z\u4e00-\u9fa5]{0,4}(深入|研究|探讨|探索|完善)/u, label: '尚需深入' },
  { re: /有待[a-zA-Z\u4e00-\u9fa5]{0,4}(研究|探讨|深入|探索|完善|加强)/u, label: '有待研究' },
  { re: /仍需[a-zA-Z\u4e00-\u9fa5]{0,6}(研究|探索|深入|探讨|完善)/u, label: '仍需研究' },
  { re: /(需要|应)[a-zA-Z\u4e00-\u9fa5]{0,4}(进一步|深入)[a-zA-Z\u4e00-\u9fa5]{0,4}(研究|探讨|探索)/u, label: '需要进一步研究' },
  { re: /值得[a-zA-Z\u4e00-\u9fa5]{0,4}(研究|探讨|关注|深入)/u, label: '值得研究' },
  { re: /研究(较|尚|还|仍)(少|不足|欠缺)/u, label: '研究较少' },
  { re: /相关研究(不足|不多|较少|欠缺)/u, label: '相关研究不足' },
  { re: /(存在|留有)(一定的?)?(空白|空间|余地)/u, label: '留有空白' },
  { re: /(有待|需要|亟需|亟待)[a-zA-Z\u4e00-\u9fa5]{0,4}(完善|丰富|拓展|加强)/u, label: '有待完善' },
  { re: /(亟需|亟待|迫切需要)[a-zA-Z\u4e00-\u9fa5]{0,6}(研究|解决|突破)/u, label: '亟需研究' },
];

/**
 * 硬表述：缺口被精确到"某种路径在某种条件下无法回答某个问题"。
 * 这是方法论要求的形态。
 */
const HARD_GAP_PATTERNS = [
  /(无法|不能|难以)(回答|解释|处理|覆盖|支持|适用于)/u,
  /在.{1,30}(条件|情形|场景|尺度|范围)下.{0,20}(失效|不成立|不可用|无法)/u,
  /缺少(针对|面向|适用于|在)?.{1,30}的?.{0,12}(方法|数据|证据|框架|研究)/u,
  // 「现有研究没有考虑…」「未纳入…」：否定动词本身就是缺口声明，
  // 不必再要求它跟一个"做不到"的结果从句。这条曾漏判过，
  // 因为原文的写法是"没有考虑X"，而模式只认"无法回答Y"。
  /(现有|已有的?|目前的?|当前).{0,20}(研究|方法|框架|模型|工作).{0,10}(没有|未|尚未|不曾).{0,6}(考虑|纳入|覆盖|涉及|考察|区分)/u,
  /(现有|已有的?|目前的?|当前).{0,24}(没有|未|尚未|不曾).{0,8}(考虑|纳入|覆盖|涉及|考察|区分)/u,
  /(没有|未|尚未)(把|将).{0,24}(放在|纳入|统一|一起).{0,16}(考察|考虑|研究|处理)/u,
];

/**
 * 分析一段缺口表述。
 *
 * @param {string} text
 * @param {string} [declaredType] 若给了类型，会检查类型与措辞是否一致
 * @returns {object}
 */
export function analyseGap(text, declaredType) {
  const findings = [];
  const softHits = SOFT_GAP_PATTERNS.filter((p) => p.re.test(text));
  const hardHits = HARD_GAP_PATTERNS.filter((re) => re.test(text));

  for (const hit of softHits) {
    findings.push({
      rule: 'soft-gap',
      severity: 'error',
      message: `「${hit.label}」是一个软表述：它说了一件事要研究，但没说清现有路径在什么条件下做不到什么`,
      evidence: `命中软表述：${hit.label}`,
      suggestion: '改写成「现有 X 路径在 Y 条件下无法回答 Z」的形状',
    });
  }

  if (hardHits.length === 0 && softHits.length === 0) {
    findings.push({
      rule: 'unclear-gap',
      severity: 'warn',
      message: '没有识别出明确的缺口表述（既不是软话，也还没到"某路径在某条件下做不到"的精度）',
      evidence: '未匹配硬表述的任何模式',
    });
  }

  // 类型一致性：如果声明是方法缺口，但通篇没有方法层面的词，很可能是标错了
  if (typeof declaredType === 'string' && declaredType !== '') {
    const TYPE_HINTS = {
      theoretical: /理论|解释|机理|机制|概念|框架/u,
      methodological: /方法|路径|算法|流程|测量|标定|手段/u,
      empirical: /数据|证据|实证|样本|观测|实验/u,
      contextual: /条件|情境|场景|地域|行业|尺度|环境/u,
    };
    const hint = TYPE_HINTS[declaredType];
    if (hint !== undefined && !hint.test(text)) {
      findings.push({
        rule: 'gap-type-mismatch',
        severity: 'warn',
        message: `声明为 ${declaredType} 缺口，但文中没有出现该类型对应的词——类型可能标错了`,
        evidence: `期望出现与 ${declaredType} 相关的词，实际未出现`,
      });
    }
  }

  return {
    findings,
    hardness: hardHits.length > 0 ? 'hard' : softHits.length > 0 ? 'soft' : 'vague',
    verdict: findings.some((f) => f.severity === 'error') ? 'blocked' : findings.length > 0 ? 'weak' : 'ok',
  };
}

/* ==========================================================================
 * 整篇诊断
 * ========================================================================== */

/**
 * 诊断整篇稿子。
 *
 * 输入是 Markdown。按标题分节，逐节做段落级分析，
 * 并对"缺口段"单独用缺口规则。
 *
 * **不输出总分。** 输出的是：
 *   - 每一处的偏离 + 依据
 *   - 一个"下一处该看哪里"的指针
 *
 * @param {string} markdown
 * @param {object} [options]
 * @param {string} [options.gapHeading] 缺口小节标题的关键词
 * @returns {object}
 */
export function diagnoseDocument(markdown, options = {}) {
  const gapHeading = options.gapHeading ?? '缺口';
  const sections = splitSections(markdown);
  const results = [];

  for (const sec of sections) {
    const paragraphs = sec.body
      .split(/\n\s*\n/u)
      .map((p) => p.trim())
      .filter((p) => p !== '' && !p.startsWith('#') && !p.startsWith('|') && !p.startsWith('```'));

    const isGapSection = sec.heading.includes(gapHeading);
    const paraResults = paragraphs.map((p, index) => {
      const base = analyseParagraph(p);
      return {
        index,
        preview: p.slice(0, 60) + (p.length > 60 ? '…' : ''),
        ...base,
        // 缺口小节用另一套规则：那里不要求"收束到判断"，而要求"精确到做不到什么"
        ...(isGapSection ? { gap: analyseGap(p) } : {}),
      };
    });

    const errors = paraResults.filter((p) => p.verdict === 'regressed').length;
    const weak = paraResults.filter((p) => p.verdict === 'weak').length;
    const gapBlocked = paraResults.filter((p) => p.gap?.verdict === 'blocked').length;

    results.push({
      heading: sec.heading,
      isGapSection,
      paragraphs: paraResults,
      summary: { total: paraResults.length, regressed: errors, weak, gapBlocked },
    });
  }

  const totals = results.reduce(
    (acc, r) => ({
      paragraphs: acc.paragraphs + r.summary.total,
      regressed: acc.regressed + r.summary.regressed,
      weak: acc.weak + r.summary.weak,
      gapBlocked: acc.gapBlocked + r.summary.gapBlocked,
    }),
    { paragraphs: 0, regressed: 0, weak: 0, gapBlocked: 0 },
  );

  return {
    sections: results,
    totals,
    // 指针：先看最严重的那一处，而不是从头读一遍
    firstAttention: findFirstAttention(results),
  };
}

function findFirstAttention(sections) {
  for (const sec of sections) {
    for (const para of sec.paragraphs) {
      if (para.verdict === 'regressed') {
        return { heading: sec.heading, paragraphIndex: para.index, reason: '这一段退回了罗列' };
      }
      if (para.gap?.verdict === 'blocked') {
        return { heading: sec.heading, paragraphIndex: para.index, reason: '缺口用了软表述' };
      }
    }
  }
  for (const sec of sections) {
    for (const para of sec.paragraphs) {
      if (para.verdict === 'weak') {
        return { heading: sec.heading, paragraphIndex: para.index, reason: '这一段缺少收束判断' };
      }
    }
  }
  return null;
}

/* ==========================================================================
 * 文本工具
 * ========================================================================== */

/**
 * 切句子。
 *
 * 中文和英文混排是常态，所以不能只按句号切。
 * 但也不能切得太碎——小数点、缩写（et al.）、编号（图 3.2）都会误判。
 * 这里用一组保守规则，宁可少切也不要切错句子边界，
 * 因为句级判断（"连续 N 句"）对切分错误非常敏感。
 */
function splitSentences(text) {
  const cleaned = text
    .replace(/\s+/gu, ' ')
    // 先保护已知的"不是句末"的点号
    .replace(/(\bet al)\./gu, '$1<DOT>')
    .replace(/(\b(?:Fig|Eq|Ref|No|Vol|pp))\./gu, '$1<DOT>')
    .replace(/(\d)\.(\d)/gu, '$1<DOT>$2');

  const parts = cleaned
    .split(/(?<=[。！？；!?;])\s*/u)
    .map((s) => s.replace(/<DOT>/gu, '.').trim())
    .filter((s) => s !== '');

  return parts;
}

/** 把 Markdown 按标题切成小节。 */
function splitSections(markdown) {
  const lines = markdown.split(/\r?\n/u);
  const sections = [];
  let heading = '(开头)';
  let buffer = [];

  for (const line of lines) {
    const match = /^(#{1,6})\s+(.*)$/u.exec(line);
    if (match !== null) {
      if (buffer.length > 0 || heading !== '(开头)') {
        sections.push({ heading, body: buffer.join('\n') });
      }
      heading = match[2].trim();
      buffer = [];
    } else {
      buffer.push(line);
    }
  }
  sections.push({ heading, body: buffer.join('\n') });
  return sections.filter((s) => s.body.trim() !== '' || s.heading !== '(开头)');
}

/** 最长连续片段。 */
function longestConsecutiveRun(sortedIndexes) {
  if (sortedIndexes.length === 0) return [];
  let best = [sortedIndexes[0]];
  let current = [sortedIndexes[0]];
  for (let i = 1; i < sortedIndexes.length; i += 1) {
    if (sortedIndexes[i] === sortedIndexes[i - 1] + 1) current.push(sortedIndexes[i]);
    else current = [sortedIndexes[i]];
    if (current.length > best.length) best = [...current];
  }
  return best;
}

function countMatches(text, patterns) {
  let n = 0;
  for (const re of patterns) if (re.test(text)) n += 1;
  return n;
}
