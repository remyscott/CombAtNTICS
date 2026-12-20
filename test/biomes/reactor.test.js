// The Reactor Hall (shared/biomes/reactor.js, reactor.parts.js): its vessels, its trunks, and each of its things at work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { makeStrip, N, AIR, LIQUID, GRATE, STEEL, DECK, ROCK, pass, open } from '../../shared/drift.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { vesselOf } from '../../shared/biomes/reactor.js';
import { ROD_PERIOD, ROD_FALL, ROD_DROP, rodAt, rodTime, CORE_HP, CORE_FUSE, CORE_RING, CORE_SWEEP, CORE_REST, ARC_PERIOD, RING_SPEED, SLUG_FUSE } from '../../shared/biomes/reactor.parts.js';

const FLOOR = 20, TICK = 60;
const rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const simOf = (...solids) => new Sim({ map: { id: 't', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: [rect(-60, FLOOR, 60, FLOOR + 2), ...solids] } });
const hover = { body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] };
const run = (sim, s, each) => { for (let i = 0; i < Math.round(s * TICK); i++) { each?.(i); sim.step(); } };
const put = (mech, x, y) => { for (const e of mech.ents) { e.body.setTransform({ x, y }, 0); e.body.setLinearVelocity({ x: 0, y: 0 }); } };
const events = (sim, k) => sim.events.filter((e) => e.t === 'biome' && e.k === k);
const strip = (o = {}) => makeStrip(4242, { only: 'reactor', footing: false, ...o });

test('two halls in three are a containment vessel: round, its core hung clear in the middle, the sump under the road', () => {
  for (const height of [3, 4, 6]) {
    const s = strip({ height });
    let vessels = 0;
    for (let i = 1; i < 31; i++) {
      const g = s.hall(i), v = vesselOf(g);
      if (!v) continue;
      vessels++;
      let inside = 0, clear = 0, sump = 0;
      for (let y = v.cy - v.R; y < v.cy + v.R; y++) for (let x = v.cx - v.R; x < v.cx + v.R; x++) {
        if (Math.hypot(x + 0.5 - v.cx, y + 0.5 - v.cy) > v.R - 0.5) continue;
        const m = s.cell(x, y);
        inside++;
        if (pass(m)) clear++;
        if (m === LIQUID) sump++;
      }
      assert.ok(clear / inside > 0.8, `vessel ${i} is ${(100 * clear / inside).toFixed()}% clear`);
      if (v.R >= 14) assert.ok(sump > 4, `vessel ${i} has ${sump} cells of coolant in its sump`);
      assert.equal(s.cell(v.cx, v.cy - 4), STEEL, 'the stalk');
      for (const d of [-9, 8]) if (s.floorAt(v.cx + d) - 5 > v.cy + 3) assert.equal(s.cell(v.cx + d, v.cy + 3), GRATE, `vessel ${i}: the lower gallery, both sides`);
      // (the two halves are the same: what is open on one side of the core is open on the other)
      for (let d = 0; d < v.R - 2; d++) assert.equal(s.cell(v.cx + d, v.cy), s.cell(v.cx - 1 - d, v.cy));
      s.forget(i * 6);
    }
    assert.ok(vessels >= 15, `${vessels} vessels in 30 halls, height ${height}`);
  }
});

test('coolant lies in whole basins: nothing but more coolant or something solid beside it and under it', () => {
  const s = strip({ height: 5 });
  let wet = 0, leaks = 0;
  for (let k = 5; k < 65; k++) {
    for (let x = k * N; x < (k + 1) * N; x++) for (let y = 2; y < s.H - 1; y++) {
      if (s.cell(x, y) !== LIQUID) continue;
      wet++;
      if ([[x - 1, y], [x + 1, y], [x, y + 1]].some(([a, b]) => s.cell(a, b) === AIR)) leaks++;
    }
    s.forget(k);
  }
  assert.ok(wet > 600 && leaks / wet < 0.01, `${leaks} of ${wet} cells of coolant stand against air`);
});

test('what stands in it turns up often enough, and is the same asked in any order', () => {
  const s = makeStrip(77, { only: 'reactor', height: 5 }), n = {}, lists = [];
  for (let k = 0; k < 60; k++) { const l = s.features(k); lists.push(JSON.stringify(l)); for (const f of l) n[f.kind || f.type] = (n[f.kind || f.type] || 0) + 1; }
  assert.ok(n.reactorCore >= 4 && n.reactorRod >= 4 * n.reactorCore, `${n.reactorCore} cores, ${n.reactorRod} rods`);
  assert.ok(n.reactorArc >= 20 && n.reactorRing >= 8 && n.reactorCask >= 20, JSON.stringify(n));
  const back = makeStrip(77, { only: 'reactor', height: 5 });
  for (const k of [51, 3, 28, 12]) assert.equal(JSON.stringify(back.features(k)), lists[k]);
});

const ROD = { type: 'reactorRod', x: 0, y: 0, drop: 12, phase: 0 };
test('a control rod keeps to its timetable, warns, and hurts what is under it as it falls: the shover is credited', () => {
  assert.equal(rodAt(0, 12), 0);
  assert.equal(rodAt(ROD_FALL + ROD_DROP + 0.1, 12), 12);
  assert.ok(Math.abs(rodAt(ROD_PERIOD - 1e-6, 12)) < 0.01);
  for (const y of [9, 16]) {   // high in its way, and near the end of it
    const sim = simOf(), [rod] = spawnFeature(sim, ROD), mech = new Mech(sim, 1, hover, 0, y);
    mech.lastHitBy = 2; mech.lastHitTick = 0;
    const full = mech.hp;
    let by = null;
    run(sim, ROD_PERIOD - 0.1, () => {
      const t = rodTime(sim.tick + 1, 0);
      if (t < ROD_FALL - 0.05) { put(mech, 0, y); assert.equal(mech.hp, full, 'it hurts nobody before it falls'); } else mech.lastHitTick = sim.tick;
      assert.ok(Math.abs(rod.body.getPosition().x) < 1e-6);
    });
    assert.ok(full - mech.hp > 12 && full - mech.hp < 45, `it took ${(full - mech.hp).toFixed(1)}`);
    mech.hp = 1; mech.lastHitBy = 2;
    sim.onKill = (m, killer) => { by = killer; };
    run(sim, ROD_PERIOD * 1.2, () => { if (mech.alive) { mech.lastHitTick = sim.tick; if (rodTime(sim.tick + 1, 0) < ROD_FALL - 0.05) put(mech, 0, y); } });
    assert.equal(by, 2, 'the kill is the shover\'s');
  }
});

test('the core: quiet until its casing is shot off, then three seconds, then a ring of heat that is the shooter\'s', () => {
  const sim = simOf(), core = spawnFeature(sim, { type: 'reactorCore', x: 0, y: 0 })[0];
  const near = new Mech(sim, 1, hover, 6, 0), far = new Mech(sim, 2, hover, CORE_RING + 4, 0), by = new Mech(sim, 3, hover, -40, 0);
  const hold = () => { put(near, 6, 0); put(far, CORE_RING + 4, 0); };
  const hp = near.hp;
  run(sim, 4, hold);
  assert.ok(near.hp === hp && !core.gone, 'nothing happens by itself');
  sim.damage(core, CORE_HP + 5, 3, 'kinetic');
  assert.equal(events(sim, 'critical').length, 1);
  run(sim, CORE_FUSE - 0.1, hold);
  assert.equal(near.hp, hp, 'a warning first');
  run(sim, CORE_SWEEP + 0.3);
  assert.ok(hp - near.hp > 20 && hp - near.hp < 60, `it took ${(hp - near.hp).toFixed(1)}`);
  assert.equal(near.lastHitBy, 3);
  assert.ok(near.core.body.getPosition().x > 6.5, 'thrown outward');
  assert.ok(far.hp === far.maxHp && by.hp === by.maxHp, 'and no further than its reach');
  put(near, 30, 0);
  run(sim, CORE_REST + 1);
  assert.ok([...sim.ents.values()].some((e) => e.kind.name === 'reactorCore' && !e.gone), 'a new casing closes on it');
});

test('a wall between stops the ring', () => {
  const sim = simOf(rect(4, -6, 4.6, 6)), core = spawnFeature(sim, { type: 'reactorCore', x: 0, y: 0 })[0], mech = new Mech(sim, 1, hover, 6.5, 0);
  sim.damage(core, CORE_HP + 5, 3);
  run(sim, CORE_FUSE + CORE_SWEEP + 0.3, () => put(mech, 6.5, 0));
  assert.equal(mech.hp, mech.maxHp);
});

const GAP = { type: 'reactorArc', x: 0, y: 10, x2: 0, y2: FLOOR, phase: 0 };
test('the arc strikes once a cycle, grounds in the first thing it meets, and stops for good with an electrode gone', () => {
  const sim = simOf(), [a, b] = spawnFeature(sim, GAP), mech = new Mech(sim, 1, hover, 0, 16);
  mech.lastHitBy = 2;
  run(sim, ARC_PERIOD - 0.5, () => put(mech, 0, 16));
  assert.equal(mech.hp, mech.maxHp, 'it charges first');
  run(sim, 0.4, () => put(mech, 0, 16));
  const lost = mech.maxHp - mech.hp;
  assert.ok(lost > 8 && lost < 30, `it took ${lost.toFixed(1)}`);
  assert.ok(events(sim, 'arc').length >= 2);
  // a crate in the gap above shelters it
  const s2 = simOf(), m2 = new Mech(s2, 1, hover, 0, 17);
  spawnFeature(s2, GAP);
  const crate = s2.spawn('crateSteel', { x: 0, y: 13.5 });
  run(s2, ARC_PERIOD, () => { put(m2, 0, 17); if (!crate.gone) { crate.body.setTransform({ x: 0, y: 13.5 }, 0); crate.body.setLinearVelocity({ x: 0, y: 0 }); } });
  assert.equal(m2.hp, m2.maxHp, 'sheltered');
  assert.ok(crate.hp < crate.maxHp, 'and the crate took it');
  // the last one to hit a mech is credited with what the arc finishes
  let by = null;
  sim.onKill = (m, killer) => { by = killer; };
  mech.hp = 1;
  run(sim, ARC_PERIOD, () => { if (mech.alive) { mech.lastHitTick = sim.tick; put(mech, 0, 16); } });
  assert.equal(by, 2);
  sim.damage(b, 999, 1);
  sim.events.length = 0;
  run(sim, ARC_PERIOD * 2);
  assert.ok(!a.gone && events(sim, 'arc').length === 0, 'broken');
});

test('the accelerator throws a mech and a crate on the way they were going, either way, and hurts neither', () => {
  for (const dir of [1, -1]) {
    const sim = simOf();
    spawnFeature(sim, { type: 'reactorRing', x: 0, y: FLOOR - 3.75 });
    const crate = sim.spawn('crate', { x: -3 * dir, y: FLOOR - 3, vx: 9 * dir }), mech = new Mech(sim, 1, hover, -4 * dir, FLOOR - 6);
    for (const e of mech.ents) e.body.setLinearVelocity({ x: 8 * dir, y: -2 });
    let fast = 0, quick = 0;
    run(sim, 1, () => { fast = Math.max(fast, crate.body.getLinearVelocity().x * dir); quick = Math.max(quick, mech.core.body.getLinearVelocity().x * dir); });
    assert.ok(fast > RING_SPEED * 0.9 && quick > RING_SPEED * 0.8, `crate ${fast.toFixed(1)}, mech ${quick.toFixed(1)}`);
    assert.ok(events(sim, 'ring').length >= 2);
  }
  const sim = simOf();
  spawnFeature(sim, { type: 'reactorRing', x: 0, y: FLOOR - 3.75 });
  const still = sim.spawn('crate', { x: 0, y: FLOOR - 0.8 });
  run(sim, 2);
  assert.ok(Math.abs(still.body.getPosition().x) < 0.1, 'what stands in it is left alone');
});

test('a broken cask leaves a slug that goes off a moment later, for whoever broke it', () => {
  const sim = simOf(), [cask] = spawnFeature(sim, { type: 'prop', kind: 'reactorCask', x: 0, y: FLOOR }), mech = new Mech(sim, 1, hover, 2, FLOOR - 1.5);
  new Mech(sim, 3, hover, -30, 10);
  run(sim, 1, () => put(mech, 2, FLOOR - 1.5));
  assert.ok(Math.abs(cask.body.getPosition().y - (FLOOR - 0.7)) < 0.1, 'it stands on the floor');
  const hp = mech.hp;
  sim.damage(cask, 99, 3);
  run(sim, SLUG_FUSE - 0.1, () => put(mech, 2, FLOOR - 1.5));
  assert.equal(mech.hp, hp, 'time to get clear');
  run(sim, 0.3, () => put(mech, 2, FLOOR - 1.5));
  assert.ok(hp - mech.hp > 5 && hp - mech.hp < 40, `it took ${(hp - mech.hp).toFixed(1)}`);
  assert.equal(mech.lastHitBy, 3);
});

test('the road through it is open from end to end and floored', () => {
  const s = strip({ height: 3 });
  for (let x = 0; x < 60 * N; x++) { const fl = s.floorAt(x); assert.ok(!open(s.cell(x, fl)) && [ROCK, STEEL, DECK, GRATE].includes(s.cell(x, fl))); for (let j = 1; j < 5; j++) assert.ok(pass(s.cell(x, fl - j))); }
});
