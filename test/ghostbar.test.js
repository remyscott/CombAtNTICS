import test from 'node:test';
import assert from 'node:assert/strict';
import { ghostBar, GHOST_HOLD_MS, GHOST_FLASH_MS } from '../public/js/ghostbar.js';

test('ghost bar: a loss stays behind, flashes, holds, then drains to the value', () => {
  const g = ghostBar();
  g.update(1, 0);
  let r = g.update(0.6, 16);
  assert.equal(r.ghost, 1);
  assert.equal(r.flash, 1);
  for (let t = 32; t <= 16 + GHOST_HOLD_MS; t += 16) r = g.update(0.6, t);
  assert.equal(r.ghost, 1, 'held');
  assert.ok(16 + GHOST_FLASH_MS < GHOST_HOLD_MS && r.flash === 0, 'flash over');
  for (let t = 16 + GHOST_HOLD_MS; t <= 2000; t += 16) r = g.update(0.6, t);
  assert.equal(r.ghost, 0.6, 'drained');
});

test('ghost bar: healing moves the ghost up with the bar, and a new hit restarts the hold', () => {
  const g = ghostBar();
  g.update(0.5, 0);
  assert.equal(g.update(0.8, 16).ghost, 0.8);
  g.update(0.7, 32);
  for (let t = 48; t < 400; t += 16) g.update(0.7, t);
  const r = g.update(0.4, 400);
  assert.equal(r.ghost, 0.8);
  assert.equal(r.flash, 1);
});

test('hull warning: none when healthy, yellow around half, red and pulsing when low', async () => {
  const { hullWarning, WARN_COLOR, LOW_COLOR } = await import('../public/js/ghostbar.js');
  assert.equal(hullWarning(0.9, 0), null);
  assert.equal(hullWarning(0.4, 0).color, WARN_COLOR);
  assert.equal(hullWarning(0.4, 0).alpha, 1);
  assert.equal(hullWarning(0.1, 0).color, LOW_COLOR);
  const alphas = [0, 100, 200, 300].map((t) => hullWarning(0.1, t).alpha);
  assert.ok(Math.max(...alphas) - Math.min(...alphas) > 0.3, 'pulses');
});
