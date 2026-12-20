// Rank: the ladder and the rating maths (shared/rank.js), what accounts keep of it (src/accounts.js), the game moving
// ratings when a run ends (people and bots), and the profile / password / delete routes.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../src/db.js';
import { createAccounts, HISTORY_PER_PLAYER } from '../src/accounts.js';
import { createApiRouter } from '../src/http.js';
import { proofOf } from '../src/passwords.js';
import { Game } from '../src/game/game.js';
import { RANKS, TIERS, UNDIVIDED, STEPS, DIVISIONS, PLACEMENT_SEED, MAX_MOVE, CAP_AFTER, CLASSIC_LIVES, runSize, tierId, rankOf, lobbyFactor, rankedRun, abandonedRun, FACTOR_MIN, RANK_STEP, LEAVE_PENALTY, LEAVE_FREE } from '../shared/rank.js';
import { START_POINTS, MAX_POINTS } from '../shared/upgrades.js';

const LEVELS = MAX_POINTS - START_POINTS + 1;
const fresh = () => createAccounts(openDb(':memory:'));
let proofA, proofB;
before(async () => { [proofA, proofB] = await Promise.all([proofOf('correct horse'), proofOf('battery staple')]); });

test('the ladder: mechanical ranks of four divisions each, then Prime Mover and the single ranks over it; floors rising', () => {
  assert.equal(RANKS.length, TIERS.length);
  assert.equal(RANKS.length, 16);
  assert.equal(STEPS.length, UNDIVIDED * DIVISIONS + RANKS.length - UNDIVIDED);
  // Over Prime Mover every step is shorter than the one before.
  for (let i = UNDIVIDED + 2; i < RANKS.length; i++) assert.ok(RANKS[i].min - RANKS[i - 1].min < RANKS[i - 1].min - RANKS[i - 2].min, RANKS[i].name);
  assert.equal(STEPS[0].min, 0);
  for (let i = 1; i < STEPS.length; i++) assert.ok(STEPS[i].min > STEPS[i - 1].min, STEPS[i].name);
  assert.deepEqual([rankOf(0).name, rankOf(0).tier, rankOf(0).division, rankOf(0).look], ['Scrap I', 'scrap', 1, 'wood']);
  assert.equal(rankOf(-50).name, 'Scrap I');
  // Cog runs 600..900, so its divisions start every 75.
  assert.deepEqual(['Cog I', 'Cog II', 'Cog III', 'Cog IV'].map((n) => STEPS.find((x) => x.name === n).min), [600, 675, 750, 825]);
  assert.equal(rankOf(899.9).name, 'Cog IV');
  const spring = rankOf(900);
  assert.deepEqual([spring.name, spring.base, spring.min, spring.next, spring.nextName, spring.progress], ['Spring I', 'Spring', 900, 1000, 'Spring II', 0]);
  assert.equal(rankOf(950).progress, 0.5);
  assert.equal(rankOf(4999).name, 'Singularity IV');
  const top = rankOf(99999);
  assert.deepEqual([top.name, top.tier, top.division, top.look, top.next, top.progress], ['Deus Ex Machina', 'deusexmachina', null, 'champion', null, 1]);
  const prime = rankOf(6600);
  assert.deepEqual([prime.name, prime.division, prime.next, prime.nextName, prime.progress], ['Prime Mover', null, 7000, 'God', 0.5]);
  // Lobby floors saved under the old ladder still resolve.
  assert.deepEqual(['wood', 'emerald', 'champion', 'turbine', 'plutonium'].map(tierId), ['scrap', 'turbine', 'primemover', 'turbine', null]);
});

test('placement moves freely; from the eleventh run no run moves a rating more than MAX_MOVE', () => {
  // 59 points over 14 lives against bots rated 1500: worth over 6000. A new pilot starts at the seed and the first
  // run moves half way there, uncapped.
  const first = rankedRun({ score: 59, levels: 14, lobby: [1500, 1500] });
  assert.ok(first.target > 6000);
  assert.equal(first.after, Math.round((PLACEMENT_SEED + (first.target - PLACEMENT_SEED) / 2) * 10) / 10);
  assert.notEqual(rankOf(first.after).tier, 'primemover');
  // Up to CAP_AFTER runs played, no cap; from then on, at most MAX_MOVE either way.
  assert.equal(rankedRun({ rating: 3000, runs: CAP_AFTER - 1, score: 0, levels: 14 }).after, 2400);
  assert.equal(rankedRun({ rating: 3000, runs: CAP_AFTER, score: 0, levels: 14 }).after, 3000 - MAX_MOVE);
  assert.equal(rankedRun({ rating: 1000, runs: CAP_AFTER + 5, score: 59, levels: 14, lobby: [1500] }).after, 1000 + MAX_MOVE);
});

test('lobby factor: the others\' average rating over 1000, whatever the player\'s own, with a floor', () => {
  assert.equal(lobbyFactor(null, [1000]), 1);
  assert.equal(lobbyFactor(1000, []), 1);
  assert.equal(lobbyFactor(1000, [1000, 1000]), 1);
  assert.equal(lobbyFactor(1000, [2000]), 2);
  assert.equal(lobbyFactor(2000, [2000, 2400]), 2.2);
  assert.equal(lobbyFactor(null, [2200]), 2.2);
  assert.equal(lobbyFactor(9000, [0]), FACTOR_MIN);
  // An average run (a point a level) in a lobby that averages 2200 is worth 2200: a Turbine stays Turbine.
  assert.equal(rankedRun({ rating: 2200, runs: 9, score: 14, levels: 14, lobby: [2000, 2400] }).after, 2200);
  assert.ok(rankedRun({ rating: 2200, runs: 9, score: 20, levels: 14, lobby: [2000, 2400] }).after > 2200);
  // Against the lobby's own par: 1.2 a level where the lobby averages 1.2 is an average run.
  assert.equal(rankedRun({ rating: 1000, runs: 9, score: 16.8, levels: 14, lobby: [1000], par: 1.2 }).target, 1000);
});

test('a run moves the rating towards score per level x 1000', () => {
  // First run: from the seed, half way to the target (here under the cap).
  const first = rankedRun({ score: 18, levels: 14 });
  assert.deepEqual(first, { before: null, after: 1142.9, target: 1285.7, factor: 1 });
  // The second run moves a third of the way, the third a quarter, later ones RANK_STEP of the way.
  assert.equal(rankedRun({ rating: 1500, runs: 1, score: 14, levels: 14 }).after, 1333.3);
  assert.equal(rankedRun({ rating: 1000, runs: 2, score: 28, levels: 14 }).after, 1250);
  const settled = rankedRun({ rating: 1000, runs: 30, score: 28, levels: 14 });
  assert.equal(settled.after, 1000 + (2000 - 1000) * RANK_STEP);
  // The same run counts for more against a stronger lobby, and a rating never goes below zero.
  const hard = rankedRun({ rating: 1000, runs: 30, score: 14, levels: 14, lobby: [3000, 3000] });
  const easy = rankedRun({ rating: 1000, runs: 30, score: 14, levels: 14, lobby: [100, 100] });
  assert.ok(hard.after > 1000 && easy.after < 1000);
  assert.equal(rankedRun({ rating: 5, runs: 9, score: -3, levels: 14 }).after, 4);
  // Playing the same score per level for ever settles on it.
  let r = 0;
  for (let i = 0; i < 60; i++) r = rankedRun({ rating: r, runs: i + 1, score: 14 * 2.5, levels: 14 }).after;
  assert.ok(Math.abs(r - 2500) < 1);
});

test('a shorter run moves the rating less: the step is sized for the classic 14 lives', () => {
  assert.equal(CLASSIC_LIVES, MAX_POINTS - START_POINTS + 1);
  assert.deepEqual([runSize(14), runSize(7), runSize(20), runSize(0)], [1, 0.5, 1, 1 / 14]);
  // The same score a life: a 7-life run moves half as far as a 14-life one, a longer run no further.
  const move = (levels) => rankedRun({ rating: 1000, runs: 30, score: levels * 2, levels }).after - 1000;
  assert.equal(move(14), 1000 * RANK_STEP);
  assert.equal(move(7), 1000 * RANK_STEP / 2);
  assert.equal(move(20), 1000 * RANK_STEP);
  // Placement and the limit shrink with it.
  assert.equal(rankedRun({ score: 14, levels: 7 }).after, PLACEMENT_SEED + 1000 / 2 / 2);
  assert.equal(rankedRun({ rating: 1000, runs: CAP_AFTER, score: 70, levels: 7 }).after, 1000 + MAX_MOVE / 2);
  // Leaving a 7-life run on life 5: 5/7 of that lobby's half step.
  assert.equal(abandonedRun({ rating: 1000, runs: 30, score: 10, life: 5, levels: 7, free: 2 }).after, Math.round((1000 + 1000 * RANK_STEP * (5 / 7) / 2) * 10) / 10);
});

test('leaving a run: a flat penalty early, the run worked out early (and moved less) later', () => {
  assert.equal(LEAVE_FREE, 4);
  // Before life 5 (four lives played): the penalty, whatever the score. Never below zero; nothing for a player with no rating.
  assert.deepEqual(abandonedRun({ rating: 1000, runs: 30, score: 40, life: 4, levels: 14 }),
    { kind: 'left', before: 1000, after: 1000 - LEAVE_PENALTY, target: null, factor: 1 });
  assert.equal(abandonedRun({ rating: 20, runs: 3, score: 0, life: 1, levels: 14 }).after, 0);
  assert.equal(abandonedRun({ rating: null, score: 9, life: 2, levels: 14 }), null);
  // From life 5: the score per life played is the target, and the step is the share of the run that was played.
  const half = abandonedRun({ rating: 1000, runs: 30, score: 14, life: 7, levels: 14 });
  assert.deepEqual([half.kind, half.target, half.after], ['early', 2000, 1000 + 1000 * RANK_STEP * 0.5]);
  const five = abandonedRun({ rating: 1000, runs: 30, score: 0, life: 5, levels: 14 });
  assert.equal(five.after, Math.round((1000 - 1000 * RANK_STEP * 5 / 14) * 10) / 10);
  // A lobby's own free point: a six-life run (levels 15 to 20) free after two lives, so leaving on life 3 is worked
  // out, and life 2 still pays. Leaving with nobody else left costs nothing, whenever it is.
  assert.equal(abandonedRun({ rating: 1000, runs: 30, score: 2, life: 3, levels: 6, free: 2 }).kind, 'early');
  assert.equal(abandonedRun({ rating: 1000, runs: 30, score: 2, life: 2, levels: 6, free: 2 }).kind, 'left');
  assert.equal(abandonedRun({ rating: 1000, runs: 30, score: 0, life: 1, levels: 6, free: 6, alone: true }), null);
  assert.equal(abandonedRun({ rating: 1000, runs: 30, score: 0, life: 1, levels: 6, free: 0 }).kind, 'early');
  // Leaving on the last life moves as far as finishing would.
  assert.equal(abandonedRun({ rating: 1000, runs: 30, score: 28, life: 14, levels: 14 }).after, rankedRun({ rating: 1000, runs: 30, score: 28, levels: 14 }).after);
});

test('accounts keep a rating, its peak, and the last runs', async () => {
  const a = fresh();
  const { user, token } = await a.register('Ann', proofA);
  assert.equal(user.rank, null);
  assert.equal(a.rankOf({ userId: user.id }), null);
  a.recordRanked({ userId: user.id, name: 'Ann', score: 14, kills: 9, before: null, after: 1000 });
  a.recordRanked({ userId: user.id, name: 'Ann', score: 28, kills: 20, before: 1000, after: 1500 });
  a.recordRanked({ userId: user.id, name: 'Ann', score: 7, kills: 5, before: 1500, after: 1200 });
  assert.deepEqual(a.rankOf({ userId: user.id }), { rating: 1200, peak: 1500, runs: 3 });
  assert.deepEqual(a.sessionFromToken(token).rank, { rating: 1200, peak: 1500, runs: 3 });
  a.recordRanked({ name: 'Rivet', bot: true, score: 30, after: 2100 });
  // Guests are not kept.
  assert.equal(a.recordRanked({ name: 'Guest-1', score: 3, after: 300 }), false);
  assert.deepEqual(a.rankBoard(), [
    { place: 1, name: 'Rivet', rating: 2100, runs: 1, bot: true, best: null },
    { place: 2, name: 'Ann', rating: 1200, runs: 3, bot: false, best: null },
  ]);
  const p = a.profile('ann');
  assert.equal(p.name, 'Ann');
  assert.deepEqual(p.rank, { rating: 1200, peak: 1500, runs: 3, bestScore: 28, totalScore: 49, place: 2, of: 2 });
  assert.deepEqual(p.recent.map((x) => [x.score, x.before, x.after]), [[7, 1500, 1200], [28, 1000, 1500], [14, null, 1000]]);
  assert.equal(a.profile('Rivet'), null, 'a bot is not an account');
  assert.equal(a.profile('Rivet', { bot: true }).rank.place, 1);
  assert.equal(a.profile('Nobody'), null);
  for (let i = 0; i < HISTORY_PER_PLAYER + 5; i++) a.recordRanked({ userId: user.id, name: 'Ann', score: 1, before: 1200, after: 1200 });
  assert.equal(a.profile('Ann').recent.length, HISTORY_PER_PLAYER);
});

test('changing the password signs other browsers out; deleting the account removes everything', async () => {
  const a = fresh();
  const { user, token } = await a.register('Ann', proofA);
  const other = (await a.login('Ann', proofA)).token;
  await assert.rejects(a.changePassword(user.id, proofB, proofB, token), { status: 401 });
  await a.changePassword(user.id, proofA, proofB, token);
  assert.ok(a.sessionFromToken(token));
  assert.equal(a.sessionFromToken(other), null);
  await assert.rejects(a.login('Ann', proofA), { status: 401 });
  const again = (await a.login('Ann', proofB)).token;
  assert.equal(a.signOutOthers(user.id, again), 1);
  a.recordRanked({ userId: user.id, name: 'Ann', score: 14, after: 1000 });
  a.recordRun({ userId: user.id, name: 'Ann', score: 14 });
  await assert.rejects(a.deleteAccount(user.id, proofA), { status: 401 });
  assert.equal(await a.deleteAccount(user.id, proofB), true);
  assert.equal(a.sessionFromToken(again), null);
  assert.equal(a.profile('Ann'), null);
  assert.deepEqual([a.rankBoard(), a.bestRuns()], [[], []]);
});

const socket = () => ({ readyState: 1, sent: [], on() {}, close() { this.readyState = 3; }, send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); } });

test('the game ranks people and bots when their run ends, and tells everyone', async () => {
  const accounts = fresh();
  const { token } = await accounts.register('Ann', proofA);
  const game = new Game({ accounts, bots: 0 });
  const ws = socket();
  const ann = game.addClient(ws, accounts.sessionFromToken(token));
  const bot = game._newPlayer({ name: 'Rivet', bot: true, guest: false, role: 'bot' });
  assert.equal(game._playerList().find((p) => p.pid === ann.pid).rank, null);

  bot.score = LEVELS * 2; game._endRun(bot);
  assert.equal(bot.rating, 1500, 'worth 2000: from the seed of 1000, half way');
  // Two points a level against a lobby rated 1500: worth 3000; a first run moves half way from the seed.
  ann.score = LEVELS * 2; ann.kills = 12; game._endRun(ann);
  assert.equal(ann.rating, 2000);
  const over = ws.sent.find((m) => m.t === 'over');
  assert.deepEqual(over.rank, { before: null, after: 2000, target: 3000, factor: 1.5, par: 1, runs: 1, size: 1 });
  assert.ok(ws.sent.some((m) => m.t === 'chat' && m.text === 'Ann is ranked Turbine II.'));
  assert.equal(game._playerList().find((p) => p.pid === ann.pid).rank, 2000);

  // The second run, more than the lobby's average again: she moves up towards it.
  ann.score = LEVELS * 2; game._endRun(ann);
  assert.ok(ann.rating > 1000);
  assert.deepEqual(accounts.rankOf({ userId: ann.user.id }), { rating: ann.rating, peak: ann.rating, runs: 2 });
  assert.equal(accounts.profile('Ann').recent.length, 2);
  assert.deepEqual(accounts.rankBoard().map((r) => r.name), ['Ann', 'Rivet']);

  // A bot of the same name picks its rating back up; so does the account on its next visit.
  game.removePlayer(bot);
  assert.equal(game._newPlayer({ name: 'Rivet', bot: true, guest: false, role: 'bot' }).rating, 1500);
  const back = game.addClient(socket(), accounts.sessionFromToken(token));
  assert.equal(back.rating, ann.rating);

  // A guest is ranked for as long as they stay, and nothing of it is kept.
  const guest = game.addClient(socket(), { sid: 'g:1', id: null, name: 'Guest-1', guest: true, role: 'guest', loadout: null, chatBanned: false, rank: null });
  guest.score = LEVELS * 3; game._endRun(guest);
  assert.ok(guest.rating > 0);
  assert.equal(accounts.rankBoard().some((r) => r.name === 'Guest-1'), false);

  // Leaving mid-run. Nothing for a pilot who never dropped in; the penalty on life 3; worked out early on life 8.
  const base = back.rating;
  game.removePlayer(back);
  assert.equal(accounts.rankOf({ userId: ann.user.id }).rating, base);
  const rejoin = () => game.addClient(socket(), accounts.sessionFromToken(token));
  let p = rejoin();
  game._spawn(p); p.points = START_POINTS + 2;
  game.removePlayer(p);
  assert.deepEqual(accounts.rankOf({ userId: ann.user.id }), { rating: base - LEAVE_PENALTY, peak: base, runs: 2 });
  p = rejoin();
  game._spawn(p); p.points = START_POINTS + 7; p.score = 0;
  game.removePlayer(p);
  const late = accounts.rankOf({ userId: ann.user.id });
  assert.ok(late.rating < base - LEAVE_PENALTY && late.rating > 0);
  assert.equal(late.runs, 3);
  assert.deepEqual(accounts.profile('Ann').recent.slice(0, 2).map((x) => x.kind), ['early', 'left']);
  // A run that ended is over: leaving from the hangar afterwards costs nothing. Bots are never charged.
  p = rejoin();
  game._spawn(p); p.score = LEVELS; game._endRun(p);
  const done = p.rating;
  game.removePlayer(p);
  assert.equal(accounts.rankOf({ userId: ann.user.id }).rating, done);
  const rivet = [...game.players.values()].find((x) => x.bot);
  game._spawn(rivet); game.removePlayer(rivet);
  assert.equal(accounts.rankOf({ name: 'Rivet', bot: true }).rating, 1500);
  const back2 = rejoin();

  // Deleting the account drops its player.
  game.dropUser(back2.user.sid);
  assert.equal([...game.players.values()].some((p) => p.name === 'Ann'), false);
});

test('the routes: ranks, profile, password, delete', async () => {
  const accounts = fresh();
  const gone = [];
  const app = express();
  app.use('/api', createApiRouter(accounts, { onAccountGone: (sid) => gone.push(sid) }));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  let cookie = '';
  const call = async (method, path, payload) => {
    const res = await fetch(base + path, { method, headers: { ...(payload ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: payload ? JSON.stringify(payload) : undefined });
    for (const c of res.headers.getSetCookie()) cookie = /Max-Age=0/.test(c) ? '' : c.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
  try {
    assert.equal((await call('POST', '/password', { current: proofA, next: proofB })).status, 401, 'signed out');
    const reg = await call('POST', '/register', { username: 'Ann', proof: proofA });
    accounts.recordRanked({ userId: reg.body.user.id, name: 'Ann', score: 14, after: 1000 });
    accounts.recordRanked({ name: 'Rivet', bot: true, score: 3, after: 200 });
    assert.deepEqual((await call('GET', '/ranks')).body.ranks.map((r) => r.name), ['Ann', 'Rivet']);
    assert.equal((await call('GET', '/me')).body.user.rank.rating, 1000);
    assert.equal((await call('GET', '/profile/Ann')).body.profile.rank.rating, 1000);
    assert.equal((await call('GET', '/profile/Rivet?bot=1')).body.profile.bot, true);
    assert.equal((await call('GET', '/profile/Rivet')).status, 404);
    assert.equal((await call('POST', '/password', { current: proofB, next: proofB })).status, 401);
    assert.equal((await call('POST', '/password', { current: proofA, next: proofB })).status, 200);
    assert.equal((await call('POST', '/sessions/revoke')).body.ended, 0);
    assert.equal((await call('POST', '/account/delete', { proof: proofA })).status, 401);
    assert.equal((await call('POST', '/account/delete', { proof: proofB })).status, 200);
    assert.deepEqual(gone, [`u:${reg.body.user.id}`]);
    assert.equal(cookie, '');
    assert.equal((await call('GET', '/profile/Ann')).status, 404);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
