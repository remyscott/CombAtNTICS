// Entry point: HTTP for the pages and the account API, one WebSocket endpoint for the game.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { openDb } from './db.js';
import { createAccounts } from './accounts.js';
import { createApiRouter } from './http.js';
import { Game } from './game/game.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;

const accounts = createAccounts(openDb());
const game = new Game({ accounts, bots: process.env.BOTS != null ? Number(process.env.BOTS) : 7 });

const app = express();
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
// Which build this is: pages ask after losing the server, to tell an update (reload for the new code) from a
// dropped connection (just reconnect). Render names the commit; anywhere else, each start counts as a new build.
const BUILD = process.env.RENDER_GIT_COMMIT || String(Date.now());
app.get('/api/build', (_req, res) => res.set('Cache-Control', 'no-store').json({ build: BUILD }));
app.use('/api', createApiRouter(accounts, { onAccountGone: (sid) => game.dropUser(sid) }));
// The browser runs the same simulation code as the server, straight from shared/.
app.use('/shared', express.static(path.join(root, 'shared')));
app.get('/vendor/phaser.esm.js', (_req, res) => res.sendFile(path.join(root, 'node_modules/phaser/dist/phaser.esm.min.js')));
app.get('/vendor/planck.mjs', (_req, res) => res.sendFile(path.join(root, 'node_modules/planck/dist/planck.mjs')));
app.use(express.static(path.join(root, 'public'), { extensions: ['html'] }));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

server.on('upgrade', (req, socket, head) => {
  const user = new URL(req.url, 'http://x').pathname === '/ws' ? accounts.sessionFromRequest(req) : null;
  if (!user) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const local = LOCAL.has(req.socket.remoteAddress) && !req.headers['x-forwarded-for'];
    game.addClient(ws, user, { local });
  });
});

server.listen(PORT, () => {
  game.start();
  console.log(`Combantics running at http://localhost:${PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { game.shutdown(); process.exit(0); });
}
