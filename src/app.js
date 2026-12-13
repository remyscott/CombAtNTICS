// The HTTP app and the WebSocket endpoint, put together for server.js (and for the tests, which run it on a spare
// port). createApp({ accounts, lobbies, build }) -> { app, server }; nothing listens until server.listen().
//
//   GET /api/build     { build, map }: which build this is (pages tell an update from a dropped connection by it),
//                      and the default lobby's map (warm-up's fallback until a lobby is picked)
//   GET /api/lobbies   the lobby page's list: src/game/lobbies.js summary()
//   /api/...           accounts, boards, profiles: src/http.js
//   /ws?lobby=<id>     the game socket for a lobby; no lobby: the default one (shared/protocol.js)
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createApiRouter } from './http.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function createApp({ accounts, lobbies, build = String(Date.now()), trustProxy = null }) {
  const app = express();
  if (trustProxy) app.set('trust proxy', Number(trustProxy) || 1);
  app.get('/api/build', (_req, res) => res.set('Cache-Control', 'no-store').json({ build, map: lobbies.default.def.map }));
  app.get('/api/lobbies', (_req, res) => res.set('Cache-Control', 'no-store').json(lobbies.summary()));
  app.use('/api', createApiRouter(accounts, { onAccountGone: (sid) => lobbies.dropUser(sid) }));
  // The browser runs the same simulation code as the server, straight from shared/.
  app.use('/shared', express.static(path.join(root, 'shared')));
  app.get('/vendor/phaser.esm.js', (_req, res) => res.sendFile(path.join(root, 'node_modules/phaser/dist/phaser.esm.min.js')));
  app.get('/vendor/planck.mjs', (_req, res) => res.sendFile(path.join(root, 'node_modules/planck/dist/planck.mjs')));
  app.use(express.static(path.join(root, 'public'), { extensions: ['html'] }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    const user = url.pathname === '/ws' ? accounts.sessionFromRequest(req) : null;
    if (!user) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const local = LOCAL.has(req.socket.remoteAddress) && !req.headers['x-forwarded-for'];
      // A lobby that cannot be joined (closed, not open yet, full) says why over the socket and closes it.
      lobbies.join(ws, user, { lobby: url.searchParams.get('lobby'), local });
    });
  });

  return { app, server };
}
