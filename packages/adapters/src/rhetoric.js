/**
 * Research Desk · 范文学习引擎
 * ============================================================================
 * 功能四的第一半：**从 5–10 篇范文里学出"论证语法"**。
 *
 * ## 为什么不能靠"读懂后模仿"
 *
 * 让模型读几篇好论文然后"照着写"，它学到的是**表面特征**：
 * 长句、术语密度、"综上所述"出现的位置。这些恰好不是好综述的原因。
 *
 * 真正可迁移的是**结构规格**：每一节承担什么功能、段落怎么推进、
 * 判断句落在哪里、缺口怎么论证。规格是可执行的，也是可回测的。
 *
 * ## 这一层的核心方法：三层抽取
 *
 *   第一层 骨架   —— 这篇论文有哪些节，每节在论证里干什么（功能标签）
 *   第二层 节奏   —— 句子序列形状：主题句→证据→转折→判断，
 *                    以及"判断句间隔""罗列段比例"这类可量化的指标
 *   第三层 缺口   —— 缺口段的三段式怎么写的（共识→不足→价值）
 *
 * 三层都是**纯文本分析**，不需要模型参与。
 * 这一点很重要：结构分析的确定性远高于生成，先把它做成确定性代码，
 * 模型只在"这一节的真实意图是什么"这类需要判断的地方出场。
 *
 * ## 设计取向：宁可粗，不可错
 *
 * 学术论文的小节划分千差万别（有的用编号，有的用粗体，有的是 run-in heading）。
 * 与其追求全部识别，不如**只认可靠的那几种**，并在"识别不到"时明确说出来。
 * 一份诚实的"我只看清了 5 节"比一份假装完整的"我看清了 12 节"有用得多。
 *
 * @module @research-desk/adapters/rhetoric
 */

/* ==========================================================================
 * 功能标签
 * ========================================================================== */

/**
 * 一节的论证功能。这是整个引擎的坐标系。
 *
 * 刻意不用"引言/方法/结果/讨论"这种体裁标签，因为：
 *   - 体裁标签告诉你"这是什么位置"
 *   - 功能标签告诉你"这一节在做什么工作"
 *
 * 一篇好的综述里，可能有三个"相关工作"小节，分别承担 划界/分歧/归位
 * 三种功能。只看体裁标签，你看不出它们的差别。
 */
export const SECTION_FUNCTIONS = Object.freeze({
  framing: '立题——说明问题为什么存在',
  scoping: '划界——别人已经做到哪',
  disagreement: '分歧——指出不一致的地方',
  positioning: '归位——把自己的工作放进格局',
  justification: '立据——方法的正当性',
  evidence: '举证——结果与数据',
  interpretation: '解释——这些结果意味着什么',
  limitation: '局限——它做不到什么',
  gap: '缺口——为什么还缺',
  contribution: '贡献——本研究做了什么',
});

/**
 * 根据标题与首段判断这一节的功能。
 *
 * 判据是**标题词 + 首句的动词**的组合，而不是单一关键词：
 * 只喊"相关工作"的节可能其实在做立题，
 * 而一个叫"背景"的节可能在划界。
 *
 * 输出带置信度，因为这是启发式判断，不该装作确定。
 */
export function classifySection(heading, firstSentences = '') {
  const h = String(heading ?? '').toLowerCase();
  const body = String(firstSentences ?? '').toLowerCase();
  const probes = [
    // 顺序有意义：越靠前越具体
    { fn: 'gap', re: /(research gap|gap\b|研究缺口|研究的不足|尚未解决|缺口)/u, w: 3 },
    { fn: 'limitation', re: /(limitation|局限|不足之处|边界条件)/u, w: 3 },
    { fn: 'disagreement', re: /(controvers|debate|conflict|disagree|分歧|争议|矛盾)/u, w: 3 },
    { fn: 'contribution', re: /(contribution|our work|we propose|our approach|本文贡献|本文提出|本研究)/u, w: 2 },
    { fn: 'positioning', re: /(related work|state of the art|prior work|相关工作|研究现状|已有研究)/u, w: 2 },
    { fn: 'justification', re: /(method|approach|design|方法|方案|设计|实验设置)/u, w: 2 },
    { fn: 'evidence', re: /(result|evaluation|experiment|结果|实验|评估|验证)/u, w: 2 },
    { fn: 'interpretation', re: /(discussion|implication|讨论|意义|启示)/u, w: 2 },
    { fn: 'framing', re: /(introduction|background|motivation|引言|背景|动机)/u, w: 2 },
    { fn: 'scoping', re: /(overview|survey|review|综述|概述|相关领域)/u, w: 2 },
  ];

  let best = { fn: null, score: 0 };
  for (const probe of probes) {
    let score = 0;
    if (probe.re.test(h)) score += probe.w * 2;      // 标题命中权重更高
    if (probe.re.test(body)) score += probe.w;
    if (score > best.score) best = { fn: probe.fn, score };
  }

  if (best.fn === null) return { function: null, confidence: 0 };
  // 标题单独命中 = 高置信；只有正文命中 = 低置信
  const confidence = best.score >= 6 ? 'high' : best.score >= 3 ? 'medium' : 'low';
  return { function: best.fn, confidence };
}

/* ==========================================================================
 * 结构解析
 * ========================================================================== */

/**
 * 把纯文本论文切成小节。
 *
 * ## 这一版是重写，不是修补
 *
 * 第一版按"一行里有编号和标题"来认标题，在**我自己构造的样本**上完美工作，
 * 但在真实 arXiv 论文上 100% 失败。留出集暴露了真实排版：
 *
 *     3.1                      ← 编号独占一行
 *     Encoder and Decoder Stacks   ← 标题在下一行
 *
 * 而同时，第一版把表格单元格（`EN-DE`、`BERTBASE`、`GPT-3 XL`）
 * 当成全大写标题，于是整篇解析结果是一堆表格碎片。
 *
 * 新策略有四条判据，缺一条就不认：
 *
 *   1. **编号行 + 下一行为标题**：`^\d+(\.\d+)*$` 单独成行，
 *      紧接着的非空行必须是短行且不以标点结尾。
 *   2. **标题本身要像标题**：长度受限、不是句子（无句号）、
 *      不以小写字母开头、不是纯数字/公式。
 *   3. **排除表格**：连续多行都"短且独立"是表格特征；
 *      标题行之后必须跟一段正常长度的正文。
 *   4. **排除参考文献区**：一旦进入 References/Bibliography，
 *      后面的内容不再当作小节。
 *
 * 宁可漏掉一个真标题，也不要把表格行当成标题——
 * 因为漏掉的表现是"少一节"，人一眼能看出；
 * 误判的表现是"结构全乱"，而人很难发现。
 */
export function parseStructure(rawText) {
  const text = String(rawText ?? '').replace(/\r\n/gu, '\n');
  const lines = text.split('\n').map((l) => l.replace(/\s+$/u, ''));

  /** 编号行：`1` / `3.1` / `2.3.4` */
  const NUMBER_ONLY = /^\s*(\d{1,2}(?:\.\d{1,2}){0,3})\s*$/u;
  /** 编号 + 标题同行：`1 Introduction` / `3.1 Encoder and Decoder Stacks` */
  const NUMBER_WITH_TITLE = /^\s*(\d{1,2}(?:\.\d{1,2}){0,3})\.?\s+([A-Z\u4e00-\u9fff][^\n]{1,80})$/u;
  /** markdown 标题 */
  const MARKDOWN = /^\s*#{1,4}\s+(.{1,100})$/u;

  /** 参考文献区标记：进入之后不再算小节。 */
  const BIBLIOGRAPHY = /^\s*(references|bibliography|参考文献|引用文献)\s*$/iu;

  /** 一个字符串像不像标题（而不是句子、公式、表格单元格）。 */
  const looksLikeTitle = (value) => {
    const s = value.trim();
    if (s.length < 2 || s.length > 90) return false;
    // 句子特征：句号、分号、多个逗号
    if (/[。;；]$/u.test(s)) return false;
    if (/\.\s/u.test(s)) return false;
    if ((s.match(/[,，]/gu) ?? []).length >= 3) return false;
    // 公式特征
    if (/[=＝]/u.test(s)) return false;
    if (/^[\d\s.()·+\-*/^]+$/u.test(s)) return false;
    // 表格/数值单元格特征：以小写字母开头、或是裸数字与单位
    if (/^[a-z]/u.test(s)) return false;
    if (/^(O\(|\d+(\.\d+)?\s*[a-zA-Z%°]?$)/u.test(s)) return false;
    // 必须含至少一个字母或汉字
    if (!/[\p{L}]/u.test(s)) return false;
    return true;
  };

  /** 这一行是否像"正文"（用来验证标题后面有内容）。 */
  const isProse = (value) => {
    const s = value.trim();
    return s.length > 60 && /[。.]/u.test(s);
  };

  const sections = [];
  let current = null;
  let sawBibliography = false;

  const push = () => {
    if (current === null) return;
    // 注意：`current.lines` 是数组，`body` 是最后才拼出来的。
    // 早期版本在这里读 `current.body.trim()`，而那时 body 还不存在 → 崩溃。
    const body = Array.isArray(current.lines) ? current.lines.join('\n').trim() : '';
    if (body !== '') sections.push({ ...current, body });
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (current !== null) current.lines.push('');
      continue;
    }

    // 参考文献之后不再识别结构
    if (BIBLIOGRAPHY.test(trimmed)) {
      sawBibliography = true;
      push();
      continue;
    }
    if (sawBibliography) continue;

    // (a) markdown 标题
    const md = MARKDOWN.exec(raw);
    if (md !== null && looksLikeTitle(md[1])) {
      push();
      current = { heading: md[1].trim(), number: null, level: 1, lines: [] };
      continue;
    }

    // (b) 编号独占一行 → 下一非空行是标题
    const numberOnly = NUMBER_ONLY.exec(trimmed);
    if (numberOnly !== null) {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j += 1;
      const candidate = j < lines.length ? lines[j].trim() : '';
      // 验证：候选是标题，且标题之后确实有正文（排除表格）
      let k = j + 1;
      while (k < lines.length && lines[k].trim() === '') k += 1;
      const afterTitle = k < lines.length ? lines[k] : '';
      if (looksLikeTitle(candidate) && (isProse(afterTitle) || afterTitle.trim() === '')) {
        push();
        current = {
          heading: candidate,
          number: numberOnly[1],
          level: numberOnly[1].split('.').length,
          lines: [],
        };
        i = j; // 跳过标题行
        continue;
      }
      // 不是标题 → 当作正文数字（页码、公式编号）
      if (current !== null) current.lines.push(trimmed);
      continue;
    }

    // (c) 编号与标题同行
    const numbered = NUMBER_WITH_TITLE.exec(trimmed);
    if (numbered !== null && looksLikeTitle(numbered[2]) && !/^(fig|table|图|表)\b/iu.test(numbered[2])) {
      push();
      current = {
        heading: numbered[2].trim(),
        number: numbered[1],
        level: numbered[1].split('.').length,
        lines: [],
      };
      continue;
    }

    // (d) 无编号的独立标题（如 Abstract / Introduction / Conclusion）
    //
    // 判据要允许"标题后面直接跟正文、中间没有空行"——
    // 这是真实 PDF 的常态（见 BERT：`1` 在第 36 行、`Introduction`
    // 在第 37 行、正文从第 38 行直接开始）。
    // 第一版要求标题前后都有空行，那是我按自己构造的样本想当然，
    // 结果真实论文里只有一个 Abstract 被认出来。
    //
    // 现在的判据：短、像标题、且**后面确实有正文**，
    // 同时它不是句子的开头（句子开头在 PDF 里通常不以大写词独立成行）。
    if (looksLikeTitle(trimmed) && trimmed.split(/\s+/u).length <= 10) {
      let k = i + 1;
      while (k < lines.length && lines[k].trim() === '') k += 1;
      const after = k < lines.length ? lines[k] : '';
      // 后面必须紧跟正文，且这一行本身不像正文的开头
      const notProseItself = !/[。.]$/u.test(trimmed) && trimmed.length <= 70;
      if (isProse(after) && notProseItself) {
        // 防止把"正文里恰好很短的一行"当成标题：
        // 标题通常首字母大写且整行没有小写句尾，这里再加一条长度宽松判据
        const wordCount = trimmed.split(/\s+/u).length;
        if (wordCount <= 8 || /^(abstract|introduction|conclusion|related work|method|results|discussion|references|摘要|引言|结论)/iu.test(trimmed)) {
          push();
          current = { heading: trimmed, number: null, level: 1, lines: [] };
          continue;
        }
      }
    }

    if (current === null) {
      // 正文之前的标题/作者区，忽略
      continue;
    }
    current.lines.push(raw);
  }
  push();

  if (sections.length === 0) {
    return {
      sections: [{ heading: '(全文)', number: null, level: 1, body: text.trim() }],
      parsed: false,
      reason: '没有识别出小节标题（可能是扫描件或非标准排版）',
    };
  }

  // 过滤空节（只有标题没有正文的，通常是表格里的假标题）
  const kept = sections.filter((s) => s.body.trim() !== '');

  if (kept.length === 0) {
    return {
      sections: [{ heading: '(全文)', number: null, level: 1, body: text.trim() }],
      parsed: false,
      reason: '识别到的标题都没有正文，可能是表格碎片',
    };
  }

  return {
    sections: kept.map((s) => ({
      heading: s.heading,
      number: s.number ?? null,
      level: s.level ?? 1,
      body: s.lines.join('\n').trim(),
    })),
    parsed: true,
  };
}

/* ==========================================================================
 * 节奏分析
 * ========================================================================== */

/** 判断句的标记（与 lint 保持同一套判据，避免两处口径不一致）。 */
const JUDGEMENT_RE = [
  /(?:然而|但是|但|不过|可是)/gu,
  /(?:因此|所以|因而|由此|综上|可见|这说明|这意味着|由此看来)/gu,
  /(?:相比|相较|相比之下|与.{0,12}不同|不同于)/gu,
  /(?:局限|不足|未能|无法|难以|仍有待|尚未解决|没有回答)/gu,
  /(?:本文|本研究|我们(?:认为|主张|提出|采用)|笔者)/gu,
  /(?:尽管|虽然|固然)/gu,
  // 英文对应项。早期版本只写了中文标记，
  // 结果英文论文的 judgementCount 恒为 0，
  // 于是"判断句间隔"永远是 Infinity——看起来像"这篇没有论证"，
  // 实际是判据缺了一半。
  /(?:however|although|though|whereas|while\s+\w+\s+\w+|nevertheless|nonetheless)/giu,
  /(?:therefore|thus|hence|consequently|this\s+(?:suggests?|means?|indicates?))/giu,
  /(?:in\s+contrast|compared\s+(?:with|to)|unlike|differs?\s+from)/giu,
  /(?:cannot|unable\s+to|fails?\s+to|remains?\s+(?:unclear|unknown|open)|not\s+(?:been\s+)?(?:addressed|tested))/giu,
  /(?:we\s+(?:propose|present|argue|show)|this\s+(?:study|paper|work)\s+(?:proposes?|presents?|develops?))/giu,
];

/** 罗列句的标记。 */
const ENUMERATION_RE = [
  /^(?:[^，。；：\s]{1,24})(?:等人|等|等学者|et\s+al\.?)[\s（(]*\d{4}/u,
  /^[^，。；：]{2,24}[（(]\s*\d{4}[）)][^。]{0,20}(研究|提出|发现|认为|指出|表明|报告|证明|探讨)/u,
  /^(有学者|一些学者|许多研究|部分研究|已有研究|不少研究|多数研究)(认为|指出|提出|发现|表明|报告)/u,
  // 英文："Zhang et al. (2019) studied X" / "Li and Wang (2020) proposed"
  /^[A-Z][\w\-']*(?:\s+(?:and|&)\s+[A-Z][\w\-']*)?(?:\s+et\s+al\.?)?\s*\(\s*\d{4}[a-z]?\s*\)\s+\w+(?:ed|s)\b/u,
  /^(?:Prior|Previous|Earlier|Existing|Several|Many|Some)\s+(?:work|studies|researchers|authors)\s+(?:has|have)?\s*(?:shown|found|reported|proposed|used|argued)/iu,
];

/**
 * 在文本里数一个全局正则的匹配次数。
 *
 * **必须用 match() 而不是反复 test()。**
 * 带 `g` 标志的正则对象会保留 `lastIndex`，同一个对象连续 test()
 * 会从上次结束的位置继续找，于是"第一句匹配、第二句不匹配、
 * 第三句又匹配"这种诡异结果就会出现。
 * 这个 bug 曾经真实存在：判断句计数在有 g 标志的数组上恒为 0 或错乱。
 */
function countGlobal(text, patterns) {
  let total = 0;
  for (const re of patterns) {
    const matches = text.match(re);
    if (matches !== null) total += matches.length;
  }
  return total;
}

function anyMatch(sentence, patterns) {
  // 用不带 g 的等价正则：source 里已含 g 时去掉它，避免 lastIndex 状态
  for (const re of patterns) {
    const stateless = new RegExp(re.source, re.flags.replace(/g/u, ''));
    if (stateless.test(sentence)) return true;
  }
  return false;
}

/**
 * 分析一段文字的节奏。
 *
 * 产出四个指标，每一个都对应一个具体判断：
 *
 *   judgementEveryNSentences  每几句出现一个判断——
 *                             太低说明在陈述，不是论证
 *   enumerationRatio          罗列句占比——好综述里接近 0
 *   citationDensity           每百字多少引用标记
 *   sentenceLength            句长分布——全是长句读不下去
 *
 * 这些是**目标值**，不是评分。写作时用来对照，不是用来刷分。
 */
export function analyseRhythm(body) {
  const text = String(body ?? '');
  const sentences = splitSentences(text);
  const charCount = text.replace(/\s/gu, '').length || 1;

  const judgementCount = countGlobal(text, JUDGEMENT_RE);
  const enumerationCount = sentences.filter((s) => anyMatch(s, ENUMERATION_RE)).length;

  // 引用：`[1]` / `[1,2]` / `[3-5]` / `(Smith, 2019)` / `Smith et al. (2019)`
  const citationMatches = text.match(
    /\[\d{1,3}(?:\s*[,\-–]\s*\d{1,3})*\]|\([A-Z][\w\s.&]{1,40},\s*\d{4}[a-z]?\)|[A-Z][\w\-']*(?:\s+et\s+al\.?)?\s*\(\s*\d{4}[a-z]?\s*\)/gu,
  ) ?? [];

  const lengths = sentences.map((s) => s.replace(/\s/gu, '').length).filter((n) => n > 0);
  const avgLength = lengths.length === 0 ? 0 : Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length);

  return {
    sentences: sentences.length,
    chars: charCount,
    judgementCount,
    enumerationCount,
    citationCount: citationMatches.length,
    // 每 N 句一个判断；没有判断时是 Infinity
    judgementEveryNSentences: judgementCount === 0 ? Infinity : round1(sentences.length / judgementCount),
    enumerationRatio: sentences.length === 0 ? 0 : round2(enumerationCount / sentences.length),
    citationsPer100Chars: round2((citationMatches.length / charCount) * 100),
    avgSentenceLength: avgLength,
    // 长短句交替程度：标准差 / 均值。太低说明节奏单一
    lengthVariation: variation(lengths),
  };
}

/**
 * 切句。
 *
 * 中英混排的论文很常见，所以句子边界必须**同时**认中英标点。
 *
 * ## 为什么不能"先保护再切"
 *
 * 早期版本先把 `et al.` / `Fig.` / 小数点替换成占位符，再按句末标点切。
 * 这个顺序是错的：占位符替换会把**真正的句末句点**一起吃掉。
 * 例如 `studied X. Li et al. (2020)` —— `X.` 后面跟大写字母 Li，
 * 是句子边界；但因为整串里的 `.` 都被替换成 `<DOT>`，
 * 切分器再也看不见边界，整段变成一个句子。
 *
 * 结果是所有句级指标全错：句数、判断间隔、罗列比例、引用密度。
 * 而这些正是本引擎的核心输出。
 *
 * ## 正确做法：用"句式不可能"来排除假句点
 *
 * 一个点号不是句末，只有在它后面**不是**新的句子开头时才成立：
 *   - `et al.`  后面接 `(2020)` 或逗号 → 不是句末
 *   - `Fig. 3`  后面接数字 → 不是句末
 *   - `34.2`    点号两侧都是数字 → 不是句末
 *   - `J. Smith` 单个大写字母加点 + 空格 + 大写名 → 不是句末
 *
 * 所以直接在切分正则里用负向前瞻表达这些情形，
 * 而不是预先替换——保持原文完整，让边界判断一次做完。
 */
function splitSentences(text) {
  const cleaned = String(text ?? '').replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return [];

  // 这些位置上的点号不是句末
  const NOT_BOUNDARY = String.raw`(?!\s*(?:et al|Fig|Eq|Ref|No|Vol|pp|vs|cf|i\.e|e\.g)\b)(?!\d)(?<!\b[A-Z])`;

  const parts = cleaned
    // 中英句末标点（。！？；!?;）后面切开
    .split(/(?<=[。！？；!?;])\s*/u)
    .flatMap((segment) => {
      // 英文句点：只有"点号 + 空格 + 大写/中文开头"才算句末，
      // 且排除缩写、小数、姓名首字母这三种假边界
      return segment.split(
        new RegExp(String.raw`(?<!\bet al)(?<!\b[A-Z][a-z]+)\.(?=\s+[A-Z\u4e00-\u9fff])${NOT_BOUNDARY}`, 'u'),
      );
    })
    .map((s) => s.trim())
    .filter((s) => s !== '' && /[\p{L}\d]/u.test(s));

  return parts;
}

function variation(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return round2(Math.sqrt(variance) / mean);
}

const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;

/* ==========================================================================
 * 缺口论证抽取
 * ========================================================================== */

/**
 * 从缺口段里抽出三段式的形状。
 *
 * 这一步的目的是得到**可复用的句式骨架**，
 * 而不是抄别人的话。判据很简单：
 * 换个领域还能用 = 骨架；换领域就不能用 = 内容。
 *
 * 三段识别：
 *   共识句   通常含"已有研究""established""已证明""共识"
 *   不足句   含具体的能力缺失："无法""缺少""没有考虑""failed to"
 *   价值句   含"因此""本研究""here we"
 */
export function extractGapPattern(gapSectionBody) {
  const text = String(gapSectionBody ?? '');
  const sentences = splitSentences(text);

  const patterns = {
    // 共识句：这一领域已经确认了什么。
    // 判据要宽，因为"共识"在论文里有大量同义表达：
    //   中文 已有研究/学界普遍认为/已证明
    //   英文 established / prior work has shown / it is well known /
    //        the field (now) agrees / accumulating evidence
    consensus: /(已有研究|既往研究|现有研究|学界|已(被)?证明|共识|普遍认为|一致认为|研究(已)?表明|established|prior\s+work|previous\s+(?:work|studies|research)|it\s+is\s+(?:well\s+)?(?:known|established|accepted)|well[\s-]documented|the\s+field\s+(?:now\s+)?(?:agrees?|has\s+(?:established|shown))|accumulating\s+evidence|widely\s+(?:accepted|reported)|has\s+been\s+shown)/iu,
    insufficiency: /(无法|不能|难以|缺少|缺乏|没有考虑|尚未|未能在|failed\s+to|cannot|can\s+not|does\s+not|do\s+not|remains?\s+(?:unclear|unknown|open|unaddressed)|没有回答|cannot\s+hold|unable\s+to|no\s+(?:existing|prior)\s+\w+\s+(?:can|has)|none\s+of\s+these)/iu,
    value: /(因此|所以|为此|本文提出|本研究|to\s+address\s+this|we\s+(?:therefore\s+|thus\s+)?(?:propose|present|introduce|develop)|here\s+we|this\s+(?:study|paper|work)|本文|提出了一种)/iu,
  };

  // 按句子归类，但**一句只归一类**，优先级：价值 > 不足 > 共识。
  //
  // 这一点曾经写错：早期版本让一句可以同时进多个桶，
  // 于是 "Therefore, existing methods cannot X" 这种句子
  // 既被算作不足句又被算作价值句，导致 completeness 判断失真
  // ——它看起来"三段齐全"，实际只有两句。
  // 优先级顺序的依据是：一个句子如果宣告了本研究的做法，
  // 它的主要功能就是价值句，而它顺带提到的不足应该由另一句承担。
  const found = { consensus: [], insufficiency: [], value: [] };
  for (const sentence of sentences) {
    if (patterns.value.test(sentence)) {
      found.value.push(sentence);
      continue;
    }
    if (patterns.insufficiency.test(sentence)) {
      found.insufficiency.push(sentence);
      continue;
    }
    if (patterns.consensus.test(sentence)) found.consensus.push(sentence);
  }

  // 硬度：用了具体能力缺失的算硬，只说"需要更多研究"的算软
  const soft = (text.match(/(尚需|有待|仍需|研究较少|留有空白|有待完善|further (research|study) is (needed|required)|more research is needed)/giu) ?? []).length;
  const hard = found.insufficiency.length;

  return {
    consensusSentences: found.consensus,
    insufficiencySentences: found.insufficiency,
    valueSentences: found.value,
    // 三段齐全才算抽到了骨架
    complete: found.consensus.length > 0 && found.insufficiency.length > 0 && found.value.length > 0,
    hardness: hard > 0 && soft === 0 ? 'hard' : soft > 0 ? 'soft' : 'vague',
    // 供生成时参考的句式骨架（不含具体内容）
    shape: {
      consensus: '既有研究已在 X 上建立共识，即……',
      insufficiency: '然而，现有 Y 路径在 Z 条件下无法……',
      value: '因此，本研究……',
    },
  };
}

/* ==========================================================================
 * 多篇汇总：从 N 篇范文得到一份规格
 * ========================================================================== */

/**
 * 学习一组范文，产出可执行的写作规格。
 *
 * @param {Array<{id?: string, title?: string, text: string}>} samples 范文（5–10 篇）
 * @param {object} [options]
 * @param {string} [options.language] 'zh' | 'en' | 'auto'
 * @returns {object} rhetoric-map
 */
export function learnRhetoric(samples, options = {}) {
  const list = Array.isArray(samples) ? samples.filter((s) => typeof s?.text === 'string' && s.text.trim() !== '') : [];
  if (list.length === 0) {
    throw new Error('learnRhetoric needs at least one sample with text');
  }

  const perSample = list.map((sample, index) => analyseSample(sample, index));

  // 汇总：把各篇的节按功能归类，统计每种功能出现的频率与顺序
  const functionStats = summariseFunctions(perSample);
  const rhythmTargets = summariseRhythm(perSample);
  const gapPattern = summariseGaps(perSample);
  const dimension = inferClassificationDimension(perSample);

  return {
    kind: 'rhetoric-map',
    schemaVersion: 1,
    id: `rht_${Date.now().toString(36)}`,
    at: new Date().toISOString(),
    sampleCount: list.length,
    language: options.language ?? detectLanguage(list.map((s) => s.text).join(' ')),

    /** 每篇范文各自的解析结果，保留以便追溯"这条规格是从哪来的" */
    samples: perSample,

    /**
     * 推荐的结构序列。
     *
     * 取法不是"取最大公约数"，而是**按出现频率排序后取前 N 个功能**，
     * 因为不同论文的节数不同，强行对齐长度会造出一套谁都不像的骨架。
     */
    recommendedOutline: functionStats.sequence,

    /** 每种功能在范文里的典型写法 */
    functionGuide: functionStats.guide,

    /** 可量化的节奏目标 */
    rhythmTargets,

    /** 缺口论证的骨架 */
    gapPattern,

    /** 这批范文共同使用的分类维度（若有） */
    classificationDimension: dimension,

    /** 这批范文的共性指标，用于回测 */
    baseline: {
      avgSections: round1(perSample.reduce((a, s) => a + s.sections.length, 0) / perSample.length),
      avgJudgementInterval: rhythmTargets.judgementEveryNSentences,
      avgEnumerationRatio: rhythmTargets.enumerationRatio,
      parseFailures: perSample.filter((s) => !s.parsed).length,
    },
  };
}

function analyseSample(sample, index) {
  const parsed = parseStructure(sample.text);

  const sections = parsed.sections.map((section) => {
    const firstSentences = splitSentences(section.body).slice(0, 2).join(' ');
    const classification = classifySection(section.heading, firstSentences);
    return {
      heading: section.heading,
      number: section.number ?? null,
      function: classification.function,
      confidence: classification.confidence,
      rhythm: analyseRhythm(section.body),
      charCount: section.body.replace(/\s/gu, '').length,
      /** 这一节的前两句，供人快速回看它到底是什么内容 */
      preview: firstSentences.slice(0, 200),
    };
  });

  // 缺口段：优先找标为 gap 的节，否则全文搜索
  const gapSection = sections.find((s) => s.function === 'gap');
  const gapBody = gapSection !== undefined
    ? parsed.sections[sections.indexOf(gapSection)]?.body ?? ''
    : (parsed.sections.find((s) => /(gap|缺口|不足)/iu.test(s.heading))?.body ?? '');

  return {
    index,
    id: sample.id ?? null,
    title: sample.title ?? `sample-${index + 1}`,
    parsed: parsed.parsed,
    parseReason: parsed.reason ?? null,
    sections,
    gap: gapBody === '' ? null : extractGapPattern(gapBody),
    overall: analyseRhythm(sample.text),
  };
}

/**
 * 汇总各节功能。
 *
 * `sequence` 是**保持顺序的**功能列表：用各篇出现的先后求一个共识顺序。
 * 做法是把每篇的功能序列当成一条路径，取"最常出现在同一位置"的功能。
 * 这里用简化的位置投票，因为范文只有 5–10 篇，不值得上序列对齐算法。
 */
function summariseFunctions(perSample) {
  const counts = new Map();
  const positions = new Map();
  const examples = new Map();

  for (const sample of perSample) {
    for (const section of sample.sections) {
      if (section.function === null) continue;
      counts.set(section.function, (counts.get(section.function) ?? 0) + 1);
      if (!positions.has(section.function)) positions.set(section.function, []);
      positions.get(section.function).push(sample.sections.indexOf(section));
      if (!examples.has(section.function)) examples.set(section.function, []);
      const list = examples.get(section.function);
      if (list.length < 3) list.push({ sample: sample.title, heading: section.heading, rhythm: section.rhythm });
    }
  }

  // 按平均位置排序得到推荐顺序
  const sequence = [...counts.entries()]
    .map(([fn, count]) => {
      const pos = positions.get(fn) ?? [];
      const avgPos = pos.length === 0 ? 0 : pos.reduce((a, b) => a + b, 0) / pos.length;
      return { function: fn, count, avgPosition: round1(avgPos), prevalence: round2(count / perSample.length) };
    })
    .sort((a, b) => a.avgPosition - b.avgPosition);

  const guide = {};
  for (const [fn, list] of examples) {
    guide[fn] = {
      label: SECTION_FUNCTIONS[fn] ?? fn,
      seenIn: list.map((e) => `${e.sample} · ${e.heading}`),
      // 该功能下范文的中位节奏，作为写作时的目标
      typicalRhythm: medianRhythm(list.map((e) => e.rhythm)),
    };
  }

  return { sequence, guide };
}

function medianRhythm(rhythms) {
  if (rhythms.length === 0) return null;
  const pick = (key) => {
    const values = rhythms.map((r) => r[key]).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
    if (values.length === 0) return null;
    return values[Math.floor(values.length / 2)];
  };
  return {
    judgementEveryNSentences: pick('judgementEveryNSentences'),
    enumerationRatio: pick('enumerationRatio'),
    avgSentenceLength: pick('avgSentenceLength'),
    citationsPer100Chars: pick('citationsPer100Chars'),
  };
}

function summariseRhythm(perSample) {
  const all = perSample.map((s) => s.overall);
  const finite = (key) => all.map((r) => r[key]).filter((v) => Number.isFinite(v));
  const avg = (values) => (values.length === 0 ? null : round2(values.reduce((a, b) => a + b, 0) / values.length));

  return {
    /**
     * 平均每几句一个判断句。
     *
     * 这是最实用的一个目标值：写完一段扫一眼，
     * 如果连着五六句都没有转折/归纳/对比，就说明退回了陈述模式。
     */
    judgementEveryNSentences: avg(finite('judgementEveryNSentences')),
    enumerationRatio: avg(all.map((r) => r.enumerationRatio)),
    citationsPer100Chars: avg(all.map((r) => r.citationsPer100Chars)),
    avgSentenceLength: avg(all.map((r) => r.avgSentenceLength)),
    lengthVariation: avg(all.map((r) => r.lengthVariation)),
    sampleValues: all.map((r) => ({
      judgementEveryNSentences: r.judgementEveryNSentences,
      enumerationRatio: r.enumerationRatio,
      avgSentenceLength: r.avgSentenceLength,
    })),
  };
}

function summariseGaps(perSample) {
  const withGap = perSample.filter((s) => s.gap !== null);
  if (withGap.length === 0) {
    return {
      found: false,
      reason: '这批范文里没有识别出缺口段（可能没有显式的 gap/缺口 小节）',
      shape: null,
      hardness: null,
    };
  }
  const complete = withGap.filter((s) => s.gap.complete);
  const hardness = withGap.map((s) => s.gap.hardness);
  return {
    found: true,
    samplesWithGap: withGap.length,
    completeShortOf: complete.length,
    hardness: hardness.includes('soft') ? 'soft' : hardness.includes('hard') ? 'hard' : 'vague',
    /** 取第一篇完整的三段式作为骨架示范 */
    shape: (complete[0] ?? withGap[0]).gap.shape,
    examples: withGap.slice(0, 3).map((s) => ({
      sample: s.title,
      consensus: s.gap.consensusSentences[0] ?? null,
      insufficiency: s.gap.insufficiencySentences[0] ?? null,
      value: s.gap.valueSentences[0] ?? null,
    })),
  };
}

/**
 * 推断这批范文共同使用的分类维度。
 *
 * 判据是**文献被组织的方式**，而不是论文里自称的维度：
 *   - 大量"方法/approach/method"分组 → 按方法
 *   - 大量"theory/framework/理论" → 按理论
 *   - 大量"agree/contradict/一致/相反" → 按结论
 *   - 大量"on the topic of / 关于" → 按主题
 *
 * 这个判断决定了写作时"同一节里只能用一套维度"这条纪律怎么落地。
 */
function inferClassificationDimension(perSample) {
  const text = perSample.map((s) => s.sections.map((x) => x.preview).join(' ')).join(' ').toLowerCase();
  const scores = {
    byMethod: (text.match(/(method|approach|technique|方法|技术路线|手段)/gu) ?? []).length,
    byTheory: (text.match(/(theor|framework|paradigm|理论|框架|范式)/gu) ?? []).length,
    byConclusion: (text.match(/(agree|contradict|inconsistent|consistent|一致|相反|矛盾|分歧)/gu) ?? []).length,
    byTheme: (text.match(/(topic|theme|domain|field|主题|领域|方向)/gu) ?? []).length,
  };
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (top === undefined || top[1] === 0) return { dimension: null, confidence: 0, scores };
  const second = ranked[1]?.[1] ?? 0;
  const gap = top[1] - second;
  return {
    dimension: top[0],
    confidence: gap / Math.max(1, top[1]) > 0.5 ? 'medium' : 'low',
    scores,
    note: gap === 0 ? '两种维度打平，需要在写作时人工指定' : null,
  };
}

function detectLanguage(text) {
  const cjk = (text.match(/[\u4e00-\u9fff]/gu) ?? []).length;
  const latin = (text.match(/[a-zA-Z]/gu) ?? []).length;
  if (cjk === 0 && latin === 0) return 'unknown';
  return cjk > latin ? 'zh' : 'en';
}

/* ==========================================================================
 * 回测
 * ========================================================================== */

/**
 * 用学到的规格回测一篇自己写的稿子。
 *
 * 这是"学范文"唯一可验证的验收方式：
 * 不是"读起来像不像"，而是**结构指标是否落在同一区间**。
 *
 * 判据都是区间比较，不是绝对分数——因为不同领域的正常值本来就不同，
 * 用绝对阈值会把好稿子判成坏稿子。
 *
 * @param {object} spec learnRhetoric 的产物
 * @param {string} draft 待检稿子（markdown 或纯文本）
 * @returns {object} 回测报告
 */
export function backtest(spec, draft) {
  const parsed = parseStructure(draft);
  const sections = parsed.sections.map((section) => {
    const classification = classifySection(section.heading, splitSentences(section.body).slice(0, 2).join(' '));
    return {
      heading: section.heading,
      function: classification.function,
      confidence: classification.confidence,
      rhythm: analyseRhythm(section.body),
    };
  });

  const overall = analyseRhythm(draft);
  const target = spec.rhythmTargets ?? {};
  const findings = [];

  // 判据一：判断句间隔
  if (Number.isFinite(target.judgementEveryNSentences) && target.judgementEveryNSentences !== null) {
    const mine = overall.judgementEveryNSentences;
    const expected = target.judgementEveryNSentences;
    // 允许 1.6 倍以内的宽松：比范文更少判断可以接受，但明显更少就是问题
    if (!Number.isFinite(mine) || mine > expected * 1.6) {
      findings.push({
        rule: 'judgement-interval',
        severity: 'error',
        message: `判断句间隔 ${Number.isFinite(mine) ? mine : '∞'} 句，范文是约 ${expected} 句——这段更接近陈述而不是论证`,
        expected,
        actual: Number.isFinite(mine) ? mine : null,
      });
    }
  }

  // 判据二：罗列比例
  if (Number.isFinite(target.enumerationRatio) && target.enumerationRatio !== null) {
    const mine = overall.enumerationRatio;
    // 范文里通常接近 0；这里用 max(范文*2, 0.12) 作为上限，
    // 避免因为范文本身就是 0 而要求绝对零（不现实）
    const limit = Math.max((target.enumerationRatio ?? 0) * 2, 0.12);
    if (mine > limit) {
      findings.push({
        rule: 'enumeration-ratio',
        severity: 'error',
        message: `罗列句占比 ${(mine * 100).toFixed(0)}%，超过了 ${(limit * 100).toFixed(0)}% 的上限——有退回罗列的风险`,
        expected: limit,
        actual: mine,
      });
    }
  }

  // 判据三：结构功能覆盖
  const expectedFns = (spec.recommendedOutline ?? []).map((s) => s.function);
  const actualFns = sections.map((s) => s.function).filter((f) => f !== null);
  const missing = expectedFns.filter((fn) => !actualFns.includes(fn));
  if (missing.length > 0) {
    findings.push({
      rule: 'missing-functions',
      severity: 'warn',
      message: `缺少范文里出现的功能小节：${missing.join(', ')}`,
      missing,
    });
  }

  // 判据四：缺口段
  if (spec.gapPattern?.found === true) {
    const gapSection = sections.find((s) => s.function === 'gap');
    if (gapSection === undefined) {
      findings.push({
        rule: 'missing-gap',
        severity: 'error',
        message: '范文有缺口论证段落，这份稿子里没有找到',
      });
    } else {
      const gapText = parsed.sections[sections.indexOf(gapSection)]?.body ?? '';
      const gp = extractGapPattern(gapText);
      if (!gp.complete) {
        findings.push({
          rule: 'incomplete-gap',
          severity: 'error',
          message: '缺口段的三段式不完整（共识/不足/价值），缺一段就不是论证',
          hardness: gp.hardness,
        });
      } else if (gp.hardness === 'soft') {
        findings.push({
          rule: 'soft-gap',
          severity: 'error',
          message: '缺口用了软表述（尚需/有待/研究较少），没有说到具体做不到什么',
          hardness: gp.hardness,
        });
      }
    }
  }

  return {
    kind: 'backtest-report',
    at: new Date().toISOString(),
    specId: spec.id,
    parsed: parsed.parsed,
    sections,
    overall,
    findings,
    verdict: findings.some((f) => f.severity === 'error') ? 'needs-work' : findings.length > 0 ? 'close' : 'pass',
  };
}
