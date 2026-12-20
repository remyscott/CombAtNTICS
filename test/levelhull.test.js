// Hull by level (shared/upgrades.js levelHull): +8% of the whole build's hull for every level above the start, from
// the pilot's level and not the loadout, the same for everyone the game drops in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { DUMMY_LINEUP } from '../src/game/dummies.js';
import { Sim } from '../shared/sim/sim.js';
import { Mech } from '../shared/sim/mech.js';
import { normalizeLoadout } from '../shared/parts/index.js';
import { levelHull, START_POINTS, MAX_POINTS } from '../shared/upgrades.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const EMPTY = { solids: [], bounds: { x0: -50, y0: -50, x1: 50, y1: 50, killY: 1e9 } };
const base = (loadout) => new Mech(new Sim({ map: EMPTY, authoritative: false }), 1, loadout, 0, 0).maxHp;
const fakeWs = () => ({
  readyState: 1, sent: [], on() {}, close() { this.readyState = 3; },
  send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); },
});
const user = (name, loadout = null) => ({ sid: `t:${name}`, id: null, name, guest: true, role: 'player', loadout, chatBanned: false });
const run = (g, n) => { for (let i = 0; i < n; i++) g.tick(); };
const HOVER = { body: 'hover', material: 'steel', weapons: ['none', 'none'], modules: [], armor: 0, size: 0 };

test('the multiplier: x1 at the start, 8% a level, no cap', () => {
  near(levelHull(START_POINTS), 1);
  near(levelHull(3), 1.08);
  near(levelHull(MAX_POINTS), 2.04);
  near(levelHull(25), 2.84);
  for (const low of [1, 0, -3, undefined, null, NaN]) assert.equal(levelHull(low), 1, String(low));
});

test('it multiplies the whole hull: material, plating and size', () => {
  const l = normalizeLoadout({ ...HOVER, material: 'titanium', armor: 3, size: 1 }, 99);
  const m = new Mech(new Sim({ map: EMPTY, authoritative: false }), 1, l, 0, 0, null, 15);
  assert.equal(m.maxHp, Math.round(100 * 1.15 * 1.45 * 1.25 ** 2 * 2.04));
  assert.equal(m.hp, m.maxHp);
});

test('a pilot drops in with the hull of their level, and the wire says so', () => {
  const g = new Game({ bots: 0, maxPoints: 20 });
  const ws = fakeWs(), want = { 2: 100, 15: 204, 20: 244 }, pilots = {};
  for (const level of [2, 15, 20]) {
    pilots[level] = g.addClient(level === 2 ? ws : fakeWs(), user(`L${level}`, HOVER));
    pilots[level].points = level;
  }
  run(g, 60);
  const spawns = ws.sent.filter((m) => m.t !== 'welcome').flatMap((m) => Object.values(m).filter(Array.isArray).flat()).filter((s) => s?.maxHp && s.loadout);
  for (const [level, hp] of Object.entries(want)) {
    const p = pilots[level];
    assert.equal(p.level, +level);
    assert.equal(p.mech.maxHp, hp, `level ${level}`);
    assert.equal(p.mech.hp, hp);
    const s = spawns.find((x) => x.pid === p.pid);
    assert.deepEqual([s?.hp, s?.maxHp], [hp, hp], `level ${level} on the wire`);
  }
  // Someone who joins later is told the same.
  const late = fakeWs();
  g.addClient(late, user('Late'));
  const welcome = late.sent.find((m) => m.t === 'welcome');
  for (const [level, hp] of Object.entries(want)) assert.equal(welcome.mechs.find((m) => m.pid === pilots[level].pid).maxHp, hp);
  g.shutdown();
});

test('bots and the sandbox\'s dummies follow the same rule', () => {
  for (const g of [new Game({ bots: 3 }), new Game({ mapId: 'crucible', sandbox: true, dummies: DUMMY_LINEUP.length })]) {
    g.addClient(fakeWs(), user('Ada'));
    for (let i = 0; i < 400; i++) {   // (bots come in one at a time: raised as they do, before they drop)
      for (const p of g.players.values()) if (p.bot && !p.dummy && !p.mech) p.points = 9;
      g.tick();
    }
    const flying = [...g.players.values()].filter((p) => p.bot && p.mech);
    assert.ok(flying.some((p) => p.level > START_POINTS), 'some above the start level');
    for (const p of flying) {
      const want = base(p.loadout) * levelHull(p.level);
      assert.ok(Math.abs(p.mech.maxHp - want) <= 1.6, `${p.name} at level ${p.level}: ${p.mech.maxHp}, not ${want}`);   // (both rounded)
    }
    g.shutdown();
  }
});
