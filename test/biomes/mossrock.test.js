// The Mossrock (shared/biomes/mossrock.js, mossrock.parts.js): its great roots, its halls and chimneys, and what
// stands in it: stalactites that drop, loads held on a ledge by one stump, ropes of root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { TICK_RATE } from '../../shared/constants.js';
import { makeStrip, N, HEIGHTS, ROCK, DECK, STEEL, AIR, pass } from '../../shared/drift.js';
import { spawnFeature } from '../../shared/driftparts.js';
import { rootOf, inRoot, ROOT_SPAN, ROOT_REACH } from '../../shared/biomes/mossrock.js';
import { LINGER, TREMBLE, SPIKE_DMG, REGROW } from '../../shared/biomes/mossrock.parts.js';

const FLOOR = 20, rect = (x0, y0, x1, y1) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const simOf = (solids = []) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: [rect(-60, FLOOR, 60, FLOOR + 2), ...solids] } });
const walker = { body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] };
const run = (sim, seconds, each = null) => { for (let i = 0, n = Math.round(seconds * TICK_RATE); i < n; i++) { each?.(i); sim.step(); } };
const all = (sim, kind) => [...sim.ents.values()].filter((e) => !e.gone && e.kind.name === kind);
const biomeEvents = (sim, k) => sim.events.filter((e) => e.t === 'biome' && e.b === 'mossrock' && e.k === k);
const strip = (height = 4, seed = 4242) => makeStrip(seed, { height, only: 'mossrock' });
const ready = (sim, x, y = 18) => { const m = new Mech(sim, 1, walker, x, y); m.invuln = 0; return m; };

// ---- the ground ----
test('a great root hangs over every stretch of it, whole, clear of the road, with a way round under every limb', () => {
  for (const height of HEIGHTS) {
    const s = strip(height);
    let roots = 0, wood = 0, whole = 0;
    for (let i = 0; i < 24; i++) {
      const r = rootOf(i, s);
      if (!r) continue;
      roots++;
      assert.ok(r.limbs.filter((l) => !l.d0).length >= 2, 'a limb to each side at least');
      for (let x = r.cx - ROOT_REACH; x <= r.cx + ROOT_REACH; x++) for (let y = 1; y < s.H - 1; y++) {
        if (!inRoot(r, x, y)) continue;
        wood++;
        if (s.cell(x, y) === ROCK) whole++;
        assert.ok(y < s.floorAt(x) - 5, `root in the road's headroom at ${x},${y}`);
      }
      for (const l of r.limbs) if (!l.d0) { const x = Math.floor(r.cx + l.side * (l.len + 1.5)); assert.ok(pass(s.cell(x, Math.round(l.y1))) || inRoot(r, x, Math.round(l.y1)), `limb of root ${i} runs into rock at its tip`); }
    }
    assert.ok(roots >= 22, `height ${height}: ${roots} roots to ${24 * ROOT_SPAN} squares`);
    assert.ok(whole / wood > 0.97, `${((whole / wood) * 100).toFixed(1)}% of it is there`);
  }
});

test('a root is only grown where the whole of it is in the Mossrock, and one stands near the start of the strip', () => {
  const s = makeStrip(7031, { height: 4 });
  let n = 0;
  for (let i = 0; i < 200; i++) { const r = rootOf(i, s); if (r) { n++; for (const x of [r.cx - ROOT_REACH, r.cx + ROOT_REACH]) assert.equal(s.biomeAt(Math.floor(x / N)).id, 'mossrock'); } }
  assert.ok(n >= 4, `${n} roots in a thousand squares of everything`);
  assert.ok(rootOf(0, s), 'the first thing a pilot sees');
});

test('it is stone and root and nothing built', () => {
  const s = strip();
  for (let k = 0; k < 80; k++) for (const m of s.column(k)) assert.ok(m === AIR || m === ROCK || m === DECK, `a cell of ${m === STEEL ? 'steel' : m} in square ${k}`);
});

test('every kind of thing turns up, and the same whatever order the squares are asked for in', () => {
  const a = strip(), b = strip(), n = {};
  const there = Array.from({ length: 60 }, (_, k) => JSON.stringify(a.features(k)));
  for (let k = 59; k >= 0; k--) assert.equal(JSON.stringify(b.features(k)), there[k], `square ${k}`);
  for (let k = 0; k < 60; k++) for (const f of a.features(k)) { const key = f.type + (f.load || ''); n[key] = (n[key] || 0) + 1; }
  for (const [key, least] of [['mossrockStalactite', 40], ['mossrockPerchboulder', 4], ['mossrockPerchlogs', 4], ['mossrockVine', 10]]) assert.ok(n[key] >= least, `${n[key] || 0} of ${key} in 60 squares`);
});

// ---- stalactites ----
const spike = { type: 'mossrockStalactite', x: 0, y: 8, reach: 12 };
test('a stalactite cracks over whoever lingers under it, gives them time to go, and comes down', () => {
  const sim = simOf(), mech = ready(sim, 0.2);
  spawnFeature(sim, spike);
  run(sim, 0.4);
  assert.equal(biomeEvents(sim, 'crack').length, 0, 'not at once');
  let cracked = -1, fell = -1;
  run(sim, 2.5, (i) => { if (cracked < 0 && biomeEvents(sim, 'crack').length) cracked = i; if (fell < 0 && all(sim, 'mossrockSpike').length) fell = i; });
  assert.ok(cracked >= 0 && fell > 0, 'it cracked and it fell');
  assert.ok((fell - cracked) / TICK_RATE >= TREMBLE - 0.05, 'and shook for a while in between');
  const lost = mech.maxHp - mech.hp;
  assert.ok(lost > 15 && lost <= SPIKE_DMG + 1, `it cost ${lost}`);
  assert.equal(all(sim, 'mossrockStalactite').length, 0);
  assert.ok(all(sim, 'mossrockRubble').length >= 2, 'it lies there as stones');
});

test('nobody under it, and it stays up; whoever walks straight through is not hit', () => {
  const sim = simOf(), mech = ready(sim, 8);
  spawnFeature(sim, spike);
  run(sim, 5);
  assert.equal(all(sim, 'mossrockStalactite').length, 1);
  assert.equal(mech.hp, mech.maxHp);
  for (const e of mech.ents) e.body.setTransform({ x: e.body.getPosition().x - 14, y: e.body.getPosition().y }, e.body.getAngle());
  run(sim, 1.2, () => { for (const e of mech.ents) e.body.setLinearVelocity({ x: 12, y: e.body.getLinearVelocity().y }); });
  run(sim, 2);
  assert.equal(mech.hp, mech.maxHp, 'through and away');
});

test('shot down, it falls at once and the hit is the shooter\'s; one over the road waits for that', () => {
  const sim = simOf(), mech = ready(sim, 0);
  const [ent] = spawnFeature(sim, { ...spike, reach: undefined });
  run(sim, 3);
  assert.equal(all(sim, 'mossrockStalactite').length, 1, 'it does not mind who stands under it');
  sim.events.length = 0;
  sim.damage(ent, 100, 2);
  run(sim, 1.5);
  assert.ok(mech.hp < mech.maxHp - 15);
  assert.ok(sim.events.some((e) => e.t === 'hit' && e.pid === 1 && e.by === 2), 'credited to who shot it');
});

test('whoever is shoved under one and killed by it dies to the shover', () => {
  const sim = simOf(), mech = ready(sim, 0);
  new Mech(sim, 2, walker, 30, 18);
  spawnFeature(sim, spike);
  mech.hp = 5; mech.lastHitBy = 2; mech.lastHitTick = sim.tick;
  run(sim, 3);
  const kill = sim.events.find((e) => e.t === 'kill');
  assert.ok(kill && kill.by === 2, JSON.stringify(kill));
});

test('another grows in its place, small and then whole, and the stones do not pile up', () => {
  const sim = simOf();
  const [ent] = spawnFeature(sim, spike), whole = ent.scale;
  sim.damage(ent, 100, 0);
  run(sim, 1);
  assert.equal(all(sim, 'mossrockStub').length, 1);
  run(sim, REGROW);
  const young = all(sim, 'mossrockStalactite');
  assert.ok(young.length === 1 && young[0].scale < whole && !all(sim, 'mossrockStub').length);
  run(sim, REGROW + 1);
  const grown = all(sim, 'mossrockStalactite');
  assert.ok(grown.length === 1 && grown[0].scale === whole);
  run(sim, 8);
  assert.equal(all(sim, 'mossrockRubble').length, 0);
});

// ---- the load on the ledge ----
for (const load of ['boulder', 'logs']) test(`${load} on a ledge: at rest until the stump goes, then over the lip and onto whoever is below, for the one who broke it`, () => {
  const sim = simOf([rect(-10, 10, 0, 12)]), mech = ready(sim, load === 'boulder' ? 3.5 : 2.2);
  const ents = spawnFeature(sim, { type: 'mossrockPerch', x: -0.75, y: 10, dir: 1, load }), stump = ents.at(-1), kind = load === 'boulder' ? 'mossrockBoulder' : 'mossrockLog';
  assert.equal(all(sim, kind).length, load === 'boulder' ? 1 : 3);
  run(sim, 6);
  for (const e of all(sim, kind)) assert.ok(e.body.getPosition().x < -0.8 && e.body.getPosition().y < 10, 'it keeps to its ledge');
  assert.equal(mech.hp, mech.maxHp);
  sim.events.length = 0;
  sim.damage(stump, 100, 2);
  run(sim, 4);
  for (const e of all(sim, kind)) assert.ok(e.body.getPosition().y > 12, 'all of it went over');
  const lost = mech.maxHp - mech.hp;
  assert.ok(lost >= 12 && lost <= 60, `it cost ${lost}`);
  assert.ok(sim.events.some((e) => e.t === 'hit' && e.pid === 1 && e.by === 2));
});

// ---- ropes of root ----
test('a rope of root hangs still, swings when it is shoved and comes back, hurts at full swing, and falls when it is cut', () => {
  const sim = simOf(), ents = spawnFeature(sim, { type: 'mossrockVine', x: 0, y: 8, links: 4 }), burl = ents.at(-1), x = () => burl.body.getPosition().x;
  run(sim, 3);
  assert.ok(Math.abs(x()) < 0.1 && Math.abs(burl.body.getPosition().y - 12.9) < 0.4, 'hanging');
  burl.body.setLinearVelocity({ x: 9, y: 0 });
  let far = 0, back = 0;
  run(sim, 4, () => { far = Math.max(far, x()); back = Math.min(back, x()); });
  assert.ok(far > 1.5 && back < -1, `out to ${far} and back to ${back}`);
  for (const e of ents) assert.ok(!e.gone);
  sim.damage(ents[1], 100, 0);
  run(sim, 2);
  assert.ok(burl.body.getPosition().y > FLOOR - 1, 'cut down');
  assert.ok(!ents[0].gone, 'what was over the cut still hangs');
});

test('a burl knocked hard into a mech hurts it, and it is the knocker\'s', () => {
  const sim = simOf([rect(-3, 14, 8, 14.5)]), ents = spawnFeature(sim, { type: 'mossrockVine', x: 0, y: 8, links: 4 }), burl = ents.at(-1), mech = ready(sim, 2.2, 13);
  run(sim, 1);
  const was = mech.hp;
  burl.owner = 2; burl.ownerTick = sim.tick;
  burl.body.setLinearVelocity({ x: 16, y: 0 });
  run(sim, 1);
  assert.ok(was - mech.hp >= 3 && was - mech.hp < 30, `it cost ${was - mech.hp}`);
  assert.ok(sim.events.some((e) => e.t === 'hit' && e.pid === 1 && e.by === 2));
});
