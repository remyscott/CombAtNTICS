// Reactor and battery nodes and mods, the new hull materials and the Small Frame (shared/upgrades.js,
// shared/materials.js): each measured in the sim, and the plain builds checked unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { CATALOG, BUDGET, normalizeLoadout, loadoutCost } from '../shared/parts/index.js';
import { BTN, DT, sec } from '../shared/constants.js';
import { MATERIALS, MATERIAL_IDS } from '../shared/materials.js';
import {
  SYSTEMS, SYSTEM_MODS, SIZE, THROTTLE_MAX, THROTTLE_HOLD, HEAT_COOL, VENT_SECONDS, SCRAM_SECONDS,
  sizeScale, sizeCost, ventTime, normalizePower, heatCool, throttleHold, throttleMax, system,
} from '../shared/upgrades.js';

// A flat test range: floor at y = 20, walls far away.
const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// A build through normalizeLoadout(): body, weapons, and anything else (systems, mods, power, material, size).
const lo = (body, weapons = ['none', 'none'], extra = {}) => normalizeLoadout({ body, material: 'steel', modules: [], weapons, ...extra });
const GROUND = { hover: 0, walker: 18.8, rover: 18.8 };
function make(body, weapons, extra, x = 0, sim = new Sim({ map: range }), pid = 1) {
  const mech = new Mech(sim, pid, lo(body, weapons, extra), x, GROUND[body]);
  return { sim, mech };
}
const run = (sim, mech, ticks, buttons = 0, each = null) => {
  for (let i = 0; i < ticks; i++) { mech.input = { buttons: typeof buttons === 'function' ? buttons(i) : buttons, aimX: 1, aimY: 0 }; sim.step(); each?.(i); }
};
const baseVars = (mech) => 4 + mech.parts.reduce((a, p) => a + p.v.length + (p.pw ? 2 : 0), 0);
// Hover with a sword, both run at `cruise`% (sword spinning, hover strafing), the battery kept full.
const HOT = (i) => BTN.SPIN_CW | (i % 120 < 60 ? BTN.RIGHT : BTN.LEFT);
const hot = (cruise, mods = {}) => make('hover', ['sword', 'none'], { power: { body: { cruise }, weapon0: { cruise } }, mods });
// Prediction pair: the browser's Sim builds the same mech from the server's ids.
function pair(loadout, x, y) {
  const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
  const sm = new Mech(server, 1, loadout, x, y);
  const cm = new Mech(client, 1, loadout, x, y, sm.ids);
  return { server, client, sm, cm };
}

test('systems: the new nodes and mods are listed with costs, and plain builds are unchanged', () => {
  const ids = (slot) => SYSTEMS[slot].map((n) => [n.id, n.parent, n.cost]);
  assert.deepEqual(ids('reactor').slice(-2), [['astrophage', 'thorium', 2], ['fusion', 'plutonium', 3]]);
  assert.deepEqual(ids('battery').slice(-3), [['unstable', 'cell', 1], ['unstableX', 'unstable', 2], ['flywheel', 'cell', 2]]);
  assert.deepEqual(SYSTEM_MODS.reactor.map((m) => [m.id, m.cost]), [['coolant', 1], ['scram', 1]]);
  assert.deepEqual(SYSTEM_MODS.battery.map((m) => [m.id, m.cost]), [['fastDischarge', 1]]);
  for (const slot of ['reactor', 'battery']) assert.deepEqual(CATALOG[slot][0].mods, SYSTEM_MODS[slot]);
  // Plain: the same numbers as before.
  const plain = lo('hover', ['sword', 'none']);
  assert.deepEqual([heatCool(plain), throttleHold(plain), throttleMax(plain)], [HEAT_COOL, THROTTLE_HOLD, THROTTLE_MAX]);
  assert.deepEqual([ventTime(1.5), ventTime(1.25)], [4, Infinity]);
  assert.deepEqual(normalizePower({}, { rated: 10 }), { cruise: 100, over: 150 });
  assert.deepEqual(normalizePower({ cruise: 170, over: 200 }, { rated: 10 }), { cruise: 150, over: 150 });
  assert.deepEqual([sizeScale(0), sizeScale(1), sizeCost(0), sizeCost(2)], [1, 1.25, 0, 4]);
  const { sim, mech } = make('hover', ['sword', 'none']);
  assert.equal(mech.getVars().length, baseVars(mech), 'no system vars without the new systems');
  assert.deepEqual([mech.heatCool, mech.throttleMax, mech.energy, mech.scale], [HEAT_COOL, THROTTLE_MAX, 100, 1]);
  // The cell caps the charge at capacity, and a hit gives a thorium reactor nothing.
  run(sim, mech, 120);
  assert.equal(mech.energy, mech.maxEnergy);
  mech.energy = 50;
  sim.damage(mech.core, 10, 0, 'energy');
  assert.equal(mech.energy, 50);
});

test('astrophage: half of thorium at rest, and every hit taken becomes energy, energy weapons three times as much', () => {
  const { sim, mech } = make('walker', ['none', 'none'], { reactor: 'astrophage' });
  run(sim, mech, 30);
  mech.energy = 10;
  run(sim, mech, 60);
  assert.ok(Math.abs(mech.energy - 16) < 0.05, `+${(mech.energy - 10).toFixed(2)} in a second at rest`);
  mech.energy = 10;
  const hp0 = mech.hp;
  const k = sim.damage(mech.core, 10, 0, 'kinetic');
  assert.ok(k > 0 && Math.abs(mech.energy - (10 + k * 1.5)) < 1e-9, `${k} kinetic -> +${(mech.energy - 10).toFixed(1)} energy`);
  mech.energy = 10;
  const e = sim.damage(mech.core, 10, 0, 'energy');
  assert.ok(Math.abs(mech.energy - (10 + e * 3)) < 1e-9, `${e} energy damage -> +${(mech.energy - 10).toFixed(1)} energy`);
  assert.ok(Math.abs(hp0 - mech.hp - k - e) < 1e-9, 'the hull still takes it');
  // A full tank stays full (no overflow on a normal battery).
  mech.energy = mech.maxEnergy;
  sim.damage(mech.core, 10, 0, 'energy');
  assert.equal(mech.energy, mech.maxEnergy);
});

test('fusion: climbs from thorium to cesium output over 20 s without a vent, drops to the bottom on one, predicted', () => {
  const { sim, mech } = make('walker', ['none', 'none'], { reactor: 'fusion' });
  assert.equal(mech.getVars().length, baseVars(mech) + 1, 'the ramp is a predicted var');
  const rate = () => { mech.energy = 0; run(sim, mech, 6); return mech.energy * 10; };   // energy/s, over 0.1 s
  const r0 = rate();
  assert.ok(r0 > 11.9 && r0 < 13, `at the start: ${r0.toFixed(1)}/s`);
  run(sim, mech, sec(10));
  const r10 = rate();
  assert.ok(r10 > 28 && r10 < 32, `after 10 s: ${r10.toFixed(1)}/s`);
  run(sim, mech, sec(11));
  const r20 = rate();
  assert.ok(Math.abs(r20 - 48) < 0.01, `after 20 s: ${r20.toFixed(1)}/s`);
  assert.equal(mech.ramp, 1);
  // Any part venting puts it back to the bottom.
  const f = make('hover', ['sword', 'none'], { reactor: 'fusion', power: { body: { cruise: 150 }, weapon0: { cruise: 150 } } });
  let ventedAt = -1, rampBefore = 0;
  for (let i = 0; i < sec(6) && ventedAt < 0; i++) {
    run(f.sim, f.mech, 1, HOT(i));
    f.mech.energy = f.mech.maxEnergy;
    if (f.mech.parts.some((p) => p.pw?.[1] > 0)) { ventedAt = i; rampBefore = f.mech.ramp; }
  }
  assert.ok(ventedAt > 0 && rampBefore > 0.15, `climbed to ${rampBefore.toFixed(2)} before the vent at tick ${ventedAt}`);
  run(f.sim, f.mech, 1, HOT);
  assert.equal(f.mech.ramp, 0, 'a vent drops it to the bottom');
  // Server and browser agree, vent and all.
  const p = pair(lo('hover', ['sword', 'none'], { reactor: 'fusion', power: { body: { cruise: 150 }, weapon0: { cruise: 150 } } }), 0, 0);
  for (let i = 0; i < sec(7); i++) {
    p.sm.input = p.cm.input = { buttons: HOT(i), aimX: 1, aimY: 0 };
    p.server.step(); p.client.step();
    p.server.events.length = p.client.events.length = 0;
  }
  assert.deepEqual(p.cm.getVars(), p.sm.getVars());
  const vars = p.sm.getVars();
  p.cm.setVars(vars);
  assert.deepEqual(p.cm.getVars(), vars, 'round trip');
});

test('coolant loop: parts hold 135% forever instead of 125%, and ventTime agrees', () => {
  assert.equal(throttleHold(lo('hover', [], { mods: { reactor: ['coolant'] } })), 135);
  assert.equal(heatCool({ mods: { reactor: ['coolant'] } }), 0.35);
  assert.ok(Math.abs(ventTime(1.5, 0.35) - 1 / 0.15) < 1e-9);
  assert.equal(ventTime(1.35, 0.35), Infinity);
  const heatAfter = (mods, cruise, s) => {
    const { sim, mech } = hot(cruise, mods);
    let vents = 0;
    run(sim, mech, sec(s), HOT, () => { mech.energy = mech.maxEnergy; if (mech.parts.some((p) => p.pw?.[1] === sec(VENT_SECONDS))) vents++; });
    return { heat: Math.max(...mech.parts.filter((p) => p.pw).map((p) => p.pw[0])), vents };
  };
  const plain = heatAfter({}, 135, 9), cooled = heatAfter({ reactor: ['coolant'] }, 135, 15);
  assert.ok(plain.heat > 0.8, `plain at 135% for 9 s: heat ${plain.heat.toFixed(2)}`);
  assert.ok(cooled.heat < 0.05 && cooled.vents === 0, `coolant at 135% for 15 s: heat ${cooled.heat.toFixed(2)}, ${cooled.vents} vents`);
  // At 150% it lasts as long as ventTime says (6.7 s instead of 4).
  const at150 = (mods) => { const { sim, mech } = hot(150, mods); let t = -1; run(sim, mech, sec(10), HOT, (i) => { mech.energy = mech.maxEnergy; if (t < 0 && mech.parts[0].pw[1] > 0) t = i; }); return t * DT; };
  const t0 = at150({}), t1 = at150({ reactor: ['coolant'] });
  assert.ok(Math.abs(t0 - 4) < 0.1 && Math.abs(t1 - 1 / 0.15) < 0.1, `vents after ${t0.toFixed(2)} s plain, ${t1.toFixed(2)} s with coolant`);
});

test('scram: the first vent in 30 s dumps every part\'s heat instead; the next one vents', () => {
  const { sim, mech } = hot(150, { reactor: ['scram'] });
  assert.equal(mech.getVars().length, baseVars(mech) + 1, 'the scram countdown is a predicted var');
  let scrams = [], vents = -1;
  run(sim, mech, sec(10), HOT, (i) => {
    mech.energy = mech.maxEnergy;
    for (const ev of sim.events) if (ev.t === 'scram') scrams.push(i);
    sim.events.length = 0;
    if (vents < 0 && mech.parts.some((p) => p.pw[1] > 0)) vents = i;
  });
  assert.equal(scrams.length, 1, `scrams at ${scrams}`);
  assert.ok(Math.abs(scrams[0] * DT - 4) < 0.1, `the scram at ${(scrams[0] * DT).toFixed(2)} s, where it would have vented`);
  assert.ok(vents > scrams[0] && Math.abs((vents - scrams[0]) * DT - 4) < 0.15, `then the next overheat vents, at ${(vents * DT).toFixed(2)} s`);
  assert.ok(mech.scramIn > sec(SCRAM_SECONDS) - sec(10) - 1 && mech.scramIn < sec(SCRAM_SECONDS));
  // Without the mod the first overheat vents.
  const plain = hot(150);
  let v0 = -1;
  run(plain.sim, plain.mech, sec(5), HOT, (i) => { plain.mech.energy = 100; if (v0 < 0 && plain.mech.parts[0].pw[1] > 0) v0 = i; });
  assert.ok(Math.abs(v0 * DT - 4) < 0.1);
  // And 30 s after the scram it is ready again.
  run(sim, mech, sec(SCRAM_SECONDS) - sec(10) + scrams[0] + 1, 0, () => { sim.events.length = 0; });
  assert.equal(mech.scramIn, 0);
  // Predicted the same in the browser.
  const p = pair(lo('hover', ['sword', 'none'], { mods: { reactor: ['scram'] }, power: { body: { cruise: 150 }, weapon0: { cruise: 150 } } }), 0, 0);
  for (let i = 0; i < sec(5); i++) {
    p.sm.input = p.cm.input = { buttons: HOT(i), aimX: 1, aimY: 0 };
    p.sm.energy = p.cm.energy = 100;
    p.server.step(); p.client.step();
    p.server.events.length = p.client.events.length = 0;
  }
  assert.ok(p.sm.scramIn > 0);
  assert.deepEqual(p.cm.getVars(), p.sm.getVars());
});

test('fast discharge: the overclock ceiling is 175% instead of 150%, with more output', () => {
  const fast = { mods: { battery: ['fastDischarge'] } };
  assert.equal(throttleMax(fast), 175);
  assert.deepEqual(normalizePower({ cruise: 170, over: 200 }, { rated: 10 }, 175), { cruise: 170, over: 175 });
  assert.deepEqual(normalizePower({}, { rated: 10 }, 175), { cruise: 100, over: 175 });
  // Pushed to the top: the sword runs at 1.75 with the mod and stays at 1.5 without, and spins up harder.
  const spin = (extra) => {
    const { sim, mech } = make('hover', ['sword', 'none'], { power: { weapon0: { over: 175 } }, ...extra });
    mech.parts[1].set.over = 175;   // what the hangar would send (normalizeLoadout clamps to the build's ceiling)
    let w = 0;
    run(sim, mech, 20, BTN.SPIN_CW | BTN.OVERCLOCK, () => { mech.energy = 100; w = Math.max(w, Math.abs(mech.parts[1].ent.body.getAngularVelocity())); });
    return { t: mech.parts[1].throttle(), rate: mech.parts[1].rate, w };
  };
  const plain = spin({}), withMod = spin(fast);
  assert.equal(plain.t, 1.5);
  assert.equal(withMod.t, 1.75);
  assert.ok(Math.abs(withMod.rate / plain.rate - 2.875 / 2.25) < 0.01,`draws ${withMod.rate.toFixed(1)} vs ${plain.rate.toFixed(1)} energy/s`);
  assert.ok(withMod.w > plain.w, `spins to ${withMod.w.toFixed(1)} vs ${plain.w.toFixed(1)} rad/s`);
});

test('unstable battery: the charge runs past 100%, and past 150% it explodes and kills the mech', () => {
  const blow = (battery, x = 0) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('walker', ['none', 'none'], { battery }), x, 18.8);
    const victim = new Mech(sim, 2, lo('walker'), x + 2, 18.8);
    const seen = [];
    let peak = mech.energy, warned = 0, t = 0;
    for (; t < sec(30) && mech.alive; t++) {
      sim.step();
      for (const ev of sim.events) { if (ev.pid === 1 && ev.t === 'vent') warned++; if (ev.t === 'kill' || ev.t === 'boom') seen.push(ev); }
      sim.events.length = 0;
      if (mech.alive) peak = Math.max(peak, mech.energy);
    }
    return { mech, victim, peak, seen, warned, t, sim };
  };
  const u = blow('unstable');
  assert.ok(!u.mech.alive, 'it blew');
  assert.ok(u.peak > 140 && u.peak < 150, `peaked at ${u.peak.toFixed(1)} of ${u.mech.maxEnergy}`);
  assert.ok(Math.abs(u.t * DT - 50 / 12) < 0.2, `after ${(u.t * DT).toFixed(2)} s from full at 12/s`);
  assert.ok(u.seen.some((e) => e.t === 'kill' && e.pid === 1 && e.cause === 'blast') && u.seen.some((e) => e.t === 'boom'));
  assert.ok(u.warned >= 3, `${u.warned} warnings before it went`);
  assert.ok(u.victim.hp < u.victim.maxHp, 'the blast hurts whoever stands next to it');
  // The browser never decides it: its prediction keeps charging.
  const p = pair(lo('walker', ['none', 'none'], { battery: 'unstable' }), 0, 18.8);
  for (let i = 0; i < sec(6); i++) { p.client.step(); p.client.events.length = 0; }
  assert.ok(p.cm.alive && p.cm.energy > 150);
  // Spending keeps it alive.
  const sim = new Sim({ map: range });
  const m = new Mech(sim, 1, lo('hover', ['sword', 'none'], { battery: 'unstable' }), 0, 0);
  run(sim, m, sec(20), BTN.SPIN_CW);
  assert.ok(m.alive);
});

test('extremely unstable battery: starts empty, half as much again from the reactor, explodes at 100%', () => {
  const { sim, mech } = make('walker', ['none', 'none'], { battery: 'unstableX' });
  assert.equal(mech.energy, 0, 'starts empty');
  run(sim, mech, 60);
  assert.ok(Math.abs(mech.energy - 18) < 0.05, `+${mech.energy.toFixed(2)} in a second (thorium makes 12)`);
  let t = 60;
  while (mech.alive && t < sec(20)) { run(sim, mech, 1); t++; }
  assert.ok(!mech.alive && Math.abs(t * DT - 100 / 18) < 0.1, `blew after ${(t * DT).toFixed(2)} s`);
  assert.equal(system('battery', 'unstableX').blowAt, 1);
});

test('flywheel: braking and falling charge it; a cell gets nothing from either', () => {
  const brake = (battery) => {
    const { sim, mech } = make('rover', ['none', 'none'], { battery });
    run(sim, mech, 60);
    mech.regen = 0;
    run(sim, mech, sec(2), BTN.RIGHT);
    const e0 = mech.energy = 40, v0 = mech.core.body.getLinearVelocity().x;
    run(sim, mech, sec(2), BTN.LEFT);   // brake hard (and start back)
    return { gained: mech.energy - e0 + 0, v0 };
  };
  const fly = brake('flywheel'), cell = brake('cell');
  const extra = fly.gained - cell.gained;
  assert.ok(extra > 8 && extra < 30, `a hard stop from ${fly.v0.toFixed(1)} m/s gave ${extra.toFixed(1)} energy more than a cell`);
  const fall = (battery) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('walker', ['none', 'none'], { battery }), 0, 4);   // 15 m up
    mech.regen = 0; mech.energy = 40;
    run(sim, mech, sec(3));
    return mech.energy - 40;
  };
  const fF = fall('flywheel'), fC = fall('cell');
  assert.ok(fF > 3 && Math.abs(fC) < 1e-9, `a 15 m fall gave ${fF.toFixed(1)} (cell ${fC.toFixed(2)})`);
  // Standing still makes nothing; the state is predicted.
  const { sim, mech } = make('walker', ['none', 'none'], { battery: 'flywheel' });
  run(sim, mech, 120);
  // Settling onto the floor from the spawn point spun it up a little; with the battery full it kept that.
  assert.ok(mech.spin > 0.2 && mech.spin < 1, `spin ${mech.spin.toFixed(2)} from the landing, held while full`);
  mech.regen = 0; mech.energy = 40; mech.spin = 0;
  run(sim, mech, 60);
  assert.ok(Math.abs(mech.energy - 40) < 0.05, `idle: ${(mech.energy - 40).toFixed(3)}`);
  assert.equal(mech.getVars().length, baseVars(mech) + 2);
  const p = pair(lo('rover', ['none', 'none'], { battery: 'flywheel' }), 0, 18.8);
  for (let i = 0; i < sec(4); i++) { p.sm.input = p.cm.input = { buttons: i < 120 ? BTN.RIGHT : BTN.LEFT, aimX: 1, aimY: 0 }; p.server.step(); p.client.step(); }
  assert.deepEqual(p.cm.getVars(), p.sm.getVars());
});

test('materials: gold, plastic and glass', () => {
  assert.deepEqual(MATERIAL_IDS.slice(-3), ['gold', 'plastic', 'glass']);
  for (const id of ['gold', 'plastic', 'glass']) assert.ok(MATERIALS[id].cost >= 1 && CATALOG.materials.some((m) => m.id === id), id);
  const sim = new Sim({ map: range });
  const mk = (material, pid, x) => new Mech(sim, pid, lo('walker', ['none', 'none'], { material }), x, 18.8);
  const steel = mk('steel', 1, -20), gold = mk('gold', 2, -10), plastic = mk('plastic', 3, 0), glass = mk('glass', 4, 10), target = mk('steel', 5, 20);
  const took = (m, type, by = 0) => sim.damage(m.core, 10, by, type);
  // Gold: heavy, half the energy damage, more kinetic.
  assert.ok(gold.mass() > steel.mass() * 1.2, `gold ${gold.mass().toFixed(2)} kg vs steel ${steel.mass().toFixed(2)}`);
  assert.deepEqual([took(gold, 'energy'), took(gold, 'kinetic'), took(gold, 'blast')].map((d) => +d.toFixed(2)), [5, 11.5, 10]);
  // Plastic: very light, less energy damage, more kinetic and blast, less hull.
  assert.ok(plastic.mass() < steel.mass() * 0.8);
  assert.deepEqual([took(plastic, 'energy'), took(plastic, 'kinetic'), took(plastic, 'blast')].map((d) => +d.toFixed(2)), [8, 11.5, 12]);
  assert.ok(plastic.maxHp < steel.maxHp);
  // Glass: far less hull, but everything it does hits a quarter harder (and only what it does).
  assert.equal(glass.maxHp, Math.round(steel.maxHp * 0.6));
  assert.equal(took(target, 'kinetic', 4), 12.5);
  assert.equal(took(target, 'energy', 4), 12.5);
  assert.equal(took(target, 'kinetic', 1), 10, 'a steel attacker: plain');
  assert.equal(took(glass, 'kinetic', 1), 10, 'glass takes hits as steel does');
  assert.equal(took(target, 'blast', 0), 10);
  // Every material travels as its id and has a look in the renderer's table.
  assert.ok(MATERIAL_IDS.every((id) => id === MATERIALS[id].id));
});

test('small frame: 0.8 times the size, 0.64 times the hull, softer shots, and one point back', () => {
  assert.equal(sizeScale(-1), 0.8);
  assert.equal(sizeScale(-7), 0.8, 'only one step down');
  assert.deepEqual([sizeCost(-1), sizeCost(-9)], [-1, -1]);
  const small = CATALOG.sizes.find((s) => s.id === -1);
  assert.ok(small && small.parent === 0 && small.cost === -1 && small.total === -1 && small.scale === 0.8);
  assert.deepEqual(CATALOG.sizes.slice(0, SIZE.max + 1).map((s) => s.id), Array.from({ length: SIZE.max + 1 }, (_, n) => n), 'the other steps keep index = id');
  // Cost: one point back, never more.
  const base = lo('walker', ['gun', 'none']);
  assert.equal(loadoutCost({ ...base, size: -1 }), loadoutCost(base) - 1);
  assert.equal(loadoutCost({ ...base, size: -100 }), loadoutCost(base) - 1);
  assert.equal(normalizeLoadout({ ...base, size: -5 }).size, -1);
  assert.equal(normalizeLoadout({ ...base, size: -1 }).size, -1);
  // A full budget plus the refund: a build that costs BUDGET + 1 in parts fits on a small frame, and is trimmed without.
  const rich = { body: 'hoverHO', material: 'tungsten', modules: ['blinkDash'], weapons: ['amr', 'none'], reactor: 'plutonium', battery: 'capacitor' };
  const full = loadoutCost({ ...rich, size: 0 });
  assert.ok(full > BUDGET + 1);
  const trimmedSmall = normalizeLoadout({ ...rich, size: -1 }), trimmed = normalizeLoadout({ ...rich, size: 0 });
  assert.equal(trimmedSmall.size, -1, 'the trim never takes the small frame away');
  assert.ok(loadoutCost(trimmedSmall) <= BUDGET && loadoutCost(trimmed) <= BUDGET);
  assert.ok(loadoutCost({ ...trimmedSmall, size: 0 }) >= loadoutCost(trimmed), 'the small frame bought more kit');
  assert.ok(loadoutCost({ ...trimmedSmall, size: 0 }) <= BUDGET + 1);
  // In the sim.
  const sim = new Sim({ map: range });
  const std = new Mech(sim, 1, lo('walker', ['gun', 'none']), -10, 18.8);
  const tiny = new Mech(sim, 2, lo('walker', ['gun', 'none'], { size: -1 }), 10, 18.8);
  assert.equal(tiny.scale, 0.8);
  assert.equal(tiny.maxHp, Math.round(std.maxHp * 0.64));
  assert.ok(Math.abs(tiny.mass() - std.mass()) / std.mass() < 0.02, 'it weighs the same');
  run(sim, tiny, 60);
  assert.ok(tiny.alive && Math.abs(tiny.y - std.y) < 0.6, `stands on the floor: core at ${tiny.y.toFixed(2)} vs ${std.y.toFixed(2)}`);
  // Shots: smaller rounds (mass, and with it damage, goes with the scale).
  const fire = (mech) => {
    const before = new Set(sim.ents.keys());
    for (let i = 0; i < 10; i++) { mech.input = { buttons: BTN.FIRE1, aimX: 1, aimY: 0 }; sim.step(); }
    const shot = [...sim.ents.values()].find((e) => !before.has(e.id) && e.owner === mech.pid && e.kind.cat === 'proj');
    mech.input = { buttons: 0, aimX: 1, aimY: 0 };
    return shot;
  };
  const a = fire(std), b = fire(tiny);
  assert.ok(a && b, 'both fired');
  assert.ok(b.scale < a.scale && b.body.getMass() < a.body.getMass() * 0.85, `round scale ${b.scale} vs ${a.scale}, mass ${b.body.getMass().toFixed(4)} vs ${a.body.getMass().toFixed(4)}`);
});
