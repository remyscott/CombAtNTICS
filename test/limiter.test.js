// The rate limiter for repeating cues (public/js/limiter.js): shield pings and near-miss whizzes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter } from '../public/js/limiter.js';

test('gap: nothing within `gap` ms of the last one allowed', () => {
  const lim = createLimiter({ gap: 50 });
  assert.equal(lim.allow(null, 0), true);
  assert.equal(lim.allow(null, 49), false);
  assert.equal(lim.allow(null, 50), true);
});

test('keyGap: per key, other keys unaffected', () => {
  const lim = createLimiter({ keyGap: 100 });
  assert.equal(lim.allow(1, 0), true);
  assert.equal(lim.allow(1, 60), false);
  assert.equal(lim.allow(2, 60), true);
  assert.equal(lim.allow(1, 100), true);
});

test('max per window, and recent() counts it', () => {
  const lim = createLimiter({ max: 3, window: 400 });
  for (const t of [0, 10, 20]) assert.equal(lim.allow(null, t), true);
  assert.equal(lim.allow(null, 30), false);
  assert.equal(lim.recent(30), 3);
  assert.equal(lim.allow(null, 400), true, 'the first has left the window');
  assert.equal(lim.recent(400), 3);
});

test('active: at most `active` sounding at once', () => {
  const lim = createLimiter({ active: 2, activeMs: 200 });
  assert.equal(lim.allow(null, 0), true);
  assert.equal(lim.allow(null, 50), true);
  assert.equal(lim.allow(null, 100), false);
  assert.equal(lim.allow(null, 200), true, 'the first has finished');
});

test('denied calls are not counted, and reset clears everything', () => {
  const lim = createLimiter({ gap: 100, max: 2, window: 1000 });
  lim.allow(null, 0);
  for (let t = 1; t < 100; t += 10) lim.allow(null, t);
  assert.equal(lim.recent(100), 1);
  lim.reset();
  assert.equal(lim.recent(100), 0);
  assert.equal(lim.allow(null, 100), true);
});

test('a hose of requests comes out as a steady stream within every rule', () => {
  const lim = createLimiter({ gap: 70, keyGap: 110, max: 6, window: 600, active: 3, activeMs: 220 });
  const out = [];
  for (let t = 0; t < 3000; t += 16) if (lim.allow(7, t)) out.push(t);
  for (let i = 1; i < out.length; i++) assert.ok(out[i] - out[i - 1] >= 110, `gap ${out[i] - out[i - 1]}`);
  for (const t of out) assert.ok(out.filter((u) => u <= t && t - u < 600).length <= 6);
  assert.ok(out.length >= 15, `a stream, not silence: ${out.length} in 3 s`);
});
