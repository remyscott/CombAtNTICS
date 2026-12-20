// Rank chips (public/js/render/rankchips.js): every step of the ladder has a chip the metal renderer can bake, it
// fits its cell, and the division shows in what the chip is made of.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RANKS, STEPS, UNDIVIDED } from '../shared/rank.js';
import { chipSpec, pillSpec, CELL, CREST_BOX, CHIP_TIERS } from '../public/js/render/rankchips.js';

const convex = (pts) => {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], c = pts[(i + 2) % pts.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
};

test('every rank has a crest: bakeable shapes, inside its box', () => {
  assert.deepEqual(CHIP_TIERS, RANKS.map((r) => r.tier));
  for (const s of [...STEPS, { tier: 'unranked', division: null, name: 'Unranked' }]) {
    const spec = chipSpec(s.tier, s.division), k = spec.scale;
    assert.ok(spec.layers.length >= 2, s.name);
    assert.equal(new Set(spec.layers.map((l) => l.id)).size, spec.layers.length, `${s.name}: layer ids are unique`);
    for (const l of spec.layers) {
      assert.ok(l.emissive != null || l.finish?.metal, `${s.name} ${l.id}: a finish or a light`);
      let reach = 0;
      for (const sh of l.shapes) {
        if (sh.t === 'circle') { assert.ok(sh.r > 0, `${s.name} ${l.id}`); reach = Math.max(reach, Math.hypot(sh.x || 0, sh.y || 0) + sh.r); }
        else {
          assert.ok(sh.pts.length >= 3 && convex(sh.pts), `${s.name} ${l.id}: a convex polygon`);
          for (const p of sh.pts) { assert.ok(p.every(Number.isFinite), `${s.name} ${l.id}`); reach = Math.max(reach, Math.hypot(p[0], p[1])); }
        }
      }
      // A layer that turns sweeps its whole reach; one that does not is checked by its box.
      const moving = l.spin || l.swing;
      for (const sh of l.shapes) {
        const pts = sh.t === 'circle' ? [[(sh.x || 0) - sh.r, (sh.y || 0) - sh.r], [(sh.x || 0) + sh.r, (sh.y || 0) + sh.r]] : sh.pts;
        for (const [x, y] of moving ? [[reach, reach], [-reach, -reach]] : pts) {
          assert.ok(Math.abs(((l.x || 0) + x) * k) <= CREST_BOX.w / 2 + 0.01, `${s.name} ${l.id}: inside the box's width`);
          assert.ok(Math.abs(((l.y || 0) + y) * k) <= CREST_BOX.h / 2 + 0.01, `${s.name} ${l.id}: inside the box's height`);
        }
      }
    }
  }
  assert.deepEqual(chipSpec('plutonium', 2).layers.map((l) => l.id), chipSpec('unranked').layers.map((l) => l.id));
});

test('the division is the chip itself: a rim at II, wings at III, a crest and its gem at IV', () => {
  const has = (tier, d) => new Set(chipSpec(tier, d).layers.map((l) => l.id));
  for (const r of RANKS.slice(0, UNDIVIDED)) {
    const [a, b, c, d] = [1, 2, 3, 4].map((n) => has(r.tier, n));
    assert.ok(!a.has('rim') && b.has('rim') && c.has('rim') && d.has('rim'), r.name);
    assert.ok(!b.has('wings') && c.has('wings') && d.has('wings'), r.name);
    assert.ok(!c.has('crest') && d.has('crest') && d.has('gem'), r.name);
  }
  // The dull end of the ladder carries no light of its own; the bright end does.
  assert.equal(chipSpec('scrap', 1).glow, null);
  assert.ok(chipSpec('singularity', 1).glow && chipSpec('primemover').glow);
  assert.ok(chipSpec('scrap', 1).lamp < chipSpec('servo', 1).lamp);
});

test('the pill: the crest on its middle, more on it the higher the rank', () => {
  let last = 0;
  for (const r of RANKS) {
    const spec = pillSpec(r.tier, 1), ids = spec.layers.map((l) => l.id);
    const base = r.index > UNDIVIDED ? 'p-body' : 'pbody';
    assert.ok(ids.includes(base), r.name);
    assert.ok(ids.indexOf(base) < ids.indexOf(chipSpec(r.tier, 1).layers[0].id), `${r.name}: the crest lies over the pill`);
    assert.equal(new Set(ids).size, ids.length, `${r.name}: layer ids are unique`);
    const own = spec.layers.filter((l) => l.ox == null);
    for (const l of own) for (const sh of l.shapes) {
      const pts = sh.t === 'circle' ? [[sh.x - sh.r, sh.y - sh.r], [sh.x + sh.r, sh.y + sh.r]] : sh.pts;
      for (const [x, y] of pts) assert.ok(Math.abs(x) <= CELL.w / 2 + 0.01 && Math.abs(y) <= CELL.h / 2 + 0.01, `${r.name} ${l.id}: inside the cell`);
    }
    for (const l of spec.layers.filter((x) => x.ox != null)) assert.equal(l.ox, 0, `${r.name}: the crest is on the middle`);
    const kinds = own.filter((l) => !/^pstar[1-9]/.test(l.id)).length;   // Singularity's stars are one thing
    if (r.index > UNDIVIDED) continue;   // (over Prime Mover each has a frame of its own)
    assert.ok(kinds >= last, `${r.name} has no less on its pill than the rank below`);
    last = kinds;
  }
  // No two of the top ranks have the same outline.
  const outline = (r) => JSON.stringify(pillSpec(r.tier).layers.filter((l) => l.ox == null).map((l) => l.shapes));
  assert.equal(new Set(RANKS.slice(UNDIVIDED).map(outline)).size, RANKS.length - UNDIVIDED);
  assert.ok(pillSpec('scrap', 1).layers.filter((l) => l.ox == null).length < pillSpec('singularity', 1).layers.filter((l) => l.ox == null).length);
});
