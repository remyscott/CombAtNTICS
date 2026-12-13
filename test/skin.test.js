// The page skin (public/js/ui/skin.js): its pure half, run on the real texture bakers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SKINS, bakeSkin, wrapTile, setLevel, tileSize } from '../public/js/ui/skin.js';

const luma = (d, j) => 0.2126 * d[j] + 0.7152 * d[j + 1] + 0.0722 * d[j + 2];
const mean = (d) => { let s = 0; for (let j = 0; j < d.length; j += 4) s += luma(d, j); return s / (d.length / 4); };

test('every skin bakes to an opaque tile at its level', () => {
  for (const skin of SKINS) {
    const t = bakeSkin(skin, 96);
    const side = skin.kind === 'tile' ? 144 : 96;
    assert.equal(t.w, side, skin.name);
    assert.equal(t.h, side, skin.name);
    assert.equal(t.data.length, side * side * 4, skin.name);
    for (let j = 3; j < t.data.length; j += 4) assert.equal(t.data[j], 255, `${skin.name} is opaque`);
    assert.ok(Math.abs(mean(t.data) - skin.level) < skin.level * 0.12 + 2, `${skin.name}: mean ${mean(t.data).toFixed(1)} near ${skin.level}`);
  }
});

test('panel faces stay dark enough for body text', () => {
  // --tx3 (#8d9695) needs 4.5:1: a background luminance of about 43/255 or less. Allow a stray bright pixel in a hundred.
  for (const name of ['plate', 'wall']) {
    const t = bakeSkin(SKINS.find((s) => s.name === name), 96);
    const l = [];
    for (let j = 0; j < t.data.length; j += 4) l.push(luma(t.data, j));
    l.sort((a, b) => a - b);
    assert.ok(l[Math.floor(l.length * 0.99)] <= 43, `${name}: 99th percentile ${l[Math.floor(l.length * 0.99)].toFixed(1)}`);
  }
});

test('a wrapped sheet repeats without a seam', () => {
  // A ramp is the worst case: its two ends are as far apart as can be.
  const full = 40, size = 32, src = new Uint8ClampedArray(full * full * 4);
  for (let y = 0; y < full; y++) for (let x = 0; x < full; x++) src.fill(x * 6, (y * full + x) * 4, (y * full + x) * 4 + 3);
  const out = wrapTile(src, full, size);
  const at = (x, y) => out[(y * size + x) * 4];
  assert.equal(at(0, 5), src[(5 * full + size) * 4], 'the first column continues from the last');
  assert.ok(Math.abs(at(0, 5) - at(size - 1, 5)) <= 6, 'one step across the wrap');
  assert.equal(at(size - 1, 5), (size - 1) * 6, 'outside the lap the sheet is untouched');
});

test('setLevel scales to the level and keeps black black', () => {
  const d = new Uint8ClampedArray([10, 10, 10, 255, 30, 30, 30, 255, 0, 0, 0, 255]);
  setLevel(d, 40);
  assert.ok(Math.abs(mean(d) - 40) < 1.5);
  assert.equal(d[8], 0);
});

test('tile size follows the root font size and pixel ratio, capped', () => {
  assert.equal(tileSize(14, 1), 96);
  assert.equal(tileSize(16, 1), 128);
  assert.equal(tileSize(16, 2), 192);
  assert.equal(tileSize(34, 3), 192);
});
