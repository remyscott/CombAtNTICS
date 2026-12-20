// The seven capstone weapons, each measured in the sim: Meteor Blade, Thousand Cuts, Piston Arm (melee), Twin
// Miniguns, Ripper (ballistic), Annihilator, Plasma Gatling (energy).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { PARTS, normalizeLoadout, partCost } from '../shared/parts/index.js';
import { BTN, FLAG, sec } from '../shared/constants.js';
import '../shared/props.js';

const R = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const range = { id: 'range', solids: [R(-80, 20, 80, 24)], bounds: { x0: -80, y0: -80, x1: 80, y1: 24, killY: 40 } };
const lo = (w) => normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: [w, 'none'] }, 99);
const DUMMY = normalizeLoadout({ body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] });
const log = (...a) => console.log('   ', ...a);

// `weapon` on a floating hover at the origin, with floating dummies at the given points. step() keeps the battery
// full unless `drain` is set; `pin` holds the dummies where they are.
function arena(weapon, targets = [], { drain = false, pin = false } = {}) {
  const sim = new Sim({ map: range }), a = new Mech(sim, 1, lo(weapon), 0, 0);
  for (const e of a.ents) e.body.setGravityScale(0);
  const ds = targets.map(([x, y], i) => { const m = new Mech(sim, 2 + i, DUMMY, x, y); m.hp = 1e9; for (const e of m.ents) e.body.setGravityScale(0); return m; });
  const hits = [], evs = [];
  const step = (buttons = 0, n = 1, aim = [1, 0]) => {
    for (let i = 0; i < n; i++) {
      if (!drain) a.energy = a.maxEnergy;
      a.input = { buttons, aimX: aim[0], aimY: aim[1] };
      sim.step();
      for (const e of sim.events) { if (e.t === 'hit' && e.pid !== 1) hits.push({ pid: e.pid, d: e.d, tick: sim.tick }); else evs.push(e.t); }
      sim.events.length = 0;
      if (pin) for (const m of ds) for (const e of m.ents) e.body.setLinearVelocity({ x: 0, y: 0 });
    }
  };
  const dealt = (pid, from = 0) => hits.filter((h) => h.pid === pid && h.tick > from).reduce((s, h) => s + h.d, 0);
  return { sim, a, k: a.parts.find((p) => p.slot === 'weapon'), ds, step, hits, evs, dealt };
}

test('capstones: each hangs off its branch and costs 7 to 9 points in all', () => {
  const want = { meteorBlade: ['greatsword', 9], thousandCuts: ['nodachi', 9], armPiston: ['armTitan', 9], twinMiniguns: ['akimbo', 8], ripper: ['buzzsaw', 8], beamAnnihilator: ['beam', 7], plasmaGatling: ['plasmaScatter', 7] };
  for (const [id, [parent, cost]] of Object.entries(want)) {
    assert.equal(PARTS[id].meta.parent, parent, id);
    assert.equal(partCost(id), cost, id);
    assert.ok(PARTS[id].meta.name && PARTS[id].meta.desc, id);
  }
});

test('meteor blade: a burn drives the blade round far faster than the spin drive, costs energy and cools down', () => {
  const peak = (weapon, burn) => {
    const w = arena(weapon), b = w.k.ent.body;
    let top = 0;
    w.step(BTN.SPIN_CW | (burn ? BTN.FIRE1 : 0), 1);
    for (let i = 0; i < 50; i++) { w.step(BTN.SPIN_CW, 1); top = Math.max(top, Math.abs(b.getAngularVelocity())); }
    return { top, w };
  };
  const plain = peak('greatsword', false), lit = peak('meteorBlade', true), unlit = peak('meteorBlade', false);
  log(`spin within 0.85 s: greatsword ${plain.top.toFixed(1)}, meteor blade ${unlit.top.toFixed(1)}, burning ${lit.top.toFixed(1)} rad/s`);
  assert.ok(lit.top > unlit.top + 6 && lit.top > plain.top + 6);
  assert.ok(lit.w.evs.includes('ignite') && !unlit.w.evs.includes('ignite'));
  assert.ok(!lit.w.k.burnReady() && unlit.w.k.burnReady(), 'cooling down');
  const w = arena('meteorBlade', [], { drain: true });
  w.a.regen = 0; w.a.energy = 10;
  w.step(BTN.FIRE1, 1);
  assert.ok(!w.k.burning(), 'no energy, no burn');
});

test('meteor blade: it cuts along its whole length, where its motor is clamped on too', () => {
  for (const d of [2.8, 3.4, 3.8, 4.2]) {
    const w = arena('meteorBlade', [[0, d]]);
    for (let i = 0; i < 60 && !w.hits.length; i++) { w.k.spin(10); w.step(0, 1); }
    assert.ok(w.hits[0]?.d > 30, `a target ${d} m out took ${w.hits[0]?.d}`);
  }
});

test('thousand cuts: a flash cut chains to enemies it has not struck, and the iaido goes round twice', () => {
  const w = arena('thousandCuts', [[6, 0], [7, 4], [4, -5], [40, 0]]);
  w.step(BTN.BRAKE, 5);
  w.step(BTN.BRAKE | BTN.FIRE1, 1);
  w.step(0, 90);
  const struck = w.hits.filter((h) => Math.abs(h.d - 26) < 0.5).map((h) => h.pid);
  log(`chain struck ${struck.join(', ')}`);
  assert.ok(struck.length >= 2 && struck.length <= 3, 'at least one jump on, never the one out of reach');
  assert.equal(new Set(struck).size, struck.length, 'nobody twice');
  assert.ok(!struck.includes(5));
  assert.ok(!w.k.chaining());
  // One enemy: one strike, no chain.
  const one = arena('thousandCuts', [[6, 0]]);
  one.step(BTN.BRAKE, 5); one.step(BTN.BRAKE | BTN.FIRE1, 1); one.step(0, 60);
  assert.equal(one.hits.filter((h) => Math.abs(h.d - 26) < 0.5).length, 1);
  // Iaido: two cuts of 18 each on everything in reach.
  const i = arena('thousandCuts', [[3, 1], [-3, 2]], { pin: true });
  i.step(BTN.FIRE1, 2); i.step(0, 60);
  for (const pid of [2, 3]) assert.equal(i.hits.filter((h) => h.pid === pid && Math.abs(h.d - 18) < 0.5).length, 2, `dummy ${pid} cut twice`);
});

test('piston arm: letting go of fire throws the blade out along its rod for a heavy stab, then it winds back', () => {
  const w = arena('armPiston', [[6.6, 0]]);
  w.step(0, 60, [8, 0]);
  assert.ok(w.k.slide.getJointTranslation() < 0.1, 'home at rest');
  assert.equal(w.hits.length, 0);
  w.step(BTN.FIRE1, 2, [8, 0]);
  let out = 0;
  for (let i = 0; i < 12; i++) { w.step(0, 1, [8, 0]); out = Math.max(out, w.k.slide.getJointTranslation()); }
  w.step(0, 40, [8, 0]);
  log(`piston out ${out.toFixed(2)} m, stab ${w.dealt(2).toFixed(1)}, dummy leaves at ${w.ds[0].core.body.getLinearVelocity().x.toFixed(1)} m/s`);
  assert.ok(out > 0.4, 'the blade left the sleeve');
  assert.ok(w.dealt(2) > 25 && w.dealt(2) < 90);
  assert.ok(w.k.slide.getJointTranslation() < 0.1, 'wound back in');
  assert.ok(!w.k.thrustReady(), 'cooling down');
  // The Titan Arm in the same place does nothing by a tap of fire.
  const t = arena('armTitan', [[6.6, 0]]);
  t.step(0, 60, [8, 0]); t.step(BTN.FIRE1, 2, [8, 0]); t.step(0, 40, [8, 0]);
  assert.equal(t.dealt(2), 0);
});

test('twin miniguns: nothing until the barrels have spun up, then well over a minigun', () => {
  const run = (weapon) => { const w = arena(weapon, [[9, 0]], { pin: true }); w.step(0, 30); const t0 = w.sim.tick; w.step(BTN.FIRE1, 180); return { w, first: w.evs.length ? w.hits[0]?.tick - t0 : NaN, dmg: w.dealt(2) }; };
  const mini = run('minigun'), twin = run('twinMiniguns');
  log(`3 s at 9 m: minigun ${mini.dmg.toFixed(0)} (first hit after ${mini.first} ticks), twin ${twin.dmg.toFixed(0)} (${twin.first} ticks)`);
  assert.ok(twin.first >= sec(0.5), 'spin-up');
  assert.ok(twin.dmg > mini.dmg * 1.15);   // (over the 3 s, half a second of it spinning up)
  // Letting go spins them down: the next burst waits again.
  const w = twin.w, n = w.evs.filter((e) => e === 'shot').length;
  w.step(0, 40); w.step(BTN.FIRE1, 20);
  assert.equal(w.evs.filter((e) => e === 'shot').length, n);
});

test('ripper: one saw that cuts, turns round and comes home; the gun is empty until it is back', () => {
  const w = arena('ripper', [[8, 0]], { pin: true });
  const saws = () => [...w.sim.ents.values()].filter((e) => e.kind.name === 'ripSaw');
  w.step(0, 30); w.step(BTN.FIRE1, 1);
  assert.equal(saws().length, 1);
  let far = 0, back = false;
  for (let i = 0; i < sec(PARTS.ripper.meta.gun.reload) + 6; i++) {
    w.step(BTN.FIRE1, 1);
    const s = saws()[0];
    if (s) { far = Math.max(far, s.body.getPosition().x); back ||= !!s.data.back; }
    assert.ok(saws().length <= 1, 'never two saws');
  }
  log(`saw reached ${far.toFixed(1)} m, hits ${w.hits.map((h) => h.d.toFixed(0)).join(' + ')}`);
  assert.ok(far > 5 && back, 'went out and turned for home');
  // It hunts the dummy it touched, buzzing round it: several cuts on the way out.
  assert.ok(w.hits.filter((h) => h.pid === 2).length >= 3, `${w.hits.length} cuts`);
  assert.equal(w.evs.filter((e) => e === 'shot').length, 2, 'the second saw only once the first is back');
});

test('annihilator: about a beam at first, climbing to its peak, burning, piercing at full ramp, running down when let go', () => {
  const w = arena('beamAnnihilator', [[9, 0], [14, 0]], { pin: true });
  w.step(0, 30);
  const per = [];
  for (let s = 0; s < 4; s++) { const t0 = w.sim.tick; w.step(BTN.FIRE1, 60); per.push([w.dealt(2, t0), w.dealt(3, t0)]); }
  log(`damage a second (front / behind): ${per.map(([a, b]) => `${a.toFixed(0)}/${b.toFixed(0)}`).join('  ')}`);
  const beam = arena('beam', [[9, 0]], { pin: true }); beam.step(0, 30); beam.step(BTN.FIRE1, 60);
  assert.ok(per[0][0] < beam.dealt(2) * 1.8, 'not far past a Beam to begin with (its burn included)');
  assert.ok(per[3][0] > per[0][0] * 1.6 && per[3][0] > beam.dealt(2) * 1.5, 'far better at the top');
  assert.equal(per[0][1], 0, 'does not pierce before full ramp');
  assert.ok(per[3][1] > per[3][0] * 0.8, 'at full ramp the one behind takes it too');
  assert.equal(w.a.flags() & (FLAG.BEAM | FLAG.CHARGE), FLAG.BEAM | FLAG.CHARGE);
  assert.equal(w.k.ramp(), 1);
  assert.ok(w.hits.some((h) => h.pid === 2 && h.k === 'energy' && h.burn) || [...w.sim.ents.values()].some((e) => e.kind.name === 'burn'), 'what it stays on burns');
  w.step(0, 1);
  assert.ok(w.k.ramp() < 1 && w.k.ramp() > 0.9, 'a short break costs little');
  w.step(0, sec(1.25));
  assert.equal(w.k.ramp(), 0, 'held off half as long as it took to climb, it is back to nothing');
  // Turning: a quarter turn takes longer at full ramp than fresh.
  const turn = (hot) => {
    const t = arena('beamAnnihilator');
    t.step(hot ? BTN.FIRE1 : 0, sec(2.6));
    let n = 0;
    while (Math.abs(t.k.ent.body.getAngle() - Math.PI / 2) > 0.2 && n < 600) { t.step(hot ? BTN.FIRE1 : 0, 1, [0, 1]); n++; }
    return n;
  };
  const [cold, hot] = [turn(false), turn(true)];
  log(`a quarter turn: ${cold} ticks fresh, ${hot} at full ramp`);
  assert.ok(hot >= cold && hot < cold * 1.6, 'a little slower at full ramp');
});

test('plasma gatling: spins up, then outshoots the pistol several times over, heats up and vents, and barely drinks', () => {
  const run = (weapon) => { const w = arena(weapon, [[9, 0]], { pin: true }); w.step(0, 30); const t0 = w.sim.tick; w.step(BTN.FIRE1, 180); return { first: w.hits[0]?.tick - t0, dmg: w.dealt(2) }; };
  const pistol = run('plasma'), gat = run('plasmaGatling');
  log(`3 s at 9 m: pistol ${pistol.dmg.toFixed(0)}, gatling ${gat.dmg.toFixed(0)} (first hit after ${gat.first} ticks)`);
  assert.ok(gat.first >= sec(0.45), 'spin-up');
  assert.ok(gat.dmg > pistol.dmg * 2);
  const w = arena('plasmaGatling', [[9, 0]], { pin: true, drain: true });
  w.a.regen = 0;
  const e0 = w.a.energy;
  w.step(0, 30); const t0 = w.sim.tick;
  w.step(BTN.FIRE1, 90);
  log(`1.5 s of fire took ${(e0 - w.a.energy).toFixed(0)} of ${e0} energy; heat ${w.k.heat().toFixed(2)}`);
  assert.ok(e0 - w.a.energy < 25, 'it runs on heat, not the battery');
  assert.ok(w.k.heat() > 0.2 && !w.k.venting(), 'warm, still firing');
  // Hotter bolts hit harder; at full heat it vents and fires nothing for a while.
  w.step(BTN.FIRE1, 270);
  const mine = w.hits.filter((h) => h.pid === 2 && h.tick >= t0);
  assert.ok(mine.at(-1).d > mine[0].d * 1.4, `${mine[0].d.toFixed(1)} cold, ${mine.at(-1).d.toFixed(1)} hot`);
  assert.ok(w.evs.includes('fizzle'), 'it overheated and vented');
  const shots = w.evs.filter((e) => e === 'shot').length;
  if (w.k.venting()) { w.step(BTN.FIRE1, 20); assert.equal(w.evs.filter((e) => e === 'shot').length, shots, 'no fire while venting'); }
});

test('inferno lance: the jet reaches about 40 m and burns a mech 34 m off', async () => {
  const { LANCE_RANGE } = await import('../shared/parts/weapons/guns.js');
  assert.ok(LANCE_RANGE >= 38 && LANCE_RANGE <= 44, `range ${LANCE_RANGE}`);
  assert.deepEqual([PARTS.infernoLance.meta.parent, partCost('infernoLance')], ['napalm', 10]);
  const w = arena('infernoLance', [[34, 0]], { pin: true });
  let far = 0;
  w.step(0, 30);
  for (let i = 0; i < 150; i++) {
    w.step(BTN.FIRE1, 1);
    for (const e of w.sim.ents.values()) if (e.kind.name === 'lancePuff') far = Math.max(far, e.body.getPosition().x);
  }
  const napalm = arena('napalm', [[34, 0]], { pin: true });
  napalm.step(0, 30); napalm.step(BTN.FIRE1, 150);
  log(`jet reached ${far.toFixed(1)} m; 2.5 s on a mech at 34 m: ${w.dealt(2).toFixed(0)} (flamethrower ${napalm.dealt(2).toFixed(0)})`);
  assert.ok(far > 32 && far < 46, `jet reached ${far.toFixed(1)} m`);
  assert.ok(w.dealt(2) > 40);
  assert.equal(napalm.dealt(2), 0);
});

test('wooden crates catch fire, burn down and light the crate beside them; steel does not', async () => {
  const { kindle, isAlight, WOOD_BURN } = await import('../shared/props.js');
  const sim = new Sim({ map: range });
  const put = (kind, x) => { const e = sim.spawn(kind, { x, y: 0 }); e.body.setGravityScale(0); return e; };
  const a = put('crate', 0), b = put('crate', 0.9), far = put('crate', 40), steel = put('crateSteel', -0.9);
  const fire = (ent, d) => { sim.elem = 'fire'; sim.damage(ent, d, 0, 'energy'); sim.elem = null; };
  fire(a, 2);
  assert.ok(!isAlight(sim, a), 'a lick of flame only warms it');
  fire(a, 3); fire(steel, 20);
  assert.ok(isAlight(sim, a) && !isAlight(sim, steel));
  const hp0 = a.hp;
  let shown = 0;
  for (let i = 0; i < 60; i++) { sim.step(); shown += sim.events.filter((e) => e.t === 'propFire' && e.id === a.id).length; sim.events.length = 0; }
  log(`a second alight: ${(hp0 - a.hp).toFixed(1)} hp gone, ${shown} pulses shown`);
  assert.ok(Math.abs(hp0 - a.hp - WOOD_BURN) < 1.5 && shown >= 5);
  assert.ok(!isAlight(sim, b));
  for (let i = 0; i < 90; i++) sim.step();
  assert.ok(isAlight(sim, b), 'the crate beside it caught');
  assert.ok(!isAlight(sim, far) && !isAlight(sim, steel));
  for (let i = 0; i < 600; i++) sim.step();
  assert.ok(a.gone && b.gone && !far.gone && !steel.gone, 'both burnt to nothing');
  assert.equal([...sim.ents.values()].filter((e) => e.kind.name === 'propFire').length, 0);
});
