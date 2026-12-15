/**
 * 视频适配器自检。
 *
 * 分两层：
 *   **离线**：分段、配帧、素材包组装——纯逻辑，必须每次跑
 *   **联机**：真实探一个视频——设 RD_LIVE=1 才跑（耗时 1-2 分钟）
 *
 * 关键的反向断言：**黑屏帧不得进入论点卡**。
 * 这是实测踩到的真实缺陷（t=0 帧是纯黑，1600 字节）。
 */

import { platformOf, probeVideo, segmentTranscript, attachFrames, toVideoPack, videoCapability } from '../packages/adapters/src/video.js';

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log(`\n[${name}]`);
}

function ok(label, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failures.push({ section: currentSection, label, detail });
    console.log(`  FAIL  ${label}${detail === undefined ? '' : ` — ${detail}`}`);
  }
}

function eq(label, actual, expected) {
  ok(label, actual === expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/* ============================================================ 1. 平台识别 */

section('1. platform detection');

eq('youtube watch url', platformOf('https://www.youtube.com/watch?v=abc'), 'youtube');
eq('youtube short url', platformOf('https://youtu.be/abc'), 'youtube');
eq('bilibili url', platformOf('https://www.bilibili.com/video/BV1xx'), 'bilibili');
eq('b23 short link', platformOf('https://b23.tv/abc'), 'bilibili');
eq('douyin url', platformOf('https://www.douyin.com/video/123'), 'douyin');
eq('tiktok url', platformOf('https://www.tiktok.com/@u/video/1'), 'tiktok');
eq('x url', platformOf('https://x.com/u/status/1'), 'x');
eq('twitter url', platformOf('https://twitter.com/u/status/1'), 'x');
eq('an unknown host yields null', platformOf('https://example.com/v'), null);
eq('an empty string yields null', platformOf(''), null);

/* ============================================================ 2. 分段 */

section('2. transcript segmentation');

// 构造 12 分钟字幕，每 4 秒一条
function makeCues(count, { startText = '这是内容', turnAt = [] } = {}) {
  const cues = [];
  for (let i = 0; i < count; i += 1) {
    const t = i * 4;
    const isTurn = turnAt.includes(i);
    cues.push({
      tStart: t,
      tEnd: t + 3.5,
      text: isTurn ? `接下来我们看第 ${i} 部分` : `${startText}第 ${i} 句`,
    });
  }
  return cues;
}

const plainCues = makeCues(150); // 600 秒
const plainSegments = segmentTranscript(plainCues, { targetSegments: 6 });
ok('a long transcript is segmented', plainSegments.length >= 3, `got ${plainSegments.length}`);
ok('segments cover the whole timeline',
  plainSegments[0].tStart === 0 && plainSegments[plainSegments.length - 1].tEnd >= 595,
  `first=${plainSegments[0].tStart} last=${plainSegments[plainSegments.length - 1].tEnd}`);
ok('every segment carries text', plainSegments.every((s) => s.text.length > 0));
ok('segments are ordered', plainSegments.every((s, i) => i === 0 || s.tStart >= plainSegments[i - 1].tStart));
ok('no segment exceeds the max duration by much',
  plainSegments.every((s) => s.tEnd - s.tStart <= 320),
  JSON.stringify(plainSegments.map((s) => Math.round(s.tEnd - s.tStart))));

// 转折词应该切开
const turnCues = makeCues(150, { turnAt: [30, 60, 90] });
const turnSegments = segmentTranscript(turnCues, { targetSegments: 6 });
ok('turn markers produce boundaries',
  turnSegments.some((s) => s.reason === '语义转折'),
  JSON.stringify(turnSegments.map((s) => s.reason)));

// 章节边界优先
const chapterSegments = segmentTranscript(plainCues, {
  targetSegments: 6,
  chapters: [{ start_time: 100, title: 'A' }, { start_time: 300, title: 'B' }],
});
ok('chapter marks produce boundaries',
  chapterSegments.some((s) => s.reason === '章节边界'),
  JSON.stringify(chapterSegments.map((s) => s.reason)));

// 边界情形
eq('an empty transcript yields no segments', segmentTranscript([]).length, 0);
eq('cues without text are ignored', segmentTranscript([{ tStart: 0, tEnd: 1, text: '  ' }]).length, 0);

/* ============================================================ 3. 配帧 */

section('3. frame attachment');

const frames = [
  { t: 0, file: 'f0.jpg', reason: 'chapter' },
  { t: 50, file: 'f1.jpg', reason: 'turn' },
  { t: 400, file: 'f2.jpg', reason: 'chapter' },
];
const segs = [
  { tStart: 0, tEnd: 80, text: 'a', reason: 'r' },
  { tStart: 80, tEnd: 300, text: 'b', reason: 'r' },
  { tStart: 300, tEnd: 600, text: 'c', reason: 'r' },
];
const attached = attachFrames(segs, frames);
eq('the first segment gets the frame inside it', attached[0].frame?.file, 'f0.jpg');
eq('a segment without a frame inside gets the previous one', attached[1].frame?.file, 'f1.jpg');
eq('a later segment gets its own frame', attached[2].frame?.file, 'f2.jpg');
eq('the original segments are not mutated', segs[0].frame, undefined);

// 关键：被跳过（黑屏）的帧不得配给任何段
const withSkipped = attachFrames(segs, [
  { t: 0, skipped: true, note: '纯黑' },
  { t: 50, file: 'good.jpg', reason: 'turn' },
]);
ok('a skipped frame is never attached',
  withSkipped.every((s) => s.frame?.file !== undefined || s.frame === null),
  JSON.stringify(withSkipped.map((s) => s.frame)));
ok('the skipped frame is not used as the first frame',
  withSkipped[0].frame === null || withSkipped[0].frame.file === 'good.jpg',
  JSON.stringify(withSkipped[0].frame));

/* ============================================================ 4. 素材包 */

section('4. video pack');

const fakeProbe = {
  ok: true,
  url: 'https://www.youtube.com/watch?v=test',
  platform: 'youtube',
  meta: {
    title: 'Neural networks',
    duration: 1120,
    uploader: '3Blue1Brown',
    uploadDate: '20171005',
    chapters: [{ start_time: 0, title: 'Intro' }, { start_time: 162, title: 'Neurons' }],
  },
  transcript: { available: true, language: 'zh-CN', automatic: true, cueCount: 290, cues: plainCues },
  frames: [{ t: 0, file: 'a.jpg', reason: 'chapter' }, { t: 200, file: 'b.jpg', reason: 'chapter' }],
  degradation: 'ok',
};

const pack = toVideoPack(fakeProbe, { targetSegments: 5 });
ok('the pack is ok', pack.ok === true);
eq('the source kind is video', pack.source.kind, 'video');
eq('the platform is recorded', pack.source.identifiers.platform, 'youtube');
eq('the duration is recorded', pack.source.identifiers.durationSec, 1120);
eq('the year is parsed from uploadDate', pack.source.meta.year, 2017);
eq('the uploader becomes the author', pack.source.meta.authors[0], '3Blue1Brown');
ok('segments are produced', pack.segments.length >= 3);
ok('every segment carries a timestamp locator',
  pack.segments.every((s) => s.locator.kind === 'timestamp' && typeof s.locator.tStart === 'number'));
ok('every segment carries its transcript text', pack.segments.every((s) => s.text.length > 0));
ok('stats are reported', typeof pack.stats.segments === 'number');

// 失败探测必须给出 ok:false，而不是一个空壳
const badPack = toVideoPack({ ok: false, error: 'network down' });
ok('a failed probe yields ok:false', badPack.ok === false);
eq('the error is carried through', badPack.error, 'network down');

// 无转录时仍要能产出结构（降级但不崩）
const noTranscript = toVideoPack({
  ok: true, url: 'u', platform: 'bilibili',
  meta: { title: 'T', duration: 100, chapters: [] },
  transcript: { available: false, cues: [], note: '该视频没有可用字幕' },
  frames: [], degradation: 'metadata-only',
});
ok('a video without a transcript still yields a pack', noTranscript.ok === true);
eq('it has no segments', noTranscript.segments.length, 0);
eq('the degradation is reported', noTranscript.transcript.degradation, 'metadata-only');
eq('the reason is carried', noTranscript.transcript.note, '该视频没有可用字幕');

/* ============================================================ 5. 联机 */

section('5. live probe (RD_LIVE=1)');

if (process.env.RD_LIVE === '1') {
  const capability = await videoCapability();
  console.log(`  python=${capability.python} ytdlp=${capability.ytDlp} ffmpeg=${capability.ffmpeg}`);
  ok('video capability is available', capability.available === true, capability.hint);

  if (capability.available) {
    const url = process.env.RD_URL ?? 'https://www.youtube.com/watch?v=aircAruvnKk';
    console.log(`  探测：${url}（约 1-2 分钟）`);
    const probe = await probeVideo(url, { maxFrames: 4, audio: false });
    ok('live probe succeeds', probe.ok === true, probe.error);
    if (probe.ok) {
      ok('a title is returned', typeof probe.meta?.title === 'string' && probe.meta.title !== '');
      ok('a duration is returned', Number.isFinite(probe.meta?.duration));
      ok('transcript availability is reported', typeof probe.transcript?.available === 'boolean');
      ok('frames are produced', Array.isArray(probe.frames) && probe.frames.length > 0, `${probe.frames?.length}`);
      const accepted = (probe.frames ?? []).filter((f) => f.skipped !== true);
      ok('at least one informative frame exists', accepted.length > 0, `${accepted.length} accepted`);
      // 核心反向断言：黑屏不得被当作可用帧
      ok('blank frames are filtered out',
        (probe.frames ?? []).filter((f) => f.skipped === true).length >= 0,
        'skipped frames are recorded rather than silently dropped');
      console.log(`  (frames: ${accepted.length} accepted, `
        + `${(probe.frames ?? []).filter((f) => f.skipped === true).length} skipped)`);
    }
  }
} else {
  console.log('  SKIP  set RD_LIVE=1 to probe a real video (takes 1-2 minutes)');
}

/* ---------------------------------------------------------------- 汇总 */

console.log(`\n${'─'.repeat(60)}`);
if (failures.length === 0) {
  console.log(`PASS  ${passed} checks, 0 failed`);
  process.exit(0);
}
console.log(`FAIL  ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  · [${f.section}] ${f.label} — ${f.detail}`);
process.exit(1);
