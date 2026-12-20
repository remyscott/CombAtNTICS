// The drawn shape of the Drift's liquids (public/js/render/liquidshape.js): it lies against the rock as the rock is cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { liquidShape } from '../public/js/render/liquidshape.js';
import { parseGrid, shapeCells, CELL } from '../shared/cavern.js';
import { MAPS } from '../shared/maps.js';
import { BIOMES, N, ROCK, LIQUID, DECK, SCAFFOLD, pass } from '../shared/drift.js';
import { LIVE, SQ } from '../shared/driftmap.js';

const area = (q) => ((q.ba - q.ta + (q.bb - q.tb)) / 2) * (q.xb - q.xa);
const inPoly = (pts, x, y) => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (Math.abs(c) < 1e-9) continue; if (s && Math.sign(c) !== s) return false; s = Math.sign(c); } return true; };

// a pool drawn as text: '~' liquid, '#' rock, '.' air
function shapeOf(rows) {
  const g = parseGrid(rows.map((r) => r.replace(/~/g, '.'))), { full, shaped } = shapeCells(g), h = CELL / 2, solids = shaped.map((p) => p.map(([x, y]) => [x * h, y * h]));
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (full[y * g.w + x]) solids.push([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(([a, b]) => [a * CELL, b * CELL]));
  const cell = (x, y) => (rows[y]?.[x] === '~' ? 2 : rows[y]?.[x] === '.' ? 0 : 1);
  return { solids, quads: liquidShape({ cell, wet: (x, y) => cell(x, y) === 2, solid: (m) => m === 1, rock: (m) => m === 1, solids, k: 0, n: rows[0].length, size: CELL, height: rows.length, bounds: [0, rows[0].length] }) };
}

test('a pool fills its basin to the rock: no more over a slope, no less in a corner cut back', () => {
  const { quads, solids } = shapeOf(['##########', '#........#', '##~~~~~~##', '###~~~~###', '##########', '##########']);
  const sum = quads.reduce((a, q) => a + area(q), 0) / CELL / CELL;
  // ten cells, a half more in each of the two corners cut back, and half a cell less in each of the two filled
  assert.ok(Math.abs(sum - 10) < 1.6 && sum > 8, sum + ' cells');
  for (const q of quads) for (const u of [0.1, 0.5, 0.9]) for (const v of [0.1, 0.5, 0.9]) {
    const x = q.xa + (q.xb - q.xa) * u, t = q.ta + (q.tb - q.ta) * u, b = q.ba + (q.bb - q.ba) * u;
    if (b - t > 0.05) assert.ok(!solids.some((p) => inPoly(p, x, t + (b - t) * v)), `over the rock at ${x}`);
  }
  assert.ok(quads.some((q) => q.open) && quads.every((q) => q.y0 === 2 * CELL && q.da === 1 && q.db === 1));
});

test('an end nothing holds runs out to nothing, and one under a lid shows no surface', () => {
  const run = shapeOf(['######', '......', '#~~~~.', '######', '######']).quads;
  assert.equal(Math.min(...run.map((q) => q.db)), 0);
  assert.equal(Math.max(...run.map((q) => q.da)), 1);
  assert.ok(shapeOf(['######', '######', '#~~~~#', '######']).quads.every((q) => !q.open));
});

test('in every biome that has one, no liquid is drawn over rock, and nearly all of it is drawn', () => {
  for (const b of BIOMES.filter((q) => q.liquid)) {
    // (a window with some of it in)
    const look = MAPS.drift.instance({ only: b.id }).drift.strip, k0 = [0, 10, 20, 30, 40].find((k) => { let n = 0; for (let j = k + 1; j < k + LIVE - 1; j++) for (const m of look.column(j)) if (m === LIQUID) n++; return n > 20; });
    assert.ok(k0 !== undefined, b.id);
    const map = MAPS.drift.instance({ only: b.id, k0 }), st = map.drift.strip, cell = (x, y) => (y < 0 || y >= st.H ? ROCK : st.cell(x, y));
    const wet = (x, y) => { const m = cell(x, y); return m === LIQUID || ((m === DECK || m === SCAFFOLD) && cell(x, y - 1) === LIQUID); };
    let cells = 0, drawn = 0;
    for (let k = k0 + 1; k < k0 + LIVE - 1; k++) {
      const solids = map.solids.filter((s) => s.pts && !s.oneWay && !s.conveyor && !s.bulkhead && !s.frame && Math.abs(s.sq - k) <= 1).map((s) => s.pts);
      const quads = liquidShape({ cell, wet, solid: (m) => !pass(m), rock: (m) => m === ROCK, solids, k, n: N, size: SQ / N, height: st.H, bounds: [k0 * N, (k0 + LIVE) * N] });
      for (let x = k * N; x < (k + 1) * N; x++) for (let y = 0; y < st.H; y++) if (wet(x, y)) cells++;
      for (const q of quads) {
        drawn += area(q) / CELL / CELL;
        // (across the quad too: rounded rock has corners inside a half cell)
        for (const u of [0.1, 0.5, 0.9]) {
          const x = q.xa + (q.xb - q.xa) * u, t = q.ta + (q.tb - q.ta) * u, h = q.ba + (q.bb - q.ba) * u - t;
          if (h > 0.05) for (const v of [0.1, 0.5, 0.9]) assert.ok(!solids.some((p) => inPoly(p, x, t + h * v)), `${b.id}: over the rock at ${x}, ${t + h * v}`);
        }
      }
    }
    assert.ok(cells > 20, `${b.id}: ${cells} cells`);
    assert.ok(drawn / cells > 0.85 && drawn / cells < 1.1, `${b.id}: ${drawn.toFixed(1)} drawn of ${cells}`);
  }
});
