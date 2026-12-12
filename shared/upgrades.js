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

// The lobby's progression (src/game/game.js): everyone starts with START_POINTS to build with. Every death is
// one more point and a trip back to the hangar. A kill adds the level of the mech it destroyed (its pilot's
// points) to the killer's score, which buys nothing. Dying in a mech of level MAX_POINTS ends the run, and the
// next starts over.
export const START_POINTS = 2, MAX_POINTS = 15;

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
    { id: 'astrophage', parent: 'thorium', name: 'Astrophage Tank', cost: 2,
      desc: 'A slow trickle, half of thorium, but every hit you take feeds it: energy from each point of hull lost, three times as much from energy weapons.',
      regen: 6, hurt: { kinetic: 1.5, blast: 1.5, energy: 3 } },   // energy per point of hull lost, by damage type
    { id: 'fusion', parent: 'plutonium', name: 'Fusion Torus', cost: 3,
      desc: 'Starts at thorium\'s output and climbs to cesium\'s over 20 s of running, as long as no part vents; any vent drops it back to the bottom. No radiation.',
      regen: 12, peak: 48, ramp: 20 },   // regen climbs from regen to peak in `ramp` seconds without a vent
  ],
  battery: [
    { id: 'cell', name: 'Standard Cell', cost: 0, desc: 'Plain storage.', capacity: 100 },
    { id: 'capacitor', parent: 'cell', name: 'Capacitor Bank', cost: 2, desc: 'More storage.', capacity: 170 },
    { id: 'supercap', parent: 'capacitor', name: 'Supercapacitor Stack', cost: 3, desc: 'A deep reserve.', capacity: 260 },
    { id: 'leaky', parent: 'cell', name: 'Leaky Battery', cost: 1,
      desc: 'Weapons cost half the energy, but about once every ten seconds it dumps a fifth of its charge.',
      capacity: 100, weaponCost: 0.5, leak: 0.2 },
    { id: 'unstable', parent: 'cell', name: 'Unstable Battery', cost: 1,
      desc: 'No limit on its charge: the reactor keeps filling it past 100%. Past 150% it explodes and takes the mech with it.',
      capacity: 100, blowAt: 1.5 },   // no cap on the charge; at blowAt times capacity it explodes (server)
    { id: 'unstableX', parent: 'unstable', name: 'Extremely Unstable Battery', cost: 2,
      desc: 'Half as much again from the reactor, but it starts every life empty and explodes when it is full. Keep spending.',
      capacity: 100, blowAt: 1, regenK: 1.5, startEmpty: true },
    { id: 'flywheel', parent: 'cell', name: 'Flywheel', cost: 2,
      desc: 'Charges from braking and falling: a share of the speed you lose spins it up, and it feeds that into the battery.',
      capacity: 100, flywheel: { k: 0.05, store: 30, rate: 30 } },   // energy per joule of kinetic energy lost; most it holds; energy/s it passes on
  ],
};

// Size: every step makes the whole mech (hull, weapons, wheels, shots) 1.25 times bigger along each axis. Hull
// points go with the area, so 1.25² = 1.56 times per step; shots hit 1.25 times as hard. It weighs the same
// (so it moves the same) and is a bigger thing to hit.
// One step goes the other way: the Small Frame (level -1) is `small` times the size along each axis (0.64 times
// the hull, shots that hit 0.8 times as hard) and gives `refund` points back. Only the one step, so a build can
// never get more than that back.
export const SIZE = { step: 1.25, cost: 2, max: 10, min: -1, small: 0.8, refund: 1 };   // the budget is what stops you first (six steps is all of it)
const sizeLevel = (level) => Math.max(SIZE.min, Math.min(SIZE.max, level | 0));
export const sizeScale = (level) => (sizeLevel(level) < 0 ? SIZE.small : Math.pow(SIZE.step, sizeLevel(level)));
// Points the size costs: SIZE.cost a step up, -SIZE.refund for the Small Frame.
export const sizeCost = (level) => (sizeLevel(level) < 0 ? -SIZE.refund : sizeLevel(level) * SIZE.cost);

// Mods of the reactor and the battery, whichever node is fitted (loadout.mods.reactor / .battery; read in the
// sim with mech.sys('reactor', id)): [{ id, name, desc, cost, excludes? }].
export const SYSTEM_MODS = {
  reactor: [
    { id: 'coolant', name: 'Coolant Loop', cost: 1,
      desc: 'Every powered part holds 135% forever instead of 125%, and anything above that takes longer to vent.' },
    { id: 'scram', name: 'Scram', cost: 1,
      desc: 'When a part is about to vent, the reactor dumps the heat of every part instead. Once every 30 s.' },
  ],
  battery: [
    { id: 'fastDischarge', name: 'Fast Discharge', cost: 1,
      desc: 'Overclock to 175% instead of 150%: every powered part can be pushed further, and heats faster up there.' },
  ],
};
export const COOLANT_COOL = 0.35;      // heat shed a second with a coolant loop (HEAT_COOL without): holds 135%
export const SCRAM_SECONDS = 30;       // how often a scram can save a part from venting
export const THROTTLE_MAX_FAST = 175;  // the overclock ceiling with fast discharge (THROTTLE_MAX without)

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
// Seconds a part lasts at throttle t before it vents, from cold; Infinity when its cooling keeps up. `cool` is
// the heat it sheds a second (heatCool(loadout) for a build with a coolant loop).
export const ventTime = (t, cool = HEAT_COOL) => { const net = (t - 1) * HEAT_GAIN - cool; return net > 1e-9 ? 1 / net : Infinity; };

// What a build's reactor and battery mods do to its powered parts. `loadout.mods` as normalizeLoadout leaves it.
const fitted = (loadout, slot, id) => Array.isArray(loadout?.mods?.[slot]) && loadout.mods[slot].includes(id);
export const heatCool = (loadout) => (fitted(loadout, 'reactor', 'coolant') ? COOLANT_COOL : HEAT_COOL);
// The highest throttle the build's parts hold forever, in percent (THROTTLE_HOLD without a coolant loop).
export const throttleHold = (loadout) => Math.round(THROTTLE_RATED + (heatCool(loadout) / HEAT_GAIN) * 100);
// The overclock ceiling, in percent: the top of the hangar sliders and of normalizePower (THROTTLE_MAX unless
// the battery has fast discharge).
export const throttleMax = (loadout) => (fitted(loadout, 'battery', 'fastDischarge') ? THROTTLE_MAX_FAST : THROTTLE_MAX);

export const system = (slot, id) => SYSTEMS[slot].find((n) => n.id === id) || SYSTEMS[slot][0];

// Total cost of a node: its own plus every ancestor's. `lookup(id)` returns { cost, parent } for an id.
export function treeCost(id, lookup) {
  let total = 0;
  for (let node = lookup(id), guard = 0; node && guard < 16; node = node.parent ? lookup(node.parent) : null, guard++) total += node.cost || 0;
  return total;
}

const clampInt = (v, lo, hi, fallback) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : fallback);

// A legal setting { cruise, over } for a powered part, both in percent of its rated draw. A build saved under the
// old settings ({ mode, value }, energy a second) keeps its flat rate as the nearest throttle. `max` is the
// build's ceiling, throttleMax(loadout); the overclock setting defaults to it.
export function normalizePower(raw, power, max = THROTTLE_MAX) {
  let cruise = raw?.cruise;
  if (cruise === undefined && raw?.mode === 'flat' && Number.isFinite(+raw.value)) cruise = (+raw.value / power.rated) * 100;
  cruise = clampInt(cruise, THROTTLE_MIN, max, THROTTLE_RATED);
  return { cruise, over: Math.max(cruise, clampInt(raw?.over, THROTTLE_RATED, max, max)) };
}
