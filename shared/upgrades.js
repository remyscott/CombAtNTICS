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
// one more point and a trip back to the hangar. A kill adds the victim's level (its pilot's
// points) divided by the killer's own level to the killer's score, which buys nothing. Dying in a mech of level MAX_POINTS ends the run, and the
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
      desc: 'Starts at thorium\'s output and climbs to cesium\'s over the first 20 s of each life. No radiation.',
      regen: 12, peak: 48, ramp: 20 },   // regen climbs from regen to peak in `ramp` seconds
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

// The reactor and the battery take no mods (the hook stays: loadout.mods.reactor / .battery, mech.sys(slot, id)).
export const SYSTEM_MODS = { reactor: [], battery: [] };

export const SYSTEM_DEFAULTS = { reactor: 'thorium', battery: 'cell' };

// Power. There is nothing to set and no key to hold: a powered part (meta.power: thrusters, blades, beams) runs at
// a level that follows the battery's charge. Full, it runs at its rating; as the charge falls it runs lower, so a
// mech slows down as it runs low. What it draws falls with the square of the level, so running low is also
// running cheap: at half its rating a part costs a quarter. Movement keeps a higher floor than the weapons, and
// is fed first when the battery is empty (Mech._systems): a drained mech can still get about.
export const POWER_FLOOR = { body: 0.5, weapon: 0.15 };
// The level a part in `slot` runs at, 0..1 of its rating, with the battery at `charge` (0..1 of its capacity).
export const powerLevel = (slot, charge) => {
  const floor = POWER_FLOOR[slot] ?? POWER_FLOOR.weapon;
  return floor + (1 - floor) * Math.max(0, Math.min(1, charge));
};
// Energy a second a part draws at level t, as a multiple of its rated draw.
export const drawFactor = (t) => t * t;

export const system = (slot, id) => SYSTEMS[slot].find((n) => n.id === id) || SYSTEMS[slot][0];

// Total cost of a node: its own plus every ancestor's. `lookup(id)` returns { cost, parent } for an id.
export function treeCost(id, lookup) {
  let total = 0;
  for (let node = lookup(id), guard = 0; node && guard < 16; node = node.parent ? lookup(node.parent) : null, guard++) total += node.cost || 0;
  return total;
}
