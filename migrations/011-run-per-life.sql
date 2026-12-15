-- The runs board ranks runs by points per life (score over the run's lives), so a run in a long lobby and one in a
-- short lobby stand on the same footing. Only complete runs go on it (Game._recordRun): one life at every level of
-- the lobby. lives: the run's lives; per_life: score / lives, to two decimals.
-- Older runs: their lives are the levels their build was kept at (009-run-levels). Runs with no kept levels cannot be
-- scored this way: they stay in their player's history but off the board (per_life NULL), and go first when pruned.
ALTER TABLE runs ADD COLUMN lives INTEGER;
ALTER TABLE runs ADD COLUMN per_life REAL;
UPDATE runs SET lives = (SELECT COUNT(*) FROM json_each(runs.levels)) WHERE levels IS NOT NULL AND json_valid(levels);
UPDATE runs SET lives = NULL WHERE lives = 0;
UPDATE runs SET per_life = ROUND(score / lives, 2) WHERE lives > 0;
CREATE INDEX runs_per_life ON runs (per_life DESC);
CREATE INDEX runs_player_per_life ON runs (player_key, per_life DESC);
