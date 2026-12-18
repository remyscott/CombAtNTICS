-- Kill-streak mastery (shared/cosmetics.js MASTERY): the best tier an account has earned with each weapon (kills in
-- one life, in a ranked lobby), and the tier of it they wear (0: none; earning a tier puts it on).
CREATE TABLE user_mastery (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  weapon TEXT NOT NULL,
  tier INTEGER NOT NULL,
  worn INTEGER NOT NULL,
  earned_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, weapon)
);
