// The Drift as a map (shared/driftmap.js) and as a lobby: a window of the strip is a whole map like any other, a
// step moves it on a square without disturbing what rests on it, the Scour takes what is left behind, and a lobby
// on it runs with bots.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAPS } from '../shared/maps.js';
import { LIVE, SQ, driftSquares, scourEdge, squareOf, SCOUR_SECONDS } from '../shared/driftmap.js';
import { TRAIL, PLAY, DRIFT, N, ROCK, AIR, pass } from '../shared/drift.js';
import { CELL } from '../shared/cavern.js';
import { TICK_RATE } from '../shared/constants.js';
import { Sim } from '../shared/sim/sim.js';
import { Game } from '../src/game/game.js';
import { quantDig, squareBase, baseShapeAt, MARGIN, LAT } from '../shared/terrain/index.js';

const inSolid = (map, x, y) => map.solids.some((s) => {
  let sign = 0;
  for (let i = 0; i < s.pts.length; i++) {
    const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(c) < 1e-9) continue;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return true;
});

test('the Drift is listed with the other maps, and a lobby gets a copy of its own', () => {
  const a = MAPS.drift.instance(), b = MAPS.drift.instance();
  assert.notEqual(a, MAPS.drift);
  a.drift.stand(3);
  assert.equal(b.drift.k0, 0);
  assert.equal(MAPS.drift.drift.k0, 0);
  assert.equal(a.bounds.x0, 3 * SQ);
});

for (const k0 of [0, 7, 240]) {
  test(`window at square ${k0}: bounds, spawns, drops and lamps are all in place`, () => {
    const map = MAPS.drift.instance({ k0 }), b = map.bounds;
    assert.deepEqual([b.x0, b.x1, b.y0], [k0 * SQ, (k0 + LIVE) * SQ, 0]);
    assert.ok(map.solids.length > 200);
    assert.equal(map.solids.filter((s) => s.bulkhead).length, 1);
    for (const s of map.solids) assert.ok(s.finish && typeof s.finish === 'object', 'every solid has a finish the renderer knows');
    // nobody is set down in the buffers, in the square that goes next, or in rock
    assert.ok(map.spawns.length >= PLAY - 3, `${map.spawns.length} spawns`);
    for (const [x, y] of map.spawns) {
      assert.ok(x > (k0 + TRAIL + 1) * SQ && x < (k0 + TRAIL + PLAY) * SQ, `spawn at ${x}`);
      assert.ok(!inSolid(map, x, y) && !inSolid(map, x, y - 1.5), `spawn ${x},${y} is in rock`);
      assert.ok(inSolid(map, x, y + 2.4) || inSolid(map, x, y + 3.2), `spawn ${x},${y} has no floor`);
    }
    assert.ok(map.crateDrops.length >= PLAY - 3);
    for (const [x, y] of map.crateDrops) assert.ok(!inSolid(map, x, y), `crate drop ${x},${y} is in rock`);
    assert.ok(map.lamps.length >= LIVE, `${map.lamps.length} lamps`);
    for (const l of map.lamps) { assert.ok(l.x >= b.x0 && l.x <= b.x1 && l.y > 0 && l.y < b.y1); assert.ok(!inSolid(map, l.x, l.y), 'a lamp in rock'); }
  });
}

test('what stands in a square is the same whoever asks, and whenever', () => {
  const a = MAPS.drift.instance({ k0: 30 }), b = MAPS.drift.instance({ k0: 41 });
  assert.deepEqual(squareOf(a.drift.strip, 44), squareOf(b.drift.strip, 44));
  a.drift.stand(31);
  assert.deepEqual(MAPS.drift.instance({ k0: 31 }).solids, a.solids);
});

test('the clock: a square every three minutes, the Scour a square behind the play area\'s far edge of the first', () => {
  const map = MAPS.drift.instance();
  assert.ok(Math.abs(driftSquares(map, TICK_RATE * 180) - (180 * DRIFT) / SQ) < 1e-9);
  assert.ok(Math.abs(driftSquares(map, TICK_RATE * 180) - 1) < 1e-9);
  assert.equal(scourEdge(map, 0), TRAIL * SQ);
  assert.ok(Math.abs(scourEdge(map, TICK_RATE * 180) - (TRAIL + 1) * SQ) < 1e-6);
  map.drift.speed = 10;
  assert.ok(Math.abs(driftSquares(map, TICK_RATE * 18) - 1) < 1e-9);
});

test('a step leaves what rests on the ground where it was', () => {
  const map = MAPS.drift.instance({ k0: 5 }), sim = new Sim({ map });
  const strip = map.drift.strip, x = (5 + TRAIL + 4) * N + 6, crates = [0, 2, 4].map((i) => sim.spawn('crate', { x: (x + i * 3 + 0.5) * CELL, y: strip.floorAt(x + i * 3) * CELL - 1.2 }));
  for (let i = 0; i < TICK_RATE * 4; i++) sim.step();
  const before = crates.map((c) => ({ ...c.body.getPosition() }));
  map.drift.stand(6);
  sim.setSolids(map.solids);
  for (let i = 0; i < TICK_RATE * 2; i++) sim.step();
  crates.forEach((c, i) => {
    const p = c.body.getPosition();
    assert.ok(Math.hypot(p.x - before[i].x, p.y - before[i].y) < 0.05, `crate ${i} moved ${Math.hypot(p.x - before[i].x, p.y - before[i].y).toFixed(3)} m`);
  });
  assert.equal(sim.map.bounds.x0, 6 * SQ);
});

test('a lobby on the Drift: it steps, clears what it left, the Scour kills, and bots keep fighting', () => {
  process.env.DRIFT_SPEED = '30';
  let game;
  try { game = new Game({ mapId: 'drift', bots: 5 }); } finally { delete process.env.DRIFT_SPEED; }
  game.runEmpty = true;
  const sim = game.sim, sent = [];
  game.broadcast = (m) => sent.push(m);
  const causes = {}, kill = sim.killMech.bind(sim);
  sim.killMech = (m, by, cause = 'fall') => { if (m.alive) causes[by ? 'pilot' : cause] = (causes[by ? 'pilot' : cause] || 0) + 1; return kill(m, by, cause); };
  const left = sim.spawn('crate', { x: 4, y: 20 });   // in the first square, which goes at the first step
  for (let i = 0; i < TICK_RATE * 60; i++) game.tick();
  const steps = sent.filter((m) => m.t === 'drift');
  assert.ok(steps.length >= 9, `${steps.length} steps in a minute at thirty times the pace`);
  assert.deepEqual(steps.map((m) => m.k0), steps.map((_, i) => i + 1), 'one square at a time');
  assert.equal(steps[0].open, 1 + TRAIL + PLAY - 1);
  assert.equal(game.map.drift.k0, steps.length);
  assert.ok(left.gone, 'what was left in a square that went is gone');
  for (const e of sim.ents.values()) if (!e.gone) assert.ok(e.body.getPosition().x >= game.map.bounds.x0 - 0.01, `${e.kind.name} left behind the window`);
  assert.ok(sim.mechs.size >= 3, 'bots are still flying');
  // a mech parked behind the Scour's edge dies in about SCOUR_SECONDS
  const bot = [...game.players.values()].find((p) => p.mech?.alive);
  bot.mech.invuln = 0;
  let died = -1;
  for (let i = 0; i < TICK_RATE * (SCOUR_SECONDS + 6) && died < 0; i++) {
    if (bot.mech?.alive) {   // (held there whole: every part of it is moved back by the same amount)
      const dx = scourEdge(game.map, sim.tick) - 1.5 - bot.mech.x;   // (in its mouth, ahead of the hull)
      for (const e of bot.mech.ents) { const p = e.body.getPosition(); e.body.setPosition({ x: p.x + dx, y: p.y }); e.body.setLinearVelocity({ x: 0, y: 0 }); }
      bot.mech.invuln = 0;
    }
    game.tick();
    if (!bot.mech?.alive) died = i;
  }
  assert.ok(died >= 0, 'the Scour never killed it');
  assert.ok(causes.scour >= 1);
});

test('positions far along the strip survive the wire', async () => {
  const { encodeEverything, decodeSnapshot, encodeSnapshot, sharedState, snapshotState } = await import('../shared/protocol.js');
  const map = MAPS.drift.instance({ k0: 400 }), sim = new Sim({ map });
  const x = (400 + TRAIL + 3) * SQ + 4.25, crate = sim.spawn('crate', { x, y: 12.5 });
  const { frame } = encodeSnapshot(1, 0, null, encodeEverything([crate], [], sharedState()));
  const snap = decodeSnapshot(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength), snapshotState());
  assert.ok(Math.abs(snap.ents[0].x - x) < 0.01, `sent ${x}, read ${snap.ents[0].x}`);
});

test('a lobby chooses its world height, its speed and its strip', async () => {
  const { normalizeEntry } = await import('../src/game/lobbies.js');
  const def = normalizeEntry({ id: 'tall', map: 'drift', drift: { height: 6, speed: 2.5, seed: 99 } });
  assert.deepEqual(def.drift, { height: 6, speed: 2.5, seed: 99 });
  assert.deepEqual(normalizeEntry({ id: 'd', map: 'drift', drift: { height: 9 } }).drift, { height: 4, speed: 1, seed: MAPS.drift.drift.seed });
  const speed = (v) => normalizeEntry({ id: 's', map: 'drift', drift: { speed: v } }).drift.speed;
  assert.deepEqual([0.01, 0, -3, 'fast', '1.5', 99].map(speed), [0.25, 1, 1, 1, 1.5, 5]);
  assert.equal(normalizeEntry({ id: 'f', map: 'foundry', drift: { height: 6 } }).drift, null);
  const game = new Game({ mapId: 'drift', bots: 0, drift: def.drift, startedAt: null });
  assert.equal(game.map.bounds.y1, 6 * SQ);
  assert.equal(game.map.drift.seed, 99);
  // started at another time, the same lobby travels another strip (the welcome hands the browser that seed)
  const later = new Game({ mapId: 'drift', bots: 0, drift: def.drift, startedAt: Date.UTC(2026, 11, 20) });
  const again = new Game({ mapId: 'drift', bots: 0, drift: def.drift, startedAt: Date.UTC(2026, 11, 20) + 60000 });
  assert.notEqual(later.map.drift.seed, 99);
  assert.notEqual(later.map.drift.seed, again.map.drift.seed);
  assert.ok(later.map.drift.seed >= 0 && later.map.drift.seed < 1e9);
  assert.ok(Math.abs(driftSquares(game.map, TICK_RATE * 72) - 1) < 1e-9, 'a square every 72 s at 2.5 times');
  assert.notDeepEqual(game.map.solids.slice(0, 40), MAPS.drift.instance().solids.slice(0, 40));
});

test('the sector wall stays in the way until it has risen clear', async () => {
  const { Sim } = await import('../shared/sim/sim.js');
  const { driftSquares, GATE_SECONDS, SQ } = await import('../shared/driftmap.js');
  const { TICK_RATE } = await import('../shared/constants.js');
  const { MAPS } = await import('../shared/maps.js');
  const map = MAPS.drift.instance({ k0: 0, speed: 40 });
  const sim = new Sim({ map });
  sim.gateOf = () => map.drift.gate(sim.tick);
  assert.equal(map.drift.gate(0), null, 'no wall leaves before the first step');
  let stepTick = 0;
  while (Math.floor(driftSquares(map, sim.tick)) <= map.drift.k0) sim.step();
  stepTick = sim.tick;
  const wallX = (map.drift.k0 + 12) * SQ;
  map.drift.stand(map.drift.k0 + 1); sim.setSolids(map.solids);
  const at = map.drift.gate(stepTick);
  assert.ok(at && at.rise < 0.01 && at.solid, 'at the step the old wall still stands whole');
  assert.equal(at.solid.pts[0][0], wallX);
  const hits = (y) => { let hit = false; sim.world.rayCast({ x: wallX - 2, y }, { x: wallX + 3, y }, (f) => { if (f.getUserData() === sim._gate?.getUserData()) hit = true; return 1; }); return hit; };
  sim.step();
  assert.ok(hits(80) && hits(10), 'a body at the floor is stopped by it');
  let cleared = 0;
  for (let i = 0; i < GATE_SECONDS * TICK_RATE + 2; i++) { sim.step(); if (!cleared && !hits(82)) cleared = sim.tick; assert.ok(!map.drift.gate(sim.tick)?.solid || sim._gate, 'the fixture follows the wall'); }
  assert.ok(cleared > stepTick + 10 && cleared < stepTick + GATE_SECONDS * TICK_RATE, 'the floor opens part way through the haul, not at once: ' + (cleared - stepTick));
  assert.equal(map.drift.gate(sim.tick), null); assert.equal(sim._gate, null, 'and nothing of it is left after');
});

test('the next square is made ahead of the step, over many ticks, and comes out the same', () => {
  const early = MAPS.drift.instance({ k0: 30, speed: 5 }), late = MAPS.drift.instance({ k0: 30, speed: 5 });
  const strip = early.drift.strip, biomeAt = strip.biomeAt, next = 30 + LIVE, made = [];
  let tick = Math.ceil((30 * SQ * TICK_RATE) / (DRIFT * 5));
  strip.biomeAt = (k) => { if (k === next) made.push(tick); return biomeAt(k); };
  for (; driftSquares(early, tick) < 31; tick++) early.drift.hull(tick);
  assert.ok(made.length, 'the square was made while the window stood');
  assert.ok(driftSquares(early, made[0]) > 30.5 && driftSquares(early, made.at(-1)) < 31);
  assert.equal(early.drift.k0, 30, 'and the window has not moved for it');
  assert.deepEqual(early.solids, late.solids);
  made.length = 0;
  early.drift.stand(31); late.drift.stand(31);
  assert.equal(made.length, 0, 'the step finds it ready');
  for (const part of ['solids', 'decor', 'liquids', 'lamps', 'danger', 'spawns', 'crateDrops']) assert.deepEqual(early[part], late[part], part);
  assert.deepEqual(squareOf(strip, next), squareOf(late.drift.strip, next));
});

test("the Scour's hull is solid, shoves what it meets, and its cutters break what they reach", async () => {
  const { scourHull, SCOUR_MOUTH } = await import('../shared/driftmap.js');
  const game = new Game({ mapId: 'drift', bots: 0 }), sim = game.sim, map = game.map;
  game.runEmpty = true; game.broadcast = () => {};
  assert.equal(scourEdge(map, 0) - scourHull(map, 0), SCOUR_MOUTH);
  assert.equal(map.drift.hull(10), map.drift.hull(11), 'the same solid until it has moved');
  const broke = [], emit = sim.emit.bind(sim);
  sim.emit = (ev) => { if (ev.t === 'break') broke.push(ev.id); return emit(ev); };
  const edge = scourEdge(map, 0), road = (x) => map.drift.strip.floorAt(Math.floor(x / 1.5)) * 1.5;
  const eaten = sim.spawn('crate', { x: edge - 2.2, y: road(edge - 2.2) - 0.8 }), safe = sim.spawn('crate', { x: edge + 6, y: road(edge + 6) - 0.8 });
  for (let i = 0; i < TICK_RATE / 2; i++) game.tick();
  assert.ok(eaten.gone && broke.includes(eaten.id), 'a crate in the cutters is broken up');
  assert.ok(!safe.gone, 'one ahead of them is not');
  for (const e of sim.ents.values()) assert.ok(e.gone || e.mech || e.body.getPosition().x >= scourHull(map, sim.tick) - 0.6, e.kind.name + ' is left under the hull');
  const hit = sim.raycast(edge - 1, 40, edge - 30, 40, (ent) => ent.isGround);
  assert.ok(hit && hit.x >= scourHull(map, sim.tick) - 0.1, 'a ray back into it stops at the hull or sooner');
  game.map.drift.stand(1); sim.setSolids(game.map.solids);
  assert.ok(sim._hull, 'a step of the window leaves the hull standing');
});

test('the hull pushes a sleeping thing along ahead of it, in the browser as on the server', async () => {
  const { Sim } = await import('../shared/sim/sim.js');
  const { scourHull } = await import('../shared/driftmap.js');
  const { MAPS } = await import('../shared/maps.js');
  for (const authoritative of [true, false]) {
    const map = MAPS.drift.instance({ speed: 10 }), sim = new Sim({ map, authoritative });
    const X = scourHull(map, 0);
    sim.setSolids([{ t: 'poly', pts: [[X - 10, 50], [X + 40, 50], [X + 40, 52], [X - 10, 52]] }]);
    sim.hullOf = () => map.drift.hull(sim.tick);
    const crate = sim.spawn('crate', { x: X + 1.6, y: 49.2 });
    crate.body.setAwake(false);
    for (let i = 0; i < TICK_RATE * 4; i++) sim.step();
    const x = crate.body.getPosition().x, face = scourHull(map, sim.tick);
    assert.ok(face > X + 4 && x > face, `the crate is at ${x.toFixed(2)}, the hull's face at ${face.toFixed(2)}`);
  }
});

// ---- the rock as a field that can be dug (shared/terrain/) ----------------------------------------------------------
const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
const inPts = (p, x, y) => p.every((a, i) => { const b = p[(i + 1) % p.length]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) > 1e-9; });
const rockOf = (map) => map.solids.filter((s) => s.rock);
const builtOf = (map) => map.solids.filter((s) => !s.rock && !s.frame && !s.bulkhead && !s.oneWay && !s.conveyor);
const pts = (map) => JSON.stringify(map.solids.map((s) => s.pts));
// a few digs in the play area, in rock and out of it
const someDigs = (map, n, r = 2.5) => {
  let seed = 5;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296, b = map.bounds;
  return Array.from({ length: n }, () => quantDig(b.x0 + (TRAIL + 1 + rnd() * (PLAY - 2)) * SQ, rnd() * b.y1, r * (0.5 + rnd()), 0.4 + rnd() * 0.6));
};

test('rock pieces are convex, wound as rects are, at most twelve points, and meet along the very same edges', () => {
  for (const k0 of [0, 37]) {
    const map = MAPS.drift.instance({ k0 }), rock = rockOf(map);
    assert.ok(rock.length > 20 * LIVE && rock.length < 160 * LIVE, `${rock.length} pieces`);
    const bySq = new Map();
    for (const s of rock) { if (!bySq.has(s.sq)) bySq.set(s.sq, []); bySq.get(s.sq).push(s); }
    for (const [k, list] of bySq) {
      const keys = new Set();
      for (const { pts: p } of list) for (let i = 0; i < p.length; i++) keys.add(p[i] + '|' + p[(i + 1) % p.length]);
      for (const s of list) {
        const p = s.pts;
        assert.ok(p.length >= 3 && p.length <= 12 && Number.isInteger(s.ch), `${p.length} points`);
        for (let i = 0; i < p.length; i++) assert.ok(turn(p[i], p[(i + 1) % p.length], p[(i + 2) % p.length]) >= 0, `not convex, or wound the wrong way: ${JSON.stringify(p)}`);
        for (const [x] of p) assert.ok(x >= k * SQ && x <= (k + 1) * SQ, 'a piece crosses its square');
        for (let i = 0; i < p.length; i++) {
          const a = p[i], b = p[(i + 1) % p.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
          if (a[0] === b[0] && (a[0] === k * SQ || a[0] === (k + 1) * SQ)) continue;   // (squares meet along cuts the renderer knows)
          for (const t of [0.25, 0.5, 0.75]) {
            const x = a[0] + (b[0] - a[0]) * t + nx * 0.01, y = a[1] + (b[1] - a[1]) * t + ny * 0.01;
            if (list.some((o) => o !== s && inPts(o.pts, x, y))) assert.ok(keys.has(b + '|' + a), `square ${k}: the seam ${JSON.stringify([a, b])} is not one edge`);
          }
        }
      }
    }
  }
});

test('a level floor lies on its cell line, a step in the road is a ramp of one in two at most, and no rock stands in air beyond the ramps and fillets', () => {
  const map = MAPS.drift.instance({ k0: 11 }), st = map.drift.strip, solid = map.drift.solidAt;
  let floors = 0, ramps = 0;
  for (let x = (11 + 1) * N + 1; x < (11 + LIVE - 1) * N - 1; x++) for (let y = 1; y < st.H - 1; y++) {
    if (st.cell(x, y) !== AIR || st.cell(x - 1, y) !== AIR || st.cell(x + 1, y) !== AIR) continue;
    if (st.cell(x, y + 1) !== ROCK || st.cell(x - 1, y + 1) !== ROCK || st.cell(x + 1, y + 1) !== ROCK) continue;
    for (const u of [0.1, 0.5, 0.9]) {
      const px = (x + u) * CELL, line = (y + 1) * CELL;
      assert.ok(solid(px, line + 1e-6) && !solid(px, line - 1e-6), `the floor at ${px}, ${line} is off its line`);
    }
    floors++;
  }
  // the road, where it is rock on rock: a slope of one in two at most anywhere along it
  const floorOK = (x) => { const f = st.floorAt(x); return st.cell(x, f) === ROCK && st.cell(x, f + 1) === ROCK && st.cell(x, f - 1) === AIR && st.cell(x, f - 2) === AIR; };
  for (let X = (11 + 1) * N; X < (11 + LIVE - 1) * N - 1; X++) {
    if (![X - 1, X, X + 1, X + 2].every(floorOK)) continue;
    const top = (Math.min(st.floorAt(X), st.floorAt(X + 1)) - 2) * CELL, surf = (x) => { let y = top; while (!solid(x, y)) y += 1 / 64; return y; };
    let prev = null;
    for (let s = 0; s <= 8; s++) {
      const x = (X + Math.min(Math.max(s / 8, 1e-3), 1 - 1e-3)) * CELL, y = surf(x);
      if (prev) assert.ok(Math.abs(y - prev[1]) / (x - prev[0]) < 0.5 + 0.1, `the road at ${x.toFixed(2)} climbs ${(Math.abs(y - prev[1]) / (x - prev[0])).toFixed(2)}`);
      if (prev && Math.abs(y - prev[1]) > 1e-6) ramps++;
      prev = [x, y];
    }
  }
  // rock only where the old shape had it (rock cells, ramps, fillets): nowhere does the field add any
  for (let k = 11; k < 11 + LIVE; k++) {
    const { g, ct } = squareBase(st, k), gx0 = 2 * (k * N - MARGIN);
    for (let y = LAT / 8; y < st.H * CELL; y += LAT / 4) for (let x = k * SQ + LAT / 8; x < (k + 1) * SQ; x += LAT / 4) {
      if (solid(x, y)) assert.ok(baseShapeAt(g, ct, x / LAT - gx0, y / LAT), `rock in the air at ${x}, ${y}`);
    }
  }
  assert.ok(floors > 50 && ramps > 0, `${floors} floors, ${ramps} slopes`);
});

test('rock lies flush against built cells and never in one', () => {
  let edges = 0;
  for (const k0 of [0, 25, 60]) {
    const map = MAPS.drift.instance({ k0 }), st = map.drift.strip, rock = rockOf(map);
    for (const b of builtOf(map)) {
      const xs = b.pts.map((p) => p[0]), ys = b.pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      for (const s of rock) for (const [x, y] of s.pts) assert.ok(!(x > x0 + 1e-6 && x < x1 - 1e-6 && y > y0 + 1e-6 && y < y1 - 1e-6), 'a rock corner inside a built cell');
      for (const s of rock) for (const [x, y] of [[(x0 + x1) / 2, (y0 + y1) / 2], [x0 + 0.05, y0 + 0.05], [x1 - 0.05, y1 - 0.05]]) assert.ok(!inPts(s.pts, x, y), 'rock over a built cell');
      // along each side that has a rock cell beyond it, rock right up to it
      for (let cx = Math.round(x0 / CELL); cx < Math.round(x1 / CELL); cx++) for (const [cy, y, d] of [[Math.round(y0 / CELL) - 1, y0, -1], [Math.round(y1 / CELL), y1, 1]]) {
        if (st.cell(cx, cy) !== ROCK || !(cx > (k0 + 0.2) * N && cx < (k0 + LIVE - 0.2) * N)) continue;
        for (const u of [0.25, 0.5, 0.75]) { edges++; assert.ok(map.drift.solidAt((cx + u) * CELL, y + d * 0.02), `a gap between rock and a built cell at ${(cx + u) * CELL}, ${y}`); }
      }
    }
  }
  assert.ok(edges > 30, `${edges} sides`);
});

test('digs: the same ground whatever order they come in, a late joiner loads it whole, and only what changed is new', () => {
  const a = MAPS.drift.instance({ k0: 9 }), b = MAPS.drift.instance({ k0: 9 }), digs = someDigs(a, 24);
  const before = new Set(a.solids), rev = a.drift.rev;
  for (const d of digs) a.drift.dig(...d);
  for (const d of [...digs].reverse()) b.drift.dig(...d);
  assert.equal(pts(a), pts(b), 'digs in another order give other ground');
  assert.ok(a.drift.rev > rev && a.drift.rev <= rev + digs.length);
  const late = MAPS.drift.instance({ k0: 9 }), state = JSON.parse(JSON.stringify(a.drift.digState()));
  assert.ok(late.drift.setDigState(state));
  assert.equal(pts(late), pts(a), 'a browser that joins late has other ground');
  assert.deepEqual(late.drift.digState(), a.drift.digState());
  assert.equal(late.drift.setDigState(state), false, 'loading the same again changes nothing');
  // what no dig reached is the very same objects, and dirty() names the chunks that were meshed again
  const dirty = a.drift.dirty(), redone = new Set(dirty.map(([k, ch]) => k + ':' + ch));
  assert.ok(dirty.length > 0 && a.drift.dirty().length === 0);
  for (const s of a.solids) if (!s.rock || !redone.has(s.sq + ':' + s.ch)) assert.ok(before.has(s), `a solid of square ${s.sq} that no dig reached is new`);
  // a dig in air, or outside the window, does nothing
  const clear = (x, y) => [-1.5, -0.75, 0, 0.75, 1.5].every((u) => [-1.5, -0.75, 0, 0.75, 1.5].every((v) => !a.drift.solidAt(x + u, y + v)));
  const [ax, ay] = (() => { for (let x = a.bounds.x0 + 3 * SQ; ; x += 0.5) for (let y = 3; y < a.bounds.y1 - 3; y += 0.5) if (clear(x, y)) return [x, y]; })();
  assert.equal(a.drift.dig(...quantDig(ax, ay, 0.5, 1)), false);
  assert.equal(a.drift.dig(...quantDig(a.bounds.x1 + 20, 10, 3, 1)), false);
  assert.equal(a.drift.dig(...quantDig(a.bounds.x0 - 20, 10, 3, 1)), false);
});

test('a dig leaves built cells, decks and belts as they are, and a step keeps what was dug', () => {
  const map = MAPS.drift.instance({ k0: 20 }), others = map.solids.filter((s) => !s.rock), b = map.bounds;
  for (let x = b.x0 + SQ; x < b.x1 - SQ; x += 4) for (let y = 2; y < b.y1; y += 4) map.drift.dig(...quantDig(x, y, 2.6, 1));
  for (const s of others) if (!s.frame || s.sq > 20) assert.ok(map.solids.includes(s), 'a solid that is not rock went');
  assert.ok(rockOf(map).length < 40 * LIVE, `${rockOf(map).length} rock pieces left`);
  const dug = (() => { for (let x = b.x0 + 4 * SQ; ; x += 0.25) if (!map.drift.solidAt(x, b.y1 / 2)) return x; })();
  const keep = rockOf(map).filter((s) => s.sq > 21);
  map.drift.stand(21);
  assert.ok(!map.drift.solidAt(dug, b.y1 / 2), 'a step filled a hole');
  for (const s of keep) assert.ok(map.solids.includes(s), 'a step made new rock in a square it did not build');
  assert.ok(map.drift.digState().sq.every(([k]) => k >= 21));
});

test('a dig opens a hole: solidAt says so, and a crate resting on the ground falls in', () => {
  const map = MAPS.drift.instance({ k0: 5 }), sim = new Sim({ map }), st = map.drift.strip;
  let x = (5 + TRAIL + 3) * N;
  const ok = (c) => { const f = st.floorAt(c); return [0, 1, 2, 3].every((d) => st.cell(c, f + d) === ROCK) && pass(st.cell(c, f - 1)); };
  while (![x - 2, x - 1, x, x + 1, x + 2].every(ok)) x++;
  const f = st.floorAt(x), cx = (x + 0.5) * CELL, crate = sim.spawn('crate', { x: cx, y: f * CELL - 1.2 });
  for (let i = 0; i < TICK_RATE * 3; i++) sim.step();
  const rest = crate.body.getPosition().y;
  assert.ok(map.drift.solidAt(cx, f * CELL + 1));
  assert.ok(map.drift.dig(...quantDig(cx, f * CELL + 1.5, 2.6, 1)));
  assert.ok(!map.drift.solidAt(cx, f * CELL + 1) && !map.drift.solidAt(cx, f * CELL + 2.5));
  sim.setSolids(map.solids);
  for (let i = 0; i < TICK_RATE * 2; i++) sim.step();
  assert.ok(crate.body.getPosition().y > rest + 1.5, `the crate went from ${rest.toFixed(2)} to ${crate.body.getPosition().y.toFixed(2)}`);
});
