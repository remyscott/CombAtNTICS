// The Slagfall's own ground and things (shared/biomes/slagfall.js, slagfall.parts.js): its causeways climb in steps and
// hold slag, its slagfalls and lakes turn up often, and each thing in it does its job, shows first, and is credited.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { makeStrip, HEIGHTS, N, AIR, LIQUID, CRUMBLE, pass } from '../../shared/drift.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { FALL_TELL, FALL_POUR, FALL_DMG, HORNITO_TELL, GOB_DMG, GOBS, CRUST_BEARS, CRUST_HOLDS, CRUST_REGROWS, COLUMN_H, COLUMN_DMG } from '../../shared/biomes/slagfall.parts.js';
import { TICK_RATE } from '../../shared/constants.js';

const FLOOR = 20, rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const simOf = (liquids, floor = true) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: floor ? [rect(-60, FLOOR, 60, FLOOR + 2)] : [rect(-60, FLOOR + 3, 60, FLOOR + 5)], ...(liquids && { liquids }) } });
const loadout = { body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] };
const mechAt = (sim, pid, x, y = FLOOR - 1.6) => { const m = new Mech(sim, pid, loadout, x, y); m.invuln = 0; return m; };
const put = (mech, x, y) => { const p = mech.core.body.getPosition(), dx = x - p.x, dy = y - p.y; for (const e of mech.ents) { const q = e.body.getPosition(); e.body.setTransform({ x: q.x + dx, y: q.y + dy }, e.body.getAngle()); e.body.setLinearVelocity({ x: 0, y: 0 }); e.body.setAwake(true); } };
const run = (sim, secs, each) => { const evs = []; for (let i = 0, n = Math.round(secs * TICK_RATE); i < n; i++) { each?.(i); sim.step(); evs.push(...sim.events.splice(0).map((e) => ({ ...e, tick: sim.tick }))); } return evs; };
const live = (sim, name) => [...sim.ents.values()].filter((e) => !e.gone && e.kind.name.startsWith(name));
const strip = (height = 4, seed = 4242, footing = false) => makeStrip(seed, { height, only: 'slagfall', footing });
const hitsOn = (evs, mech) => evs.filter((e) => e.t === 'hit' && e.pid === mech.pid);

// ---- the ground ------------------------------------------------------------------------------------------------

test('slag lakes lie in the causeways, level and held in on both sides, with no slag hanging in the air', () => {
  for (const height of HEIGHTS) {
    const s = strip(height);
    let lakes = 0;
    for (let k = 4; k < 124; k++) for (let x = k * N; x < (k + 1) * N; x++) for (let y = 3; y < s.floorAt(x) - 5; y++) {
      if (s.cell(x, y) !== LIQUID) continue;
      if (s.cell(x - 1, y) !== LIQUID) {
        lakes++;
        let e = x; while (s.cell(e, y) === LIQUID) e++;
        assert.ok(!pass(s.cell(x - 1, y)) && !pass(s.cell(e, y)), `slag with no bank at ${x},${y}`);
      }
      assert.ok(s.cell(x, y + 1) === LIQUID || !pass(s.cell(x, y + 1)), `slag over nothing at ${x},${y}`);
    }
    assert.ok(lakes >= 15, `${lakes} rows of lake in 120 squares at height ${height}`);
  }
});

test('a slagfall stands in every ten squares or so (fewer under a low roof), tall, and crust, hornitos and columns turn up beside it', () => {
  for (const height of HEIGHTS) {
    const s = strip(height, 4242, true), n = {};
    let tall = 0;
    for (let k = 0; k < 120; k++) {
      for (const f of s.features(k)) { n[f.type] = (n[f.type] || 0) + 1; if (f.type === 'slagfallFall') tall += f.h; }
      if (k % 16 === 0) s.forget(k);
    }
    assert.ok(n.slagfallFall >= (height === 3 ? 6 : 10), `height ${height}: ${n.slagfallFall} slagfalls in 120 squares`);
    assert.ok(tall / n.slagfallFall >= 12, `${tall / n.slagfallFall} m a fall`);
    assert.ok(n.slagfallCrust >= 20 && n.slagfallHornito >= 20 && n.slagfallColumn >= 35, JSON.stringify(n));
  }
});

test('its floors climb in steps and its ceilings hang in pipes: more upright rock than any ramp', () => {
  const s = strip(5);
  let steps = 0, big = 0, crumble = 0;
  for (let x = 4 * N; x < 100 * N; x++) for (let y = 3; y < s.floorAt(x) - 7; y++) {
    if (s.cell(x, y) === CRUMBLE) crumble++;
    if (pass(s.cell(x, y)) || s.cell(x, y - 1) !== AIR) continue;
    if (!pass(s.cell(x + 1, y)) && s.cell(x + 1, y - 1) === AIR) continue;   // level
    steps++;
    if (pass(s.cell(x + 1, y)) ? pass(s.cell(x + 1, y + 1)) : !pass(s.cell(x + 1, y - 2))) big++;
  }
  assert.ok(steps > 100 && big / steps > 0.9, `${big} of ${steps} steps are two rows or more`);
  assert.ok(crumble > 20, `${crumble} cells of crust lip`);
});

test('the ground and what stands on it are the same whatever was asked for first', () => {
  for (const height of [3, 6]) {
    const a = strip(height, 31, true), b = strip(height, 31, true), ks = [9, 10, 11, 23, 24, 40];
    const one = ks.map((k) => [Array.from(a.column(k)), a.features(k)]), two = [...ks].reverse().map((k) => { const f = b.features(k); return [Array.from(b.column(k)), f]; }).reverse();
    assert.deepEqual(one, two);
  }
});

test('the chute over a lake is open from the spout down to the slag', () => {
  const s = strip(4);
  let falls = 0;
  for (let k = 0; k < 90; k++) for (const f of s.features(k)) if (f.type === 'slagfallFall') {
    falls++;
    const xa = Math.round(f.box[0] / 1.5), y0 = Math.round(f.y / 1.5), y1 = Math.round((f.y + f.h) / 1.5);
    for (const x of [xa, xa + 1]) {
      assert.ok(!pass(s.cell(x, y0 - 1)), 'a spout hung from nothing');
      for (let y = y0; y < y1; y++) assert.equal(s.cell(x, y), AIR);
      assert.equal(s.cell(x, y1), LIQUID);
    }
  }
  assert.ok(falls >= 5);
});

// ---- the slagfall ----------------------------------------------------------------------------------------------

const fall = (sim, o = {}) => spawnFeature(sim, { type: 'slagfallFall', x: 0, y: 2, h: 18, period: 9, phase: 0, ...o })[0];

test('a slagfall dribbles before it pours, burns what is in it, and stops', () => {
  const sim = simOf(), mech = mechAt(sim, 1, 0);
  fall(sim);
  const hp = mech.hp, evs = run(sim, 8);
  const dribble = evs.find((e) => e.k === 'dribble'), pour = evs.find((e) => e.k === 'pour');
  assert.ok(dribble && pour && Math.abs((pour.tick - dribble.tick) / TICK_RATE - FALL_TELL) < 0.05, 'the tell comes first');
  const hits = hitsOn(evs, mech);
  assert.ok(hits.length >= 3 && hits[0].tick >= pour.tick, `${hits.length} burns, none before the pour`);
  assert.ok(hits.at(-1).tick <= pour.tick + (FALL_POUR + 0.1) * TICK_RATE, 'and none after it');
  assert.ok(hits.every((h) => h.d <= FALL_DMG + 0.01 && h.e === 'fire') && mech.hp < hp);
  assert.equal(live(sim, 'slagfallPour').length + live(sim, 'slagfallThread').length, 0, 'the stream is gone');
  const aside = simOf(), other = mechAt(aside, 1, 4);
  fall(aside);
  const was = other.hp;
  run(aside, 8);
  assert.equal(other.hp, was, 'beside it is safe');
});

test('a slagfall\'s stream runs the whole way down, whatever its height', () => {
  for (const h of [9, 18, 22.5, 34.5]) {
    const sim = simOf();
    fall(sim, { y: FLOOR - h, h });
    run(sim, 0.6 + FALL_TELL + 0.2);
    const parts = live(sim, 'slagfallPour').map((e) => [e.body.getPosition().y, Number(e.kind.name.slice(12)) * 0.75]).sort((a, b) => a[0] - b[0]);
    assert.ok(Math.abs(parts[0][0] - parts[0][1] - (FLOOR - h)) < 0.01 && Math.abs(parts.at(-1)[0] + parts.at(-1)[1] - FLOOR) < 0.01);
    for (let i = 1; i < parts.length; i++) assert.ok(Math.abs(parts[i][0] - parts[i][1] - parts[i - 1][0] - parts[i - 1][1]) < 0.01, 'no gap in it');
  }
});

test('a round into the spout sets the slagfall off, and what it kills then is the gunner\'s', () => {
  const sim = simOf(), mech = mechAt(sim, 1, 0), kills = [];
  mechAt(sim, 2, 30);
  sim.onKill = (m, by) => kills.push([m.pid, by]);
  fall(sim, { phase: 3.5 });
  run(sim, 0.5);
  mech.hp = 10;
  sim.spawn('bullet', { x: -6, y: 2.4, vx: 60, vy: 0, owner: 2 });
  const evs = run(sim, FALL_TELL + 0.6);
  assert.ok(evs.some((e) => e.k === 'pour'), 'it pours at once');
  assert.deepEqual(kills, [[1, 2]]);
});

test('whoever knocked a mech into a slagfall is credited with it', () => {
  const sim = simOf(), mech = mechAt(sim, 1, 0), kills = [];
  mechAt(sim, 2, 30);
  sim.onKill = (m, by) => kills.push([m.pid, by]);
  fall(sim);
  run(sim, 0.3);
  mech.hp = 12; sim.damage(mech.core, 1, 2);
  run(sim, 3);
  assert.deepEqual(kills, [[1, 2]]);
});

// ---- the hornito -----------------------------------------------------------------------------------------------

const hornito = (sim, o = {}) => spawnFeature(sim, { type: 'slagfallHornito', x: 0, y: FLOOR, period: 7, phase: 0, ...o })[0];

test('a hornito swells, then lobs gobs that land within its danger and burn what they hit', () => {
  const sim = simOf();
  hornito(sim);
  let far = 0, high = 0;
  const evs = run(sim, 5, () => { for (const g of live(sim, 'slagfallGob')) { const p = g.body.getPosition(); far = Math.max(far, Math.abs(p.x)); high = Math.max(high, FLOOR - p.y); } });
  const swell = evs.find((e) => e.k === 'swell'), lob = evs.find((e) => e.k === 'lob');
  assert.ok(Math.abs((lob.tick - swell.tick) / TICK_RATE - HORNITO_TELL) < 0.05);
  assert.equal(evs.filter((e) => e.k === 'burst').length, GOBS, 'every gob bursts where it lands');
  assert.ok(far > 2 && far <= 5.25 && high > 4 && high <= 7.6, `out to ${far} m, up to ${high} m`);
  assert.equal(live(sim, 'slagfallGob').length, 0);
  run(sim, 2);
  assert.equal(live(sim, 'slagfallSplash').length, 0, 'the splashes set');
});

test('a gob burns the mech it lands on once, and a splash burns whoever stands in it', () => {
  const sim = simOf(), mech = mechAt(sim, 1, 0);
  run(sim, 0.5);
  const p = mech.core.body.getPosition();
  sim.spawn('slagfallGob', { x: p.x, y: p.y - 4, vy: 6, data: { by: 2 } });
  const hits = hitsOn(run(sim, 1), mech);
  assert.equal(hits.length, 1);
  // (less the body's own share: a walker standing on the ground is planted, bodies/momentum.js)
  assert.ok(Math.abs(hits[0].d - GOB_DMG * (mech.mat.taken.energy ?? 1) * (mech.body.damageScale?.('energy', 2) ?? 1)) < 0.5 && hits[0].by === 2, JSON.stringify(hits));
  sim.spawn('slagfallSplash', { x: mech.x, y: FLOOR - 0.1 });
  assert.ok(hitsOn(run(sim, 1.2), mech).length >= 2);
});

test('struck, a hornito goes off early, in the striker\'s name; again only after a rest', () => {
  const sim = simOf();
  mechAt(sim, 2, 30);
  hornito(sim, { phase: 5.5, period: 9 });
  run(sim, 0.2);
  const shoot = () => sim.spawn('bullet', { x: -6, y: FLOOR - 1, vx: 60, vy: 0, owner: 2 });
  shoot();
  let owners = new Set();
  const evs = run(sim, HORNITO_TELL + 0.4, () => { for (const g of live(sim, 'slagfallGob')) owners.add(g.data.by); });
  assert.ok(evs.some((e) => e.k === 'lob'));
  assert.deepEqual([...owners], [2]);
  shoot();
  assert.ok(!run(sim, 1).some((e) => e.k === 'swell'), 'not straight away again');
});

// ---- the crust -------------------------------------------------------------------------------------------------

test('crust holds a mech passing over, cracks under one that stays, drops it in the slag, and skins over again', () => {
  const sim = simOf([{ x0: -6, y0: FLOOR, x1: 6, y1: FLOOR + 3, kind: 'slag' }], false), mech = mechAt(sim, 1, 0, FLOOR - 1.8);
  assert.equal(spawnFeature(sim, { type: 'slagfallCrust', x: -6, y: FLOOR, n: 4 }).length, 4);
  let first = null, gone = null;
  const evs = run(sim, 3, () => {
    if (!first && mech.y > FLOOR - 1.7 && Math.abs(mech.core.body.getLinearVelocity().y) < 0.5) first = sim.tick;
    if (!gone && mech.y > FLOOR) gone = sim.tick;
  });
  const crack = evs.find((e) => e.k === 'crack');
  assert.ok(crack && gone && gone - crack.tick >= CRUST_HOLDS * TICK_RATE, 'it shows before it goes');
  assert.ok(CRUST_BEARS + CRUST_HOLDS >= 0.8);
  assert.ok(hitsOn(evs, mech).length > 0, 'and the slag under it burns');
  assert.ok(live(sim, 'slagfallCrust').length < 4);
  put(mech, 20, FLOOR - 3);
  run(sim, CRUST_REGROWS + 1.5);
  assert.equal(live(sim, 'slagfallCrust').length, 4, 'it has grown back');
});

test('a blow breaks crust at once', () => {
  const sim = simOf(), [c] = spawnFeature(sim, { type: 'slagfallCrust', x: -1.5, y: 10, n: 1 });
  sim.damage(c, 60, 2);
  run(sim, 0.1);
  assert.ok(c.gone && live(sim, 'slagfallSkin').length === 1);
});

// ---- the column ------------------------------------------------------------------------------------------------

test('a broken column comes down away from whoever broke it, crushes what is there once, in their name, and lies there', () => {
  const sim = simOf(), by = mechAt(sim, 2, -4), under = mechAt(sim, 1, 4.6);
  const [col] = spawnFeature(sim, { type: 'slagfallColumn', x: 0, y: FLOOR, dir: -1 });
  run(sim, 0.5);
  assert.ok(Math.abs(col.body.getPosition().y - (FLOOR - COLUMN_H / 2)) < 0.01, 'it stands until it is broken');
  const hp = by.hp;
  sim.damage(col, 200, 2);
  const evs = run(sim, 4), hits = hitsOn(evs, under);
  assert.ok(hits.length >= 1 && hits.length <= 2 && hits[0].by === 2, JSON.stringify(hits));
  assert.ok(hits[0].d >= 15 && hits[0].d <= COLUMN_DMG + 0.01, `${hits[0].d} damage`);
  assert.equal(by.hp, hp, 'the one behind it is not touched');
  const log = live(sim, 'slagfallColumnDown')[0], a = Math.abs(log.body.getAngle());
  assert.ok(a > 0.9 && log.body.getLinearVelocity().length() < 0.5, `it lies down (${a})`);
  sim.damage(log, 999, 2);
  run(sim, 0.1);
  assert.equal(live(sim, 'slagfallDrum').length, 3, 'and breaks up into its drums');
});
