// Levels, the build budget, the reactor, and power settings.
//
// Every fitted part (body, module, each weapon) and the reactor has a level from 1 to MAX_LEVEL. Levels cost
// points from a fixed budget (cumulative cost 1 / 3 / 7, so depth is dear and breadth is cheap), and a level
// widens what the part can do: for powered parts, the range of energy it may draw per second.
//
// Powered parts (Part.meta.power) turn energy into output: force for the hover sphere, torque for the sword,
// thrust for the thruster. The player picks how hard: a flat rate ('flat', energy per second) or a share of the
// current reserve ('pct', percent of current energy per second, so it eases off as the tank empties). Whatever
// is asked, the actual rate is clamped to the part's range at its level, and the top of that range can never
// exceed what the reactor can deliver.

export const MAX_LEVEL = 3;
export const LEVEL_COST = [0, 1, 3, 7];
export const BUDGET = 12;   // enough for one level-3 part beside a level-2 reactor

// capacity: energy pool; regen: per second; maxDraw: the most any one part may pull per second.
export const REACTOR = [null,
  { capacity: 100, regen: 12, maxDraw: 30 },
  { capacity: 140, regen: 18, maxDraw: 45 },
  { capacity: 200, regen: 26, maxDraw: 65 },
];

// Parts without a power setting get a little better per level instead (speed, jump, cooldown).
export const LEVEL_SCALE = [1, 1, 1.1, 1.2];

export const PCT_MIN = 1, PCT_MAX = 40;       // percent of current energy per second
export const FLAT_STEP = 2, PCT_STEP = 1;     // how far one press of a power key moves the setting

const clampInt = (v, lo, hi, fallback) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : fallback);

// The level slots a loadout has, in the order the hangar lists them.
export function levelSlots(loadout) {
  const slots = ['reactor', 'body'];
  if (loadout.module && loadout.module !== 'none') slots.push('module');
  (loadout.weapons || []).forEach((w, i) => { if (w && w !== 'none') slots.push(`weapon${i}`); });
  return slots;
}

export function pointsUsed(levels, slots) {
  return slots.reduce((sum, s) => sum + LEVEL_COST[levels[s] || 1], 0);
}

// Legal levels for this loadout: missing slots at 1, anything over budget lowered from the most expensive down.
export function normalizeLevels(raw, loadout) {
  const slots = levelSlots(loadout);
  const levels = {};
  for (const s of slots) levels[s] = clampInt(raw?.[s], 1, MAX_LEVEL, 1);
  while (pointsUsed(levels, slots) > BUDGET) {
    const top = slots.reduce((a, b) => (levels[b] > levels[a] ? b : a));
    levels[top]--;
  }
  return levels;
}

// The rate range (energy per second) a powered part has at a level, under a reactor level.
export function powerRange(power, level, reactorLevel) {
  const r = REACTOR[reactorLevel] || REACTOR[1];
  const min = power.min[level - 1], max = Math.min(power.max[level - 1], r.maxDraw);
  return { min, max: Math.max(min, max) };
}

// A legal setting { mode, value } for a powered part.
export function normalizePower(raw, power, level, reactorLevel) {
  const mode = raw?.mode === 'pct' ? 'pct' : 'flat';
  const { min, max } = powerRange(power, level, reactorLevel);
  if (mode === 'pct') return { mode, value: clampInt(raw?.value, PCT_MIN, PCT_MAX, power.pct) };
  return { mode, value: clampInt(raw?.value, min, max, Math.max(min, Math.min(max, power.flat))) };
}
