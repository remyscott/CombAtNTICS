// Digging the ground in a running game: blasts ask the Sim for digs, which wait for the end of the step and go
// through the map's hook (the Drift's map.drift.dig); the Game sends what changed, and a browser that takes the
// welcome's dig state and those messages ends with the server's ground point for point.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../shared/sim/sim.js';
import { MAPS, foundry } from '../shared/maps.js';
import { Game } from '../src/game/game.js';
import { quantDig } from '../shared/terrain/index.js';
import { TRAIL, PLAY, N, ROCK, pass } from '../shared/drift.js';
import { CELL } from '../shared/cavern.js';
import { TICK_RATE } from '../shared/constants.js';

const pts = (map) => JSON.stringify(map.solids.map((s) => s.pts));
// A level stretch of road five cells wide with rock four deep under it, in the play area: [x (m), floor (m)].
const floorSpot = (map, from = 3) => {
  const st = map.drift.strip, ok = (c) => { const f = st.floorAt(c); return [0, 1, 2, 3].every((d) => st.cell(c, f + d) === ROCK) && pass(st.cell(c, f - 1)); };
  let x = (map.drift.k0 + TRAIL + from) * N;
  while (![x - 2, x - 1, x, x + 1, x + 2].every(ok)) x++;
  assert.ok(x < (map.drift.k0 + TRAIL + PLAY) * N - 2, 'no floor to dig in the play area');
  return [(x + 0.5) * CELL, st.floorAt(x) * CELL];
};

test('a blast in a step asks for its dig after the step; a browser\'s sim and a map with no hook dig nothing', () => {
  for (const [authoritative, hook] of [[true, true], [false, true], [true, false]]) {
    const sim = new Sim({ map: foundry, authoritative }), log = [];
    if (hook) sim.digOf = (...d) => { log.push({ d, inStep: sim._stepping || sim.world.isLocked() }); return true; };
    // the blast goes off inside planck's step, from a contact, as a round's burst would
    let boomed = false;
    sim.world.on('begin-contact', () => { if (!boomed) { boomed = true; sim.explode(60, 69, 4.6, 50, 16); log.push('boom'); } });
    sim.spawn('crate', { x: 60, y: 67 });
    for (let i = 0; i < TICK_RATE * 2 && !boomed; i++) sim.step();
    assert.ok(boomed, 'the crate never landed');
    const want = quantDig(60, 69, 4.6 * 0.45, 0.25 + 0.75 * 50 / 90);
    if (authoritative && hook) {
      assert.equal(log.length, 2);
      assert.equal(log[0], 'boom');
      assert.deepEqual(log[1], { d: want, inStep: false }, 'the dig was taken inside the step');
      assert.deepEqual(sim.dug, want);
    } else {
      assert.deepEqual(log, ['boom']);
      assert.deepEqual(sim.dug, []);
    }
    sim.dig(60, 69, 2, 1);
    sim.step();
    assert.equal(log.filter((l) => l.d).length, authoritative && hook ? 2 : 0);
  }
});

test('a blast\'s dig can be changed or left out, is not sent with the boom, and a line blast digs a row', () => {
  const sim = new Sim({ map: foundry }), digs = [];
  sim.digOf = (...d) => { digs.push(d); return false; };
  sim.explode(50, 60, 3, 20, 5, 0, 'blast', null, { s: 'shock', dig: { r: 1.5 } });
  sim.explode(52, 60, 3, 20, 5, 0, 'blast', null, { dig: false });
  sim.step();
  assert.deepEqual(digs, [quantDig(50, 60, 1.5, 0.25 + 0.75 * 20 / 90)]);
  assert.deepEqual(sim.dug, [], 'a dig that changed nothing is not kept to send');
  const booms = sim.events.filter((e) => e.t === 'boom');
  assert.equal(booms.length, 2);
  assert.equal(booms[0].s, 'shock');
  assert.ok(booms.every((e) => !('dig' in e)));
  digs.length = 0;
  sim.explodeLine(40, 60, 52, 60, 2, 30, 5);
  sim.step();
  assert.ok(digs.length >= 4 && digs.length <= 8, `${digs.length} discs`);
  assert.deepEqual([digs[0][0], digs.at(-1)[0]], [40 * 8, 52 * 8], 'the row runs end to end');
  assert.ok(digs.every((d) => d[1] === 60 * 8 && d[2] === Math.round(2 * 0.45 * 8)));
});

test('a thing asleep on ground that is dug away falls', () => {
  const map = MAPS.drift.instance({ k0: 5 }), sim = new Sim({ map });
  sim.digOf = (X, Y, R, S) => map.drift.dig(X, Y, R, S);
  const [x, floor] = floorSpot(map), crate = sim.spawn('crate', { x, y: floor - 1.2 });
  for (let i = 0; i < TICK_RATE * 3; i++) sim.step();
  const rest = crate.body.getPosition().y, before = new Set(map.solids);
  crate.body.setAwake(false);
  sim.dig(x, floor + 1.5, 2.6, 1);
  assert.ok(map.drift.solidAt(x, floor + 1), 'dug before the step was over');
  sim.step();
  assert.ok(!map.drift.solidAt(x, floor + 1));
  assert.equal(sim.dug.length, 4);
  // the sim's ground is the map's: new pieces have fixtures, the ones that went have none
  const fixtures = new Set();
  for (let f = sim.ground.getFixtureList(); f; f = f.getNext()) fixtures.add(f.getUserData());
  for (const s of map.solids) assert.ok(fixtures.has(s), 'a piece of the ground has no fixture');
  for (const s of before) if (!map.solids.includes(s)) assert.ok(!fixtures.has(s), 'a piece that was dug away is still there');
  for (let i = 0; i < TICK_RATE * 2; i++) sim.step();
  assert.ok(crate.body.getPosition().y > rest + 1.5, `the crate went from ${rest.toFixed(2)} to ${crate.body.getPosition().y.toFixed(2)}`);
});

test('a blast on the Drift\'s floor digs it, the lobby says so, and a browser fed the welcome and the digs has the same ground', () => {
  const game = new Game({ mapId: 'drift', bots: 0, startedAt: null });   // (the strip of the seed alone: the same ground every run)
  game.runEmpty = true;
  game._stockCrates = () => {};
  const sent = [], map = game.map;
  game.broadcast = (m) => sent.push(JSON.parse(JSON.stringify(m)));
  const blank = MAPS.drift.instance({ k0: map.drift.k0, speed: map.drift.speed, seed: map.drift.seed, height: map.drift.height });
  assert.equal(pts(blank), pts(map), 'a fresh copy of the lobby\'s map is not the same ground');
  const [x, floor] = floorSpot(map), was = pts(map);
  game.tick();
  game.sim.explode(x, floor, 4.6, 50, 16);   // (between ticks: taken at the end of the next step)
  assert.equal(pts(map), was);
  game.tick();
  assert.notEqual(pts(map), was, 'the floor was not dug');
  assert.ok(!map.drift.solidAt(x, floor + 0.5));
  const digs = sent.filter((m) => m.t === 'dig');
  assert.equal(digs.length, 1);
  assert.deepEqual(digs[0], { t: 'dig', tick: game.sim.tick, d: quantDig(x, floor, 4.6 * 0.45, 0.25 + 0.75 * 50 / 90) });
  // a browser joins: its welcome carries what has been dug
  const frames = [], ws = { readyState: 1, on() {}, send(f) { frames.push(f); } };
  const player = game.addClient(ws, { sid: 'd', id: null, name: 'Digger', guest: true, role: 'guest', chatBanned: false });
  const welcome = JSON.parse(frames.find((f) => typeof f === 'string' && f.includes('"welcome"')));
  assert.ok(welcome.dig?.sq.length > 0, 'the welcome has no dig state');
  const at = sent.length;
  // then more is dug, twice in one step (the second into the hole the first made)
  const [x2, floor2] = floorSpot(map, 5);
  game.sim.explode(x2, floor2, 6, 130, 14);
  game.sim.explode(x2 + 2, floor2 + 1, 3, 40, 8);
  for (let i = 0; i < 3; i++) game.tick();
  const later = sent.slice(at).filter((m) => m.t === 'dig');
  assert.equal(later.length, 1);
  assert.ok(later[0].d.length >= 8 && later[0].d.length % 4 === 0);
  // the browser's copy: stood where the welcome says, loaded with its dig state, then each dig as it came
  const w = welcome.drift, copy = MAPS.drift.instance({ k0: w.k0, speed: w.speed, seed: w.seed, height: w.height, only: w.only ?? null });
  assert.ok(copy.drift.setDigState(welcome.dig));
  for (const m of later) for (let i = 0; i < m.d.length; i += 4) copy.drift.dig(...m.d.slice(i, i + 4));
  assert.equal(pts(copy), pts(map), 'the browser\'s ground is not the server\'s');
  // and one that saw every dig from the start has it too
  for (const m of sent.filter((m) => m.t === 'dig')) for (let i = 0; i < m.d.length; i += 4) blank.drift.dig(...m.d.slice(i, i + 4));
  assert.equal(pts(blank), pts(map));
  game.removePlayer(player);
});
