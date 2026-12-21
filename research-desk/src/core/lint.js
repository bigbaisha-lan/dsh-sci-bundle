/**
 * Argument Ledger · argument structure lint (Chinese / English branches)
 * ============================================================================
 * Reports with evidence, never rewrites and never scores. The language branch
 * is chosen per paragraph so Chinese and English prose are not judged by each
 * other's markers.
 *
 * @module @research-desk/core/lint
 */

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/u;

/** True when a paragraph is Chinese-dominant (>= 20% CJK characters). */
export function isChinese(text) {
  const s = String(text ?? '');
  const cjk = (s.match(/[\u3400-\u9fff\uf900-\ufaff]/gu) ?? []).length;
  return s.length > 0 && cjk / s.length >= 0.2;
}

/* ------------------------------ judgement markers ------------------------------ */

const ZH_JUDGEMENT = [
  /然而|但是|但|不过|可是/u,
  /因此|所以|因而|由此|综上|可见|这说明|这意味着|由此看来/u,
  /相比|相较|相比之下|与.{0,12}不同|不同于/u,
  /局限|不足|未能|无法|难以|仍有待|尚未解决|没有回答/u,
  /本文|本研究|我们(认为|主张|提出|采用)|笔者/u,
  /尽管|虽然|固然/u,
];

const EN_JUDGEMENT = [
  /\b(?:however|but|yet|nevertheless|nonetheless|although|though|in contrast|conversely)\b/iu,
  /\b(?:therefore|thus|hence|consequently|as a result|in short|overall|this shows|this suggests)\b/iu,
  /\b(?:unlike|compared (?:with|to)|different from|whereas|while)\b/iu,
  /\b(?:limited|lacks?|fails? to|cannot|unable to|does not|do not|remains? (?:unclear|open)|unanswered)\b/iu,
  /\b(?:we (?:argue|propose|show|find|suggest)|this (?:study|paper|work))\b/iu,
];

/* ------------------------------ enumeration markers ------------------------------ */

const ZH_ENUMERATION = [
  /^[^，。；：\s]{1,24}(?:等人|等|等学者|et\s+al\.?)[\s（(]*\d{4}/u,
  /^[^，。；：\s]{1,24}(?:等人|等学者|et\s+al\.?)[^。]{0,20}(研究|提出|发现|认为|指出|表明|报告|证明|探讨|改进|优化|完善|验证|评估|比较|分析)/u,
  /^[^，。；：\s]{2,24}[（(]\s*\d{4}[）)][^。]{0,20}(研究|提出|发现|认为|指出|表明|报告|证明|探讨|构建|开发|设计|改进|优化|完善|验证|评估|比较|分析)/u,
  /^[^，。；：]{1,24}(?:在|于)\s*\d{4}\s*年[^。]{0,20}(研究|提出|发现|认为|指出|表明|报告|改进|优化|完善|验证|评估|比较|分析)/u,
  /^(有学者|一些学者|许多研究|部分研究|已有研究|不少研究|多数研究)(认为|指出|提出|发现|表明|报告)/u,
  /^(首先|其次|再次|另外|此外|同时)[，,]?\s*[^。]{0,24}(研究|提出|发现|表明|报告)/u,
];

const EN_ENUMERATION = [
  // "Smith (2019) studied ..." / "Smith et al. (2019) proposed ..."
  /^(?:[A-Z][A-Za-z'\-]+(?:\s+(?:et\s+al\.?|and\s+[A-Z][A-Za-z'\-]+))?)\s*\(\d{4}\)\s+(?:studied|studies|proposed|proposes|found|finds|argued|argues|showed|shows|reported|reports|demonstrated|investigated|examined|developed|designed)/u,
  /^(?:Several|Many|Some|Previous|Earlier|Existing|Most)\s+(?:studies|researchers|authors|works)\s+(?:have\s+)?(?:shown|found|argued|proposed|reported|suggested)/iu,
  /^(?:First|Second|Third|Additionally|Moreover|Furthermore|Also),?\s+(?:studies|research|authors|work)\b/iu,
];

/* ------------------------------ gap markers ------------------------------ */

const ZH_SOFT_GAP = [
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

const ZH_HARD_GAP = [
  /(无法|不能|难以)(回答|解释|处理|覆盖|支持|适用于)/u,
  /在.{1,30}(条件|情形|场景|尺度|范围)下.{0,20}(失效|不成立|不可用|无法)/u,
  /缺少(针对|面向|适用于|在)?.{1,30}的?.{0,12}(方法|数据|证据|框架|研究)/u,
  /(现有|已有的?|目前的?|当前).{0,20}(研究|方法|框架|模型|工作).{0,10}(没有|未|尚未|不曾).{0,6}(考虑|纳入|覆盖|涉及|考察|区分)/u,
  /(现有|已有的?|目前的?|当前).{0,24}(没有|未|尚未|不曾).{0,8}(考虑|纳入|覆盖|涉及|考察|区分)/u,
  /(没有|未|尚未)(把|将).{0,24}(放在|纳入|统一|一起).{0,16}(考察|考虑|研究|处理)/u,
];

const EN_SOFT_GAP = [
  { re: /\b(?:further|more|additional)\s+(?:research|study|studies|work|investigation)\s+(?:is|are)\s+(?:needed|required|warranted)\b/iu, label: 'further research is needed' },
  { re: /\b(?:remains?|is|are)\s+(?:largely\s+)?(?:unexplored|understudied|under-researched|underexplored)\b/iu, label: 'understudied' },
  { re: /\b(?:has|have)\s+(?:not|yet to)\s+been\s+(?:fully\s+)?(?:studied|explored|addressed|investigated)\b/iu, label: 'not yet studied' },
  { re: /\b(?:little|few)\s+(?:is known|studies|research|attention)\b/iu, label: 'little is known' },
  { re: /\b(?:deserves?|warrants?)\s+(?:further\s+)?(?:attention|research|study|investigation)\b/iu, label: 'deserves attention' },
];

const EN_HARD_GAP = [
  /\b(?:cannot|can not|fails? to|unable to|does not|do not)\s+(?:answer|explain|handle|cover|support|apply|account for|capture)\b/iu,
  /\b(?:breaks? down|fails?|does not hold|is not applicable)\s+(?:under|when|in)\b/iu,
  /\b(?:lacks?|missing|absent)\s+(?:an?\s+)?(?:method|data|evidence|framework|theory|model)\b/iu,
  /\b(?:existing|current|prior)\s+(?:research|methods?|frameworks?|models?|work|approaches?)\s+(?:do not|does not|did not|have not|has not)\s+(?:consider|include|cover|address|examine|distinguish)\b/iu,
];

/** Sentence splitter that protects decimals, abbreviations and initials. */
export function splitSentences(text) {
  const cleaned = String(text ?? '')
    .replace(/\s+/gu, ' ')
    .replace(/(\bet al)\./gu, '$1<DOT>')
    .replace(/(\b(?:Fig|Eq|Ref|No|Vol|pp|e\.g|i\.e|cf|vs|Dr|Mr|Ms|Prof))\./gu, '$1<DOT>')
    .replace(/(\d)\.(\d)/gu, '$1<DOT>$2')
    // A single-letter initial followed by a capitalized name (but not a common
    // sentence starter) is not a sentence end.
    .replace(/\b([A-Z])\.(?=\s+(?!(?:He|She|It|They|This|These|That|Those|The|A|An|However|Therefore|Thus|Hence|We|Our|His|Her|Its|Their|In|On|At|For|But|And|Yet)\b)[A-Z])/gu, '$1<DOT>');
  return cleaned
    .split(/(?<=[。！？；!?;.])\s*/u)
    .map((s) => s.replace(/<DOT>/gu, '.').trim())
    .filter((s) => s !== '');
}

/**
 * Analyse one paragraph. Returns findings with evidence, a verdict, and the
 * language branch actually used (so a finding can be explained).
 */
export function analyseParagraph(text) {
  const sentences = splitSentences(text);
  const findings = [];
  if (sentences.length === 0) return { sentences: 0, findings, verdict: 'empty', lang: 'none' };

  const zh = isChinese(text);
  const lang = zh ? 'zh' : 'en';
  const judgement = zh ? ZH_JUDGEMENT : EN_JUDGEMENT;
  const enumeration = zh ? ZH_ENUMERATION : EN_ENUMERATION;

  if (!judgement.some((re) => re.test(text)) && sentences.length >= 2) {
    findings.push({
      rule: 'no-judgement',
      severity: 'warn',
      message: zh
        ? '这一段没有收束到一个判断，读者（以及模型自己）失去了进入下一段的理由'
        : 'This paragraph reaches no judgement; the reader loses the reason to move on',
      evidence: zh
        ? `共 ${sentences.length} 句，未出现转折/归纳/对比/局限类的判断标记`
        : `${sentences.length} sentences, no contrast/result/limitation/position marker found`,
    });
  }

  const enumHits = [];
  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    const matched = enumeration.some((re) => re.test(s))
      // "Wang and Li (2021) found ..." and "Wang et al. (2021) found ..."
      || (lang === 'en' && /^[A-Z][A-Za-z'\-]+(?:\s+(?:et\s+al\.?|and\s+[A-Z][A-Za-z'\-]+))?\s*\(\d{4}\)\s+\w+ed\b/u.test(s))
      || (lang === 'zh' && /^[^，。；：\s]{1,24}(?:等人|等|等学者|et\s+al\.?)[\s（(]*\d{4}/u.test(s));
    if (matched) enumHits.push(i);
  }
  const run = longestConsecutiveRun(enumHits);
  if (run.length >= 3) {
    findings.push({
      rule: 'enumeration-regress',
      severity: 'error',
      message: zh
        ? `连续 ${run.length} 句是"某人研究了什么"的句式，这一段退回了罗列模式`
        : `${run.length} consecutive sentences are author-and-year summaries; this paragraph regresses into enumeration`,
      evidence: `sentence indexes (1-based): ${run.map((i) => i + 1).join(', ')}`,
      sentenceIndexes: run,
    });
  }

  const citationCount = (text.match(/\[\d+\]|\[\^?\d+\]|\([\w\s.&]+,\s*\d{4}\)/gu) ?? []).length;
  const judgementCount = judgement.filter((re) => re.test(text)).length;
  if (citationCount >= 3 && judgementCount === 0) {
    findings.push({
      rule: 'citation-dense-no-argument',
      severity: 'warn',
      message: zh
        ? `这一段有 ${citationCount} 处引用但没有一处判断——引文在代替论证`
        : `This paragraph has ${citationCount} citations and no judgement marker; citations are standing in for argument`,
      evidence: zh ? '引文密度高而判断标记为零' : 'high citation density with zero judgement markers',
    });
  }

  return {
    sentences: sentences.length,
    findings,
    verdict: findings.some((f) => f.severity === 'error') ? 'regressed' : findings.length > 0 ? 'weak' : 'ok',
    lang,
  };
}

/** Analyse gap statements (three-leg hard claim vs polite soft phrase). */
export function analyseGap(text, declaredType) {
  const findings = [];
  const zh = isChinese(text);
  const lang = zh ? 'zh' : 'en';
  const soft = (zh ? ZH_SOFT_GAP : EN_SOFT_GAP).filter((p) => p.re.test(text));
  const hard = (zh ? ZH_HARD_GAP : EN_HARD_GAP).filter((re) => re.test(text));

  for (const hit of soft) {
    findings.push({
      rule: 'soft-gap',
      severity: 'error',
      message: `${hit.label} ${zh ? '是一个软表述：它说了一件事要研究，但没说清现有路径在什么条件下做不到什么' : 'is a soft gap: it says research is needed without stating which path fails under which condition'}`,
      evidence: `matched soft pattern: ${hit.label}`,
      suggestion: zh
        ? '改写成「现有 X 路径在 Y 条件下无法回答 Z」的形状'
        : 'Rewrite as "existing path X cannot answer Z under condition Y"',
    });
  }
  if (hard.length === 0 && soft.length === 0) {
    findings.push({
      rule: 'unclear-gap',
      severity: 'warn',
      message: zh ? '没有识别出明确的缺口表述' : 'No explicit gap statement recognized (neither soft nor hard pattern)',
      evidence: 'no hard gap pattern matched',
    });
  }

  if (typeof declaredType === 'string' && declaredType !== '') {
    const TYPE_HINTS = zh
      ? {
          theoretical: /理论|解释|机理|机制|概念|框架/u,
          methodological: /方法|路径|算法|流程|测量|标定|手段/u,
          empirical: /数据|证据|实证|样本|观测|实验/u,
          contextual: /条件|情境|场景|地域|行业|尺度|环境/u,
        }
      : {
          theoretical: /\b(?:theor|explain|mechanism|concept|framework)\w*/iu,
          methodological: /\b(?:method|approach|algorithm|pipeline|procedure|measur)\w*/iu,
          empirical: /\b(?:data|evidence|empirical|sample|observation|experiment)\w*/iu,
          contextual: /\b(?:condition|context|setting|domain|scale|environment)\w*/iu,
        };
    const hint = TYPE_HINTS[declaredType];
    if (hint !== undefined && !hint.test(text)) {
      findings.push({
        rule: 'gap-type-mismatch',
        severity: 'warn',
        message: `declared ${declaredType} but no matching type vocabulary found`,
        evidence: `expected vocabulary for ${declaredType}; found none`,
      });
    }
  }

  return {
    findings,
    hardness: hard.length > 0 ? 'hard' : soft.length > 0 ? 'soft' : 'vague',
    verdict: findings.some((f) => f.severity === 'error') ? 'blocked' : findings.length > 0 ? 'weak' : 'ok',
    lang,
  };
}

/** Split Markdown into sections by heading. */
export function splitSections(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/u);
  const sections = [];
  let heading = '(开头)';
  let buffer = [];
  for (const line of lines) {
    const match = /^(#{1,6})\s+(.*)$/u.exec(line);
    if (match !== null) {
      if (buffer.length > 0 || heading !== '(开头)') sections.push({ heading, body: buffer.join('\n') });
      heading = match[2].trim();
      buffer = [];
    } else {
      buffer.push(line);
    }
  }
  sections.push({ heading, body: buffer.join('\n') });
  return sections.filter((s) => s.body.trim() !== '' || s.heading !== '(开头)');
}

/**
 * Diagnose a whole Markdown manuscript. Returns per-section findings and a
 * pointer to the first place worth fixing; no score.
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
    const isGapSection = sec.heading.toLowerCase().includes(gapHeading.toLowerCase()) || sec.heading.includes('gap');
    const paraResults = paragraphs.map((p, index) => {
      const base = analyseParagraph(p);
      return {
        index,
        preview: p.slice(0, 60) + (p.length > 60 ? '…' : ''),
        ...base,
        ...(isGapSection ? { gap: analyseGap(p) } : {}),
      };
    });
    results.push({
      heading: sec.heading,
      isGapSection,
      paragraphs: paraResults,
      summary: {
        total: paraResults.length,
        regressed: paraResults.filter((p) => p.verdict === 'regressed').length,
        weak: paraResults.filter((p) => p.verdict === 'weak').length,
        gapBlocked: paraResults.filter((p) => p.gap?.verdict === 'blocked').length,
      },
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
    firstAttention: findFirstAttention(results),
    note: '这是偏离清单，不是分数；每条都带依据，由人判断是否成立。',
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
        return { heading: sec.heading, paragraphIndex: para.index, reason: '这一段缺少收束判断/有可疑表述' };
      }
    }
  }
  return null;
}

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
