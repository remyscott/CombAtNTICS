// The Ultra graphics gate (public/js/render/bench.js): what a window of frame times passes, and what the gate does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, createBench, BENCH } from '../public/js/render/bench.js';

const steady = (ms, n = BENCH.FRAMES) => Array.from({ length: n }, () => ms);

test('a steady 60 Hz passes; 30 Hz, a long tail of slow frames and dropped frames do not', () => {
  assert.equal(judge(steady(16.7)).ok, true);
  assert.equal(judge(steady(33.3)).ok, false);
  assert.equal(judge(steady(16.7).map((d, i) => (i % 10 === 0 ? 30 : d))).ok, false);   // one frame in ten late
  assert.equal(judge(steady(16.7).map((d, i) => (i % 100 === 0 ? 34 : d))).ok, true);   // one in a hundred is not
  assert.equal(judge([]).ok, false);
});

function rig(quality, picked) {
  const v = { quality, qualityPicked: picked, ultraBench: null }, said = [];
  const settings = { get: (k) => v[k], set: (k, x) => { v[k] = x; } };
  const bench = createBench({ settings, say: (t) => said.push(t), doc: { hidden: false, hasFocus: () => true } });
  const run = (ms, windows) => { for (let i = 0; i < BENCH.WARMUP + BENCH.FRAMES * windows; i++) bench.frame(ms); };
  return { v, said, run, bench };
}

test('High never chosen by hand turns into Ultra after good windows, and says so; a chosen High is left alone', () => {
  const a = rig('high', false);
  a.run(16.7, BENCH.PASSES);
  assert.equal(a.v.quality, 'ultra');
  assert.equal(a.said.length, 1);
  assert.equal(a.v.ultraBench.ok, true);
  const b = rig('high', true);
  b.run(16.7, 4);
  assert.equal(b.v.quality, 'high');
  const c = rig('low', false);
  c.run(16.7, 4);
  assert.equal(c.v.quality, 'low');
});

test('Ultra that drops frames goes back to High, unless the player chose it: then one warning', () => {
  const a = rig('ultra', false);
  a.run(40, BENCH.FAILS);
  assert.equal(a.v.quality, 'high');
  const b = rig('ultra', true);
  b.run(40, BENCH.FAILS * 3);
  assert.equal(b.v.quality, 'ultra');
  assert.equal(b.said.length, 1);
});

test('frames in a hidden or unfocused page are not counted', () => {
  const v = { quality: 'high', qualityPicked: false, ultraBench: null };
  const bench = createBench({ settings: { get: (k) => v[k], set: (k, x) => { v[k] = x; } }, doc: { hidden: true, hasFocus: () => false } });
  for (let i = 0; i < 5000; i++) bench.frame(16.7);
  assert.equal(v.quality, 'high');
  assert.equal(v.ultraBench, null);
});
