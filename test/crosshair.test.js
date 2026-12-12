// The firing indicator's maths (public/js/crosshair.js), and the ray origin the beam is drawn from.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The browser imports shared code by absolute URL; point those at the files.
registerHooks({
  resolve(spec, ctx, next) {
    return next(spec.startsWith('/shared/') ? pathToFileURL(path.join(root, spec)).href : spec, ctx);
  },
});

const { angleDiff, isAimed, spreadHalf, aimState, errColor, gunStatus, ammoLook, ringSpan, fineAim, showsLof, overShape, chevrons } = await import('../public/js/crosshair.js');
const { PARTS } = await import('../shared/parts/index.js');
const { FLAG, BTN } = await import('../shared/constants.js');
const { Sim } = await import('../shared/sim/sim.js');
const { Mech } = await import('../shared/sim/mech.js');
const { MAPS } = await import('../shared/maps.js');
const { beamHit } = await import('../shared/parts/weapons/energy.js');

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('angleDiff takes the short way round', () => {
  near(angleDiff(0.1, -0.1), 0.2);
  near(angleDiff(-3.1, 3.1), 2 * Math.PI - 6.2);
  near(angleDiff(3.1, -3.1), -(2 * Math.PI - 6.2));
});

test('spread: half the fan plus jitter for guns, nothing for energy', () => {
  const shotgun = PARTS.shotgun.meta.gun;
  near(spreadHalf(PARTS.shotgun.meta), shotgun.spread / 2 + shotgun.jitter);
  near(spreadHalf(PARTS.gun.meta), PARTS.gun.meta.gun.jitter);   // one round: no fan
  assert.equal(spreadHalf(PARTS.sniper.meta), 0);
  assert.equal(spreadHalf(PARTS.beam.meta), 0);
});

test('aimed weapons are guns and energy guns with a body', () => {
  assert.ok(isAimed({ slot: 'weapon', ent: {}, meta: { class: 'ballistic' } }));
  assert.ok(isAimed({ slot: 'weapon', ent: {}, meta: { class: 'energy' } }));
  assert.ok(!isAimed({ slot: 'weapon', ent: {}, meta: {} }));                       // a blade
  assert.ok(!isAimed({ slot: 'weapon', ent: null, meta: { class: 'ballistic' } }));
  assert.ok(!isAimed({ slot: 'module', ent: {}, meta: { class: 'energy' } }));
});

test('aimState: range, signed error, and on target within 0.3 m or the spread', () => {
  const s = aimState(10, 5, 20, 5, 0);
  near(s.R, 10); near(s.aim, 0); near(s.err, 0); assert.ok(s.on);
  near(s.tol, Math.atan(0.3 / 10));
  // Barrel 0.2 rad clockwise of the cursor: it has to turn -0.2 to get there.
  const off = aimState(10, 5, 20, 5, 0.2);
  near(off.err, -0.2); assert.ok(!off.on);
  // The same error is inside a shotgun's fan.
  assert.ok(aimState(10, 5, 20, 5, 0.2, 0.25).on);
  // Across the +-pi seam.
  near(aimState(0, 0, -10, -0.1, Math.PI - 0.01).err, angleDiff(Math.atan2(-0.1, -10), Math.PI - 0.01));
  // Closer in, the same 0.3 m is a wider angle.
  assert.ok(aimState(0, 0, 2, 0, 0.1).on);
  assert.ok(!aimState(0, 0, 20, 0, 0.1).on);
});

test('errColor: green on target, amber just off, red far off', () => {
  assert.equal(errColor(0.01, 0.03), 0x7dff8a);
  assert.equal(errColor(0.03 + 1e-9, 0.03), 0xffd24a);
  assert.equal(errColor(2, 0.03), 0xff5a4a);
});

test('gunStatus and ammoLook', () => {
  const gun = (n, max, { reload = 0, cool = 0 } = {}) => ({
    ammo: () => ({ n, max, reload }), flags: () => (reload ? FLAG.RELOAD : 0), cooldown: () => cool,
  });
  assert.ok(gunStatus(gun(8, 8)).ready);
  assert.ok(!gunStatus(gun(8, 8, { cool: 0.5 })).ready);
  assert.ok(!gunStatus(gun(0, 8)).ready);
  const r = gunStatus(gun(0, 8, { reload: 0.4 }));
  assert.ok(r.reloading && !r.ready);
  // Energy guns: only a brownout stops them.
  assert.ok(gunStatus({}, false).ready);
  assert.ok(!gunStatus({}, true).ready);

  assert.equal(ammoLook({ n: 8, max: 8 }, false), 'ok');
  assert.equal(ammoLook({ n: 2, max: 8 }, false), 'low');
  assert.equal(ammoLook({ n: 3, max: 8 }, false), 'ok');
  assert.equal(ammoLook({ n: 1, max: 2 }, false), 'low');
  assert.equal(ammoLook({ n: 1, max: 1 }, false), 'ok');      // a single-shot gun, loaded
  assert.equal(ammoLook({ n: 0, max: 8 }, false), 'empty');
  assert.equal(ammoLook({ n: 0, max: 8 }, true), 'reload');
});

test('ringSpan: one gun has the whole ring, two share it left and right', () => {
  near(Math.abs(ringSpan(0, 1).sweep), 2 * Math.PI);
  const l = ringSpan(0, 2), r = ringSpan(1, 2);
  // Midpoints: left is angle pi, right is angle 0.
  near(Math.cos(l.a0 + l.sweep / 2), -1); near(Math.cos(r.a0 + r.sweep / 2), 1);
});

test('beamHit casts from the origin it is given', () => {
  const sim = new Sim({ map: MAPS[Object.keys(MAPS)[0]], authoritative: true });
  const b = sim.map.bounds, x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2;
  const mech = new Mech(sim, 1, { body: 'hover', weapons: ['beam', 'beam'], modules: [] }, x, y);
  const beam = PARTS.beam.meta.beam, core = mech.core.body.getPosition();
  for (const a of [0, 1, 2, 3, 4, 5]) {
    const dx = Math.cos(a), dy = Math.sin(a);
    const h0 = beamHit(sim, mech, a, beam), d0 = h0 ? h0.fraction * beam.range : null;
    if (d0 == null || d0 < 6) continue;
    // Start 3 m further along the same line: the same thing is hit, 3 m sooner.
    const h1 = beamHit(sim, mech, a, beam, { x: core.x + dx * 3, y: core.y + dy * 3 });
    assert.ok(h1, 'still hits');
    near(h1.fraction * beam.range, d0 - 3, 1e-3);
    return;
  }
  assert.fail('no direction with a wall more than 6 m away');
});

test('fine aim is the steady key without a blade; long guns mark their line of fire', () => {
  const gun = { slot: 'weapon', meta: { class: 'ballistic' } }, blade = { slot: 'weapon', meta: {} };
  assert.ok(fineAim({ input: { buttons: BTN.BRAKE }, parts: [gun] }));
  assert.ok(!fineAim({ input: { buttons: 0 }, parts: [gun] }));
  assert.ok(!fineAim({ input: { buttons: BTN.BRAKE }, parts: [gun, blade] }));
  assert.ok(showsLof(PARTS.sniper.meta) && showsLof(PARTS.amr.meta) && !showsLof(PARTS.gun.meta));
});

test('overShape: circles and polygons, turned with the thing, with a pad', () => {
  const v = { x: 10, y: 5, a: Math.PI / 2 };
  const circle = { t: 'circle', r: 0.5, x: 1, y: 0 };   // its local +x is world +y at this angle
  assert.equal(overShape(circle, v, 10, 6), true);
  assert.equal(overShape(circle, v, 11, 5), false);
  assert.equal(overShape(circle, v, 10, 6.6), false);
  assert.equal(overShape(circle, v, 10, 6.6, 0.15), true);
  const box = { t: 'poly', pts: [[-1, -0.25], [1, -0.25], [1, 0.25], [-1, 0.25]] };   // long along local x
  assert.equal(overShape(box, v, 10, 5.9), true);
  assert.equal(overShape(box, v, 10.9, 5), false);
  assert.equal(overShape(box, v, 10.35, 5), false);
  assert.equal(overShape(box, v, 10.35, 5, 0.15), true);
});

test('chevrons: four, each tip on the ring and pointing in', () => {
  const cs = chevrons(0, 0, 10, 4);
  assert.equal(cs.length, 4);
  for (const [a, tip, b] of cs) {
    assert.ok(Math.abs(Math.hypot(tip.x, tip.y) - 10) < 1e-9);
    assert.ok(Math.hypot(a.x, a.y) > 10 && Math.hypot(b.x, b.y) > 10);
  }
});
