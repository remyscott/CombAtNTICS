-- Finished runs, for the best-runs board on the menu. Only each player's top two are kept (accounts.recordRun).
-- player_key: 'u:<user id>' for accounts; guests and bots have no account and are keyed by name ('n:<name>').
CREATE TABLE runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_key TEXT NOT NULL,
  name TEXT NOT NULL,
  score REAL NOT NULL,
  kills INTEGER NOT NULL DEFAULT 0,
  bot INTEGER NOT NULL DEFAULT 0,
  ended_at INTEGER NOT NULL
);

CREATE INDEX runs_score ON runs (score DESC);
CREATE INDEX runs_player ON runs (player_key, score DESC);
