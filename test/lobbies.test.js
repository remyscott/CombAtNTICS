// The lobby registry (src/game/lobbies.js): one default lobby unless events are switched on, events opening and
// closing on their windows, joining by id, refusals, isolation between lobbies; and GET /api/lobbies and
// /ws?lobby=<id> on the real app (src/app.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { openDb } from '../src/db.js';
import { createAccounts, SESSION_COOKIE } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { Lobbies, eventWindow, normalizeEntry, rulesLine, mapFacts } from '../src/game/lobbies.js';
import { EVENTS, mainLobby } from '../src/game/lobby-config.js';
import { START_POINTS, MAX_POINTS } from '../shared/parts/index.js';

const MAIN = { id: 'main', map: 'foundry', bots: 0, capacity: 4 };
const T0 = Date.parse('2027-01-01T12:00:00Z');   // a Friday
const fakeWs = () => ({
  readyState: 1, sent: [], on() {}, close() { this.readyState = 3; },
  send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); },
});
let nextSid = 1;
const user = (name) => ({ sid: `t:${name}:${nextSid++}`, id: null, name, guest: true, role: 'player', loadout: null, chatBanned: false });
const ev = (id, event, extra = {}) => ({ id, map: 'foundry', bots: 0, event, ...extra });

test('the shipped config: the default lobby, the Turbine League, the Sandbox and the Drift, the example events declared but off', () => {
  assert.ok(EVENTS.length >= 1, 'there is an example event to copy');
  assert.ok(EVENTS.every((e) => e.enabled === false), 'every example event is off by default');
  const lobbies = new Lobbies({ main: { ...mainLobby(), bots: 0 }, events: EVENTS, enable: [] });
  assert.deepEqual(lobbies.list.map((l) => l.def.id), ['main', 'emerald', 'sandbox', 'drift']);
  const s = lobbies.summary();
  assert.equal(s.default, 'main');
  assert.deepEqual(s.lobbies.map((l) => [l.id, l.state, l.default]), [['main', 'open', true], ['emerald', 'open', false], ['sandbox', 'open', false], ['drift', 'open', false]]);
  const sb = s.lobbies[2];
  assert.deepEqual([sb.sandbox, sb.rules.ranked, sb.rules.lives, sb.bots, sb.dummies > 0], [true, false, null, 0, true]);
  const em = s.lobbies[1];
  assert.deepEqual([em.map.id, em.capacity, em.minRank.tier, em.minRank.min], ['crucible', 8, 'turbine', 1800]);
  // The default lobby runs today's rules.
  const g = lobbies.default.game;
  assert.deepEqual([g.id, g.startPoints, g.maxPoints, g.ranked, g.map.id], ['main', START_POINTS, MAX_POINTS, true, 'foundry']);
  lobbies.shutdown();
});

test('entries are checked and filled in', () => {
  const d = normalizeEntry({ id: 'x' });
  assert.deepEqual([d.name, d.map, d.bots, d.capacity, d.startPoints, d.maxPoints, d.ranked, d.event], ['The Foundry', 'foundry', 7, 16, START_POINTS, MAX_POINTS, true, null]);
  assert.throws(() => normalizeEntry({ id: 'Bad Id' }), /id/);
  assert.throws(() => normalizeEntry({ id: 'x', map: 'nowhere' }), /no map/);
  assert.throws(() => normalizeEntry({ id: 'x', startPoints: 9, maxPoints: 4 }), /startPoints/);
  assert.throws(() => normalizeEntry({ id: 'x', event: { startsAt: 'whenever' } }), /startsAt/);
  assert.throws(() => new Lobbies({ main: MAIN, lobbies: [], events: [ev('main', {})], enable: ['all'] }), /Two lobbies/);
  assert.equal(rulesLine({ startPoints: 8, maxPoints: 15, ranked: false }), 'Start at 8 pts, +1 a death up to 15 · 8 lives a run · unranked');
  const f = mapFacts('foundry');
  assert.deepEqual([f.name, f.width, f.height, f.spawns > 0, f.features.includes('conveyor belts')], ['The Foundry', 200, 72, true, true]);
});

test('event windows: fixed, open-ended, weekly, over', () => {
  const at = (iso) => Date.parse(iso);
  assert.deepEqual(eventWindow({ startsAt: '2027-01-02T00:00:00Z', endsAt: '2027-01-03T00:00:00Z' }, T0), { startsAt: at('2027-01-02T00:00:00Z'), endsAt: at('2027-01-03T00:00:00Z') });
  assert.equal(eventWindow({ endsAt: '2026-12-31T00:00:00Z' }, T0), null, 'over for good');
  assert.deepEqual(eventWindow({}, T0), { startsAt: null, endsAt: null }, 'no times: open while switched on');
  const sat = { schedule: { weekly: { day: 'sat', hour: 19, hours: 3 } } };
  assert.deepEqual(eventWindow(sat, T0), { startsAt: at('2027-01-02T19:00:00Z'), endsAt: at('2027-01-02T22:00:00Z') }, 'next Saturday');
  assert.equal(eventWindow(sat, at('2027-01-02T20:00:00Z')).startsAt, at('2027-01-02T19:00:00Z'), 'open now');
  assert.equal(eventWindow(sat, at('2027-01-02T23:00:00Z')).startsAt, at('2027-01-09T19:00:00Z'), 'the week after once it shuts');
  assert.equal(eventWindow({ schedule: { weekly: { day: 5, hour: 13, hours: 1 } } }, T0).startsAt, at('2027-01-01T13:00:00Z'), 'later today');
});

test('an event is upcoming, then live with its own rules, then closed with everyone sent back', () => {
  let now = T0;
  const lobbies = new Lobbies({
    main: MAIN, lobbies: [], now: () => now, enable: ['night'],
    events: [
      ev('night', { title: 'Night Shift', modifiers: ['Start at 8 points'], startsAt: T0 + 3600e3, endsAt: T0 + 7200e3 }, { startPoints: 8, maxPoints: 12, ranked: false }),
      ev('off', { title: 'Not on' }),
    ],
  });
  assert.deepEqual(lobbies.list.map((l) => l.def.id), ['main', 'night'], 'only switched-on events are declared');
  const night = lobbies.get('night');
  assert.equal(night.state, 'upcoming');
  assert.equal(night.game, null, 'no arena before the window');
  let s = lobbies.summary().lobbies.find((l) => l.id === 'night');
  assert.deepEqual([s.state, s.event.title, s.event.startsAt, s.rules.start, s.rules.lives, s.rules.ranked], ['upcoming', 'Night Shift', T0 + 3600e3, 8, 5, false]);

  // Joining before it opens is refused, with the reason on the socket.
  const early = fakeWs();
  assert.equal(lobbies.join(early, user('Ann'), { lobby: 'night' }), null);
  assert.match(early.sent[0].reason, /not started/);
  assert.equal(early.readyState, 3);

  now = T0 + 3600e3 + 1;
  const ws = fakeWs();
  const p = lobbies.join(ws, user('Ann'), { lobby: 'night' });
  assert.ok(p, 'joined once open');
  assert.equal(lobbies.get('night').state, 'live');
  const welcome = ws.sent.find((m) => m.t === 'welcome');
  assert.deepEqual([welcome.lobby, welcome.rules], ['night', { start: 8, max: 12 }]);
  assert.equal(p.points, 8, 'the run starts at the event\'s points');
  assert.equal(lobbies.get('night').game.ranked, false);

  now = T0 + 7200e3;
  lobbies.refresh();
  assert.equal(lobbies.get('night').game, null, 'closed at the end of its window');
  assert.equal(lobbies.get('night').state, 'ended');
  assert.match(ws.sent.find((m) => m.t === 'kicked').reason, /event is over/);
  assert.deepEqual(lobbies.summary().lobbies.map((l) => l.id), ['main'], 'an ended event is not listed');
  const late = fakeWs();
  assert.equal(lobbies.join(late, user('Bob'), { lobby: 'night' }), null);
  assert.match(late.sent[0].reason, /closed/);
  lobbies.shutdown();
});

test('joining: no id is the default lobby, an unknown id is refused, a full lobby is refused', () => {
  const lobbies = new Lobbies({ main: MAIN, lobbies: [], events: [ev('side', {})], enable: ['all'] });
  const a = fakeWs();
  assert.ok(lobbies.join(a, user('Ann')));
  assert.equal(a.sent.find((m) => m.t === 'welcome').lobby, 'main');
  const b = fakeWs();
  assert.ok(lobbies.join(b, user('Bob'), { lobby: 'side' }));
  assert.equal(b.sent.find((m) => m.t === 'welcome').lobby, 'side');
  const c = fakeWs();
  assert.equal(lobbies.join(c, user('Cat'), { lobby: 'nope' }), null);
  assert.match(c.sent[0].reason, /closed/);
  // Capacity counts people, not bots.
  for (const name of ['Dan', 'Eve', 'Fay']) assert.ok(lobbies.join(fakeWs(), user(name)));
  lobbies.default.game._newPlayer({ name: 'Bot-Rex', bot: true, guest: false, role: 'bot' });
  const full = fakeWs();
  assert.equal(lobbies.join(full, user('Gus')), null);
  assert.match(full.sent[0].reason, /full/);
  assert.equal(lobbies.summary().lobbies[0].state, 'full');
  lobbies.shutdown();
});

test('one body per account across lobbies: joining one takes it out of the other', () => {
  const lobbies = new Lobbies({ main: MAIN, lobbies: [], events: [ev('side', {})], enable: ['all'] });
  const ann = user('Ann');
  const first = fakeWs();
  lobbies.join(first, ann);
  assert.equal(lobbies.default.game.humans, 1);
  lobbies.join(fakeWs(), ann, { lobby: 'side' });
  assert.equal(lobbies.default.game.humans, 0);
  assert.equal(lobbies.get('side').game.humans, 1);
  assert.match(first.sent.find((m) => m.t === 'kicked').reason, /another lobby/);
  // An account deleted from the profile page leaves wherever it is.
  lobbies.dropUser(ann.sid);
  assert.equal(lobbies.get('side').game.humans, 0);
  lobbies.shutdown();
});

test('lobbies are isolated: players, chat, ticks, commands and leaders stay in their own lobby', () => {
  const lobbies = new Lobbies({ main: MAIN, lobbies: [], events: [ev('side', {}, { bots: 0 })], enable: ['all'] });
  const main = lobbies.default.game, side = lobbies.get('side').game;
  assert.notEqual(main.sim, side.sim);
  const aw = fakeWs(), bw = fakeWs();
  const ann = lobbies.join(aw, { ...user('Ann'), role: 'admin' });
  const bob = lobbies.join(bw, user('Bob'), { lobby: 'side' });
  assert.deepEqual(aw.sent.find((m) => m.t === 'welcome').players.map((p) => p.name), ['Ann']);
  assert.deepEqual(bw.sent.find((m) => m.t === 'welcome').players.map((p) => p.name), ['Bob']);
  aw.sent.length = 0; bw.sent.length = 0;
  main._onChat(ann, 'hello main');
  assert.ok(aw.sent.some((m) => m.t === 'chat' && m.text === 'hello main'));
  assert.ok(!bw.sent.some((m) => m.t === 'chat'), 'chat does not cross lobbies');
  // Ticks: only the lobby that ticked sends anything, and only to its own players.
  for (let i = 0; i < 40; i++) main.tick();
  assert.ok(main.sim.tick > 0 && side.sim.tick === 0);
  assert.ok(aw.sent.length > 0);
  assert.ok(!bw.sent.some((m) => m.t === 'tick' || m.t === 'players'), 'no frames from the other lobby');
  // Commands act on the lobby they were typed in.
  main._command(ann, ['bots', '3']);
  for (let i = 0; i < 200; i++) main.tick();
  assert.equal([...main.players.values()].filter((p) => p.bot).length, 3);
  assert.equal(side.players.size, 1, 'no bots appeared in the other lobby');
  // Leaders on the summary are per lobby.
  bob.score = 2.5; bob.kills = 3;
  const s = lobbies.summary().lobbies;
  assert.deepEqual(s.find((l) => l.id === 'side').leaders, [{ name: 'Bob', bot: false, score: 2.5, kills: 3, level: bob.level }]);
  assert.ok(!s.find((l) => l.id === 'main').leaders.some((r) => r.name === 'Bob'));
  assert.deepEqual([s[0].players, s[0].bots, s[1].players, s[1].bots], [1, 3, 1, 0]);
  lobbies.shutdown();
});

test('the best-runs board is one board: a run in one lobby goes out to the others', () => {
  const accounts = createAccounts(openDb(':memory:'));
  const lobbies = new Lobbies({ accounts, main: MAIN, lobbies: [], events: [ev('side', {}), ev('odd', {}, { ranked: false })], enable: ['all'] });
  const aw = fakeWs(), bw = fakeWs(), cw = fakeWs();
  const ann = lobbies.join(aw, user('Ann'));
  lobbies.join(bw, user('Bob'), { lobby: 'side' });
  const cat = lobbies.join(cw, user('Cat'), { lobby: 'odd' });
  const complete = (game, p) => { p.lives = Array.from({ length: game.runLives }, (_, i) => ({ level: game.startPoints + i })); };
  complete(lobbies.default.game, ann); ann.score = 4; lobbies.default.game._endRun(ann);
  for (const ws of [aw, bw, cw]) assert.deepEqual(ws.sent.findLast((m) => m.t === 'runs')?.runs.map((r) => r.name), ['Ann']);
  // An unranked lobby's runs stay off the board (and move no rating).
  complete(lobbies.get('odd').game, cat); cat.score = 9; lobbies.get('odd').game._endRun(cat);
  assert.deepEqual(accounts.bestRuns(10).map((r) => r.name), ['Ann']);
  assert.equal(cw.sent.findLast((m) => m.t === 'over').rank, null);
  lobbies.shutdown();
});

// ---- over HTTP and WebSocket -------------------------------------------------------------------------------

async function serve(t, events = [ev('side', { title: 'Side Show', modifiers: ['Test'] }, { name: 'Side Show' })]) {
  const accounts = createAccounts(openDb(':memory:'));
  const lobbies = new Lobbies({ accounts, main: MAIN, lobbies: [], events, enable: ['all'] });
  const { server } = createApp({ accounts, lobbies, build: 'test-build' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  lobbies.start();
  t.after(() => { lobbies.shutdown(); server.closeAllConnections?.(); server.close(); });
  const base = `127.0.0.1:${server.address().port}`;
  return { accounts, lobbies, base };
}

// Opens /ws (with ?lobby= when given) as a guest; resolves with the first text frame.
function connect(base, accounts, name, lobby) {
  const { token } = accounts.createGuest(name);
  const ws = new WebSocket(`ws://${base}/ws${lobby ? `?lobby=${encodeURIComponent(lobby)}` : ''}`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } });
  return new Promise((resolve, reject) => {
    ws.on('message', (data, binary) => { if (!binary) resolve({ ws, msg: JSON.parse(data.toString()) }); });
    ws.on('error', reject);
    ws.on('close', () => resolve({ ws, msg: null }));
  });
}

test('GET /api/lobbies and /api/build', async (t) => {
  const { base } = await serve(t);
  const res = await fetch(`http://${base}/api/lobbies`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.default, 'main');
  assert.ok(Number.isFinite(body.now));
  assert.deepEqual(body.lobbies.map((l) => [l.id, l.state]), [['main', 'open'], ['side', 'live']]);
  const [main, side] = body.lobbies;
  assert.deepEqual(Object.keys(main).sort(), ['blurb', 'botFill', 'bots', 'botsReady', 'capacity', 'default', 'dummies', 'event', 'id', 'leaders', 'map', 'minRank', 'name', 'players', 'rules', 'sandbox', 'state', 'who'].sort());
  assert.deepEqual([main.map.id, main.map.name, main.rules.start, main.rules.max, main.capacity, main.event], ['foundry', 'The Foundry', START_POINTS, MAX_POINTS, 4, null]);
  assert.equal(typeof main.rules.line, 'string');
  assert.deepEqual([side.name, side.event.title, side.event.modifiers], ['Side Show', 'Side Show', ['Test']]);
  assert.deepEqual(await (await fetch(`http://${base}/api/build`)).json(), { build: 'test-build', map: 'foundry' });
});

test('the socket joins the lobby it names, the default one without a name, and is told why when refused', async (t) => {
  const { base, accounts, lobbies } = await serve(t);
  const plain = await connect(base, accounts, 'Ann');
  assert.deepEqual([plain.msg.t, plain.msg.lobby], ['welcome', 'main']);
  const named = await connect(base, accounts, 'Bob', 'side');
  assert.deepEqual([named.msg.t, named.msg.lobby], ['welcome', 'side']);
  assert.equal(lobbies.default.game.humans, 1);
  assert.equal(lobbies.get('side').game.humans, 1);
  const refused = await connect(base, accounts, 'Cat', 'no-such-lobby');
  assert.deepEqual([refused.msg.t, refused.msg.reason], ['kicked', 'That lobby is closed.']);
  // The players list each socket gets is its own lobby's.
  const players = (await (await fetch(`http://${base}/api/lobbies`)).json()).lobbies.map((l) => l.players);
  assert.deepEqual(players, [1, 1]);
  plain.ws.close(); named.ws.close();
});

// "N bots ready" on an empty lobby's card counts the bots that can really come: a high rank floor may leave few on
// the bench rated for it.
test('bots ready: no more than the bench has rated for the lobby', () => {
  const lobbies = new Lobbies({ main: { ...MAIN, bots: 6 }, events: [], lobbies: [{ id: 'top', map: 'foundry', bots: 8, minRank: 'turbine' }], enable: [], bots: 5 });
  const ratings = { [lobbies.pool.bench[0]]: 1900, [lobbies.pool.bench[1]]: 2500 };
  lobbies.pool.rating = (n) => ratings[n] ?? 500;
  const s = lobbies.summary(), main = s.lobbies.find((l) => l.id === 'main'), top = s.lobbies.find((l) => l.id === 'top');
  assert.equal(main.botsReady, 5);   // fills to 6 with you: 5 bots, and all five bench bots may fly there
  assert.equal(top.botsReady, 2);    // fills to 8, but only two are rated Turbine
  lobbies.shutdown();
});

test('the free-leave point is the lobby\'s own, and leaving with nobody else left costs nothing', () => {
  const def = normalizeEntry({ id: 'topaz', startPoints: 15, maxPoints: 20, leaveFree: 2 });
  assert.equal(def.leaveFree, 2);
  assert.equal(normalizeEntry({ id: 'x', startPoints: 15, maxPoints: 20, leaveFree: 99 }).leaveFree, 6);   // at most the run's lives
  assert.equal(normalizeEntry({ id: 'x', startPoints: 18, maxPoints: 20 }).leaveFree, 2);                   // default: under the run's length
  const lobbies = new Lobbies({ main: { ...MAIN, startPoints: 15, maxPoints: 20, leaveFree: 3 }, events: [], lobbies: [], enable: [] });
  const g = lobbies.default.game;
  assert.equal(g.leaveFree, 3);
  // Alone in the arena on the first life: leaving moves nothing.
  const p = g._newPlayer({ name: 'Solo' });
  p.user = { id: 7 }; p.inRun = true; p.rating = 2000; p.points = 15;
  g._rankLeave(p);
  assert.equal(p.rating, 2000);
  // With someone else there, the same leave pays the flat penalty.
  const q = g._newPlayer({ name: 'Other' });
  p.inRun = true;
  g._rankLeave(p);
  assert.ok(p.rating < 2000);
  assert.ok(q); lobbies.shutdown();
});
