-- Account cosmetics (shared/cosmetics.js): XP earned by playing, runs played to the end, the rewards claimed from the
-- track and the service record, and what is worn in each slot (JSON { slot: item id }).
ALTER TABLE users ADD COLUMN xp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN runs_done INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN equipped TEXT;

CREATE TABLE user_rewards (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reward TEXT NOT NULL,
  claimed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, reward)
);
