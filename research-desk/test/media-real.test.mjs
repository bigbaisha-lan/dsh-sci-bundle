// Optional real-ffmpeg check for the frame artifact path. Skipped unless RD_MEDIA_REAL=1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { findBinaries, frameStatsAt, frameGate } from '../src/adapters/media.js';

const ENABLED = process.env.RD_MEDIA_REAL === '1';
const SKIP = ENABLED ? false : 'set RD_MEDIA_REAL=1 to run real ffmpeg frame-artifact check';

test('real ffmpeg: extracted frame is saved as a viewable non-empty JPEG and stats still gate it', { skip: SKIP }, async (t) => {
  const bins = await findBinaries();
  if (!bins.ffmpeg) return t.skip('ffmpeg not found');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'rd-frame-real-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  const video = path.join(dir, 'testsrc.mp4');
  const gen = spawnSync(bins.ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=5', '-t', '4',
    '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', video,
  ], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(gen.status, 0, gen.stderr);
  const framePath = path.join(dir, '.desk', 'rd-video', 'frames', 'abc', 'frame-3.000.jpg');
  const st = await frameStatsAt(bins.ffmpeg, video, 3, { timeoutMs: 20000, framePath });
  assert.equal(st.ok, true, st.detail);
  assert.equal(st.framePath, framePath);
  assert.ok(st.std > 8 && st.centerStd > 0);
  assert.equal(frameGate({ t: 3, std: st.std, centerStd: st.centerStd }).accepted, true);
  const bytes = fs.readFileSync(framePath);
  assert.ok(bytes.length > 1000, `saved JPEG unexpectedly small: ${bytes.length}`);
  assert.equal(bytes[0], 0xff);
  assert.equal(bytes[1], 0xd8);
  assert.equal(bytes.at(-2), 0xff);
  assert.equal(bytes.at(-1), 0xd9);
  t.diagnostic(JSON.stringify({ videoBytes: fs.statSync(video).size, frameBytes: bytes.length, std: st.std, centerStd: st.centerStd }));
});
