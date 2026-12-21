// The energy guns' own mods (shared/parts/offers.js: one to three for every gun besides Efficient Emitters), each
// measured in the sim with and without, and the ones that change a charge, energy or movement held to the browser's
// prediction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, OFFERS, normalizeLoadout } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';
import { CELL_LO, CELL_HI } from '../shared/parts/weapons/energy.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const wide = { id: 'wide', solids: [R(-40, 20, 600, 24)], bounds: { x0: -40, y0: -80, x1: 600, y1: 24, killY: 40 } };   // wider than any arena
const DUMMY = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });

// A build with one energy gun and these mods (fitted after normalizing, so any mix stays on).
function build(weapon, mods = [], o = {}) {
  const l = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], ...o, weapons: [weapon, 'none'] });
  assert.equal(l.weapons[0], weapon);
  l.mods = { ...l.mods, weapon0: mods };
  return l;
}
// It at the origin. `energy`: a full pool of that size and no reactor.
function armed(weapon, mods = [], { map = range, auth = true, energy = 0, ...o } = {}) {
  const sim = new Sim({ map, authoritative: auth });
  const mech = new Mech(sim, 1, build(weapon, mods, o), 0, 0);
  if (energy) { mech.maxEnergy = mech.energy = energy; mech.regen = 0; }
  return { sim, mech, gun: mech.parts.find((p) => p.slot === 'weapon') };
}
function dummyAt(sim, x, y = 0, pid = 2) {
  const d = new Mech(sim, pid, DUMMY, x, y);
  d.hp = 1e9;
  return d;
}
function drive(sim, mech, buttons, ticks, aim = [1, 0]) {
  const events = [];
  for (let i = 0; i < ticks; i++) {
    mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: aim[0], aimY: aim[1] };
    sim.step();
    for (const e of sim.events) events.push({ ...e, tick: sim.tick });
    sim.events.length = 0;
  }
  return events;
}
// The same with the battery topped up every tick: the events, and what it spent.
function driveFull(sim, mech, buttons, ticks, aim) {
  const events = [];
  let spent = 0;
  mech.energy = mech.maxEnergy; mech.regen = 0;
  for (let i = 0; i < ticks; i++) {
    events.push(...drive(sim, mech, buttons, 1, aim));
    spent += mech.maxEnergy - mech.energy;
    mech.energy = mech.maxEnergy;
  }
  return { events, spent };
}
const hitsOn = (events, pid = 2) => events.filter((e) => e.t === 'hit' && e.pid === pid);
const total = (hits) => hits.reduce((s, e) => s + e.d, 0);
const rounds = (sim) => [...sim.ents.values()].filter((e) => e.kind.cat === 'proj' && !e.gone);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('every energy gun defines every mod it offers, once, with a text; exclusions go both ways', () => {
  const guns = Object.values(PARTS).filter((P) => P.meta.class === 'energy');
  assert.ok(guns.length >= 18);
  for (const { meta } of guns) {
    assert.ok(OFFERS[meta.id], meta.id);
    for (const id of OFFERS[meta.id]) {
      const m = meta.mods.find((x) => x.id === id);
      assert.ok(m, `${meta.id} defines ${id}`);
      assert.ok(m.name && m.cost >= 1 && m.desc && !/undefined|NaN|\.\d{3}/.test(m.desc), `${meta.id} ${id}: ${m.desc}`);
      for (const x of m.excludes || []) assert.ok(meta.mods.find((y) => y.id === x)?.excludes?.includes(id), `${id} and ${x}`);
    }
    assert.equal(new Set(meta.mods.map((m) => m.id)).size, meta.mods.length, `${meta.id}: no mod twice`);
  }
  for (const [gun, ...pair] of [['plasmaSine', 'wideWave', 'flatWave'], ['beamPrism', 'narrowSplit', 'wideSplit']]) {
    const l = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [gun, 'none'], mods: { weapon0: pair } });
    assert.deepEqual(l.mods.weapon0, [pair[0]], 'only one of the two fits');
  }
});

// ---- plasma ------------------------------------------------------------------------------------------------

test('Heavy Bolts: a bolt 1.4 times the width lands where the plain one misses, for the same damage and weight', () => {
  const shot = (mods, y, size = 0) => {
    const { sim, mech } = armed('plasma', mods, { size });
    dummyAt(sim, 8, y);
    let bolt = null, w = 0, m = 0;
    const events = drive(sim, mech, (i) => {
      if (!bolt && (bolt = rounds(sim)[0])) { w = bolt.body.getFixtureList().getShape().getRadius(); m = bolt.body.getMass(); }
      return i < 10 ? BTN.FIRE1 : 0;
    }, 40);
    return { hits: hitsOn(events), w, m };
  };
  const plain = shot([], 0), heavy = shot(['heavyBolts'], 0);
  near(heavy.w / plain.w, 1.4, 1e-9, 'width');
  near(heavy.m, plain.m, 1e-9, 'weight');
  assert.deepEqual([plain.hits.length, heavy.hits.length], [1, 1]);
  near(heavy.hits[0].d, 10 * CELL_HI, 1e-9, 'damage (from a full battery)');
  assert.equal(shot([], 0.62).hits.length, 0, 'the plain bolt passes 0.62 m off the middle');
  near(total(shot(['heavyBolts'], 0.62).hits), 10 * CELL_HI, 1e-9, 'the heavy one does not');
  near(shot(['heavyBolts'], 0, 1).hits[0].d, shot([], 0, 1).hits[0].d, 0.05, 'the same on a Large Frame');
});

const scatter = (mods, x = 0) => {
  const { sim, mech } = armed('plasmaScatter', mods, { energy: 100 });
  if (x) dummyAt(sim, x);
  const events = drive(sim, mech, BTN.FIRE1, 1);
  const a = rounds(sim).map((b) => Math.atan2(b.body.getLinearVelocity().y, b.body.getLinearVelocity().x));
  events.push(...drive(sim, mech, 0, 50));
  return { n: a.length, fan: Math.max(...a) - Math.min(...a), spent: 100 - mech.energy, hits: hitsOn(events) };
};
test('Tight Fan: the same three bolts over 0.14 rad, so they all land from further off', () => {
  near(scatter([]).fan, 0.24, 0.01, 'plain fan');
  near(scatter(['tightFan']).fan, 0.14, 0.01, 'tight fan');
  assert.equal(scatter([], 7.5).hits.length, 1);
  assert.equal(scatter(['tightFan'], 7.5).hits.length, 3);
});
test('Fourth Bolt: four bolts over the same fan for the same energy', () => {
  const plain = scatter([], 4), four = scatter(['fourthBolt'], 4);
  assert.deepEqual([plain.n, four.n], [3, 4]);
  near(four.fan, plain.fan, 0.001, 'fan');
  near(four.spent, plain.spent, 1e-9, 'energy');
  near(total(four.hits), total(plain.hits) * 4 / 3, 1e-9, 'damage up close');
});

test('Extra Bounces: the map turns a bolt four times instead of twice', () => {
  const tube = { ...range, solids: [...range.solids, R(-80, -8, 80, -3)] };
  const sparks = (mods) => {
    const { sim, mech } = armed('plasmaBounce', mods, { map: tube });
    return drive(sim, mech, (i) => (i === 30 ? BTN.FIRE1 : 0), 180, [1, 3]).filter((e) => e.t === 'spark').length;
  };
  assert.equal(sparks([]), 3, 'two bounces and the end');
  assert.equal(sparks(['extraBounces']), 5, 'four and the end');
});
test('Hot Rebound: a fifth more damage for each bounce made, none for a direct hit', () => {
  const tube = { ...range, solids: [...range.solids, R(-80, -24, 80, -20)] };
  // Straight, off the floor, and off the floor and the ceiling.
  const shot = (mods, aim, x, y = 0) => {
    const { sim, mech } = armed('plasmaBounce', mods, { map: tube });
    dummyAt(sim, x, y);
    return hitsOn(drive(sim, mech, (i) => (i === 30 ? BTN.FIRE1 : 0), 160, aim))[0]?.d;
  };
  // (Each from a full battery: CELL_HI of the bolt's damage.)
  near(shot(['hotRebound'], [1, 0], 15), 10 * CELL_HI, 1e-9, 'straight there');
  near(shot([], [10, 20], 20), 10 * CELL_HI, 1e-9, 'plain, off the floor');
  near(shot(['hotRebound'], [10, 20], 20), 12 * CELL_HI, 1e-9, 'off the floor');
  near(shot(['hotRebound'], [10, 20], 40), 14 * CELL_HI, 1e-9, 'off the floor and the ceiling');
});

// ---- sine wave ---------------------------------------------------------------------------------------------

const sine = (mods) => {
  const { sim, mech } = armed('plasmaSine', mods);
  let amp = 0, ticks = 0, far = 0;
  for (let i = 0; i < 200; i++) {
    drive(sim, mech, i ? 0 : BTN.FIRE1, 1);
    for (const orb of rounds(sim)) { const p = orb.body.getPosition(); amp = Math.max(amp, Math.abs(p.y - orb.data.y0)); far = p.x - orb.data.x0; ticks++; }
  }
  return { amp, ticks, far };
};
test('Wide Wave and Flat Wave: the swing to either side', () => {
  near(sine([]).amp, 1.8, 0.05, 'plain');
  near(sine(['wideWave']).amp, 2.6, 0.05, 'wide');
  near(sine(['flatWave']).amp, 0.9, 0.05, 'flat');
});
test('Long Wave: a third longer in the air, so a third further', () => {
  const plain = sine([]), long = sine(['longWave']);
  near(long.amp, plain.amp, 0.05, 'the same swing');
  near(long.ticks / plain.ticks, 4 / 3, 0.02, 'life');
  near(long.far / plain.far, 4 / 3, 0.02, 'distance');
});

// ---- balls -------------------------------------------------------------------------------------------------

// Throw a ball, fully charged, among dummies that stay where they are put, at [x, y]: every event of its flight.
function ball(id, mods, at, { ticks = sec(3), aim = [1, 0] } = {}) {
  const { sim, mech, gun } = armed(id, mods);
  at.forEach(([x, y], i) => dummyAt(sim, x, y, i + 2).core.body.setType('static'));
  const held = sec(gun.meta.charge) + 1;
  return drive(sim, mech, (i) => (i < held ? BTN.FIRE1 : 0), held + ticks, aim);
}
// The most zaps a ball throws in one tick.
const atOnce = (events) => { const n = {}; for (const e of events) if (e.t === 'ballZap') n[e.tick] = (n[e.tick] || 0) + 1; return Math.max(0, ...Object.values(n)); };

test('Third Arc: three things zapped at once instead of two', () => {
  const at = [[8, -2.5], [8, 2.5], [9.5, -3]];
  assert.equal(atOnce(ball('plasmaBall', [], at, { ticks: 60 })), 2);
  assert.equal(atOnce(ball('plasmaBall', ['thirdArc'], at, { ticks: 60 })), 3);
});
test('Long Arcs on Ball Lightning: zaps 6 m off, no harder at a distance it reached anyway', () => {
  const go = (mods, y) => hitsOn(ball('plasmaBall', mods, [[12, y]], { ticks: 90 }));
  assert.equal(go([], -6).length, 0);
  const far = go(['longArcs'], -6);
  assert.ok(far.length >= 1, `${far.length} zaps`);
  // The least a zap does, times the battery's share when the ball was thrown (CELL_LO..CELL_HI): all alike.
  for (const h of far) { near(h.d, far[0].d, 1e-9, 'all alike'); assert.ok(h.d >= 3 * CELL_LO - 1e-9 && h.d <= 3 * CELL_HI + 1e-9, `the least a zap does: ${h.d}`); }
});
test('Lingering Storm: the cell hangs six seconds instead of four', () => {
  const boom = (mods) => ball('plasmaStorm', mods, [], { ticks: sec(8), aim: [10, 0] }).find((e) => e.t === 'boom').tick;
  near(boom(['lingering']) - boom([]), sec(2), 1, 'two seconds later');
});
test('Long Arcs on the Storm Cell: the hanging cell zaps 7 m off', () => {
  const go = (mods) => hitsOn(ball('plasmaStorm', mods, [[12, -7]], { ticks: sec(4), aim: [12, 0] })).length;
  assert.equal(go([]), 0);
  assert.ok(go(['longArcs']) > 5);
});
test('Extra Jumps and Long Arcs on Chain Lightning: five leaps instead of three, and zaps and leaps both 30% longer', () => {
  // Rows standing off from the ball's line: only the first dummy is in the ball's own reach.
  const go = (mods, at) => { const ev = ball('plasmaChain', mods, at, { ticks: 50 }); return at.map((_, i) => hitsOn(ev, i + 2).length > 0); };
  const row = [0, 1, 2, 3, 4, 5].map((i) => [6, -4 - 3.5 * i]);
  assert.deepEqual(go([], row), [true, true, true, true, false, false]);
  assert.deepEqual(go(['extraJumps'], row), [true, true, true, true, true, true]);
  const gap = [[6, -4], [6, -9]];
  assert.deepEqual(go([], gap), [true, false]);
  assert.deepEqual(go(['longArcs'], gap), [true, true]);
  assert.deepEqual([go([], [[6, -6]]), go(['longArcs'], [[6, -6]])], [[false], [true]], 'its own zaps reach further too');
});

test('Fast Charge on the Gargantua: full in 1.2 s for the same energy, and it fills wherever the plain one does, sooner', () => {
  const fill = (mods) => {
    const { sim, mech, gun } = armed('plasmaGargantua', mods, { energy: 5000 });
    let t = 0;
    while (gun.v[1] < 1 && t < 600) { drive(sim, mech, BTN.FIRE1, 1); t++; }
    return { t, spent: 5000 - mech.energy };
  };
  const plain = fill([]), fast = fill(['fastCharge']);
  near(fast.t / plain.t, 0.75, 0.04, `ticks ${plain.t} -> ${fast.t}`);
  near(fast.spent / plain.spent, 1, 0.05, `energy ${plain.spent.toFixed(0)} -> ${fast.spent.toFixed(0)}`);
  // On real supplies, held for 10 s from a full battery: the highest the charge gets, and the tick it is full.
  const supply = (reactor, battery, mods) => {
    const { sim, mech, gun } = armed('plasmaGargantua', mods, { reactor, battery });
    let best = 0, at = null;
    for (let i = 1; i <= 600; i++) { drive(sim, mech, BTN.FIRE1, 1); best = Math.max(best, gun.v[1]); if (best >= 1) at ??= i; }
    return { best, at };
  };
  for (const [reactor, battery, fills] of [['thorium', 'cell', false], ['plutonium', 'cell', true], ['thorium', 'capacitor', true]]) {
    const a = supply(reactor, battery, []), b = supply(reactor, battery, ['fastCharge']), what = `${reactor} + ${battery}`;
    console.log(`${what}: best ${a.best.toFixed(2)} -> ${b.best.toFixed(2)}, full after ${a.at} -> ${b.at} ticks`);
    assert.equal(a.at != null, fills, what);
    assert.ok(b.best >= a.best - 0.005, what);   // (with nothing left in the battery the reactor sets it, and that is the same)
    if (fills) assert.ok(b.at < a.at, what);
  }
});

// ---- beams -------------------------------------------------------------------------------------------------

function burn(id, x, mods = [], { ticks = 120, aim, map } = {}) {
  const { sim, mech, gun } = armed(id, mods, { map });
  dummyAt(sim, x);
  const { events, spent } = driveFull(sim, mech, BTN.FIRE1, ticks, aim);
  return { dmg: total(hitsOn(events)), spent, gun };
}
// How far a tractor beam moves a crate x m off in `ticks`, and the energy it spent.
function haul(mods, x, ticks, more = 0) {
  const { sim, mech } = armed('beamTractor', mods);
  const c = sim.spawn('crate', { x, y: 0 });
  c.body.setGravityScale(0);
  const { spent } = driveFull(sim, mech, BTN.FIRE1 | more, ticks);
  return { d: Math.abs(c.body.getPosition().x - x), v: Math.abs(c.body.getLinearVelocity().x), spent };
}
test('Long Lens: the ray (and the one the scene draws) reaches 25% further on the Beam and the Leech, 26 m on the Tractor, 38 m on the Lance', () => {
  for (const [id, from, to, map] of [['beam', 400, 500, wide], ['beamLeech', 30, 37.5]]) {
    assert.equal(burn(id, (from + to) / 2, [], { map }).dmg, 0, `${id} stops at ${from} m`);
    const r = burn(id, (from + to) / 2, ['longLens'], { map });
    assert.ok(r.dmg > 50, `${id} reaches on: ${r.dmg}`);
    assert.equal(r.gun.beam.range, to);
  }
  near(haul([], 24, 60).d, 0, 0.01, 'out of the tractor\'s reach');
  assert.ok(haul(['longLens'], 24, 60).d > 1);
  const lance = (mods) => {
    const { sim, mech } = armed('pulseLance', mods, { energy: 1000 });
    dummyAt(sim, 35);
    return hitsOn(drive(sim, mech, (i) => (i < 90 ? BTN.FIRE1 : 0), 95)).length;
  };
  assert.deepEqual([lance([]), lance(['longLens'])], [0, 1]);
});
test('Hot Lens: a fifth more damage for a fifth more energy', () => {
  const plain = burn('beam', 8), hot = burn('beam', 8, ['hotLens']);
  near(hot.dmg / plain.dmg, 1.2, 0.01, 'damage');
  near(hot.spent / plain.spent, 1.2, 1e-6, 'energy');
});
test('Annihilator: Hot Lens gives a fifth more damage for a fifth more energy all the way up its ramp', () => {
  const plain = burn('beamAnnihilator', 8), hot = burn('beamAnnihilator', 8, ['hotLens']);
  near(hot.dmg / plain.dmg, 1.2, 0.01, 'damage');
  near(hot.spent / plain.spent, 1.2, 1e-6, 'energy');
});
test('Overcharged Coils: a fifth more damage for a fifth more energy, on a bolt and a ray; heat on the Gatling', () => {
  const ray = (mods) => burn('beamTorch', 3, mods);
  const plain = ray([]), hot = ray(['overcharged']);
  near(hot.dmg / plain.dmg, 1.2, 0.01, 'torch damage');
  near(hot.spent / plain.spent, 1.2, 1e-6, 'torch energy');
  // One bolt from a full battery.
  const bolt = (mods) => {
    const { sim, mech } = armed('plasma', mods); mech.regen = 0; dummyAt(sim, 6);
    const hits = hitsOn(drive(sim, mech, (i) => (i < 10 ? BTN.FIRE1 : 0), 40));
    return { d: hits[0].d, spent: mech.maxEnergy - mech.energy };
  };
  const b0 = bolt([]), b1 = bolt(['overcharged']);
  near(b1.d / b0.d, 1.2, 1e-9, 'bolt damage'); near(b1.spent / b0.spent, 1.2, 1e-9, 'bolt energy');
  // The Gatling pays in heat: a fifth more a bolt.
  const heat = (mods) => { const { sim, mech, gun } = armed('plasmaGatling', mods); drive(sim, mech, BTN.FIRE1, 60); return gun.heat(); };
  near(heat(['overcharged']) / heat([]), 1.2, 0.05, 'gatling heat');
});
test('Plasma Gatling: Tight Fan narrows the cone, Heavy Bolts are wider for the same damage', () => {
  const spray = (mods) => {
    const { sim, mech } = armed('plasmaGatling', mods), seen = new Map(); dummyAt(sim, 8);
    let r = 0;
    const { events } = driveFull(sim, mech, (i) => {
      for (const b of rounds(sim)) { const v = b.body.getLinearVelocity(); if (!seen.has(b.id)) seen.set(b.id, Math.atan2(v.y, v.x) - 0); r = b.body.getFixtureList().getShape().getRadius(); }
      return BTN.FIRE1;
    }, 90);
    const a = [...seen.values()];
    return { cone: Math.max(...a) - Math.min(...a), r, hit: hitsOn(events)[0].d };
  };
  const plain = spray([]), tight = spray(['tightFan']), heavy = spray(['heavyBolts']);
  assert.ok(tight.cone < plain.cone * 0.75, `${tight.cone.toFixed(3)} rad against ${plain.cone.toFixed(3)}`);
  near(heavy.r / plain.r, 1.4, 1e-9, 'width'); near(heavy.hit, plain.hit, 1e-9, 'damage');
});
test('Narrow Split, Wide Split: half and twice the angle between the rays', () => {
  const at = (mods, x, aim) => burn('beamPrism', x, mods, { aim }).dmg;
  near(at(['narrowSplit'], 22) / at([], 22), 3, 0.2, 'all three rays at 22 m, where only the centre one of the plain gun lands');
  // A hull 1.4 m off the line at 20 m: the wide one's side ray finds it.
  const off = [20, -1.4], plain = at([], 20, off), split = at(['wideSplit'], 20, off);
  assert.ok(split > plain + 20, `${plain.toFixed(1)} -> ${split.toFixed(1)}`);
  assert.deepEqual(['narrowSplit', 'wideSplit'].map((m) => armed('beamPrism', [m]).gun.beam.split), [0.0175, 0.07]);
});
test('Long Flame: the torch reaches 5.2 m', () => {
  assert.equal(burn('beamTorch', 5.2).dmg, 0);   // (a hull's near side is half a metre closer than its middle)
  assert.ok(burn('beamTorch', 5.2, ['longFlame']).dmg > 100);
  assert.equal(burn('beamTorch', 6.2, ['longFlame']).dmg, 0);
});
test('Igniter: what the torch hits goes on burning, for a quarter to half of the damage done; the browser lights nothing', () => {
  const go = (mods, ticks) => {
    const { sim, mech } = armed('beamTorch', mods);
    dummyAt(sim, 3);
    const all = hitsOn([...driveFull(sim, mech, BTN.FIRE1, ticks).events, ...drive(sim, mech, 0, 900)]);
    assert.ok(all.every((h) => h.by === 1), 'credited to the torch');
    const torch = total(all.filter((h) => h.b)), fire = total(all.filter((h) => !h.b));   // b: a beam's own burn
    return { torch, fire, share: fire / torch };
  };
  assert.equal(go([], 30).fire, 0);
  const tap = go(['igniter'], 30), long = go(['igniter'], 180);
  console.log(`igniter: half a second ${tap.torch.toFixed(0)} + ${tap.fire.toFixed(0)}, three seconds ${long.torch.toFixed(0)} + ${long.fire.toFixed(0)}`);
  assert.ok(tap.share >= 0.25 && tap.share < 0.4, `half a second: ${tap.share}`);
  assert.ok(long.share > tap.share && long.share <= 0.5, `three seconds: ${long.share}`);
  const { sim, mech } = armed('beamTorch', ['igniter'], { auth: false });
  dummyAt(sim, 3);
  drive(sim, mech, BTN.FIRE1, 30);
  assert.ok(![...sim.ents.values()].some((e) => e.kind.name === 'burn'));
});
test('Deep Drain: 70% of what the leech takes comes back instead of half', () => {
  const back = (mods) => {
    const { sim, mech } = armed('beamLeech', mods, { energy: 1e5 });
    const d = dummyAt(sim, 8); d.regen = 0;
    drive(sim, mech, BTN.FIRE1, 120);
    return (40 - (1e5 - mech.energy)) / (d.maxEnergy - d.energy);   // two seconds at 20 a second, less what came back
  };
  near(back([]), 0.5, 0.03, 'plain');
  near(back(['deepDrain']), 0.7, 0.03, 'deep');
});
test('Strong Pull: 44 N instead of 32, pulling and pushing, for the same energy', () => {
  for (const key of [0, BTN.BRAKE]) {
    const plain = haul([], 10, 12, key), strong = haul(['strongPull'], 10, 12, key);
    near(strong.v / plain.v, 44 / 32, 0.02, key ? 'push' : 'pull');
    near(strong.spent, plain.spent, 1e-9, 'energy');
  }
});

// ---- pulse -------------------------------------------------------------------------------------------------

// Held for `ticks` with the battery kept full.
const charged = (id, mods, ticks) => { const r = armed(id, mods); driveFull(r.sim, r.mech, BTN.FIRE1, ticks); return r; };
test('Sealed Cell: nothing leaks out of a held charge, and it fills to the top', () => {
  for (const id of ['pulse', 'pulseAtomizer']) {
    const kept = (mods) => {
      const r = charged(id, mods, 120), c = r.gun.v[1];
      r.mech.energy = 0;   // held three seconds on a dead battery (and no reactor: driveFull)
      drive(r.sim, r.mech, BTN.FIRE1, 180);
      return r.gun.v[1] / c;
    };
    assert.ok(kept([]) < 0.95, `${id} leaks: ${kept([])}`);
    near(kept(['sealedCell']), 1, 1e-12, `${id} sealed`);
  }
  assert.ok(charged('pulse', [], 1200).gun.v[1] < 4.2);
  assert.equal(charged('pulse', ['sealedCell'], 1200).gun.v[1], 5);
});
test('Sixth Charge: room for six, every feed tops out a fifth higher, and six is what the HUD shows as full', () => {
  const plain = charged('pulse', [], 2400), six = charged('pulse', ['sixthCharge'], 2400);
  near(six.gun.v[1] / plain.gun.v[1], 1.2, 0.005, `tops out at ${plain.gun.v[1].toFixed(2)} -> ${six.gun.v[1].toFixed(2)}`);
  near(six.gun.charge(), plain.gun.charge(), 0.005, 'the share of full');
  const both = charged('pulse', ['sixthCharge', 'sealedCell'], 1200);
  assert.deepEqual([both.gun.v[1], both.gun.charge()], [6, 1]);
  const hit = (r) => { dummyAt(r.sim, 10); return total(hitsOn(drive(r.sim, r.mech, 0, 5))); };
  assert.ok(hit(six) > hit(plain) * 1.1, 'and it hits harder');
});
test('Overclock: a shot every 0.32 s instead of 0.4, each for the same energy', () => {
  const go = (mods) => {
    const r = armed('pulseAuto', mods), { events, spent } = driveFull(r.sim, r.mech, BTN.FIRE1, 960), shots = events.filter((e) => e.t === 'shot');
    return { gap: (shots.at(-1).tick - shots[0].tick) / (shots.length - 1) / 60, rate: spent / 16 };
  };
  const plain = go([]), fast = go(['overclock']);
  near(plain.gap, 0.4, 0.02, 'plain');
  near(fast.gap, 0.32, 0.01, 'overclocked');
  near(plain.rate, 28, 0.01, 'plain draw');
  near(fast.rate, 35, 0.01, 'overclocked draw');
});
test('Keen Point: 15% off for each thing passed instead of 35%', () => {
  const go = (mods) => {
    const { sim, mech } = armed('pulseLance', mods, { energy: 1000 });
    for (const [x, pid] of [[6, 2], [9, 3], [12, 4]]) dummyAt(sim, x, 0, pid);
    const ev = drive(sim, mech, (i) => (i < 90 ? BTN.FIRE1 : 0), 92);
    return [2, 3, 4].map((pid) => hitsOn(ev, pid)[0].d);
  };
  const plain = go([]), keen = go(['keenPoint']);
  near(keen[0], plain[0], 1e-9, 'the first as hard');
  near(plain[2] / plain[0], 0.65 ** 2, 1e-6, 'plain, the third');
  near(keen[2] / keen[0], 0.85 ** 2, 1e-6, 'keen, the third');
});
test('Fast Charge on the Atomizer: a quarter quicker, the same energy per charge', () => {
  const go = (mods) => {
    const r = armed('pulseAtomizer', mods);
    let t = 0, spent = 0;
    for (; r.gun.v[1] < 2 && t < 600; t++) spent += driveFull(r.sim, r.mech, BTN.FIRE1, 1).spent;
    return { t, spent };
  };
  const plain = go([]), fast = go(['fastCharge']);
  near(plain.t / fast.t, 1.25, 0.04, `ticks to two charges ${plain.t} -> ${fast.t}`);
  near(fast.spent / plain.spent, 1, 0.03, 'energy');
});
test('Wide Nova: 2 m of radius a charge instead of 1.5', () => {
  const boom = (mods) => {
    const { sim, mech, gun } = armed('pulseNova', mods, { energy: 1000 });
    drive(sim, mech, BTN.FIRE1, 120);
    const c = gun.v[1];
    return [c, drive(sim, mech, 0, 2).find((e) => e.t === 'boom').r];
  };
  const [c, plain] = boom([]), [c2, big] = boom(['wideNova']);
  assert.ok(c > 1 && c < 3 && c === c2);
  near(plain, 4.5 + 1.5 * c, 1e-9, 'plain');
  near(big, 4.5 + 2 * c, 1e-9, 'wide');
});

// ---- loose footing -----------------------------------------------------------------------------------------

const BODIES = Object.values(PARTS).filter((P) => P.meta.slot === 'body').map((P) => P.meta.id);
const onFloor = (body, mods) => {
  const sim = new Sim({ map: wide }), mech = new Mech(sim, 1, build('pulseNova', mods, { body }), 0, 18);
  mech.hp = 1e9;
  driveFull(sim, mech, 0, 60);
  return { sim, mech };
};
test('Loose Footing: every body moves at about half speed while the Nova charges, and stands rooted without the mod', () => {
  // The distance covered in the third second of holding right.
  const speed = (body, mods, fire) => {
    const { sim, mech } = onFloor(body, mods);
    driveFull(sim, mech, BTN.RIGHT | fire, 120);
    const x0 = mech.x;
    driveFull(sim, mech, BTN.RIGHT | fire, 60);
    return mech.x - x0;
  };
  const out = [];
  for (const body of BODIES) {
    const free = speed(body, ['looseFooting'], 0), loose = speed(body, ['looseFooting'], BTN.FIRE1), rooted = speed(body, [], BTN.FIRE1);
    out.push(`${body} ${free.toFixed(1)} -> ${loose.toFixed(1)}`);
    assert.ok(free > 4, `${body} runs: ${free}`);
    assert.ok(Math.abs(rooted) < 0.5, `${body} rooted: ${rooted}`);
    assert.ok(loose / free > 0.4 && loose / free < 0.6, out.at(-1));
  }
  console.log(out.join(', '));
});
test('Loose Footing: it can jump while it charges, lower', () => {
  const leap = (body, fire) => {
    const { sim, mech } = onFloor(body, ['looseFooting']);
    driveFull(sim, mech, fire, 30);
    const y0 = mech.y;
    let top = 0;
    for (let i = 0; i < 60; i++) { driveFull(sim, mech, fire | (i < 30 ? BTN.JUMP : 0), 1); top = Math.max(top, y0 - mech.y); }
    return top;
  };
  for (const body of ['walker', 'pogo', 'jetpack', 'spiderLegs', 'rover']) {
    const free = leap(body, 0), loose = leap(body, BTN.FIRE1);
    assert.ok(loose > 0.1 && loose < free * 0.65, `${body}: ${free.toFixed(1)} -> ${loose.toFixed(1)} m`);
  }
});

// ---- prediction --------------------------------------------------------------------------------------------

// The server's mech and the shooter's copy of it on the same inputs: the same vars and places every tick, and nothing
// spawned by the copy. `rewind`: every 40 ticks the copy goes back ten and replays them, as the client does.
function predict(id, mods, o = {}, rewind = false) {
  const l = build(id, mods, o), y = PARTS[l.body].meta.floats ? 0 : 18, what = `${id} ${mods} ${l.body}`;
  const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
  const sm = new Mech(server, 1, l, 0, y), cm = new Mech(client, 1, l, 0, y, sm.ids);
  const input = (i) => ({
    buttons: (i % 230 < 190 ? BTN.FIRE1 : 0) | (i % 90 < 45 ? BTN.RIGHT : BTN.LEFT) | (i % 70 < 12 ? BTN.JUMP : 0) | (i % 200 > 150 ? BTN.OVERCLOCK : 0),
    aimX: Math.cos(i * 0.02) * 9, aimY: Math.sin(i * 0.02) * 9,
  });
  const save = () => ({ vars: cm.getVars(), tick: client.tick, at: cm.ents.map(({ body: b }) => [b.getPosition().clone(), b.getAngle(), b.getLinearVelocity().clone(), b.getAngularVelocity()]) });
  const load = (s) => {
    cm.setVars(s.vars); client.tick = s.tick;
    cm.ents.forEach(({ body: b }, k) => { const [p, a, v, w] = s.at[k]; b.setTransform(p, a); b.setLinearVelocity(v); b.setAngularVelocity(w); });
  };
  let back = null, shots = 0;
  for (let i = 0; i < 700; i++) {
    if (rewind && i % 40 === 0) back = { i, s: save() };
    sm.input = input(i); cm.input = input(i);
    server.step(); client.step();
    if (back && i === back.i + 9) {
      load(back.s);
      for (let j = back.i; j <= i; j++) { cm.input = input(j); client.step(); }
      back = null;
    }
    shots += server.events.filter((e) => e.t === 'shot' || e.t === 'beamOn').length;
    server.events.length = client.events.length = 0;
    const a = sm.getVars(), b = cm.getVars(), tol = rewind ? 1e-4 : 0;   // (the solver's warm start is not rewound)
    assert.equal(a.length, b.length);
    a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) <= tol, `${what}: var ${k} at tick ${i}: ${v} vs ${b[k]}`));
    assert.ok(Math.hypot(sm.x - cm.x, sm.y - cm.y) <= (rewind ? 0.02 : 0), `${what}: place at tick ${i}`);
    assert.equal(client.ents.size, cm.ents.length, `${what}: the copy spawned something`);
  }
  assert.ok(shots > 0, `${what} fired`);
}
test('prediction: charge, energy and recoil follow the server with each of the mods, through rewinds too', () => {
  const cases = [
    ['plasma', ['heavyBolts']], ['plasmaScatter', ['fourthBolt', 'tightFan']], ['plasmaBounce', ['extraBounces', 'hotRebound']], ['plasmaSine', ['wideWave', 'longWave']],
    ['plasmaBall', ['thirdArc', 'longArcs']], ['plasmaStorm', ['lingering', 'longArcs']], ['plasmaChain', ['extraJumps', 'longArcs']], ['plasmaGargantua', ['fastCharge'], { battery: 'capacitor' }],
    ['beam', ['hotLens', 'longLens']], ['beamPrism', ['narrowSplit']], ['beamTorch', ['igniter', 'longFlame']], ['beamTractor', ['strongPull', 'longLens']], ['beamLeech', ['deepDrain', 'longLens']],
    ['pulse', ['sealedCell']], ['pulse', ['sixthCharge']], ['pulse', ['sealedCell', 'sixthCharge', 'efficient']], ['pulseAuto', ['overclock']], ['pulseAuto', ['overclock', 'efficient']],
    ['pulseLance', ['keenPoint', 'longLens']], ['pulseAtomizer', ['sealedCell', 'fastCharge']], ['pulseNova', ['wideNova', 'looseFooting']],
  ];
  for (const [id, mods, o] of cases) { predict(id, mods, o); predict(id, mods, o, true); }
});
test('prediction: Loose Footing on every body', () => {
  for (const body of BODIES) predict('pulseNova', ['looseFooting'], { body });
});
