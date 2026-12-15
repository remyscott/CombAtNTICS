// How modules look on a mech (public/js/render/modlooks.js and the parts' own kinds): every module shows, the shapes
// are ones the renderer can bake, slot 1 is slot 0's mirror image, the mech's size is applied, and the electromagnet
// field's numbers are the sim's.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PARTS, CATALOG, normalizeLoadout } from '../shared/parts/index.js';
import { KINDS } from '../shared/kinds.js';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { FLAG, FLAG_BITS } from '../shared/constants.js';
import { sizeScale } from '../shared/upgrades.js';
import * as magnet from '../shared/parts/modules/magnet.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx) });
const { coreLook, fittingOf, fittingLights } = await import('../public/js/render/modlooks.js');
const { bakePart } = await import('../public/js/render/textures.js');

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (modules, size = 0) => normalizeLoadout({ body: 'hover', material: 'steel', modules, weapons: ['none', 'none'], size }, 99);
const convex = (pts) => {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const [a, b, c] = [pts[i], pts[(i + 1) % pts.length], pts[(i + 2) % pts.length]];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
};

test('every module shows on the mech: a fitting on the core or a body of its own', () => {
  const base = new Mech(new Sim({ map: range }), 1, lo([]), 0, 0).ents.length;
  for (const { id } of CATALOG.modules) {
    const look = coreLook(lo([id]));
    const bodies = new Mech(new Sim({ map: range }), 1, lo([id]), 0, 0).ents.length - base;
    assert.ok(look || bodies > 0, `${id} is drawn`);
  }
  // Families with no body have a fitting each; variants that look different from their root say so.
  for (const id of ['magnet', 'afterburner', 'shield', 'shieldHard', 'shieldFortress', 'shieldMirror', 'repair', 'repairSwarm', 'repairHive', 'repairScavenger', 'repairVampire']) assert.ok(fittingOf(id), id);
  const looks = new Set(['shield', 'shieldHard', 'shieldFortress', 'shieldMirror', 'repair', 'repairSwarm', 'repairHive', 'repairScavenger', 'repairVampire'].map((id) => JSON.stringify(fittingOf(id).shapes)));
  assert.equal(looks.size, 9, 'every shield and repair variant has its own silhouette');
});

test('fittings: shapes the renderer bakes, slot 1 mirrors slot 0, the mech\'s size applied, one texture per build', () => {
  for (const { id } of CATALOG.modules) {
    const look = coreLook(lo([id, id === 'dash' ? 'shield' : 'dash']));
    for (const s of look?.shapes || []) if (s.t === 'poly') assert.ok(s.pts.length >= 3 && s.pts.length <= 8 && convex(s.pts), `${id}: a convex polygon of at most 8 points`);
  }
  const left = coreLook(lo(['magnet'])), right = coreLook(lo(['dash', 'magnet']));
  const xs = (look) => look.shapes.flatMap((s) => (s.t === 'circle' ? [s.x] : s.pts.map((p) => p[0])));
  assert.ok(Math.max(...xs(left)) < 0 && Math.min(...xs(right)) > 0, 'slot 0 on the left flank, slot 1 on the right');
  assert.ok(Math.abs(Math.min(...xs(left)) + Math.max(...xs(right))) < 1e-9, 'mirror images');
  const big = coreLook(lo(['magnet'], 2)), k = sizeScale(2);
  assert.ok(Math.abs(Math.min(...xs(big)) - Math.min(...xs(left)) * k) < 1e-9, 'scaled with the mech');
  assert.notEqual(big.key, left.key);
  assert.equal(coreLook(lo(['magnet'])).key, left.key, 'the same build is the same texture');
  // Armor Plating is a plate block in the middle, its own texture by step.
  const plated = (n) => coreLook({ ...lo(['shield']), armor: n });
  assert.match(plated(2).key, /armor2/);
  assert.notEqual(plated(2).key, plated(5).key);
  assert.ok(plated(5).shapes.length > coreLook(lo(['shield'])).shapes.length);
  // The magnet's light sits between its poles, on its flank; the booster's at its nozzle, low.
  const [m] = fittingLights(lo(['magnet']));
  assert.ok(m.family === 'magnet' && m.x < -0.5);
  const lights = fittingLights(lo(['dash', 'afterburner']));
  assert.equal(lights.length, 1, 'the dash has no fitting: its fin is its body');
  assert.ok(lights[0].family === 'afterburner' && lights[0].index === 1 && lights[0].x > 0 && lights[0].y > 0.2);
  // Baked as the game bakes it: small enough to do at once.
  const baked = bakePart(left.shapes, left.finish, 64);
  assert.ok(baked.w * baked.h < 12000 && baked.diffuse.some((v, i) => i % 4 === 3 && v > 200));
});

test('each dash variant carries a fin of its own look on the same body', () => {
  const fins = { dash: 'dashFin', blinkDash: 'blinkFin', phaseBlink: 'phaseFin', ramDash: 'ramFin' };
  const masses = Object.entries(fins).map(([id, kind]) => {
    const mech = new Mech(new Sim({ map: range }), 1, lo([id]), 0, 0);
    const fin = mech.ents.find((e) => e.kind.name === kind);
    assert.ok(fin, `${id} spawns its ${kind}`);
    assert.deepEqual(KINDS[kind].shapes, KINDS.dashFin.shapes);
    assert.ok(KINDS[kind].look?.length);
    return fin.body.getMass();
  });
  assert.ok(masses.every((m) => Math.abs(m - masses[0]) < 1e-9), 'the same mass: the fin is a pointer, not ballast');
  assert.equal(new Set(Object.values(fins).map((k) => JSON.stringify([KINDS[k].look, KINDS[k].finish]))).size, 4);
});

test('the electromagnet flags its pull for everyone to see; the scene draws the sim\'s own cone', () => {
  assert.deepEqual([magnet.RANGE, magnet.HALF_ANGLE, magnet.MIN_REACH], [14, 0.5, 0.9]);
  assert.ok(Object.values(FLAG).every((b) => b < 2 ** FLAG_BITS), 'flags still fit the varint the snapshot carries');
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo(['magnet']), 0, 0);
  mech.input = { buttons: 0, aimX: 1, aimY: 0 };
  sim.step();
  assert.equal(mech.flags() & FLAG.MAGNET, 0);
  mech.input = { buttons: mech.modules[0].btn, aimX: 1, aimY: 0 };
  sim.step();
  assert.equal(mech.flags() & FLAG.MAGNET, FLAG.MAGNET);
  assert.ok(sim.events.some((e) => e.t === 'magnet' && Math.abs(e.a) < 1e-9 && e.r === magnet.RANGE), 'the event carries the aim and the true range');
});
