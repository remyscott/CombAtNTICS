// Kill-streak calls (shared/streaks.js) and the streak the server puts on each kill event (game.js _onKill).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { GLOBAL_STREAK, STREAK_IDS, streakCall, streakLine as rawLine } from '../shared/streaks.js';

const streakLine = (c, name) => rawLine(c, name).replaceAll('\u2060', '');
import { Game } from '../src/game/game.js';

test('twelve levels, one recording each, the last repeating, the wording louder by tier', () => {
  assert.equal(STREAK_IDS.length, 12);
  for (const id of STREAK_IDS) assert.ok(existsSync(new URL(`../public/audio/announcer/${id}.ogg`, import.meta.url)), id);
  assert.equal(streakCall(0), null);
  assert.equal(streakCall(1).id, 'firstBlood');
  assert.equal(streakCall(12).id, 'godlike');
  assert.equal(streakCall(40).id, 'godlike');
  const tiers = STREAK_IDS.map((_, i) => streakCall(i + 1).tier);
  assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b));
  assert.deepEqual([tiers[0], tiers.at(-1)], [1, 5]);
  assert.equal(streakLine(streakCall(1), null), 'You drew First Blood!');
  assert.equal(streakLine(streakCall(2), null), 'You are on a Double Kill!');
  assert.equal(streakLine(streakCall(9), 'Rex'), 'Rex is causing C-C-Carnage!');
  assert.equal(streakLine(streakCall(12), 'Rex'), 'Rex is G-G-G-Godlike!');
  assert.equal(GLOBAL_STREAK, 4);
});

function join(game, name) {
  const ws = { readyState: 1, sent: [], on() {}, close() { this.readyState = 3; }, send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); } };
  return game.addClient(ws, { sid: `t:${name}`, id: null, name, guest: true, role: 'player', loadout: null, chatBanned: false }, { local: false });
}

test('each kill event carries the killer\'s streak; the chat says only when a big one ends', () => {
  const game = new Game({ bots: 0 });
  const ann = join(game, 'Ann'), bob = join(game, 'Bob');
  for (let i = 0; i < 60; i++) game.tick();
  const drop = (p) => { game._onMessage(p, { t: 'hold', on: false }); for (let i = 0; i < 200 && !p.mech; i++) game.tick(); assert.ok(p.mech, 'dropped in'); };
  const kills = () => bob.ws.sent.filter((m) => m.t === 'tick').flatMap((m) => m.ev || []).filter((e) => e.t === 'kill');
  for (let n = 1; n <= 4; n++) {
    if (!bob.mech) drop(bob);
    bob.mech.invuln = 0;
    game.sim.killMech(bob.mech, ann.pid, 'test');
    game.tick();
  }
  assert.deepEqual(kills().map((e) => e.n), [1, 2, 3, 4]);
  const chat = bob.ws.sent.filter((m) => m.t === 'chat').map((m) => m.text).join('\n');
  assert.doesNotMatch(chat, /Mega Kill|Triple Kill/, 'the announcer and banner call streaks, not the chat');
  // Dying ends the streak.
  ann.mech.invuln = 0;
  game.sim.killMech(ann.mech, bob.pid, 'test');
  game.tick();
  assert.equal(kills().at(-1).n, 1);
  assert.equal(ann.streak, 0);
  const said = bob.ws.sent.filter((m) => m.t === 'chat').map((m) => m.text);
  assert.ok(said.includes("Bob ended Ann's 4x streak."), said.join('\n'));
  // A short streak ends without a word.
  assert.ok(!said.some((t) => /Bob's \d+x streak/.test(t)));
});
