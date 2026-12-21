// The energy tree's variants (scatter, bouncing and sine-wave plasma; prism, torch, leech and tractor beams; lance and nova)
// and its mods (Focus Lens, Efficient Emitters), each measured in the sim against the plain gun.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, CATALOG, OFFERS, normalizeLoadout, modsIn, loadoutCost } from '../shared/parts/index.js';
import { BTN, FLAG, sec } from '../shared/constants.js';
import { CELL_HI } from '../shared/parts/weapons/energy.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const DUMMY = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });

// A hover with one energy gun (and its mods) at the origin of the flat range. The mods are fitted after
// normalizing, so a parked one (no longer offered, still in the gun's code) stays on.
function armed(weapon, { mods = [], map = range, auth = true } = {}) {
  const sim = new Sim({ map, authoritative: auth });
  const loadout = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [weapon, 'none'] });
  assert.equal(loadout.weapons[0], weapon, `${weapon} fits the budget`);
  loadout.mods = { ...loadout.mods, weapon0: mods };
  const mech = new Mech(sim, 1, loadout, 0, 0);
  sim.spawned.length = 0;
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
const hitsOn = (events, pid = 2) => events.filter((e) => e.t === 'hit' && e.pid === pid);
const total = (hits) => hits.reduce((s, e) => s + e.d, 0);
const rounds = (sim) => [...sim.ents.values()].filter((e) => e.kind.cat === 'proj' && !e.gone);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
// drive(), with the battery filled first and refilled every tick so powered guns run at their rating (power follows charge):
// what it spent, and the events.
function driveFull(sim, mech, buttons, ticks, aim) {
  const events = [];
  let spent = 0;
  mech.energy = mech.maxEnergy;
  for (let i = 0; i < ticks; i++) {
    events.push(...drive(sim, mech, typeof buttons === 'function' ? buttons(i) : buttons, 1, aim));
    spent += mech.maxEnergy - mech.energy;
    mech.energy = mech.maxEnergy;
  }
  return { events, spent };
}

// Ticks of held trigger that fire one bolt from the Plasma Pistol: its 0.15 s charge (9 ticks), then the bolt.
const PLASMA_CHARGE = 10;
const VARIANTS = ['plasmaScatter', 'plasmaBounce', 'plasmaSine', 'beamPrism', 'beamTorch', 'beamLeech', 'beamTractor', 'pulseLance', 'pulseNova'];

test('energy tree: the variants hang off their parents, each a node of 2, and every one takes its mods', () => {
  const parent = { plasmaScatter: 'plasma', plasmaBounce: 'plasma', plasmaSine: 'plasma', beamPrism: 'beam', beamTorch: 'beam', beamLeech: 'beam', beamTractor: 'beam', pulseLance: 'pulse', pulseNova: 'pulse' };
  for (const id of VARIANTS) {
    assert.equal(PARTS[id].meta.parent, parent[id]);
    assert.equal(PARTS[id].meta.cost, 2);
    assert.equal(PARTS[id].meta.class, 'energy');
  }
  // The hangar offers every gun the emitters and mods of its own (measured in mods-energy-own.test.js); only the plain
  // pistol still offers the lens (Heat Sinks is parked: there is no heat).
  const ids = (id) => CATALOG.weapons.find((w) => w.id === id).mods.map((m) => m.id);
  for (const id of [...VARIANTS, 'plasma', 'beam', 'pulse', 'pulseAuto', 'pulseAtomizer']) {
    assert.deepEqual(ids(id), OFFERS[id], id);
    assert.ok(ids(id).includes('efficient') && ids(id).length > 1, id);
    assert.equal(ids(id).includes('focusLens'), id === 'plasma', id);
  }
  // Priced: a plasma pistol with both costs 1 + 1 + 2; Heat Sinks (gone with heat) is stripped and costs nothing.
  const l = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['plasma', 'none'], mods: { weapon0: ['heatSinks', 'focusLens', 'efficient'] } });
  assert.deepEqual(l.mods.weapon0, ['focusLens', 'efficient']);
  assert.deepEqual(modsIn(l, 'weapon0').map((m) => m.id), ['focusLens', 'efficient']);
  assert.equal(loadoutCost(l), loadoutCost({ ...l, mods: {} }) + 3);
});

test('energy tree: every variant with every mod builds, fires and predicts without throwing', () => {
  for (const id of [...VARIANTS, 'plasma', 'beam', 'pulse', 'pulseAuto', 'pulseAtomizer']) {
    const mods = PARTS[id].meta.mods.map((m) => m.id);
    for (const auth of [true, false]) {
      const { sim, mech } = armed(id, { mods, auth });
      dummyAt(sim, 3);
      sim.spawn('crate', { x: -3, y: 0 });
      drive(sim, mech, (i) => (i % 50 < 40 ? BTN.FIRE1 : 0) | (i > 100 ? BTN.OVERCLOCK | BTN.BRAKE : 0), 200);
      assert.ok(Number.isFinite(mech.energy) && mech.alive, `${id} (${auth ? 'server' : 'browser'})`);
    }
  }
});

// ---- plasma ------------------------------------------------------------------------------------------------

test('scatter plasma: three weaker bolts in a fan for 5 energy; all land up close, not far off', () => {
  const P = PARTS.plasmaScatter.meta;
  const { sim, mech } = armed('plasmaScatter');
  mech.regen = 0;
  drive(sim, mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 1);
  const bolts = rounds(sim);
  assert.equal(bolts.length, 3);
  assert.ok(bolts.every((b) => b.kind.name === 'plasmaShard'));
  near(mech.maxEnergy - mech.energy, 5, 1e-9, 'one pull costs');
  const angles = bolts.map((b) => Math.atan2(b.body.getLinearVelocity().y, b.body.getLinearVelocity().x));
  near(Math.max(...angles) - Math.min(...angles), P.fan, 0.03, 'the fan');
  // Up close all three bolts land: 18 a pull. At 30 m the fan has spread past the hull.
  const pull = (x) => { const r = armed('plasmaScatter'); dummyAt(r.sim, x); return hitsOn(drive(r.sim, r.mech, (i) => (i < 1 ? BTN.FIRE1 : 0), 60)); };
  const close = pull(4), far = pull(30);
  assert.equal(close.length, 3, `${close.length} bolts at 4 m`);
  near(total(close), 18 * CELL_HI, 1e-9, 'three bolts at 4 m (from a full battery)');
  assert.ok(far.length === 1 && Math.abs(far[0].d - 6 * CELL_HI) < 1e-9, `${far.length} bolts at 30 m`);
  // Fires every 0.2 s while held.
  const { sim: s2, mech: m2 } = armed('plasmaScatter');
  assert.equal(drive(s2, m2, BTN.FIRE1, 60).filter((e) => e.t === 'shot').length, Math.ceil(60 / sec(0.2)));
});

test('bouncing plasma: bolts glance off the map twice, reach round a corner, and die on the third touch', () => {
  // Fired at the floor 10 m out: the plain bolt dies there; the bouncing one comes back up into a hull 20 m out.
  const aim = [10, 20];
  const shot = (id) => {
    const { sim, mech } = armed(id);
    dummyAt(sim, 20, 0);
    return hitsOn(drive(sim, mech, (i) => (i === 30 ? BTN.FIRE1 : 0), 120, aim));   // aim first, then one bolt
  };
  assert.equal(shot('plasma').length, 0);
  const bounced = shot('plasmaBounce');
  assert.ok(bounced.length === 1 && Math.abs(bounced[0].d - 10 * CELL_HI) < 1e-9, `bounced hits ${bounced.map((h) => h.d)}`);
  // Between a floor and a ceiling it touches the map three times: two bounces, then it is gone.
  const tube = { ...range, solids: [...range.solids, R(-80, -10, 80, -6)] };
  const { sim, mech } = armed('plasmaBounce', { map: tube });
  mech.regen = 0;
  const events = drive(sim, mech, (i) => (i === 30 ? BTN.FIRE1 : 0), 150, [1, 1]);
  near(mech.maxEnergy - mech.energy, PARTS.plasmaBounce.meta.energy, 1e-9, 'a bolt costs');
  assert.equal(events.filter((e) => e.t === 'spark').length, 3, 'two bounces and the end');
  assert.equal(rounds(sim).length, 0);
});

test('sine wave: the orb weaves, passes through a wall and both hulls behind it, each hit once, then dies', () => {
  // A wall 4-6 m out, floor to well above the shot. The orb leaves the muzzle about 1.2 m out and crosses its own
  // line every 4.5 m (half its 9 m swing), so hulls at 1.2 + 9 and 1.2 + 13.5 m stand where it comes back across.
  const walled = { ...range, solids: [...range.solids, R(4, -20, 6, 20)] };
  const { sim, mech, gun } = armed('plasmaSine', { map: walled });
  mech.regen = 0;
  const near1 = dummyAt(sim, 10.2, 0, 2), far1 = dummyAt(sim, 14.7, 0, 3);
  near1.input = far1.input = { buttons: 0, aimX: 1, aimY: 0 };
  const events = [], side = [];
  for (let i = 0; i < 150; i++) {
    events.push(...drive(sim, mech, i === 0 ? BTN.FIRE1 : 0, 1));
    for (const orb of rounds(sim)) side.push(orb.body.getPosition().y - orb.data.y0);
    if (i === 0) assert.ok(gun.cooldown() > 0.9, 'the HUD shows the wait');
  }
  near(mech.maxEnergy - mech.energy, PARTS.plasmaSine.meta.energy, 1e-9, 'one orb costs');
  // It hit both hulls through the wall, each exactly once, though it spent several ticks inside each.
  for (const pid of [2, 3]) {
    const hits = hitsOn(events, pid);
    assert.equal(hits.length, 1, `hull ${pid} hit ${hits.length} times`);
    near(hits[0].d, 40 * CELL_HI, 1e-9, `hull ${pid} damage (from a full battery)`);
  }
  // Its offset from the line it was fired on swings both ways, by about its amplitude.
  assert.ok(Math.max(...side) > 1.5 && Math.min(...side) < -1.5, `swing ${Math.min(...side)}..${Math.max(...side)}`);
  assert.equal(rounds(sim).length, 0, 'gone after its two seconds');
  // A tap let go before the gun is ready does nothing, and says so.
  const r = armed('plasmaSine');
  const tap = drive(r.sim, r.mech, (i) => (i === 0 || i === 10 ? BTN.FIRE1 : 0), 20);
  assert.equal(tap.filter((e) => e.t === 'shot').length, 1);
  assert.equal(tap.filter((e) => e.t === 'fizzle').length, 1);
});

// ---- beams -------------------------------------------------------------------------------------------------

// Two seconds of a beam on a hull at x, the battery kept full: [damage, energy spent, events].
function burn(id, x, { mods = [], ticks = 120, aim } = {}) {
  const { sim, mech, gun } = armed(id, { mods });
  mech.regen = 0;
  const d = dummyAt(sim, x);
  const { events, spent } = driveFull(sim, mech, BTN.FIRE1, ticks, aim);
  return { dmg: total(hitsOn(events)), spent, events, mech, d, gun, sim };
}

test('prism beam: three rays; up close 1.2 times a beam on one target, far off only the centre ray lands', () => {
  const beam = burn('beam', 4), close = burn('beamPrism', 4), far = burn('beamPrism', 40);
  near(close.spent, beam.spent * 2, 1e-6, 'rated 40 for half the output per energy: twice the draw, the same output');
  near(close.dmg / beam.dmg, 1.2, 0.08, 'all three rays on a hull at 4 m');
  near(far.dmg / beam.dmg, 0.4, 0.06, 'only the centre ray at 40 m');
  assert.equal(close.mech.flags(), FLAG.BEAM);
  // The side rays find what the centre misses: a hull 1.4 m off the line at 40 m.
  const side = burn('beamPrism', 40, { aim: [40, -1.4] });
  assert.ok(side.dmg > 10, `a side ray burns ${side.dmg.toFixed(1)}`);
  // (Only the moment the barrel first swings across it on the way to the aim.)
  const plain = burn('beam', 40, { aim: [40, -1.4] }).dmg;
  assert.ok(plain < side.dmg * 0.25, `where the plain beam misses: ${plain.toFixed(1)}`);
});

test('cutting torch: a few metres of ray, twice the damage per energy, nothing beyond', () => {
  const beam = burn('beam', 3), torch = burn('beamTorch', 3), out = burn('beamTorch', 6);
  const per = (r) => r.dmg / r.spent;
  near(torch.spent, 64, 1e-6, 'it draws 32 a second');
  near(per(torch) / per(beam), PARTS.beamTorch.meta.power.k / PARTS.beam.meta.power.k, 0.3, `damage per energy: ${per(torch).toFixed(2)} vs ${per(beam).toFixed(2)}`);
  near(torch.dmg, PARTS.beamTorch.meta.power.k * 32 * 2, 40, 'damage in two seconds');
  assert.equal(out.dmg, 0, 'a hull 6 m off is out of reach');
  assert.ok(torch.gun.beam.range <= 5);
});

test('leech beam: a beam\'s damage, and it drinks the target\'s battery, half of it into yours', () => {
  const beam = burn('beam', 8);
  const { sim, mech } = armed('beamLeech');
  mech.regen = 0;
  const d = dummyAt(sim, 8);
  d.regen = 0;
  // A deep pool, so it runs at its rating and there is room for what it drinks (a refill to the brim would cap it).
  mech.maxEnergy = mech.energy = 1e5;
  const events = drive(sim, mech, BTN.FIRE1, 120);
  const drained = d.maxEnergy - d.energy, spent = mech.maxEnergy - mech.energy, dmg = total(hitsOn(events));
  near(dmg, beam.dmg, 3, 'the same damage as a beam');
  near(drained, dmg * 0.45, 3, 'drains 0.45 energy per damage');
  near(spent, 40 - drained * 0.5, 3, 'it drew what a beam draws and got half the drained energy back');
  // An empty battery gives nothing back; the damage stays.
  d.energy = 0; d.regen = 0;
  const dry = driveFull(sim, mech, BTN.FIRE1, 60);
  near(dry.spent, 20, 1e-6, 'pays full price on an empty target');
  assert.ok(total(hitsOn(dry.events)) > 50);
  // Its reach is 30 m.
  assert.equal(burn('beamLeech', 34).dmg, 0);
});

test('tractor beam: no damage; pulls what it touches in, pushes it with the steady key', () => {
  const run = (buttons, target = 'crate', x = 10) => {
    const { sim, mech } = armed('beamTractor');
    let ent, pos;
    if (target === 'crate') { ent = sim.spawn('crate', { x, y: 0 }); ent.body.setGravityScale(0); pos = () => ent.body.getPosition().x; }
    else { ent = dummyAt(sim, x); pos = () => ent.x; }
    const events = drive(sim, mech, buttons, 60);
    return { moved: pos() - x, events, mech };
  };
  const idle = run(0), pull = run(BTN.FIRE1), push = run(BTN.FIRE1 | BTN.BRAKE);
  assert.ok(Math.abs(idle.moved) < 0.05);
  assert.ok(pull.moved < -1.5, `pulled ${pull.moved.toFixed(2)} m`);
  assert.ok(push.moved > 1.5, `pushed ${push.moved.toFixed(2)} m`);
  assert.equal(pull.events.filter((e) => e.t === 'hit').length, 0, 'no damage');
  assert.equal(pull.mech.flags(), FLAG.BEAM);
  // A mech comes too, whole.
  const mech = run(BTN.FIRE1, 'dummy', 12);
  assert.ok(mech.moved < -1, `a hover pulled ${mech.moved.toFixed(2)} m`);
  // Out of its 20 m reach nothing moves.
  assert.ok(Math.abs(run(BTN.FIRE1, 'crate', 26).moved) < 0.05);
});

// ---- pulse -------------------------------------------------------------------------------------------------

const charge = (id, ticks, { mods = [], map = range, setup = () => {} } = {}) => {
  const { sim, mech, gun } = armed(id, { mods, map });
  mech.maxEnergy = mech.energy = 1000; mech.regen = 0;
  const extra = setup(sim);
  drive(sim, mech, BTN.FIRE1, ticks);
  const events = drive(sim, mech, 0, 20);
  return { events, sim, mech, gun, extra };
};

test('lance: strikes through walls and every hull in its line, a third weaker after each thing it passes, no blast', () => {
  const walled = { ...range, solids: [...range.solids, R(4, -3, 5, 3)] };
  // A pulse stops on the wall; the lance does not.
  const pulse = charge('pulse', 66, { map: walled, setup: (sim) => dummyAt(sim, 9) });
  assert.equal(hitsOn(pulse.events).filter((h) => h.k === 'energy').length, 0);
  const lance = charge('pulseLance', 90, { map: walled, setup: (sim) => [dummyAt(sim, 9), dummyAt(sim, 15, 0, 3)] });
  const c = lance.events.find((e) => e.t === 'pulseBeam').c;
  const first = hitsOn(lance.events, 2), second = hitsOn(lance.events, 3);
  assert.ok(first.length === 1 && second.length === 1, 'one strike each');
  near(first[0].d, (10 + 30 * c) * 2.1 * 0.65, 0.3, 'through one wall');   // c is rounded in the event
  near(second[0].d, first[0].d * 0.65, 1e-6, 'and then through the first hull');
  assert.ok(!lance.events.some((e) => e.t === 'boom'), 'no blast');
  const beam = lance.events.find((e) => e.t === 'pulseBeam');
  near(beam.x2, PARTS.pulseLance.meta.reach, 0.01, 'drawn to the end of its reach');
  assert.equal(lance.mech.hp, lance.mech.maxHp);
});

test('nova: the charge bursts all round the mech, bigger with the charge, sparing its own', () => {
  const setup = (sim) => [dummyAt(sim, 3), dummyAt(sim, -3, 0, 3), dummyAt(sim, 7.5, 0, 4)];
  const tap = charge('pulseNova', 75, { setup }), full = charge('pulseNova', 260, { setup });
  for (const s of [tap, full]) {
    const burst = (pid) => hitsOn(s.events, pid).filter((h) => h.k === 'energy');   // (a hard burst throws them into each other afterwards)
    assert.ok(burst(2).length === 1 && burst(3).length === 1, 'both sides');
    assert.equal(hitsOn(s.events, 2)[0].k, 'energy');
    assert.equal(s.mech.hp, s.mech.maxHp, 'never itself');
    assert.ok(!s.events.some((e) => e.t === 'pulseBeam'), 'no lance');
  }
  assert.equal(hitsOn(tap.events, 4).length, 0, 'a short charge does not reach 7.5 m');
  assert.ok(total(hitsOn(full.events, 2)) > total(hitsOn(tap.events, 2)) * 2.5, `${total(hitsOn(tap.events, 2)).toFixed(1)} -> ${total(hitsOn(full.events, 2)).toFixed(1)}`);
  const big = charge('pulseNova', 900, { setup });
  // (The nearer dummy is thrown into this one afterwards: count the burst's own hit.)
  assert.ok(hitsOn(big.events, 4).filter((h) => h.k === 'energy').length === 1, 'a deep charge reaches 7.5 m');
});

test('nova: charging roots the mech (no driving), and it moves again once the charge goes off', () => {
  const run = (weapon) => {
    const { sim, mech } = armed(weapon);
    drive(sim, mech, 0, 60);
    const x0 = mech.core.body.getPosition().x;
    driveFull(sim, mech, BTN.FIRE1 | BTN.RIGHT, 90);
    return { sim, mech, moved: mech.core.body.getPosition().x - x0 };
  };
  const nova = run('pulseNova'), pulse = run('pulse');
  assert.ok(pulse.moved > 2, `a charging pulse still drives: ${pulse.moved.toFixed(2)} m`);
  assert.ok(Math.abs(nova.moved) < 0.5, `a charging nova stays put: ${nova.moved.toFixed(2)} m`);
  const x1 = nova.mech.core.body.getPosition().x;
  driveFull(nova.sim, nova.mech, BTN.RIGHT, 60);
  assert.ok(nova.mech.core.body.getPosition().x - x1 > 1, 'free once released');
});

test('pulse: no limit to its range; it bursts on what it strikes, and on nothing when it strikes nothing', () => {
  for (const id of ['pulse', 'pulseAuto', 'pulseAtomizer']) {
    // (The repeater fires while held, the others on letting go.)
    const shoot = (setup = () => {}) => { const r = armed(id); r.mech.maxEnergy = r.mech.energy = 1000; setup(r.sim); return { events: drive(r.sim, r.mech, BTN.FIRE1, id === 'pulseAuto' ? 50 : 90).concat(drive(r.sim, r.mech, 0, 20)) }; };
    const far = shoot((sim) => dummyAt(sim, 70));
    assert.ok(hitsOn(far.events).some((h) => h.k === 'energy'), `${id} strikes a hull 70 m off`);
    assert.ok(far.events.some((e) => e.t === 'boom' && Math.abs(e.x - 70) < 2), `${id} bursts there`);
    const open = shoot();
    assert.ok(open.events.find((e) => e.t === 'pulseBeam').x2 > 390, `${id} runs on past the arena`);
    if (id !== 'pulseAtomizer') assert.ok(!open.events.some((e) => e.t === 'boom'), `${id}: nothing to burst on`);
  }
});

test('atomizer: blasts along the whole lance, less the further off the line, and where it lands; its capacitor leaks slower', () => {
  // A hull 22 m off on the line, others 1 m and 1.8 m off the line partway: the pulse misses them, the atomizer does
  // not, and the nearer to the line takes more.
  const setup = (sim) => [dummyAt(sim, 22), dummyAt(sim, 10, -1, 3), dummyAt(sim, 15, -1.8, 4)];
  const pulse = charge('pulse', 66, { setup }), atom = charge('pulseAtomizer', 90, { setup });
  assert.equal(hitsOn(pulse.events, 3).length, 0, 'a pulse leaves what is beside its line alone');
  const near2 = hitsOn(atom.events, 3).filter((h) => h.k === 'blast'), near3 = hitsOn(atom.events, 4).filter((h) => h.k === 'blast');
  // (Its wide end blast can catch them too, after the strip's.)
  assert.ok(near2.length >= 1 && near2.length <= 2 && near3.length >= 1 && near3.length <= 2, 'the atomizer blasts each (strip, maybe the end blast)');
  assert.ok(near2[0].d > near3[0].d, `less further off: ${near2[0].d.toFixed(1)} at 1 m, ${near3[0].d.toFixed(1)} at 1.8 m`);
  const line = atom.events.filter((e) => e.t === 'boomLine');
  assert.equal(line.length, 1, 'one blast along the lance');
  assert.ok(line[0].x2 > 19 && Math.abs(line[0].y2 - line[0].y) < 0.5, `down the lance to the hull: ${line[0].x2.toFixed(1)}`);
  const booms = atom.events.filter((e) => e.t === 'boom');
  assert.ok(booms.length === 1 && booms[0].x > 19, 'and one where it lands');
  assert.ok(hitsOn(atom.events, 2).some((h) => h.k === 'energy'), 'the strike itself');
  assert.equal(atom.mech.hp, atom.mech.maxHp, 'never itself');
  // Held as long on the same feed it holds more; left unfed, it keeps more of it.
  const held = (id, ticks) => { const r = armed(id); r.mech.maxEnergy = r.mech.energy = 1000; r.mech.regen = 0; drive(r.sim, r.mech, BTN.FIRE1, ticks); return r; };
  const p = held('pulse', 240), a = held('pulseAtomizer', 240);
  assert.ok(a.gun.v[1] > p.gun.v[1] + 0.2, `${p.gun.v[1].toFixed(2)} -> ${a.gun.v[1].toFixed(2)}`);
  assert.equal(PARTS.pulseAtomizer.meta.cost, 4);
});

test('lance, atomizer, nova: a release below one charge fizzles (nothing fires, the charge is lost); a charge costs 1.2 times a pulse\'s', () => {
  for (const id of ['pulseLance', 'pulseAtomizer', 'pulseNova']) {
    assert.equal(PARTS[id].meta.minCharge, 1, id);
    const { sim, mech, gun } = armed(id);
    // (A standard cell: the atomizer pours a share of what is in the battery into the charge, so a huge one fills it at once.)
    if (id !== 'pulseAtomizer') mech.maxEnergy = mech.energy = 1000;
    mech.regen = 0;
    dummyAt(sim, 6);
    const held = drive(sim, mech, BTN.FIRE1, 20);
    assert.ok(gun.v[1] > 0 && gun.v[1] < 1, `${id}: ${gun.v[1]} of a charge after 20 ticks`);
    const events = held.concat(drive(sim, mech, 0, 30));
    assert.equal(gun.v[1], 0, `${id}: the charge bleeds away`);
    assert.ok(!events.some((e) => e.t === 'pulseBeam' || e.t === 'boom' || e.t === 'hit'), `${id}: nothing fires`);
    assert.ok(events.some((e) => e.t === 'fizzle'), `${id}: a fizzle for feedback`);
    assert.equal(gun.v[0], 0, `${id}: no cooldown after a fizzle`);
  }
  // A full charge to one unit: same time as a pulse on a full battery, 40/28 of the energy.
  const toOne = (id) => {
    const { sim, mech, gun } = armed(id);
    mech.regen = 0;
    let spent = 0, t = 0;
    while (gun.v[1] < 1 && t < 400) { mech.energy = mech.maxEnergy; drive(sim, mech, BTN.FIRE1, 1); spent += mech.maxEnergy - mech.energy; t++; }
    return { spent, t };
  };
  const p = toOne('pulse'), l = toOne('pulseLance');
  // (The plain pulse runs at k 0.85 on 28 a second, the lance at k 0.7 on 40: the lance fills a little faster.)
  const P = PARTS.pulse.meta.power, L = PARTS.pulseLance.meta.power;
  near(p.t, l.t * (L.k * L.rated) / (P.k * P.rated), 2, 'it fills a little faster');
  near(l.spent / p.spent, P.k / L.k, 0.05, 'for 1.2 times the energy');
});

test('lance: a charge past one charge fires', () => {
  const r = charge('pulseLance', 90, { setup: (sim) => dummyAt(sim, 6) });
  assert.ok(r.events.some((e) => e.t === 'pulseBeam') && hitsOn(r.events).length === 1);
});

test('energy guns that were rated low now run the cell down on a thorium reactor: the Torch loses well over a quarter in 30 s', () => {
  const run = (weapon) => {
    const sim = new Sim({ map: range, authoritative: true });
    const loadout = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [weapon, 'none'], reactor: 'thorium', battery: 'cell' });
    const mech = new Mech(sim, 1, loadout, 0, 0);
    dummyAt(sim, 2.5);
    drive(sim, mech, BTN.FIRE1, 30 * 60);
    return mech.energy / mech.maxEnergy;
  };
  assert.ok(run('beamTorch') < 0.75, `torch left ${run('beamTorch')}`);
  assert.ok(run('beamTorch') < run('beam') - 0.1, 'and well below the plain beam');
});

// ---- mods --------------------------------------------------------------------------------------------------

test('focus lens: faster plasma, tighter fans and splits, longer beams and lances, a wider nova', () => {
  const boltSpeed = (id, mods) => { const { sim, mech } = armed(id, { mods }); drive(sim, mech, BTN.FIRE1, id === 'plasma' ? PLASMA_CHARGE : 1); return rounds(sim)[0].body.getLinearVelocity().length(); };
  near(boltSpeed('plasma', ['focusLens']) / boltSpeed('plasma', []), 1.35, 0.01, 'plasma bolt speed');
  near(boltSpeed('plasmaBounce', ['focusLens']) / boltSpeed('plasmaBounce', []), 1.35, 0.01, 'bouncing bolt speed');
  const fan = (mods) => { const { sim, mech } = armed('plasmaScatter', { mods }); drive(sim, mech, BTN.FIRE1, 1); const a = rounds(sim).map((b) => Math.atan2(b.body.getLinearVelocity().y, b.body.getLinearVelocity().x)); return Math.max(...a) - Math.min(...a); };
  near(fan(['focusLens']) / fan([]), 0.5, 0.05, 'scatter fan');
  assert.equal(armed('beamPrism', { mods: ['focusLens'] }).gun.beam.split, 0.0175);
  // A torch reaches a hull 5 m off only with the lens.
  assert.equal(burn('beamTorch', 5.2).dmg, 0);
  assert.ok(burn('beamTorch', 5.2, { mods: ['focusLens'] }).dmg > 50);
  assert.ok(burn('beamTractor', 1, { mods: ['focusLens'] }).gun.beam.range === 27);
  // A piercing lance with nothing in the way ends at its reach: 30 m, 40.5 with the lens.
  for (const id of ['pulseLance']) {
    const end = (mods) => charge(id, id === 'pulseAuto' ? 50 : 75, { mods }).events.find((e) => e.t === 'pulseBeam');
    const r = armed(id, { mods: ['focusLens'] });
    const ev = drive(r.sim, r.mech, BTN.FIRE1, 90).concat(drive(r.sim, r.mech, 0, 2)).find((e) => e.t === 'pulseBeam');
    assert.ok(ev && ev.x2 > 40 && ev.x2 < 40.6, `${id}: ended at ${ev?.x2}`);
    near(end([]).x2, 30, 0.2, `${id} plain reach`);
  }
  const nova = (mods) => charge('pulseNova', 75, { mods, setup: (sim) => dummyAt(sim, 6.6) });
  assert.equal(hitsOn(nova([]).events).length, 0, 'a one-charge nova stops short of 6.6 m');
  assert.equal(hitsOn(nova(['focusLens']).events).length, 1, 'with the lens it reaches');
});

test('efficient emitters: a fifth less energy for the same shot, ray and charge', () => {
  // Plasma: 3.2 a bolt, same damage.
  {
    const { sim, mech } = armed('plasma', { mods: ['efficient'] });
    mech.regen = 0;
    dummyAt(sim, 6);
    const events = drive(sim, mech, (i) => (i < PLASMA_CHARGE ? BTN.FIRE1 : 0), 40);
    near(mech.maxEnergy - mech.energy, 3.2, 1e-9, 'plasma bolt');
    near(hitsOn(events)[0].d, 10 * CELL_HI, 1e-9, 'plasma damage, from a full battery');
  }
  // Beam: 16 a second for the same damage a second.
  const plain = burn('beam', 8), eff = burn('beam', 8, { mods: ['efficient'] });
  near(eff.spent, 32, 1e-6, 'beam draw');
  near(eff.dmg, plain.dmg, 1e-6, 'beam damage');
  // Pulse: the same charge for 0.8 of the energy.
  const pulse = (mods) => {
    const { sim, mech } = armed('pulse', { mods });
    mech.regen = 0;
    const held = driveFull(sim, mech, BTN.FIRE1, 66), let_go = driveFull(sim, mech, 0, 20);
    return { c: let_go.events.find((e) => e.t === 'pulseBeam').c, spent: held.spent + let_go.spent };
  };
  const p0 = pulse([]), p1 = pulse(['efficient']);
  near(p1.c, p0.c, 1e-9, 'pulse charge');
  near(p1.spent / p0.spent, 0.8, 1e-6, 'pulse energy');
  // Repeater: 22.4 a second.
  const { sim, mech } = armed('pulseAuto', { mods: ['efficient'] });
  mech.regen = 0;
  near(driveFull(sim, mech, BTN.FIRE1, 60).spent, 22.4, 0.01, 'repeater');
});

test('plain energy guns are unchanged without the mods', () => {
  const { sim, mech, gun } = armed('beam');
  assert.equal(gun.beam, PARTS.beam.meta.beam);
  assert.equal(gun.wantedRate(), 20, 'its rating with the battery full');
  mech.regen = 0;
  near(driveFull(sim, mech, BTN.FIRE1, 60).spent, 20, 1e-9, 'beam draw');
  const p = armed('plasma');
  p.mech.regen = 0;
  drive(p.sim, p.mech, BTN.FIRE1, PLASMA_CHARGE);
  near(p.mech.maxEnergy - p.mech.energy, 4, 1e-12, 'plasma bolt');
  near(rounds(p.sim)[0].body.getLinearVelocity().length(), 60, 0.5, 'plasma speed');
  assert.equal(armed('pulse').gun.reach(), 400);
});

// ---- ball lightning and its upgrades -----------------------------------------------------------------------

const balls = (sim, kind) => rounds(sim).filter((e) => e.kind.name === kind);
// Hold the trigger `held` ticks, then let go for `after` ticks.
const throwBall = (sim, mech, held, after = 2, aim) => drive(sim, mech, (i) => (i < held ? BTN.FIRE1 : 0), held + after, aim);

test('Ball Lightning: paid for as it charges; let go under half and it fizzles, past half a smaller ball; a full charge always throws, and the next can follow at once', () => {
  const { sim, mech, gun } = armed('plasmaBall');
  const full = sec(gun.meta.charge);
  const early = throwBall(sim, mech, Math.floor(full * 0.4));
  assert.ok(early.some((e) => e.t === 'fizzle'), 'fizzles under half');
  assert.equal(balls(sim, 'ballLightning').length, 0);
  assert.ok(mech.energy < mech.maxEnergy - gun.meta.energy / 4, 'the charge so far is spent');
  // Three quarters charged: a ball three quarters the size, with three quarters of everything it does.
  mech.energy = mech.maxEnergy;
  const part = throwBall(sim, mech, Math.round(full * 0.75));
  assert.ok(!part.some((e) => e.t === 'fizzle'), 'past half it throws');
  const [small] = balls(sim, 'ballLightning');
  assert.ok(small, 'a ball');
  near(small.scale, 0.75, 0.06, 'smaller by its charge');
  sim.despawn(small);
  // On an empty battery the charge waits for the reactor instead of firing short: held long enough, it still throws.
  mech.energy = 0;
  throwBall(sim, mech, sec(6));
  assert.equal(balls(sim, 'ballLightning').length, 1, 'a full charge from nothing throws');
  for (const b of balls(sim, 'ballLightning')) sim.despawn(b);
  mech.energy = mech.maxEnergy;
  throwBall(sim, mech, full + 3);
  throwBall(sim, mech, full + 3);
  assert.equal(balls(sim, 'ballLightning').length, 2, 'two balls, no cooldown between');
  // Paid for on release (the reactor tops the battery up a little meanwhile).
  assert.ok(mech.maxEnergy - mech.energy > 1.5 * gun.meta.energy, 'each ball costs');
});

test('Storm Cell: the ball stops where it was aimed, hangs there zapping, then goes off', () => {
  const { sim, mech, gun } = armed('plasmaStorm');
  const d = dummyAt(sim, 12, -5);
  throwBall(sim, mech, sec(gun.meta.charge) + 1, 2, [12, 0]);
  const ev = drive(sim, mech, 0, sec(2), [12, 0]);
  const [ball] = balls(sim, 'stormCell');
  assert.ok(ball, 'still hanging after 2 s');
  near(ball.body.getPosition().x, 12, 1.5, 'stopped at the cursor');
  near(Math.hypot(ball.body.getLinearVelocity().x, ball.body.getLinearVelocity().y), 0, 0.01, 'at rest');
  assert.ok(hitsOn(ev).length >= 5, `zaps the dummy ${d.pid} while it hangs`);
  const rest = drive(sim, mech, 0, sec(4), [12, 0]);
  assert.ok(rest.some((e) => e.t === 'boom' && e.s === 'shock'), 'goes off in the end');
  assert.equal(balls(sim, 'stormCell').length, 0);
});

test('Chain Lightning: a zap leaps on to a mech the ball never comes near', () => {
  const { sim, mech, gun } = armed('plasmaChain');
  dummyAt(sim, 6, -4, 2);
  dummyAt(sim, 6, -7.5, 3);   // 7.5 m off the ball's line: out of a zap's reach, 3.5 m from the first dummy
  const ev = throwBall(sim, mech, sec(gun.meta.charge) + 1, sec(1.5));
  assert.ok(hitsOn(ev, 2).length > 0, 'the near dummy is zapped');
  assert.ok(hitsOn(ev, 3).length > 0, 'the far one is reached by the chain');
  const plain = armed('plasmaBall');
  dummyAt(plain.sim, 6, -4, 2);
  dummyAt(plain.sim, 6, -7.5, 3);
  const ev2 = throwBall(plain.sim, plain.mech, sec(gun.meta.charge) + 1, sec(1.5));
  assert.equal(hitsOn(ev2, 3).length, 0, 'plain Ball Lightning does not reach it');
});

test('Gargantua: under half charge it fizzles; a weak supply that cannot fill it throws a smaller ball', () => {
  const { sim, mech, gun } = armed('plasmaGargantua');
  assert.equal(gun.ent.kind.name.startsWith('gargGun'), true, 'its own big gun');
  mech.energy = mech.maxEnergy;
  const early = throwBall(sim, mech, sec(0.6));
  assert.ok(early.some((e) => e.t === 'fizzle') && !balls(sim, 'gargantua').length, 'under half charge it fizzles');
  // Thorium on a standard cell (this hover's): the leak holds the charge short of full, however long it is held,
  // so what it throws is a smaller ball, like every ball gun let go past half.
  mech.energy = mech.maxEnergy;
  const starved = throwBall(sim, mech, sec(8));
  assert.ok(!starved.some((e) => e.t === 'fizzle'), 'past half it throws');
  const [short] = balls(sim, 'gargantua');
  assert.ok(short && short.scale > 0.5 && short.scale < 0.97, `a smaller ball (${short?.scale})`);
  sim.despawn(short);
});

test('Gargantua full: with the battery kept topped up (a stronger supply), it fills and throws a huge slow ball', () => {
  const { sim, mech, gun } = armed('plasmaGargantua');
  const far = dummyAt(sim, 14, -10);   // about 10 m off the ball's line: out of plain Ball Lightning's 5 m zaps
  const ev = [];
  for (let i = 0; i < sec(gun.meta.charge) + sec(1) + sec(2.5); i++) { mech.energy = mech.maxEnergy; ev.push(...drive(sim, mech, i < sec(gun.meta.charge) + sec(1) ? BTN.FIRE1 : 0, 1)); }
  const [ball] = balls(sim, 'gargantua');
  assert.ok(ball, 'thrown');
  near(Math.hypot(ball.body.getLinearVelocity().x, ball.body.getLinearVelocity().y), gun.meta.speed, 1.5, 'crawls');
  assert.ok(hitsOn(ev, far.pid).length > 0, 'zaps something 10 m away');
  const rest = drive(sim, mech, 0, sec(6));
  const boom = rest.find((e) => e.t === 'boom' && e.s === 'shock');
  assert.ok(boom && boom.r > 8 && boom.huge, 'a huge blast in the end');
});

test('Ball Lightning brakes beside an enemy, so it stays where its close zaps bite, and picks up speed again past it', () => {
  const pace = (withDummy) => {
    const { sim, mech, gun } = armed('plasmaBall');
    if (withDummy) dummyAt(sim, 6, -3);   // 3 m off its line: inside its zap reach as it passes
    throwBall(sim, mech, sec(gun.meta.charge) + 1, 1);
    const [ball] = balls(sim, 'ballLightning');
    const speeds = [];
    for (let i = 0; i < sec(3.2); i++) { drive(sim, mech, 0, 1); if (ball.gone) break; const v = ball.body.getLinearVelocity(); speeds.push(Math.hypot(v.x, v.y)); }
    return { speeds, x: ball.gone ? null : ball.body.getPosition().x };
  };
  const free = pace(false), near = pace(true), cruise = free.speeds[0];
  assert.ok(Math.min(...free.speeds) > cruise * 0.95, 'alone it keeps its pace');
  assert.ok(Math.min(...near.speeds) < cruise * 0.5, `beside a mech it slows to ${Math.min(...near.speeds).toFixed(1)} of ${cruise.toFixed(1)}`);
  assert.ok(near.speeds.at(-1) > Math.min(...near.speeds) * 1.5, 'and speeds up again once past');
});

test('Every ball gun\'s ball brakes to the same share of its pace beside an enemy', () => {
  for (const [id, kind, x] of [['plasmaBall', 'ballLightning', 6], ['plasmaChain', 'chainBall', 6], ['plasmaStorm', 'stormCell', 8], ['plasmaGargantua', 'gargantua', 9]]) {
    const { sim, mech, gun } = armed(id);
    dummyAt(sim, x, -3.5);
    for (let i = 0; i < sec(gun.meta.charge) + 60; i++) { mech.energy = mech.maxEnergy; drive(sim, mech, BTN.FIRE1, 1, [20, 0]); }
    drive(sim, mech, 0, 1, [20, 0]);
    const [ball] = balls(sim, kind);
    assert.ok(ball, `${id} threw`);
    const v = () => { const l = ball.body.getLinearVelocity(); return Math.hypot(l.x, l.y); }, cruise = v();
    let least = cruise;
    for (let i = 0; i < sec(2.5) && !ball.gone && !ball.data.stop?.at; i++) { drive(sim, mech, 0, 1, [20, 0]); if (!ball.gone && !ball.data.stop?.at) least = Math.min(least, v()); }
    near(least / cruise, 0.4, 0.06, `${id}: ${least.toFixed(1)} of ${cruise.toFixed(1)} m/s`);
  }
});

test('Storm Cell: braked on the way, it still stops at the cursor and hangs its full four seconds', () => {
  const { sim, mech, gun } = armed('plasmaStorm');
  dummyAt(sim, 7, -3.5);
  throwBall(sim, mech, sec(gun.meta.charge) + 1, 1, [14, 0]);
  const [ball] = balls(sim, 'stormCell');
  let flight = 0, hang = 0;
  while (!ball.gone && flight + hang < sec(12)) { drive(sim, mech, 0, 1, [14, 0]); if (ball.data.stop.at) hang++; else flight++; if (hang === 1) near(ball.body.getPosition().x, 14, 0.6, 'at the cursor'); }
  assert.ok(flight > sec(12 / 14) * 1.2, `held up on the way: ${flight} ticks`);
  near(hang, sec(4), 2, 'the whole hang');
});
