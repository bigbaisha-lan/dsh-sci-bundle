/**
 * Research Desk · 视频适配器
 * ============================================================================
 * 功能三：社交平台视频学习。
 *
 * ## 这一层做什么
 *
 * 把一个视频链接变成**可引用的论点卡**，而不是逐字稿。
 * 具体分工：
 *
 *   video_probe.py（Python）  拿元数据、字幕、音频、关键帧
 *   本文件（Node）            把原始素材编排成论点卡结构，落进台账
 *
 * ## 为什么不把"切段落、判论点"交给模型直接做
 *
 * 模型看到 290 条字幕会失去结构感，倾向于平均分配注意力，
 * 结果产出"每五分钟总结一句"的平庸摘要。
 *
 * 所以这里先用**字幕时间轴 + 章节 + 语义转折**把视频切成段，
 * 再让模型逐段写论点卡。模型的工作从"读一万字"变成
 * "看一段 + 一帧，说清它证明了什么"——这后一件事它做得好得多。
 *
 * ## 降级阶梯（实测过每一级）
 *
 *   平台字幕 → 抽音频 → 只要画面+元数据并标注无转录
 *
 * 任何一级失败都降级。视频是波动输入，报错等于不可用。
 *
 * @module @research-desk/adapters/video
 */

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { findPython } from './pdf.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.join(HERE, '..', 'engine', 'video_probe.py');

/** 支持的平台。识别不出来时不拒绝——yt-dlp 覆盖面比我们的名单大。 */
const PLATFORM_PATTERNS = [
  { platform: 'youtube', re: /(?:youtube\.com|youtu\.be)/iu },
  { platform: 'bilibili', re: /bilibili\.com|b23\.tv/iu },
  { platform: 'douyin', re: /douyin\.com/iu },
  { platform: 'tiktok', re: /tiktok\.com/iu },
  { platform: 'x', re: /(?:^|\/\/)(?:www\.)?(?:x|twitter)\.com/iu },
  { platform: 'vimeo', re: /vimeo\.com/iu },
];

/**
 * 从 URL 判断平台。
 *
 * 判断不出来返回 null 而不是报错——很多站 yt-dlp 都支持，
 * 我们不该因为"不在名单里"就拒绝。
 */
export function platformOf(url) {
  const text = String(url ?? '');
  for (const { platform, re } of PLATFORM_PATTERNS) {
    if (re.test(text)) return platform;
  }
  return null;
}

/** 能力探测：视频链路是否可用。 */
export async function videoCapability() {
  const python = await findPython();
  const engineExists = await exists(ENGINE);

  let ytDlp = false;
  let pillow = false;
  let ffmpeg = null;

  if (python !== null) {
    const probe = await run(python, ['-c', [
      'import json,sys',
      'r={}',
      'try:\n import yt_dlp\n r["ytdlp"]=yt_dlp.version.__version__\nexcept Exception:\n r["ytdlp"]=None',
      'try:\n import PIL\n r["pillow"]=PIL.__version__\nexcept Exception:\n r["pillow"]=None',
      'try:\n import imageio_ffmpeg\n r["ffmpeg"]=imageio_ffmpeg.get_ffmpeg_exe()\nexcept Exception:\n r["ffmpeg"]=None',
      'print(json.dumps(r))',
    ].join('\n')], { timeoutMs: 30_000 });
    if (probe.ok) {
      try {
        const parsed = JSON.parse(probe.stdout.trim().split('\n').pop());
        ytDlp = parsed.ytdlp !== null;
        pillow = parsed.pillow !== null;
        ffmpeg = parsed.ffmpeg;
      } catch { /* 探测失败当作不可用 */ }
    }
  }

  return {
    available: python !== null && engineExists && ytDlp,
    python,
    engine: ENGINE,
    engineExists,
    ytDlp,
    pillow,
    ffmpeg,
    hint: python === null
      ? '需要 Python + PyMuPDF'
      : !ytDlp
        ? '需要 yt-dlp：pip install yt-dlp'
        : !engineExists
          ? `引擎缺失：${ENGINE}`
          : null,
  };
}

/**
 * 探测一个视频。
 *
 * @param {string} url
 * @param {object} [options]
 * @param {boolean} [options.frames] 是否抽帧（要论点卡就必须开）
 * @param {number} [options.maxFrames]
 * @param {boolean} [options.audio] 没有字幕时是否抽音频
 * @param {string} [options.workdir] 工作目录；缺省用临时目录
 * @returns {Promise<object>} 引擎结果
 */
export async function probeVideo(url, options = {}) {
  const python = await findPython();
  if (python === null) {
    return { ok: false, error: '没有可用的 Python（需要 PyMuPDF 与 yt-dlp）' };
  }

  const workdir = options.workdir ?? path.join(os.tmpdir(), 'research-desk-video', hashish(url));
  await fs.mkdir(workdir, { recursive: true });

  const engineOptions = {
    frames: options.frames !== false,
    maxFrames: Number.isInteger(options.maxFrames) ? options.maxFrames : 12,
    audio: options.audio !== false,
  };

  // 结果走文件，不走 stdout。
  //
  // 原因：这个引擎内部会调 yt-dlp，而 yt-dlp 的下载进度条
  // 写到 stdout 且带 \r，会污染"末行是 JSON"的约定。
  // 实测表现是：`Select-Object -Last 1` 手动测试通过，
  // 但从 Node 调用时拿到的最后一行是半截进度条，JSON 解析失败。
  const resultPath = path.join(workdir, 'probe-result.json');
  await fs.rm(resultPath, { force: true });

  const result = await run(python, [
    ENGINE, url, workdir, JSON.stringify(engineOptions), '--out', resultPath,
  ], {
    timeoutMs: options.timeoutMs ?? 600_000,
  });

  // 引擎写失败时退回看 stderr，给出可读原因
  if (!result.ok) {
    const detail = (result.stderr || result.error || '未知错误').slice(0, 400);
    return { ok: false, error: `视频探测失败：${detail}` };
  }

  let raw;
  try {
    raw = await fs.readFile(resultPath, 'utf8');
  } catch {
    return {
      ok: false,
      error: '引擎没有写出结果文件',
      stdout: result.stdout.slice(-500),
    };
  }

  try {
    const parsed = JSON.parse(raw);
    parsed.workdir = workdir;
    parsed.platform = platformOf(url);
    return parsed;
  } catch {
    return { ok: false, error: `结果文件不是合法 JSON（${raw.length} 字节）` };
  }
}

/**
 * 把字幕切成"论点段"。
 *
 * ## 为什么不能把整篇字幕丢给模型
 *
 * 290 条字幕连续看，模型会平均分配注意力，产出
 * "视频讲了神经网络的基础"这种毫无信息量的总结。
 *
 * 切成 5–8 段之后，每一段有明确的边界和长度，
 * 模型的任务变成"这一段说了什么、画面对应什么"，
 * 这是它能做好的粒度。
 *
 * ## 切分信号
 *
 *   1. 章节标记（最可靠——作者自己划的）
 *   2. 语义转折词（"接下来""关键在于""最后"）
 *   3. 时间跨度兜底（每段不超过 maxSeconds）
 *
 * @param {Array<{tStart: number, tEnd: number, text: string}>} cues
 * @param {object} [options]
 * @returns {Array<{tStart: number, tEnd: number, text: string, cueCount: number, reason: string}>}
 */
export function segmentTranscript(cues, options = {}) {
  const list = Array.isArray(cues) ? cues.filter((c) => typeof c.text === 'string' && c.text.trim() !== '') : [];
  if (list.length === 0) return [];

  const chapters = Array.isArray(options.chapters) ? options.chapters : [];
  const targetSegments = clampInt(options.targetSegments, 7, 3, 20);
  const maxSeconds = clampInt(options.maxSeconds, 300, 30, 3600);

  const TURN = /(接下来|下一步|现在我们|最后|关键在于|注意|但是|然而|所以|总之|换句话说|next|now let|finally|the key|however|but|therefore|in summary)/iu;

  const segments = [];
  let buffer = null;

  const flush = (reason) => {
    if (buffer === null || buffer.cues.length === 0) return;
    segments.push({
      tStart: round2(buffer.cues[0].tStart),
      tEnd: round2(buffer.cues[buffer.cues.length - 1].tEnd),
      text: buffer.cues.map((c) => c.text).join(' '),
      cueCount: buffer.cues.length,
      reason,
    });
    buffer = null;
  };

  for (let index = 0; index < list.length; index += 1) {
    const cue = list[index];

    if (buffer === null) {
      buffer = { cues: [cue], reason: '开始' };
      continue;
    }

    const duration = cue.tEnd - buffer.cues[0].tStart;
    const sinceLast = cue.tStart - buffer.cues[buffer.cues.length - 1].tEnd;

    // 章节边界：从这一条开始是新章节
    const atChapter = chapters.some((ch) => {
      const start = Number(ch?.start_time ?? -1);
      return start >= 0 && Math.abs(cue.tStart - start) < 2;
    });
    const atTurn = TURN.test(cue.text) && duration > 60;
    const tooLong = duration > maxSeconds;
    // 长静默（>8 秒无字幕）通常意味着一个视觉段落结束
    const longGap = sinceLast > 8;

    if (atChapter || atTurn || tooLong || longGap) {
      flush(atChapter ? '章节边界' : atTurn ? '语义转折' : tooLong ? '时长上限' : '长静默');
      buffer = { cues: [cue], reason: '开始' };
      continue;
    }
    buffer.cues.push(cue);
  }
  flush('结束');

  // ---- 段数校正 ----
  //
  // 上面只按"转折/章节/时长"切，一段平铺直叙的视频可能只切出 2 段。
  // 但论点卡需要 5–8 段才有阅读价值：2 段等于没切。
  //
  // 实测踩过：600 秒的连续字幕，maxSeconds=300，结果只得到 2 段。
  //
  // 所以补一步：段数不足时，把最长的段按时间对半拆开，
  // 直到达到目标下限。拆点是**该段内最接近中点的字幕边界**，
  // 不硬切一条字幕，否则会切断句子。
  const minSegments = Math.max(3, Math.floor(targetSegments * 0.6));
  while (segments.length < minSegments) {
    const longest = segments.reduce(
      (best, seg, index) => (seg.tEnd - seg.tStart > (segments[best].tEnd - segments[best].tStart) ? index : best),
      0,
    );
    const span = segments[longest].tEnd - segments[longest].tStart;
    if (span <= 20) break; // 已经短到不该再拆

    const midpoint = segments[longest].tStart + span / 2;
    // 找到最接近中点的字幕索引
    let splitAt = -1;
    let bestDelta = Infinity;
    for (let i = 0; i < list.length; i += 1) {
      const delta = Math.abs(list[i].tStart - midpoint);
      if (delta < bestDelta) {
        bestDelta = delta;
        splitAt = i;
      }
    }
    if (splitAt <= 0) break;

    // 用字幕边界重建这两半
    const leftCues = list.filter((c) => c.tEnd <= list[splitAt].tStart + 0.001
      && c.tStart >= segments[longest].tStart && c.tEnd <= segments[longest].tEnd);
    const rightCues = list.filter((c) => c.tStart >= list[splitAt].tStart
      && c.tStart <= segments[longest].tEnd);
    if (leftCues.length === 0 || rightCues.length === 0) break;

    const rebuilt = [
      {
        tStart: round2(leftCues[0].tStart),
        tEnd: round2(leftCues[leftCues.length - 1].tEnd),
        text: leftCues.map((c) => c.text).join(' '),
        cueCount: leftCues.length,
        reason: '对半拆分',
      },
      {
        tStart: round2(rightCues[0].tStart),
        tEnd: round2(rightCues[rightCues.length - 1].tEnd),
        text: rightCues.map((c) => c.text).join(' '),
        cueCount: rightCues.length,
        reason: '对半拆分',
      },
    ];
    segments.splice(longest, 1, ...rebuilt);

    // 防止死循环：段数必须真的增加
    if (segments.length <= minSegments - 1 && rebuilt.length === 0) break;
  }

  // 段数太多时合并相邻的短段，目标是 targetSegments 附近
  while (segments.length > targetSegments * 1.6) {
    let smallest = 0;
    for (let i = 1; i < segments.length - 1; i += 1) {
      if (segments[i].text.length < segments[smallest].text.length) smallest = i;
    }
    const target = smallest;
    const next = segments[target + 1] ?? segments[target - 1];
    if (next === undefined) break;
    const merged = target < segments.length - 1
      ? {
        tStart: segments[target].tStart,
        tEnd: segments[target + 1].tEnd,
        text: `${segments[target].text} ${segments[target + 1].text}`,
        cueCount: segments[target].cueCount + segments[target + 1].cueCount,
        reason: '合并短段',
      }
      : null;
    if (merged === null) break;
    segments.splice(target, 2, merged);
  }

  return segments;
}

/**
 * 给每一段配帧。
 *
 * 规则：段内时间范围内如果有帧，取**最靠近段首**的那一帧；
 * 没有就取段前最后一帧。取不到就留空——**不硬塞一张不相干的图**。
 */
export function attachFrames(segments, frames) {
  const usable = (Array.isArray(frames) ? frames : []).filter((f) => f?.skipped !== true && typeof f.t === 'number');
  return segments.map((segment) => {
    const inside = usable.filter((f) => f.t >= segment.tStart && f.t <= segment.tEnd);
    if (inside.length > 0) {
      return { ...segment, frame: inside[0], frameCount: inside.length };
    }
    const before = usable.filter((f) => f.t < segment.tStart).pop();
    return { ...segment, frame: before ?? null, frameCount: 0 };
  });
}

/**
 * 把探测结果转成台账的素材包。
 *
 * 这里**不生成论点**——论点必须由模型逐段读内容后写。
 * 这个函数只负责把"读之前知道的东西"整理好：
 * 来源元数据、分段、每段的帧、以及时间戳定位符。
 *
 * @returns {object} 可以直接交给模型的素材包
 */
export function toVideoPack(probe, options = {}) {
  if (probe?.ok !== true) {
    return { ok: false, error: probe?.error ?? '探测失败' };
  }

  const meta = probe.meta ?? {};
  const cues = probe.transcript?.cues ?? [];
  const segments = attachFrames(
    segmentTranscript(cues, { chapters: meta.chapters, targetSegments: options.targetSegments }),
    probe.frames,
  );

  return {
    ok: true,
    source: {
      kind: 'video',
      title: meta.title ?? '(untitled video)',
      identifiers: {
        platform: probe.platform ?? 'unknown',
        url: meta.webpageUrl ?? probe.url,
        durationSec: Number.isFinite(meta.duration) ? Math.round(meta.duration) : undefined,
      },
      meta: {
        authors: meta.uploader ? [meta.uploader] : [],
        year: parseYear(meta.uploadDate),
        venue: meta.extractor ?? null,
      },
    },
    /** 转录是否可用，以及它的质量说明 */
    transcript: {
      available: probe.transcript?.available === true,
      language: probe.transcript?.language ?? null,
      automatic: probe.transcript?.automatic === true,
      note: probe.transcript?.note ?? null,
      degradation: probe.degradation,
    },
    segments: segments.map((segment) => ({
      tStart: segment.tStart,
      tEnd: segment.tEnd,
      text: segment.text,
      reason: segment.reason,
      cueCount: segment.cueCount,
      /** locator 直接给出来，落台账时不用再算 */
      locator: { kind: 'timestamp', tStart: segment.tStart, tEnd: segment.tEnd },
      frame: segment.frame === null ? null : {
        file: segment.frame.file,
        t: segment.frame.t,
        reason: segment.frame.reason,
      },
    })),
    stats: {
      segments: segments.length,
      cues: cues.length,
      frames: (probe.frames ?? []).filter((f) => f?.skipped !== true).length,
      skippedFrames: (probe.frames ?? []).filter((f) => f?.skipped === true).length,
    },
  };
}

/* ==========================================================================
 * 工具
 * ========================================================================== */

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

const round2 = (n) => Math.round(n * 100) / 100;

function parseYear(uploadDate) {
  if (typeof uploadDate !== 'string') return null;
  const match = /^(\d{4})/u.exec(uploadDate);
  return match === null ? null : Number.parseInt(match[1], 10);
}

function hashish(text) {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) {
    h = (h * 31 + text.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

async function exists(p) {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

function run(command, args, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    let child;
    try {
      child = spawn(command, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
    } catch (error) {
      finish({ ok: false, error: String(error?.message ?? error) });
      return;
    }

    const out = [];
    const err = [];
    child.stdout?.on('data', (c) => out.push(c));
    child.stderr?.on('data', (c) => err.push(c));

    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* 已退出 */ }
      finish({ ok: false, error: `超时（${timeoutMs}ms）` });
    }, timeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      finish({ ok: false, error: String(error?.message ?? error) });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      finish({
        ok: code === 0,
        code,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8').slice(0, 2000),
      });
    });
  });
}
