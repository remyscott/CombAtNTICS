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

test('GET /api/runs serves the board', async () => {
  const accounts = fresh();
  accounts.recordRun({ name: 'Ann', score: 4, kills: 3 });
  const app = express();
  app.use('/api', createApiRouter(accounts));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/runs`);
    assert.deepEqual((await res.json()).runs, [{ name: 'Ann', score: 4, kills: 3, bot: false }]);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
