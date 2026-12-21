// The mods added to single bodies and to the Railgun: Stiff Spring (Spring Leg, Pogo), Lean Jets (Jetpack), Heavy Landing
// (Monster Truck, Crusher), the rover variants' own words for Torque Motors, Flame Exhaust on the Dragster, Sticky
// Tracks on the Treads, Roll Cage on the Unicycle, and the Railgun's Fast Capacitors and Overpenetrate. Each is measured
// in the sim against the same part without it, and the lot is predicted by the browser as the server plays it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, normalizeLoadout } from '../shared/parts/index.js';
import { OFFERS } from '../shared/parts/offers.js';
import { BTN } from '../shared/constants.js';
import { BUILD, strideTop } from '../shared/parts/bodies/momentum.js';
import { CHARGE, CHARGE_COST, FAST_CHARGE } from '../shared/parts/weapons/railgun.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
// A flat test range: floor at y = 20.
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// A long one, for flat-out top speeds.
const long = { id: 'long', solids: [R(-100, 20, 2000, 24)], bounds: { x0: -100, y0: -80, x1: 2000, y1: 24, killY: 40 } };
const wall = { id: 'wall', solids: [R(-80, 20, 80, 24), R(4, -10, 8, 20)], bounds: range.bounds };
function rampMap(deg) {
  const x1 = 4 + 12 / Math.tan(deg * Math.PI / 180);
  return { id: 'ramp', solids: [R(-80, 20, 400, 24), { t: 'poly', pts: [[4, 20], [x1, 8], [x1 + 300, 8], [x1 + 300, 20]] }], bounds: { ...range.bounds, x1: 400 } };
}

// A loadout with mods on its body (fitted after normalizing, so the ones not on offer still run) and on weapon 0.
const lo = (body, mods = [], { weapons = ['none', 'none'], weaponMods = [], modules = [] } = {}) => {
  const l = normalizeLoadout({ body, material: 'steel', modules, weapons }, 99);
  l.mods = { ...l.mods, body: [...mods], weapon0: [...weaponMods] };
  return l;
};
const modOf = (id, mod) => PARTS[id].meta.mods.find((m) => m.id === mod);
const offered = (id) => CATALOG.bodies.find((b) => b.id === id)?.mods.map((m) => m.id) ?? CATALOG.weapons.find((w) => w.id === id).mods.map((m) => m.id);

// A mech driven by a script on a map: buttons(i, mech) each tick after a settle. Energy kept full unless `energy` is set.
function run(body, mods, buttons, ticks, { map = range, x = 0, y = 18.8, energy = null, full = false, each = null, settle = 60 } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, lo(body, mods), x, y);
  for (let i = 0; i < settle; i++) sim.step();
  mech.regen = 0;
  if (energy !== null) mech.energy = energy;
  const e0 = mech.energy, y0 = mech.y, x0 = mech.x;
  let top = y0, vmax = 0;
  const tops = [];
  let rising = false;
  for (let i = 0; i < ticks; i++) {
    if (full) mech.energy = mech.maxEnergy;
    mech.input = { buttons: buttons(i, mech), aimX: 1, aimY: 0 };
    sim.step();
    const v = mech.core.body.getLinearVelocity();
    top = Math.min(top, mech.y);
    vmax = Math.max(vmax, v.x);
    if (v.y < -1) rising = true; else if (rising && v.y >= 0) { rising = false; tops.push(y0 - mech.y); }
    if (each) each(mech, i, sim);
    sim.events.length = 0;
  }
  return { sim, mech, h: y0 - top, vmax, tops, dx: mech.x - x0, dy: y0 - mech.y, spent: e0 - mech.energy };
}

// ---- the lists --------------------------------------------------------------------------------------------------------

test('each new mod is defined on the parts it is named for and no others, and is on offer there', () => {
  const where = {
    stiffSpring: ['springLegs', 'pogo'], leanJets: ['jetpack'], heavyLanding: ['roverMonster', 'roverCrusher'],
    fastCapacitors: ['railgun'], overpenetrate: ['railgun'],
  };
  const costs = { stiffSpring: 1, leanJets: 1, heavyLanding: 1, fastCapacitors: 2, overpenetrate: 1 };
  const names = { stiffSpring: 'Stiff Spring', leanJets: 'Lean Jets', heavyLanding: 'Heavy Landing', fastCapacitors: 'Fast Capacitors', overpenetrate: 'Overpenetrate' };
  for (const [mod, parts] of Object.entries(where)) {
    for (const [id, P] of Object.entries(PARTS)) {
      const m = P.meta.mods?.find((x) => x.id === mod);
      if (!parts.includes(id)) { assert.ok(!m, `${id} must not define ${mod}`); continue; }
      assert.ok(m, `${id} defines ${mod}`);
      assert.deepEqual([m.name, m.cost], [names[mod], costs[mod]]);
      assert.ok(m.desc.length > 10 && m.desc.length < 160 && !/undefined|NaN/.test(m.desc), m.desc);
      assert.ok(OFFERS[id].includes(mod), `${id} offers ${mod}`);
      assert.ok(offered(id).includes(mod));
    }
  }
  // The Jetpack offers Lean Jets where Glide Fins were (the code for Glide Fins stays).
  assert.deepEqual(offered('jetpack'), ['wallClaws', 'magBoots', 'leanJets', 'momentum']);
  assert.ok(modOf('jetpack', 'glideFins'));
  // The Railgun no longer offers AP Rounds, nor lists it.
  assert.deepEqual(offered('railgun'), ['fastReload', 'fastCapacitors', 'overpenetrate']);
  assert.ok(!modOf('railgun', 'apRounds'));
  // The rover variants' mods that were never offered now are.
  for (const [id, mod] of [['roverDragster', 'flameExhaust'], ['roverTreads', 'stickyTyres'], ['roverUnicycle', 'rollCage']]) assert.ok(offered(id).includes(mod), `${id} ${mod}`);
  assert.ok(!offered('rover').includes('flameExhaust'));
});

// ---- walkers ----------------------------------------------------------------------------------------------------------

test('Stiff Spring: jumps 15% higher on the Spring Leg and the Pogo, and the Pogo\'s rebounds too; other walkers cannot fit it', () => {
  const hop = (body, mods) => run(body, mods, (i) => (i < 40 ? BTN.JUMP : 0), 130).h;
  for (const body of ['springLegs', 'pogo']) {
    const a = hop(body, []), b = hop(body, ['stiffSpring']);
    assert.ok(Math.abs(b / a - 1.15) < 0.02, `${body}: ${a.toFixed(2)} -> ${b.toFixed(2)} m (x${(b / a).toFixed(3)})`);
  }
  // Rebounds: holding jump on a Pogo it bounces off every landing, higher with the mod, by more than a tenth.
  const held = (mods) => run('pogo', mods, () => BTN.JUMP, 360, { full: true }).tops;
  const plain = held([]), stiff = held(['stiffSpring']);
  assert.ok(plain.length >= 3 && stiff.length >= 3, `rebounds ${plain.length}, ${stiff.length}`);
  for (let i = 1; i < 3; i++) assert.ok(stiff[i] > plain[i] * 1.1, `rebound ${i}: ${plain[i].toFixed(2)} -> ${stiff[i].toFixed(2)}`);
  // Not on the plain walker or the jump jets: the mod is dropped from a build.
  for (const body of ['walker', 'jumpJets', 'jetpack']) assert.ok(!new Mech(new Sim({ map: range }), 1, lo(body, ['stiffSpring']), 0, 18.8).body.has('stiffSpring'), body);
  // Nothing else changes: the run, the energy a jump costs.
  assert.equal(run('springLegs', ['stiffSpring'], () => BTN.RIGHT, 120).vmax, run('springLegs', [], () => BTN.RIGHT, 120).vmax);
  const cost = (mods) => run('springLegs', mods, (i) => (i < 3 ? BTN.JUMP : 0), 10).spent;
  assert.equal(cost(['stiffSpring']), cost([]));
});

test('Lean Jets: the Jetpack\'s hover and its air jump cost 25% less', () => {
  // Hovering four seconds on a full pool (the take-off's 2 energy aside).
  const hover = (mods) => run('jetpack', mods, () => BTN.JUMP, 240, { energy: 100 });
  const a = hover([]), b = hover(['leanJets']);
  const ha = a.spent - 2, hb = b.spent - 2;
  assert.ok(ha > 50 && Math.abs(hb / ha - 0.75) < 0.04, `hovering spent ${ha.toFixed(1)} -> ${hb.toFixed(1)}`);
  assert.ok(b.dy > 6, 'it still climbs and hovers');
  // An air jump: a tap, then a second tap in the air.
  const air = (mods) => run('jetpack', mods, (i) => (i < 3 || (i >= 30 && i < 33) ? BTN.JUMP : 0), 60, { energy: 100 }).spent;
  assert.ok(Math.abs(air([]) - (2 + 8)) < 1e-6, `plain ${air([])}`);
  assert.ok(Math.abs(air(['leanJets']) - (2 + 6)) < 1e-6, `lean ${air(['leanJets'])}`);
  // With 7 energy left in the air only the lean jump can be paid for.
  const poor = (mods) => {
    let air = 0;
    run('jetpack', mods, (i) => (i < 3 || (i >= 30 && i < 33) ? BTN.JUMP : 0), 60, { energy: 100, each: (m, i, sim) => {
      if (i === 29) m.energy = 7;
      for (const e of sim.events) if (e.t === 'jump' && e.k === 1) air++;
    } });
    return air;
  };
  assert.equal(poor([]), 0);
  assert.equal(poor(['leanJets']), 1);
  for (const body of ['jumpJets', 'walker']) assert.ok(!new Mech(new Sim({ map: range }), 1, lo(body, ['leanJets']), 0, 18.8).body.has('leanJets'), body);
});

// ---- rovers -----------------------------------------------------------------------------------------------------------

test('Torque Motors: each rover variant words its own flat-out speeds, and they are what the sim measures (to 0.5 m/s)', (t) => {
  const top = (body, mods) => {
    // Its speed over the last second of ten, over what its stride adds by then (momentum.js): its base top speed.
    let sum = 0, n = 0;
    run(body, mods, () => BTN.RIGHT, 600, { map: long, x: -90, full: true, each: (m, i) => { if (i >= 540) { sum += m.core.body.getLinearVelocity().x / strideTop(1, m.body.v[8], BUILD); n++; } } });
    return sum / n;
  };
  const report = [];
  for (const body of ['rover', 'roverMonster', 'roverCrusher', 'roverDragster', 'roverTreads', 'roverUnicycle']) {
    const [, from, to] = /Top speed ([\d.]+) to ([\d.]+) m\/s \(\+(\d+)%\) and (\d+)% more drive torque/.exec(modOf(body, 'torque').desc);
    const a = top(body, []), b = top(body, ['torque']);
    report.push(`${body} ${a.toFixed(2)} -> ${b.toFixed(2)}`);
    assert.ok(Math.abs(a - from) <= 0.25 && Math.abs(b - to) <= 0.25, `${body}: text says ${from} to ${to}, measured ${a.toFixed(2)} to ${b.toFixed(2)}`);
    assert.ok(Math.abs(b / a - 1.19) < 0.015, `${body}: x${(b / a).toFixed(3)}`);
    assert.match(modOf(body, 'torque').desc, /\(\+19%\) and 45% more/);
  }
  t.diagnostic(report.join('; '));
  // Variants that share a number say it once each: the Crusher is the Monster Truck's.
  assert.equal(modOf('roverCrusher', 'torque').desc, modOf('roverMonster', 'torque').desc);
  const speeds = ['rover', 'roverMonster', 'roverDragster', 'roverTreads', 'roverUnicycle'].map((b) => modOf(b, 'torque').desc);
  assert.equal(new Set(speeds).size, 5, 'five different texts');
});

test('Heavy Landing: a Monster Truck or Crusher landing on someone deals 40% more; a blow from the side does not', (t) => {
  // Dropped wheel-first onto a parked walker from 5 m up, as the Crusher test does.
  const crush = (body, mods) => {
    const sim = new Sim({ map: range });
    new Mech(sim, 2, normalizeLoadout({ body: 'walker', material: 'steel', modules: ['coreTungsten'], weapons: ['none', 'none'] }), 0, 18.8);
    for (let i = 0; i < 40; i++) sim.step();
    new Mech(sim, 1, lo(body, mods), PARTS[body].meta.spec.wx, 2);
    let dealt = 0;
    for (let i = 0; i < 120; i++) {
      sim.step();
      for (const e of sim.events) if (e.t === 'hit' && e.pid === 2 && e.by === 1) dealt += e.d;
      sim.events.length = 0;
    }
    return dealt;
  };
  const report = [];
  for (const body of ['roverMonster', 'roverCrusher']) {
    const a = crush(body, []), b = crush(body, ['heavyLanding']);
    report.push(`${body} ${a.toFixed(1)} -> ${b.toFixed(1)} (x${(b / a).toFixed(2)})`);
    assert.ok(a > 5 && b / a > 1.3 && b / a < 1.45, report.at(-1));
  }
  t.diagnostic(`landing on a walker: ${report.join('; ')}`);
  // What counts: a wheel of this rover, on something at least LAND_ABOVE under its centre.
  const sim = new Sim({ map: range });
  const m = new Mech(sim, 1, lo('roverMonster', ['heavyLanding']), 0, 10), plain = new Mech(sim, 2, lo('roverMonster'), 20, 10);
  const wheel = m.body.wheels[0], wp = wheel.body.getWorldCenter();
  const under = { body: { getWorldCenter: () => ({ x: wp.x, y: wp.y + 1 }) } }, beside = { body: { getWorldCenter: () => ({ x: wp.x + 1, y: wp.y }) } };
  assert.ok(Math.abs(m.body.contactDealt(10, wheel, under) - 14) < 1e-9);
  assert.equal(m.body.contactDealt(10, wheel, beside), 10);
  assert.equal(m.body.contactDealt(10, m.core, under), 10, 'the chassis is not a wheel');
  assert.equal(plain.body.contactDealt(10, plain.body.wheels[0], under), 10, 'no mod, no change');
  // Only the two trucks.
  for (const body of ['rover', 'roverDragster', 'roverTreads', 'roverUnicycle']) assert.ok(!new Mech(new Sim({ map: range }), 1, lo(body, ['heavyLanding']), 0, 18.8).body.has('heavyLanding'), body);
});

test('Flame Exhaust on the Dragster: while its nitro burns, what follows close behind its tail burns', (t) => {
  const NITRO = BTN.RIGHT | BTN.OVERCLOCK;
  const chase = (mods, lead, gap) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('roverDragster', mods), -40, 18.8), b = new Mech(sim, 2, lo('roverDragster'), -40 - gap, 18.8);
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
  const burn = chase(['flameExhaust'], NITRO, 3.6), none = chase([], NITRO, 3.6), cold = chase(['flameExhaust'], BTN.RIGHT, 3.6);
  t.diagnostic(`two seconds behind: ${burn.dealt.toFixed(1)} damage; ${none.dealt} without the mod, ${cold.dealt} without nitro`);
  // 20 a second, for the two seconds it burns.
  assert.ok(burn.dealt >= 30 && burn.dealt <= 41, `${burn.dealt}`);
  assert.deepEqual(burn.kinds, ['energy']);
  assert.equal(none.dealt, 0);
  assert.equal(cold.dealt, 0);
  // Not at the Rover's gap: the flame starts behind the dragster's long tail, not its middle.
  assert.equal(chase(['flameExhaust'], NITRO, 6).dealt, 0, 'too far behind');
  assert.match(modOf('roverDragster', 'flameExhaust').desc, /20 energy damage a second/);
});

test('Sticky Tracks on the Treads: grip x1.7, and it crawls up a sheer wall and a ramp too steep for plain tracks, for a bounded time', (t) => {
  const mod = modOf('roverTreads', 'stickyTyres');
  assert.equal(mod.name, 'Sticky Tracks');
  assert.ok(mod.desc.includes('1.7') && mod.desc.includes('1.2 s'), mod.desc);
  assert.equal(modOf('rover', 'stickyTyres').name, 'Sticky Tyres', 'a rover has tyres');
  const climb = (mods, map, ticks = 360, x = 0) => run('roverTreads', mods, () => BTN.RIGHT, ticks, { map, x, full: true });
  const w0 = climb([], wall), w1 = climb(['stickyTyres'], wall);
  t.diagnostic(`wall: ${w0.h.toFixed(1)} -> ${w1.h.toFixed(1)} m`);
  // (Plain tracks climb a little way too, as every rover does: half a second of grip, not the mod's 1.2 s.)
  assert.ok(w0.h < 4 && w1.h > 4 && w1.h > w0.h * 1.25, `wall ${w0.h.toFixed(1)} -> ${w1.h.toFixed(1)} m`);
  // The tracks already climb 60 degrees; at 70 the plain ones get a short way up and the sticky ones go on up it.
  const r0 = climb([], rampMap(70), 480, 2), r1 = climb(['stickyTyres'], rampMap(70), 480, 2);
  t.diagnostic(`70° ramp: ${r0.h.toFixed(1)} -> ${r1.h.toFixed(1)} m`);
  assert.ok(r0.h < 5 && r1.h > 5 && r1.h > r0.h + 2, `ramp ${r0.h.toFixed(1)} -> ${r1.h.toFixed(1)} m`);
  assert.ok(climb([], rampMap(60), 480, 2).h > 11, 'plain tracks do 60 degrees anyway');
  // Bounded: the grip runs out against the wall and comes back on the floor.
  let grip = [];
  run('roverTreads', ['stickyTyres'], (i) => (i < 140 ? BTN.RIGHT : 0), 300, { map: wall, full: true, each: (m, i) => { if (i === 139 || i === 299) grip.push(m.body.v[4]); } });
  assert.ok(grip[0] < 72 && grip[1] === 72, `grip ${grip} of 72`);
  const f = (mods) => run('roverTreads', mods, () => 0, 1).mech.body.wheels[0].body.getFixtureList().getFriction();
  assert.ok(Math.abs(f(['stickyTyres']) / f([]) - 1.7) < 1e-9);
});

test('Roll Cage on the Unicycle: rights it faster, and a hard knock lays it over for 0.2 s instead of 0.6 s', () => {
  const mod = modOf('roverUnicycle', 'rollCage');
  assert.ok(mod.desc.includes('0.2 s') && mod.desc.includes('0.6 s') && mod.desc.includes('25%'), mod.desc);
  assert.notEqual(mod.desc, modOf('rover', 'rollCage').desc);
  // Spin the chassis hard and see how long the gyro lets go.
  const lie = (mods) => {
    let worst = 0;
    run('roverUnicycle', mods, () => 0, 240, { full: true, each: (m, i) => {
      if (i === 10) m.core.body.setAngularVelocity(12);
      worst = Math.max(worst, m.body.v[5]);
    } });
    return worst;
  };
  const a = lie([]), b = lie(['rollCage']);
  assert.equal(a, 36, `plain lies ${a} ticks`);
  assert.equal(b, 12, `caged lies ${b} ticks`);
  assert.ok(new Mech(new Sim({ map: range }), 1, lo('roverUnicycle', ['rollCage']), 0, 18.8).core.kind.name === 'unicycleCoreCage');
});

// ---- the railgun ------------------------------------------------------------------------------------------------------

function armed(weaponMods) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo('hover', [], { weapons: ['railgun', 'none'], weaponMods }), 0, 0);
  mech.regen = 0;
  sim.spawned.length = 0;
  return { sim, mech, gun: mech.parts.find((p) => p.slot === 'weapon') };
}
const dummy = (sim, pid, x) => { const d = new Mech(sim, pid, lo('hover'), x, 0); d.hp = 1e9; return d; };
function fireFor(sim, mech, buttons, ticks) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: 1, aimY: 0 };
    sim.step();
    for (const e of sim.events) events.push({ ...e, tick: sim.tick });
    sim.events.length = 0;
  }
  return events;
}
const hitsOn = (events, pid) => events.filter((e) => e.t === 'hit' && e.pid === pid && e.by === 1);
const total = (hits) => hits.reduce((s, e) => s + e.d, 0);

test('Fast Capacitors: the Railgun charges in 0.65 s instead of 0.9 s, on the same energy', () => {
  assert.equal(FAST_CHARGE, 39);
  assert.equal(CHARGE, 54);
  for (const [mods, ticks] of [[[], CHARGE], [['fastCapacitors'], FAST_CHARGE]]) {
    const { sim, mech, gun } = armed(mods);
    const e0 = mech.energy;
    const events = fireFor(sim, mech, BTN.FIRE1, ticks + 2);
    const shot = events.filter((e) => e.t === 'shot');
    assert.equal(shot.length, 1, `${mods}`);
    assert.equal(shot[0].tick, ticks, `fired on tick ${shot[0].tick}`);
    assert.ok(Math.abs(e0 - mech.energy - CHARGE_COST) < 0.01, `the charge took ${(e0 - mech.energy).toFixed(2)}`);
    assert.equal(gun.chargeT, ticks);
  }
  // The gauge runs to full in the shorter time, and letting go throws the charge away as ever.
  const { sim, mech, gun } = armed(['fastCapacitors']);
  fireFor(sim, mech, BTN.FIRE1, 20);
  assert.ok(Math.abs(gun.charge() - 20 / FAST_CHARGE) < 1e-9, `${gun.charge()}`);
  assert.equal(fireFor(sim, mech, 0, 30).filter((e) => e.t === 'shot').length, 0);
  assert.equal(gun.charge(), 0);
  // The slugs and the reload are the plain Railgun's.
  const a = armed([]), b = armed(['fastCapacitors']);
  assert.deepEqual(a.gun.gun, b.gun.gun);
});

test('Overpenetrate: each slug goes through two things, not one, losing the same share of speed at each', (t) => {
  const volley = (mods) => {
    const { sim, mech } = armed(mods);
    dummy(sim, 2, 8); dummy(sim, 3, 16); dummy(sim, 4, 24);
    const ev = fireFor(sim, mech, (i) => (i < CHARGE ? BTN.FIRE1 : 0), CHARGE + 40);
    return [2, 3, 4].map((pid) => total(hitsOn(ev, pid)));
  };
  const [p1, p2, p3] = volley([]), [o1, o2, o3] = volley(['overpenetrate']);
  t.diagnostic(`plain ${p1.toFixed(1)} / ${p2.toFixed(1)} / ${p3.toFixed(1)}; overpenetrate ${o1.toFixed(1)} / ${o2.toFixed(1)} / ${o3.toFixed(1)}`);
  assert.ok(p1 > 20 && p2 > 10, 'plain: through the first, into the second');
  assert.equal(p3, 0, 'plain: nothing reaches the third');
  assert.ok(Math.abs(o1 - p1) < 1e-6, 'the first target is hit as before');
  assert.ok(o2 > p2 * 0.9, 'the second is hit at least as hard, and the slugs go on');
  assert.ok(o3 > p2 * 0.5, `the third took ${o3.toFixed(1)}`);
  // The same loss at each: the third is hit at 0.85 of the second's speed, which is about 0.85 of its damage or a bit more.
  assert.ok(o3 < o2, 'weaker than the second');
  // Same charge and energy.
  const a = armed(['overpenetrate']);
  const e0 = a.mech.energy;
  fireFor(a.sim, a.mech, BTN.FIRE1, CHARGE + 2);
  assert.ok(Math.abs(e0 - a.mech.energy - CHARGE_COST) < 0.01);
});

// ---- prediction -------------------------------------------------------------------------------------------------------

test('prediction: the browser follows the server with Stiff Spring, Lean Jets, Heavy Landing and the Railgun\'s mods fitted', () => {
  function script(seed) {
    let s = seed >>> 0, buttons = 0;
    const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const bits = [BTN.LEFT, BTN.RIGHT, BTN.JUMP, BTN.DOWN, BTN.FIRE1];
    return (i) => {
      if (i % 15 === 0) { buttons = 0; for (const b of bits) if (rnd() < 0.4) buttons |= b; }
      return { buttons, aimX: 1, aimY: 0 };
    };
  }
  const builds = [
    ['springLegs', ['stiffSpring', 'magBoots'], {}], ['pogo', ['stiffSpring', 'stomp'], {}], ['jetpack', ['leanJets', 'wallClaws'], {}],
    ['roverMonster', ['heavyLanding', 'torque'], {}], ['roverCrusher', ['heavyLanding'], {}],
    ['roverTreads', ['stickyTyres', 'torque'], {}], ['roverUnicycle', ['rollCage'], {}],
    ['walker', ['wallClaws'], { weapons: ['railgun', 'none'], weaponMods: ['fastCapacitors', 'overpenetrate'] }],
    ['hover', [], { weapons: ['railgun', 'none'], weaponMods: ['fastCapacitors'] }],
  ];
  let k = 0;
  for (const [body, mods, kit] of builds) {
    for (const map of [range, wall]) {
      const server = new Sim({ map }), client = new Sim({ map, authoritative: false });
      const l = lo(body, mods, kit);
      const sm = new Mech(server, 1, l, 0, 18.8), cm = new Mech(client, 1, l, 0, 18.8, sm.ids);
      assert.equal(cm.getVars().length, sm.getVars().length);
      const input = script(++k);
      for (let i = 0; i < 300; i++) {
        sm.input = cm.input = input(i);
        server.step(); client.step();
        server.events.length = client.events.length = 0;
        let err = 0;
        for (let j = 0; j < sm.ents.length; j++) {
          const p = sm.ents[j].body.getPosition(), q = cm.ents[j].body.getPosition();
          err = Math.max(err, Math.hypot(p.x - q.x, p.y - q.y));
        }
        assert.ok(err < 0.02, `${body} on ${map.id}: off by ${err.toFixed(3)} m at tick ${i}`);
      }
      assert.deepEqual(cm.getVars(), sm.getVars(), body);
    }
  }
});

test('Fast Capacitors: another player\'s charge lamps are guessed at the faster pace', () => {
  const pace = (mods) => {
    const l = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['railgun', 'none'] }, 99);
    l.mods = { ...l.mods, weapon0: mods };
    return new Mech(new Sim({ map: { id: 'r', solids: [], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } } }), 1, l, 0, 0).parts.find((p) => p.meta.id === 'railgun').ledPace();
  };
  assert.equal(pace([]), 1);
  assert.equal(pace(['fastCapacitors']), CHARGE / FAST_CHARGE);
});
