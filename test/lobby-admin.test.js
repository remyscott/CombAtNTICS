// Rating-gated lobbies, the bot pool every lobby shares (src/game/botpool.js), the owner account (src/accounts.js
// ADMIN_USERNAMES) and its lobby controls (src/app.js /api/admin/lobbies, src/game/lobby-store.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createAccounts, SESSION_COOKIE } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { proofOf } from '../src/passwords.js';
import { Lobbies, normalizeEntry } from '../src/game/lobbies.js';
import { createLobbyStore } from '../src/game/lobby-store.js';
import { rosterName } from '../src/game/bots.js';

const MAIN = { id: 'main', map: 'foundry', bots: 0, capacity: 4 };
const fakeWs = () => ({
  readyState: 1, sent: [], on() {}, close() { this.readyState = 3; },
  send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); },
});
let sid = 1;
const person = (name, extra = {}) => ({ sid: `t:${sid++}`, id: null, name, guest: false, role: 'player', loadout: null, chatBanned: false, rank: null, ...extra });

test('a lobby entry takes a rank floor by tier', () => {
  const d = normalizeEntry({ id: 'x', minRank: 'turbine' });
  assert.deepEqual([d.minRank, d.minRating], ['turbine', 1800]);
  // A floor saved under the old ladder reads as the rank its old floor falls in (Emerald was 1900: Turbine).
  assert.equal(normalizeEntry({ id: 'x', minRank: 'emerald' }).minRank, 'turbine');
  assert.deepEqual([normalizeEntry({ id: 'x' }).minRank, normalizeEntry({ id: 'x' }).minRating], [null, 0]);
  assert.throws(() => normalizeEntry({ id: 'x', minRank: 'plutonium' }), /no rank/);
});

test('a rated lobby lets in players at its rank and up, and admins', () => {
  const lobbies = new Lobbies({ main: MAIN, lobbies: [{ id: 'em', map: 'crucible', bots: 0, capacity: 8, minRank: 'turbine' }], events: [] });
  const tries = [
    [person('Guest1', { guest: true }), false], [person('New'), false],
    [person('Servo', { rank: { rating: 1700 } }), false], [person('Em', { rank: { rating: 1850 } }), true],
    [person('Boss', { role: 'admin' }), true],
  ];
  for (const [u, ok] of tries) {
    const ws = fakeWs();
    const p = lobbies.join(ws, u, { lobby: 'em' });
    assert.equal(!!p, ok, u.name);
    if (!ok) assert.match(ws.sent[0].reason, /Turbine players and up/);
  }
  const s = lobbies.summary().lobbies.find((l) => l.id === 'em');
  assert.deepEqual(s.minRank, { tier: 'turbine', name: 'Turbine', min: 1800 });
  assert.deepEqual(s.who.map((w) => w.name).sort(), ['Boss', 'Em']);
  lobbies.shutdown();
});

test('bots are one pool: each queues for the highest lobby it is rated for, and none is in two arenas', () => {
  const rated = new Map([[rosterName(2), 2100], [rosterName(4), 1950]]);
  const accounts = { rankOf: ({ name }) => (rated.has(name) ? { rating: rated.get(name), runs: 5 } : null), bestRuns: () => [] };
  const lobbies = new Lobbies({
    accounts, events: [],
    bots: 6,
    main: { id: 'main', map: 'foundry', bots: 3 },
    lobbies: [{ id: 'em', map: 'crucible', bots: 4, minRank: 'emerald' }],
  });
  const main = lobbies.get('main').game, em = lobbies.get('em').game;
  main.runEmpty = em.runEmpty = true;
  for (let i = 0; i < 300; i++) { main.tick(); em.tick(); }
  const names = (g) => [...g.players.values()].filter((p) => p.bot).map((p) => p.name).sort();
  assert.deepEqual(names(em), [rosterName(2), rosterName(4)].sort(), 'only the rated bots, though it wants four');
  assert.equal(names(main).length, 3);
  assert.ok(!names(main).some((n) => rated.has(n)), 'the rated bots went to the higher lobby');
  // A bot whose rating falls under the floor heads out at the end of its run.
  const p = [...em.players.values()].find((q) => q.bot);
  p.rating = 1200;
  assert.equal(em._mustMove(p), true);
  // A lobby nobody is in sends its bots back to the pool.
  em.benchBots();
  assert.equal(names(em).length, 0);
  assert.ok(lobbies.pool.bench.includes(rosterName(2)));
  // The set of bots is fixed: six accounts in all, however many the lobbies want.
  main.botTarget = 20;
  for (let i = 0; i < 300; i++) main.tick();
  assert.equal(names(main).length + lobbies.pool.bench.length, 6);
  assert.equal(normalizeEntry({ id: 'x', roster: 40 }).roster, undefined, 'a lobby has no roster of its own');
  lobbies.shutdown();
});

test('the owner account is an admin, and alone may set up lobbies; changes are kept', async (t) => {
  const was = process.env.ADMIN_USERNAMES;
  process.env.ADMIN_USERNAMES = "'Miracleos'";
  t.after(() => { if (was == null) delete process.env.ADMIN_USERNAMES; else process.env.ADMIN_USERNAMES = was; });
  const db = openDb(':memory:');
  const accounts = createAccounts(db);
  const store = createLobbyStore(db);
  const proof = await proofOf('a long enough password');
  const owner = await accounts.register('miracleos', proof);
  const other = await accounts.register('someone', proof);
  assert.deepEqual([owner.user.owner, owner.user.role], [true, 'admin']);
  assert.deepEqual([other.user.owner, other.user.role], [false, 'player']);

  const lobbies = new Lobbies({ accounts, store, main: MAIN, lobbies: [], events: [] });
  const { server } = createApp({ accounts, lobbies, build: 'test' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { lobbies.shutdown(); server.closeAllConnections?.(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/admin/lobbies`;
  const as = (token) => (method, path = '', body) => fetch(base + path, {
    method, headers: { cookie: `${SESSION_COOKIE}=${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
  });
  const boss = as(owner.token), nobody = as(other.token);

  assert.equal((await nobody('GET')).status, 403);
  assert.equal((await fetch(base)).status, 401);
  const list = await (await boss('GET')).json();
  assert.deepEqual(list.lobbies.map((l) => l.id), ['main']);
  assert.ok(list.maps.some((m) => m.id === 'crucible'));

  let res = await boss('POST', '', { entry: { id: 'diamond', name: 'Diamond Den', map: 'crucible', minRank: 'flux', capacity: 6, bots: 6 } });
  assert.equal(res.status, 200);
  assert.equal(lobbies.get('diamond').game.minRating, 3100);
  assert.equal((await boss('POST', '', { entry: { id: 'diamond' } })).status, 400, 'a taken id');
  assert.equal((await boss('POST', '', { entry: { id: 'Bad Id' } })).status, 400);

  res = await boss('PATCH', '/main', { changes: { capacity: 10, bots: 5 } });
  assert.equal(res.status, 200);
  assert.deepEqual([lobbies.get('main').def.capacity, lobbies.get('main').game.botTarget], [10, 5]);
  assert.equal((await boss('DELETE', '/main')).status, 400, 'the default lobby stays');

  // A restart reads the changes back.
  const again = new Lobbies({ accounts, store, main: MAIN, lobbies: [], events: [] });
  assert.deepEqual(again.list.map((l) => l.def.id), ['main', 'diamond']);
  assert.equal(again.get('main').def.capacity, 10);
  again.shutdown();

  assert.equal((await boss('DELETE', '/diamond')).status, 200);
  assert.equal(lobbies.get('diamond'), null);
  const third = new Lobbies({ accounts, store, main: MAIN, lobbies: [], events: [] });
  assert.deepEqual(third.list.map((l) => l.def.id), ['main']);
  third.shutdown();
});

test('the admin sets how many bots there are: more join the bench at once, fewer leave after their runs, and it is kept', async (t) => {
  const was = process.env.ADMIN_USERNAMES;
  process.env.ADMIN_USERNAMES = 'boss';
  t.after(() => { if (was == null) delete process.env.ADMIN_USERNAMES; else process.env.ADMIN_USERNAMES = was; });
  const db = openDb(':memory:');
  const accounts = createAccounts(db);
  const store = createLobbyStore(db);
  const proof = await proofOf('a long enough password');
  const owner = await accounts.register('boss', proof);
  const other = await accounts.register('someone', proof);
  const lobbies = new Lobbies({ accounts, store, main: { id: 'main', map: 'foundry', bots: 3 }, lobbies: [], events: [], bots: 4 });
  const { server } = createApp({ accounts, lobbies, build: 'test' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { lobbies.shutdown(); server.closeAllConnections?.(); server.close(); });
  const put = (token, roster) => fetch(`http://127.0.0.1:${server.address().port}/api/admin/lobbies/roster`, {
    method: 'PUT', headers: { cookie: `${SESSION_COOKIE}=${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ roster }),
  });

  const main = lobbies.get('main').game;
  main.runEmpty = true;
  for (let i = 0; i < 200; i++) main.tick();
  const inArena = () => [...main.players.values()].filter((p) => p.bot).map((p) => p.name);
  assert.equal(inArena().length, 3);
  assert.equal(lobbies.pool.bench.length, 1);

  assert.equal((await put(other.token, 10)).status, 403);
  assert.equal((await put(owner.token, 500)).status, 400);
  let res = await put(owner.token, 10);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).bots, { roster: 10, max: 128 });
  assert.equal(lobbies.pool.bench.length, 7);
  assert.ok(!lobbies.pool.bench.some((n) => inArena().includes(n)), 'no bot twice');

  // Fewer: bots past the new number leave the bench, and those flying power down at the end of their run.
  assert.equal((await put(owner.token, 1)).status, 200);
  assert.deepEqual(lobbies.pool.bench, []);
  const past = inArena().filter((n) => !lobbies.pool.has(n));
  assert.ok(past.length >= 2);
  for (const p of main.players.values()) if (past.includes(p.name)) { assert.equal(main._mustMove(p), 'gone'); }

  // Kept through a restart, over the default.
  const again = new Lobbies({ accounts, store, main: { id: 'main', map: 'foundry', bots: 3 }, lobbies: [], events: [] });
  assert.equal(again.botRoster, 1);
  again.shutdown();
});
