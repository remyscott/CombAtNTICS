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

const { angleDiff, isAimed, spreadHalf, aimState, errColor, gunStatus, ammoLook, fineAim, showsLof, overShape, chevrons, boreHalf, wedgeRays, BORE_MIN, isBlade, shapeReach, armReach, weaponAct, expected, kickOf } = await import('../public/js/crosshair.js');
const { armVigour } = await import('../shared/parts/weapons/armblade.js');
const { PARTS } = await import('../shared/parts/index.js');
const { KINDS } = await import('../shared/kinds.js');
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
  // Energy guns (no magazine): always ready, as the crosshair calls it (nothing vents any more).
  assert.ok(gunStatus({}).ready);
  assert.ok(gunStatus({}, false).ready);

  assert.equal(ammoLook({ n: 8, max: 8 }, false), 'ok');
  assert.equal(ammoLook({ n: 2, max: 8 }, false), 'low');
  assert.equal(ammoLook({ n: 3, max: 8 }, false), 'ok');
  assert.equal(ammoLook({ n: 1, max: 2 }, false), 'low');
  assert.equal(ammoLook({ n: 1, max: 1 }, false), 'ok');      // a single-shot gun, loaded
  assert.equal(ammoLook({ n: 0, max: 8 }, false), 'empty');
  assert.equal(ammoLook({ n: 0, max: 8 }, true), 'reload');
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
  const cs = chevrons(0, 0, 10, 4, 2, 0.3);
  assert.equal(cs.length, 4);
  for (const [a, tip, b] of cs) {
    assert.ok(Math.abs(Math.hypot(tip.x, tip.y) - 10) < 1e-9);
    assert.ok(Math.hypot(a.x, a.y) > 10 && Math.hypot(b.x, b.y) > 10);
    assert.ok(Math.abs(Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)) < 1e-9);
  }
});

test('boreHalf: as wide as the gun\'s barrel (or its round, if wider), never under the minimum', () => {
  const barrel = (id) => { const sh = KINDS[PARTS[id].meta.gun.kind].shapes[0], ys = sh.pts.map((p) => p[1]); return (Math.max(...ys) - Math.min(...ys)) / 2; };
  near(boreHalf(PARTS.sniper.meta), 0.07);          // its barrel is 0.14 m thick (the round only 0.1)
  near(boreHalf(PARTS.gun.meta), barrel('gun'));
  near(boreHalf(PARTS.cannon.meta), 0.28);          // a 0.56 m barrel, wider than its shell
  near(boreHalf(PARTS.akimbo.meta), barrel('akimbo'));   // one of the twin barrels, not both together
  near(boreHalf(PARTS.plasma.meta), 0.1);           // no barrel to go by: the bolt is a circle of radius 0.1
  assert.ok(boreHalf(PARTS.pulse.meta) >= BORE_MIN);
  assert.ok(boreHalf(PARTS.cannon.meta) > boreHalf(PARTS.heavy.meta) && boreHalf(PARTS.heavy.meta) > boreHalf(PARTS.gun.meta), 'upgrading the gun widens the bore');
  for (const id of Object.keys(PARTS)) if (isAimed({ slot: 'weapon', ent: {}, meta: PARTS[id].meta })) assert.ok(boreHalf(PARTS[id].meta) >= BORE_MIN, id);
});

test('wedgeRays: a truncated cone, a parallel band with no spread', () => {
  const band = wedgeRays(0.07, 0, 1);
  assert.equal(band.length, 2);
  near(band[0].oy, -0.07); near(band[1].oy, 0.07);
  for (const r of band) { near(r.dx, 1); near(r.dy, 0); }   // parallel: as wide at the end as at the start
  const cone = wedgeRays(0.07, 0.2, 10);
  near(cone[0].oy, -0.07); near(cone[10].oy, 0.07); near(cone[5].oy, 0);   // starts bore-wide, not at a point
  near(Math.atan2(cone[0].dy, cone[0].dx), -0.2); near(Math.atan2(cone[10].dy, cone[10].dx), 0.2);
  const width = (r, d) => Math.abs(r[10].oy + r[10].dy / r[10].dx * d - (r[0].oy + r[0].dy / r[0].dx * d));
  assert.ok(width(cone, 0) > 0.13 && width(cone, 10) > width(cone, 0) * 5, 'widens with distance from a non-zero start');
});

test('blades get the blade reticle: which parts, how far they reach, and the Arm Blade\'s stretch', () => {
  const fake = (id) => ({ slot: 'weapon', ent: {}, meta: PARTS[id].meta });
  for (const id of ['sword', 'greatsword', 'katana', 'armBlade', 'armTitan']) assert.ok(isBlade(fake(id)), id);
  for (const id of ['gun', 'beam', 'sniper']) assert.ok(!isBlade(fake(id)), id);
  near(shapeReach([{ t: 'poly', pts: [[0.25, -0.2], [1.95, 0], [0.25, 0.2]] }, { t: 'circle', x: 0.1, r: 0.2 }]), 1.95);
  // Tucked in at or inside NEAR (1.6 m), full stretch from FAR (4.6 m); the point 2.5 to 3.7 m out on a 1.95 m blade.
  const r = armReach(1, 1, 1.95);
  near(r.t, 0); near(r.min, 2.5); near(r.max, 3.69);
  near(armReach(3.1, 1, 1.95).t, 0.5);
  near(armReach(9, 1, 1.95).t, 1);
  near(armReach(3.1 * 1.35, 1.35, 1.95).t, 0.5);   // a Titan Arm's distances scale with it
  // The joints at full strength down to 30% energy, then weaker in proportion to a quarter when empty.
  near(armVigour(1), 1); near(armVigour(0.3), 1); near(armVigour(0), 0.25); near(armVigour(0.15), 0.625);
});

// A mech flown by hand: run(buttons, ticks) holds them, act() is what the reticle says of its first weapon.
function flown(weapon, config = {}) {
  const sim = new Sim({ map: MAPS.range ?? Object.values(MAPS)[0] });
  const mech = new Mech(sim, 1, { body: 'hover', weapons: [weapon], modules: [], config }, 30, 20);
  const part = mech.parts.find((p) => p.slot === 'weapon');
  const run = (buttons, ticks = 1) => { for (let i = 0; i < ticks; i++) { mech.input = { buttons, aimX: 3, aimY: 0 }; sim.step(); } };
  return { mech, part, run, act: () => weaponAct(part) };
}

test('weaponAct: what the fire button is doing, for each sort of weapon', () => {
  for (const id of Object.keys(PARTS).filter((k) => PARTS[k].meta.slot === 'weapon')) {
    const f = flown(id, { swordAim: 'mouse' });
    f.run(0, 5);
    assert.equal(f.act().mode, 'idle', id + ' at rest');
    f.run(BTN.FIRE1, 3);
    assert.ok(['work', 'charge', 'ready', 'reload'].includes(f.act().mode), id + ' pressed: ' + f.act().mode);
  }
  const sword = flown('sword', { swordAim: 'off' });
  sword.run(BTN.FIRE1, 3);
  assert.equal(sword.act().mode, 'idle', 'fire does nothing on a sword without the option');
  const whirl = flown('katana');
  whirl.run(BTN.FIRE1, 20);
  assert.equal(whirl.act().mode, 'work');
  const gun = flown('gun');
  gun.part.v[1] = 0;
  gun.run(BTN.FIRE1, 2);
  assert.equal(gun.act().mode, 'reload');
  const beam = flown('beam');
  beam.mech.energy = 0; beam.mech.input = { buttons: BTN.FIRE1, aimX: 1, aimY: 0 };
  assert.equal(beam.act().mode, 'blocked', 'dry');
  const rail = flown('railgun');
  rail.run(BTN.FIRE1, 10);
  assert.equal(rail.act().mode, 'charge');
  assert.ok(rail.act().k > 0 && rail.act().k < 1);
});

test('expected and kickOf: the answers a press waits for, and how hard the reticle jumps', () => {
  const { part, run } = flown('katana');
  run(BTN.FIRE1 | BTN.BRAKE);
  assert.equal(expected(part, 'press', 0).t, 'strike');
  run(0);
  assert.equal(expected(part, 'release', 100).t, 'slash');
  assert.equal(expected(part, 'release', 600), null, 'that was a Whirlwind');
  assert.equal(expected(flown('gun').part, 'press', 0), null);
  assert.equal(kickOf('slash'), 1);
  assert.equal(kickOf('swing'), 0);
  assert.ok(kickOf('shot', flown('smg').part) < kickOf('shot', flown('cannon').part));
});
