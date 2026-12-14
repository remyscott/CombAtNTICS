// The best-runs board: accounts.recordRun / bestRuns (two runs per player, best first), Game._endRun recording a
// run and pushing the board, and GET /api/runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { createAccounts, RUNS_PER_PLAYER } from '../src/accounts.js';
import { createApiRouter } from '../src/http.js';
import { Game } from '../src/game/game.js';

const fresh = () => createAccounts(openDb(':memory:'));
const board = (accounts, n) => accounts.bestRuns(n).map((r) => [r.name, r.score]);

test('the board is ordered by score, best first, ties to the earlier run', () => {
  const a = fresh();
  a.recordRun({ name: 'Ann', score: 3.5, kills: 4 });
  a.recordRun({ name: 'Bob', score: 7.25, kills: 6, bot: true });
  a.recordRun({ name: 'Cat', score: 1 });
  a.recordRun({ name: 'Dan', score: 3.5 });
  assert.deepEqual(board(a), [['Bob', 7.25], ['Ann', 3.5], ['Dan', 3.5], ['Cat', 1]]);
  const [bob] = a.bestRuns(1);
  assert.deepEqual(bob, { name: 'Bob', score: 7.25, kills: 6, bot: true });
  // Scores are kept to two decimals, as _endRun announces them.
  a.recordRun({ name: 'Eve', score: 2 / 3 });
  assert.equal(a.bestRuns().find((r) => r.name === 'Eve').score, 0.67);
});

test('each player keeps only their best two runs', () => {
  assert.equal(RUNS_PER_PLAYER, 2);
  const a = fresh();
  for (const score of [2, 9, 4, 1, 6]) a.recordRun({ name: 'Bot-Rex', score, bot: true });
  for (const score of [5, 3, 8]) a.recordRun({ userId: 7, name: 'Ann', score });
  a.recordRun({ name: 'Cat', score: 0.5 });
  assert.deepEqual(board(a), [['Bot-Rex', 9], ['Ann', 8], ['Bot-Rex', 6], ['Ann', 5], ['Cat', 0.5]]);
  // A run worse than both kept ones changes nothing; a better one pushes the lower one out.
  a.recordRun({ name: 'Bot-Rex', score: 3, bot: true });
  a.recordRun({ userId: 7, name: 'Ann', score: 10 });
  assert.deepEqual(board(a), [['Ann', 10], ['Bot-Rex', 9], ['Ann', 8], ['Bot-Rex', 6], ['Cat', 0.5]]);
  // Accounts are keyed by id, so a renamed account still has two; the rows keep the name each run was played under.
  a.recordRun({ userId: 7, name: 'Annie', score: 9.5 });
  assert.deepEqual(board(a).filter(([n]) => n.startsWith('Ann')), [['Ann', 10], ['Annie', 9.5]]);
  // The limit caps the rows.
  assert.equal(a.bestRuns(2).length, 2);
});

test('runs survive reopening the database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runs-test-'));
  const file = path.join(dir, 'game.db');
  const db = openDb(file);
  createAccounts(db).recordRun({ name: 'Ann', score: 4 });
  db.close();
  const again = openDb(file);
  assert.deepEqual(board(createAccounts(again)), [['Ann', 4]]);
  again.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a run ending in the game goes on the board and the board goes out to everyone', () => {
  const accounts = fresh();
  const game = new Game({ accounts, bots: 0 });
  const ws = { readyState: 1, sent: [], on() {}, close() { this.readyState = 3; }, send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); } };
  const ann = game.addClient(ws, { sid: 't:Ann', id: null, name: 'Ann', guest: true, role: 'player', loadout: null, chatBanned: false });
  assert.deepEqual(ws.sent.find((m) => m.t === 'welcome').runs, []);
  const bot = game._newPlayer({ name: 'Bot-Rex', bot: true, guest: false, role: 'bot' });
  for (const [p, scores] of [[bot, [3, 5, 1]], [ann, [2.5]]]) {
    for (const score of scores) { p.score = score; p.kills = score; game._endRun(p); }
  }
  assert.equal(bot.score, 0, 'the run starts over');
  const pushed = ws.sent.filter((m) => m.t === 'runs');
  assert.equal(pushed.length, 4);
  assert.deepEqual(pushed.at(-1).runs.map((r) => [r.name, r.score, r.bot]),
    [['Bot-Rex', 5, true], ['Bot-Rex', 3, true], ['Ann', 2.5, false]]);
});

test('a run keeps the build it ended with, when it is a loadout-sized object', () => {
  const a = fresh();
  const build = { body: 'hover', material: 'steel', modules: ['dash'], weapons: ['sword', 'none'], size: 0, mods: {} };
  a.recordRun({ name: 'Ann', score: 5, loadout: build });
  a.recordRun({ name: 'Bob', score: 4, loadout: JSON.stringify(build) });
  a.recordRun({ name: 'Cat', score: 3 });
  a.recordRun({ name: 'Dan', score: 2, loadout: { junk: 'x'.repeat(5000) } });   // too large: no build, run still kept
  a.recordRun({ name: 'Eve', score: 1, loadout: 'not json' });
  const circular = { body: 'hover' }; circular.self = circular;
  a.recordRun({ name: 'Fay', score: 0.5, loadout: circular });
  assert.deepEqual(a.bestRuns(10, { builds: true }).map((r) => [r.name, r.loadout]),
    [['Ann', build], ['Bob', build], ['Cat', null], ['Dan', null], ['Eve', null], ['Fay', null]]);
  // Without builds the rows are as the game pushes them.
  assert.deepEqual(a.bestRuns(1), [{ name: 'Ann', score: 5, kills: 0, bot: false }]);
});

test('the rank board lists every ranked player a page at a time, each with their best run and its build', () => {
  const a = fresh();
  const N = 1234;
  for (let i = 0; i < N; i++) {
    const name = `Bot-${String(i).padStart(4, '0')}`;
    a.recordRanked({ name, bot: true, score: i / 10, after: 5000 - i });
    if (i % 2 === 0) {
      a.recordRun({ name, bot: true, score: i / 10, loadout: { body: 'walker', weapons: ['gun', 'none'], modules: [] } });
      a.recordRun({ name, bot: true, score: i / 20 });   // a lesser run: the best one is the one shown
    }
  }
  assert.equal(a.rankCount(), N);
  // Paged through in the largest pages the API allows, the whole board comes back in order, once each.
  const seen = [];
  for (let offset = 0; offset < N; offset += 500) seen.push(...a.rankBoard(500, { offset }));
  assert.equal(seen.length, N);
  assert.deepEqual(seen.map((r) => r.place), Array.from({ length: N }, (_, i) => i + 1));
  assert.equal(new Set(seen.map((r) => r.name)).size, N);
  assert.ok(seen.every((r, i) => i === 0 || seen[i - 1].rating >= r.rating), 'highest rating first');
  assert.deepEqual(seen[0].best, { score: 0, kills: 0, at: seen[0].best.at, loadout: { body: 'walker', weapons: ['gun', 'none'], modules: [] } });
  assert.equal(seen[1].best, null, 'no kept run: no best');
  assert.equal(seen[1000].best.score, 100);
  // A page asks for no more than LIST_MAX rows; nonsense paging falls back to the defaults.
  assert.equal(a.rankBoard(10000).length, 500);
  assert.equal(a.rankBoard('x', { offset: -5 }).length, 10);
  assert.equal(a.rankBoard(10, { offset: N - 3 }).length, 3);
});

test('GET /api/runs and /api/ranks serve the boards with paging and builds', async () => {
  const accounts = fresh();
  accounts.recordRun({ name: 'Ann', score: 4, kills: 3 });
  for (let i = 0; i < 30; i++) accounts.recordRanked({ name: `Bot-${i}`, bot: true, score: 1, after: 2000 - i });
  accounts.recordRun({ name: 'Bot-0', bot: true, score: 9, kills: 2, loadout: { body: 'rover', weapons: ['smg', 'none'], modules: ['dash'] } });
  const app = express();
  app.use('/api', createApiRouter(accounts));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}/api${path}`)).json();
  try {
    const runs = await get('/runs');
    assert.deepEqual(runs.runs[1], { name: 'Ann', score: 4, kills: 3, bot: false, loadout: null });
    assert.deepEqual([runs.offset, runs.total], [0, 2]);
    const first = await get('/ranks');
    assert.equal(first.ranks.length, 10, 'ten by default');
    assert.deepEqual([first.offset, first.total], [0, 30]);
    assert.deepEqual(first.ranks[0], { place: 1, name: 'Bot-0', rating: 2000, runs: 1, bot: true,
      best: { score: 9, kills: 2, at: first.ranks[0].best.at, loadout: { body: 'rover', weapons: ['smg', 'none'], modules: ['dash'] } } });
    const rest = await get('/ranks?limit=500&offset=10');
    assert.deepEqual(rest.ranks.map((r) => r.place), Array.from({ length: 20 }, (_, i) => i + 11));
    assert.equal(rest.offset, 10);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('a run keeps its whole build, level by level, and the Builds endpoint serves it to copy', async () => {
  const { normalizeLoadout, DEFAULT_LOADOUT } = await import('../shared/parts/index.js');
  const accounts = fresh();
  const game = new Game({ accounts, bots: 0 });
  const p = game._newPlayer({ name: 'Bot-Rex', bot: true, guest: false, role: 'bot' });
  // The run: a life at each level, the loadout flown at each kept by level.
  for (const lv of [2, 3, 4]) { p.points = lv; game._spawn(p); }
  const flown = { ...p.runLevels };
  assert.deepEqual(Object.keys(flown).map(Number), [2, 3, 4]);
  p.score = 6; p.kills = 3;
  game._endRun(p);
  assert.deepEqual(p.runLevels, {}, 'the next run starts its own build');
  // An older run with only its final loadout: that stands at the level its parts cost.
  accounts.recordRanked({ name: 'Bot-Old', bot: true, score: 1, after: 10 });
  accounts.recordRun({ name: 'Bot-Old', bot: true, score: 1, loadout: DEFAULT_LOADOUT });
  accounts.recordRanked({ name: 'Bot-None', bot: true, score: 1, after: 5 });
  accounts.recordRun({ name: 'Bot-None', bot: true, score: 1 });

  const app = express();
  app.use('/api', createApiRouter(accounts));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const get = async (path) => (await fetch(`http://127.0.0.1:${server.address().port}/api${path}`)).json();
  try {
    const top = await get('/builds/top');
    const rex = top.ranks.find((r) => r.name === 'Bot-Rex');
    assert.ok(rex, 'ranked when the run ended');
    assert.deepEqual(Object.keys(rex.best.plan.levels).map(Number), [2, 3, 4]);
    for (const [lv, l] of Object.entries(rex.best.plan.levels)) assert.deepEqual(l, normalizeLoadout(flown[lv], Number(lv)));
    const old = top.ranks.find((r) => r.name === 'Bot-Old');
    assert.equal(Object.keys(old.best.plan.levels).length, 1);
    assert.equal(top.ranks.find((r) => r.name === 'Bot-None').best.plan, null);
    // One place at a time (the leaderboard's copy), and the plain standings stay without plans.
    const one = await get(`/builds/top?limit=1&offset=${rex.place - 1}`);
    assert.deepEqual(one.ranks.map((r) => r.name), ['Bot-Rex']);
    assert.equal((await get('/ranks')).ranks[0].best.plan, undefined);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
