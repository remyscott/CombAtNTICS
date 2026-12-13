-- Rank: one rating per player, moved at the end of every run (shared/rank.js, Game._endRun).
-- player_key as in runs: 'u:<user id>' for accounts, 'n:<name>' for bots. Guests are not kept.
CREATE TABLE ranks (
  player_key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  bot INTEGER NOT NULL DEFAULT 0,
  rating REAL NOT NULL,
  peak REAL NOT NULL,
  runs INTEGER NOT NULL DEFAULT 0,
  best_score REAL NOT NULL DEFAULT 0,
  total_score REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE INDEX ranks_rating ON ranks (rating DESC);

-- The last few ranked runs of each player, for their profile (accounts.recordRanked keeps HISTORY_PER_PLAYER).
CREATE TABLE rank_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_key TEXT NOT NULL,
  score REAL NOT NULL,
  kills INTEGER NOT NULL DEFAULT 0,
  rating_before REAL,
  rating_after REAL NOT NULL,
  -- 'run': played to the end. 'early': left from life 5 on, worked out early. 'left': left before that, flat penalty.
  kind TEXT NOT NULL DEFAULT 'run',
  ended_at INTEGER NOT NULL
);

CREATE INDEX rank_history_player ON rank_history (player_key, id DESC);
