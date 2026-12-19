// The sword family's variants (bigSword, greatsword) and the sword's mods (counterweight, doubleBlade,
// serrated, hotEdge, clutch, parry), each measured in the sim against the plain part.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Vec2 } from 'planck';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, OFFERS, normalizeLoadout, loadoutCost, rootOf } from '../shared/parts/index.js';
import { BTN, sec } from '../shared/constants.js';
import { KINDS } from '../shared/kinds.js';
import '../shared/props.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
// A hover with one weapon (and its mods); budget out of the way. `lo` fits the mods after normalizing, so parked
// ones (hot edge, clutch, parry) survive: a Mech built with them still runs them.
const norm = (weapon, mods = [], body = 'hover', w1 = 'none') => normalizeLoadout({ body, material: 'steel', modules: [], weapons: [weapon, w1], mods: { weapon0: mods } }, 99);
const lo = (weapon, mods = [], body = 'hover', w1 = 'none') => ({ ...norm(weapon, [], body, w1), mods: { weapon0: mods } });
const DUMMY = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });
const weaponOf = (mech, i = 0) => mech.parts.filter((p) => p.slot === 'weapon')[i];
const relSpin = (mech, body) => body.getAngularVelocity() - mech.core.body.getAngularVelocity();
const log = (...a) => console.log('   ', ...a);
function centreOfMass(mech) {
  let x = 0, y = 0, m = 0;
  for (const e of mech.ents) { const c = e.body.getWorldCenter(), em = e.body.getMass(); x += c.x * em; y += c.y * em; m += em; }
  return { x: x / m, y: y / m };
}

// Spin a hover's weapon clockwise for `ticks`: the spin (relative to the core) after each tick, and the energy used.
function spinUp(weapon, mods = [], ticks = 120) {
  const sim = new Sim({ map: range });
  const mech = new Mech(sim, 1, lo(weapon, mods), 0, 0);
  mech.regen = 0;
  const part = weaponOf(mech), e0 = mech.energy, curve = [];
  for (let i = 0; i < ticks; i++) { mech.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); curve.push(relSpin(mech, part.ent.body)); }
  return { curve, spent: e0 - mech.energy, part, mech, sim };
}
const ticksTo = (curve, w) => { const i = curve.findIndex((x) => x >= w); return i < 0 ? Infinity : i + 1; };

// Spin up for `spinTicks`, float a dummy `dist` from the attacker's centre of mass, `ahead` radians in front of the
// blade, and keep spinning through it (or `buttons`) for `ticks`. Returns the hit events on the dummy, and both mechs.
function spinInto(dist, { weapon = 'sword', mods = [], spinTicks = 150, ahead = 1, ticks = 40, buttons = BTN.SPIN_CW, spin = BTN.SPIN_CW, target = DUMMY, hold = false } = {}) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo(weapon, mods), 0, 0);
  const sw = weaponOf(a).ent.body;
  for (let i = 0; i < spinTicks; i++) { a.input = { buttons: spin, aimX: 1, aimY: 0 }; sim.step(); }
  const ang = sw.getAngle() + (spin === BTN.SPIN_CCW ? -ahead : ahead), o = centreOfMass(a);
  const d = new Mech(sim, 2, target, o.x + Math.cos(ang) * dist, o.y + Math.sin(ang) * dist);
  d.hp = 1e9;
  for (const e of d.ents) e.body.setGravityScale(0);
  const home = d.core.body.getPosition().clone();
  sim.events.length = 0;
  const hits = [];
  for (let i = 0; i < ticks; i++) {
    a.input = { buttons, aimX: 1, aimY: 0 };
    if (hold) { for (const e of d.ents) e.body.setLinearVelocity(Vec2(0, 0)); d.core.body.setTransform(home, 0); }
    sim.step();
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) hits.push({ d: e.d, k: e.k, by: e.by, tick: i });
    sim.events.length = 0;
  }
  return { hits, a, d, sim };
}
// The hardest first hit over eight approach angles, and how many of them landed one.
function bestHit(weapon, dist, opts = {}) {
  let best = 0, n = 0;
  for (let k = 0; k < 8; k++) {
    const h = spinInto(dist, { weapon, ahead: 0.6 + k * 0.7, ...opts }).hits.filter((x) => x.k === 'kinetic');
    if (h.length) { n++; best = Math.max(best, h[0].d); }
  }
  return { best, n };
}

// ---- registry ----------------------------------------------------------------------------------------------------

test('melee: the variants hang off the sword tree and the sword\'s mods are inherited where they work, each variant adding its own', () => {
  const tree = { greatsword: ['bigSword', 2] };
  for (const [id, [parent, cost]] of Object.entries(tree)) {
    const m = PARTS[id].meta;
    assert.deepEqual([m.parent, m.cost, m.slot, rootOf(id)], [parent, cost, 'weapon', 'sword'], id);
    assert.ok(m.name && m.desc && m.range > 0 && m.tags.includes('melee') && m.power, id);
    assert.ok(CATALOG.weapons.some((w) => w.id === id), id);
  }
  const ids = PARTS.sword.meta.mods.map((m) => m.id);
  const shared = ['counterweight', 'doubleBlade', 'serrated', 'energized', 'hotEdge', 'clutch', 'parry'], own = { bigSword: ['heavyTip'], greatsword: ['heavyTip', 'cleaver'] };
  assert.deepEqual(ids, [...shared, 'longBlade']);
  for (const id of ['bigSword', 'greatsword']) {
    assert.deepEqual(PARTS[id].meta.mods.map((m) => m.id), [...shared, ...own[id]], id);
    assert.deepEqual(PARTS[id].meta.mods.slice(0, shared.length), PARTS.sword.meta.mods.slice(0, shared.length), id);
  }
  for (const m of PARTS.sword.meta.mods) assert.ok([1, 2].includes(m.cost) && m.name && m.desc, m.id);
  // Hot edge, clutch and parry are parked: the hangar offers the rest.
  const offered = (id) => CATALOG.weapons.find((w) => w.id === id).mods.map((m) => m.id);
  for (const id of ['sword', 'bigSword', 'greatsword']) assert.deepEqual(offered(id), OFFERS[id], id);
  for (const id of ['hotEdge', 'clutch', 'parry']) assert.ok(!offered('sword').includes(id), id);
  // Stored under the weapon's mount, and priced; a parked mod is dropped.
  const l = norm('sword', ['parry', 'serrated', 'counterweight', 'nope']);
  assert.deepEqual(l.mods, { weapon0: ['counterweight', 'serrated'] });
  assert.equal(loadoutCost(l) - loadoutCost(norm('sword')), 2);
  // A second blade's mods are its own.
  const two = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['sword', 'sword'], mods: { weapon1: ['serrated'] } }, 99);
  const mech = new Mech(new Sim({ map: range }), 1, two, 0, 0);
  assert.ok(!weaponOf(mech, 0).has('serrated') && weaponOf(mech, 1).has('serrated'));
  // Every blade kind has its double, with the hooks.
  for (const k of ['sword', 'bigSword', 'greatsword']) {
    assert.equal(KINDS[k + '2'].shapes.length, KINDS[k].shapes.length * 2, k);
    assert.ok(KINDS[k].dealt && KINDS[k].hit, k);
  }
});

test('melee: a plain sword is the sword it was (no state, no multipliers), and mods that do not touch the spin leave it alone', () => {
  for (const id of ['sword', 'bigSword']) {
    const p = spinUp(id, [], 1).part;
    assert.deepEqual([p.v, p.torqueK, p.drag, p.ent.kind.name, p.away()], [[], 1, PARTS[id].meta.drag, id, false], id);
  }
  const plain = spinUp('sword').curve, other = spinUp('sword', ['serrated', 'hotEdge', 'clutch', 'parry']).curve;
  assert.deepEqual(other, plain, 'serrated, hot edge, clutch and parry do not change how it spins');
  // Reference points of the plain spin-up on a hover (sword: parts.test.js 'sword: spins up ...').
  assert.ok(plain[9] > 2.5 && plain[9] < 6 && plain[59] > 9, plain.filter((_, i) => i % 10 === 9).map((w) => w.toFixed(1)).join(' '));
});

// ---- variants ----------------------------------------------------------------------------------------------------

const reachOf = (kind) => Math.max(...KINDS[kind].shapes.flatMap((s) => (s.pts ? s.pts.map(([x, y]) => Math.hypot(x, y)) : [Math.hypot(s.x || 0, s.y || 0) + s.r])));

test('greatsword: longer and heavier than the Big Sword, slower to spin up, and hits harder', () => {
  const big = spinUp('bigSword'), great = spinUp('greatsword');
  const mb = big.part.ent.body.getMass(), mg = great.part.ent.body.getMass();
  log(`mass ${mb.toFixed(2)} -> ${mg.toFixed(2)} kg, reach ${reachOf('bigSword').toFixed(2)} -> ${reachOf('greatsword').toFixed(2)} m, 9 rad/s in ${ticksTo(big.curve, 9)} -> ${ticksTo(great.curve, 9)} ticks`);
  assert.ok(mg > mb * 1.4, 'heavier');
  assert.ok(reachOf('greatsword') > reachOf('bigSword') + 0.8, 'longer');
  assert.ok(ticksTo(great.curve, 6) > ticksTo(big.curve, 6) * 1.3, 'slower to get going');
  const hb = bestHit('bigSword', 2.2), hg = bestHit('greatsword', 2.2);
  log(`hardest hit at 2.2 m from the mech's centre: big sword ${hb.best.toFixed(1)}, greatsword ${hg.best.toFixed(1)}`);
  assert.ok(hg.best > hb.best * 1.05, 'hits harder');   // the Big Sword was buffed (dmg 6.5, k 3) towards it: the Greatsword's edge is its reach and 6.2 dmg at the longer lever
});

// ---- mods --------------------------------------------------------------------------------------------------------

test('counterweight: the blade gets up to speed far sooner on the same energy', () => {
  for (const id of ['sword', 'greatsword']) {
    const plain = spinUp(id, [], 120), cw = spinUp(id, ['counterweight'], 120);
    log(`${id}: 6 rad/s in ${ticksTo(plain.curve, 6)} -> ${ticksTo(cw.curve, 6)} ticks; top ${plain.curve[119].toFixed(1)} -> ${cw.curve[119].toFixed(1)}; energy ${plain.spent.toFixed(1)} -> ${cw.spent.toFixed(1)}`);
    assert.ok(ticksTo(cw.curve, 6) <= ticksTo(plain.curve, 6) * 0.75, id);
    assert.ok(Math.abs(cw.spent - plain.spent) < 0.5, `${id} costs the same`);
    assert.ok(cw.curve[119] < plain.curve[119] * 1.2, `${id}: not a much higher top speed`);
  }
});

test('double blade: a balanced second blade opposite the first, twice the hits per turn', () => {
  const plain = spinUp('sword', [], 1).part.ent.body, dbl = spinUp('sword', ['doubleBlade'], 1).part.ent.body;
  assert.equal(dbl.getUserData().kind.name, 'sword2');
  assert.ok(Math.abs(dbl.getMass() - 2 * plain.getMass()) < 1e-9);
  assert.ok(Math.hypot(dbl.getLocalCenter().x, dbl.getLocalCenter().y) < 1e-6 && plain.getLocalCenter().x > 1, 'balanced on the pin');
  // A dummy floated 2.2 m out and put back after every hit: hits per turn of the blade, and how hard. The battery
  // is kept full: the spin torque follows the charge, and a heavier blade would otherwise also run a flatter one.
  const perTurn = (mods) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('sword', mods), 0, 0), blade = weaponOf(a).ent.body;
    for (let i = 0; i < 300; i++) { a.energy = a.maxEnergy; a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
    const place = () => { const o = centreOfMass(a); return new Mech(sim, 2, DUMMY, o.x, o.y - 2.2); };
    let d = place(), turned = 0, hits = [];
    d.hp = 1e9;
    for (let i = 0; i < 360; i++) {
      a.energy = a.maxEnergy;
      a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 };
      for (const e of d.ents) e.body.setGravityScale(0);
      sim.step();
      turned += relSpin(a, blade) / 60;
      for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) hits.push(e.d);
      sim.events.length = 0;
      // Put it back in its place (it was knocked away) whenever no blade is near that place.
      const o = centreOfMass(a), p = d.core.body.getPosition(), hx = o.x, hy = o.y - 2.2;
      let clear = true;
      for (let f = blade.getFixtureList(); f; f = f.getNext()) {
        const bb = f.getAABB(0);
        const dx = Math.max(bb.lowerBound.x - hx, 0, hx - bb.upperBound.x), dy = Math.max(bb.lowerBound.y - hy, 0, hy - bb.upperBound.y);
        if (Math.hypot(dx, dy) < 1.4) clear = false;
      }
      if (clear) for (const e of d.ents) { e.body.setTransform(Vec2(e.body.getPosition().x - p.x + hx, e.body.getPosition().y - p.y + hy), 0); e.body.setLinearVelocity(Vec2(0, 0)); }
    }
    return { perTurn: hits.length / (turned / (2 * Math.PI)), avg: hits.reduce((s, x) => s + x, 0) / (hits.length || 1), w: relSpin(a, blade) };
  };
  const a = perTurn([]), b = perTurn(['doubleBlade']);
  log(`hits per turn ${a.perTurn.toFixed(2)} -> ${b.perTurn.toFixed(2)}, each ${a.avg.toFixed(1)} -> ${b.avg.toFixed(1)}, spinning at ${a.w.toFixed(1)} -> ${b.w.toFixed(1)} rad/s`);
  assert.ok(b.perTurn > a.perTurn * 1.6, 'twice the hits per turn');
  assert.ok(b.avg > a.avg * 0.7 && b.avg < a.avg * 1.4, 'each about as hard');
  // It takes longer to spin up: twice the blade.
  const s0 = spinUp('sword'), s1 = spinUp('sword', ['doubleBlade']);
  assert.ok(ticksTo(s1.curve, 7) > ticksTo(s0.curve, 7) * 1.5, `7 rad/s in ${ticksTo(s0.curve, 7)} -> ${ticksTo(s1.curve, 7)} ticks`);
});

test('serrated edge: a hit leaves the victim bleeding a few more points over about three seconds (server side)', () => {
  const after = (mods) => {
    const r = spinInto(2.2, { mods, ticks: 40 });
    const first = r.hits[0];
    assert.ok(first, 'it hit');
    // Stop spinning and keep away: what comes now is the bleed.
    for (const e of r.d.ents) e.body.setTransform(Vec2(e.body.getPosition().x + 30, e.body.getPosition().y), 0);
    const later = [];
    for (let i = 0; i < sec(4); i++) {
      r.a.input = { buttons: BTN.BRAKE, aimX: 1, aimY: 0 };
      r.sim.step();
      for (const e of r.sim.events) if (e.t === 'hit' && e.pid === 2) later.push({ d: e.d, by: e.by, tick: i });
      r.sim.events.length = 0;
    }
    return { r, later, total: later.reduce((s, h) => s + h.d, 0) };
  };
  const plain = after([]), cut = after(['serrated']);
  log(`after the last hit: plain ${plain.total.toFixed(1)}, serrated ${cut.total.toFixed(1)} over ${(cut.later.at(-1)?.tick / 60).toFixed(1)} s`);
  assert.equal(plain.total, 0);
  assert.ok(cut.total >= 5 && cut.total <= 12.01, `bleed ${cut.total}`);
  assert.ok(cut.later.every((h) => h.by === 1), 'credited to the attacker');
  assert.ok(cut.later.at(-1).tick <= sec(3.6) && cut.later.at(-1).tick >= sec(2), 'about three seconds');
  // Nothing of it is predicted state.
  assert.deepEqual(weaponOf(cut.r.a).v, []);
  // In the browser's prediction it never bleeds anyone.
  const client = new Sim({ map: range, authoritative: false });
  const m = new Mech(client, 1, lo('sword', ['serrated']), 0, 0);
  weaponOf(m).dealt(new Mech(client, 2, DUMMY, 5, 0).core, 20, 0, 0);
  for (let i = 0; i < sec(4); i++) client.step();
  assert.equal(client.events.filter((e) => e.t === 'hit').length, 0);
});

test('hot edge: overclocked, every hit also burns for energy damage', () => {
  const run = (mods, over) => spinInto(2.2, { mods, buttons: BTN.SPIN_CW | (over ? BTN.OVERCLOCK : 0), ticks: 40 }).hits;
  const hot = run(['hotEdge'], true), cold = run(['hotEdge'], false), plain = run([], true);
  const sum = (h, k) => h.filter((x) => x.k === k).reduce((s, x) => s + x.d, 0);
  log(`overclocked: kinetic ${sum(hot, 'kinetic').toFixed(1)} + energy ${sum(hot, 'energy').toFixed(1)}`);
  assert.ok(sum(hot, 'energy') > sum(hot, 'kinetic') * 0.3 && sum(hot, 'energy') <= sum(hot, 'kinetic') * 0.41);
  assert.equal(sum(cold, 'energy'), 0, 'not without overclock');
  assert.equal(sum(plain, 'energy'), 0, 'not without the mod');
});

test('energized edge: a hit spends energy and goes off as a blast; with the battery empty it is a plain blade', () => {
  const run = (mods, energy) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('sword', mods), 0, 0);
    const sw = weaponOf(a).ent.body;
    for (let i = 0; i < 150; i++) { a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; sim.step(); }
    const ang = sw.getAngle() + 1, o = centreOfMass(a);
    const d = new Mech(sim, 2, DUMMY, o.x + Math.cos(ang) * 2.2, o.y + Math.sin(ang) * 2.2);
    d.hp = 1e9;
    for (const e of d.ents) e.body.setGravityScale(0);
    a.regen = 0;
    if (energy != null) a.energy = energy;
    const hp0 = a.hp, e0 = a.energy;
    sim.events.length = 0;
    let blast = 0, booms = 0, spun = 0;
    for (let i = 0; i < 40; i++) {
      a.input = { buttons: energy === 0 ? 0 : BTN.SPIN_CW, aimX: 1, aimY: 0 };
      const before = a.energy; sim.step(); if (a.energy < before - 5) spun++;
      for (const e of sim.events) { if (e.t === 'hit' && e.pid === 2 && e.k === 'blast') blast += e.d; if (e.t === 'boom') booms++; }
      sim.events.length = 0;
    }
    return { blast, booms, self: hp0 - a.hp, spent: e0 - a.energy };
  };
  const on = run(['energized']), plain = run([]), dry = run(['energized'], 0);
  log(`energized: ${on.booms} blasts, ${on.blast.toFixed(1)} blast damage, ${on.spent.toFixed(0)} energy; plain ${plain.spent.toFixed(0)}`);
  assert.ok(on.booms >= 1 && on.blast > 3, 'a hit goes off');
  assert.ok(on.spent > plain.spent + 6 * on.booms, 'each blast is paid for (the blast also changes what the spin then costs)');
  assert.equal(on.self, 0, 'the wielder is spared');
  assert.equal(plain.booms, 0);
  assert.equal(dry.booms, 0, 'no energy, no blast');
});

// Clutch: spin up, hold overclock and tap brake. `aim` buttons after the release.
function clutchRun({ mods = ['clutch'], spinTicks = 120, after = 150, target = null } = {}) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('sword', mods), 0, 0);
  const part = weaponOf(a), blade = part.ent.body;
  for (let i = 0; i < spinTicks; i++) { a.input = { buttons: BTN.SPIN_CW | BTN.OVERCLOCK, aimX: 1, aimY: 0 }; sim.step(); }
  let d = null;
  if (target) {
    // Where the blade's centre will be in 0.3 s if it flies straight off its tangent now.
    const c = blade.getWorldCenter(), v = blade.getLinearVelocity();
    d = new Mech(sim, 2, DUMMY, c.x + v.x * target, c.y + v.y * target);
    d.hp = 1e9;
  }
  const track = [], hits = [];
  sim.events.length = 0;
  for (let i = 0; i < after; i++) {
    a.input = { buttons: i < 3 ? BTN.BRAKE | BTN.OVERCLOCK : 0, aimX: 1, aimY: 0 };
    sim.step();
    const p = blade.getPosition(), c = a.core.body.getPosition();
    track.push({ off: Math.hypot(p.x - c.x, p.y - c.y), away: part.away() });
    for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) hits.push(e.d);
    sim.events.length = 0;
  }
  return { sim, a, part, track, hits };
}

test('clutch: overclock + brake at speed lets the blade fly off, and it is back on the pin two seconds later', () => {
  const r = clutchRun();
  const maxOff = Math.max(...r.track.map((t) => t.off));
  const back = r.track.findIndex((t, i) => i > 0 && !t.away);
  log(`blade flew ${maxOff.toFixed(1)} m from the core; back on the pin after ${(back / 60).toFixed(2)} s`);
  assert.ok(r.track[0].away && maxOff > 10, 'it flew');
  assert.ok(back >= sec(1.9) && back <= sec(2.1), `back after ${back} ticks`);
  assert.ok(r.track.at(-1).off < 0.1, 'on the pin');
  // It spins up again as usual.
  for (let i = 0; i < 90; i++) { r.a.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 }; r.sim.step(); }
  assert.ok(relSpin(r.a, r.part.ent.body) > 9);
  // It hurts what it flies into.
  const hit = clutchRun({ target: 0.3 });
  log(`thrown blade hits for ${hit.hits.map((x) => x.toFixed(1))}`);
  assert.ok(hit.hits.length >= 1 && Math.max(...hit.hits) > 10);
  // Too slow, or without overclock, or without the mod, brake only brakes.
  const slow = clutchRun({ spinTicks: 4 }), plain = clutchRun({ mods: [] });
  assert.ok(!slow.track.some((t) => t.away) && Math.max(...slow.track.map((t) => t.off)) < 0.1);
  assert.ok(Math.max(...plain.track.map((t) => t.off)) < 0.1);
});

test('clutch: the browser predicts it, and rewinding through a release replays the same', () => {
  const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
  const s = new Mech(server, 1, lo('sword', ['clutch']), 0, 0);
  const c = new Mech(client, 1, lo('sword', ['clutch']), 0, 0, s.ids);
  const input = (i) => ({ buttons: i < 100 ? BTN.SPIN_CW | BTN.OVERCLOCK : i < 103 ? BTN.BRAKE | BTN.OVERCLOCK : 0, aimX: 1, aimY: 0 });
  const save = (m) => ({ vars: m.getVars(), bodies: m.ents.map((e) => [e.body.getPosition().clone(), e.body.getAngle(), e.body.getLinearVelocity().clone(), e.body.getAngularVelocity()]) });
  const load = (m, st) => { m.setVars(st.vars); m.ents.forEach((e, i) => { const [p, a, v, w] = st.bodies[i]; e.body.setTransform(p, a); e.body.setLinearVelocity(v); e.body.setAngularVelocity(w); }); };
  let snap = null;
  const posAt = [];
  for (let i = 0; i < 260; i++) {
    if (i === 95) snap = save(c);
    s.input = input(i); c.input = input(i);
    server.step(); client.step();
    if (i === 130 || i === 259) posAt.push(weaponOf(c).ent.body.getPosition().clone());
  }
  const sp = weaponOf(s).ent.body.getPosition(), cp = weaponOf(c).ent.body.getPosition();
  assert.ok(Math.hypot(sp.x - cp.x, sp.y - cp.y) < 1e-6, 'client and server agree');
  // Rewind the client to before the release (its blade is on the pin again by now) and replay.
  load(c, snap);
  for (let i = 95; i < 260; i++) {
    c.input = input(i); client.step();
    const p = weaponOf(c).ent.body.getPosition();
    if (i === 130) assert.ok(Math.hypot(p.x - posAt[0].x, p.y - posAt[0].y) < 1e-6, 'mid-flight replays the same');
  }
  const end = weaponOf(c).ent.body.getPosition();
  assert.ok(Math.hypot(end.x - posAt[1].x, end.y - posAt[1].y) < 1e-6, 'and so does the return');
  // Rewind into the flight (joint present now, v says away) and replay.
  const mid = (() => { load(c, snap); let st = null; for (let i = 95; i < 260; i++) { if (i === 120) st = save(c); c.input = input(i); client.step(); } return st; })();
  load(c, mid);
  for (let i = 120; i < 131; i++) { c.input = input(i); client.step(); }
  const p = weaponOf(c).ent.body.getPosition();
  assert.ok(Math.hypot(p.x - posAt[0].x, p.y - posAt[0].y) < 1e-6, 'rewinding into the flight drops the joint again');
});

// Parry: a shooter above fires straight down at the braked blade of a sword mech.
function parryRun({ mods = ['parry'], tap = 0, hold = true } = {}) {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('sword', mods), 0, 0);
  const g = new Mech(sim, 2, normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['gun', 'none'] }), 2.2, -9);
  a.hp = g.hp = 1e9;
  a.invuln = g.invuln = 0;
  const blade = weaponOf(a).ent.body;
  const hitsOn = { 1: [], 2: [] }, clangs = [];
  let fired = -1;
  for (let i = 0; i < 70; i++) {
    a.input = { buttons: (hold && i >= tap ? BTN.BRAKE : 0) | (i === tap ? BTN.BRAKE : 0), aimX: 1, aimY: 0 };
    blade.setTransform(a.core.body.getPosition(), 0);   // keep the blade lying flat under the gun
    const aim = { x: 2.2 - g.x, y: a.y - g.y };
    g.input = { buttons: i >= 30 && fired < 0 ? BTN.FIRE1 : 0, aimX: aim.x, aimY: aim.y };   // (the gun takes ~half a second to swing round)
    const n0 = sim.spawned.length;
    sim.step();
    if (fired < 0 && sim.spawned.slice(n0).some((e) => e.kind.cat === 'proj')) fired = i;
    for (const e of sim.events) { if (e.t === 'hit' && hitsOn[e.pid]) hitsOn[e.pid].push(e); if (e.t === 'clang' && e.pid === 1) clangs.push(e); }
    sim.events.length = 0;
  }
  return { hitsOn, clangs, fired };
}

test('parry: tapping brake throws a round that hits the blade back at the shooter; blades that hit it are spun back', () => {
  const p = parryRun({ tap: 33 }), none = parryRun({ mods: [], tap: 33 });
  log(`with parry: shooter took ${p.hitsOn[2].map((e) => e.d.toFixed(1))} (credited to ${p.hitsOn[2].map((e) => e.by)}); without: ${none.hitsOn[2].length} hits`);
  assert.ok(p.fired >= 30 && p.fired < 33, `fired at ${p.fired}`);
  assert.ok(p.hitsOn[2].length >= 1 && p.hitsOn[2].every((e) => e.by === 1), 'the round came back and hit the shooter, as the parrier\'s');
  assert.ok(p.clangs.length >= 1);
  assert.equal(none.hitsOn[2].length, 0, 'without the mod the blade only stops it');
  // The window is short: braked long before the round arrives, nothing is parried.
  const late = parryRun({ tap: 8 });
  assert.equal(late.hitsOn[2].length, 0, 'a window opened a second earlier has closed');

  // Blade against blade: B spins its sword into A's braked blade.
  const clash = (mods) => {
    const sim = new Sim({ map: range });
    const a = new Mech(sim, 1, lo('sword', mods), 0, 0);
    const b = new Mech(sim, 2, lo('sword'), 4.2, 0);
    for (const m of [a, b]) for (const e of m.ents) e.body.setGravityScale(0);
    const bb = weaponOf(b).ent.body;
    bb.setTransform(b.core.body.getPosition(), 0);   // pointing away: it meets A's blade half a turn on
    let pre = 0, post = null;
    for (let i = 0; i < 120 && post === null; i++) {
      a.input = { buttons: i >= 20 ? BTN.BRAKE : 0, aimX: 1, aimY: 0 };
      weaponOf(a).ent.body.setTransform(a.core.body.getPosition(), 0);
      b.input = { buttons: BTN.SPIN_CW, aimX: 1, aimY: 0 };
      const w0 = relSpin(b, bb);
      sim.step();
      const w1 = relSpin(b, bb);
      if (w0 > 4 && w1 < w0 - 3) { pre = w0; post = w1; }
    }
    return { pre, post };
  };
  const c1 = clash(['parry']), c0 = clash([]);
  log(`attacking blade's spin at the clash: parried ${c1.pre.toFixed(1)} -> ${c1.post?.toFixed(1)}, unparried ${c0.pre.toFixed(1)} -> ${c0.post?.toFixed(1)}`);
  assert.ok(c1.post < -c1.pre * 0.5, 'thrown back the way it came');
  assert.ok(c0.post === null || c0.post > -c0.pre * 0.3, 'an ordinary block only stops it');
});

// ---- soak --------------------------------------------------------------------------------------------------------

function seeded(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; }
const MASH = [BTN.LEFT, BTN.RIGHT, BTN.UP, BTN.JUMP, BTN.SPIN_CW, BTN.SPIN_CCW, BTN.BRAKE, BTN.OVERCLOCK, BTN.FIRE1];
const ALL_MODS = PARTS.sword.meta.mods.map((m) => m.id);
const SOAK = [
  ['greatsword', []], ['katana', []], ['nodachi', ['counterweight']], ['twinKatana', ['serrated', 'parry']], ['katana', ['doubleBlade', 'clutch']],
  ['sword', ALL_MODS], ['sword', ['doubleBlade', 'clutch', 'parry']], ['bigSword', ['clutch', 'counterweight']],
  ['greatsword', ['doubleBlade', 'clutch']], ['bigSword', ['clutch', 'parry', 'serrated']],
];

test('melee soak: every variant and mod mix survives button mashing on every body, and the browser predicts it exactly', () => {
  for (const body of ['hover', 'walker', 'rover']) {
    for (const [weapon, mods] of SOAK) {
      const label = `${body}/${weapon}+${mods.join('+') || 'plain'}`;
      const y = body === 'hover' ? 0 : 18.8;
      const server = new Sim({ map: range }), client = new Sim({ map: range, authoritative: false });
      const s = new Mech(server, 1, lo(weapon, mods, body), 0, y);
      const c = new Mech(client, 1, lo(weapon, mods, body), 0, y, s.ids);
      const rand = seeded(weapon.length * 31 + mods.length * 7 + body.length);
      let b = 0;
      for (let i = 0; i < 600; i++) {
        if (i % 12 === 0) { b = 0; for (const bit of MASH) if (rand() < 0.3) b |= bit; }
        const input = { buttons: b, aimX: 1, aimY: 0 };
        s.input = input;
        server.step();
        if (i < 120) { c.input = input; client.step(); }
        if (i === 119) {
          // The browser has only the mech itself: compare while it is alone, then bring in someone to hit.
          s.ents.forEach((e, k) => { const p = e.body.getPosition(), q = c.ents[k].body.getPosition(); assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-6, `${label}: predicted ${k}`); });
          new Mech(server, 2, DUMMY, s.x + 3, s.y - 1).hp = 1e9;
        }
        server.events.length = 0;
        for (const e of s.ents) {
          const p = e.body.getPosition(), v = e.body.getLinearVelocity(), w = e.body.getAngularVelocity();
          assert.ok(Number.isFinite(p.x + p.y + v.x + v.y + w), `${label}: tick ${i} not finite`);
          assert.ok(Math.hypot(v.x, v.y) < 100 && Math.abs(w) < 250, `${label}: tick ${i} blew up (${Math.hypot(v.x, v.y).toFixed(0)} m/s, ${w.toFixed(0)} rad/s)`);
        }
        if (!s.alive) break;
      }
    }
  }
});

test('cleave: a blade\'s blow on an enemy weapon lands on their core (a held-out gun is not armour), but a clash of blades does not', () => {
  const sim = new Sim({ map: range });
  const a = new Mech(sim, 1, lo('sword'), 0, 0), b = new Mech(sim, 2, norm('gun'), 0, -6), c = new Mech(sim, 3, lo('sword'), 6, 0);
  const blade = weaponOf(a).ent, shape = blade.kind.shapes[0];
  const gun = weaponOf(b).ent, theirBlade = weaponOf(c).ent;
  for (const name of ['sword', 'sword2', 'bigSword', 'greatsword', 'katana', 'nodachi', 'katana2']) assert.ok(KINDS[name].cleave > 0 && KINDS[name].cleave <= 1, name);
  const viaCore = sim._contactDamage(blade, shape, b.core, 8, 0), viaGun = sim._contactDamage(blade, shape, gun, 8, 0);
  log(`a blow of impulse 8: ${viaCore.toFixed(1)} on the core, ${viaGun.toFixed(1)} on the gun`);
  assert.ok(viaCore > 10 && Math.abs(viaGun - viaCore * KINDS.sword.cleave) < 1e-9);
  assert.equal(sim._contactDamage(blade, shape, theirBlade, 8, 0), 0, 'blade on blade is a clash');
  assert.equal(sim._contactDamage(blade, shape, weaponOf(a).ent, 8, 0), 0, 'nor on its own mech');
  // The damage is dealt to the core: _hurt turns a hit on the gun into one on the core.
  const hp = b.hp;
  sim._hurt(gun, viaGun, blade, 0, 0);
  assert.ok(b.hp < hp - 5, 'the core took it');
});

test('a blade costs a deflector field more to soak than anything else does', async () => {
  const { MELEE_DRAIN } = await import('../shared/parts/modules/shieldgen.js');
  const soak = (melee) => {
    const sim = new Sim({ map: range });
    const m = new Mech(sim, 1, normalizeLoadout({ body: 'hover', material: 'steel', modules: ['shield'], weapons: ['none', 'none'] }, 99), 0, 0);
    const field = m.parts.find((p) => p.absorb);
    for (let i = 0; i < 30 && !field.up(); i++) { m.input = { buttons: 0, aimX: 1, aimY: 0 }; sim.step(); }
    assert.ok(field.up(), 'the field is up');
    const e0 = m.energy, p = m.core.body.getPosition();
    sim.melee = melee;
    const through = field.absorb(10, 'kinetic', p.x + 1, p.y);
    sim.melee = false;
    return { spent: e0 - m.energy, through };
  };
  const blade = soak(true), other = soak(false);
  log(`10 points soaked: ${other.spent.toFixed(1)} energy, ${blade.spent.toFixed(1)} from a blade`);
  assert.equal(other.through, 0);
  assert.ok(other.spent > 0 && Math.abs(blade.spent / other.spent - MELEE_DRAIN) < 1e-6);
});
