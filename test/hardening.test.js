// What the server does with input and connections no browser of ours would send: broken upgrades, frames too big, floods,
// sockets that stopped answering, and accounts coming and going in the middle of a request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import WebSocket from 'ws';
import { openDb } from '../src/db.js';
import { createAccounts, SESSION_COOKIE } from '../src/accounts.js';
import { createApp } from '../src/app.js';
import { createChat } from '../src/chat.js';
import { proofOf } from '../src/passwords.js';
import { Lobbies, normalizeEntry } from '../src/game/lobbies.js';

const MAIN = { id: 'main', map: 'crucible', bots: 0, capacity: 4 };

async function serve(t, options = {}) {
  const db = openDb(':memory:'), accounts = createAccounts(db);
  const lobbies = new Lobbies({ accounts, main: MAIN, lobbies: [{ id: 'side', map: 'crucible', bots: 0 }], events: [], enable: [] });
  const { server } = createApp({ accounts, lobbies, chat: createChat(db), build: 'test', ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const open = [];
  t.after(() => { for (const ws of open) ws.terminate(); lobbies.shutdown(); server.closeAllConnections(); server.close(); });
  const port = server.address().port;
  const socket = (token, lobby = '') => {
    open.push(new WebSocket(`ws://127.0.0.1:${port}/ws?lobby=${lobby}`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }));
    return open.at(-1);
  };
  const call = (method, path, { token, body, headers = {} } = {}) => fetch(`http://127.0.0.1:${port}${path}`, {
    method, body, headers: { 'content-type': 'application/json', ...(token && { cookie: `${SESSION_COOKIE}=${token}` }), ...headers },
  });
  return { db, accounts, lobbies, server, port, socket, call };
}
const fakeWs = () => ({ readyState: 1, sent: [], on() {}, close() { this.readyState = 3; }, send(f) { if (typeof f === 'string') this.sent.push(JSON.parse(f)); } });
const until = async (ok, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end && !ok();) await new Promise((r) => setTimeout(r, 10)); return ok(); };

test('an upgrade request for a path that is no URL is refused, and the server carries on', async (t) => {
  const { port, call } = await serve(t);
  for (const path of ['//', '//[', 'http://[']) {
    const s = net.connect(port, '127.0.0.1');
    s.on('error', () => {});
    s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
    s.resume();
    await once(s, 'close');
  }
  assert.equal((await call('GET', '/api/build')).status, 200);
});

test('a broken frame on a socket that was refused a lobby is not an error nobody handles', async (t) => {
  const { accounts, port, call } = await serve(t);
  const s = net.connect(port, '127.0.0.1');
  s.on('error', () => {});
  s.write(`GET /ws?lobby=nowhere HTTP/1.1\r\nHost: x\r\nCookie: ${SESSION_COOKIE}=${accounts.createGuest('Ann').token}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`);
  await once(s, 'data');
  s.write(Buffer.from([0xf1, 0x80, 0, 0, 0, 0]));   // (reserved bits set, in place of the close it was sent)
  await once(s, 'close');
  assert.equal((await call('GET', '/api/build')).status, 200);
});

test('a socket that stops answering is dropped, and one that answers stays', async (t) => {
  const { accounts, lobbies, socket } = await serve(t, { heartbeatMs: 60 });
  const quiet = socket(accounts.createGuest('Quiet').token), well = socket(accounts.createGuest('Well').token);
  quiet.pong = () => {};   // (ws answers pings by itself; this one has hung)
  quiet._autoPong = false;
  quiet.on('error', () => {}); well.on('error', () => {});
  await Promise.all([once(quiet, 'open'), once(well, 'open')]);
  await until(() => lobbies.default.game.humans === 2);
  assert.ok(await until(() => lobbies.default.game.humans === 1), 'the quiet one is out of the arena');
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual([...lobbies.default.game.players.values()].map((p) => p.name), ['Well']);
});

test('a socket that never reads is dropped before what waits for it fills the memory', async (t) => {
  const { accounts, lobbies, socket } = await serve(t, { heartbeatMs: 50, maxBacklog: 256 * 1024 });
  const ws = socket(accounts.createGuest('Slow').token);
  ws.on('error', () => {});
  await once(ws, 'open');
  await until(() => lobbies.default.game.humans === 1);
  const p = [...lobbies.default.game.players.values()][0];
  // (what bufferedAmount says once the kernel takes no more, whatever size its buffers are here)
  Object.defineProperty(p.ws, 'bufferedAmount', { get: () => 1024 * 1024 });
  assert.ok(await until(() => lobbies.default.game.humans === 0), 'out of the arena');
});

test('a flood of messages ends the connection; the busiest a browser gets does not', async (t) => {
  const { accounts, lobbies, socket } = await serve(t);
  const game = lobbies.default.game;
  const ok = socket(accounts.createGuest('Fine').token);
  await once(ok, 'open');
  await until(() => game.humans === 1);
  for (let i = 0; i < 60; i++) ok.send(JSON.stringify({ t: 'ping', c: i }));   // two minutes of pings after a stall
  for (let i = 0; i < 900; i++) ok.send(new Uint8Array(13));                   // and 15 s of inputs at once
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(ok.readyState, 1);
  let handled = 0;
  const pilot = [...game.players.values()][0];
  const was = game._onMessage; game._onMessage = (p, m) => { if (p !== pilot) handled++; return was.call(game, p, m); };
  const bad = socket(accounts.createGuest('Flood').token);
  let reason = null;
  bad.on('message', (d, bin) => { const m = bin ? null : JSON.parse(d); if (m?.t === 'kicked') reason = m.reason; });
  bad.on('error', () => {});
  await once(bad, 'open');
  await until(() => game.humans === 2);
  for (let i = 0; i < 3000; i++) bad.send(JSON.stringify({ t: 'loadout', loadout: {} }));
  await once(bad, 'close');
  assert.ok(handled < 400, `${handled} of 3000 were acted on`);
  assert.match(reason, /too many messages/i);
  assert.equal(ok.readyState, 1);
  ok.close();
});

test('the performance report is refused before its body is read, unless it is from this machine', async (t) => {
  const { call } = await serve(t);
  const res = await call('POST', '/api/dev/perf', { headers: { 'x-forwarded-for': '203.0.113.9' }, body: '{ not json' });
  assert.equal(res.status, 404);
});

test('a request that cannot be read gets JSON back on every route, with nothing of the server in it', async (t) => {
  const { accounts, call } = await serve(t);
  const { token } = accounts.createGuest('Ann');
  for (const path of ['/api/chat', '/api/admin/lobbies', '/api/login']) {
    const res = await call('POST', path, { token, body: '{ not json' });
    assert.equal(res.status, 400, path);
    assert.match(res.headers.get('content-type'), /json/, path);
    assert.deepEqual(await res.json(), { error: 'That request was not valid JSON.' }, path);
  }
  const big = await call('POST', '/api/chat', { token, body: JSON.stringify({ text: 'x'.repeat(70000) }) });
  assert.deepEqual([big.status, (await big.json()).error], [413, 'That request is too large.']);
});

test('a board asked for from a place no board has is an empty page, not an error', async (t) => {
  const { call } = await serve(t);
  for (const path of ['/api/ranks?offset=1e300', '/api/runs?offset=Infinity', '/api/builds/top?offset=1e19']) assert.equal((await call('GET', path)).status, 200, path);
});

test('registrations sent all at once are held to the limit too', async (t) => {
  const { accounts, call } = await serve(t);
  const proof = await proofOf('correct horse');
  const tries = await Promise.all(Array.from({ length: 25 }, (_, i) => call('POST', '/api/register', { body: JSON.stringify({ username: `pilot_${i}`, proof }) })));
  assert.equal(tries.filter((r) => r.status === 200).length, 10);
  assert.equal(tries.filter((r) => r.status === 429).length, 15);
  assert.ok(accounts);
});

test('a password changed while a sign-in with the old one is under way: that sign-in fails', async () => {
  const db = openDb(':memory:'), accounts = createAccounts(db);
  const old = await proofOf('old password');
  await accounts.register('Remy_1', old);
  // Both calls have read the password by the time it changes, and are still working out whether it is right.
  const login = accounts.login('Remy_1', old), remove = accounts.deleteAccount(1, old);
  db.prepare("UPDATE users SET pw_hash = ?").run('00'.repeat(64));
  await assert.rejects(login, { status: 401 });
  await assert.rejects(remove, { status: 401 });
});

test('a muted account cannot talk on the Chat page either, nor a pilot muted in an arena', async (t) => {
  const { db, accounts, lobbies, call } = await serve(t);
  const { user, token } = await accounts.register('Loud_1', await proofOf('correct horse'));
  const say = () => call('POST', '/api/chat', { token, body: JSON.stringify({ text: 'hello' }) });
  db.prepare('UPDATE users SET chat_banned = 1 WHERE id = ?').run(user.id);
  let res = await say();
  assert.deepEqual([res.status, (await res.json()).error], [403, 'You are muted.']);
  db.prepare('UPDATE users SET chat_banned = 0 WHERE id = ?').run(user.id);
  const p = lobbies.join(fakeWs(), accounts.sessionFromToken(token));
  p.user.chatBanned = true;   // what /mute does
  assert.equal((await say()).status, 403);
  p.user.chatBanned = false;
  assert.equal((await say()).status, 200);
});

test('a second window opened in the middle of a run does not bring the rating back to what it was', async (t) => {
  const { accounts, lobbies } = await serve(t);
  const { user, token } = await accounts.register('Twice_1', await proofOf('correct horse'));
  accounts.recordRanked({ userId: user.id, name: 'Twice_1', score: 10, after: 1500 });
  const { user: other } = accounts.createGuest('Other');
  lobbies.join(fakeWs(), other);
  for (const lobby of ['main', 'side']) {
    const first = lobbies.join(fakeWs(), accounts.sessionFromToken(token));
    first.inRun = true;
    const before = accounts.rankOf({ userId: user.id }).rating;
    const again = lobbies.join(fakeWs(), accounts.sessionFromToken(token), { lobby });
    const kept = accounts.rankOf({ userId: user.id }).rating;
    assert.ok(kept < before, 'leaving the run cost rating');
    assert.equal(again.rating, kept, `the pilot in ${lobby} flies with what is left`);
  }
});

test('a run cut short by the server stopping, or its lobby closing, keeps its XP and costs no rating', async (t) => {
  const { accounts, lobbies } = await serve(t);
  const { user, token } = await accounts.register('Cut_1', await proofOf('correct horse'));
  accounts.recordRanked({ userId: user.id, name: 'Cut_1', score: 10, after: 1500 });
  const fly = (lobby) => Object.assign(lobbies.join(fakeWs(), accounts.sessionFromToken(token), { lobby }), { inRun: true, kills: 4, score: 5 });
  fly('side');
  lobbies.remove('side');
  const once_ = accounts.cosmeticsOf(user.id).xp;
  assert.ok(once_ > 0, 'the lobby closed: the kills and score still count');
  fly('main');
  lobbies.shutdown();
  lobbies.shutdown();   // (a second signal pays nothing twice)
  assert.equal(accounts.cosmeticsOf(user.id).xp, once_ * 2);
  assert.equal(accounts.rankOf({ userId: user.id }).rating, 1500);
});

test('a map only a prototype has is no map', () => {
  for (const map of ['constructor', 'toString', '__proto__']) assert.throws(() => normalizeEntry({ id: 'x', map }), /no map/);
});

test('the standings of a few thousand accounts do not hold the arenas up', () => {
  const db = openDb(':memory:'), asked = [], prepare = db.prepare.bind(db);
  db.prepare = (sql) => { asked.push(sql); return prepare(sql); };
  createAccounts(db);
  const board = asked.find((sql) => /FROM ranks r\b/.test(sql));
  const plan = prepare(`EXPLAIN QUERY PLAN ${board}`).all(1, 0).map((r) => r.detail);
  assert.ok(!plan.some((d) => /^SCAN u\b/.test(d)), `users are looked up by id, not read through for every row: ${plan.join(' | ')}`);
});
