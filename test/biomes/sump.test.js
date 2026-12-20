// The Sump (shared/biomes/sump.js, sump.parts.js): its outfalls wash, its drowned pumps draw in and bite, its live cables
// shock their pool until the box is broken, its rafts carry; and its ground is drains, vaults and stepped water.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { TICK_RATE, BTN } from '../../shared/constants.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { makeStrip, h3, N, AIR, DECK, LIQUID, HALL_SLOT, pass } from '../../shared/drift.js';
import { sumpWorks } from '../../shared/biomes/sump.js';
import { GUSH, PUMP, LIVE } from '../../shared/biomes/sump.parts.js';

const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
// a floor at 20, a wall either side, and (pool) water standing from `top` down to it
const simOf = (top = null) => new Sim({ map: { id: 't', bounds: { x0: -40, y0: -40, x1: 40, y1: 22, killY: 60 }, solids: [rect(-40, 20, 40, 22), rect(-41, -40, -40, 22), rect(40, -40, 41, 22)], liquids: top == null ? [] : [{ x0: -12, y0: top, x1: 12, y1: 20, kind: 'water' }] } });
const run = (sim, s, each) => { for (let i = 0, n = Math.round(s * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const bot = (body) => ({ body, material: 'steel', modules: [], weapons: ['none', 'none'] });
const events = (sim, k) => sim.events.filter((e) => e.t === 'biome' && e.b === 'sump' && e.k === k);
const pump = (sim, x = 0, y = 17.75) => spawnFeature(sim, { type: 'sumpPump', x, y, phase: 0 })[1];
const live = (sim, zone = [-12, 17, 12, 20]) => spawnFeature(sim, { type: 'sumpLive', x: 0, y: 12.5, h: 4.5, phase: 0, zone });
const outfall = (sim, o = {}) => spawnFeature(sim, { type: 'sumpOutfall', x: -10, y: 18.4, dir: 1, period: 6, phase: 0, ...o })[0];

test('an outfall dribbles first, then washes a mech and a crate well down the passage, and does them no harm', () => {
  for (const body of ['walker', 'rover', 'hover']) {
    const sim = simOf(), pipe = outfall(sim), mech = new Mech(sim, 1, bot(body), -5, 18.5);
    run(sim, 1);
    let told = 0, gushed = 0;
    const x0 = mech.x;
    run(sim, 9, () => { if (!told && events(sim, 'dribble').length) told = sim.tick; if (!gushed && events(sim, 'gush').length) gushed = sim.tick; });
    assert.ok(pipe && told && gushed - told >= TICK_RATE, `${body}: ${(gushed - told) / TICK_RATE} s of warning`);
    assert.ok(mech.x - x0 > 4, `${body} was washed ${(mech.x - x0).toFixed(1)} m`);
    assert.ok(mech.alive);
  }
  const sim = simOf(); outfall(sim, { dir: -1, x: 10 });
  const crate = sim.spawn('crate', { x: 5, y: 19 });
  run(sim, 10);
  assert.ok(crate.body.getPosition().x < 0, 'the other way round too');
});

test('a round on the pipe sets it off early, and what it washes away is the shooter\'s', () => {
  const sim = simOf(); outfall(sim, { period: 60 });
  new Mech(sim, 7, bot('walker'), 30, 18.5);
  const mech = new Mech(sim, 1, bot('walker'), -5, 18.5);
  run(sim, 1);
  assert.equal(events(sim, 'gush').length, 0);
  sim.spawn('bullet', { x: -7, y: 18, vx: -50, vy: 0, angle: Math.PI, owner: 7 });
  run(sim, 2);
  assert.equal(events(sim, 'gush').length, 1);
  assert.ok(mech.x > -3 && mech.lastHitBy === 7, `at ${mech.x}, owed to ${mech.lastHitBy}`);
});

test('a drowned pump warns, draws in what is in its water, and bites it: credited to whoever shoved it in', () => {
  const sim = simOf(8), rotor = pump(sim), mech = new Mech(sim, 1, bot('walker'), 3.2, 18.5);
  mech.lastHitBy = 7; mech.lastHitTick = sim.tick;
  new Mech(sim, 7, bot('walker'), 30, 18.5);
  const hp = mech.hp;
  let near = Infinity, woke = 0, bit = 0;
  run(sim, PUMP.off + PUMP.spin + PUMP.on, () => {
    near = Math.min(near, Math.hypot(mech.x, mech.y - 17.75));
    if (!woke && events(sim, 'pump').length) woke = sim.tick;
    if (!bit && events(sim, 'bite').length) bit = sim.tick;
  });
  assert.ok(near < 3, `drawn in to ${near.toFixed(1)} m`);
  assert.ok(woke && bit - woke >= PUMP.spin * TICK_RATE - 1, 'it winds up before it bites');
  assert.ok(mech.hp <= hp - 10 && mech.hp > hp - 75, `and lost ${(hp - mech.hp).toFixed(0)} of ${hp}`);
  assert.ok(rotor.body.getAngularVelocity() >= 0);
  const was = mech.hp;
  mech.hp = 1; mech.lastHitTick = sim.tick;
  for (const e of mech.ents) e.body.setTransform({ x: e.body.getPosition().x - mech.x + 1.9, y: e.body.getPosition().y }, 0);
  run(sim, 12, () => { mech.lastHitTick = sim.tick; });
  assert.ok(was > 0 && sim.events.some((e) => e.t === 'kill' && e.pid === 1 && e.by === 7), 'the kill is the shover\'s');
});

test('a thing fed to the pump jams it', () => {
  const sim = simOf(8), rotor = pump(sim);
  run(sim, PUMP.off + PUMP.spin + 0.2);
  assert.ok(rotor.body.getAngularVelocity() > PUMP.w * 0.9);
  const crate = sim.spawn('crateSteel', { x: 2.1, y: 17.7, vx: -4 });
  run(sim, 1);
  assert.ok(events(sim, 'jam').length && Math.abs(rotor.body.getAngularVelocity()) < 1, 'stopped');
  assert.ok(crate.gone || crate.hp < 90, 'and the thing is chewed');
});

test('a walker can leave the pump\'s water by its own legs, and one that keeps its distance is let be', () => {
  const sim = simOf(16.5); pump(sim);
  const mech = new Mech(sim, 1, bot('walker'), 3.2, 18.5);
  run(sim, 12, () => { mech.input = { buttons: BTN.RIGHT, aimX: 1, aimY: 0 }; });
  assert.ok(mech.alive && mech.x > 8, `it got to ${mech.x.toFixed(1)}`);
});

test('a live cable spits, then shocks what stands in its pool and nothing else; a raft keeps a mech out of it', () => {
  const sim = simOf(17); live(sim);
  const wet = new Mech(sim, 1, bot('walker'), 6, 18.5), dry = new Mech(sim, 2, bot('walker'), 20, 18.5);
  const a = wet.hp, b = dry.hp;
  let spat = 0, shocked = 0;
  run(sim, LIVE.period * 2 + 0.5, () => { if (!spat && events(sim, 'spit').length) spat = sim.tick; if (!shocked && events(sim, 'shock').length > 0 && spat) shocked = sim.tick; });
  assert.ok(shocked - spat >= 0.5 * TICK_RATE, 'half a second\'s warning or more');
  assert.ok(wet.hp < a && a - wet.hp < 60, `in the pool: ${(a - wet.hp).toFixed(0)}`);
  assert.equal(dry.hp, b);

  const sim2 = simOf(17); live(sim2);
  const [raft] = spawnFeature(sim2, { type: 'sumpRaft', x: 5, y: 17 });
  run(sim2, 1.5);
  const rider = new Mech(sim2, 1, bot('walker'), 5, 15.2), hp = rider.hp;
  run(sim2, 8);
  assert.ok(raft.body.getPosition().y < 18 && Math.abs(raft.body.getAngle()) < 0.5, `afloat at ${raft.body.getPosition().y.toFixed(1)}, leaning ${raft.body.getAngle().toFixed(2)}`);
  assert.ok(rider.y < 17 && rider.hp === hp, `riding dry at ${rider.y.toFixed(1)}`);
});

test('the shock is credited to whoever put the mech in the pool, and breaking the box ends it', () => {
  const sim = simOf(17), [boxed, ...run_] = live(sim), mech = new Mech(sim, 1, bot('walker'), 6, 18.5);
  new Mech(sim, 7, bot('walker'), 20, 18.5);
  run(sim, 1);
  mech.hp = 3; mech.lastHitBy = 7; mech.lastHitTick = sim.tick;
  run(sim, LIVE.period);
  assert.ok(sim.events.some((e) => e.t === 'kill' && e.pid === 1 && e.by === 7));
  const other = new Mech(sim, 2, bot('walker'), -6, 18.5);
  sim.damage(boxed, 100, 7, 'kinetic');
  run(sim, 0.1);
  assert.ok(boxed.gone && run_.every((c) => c.gone) && events(sim, 'dead').length === 1);
  const hp = other.hp;
  run(sim, LIVE.period * 2);
  assert.equal(other.hp, hp, 'dead water');
});

const ID = 'sump';
const kitOf = (s) => ({ H: s.H, floorAt: s.floorAt, h: (a, c, salt) => h3(a, c, s.seed + 1000 + salt) });

test('storm drains and spillways turn up in every few squares, and the drains are round and open', () => {
  for (const height of [3, 4, 6]) {
    const s = makeStrip(4242, { height, only: ID, footing: false }), slots = 20;
    let drains = 0, spills = 0, open = 0, all = 0;
    for (let i = 1; i <= slots; i++) {
      const w = sumpWorks(s.hall(i), kitOf(s));
      if (w.spill && w.spill.n > 1) spills++;
      for (const d of w.drains) {
        drains++;
        assert.ok(d.r >= 5);
        for (let y = d.cy - d.r; y <= d.cy + d.r; y++) for (let x = d.cx - d.r; x <= d.cx + d.r; x++) if ((x - d.cx) ** 2 + (y - d.cy) ** 2 < (d.r - 1) ** 2 && y < s.H - 1) { all++; if (pass(s.cell(x, y))) open++; }
      }
      s.forget(i * HALL_SLOT);
    }
    assert.ok(drains >= slots, `height ${height}: ${drains} drains in ${slots * HALL_SLOT} squares`);
    assert.ok(spills >= 3, `height ${height}: ${spills} spillways`);
    assert.ok(open / all > 0.93, `height ${height}: ${Math.round((open / all) * 100)}% of the drains is open`);
  }
});

test('water lies in something: over the road none of it hangs in the air', () => {
  const s = makeStrip(77, { height: 5, only: ID, footing: false });
  let hung = 0, wet = 0;
  for (let k = 1; k < 80; k++) {
    const lim = Math.max(s.road(k), s.road(k + 1));
    for (let x = k * N; x < (k + 1) * N; x++) for (let y = 2; y < lim; y++) if (s.cell(x, y) === LIQUID) { wet++; const under = s.cell(x, y + 1); if (under === AIR || under === DECK) hung++; }
    s.forget(k);
  }
  assert.ok(wet > 300 && hung === 0, `${hung} of ${wet} cells of water hang`);
});

test('its things all turn up, often enough, and the same whichever square is asked first', () => {
  const s = makeStrip(4242, { height: 4, only: ID }), n = {};
  for (let k = 0; k < 80; k++) for (const f of s.features(k)) n[f.type] = (n[f.type] || 0) + 1;
  for (const [type, least] of [['sumpOutfall', 30], ['sumpPump', 12], ['sumpLive', 8], ['sumpRaft', 20], ['sumpDrum', 20]]) assert.ok(n[type] >= least, `${n[type]} of ${type} in 80 squares`);
  const back = makeStrip(4242, { height: 4, only: ID }), want = new Map();
  for (const k of [61, 60, 24, 7]) { want.set(k, JSON.stringify(back.features(k))); assert.deepEqual([...back.column(k)], [...s.column(k)], `square ${k}`); }
  for (const [k, json] of want) assert.equal(JSON.stringify(s.features(k)), json, `square ${k}`);
});
