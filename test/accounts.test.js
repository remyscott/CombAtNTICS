// Accounts, guests and sessions (src/accounts.js) and the /api routes over them (src/http.js), on an in-memory database.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../src/db.js';
import { createAccounts, ACCOUNT_TTL_MS, GUEST_TTL_MS } from '../src/accounts.js';
import { createApiRouter } from '../src/http.js';
import { proofOf } from '../src/passwords.js';
import { START_POINTS, normalizeLoadout, loadoutCost, DEFAULT_LOADOUT } from '../shared/parts/index.js';

let goodProof, badProof;
before(async () => {
  [goodProof, badProof] = await Promise.all([proofOf('correct horse'), proofOf('wrong horse')]);
});

const fresh = (options) => createAccounts(openDb(':memory:'), options);

// A real express app on an ephemeral port, with a tiny cookie jar per client.
async function startApp(accounts = fresh()) {
  const app = express();
  app.use('/api', createApiRouter(accounts));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = '';
    const call = async (method, path, payload, headers = {}) => {
      const res = await fetch(base + path, {
        method,
        headers: { ...(payload ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const setCookies = res.headers.getSetCookie();
      for (const c of setCookies) {
        const [pair] = c.split(';');
        cookie = /Max-Age=0/.test(c) ? '' : pair;
      }
      return { status: res.status, body: await res.json(), setCookies };
    };
    return { call, get cookie() { return cookie; } };
  };
  return { accounts, client, close: () => new Promise((r) => server.close(r)) };
}

test('migrations apply once and the schema is there', () => {
  const db = openDb(':memory:');
  const names = db.prepare('SELECT name FROM schema_migrations ORDER BY name').pluck().all();
  assert.deepEqual(names, ['001-accounts.sql', '002-sessions.sql', '003-runs.sql', '004-ranks.sql', '005-run-build.sql', '006-cosmetics.sql', '007-lobbies.sql', '008-settings.sql', '009-run-levels.sql', '010-chat.sql', '011-run-per-life.sql', '012-reward-packs.sql', '013-mastery.sql', '014-weapon-stats.sql']);
  const runColumns = db.prepare('SELECT name, "notnull" AS required FROM pragma_table_info(\'runs\')').all();
  assert.deepEqual(runColumns.find((c) => c.name === 'loadout'), { name: 'loadout', required: 0 }, 'runs.loadout is a nullable column');
});

test('register, login, wrong password, duplicate name', async () => {
  const accounts = fresh();
  const { token, user } = await accounts.register('Remy_1', goodProof);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(typeof user.createdAt, 'number');
  assert.deepEqual({ ...user, createdAt: null }, {
    id: 1, sid: 'u:1', name: 'Remy_1', guest: false, role: 'player', owner: false,
    stats: { kills: 0, deaths: 0, playSeconds: 0, bestStreak: 0 }, loadout: null, builds: null, chatBanned: false, rank: null, createdAt: null,
    xp: 0, equipped: {},
  });
  const again = await accounts.login('remy_1', goodProof);
  assert.equal(again.user.id, 1);
  assert.notEqual(again.token, token);
  await assert.rejects(accounts.login('Remy_1', badProof), { status: 401 });
  await assert.rejects(accounts.login('nobody', goodProof), { status: 401 });
  await assert.rejects(accounts.register('REMY_1', goodProof), { status: 409 });
  await assert.rejects(accounts.register('admin', goodProof), { status: 409 });
  await assert.rejects(accounts.register('guest42', goodProof), { status: 409 });
  await assert.rejects(accounts.register('a b', goodProof), { status: 400 });
  await assert.rejects(accounts.register('Valid', 'not-a-proof'), { status: 400 });
});

test('passwords are stored only as scrypt of the proof, tokens only as hashes', async () => {
  const db = openDb(':memory:');
  const accounts = createAccounts(db);
  const { token } = await accounts.register('Hashy', goodProof);
  const row = db.prepare('SELECT pw_hash, pw_salt FROM users').get();
  assert.notEqual(row.pw_hash, goodProof);
  assert.equal(row.pw_hash.length, 128);
  assert.equal(db.prepare('SELECT COUNT(*) FROM sessions WHERE token_hash = ?').pluck().get(token), 0);
});

test('guests: sanitised names, defaults, no clash with accounts', async () => {
  const accounts = fresh();
  await accounts.register('Taken', goodProof);
  const g = accounts.createGuest('  Cool  Guy!! ');
  assert.equal(g.user.name, 'Cool_Guy');
  assert.equal(g.user.guest, true);
  assert.equal(g.user.id, null);
  assert.equal(g.user.role, 'guest');
  assert.match(g.user.sid, /^g:[0-9a-f]{16}$/);
  assert.deepEqual(accounts.sessionFromToken(g.token), g.user);
  assert.match(accounts.createGuest().user.name, /^Guest-\d{4}$/);
  assert.match(accounts.createGuest('!').user.name, /^Guest-\d{4}$/);
  assert.match(accounts.createGuest('taken').user.name, /^taken-\d{4}$/);
  assert.match(accounts.createGuest('Admin').user.name, /^Admin-\d{4}$/);
  assert.equal(accounts.createGuest('x'.repeat(40)).user.name.length, 16);
});

test('logout, stats, loadout, leaderboard, roles', async () => {
  const accounts = fresh();
  const a = await accounts.register('Alpha', goodProof);
  const b = await accounts.register('Bravo', goodProof);
  accounts.recordStats(a.user.id, { kills: 3, deaths: 1, seconds: 90.7, streak: 3 });
  accounts.recordStats(a.user.id, { kills: 2, deaths: -5, seconds: 10, streak: 1 });
  accounts.recordStats(b.user.id, { kills: 7, streak: 7 });
  accounts.recordStats(null, { kills: 100 });
  assert.deepEqual(accounts.sessionFromToken(a.token).stats, { kills: 5, deaths: 1, playSeconds: 100, bestStreak: 3 });
  assert.deepEqual(accounts.leaderboard(5).map((r) => [r.name, r.kills]), [['Bravo', 7], ['Alpha', 5]]);

  assert.equal(accounts.saveLoadout(a.user.id, { parts: ['sword', 'dash'] }), true);
  assert.deepEqual(accounts.sessionFromToken(a.token).loadout, { parts: ['sword', 'dash'] });
  assert.throws(() => accounts.saveLoadout(a.user.id, { junk: 'x'.repeat(3000) }), { status: 400 });
  assert.throws(() => accounts.saveLoadout(a.user.id, 'text'), { status: 400 });

  assert.equal(accounts.setRole('alpha', 'admin'), true);
  assert.equal(accounts.sessionFromToken(a.token).role, 'admin');
  assert.equal(accounts.setRole('nobody', 'admin'), false);
  assert.throws(() => accounts.setRole('Alpha', 'king'), { status: 400 });

  accounts.logout(a.token);
  assert.equal(accounts.sessionFromToken(a.token), null);
  assert.equal(accounts.sessionFromToken('garbage'), null);
});

test('builds: an old loadout reads as one build, a document is validated and normalized, and outranks single loadouts', async () => {
  const accounts = fresh();
  const a = await accounts.register('Alpha', goodProof);
  const me = () => accounts.sessionFromToken(a.token);
  assert.equal(me().builds, null);
  // A loadout kept before builds: the same loadout as before, and a one-build document made from it.
  const old = { body: 'walker', weapons: ['gun', 'none'], modules: ['dash'] };
  assert.equal(accounts.saveLoadout(a.user.id, old), true);
  assert.deepEqual(me().loadout, old);
  assert.equal(me().builds.builds.length, 1);
  assert.deepEqual(Object.keys(me().builds.builds[0].levels), [String(START_POINTS)]);
  assert.equal(me().builds.builds[0].levels[START_POINTS].body, 'walker');
  // A document: every level normalized at its own points.
  const doc = { v: 2, active: 1, builds: [
    { name: 'Blade', levels: { 2: { body: 'hover', weapons: ['sword', 'none'] } } },
    { name: 'Guns', levels: { 2: { body: 'walker', weapons: ['cannon', 'gun'], modules: ['dash', 'shield'] }, 6: { body: 'walker', weapons: ['gun', 'none'] } } },
  ] };
  const kept = accounts.saveBuilds(a.user.id, doc);
  assert.equal(kept.active, 1);
  assert.deepEqual(kept.builds[1].levels[2], normalizeLoadout(doc.builds[1].levels[2], 2));
  assert.ok(loadoutCost(kept.builds[1].levels[2]) <= 2);
  assert.deepEqual(me().builds, kept);
  // The game's first spawn: what the active build flies at the start level.
  assert.deepEqual(me().loadout, kept.builds[1].levels[START_POINTS]);
  // Once there is a document, a single loadout (an old page, the game's own copy) changes nothing.
  assert.equal(accounts.saveLoadout(a.user.id, old), false);
  assert.deepEqual(me().builds, kept);
  // Refused: not a document, too many builds, a name too long, a level out of range.
  assert.throws(() => accounts.saveBuilds(a.user.id, old), { status: 400 });
  assert.throws(() => accounts.saveBuilds(a.user.id, { v: 2, active: 0, builds: Array.from({ length: 7 }, (_, i) => ({ name: `B${i}`, levels: {} })) }), { status: 400 });
  assert.throws(() => accounts.saveBuilds(a.user.id, { v: 2, active: 0, builds: [{ name: 'x'.repeat(30), levels: {} }] }), { status: 400 });
  assert.throws(() => accounts.saveBuilds(a.user.id, { v: 2, active: 0, builds: [{ name: 'A', levels: { 99: old } }] }), { status: 400 });
  assert.deepEqual(me().builds, kept, 'a refused save keeps what was there');
  assert.equal(accounts.saveBuilds(null, doc), null);
});

test('sessions expire after idling, slide when used, and are pruned', async () => {
  let t = 1_000_000;
  const db = openDb(':memory:');
  const accounts = createAccounts(db, { now: () => t });
  const acct = await accounts.register('Sleepy', goodProof);
  const guest = accounts.createGuest('Napper');

  t += GUEST_TTL_MS - 1000;
  assert.ok(accounts.sessionFromToken(guest.token), 'guest still valid just before a day');
  t += GUEST_TTL_MS - 1000;
  assert.ok(accounts.sessionFromToken(guest.token), 'guest expiry slid forward when used');
  t += GUEST_TTL_MS + 1;
  assert.equal(accounts.sessionFromToken(guest.token), null);

  assert.ok(accounts.sessionFromToken(acct.token), 'account lasts longer than a guest');
  t += ACCOUNT_TTL_MS + 1;
  assert.equal(accounts.sessionFromToken(acct.token), null);
  assert.equal(accounts.prune(), 2);
  assert.equal(db.prepare('SELECT COUNT(*) FROM sessions').pluck().get(), 0);
});

test('the browser client works out the same proof as the server', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ salt: 'combantics-password-v1', iterations: 100000, bytes: 32 })));
  const { passwordProof } = await import('../public/js/auth-client.js');
  assert.equal(await passwordProof('correct horse'), goodProof);
  await assert.rejects(passwordProof('short'), /6 to 200/);
});

test('the browser client: a deploy reads as one, and a 401 on the session (not on a password) is reported', async (t) => {
  const { api, onUnauthorized } = await import('../public/js/auth-client.js');
  let answer = { status: 502, body: '<html>Bad gateway</html>' };
  const config = JSON.stringify({ salt: 'combantics-password-v1', iterations: 100000, bytes: 32 });
  t.mock.method(globalThis, 'fetch', async (url) => (String(url).endsWith('/auth-config') ? new Response(config)
    : new Response(answer.body, { status: answer.status })));
  let lost = 0;
  onUnauthorized(() => { lost++; });
  t.after(() => onUnauthorized(null));
  for (const status of [502, 503, 504]) {
    answer = { status, body: 'down' };
    await assert.rejects(api.me(), (e) => e.status === status && /update is deploying/.test(e.message));
  }
  answer = { status: 500, body: 'oops' };
  await assert.rejects(api.me(), /answered 500/);
  answer = { status: 400, body: JSON.stringify({ error: 'Bad name.' }) };
  await assert.rejects(api.me(), /^Error: Bad name\.$/);
  assert.equal(lost, 0);
  answer = { status: 401, body: JSON.stringify({ error: 'Sign in or play as a guest first.' }) };
  await assert.rejects(api.chat(), /Sign in/);
  assert.equal(lost, 1);
  await assert.rejects(api.saveBuilds({}), /Sign in/);
  assert.equal(lost, 2);
  answer = { status: 401, body: JSON.stringify({ error: 'Wrong username or password.' }) };
  await assert.rejects(api.login('pilot', 'correct horse'), /Wrong/);
  assert.equal(lost, 2, 'a wrong password is not a lost session');
});

test('sessionFromRequest reads the cookie off a bare request', async () => {
  const accounts = fresh();
  const { token, user } = accounts.createGuest('Sock');
  assert.deepEqual(accounts.sessionFromRequest({ headers: { cookie: `a=1; cmb_session=${token}; b=2` } }), user);
  assert.equal(accounts.sessionFromRequest({ headers: {} }), null);
});

test('HTTP: register, cookie round trip, me, loadout, logout', async () => {
  const app = await startApp();
  try {
    const c = app.client();
    assert.deepEqual((await c.call('GET', '/me')).body, { user: null });

    const reg = await c.call('POST', '/register', { username: 'Webby', proof: goodProof });
    assert.equal(reg.status, 200);
    assert.equal(reg.body.user.name, 'Webby');
    assert.match(reg.setCookies[0], /^cmb_session=[0-9a-f]{64}; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax$/);

    const me = await c.call('GET', '/me');
    assert.equal(me.body.user.name, 'Webby');

    assert.deepEqual((await c.call('PUT', '/loadout', { loadout: { core: 'titanium' } })).body, { ok: true, saved: true });
    assert.deepEqual((await c.call('GET', '/me')).body.user.loadout, { core: 'titanium' });
    const big = await c.call('PUT', '/loadout', { loadout: { junk: 'x'.repeat(5000) } });
    assert.equal(big.status, 400);
    assert.equal(big.body.error, 'That loadout is too large to save.');

    // The builds document: bigger than the other routes allow (a loadout for every level of six builds), kept
    // normalized, and from then on what /me returns.
    const levels = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [2 + i, { ...DEFAULT_LOADOUT, weapons: ['cannon', 'gun'] }]));
    const doc = { v: 2, active: 0, builds: Array.from({ length: 6 }, (_, i) => ({ name: `Build ${i + 1}`, levels })) };
    assert.ok(JSON.stringify({ builds: doc }).length > 8 * 1024);
    const put = await c.call('PUT', '/builds', { builds: doc });
    assert.equal(put.status, 200);
    assert.equal(put.body.saved, true);
    assert.equal(put.body.builds.builds.length, 6);
    assert.ok(loadoutCost(put.body.builds.builds[0].levels[2]) <= 2);
    assert.deepEqual((await c.call('GET', '/me')).body.user.builds, put.body.builds);
    const refused = await c.call('PUT', '/builds', { builds: { v: 2, active: 0, builds: [] } });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error, 'Keep at least one build.');
    assert.equal((await c.call('PUT', '/builds', { builds: { v: 2, active: 0, builds: [{ name: 'A', levels: {}, junk: 'x'.repeat(70000) }] } })).status, 413);
    assert.deepEqual((await c.call('PUT', '/loadout', { loadout: { core: 'titanium' } })).body, { ok: true, saved: false }, 'a single loadout no longer replaces the builds');

    const dup = await app.client().call('POST', '/register', { username: 'webby', proof: goodProof });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error, 'That name is taken. Pick another.');

    const out = await c.call('POST', '/logout');
    assert.match(out.setCookies[0], /Max-Age=0/);
    assert.deepEqual((await c.call('GET', '/me')).body, { user: null });

    const login = await c.call('POST', '/login', { username: 'WEBBY', proof: goodProof });
    assert.equal(login.body.user.name, 'Webby');
    const wrong = await app.client().call('POST', '/login', { username: 'Webby', proof: badProof });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error, 'Wrong username or password.');

    const secure = await app.client().call('POST', '/guest', {}, { 'x-forwarded-proto': 'https' });
    assert.match(secure.setCookies[0], /; Secure$/);

    const cfg = await c.call('GET', '/auth-config');
    assert.deepEqual(cfg.body, { salt: 'combantics-password-v1', iterations: 100000, bytes: 32 });

    const bad = await c.call('POST', '/login', undefined, { 'content-type': 'application/json' });
    assert.equal(bad.status, 400);
  } finally {
    await app.close();
  }
});

test('HTTP: guests play, a guest loadout is a no-op, signing in replaces the old session', async () => {
  const app = await startApp();
  try {
    const c = app.client();
    const g = await c.call('POST', '/guest', { name: 'Visitor' });
    assert.equal(g.status, 200);
    assert.equal(g.body.user.guest, true);
    assert.match(g.setCookies[0], /Max-Age=86400;/);
    const guestToken = c.cookie.split('=')[1];
    assert.deepEqual((await c.call('PUT', '/loadout', { loadout: { a: 1 } })).body, { ok: true, saved: false });
    assert.equal((await app.client().call('PUT', '/loadout', { loadout: {} })).status, 401);
    assert.deepEqual((await c.call('PUT', '/builds', { builds: { v: 2, active: 0, builds: [{ name: 'A', levels: {} }] } })).body, { ok: true, saved: false });
    assert.equal((await app.client().call('PUT', '/builds', { builds: {} })).status, 401);

    await c.call('POST', '/register', { username: 'Convert', proof: goodProof });
    assert.equal(app.accounts.sessionFromToken(guestToken), null);
    assert.equal((await c.call('GET', '/me')).body.user.name, 'Convert');

    app.accounts.recordStats(1, { kills: 4 });
    assert.deepEqual((await c.call('GET', '/leaderboard')).body.leaders,
      [{ name: 'Convert', kills: 4, deaths: 0, playSeconds: 0, bestStreak: 0 }]);
  } finally {
    await app.close();
  }
});

test('HTTP: failed logins are rate limited per IP, right ones are not counted', async () => {
  const app = await startApp();
  try {
    const c = app.client();
    await c.call('POST', '/register', { username: 'Target', proof: goodProof });
    for (let i = 0; i < 5; i++) assert.equal((await c.call('POST', '/login', { username: 'Target', proof: goodProof })).status, 200);
    const attempts = await Promise.all(Array.from({ length: 25 },
      () => c.call('POST', '/login', { username: 'Target', proof: badProof })));
    const statuses = attempts.map((a) => a.status);
    assert.equal(statuses.filter((s) => s === 401).length, 20);
    assert.equal(statuses.filter((s) => s === 429).length, 5);
    const locked = await c.call('POST', '/login', { username: 'Target', proof: goodProof });
    assert.equal(locked.status, 429);
    assert.match(locked.body.error, /^Too many attempts/);
  } finally {
    await app.close();
  }
});

test('removeAccount: the operator deletes a lost account by name, and the name can be taken again', async () => {
  const accounts = fresh();
  const { token } = await accounts.register('Lost_1', goodProof);
  assert.equal(accounts.removeAccount('lost_1'), true);   // names match without case
  assert.equal(accounts.sessionFromToken(token), null);
  assert.equal(accounts.removeAccount('Lost_1'), false);
  const again = await accounts.register('Lost_1', goodProof);
  assert.equal(again.user.name, 'Lost_1');
});
