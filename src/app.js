// The HTTP app and the WebSocket endpoint, put together for server.js (and for the tests, which run it on a spare
// port). createApp({ accounts, lobbies, build }) -> { app, server }; nothing listens until server.listen().
//
//   GET /api/build     { build, map }: which build this is (pages tell an update from a dropped connection by it),
//                      and the default lobby's map (warm-up's fallback until a lobby is picked)
//   GET /api/lobbies   the lobby page's list: src/game/lobbies.js summary()
//   /api/admin/lobbies the owner's lobby controls (accounts.js isOwnerName): GET the list, maps and ranks; POST
//                      { entry } a new lobby; PATCH /:id { changes }; DELETE /:id. Lobbies.create/configure/remove.
//                      PUT /roster { roster }: how many bot accounts there are, server-wide (Lobbies.setBotRoster).
//   /api/chat          the global chat: src/chat.js
//   /api/...           accounts, boards, profiles: src/http.js
//   POST /api/dev/perf { name, report }: the performance recorder's report (public/js/perfrec.js), written to
//                      perf-reports/<name>. Only from this machine (a local dev server), never through a proxy.
//   /ws?lobby=<id>     the game socket for a lobby; no lobby: the default one (shared/protocol.js)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createApiRouter, apiErrors } from './http.js';
import { createChat, chatRouter } from './chat.js';
import { MAPS } from '../shared/maps.js';
import { RANKS } from '../shared/rank.js';
import { START_POINTS, MAX_POINTS } from '../shared/parts/index.js';
import { MAX_BOT_ROSTER } from './game/lobbies.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// The game sockets are looked over every HEARTBEAT_MS: one that has answered none of the last two pings is gone
// without saying so (a phone out of range, a laptop shut), and one with MAX_BACKLOG bytes waiting is not reading.
const HEARTBEAT_MS = 15000, MAX_BACKLOG = 4 * 1024 * 1024;
// What a socket may send: a burst, and then so many a second. A browser sends 60 inputs a second and a few messages;
// the bursts leave room for all it saved up while the network stalled.
const INPUT_RATE = { burst: 1800, perSecond: 120 }, MESSAGE_RATE = { burst: 120, perSecond: 20 };

// -> take(): false once more than the rate allows has been taken.
function allowance({ burst, perSecond }) {
  let left = burst, at = performance.now();
  return () => {
    const now = performance.now();
    left = Math.min(burst, left + (now - at) / 1000 * perSecond);
    at = now;
    return --left >= 0;
  };
}

export function createApp({ accounts, lobbies, chat = createChat(), build = String(Date.now()), trustProxy = null, heartbeatMs = HEARTBEAT_MS, maxBacklog = MAX_BACKLOG }) {
  const app = express();
  if (trustProxy) app.set('trust proxy', Number(trustProxy) || 1);
  app.get('/api/build', (_req, res) => res.set('Cache-Control', 'no-store').json({ build, map: lobbies.default.def.map }));
  app.get('/api/lobbies', (_req, res) => res.set('Cache-Control', 'no-store').json(lobbies.summary()));
  // (who is asking is settled before the body is read: parsing 32 MB would hold every arena up)
  const localOnly = (req, res, next) => (!LOCAL.has(req.socket.remoteAddress) || req.headers['x-forwarded-for'] ? res.status(404).end() : next());
  app.post('/api/dev/perf', localOnly, express.json({ limit: '32mb' }), (req, res) => {
    const name = String(req.body?.name || '').replace(/[^\w.-]+/g, '-').replace(/^\.+/, '').slice(0, 96);
    if (!/\.json$/.test(name) || !req.body?.report) return res.status(400).json({ error: 'bad report' });
    const dir = path.join(root, 'perf-reports');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(req.body.report, null, 1));
    res.json({ path: `perf-reports/${name}` });
  });
  app.use('/api/admin/lobbies', adminLobbies(accounts, lobbies));
  // The global chat is heard in the arenas, and '/all' in an arena posts to it; its presence knows who is where.
  lobbies.chat = chat;
  chat.onPost?.((m) => lobbies.sayGlobal?.(m));
  app.use('/api/chat', chatRouter(accounts, chat, { where: () => lobbies.whereabouts?.() ?? new Map() }));
  app.use('/api', createApiRouter(accounts, { onAccountGone: (sid) => lobbies.dropUser(sid) }));
  app.use('/api', apiErrors);   // (the chat's and the admin's requests that could not be read)
  // The browser runs the same simulation code as the server, straight from shared/.
  app.use('/shared', express.static(path.join(root, 'shared')));
  app.get('/vendor/phaser.esm.js', (_req, res) => res.sendFile(path.join(root, 'node_modules/phaser/dist/phaser.esm.min.js')));
  app.get('/vendor/planck.mjs', (_req, res) => res.sendFile(path.join(root, 'node_modules/planck/dist/planck.mjs')));
  app.use(express.static(path.join(root, 'public'), { extensions: ['html'] }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  server.on('upgrade', (req, socket, head) => {
    const refuse = (status) => { socket.write(`HTTP/1.1 ${status}\r\n\r\n`); socket.destroy(); };
    socket.on('error', () => {});   // (gone before it was answered)
    let url = null;
    try { url = new URL(req.url, 'http://x'); } catch { /* a path like '//' is no URL */ }
    if (!url) return refuse('400 Bad Request');
    const user = url.pathname === '/ws' ? accounts.sessionFromRequest(req) : null;
    if (!user) return refuse('401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('error', () => {});   // (a broken frame: ws closes it. A socket refused a lobby has nobody else listening)
      ws.unanswered = 0;
      ws.on('pong', () => { ws.unanswered = 0; });
      limitMessages(ws);
      const local = LOCAL.has(req.socket.remoteAddress) && !req.headers['x-forwarded-for'];
      // A lobby that cannot be joined (closed, not open yet, full) says why over the socket and closes it.
      lobbies.join(ws, user, { lobby: url.searchParams.get('lobby'), local });
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.unanswered >= 2 || ws.bufferedAmount > maxBacklog) { ws.terminate(); continue; }
      ws.unanswered++;
      if (ws.readyState === 1) ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref();
  server.on('close', () => clearInterval(heartbeat));

  return { app, server };
}

// A socket sending far more than a browser does is closed. (Listening before the game does, it counts each message
// first; past the limit nothing more reaches the game.)
function limitMessages(ws) {
  const input = allowance(INPUT_RATE), message = allowance(MESSAGE_RATE);
  ws.on('message', (_data, isBinary) => {
    if ((isBinary ? input : message)()) return;
    ws.removeAllListeners('message');
    ws.send(JSON.stringify({ t: 'kicked', reason: 'Your browser sent too many messages. Join again.' }));
    ws.close(1008);
    setTimeout(() => ws.terminate(), 1000).unref();
  });
}

// The owner's lobby controls. Anyone else gets a 403 (a 401 when not signed in).
function adminLobbies(accounts, lobbies) {
  const router = express.Router();
  router.use(express.json({ limit: '16kb' }));
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const user = accounts.sessionFromRequest(req);
    if (!user) return res.status(401).json({ error: 'Sign in first.' });
    if (!user.owner) return res.status(403).json({ error: 'Only the admin can set up lobbies.' });
    next();
  });
  const list = () => ({
    lobbies: lobbies.adminList(),
    maps: Object.values(MAPS).map((m) => ({ id: m.id, name: m.name, ...(m.drift && { drift: { height: m.drift.height, seed: m.drift.seed } }) })),
    ranks: RANKS.map((r) => ({ tier: r.tier, name: r.name, min: r.min })),
    defaults: { startPoints: START_POINTS, maxPoints: MAX_POINTS },
    bots: { roster: lobbies.botRoster, max: MAX_BOT_ROSTER },
  });
  // A mistake in what the admin sent is a 400 with the reason.
  const act = (fn) => (req, res) => {
    try { fn(req); res.json(list()); } catch (err) { res.status(400).json({ error: err.message }); }
  };
  router.get('/', (_req, res) => res.json(list()));
  router.post('/', act((req) => lobbies.create(req.body?.entry)));
  router.put('/roster', act((req) => lobbies.setBotRoster(req.body?.roster)));
  router.patch('/:id', act((req) => lobbies.configure(req.params.id, req.body?.changes)));
  router.delete('/:id', act((req) => lobbies.remove(req.params.id)));
  return router;
}
