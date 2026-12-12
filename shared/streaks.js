// Kill-streak calls: the kills a mech has made in one life, named. Shared by the server (chat) and the browser
// (announcer voice and banner). A streak past the last level keeps calling the last one.
//   streakCall(n)            -> { level, id, word, tier, phrase } or null (n < 1)
//   streakLine(call, name)   -> 'Rex is on a M-M-Mega Kill!'; name null means you ('You are on a ...')
// Everyone hears a call from GLOBAL_STREAK kills up; below that only the killer does.
export const GLOBAL_STREAK = 4;

// [id, word, phrase]: in the phrase, {n} is the name, {is} its verb, {w} the (stuttered) word.
const LEVELS = [
  ['firstBlood', 'First Blood', '{n} drew {w}!'],
  ['doubleKill', 'Double Kill', '{n} {is} on a {w}!'],
  ['tripleKill', 'Triple Kill', '{n} {is} on a {w}!'],
  ['megaKill', 'Mega Kill', '{n} {is} on a {w}!'],
  ['killingSpree', 'Killing Spree', '{n} {is} on a {w}!'],
  ['rampage', 'Rampage', '{n} {is} on a {w}!'],
  ['mayhem', 'Mayhem', '{n} {is} causing {w}!'],
  ['dominating', 'Dominating', '{n} {is} {w}!'],
  ['carnage', 'Carnage', '{n} {is} causing {w}!'],
  ['massacre', 'Massacre', '{n} {is} on a {w}!'],
  ['ownage', 'Ownage', '{n} {is} pure {w}!'],
  ['godlike', 'Godlike', '{n} {is} {w}!'],
];
export const STREAK_IDS = LEVELS.map((l) => l[0]);

// How loud the banner is: 1 (your first few) .. 5 (the top).
function tierOf(level) {
  return level <= 3 ? 1 : level <= 5 ? 2 : level <= 8 ? 3 : level <= 11 ? 4 : 5;
}

// The top tiers stammer: 'C-C-Carnage', 'G-G-G-Godlike'. A word joiner after each hyphen keeps a narrow banner
// from breaking the line inside the stammer.
function stutter(word, tier) {
  const reps = tier >= 5 ? 3 : tier >= 4 ? 2 : tier >= 3 ? 1 : 0;
  return (word[0] + '-\u2060').repeat(reps) + word;
}

export function streakCall(n) {
  if (!(n >= 1)) return null;
  const level = Math.min(Math.floor(n), LEVELS.length);
  const [id, word, phrase] = LEVELS[level - 1];
  return { level, id, word, tier: tierOf(level), phrase };
}

export function streakLine(call, name) {
  const you = name == null;
  return call.phrase
    .replace('{n}', you ? 'You' : name)
    .replace('{is}', you ? 'are' : 'is')
    .replace('{w}', stutter(call.word, call.tier));
}
