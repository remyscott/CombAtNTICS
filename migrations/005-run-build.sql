-- The build a run ended with: the normalized loadout as JSON (accounts.recordRun caps it at 2 KB), shown with the run
-- on the leaderboard and in profiles. Runs recorded before this column existed have none.
ALTER TABLE runs ADD COLUMN loadout TEXT;
