// The Mycelium (shared/biomes/mycelium.js, mycelium.parts.js): its mushrooms stand where the ground says, and each thing
// that grows in it does what it looks like.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStrip, N, AIR, ROCK, SOFT, LIQUID, pass } from '../../shared/drift.js';
import { Sim } from '../../shared/sim/sim.js';
import { Mech } from '../../shared/sim/mech.js';
import '../../shared/parts/index.js';
import { KINDS } from '../../shared/kinds.js';
import { BTN, TICK_RATE } from '../../shared/constants.js';
import { spawnFeature } from '../../shared/driftparts.js';
import * as P from '../../shared/biomes/mycelium.parts.js';

const FLOOR = 20;
const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
const simOf = (solids = []) => new Sim({ map: { id: 'test', bounds: { x0: -60, y0: -80, x1: 60, y1: FLOOR + 2, killY: 60 }, solids: [rect(-60, FLOOR, 60, FLOOR + 2), ...solids] } });
const walker = { body: 'walker', material: 'steel', modules: [], weapons: ['none', 'none'] }, hover = { ...walker, body: 'hover' };
const run = (sim, s, each = null) => { const evs = []; for (let i = 0, n = Math.round(s * TICK_RATE); i < n; i++) { each?.(i); sim.step(); evs.push(...sim.events.splice(0)); } return evs; };
const own = (evs, k) => evs.filter((e) => e.t === 'biome' && e.b === 'mycelium' && e.k === k);
const of = (sim, kind) => [...sim.ents.values()].filter((e) => e.kind.name === kind && !e.gone);
const pos = (e) => e.body.getPosition();
const put = (mech, x, y) => { const p = pos(mech.core), dx = x - p.x, dy = y - p.y; for (const e of mech.ents) { const q = pos(e); e.body.setTransform({ x: q.x + dx, y: q.y + dy }, e.body.getAngle()); e.body.setLinearVelocity({ x: 0, y: 0 }); } };
const frail = (mech, by) => { mech.hp = 1; mech.lastHitBy = by; mech.lastHitTick = mech.sim.tick; };

// ---- ground ----
test('giant mushrooms are everywhere, at many heights: a cap over its gills on a stem', () => {
  for (const height of [3, 4, 5, 6]) {
    const s = makeStrip(4242, { height, only: 'mycelium', footing: false }), squares = 90, heights = new Set();
    let caps = 0;
    for (let k = 0; k < squares; k++) {
      for (let y = 5; y < s.H - 6; y++) for (let x = k * N, run = 0; x < (k + 1) * N; x++) {
        // the middle of a row of gills: soft ground with rock over it, open air under its ends
        run = s.cell(x, y) === SOFT && s.cell(x, y - 1) === ROCK ? run + 1 : 0;
        if (run === 5) { caps++; heights.add(s.floorAt(x) - y); }
      }
      if (k % 16 === 0) s.forget(k);
    }
    assert.ok(caps / squares > 0.5, `height ${height}: ${caps} caps in ${squares} squares`);
    assert.ok(heights.size >= 8, `height ${height}: caps at ${heights.size} heights`);
  }
});

test('wells of rot lie under the road, and the road crosses them dry', () => {
  const s = makeStrip(4242, { height: 4, only: 'mycelium', footing: false });
  let deep = 0;
  for (let x = 0; x < 120 * N; x++) {
    const fl = s.floorAt(x);
    for (let j = 0; j <= 5; j++) assert.notEqual(s.cell(x, fl - j), LIQUID);
    let n = 0; for (let y = fl + 1; y < s.H; y++) if (s.cell(x, y) === LIQUID) n++;
    if (n >= 4) deep++;
    if (x % (16 * N) === 0) s.forget(Math.floor(x / N));
  }
  assert.ok(deep > 120, `${deep} columns of deep rot`);
});

test('its ground and its things are the same in whatever order they are asked for, and each kind of thing turns up', () => {
  const a = makeStrip(31, { height: 5, only: 'mycelium' }), b = makeStrip(31, { height: 5, only: 'mycelium' }), got = new Map(), count = {};
  for (let k = 0; k < 40; k++) { got.set(k, JSON.stringify([[...a.column(k)], a.features(k)])); for (const f of a.features(k)) count[f.type] = (count[f.type] || 0) + 1; }
  for (let k = 39; k >= 0; k -= 3) assert.equal(JSON.stringify([[...b.column(k)], b.features(k)]), got.get(k), `square ${k}`);
  for (const type of ['myceliumSpring', 'myceliumPuff', 'myceliumLasher', 'myceliumSac', 'myceliumBracket', 'myceliumRoots']) assert.ok(count[type] >= 6, `${count[type]} of ${type} in 40 squares`);
});

test('a mushroom is whole or not there at all where another biome begins', () => {
  const s = makeStrip(7031, { height: 4, footing: false });
  for (let k = 1; k < 600; k++) {
    if (s.biomeAt(k).id === 'mycelium' && s.biomeAt(k - 1).id !== 'mycelium') {
      let cut = 0;
      for (let y = 4; y < s.H - 2; y++) if (s.cell(k * N, y) === SOFT && s.cell(k * N + 1, y) === SOFT && s.cell(k * N, y - 1) === ROCK && s.cell(k * N, y + 1) === AIR && s.cell(k * N + 4, y) === SOFT && pass(s.cell(k * N - 1, y))) cut++;
      assert.equal(cut, 0, `a cap sliced at square ${k}`);
    }
    if (k % 16 === 0) s.forget(k);
  }
});

// ---- springcap ----
test('a springcap sinks under a mech and throws it; held down it stays sunk until let go', () => {
  for (const loadout of [walker, { ...walker, body: 'rover' }]) {
    const sim = simOf();
    spawnFeature(sim, { type: 'myceliumSpring', x: 0, y: FLOOR });
    const cap = of(sim, 'myceliumSpring')[0], rest = pos(cap).y, mech = new Mech(sim, 1, loadout, 0, FLOOR - 4);
    let low = -Infinity, top = Infinity;
    const evs = run(sim, 3, () => { low = Math.max(low, pos(cap).y); top = Math.min(top, mech.y); });
    assert.ok(low - rest > P.SPRING_SINK * 0.9, `it sank ${low - rest} m`);
    assert.ok(own(evs, 'spring').length, 'it sprang');
    assert.ok(FLOOR - top > 10, `${loadout.body} was thrown to ${FLOOR - top} m up`);
    assert.equal(mech.hp, mech.maxHp, 'and not hurt');
  }
  const sim = simOf();
  spawnFeature(sim, { type: 'myceliumSpring', x: 0, y: FLOOR });
  const mech = new Mech(sim, 1, walker, 0, FLOOR - 4);
  mech.input = { buttons: BTN.DOWN, aimX: 1, aimY: 0 };
  assert.equal(own(run(sim, 2), 'spring').length, 0, 'held down, it waits');
  mech.input = { buttons: 0, aimX: 1, aimY: 0 };
  assert.ok(own(run(sim, 0.5), 'spring').length, 'let go, it throws');
});

// ---- puff ----
test('a puff swells when a mech comes near, bursts, eats at who stays in the cloud, and grows back', () => {
  const sim = simOf();
  spawnFeature(sim, { type: 'myceliumPuff', x: 0, y: FLOOR });
  assert.equal(own(run(sim, 2), 'swell').length, 0, 'left alone it does nothing');
  const mech = new Mech(sim, 1, walker, 2.6, FLOOR - 1.4);
  let biggest = 1, first = null, gone = null;
  run(sim, 1.6, (i) => { const p = of(sim, 'myceliumPuff')[0]; if (p) biggest = Math.max(biggest, p.scale); if (first == null && biggest > 1) first = i; if (gone == null && of(sim, 'myceliumCloud').length) gone = i; });
  assert.ok(biggest > 1.3, `it swelled to ${biggest}`);
  assert.ok(gone - first > TICK_RATE * 0.5, 'half a second or more between the tell and the burst');
  const before = mech.hp;
  run(sim, 2, () => put(mech, 1.5, FLOOR - 1.4));
  const lost = before - mech.hp;
  assert.ok(lost >= 15 && lost <= 30, `2 s in the cloud cost ${lost}`);
  put(mech, 12, FLOOR - 1.4);
  const out = mech.hp;
  run(sim, 2);
  assert.equal(mech.hp, out, 'out of it, nothing');
  run(sim, 5);
  assert.equal(of(sim, 'myceliumCloud').length, 0, 'the cloud settles');
  run(sim, P.PUFF_BACK + 5);
  const back = of(sim, 'myceliumPuff');
  assert.ok(back.length === 1 && back[0].scale === 1, 'and the puff is back at full size');
});

test('a puff shot down bursts at once, to the shooter\'s credit, and rock keeps the spores out', () => {
  const sim = simOf([rect(-2.4, FLOOR - 8, -1.6, FLOOR)]);
  spawnFeature(sim, { type: 'myceliumPuff', x: 0, y: FLOOR });
  new Mech(sim, 2, walker, 40, FLOOR - 1.4);
  const victim = new Mech(sim, 1, walker, 2, FLOOR - 1.4), hidden = new Mech(sim, 3, walker, -3.6, FLOOR - 1.4);
  sim.damage(of(sim, 'myceliumPuff')[0], 50, 2);
  assert.equal(of(sim, 'myceliumCloud').length, 1);
  victim.hp = 8;
  let killer = null; sim.onKill = (m, by) => { killer = [m.pid, by]; };
  run(sim, 3, () => { if (victim.alive) put(victim, 2, FLOOR - 1.4); put(hidden, -3.6, FLOOR - 1.4); });
  assert.deepEqual(killer, [1, 2]);
  assert.equal(hidden.hp, hidden.maxHp, 'not through a wall');
});

test('a mech shoved into a cloud is its shover\'s kill', () => {
  const sim = simOf();
  sim.spawn('myceliumCloud', { x: 0, y: FLOOR - 1, data: { from: sim.tick } });
  const mech = new Mech(sim, 1, walker, 0, FLOOR - 1.4);
  let killer = null; sim.onKill = (m, by) => { killer = by; };
  frail(mech, 7);
  run(sim, 2);
  assert.equal(killer, 7);
});

// ---- lasher ----
test('a lasher rears before it strikes, bites once and pulls; a mech that moves in time is missed', () => {
  for (const dir of [-1, 1]) {
    const sim = simOf(dir > 0 ? [rect(-6, FLOOR - 9, 6, FLOOR - 8)] : []);
    spawnFeature(sim, { type: 'myceliumLasher', x: 0, y: dir > 0 ? FLOOR - 8 : FLOOR, dir, phase: 1 });
    const mech = new Mech(sim, 1, hover, 4, FLOOR - 3.5);
    let reared = null, struck = null, pulled = 0;
    const stay = () => { if (struck == null) put(mech, 4, FLOOR - 3.5); };
    for (let i = 0; i < 4 * TICK_RATE && struck == null; i++) { stay(); sim.step(); for (const e of sim.events.splice(0)) { if (e.k === 'rear') reared ??= i; if (e.k === 'bite') { struck = i; pulled = mech.core.body.getLinearVelocity().x; } } }
    assert.ok(struck != null, 'it bit');
    assert.ok(struck - reared >= 0.6 * TICK_RATE, `${(struck - reared) / TICK_RATE} s of warning`);
    assert.ok(Math.abs(mech.maxHp - mech.hp - P.LASH_DMG) < 4, `the bite cost ${mech.maxHp - mech.hp}`);
    assert.ok(pulled < -4, `it was pulled in at ${pulled} m/s`);
  }
  const sim = simOf();
  spawnFeature(sim, { type: 'myceliumLasher', x: 0, y: FLOOR, dir: -1, phase: 1 });
  const mech = new Mech(sim, 1, hover, 4, FLOOR - 3);
  let away = false;
  const evs = run(sim, 5, () => { put(mech, away ? 12 : 4, FLOOR - 3); if (sim.events.some((e) => e.k === 'strike')) away = true; if (of(sim, 'myceliumJawOpen').length) away = true; });
  assert.ok(own(evs, 'rear').length && !own(evs, 'bite').length, 'stepped away, it bites air');
  assert.equal(mech.hp, mech.maxHp);
});

test('a lasher\'s kill goes to who shoved the victim in; cut, it cannot bite until it has grown back', () => {
  const sim = simOf();
  spawnFeature(sim, { type: 'myceliumLasher', x: 0, y: FLOOR, dir: -1, phase: 0 });
  const mech = new Mech(sim, 1, hover, 3.5, FLOOR - 3);
  let killer = null; sim.onKill = (m, by) => { killer = by; };
  for (let i = 0; i < 5 * TICK_RATE && mech.alive; i++) { put(mech, 3.5, FLOOR - 3); frail(mech, 6); sim.step(); }
  assert.equal(killer, 6);
  const next = new Mech(sim, 2, hover, 30, FLOOR - 3);
  run(sim, 2);
  sim.events.length = 0;
  sim.damage(of(sim, 'myceliumTendril').sort((a, b) => pos(b).y - pos(a).y)[1], 100, 2);
  run(sim, 0.1);
  assert.equal(of(sim, 'myceliumTendril').length + of(sim, 'myceliumJaw').length, 1, 'all past the cut is gone');
  const evs = run(sim, P.LASH_BACK - 1, () => put(next, 3.5, FLOOR - 3));
  assert.equal(own(evs, 'rear').length, 0, 'a stump is harmless');
  assert.equal(next.hp, next.maxHp);
  put(next, 30, FLOOR - 3);
  run(sim, 8, () => put(next, 30, FLOOR - 3));
  assert.equal(of(sim, 'myceliumTendril').length + of(sim, 'myceliumJaw').length, 5, 'grown back whole');
  assert.ok(own(run(sim, 4, () => put(next, 3.5, FLOOR - 3)), 'bite').length, 'and it bites again');
});

// ---- rot sac ----
test('a rot sac hangs until it is shot, falls, and bursts on who is under it for the shooter; it grows back', () => {
  const sim = simOf([rect(-6, FLOOR - 13, 6, FLOOR - 12)]);
  spawnFeature(sim, { type: 'myceliumSac', x: 0, y: FLOOR - 12 });
  new Mech(sim, 2, walker, 30, FLOOR - 1.4);
  const mech = new Mech(sim, 1, walker, 0.3, FLOOR - 1.4);
  run(sim, 2);
  assert.equal(mech.hp, mech.maxHp, 'it only hangs there');
  sim.damage(of(sim, 'myceliumSac')[0], 20, 2);
  const evs = run(sim, 1.5), hit = evs.find((e) => e.t === 'hit' && e.pid === 1);
  assert.equal(own(evs, 'splash').length, 1);
  assert.ok(hit && hit.by === 2 && Math.abs(hit.d - P.SAC_DMG) < 8, `it cost ${hit?.d}, by ${hit?.by}`);
  assert.equal(of(sim, 'myceliumSacFall').length, 0);
  run(sim, P.SAC_BACK + 5);
  assert.equal(of(sim, 'myceliumSac')[0]?.scale, 1, 'grown back');
});

test('a bracket holds a mech up', () => {
  const sim = simOf([rect(-1, 6, 0, FLOOR)]);
  spawnFeature(sim, { type: 'myceliumBracket', x: 0, y: 12, dir: 1 });
  const mech = new Mech(sim, 1, walker, 1.2, 10);
  run(sim, 2);
  assert.ok(mech.y < 12 && mech.y > 9.5, `it stands at ${mech.y}`);
});

test('the roots of a giant are drawn behind the rock, from inside the roof to inside the floor, and stand in nobody\'s way', async () => {
  const { MAPS } = await import('../../shared/maps.js');
  const { LIVE } = await import('../../shared/driftmap.js');
  const map = MAPS.drift.instance({ only: 'mycelium', seed: 4242 }), seen = new Set(), mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  let strands = 0, ends = 0;
  for (let k = 0; k < 40; k += LIVE) {
    map.drift.stand(k);
    const roots = map.decor.filter((d) => !seen.has(d) && [0x5c3a48, 0x7a6258].includes(d.finish?.tint));
    // each strand is a row of pieces, top first: its first starts in rock, its last ends in rock
    for (let i = 0; i + 15 < roots.length; i += 16, strands++) {
      for (let j = i; j < i + 16; j++) seen.add(roots[j]);
      if (map.drift.solidAt(...mid(roots[i].pts[0], roots[i].pts[1])) && map.drift.solidAt(...mid(roots[i + 15].pts[2], roots[i + 15].pts[3]))) ends++;
    }
  }
  assert.ok(strands >= 30, `${strands} strands of root`);
  assert.equal(ends, strands, 'every strand sunk in at both ends');
  assert.equal(spawnFeature(simOf(), { type: 'myceliumRoots', x: 4, y: FLOOR, big: true }).length, 0, 'nothing in the sim');
});

test('every kind of it is sound: convex shapes of eight points or fewer, named for the biome', () => {
  const mine = Object.values(KINDS).filter((k) => k.name.startsWith('mycelium'));
  assert.ok(mine.length >= 12);
  for (const k of mine) for (const s of [...k.shapes, ...(k.look || [])]) {
    if (s.t === 'circle') continue;
    assert.ok(s.pts.length <= 8, k.name);
    let sign = 0;
    for (let i = 0; i < s.pts.length; i++) {
      const [a, b, c] = [0, 1, 2].map((j) => s.pts[(i + j) % s.pts.length]), z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(z) < 1e-6) continue;
      if (k.shapes.includes(s)) assert.ok(!sign || Math.sign(z) === sign, `${k.name} has a hollow shape`);
      sign = Math.sign(z);
    }
  }
});
