// The Daylight's own ground and things (shared/biomes/daylight.js, daylight.parts.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStrip, AIR, DECK, ROCK, N, HEIGHTS, pass } from '../../shared/drift.js';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { CELL } from '../../shared/cavern.js';
import { TICK_RATE } from '../../shared/constants.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { TELL, LIVE, ROD_H, BOLT_DMG, ARC_DMG, REACH, GUST_TELL, GUST_BLOW, gustAt, FELL_DMG } from '../../shared/biomes/daylight.parts.js';

const FLOOR = 20, rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
const simOf = (solids = null) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: solids || [rect(-60, FLOOR, 60, FLOOR + 2)] } });
const load = (body) => ({ body, material: 'steel', modules: [], weapons: ['none', 'none'] });
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const named = (sim, name) => [...sim.ents.values()].filter((e) => e.kind.name === name && !e.gone);
const hold = (mech, x, y) => { for (const e of mech.ents) { const p = e.body.getPosition(), c = mech.core.body.getPosition(); e.body.setTransform({ x: x + p.x - c.x, y: y + p.y - c.y }, e.body.getAngle()); e.body.setLinearVelocity({ x: 0, y: 0 }); } };
const ready = (sim, x, y, pid = 1, body = 'hover') => { const m = new Mech(sim, pid, load(body), x, y); m.invuln = 0; return m; };
const PERIOD = 6, rod = (sim, x = 0) => spawnFeature(sim, { type: 'daylightRod', x, y: FLOOR, period: PERIOD, phase: 0 })[0];
const biomeEvents = (sim, k) => sim.events.filter((e) => e.t === 'biome' && e.k === k);

// ---- the ground ----
for (const height of HEIGHTS) test(`height ${height}: buttes, arches and stacks stand up into an open sky, and bridges join them`, () => {
  const s = makeStrip(77, { height, only: 'daylight' });
  let bridges = 0, rods = 0, trees = 0, gusts = 0, arches = 0, canyon = 0, sky = 0;
  const squares = 120;
  for (let k = 0; k < squares; k++) {
    const c = s.column(k);
    for (const f of s.features(k)) {
      if (f.type === 'daylightBridge') {
        bridges++;
        const y = Math.round(f.y / CELL), a = Math.round(f.x / CELL), b = Math.round(f.x1 / CELL);
        assert.ok(b - a >= 6 && b - a <= 9, 'a gap a bridge spans');
        assert.ok(!pass(s.cell(a - 1, y)) && !pass(s.cell(b, y)), 'a rim at both ends');
        for (let x = a; x < b; x++) assert.equal(s.cell(x, y), AIR);
      }
      if (f.type === 'daylightRod') { rods++; for (let y = 1; y < Math.round(f.y / CELL); y++) assert.equal(s.cell(Math.floor(f.x / CELL), y), AIR, 'a rod stands under open sky'); }
      if (f.type === 'daylightTree') trees++;
      if (f.type === 'daylightGust') gusts++;
    }
    for (let x = 0; x < N; x++) {
      const X = k * N + x, fl = s.floorAt(X);
      if (c[2 * N + x] === AIR) sky++;
      if (s.cell(X, fl) === DECK) canyon++;
      // rock over more than the road's own headroom
      let y = fl - 1; while (y > 0 && pass(c[y * N + x])) y--;
      if (y > 0 && fl - y > 8 && c[y * N + x] === ROCK) arches++;
    }
    if (k % 16 === 0) s.forget(k);
  }
  assert.ok(sky / (squares * N) > 0.98, 'the sky is open');
  assert.ok(bridges >= squares / 10, `${bridges} rope bridges in ${squares} squares`);
  assert.ok(arches / (squares * N) > 0.15, `${arches} columns of arch`);
  assert.ok(canyon / (squares * N) > 0.03, `${canyon} columns of road on a bridge`);
  assert.ok(rods >= squares / 7 && trees >= squares / 3 && gusts >= squares / 6, `${rods} rods, ${trees} trees, ${gusts} masts`);
});

test('the ground and what stands on it are the same in any order', () => {
  const a = makeStrip(31, { height: 5, only: 'daylight' }), b = makeStrip(31, { height: 5, only: 'daylight' });
  const ks = [3, 17, 18, 24, 41], want = new Map(ks.map((k) => [k, [Uint8Array.from(a.column(k)), JSON.stringify(a.features(k))]]));
  for (const k of [...ks].reverse()) { assert.deepEqual(Uint8Array.from(b.column(k)), want.get(k)[0]); assert.equal(JSON.stringify(b.features(k)), want.get(k)[1]); }
});

// ---- lightning ----
test('a rod draws the bolt, after a tell, and it jumps to who stands by it but not to who stands off', () => {
  const sim = simOf(); rod(sim);
  const by = ready(sim, 1.6, FLOOR - 2), off = ready(sim, 9, FLOOR - 2, 2), b0 = by.hp, o0 = off.hp;
  run(sim, PERIOD - TELL - 0.1, () => hold(by, 1.6, FLOOR - 2));
  assert.equal(named(sim, 'daylightCorona').length, 0);
  run(sim, 0.5, () => hold(by, 1.6, FLOOR - 2));
  assert.equal(named(sim, 'daylightCorona').length, 1, 'the glow on the tip is there to see');
  assert.ok(biomeEvents(sim, 'tell').length >= 1);
  assert.ok(named(sim, 'daylightCorona')[0].body.getPosition().y < FLOOR - ROD_H + 0.5);
  assert.equal(by.hp, b0, 'and nothing hurts yet');
  run(sim, TELL - 0.3, () => hold(by, 1.6, FLOOR - 2));
  assert.equal(biomeEvents(sim, 'bolt').length, 1);
  assert.ok(b0 - by.hp >= ARC_DMG * 0.5 && b0 - by.hp <= ARC_DMG * 1.5, `the one by the rod lost ${b0 - by.hp}`);
  assert.equal(off.hp, o0);
  run(sim, LIVE + 0.5);
  assert.equal(named(sim, 'daylightCorona').length, 0, 'and it dies away');
});

test('who flies higher than the rod is struck instead; dropping under the tip gives it back to the rod', () => {
  for (const ducks of [false, true]) {
    const sim = simOf(), high = FLOOR - ROD_H - 5; rod(sim);
    const m = ready(sim, 8, high), h0 = m.hp;
    m.lastHitBy = 9; m.lastHitTick = 0;
    run(sim, PERIOD + 0.2, (i) => { m.lastHitTick = sim.tick; hold(m, 8, ducks && i > (PERIOD - 0.4) * TICK_RATE ? FLOOR - 3 : high); });
    if (ducks) assert.equal(m.hp, h0); else assert.ok(h0 - m.hp >= BOLT_DMG * 0.5, `struck for ${h0 - m.hp}`);
    assert.ok(biomeEvents(sim, 'tell').some((e) => e.pid === 1), 'it is told');
  }
  // under rock it is safe, and so is who has only just come up
  const sim = simOf([rect(-60, FLOOR, 60, FLOOR + 2), rect(4, 2, 12, 4)]); rod(sim);
  const m = ready(sim, 8, 6), late = ready(sim, -8, FLOOR - 2, 2), h0 = m.hp, l0 = late.hp;
  run(sim, PERIOD + 0.2, (i) => { hold(m, 8, 6); if (i > (PERIOD - 0.5) * TICK_RATE) hold(late, -8, 8); });
  assert.equal(m.hp, h0); assert.equal(late.hp, l0);
});

test('a kill by lightning goes to whoever put them there', () => {
  const sim = simOf(); let killer = null; rod(sim);
  const m = ready(sim, 1.6, FLOOR - 2);
  sim.onKill = (_, by) => { killer = by; };
  run(sim, PERIOD + 0.2, () => { if (!m.alive) return; hold(m, 1.6, FLOOR - 2); m.hp = Math.min(m.hp, 5); m.lastHitBy = 7; m.lastHitTick = sim.tick; });
  assert.equal(killer, 7);
});

test('a live rod burns at a touch, goes off if it is broken, and what is left of one draws nothing away from a mech', () => {
  const sim = simOf(), r = rod(sim);
  run(sim, PERIOD + 0.2);
  const m = ready(sim, 4, FLOOR - 3), h0 = m.hp;
  assert.ok(r.data.live);
  sim.damage(r, 999, 3);
  assert.ok(r.gone && m.hp < h0, 'the burst reaches whoever is near');
  assert.equal(named(sim, 'daylightStump').length, 1);
  const cold = simOf(), q = rod(cold), n = ready(cold, 4, FLOOR - 3), n0 = n.hp;
  cold.damage(q, 999, 3);
  assert.equal(n.hp, n0, 'a cold one only breaks');
  run(cold, PERIOD + 0.2, () => hold(n, 4, FLOOR - 3));
  assert.ok(n.hp < n0, 'and the next bolt is for the highest thing up there');
});

test('with the rod gone and nobody up there, a tree takes the bolt and burns or falls', () => {
  const sim = simOf(), r = rod(sim);
  const [tree] = spawnFeature(sim, { type: 'daylightTree', x: 6, y: FLOOR, lean: 1 });
  sim.damage(r, 999);
  const h0 = tree.hp;
  run(sim, PERIOD + 0.1);
  assert.ok(tree.gone || tree.hp < h0);
});

// ---- wind ----
test('a gust carries a flier and light things along, leans on who stands, and leaves the lee of a rock alone', () => {
  const feature = { type: 'daylightGust', x: 0, y: FLOOR, x0: -25, x1: 25, up: 16, down: 3, dir: 1, period: 10, phase: 0 };
  const sim = simOf([rect(-60, FLOOR, 60, FLOOR + 2), rect(-22, FLOOR - 4, -20, FLOOR)]), still = simOf();
  spawnFeature(sim, feature);
  const puff = sim.spawn('puffball', { x: -10, y: FLOOR - 10 }), calm = still.spawn('puffball', { x: -10, y: FLOOR - 10 });
  const lee = sim.spawn('crate', { x: -18, y: FLOOR - 0.8 }), flier = ready(sim, -5, FLOOR - 10), walker = ready(sim, 12, FLOOR - 2, 2, 'walker');
  const y = FLOOR - 10;
  run(sim, GUST_TELL - 0.1, () => { hold(flier, -5, y); hold(walker, 12, walker.y); });
  assert.ok(Math.abs(puff.body.getPosition().x + 10) < 0.2, 'the streamers stir before anything moves');
  run(sim, GUST_BLOW); run(still, GUST_TELL + GUST_BLOW);
  assert.ok(puff.body.getPosition().x > calm.body.getPosition().x + 8, 'a light thing is carried');
  assert.ok(flier.x > 2, `a flier is carried, to ${flier.x}`);
  assert.ok(Math.abs(lee.body.getPosition().x + 18) < 0.5, 'nothing moves in the lee');
  assert.ok(walker.x - 12 < flier.x + 5, 'who stands is moved less');
  assert.equal(gustAt(feature, 8 * TICK_RATE), 0);
});

// ---- rope bridges ----
for (const body of ['walker', 'rover']) test(`a rope bridge holds a ${body}, and cutting a post drops the end with it`, () => {
  const sim = simOf([rect(-60, 60, 60, 62), rect(-30, 10, -6, 60), rect(6, 10, 30, 60)]);
  const made = spawnFeature(sim, { type: 'daylightBridge', x: -6, x1: 6, y: 10 }), post = made[0];
  assert.equal(made.filter((e) => e.kind.name === 'daylightPlank').length, 8);
  run(sim, 2);
  assert.ok(named(sim, 'daylightPlank').every((e) => e.body.getPosition().y < 12.5), 'it hangs where it was put');
  const m = ready(sim, 0, 8, 1, body);
  run(sim, 3);
  assert.ok(m.y < 13, `it stands on it, at ${m.y}`);
  assert.equal(named(sim, 'daylightPlank').length, 8, 'and wears nothing out');
  sim.damage(post, 999, 2);
  run(sim, 2);
  assert.ok(m.y > 20, `it falls, to ${m.y}`);
  assert.ok(named(sim, 'daylightPlank').some((e) => e.body.getPosition().y > 16), 'the bridge hangs from the other end');
});

// ---- trees ----
test('a felled tree comes down away from who cut it, hurts what it lands on, and the kill is theirs', () => {
  for (const side of [-1, 1]) {
    const sim = simOf(), [tree] = spawnFeature(sim, { type: 'daylightTree', x: 0, y: FLOOR, lean: side });
    const cutter = ready(sim, -side * 5, FLOOR - 2, 1, 'walker'), under = ready(sim, side * 4, FLOOR - 2, 2, 'walker'), h0 = under.hp, c0 = cutter.hp;
    run(sim, 0.5);
    sim.damage(tree, 999, 1);
    run(sim, 3);
    const [log] = named(sim, 'daylightTimber');
    assert.ok(log, 'it lies there');
    assert.ok(Math.abs(log.body.getAngle()) > 0.8 && Math.sign(log.body.getAngle()) === side, `it fell to ${log.body.getAngle()}`);
    assert.ok(h0 - under.hp > 8 && h0 - under.hp < FELL_DMG * 2, `who it fell on lost ${h0 - under.hp}`);
    assert.equal(cutter.hp, c0);
    assert.equal(under.lastHitBy, 1);
    const h1 = under.hp;
    run(sim, 2);
    assert.equal(under.hp, h1, 'lying still it hurts nobody');
  }
});

test('the reach of a rod is a patch, not the whole sky', () => {
  const sim = simOf(); rod(sim);
  const m = ready(sim, REACH + 4, 4), h0 = m.hp;
  run(sim, PERIOD + 0.2, () => hold(m, REACH + 4, 4));
  assert.equal(m.hp, h0);
});
