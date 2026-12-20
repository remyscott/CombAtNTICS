// The Scrap Reef (shared/biomes/reef.js, reef.parts.js): its ships turn up, whole, between the halls, and its things do
// their jobs: the magnet carries and drops, the anchor falls on whoever is under it, the stacks stand until they are
// knocked, the torn plating cuts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { BTN, TICK_RATE } from '../../shared/constants.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { makeStrip, N, pass, STEEL, ROCK } from '../../shared/drift.js';
import { hallSpan } from '../../shared/biomes/reef.js';
import { HALF, WARM, PULL, SLIP, ANCHOR_DMG, TEAR_DMG, CAR_HH, magnetAt } from '../../shared/biomes/reef.parts.js';

const FLOOR = 20;
const rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const simOf = (solids = []) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: [rect(-60, FLOOR, 60, FLOOR + 2), ...solids] } });
const walker = { body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] };
const hover = { ...walker, body: 'hover' };
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const pos = (e) => e.body.getPosition();
const still = (e) => Math.hypot(e.body.getLinearVelocity().x, e.body.getLinearVelocity().y) < 0.3;

// ---- the ground ----
test('the halls it lays its ships between are the strip\'s own', () => {
  const s = makeStrip(311, { only: 'reef' });
  for (let i = 0; i < 40; i++) { const h = s.hall(i); assert.deepEqual(hallSpan(311, i), [h.x0, h.x1]); }
});

test('ships are never rare: in ten squares there is plate overhead between the halls, and boxes and bridge houses on it', () => {
  for (const height of [3, 4, 5, 6]) {
    const s = makeStrip(52, { height, only: 'reef', footing: false });
    let poor = 0;
    for (let w = 0; w < 24; w++) {
      let hull = 0, house = 0;
      for (let k = w * 10; k < w * 10 + 10; k++) {
        const c = s.column(k);
        // plate two to five cells thick with air over it and under it, off the road
        for (let x = 0; x < N; x++) for (let y = 1; y < s.H - 1; y++) {
          if (pass(c[y * N + x]) || !pass(c[(y - 1) * N + x])) continue;
          let d = y; while (d < s.H - 1 && !pass(c[d * N + x])) d++;
          if (d - y <= 5 && d < s.floorAt(k * N + x) && c[y * N + x] === ROCK) hull++;
        }
        for (const m of c) if (m === STEEL) house++;
      }
      if (hull < 15 || house < 40) poor++;
    }
    assert.ok(poor <= 2, `height ${height}: ${poor} of 24 windows have hardly a ship`);
  }
});

test('its ground and its things are the same in any order, and every kind of thing turns up', () => {
  const a = makeStrip(77, { height: 4, only: 'reef' }), b = makeStrip(77, { height: 4, only: 'reef' }), seen = {};
  const at = [61, 3, 40, 18, 33, 5];
  for (let k = 0; k < 64; k++) { a.column(k); for (const f of a.features(k)) seen[f.type] = (seen[f.type] || 0) + 1; }
  for (const k of at) { assert.deepEqual(b.column(k), a.column(k)); assert.deepEqual(b.features(k), a.features(k)); }
  assert.ok(seen.reefMagnet >= 5 && seen.reefAnchor >= 15 && seen.reefStack >= 15 && seen.reefTear >= 20, JSON.stringify(seen));
});

// ---- torn plating ----
for (const rebar of [false, true]) {
  test(`${rebar ? 'rebar' : 'torn plating'} cuts whoever is driven onto it, again only after a moment, and the shover is answerable`, () => {
    const sim = simOf();
    spawnFeature(sim, { type: 'reefTear', x: 4, y: FLOOR, turn: 0, rebar });
    const mech = new Mech(sim, 1, hover, 0, FLOOR - 1), other = new Mech(sim, 2, walker, -20, FLOOR - 1.5);
    run(sim, 0.5);
    let full = mech.hp;
    assert.equal(full, mech.maxHp, 'standing off it costs nothing');
    sim.damage(mech.core, 1, 2); full = mech.hp;   // a shove from the other
    for (const e of mech.ents) e.body.setLinearVelocity({ x: 14, y: 0 });
    run(sim, 0.5);
    assert.ok(full - mech.hp >= TEAR_DMG * 0.9 && full - mech.hp <= TEAR_DMG * 1.2 + 3, `one cut: ${full - mech.hp}`);
    mech.hp = 1;
    for (const e of mech.ents) { const p = pos(e); e.body.setTransform({ x: p.x + (4 - mech.x) , y: p.y - 4 }, e.body.getAngle()); e.body.setLinearVelocity({ x: 0, y: 8 }); }
    sim.events.length = 0;
    run(sim, 1.5);
    const kill = sim.events.find((e) => e.t === 'kill');
    assert.ok(kill && kill.pid === 1 && kill.by === 2, 'the kill is the shover\'s');
    assert.ok(other.alive);
  });
}

// ---- the anchor ----
const anchorOver = (sim) => { const [shackle, ...rest] = spawnFeature(sim, { type: 'reefAnchor', x: 0, y: 0 }); return { shackle, anchor: rest[rest.length - 1] }; };
test('an anchor hangs until its shackle is shot, slips first, then falls and hurts who is under it, to the credit of who shot it', () => {
  const sim = simOf([rect(-5, -2, 5, 0)]), { shackle, anchor } = anchorOver(sim);
  const mech = new Mech(sim, 1, walker, 0, FLOOR - 1.5);
  new Mech(sim, 2, walker, 30, FLOOR - 1.5);
  run(sim, 4);
  const hung = pos(anchor).y, full = mech.hp;
  assert.ok(hung < 5 && !shackle.gone, 'it hangs');
  sim.damage(shackle, 50, 2);
  run(sim, SLIP);
  assert.ok(pos(anchor).y - hung < 1.2 && pos(anchor).y - hung > 0.1, `it slips ${(pos(anchor).y - hung).toFixed(2)} m first`);
  sim.events.length = 0;
  run(sim, 2);
  const hits = sim.events.filter((e) => e.t === 'hit' && e.pid === 1);
  assert.ok(hits.length === 1 && hits[0].by === 2, `${hits.length} hits, by ${hits[0]?.by}`);
  assert.ok(full - mech.hp > ANCHOR_DMG * 0.6 && full - mech.hp <= ANCHOR_DMG + 1, `it cost ${full - mech.hp}`);
  const after = mech.hp;
  run(sim, 4);
  assert.equal(mech.hp, after, 'and lying there it hurts nobody');
});

// ---- the stacks ----
test('a stack of crushed cars stands for as long as it is let alone, and comes down when it is knocked', () => {
  for (const seed of [0, 1, 2, 3, 27, 114, 455, 998]) for (const n of [3, 4]) {
    const sim = simOf(), cars = spawnFeature(sim, { type: 'reefStack', x: 0, y: FLOOR, n, seed });
    const top = cars[n - 1];
    run(sim, 6);
    assert.ok(Math.abs(pos(top).y - (FLOOR - CAR_HH - (n - 1) * CAR_HH * 2)) < 0.15 && still(top), `seed ${seed}: it stands, its top at ${pos(top).y}`);
    const mech = new Mech(sim, 1, hover, -4, pos(top).y);
    for (const e of mech.ents) e.body.setLinearVelocity({ x: 18, y: 0 });
    run(sim, 3);
    assert.ok(pos(top).y > FLOOR - CAR_HH * (2 * n - 1) + 0.5, `seed ${seed}: knocked, it comes down (${pos(top).y})`);
  }
});

test('a car that falls on a mech hurts, and no more than the worst thing here should', () => {
  const sim = simOf(), mech = new Mech(sim, 1, walker, 0, FLOOR - 1.5);
  run(sim, 0.5);
  const full = mech.hp;
  sim.spawn('reefCarRed', { x: 0, y: FLOOR - 16, owner: 2 });
  run(sim, 2.5);
  assert.ok(full - mech.hp >= 18 && full - mech.hp <= 36, `it cost ${full - mech.hp}`);
});

// ---- the magnet ----
const magnetOver = (sim) => spawnFeature(sim, { type: 'reefMagnet', x: 0, y: 2, x0: -7.5, x1: 7.5, y1: 11, phase: 0 });   // (the road is 9 m under its lowest, as in a hall)
test('the magnet warms before it pulls, takes a mech off the road, carries it across and drops it', () => {
  const sim = simOf(), [, head, load] = magnetOver(sim), mech = new Mech(sim, 1, walker, -5.8, FLOOR - 1.5);
  let warmed = 0, lifted = 0;
  const coils = new Set();
  run(sim, WARM - 0.1, () => { for (const e of sim.ents.values()) if (e.kind.name.startsWith('reefCoil')) coils.add(e.kind.name); warmed = Math.max(warmed, FLOOR - mech.y); });
  assert.deepEqual([...coils], ['reefCoilWarm'], 'amber first');
  assert.ok(warmed < 2.6, `and nothing pulled yet (${warmed})`);
  run(sim, PULL);
  lifted = FLOOR - mech.y;
  assert.ok(lifted > 5, `it has the mech ${lifted} m up`);
  run(sim, HALF - WARM - PULL - 1.9);
  assert.ok(mech.x > 3 && FLOOR - mech.y > 8, `and carries it over, to ${mech.x}, ${mech.y}`);
  run(sim, 1.9);
  assert.ok(FLOOR - mech.y < 4, `and drops it (${FLOOR - mech.y})`);
  assert.ok(!load.gone && Math.abs(pos(head).x - 5.8) < 0.1);
});

test('holding down breaks its hold, and it has none on glass or rubber', () => {
  const lift = (material, buttons, kind) => {
    const sim = simOf(), loadout = { ...walker, material };
    magnetOver(sim);
    const it = kind ? sim.spawn(kind, { x: -5.8, y: FLOOR - 4 }) : new Mech(sim, 1, loadout, -5.8, FLOOR - 1.5);
    let top = 0;
    run(sim, WARM + PULL, () => { if (!kind) it.input = { buttons, aimX: 1, aimY: 0 }; if (sim.tick > 70) top = Math.max(top, FLOOR - (kind ? pos(it).y : it.y)); });
    return top;
  };
  assert.ok(lift('steel', 0) > 5);
  assert.ok(lift('steel', BTN.DOWN) < 3);
  assert.ok(lift('glass', 0) < 3);
  assert.ok(lift('steel', 0, 'crateSteel') > 5);
  assert.ok(lift('steel', 0, 'tire') < 3.5);
});

test('it works both ends by turns, and its path has no jump in it', () => {
  let was = magnetAt(0);
  for (let t = 1 / 60; t < HALF * 2; t += 1 / 60) { const at = magnetAt(t); assert.ok(Math.abs(at.k - was.k) < 0.03 && Math.abs(at.drop - was.drop) < 0.06, `at ${t}`); was = at; }
  assert.ok(Math.abs(was.k) < 0.01 && was.drop > 0.99);
  assert.equal(magnetAt(WARM + 0.1).k, 0);
  assert.equal(magnetAt(HALF + WARM + 0.1).k, 1);
});
