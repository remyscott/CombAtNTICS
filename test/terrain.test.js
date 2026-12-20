// The Drift's rock as a density field (shared/terrain/): digs as whole numbers that commute, a base that is the same
// for a lattice column whichever square asks, and a mesher whose pieces are convex, small enough for planck, and meet
// their neighbours, in the chunk and across a border to the next chunk, along the very same edges.
import test from 'node:test';
import assert from 'node:assert/strict';
import { quantDig, squareBase, meshChunk, LAT, UNIT, ISO, CHUNK } from '../shared/terrain/index.js';
import { digAt, CL, LW, DIG } from '../shared/terrain/field.js';
import { makeStrip, N } from '../shared/drift.js';
import { MAX_VERTS } from '../shared/cavern.js';

const PA = CL + 3, MA = CL + 2, Q = LAT / UNIT;
const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
const area2 = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);
const inside = (p, x, y) => p.every((a, i) => { const b = p[(i + 1) % p.length]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) > 1e-9; });
let seed = 1;
const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;

// Every piece convex, wound as rects are, at most MAX_VERTS points; and wherever one piece's edge has another piece
// just across it, that piece has the same edge the other way round.
function checkPieces(pieces, label, skip = () => false) {
  const keys = new Set();
  for (const p of pieces) for (let i = 0; i < p.length; i++) keys.add(p[i] + '|' + p[(i + 1) % p.length]);
  for (const p of pieces) {
    assert.ok(p.length >= 3 && p.length <= MAX_VERTS, `${label}: ${p.length} points`);
    assert.ok(area2(p) > 0, `${label}: wound the wrong way ${JSON.stringify(p)}`);
    for (let i = 0; i < p.length; i++) assert.ok(turn(p[i], p[(i + 1) % p.length], p[(i + 2) % p.length]) >= 0, `${label}: not convex ${JSON.stringify(p)}`);
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
      if (skip(a, b)) continue;
      for (const t of [0.2, 0.5, 0.8]) {
        const x = a[0] + (b[0] - a[0]) * t - nx * 0.01, y = a[1] + (b[1] - a[1]) * t - ny * 0.01;
        if (pieces.some((o) => o !== p && inside(o, x, y))) assert.ok(keys.has(b + '|' + a), `${label}: the seam ${JSON.stringify([a, b])} is not the same edge on both sides`);
      }
    }
  }
}

test('a dig goes on the wire as four whole numbers, and digs add up the same in any order', () => {
  assert.deepEqual(quantDig(10.06, 3.5, 3, 1), [80, 28, 24, 255]);
  assert.deepEqual(quantDig(1, 1, 0, 0), [8, 8, 1, 1]);
  assert.deepEqual(quantDig(1, 1, 99, 2), [8, 8, 255, 255]);
  const a = [80, 28, 24, 200], b = [90, 30, 12, 255];
  for (let i = 0; i < 40; i++) {
    const px = Math.floor(rnd() * 160) * LAT * DIG, py = Math.floor(rnd() * 60) * LAT * DIG, ua = digAt(...a, px, py), ub = digAt(...b, px, py);
    assert.ok(Number.isInteger(ua) && ua >= 0 && ua <= 255);
    assert.equal(Math.min(255, Math.min(255, ua) + ub), Math.min(255, Math.min(255, ub) + ua));
  }
  assert.equal(digAt(80, 28, 24, 255, 80, 28), 255);
  assert.equal(digAt(80, 28, 24, 255, 80 + 28, 28), 0, 'nothing past the soft edge');
});

test('the base is the same for a lattice column whichever square asks, and on every machine', () => {
  const a = makeStrip(7031, { height: 4 }), b = makeStrip(7031, { height: 4 }), H1 = 2 * a.H + 1;
  for (let k = 0; k < 12; k++) {
    const left = squareBase(a, k), right = squareBase(a, k + 1), again = squareBase(b, k);
    assert.deepEqual(again.base, left.base, `square ${k} on a second strip`);
    for (let j = 0; j < H1; j++) assert.equal(left.base[j * LW + 2 * N], right.base[j * LW], `squares ${k} and ${k + 1} at row ${j}`);
  }
});

test('a chunk of solid rock is a few rectangles, and a level floor a few long pieces', () => {
  const d = new Uint8Array(PA * PA).fill(255), mask = new Uint8Array(MA * MA);
  const solid = meshChunk(d, mask, 0);
  assert.equal(solid.length, 1);
  assert.deepEqual(solid[0], [[0, 0], [CL * Q, 0], [CL * Q, CL * Q], [0, CL * Q]]);
  for (let j = 0; j < PA; j++) for (let i = 0; i < PA; i++) d[j * PA + i] = j - 1 < 5 ? 0 : j - 1 === 5 ? 127 : 255;   // the surface on row 5
  const floor = meshChunk(d, mask, 0);
  assert.equal(floor.length, 1);
  assert.ok(floor[0].every(([, y]) => y === 5 * Q || y === CL * Q));
});

test('random ground meshes to pieces planck takes, meeting along the same edges in a chunk and across to the next', () => {
  for (let round = 0; round < 30; round++) {
    // two chunks side by side over one field, the left with the right as an inner border and the right the left
    const W = 2 * CL + 3, d = new Uint8Array(W * PA), mask = new Uint8Array((2 * CL + 2) * MA);
    const cx = 1 + rnd() * 40, cy = 1 + rnd() * 40, ph = rnd() * 7, smooth = round % 3;
    for (let j = 0; j < PA; j++) for (let i = 0; i < W; i++) {
      const v = smooth ? 128 + 127 * Math.sin(i / cx * 3 + ph) * Math.cos(j / cy * 4 - ph) + (rnd() - 0.5) * 60 * (smooth === 1) : rnd() * 256;
      d[j * W + i] = Math.max(0, Math.min(255, Math.floor(v)));
    }
    if (round % 5 === 4) for (let r = 0; r < MA; r++) for (let c = 0; c < 2 * CL + 2; c++) mask[r * (2 * CL + 2) + c] = rnd() < 0.08 ? 1 : 0;
    const part = (c0) => {
      const dd = new Uint8Array(PA * PA), mm = new Uint8Array(MA * MA);
      for (let j = 0; j < PA; j++) for (let i = 0; i < PA; i++) dd[j * PA + i] = d[j * W + c0 + i];
      for (let r = 0; r < MA; r++) for (let c = 0; c < MA; c++) mm[r * MA + c] = mask[r * (2 * CL + 2) + c0 + c];
      return [dd, mm];
    };
    const left = meshChunk(...part(0), 2), right = meshChunk(...part(CL), 1).map((p) => p.map(([x, y]) => [x + CL * Q, y]));
    for (const p of left.concat(right)) for (const [x, y] of p) assert.ok(Number.isInteger(x) && Number.isInteger(y));
    checkPieces(left.concat(right), `round ${round}`);
  }
});

test('every surface point is on a lattice edge at a whole sixteenth of it, from that edge alone', () => {
  const d = new Uint8Array(PA * PA), mask = new Uint8Array(MA * MA);
  for (let i = 0; i < d.length; i++) d[i] = Math.floor(rnd() * 256);
  for (const p of meshChunk(d, mask, 0)) for (const [x, y] of p) {
    assert.ok(x % Q === 0 || y % Q === 0, `${x}, ${y} lies on a lattice line`);
    if (x % Q && y % Q === 0) {   // on a row: where the edge's two ends put it
      const i = Math.floor(x / Q), j = y / Q, a = d[(j + 1) * PA + i + 1], b = d[(j + 1) * PA + i + 2];
      assert.ok((a >= ISO) !== (b >= ISO));
      assert.equal(x - i * Q, Math.floor((2 * Q * (ISO - a) + (b - a)) / (2 * (b - a))));
    }
  }
  assert.equal(CHUNK * 2, CL);
});
