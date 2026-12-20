import test from 'node:test';
import assert from 'node:assert/strict';
import { throughRock, scorchMesh, bakeScorch } from '../public/js/render/scorch.js';

const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const inside = (b, x, y, pad = 0) => x >= b[0][0] - pad && x <= b[2][0] + pad && y >= b[0][1] - pad && y <= b[2][1] + pad;
const tris = ({ vertices: v, indices: ix }) => {
  const out = [];
  for (let i = 0; i < ix.length; i += 4) out.push([0, 1, 2].map((k) => v.slice(ix[i + k] * 4, ix[i + k] * 4 + 4)));
  return out;
};
const area = (ts) => ts.reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2, 0);

test('a ray goes through touching rocks as one, and stops at a gap', () => {
  const far = 20;
  assert.deepEqual(throughRock([box(2, -1, 3, 1), box(3, -1, 5, 1), box(6, -1, 7, 1)], 0, 0, 1, 0, far), [2, 5]);
  assert.deepEqual(throughRock([box(-1, -1, 3, 1)], 0, 0, 1, 0, far), [0, 3]);   // from inside it
  assert.equal(throughRock([box(2, -1, 3, 1)], 0, 0, -1, 0, far), null);
  assert.equal(throughRock([box(2, -1, 3, 1)], 0, 0, 1, 0, 1.5), null);
});

test('a burn covers rock only: floor, wall, a thin ledge and its corners', () => {
  const rock = [box(-10, 1, 10, 6), box(2, -6, 8, 1), box(-3, -0.2, -1, 0.1)];
  const m = scorchMesh(rock, 0, 0.2, 4);
  assert.ok(m && Math.abs(m.near - 0.8) < 0.02);
  for (const t of tris(m)) {
    for (const [wa, wb, wc] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.34, 0.33, 0.33], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5]]) {
      const x = t[0][0] * wa + t[1][0] * wb + t[2][0] * wc, y = t[0][1] * wa + t[1][1] * wb + t[2][1] * wc;
      assert.ok(rock.some((b) => inside(b, x, y, 0.04)), `air at ${x.toFixed(2)}, ${y.toFixed(2)}`);
    }
    for (const p of t) assert.ok(p[2] >= -1e-9 && p[2] <= 1 + 1e-9 && p[3] >= 0 && p[3] <= 1);
  }
});

test('what stood in the way shields the rock behind it', () => {
  const floor = box(-10, 2, 10, 6), ledge = box(-1, 1, 1, 1.2);
  const under = (m) => tris(m).filter((t) => t.every((p) => p[1] > 1.9 && Math.abs(p[0]) < 1));
  assert.ok(area(under(scorchMesh([floor], 0, 0, 5))) > 0.5);
  assert.equal(under(scorchMesh([floor, ledge], 0, 0, 5)).length, 0);
});

test('nothing in reach, no mark; inside the rock, still one', () => {
  assert.equal(scorchMesh([box(-1, 9, 1, 10)], 0, 0, 4), null);
  assert.ok(scorchMesh([box(-5, -0.1, 5, 5)], 0, 0, 3));
});

test('fire reaches further up a wall than a blast does', () => {
  const wall = [box(0.2, -20, 5, 20)], top = (o) => Math.min(...tris(scorchMesh(wall, 0, 0, 1.5, o)).flat().map((p) => p[1]));
  assert.ok(top({ rise: 0.7 }) < top({}) - 0.4);
});

test('the textures close on themselves round the circle and give out at the far edge', () => {
  for (const kind of ['blast', 'fire', 'hot']) {
    const { data, w, h } = bakeScorch(kind, 0), a = (x, y) => data[(y * w + x) * 4 + 3];
    let seam = 0, dark = 0;
    for (let y = 0; y < h; y++) seam = Math.max(seam, Math.abs(a(0, y) - a(w - 1, y)));
    for (let x = 0; x < w; x++) { assert.ok(a(x, h - 1) < 6); dark += a(x, 2) / w; }
    assert.ok(seam < 60, `${kind} seam ${seam}`);
    assert.ok(dark > 100, `${kind} middle ${dark}`);
  }
});
