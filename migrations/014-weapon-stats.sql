-- Per-weapon telemetry (src/weapon-stats.js): running totals per weapon id, level band and bots-or-people, added to
-- by each arena every minute and when it shuts. Nothing about who: no names, accounts or addresses.
CREATE TABLE weapon_stats (
  weapon TEXT NOT NULL,
  band TEXT NOT NULL,
  bot INTEGER NOT NULL,
  damage REAL NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  deaths INTEGER NOT NULL DEFAULT 0,
  alive_secs INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (weapon, band, bot)
);
