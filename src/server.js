// Entry point: HTTP for the pages and the account API, one WebSocket endpoint for the game (src/app.js), and the
// lobbies (src/game/lobbies.js: the default one, plus any events switched on in src/game/lobby-config.js).
import { openDb } from './db.js';
import { createAccounts } from './accounts.js';
import { createApp } from './app.js';
import { createChat } from './chat.js';
import { Lobbies } from './game/lobbies.js';
import { createLobbyStore } from './game/lobby-store.js';

const PORT = Number(process.env.PORT) || 3000;

const db = openDb();
const accounts = createAccounts(db);
const lobbies = new Lobbies({ accounts, store: createLobbyStore(db) });

// Which build this is: pages ask after losing the server, to tell an update (reload for the new code) from a
// dropped connection (just reconnect). Render names the commit; anywhere else, each start counts as a new build.
const BUILD = process.env.RENDER_GIT_COMMIT || String(Date.now());
const { server } = createApp({ accounts, lobbies, chat: createChat(db), build: BUILD, trustProxy: process.env.TRUST_PROXY });

server.listen(PORT, () => {
  lobbies.start();
  console.log(`Combantics running at http://localhost:${PORT} (lobbies: ${lobbies.list.map((l) => l.def.id).join(', ')})`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { lobbies.shutdown(); process.exit(0); });
}
// An error nothing caught still ends the process (the host starts a new one), but what the pilots have earned since the
// last save is kept.
process.on('uncaughtException', (err) => {
  console.error(err);
  lobbies.shutdown();
  process.exit(1);
});
