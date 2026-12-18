// Earning and wearing kill-streak mastery skins: the account's record (src/accounts.js) and the streak the server
// counts in a life (src/game/game.js _mastery).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createAccounts } from '../src/accounts.js';
import { proofOf } from '../src/passwords.js';
import { Game } from '../src/game/game.js';
import { parseMasteryWorn } from '../shared/cosmetics.js';

let proof;
before(async () => { proof = await proofOf('correct horse'); });

test('an account keeps its best tier with each weapon, and wears what it picks of it', async () => {
  const accounts = createAccounts(openDb(':memory:'));
  const { user } = await accounts.register('Remy_1', proof);
  assert.deepEqual(accounts.cosmeticsOf(user.id).mastery, {});
  assert.equal(accounts.earnMastery(user.id, 'gun', 1), true);
  assert.equal(accounts.earnMastery(user.id, 'gun', 1), false, 'the same tier again is nothing new');
  assert.equal(accounts.earnMastery(user.id, 'hover', 2), false, 'only weapons');
  assert.equal(accounts.earnMastery(user.id, 'nope', 2), false);
  assert.deepEqual(accounts.masteryOf(user.id), { gun: { tier: 1, worn: 1 } });
  // Taken off, then a better streak puts the new tier on.
  assert.deepEqual(accounts.wearMastery(user.id, 'gun', 0).mastery, { gun: { tier: 1, worn: 0 } });
  assert.equal(accounts.earnMastery(user.id, 'gun', 3), true);
  assert.equal(accounts.earnMastery(user.id, 'gun', 2), false, 'a lesser streak takes nothing away');
  assert.deepEqual(accounts.masteryOf(user.id), { gun: { tier: 3, worn: 3 } });
  assert.deepEqual(accounts.wearMastery(user.id, 'gun', 2).mastery, { gun: { tier: 3, worn: 2 } });
  assert.throws(() => accounts.wearMastery(user.id, 'gun', 4), { status: 403 });
  assert.throws(() => accounts.wearMastery(user.id, 'sword', 1), { status: 403 });
  assert.throws(() => accounts.wearMastery(user.id, 'gun', 1.5), { status: 403 });
});

function join(game, user) {
  const ws = { readyState: 1, sent: [], on() {}, close() { this.readyState = 3; }, send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); } };
  return game.addClient(ws, { sid: `t:${user.name}`, role: 'player', chatBanned: false, ...user }, { local: false });
}
const guest = (name) => ({ id: null, name, guest: true, loadout: null });

async function arena(options) {
  const accounts = createAccounts(openDb(':memory:'));
  const { user } = await accounts.register('Ann_1', proof);
  const game = new Game({ bots: 0, accounts, ...options });
  const ann = join(game, { id: user.id, name: user.name, guest: false, loadout: { weapons: ['gun', 'sword'] }, equipped: {} });
  const others = ['Bob', 'Cid', 'Dee'].map((n) => join(game, guest(n)));
  for (let i = 0; i < 60; i++) game.tick();
  const drop = (p) => { game._onMessage(p, { t: 'hold', on: false }); for (let i = 0; i < 300 && !p.mech; i++) game.tick(); assert.ok(p.mech, `${p.name} dropped in`); };
  const kill = (victim, by) => { if (!victim.mech) drop(victim); victim.mech.invuln = 0; game.sim.killMech(victim.mech, by.pid, 'test'); game.tick(); };
  drop(ann);
  return { accounts, game, ann, others, kill, drop, user };
}

test('five kills in a life against three pilots: every weapon carried is Blooded, and worn at once', async () => {
  const { accounts, game, ann, others, kill, user } = await arena();
  assert.equal(game.ranked, true);
  const carried = ann.loadout.weapons.filter((w) => w !== 'none');
  assert.ok(carried.length >= 1);
  // Four kills on one pilot, then a second: not yet three different pilots.
  for (let i = 0; i < 4; i++) kill(others[0], ann);
  kill(others[1], ann);
  assert.equal(ann.life.kills, 5);
  assert.deepEqual(accounts.masteryOf(user.id), {}, 'two pilots farmed are no streak');
  assert.equal(ann.skins, null);
  kill(others[2], ann);
  const got = accounts.masteryOf(user.id);
  for (const w of carried) assert.deepEqual(got[w], { tier: 1, worn: 1 }, w);
  assert.deepEqual(parseMasteryWorn(ann.skins), Object.fromEntries(carried.map((w) => [w, 1])));
  assert.equal(game._playerList().find((p) => p.pid === ann.pid).skins, ann.skins, 'the arena is told');
  const said = others[0].ws.sent.filter((m) => m.t === 'chat').map((m) => m.text).join('\n');
  assert.match(said, /Ann_1's .+ is Blooded: 5 kills in one life\./);
  // Ten in the same life: Decorated.
  for (let i = 0; i < 4; i++) kill(others[i % 3], ann);
  assert.equal(ann.life.kills, 10);
  for (const w of carried) assert.equal(accounts.masteryOf(user.id)[w].tier, 2, w);
});

test('a new life starts the count again; guests and unranked lobbies earn nothing', async () => {
  const { accounts, game, ann, others, kill, drop, user } = await arena();
  for (let i = 0; i < 3; i++) kill(others[i], ann);
  kill(ann, others[0]);
  drop(ann);
  for (let i = 0; i < 3; i++) kill(others[i], ann);
  assert.deepEqual(accounts.masteryOf(user.id), {}, 'three and three across two lives');
  // A guest's streak is not kept.
  for (let i = 0; i < 6; i++) kill([ann, others[1], others[2]][i % 3], others[0]);
  assert.equal(others[0].skins, null);
  game.stop?.();

  const un = await arena({ ranked: false });
  for (let i = 0; i < 6; i++) un.kill(un.others[i % 3], un.ann);
  assert.deepEqual(un.accounts.masteryOf(un.user.id), {});
  assert.equal(un.ann.skins, null);
});
