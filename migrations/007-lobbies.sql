-- Lobbies the admin made or changed from the lobby page (src/game/lobby-store.js). Each row is a whole lobby entry
-- as src/game/lobby-config.js describes them (JSON), and replaces the configured lobby of the same id, or adds one.
-- { "id": ..., "removed": true } takes a configured lobby away. The default lobby can be changed, never removed.
CREATE TABLE lobby_config (
  id TEXT PRIMARY KEY,
  entry TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
