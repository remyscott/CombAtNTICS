// Rank: one rating per player, and the ladder it is read against.
//
// The rating follows performance, it does not pile up: every finished run moves it part of the way towards that
// run's target, which is the run's score per level times RATING_PER_POINT, scaled by how the rest of the lobby is
// rated next to the player (lobbyFactor). So a rating settles on 1000 x the score per level a player usually makes,
// however many runs they play, and each rank is a fixed rating anyone can aim at: Gold is 1.5 a level, always.
//
// Leaving mid-run is not a way out. Before life LEAVE_EARLY_LIFE it costs a flat LEAVE_PENALTY. From that life on the
// run is worked out there and then on the lives played, moving the rating by the share of a full run that was
// played (leaving on life 7 of 14 moves it half as far as a finished run would).
// Used by the server (src/game/game.js) and by the pages that draw a rank (public/js/ui/rankbadge.js).

export const RATING_PER_POINT = 1000;
// How far one run moves a settled rating towards its target. The first runs move it further (1, 1/2, 1/3, ...), so
// a new player is placed in a handful of runs.
export const RANK_STEP = 0.2;
// Lobby strength: the factor runs from FACTOR_MIN (everyone else rated far below you) to FACTOR_MAX (far above).
export const FACTOR_MIN = 0.7, FACTOR_MAX = 1.4;
export const LEAVE_PENALTY = 50, LEAVE_EARLY_LIFE = 5;
const FACTOR_SOFT = 500;   // keeps the ratio sane near zero: 0 against 200 is not "infinitely stronger"

// The ladder of Empires, by material, each with its fixed rating floor. No divisions: the card says the tier.
// id is the class the rank card wears (public/css/ranks.css: rank-<id>); the top tier's id is 'champion'.
export const TIERS = [
  ['wood', 'Wood', 0], ['granite', 'Granite', 300], ['quartz', 'Quartz', 600], ['bronze', 'Bronze', 900],
  ['silver', 'Silver', 1200], ['gold', 'Gold', 1500], ['emerald', 'Emerald', 1900], ['diamond', 'Diamond', 2300],
  ['topaz', 'Topaz', 2800], ['ruby', 'Ruby', 3400], ['opal', 'Opal', 4100], ['blackopal', 'Black opal', 5000],
  ['champion', 'Emperor', 6000],
];

// Every rank in order: { index, tier (id), name, min }.
export const RANKS = TIERS.map(([tier, name, min], index) => ({ index, tier, name, min }));

// The rank a rating holds, with the next rank's floor (null at the top) and how far along it is (0..1).
export function rankOf(rating) {
  const r = Math.max(0, Number(rating) || 0);
  let rank = RANKS[0];
  for (const x of RANKS) if (r >= x.min) rank = x;
  const next = RANKS[rank.index + 1]?.min ?? null;
  return { ...rank, next, progress: next == null ? 1 : Math.min(1, (r - rank.min) / (next - rank.min)) };
}

// How much a run counts for, by who it was played against: above 1 when the lobby is rated above the player,
// below 1 when it is rated below. lobby: the other players' ratings. An unrated player, or an unrated lobby, is 1.
export function lobbyFactor(rating, lobby) {
  if (rating == null || !lobby?.length) return 1;
  const avg = lobby.reduce((a, b) => a + b, 0) / lobby.length;
  return Math.min(FACTOR_MAX, Math.max(FACTOR_MIN, Math.sqrt((avg + FACTOR_SOFT) / (Math.max(0, rating) + FACTOR_SOFT))));
}

// A finished run: { before (null if unrated), after, target, factor }.
// rating: before the run (null if never ranked). runs: ranked runs before this one. levels: lives in a run.
// weight: the share of the usual step to move (1 for a whole run; abandonedRun passes less).
export function rankedRun({ rating = null, runs = 0, score, levels, lobby = [], weight = 1 }) {
  const factor = lobbyFactor(rating, lobby);
  const target = Math.max(0, (Number(score) || 0) / Math.max(1, levels) * RATING_PER_POINT * factor);
  const step = rating == null ? 1 : Math.max(RANK_STEP, 1 / (Math.max(0, runs) + 1)) * Math.min(1, Math.max(0, weight));
  const after = rating == null ? target : rating + (target - rating) * step;
  const round = (n) => Math.round(n * 10) / 10;
  return { before: rating, after: round(Math.max(0, after)), target: round(target), factor: Math.round(factor * 100) / 100 };
}

// A run left on life `life` (1 = the first) of `levels`: { kind: 'left' | 'early', before, after, target, factor },
// or null when nothing changes (an unrated player leaving before LEAVE_EARLY_LIFE has no rating to lose).
export function abandonedRun({ rating = null, runs = 0, score, life, levels, lobby = [] }) {
  if (life < LEAVE_EARLY_LIFE) {
    if (rating == null) return null;
    return { kind: 'left', before: rating, after: Math.max(0, Math.round((rating - LEAVE_PENALTY) * 10) / 10), target: null, factor: 1 };
  }
  const lives = Math.min(levels, life);
  return { kind: 'early', ...rankedRun({ rating, runs, score, levels: lives, lobby, weight: lives / levels }) };
}
