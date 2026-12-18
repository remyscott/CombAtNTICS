-- Pack tiers (shared/cosmetics.js PACKS): a claim of one draws an item at random from its pool; what it drew is kept
-- with the claim. NULL for a named reward, whose items are the catalogue's.
ALTER TABLE user_rewards ADD COLUMN item TEXT;
