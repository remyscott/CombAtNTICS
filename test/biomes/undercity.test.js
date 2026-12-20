// The Undercity (shared/biomes/undercity.js, undercity.parts.js): its railway, its tiles, and what stands in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { makeStrip, BIOMES, HEIGHTS, N, TRAIL, PLAY, AIR, DECK, STEEL, GLASS, pass } from '../../shared/drift.js';
import { KINDS } from '../../shared/kinds.js';
import { TICK_RATE } from '../../shared/constants.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { lineAt } from '../../shared/biomes/undercity.js';
import * as P from '../../shared/biomes/undercity.parts.js';

const ONLY = BIOMES.findIndex((b) => b.id === 'undercity'), CELL = 1.5, FLOOR = 20;
const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
const simOf = (solids = [], drift) => new Sim({ map: { id: 'test', ...(drift && { drift }), bounds: { x0: -90, y0: -80, x1: 90, y1: FLOOR + 2, killY: 60 }, solids: [rect(-90, FLOOR, 90, FLOOR + 2), ...solids] } });
const hover = { body: 'hover', material: 'steel', modules: [], weapons: ['none', 'none'] };
const walker = { ...hover, body: 'walker' }, rover = { ...hover, body: 'rover' };
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const pos = (ent) => ent.body.getPosition();
const said = (sim, k) => sim.events.filter((e) => e.t === 'biome' && e.b === 'undercity' && e.k === k);
const kitOf = (s) => {   // what the strip gives the hooks, as far as lineAt needs it
  const memo = new Map(), h = { H: s.H, biomeAt: s.biomeAt, road: s.road };
  return { ...h, event: (name, i, span, make) => { if (!memo.has(i)) memo.set(i, make(i)); return memo.get(i); } };
};
const train = (sim, o = {}) => spawnFeature(sim, { type: 'undercityTrain', x: -50, y: FLOOR, x1: 30, k0: 4, k1: 8, wait: P.TRAIN_WAIT - P.TRAIN_BELL - 0.5, ...o });

// ---- the ground ------------------------------------------------------------------------------------------------

test('every stretch has its railway: level track, open all the way, clear of the road, the same in any order', () => {
  for (const height of HEIGHTS) {
    const s = makeStrip(4242, { height, only: ONLY }), trains = [];
    for (let k = 0; k < 120; k++) for (const f of s.features(k)) if (f.type === 'undercityTrain') trains.push([k, f]);
    assert.ok(trains.length >= 10, `${trains.length} lines in 120 squares, ${height} high`);
    let under = 0;
    for (const [k, f] of trains) {
      const T = Math.round(f.y / CELL);
      assert.equal(k, f.k0);
      assert.ok(f.k1 - f.k0 >= 2 && f.x1 - f.x >= 40, 'a run worth taking');
      if (f.y > s.floorAt(k * N) * CELL) under++;
      for (let x = f.k0 * N; x < (f.k1 + 1) * N; x++) {
        assert.ok(s.cell(x, T) !== AIR, `no track at ${x}`);
        // (a ladder's rung may hang there: the train goes by it)
        for (const y of [T - 1, T - 2]) assert.ok(pass(s.cell(x, y)), `something on the track at ${x},${y}`);
        assert.ok(T <= s.floorAt(x) - 6 || T - 5 > s.floorAt(x), `the line meets the road at ${x}`);
      }
      const own = s.features(k).filter((g) => g.type === 'railcar' && Math.round(g.y / CELL) === T);
      assert.equal(own.length, 0, 'a trolley on the train\'s track');
    }
    assert.ok(under > 0 && under < trains.length, `${under} of ${trains.length} lines run under the road`);
    const again = makeStrip(4242, { height, only: ONLY }), [k] = trains[5];
    assert.deepEqual(Uint8Array.from(again.column(k + 1)), Uint8Array.from(s.column(k + 1)));
    assert.equal(JSON.stringify(again.features(k)), JSON.stringify(s.features(k)));
  }
});

test('in a mixed Drift a line stays inside its own stretch of the biome', () => {
  const s = makeStrip(7031, { height: 4 });
  let lines = 0, stretches = 0;
  for (let k = 0; k < 1200; k++) {
    if (s.biomeAt(k).id !== 'undercity') continue;
    if (s.biomeAt(k - 1).id !== 'undercity') stretches++;
    for (const f of s.features(k)) if (f.type === 'undercityTrain') { lines++; for (let j = f.k0 - 1; j <= f.k1 + 1; j++) assert.equal(s.biomeAt(j).id, 'undercity'); }
    if (k % 16 === 0) s.forget(k);
  }
  assert.ok(stretches >= 5 && lines / stretches > 0.8, `${lines} lines in ${stretches} stretches`);
  assert.equal(lineAt({ ...kitOf(s), h: () => 0.5 }, 0), null);
});

test('building fronts, vaults and skylights: the place is made of brick and glass, and its windows have panes', () => {
  const s = makeStrip(4242, { height: 4, only: ONLY }), n = { undercityPane: 0, undercityRail: 0, undercityVendor: 0, undercityEscalator: 0 };
  let steel = 0, glass = 0;
  for (let k = 0; k < 120; k++) {
    for (const v of s.column(k)) { if (v === STEEL) steel++; else if (v === GLASS) glass++; }
    for (const f of s.features(k)) if (f.type in n) n[f.type]++;
  }
  assert.ok(steel / 120 > 30 && glass / 120 > 0.3, `${steel / 120} cells of brick and iron a square`);
  assert.ok(n.undercityPane >= 30 && n.undercityRail >= 20 && n.undercityVendor >= 30 && n.undercityEscalator >= 20, JSON.stringify(n));
  const h = s.hall(4), y = h.top - 1;   // the crown of a terminus: a louvre between two skylights
  assert.ok(pass(s.cell(Math.floor(h.mid), y)) || s.cell(Math.floor(h.mid), y) === DECK);
});

// ---- the train -------------------------------------------------------------------------------------------------

test('the train rings before it leaves, runs to the far end, waits, and comes back', () => {
  const sim = simOf(), [cab] = train(sim);
  const x0 = pos(cab).x;
  run(sim, 0.4);
  assert.equal(said(sim, 'bell').length, 0);
  run(sim, 0.4);
  const [bell] = said(sim, 'bell');
  assert.ok(bell && bell.dir === 1 && bell.s === P.TRAIN_BELL && P.TRAIN_BELL >= 0.5);
  assert.ok(Math.abs(pos(cab).x - x0) < 0.01, 'still standing while the bell rings');
  let top = 0;
  run(sim, P.TRAIN_BELL + P.trainRun(80, 0).total + 0.3, () => { top = Math.max(top, Math.abs(cab.body.getLinearVelocity().x)); });
  assert.ok(Math.abs(pos(cab).x - x0 - 80) < 0.2, `at ${pos(cab).x - x0} m`);
  assert.ok(top > 20 && top < 23, `${top} m/s`);
  run(sim, P.TRAIN_WAIT + P.trainRun(80, 0).total + 0.2);
  assert.ok(Math.abs(pos(cab).x - x0) < 0.3, 'and back');
});

test('the train hits what is on its track: it hurts, throws, and is credited to whoever shoved the victim there', () => {
  for (const loadout of [hover, walker, rover]) {
    const sim = simOf();
    train(sim);
    const mech = new Mech(sim, 1, loadout, 0, 18.5), full = mech.hp;
    let vx = 0;
    run(sim, 6.5, () => { vx = Math.max(vx, mech.core.body.getLinearVelocity().x); });
    assert.ok(full - mech.hp > 15 && full - mech.hp < 60, `${loadout.body} lost ${full - mech.hp}`);
    assert.ok(vx > 15, `${loadout.body} was thrown at ${vx}`);
  }
  const sim = simOf(), kills = [];
  train(sim);
  const mech = new Mech(sim, 1, hover, 0, 18.5);
  sim.onKill = (m, by) => kills.push(by);
  mech.hp = 5; mech.lastHitBy = 7; mech.lastHitTick = sim.tick + 200;
  run(sim, 6);
  assert.deepEqual(kills, [7]);
});

test('a train standing or creeping in does not hurt, and a mech on its roof rides the whole way', () => {
  const sim = simOf();
  const cars = train(sim), mech = new Mech(sim, 1, walker, pos(cars[1]).x, FLOOR - P.TRAIN_TOP - 2), full = mech.hp;
  run(sim, P.TRAIN_BELL + 0.6);
  const on = mech.x - pos(cars[1]).x;
  run(sim, P.trainRun(80, 0).total + 0.5);
  assert.ok(pos(cars[1]).x > 25, 'the train got there');
  assert.ok(Math.abs(mech.x - pos(cars[1]).x - on) < 6, `it rode: ${mech.x - pos(cars[1]).x - on} m from where it stood`);
  assert.equal(mech.hp, full);
});

test('the line is shut while the sector wall stands across it, and a last train leaves the end the Scour has come to', () => {
  const drift = { k0: 0 }, sim = simOf([], drift), [cab] = train(sim), x = pos(cab).x;
  const at = (k0) => { drift.k0 = k0; run(sim, P.TRAIN_WAIT + 7); return Math.abs(pos(cab).x - x) > 1; };
  // k0 4, k1 8: the window in play is [k0 + TRAIL, k0 + TRAIL + PLAY)
  assert.equal(at(8 - TRAIL - PLAY), false, 'the far end is behind the wall');
  assert.equal(at(4 - TRAIL + 1), false, 'the near end has gone');
  assert.equal(at(4 - TRAIL), true, 'the last train');
  const there = pos(cab).x;
  run(sim, 20);
  assert.ok(there > x + 70 && Math.abs(pos(cab).x - there) < 0.1, 'and it stays at the far end');
});

// ---- the rest --------------------------------------------------------------------------------------------------

test('an escalator carries a mech and a crate up its slope and onto the ledge, or down it', () => {
  // its box: x -5.25..5.25, 6 m high, the ledge on the right
  const ledge = rect(5.25, FLOOR - P.ESC_H, 14, FLOOR);
  for (const loadout of [walker, rover]) {
    const sim = simOf([ledge]);
    spawnFeature(sim, { type: 'undercityEscalator', x: 0, y: FLOOR, left: false, up: true });
    const mech = new Mech(sim, 1, loadout, 0, FLOOR - 5.5);
    run(sim, 0.6);
    const y0 = mech.y;
    run(sim, 3);
    assert.ok(mech.x > 4 && mech.y < y0 - 1.5, `${loadout.body} was carried to ${mech.x.toFixed(1)}, ${(y0 - mech.y).toFixed(1)} m up`);
    const down = simOf([ledge]);
    spawnFeature(down, { type: 'undercityEscalator', x: 0, y: FLOOR, left: false, up: false });
    const m2 = new Mech(down, 1, loadout, 2, FLOOR - 6.5);
    run(down, 3.5);
    assert.ok(m2.x < -2.5, `${loadout.body} was carried down to ${m2.x}`);
  }
  const sim = simOf([rect(-14, FLOOR - P.ESC_H, -5.25, FLOOR)]);
  spawnFeature(sim, { type: 'undercityEscalator', x: 0, y: FLOOR, left: true, up: true });
  const crate = sim.spawn('crate', { x: 1, y: FLOOR - 4 });
  run(sim, 4);
  assert.ok(pos(crate).x < -4.5, `the crate got to ${pos(crate).x}`);
});

test('a live rail spits before it bites, bites only what touches it, and is dead for good without its feeder', () => {
  const make = () => { const sim = simOf(); const [rail, feeder] = spawnFeature(sim, { type: 'undercityRail', x: 0, y: FLOOR, feed: 3.75, phase: 0 }); return { sim, rail, feeder }; };
  const { sim } = make();
  const crate = sim.spawn('crateSteel', { x: 0, y: FLOOR - 2 }), hp = crate.hp;
  run(sim, P.RAIL_TELL - 0.1);
  assert.equal(said(sim, 'tell').length, 1);
  assert.equal(crate.hp, hp, 'the tell does not hurt');
  run(sim, P.RAIL_LIVE);
  assert.ok(said(sim, 'live').length === 1 && crate.hp < hp);
  // a mech on it is hurt, and a kill goes to whoever put it there
  for (const loadout of [walker, rover]) {
    const { sim } = make(), mech = new Mech(sim, 1, loadout, 0, FLOOR - 2.2), full = mech.hp, kills = [];
    sim.onKill = (m, by) => kills.push(by);
    run(sim, 3);
    assert.ok(full - mech.hp >= 8 && full - mech.hp <= 45, `${loadout.body} lost ${full - mech.hp}`);
    const again = make(), m = new Mech(again.sim, 1, loadout, 0, FLOOR - 2.2);
    again.sim.onKill = (v, by) => kills.push(by);
    m.hp = 3; m.lastHitBy = 5; m.lastHitTick = again.sim.tick + 60;
    run(again.sim, 3);
    assert.deepEqual(kills, [5]);
  }
  const b = make();
  b.sim.damage(b.feeder, 100, 2);
  const mech = new Mech(b.sim, 1, walker, 0, FLOOR - 2.2), full = mech.hp;
  run(b.sim, 6);
  assert.equal(mech.hp, full);
  assert.ok(said(b.sim, 'blown').length === 1 && said(b.sim, 'dead').length === 1 && !said(b.sim, 'live').length);
});

test('shop windows break at a hit; a vending machine is heavy, and bursts into cans', () => {
  const sim = simOf();
  const [pane] = spawnFeature(sim, { type: 'undercityPane', x: 10, y: FLOOR }), [vendor] = spawnFeature(sim, { type: 'undercityVendor', x: 0, y: FLOOR });
  run(sim, 1);
  assert.ok(Math.abs(vendor.body.getAngle()) < 0.05 && Math.abs(pos(vendor).x) < 0.1, 'it stands');
  sim.spawn('bullet', { x: 6, y: FLOOR - 2, vx: 90, vy: 0, owner: 9 });
  run(sim, 0.5);
  assert.ok(pane.gone, 'the pane broke');
  sim.damage(vendor, 100, 1);
  run(sim, 0.1);
  assert.equal([...sim.ents.values()].filter((e) => e.kind === KINDS.undercityCan).length, P.CANS);
  run(sim, 16);
  assert.equal([...sim.ents.values()].filter((e) => e.kind === KINDS.undercityCan).length, 0, 'the cans do not pile up');
  // one tipped off a ledge hurts what it lands on
  const s2 = simOf(), mech = new Mech(s2, 1, walker, 0, FLOOR - 2), full = mech.hp;
  run(s2, 1);
  s2.spawn('undercityVendor', { x: mech.x, y: mech.y - 9, vy: 6 });
  run(s2, 1.5);
  assert.ok(mech.hp < full, 'it lands on somebody');
});
