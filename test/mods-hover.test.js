// Hover Sphere variants (Overthrusters, Gravity Anchor) and mods (dampers, vectored, afterburner, ramPlating,
// groundEffect, silentRunning): each measured in the sim against the plain part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, normalizeLoadout, loadoutCost } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';
import { POWER_FLOOR, powerLevel, drawFactor } from '../shared/upgrades.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
// A flat range: floor at y = 20, walls far away.
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// A closed room: floor y = 20, ceiling y = 0, walls at x = -10 and x = 10.
const room = { id: 'room', solids: [R(-14, 20, 14, 24), R(-14, -4, 14, 0), R(-14, 0, -10, 20), R(10, 0, 14, 20)], bounds: { x0: -14, y0: -4, x1: 14, y1: 24, killY: 40 } };

// Mods are fitted after normalizing, so parked ones (not on offer in a game) still run here.
const lo = (body, mods = [], weapons = ['none', 'none'], extra = {}) => {
  const l = normalizeLoadout({ body, material: 'steel', modules: [], weapons, ...extra }, 99);
  if (mods.length) l.mods = { ...l.mods, body: [...mods] };
  return l;
};

// A hover driven by a script: buttons(i) (and aim(i), default right) for each tick, with a deep pool and no
// regen so what it spent can be read. Records the speed, the forces its core was pushed with and the events.
function run(body, mods, buttons, ticks, { x = 0, y = 0, map = range, aim = () => [1, 0], energy = 1000, settle = 10, loadout = null } = {}) {
  const sim = new Sim({ map });
  const mech = new Mech(sim, 1, loadout || lo(body, mods), x, y);
  mech.regen = 0;
  mech.maxEnergy = mech.energy = energy;
  for (let i = 0; i < settle; i++) sim.step();
  const core = mech.core.body, orig = core.applyForceToCenter.bind(core);
  let forces = [];
  core.applyForceToCenter = (f, wake) => { forces.push(Math.hypot(f.x, f.y)); orig(f, wake); };
  const e0 = mech.energy, out = { vx: [], x: [], y: [], first: [], events: [] };
  for (let i = 0; i < ticks; i++) {
    const [ax, ay] = aim(i);
    mech.input = { buttons: buttons(i), aimX: ax, aimY: ay };
    forces = [];
    sim.step();
    out.first.push(forces[0] || 0);
    const v = core.getLinearVelocity();
    out.vx.push(v.x); out.x.push(mech.x); out.y.push(mech.y);
    out.events.push(...sim.events); sim.events.length = 0;
  }
  return { ...out, mech, sim, spent: e0 - mech.energy };
}
const ticksUntil = (arr, pred) => { const i = arr.findIndex(pred); return i < 0 ? Infinity : i; };

test('hover: the registry has the two new variants and six mods, three on offer, which every variant takes', () => {
  assert.equal(PARTS.hoverOver.meta.parent, 'hoverHO');
  assert.equal(PARTS.hoverGravity.meta.parent, 'hover');
  assert.equal(PARTS.hoverOver.meta.cost, 2);
  assert.equal(PARTS.hoverGravity.meta.cost, 2);
  const ids = PARTS.hover.meta.mods.map((m) => m.id);
  assert.deepEqual(ids, ['dampers', 'vectored', 'afterburner', 'ramPlating', 'groundEffect', 'silentRunning']);
  for (const id of ['hoverHO', 'hoverOver', 'hoverGravity']) assert.deepEqual(PARTS[id].meta.mods, PARTS.hover.meta.mods, id);
  assert.ok(CATALOG.bodies.some((b) => b.id === 'hoverGravity' && b.total === 2));
  assert.ok(CATALOG.bodies.some((b) => b.id === 'hoverOver' && b.total === 4));
  const offered = ['dampers', 'ramPlating', 'groundEffect'];
  for (const id of ['hover', 'hoverHO', 'hoverOver', 'hoverGravity']) assert.deepEqual(CATALOG.bodies.find((b) => b.id === id).mods.map((m) => m.id), offered, id);
  // A build asking for all six keeps only the three on offer.
  const all = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'], mods: { body: ids } }, 99);
  assert.deepEqual(all.mods.body, offered);
  assert.equal(loadoutCost(all), 4);
  for (const m of PARTS.hover.meta.mods) assert.ok(m.cost === 1 || m.cost === 2, m.id);
});

test('hover: a plain hover steps exactly as the original code did', () => {
  // The original Hover.step(), verbatim.
  function original() {
    const body = this.core;
    const dir = this.moveDir();
    if (dir.x || dir.y) {
      const f = this.power();
      if (f > 0) body.applyForceToCenter(Vec2(dir.x * f, dir.y * f), true);
    }
    this.trackAngle(body, 0, 160 * this.mech.mat.density, 3 * this.mech.mat.density, 60 * this.mech.mat.density);
  }
  for (const body of ['hover', 'hoverHO']) {
    const sims = [0, 1].map((k) => {
      const sim = new Sim({ map: range });
      const mech = new Mech(sim, 1, lo(body, [], ['sword', 'none']), 0, 0);
      if (k) mech.body.step = original;
      return { sim, mech };
    });
    for (let i = 0; i < 300; i++) {
      const buttons = (i % 90 < 50 ? BTN.RIGHT : BTN.LEFT | BTN.UP) | (i % 120 > 80 ? BTN.OVERCLOCK : 0) | (i % 70 === 3 ? BTN.JUMP : 0);
      for (const { sim, mech } of sims) { mech.input = { buttons, aimX: 1, aimY: -0.3 }; sim.step(); }
    }
    const [a, b] = sims.map(({ mech }) => [mech.x, mech.y, mech.energy, mech.core.body.getAngle()]);
    assert.deepEqual(a, b, body);
  }
});

test('hover Overthrusters: more push than High-Output Repulsors', () => {
  const per = (body) => { const r = run(body, [], () => BTN.RIGHT, 30); return { f: r.first.reduce((a, b) => a + b, 0) / 30, e: r.spent / 30 * 60, vmax: Math.max(...r.vx) }; };
  const ho = per('hoverHO'), ov = per('hoverOver');
  // At the rating (a full pool): 28 x 1.6 = 44.8 N, 32 x 1.65 = 52.8 N.
  assert.ok(Math.abs(ho.f - 44.8) < 0.5 && Math.abs(ov.f - 52.8) < 0.5, `rated thrust ${ho.f.toFixed(1)} / ${ov.f.toFixed(1)} N`);
  assert.ok(Math.abs(ov.e - 32) < 0.5, `rated draw ${ov.e.toFixed(1)}/s`);
  // Just a bigger HO: the same per energy as its rating says.
  assert.ok(Math.abs(ov.f / ov.e - 1.65) < 0.03);
  assert.ok(ov.vmax > ho.vmax * 1.05, `top speed ${ho.vmax.toFixed(1)} -> ${ov.vmax.toFixed(1)} m/s`);
});

test('hover: thrust follows the charge, about half at an empty battery, and the draw falls with the square', () => {
  // One tick of thrust from a 1000-energy battery holding `energy`: the push and what it cost a second.
  const push = (energy) => {
    const sim = new Sim({ map: range });
    const mech = new Mech(sim, 1, lo('hover'), 0, 0);
    mech.regen = 0;
    mech.maxEnergy = 1000;
    for (let i = 0; i < 10; i++) sim.step();
    mech.energy = energy;
    const core = mech.core.body, orig = core.applyForceToCenter.bind(core);
    let f = 0;
    core.applyForceToCenter = (v, wake) => { f ||= Math.hypot(v.x, v.y); orig(v, wake); };
    mech.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 };
    sim.step();
    return { f, e: (energy - mech.energy) * 60 };
  };
  // Rated (full): 28 N for 20/s. Half full: level 0.75. All but empty: level 0.5.
  const full = push(1000), half = push(500), empty = push(1);
  assert.equal(POWER_FLOOR.body, 0.5);
  assert.ok(Math.abs(powerLevel('body', 0.5) - 0.75) < 1e-12);
  assert.ok(Math.abs(full.f - 28) < 1e-6 && Math.abs(full.e - 20) < 1e-6, `full: ${full.f.toFixed(2)} N for ${full.e.toFixed(2)}/s`);
  assert.ok(Math.abs(half.f - 28 * 0.75) < 1e-6, `half full: ${half.f.toFixed(2)} N`);
  assert.ok(Math.abs(empty.f / full.f - 0.5) < 0.002, `an empty battery pushes ${empty.f.toFixed(2)} of ${full.f.toFixed(2)} N`);
  // Draw: 20 t² a second, so a quarter of the rating at the floor.
  assert.ok(Math.abs(half.e - 20 * drawFactor(0.75)) < 1e-6 && Math.abs(drawFactor(0.75) - 0.5625) < 1e-12, `half full draws ${half.e.toFixed(3)}/s`);
  assert.ok(Math.abs(empty.e - 5) < 0.02, `an empty battery draws ${empty.e.toFixed(3)}/s`);
});

test('hover Gravity Anchor: falls, jump turns its down towards the cursor, and it thrusts along what it lands on', () => {
  // Script: settle on the floor, drive right, then down = up (cursor above), crawl the ceiling left, then down =
  // right, climb the wall, then back to the floor.
  const plan = [
    [0, 90, 0, [1, 0]],                          // falls to the floor
    [90, 150, BTN.RIGHT, [1, 0]],                // drives right along it
    [150, 280, 0, [0, -1]],                      // jump at the ceiling (pressed on the first tick of a phase)
    [280, 340, BTN.LEFT, [0, -1]],               // crawls left along the ceiling
    [340, 470, 0, [1, 0.2]],                     // down = right
    [470, 530, BTN.DOWN, [1, 0]],                // it fell into the top corner: walks down the wall
    [530, 660, 0, [-0.3, 1]],                    // back to the floor
  ];
  const at = (i) => plan.find(([a, b]) => i >= a && i < b);
  const r = run('hoverGravity', [], (i) => { const p = at(i); return p[2] | ([150, 340, 530].includes(i) ? BTN.JUMP : 0); }, 660, { map: room, x: -3, y: 10, aim: (i) => at(i)[3], settle: 0 });
  const floor = 20 - 0.5, ceil = 0.5, wall = 10 - 0.5;
  assert.ok(Math.abs(r.y[89] - floor) < 0.05, `on the floor at ${r.y[89].toFixed(2)}`);
  assert.ok(r.x[149] - r.x[89] > 3, `drove ${(r.x[149] - r.x[89]).toFixed(1)} m along the floor`);
  assert.ok(Math.abs(r.y[279] - ceil) < 0.05, `on the ceiling at ${r.y[279].toFixed(2)}`);
  assert.ok(r.x[339] - r.x[279] < -3 && Math.abs(r.y[339] - ceil) < 0.05, `crawled ${(r.x[339] - r.x[279]).toFixed(1)} m along the ceiling`);
  assert.ok(Math.abs(r.x[469] - wall) < 0.05, `on the right wall at x ${r.x[469].toFixed(2)}`);
  assert.ok(r.y[529] - r.y[469] > 3 && Math.abs(r.x[529] - wall) < 0.05, `walked ${(r.y[529] - r.y[469]).toFixed(1)} m down the wall`);
  assert.ok(Math.abs(r.y[659] - floor) < 0.05, 'back on the floor');
  assert.equal(r.mech.body.v[0], 1);
  // It turns to face its down; its weight costs nothing (the falling legs above spent nothing).
  assert.ok(r.events.filter((e) => e.t === 'jump').length === 3);
  const idle = run('hoverGravity', [], () => 0, 120, { map: room, y: 10, energy: 50 });
  assert.equal(idle.spent, 0);
  // Jump can not change it faster than every quarter second, and pointing the way it already falls does nothing.
  const spam = run('hoverGravity', [], (i) => (i % 2 ? BTN.JUMP : 0), 12, { map: room, y: 10, aim: (i) => (i < 6 ? [0, -1] : [1, 0]) });
  assert.equal(spam.events.filter((e) => e.t === 'jump').length, 1);
  assert.equal(spam.mech.body.v[0], 3);
  // A plain hover ignores jump and floats where it is.
  const plain = run('hover', [], () => BTN.JUMP, 60, { map: room, y: 10, aim: () => [0, -1] });
  assert.ok(Math.abs(plain.y.at(-1) - 10) < 0.01);
});

test('hover Gravity Anchor: never stuck in a corner, with a heavy weapon, and the browser predicts it exactly', () => {
  // Wedged in the bottom-right corner with a big sword: down = left gets it out across the room.
  const r = run('hoverGravity', [], (i) => (i === 5 ? BTN.JUMP : BTN.RIGHT), 160, {
    map: room, x: 9, y: 19, loadout: lo('hoverGravity', [], ['bigSword', 'none']), aim: (i) => (i < 5 ? [1, 0] : [-1, 0.1]),
  });
  assert.ok(r.x.at(-1) < -9, `crossed to x ${r.x.at(-1).toFixed(1)}`);
  // Prediction: the same keys on a server and a browser sim give the same state, its down included.
  const loadout = lo('hoverGravity', ['dampers', 'vectored', 'afterburner', 'groundEffect'], ['sword', 'none']);
  const server = new Sim({ map: room }), client = new Sim({ map: room, authoritative: false });
  const sm = new Mech(server, 1, loadout, 0, 10), cm = new Mech(client, 1, loadout, 0, 10, sm.ids);
  for (let i = 0; i < 300; i++) {
    const a = (i / 40) | 0;
    sm.input = cm.input = { buttons: (i % 40 === 0 ? BTN.JUMP : 0) | (i % 30 < 18 ? BTN.LEFT | BTN.UP : 0) | (i % 100 > 70 ? BTN.OVERCLOCK : 0), aimX: Math.cos(a * 2.1), aimY: Math.sin(a * 2.1) };
    server.step(); client.step();
    server.events.length = client.events.length = 0;
  }
  assert.deepEqual(cm.getVars(), sm.getVars());
  assert.ok(Math.hypot(cm.x - sm.x, cm.y - sm.y) < 1e-6);
  // Another player's anchor in a browser (idle keys, netFlags set) reads its down from how it is turned.
  const other = new Mech(new Sim({ map: room, authoritative: false }), 2, lo('hoverGravity'), 0, 10);
  other.netFlags = 0;
  other.core.body.setTransform(other.core.body.getPosition(), Math.PI);   // turned upside down: down is up
  other.input = { buttons: 0, aimX: 1, aimY: 0 };
  other.sim.step();
  assert.equal(other.body.v[0], 3);
});

test('hover Inertial Dampers: with the keys let go it stops quickly, for a little energy; plain hovers coast', () => {
  const keys = (i) => (i < 60 ? BTN.RIGHT : 0);
  const plain = run('hover', [], keys, 240), damp = run('hover', ['dampers'], keys, 240);
  // Identical while driving.
  assert.equal(damp.vx[59], plain.vx[59]);
  const stop = (r) => ticksUntil(r.vx.slice(60), (v) => Math.abs(v) < 0.3);
  const tp = stop(plain), td = stop(damp);
  assert.ok(td < tp * 0.45, `stops in ${td} ticks with dampers, ${tp} without`);
  const brakeCost = damp.spent - plain.spent;
  assert.ok(brakeCost > 0.5 && brakeCost < 3 * 1.5, `braking cost ${brakeCost.toFixed(2)}`);
  // Stopped, it pays nothing.
  const still = run('hover', ['dampers'], () => 0, 60);
  assert.equal(still.spent, 0);
});

test('hover Vectored Thrust: reversing takes much less time; going straight is unchanged', () => {
  const keys = (i) => (i < 90 ? BTN.RIGHT : BTN.LEFT);
  const plain = run('hover', [], keys, 200, { loadout: lo('hover', [], ['sword', 'none']) });
  const vec = run('hover', ['vectored'], keys, 200, { loadout: lo('hover', ['vectored'], ['sword', 'none']) });
  assert.equal(vec.vx[89], plain.vx[89], 'the same straight-line run');
  const rev = (r) => ticksUntil(r.vx.slice(90), (v) => v < 0);
  assert.ok(rev(vec) < rev(plain) * 0.7, `reverses in ${rev(vec)} ticks, ${rev(plain)} without`);
  assert.ok(Math.abs(vec.spent - plain.spent) < 1e-9, 'for no extra energy');
  // A turn: driving right then up, the sideways drift dies faster.
  const turn = (mods) => run('hover', mods, (i) => (i < 90 ? BTN.RIGHT : BTN.UP), 150);
  const drift = (r) => ticksUntil(r.vx.slice(90), (v) => v < 1);
  assert.ok(drift(turn(['vectored'])) < drift(turn([])) * 0.7);
});

test('hover Afterburner: overclock while moving adds a hard push for 25 energy a second, with a flame unless running silent', () => {
  const plainX = run('hover', [], () => BTN.RIGHT | BTN.OVERCLOCK, 20), ab = run('hover', ['afterburner'], () => BTN.RIGHT | BTN.OVERCLOCK, 20);
  const plain = run('hover', [], () => BTN.RIGHT, 60), abNoOver = run('hover', ['afterburner'], () => BTN.RIGHT, 60);
  assert.equal(abNoOver.vx.at(-1), plain.vx.at(-1), 'nothing without overclock');
  assert.equal(abNoOver.spent, plain.spent);
  assert.ok(ab.vx[14] > plainX.vx[14] * 1.35, `after a quarter second ${plainX.vx[14].toFixed(1)} -> ${ab.vx[14].toFixed(1)} m/s`);
  const extra = ab.spent - plainX.spent;
  assert.ok(Math.abs(extra - 25 / 3) < 0.2, `a third of a second of burner cost ${extra.toFixed(2)}`);
  assert.ok(ab.events.some((e) => e.t === 'burn'));
  assert.ok(!plainX.events.some((e) => e.t === 'burn'));
  const quiet = run('hover', ['afterburner', 'silentRunning'], () => BTN.RIGHT | BTN.OVERCLOCK, 20);
  assert.ok(!quiet.events.some((e) => e.t === 'burn'), 'silent running throws no flame');
  assert.equal(quiet.vx.at(-1), ab.vx.at(-1), 'and burns just as hard');
  // Standing still it burns nothing; it stops adding speed at 40 m/s.
  assert.equal(run('hover', ['afterburner'], () => BTN.OVERCLOCK, 30).spent, 0);
  const armed = (mods) => run('hover', mods, () => BTN.RIGHT | BTN.OVERCLOCK, 300, { loadout: lo('hover', mods, ['sword', 'none']) });
  const top = Math.max(...armed(['afterburner']).vx), topPlain = Math.max(...armed([]).vx);
  assert.ok(top > topPlain * 1.1 && top < 42, `armed top speed ${topPlain.toFixed(1)} -> ${top.toFixed(1)} m/s`);
});

// One hover rams a floating dummy from 12 m away; returns the damage each took.
function ram(mods, x0 = -6) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('hover', mods), x0, 0), b = new Mech(sim, 2, lo('hover'), 6, 0);
  a.energy = a.maxEnergy = 1000;
  const taken = { 1: 0, 2: 0 };
  let speed = 0;
  for (let i = 0; i < 120; i++) {
    a.input = { buttons: BTN.RIGHT | BTN.OVERCLOCK, aimX: 1, aimY: 0 };
    sim.step();
    if (a.x < b.x - 1.2) speed = a.core.body.getLinearVelocity().x;
    for (const e of sim.events) if (e.t === 'hit') taken[e.pid] += e.d;
    sim.events.length = 0;
  }
  return { dealt: taken[2], took: taken[1], speed };
}

test('hover Ram Plating: a fast ram hurts what it hits, by closing speed; it takes half of its own collisions', () => {
  const plain = ram([]), plated = ram(['ramPlating']), slow = ram(['ramPlating'], 3.5);
  assert.ok(plated.dealt > plain.dealt + 8, `rammed at ${plated.speed.toFixed(1)} m/s: dealt ${plain.dealt.toFixed(1)} plain, ${plated.dealt.toFixed(1)} plated`);
  assert.ok(slow.speed < plated.speed - 3 && slow.dealt < plated.dealt * 0.6, `a slower ram (${slow.speed.toFixed(1)} m/s) dealt ${slow.dealt.toFixed(1)}`);
  // What the plain sphere takes from the crash, the plated one takes half of.
  const sim = new Sim({ map: range });
  const m = new Mech(sim, 1, lo('hover', ['ramPlating']), 0, 0), p = new Mech(sim, 2, lo('hover'), 5, 0);
  const prop = { kind: { cat: 'prop', vital: false }, mech: null }, round = { kind: { cat: 'proj' }, mech: null };
  const blade = { kind: { cat: 'part' }, mech: p }, hull = { kind: { cat: 'part', vital: true }, mech: p };
  assert.equal(m.body.contactTaken(10, prop, m.core), 5);
  assert.equal(m.body.contactTaken(10, hull, m.core), 5);
  assert.equal(m.body.contactTaken(10, round, m.core), 10, 'rounds are not collisions');
  assert.equal(m.body.contactTaken(10, blade, m.core), 10, 'nor are blades');
  assert.equal(p.body.contactTaken(10, prop, p.core), 10, 'without the plating, all of it');
  // However fast, one blow adds at most 30.
  m.body._vx = 200; m.body._vy = 0;
  assert.equal(m.body.contactDealt(2, m.core, p.core, 0), 32);
  assert.equal(p.body.contactDealt(2, p.core, m.core, 0), 2, 'without the plating, nothing added');
  assert.ok(plated.took <= plain.took + 1e-9);
});

test('hover Ground Effect: near the map its thrust is stronger for the same energy; in open air it is the same', () => {
  const thrust = (mods, y) => { const r = run('hover', mods, () => BTN.RIGHT, 20, { y }); return { f: r.first.at(-1), e: r.spent }; };
  const high = thrust([], 0), highGE = thrust(['groundEffect'], 0), low = thrust([], 19.2), lowGE = thrust(['groundEffect'], 19.2);
  assert.equal(highGE.f, high.f, 'nothing within 2 m: the same');
  assert.equal(low.f, high.f);
  // 0.3 m off the floor: 0.3 x (1 - 0.3 / 2) = 25.5% more.
  assert.ok(Math.abs(lowGE.f / low.f - 1.255) < 0.02, `near the floor ${low.f.toFixed(1)} -> ${lowGE.f.toFixed(1)} N`);
  assert.ok(Math.abs(lowGE.e - low.e) < 1e-9, 'for the same energy');
  // Beside a wall too, and on the Gravity Anchor resting on its floor.
  const wall = run('hover', ['groundEffect'], () => BTN.UP, 5, { map: room, x: 9.2, y: 10 }), wallPlain = run('hover', [], () => BTN.UP, 5, { map: room, x: 9.2, y: 10 });
  assert.ok(wall.first.at(-1) > wallPlain.first.at(-1) * 1.2);
});

test('hover: every mod together on every variant runs, stays sane and is predicted exactly', () => {
  const ids = PARTS.hover.meta.mods.map((m) => m.id);
  for (const body of ['hover', 'hoverHO', 'hoverOver', 'hoverGravity']) {
    const loadout = lo(body, ids, ['sword', 'none']);
    const server = new Sim({ map: room }), client = new Sim({ map: room, authoritative: false });
    const sm = new Mech(server, 1, loadout, 0, 10), cm = new Mech(client, 1, loadout, 0, 10, sm.ids);
    for (let i = 0; i < 240; i++) {
      const keys = [BTN.RIGHT, BTN.LEFT | BTN.UP, 0, BTN.DOWN, BTN.UP][(i / 37 | 0) % 5];
      sm.input = cm.input = { buttons: keys | (i % 60 > 30 ? BTN.OVERCLOCK : 0) | (i % 50 === 0 ? BTN.JUMP : 0), aimX: Math.cos(i / 20), aimY: Math.sin(i / 20) };
      server.step(); client.step();
      server.events.length = client.events.length = 0;
      const v = sm.core.body.getLinearVelocity();
      assert.ok(Math.hypot(v.x, v.y) < 60, `${body}: ${Math.hypot(v.x, v.y).toFixed(1)} m/s`);
    }
    assert.ok(sm.alive, body);
    assert.deepEqual(cm.getVars(), sm.getVars(), body);
    assert.ok(Math.hypot(cm.x - sm.x, cm.y - sm.y) < 1e-6, body);
  }
  // The Gravity Anchor's jump lockout is a quarter second.
  assert.equal(sec(0.25), 15);
});
