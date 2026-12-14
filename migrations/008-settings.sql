-- Server-wide settings the admin changes from the lobby page (src/game/lobby-store.js setting/saveSetting), kept as
-- JSON by key. botRoster: how many bot accounts there are (src/game/botpool.js), over BOT_ROSTER.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
