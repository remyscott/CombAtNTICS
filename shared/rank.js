// Rank: one rating per player, and the ladder it is read against.
//
// The rating follows performance, it does not pile up: every finished run moves it part of the way towards that
// run's target, which is the run's score per level times the average rating of everyone else in the lobby
// (lobbyFactor: that average over RATING_PER_POINT). Score is relative: every death is someone's kill, so the
// average player of any lobby scores about the same per level however good the lobby is. Multiplying by the lobby's
// average is what makes the same score worth more in a stronger lobby: score the lobby's average and the run is
// worth the lobby's average rating, so an average player of a Turbine lobby stays Turbine; outscore it and climb.
// The player's own rating is not in it. In an unrated lobby a point a level is RATING_PER_POINT (Spring).
//
// Leaving mid-run is not a way out. Until LEAVE_FREE lives have been played (a lobby may set its own: leaveFree) it
// costs a flat LEAVE_PENALTY. After that the run is worked out there and then on the lives played, moving the rating
// by the share of a full run that was played (leaving on life 7 of 14 moves it half as far as a finished run would).
// Leaving a lobby with nobody else left in it, people or bots, costs nothing at all (the server decides: alone).

//
// Placement: a new pilot starts at PLACEMENT_SEED (an average pilot) and their first runs move them 1/2, 1/3, 1/4 of
// the way to what each was worth, then RANK_STEP. Once a pilot has CAP_AFTER ranked runs behind them, no run moves
// their rating more than MAX_MOVE either way: an established rating takes one great (or awful) game as a step.
// Run length: the step (and the limit) above are for the classic run of CLASSIC_LIVES lives (levels 2 to 15). A
// lobby whose runs are shorter says less about a pilot per run, so its runs move a rating by that share of the step
// (an 8-life run moves it 8/14 as far); longer runs move it no further than a classic one.
// Used by the server (src/game/game.js) and by the pages that draw a rank (public/js/ui/rankbadge.js).

export const RATING_PER_POINT = 1000;
// How far one settled run moves a rating towards its target.
export const RANK_STEP = 0.2;
// The lives of the classic run, which the step is sized for, and the share of it a run of `levels` lives moves.
export const CLASSIC_LIVES = 14;
export const runSize = (levels) => Math.min(1, Math.max(1, Number(levels) || 0) / CLASSIC_LIVES);
// Where an unrated pilot starts, the most one run can move a settled rating,
// and from how many ranked runs on that limit applies (the first CAP_AFTER move freely).
export const PLACEMENT_SEED = 1000, MAX_MOVE = 250, CAP_AFTER = 10;
// Lobby strength: the others' average rating over RATING_PER_POINT, and never less than FACTOR_MIN (a lobby rated
// near zero would otherwise be worth nothing, and nobody in it could ever climb out).
export const FACTOR_MIN = 0.3;
export const LEAVE_PENALTY = 50, LEAVE_FREE = 4;

// The ladder: machine parts at the bottom, power in the middle, physics turning abstract at the top. Every rank
// under Composite Mover is split into DIVISIONS divisions, I (its floor) up to IV, each an equal share of the rank's band;
// from there up a rank is one step.
// [id, name, floor, look]: id is what lobby floors name; look is the card's material class (public/css/ranks.css:
// rank-<look>), 'champion' (the crowned card) from Composite Mover up.
export const DIVISIONS = 4;
export const TIERS = [
  ['scrap', 'Scrap', 0, 'wood'], ['bolt', 'Bolt', 300, 'granite'], ['cog', 'Cog', 600, 'bronze'],
  ['spring', 'Spring', 900, 'silver'], ['servo', 'Servo', 1300, 'gold'], ['turbine', 'Turbine', 1800, 'emerald'],
  ['reactor', 'Reactor', 2400, 'ruby'], ['flux', 'Flux', 3100, 'diamond'], ['singularity', 'Singularity', 4000, 'blackopal'],
  ['quasar', 'Quasar', 5000, 'quasar'], ['primemover', 'Composite Mover', 6200, 'champion'],
  // Over the machines: gods, then the sky from a dying star to the end of it, with a joke here and there. Each rank
  // is a shorter step than the last, down to a single point.
  ['god', 'God', 6800, 'champion'], ['nonbeliever', 'Non-Believer', 7300, 'champion'], ['truegod', 'True God', 7720, 'champion'],
  ['antichrist', 'Antichrist', 8070, 'champion'], ['strawberry', 'Strawberry', 8370, 'champion'], ['redgiant', 'Red Giant', 8620, 'champion'],
  ['supernova', 'Supernova', 8830, 'champion'], ['neutronstar', 'Neutron Star', 9010, 'champion'], ['magnetar', 'Magnetar', 9160, 'champion'],
  ['finalboss', 'Final Boss', 9285, 'champion'], ['eventhorizon', 'Event Horizon', 9385, 'champion'], ['wormhole', 'Wormhole', 9470, 'champion'],
  ['darkmatter', 'Dark Matter', 9540, 'champion'], ['antimatter', 'Antimatter', 9600, 'champion'], ['goose', 'Goose', 9650, 'champion'],
  ['entropy', 'Entropy', 9690, 'champion'], ['vacuumdecay', 'Vacuum Decay', 9720, 'champion'], ['heatdeath', 'Heat Death', 9740, 'champion'],
  ['bigbang', 'Big Bang', 9750, 'champion'], ['notfound', 'Rank Not Found', 9755, 'champion'], ['grass', 'Touch Grass', 9756, 'champion'],
];
// The first rank without divisions, by its place in TIERS.
export const UNDIVIDED = TIERS.findIndex(([id]) => id === 'primemover');
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];

// The ranks, one per tier: { index, tier (id), name, min, look }. (Lobby floors and the admin's list use these.)
export const RANKS = TIERS.map(([tier, name, min, look], index) => ({ index, tier, name, min, look }));

// Every step of the ladder in order, divisions included: { index, major (its RANKS index), tier, look, base (the
// rank's name), division (1..DIVISIONS, null from Composite Mover up), name ('Cog III'), min }.
export const STEPS = RANKS.flatMap((r, major) => {
  const top = RANKS[major + 1];
  if (major >= UNDIVIDED) return [{ major, tier: r.tier, look: r.look, base: r.name, division: null, name: r.name, min: r.min }];
  return Array.from({ length: DIVISIONS }, (_, d) => ({
    major, tier: r.tier, look: r.look, base: r.name, division: d + 1, name: `${r.name} ${ROMAN[d]}`,
    min: Math.round(r.min + (top.min - r.min) * d / DIVISIONS),
  }));
}).map((s, index) => ({ index, ...s }));

// Tier ids of the ladder before this one (lobby floors kept in the database may still name them), by their old floor.
const LEGACY = { wood: 0, granite: 300, quartz: 600, bronze: 900, silver: 1200, gold: 1500, emerald: 1900, diamond: 2300,
  topaz: 2800, ruby: 3400, opal: 4100, blackopal: 5000, champion: 6200 };   // champion: the top then, Composite Mover now
// A tier id as this ladder knows it: itself, an old id read as the rank its old floor falls in, or null.
export function tierId(id) {
  if (id == null || id === '') return null;
  if (RANKS.some((r) => r.tier === id)) return id;
  if (!(id in LEGACY)) return null;
  let r = RANKS[0];
  for (const x of RANKS) if (LEGACY[id] >= x.min) r = x;
  return r.tier;
}

// The step a rating holds, with the next step's floor and name (null at the top) and how far along it is (0..1).
export function rankOf(rating) {
  const r = Math.max(0, Number(rating) || 0);
  let s = STEPS[0];
  for (const x of STEPS) if (r >= x.min) s = x;
  const up = STEPS[s.index + 1] ?? null, next = up?.min ?? null;
  return { ...s, next, nextName: up?.name ?? null, progress: next == null ? 1 : Math.min(1, (r - s.min) / (next - s.min)) };
}

// How much a run counts for, by who it was played against: the average rating of the other players over
// RATING_PER_POINT (2.2 in a lobby that averages 2200). lobby: the other players' ratings; an unrated lobby is 1.
// The player's own rating (the first argument, kept for the callers) plays no part.
export function lobbyFactor(_rating, lobby) {
  if (!lobby?.length) return 1;
  const avg = lobby.reduce((a, b) => a + b, 0) / lobby.length;
  return Math.max(FACTOR_MIN, avg / RATING_PER_POINT);
}

// The share of the way to its target a run moves a rating, by the ranked runs played before it: 1/2, 1/3, 1/4 for a
// new pilot (placed from PLACEMENT_SEED), then RANK_STEP.
export const runStep = (runs) => Math.max(RANK_STEP, 1 / (Math.max(0, runs) + 2));

// Whether a run is held to MAX_MOVE, by the ranked runs played before it.
export const isCapped = (runs) => Math.max(0, runs) >= CAP_AFTER;

// A finished run: { before (null if unrated), after, target, factor }.
// rating: before the run (null if never ranked). runs: ranked runs before this one. levels: lives in a run.
// weight: the share of the usual step to move (1 for a whole run; abandonedRun passes less).
// full: the lives of a whole run in this lobby (default levels), which sizes the step (runSize).
// par: the score per level an average run makes in this lobby (1 unless the lobby has measured its own): the
// score is read against it, so "average" means average here.
export function rankedRun({ rating = null, runs = 0, score, levels, lobby = [], weight = 1, par = 1, full = levels }) {
  const factor = lobbyFactor(rating, lobby);
  const target = Math.max(0, (Number(score) || 0) / Math.max(1, levels) / (par > 0 ? par : 1) * RATING_PER_POINT * factor);
  const from = rating == null ? PLACEMENT_SEED : rating;
  const size = runSize(full);
  const step = runStep(rating == null ? 0 : runs) * Math.min(1, Math.max(0, weight)) * size;
  const free = (target - from) * step, most = MAX_MOVE * size;
  const move = isCapped(rating == null ? 0 : runs) ? Math.max(-most, Math.min(most, free)) : free;
  const after = from + move;
  const round = (n) => Math.round(n * 10) / 10;
  return { before: rating, after: round(Math.max(0, after)), target: round(target), factor: Math.round(factor * 100) / 100 };
}

// A run left on life `life` (1 = the first) of `levels`: { kind: 'left' | 'early', before, after, target, factor },
// or null when nothing changes (an unrated player leaving before the free point has no rating to lose, and nobody
// pays anything for leaving when they were alone). free: lives to play before leaving costs no flat penalty.
export function abandonedRun({ rating = null, runs = 0, score, life, levels, lobby = [], par = 1, free = LEAVE_FREE, alone = false }) {
  if (alone) return null;
  if (life - 1 < Math.min(free, levels)) {
    if (rating == null) return null;
    return { kind: 'left', before: rating, after: Math.max(0, Math.round((rating - LEAVE_PENALTY) * 10) / 10), target: null, factor: 1 };
  }
  const lives = Math.min(levels, life);
  return { kind: 'early', ...rankedRun({ rating, runs, score, levels: lives, lobby, weight: lives / levels, par, full: levels }) };
}
