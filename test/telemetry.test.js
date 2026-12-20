// Per-weapon telemetry: Game's WeaponTally (hits, kills, deaths, alive seconds by weapon, level band and bot flag),
// its flush onto the stored totals (src/weapon-stats.js, accounts.addWeaponStats / weaponStats) and GET /api/weapon-stats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../src/db.js';
import { createAccounts } from '../src/accounts.js';
import { createApiRouter } from '../src/http.js';
import { Game } from '../src/game/game.js';
import { levelBand, WeaponTally } from '../src/weapon-stats.js';
import { TICK_RATE } from '../shared/constants.js';

const fitted = (p) => [...new Set(p.loadout.weapons.filter((w) => w !== 'none'))];
const row = (rows, weapon, band, bot) => rows.find((r) => r.weapon === weapon && r.band === band && r.bot === bot);

test('level bands', () => {
  assert.deepEqual([2, 4, 5, 8, 9, 12, 13, 15, 20, 1].map(levelBand), ['2-4', '2-4', '5-8', '5-8', '9-12', '9-12', '13-15', '13-15', '13-15', '2-4']);
});

test('the tally counts a pair of one weapon once, and skips empty slots', () => {
  const t = new WeaponTally();
  t.hit({ weapons: ['rifle', 'rifle'] }, 3, false, 10);
  t.hit({ weapons: ['rifle', 'none'] }, 3, false, 5);
  assert.deepEqual(t.take(), [{ weapon: 'rifle', band: '2-4', bot: false, damage: 15, kills: 0, deaths: 0, aliveSecs: 0 }]);
  assert.deepEqual(t.take(), []);
});

test('hits, kills, deaths and alive time are recorded, flushed and served', async () => {
  const accounts = createAccounts(openDb(':memory:'));
  const game = new Game({ accounts, bots: 0 });
  const ann = game._newPlayer({ name: 'Ann', user: { id: null } });
  const bot = game._newPlayer({ name: 'Bot-Rex', bot: true, guest: false, role: 'bot' });
  ann.points = 6; game._spawn(ann);
  bot.points = 2; game._spawn(bot);
  const annW = fitted(ann), botW = fitted(bot);
  assert.ok(annW.length && botW.length, 'both mechs carry a weapon');

  // A hit from Ann on the bot, then the kill; a self-hit and a hit on nothing count for nobody.
  game.sim.events.push({ t: 'hit', pid: bot.pid, by: ann.pid, d: 12.5, k: 'kinetic' });
  game.sim.events.push({ t: 'hit', pid: ann.pid, by: ann.pid, d: 99, k: 'blast' });
  game.sim.events.push({ t: 'hit', id: 1, by: ann.pid, d: 50, k: 'kinetic' });
  game._tally();
  game._aliveSecond(); game._aliveSecond();
  game._onKill(bot.mech, ann.pid);
  game._aliveSecond();   // the bot is down: only Ann's second counts
  game._saveWeapons();

  const rows = accounts.weaponStats();
  for (const w of annW) {
    const r = row(rows, w, '5-8', false);
    assert.ok(r, `a row for ${w}`);
    assert.equal(r.damage, 13);   // 12.5, rounded for the board
    assert.equal(r.kills, 1);
    assert.equal(r.deaths, 0);
    assert.equal(r.aliveSecs, 3);
    assert.equal(r.dpm, 250);
  }
  for (const w of botW) {
    const r = row(rows, w, '2-4', true);
    assert.ok(r, `a bot row for ${w}`);
    assert.equal(r.deaths, 1);
    assert.equal(r.aliveSecs, 2);
    assert.equal(r.kd, 0);
  }

  // Running totals: a second flush adds on.
  game._aliveSecond(); game._saveWeapons();
  assert.equal(row(accounts.weaponStats(), annW[0], '5-8', false).aliveSecs, 4);

  // The tick loop counts a second alive every TICK_RATE ticks; shutdown flushes what is left.
  const before = row(accounts.weaponStats(), annW[0], '5-8', false).aliveSecs;
  game.removePlayer(bot);   // (a bot here has no brain to fly it)
  while (game.sim.tick % TICK_RATE !== TICK_RATE - 1) game.tick();
  game.tick();
  game.shutdown();
  assert.equal(row(accounts.weaponStats(), annW[0], '5-8', false).aliveSecs, before + 1);

  // Read-only over HTTP, with nothing about who.
  const app = express();
  app.use('/api', createApiRouter(accounts));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  try {
    const body = await (await fetch(`http://127.0.0.1:${server.address().port}/api/weapon-stats`)).json();
    assert.deepEqual(body.rows, accounts.weaponStats());
    assert.deepEqual(Object.keys(body.rows[0]).sort(), ['aliveSecs', 'band', 'bot', 'damage', 'deaths', 'dpm', 'kd', 'kills', 'weapon']);
  } finally { server.close(); }
});

test('the sandbox records nothing', () => {
  const accounts = createAccounts(openDb(':memory:'));
  const game = new Game({ accounts, bots: 0, sandbox: true });
  const ann = game._newPlayer({ name: 'Ann' });
  game._spawn(ann);
  game._aliveSecond();
  game._saveWeapons();
  assert.deepEqual(accounts.weaponStats(), []);
});
