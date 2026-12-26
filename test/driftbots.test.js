// Bots on the Drift (src/game/bots.js): they keep ahead of the Scour, go up and down through one-way decks, keep out
// of pools, and a step of the window is worked out a slice a tick while they carry on with what they knew.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { Mech } from '../shared/sim/mech.js';
import { MAPS } from '../shared/maps.js';
import { BotBrain, _internals } from '../src/game/bots.js';
import { scourEdge, SQ } from '../shared/driftmap.js';
import { TRAIL, PLAY, N, AIR } from '../shared/drift.js';
import { CELL, ROCK } from '../shared/cavern.js';
import { quantDig } from '../shared/terrain/index.js';
import { TICK_RATE } from '../shared/constants.js';

const IDLE = { buttons: 0, aimX: 1, aimY: 0 };
const WALK = 0, JUMP = 1, THRU = 4;   // edge types (bots.js)

function withSeed(seed, fn) {
  const real = Math.random;
  let a = seed >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try { return fn(); } finally { Math.random = real; }
}
function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) { prev[k] = process.env[k]; process.env[k] = vars[k]; }
  try { return fn(); } finally { for (const k of Object.keys(vars)) if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
}
const driftGame = (bots, speed = 20) => withEnv({ DRIFT_SPEED: String(speed) }, () => { const g = new Game({ mapId: 'drift', bots, startedAt: null }); g.runEmpty = true; return g; });   // (startedAt null: the same strip every run)
// For the length of fn the jobs get so many slices a tick (about what they get done in their millisecond at worst), not as many as
// a busy machine has time for: the same run every time.
function withJobSlices(n, fn) {
  let t = 0;
  _internals.setJobClock(() => (t += 1 / n));
  try { return fn(); } finally { _internals.setJobClock(); }
}

// ---- a hand-made map ------------------------------------------------------------------------------------------

const R = (x0, y0, x1, y1, o = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], finish: {}, ...o });
let mapN = 0;
function tinyMap(solids, liquids = [], floor = true) {
  return {
    id: `__driftbots${++mapN}`, name: 'tiny', bounds: { x0: 0, y0: 0, x1: 60, y1: 46, killY: 58 }, decor: [], lamps: [], crateDrops: [], crateTarget: 0, ambient: [],
    spawns: [[10, 38]], liquids, populate() {},
    solids: [...(floor ? [R(-4, 40, 64, 46)] : []), R(-4, -4, 0, 46), R(60, -4, 64, 46), R(-4, -4, 64, 0), ...solids],
  };
}
// A floor, and 18 m up a second floor right across the map with one hatch in it (a one-way deck); under the hatch
// three one-way rungs 4.5 m apart. The only way between the floors is through the decks.
const ladder = () => tinyMap([
  R(0, 22, 20, 23), R(24, 22, 60, 23), R(20, 22, 24, 22.4, { oneWay: true }),
  R(20, 35.5, 24, 35.9, { oneWay: true }), R(20, 31, 24, 31.4, { oneWay: true }), R(20, 26.5, 24, 26.9, { oneWay: true }),
]);

// The graph of `map` for a plain walker, built on the spot.
function walkerGraph(map) {
  return withEnv({ BOTSYNC: '1' }, () => {
    const game = new Game({ bots: 0 });
    const mech = new Mech(game.sim, 99, { body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'none'] }, 66, 70);
    const cap = _internals.calibrate(mech, true);
    const info = _internals.mapInfo({ map, sim: { ents: new Map() } });
    return { info, cap, g: _internals.navGraph(info, cap, true, 0) };
  });
}
const nearest = (g, x, y) => g.nodes.reduce((b, n) => (Math.hypot(n.x - x, n.y - y) < Math.hypot(b.x - x, b.y - y) ? n : b));
function route(g, from, to) {
  const dist = g.search(from.i, null);
  if (dist[to.i] === Infinity) return null;
  const path = g.pathTo(to.i);
  return { cost: dist[to.i], nodes: path.map((i) => g.nodes[i]), edges: path.slice(1).map((i, k) => g.edge(path[k], i)) };
}

// Timings: the suite runs many files at once and the clock is shared with all of them, so by default the limits
// get room (they still catch a tick held up for a whole rebuild). STRICT_TIMING=1 holds them exactly, for a run of
// this file alone.
const LOAD = process.env.STRICT_TIMING ? 1 : 6;

test('a one-way deck: the route up goes through it, and the route down drops through it', () => {
  const { g, info } = walkerGraph(ladder());
  assert.equal(info.decks.length, 4);
  assert.ok(info.clear(22, 22.2, 0.3), 'a one-way deck is no wall to a body');
  assert.ok(Math.abs(info.groundBelow(22, 20).top - 22) < 0.01 && info.groundBelow(22, 20).oneWay, '...and it is ground to whatever comes down on it');
  const floor = nearest(g, 45, 40), top = nearest(g, 45, 22);
  assert.ok(Math.abs(floor.y - 40) < 0.1 && Math.abs(top.y - 22) < 0.1);
  const up = route(g, floor, top);
  assert.ok(up, 'no way up');
  const hops = up.edges.filter((e) => e.thru);
  assert.ok(hops.length >= 3, `${hops.length} hops up through a deck (the rungs and the hatch)`);
  assert.ok(hops.every((e) => e.type === JUMP));
  assert.ok(up.edges[up.nodes.findIndex((n) => Math.abs(n.y - 22) < 0.1) - 1].thru, 'the top floor is come onto through the hatch');
  const down = route(g, top, floor);
  assert.ok(down, 'no way down');
  assert.ok(down.edges.some((e) => e.type === THRU), 'the way down holds down on a deck');
  assert.ok(down.edges.filter((e) => e.type === JUMP).length === 0, 'nothing to jump on the way down');
  assert.ok(down.cost < up.cost);
  // The same floors with a plain plate for a hatch: no way between them at all.
  const shut = ladder();
  shut.solids = shut.solids.map((s) => (s.oneWay && s.pts[0][1] === 22 ? { ...s, oneWay: false } : s));
  const { g: g2 } = walkerGraph(shut);
  assert.equal(route(g2, nearest(g2, 45, 40), nearest(g2, 45, 22)), null);
});

// A lone walker and a dummy that never moves, on the ladder map.
function climb(from, to, seconds) {
  const map = ladder();
  MAPS[map.id] = map;
  try {
    return withEnv({ BOTSYNC: '1' }, () => withSeed(707, () => {
      const game = new Game({ mapId: map.id, bots: 0 });
      game.runEmpty = true;
      game.botTarget = 2;
      const dummy = game._newPlayer({ name: 'Dummy', bot: true, role: 'bot' });
      dummy.brain = { think: () => IDLE };
      dummy.respawnAt = 0;
      dummy.mech = new Mech(game.sim, dummy.pid, { body: 'walker', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, to[0], to[1]);
      const bot = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
      bot.brain = new BotBrain(game, bot, { seed: 7 });
      bot.respawnAt = 0;
      bot.mech = new Mech(game.sim, bot.pid, { body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'none'] }, from[0], from[1]);
      let heldDown = 0;
      for (let t = 0; t < seconds * TICK_RATE; t++) {
        game.tick();
        if (!bot.mech || !dummy.mech) return { died: true, t };
        if (bot.brain.jump && bot.brain.jump.down) heldDown++;
        if (Math.hypot(dummy.mech.x - bot.mech.x, dummy.mech.y - bot.mech.y) < 4.5) return { reached: true, t, heldDown };
      }
      return { reached: false, x: bot.mech.x, y: bot.mech.y };
    }));
  } finally { delete MAPS[map.id]; }
}

test('a walker climbs a ladder of one-way decks, and comes down through them', () => {
  const up = climb([45, 38], [40, 20.5], 40);
  assert.ok(up.reached, `did not get up: ${JSON.stringify(up)}`);
  const down = climb([45, 20], [8, 38.5], 30);
  assert.ok(down.reached, `did not get down: ${JSON.stringify(down)}`);
  assert.ok(down.heldDown > 0, 'it came down without dropping through a deck');
  console.log(`  up in ${(up.t / TICK_RATE).toFixed(1)} s, down in ${(down.t / TICK_RATE).toFixed(1)} s`);
});

test('pools: slag is routed round (over the bridge), and no bot plans to stand in any liquid', () => {
  // A basin in the floor, 14 m across, full of slag; a deck high over it reached by a step at either end.
  const basin = (kind) => tinyMap([R(-4, 40, 20, 46), R(34, 40, 64, 46), R(20, 44.5, 34, 46), R(14, 37, 18, 40), R(36, 37, 40, 40), R(17, 34, 37, 34.5)],
    [{ x0: 20, y0: 40.3, x1: 34, y1: 44.5, kind }], false);
  const { g, info } = walkerGraph(basin('slag'));
  assert.ok(info.hurtAt(27, 42), 'slag hurts');
  assert.ok(!info.fallSafe(27, 38), 'nothing is to come down in it');
  assert.ok(info.fallSafe(10, 38));
  for (const n of g.nodes) assert.ok(!info.liquidAt(n.x, n.y - 0.3, 0.2), `a node in the pool at ${n.x},${n.y}`);
  const a = nearest(g, 8, 40), b = nearest(g, 50, 40), r = route(g, a, b);
  assert.ok(r, 'no way round the pool');
  for (const n of r.nodes) assert.ok(n.x < 20 || n.x > 34 || n.y < 36, `the route goes through the pool at ${n.x},${n.y}`);
  assert.ok(r.nodes.some((n) => n.x > 20 && n.x < 34 && Math.abs(n.y - 34) < 0.1), 'the route crosses by the deck over the pool');
  assert.ok(r.cost > 42, 'further than the straight line through the slag');
  // Water does not hurt, and a flier may cross it low; but its bed is no floor either (a body floats in it).
  const w = walkerGraph(basin('water'));
  assert.ok(!w.info.hurtAt(27, 42) && w.info.liquidAt(27, 42));
  for (const n of w.g.nodes) assert.ok(!w.info.liquidAt(n.x, n.y - 0.3, 0.2));
  assert.ok(w.info.cellFree(27, 37) && !info.cellFree(27, 41.5), 'the flight grid is shut over slag only');
});

// ---- the Drift itself -----------------------------------------------------------------------------------------

test('a bot just ahead of the Scour moves on, and one caught behind it flees forward', () => {
  for (const [name, off] of [['just ahead of the edge', 2.5], ['behind the edge', -3]]) {
    const r = withSeed(4242, () => {
      const game = driftGame(0, 1);
      game.botTarget = 1;
      const map = game.map, edge0 = scourEdge(map, game.sim.tick);
      // On the road in the square the Scour is working through.
      const sq = map.drift.k0 + TRAIL, x = edge0 + off, y = map.drift.strip.floorAt(Math.floor(x / 1.5)) * 1.5 - 2;
      const bot = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
      bot.brain = new BotBrain(game, bot, { seed: 3 });
      bot.respawnAt = 0;
      bot.mech = new Mech(game.sim, bot.pid, { body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'none'] }, x, y);
      bot.mech.invuln = 0;
      const x0 = bot.mech.x;
      let evac = 0;
      for (let t = 0; t < 8 * TICK_RATE; t++) {
        game.tick();
        if (!bot.mech || !bot.mech.alive) return { died: t, sq };
        if (bot.brain.want === 'evac') evac++;
      }
      return { moved: bot.mech.x - x0, ahead: bot.mech.x - scourEdge(map, game.sim.tick), evac };
    });
    assert.ok(!('died' in r), `${name}: died after ${(r.died / TICK_RATE).toFixed(1)} s`);
    assert.ok(r.evac > 0, `${name}: it never made for safety`);
    assert.ok(r.moved > 3, `${name}: moved ${r.moved.toFixed(1)} m forward`);
    assert.ok(r.ahead > 4, `${name}: ended ${r.ahead.toFixed(1)} m ahead of the edge`);
  }
});

test('a target behind the Scour is not followed there', () => {
  withSeed(99, () => {
    const game = driftGame(0, 1);
    game.botTarget = 2;
    const map = game.map, strip = map.drift.strip, edge = scourEdge(map, game.sim.tick);
    const feet = (x) => strip.floorAt(Math.floor(x / 1.5)) * 1.5 - 2;
    const dummy = game._newPlayer({ name: 'Dummy', bot: true, role: 'bot' });
    dummy.brain = { think: () => IDLE };
    dummy.respawnAt = 0;
    dummy.mech = new Mech(game.sim, dummy.pid, { body: 'walker', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, edge - 2, feet(edge - 2));
    const bot = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
    bot.brain = new BotBrain(game, bot, { seed: 5 });
    bot.respawnAt = 0;
    bot.mech = new Mech(game.sim, bot.pid, { body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'none'] }, edge + SQ, feet(edge + SQ));
    let least = Infinity;
    for (let t = 0; t < 12 * TICK_RATE && bot.mech && bot.mech.alive; t++) {
      game.tick();
      if (bot.mech) least = Math.min(least, bot.mech.x - scourEdge(map, game.sim.tick));
    }
    assert.ok(bot.mech && bot.mech.alive, 'the bot died');
    assert.ok(least > 2, `it came within ${least.toFixed(1)} m of the edge after a target the Scour already had`);
  });
});

test('a step is worked out in slices: the old state serves meanwhile, and no tick is held up', () => {
  const { liveInfo, keyOf, pumpJobs, JOBS, LIVE } = _internals;
  const game = driftGame(0, 1);
  const first = liveInfo(game);
  assert.equal(first.key, keyOf(game.map));
  const was = game.map.navId;
  game.map.drift.stand(game.map.drift.k0 + 1);
  game.sim.setSolids(game.map.solids);
  const t0 = performance.now();
  assert.equal(liveInfo(game), first, 'the state before is what there is to go by');
  assert.ok(performance.now() - t0 < 8 * LOAD, `asking took ${(performance.now() - t0).toFixed(1)} ms`);
  assert.ok(JOBS.some((j) => j.key.startsWith('map:')), 'the new state is a job');
  let slices = 0, worst = 0;
  while (liveInfo(game) === first && slices < 2000) {
    game.sim.tick++;
    const t = performance.now();
    pumpJobs(game.sim);
    worst = Math.max(worst, performance.now() - t);
    slices++;
  }
  const next = liveInfo(game);
  assert.notEqual(next, first);
  assert.equal(next.key, keyOf(game.map));
  assert.equal(LIVE.get(game.map).prev, first, 'the state before is kept one step, for the graphs made of it');
  assert.ok(slices > 2 && worst < 15 * LOAD, `${slices} slices, the longest ${worst.toFixed(1)} ms`);
  assert.equal(next.navX1 - first.navX1, SQ, 'the bulkhead has moved on a square');
  assert.ok(was !== game.map.navId);
  console.log(`  new state in ${slices} slices, longest ${worst.toFixed(1)} ms`);
});

// ---- dug ground -----------------------------------------------------------------------------------------------

// A Drift that stands still (a quarter of the pace: no step for many minutes) on a strip of fixed seed, and the
// middle of a stretch of road there: rock, within a cell of level for 12 m either side, and open over it.
function roadGame(seed = 11) {
  const game = withEnv({ DRIFT_SPEED: '0.25' }, () => new Game({ mapId: 'drift', bots: 0, startedAt: null, drift: { seed } }));
  game.runEmpty = true;
  const strip = game.map.drift.strip, ok = (x) => { const f = strip.floorAt(x); if (strip.cell(x, f) !== ROCK) return false; for (let j = 1; j <= 4; j++) if (strip.cell(x, f - j) !== AIR) return false; return true; };
  for (let x = (TRAIL + 2) * N; x < (TRAIL + PLAY - 2) * N; x++) {
    const f = strip.floorAt(x);
    let good = true;
    for (let d = -8; d <= 8 && good; d++) good = ok(x + d) && Math.abs(strip.floorAt(x + d) - f) <= (Math.abs(d) > 2 ? 1 : 0);
    if (good) return { game, X: (x + 0.5) * CELL, Y: f * CELL, feet: (px) => strip.floorAt(Math.floor(px / CELL)) * CELL };
  }
  throw new Error(`no stretch of road on strip ${seed}`);
}
// What a MapInfo makes of the road round X: the surfaces that cross X at the road's level, and those in a bowl under it.
const across = (info, X, Y) => info.segs.filter((s) => s.x0 < X - 1 && s.x1 > X + 1 && Math.abs(s.yAt(X) - Y) < 0.6);
const bowl = (info, X, Y) => info.segs.filter((s) => s.x0 < X && s.x1 > X && s.yAt(X) > Y + 1 && s.yAt(X) < Y + 4);
const walker = () => withEnv({ BOTSYNC: '1' }, () => {
  const game = new Game({ bots: 0 });
  return _internals.calibrate(new Mech(game.sim, 99, { body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'none'] }, 66, 70), true);
});

test('a crater blown in the road is a bowl to stand in, and the road either side stops at its lips', () => {
  const { game, X, Y, feet } = roadGame();
  const info = (key) => { const i = new _internals.MapInfo(game.map, game.sim); i.key = key; for (const _ of i.build()); return i; };
  const before = info('before');
  assert.equal(across(before, X, Y).length, 1, 'the road is one surface through X');
  assert.ok(game.map.drift.dig(...quantDig(X, Y, 2.5, 1)), 'the dig changed no rock');
  // (The bowl is a run of edges 0.75 m long and less, each at its own slope: chained, they are one surface.)
  const after = info('after'), lip = after.segs.filter((s) => Math.abs(s.yAt(s.x1) - Y) < 1.2 && s.x1 < X && s.x1 > X - 4);
  assert.equal(across(after, X, Y).length, 0, 'a surface still runs across the crater at the road\'s level');
  const pit = bowl(after, X, Y);
  assert.equal(pit.length, 1, 'no surface in the bowl');
  assert.ok(pit[0].x1 - pit[0].x0 > 2, `the bowl is ${(pit[0].x1 - pit[0].x0).toFixed(2)} m across`);
  assert.ok(lip.length === 1 && after.segs.some((s) => Math.abs(s.yAt(s.x0) - Y) < 1.2 && s.x0 > X && s.x0 < X + 4), 'the road does not come up to the crater from both sides');
  assert.ok(!lip[0].lethal1, 'the lip of a bowl in dry ground is no deadly drop');
  // A pit that is not dug right through is got across: by a walk down and a jump out, or one jump over it.
  const cap = walker(), g = new _internals.NavGraph(after, cap);
  for (const _ of g.build());
  const a = nearest(g, X - 9, Y), b = nearest(g, X + 9, Y), r = route(g, a, b), back = route(g, b, a);
  assert.ok(r && back, 'no way across the crater');
  assert.ok(Math.abs(a.y - feet(X - 9)) < 1 && Math.abs(b.y - feet(X + 9)) < 1, 'the ends are not on the road');
  assert.ok(r.edges.some((e) => e.type !== WALK) && back.edges.some((e) => e.type !== WALK), 'the way across is a walk on the level');
});

test('after a dig a graph takes what still holds from the one before, and is the graph a build from nothing would give', () => {
  const { game, X, Y } = roadGame(14);
  const map = game.map, sig = (g) => g.nodes.flatMap((a) => a.out.map((e) => `${a.seg.sig}@${a.x}>${g.nodes[e.to].seg.sig}@${g.nodes[e.to].x}:${e.type}:${e.cost.toFixed(5)}:${!!e.boost}:${!!e.thru}`)).sort();
  const info = (key) => { const i = new _internals.MapInfo(map, game.sim); i.key = key; for (const _ of i.build()); return i; };
  const cap = walker();
  let g = new _internals.NavGraph(info('d0'), cap), took = 0, whole = 0;
  for (const _ of g.build());
  for (const [k, [dx, dy, R, S]] of [[-6, 0, 2.5, 1], [9, 0.5, 1.2, 1], [-11, 0, 3.5, 0.7], [3, -1, 2, 1]].entries()) {
    assert.ok(map.drift.dig(...quantDig(X + dx, Y + dy, R, S)), `dig ${k} changed no rock`);
    const next = info(`d${k + 1}`), t0 = performance.now(), part = new _internals.NavGraph(next, cap, g);
    for (const _ of part.build());
    const t1 = performance.now(), full = new _internals.NavGraph(next, cap);
    for (const _ of full.build());
    took += t1 - t0; whole += performance.now() - t1;
    assert.deepEqual(sig(part), sig(full), `dig ${k}: the graph taken from the one before is not the one built from nothing`);
    g = part;
  }
  console.log(`  four digs: graphs from the one before ${took.toFixed(1)} ms, from nothing ${whole.toFixed(1)} ms`);
});

test('a dig is taken up a slice a tick, at most once every DIG_GAP ticks, and no tick is held up', () => {
  const { liveInfo, keyOf, pumpJobs, JOBS, LIVE, DIG_GAP } = _internals;
  const { game, X, Y } = roadGame(), map = game.map, sim = game.sim;
  const first = liveInfo(game);
  const queued = () => JOBS.some((j) => j.key.startsWith('map:'));
  // Run until the bots' map is the ground as it is, or a limit; the longest any tick's bot work took.
  const until = (limit) => {
    let ticks = 0, worst = 0;
    while (liveInfo(game).key !== keyOf(map) && ticks < limit) {
      sim.tick++; ticks++;
      const t = performance.now();
      liveInfo(game); pumpJobs(sim);
      worst = Math.max(worst, performance.now() - t);
    }
    return { ticks, worst };
  };
  sim.tick += DIG_GAP;   // (long enough after the map was first taken up that a dig is taken up at once)
  assert.ok(map.drift.dig(...quantDig(X, Y, 2.5, 1)));
  const t0 = performance.now();
  assert.equal(liveInfo(game), first, 'the ground before the dig is what there is to go by');
  assert.ok(performance.now() - t0 < 8 * LOAD, `asking took ${(performance.now() - t0).toFixed(1)} ms`);
  assert.ok(queued(), 'the dug ground is a job');
  const one = until(600), dug = liveInfo(game);
  assert.equal(dug.key, keyOf(map), `not taken up in ${one.ticks} ticks`);
  assert.ok(one.ticks < 60 * LOAD && one.worst < 15 * LOAD, `taken up in ${one.ticks} ticks, the longest ${one.worst.toFixed(1)} ms`);
  assert.equal(LIVE.get(map).prev, first);
  assert.ok(across(first, X, Y).length === 1 && across(dug, X, Y).length === 0 && bowl(dug, X, Y).length === 1, 'the bots\' map does not show the crater');
  // A second dig straight after waits its turn: nothing is started on it until DIG_GAP ticks after the first was taken up.
  assert.ok(map.drift.dig(...quantDig(X + 6, Y, 1.5, 1)));
  const at = LIVE.get(map).at;
  for (; sim.tick < at + DIG_GAP - 1; sim.tick++) { assert.equal(liveInfo(game), dug); assert.ok(!queued(), `started ${sim.tick - at} ticks after the last`); pumpJobs(sim); }
  const two = until(600);
  assert.equal(liveInfo(game).key, keyOf(map));
  assert.ok(sim.tick - at >= DIG_GAP && two.worst < 15 * LOAD, `the second taken up ${sim.tick - at} ticks after the first, the longest ${two.worst.toFixed(1)} ms`);
  console.log(`  a crater taken up in ${one.ticks} ticks (longest ${one.worst.toFixed(1)} ms), the next ${sim.tick - at} ticks after it`);
});

test('ground dug every tick for four seconds: new states keep being taken up, no tick is held up, and the last soon after it stops', () => {
  const { liveInfo, keyOf, navGraph, pumpJobs, DIG_WAIT } = _internals;
  const { game, X, Y } = roadGame(), map = game.map, sim = game.sim, cap = walker();
  // Like a bot: the graph for the newest state there is, taken from the one it has (navGraph's job), as it comes.
  let info = liveInfo(game), g = navGraph(info, cap, true, 0), states = 0, worst = 0, dug = 0;
  const tick = () => {
    sim.tick++;
    const t = performance.now();
    const now = liveInfo(game);
    if (now !== info) { info = now; states++; }
    g = navGraph(info, cap, false, 0, g) || g;
    pumpJobs(sim);
    worst = Math.max(worst, performance.now() - t);
  };
  for (let t = 0; t < 4 * TICK_RATE; t++) {
    // (a pick working along the road: a bite every tick, each a little further on)
    if (map.drift.dig(...quantDig(X - 10 + t * 0.08, Y + 0.3, 0.9, 0.6))) dug++;
    tick();
  }
  assert.ok(dug > 2 * TICK_RATE, `only ${dug} of the digs changed rock`);
  assert.ok(states >= 2, `${states} states taken up in four seconds of digging`);
  const stop = sim.tick;
  while ((info.key !== keyOf(map) || g.info !== info) && sim.tick - stop < 1200) tick();
  assert.equal(info.key, keyOf(map), 'never caught up with the ground as it is');
  assert.equal(g.info, info, 'no graph of it');
  assert.ok(sim.tick - stop < DIG_WAIT + 60 * LOAD, `caught up ${sim.tick - stop} ticks after the digging stopped`);
  assert.ok(worst < 15 * LOAD, `the longest tick's bot work took ${worst.toFixed(1)} ms`);
  console.log(`  ${dug} digs, ${states} states taken up while digging, caught up ${sim.tick - stop} ticks after, longest ${worst.toFixed(1)} ms`);
});

test('a bot sent across a crater blown in the road ahead of it gets across', () => {
  for (const R of [2.5, 3.5]) {
    const r = withSeed(31337, () => {
      const { game, X, Y, feet } = roadGame();
      game.botTarget = 2;
      const dummy = game._newPlayer({ name: 'Dummy', bot: true, role: 'bot' });
      dummy.brain = { think: () => IDLE };
      dummy.respawnAt = 0;
      dummy.mech = new Mech(game.sim, dummy.pid, { body: 'walker', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, X + 12, feet(X + 12) - 2);
      const bot = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
      bot.brain = new BotBrain(game, bot, { seed: 7 });
      bot.respawnAt = 0;
      bot.mech = new Mech(game.sim, bot.pid, { body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'none'] }, X - 14, feet(X - 14) - 2);
      bot.mech.invuln = 0;
      // It knows the road whole and is on its way; then the road is blown out in front of it.
      for (let t = 0; t < 20; t++) game.tick();
      const x0 = bot.mech.x;
      game.sim.dig(X, Y, R, 1);
      game.tick();
      if (!(game.map.drift.rev > 0)) return { undug: true };
      for (let t = 0; t < 20 * TICK_RATE; t++) {
        game.tick();
        if (!bot.mech || !dummy.mech) return { died: t, x0, X };
        if (bot.mech.x > X + 4 && Math.hypot(dummy.mech.x - bot.mech.x, dummy.mech.y - bot.mech.y) < 5) return { t, x0, X, knew: bot.brain.info.key === _internals.keyOf(game.map) };
      }
      return { x: bot.mech.x, y: bot.mech.y, X, x0 };
    });
    assert.ok(!r.undug, 'the blast dug nothing');
    assert.ok(r.x0 < r.X - 4, `R ${R}: the bot was at ${r.x0?.toFixed(1)}, already over the crater at ${r.X} when it was dug`);
    assert.ok('t' in r, `R ${R}: did not get across: ${JSON.stringify(r)}`);
    assert.ok(r.knew, `R ${R}: across, but its map of the ground still has no crater`);
    console.log(`  a crater ${R} m in radius crossed in ${(r.t / TICK_RATE).toFixed(1)} s`);
  }
});

test('a rover bot down in a crater climbs a wall and kicks off it to get out', () => {
  for (const side of [1, -1]) {
    // (BOTSYNC: its measures taken at once, not a slice a tick by the clock, so the run is the same every time.)
    const r = withEnv({ BOTSYNC: '1' }, () => withSeed(31337, () => {
      const { game, X, Y, feet } = roadGame();
      game.botTarget = 2;
      // A bowl about 3.3 m deep with sheer upper sides, dug before anyone is about (a blast's dig, map.drift.dig).
      assert.ok(game.map.drift.dig(...quantDig(X, Y + 1, 2.2, 1)), 'the dig took no rock');
      game.sim.setSolids(game.map.solids);
      let depth = 0;
      while (depth < 6 && !game.map.drift.solidAt(X, Y + depth + 0.05)) depth += 0.05;
      const dummy = game._newPlayer({ name: 'Dummy', bot: true, role: 'bot' });
      dummy.brain = { think: () => IDLE };
      dummy.respawnAt = 0;
      dummy.mech = new Mech(game.sim, dummy.pid, { body: 'walker', material: 'tungsten', modules: [], weapons: ['none', 'none'] }, X + side * 14, feet(X + side * 14) - 2);
      const bot = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
      bot.brain = new BotBrain(game, bot, { seed: 7 });
      bot.respawnAt = 0;
      bot.mech = new Mech(game.sim, bot.pid, { body: 'rover', material: 'steel', modules: [], weapons: ['sword', 'none'] }, X, Y + depth - 1.4);
      bot.mech.invuln = 0;
      let kicked = false;
      for (let t = 0; t < 8 * TICK_RATE; t++) {
        game.tick();
        if (!bot.mech || !dummy.mech) return { died: t };
        kicked ||= !!bot.brain.scale;
        if (bot.mech.y < Y - 0.2 && Math.abs(bot.mech.x - X) > 3.2) return { t, depth, kicked };
      }
      return { x: bot.mech.x - X, y: bot.mech.y - Y, depth };
    }));
    assert.ok(r.depth > 3, `the crater is ${r.depth} m deep`);
    assert.ok('t' in r && r.t < 5 * TICK_RATE, `toward ${side > 0 ? 'the right' : 'the left'}: not out: ${JSON.stringify(r)}`);
    assert.ok(r.kicked, 'out, but not by climbing');
    console.log(`  a rover bot out of a ${r.depth.toFixed(1)} m crater in ${(r.t / TICK_RATE).toFixed(1)} s, headed ${side > 0 ? 'right' : 'left'}`);
  }
});

test('six bots, three minutes at twenty times the pace: few die to the Scour, they fight, and no tick is long', () => {
  const r = withJobSlices(25, () => withSeed(20260, () => {
    const game = driftGame(6, 20), sim = game.sim;
    const causes = {}, kill = sim.killMech.bind(sim);
    sim.killMech = (m, by, cause = 'fall') => {
      if (m.alive) { const c = cause === 'scour' ? 'scour' : by ? 'pilot' : cause; causes[c] = (causes[c] || 0) + 1; }
      return kill(m, by, cause);
    };
    let worst = 0, worstAt = 0, over = 0;
    for (let t = 0; t < 180 * TICK_RATE; t++) {
      const t0 = performance.now();
      game.tick();
      const dt = performance.now() - t0;
      if (t >= 10 * TICK_RATE) { if (dt > worst) { worst = dt; worstAt = t; } if (dt > 50) over++; }
    }
    return { causes, worst, worstAt, over, steps: game.map.drift.k0, alive: sim.mechs.size };
  }));
  const deaths = Object.values(r.causes).reduce((a, b) => a + b, 0), scour = r.causes.scour || 0;
  console.log(`  ${JSON.stringify(r.causes)}, ${r.steps} steps, longest tick ${r.worst.toFixed(1)} ms (tick ${r.worstAt})`);
  assert.ok(r.steps >= 19, `${r.steps} steps`);
  assert.ok((r.causes.pilot || 0) >= 15, `only ${r.causes.pilot || 0} kills by pilots`);
  // (a bot wedged in a corner is caught now and then, at this pace: a couple in three minutes)
  assert.ok(scour <= Math.max(2, deaths * 0.05), `${scour} of ${deaths} deaths were the Scour's`);
  // (the whole suite runs many files at once: a handful of long ticks then are the machine, not the game)
  assert.ok(r.over <= (LOAD > 1 ? 180 * TICK_RATE * 0.005 : 0), `${r.over} ticks over 50 ms after warm-up, the longest ${r.worst.toFixed(1)} ms`);
  assert.ok(r.alive >= 3);
});

test('the graphs kept are bounded: the ones longest out of use go, never one a bot goes by now', () => {
  const { GRAPHS, trimGraphs, GRAPH_IDLE_MS } = _internals, before = [...GRAPHS];
  GRAPHS.clear();
  try {
    const now = 1e9;
    for (let i = 0; i < 20; i++) GRAPHS.set(`g${i}`, { used: i < 5 ? now - 10 : now - GRAPH_IDLE_MS * 2 - i });
    trimGraphs(12, now);
    assert.equal(GRAPHS.size, 12);
    for (let i = 0; i < 5; i++) assert.ok(GRAPHS.has(`g${i}`), `g${i} was in use`);
    assert.ok(GRAPHS.has('g5') && !GRAPHS.has('g19'), 'the longest out of use first');
    trimGraphs(2, now);
    assert.equal(GRAPHS.size, 5, 'all in use: they stay, past the bound');
  } finally { GRAPHS.clear(); for (const [k, g] of before) GRAPHS.set(k, g); }
});

test('a bot marks the graph it goes by as in use', () => {
  withSeed(3, () => withEnv({ BOTSYNC: '1' }, () => {
    const game = new Game({ bots: 0 });
    game.runEmpty = true; game.botTarget = 1;
    const p = game._newPlayer({ name: 'Bot', bot: true, role: 'bot' });
    p.brain = new BotBrain(game, p, { seed: 5 }); p.respawnAt = 0;
    p.mech = new Mech(game.sim, p.pid, { body: 'walker', material: 'steel', modules: [], weapons: ['sword', 'none'] }, 66, 70);
    game.tick();
    const g = p.brain.graph;
    g.used = -1;
    for (let t = 0; t < 120; t++) game.tick();
    assert.ok(p.brain.graph === g && g.used > 0);
  }));
});
