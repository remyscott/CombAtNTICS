-- The whole build a run was flown with: { level: loadout } for every level of the run, as JSON (accounts.recordRun caps
-- it at 24 KB). The Builds page and the leaderboard copy it into a pilot's own builds. Runs recorded before this column
-- existed have none: their final loadout stands in for it.
ALTER TABLE runs ADD COLUMN levels TEXT;
