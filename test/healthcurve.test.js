// The health bar's width mapping (public/js/ui/healthcurve.js): monotonic, honest at the ends, generous when low.
import test from 'node:test';
import assert from 'node:assert/strict';
import { barFill, barTickPositions } from '../public/js/ui/healthcurve.js';

test('ends are exact and out-of-range input is clamped', () => {
  assert.equal(barFill(0), 0);
  assert.equal(barFill(1), 1);
  assert.equal(barFill(-0.5), 0);
  assert.equal(barFill(3), 1);
  assert.equal(barFill(NaN), 0);
});

test('monotonic and never below the straight line', () => {
  let last = -1;
  for (let i = 0; i <= 1000; i++) {
    const f = i / 1000, w = barFill(f);
    assert.ok(w >= last, `not monotonic at ${f}`);
    assert.ok(w >= f - 1e-12, `below linear at ${f}`);
    last = w;
  }
});

test('the last quarter of health takes about 40% of the bar', () => {
  const w = barFill(0.25);
  assert.ok(w > 0.37 && w < 0.43, String(w));
  assert.ok(barFill(0.05) > 0.1);
});

test('ticks spread out toward the empty end', () => {
  const [a, b, c] = barTickPositions();
  assert.ok(a < b && b < c && c < 1);
  assert.ok(a - 0 > b - a && b - a > c - b && c - b > 1 - c);
});
