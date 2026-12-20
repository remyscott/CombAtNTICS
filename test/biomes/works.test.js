// Foundry Works (shared/biomes/works.js, works.parts.js): how it is built, and what its ladles, stamps, gas valves and
// furnace do to what is in their way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { TICK_RATE } from '../../shared/constants.js';
import { makeStrip, BIOMES, N, STEEL, pass } from '../../shared/drift.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { STOREY, furnaceOf } from '../../shared/biomes/works.js';
import { POUR_DMG, SPILL_DMG, STAMP_DMG, STAMP_PERIOD, STAMP_GAP, FLARE_AFTER, FLARE_SECONDS, FLARE_DMG, MEND_SECONDS, MOUTH_DMG } from '../../shared/biomes/works.parts.js';

const WORKS = BIOMES.findIndex((b) => b.id === 'works'), FLOOR = 20;
const stripOf = (seed, height = 4) => makeStrip(seed, { height, only: WORKS, footing: false });
const rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const simOf = () => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: [rect(-60, FLOOR, 60, FLOOR + 2)] } });
const walker = { body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] };
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const standing = (sim, pid, x) => { const m = new Mech(sim, pid, walker, x, FLOOR - 2.5); m.invuln = 0; return m; };
const of = (sim, name) => [...sim.ents.values()].filter((e) => e.kind.name === name && !e.gone);
const ladle = (sim, o = {}) => spawnFeature(sim, { type: 'worksLadle', x: 0, y: FLOOR, x0: -10, x1: 10, rail: FLOOR - 10.5, end: 1, phase: 0, ...o }).at(-1);

// ---- the building ----
test('its road is dead level and its floors lie a storey apart, plated and flat', () => {
  const s = stripOf(5);
  for (let k = 1; k < 60; k++) assert.equal(s.road(k), s.road(0));
  const F = s.floorAt(0);
  let on = 0, all = 0;
  for (let x = 20 * N; x < 60 * N; x++) for (let y = 3; y < s.H - 2; y++) if (s.cell(x, y) === STEEL && pass(s.cell(x, y - 1))) { all++; if ((F - y) % STOREY === 0) on++; }
  assert.ok(on / all > 0.6, `${Math.round(on / all * 100)}% of its plate floors are on the level of a storey`);
});

test('a blast furnace stands in most stretches of it, its rim level with a floor, with a way round it and its mouth open', () => {
  for (const height of [3, 4, 6]) {
    const s = stripOf(77, height);
    let n = 0;
    for (let k = 0; k < 120; k++) for (const f of s.features(k)) if (f.type === 'worksMelt') {
      n++;
      const mid = Math.round(f.x / 1.5), rim = Math.round(f.box[1] / 1.5) + 3, F = s.floorAt(mid);
      assert.equal((F - rim) % STOREY, 0);
      assert.equal(s.cell(mid - 5, rim), STEEL);
      for (const side of [-7, 6]) for (let y = rim - 2; y < F; y++) assert.ok(pass(s.cell(mid + side, y)), 'a way down beside it');
    }
    assert.ok(n >= 8, `height ${height}: ${n} furnaces in 120 squares`);
  }
  // and among the others, where a stretch is five squares to nine
  const s = makeStrip(7031, { height: 4, footing: false });
  let squares = 0, n = 0;
  for (let k = 0; k < 1500; k++) { if (s.biomeAt(k).id === 'works') { squares++; n += s.features(k).filter((f) => f.type === 'worksMelt').length; } if (k % 16 === 0) s.forget(k); }
  assert.ok(n * 14 >= squares, `${n} furnaces in ${squares} squares`);
});

test('ladles, stamps and valves all turn up, and it is the same built in any order', () => {
  const s = stripOf(9), n = {}, kept = new Map();
  for (let k = 0; k < 80; k++) {
    for (const f of s.features(k)) n[f.type] = (n[f.type] || 0) + 1;
    if (k % 13 === 2) kept.set(k, [Uint8Array.from(s.column(k)), JSON.stringify(s.features(k))]);
  }
  for (const [type, least] of [['worksLadle', 12], ['worksStamps', 16], ['worksValve', 40], ['worksMelt', 5]]) assert.ok(n[type] >= least, `${n[type]} ${type}`);
  for (const [k, [cells, list]] of [...kept].reverse()) {
    const t = stripOf(9);
    assert.deepEqual(Uint8Array.from(t.column(k)), cells);
    assert.equal(JSON.stringify(t.features(k)), list);
  }
});

// ---- the ladle ----
test('a ladle pours at the end of its rail, tipping first, and burns what is under it; then it is empty for a while', () => {
  const sim = simOf(), pot = ladle(sim, { phase: 6.5 });   // (near the end it pours at, x 8)
  const mech = standing(sim, 1, 0);
  let tipped = null, poured = null, where = null;
  run(sim, 9, (i) => {
    if (tipped == null && Math.abs(pot.body.getAngle()) > 0.1) tipped = i;
    if (poured == null && of(sim, 'worksPour').length) { poured = i; where = of(sim, 'worksPour')[0].body.getPosition().x; }
  });
  assert.ok(poured - tipped >= 0.4 * TICK_RATE, `it tilts for ${(poured - tipped) / TICK_RATE} s first`);
  assert.ok(Math.abs(where - 8) < 2.5, `it pours at the end of its rail (${where})`);
  assert.equal(mech.hp, mech.maxHp, 'nobody elsewhere is burnt');
  const sim2 = simOf();
  ladle(sim2, { phase: 6.5 });
  const under = standing(sim2, 1, where);
  let empty = false;
  run(sim2, 8, () => { if (!of(sim2, 'worksCharge').length) empty = true; });
  assert.ok(under.maxHp - under.hp >= POUR_DMG && under.maxHp - under.hp <= 3 * POUR_DMG + 8 * SPILL_DMG, `it took ${under.maxHp - under.hp}`);
  assert.ok(empty, 'the pot goes dark');
  run(sim2, 5);
  assert.ok(of(sim2, 'worksCharge').length, 'and is filled again');
});

test('a ladle struck tips where it is, away from the blow, and what it burns is down to whoever struck it', () => {
  for (const from of [-1, 1]) {
    const sim = simOf(), pot = ladle(sim, { phase: 1 }), p0 = pot.body.getPosition().x;
    const foe = standing(sim, 2, p0 - from * 1);   // (the lip swings out a metre)
    standing(sim, 1, 40);
    run(sim, 0.1);
    const p = pot.body.getPosition();
    sim.spawn('bullet', { x: p.x + from * 3, y: p.y, vx: -from * 60, vy: 0, angle: from > 0 ? Math.PI : 0, owner: 1 });
    let by = null;
    run(sim, 5, () => { for (const e of sim.events) if (e.t === 'hit' && e.pid === 2 && e.e === 'fire') by = e.by; sim.events.length = 0; });
    assert.ok(foe.hp < foe.maxHp, `it pours away from the blow (${from})`);
    assert.equal(by, 1, 'and the striker did it');
    assert.equal(foe.lastHitBy, 1);
  }
});

// ---- the stamps ----
test('stamps come down one after another, the way the belt runs, lifting first', () => {
  const sim = simOf(), y0 = FLOOR - 4.75;
  spawnFeature(sim, { type: 'worksStamps', x: 0, y: FLOOR, n: 4, dir: 1, phase: 1.2 });
  const heads = of(sim, 'worksStamp').sort((a, b) => a.data.x - b.data.x), down = [null, null, null, null], up = [null, null, null, null];
  run(sim, STAMP_PERIOD * 1.5, (i) => heads.forEach((h, j) => {
    const y = h.body.getPosition().y;
    if (up[j] == null && y < y0 - 0.2) up[j] = i;
    if (up[j] != null && down[j] == null && y > y0 + 3.5) down[j] = i;
  }));
  for (let j = 0; j < 4; j++) assert.ok(down[j] - up[j] >= 0.5 * TICK_RATE, `hammer ${j} warns for ${(down[j] - up[j]) / TICK_RATE} s`);
  for (let j = 1; j < 4; j++) assert.ok(down[j] > down[j - 1], 'in turn');
  assert.equal(new Set(down).size, 4, 'never two at once');
});

test('a stamp hurts what is under it once a blow, throws it clear, breaks a crate, and credits a shove', () => {
  const sim = simOf();
  spawnFeature(sim, { type: 'worksStamps', x: 0, y: FLOOR, n: 3, dir: 1, phase: 0 });
  const mech = standing(sim, 1, -STAMP_GAP), other = standing(sim, 2, 40);
  const crate = sim.spawn('crate', { x: STAMP_GAP, y: FLOOR - 0.8 });
  mech.lastHitBy = 2; mech.lastHitTick = sim.tick;
  mech.hp = STAMP_DMG * 0.5;
  let killer = null;
  sim.onKill = (m, by) => { killer = by; };
  run(sim, STAMP_PERIOD);
  assert.equal(killer, 2, 'whoever shoved it under has the kill');
  assert.ok(crate.gone, 'the crate is matchwood');
  assert.equal(other.hp, other.maxHp);
  const sim2 = simOf();
  spawnFeature(sim2, { type: 'worksStamps', x: 0, y: FLOOR, n: 3, dir: 1, phase: 0 });
  const m2 = standing(sim2, 1, -STAMP_GAP);
  run(sim2, STAMP_PERIOD);
  assert.ok(m2.alive && m2.maxHp - m2.hp > 10 && m2.maxHp - m2.hp <= STAMP_DMG * 1.6, `a pass of the line costs ${m2.maxHp - m2.hp}`);
});

// ---- the gas valve ----
test('a gas valve does nothing until it is broken; then it hisses, and burns along its floor, in the breaker\'s name', () => {
  for (const dir of [1, -1]) {
    const sim = simOf(), [valve] = spawnFeature(sim, { type: 'worksValve', x: 0, y: FLOOR, dir });
    const foe = standing(sim, 2, dir * 5), behind = standing(sim, 3, -dir * 5);
    standing(sim, 1, 40);
    run(sim, 1);
    assert.equal(foe.hp, foe.maxHp);
    sim.damage(valve, 100, 1, 'kinetic');
    run(sim, FLARE_AFTER - 0.1);
    assert.equal(foe.hp, foe.maxHp, 'a moment to get out of the way');
    let by = null;
    run(sim, FLARE_SECONDS, () => { for (const e of sim.events) if (e.t === 'hit' && e.pid === 2) by = e.by; sim.events.length = 0; });
    assert.ok(foe.maxHp - foe.hp >= FLARE_DMG * 2, `it cost ${foe.maxHp - foe.hp}`);
    assert.equal(by, 1);
    assert.equal(behind.hp, behind.maxHp);
    const hp = foe.hp;
    run(sim, 2);
    assert.equal(foe.hp, hp, 'it burns out');
    run(sim, MEND_SECONDS);
    assert.equal(of(sim, dir > 0 ? 'worksValveR' : 'worksValveL').length, 1, 'and is mended');
    assert.equal(of(sim, 'worksBurstR').length + of(sim, 'worksBurstL').length, 0);
  }
});

// ---- the furnace ----
test('the furnace\'s mouth burns what falls in, throws it back up, credits a shove, and eats crates', () => {
  const sim = simOf();
  spawnFeature(sim, { type: 'worksMelt', x: 0, y: FLOOR });
  const mech = new Mech(sim, 1, walker, 0, FLOOR - 5), crate = sim.spawn('crate', { x: 3, y: FLOOR - 3 });
  standing(sim, 2, 40);
  mech.invuln = 0;
  let up = 0;
  run(sim, 1.2, () => { up = Math.min(up, mech.core.body.getLinearVelocity().y); });
  assert.ok(mech.maxHp - mech.hp >= MOUTH_DMG * 0.6, `it cost ${mech.maxHp - mech.hp}`);
  assert.ok(up < -8, `thrown up at ${-up} m/s`);
  let killer = null;
  sim.onKill = (m, by) => { killer = by; };
  mech.hp = 1; mech.lastHitBy = 2; mech.lastHitTick = sim.tick;
  run(sim, 4);
  assert.equal(killer, 2);
  assert.ok(crate.gone);
});

test('the furnace of a slot is one answer, whoever asks', () => {
  const s = stripOf(31), seen = [];
  const kit = { event: (n, i, span, make) => make(i), biomeAt: (k) => s.biomeAt(k), h: () => 0.4, floorAt: s.floorAt };
  for (let i = 1; i < 10; i++) seen.push(JSON.stringify(furnaceOf(s.hall(i), kit)));
  assert.deepEqual(seen, seen.map((_, i) => JSON.stringify(furnaceOf(s.hall(i + 1), kit))));
});
