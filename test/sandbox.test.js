// The sandbox lobby (src/game/game.js sandbox: true, src/game/dummies.js): training dummies that never fight back,
// any level the pilot picks, nothing counted, and pilots unable to hurt each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { normalizeEntry } from '../src/game/lobbies.js';
import { DUMMY_LINEUP, dummyAt } from '../src/game/dummies.js';
import { loadoutCost, START_POINTS, MAX_POINTS } from '../shared/parts/index.js';

const fakeWs = () => ({
  readyState: 1, sent: [], on() {}, close() { this.readyState = 3; },
  send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); },
});
let nextSid = 1;
const user = (name) => ({ sid: `t:${name}:${nextSid++}`, id: null, name, guest: true, role: 'player', loadout: null, chatBanned: false });
const sandbox = (extra = {}) => new Game({ mapId: 'crucible', bots: 5, sandbox: true, dummies: DUMMY_LINEUP.length, ranked: true, ...extra });
const run = (g, n) => { for (let i = 0; i < n; i++) g.tick(); };
const GUN = { body: 'rover', material: 'steel', weapons: ['pistol', 'none'], modules: [], armor: 0, size: 0 };

test('a sandbox entry: unranked, no bots, a dummy of each in the lineup', () => {
  const d = normalizeEntry({ id: 'sb', sandbox: true, bots: 9, ranked: true });
  assert.deepEqual([d.sandbox, d.bots, d.ranked, d.dummies], [true, 0, false, DUMMY_LINEUP.length]);
  assert.equal(normalizeEntry({ id: 'x' }).sandbox, false);
});

test('every dummy is unarmed, has no modules, and fits its level', () => {
  for (let i = 0; i < DUMMY_LINEUP.length; i++) {
    const d = dummyAt(i);
    assert.deepEqual(d.loadout.weapons, ['none', 'none'], d.name);
    assert.deepEqual(d.loadout.modules, [], d.name);
    assert.ok(loadoutCost(d.loadout) <= d.level, d.name);
  }
  assert.notEqual(dummyAt(0).name, dummyAt(DUMMY_LINEUP.length).name, 'a second lap has its own names');
});

test('dummies arrive with a pilot, stand idle, and no bots come', () => {
  const g = sandbox();
  assert.equal(g.ranked, false);
  g.addClient(fakeWs(), user('Ada'));
  run(g, 120);
  const dummies = [...g.players.values()].filter((p) => p.dummy);
  assert.equal(dummies.length, DUMMY_LINEUP.length);
  assert.equal([...g.players.values()].filter((p) => p.bot && !p.dummy).length, 0, 'no roster bots');
  for (const d of dummies) {
    assert.ok(d.mech, `${d.name} is in the arena`);
    assert.equal(d.mech.input.buttons, 0, `${d.name} presses nothing`);
  }
  g.shutdown();
});

test('the pilot flies the level they ask for, and a death neither moves it nor ends a run', () => {
  const g = sandbox();
  const p = g.addClient(fakeWs(), user('Ada'));
  g._onMessage(p, { t: 'loadout', loadout: GUN, level: 11 });
  assert.equal(p.points, 11);
  g._onMessage(p, { t: 'loadout', loadout: GUN, level: 99 });
  assert.equal(p.points, MAX_POINTS, 'held to the lobby\'s levels');
  g._onMessage(p, { t: 'loadout', loadout: GUN, level: 0 });
  assert.equal(p.points, START_POINTS);
  g._onMessage(p, { t: 'loadout', loadout: GUN, level: MAX_POINTS });
  run(g, 60);
  assert.ok(p.mech);
  assert.equal(p.level, MAX_POINTS);
  p.mech.invuln = 0;
  g.sim.killMech(p.mech, 0, 'command');
  run(g, 2);
  assert.equal(p.points, MAX_POINTS, 'still the level picked');
  assert.ok(!p.ws.sent.some((m) => m.t === 'over'), 'no run ends');
  assert.equal(p.hold, false, 'no hangar hold: straight back in');
  run(g, 120);
  assert.ok(p.mech, 'dropped back in by itself');
  g.shutdown();
});

test('a new build while flying swaps in when the menu closes', () => {
  const g = sandbox({ dummies: 0 });
  const p = g.addClient(fakeWs(), user('Ada'));
  g._onMessage(p, { t: 'loadout', loadout: GUN, level: 5 });
  run(g, 60);
  const first = p.mech;
  assert.ok(first);
  g._onMessage(p, { t: 'hold', on: true });
  g._onMessage(p, { t: 'loadout', loadout: { ...GUN, body: 'walker' }, level: 8 });
  assert.equal(p.mech, first, 'not while the menu is open');
  g._onMessage(p, { t: 'hold', on: false });
  assert.notEqual(p.mech, first);
  assert.equal(p.mech.loadout.body, 'walker');
  assert.equal(p.level, 8);
  g.shutdown();
});

test('pilots cannot hurt each other; dummies take the hits and count no stats', () => {
  const g = sandbox();
  const a = g.addClient(fakeWs(), user('Ada'));
  const b = g.addClient(fakeWs(), user('Bo'));
  run(g, 120);
  for (const m of g.sim.mechs.values()) m.invuln = 0;
  const hp = b.mech.hp;
  assert.equal(g.sim.damage(b.mech.core, 50, a.pid), 0, 'pilot on pilot: nothing');
  assert.equal(b.mech.hp, hp);
  const d = [...g.players.values()].find((p) => p.dummy);
  assert.ok(g.sim.damage(d.mech.core, 5, a.pid) > 0, 'pilot on dummy: it lands');
  assert.ok(g.sim.damage(a.mech.core, 5, 0) > 0, 'the map still hurts');
  g.shutdown();
});

test('the welcome tells the browser it is a sandbox', () => {
  const g = sandbox();
  const ws = fakeWs();
  g.addClient(ws, user('Ada'));
  assert.equal(ws.sent.find((m) => m.t === 'welcome').rules.sandbox, true);
  g.shutdown();
});

test('a pilot who swaps builds and leaves before the next tick leaves no mech behind in anyone\'s browser', () => {
  const g = sandbox({ dummies: 0 }), watcher = fakeWs();
  g.addClient(watcher, user('Ada'));
  const p = g.addClient(fakeWs(), user('Bob'));
  g._onMessage(p, { t: 'loadout', loadout: GUN, level: 11 });
  p.hold = false;
  run(g, 60);
  assert.ok(p.mech);
  watcher.sent.length = 0;
  g._onMessage(p, { t: 'loadout', loadout: { ...GUN, body: 'hover' }, level: 11 });
  g.removePlayer(p);
  run(g, 5);
  // (a browser told of a mech builds it, bodies and all, and has nothing to take it away again by)
  const told = watcher.sent.filter((m) => m.t === 'tick').flatMap((m) => m.mech || []);
  assert.deepEqual(told.filter((m) => m.pid === p.pid), []);
  g.shutdown();
});
