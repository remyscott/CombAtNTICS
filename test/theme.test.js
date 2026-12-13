// The site's theme (public/css/base.css): text and the accent keep their contrast on every surface, the surfaces are
// distinct steps of value, and controls scale with the screen only within bounds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/css/base.css', import.meta.url), 'utf8');
const token = (name) => {
  const m = css.match(new RegExp(`\\n\\s*--${name}:\\s*([^;]+);`));
  assert.ok(m, `base.css defines --${name}`);
  return m[1].trim();
};
const hex = (name) => {
  let v = token(name);
  if (/^#[0-9a-f]{3}$/i.test(v)) v = `#${[...v.slice(1)].map((c) => c + c).join('')}`;
  assert.match(v, /^#[0-9a-f]{6}$/i, `--${name} is a plain colour: ${v}`);
  return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
};
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const SURFACES = ['bg', 's1', 's2', 's3', 's4', 'well', 'sel-face'];

test('text keeps WCAG AA contrast on every surface', () => {
  for (const s of SURFACES) {
    const bg = hex(s);
    assert.ok(ratio(hex('tx'), bg) >= 11, `--tx on --${s}: ${ratio(hex('tx'), bg).toFixed(2)}`);
    assert.ok(ratio(hex('tx2'), bg) >= 6.5, `--tx2 on --${s}: ${ratio(hex('tx2'), bg).toFixed(2)}`);
    assert.ok(ratio(hex('tx3'), bg) >= 4.5, `--tx3 on --${s}: ${ratio(hex('tx3'), bg).toFixed(2)}`);
  }
});

test('the accent and the signal colours read as text on the panels; ink reads on the accent', () => {
  for (const s of ['bg', 's1', 's2', 's3']) {
    for (const c of ['cold', 'hot', 'bad', 'ok']) assert.ok(ratio(hex(c), hex(s)) >= 4.5, `--${c} on --${s}: ${ratio(hex(c), hex(s)).toFixed(2)}`);
  }
  assert.ok(ratio(hex('sel-ink'), hex('sel-face')) >= 7, 'selected text on the selected face');
  assert.ok(ratio(hex('cold-ink'), hex('cold')) >= 7, 'the primary key\'s label on its fill');
});

test('floor, panel, raised row and control are distinct, rising steps of value', () => {
  const order = ['bg', 's1', 's2', 's3', 's4'];
  for (let i = 1; i < order.length; i++) {
    assert.ok(lum(hex(order[i])) > lum(hex(order[i - 1])), `--${order[i]} is lighter than --${order[i - 1]}`);
    assert.ok(ratio(hex(order[i]), hex(order[i - 1])) >= 1.08, `--${order[i]} over --${order[i - 1]}: ${ratio(hex(order[i]), hex(order[i - 1])).toFixed(2)}`);
  }
  // The floor is near black, so the panels carry the contrast (not grey plates on grey).
  assert.ok(lum(hex('bg')) < 0.003, '--bg is near black');
  // A control's outline is visible against the panel it sits on (WCAG 1.4.11: 3:1 is for the control's state; the
  // outline here only has to be seen, the fill and label carry the rest).
  assert.ok(ratio(hex('rule-hi'), hex('s1')) >= 1.6, 'a control\'s outline shows on a panel');
});

test('controls scale with the screen only within bounds', () => {
  const root = css.match(/\nhtml \{ font-size: ([^;]+); \}/);
  assert.ok(root && /^clamp\(14px, .+, 32px\)$/.test(root[1]), 'the root font size follows the screen between 14px and 32px');
  assert.equal((css.match(/font-size:[^;]*\d(vw|vh|vmin|vmax)/g) || []).length, 1, 'only the root font size follows the viewport');
  for (const name of ['ctl-h', 'ctl-h-lg', 'ctl-max', 'input-max', 'page-max', 'col-max']) assert.match(token(name), /^[\d.]+rem$/, name);
  assert.match(css, /\.btn \{[^}]*max-width: var\(--ctl-max\)/, 'a key has a widest size');
});

test('every interactive element shows the pointer and keeps a visible focus ring', () => {
  assert.match(css, /button:not\(\[disabled\]\)[^{]*\{[^}]*cursor: pointer/);
  assert.match(css, /button\[disabled\] \{[^}]*cursor: not-allowed/);
  assert.match(css, /:focus-visible \{ outline: 2px solid var\(--cold\)/);
});
