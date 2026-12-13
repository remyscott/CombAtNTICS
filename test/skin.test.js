// The page skin (public/js/ui/skin.js): its pure half, run on the real texture bakers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

// ---- the theme's contrast, from the tokens in css/base.css and the tiles as baked ----
const css = readFileSync(new URL('../public/css/base.css', import.meta.url), 'utf8');
const token = (name) => {
  const m = css.match(new RegExp(`\\n\\s*--${name}:\\s*([^;]+);`));
  assert.ok(m, `base.css defines --${name}`);
  return m[1].trim();
};
const hex = (v) => { assert.match(v, /^#[0-9a-f]{6}$/i, v); return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)); };
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const relLum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const over = (c, top, a) => c.map((v, i) => v + (top[i] - v) * a);   // `top` at alpha a over c
/** The mean colour of a baked tile and its lightest region (the mean of its brightest 1% of pixels). */
function tones(name) {
  const t = bakeSkin(SKINS.find((s) => s.name === name), 128);
  const px = [];
  for (let j = 0; j < t.data.length; j += 4) px.push([t.data[j], t.data[j + 1], t.data[j + 2]]);
  const avg = (list) => [0, 1, 2].map((c) => list.reduce((s, p) => s + p[c], 0) / list.length);
  px.sort((a, b) => relLum(a) - relLum(b));
  return { mean: avg(px), light: avg(px.slice(Math.floor(px.length * 0.99))), px };
}
// Each surface as the page paints it: the tile under whatever static light base.css lays over it.
function surfaces() {
  const WHITE = [255, 255, 255];
  const lit1 = Number(token('lit-1')), lit2 = Number(token('lit-2'));
  assert.ok(lit1 > 0 && lit1 < 0.2 && lit2 > 0 && lit2 < 0.3, 'the --lit-* tokens are plain alphas');
  const pool = token('surf-wall').match(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/);   // the pool of light on the wall
  const wash = token('surf-2').match(/rgba\((\d+), (\d+), (\d+), var\(--lit-2\)\), rgba\(\d+, \d+, \d+, ([\d.]+)\)/);   // the strap's wash: --lit-2 at the top, this at the bottom
  assert.ok(pool && wash, 'the wall and strap recipes are in the form this test reads');
  const wall = tones('wall'), plate = tones('plate'), steel = tones('steel');
  const washRgb = wash.slice(1, 4).map(Number);
  return {
    wall: { mean: wall.mean, light: over(wall.light, pool.slice(1, 4).map(Number), Number(pool[4])) },
    panel: { mean: plate.mean, light: over(plate.light, WHITE, lit1) },
    strap: { mean: over(plate.mean, washRgb, (lit2 + Number(wash[4])) / 2), light: over(plate.light, washRgb, lit2) },
    key: { mean: steel.mean, light: steel.light },
  };
}

test('text keeps its contrast on every surface, at the mean and at the lightest part', () => {
  const tx = hex(token('tx')), tx2 = hex(token('tx2')), tx3 = hex(token('tx3'));
  const s = surfaces();
  for (const [name, tone] of Object.entries(s)) {
    for (const [where, c] of Object.entries(tone)) {
      if (process.env.SKIN_REPORT) console.log(name, where, c.map(Math.round).join(','), 'tx', ratio(tx, c).toFixed(2), 'tx2', ratio(tx2, c).toFixed(2), 'tx3', ratio(tx3, c).toFixed(2));
      assert.ok(ratio(tx2, c) >= 7, `--tx2 on ${name} (${where}): ${ratio(tx2, c).toFixed(2)}`);
      assert.ok(ratio(tx3, c) >= 4.5, `--tx3 on ${name} (${where}): ${ratio(tx3, c).toFixed(2)}`);
    }
  }
  for (const where of ['mean', 'light']) {
    assert.ok(ratio(tx, s.panel[where]) >= 12, `--tx on panel (${where}): ${ratio(tx, s.panel[where]).toFixed(2)}`);
    assert.ok(ratio(tx, s.wall[where]) >= 12, `--tx on wall (${where}): ${ratio(tx, s.wall[where]).toFixed(2)}`);
  }
  // The accents are read as text too (figures on a panel, a lit label): 4.5:1 on a panel, even where it is lit.
  for (const name of ['hot', 'amber', 'cold', 'ok', 'bad']) {
    assert.ok(ratio(hex(token(name)), s.panel.light) >= 4.5, `--${name} on panel: ${ratio(hex(token(name)), s.panel.light).toFixed(2)}`);
  }
  assert.ok(ratio(hex(token('amber')), hex(token('well'))) >= 9, 'phosphor on the well');
});

test('wall, panel, strap and key are four distinct steps of tone', () => {
  const s = surfaces();
  const order = ['wall', 'panel', 'strap', 'key'];
  for (let i = 1; i < order.length; i++) {
    const r = ratio(s[order[i]].mean, s[order[i - 1]].mean);
    assert.ok(relLum(s[order[i]].mean) > relLum(s[order[i - 1]].mean) && r >= 1.15, `${order[i]} over ${order[i - 1]}: ${r.toFixed(2)}`);
    // No overlap: the lightest part of one tier is still darker than the next tier's mean.
    assert.ok(relLum(s[order[i - 1]].light) < relLum(s[order[i]].mean), `${order[i - 1]} never reaches ${order[i]}`);
  }
});

test('the metal is clean: no rust, a grain too faint to show its repeat, flat fallbacks that match', () => {
  for (const skin of SKINS) assert.ok(!skin.finish.rust, `${skin.name} has no rust`);
  for (const [name, flat] of [['wall', 'bg'], ['plate', 's1'], ['steel', 's3']]) {
    const t = tones(name);
    const dark = relLum(t.px[Math.floor(t.px.length * 0.01)]), light = relLum(t.px[Math.floor(t.px.length * 0.99)]);
    assert.ok((light + 0.05) / (dark + 0.05) < 1.12, `${name}: grain spans ${((light + 0.05) / (dark + 0.05)).toFixed(3)}`);
    for (const p of t.px) assert.ok(p[0] <= p[2] + 2, `${name}: no warm (rust) pixel`);   // gunmetal: red never leads blue
    assert.ok(ratio(t.mean, hex(token(flat))) < 1.06, `--${flat} is the flat colour of ${name}: ${ratio(t.mean, hex(token(flat))).toFixed(3)}`);
  }
});

test('controls do not scale with the window', () => {
  const root = css.match(/\nhtml \{ font-size: ([^;]+); \}/);
  assert.ok(root && /^\d+px$/.test(root[1]), 'the root font size is a fixed pixel size');
  assert.ok(!/font-size:[^;]*\d(vw|vh|vmin|vmax)/.test(css), 'no font size in base.css follows the viewport');
  for (const name of ['ctl-h', 'ctl-h-lg', 'ctl-max', 'input-max', 'page-max', 'col-max']) assert.match(token(name), /^[\d.]+rem$/, name);
  assert.match(css, /\.btn \{[^}]*max-width: var\(--ctl-max\)/, 'a key has a widest size');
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
  assert.equal(tileSize(18, 1), 128);
  assert.equal(tileSize(16, 2), 192);
  assert.equal(tileSize(34, 3), 192);
});
