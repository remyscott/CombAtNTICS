// The rover tree's variants (Crusher, Dragster, Treads, Unicycle) and its second set of mods (Long-Travel
// Suspension, Sticky Tyres, Flame Exhaust, Roll Cage): each measured in the sim doing what its hangar text says,
// against the part without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, normalizeLoadout, loadoutCost } from '../shared/parts/index.js';
import { BTN, FLAG } from '../shared/constants.js';
import { BUILD, PLANTED_TAKEN } from '../shared/parts/bodies/momentum.js';
import { MAPS } from '../shared/maps.js';
import { quantDig } from '../shared/terrain/index.js';
import { TRAIL, N, ROCK, pass } from '../shared/drift.js';
import { CELL } from '../shared/cavern.js';

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// A ramp of `deg` degrees from x = 4 up 12 m to a long plateau.
function rampMap(deg) {
  const x1 = 4 + 12 / Math.tan(deg * Math.PI / 180);
  return { id: 'ramp', solids: [R(-80, 20, 400, 24), { t: 'poly', pts: [[4, 20], [x1, 8], [x1 + 300, 8], [x1 + 300, 20]] }], bounds: { ...range.bounds, x1: 400 } };
}
// A sheer wall 30 m high at x = 4.
const wall = { id: 'wall', solids: [R(-80, 20, 80, 24), R(4, -10, 8, 20)], bounds: range.bounds };
// Bumps 0.3 m high every 1.3 m.
const rubble = { id: 'rubble', solids: [R(-80, 20, 80, 24), ...Array.from({ length: 40 }, (_, i) => ({ t: 'poly', pts: [[4 + i * 1.3, 20], [4.2 + i * 1.3, 20 - 0.3 * (0.7 + 0.15 * (i % 3))], [4.5 + i * 1.3, 20 - 0.3 * (0.7 + 0.3 * (i % 2))], [4.7 + i * 1.3, 20]] }))], bounds: range.bounds };

// Mods are fitted after normalizing, so parked ones (not on offer in a game) still run here.
const lo = (body, mods = [], weapons = ['none', 'none']) => {
  const l = normalizeLoadout({ body, material: 'steel', modules: [], weapons });
  if (mods.length) l.mods = { ...l.mods, body: [...mods] };
  return l;
};
const NITRO = BTN.RIGHT | BTN.OVERCLOCK;
const tilt = (body) => { const a = body.getAngle(); return Math.abs(Math.atan2(Math.sin(a), Math.cos(a))); };
const onWheels = (m) => m.body.wheels.some((w) => m.sim.grounded(w.body, 0.3));

// A rover driven by a script: buttons(i) each tick, energy kept full unless `energy` says otherwise; each(i, mech)
// sees every tick. Returns what the run did.
function drive(body, mods, buttons, ticks, { map = range, x = 0, y = 18.8, settle = 60, full = true, each = null, weapons } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, lo(body, mods, weapons), x, y);
  for (let i = 0; i < settle; i++) sim.step();
  const y0 = mech.y, x0 = mech.x;
  let top = y0, vmax = 0, maxTilt = 0;
  for (let i = 0; i < ticks; i++) {
    if (full) mech.energy = mech.maxEnergy;
    mech.input = { buttons: buttons(i), aimX: 1, aimY: 0 };
    sim.step();
    sim.events.length = 0;
    top = Math.min(top, mech.y);
    vmax = Math.max(vmax, mech.core.body.getLinearVelocity().x);
    maxTilt = Math.max(maxTilt, tilt(mech.core.body));
    if (each) each(i, mech, sim);
  }
  return { sim, mech, h: y0 - top, vmax, dx: mech.x - x0, maxTilt };
}

// Turn every piece of a mech about its core by `angle` (lay it on its side or back).
function roll(mech, angle) {
  const c = mech.core.body.getPosition(), cs = Math.cos(angle), sn = Math.sin(angle);
  for (const e of mech.ents) {
    const p = e.body.getPosition(), dx = p.x - c.x, dy = p.y - c.y;
    e.body.setTransform(Vec2(c.x + dx * cs - dy * sn, c.y + dx * sn + dy * cs), e.body.getAngle() + angle);
    e.body.setAngularVelocity(0);
  }
}
// Ticks until a rover rolled over by `angle` is back on its wheels and stays there (a quarter of a second).
function righting(body, mods, angle, weapons) {
  let up = 0, at = -1;
  drive(body, mods, () => 0, 400, { weapons, each: (i, m) => {
    if (i === 0) roll(m, angle);
    up = Math.cos(m.core.body.getAngle()) > 0.8 && onWheels(m) ? up + 1 : 0;
    if (up === 15 && at < 0) at = i - 14;
  } });
  return at < 0 ? Infinity : at;
}

// ---- the tree -------------------------------------------------------------------------------------------------

test('rover tree: four new variants, four new mods, inherited by every variant that can use them', () => {
  for (const [id, parent, cost] of [['roverCrusher', 'roverMonster', 2], ['roverDragster', 'rover', 2], ['roverTreads', 'rover', 2], ['roverUnicycle', 'rover', 2]]) {
    const m = PARTS[id]?.meta;
    assert.ok(m, id);
    assert.equal(m.parent, parent, id);
    assert.equal(m.cost, cost, id);
    assert.equal(m.slot, 'body');
    assert.ok(m.name && m.desc && m.hp > 0, id);
  }
  const ids = PARTS.rover.meta.mods.map((m) => m.id);
  assert.deepEqual(ids, ['torque', 'bigWheels', 'hydraulics', 'nitroTank', 'rocketNitro', 'regenBrakes', 'suspension', 'stickyTyres', 'flameExhaust', 'rollCage', 'momentum', 'dynamo']);
  assert.deepEqual(PARTS.rover.meta.mods.slice(6).map((m) => m.cost), [1, 2, 1, 1, 1, 2]);
  // (Each variant words Torque Motors with its own speeds, and the Treads and Unicycle word one more; the Monster
  // Truck and Crusher add Heavy Landing: test/mods-bodies.test.js.)
  for (const id of ['roverDragster', 'roverUnicycle']) assert.deepEqual(PARTS[id].meta.mods.map((m) => m.id), ids, id);
  for (const id of ['roverMonster', 'roverCrusher']) assert.deepEqual(PARTS[id].meta.mods.map((m) => m.id), [...ids, 'heavyLanding'], id);
  // Treads cannot hop, so there is nothing for Hydraulics to load.
  assert.deepEqual(PARTS.roverTreads.meta.mods.map((m) => m.id), ids.filter((id) => id !== 'hydraulics'));
  const fresh = ['suspension', 'stickyTyres', 'flameExhaust', 'rollCage'];
  for (const body of ['rover', 'roverMonster', 'roverCrusher', 'roverDragster', 'roverTreads', 'roverUnicycle']) {
    const mech = new Mech(new Sim({ map: range }), 1, lo(body, fresh), 0, 18.8);
    assert.ok(fresh.every((id) => mech.body.has(id)), body);
  }
  // On offer: four of the ten, and each variant's own one on top. A build asking for all ten keeps those four.
  const offered = ['torque', 'bigWheels', 'nitroTank', 'suspension', 'momentum', 'dynamo'];
  const own = { roverMonster: ['heavyLanding'], roverCrusher: ['heavyLanding'], roverDragster: ['flameExhaust'], roverTreads: ['stickyTyres'], roverUnicycle: ['rollCage'] };
  for (const body of ['rover', 'roverMonster', 'roverCrusher', 'roverDragster', 'roverTreads', 'roverUnicycle']) {
    assert.deepEqual(CATALOG.bodies.find((b) => b.id === body).mods.map((m) => m.id), [...offered, ...(own[body] || [])], body);
  }
  const asked = normalizeLoadout({ body: 'rover', material: 'steel', modules: [], weapons: ['none', 'none'], mods: { body: ids } });
  assert.deepEqual(asked.mods.body, offered);
  assert.equal(loadoutCost(asked), 8);
  // The running gear: what each variant is built on.
  const gear = (body) => new Mech(new Sim({ map: range }), 1, lo(body), 0, 18.8).ents.map((e) => e.kind.name);
  assert.deepEqual(gear('rover'), ['roverCore', 'roverWheel', 'roverWheel']);
  assert.deepEqual(gear('roverCrusher'), ['roverCore', 'crusherWheel', 'crusherWheel']);
  assert.deepEqual(gear('roverDragster'), ['dragsterCore', 'dragsterWheel', 'dragsterFront']);
  assert.deepEqual(gear('roverTreads'), ['treadCore', ...Array(5).fill('treadWheel')]);
  assert.deepEqual(gear('roverUnicycle'), ['unicycleCore', 'unicycleWheel']);
});

test('the plain rover drives as it did: none of the new code touches it without the new mods', () => {
  const plain = drive('rover', [], () => BTN.RIGHT, 300);
  // (five seconds flat out: its stride has built it to BUILD times its speed, bodies/momentum.js)
  assert.ok(Math.abs(plain.vmax - PARTS.rover.meta.spec.speed * BUILD) < 1, `top speed ${plain.vmax.toFixed(2)}`);
  const hop = drive('rover', [], (i) => (i < 3 ? BTN.JUMP : 0), 100).h;
  assert.ok(hop > 5.5 && hop < 7.5, `hop ${hop.toFixed(2)}`);
  const mech = plain.mech;
  assert.equal(mech.body.v.length, 10);   // (the last two: its stride, and its grace on a wall it held)
  assert.equal(mech.body.damageScale('kinetic'), PLANTED_TAKEN, 'on its wheels: planted');
  assert.equal(mech.body.axles[0].getSpringFrequencyHz(), PARTS.rover.meta.spec.hz);
});

// ---- variants -------------------------------------------------------------------------------------------------

test('Crusher: spiked tyres crush what they land on far harder than the monster truck, and bite what they roll into', (t) => {
  // Dropped wheel-first onto a parked walker from 5 m up.
  const crush = (body) => {
    const sim = new Sim({ map: range });
    new Mech(sim, 2, normalizeLoadout({ body: 'walker', material: 'steel', modules: ['coreTungsten'], weapons: ['none', 'none'] }), 0, 18.8);
    for (let i = 0; i < 40; i++) sim.step();
    new Mech(sim, 1, lo(body), PARTS[body].meta.spec.wx, 12);
    let dealt = 0;
    for (let i = 0; i < 120; i++) {
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid === 2 && e.by === 1) dealt += e.d;
      sim.events.length = 0;
    }
    return dealt;
  };
  // Driven into a parked rover for three seconds, hopping onto it once.
  const grind = (body) => {
    const sim = new Sim({ map: range });
    new Mech(sim, 2, lo('rover'), 6, 18.8);
    const truck = new Mech(sim, 1, lo(body), 0, 18.8);
    for (let i = 0; i < 40; i++) sim.step();
    let dealt = 0;
    for (let i = 0; i < 180; i++) {
      truck.input = { buttons: BTN.RIGHT | (i === 20 ? BTN.JUMP : 0), aimX: 1, aimY: 0 };
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid === 2 && e.by === 1) dealt += e.d;
      sim.events.length = 0;
    }
    return dealt;
  };
  const m = crush('roverMonster'), c = crush('roverCrusher'), gm = grind('roverMonster'), gc = grind('roverCrusher');
  t.diagnostic(`landing on a walker: monster ${m.toFixed(1)}, crusher ${c.toFixed(1)}; driving into a rover: ${gm.toFixed(1)} -> ${gc.toFixed(1)}`);
  assert.ok(c > m * 2 && c > 10, `crush ${m.toFixed(1)} -> ${c.toFixed(1)}`);
  assert.ok(gc > gm * 2 && gc > 4, `grind ${gm.toFixed(1)} -> ${gc.toFixed(1)}`);
  // Otherwise it is the monster truck.
  assert.ok(Math.abs(drive('roverCrusher', [], () => BTN.RIGHT, 300).vmax - drive('roverMonster', [], () => BTN.RIGHT, 300).vmax) < 0.3);
});

test('Dragster: the fastest thing on the ground, but it struggles up slopes and barely hops', (t) => {
  const v = (body, mods = []) => drive(body, mods, () => BTN.RIGHT, 300).vmax;
  const drag = drive('roverDragster', [], () => BTN.RIGHT, 300), rover = v('rover'), torque = v('rover', ['torque']);
  const climb = (body, deg) => drive(body, [], () => BTN.RIGHT, 480, { map: rampMap(deg), x: 2 }).h;
  const hop = (body) => drive(body, [], (i) => (i < 3 ? BTN.JUMP : 0), 100).h;
  t.diagnostic(`top speed ${drag.vmax.toFixed(1)} m/s (rover ${rover.toFixed(1)}, with torque motors ${torque.toFixed(1)}); 40° ramp ${climb('roverDragster', 40).toFixed(1)} m, 45° ${climb('roverDragster', 45).toFixed(1)} m (rover ${climb('rover', 45).toFixed(1)}); hop ${hop('roverDragster').toFixed(1)} m (rover ${hop('rover').toFixed(1)})`);
  assert.ok(drag.vmax > rover * 1.25 && drag.vmax > torque * 1.05, `${drag.vmax.toFixed(1)} m/s`);
  for (const body of ['roverMonster', 'roverTreads', 'roverUnicycle']) assert.ok(drag.vmax > v(body) * 1.3, body);
  // The wheelie bar keeps it off its tail at the launch. (Two seconds: later it runs off the end of the floor.)
  const launch = drive('roverDragster', [], () => BTN.RIGHT, 120);
  assert.ok(launch.maxTilt < 0.5, `launch tilt ${launch.maxTilt.toFixed(2)}`);
  // A ramp the rover drives straight up stops it at the foot; a gentler one it manages.
  assert.ok(climb('roverDragster', 40) > 11, '40° ramp');
  assert.ok(climb('roverDragster', 45) < 3 && climb('rover', 45) > 11, '45° ramp');
  assert.ok(hop('roverDragster') < hop('rover') * 0.5, 'hop');
});

test('Treads: slow and the toughest, climbs ramps nothing else can, and has no hop', (t) => {
  const treads = drive('roverTreads', [], () => BTN.RIGHT, 300), rover = drive('rover', [], () => BTN.RIGHT, 300);
  const climb = (body, deg) => drive(body, [], () => BTN.RIGHT, 480, { map: rampMap(deg), x: 2 }).h;
  const c60 = { treads: climb('roverTreads', 60), rover: climb('rover', 60), monster: climb('roverMonster', 60), unicycle: climb('roverUnicycle', 60) };
  t.diagnostic(`top speed ${treads.vmax.toFixed(1)} m/s (rover ${rover.vmax.toFixed(1)}); 60° ramp ${JSON.stringify(Object.fromEntries(Object.entries(c60).map(([k, h]) => [k, +h.toFixed(1)])))}`);
  assert.ok(treads.vmax < rover.vmax * 0.8, 'slow');
  assert.ok(c60.treads > 11 && c60.rover < 6 && c60.monster < 6 && c60.unicycle < 6, '60° ramp');
  for (const id of ['rover', 'roverMonster', 'roverCrusher', 'roverDragster', 'roverUnicycle']) assert.ok(PARTS.roverTreads.meta.hp > PARTS[id].meta.hp, id);
  assert.equal(treads.mech.body.axles.length, 5);
  assert.ok(treads.mech.body.spec.wheels.every((w) => w.drive));
  // Jump does nothing: no lift, no energy.
  const hop = drive('roverTreads', [], (i) => (i < 3 ? BTN.JUMP : 0), 100, { full: false });
  assert.ok(hop.h < 0.2, `rose ${hop.h.toFixed(2)} m`);
});

test('Unicycle: a gyro keeps it upright through starts, stops, nitro and hops; it turns on the spot; a hard knock bowls it over and it gets back up', (t) => {
  for (const [what, keys] of [['driving', () => BTN.RIGHT], ['nitro', () => NITRO], ['zigzag', (i) => (Math.floor(i / 40) % 2 ? BTN.LEFT : BTN.RIGHT)], ['hopping', (i) => BTN.RIGHT | (i % 60 < 3 ? BTN.JUMP : 0)]]) {
    let fell = 0;
    const r = drive('roverUnicycle', [], keys, 300, { each: (i, m) => { fell = Math.max(fell, m.body.v[5]); } });
    assert.ok(r.maxTilt < 0.45 && fell === 0, `${what}: tilted ${r.maxTilt.toFixed(2)}`);
    if (what === 'hopping') assert.ok(r.h > 4 && r.dx > 30, `hopping: ${r.h.toFixed(1)} m high, ${r.dx.toFixed(1)} m along`);
  }
  // Flat out one way, then the other: ticks until it is doing 3 m/s back the way it came.
  const turn = (body) => {
    let at = -1;
    drive(body, [], (i) => (i < 120 ? BTN.RIGHT : BTN.LEFT), 240, { each: (i, m) => { if (at < 0 && i >= 120 && m.core.body.getLinearVelocity().x < -3) at = i - 120; } });
    return at;
  };
  const uni = turn('roverUnicycle'), rover = turn('rover');
  t.diagnostic(`turns round in ${uni} ticks (rover ${rover})`);
  assert.ok(uni > 0 && uni < rover * 0.8, `${uni} against ${rover}`);
  // Knocks: the chassis set spinning. A nudge is held; a hard knock tips it, and it is back up and balanced soon after.
  const knock = (spin) => {
    let fell = false, back = -1, worst = 0;
    drive('roverUnicycle', [], () => 0, 240, { each: (i, m) => {
      if (i === 10) m.core.body.setAngularVelocity(spin);
      if (i <= 10) return;
      if (m.body.v[5] > 0) fell = true;
      worst = Math.max(worst, tilt(m.core.body));
      if (fell && back < 0 && m.body.v[6] > 0 && Math.cos(m.core.body.getAngle()) > 0.95) back = i - 10;
    } });
    return { fell, back, worst };
  };
  const nudge = knock(4), hard = knock(12);
  t.diagnostic(`hard knock: tilted ${hard.worst.toFixed(2)} rad, balanced again after ${hard.back} ticks`);
  assert.ok(!nudge.fell && nudge.worst < 0.2, 'a nudge is held');
  assert.ok(hard.fell && hard.worst > 1.2, 'a hard knock tips it');
  assert.ok(hard.back > 0 && hard.back < 180, `back up after ${hard.back} ticks`);
});

// ---- mods -----------------------------------------------------------------------------------------------------

test('Long-Travel Suspension: lands from a height without bouncing, and crosses rubble with less jolting', (t) => {
  // Dropped from 6 m: after the wheels touch, how fast it is thrown back up.
  const drop = (body, mods) => {
    let touched = false, up = 0;
    drive(body, mods, () => 0, 150, { settle: 0, y: 12.8, each: (i, m) => {
      if (!touched && onWheels(m)) touched = true;
      if (touched) up = Math.min(up, m.core.body.getLinearVelocity().y);
    } });
    return -up;
  };
  // Rubble at full throttle: the hardest jolt (change of vertical speed in a tick) and the distance made.
  const cross = (body, mods) => {
    let jolt = 0, last = 0;
    const r = drive(body, mods, () => BTN.RIGHT, 240, { map: rubble, each: (i, m) => {
      const vy = m.core.body.getLinearVelocity().y;
      jolt = Math.max(jolt, Math.abs(vy - last)); last = vy;
    } });
    return { jolt, dx: r.dx };
  };
  const report = [];
  for (const body of ['rover', 'roverMonster', 'roverTreads']) {
    const a = drop(body, []), b = drop(body, ['suspension']);
    report.push(`${body} bounces back at ${a.toFixed(1)} -> ${b.toFixed(1)} m/s`);
    assert.ok(b < a * 0.7, report.at(-1));
  }
  for (const body of ['rover', 'roverMonster']) {
    const a = cross(body, []), b = cross(body, ['suspension']);
    report.push(`${body} over rubble: jolt ${a.jolt.toFixed(1)} -> ${b.jolt.toFixed(1)}, ${a.dx.toFixed(1)} -> ${b.dx.toFixed(1)} m`);
    assert.ok(b.jolt < a.jolt * 0.9 && b.dx > a.dx, report.at(-1));
  }
  t.diagnostic(report.join('; '));
  // Softer springs.
  const spring = (mods) => drive('rover', mods, () => 0, 1).mech.body.axles[0].getSpringFrequencyHz();
  assert.ok(spring(['suspension']) < spring([]) * 0.6);
});

test('Sticky Tyres: up a sheer wall for a bounded time, up ramps too steep to drive, and the grip comes back on the ground', (t) => {
  let ranOut = -1, back = -1;
  const sticky = drive('rover', ['stickyTyres'], () => BTN.RIGHT, 360, { map: wall, each: (i, m) => {
    if (ranOut < 0 && m.body.v[4] === 0) ranOut = i;
    if (ranOut >= 0 && back < 0 && 18.8 - m.y < 1 && onWheels(m)) back = i;
  } });
  const full = sticky.mech.body.constructor === PARTS.rover ? new Mech(new Sim({ map: range }), 1, lo('rover', ['stickyTyres']), 0, 18.8).body.v[4] : 0;
  const plain = drive('rover', [], () => BTN.RIGHT, 360, { map: wall });
  t.diagnostic(`wall: plain ${plain.h.toFixed(1)} m, sticky ${sticky.h.toFixed(1)} m; grip gone after ${ranOut} ticks, back on the floor at ${back}`);
  // (Every rover climbs a little way: see the climbing tests below.)
  assert.ok(plain.h < 5, `plain climbed ${plain.h.toFixed(1)} m`);
  assert.ok(sticky.h > 6 && sticky.h > plain.h * 2, `sticky climbed ${sticky.h.toFixed(1)} m`);
  // Bounded: the grip runs out about 1.2 s into the climb and it comes back down.
  assert.ok(ranOut > 60 && ranOut < 160, `ran out at ${ranOut}`);
  assert.ok(back > ranOut && back < ranOut + 120, `back down at ${back}`);
  // On the floor (throttle off) it all comes back, at twice the rate it went.
  let grip = [];
  drive('rover', ['stickyTyres'], (i) => (i < 140 ? BTN.RIGHT : 0), 300, { map: wall, each: (i, m) => { if (i === 139 || i === 299) grip.push(m.body.v[4]); } });
  assert.ok(full > 60 && grip[0] < full && grip[1] === full, `grip ${grip} of ${full}`);
  // Steep ramps.
  const climb = (mods, deg) => drive('rover', mods, () => BTN.RIGHT, 480, { map: rampMap(deg), x: 2 }).h;
  const r60 = [climb([], 60), climb(['stickyTyres'], 60)];
  t.diagnostic(`60° ramp: ${r60[0].toFixed(1)} -> ${r60[1].toFixed(1)} m`);
  assert.ok(r60[0] < 6 && r60[1] > 11, `60° ramp ${r60.map((h) => h.toFixed(1))}`);
  // Much more grip.
  const f = (mods) => drive('rover', mods, () => 0, 1).mech.body.wheels[0].body.getFixtureList().getFriction();
  assert.ok(Math.abs(f(['stickyTyres']) / f([]) - 1.7) < 1e-9);
});

test('Flame Exhaust: while nitro burns, whatever follows close behind burns', (t) => {
  // Two of the same rover in a nitro race, the second 2.6 m behind (just clear of the first).
  const chase = (mods, lead, body = 'rover', gap = 2.6) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo(body, mods), -40, 18.8), b = new Mech(sim, 2, lo(body), -40 - gap, 18.8);
    for (let i = 0; i < 40; i++) sim.step();
    let dealt = 0, kinds = new Set();
    for (let i = 0; i < 120; i++) {
      a.energy = a.maxEnergy; b.energy = b.maxEnergy;
      a.input = { buttons: lead, aimX: 1, aimY: 0 };
      b.input = { buttons: NITRO, aimX: 1, aimY: 0 };
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid === 2 && e.by === 1) { dealt += e.d; kinds.add(e.k); }
      sim.events.length = 0;
    }
    return { dealt, kinds: [...kinds] };
  };
  const burn = chase(['flameExhaust'], NITRO), none = chase([], NITRO), cold = chase(['flameExhaust'], BTN.RIGHT);
  const long = chase(['flameExhaust'], NITRO, 'roverDragster', 3.6);
  t.diagnostic(`two seconds behind: ${burn.dealt.toFixed(1)} damage (dragster ${long.dealt.toFixed(1)}), ${none.dealt} without the mod, ${cold.dealt} without nitro`);
  assert.ok(burn.dealt >= 27 && burn.dealt <= 41, `${burn.dealt}`);   // (the chaser, on its wheels, is planted: 0.9 of it)
  assert.deepEqual(burn.kinds, ['energy']);
  assert.ok(long.dealt >= 30, 'the dragster burns from its own tail');
  assert.equal(none.dealt, 0);
  assert.equal(cold.dealt, 0);
  // The browser's prediction never decides damage.
  const sim = new Sim({ map: range, authoritative: false });
  const a = new Mech(sim, 1, lo('rover', ['flameExhaust']), 0, 18.8);
  new Mech(sim, 2, lo('rover'), -2.6, 18.8);
  for (let i = 0; i < 90; i++) { a.input = { buttons: NITRO, aimX: 1, aimY: 0 }; sim.step(); }
  assert.ok(!sim.events.some((e) => e.t === 'hit'));
});

test('Roll Cage: rights itself much faster, and on its side or back takes a quarter of the kinetic damage', (t) => {
  const report = [];
  let plainTotal = 0, cageTotal = 0;
  for (const body of ['rover', 'roverMonster', 'roverDragster', 'roverTreads', 'roverUnicycle']) {
    for (const angle of [Math.PI, Math.PI / 2]) {
      const a = righting(body, [], angle), b = righting(body, ['rollCage'], angle);
      report.push(`${body} ${angle > 2 ? 'back' : 'side'} ${a}->${b}`);
      assert.ok(b < a, report.at(-1));
      plainTotal += a; cageTotal += b;
    }
  }
  // With weapons hanging off it too.
  for (const weapons of [['minigun', 'none'], ['sword', 'sword']]) {
    const a = righting('rover', [], Math.PI, weapons), b = righting('rover', ['rollCage'], Math.PI, weapons);
    report.push(`rover+${weapons[0]} back ${a}->${b}`);
    assert.ok(b < a, report.at(-1));
    plainTotal += a; cageTotal += b;
  }
  t.diagnostic(`ticks to be back on its wheels: ${report.join(', ')}; total ${plainTotal} -> ${cageTotal}`);
  assert.ok(cageTotal < plainTotal * 0.7, `${plainTotal} -> ${cageTotal}`);
  // Damage: a quarter of the kinetic damage while it is over, all of it upright, and other kinds untouched.
  const sim = new Sim({ map: range });
  const caged = new Mech(sim, 1, lo('rover', ['rollCage']), 0, 0), plain = new Mech(sim, 2, lo('rover'), 10, 0);
  assert.equal(caged.damageScale('kinetic'), 1);
  roll(caged, Math.PI); roll(plain, Math.PI);
  assert.equal(caged.damageScale('kinetic'), 0.25);
  assert.equal(caged.damageScale('energy'), 1);
  assert.equal(plain.damageScale('kinetic'), 1);
  roll(caged, -Math.PI / 2);
  assert.equal(caged.damageScale('kinetic'), 0.25, 'on its side too');
  // And it shows: a hoop over the chassis.
  assert.equal(caged.core.kind.name, 'roverCoreCage');
  assert.ok(caged.core.kind.shapes.length > plain.core.kind.shapes.length);
});

test('Regen Brakes never pulls an overcharged Unstable Battery back down to full', () => {
  const sim = new Sim({ map: range });
  const l = normalizeLoadout({ body: 'rover', material: 'steel', modules: [], weapons: ['none', 'none'], battery: 'unstable' });
  l.mods = { ...l.mods, body: ['regenBrakes'] };
  const mech = new Mech(sim, 1, l, 0, 18.8);
  assert.equal(mech.loadout.battery, 'unstable');
  assert.ok(mech.body.has('regenBrakes'));
  for (let i = 0; i < 60; i++) sim.step();
  for (let i = 0; i < 120; i++) { mech.energy = mech.maxEnergy; mech.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; sim.step(); }
  mech.energy = mech.maxEnergy * 1.2;
  let low = Infinity;
  for (let i = 0; i < 60; i++) { const e0 = mech.energy; mech.input = { buttons: 0, aimX: 1, aimY: 0 }; sim.step(); low = Math.min(low, mech.energy - e0); }
  assert.ok(low >= 0, `braking took ${(-low).toFixed(3)} energy off an overcharged battery`);
  assert.ok(mech.energy > mech.maxEnergy * 1.2);
});

// ---- climbing and wall jumps ----------------------------------------------------------------------------------

// A pit 5 m across and 3 m deep with sheer walls: its floor at y = 23, the ground either side at y = 20.
const B30 = { x0: -80, y0: -80, x1: 80, y1: 30, killY: 40 };
const pit = { id: 'pit', solids: [R(-80, 20, -2.5, 30), R(2.5, 20, 80, 30), R(-2.5, 23, 2.5, 30)], bounds: B30 };
// A shaft 3.5 m across and 60 m deep.
const shaft = { id: 'shaft', solids: [R(-80, 20, 80, 24), R(-5.75, -40, -1.75, 20), R(1.75, -40, 5.75, 20)], bounds: B30 };
// A crater blown in the Drift's road (map.drift.dig, as a blast's dig is): centred a metre under a level stretch,
// 2.2 m in radius, so a bowl about 3.3 m deep and 4 m across at the road, its upper sides sheer.
function crater() {
  const map = MAPS.drift.instance({ k0: 5 }), st = map.drift.strip;
  const ok = (c) => [0, 1, 2, 3].every((d) => st.cell(c, st.floorAt(c) + d) === ROCK) && [1, 2, 3].every((d) => pass(st.cell(c, st.floorAt(c) - d)));
  let c = (map.drift.k0 + TRAIL + 3) * N;
  while (![-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].every((d) => ok(c + d) && st.floorAt(c + d) === st.floorAt(c))) c++;
  const x = (c + 0.5) * CELL, y = st.floorAt(c) * CELL;
  assert.ok(map.drift.dig(...quantDig(x, y + 1, 2.2, 1)), 'the dig took no rock');
  let depth = 0;
  while (depth < 6 && !map.drift.solidAt(x, y + depth + 0.05)) depth += 0.05;
  return { map, x, y, depth, half: 2.2 };
}
const where = (place) => (place === pit ? { map: pit, x: 0, y: 20, depth: 3, half: 2.5 } : place);

// A rover driven by script(i, mech), which sees it each tick before it steps. climb: false empties its grip first,
// so it is the rover as it was before it could climb.
function scripted(body, mods, map, x, y, script, ticks, { climb = true, each = null, full = true } = {}) {
  const sim = new Sim({ map }), mech = new Mech(sim, 1, lo(body, mods), x, y);
  if (!climb) { mech.body.climbMax = 0; mech.body.v[4] = 0; }
  for (let i = 0; i < 60; i++) sim.step();
  for (let i = 0; i < ticks; i++) {
    if (full) mech.energy = mech.maxEnergy;
    mech.input = { buttons: script(i, mech), aimX: 1, aimY: 0 };
    sim.step();
    sim.events.length = 0;
    if (each && each(i, mech, sim) === false) break;
  }
  return mech;
}
// The way out of a pit: drive at the wall on `side`; once the wheels have held it `hold` ticks (or after `late`
// ticks whatever happens), jump and drive the other way. Returns the tick it was out (over the lip, past it), or -1.
function escape(body, place, { side = -1, hold = 12, late = 90, climb = true, mods = [] } = {}) {
  const { map, x, y, depth, half } = where(place);
  const into = side < 0 ? BTN.LEFT : BTN.RIGHT, away = side < 0 ? BTN.RIGHT : BTN.LEFT;
  let held = 0, j = -1, out = -1;
  scripted(body, mods, map, x, y + depth - 1.3, (i, m) => {
    if (j < 0 && m.body.v[9] !== 0) held++;
    if (j < 0 && (held >= hold || i >= late)) j = i;
    return j < 0 ? into : away | (i - j < 3 ? BTN.JUMP : 0);
  }, 300, { climb, each: (i, m) => { if (m.y < y - 0.3 && Math.abs(m.x - x) > half + 0.8) { out = i; return false; } } });
  return out;
}

test('every rover climbs a little way up a wall and lets go; Sticky Tyres go much further; the grip comes back on easy ground', (t) => {
  const up = (body, mods) => drive(body, mods, () => BTN.RIGHT, 360, { map: wall, x: 2 }).h;
  const report = [];
  for (const body of ['rover', 'roverMonster', 'roverCrusher', 'roverDragster', 'roverTreads', 'roverUnicycle']) {
    const a = up(body, []), b = up(body, ['stickyTyres']);
    report.push(`${body} ${a.toFixed(1)} -> ${b.toFixed(1)}`);
    assert.ok(a < 4.5, `${body}: ${a.toFixed(1)} m without the mod`);
    // (The Dragster's long nose and one driven wheel get it hardly anywhere up a wall, with the mod or without.)
    if (body === 'roverDragster') continue;
    assert.ok(a > 1.2, `${body}: ${a.toFixed(1)} m`);
    assert.ok(b > a * 1.4 && b > 4, `${body}: sticky ${b.toFixed(1)} m against ${a.toFixed(1)}`);
  }
  t.diagnostic(`up a sheer wall, plain -> sticky (m): ${report.join(', ')}`);
  // Bounded: the grip runs out about half a second into the climb (twice that at most, while it turns up to the wall),
  // it comes back down and stays down however long the throttle is held, and on the floor the grip comes back.
  let held = -1, gone = -1, grip = [];
  const m = scripted('rover', [], wall, 2, 18.8, (i) => (i < 240 ? BTN.RIGHT : 0), 300, { each: (i, m) => {
    if (held < 0 && m.body.v[9] !== 0) held = i;
    if (held >= 0 && gone < 0 && m.body.v[4] === 0) gone = i;
    if (i === 239 || i === 299) grip.push(m.body.v[4]);
    if (i === 239) assert.ok(m.y > 18.3 && onWheels(m), `still up the wall after four seconds at ${m.y.toFixed(2)}`);
  } });
  t.diagnostic(`held at ${held}, grip gone at ${gone}, ${grip[0]} left on the floor after four seconds, ${grip[1]} after one off the throttle`);
  assert.ok(held >= 0 && gone - held >= 25 && gone - held <= 65, `grip gone ${gone - held} ticks after it took hold`);
  assert.ok(grip[0] < m.body.climbMax && grip[1] === m.body.climbMax, `grip ${grip}`);
  assert.equal(m.body.climbMax, 30);
  // No throttle, no hold: it never clings to anything at rest.
  scripted('rover', [], wall, 2.6, 18.8, () => 0, 120, { each: (i, m) => assert.equal(m.body.v[9], 0) });
});

test('a rover in a pit climbs a wall and kicks off it to get out, where without the climb it stays in', (t) => {
  const report = [];
  for (const [what, place, bodies, by] of [['5x3 m pit', pit, ['rover', 'roverMonster', 'roverUnicycle'], 150], ['Drift crater', crater(), ['rover'], 100]]) {
    if (place !== pit) {
      report.push(`crater ${place.depth.toFixed(1)} m deep`);
      assert.ok(place.depth > 3 && place.depth < 3.6, report.at(-1));
    }
    for (const body of bodies) for (const side of [-1, 1]) {
      const now = escape(body, place, { side }), before = escape(body, place, { side, climb: false });
      report.push(`${what} ${body} ${side < 0 ? 'left' : 'right'}: out at ${now} (without the climb ${before})`);
      assert.ok(now > 0 && now < by, report.at(-1));
      assert.ok(before < 0 || before > 150, report.at(-1));
    }
  }
  t.diagnostic(report.join('; '));
  // The Dragster's 60% hop and the Treads' none do not kick it out of the 3 m pit; Treads still climb most of the way.
  assert.equal(escape('roverDragster', pit), -1);
  let treads = Infinity;
  scripted('roverTreads', [], pit, 0, 21.7, () => BTN.LEFT, 120, { each: (i, m) => { treads = Math.min(treads, m.y); } });
  assert.ok(treads < 21, `the Treads got to ${treads.toFixed(2)}`);
});

test('a wall jump: off the wall and up for a hop\'s cost, harder with a charged Hydraulics release; not for the Treads', (t) => {
  // Up the wall at x = 4 until the wheels have held it `hold` ticks, then jump held `charge` ticks. What the kick did.
  const kick = (body, mods, hold, charge = 1) => {
    let held = 0, j = -1, out = null, e0 = 0, v4 = 0;
    scripted(body, mods, wall, 2, 18.8, (i, m) => {
      if (j < 0 && m.body.v[9] !== 0) held++;
      if (j < 0 && held >= hold) j = i;
      e0 = m.energy; v4 = m.body.v[4];
      return BTN.RIGHT | (j >= 0 && i - j < charge ? BTN.JUMP : 0);
    }, 150, { full: false, each: (i, m) => {
      m.energy = Math.max(m.energy, 50);
      if (!out && m.body.v[1] === 10) { const v = m.core.body.getLinearVelocity(); out = { vx: v.x, vy: v.y, took: v4 - m.body.v[4], spent: e0 - m.energy, wall: m.body.v[9], tick: i }; }
    } });
    return out;
  };
  const plain = kick('rover', [], 12);
  t.diagnostic(`kick ${plain.vx.toFixed(1)}, ${plain.vy.toFixed(1)} m/s, took ${plain.took} ticks of grip and ${plain.spent.toFixed(2)} energy`);
  assert.ok(plain.vx < -6 && plain.vy < -9, 'off the wall (at +x) and up');
  assert.ok(plain.took >= 15 && plain.took <= 16 && plain.wall === 0, `took ${plain.took} of the grip`);
  assert.ok(plain.spent > 1.5 && plain.spent < 2.2, `spent ${plain.spent.toFixed(2)}: a hop's 2, less the tick's recharge`);
  // Hydraulics: a tap kicks as a plain rover does; a charge held while it climbs kicks off harder.
  const tap = kick('rover', ['hydraulics'], 12, 1), charged = kick('rover', ['hydraulics'], 4, 25);
  t.diagnostic(`hydraulics: tap ${tap.vx.toFixed(1)}, ${tap.vy.toFixed(1)}; charged ${charged.vx.toFixed(1)}, ${charged.vy.toFixed(1)} m/s`);
  assert.ok(Math.abs(tap.vy - plain.vy) < 1, 'a tap is a plain kick');
  assert.ok(charged.vy < tap.vy * 1.12 && charged.vx < tap.vx * 1.12 && charged.wall === 0, 'a charged kick is harder');
  // The Treads cannot hop, so jump does nothing on a wall either.
  let lock = 0;
  const treads = scripted('roverTreads', [], wall, 2, 18.8, (i) => BTN.RIGHT | (i % 20 === 10 ? BTN.JUMP : 0), 120, { each: (i, m) => { lock = Math.max(lock, m.body.v[1]); } });
  assert.equal(lock, 0, 'the Treads kicked off');
  assert.ok(treads.body.climbMax === 30);
});

test('climbing a shaft wall to wall is bounded by the grip: two kicks a climb without the mod, more with it', (t) => {
  // Drive into one wall; each time the wheels hold, jump and turn for the other. Kicks between landings, and the top.
  const climbShaft = (body, mods) => {
    let dir = 1, kicks = 0, most = 0, bursts = [], y0 = 0, top = Infinity, lastJump = -99;
    scripted(body, mods, shaft, 0, 18.8, (i, m) => {
      if (i === 0) y0 = m.y;
      const press = m.body.v[9] !== 0 && !onWheels(m) && i - lastJump > 12;
      if (press) lastJump = i;
      return (dir > 0 ? BTN.RIGHT : BTN.LEFT) | (press ? BTN.JUMP : 0);
    }, 900, { each: (i, m) => {
      top = Math.min(top, m.y);
      if (m.body.v[1] === 10 && lastJump === i) { kicks++; dir = -dir; }
      if (onWheels(m) && m.y > 18) { if (kicks) bursts.push(kicks); most = Math.max(most, kicks); kicks = 0; }
    } });
    return { most, bursts, h: y0 - top };
  };
  const plain = climbShaft('rover', []), sticky = climbShaft('rover', ['stickyTyres']), monster = climbShaft('roverMonster', []);
  t.diagnostic(`kicks between landings: plain ${plain.bursts}, sticky ${sticky.bursts}, monster ${monster.bursts}; highest ${plain.h.toFixed(1)}, ${sticky.h.toFixed(1)}, ${monster.h.toFixed(1)} m`);
  for (const r of [plain, monster]) assert.ok(r.most >= 2 && r.most <= 2 && r.h < 12, JSON.stringify(r));
  assert.ok(sticky.most > plain.most && sticky.most <= 5 && sticky.h < 25, JSON.stringify(sticky));
});

test('prediction: climbing and wall jumps are followed exactly by the browser', () => {
  const runs = [['rover', [], pit], ['roverMonster', ['hydraulics'], pit], ['roverUnicycle', [], pit], ['roverTreads', [], pit],
    ['roverDragster', [], pit], ['rover', ['stickyTyres', 'hydraulics'], shaft], ['rover', [], shaft], ['roverCrusher', [], shaft]];
  for (const [body, mods, map] of runs) {
    const y = map === pit ? 21.7 : 18.8;
    const server = new Sim({ map }), client = new Sim({ map, authoritative: false });
    const sm = new Mech(server, 1, lo(body, mods), 0, y), cm = new Mech(client, 1, lo(body, mods), 0, y, sm.ids);
    let dir = -1, held = 0;
    for (let i = 0; i < 360; i++) {
      // (The script reads the server's rover; both are fed what it decides.)
      if (sm.body.v[9] !== 0) held++;
      const jump = held >= 8 || (i % 90 > 60 && i % 90 < 64);
      if (held >= 8) { held = 0; dir = -dir; }
      sm.input = cm.input = { buttons: (dir > 0 ? BTN.RIGHT : BTN.LEFT) | (jump ? BTN.JUMP : 0), aimX: 1, aimY: 0 };
      server.step(); client.step();
      server.events.length = client.events.length = 0;
      let err = 0;
      for (let j = 0; j < sm.ents.length; j++) {
        const p = sm.ents[j].body.getPosition(), q = cm.ents[j].body.getPosition();
        err = Math.max(err, Math.hypot(p.x - q.x, p.y - q.y));
      }
      assert.ok(err < 0.02, `${body} ${mods} on ${map.id}: off by ${err.toFixed(3)} m at tick ${i}`);
    }
    assert.deepEqual(cm.getVars(), sm.getVars(), `${body} ${mods}`);
  }
});

// ---- prediction ---------------------------------------------------------------------------------------------

test('prediction: every new variant with every new mod is followed exactly by the browser', () => {
  function script(seed) {
    let s = seed >>> 0, buttons = 0;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const bits = [BTN.LEFT, BTN.RIGHT, BTN.JUMP, BTN.OVERCLOCK, BTN.FIRE1];
    return (i) => {
      if (i % 15 === 0) { buttons = 0; for (const b of bits) if (rnd() < 0.4) buttons |= b; }
      return { buttons, aimX: 1, aimY: 0 };
    };
  }
  const all = ['torque', 'hydraulics', 'nitroTank', 'rocketNitro', 'suspension', 'stickyTyres', 'flameExhaust', 'rollCage'];
  let k = 0;
  for (const body of ['roverCrusher', 'roverDragster', 'roverTreads', 'roverUnicycle']) {
    for (const map of [range, wall]) {
      const server = new Sim({ map }), client = new Sim({ map, authoritative: false });
      const sm = new Mech(server, 1, lo(body, all, ['gun', 'none']), 0, 18.8);
      const cm = new Mech(client, 1, lo(body, all, ['gun', 'none']), 0, 18.8, sm.ids);
      assert.equal(cm.getVars().length, sm.getVars().length);
      const input = script(++k);
      for (let i = 0; i < 240; i++) {
        sm.input = cm.input = input(i);
        server.step(); client.step();
        server.events.length = client.events.length = 0;
        let err = 0;
        for (let j = 0; j < sm.ents.length; j++) {
          const p = sm.ents[j].body.getPosition(), q = cm.ents[j].body.getPosition();
          err = Math.max(err, Math.hypot(p.x - q.x, p.y - q.y));
        }
        assert.ok(err < 0.02, `${body} on ${map.id}: off by ${err.toFixed(3)} m at tick ${i}`);
        for (const v of sm.getVars()) assert.ok(Number.isFinite(v));
      }
      assert.deepEqual(cm.getVars(), sm.getVars(), body);
      // Nothing flew off or blew up.
      for (const e of sm.ents) assert.ok(Math.hypot(e.body.getLinearVelocity().x, e.body.getLinearVelocity().y) < 100, `${body}: ${e.kind.name}`);
    }
  }
});

test('Dynamo Hubs: flat out it mends and hits harder, standing still it does neither', () => {
  const run = (mods, buttons) => {
    let peak = 1;
    const { mech: m } = drive('rover', mods, () => buttons, 240, { x: -70, settle: 30, each: (i, mech) => { if (i === 0) mech.hp = 50; peak = Math.max(peak, mech.dealtK); } });
    return { hp: m.hp, k: m.dealtK, peak };
  };
  const still = run(['dynamo'], 0), flat = run(['dynamo'], NITRO), plain = run([], NITRO);
  assert.equal(still.hp, 50, 'no mending standing still');
  assert.equal(still.peak, 1, 'no extra damage standing still');
  assert.equal(plain.hp, 50, 'no mending without the mod');
  assert.equal(plain.peak, 1);
  assert.ok(flat.hp > 55, `flat out on nitro it mended to ${flat.hp.toFixed(1)}`);
  assert.ok(flat.peak > 1.15 && flat.peak <= 1.35 + 1e-9, `dealt x${flat.peak.toFixed(2)}`);
  console.log(`ℹ dynamo: 4 s flat out on nitro mends 50 -> ${flat.hp.toFixed(1)} hp, damage x${flat.peak.toFixed(2)} at best`);
});
