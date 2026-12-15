/**
 * 留出集验证 —— 用真实论文检验范文引擎。
 *
 * ## 为什么这个脚本和普通测试不同
 *
 * 普通测试（selftest-*.mjs）用的是**我自己构造的样本**。
 * 那些样本天然贴合我写正则时的想象，所以它们通过只说明代码自洽。
 *
 * 这个脚本用的是**真实论文全文**（arXiv 下载，我未针对它们调参）。
 * 它回答的问题是：在没见过的文本上，这些判断还成立吗？
 *
 * ## 输出的是"诊断"，不是"通过/失败"
 *
 * 因为这里没有标准答案——我不能断言"Attention is All You Need
 * 的第 3 节一定是 evidence 功能"。所以脚本输出**可人工核对的明细**，
 * 由人判断是否合理。这符合"判断类逻辑需要独立标注"的原则。
 *
 * 运行：node scripts/holdout-rhetoric.mjs
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  analyseRhythm,
  backtest,
  classifySection,
  extractGapPattern,
  learnRhetoric,
  parseStructure,
} from '../packages/adapters/src/rhetoric.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOLDOUT_DIR = path.resolve(HERE, '..', '_holdout');

/* ------------------------------------------------------------------ 工具 */

const line = (char = '─', n = 78) => char.repeat(n);

function heading(text) {
  console.log(`\n${line('=')}`);
  console.log(text);
  console.log(line('='));
}

function sub(text) {
  console.log(`\n${line('─')}\n${text}\n${line('─')}`);
}

/** 把一行压到指定宽度，便于阅读。 */
function clip(text, max = 100) {
  const one = String(text ?? '').replace(/\s+/gu, ' ').trim();
  return one.length <= max ? one : `${one.slice(0, max)}…`;
}

/* ------------------------------------------------------------------ 主流程 */

async function main() {
  let entries;
  try {
    entries = (await fs.readdir(HOLDOUT_DIR)).filter((n) => n.endsWith('.txt'));
  } catch {
    console.error(`找不到留出集目录：${HOLDOUT_DIR}`);
    console.error('请先运行取数脚本，把真实论文全文放进该目录。');
    process.exit(1);
  }

  if (entries.length === 0) {
    console.error(`${HOLDOUT_DIR} 里没有 .txt 文件。`);
    process.exit(1);
  }

  const samples = [];
  for (const name of entries) {
    const text = await fs.readFile(path.join(HOLDOUT_DIR, name), 'utf8');
    samples.push({ id: name.replace(/\.txt$/u, ''), title: name, text });
  }

  heading(`留出集验证 · ${samples.length} 篇真实论文`);
  console.log(`目录：${HOLDOUT_DIR}`);
  console.log('这些论文未参与任何调参，用于检验判断在新数据上是否成立。');

  const issues = [];

  for (const sample of samples) {
    sub(`【${sample.title}】 ${sample.text.length.toLocaleString()} 字符`);

    /* --- 结构解析 --- */
    const parsed = parseStructure(sample.text);
    console.log(`结构解析：${parsed.parsed ? '成功' : '失败'}`
      + `${parsed.reason === undefined ? '' : `（${parsed.reason}）`}`);
    console.log(`识别出 ${parsed.sections.length} 个小节`);

    if (!parsed.parsed) {
      issues.push({ sample: sample.title, issue: '结构未识别', detail: parsed.reason });
    }

    // 小节标题与功能判定是否合理，逐条列出供人工核对
    console.log('\n  小节 → 功能判定：');
    for (const section of parsed.sections.slice(0, 14)) {
      const first = section.body.replace(/\s+/gu, ' ').slice(0, 70);
      const classification = classifySection(section.heading, first);
      const fn = classification.function ?? '(未判定)';
      console.log(`    ${clip(section.heading, 34).padEnd(36)} → ${fn.padEnd(15)} [${classification.confidence}]`);
    }
    if (parsed.sections.length > 14) {
      console.log(`    … 另有 ${parsed.sections.length - 14} 节`);
    }

    // 有没有一节都没判定出来？那说明判据没有覆盖真实论文的标题写法
    const unclassified = parsed.sections.filter((s) => {
      const first = s.body.replace(/\s+/gu, ' ').slice(0, 70);
      return classifySection(s.heading, first).function === null;
    });
    const ratio = parsed.sections.length === 0 ? 0 : unclassified.length / parsed.sections.length;
    console.log(`\n  未判定功能的小节：${unclassified.length}/${parsed.sections.length}（${(ratio * 100).toFixed(0)}%）`);
    if (ratio > 0.5 && parsed.sections.length >= 4) {
      issues.push({
        sample: sample.title,
        issue: '功能判定覆盖率过低',
        detail: `${(ratio * 100).toFixed(0)}% 的小节无法判定功能`,
      });
    }

    /* --- 节奏指标 --- */
    const rhythm = analyseRhythm(sample.text);
    console.log('\n  全文节奏：');
    console.log(`    句数 ${rhythm.sentences.toLocaleString()} · 每 ${rhythm.judgementEveryNSentences} 句一个判断`);
    console.log(`    罗列比例 ${(rhythm.enumerationRatio * 100).toFixed(1)}% · 引用密度 ${rhythm.citationsPer100Chars}/百字`);
    console.log(`    平均句长 ${rhythm.avgSentenceLength} 字 · 长度变异 ${rhythm.lengthVariation}`);

    // 合理性检查：一篇真实论文不可能"罗列比例 100%"或"判断间隔 Infinity"
    if (rhythm.sentences === 0) {
      issues.push({ sample: sample.title, issue: '切句失败', detail: '整篇没有切出一个句子' });
    } else if (!Number.isFinite(rhythm.judgementEveryNSentences)) {
      issues.push({ sample: sample.title, issue: '判断句为零', detail: '真实论文不可能没有任何判断句' });
    } else if (rhythm.enumerationRatio > 0.6) {
      issues.push({
        sample: sample.title,
        issue: '罗列比例异常高',
        detail: `${(rhythm.enumerationRatio * 100).toFixed(0)}% 的句子被判为罗列`,
      });
    }

    /* --- 缺口 --- */
    const gapSection = parsed.sections.find((s) => classifySection(s.heading).function === 'gap')
      ?? parsed.sections.find((s) => /(gap|缺口|不足|limitation)/iu.test(s.heading));

    if (gapSection !== undefined) {
      const gap = extractGapPattern(gapSection.body);
      console.log(`\n  缺口段（来自「${clip(gapSection.heading, 40)}」）：`);
      console.log(`    三段齐全：${gap.complete ? '是' : '否'} · 硬度：${gap.hardness}`);
      console.log(`    共识 ${gap.consensusSentences.length} 句 · 不足 ${gap.insufficiencySentences.length} 句 · 价值 ${gap.valueSentences.length} 句`);
      if (gap.consensusSentences[0] !== undefined) console.log(`    共识：${clip(gap.consensusSentences[0], 88)}`);
      if (gap.insufficiencySentences[0] !== undefined) console.log(`    不足：${clip(gap.insufficiencySentences[0], 88)}`);
      if (gap.valueSentences[0] !== undefined) console.log(`    价值：${clip(gap.valueSentences[0], 88)}`);
    } else {
      console.log('\n  缺口段：未找到');
    }
  }

  /* --- 学习一篇、回测另一篇 --- */
  heading('跨论文检验：用一篇学、在另一篇上回测');
  console.log('这是最接近真实使用的场景：学 2 篇，在第 3 篇上检验。');

  if (samples.length >= 3) {
    const spec = learnRhetoric(samples.slice(0, 2));
    const target = samples[2];

    console.log(`\n学习自：${samples.slice(0, 2).map((s) => s.title).join(' + ')}`);
    console.log(`推荐结构：${spec.recommendedOutline.map((s) => s.function).join(' → ')}`);
    console.log(`节奏目标：每 ${spec.rhythmTargets.judgementEveryNSentences} 句一个判断，`
      + `罗列上限 ${(spec.rhythmTargets.enumerationRatio * 100).toFixed(1)}%`);

    const report = backtest(spec, target.text);
    console.log(`\n在【${target.title}】上回测：`);
    console.log(`  判定：${report.verdict}（${report.findings.length} 条发现）`);
    console.log(`  该文每 ${report.overall.judgementEveryNSentences} 句一个判断，`
      + `罗列 ${(report.overall.enumerationRatio * 100).toFixed(1)}%`);

    // 真实论文是"好范文"，回测它不该被判为一无是处。
    // 如果被判 needs-work 且理由荒谬，说明判据有问题。
    const fatal = report.findings.filter((f) => f.severity === 'error');
    for (const f of fatal) console.log(`  · [${f.rule}] ${f.message}`);
    if (fatal.length > 0) {
      issues.push({
        sample: target.title,
        issue: '真实论文回测被判失败',
        detail: fatal.map((f) => f.rule).join(', '),
      });
    }
  } else {
    console.log('论文不足 3 篇，跳过。');
  }

  /* --- 结论 --- */
  heading('诊断汇总');
  if (issues.length === 0) {
    console.log('在留出集上没有发现明显缺陷。');
    console.log('注意：这**不等于**判断正确，只说明没有明显崩坏。');
    console.log('正确性仍需人工核对上面的明细。');
  } else {
    console.log(`发现 ${issues.length} 处需要检查的地方：\n`);
    for (const issue of issues) {
      console.log(`· 【${issue.sample}】${issue.issue}`);
      console.log(`  ${issue.detail}`);
    }
    console.log('\n这些不是"测试失败"，是**我的判断在真实数据上可能不成立**的证据。');
  }

  // 诊断脚本不返回失败码：它产出的是人工复核材料，不是自动门禁
  console.log(`\n${line()}`);
  console.log('请人工核对上面的判定是否符合你的专业判断。');
  console.log(line());
}

main().catch((error) => {
  console.error('留出集验证异常：', error);
  process.exit(2);
});
