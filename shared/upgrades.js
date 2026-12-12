// Upgrade trees and the build budget.
//
// Every choice in a build is a node in a small tree. Owning a node means paying its cost and the cost of every
// node above it, e.g. Sword (1) -> Big Sword (+2) costs 3. Parts (bodies, modules, weapons) are tree nodes through
// `meta.parent` and `meta.cost` in their own files; the systems that have no body of their own (reactor,
// battery) are defined here. A build may spend at most BUDGET points.
//
// Powered parts (Part.meta.power) turn energy into output, each at a throttle: a percentage of the part's rated
// draw. 100% is the rating. Below it, output and cost fall together. Above it is overclocking: output keeps
// rising in a straight line, the cost rises OVER_COST times as fast, and past THROTTLE_HOLD the part builds heat
// until it vents and goes dead for VENT_SECONDS. A build sets two throttles a part: the one it runs at (cruise)
// and the one the overclock key pushes it to (over).
//
// The reactor is the sustained supply and the battery the burst: every part draws on the one pool, the reactor
// refills it, and with the pool empty the parts share what the reactor makes and no more.

export const BUDGET = 12;

export const SYSTEMS = {
  reactor: [
    { id: 'thorium', name: 'Thorium Breeder', cost: 0, desc: 'Steady and dependable.',
      regen: 12 },
    { id: 'plutonium', parent: 'thorium', name: 'Plutonium-239 Pile', cost: 3, desc: 'Twice the output of thorium.',
      regen: 24 },
    { id: 'cesium', parent: 'plutonium', name: 'Cesium-137 Overdrive', cost: 3,
      desc: 'Twice plutonium again, but the radiation eats your hull, faster the longer you stay alive.',
      regen: 48, rads: 0.025 },   // hull lost after t seconds alive: 0.0125 t^2 (100 at ~90 s)
    { id: 'dynamo', parent: 'thorium', name: 'Dynamo', cost: 2,
      desc: 'Nothing while standing still; makes energy from how fast you move.',
      regen: 0, dynamo: 1 },
  ],
  battery: [
    { id: 'cell', name: 'Standard Cell', cost: 0, desc: 'Plain storage.', capacity: 100 },
    { id: 'capacitor', parent: 'cell', name: 'Capacitor Bank', cost: 2, desc: 'More storage.', capacity: 170 },
    { id: 'supercap', parent: 'capacitor', name: 'Supercapacitor Stack', cost: 3, desc: 'A deep reserve.', capacity: 260 },
    { id: 'leaky', parent: 'cell', name: 'Leaky Battery', cost: 1,
      desc: 'Weapons cost half the energy, but about once every ten seconds it dumps a fifth of its charge.',
      capacity: 100, weaponCost: 0.5, leak: 0.2 },
  ],
};

// Size: every step makes the whole mech (hull, weapons, wheels, shots) 1.25 times bigger along each axis. Hull
// points go with the area, so 1.25² = 1.56 times per step; shots hit 1.25 times as hard. It weighs the same
// (so it moves the same) and is a bigger thing to hit.
export const SIZE = { step: 1.25, cost: 2, max: 10 };   // the budget is what stops you first (six steps is all of it)
export const sizeScale = (level) => Math.pow(SIZE.step, Math.max(0, Math.min(SIZE.max, level | 0)));

export const SYSTEM_DEFAULTS = { reactor: 'thorium', battery: 'cell' };

// Throttle, in percent of a part's rated draw.
export const THROTTLE_MIN = 25, THROTTLE_RATED = 100, THROTTLE_MAX = 150;
export const THROTTLE_HOLD = 125;     // the highest throttle a part holds forever: its cooling keeps up to here
export const THROTTLE_STEP = 5;       // the hangar sliders move in these
export const OVER_COST = 2.5;         // each percent above the rating costs this many percent of the rated draw
// Heat runs 0..1. A part gains HEAT_GAIN a second for every 100% it runs above its rating and always sheds
// HEAT_COOL a second, so 125% holds and 150% fills in four seconds. Full, it vents: dead for VENT_SECONDS.
export const HEAT_GAIN = 1, HEAT_COOL = 0.25, VENT_SECONDS = 2;
// The power-shift keys favour movement or weapons: the favoured side runs this much above its setting and the
// other side as much below. Mech.bias is -1 (weapons), 0 or 1 (movement).
export const BIAS_STEP = 0.25;

// Energy a second a part draws at throttle t (1 = rated), as a multiple of its rated draw.
export const drawFactor = (t) => (t <= 1 ? t : 1 + (t - 1) * OVER_COST);
// Seconds a part lasts at throttle t before it vents, from cold; Infinity when its cooling keeps up.
export const ventTime = (t) => { const net = (t - 1) * HEAT_GAIN - HEAT_COOL; return net > 1e-9 ? 1 / net : Infinity; };

export const system = (slot, id) => SYSTEMS[slot].find((n) => n.id === id) || SYSTEMS[slot][0];

// Total cost of a node: its own plus every ancestor's. `lookup(id)` returns { cost, parent } for an id.
export function treeCost(id, lookup) {
  let total = 0;
  for (let node = lookup(id), guard = 0; node && guard < 16; node = node.parent ? lookup(node.parent) : null, guard++) total += node.cost || 0;
  return total;
}

const clampInt = (v, lo, hi, fallback) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : fallback);

// A legal setting { cruise, over } for a powered part, both in percent of its rated draw. A build saved under the
// old settings ({ mode, value }, energy a second) keeps its flat rate as the nearest throttle.
export function normalizePower(raw, power) {
  let cruise = raw?.cruise;
  if (cruise === undefined && raw?.mode === 'flat' && Number.isFinite(+raw.value)) cruise = (+raw.value / power.rated) * 100;
  cruise = clampInt(cruise, THROTTLE_MIN, THROTTLE_MAX, THROTTLE_RATED);
  return { cruise, over: Math.max(cruise, clampInt(raw?.over, THROTTLE_RATED, THROTTLE_MAX, THROTTLE_MAX)) };
}
