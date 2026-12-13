// The hangar preview's geometry (public/js/ui/preview-geom.js), on real mechs in a throwaway sim as the preview
// builds them: every build, from a bare Small Frame to a Colossus with a Greatsword, framed inside the box; the part
// under a point found by its real shapes (a blade's drawn look too); the render's resolution capped sensibly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout } from '../shared/parts/index.js';
import { previewMech, pickPart, mechBounds, fitView, renderScale, inPolygon, unionBox, hitShapes, lookOf, spiderPose } from '../public/js/ui/preview-geom.js';

const EMPTY_MAP = { solids: [], bounds: { x0: -50, y0: -50, x1: 50, y1: 50, killY: 1e9 } };
const PreviewMech = previewMech(Mech);
const FIT = { pad: 0.07, minSpan: 3 };   // as public/js/ui/preview-stage.js

// Built and settled as the preview does: weightless, weapons on the aim sweep's ends and its middle.
function posed(raw) {
  const sim = new Sim({ map: EMPTY_MAP, authoritative: false });
  sim.world.setGravity(Vec2(0, 0));
  const mech = new PreviewMech(sim, 1, normalizeLoadout(raw, 99), 0, 0);
  const step = (a, n) => {
    for (let i = 0; i < n; i++) {
      mech.input = { buttons: 0, aimX: Math.cos(a) * 6, aimY: Math.sin(a) * 6 };
      sim.step();
      sim.events.length = 0; sim.spawned.length = 0; sim.despawned.length = 0; sim.lateGone.length = 0;
    }
  };
  let box = null;
  for (const [a, n] of [[-0.85, 30], [0.15, 30], [-0.35, 45]]) {
    step(a, n);
    const b = mechBounds(mech, sim);
    box = box ? unionBox(box, b) : b;
  }
  return { sim, mech, box };
}

// Every vertex (and circle edge) of every shape and look, in metres from the core.
function points(sim, mech) {
  const c = mech.core.body.getPosition(), out = [];
  for (const ent of mech.ents) {
    const p = ent.body.getPosition(), a = ent.body.getAngle(), cos = Math.cos(a), sin = Math.sin(a);
    const at = (x, y) => [p.x + x * cos - y * sin - c.x, p.y + x * sin + y * cos - c.y];
    for (const s of hitShapes(sim, ent)) {
      if (s.t === 'circle') for (let i = 0; i < 8; i++) { const t = (i / 8) * Math.PI * 2; out.push(at((s.x || 0) + Math.cos(t) * s.r, (s.y || 0) + Math.sin(t) * s.r)); }
      else for (const [x, y] of s.pts) out.push(at(x, y));
    }
  }
  for (const leg of spiderPose(mech)) for (const pt of leg) out.push(pt);
  return out;
}

const BUILDS = {
  smallBare: { body: 'hover', size: -1, weapons: ['none', 'none'], modules: [] },
  standard: { body: 'hover', weapons: ['sword', 'none'], modules: ['dash'] },
  colossusGreatsword: { body: 'hover', size: 2, weapons: ['greatsword', 'none'], modules: [] },
  hugeGreatsword: { body: 'rover', size: 6, weapons: ['greatsword', 'howitzer'], modules: ['grapple'] },
  spider: { body: 'spiderLegs', weapons: ['katana', 'none'], modules: [] },
};

test('every build fits the preview box, in any of its shapes', () => {
  const scales = {};
  for (const [name, raw] of Object.entries(BUILDS)) {
    const { sim, mech, box } = posed(raw);
    for (const [W, H] of [[400, 300], [480, 300], [640, 360], [163, 122]]) {
      const f = fitView(box, W, H, FIT);
      for (const [x, y] of points(sim, mech)) {
        const px = W / 2 + (x - f.mx) * f.s, py = H / 2 + (y - f.my) * f.s;
        assert.ok(px >= -0.5 && px <= W + 0.5 && py >= -0.5 && py <= H + 0.5, `${name} at ${W}x${H}: (${px.toFixed(1)}, ${py.toFixed(1)}) is outside`);
      }
    }
    scales[name] = fitView(box, 400, 300, FIT).s;
    mech.destroy();
  }
  // Bigger builds are drawn smaller; the bare Small Frame is held to the least span, not blown up to fill the box.
  assert.ok(scales.colossusGreatsword < scales.standard, `${scales.colossusGreatsword} < ${scales.standard}`);
  assert.ok(scales.hugeGreatsword < scales.colossusGreatsword);
  assert.ok(Math.abs(scales.smallBare - fitView({ x0: -1.5, y0: -1.1, x1: 1.5, y1: 1.1 }, 400, 300, FIT).s) < 1e-6, 'a tiny build is framed as minSpan');
});

test('the part under a point is found by its real shapes', () => {
  const { sim, mech } = posed(BUILDS.standard);
  const c = mech.core.body.getPosition();
  assert.deepEqual(pickPart(mech, sim, c.x, c.y, 0), { slot: 'body', index: 0, id: 'hover' });
  // A point inside the sword's blade, wherever it has swung to.
  const sword = mech.ents.find((e) => mech.owners.get(e)?.slot === 'weapon');
  assert.ok(sword, 'the sword has a body');
  const shape = hitShapes(sim, sword).filter((s) => s.t !== 'circle').sort((a, b) => area(b.pts) - area(a.pts))[0];
  const [lx, ly] = centroid(shape.pts);
  const p = sword.body.getPosition(), a = sword.body.getAngle();
  const wx = p.x + lx * Math.cos(a) - ly * Math.sin(a), wy = p.y + lx * Math.sin(a) + ly * Math.cos(a);
  const hit = pickPart(mech, sim, wx, wy, 0);
  assert.equal(hit?.slot, 'weapon');
  assert.equal(hit?.index, 0);
  // Nothing far away; a tolerance reaches a little past an edge but no further.
  assert.equal(pickPart(mech, sim, c.x + 40, c.y, 0), null);
  assert.equal(pickPart(mech, sim, c.x + 40, c.y, 0.5), null);
  mech.destroy();
});

test('a blade with a drawn look (the katana) is found by that look', () => {
  const { sim, mech } = posed(BUILDS.spider);
  const blade = mech.ents.find((e) => e.kind.look && mech.owners.get(e)?.slot === 'weapon');
  assert.ok(blade, 'the katana has a body with a look');
  const look = lookOf(blade);
  // Every look vertex pulled a hair inwards towards its polygon's centre is on the blade.
  const p = blade.body.getPosition(), a = blade.body.getAngle();
  for (const s of look.filter((s) => s.t !== 'circle')) {
    const [cx, cy] = centroid(s.pts);
    for (const [x, y] of s.pts) {
      const lx = x + (cx - x) * 0.05, ly = y + (cy - y) * 0.05;
      const wx = p.x + lx * Math.cos(a) - ly * Math.sin(a), wy = p.y + lx * Math.sin(a) + ly * Math.cos(a);
      const hit = pickPart(mech, sim, wx, wy, 0);
      assert.ok(hit, 'something is under a point of the blade');
      // The hull sits on top where they overlap; anywhere else it is the blade.
      if (hit.slot !== 'body') assert.deepEqual([hit.slot, hit.index], ['weapon', 0]);
    }
  }
  mech.destroy();
});

test('the render is as fine as the screen, but no finer than the textures, and fits the game canvas', () => {
  assert.equal(renderScale({ cssW: 400, cssH: 300, dpr: 1, cssPxPerM: 70, maxPxPerM: 96 }), 1);
  assert.equal(renderScale({ cssW: 400, cssH: 300, dpr: 2, cssPxPerM: 40, maxPxPerM: 96 }), 2);
  assert.ok(Math.abs(renderScale({ cssW: 400, cssH: 300, dpr: 2, cssPxPerM: 70, maxPxPerM: 96 }) - 96 / 70) < 1e-9);
  assert.equal(renderScale({ cssW: 400, cssH: 300, dpr: 3, cssPxPerM: 200, maxPxPerM: 96 }), 1, 'never below 1 for magnification');
  assert.equal(renderScale({ cssW: 400, cssH: 300, dpr: 2, maxW: 600, maxH: 900 }), 1.5, 'the game canvas is the limit');
});

test('inPolygon: inside, outside, and within the tolerance of an edge', () => {
  const sq = [[0, 0], [1, 0], [1, 1], [0, 1]];
  assert.ok(inPolygon(sq, 0.5, 0.5, 0));
  assert.ok(!inPolygon(sq, 1.2, 0.5, 0));
  assert.ok(inPolygon(sq, 1.2, 0.5, 0.25));
  assert.ok(!inPolygon(sq, 1.5, 0.5, 0.25));
});

function area(pts) { let s = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]; return Math.abs(s / 2); }
function centroid(pts) { return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length]; }
