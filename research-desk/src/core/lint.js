/**
 * Argument Ledger · argument structure lint (Chinese / English branches)
 * ============================================================================
 * Deterministic, rule-based heuristics. Reports with evidence, never rewrites
 * and never scores. The language branch is chosen per paragraph/sentence so
 * Chinese and English prose are not judged by each other's markers.
 *
 * Honesty: `verdict === 'ok'` is kept for backwards compatibility only. New
 * callers should read `ruleVerdict` (`no-rule-hit | weak | regressed | empty`)
 * and `limitations`: no rule hit does NOT mean the argument is sound.
 *
 * @module @research-desk/core/lint
 */

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/u;

/** Human-readable scope limit attached to every rule result. */
export const LINT_LIMITATIONS = '确定性规则启发式：只按连接词/谓词/句式标记识别，不做语义理解，也不能验证证据是否真的支持主张；ruleVerdict=no-rule-hit 只表示没有命中规则，不等于论证成立，需由人判断。';

/** True when a paragraph is Chinese-dominant (>= 20% CJK characters). */
export function isChinese(text) {
  const s = String(text ?? '');
  const cjk = (s.match(/[\u3400-\u9fff\uf900-\ufaff]/gu) ?? []).length;
  return s.length > 0 && cjk / s.length >= 0.2;
}

/* ============================================================================
 * Sentence-level judgement detection
 * ============================================================================
 * A connective alone ("However," / "但") is NOT a judgement. A sentence counts
 * only when it contains:
 *   - a stance / conclusion predicate (we argue, therefore, 本文认为, 因此...), or
 *   - a standalone evaluative / limitation predicate (fails to, cannot, 无法, 失效...), or
 *   - a contrast connective AND a conclusion / comparison / stance predicate
 *     in the same sentence.
 * Reporting verbs such as "studied / proposed / found / 研究了 / 提出了" do not
 * count by themselves — otherwise every author summary would look like an
 * argument.
 */

const EN_CONTRAST = /\b(?:however|but|yet|nevertheless|nonetheless|although|though|even though|in contrast|conversely|unlike|compared (?:with|to)|different from|whereas|while)\b/iu;
const EN_CONCLUSION_PREDICATE = /\b(?:argue[sd]?|arguing|propos(?:e|es|ed|ing)|show(?:s|n|ed|ing)?|find(?:s|ing)?|found|suggest(?:s|ed|ing)?|demonstrat(?:e|es|ed|ing)|indicat(?:e|es|ed|ing)|impl(?:y|ies|ied)|fail(?:s|ed|ing)?|cannot|can not|unable|limit(?:s|ed|ation|ations)?|lack(?:s|ed|ing)?|insufficient|inadequate|outperform(?:s|ed|ing)?|superior|inferior|ineffective|effective|better|worse|stronger|weaker|unclear|unknown|unanswered|contradict(?:s|ed|ing)?|challeng(?:e|es|ed|ing)|reduc(?:e|es|ed|ing)|increas(?:e|es|ed|ing)|improv(?:e|es|ed|ing)|explain(?:s|ed|ing)?|answer(?:s|ed|ing)?|solv(?:e|es|ed|ing)|cover(?:s|ed|ing)?|support(?:s|ed|ing)?|appl(?:y|ies|ied)|valid|invalid|robust|fragile|different|differ(?:s|ed|ing)?|similar|accurate|inaccurate|reliable|unreliable|disagree(?:s|d)?|agree(?:s|d)?|consistent|inconsistent|therefore|thus|hence|consequently|as a result|in short|overall|conclude(?:s|d|ing)?|conclusion)\b/iu;
const EN_STANCE = /\b(?:(?:we|our (?:study|work|analysis|results|findings)|this (?:study|paper|article|work|review|essay))\s+(?:argue[sd]?|propose[sd]?|show(?:s|n|ed)?|find(?:s)?|found|suggest(?:s|ed)?|demonstrate[sd]?|hypothesi[sz]e[sd]?|claim(?:s|ed)?|contend(?:s|ed)?|report(?:s|ed)?|present(?:s|ed)?|introduce[sd]?|conclude[sd]?)|(?:therefore|thus|hence|consequently|as a result|in short|overall|in conclusion)\b|this (?:shows|suggests|demonstrates|indicates|implies|means|reveals|explains)\b|(?:the )?(?:results?|findings?|data|evidence|analysis) (?:show|shows|suggest|suggests|demonstrate|demonstrates|indicate|indicates|reveal|reveals|support|supports|confirm|confirms)\b)/iu;
const EN_EVAL_LIMIT = /\b(?:fail(?:s|ed)? to|fail(?:s|ed)?|failing|cannot|can not|unable to|is limited|are limited|limited by|lacks?|is lacking|remain(?:s)? (?:unclear|open|unanswered|unknown|limited|weak|inadequate|insufficient)|does not hold|do not hold|is insufficient|are insufficient|is inadequate|are inadequate|contradict(?:s|ed)?|outperform(?:s|ed)?|is superior|are superior|is inferior|are inferior|is ineffective|are ineffective|is unreliable|are unreliable|is invalid|are invalid)\b/iu;

const ZH_CONTRAST = /然而|但是|但|不过|可是|尽管|虽然|固然|相比之下|相较|相比|与其|不同于|与.{0,12}不同/u;
const ZH_CONCLUSION_PREDICATE = /无法|难以|未能|不能|不足以|失效|不成立|局限|缺乏|缺少|没有回答|未回答|尚未解决|未解决|优于|劣于|高于|低于|强于|弱于|不同于|不同|相反|矛盾|相悖|不足|表明|显示|说明|证明|揭示|认为|主张|提出|采用|发现|解释|回答|解决|覆盖|适用|支持|提升|降低|改善|削弱|增强|有效|无效|可靠|不可靠|一致|不一致/u;
const ZH_STANCE = /(?:本文|本研究|笔者|我们(?:认为|主张|提出|采用|发现|综述|构建|开发)|文章(?:认为|主张|提出|发现)|(?:这|此|该结果|上述结果|这些结果|数据|结果|研究结果)(?:表明|显示|说明|证明|揭示|意味着)|因此|所以|因而|由此|综上|可见|由此可见|这说明|这意味着|由此看来)/u;
const ZH_EVAL_LIMIT = /无法|难以|未能|不能|不足以|失效|不成立|局限|局限于|缺乏|缺少|没有回答|未回答|尚未解决|未解决|优于|劣于|高于|低于|强于|弱于|不同于|矛盾|相悖|不一致/u;

/** True when one sentence carries a judgement (see rules above). */
export function sentenceHasJudgement(sentence, lang) {
  const s = String(sentence ?? '');
  if (s.trim() === '') return false;
  const branch = lang === 'zh' || lang === 'en' ? lang : (isChinese(s) ? 'zh' : 'en');
  if (branch === 'zh') {
    return ZH_STANCE.test(s) || ZH_EVAL_LIMIT.test(s) || (ZH_CONTRAST.test(s) && ZH_CONCLUSION_PREDICATE.test(s));
  }
  return EN_STANCE.test(s) || EN_EVAL_LIMIT.test(s) || (EN_CONTRAST.test(s) && EN_CONCLUSION_PREDICATE.test(s));
}

/* ============================================================================
 * Sentence-level enumeration detection ("Smith (2019) studied ...")
 * ============================================================================
 * Covers active author-year, year-initial ("In 2019 Smith studied ..."),
 * year-less author-first ("Smith studied ..."), passive ("X was studied by
 * Smith (2019)") and Chinese author-first / year-less / 等人 forms.
 * Sentences that carry a judgement are excluded from enumeration runs: a
 * summary sentence with "but ... fails" is argument, not pure listing.
 */

const EN_REPORT_VERBS = 'stud(?:y|ies|ied|ying)|propos(?:e|es|ed|ing)|find(?:s|ing)?|found|argu(?:e|es|ed|ing)|show(?:s|n|ed|ing)?|report(?:s|ed|ing)?|demonstrat(?:e|es|ed|ing)|investigat(?:e|es|ed|ing)|examin(?:e|es|ed|ing)|develop(?:s|ed|ing)?|design(?:s|ed|ing)?|analyz(?:e|es|ed|ing)|analys(?:e|es|ed|ing)|review(?:s|ed|ing)?|test(?:s|ed|ing)?|measur(?:e|es|ed|ing)|buil(?:d|ds|t)|present(?:s|ed|ing)?|introduc(?:e|es|ed|ing)|explor(?:e|es|ed|ing)|compar(?:e|es|ed|ing)|evaluat(?:e|es|ed|ing)|illustrat(?:e|es|ed|ing)|describ(?:e|es|ed|ing)|outlin(?:e|es|ed|ing)|observ(?:e|es|ed|ing)|identif(?:y|ies|ied)|note[sd]?|claim(?:s|ed|ing)?|conclud(?:e|es|ed|ing)|suggest(?:s|ed|ing)?|indicat(?:e|es|ed|ing)|confirm(?:s|ed|ing)?|replicat(?:e|es|ed|ing)|appl(?:y|ies|ied)|us(?:e|es|ed|ing)|utiliz(?:e|es|ed|ing)';
const EN_ENUM_SUBJECT = "(?:[A-Z][A-Za-z'\\-]+(?:\\s+(?:et\\s+al\\.?|and\\s+[A-Z][A-Za-z'\\-]+|&\\s+[A-Z][A-Za-z'\\-]+))?)";

const ZH_REPORT_VERBS = '(?:研究|提出|发现|认为|指出|表明|报告|证明|探讨|构建|开发|设计|改进|优化|完善|验证|评估|比较|分析|考察|调查|综述|梳理|总结|揭示|检验|测量|讨论|观察|预测|模拟|实验|报道)';
const ZH_GENERIC_SUBJECT_EXCLUDE = /本文|本研究|我们|笔者|作者|该研究|此项|这项|该文|文章|本章|本节|上述|下列|以下|现有|已有|目前|当前|传统|相关|既往|前人|人们|国内|国外|研究者|学术界|研究|方法|模型|框架|算法|数据|结果|实验|分析|系统|平台|工具|技术|问题|现象|理论|样本|文献|综述|学术|领域|工作|成果|结论|观点|概念|机制|过程|策略|路径|视角|背景|意义|价值|影响|作用|特征|特点|优势|局限|不足|挑战|趋势|未来|方面|层面|角度|维度/u;
const ZH_LEAD = /^(?:首先|其次|再次|另外|此外|同时|最后|第一|第二|第三|而|且|并)[，,、]?\s*/u;

function enEnumerationSentence(sentence) {
  const t = String(sentence ?? '').trim();
  if (t === '') return false;
  // Author(s) (Year), optional words, reporting verb.
  if (new RegExp(`^${EN_ENUM_SUBJECT}\\s*\\(?\\s*(?:19|20)\\d{2}\\s*\\)?\\s*,?[^.;]{0,60}?\\b(?:${EN_REPORT_VERBS})\\b`, 'u').test(t)) return true;
  // In 2019, Smith et al. studied ...
  if (new RegExp(`^(?:In|Since|By|During|From)\\s+(?:19|20)\\d{2},?\\s+${EN_ENUM_SUBJECT}\\s+(?:${EN_REPORT_VERBS})\\b`, 'iu').test(t)) return true;
  // Year-less author-first: Smith et al. studied ...
  if (new RegExp(`^${EN_ENUM_SUBJECT}\\s+(?:${EN_REPORT_VERBS})\\b`, 'u').test(t)) return true;
  // Passive: "... was studied by Smith (2019)." / "... were found by Brown et al. in 2021."
  if (/\b(?:was|were|is|are|has been|have been|had been)\s+[a-z]+(?:ed|en|wn|nt|de|pt|ft|lt|ught|ade|oke|ound|elt|uilt|ought)\b[^.;]{0,90}?\bby\s+[A-Z][A-Za-z'\-]+(?:\s+(?:et\s+al\.?|and\s+[A-Z][A-Za-z'\-]+))?(?:\s*,?\s*(?:in\s+)?(?:19|20)\d{2}|(?:\s*\([^)]*\))?)?/u.test(t)) return true;
  return false;
}

function zhEnumerationSentence(sentence) {
  let t = String(sentence ?? '').trim();
  if (t === '') return false;
  t = t.replace(ZH_LEAD, '');
  // Existing anchored forms: 作者等人（年）/ 作者（年）研究 / 作者于年研究 / 有学者认为...
  if (/^[^，。；：\s]{1,24}(?:等人|等|等学者|et\s+al\.?)[\s（(]*\d{4}/u.test(t)) return true;
  if (/^[^，。；：\s]{1,24}(?:等人|等学者|et\s+al\.?)[^。]{0,20}(?:研究|提出|发现|认为|指出|表明|报告|证明|探讨|改进|优化|完善|验证|评估|比较|分析)/u.test(t)) return true;
  if (/^[^，。；：\s]{2,24}[（(]\s*\d{4}[）)][^。]{0,20}(?:研究|提出|发现|认为|指出|表明|报告|证明|探讨|构建|开发|设计|改进|优化|完善|验证|评估|比较|分析)/u.test(t)) return true;
  if (/^[^，。；：]{1,24}(?:在|于)\s*\d{4}\s*年[^。]{0,20}(?:研究|提出|发现|认为|指出|表明|报告|改进|优化|完善|验证|评估|比较|分析)/u.test(t)) return true;
  if (/^(?:有学者|一些学者|许多研究|部分研究|已有研究|不少研究|多数研究|学者们|研究者们)(?:认为|指出|提出|发现|表明|报告|研究|探讨|分析)/u.test(t)) return true;
  // Year-less / generic: 2-6 char subject (author names) + optional 等/等人 + reporting verb.
  const m = new RegExp(`^([^，。；：！？\\s]{2,24}?)(?:等人|等学者|等)?[，,、\\s]?${ZH_REPORT_VERBS}`, 'u').exec(t);
  if (m === null) return false;
  const subject = m[1].replace(/^(?:首先|其次|再次|另外|此外|同时|而|且|并)/u, '');
  if (subject.length < 2 || subject.length > 6) return false;
  if (ZH_GENERIC_SUBJECT_EXCLUDE.test(subject)) return false;
  return true;
}

/** True when one sentence is an "author(s) studied/proposed/found ..." summary. */
export function isEnumerationSentence(sentence, lang) {
  const s = String(sentence ?? '');
  if (s.trim() === '') return false;
  const branch = lang === 'zh' || lang === 'en' ? lang : (isChinese(s) ? 'zh' : 'en');
  return branch === 'zh' ? zhEnumerationSentence(s) : enEnumerationSentence(s);
}

/* ------------------------------ gap patterns ------------------------------ */

const ZH_SOFT_GAP = [
  { re: /尚需[a-zA-Z\u4e00-\u9fa5]{0,6}(深入|研究|探讨|探索|完善|加强|关注|验证|检验|拓展|丰富|推进|开展)/u, label: '尚需深入' },
  { re: /(?:尚需|仍需|还有待|仍有待|有待|亟需|亟待|急需|需要)[^。；！？]{0,12}?(?:深入|进一步|系统|持续|更多|更加)?[^。；！？]{0,6}?(?:研究|探讨|探索|深入|完善|加强|关注|验证|检验|拓展|丰富|推进|开展|回答|解决)/u, label: '尚需研究' },
  { re: /(?:仍然?|还是|尚|依旧|依然|仍)[^。；！？]{0,4}?(?:很|较|非常|十分|明显|相当|相对|比较)?(?:不足|薄弱|欠缺|有限|缺乏|缺少|不够|匮乏|滞后|落后)/u, label: '研究不足/薄弱' },
  { re: /(?:相关|现有|已有|目前|当前|国内|国外|既有|既往|学界|学术界|该领域|这一领域|关于.{1,12}的)?(?:的)?研究(?:现状|进展|成果)?[^。；！？]{0,10}?(?:很|较|非常|十分|明显|相当|相对|比较|仍然?|还|尚|依旧|依然|目前)?(?:不足|薄弱|欠缺|较少|不多|有限|匮乏|滞后|落后|不够|空白)/u, label: '研究不足/薄弱' },
  { re: /(需要|应)[a-zA-Z\u4e00-\u9fa5]{0,4}(进一步|深入)[a-zA-Z\u4e00-\u9fa5]{0,4}(研究|探讨|探索)/u, label: '需要进一步研究' },
  { re: /值得[a-zA-Z\u4e00-\u9fa5]{0,4}(研究|探讨|关注|深入)/u, label: '值得研究' },
  { re: /研究(较|尚|还|仍)(少|不足|欠缺)/u, label: '研究较少' },
  { re: /相关研究(不足|不多|较少|欠缺)/u, label: '相关研究不足' },
  { re: /(?:(?:存在|留有|尚存|仍是|尚属|是一个|为)(?:一定的?)?(?:研究)?空白)|(?:(?:研究|理论|方法|实证|证据)空白)/u, label: '留有空白' },
  { re: /(有待|需要|亟需|亟待)[a-zA-Z\u4e00-\u9fa5]{0,4}(完善|丰富|拓展|加强|提升)/u, label: '有待完善' },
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
  { re: /\b(?:remains?|is|are|still)\s+(?:still\s+)?(?:inadequate|insufficient|weak|scarce|sparse|limited|lacking|underdeveloped|thin)\b/iu, label: 'evidence is still weak/insufficient' },
  { re: /\b(?:research|studies|work|evidence|literature|attention)\b[^.]{0,50}?\b(?:is|are|remains?|remain)\s+(?:still\s+)?(?:inadequate|insufficient|weak|scarce|sparse|limited|lacking|underdeveloped|thin)\b/iu, label: 'research is still weak/insufficient' },
  { re: /\b(?:has|have)\s+(?:been\s+)?(?:largely\s+|so far\s+)?(?:overlooked|neglected|ignored)\b/iu, label: 'overlooked/neglected' },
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

/** Soft-gap findings for one paragraph/sentence list; does not depend on headings. */
function softGapFindingsForText(text) {
  const zh = isChinese(text);
  const softPatterns = zh ? ZH_SOFT_GAP : EN_SOFT_GAP;
  const sentences = splitSentences(text);
  const findings = [];
  for (const sentence of sentences) {
    for (const hit of softPatterns) {
      if (!hit.re.test(sentence)) continue;
      findings.push({
        rule: 'soft-gap',
        severity: 'error',
        message: `${hit.label} ${zh ? '是一个软表述：它说了一件事要研究，但没说清现有路径在什么条件下做不到什么' : 'is a soft gap: it says research is needed without stating which path fails under which condition'}`,
        evidence: `matched soft pattern: ${hit.label} · sentence: ${sentence.slice(0, 120)}`,
        suggestion: zh
          ? '改写成「现有 X 路径在 Y 条件下无法回答 Z」的形状'
          : 'Rewrite as "existing path X cannot answer Z under condition Y"',
      });
      // One soft-gap finding per sentence keeps the list readable; other
      // matching labels for the same sentence are redundant.
      break;
    }
  }
  return findings;
}

/**
 * Analyse one paragraph. Returns findings with evidence, a legacy `verdict`,
 * an explicit `ruleVerdict`, `limitations`, the language branch, and
 * sentence-level indexes so findings can be checked by a human.
 *
 * Soft gap phrases are detected in every paragraph (sentences are checked
 * independently of any heading); they are reported as `soft-gap` error
 * findings and also listed in `gapFindings`. `structureVerdict` is the
 * paragraph-only verdict without gap findings (used by document totals).
 */
export function analyseParagraph(text) {
  const sentences = splitSentences(text);
  const findings = [];
  if (sentences.length === 0) {
    return { sentences: 0, findings, verdict: 'empty', ruleVerdict: 'empty', limitations: LINT_LIMITATIONS, lang: 'none', structureVerdict: 'empty', gapFindings: [] };
  }

  const zh = isChinese(text);
  const lang = zh ? 'zh' : 'en';

  const judgementIndexes = [];
  const enumIndexes = [];
  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i];
    const judged = sentenceHasJudgement(s, lang);
    if (judged) judgementIndexes.push(i);
    else if (isEnumerationSentence(s, lang)) enumIndexes.push(i);
  }

  if (judgementIndexes.length === 0 && sentences.length >= 2) {
    findings.push({
      rule: 'no-judgement',
      severity: 'warn',
      message: zh
        ? '这一段没有收束到一个判断，读者（以及模型自己）失去了进入下一段的理由'
        : 'This paragraph reaches no judgement; the reader loses the reason to move on',
      evidence: zh
        ? `共 ${sentences.length} 句，没有一句命中转折/归纳/对比/局限类的判断结构（连接词需与谓词同句出现）`
        : `${sentences.length} sentences, none matches a contrast/result/limitation/position judgement structure (connective and predicate must co-occur in the same sentence)`,
    });
  }

  const run = longestConsecutiveRun(enumIndexes);
  if (run.length >= 3) {
    findings.push({
      rule: 'enumeration-regress',
      severity: 'error',
      message: zh
        ? `连续 ${run.length} 句是"某人研究了什么"的句式，这一段退回了罗列模式`
        : `${run.length} consecutive sentences are author-and-issue summaries; this paragraph regresses into enumeration`,
      evidence: `sentence indexes (1-based): ${run.map((i) => i + 1).join(', ')}`,
      sentenceIndexes: run,
    });
  }

  const citationCount = (text.match(/\[\d+\]|\[\^?\d+\]|\([\w\s.&]+,\s*\d{4}\)/gu) ?? []).length;
  const judgementCount = judgementIndexes.length;
  if (citationCount >= 3 && judgementCount === 0) {
    findings.push({
      rule: 'citation-dense-no-argument',
      severity: 'warn',
      message: zh
        ? `这一段有 ${citationCount} 处引用但没有一句判断——引文在代替论证`
        : `This paragraph has ${citationCount} citations and no judgement sentence; citations are standing in for argument`,
      evidence: zh ? '引文密度高而判断句为零' : 'high citation density with zero judgement sentences',
    });
  }

  const structureVerdict = findings.some((f) => f.severity === 'error') ? 'regressed' : findings.length > 0 ? 'weak' : 'ok';
  const gapFindings = softGapFindingsForText(text);
  const allFindings = [...findings, ...gapFindings];
  const verdict = allFindings.some((f) => f.severity === 'error') ? 'regressed' : allFindings.length > 0 ? 'weak' : 'ok';

  return {
    sentences: sentences.length,
    findings: allFindings,
    verdict,
    ruleVerdict: verdict === 'ok' ? 'no-rule-hit' : verdict,
    limitations: LINT_LIMITATIONS,
    lang,
    structureVerdict,
    gapFindings,
    judgementSentenceIndexes: judgementIndexes.map((i) => i + 1),
    enumerationSentenceIndexes: enumIndexes.map((i) => i + 1),
  };
}

/** Analyse gap statements (three-leg hard claim vs polite soft phrase). */
export function analyseGap(text, declaredType) {
  const findings = [];
  const zh = isChinese(text);
  const lang = zh ? 'zh' : 'en';
  const soft = (zh ? ZH_SOFT_GAP : EN_SOFT_GAP).filter((p) => p.re.test(text));
  const hard = (zh ? ZH_HARD_GAP : EN_HARD_GAP).filter((re) => re.test(text));

  const seenSoftLabels = new Set();
  for (const hit of soft) {
    if (seenSoftLabels.has(hit.label)) continue;
    seenSoftLabels.add(hit.label);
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

  const verdict = findings.some((f) => f.severity === 'error') ? 'blocked' : findings.length > 0 ? 'weak' : 'ok';
  return {
    findings,
    hardness: hard.length > 0 ? 'hard' : soft.length > 0 ? 'soft' : 'vague',
    verdict,
    ruleVerdict: verdict === 'ok' ? 'no-rule-hit' : verdict,
    limitations: LINT_LIMITATIONS,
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
 * pointer to the first place worth fixing; no score. Soft gaps are detected in
 * every paragraph/section (not only under a heading literally named "缺口").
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
    const isGapSection = sec.heading.toLowerCase().includes(String(gapHeading).toLowerCase()) || sec.heading.toLowerCase().includes('gap');
    const paraResults = paragraphs.map((p, index) => {
      const base = analyseParagraph(p);
      const gapFull = analyseGap(p);
      const hasSoftGap = (base.gapFindings ?? []).length > 0;
      // Full gap info is shown in gap sections, wherever a soft gap was hit,
      // and for explicit hard-gap statements; soft gaps are always findings.
      const showGap = isGapSection || hasSoftGap || gapFull.hardness === 'hard';
      return {
        index,
        preview: p.slice(0, 60) + (p.length > 60 ? '…' : ''),
        ...base,
        ...(showGap ? { gap: gapFull } : {}),
      };
    });
    results.push({
      heading: sec.heading,
      isGapSection,
      paragraphs: paraResults,
      summary: {
        total: paraResults.length,
        regressed: paraResults.filter((p) => (p.structureVerdict ?? p.verdict) === 'regressed').length,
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
  const anyFinding = totals.regressed + totals.weak + totals.gapBlocked > 0;

  return {
    sections: results,
    totals,
    ruleVerdict: anyFinding ? 'findings' : 'no-rule-hit',
    limitations: LINT_LIMITATIONS,
    firstAttention: findFirstAttention(results),
    note: '这是确定性规则启发式给出的偏离清单，不是分数，也不代表论证成立；ruleVerdict=no-rule-hit 只表示没有命中规则。每条都带依据，是否成立由人判断。',
  };
}

function findFirstAttention(sections) {
  for (const sec of sections) {
    for (const para of sec.paragraphs) {
      if ((para.structureVerdict ?? para.verdict) === 'regressed') {
        return { heading: sec.heading, paragraphIndex: para.index, reason: '这一段退回了罗列' };
      }
    }
  }
  for (const sec of sections) {
    for (const para of sec.paragraphs) {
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
