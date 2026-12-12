// Upgrade trees and the build budget.
//
// Every choice in a build is a node in a small tree. Owning a node means paying its cost and the cost of every
// node above it, e.g. Sword (1) -> Big Sword (+2) costs 3. Parts (bodies, modules, weapons) are tree nodes through
// `meta.parent` and `meta.cost` in their own files; the systems that have no body of their own (reactor,
// battery) are defined here. A build may spend at most BUDGET points.
//
// Powered parts (Part.meta.power) turn energy into output. The player picks how hard: a flat rate ('flat',
// energy per second) or a share of the current reserve ('pct', percent of current energy per second, which eases
// off as the tank empties). The actual rate is always clamped to the part's own range, and no part may draw more
// per second than the reactor's maxDraw.

export const BUDGET = 12;

export const SYSTEMS = {
  reactor: [
    { id: 'thorium', name: 'Thorium Breeder', cost: 0, desc: 'Steady and dependable.',
      regen: 12, maxDraw: 30 },
    { id: 'plutonium', parent: 'thorium', name: 'Plutonium-239 Pile', cost: 3, desc: 'Twice the output of thorium.',
      regen: 24, maxDraw: 45 },
    { id: 'cesium', parent: 'plutonium', name: 'Cesium-137 Overdrive', cost: 3,
      desc: 'Twice plutonium again, but the radiation eats your hull, faster the longer you stay alive.',
      regen: 48, maxDraw: 65, rads: 0.025 },   // hull lost after t seconds alive: 0.0125 t^2 (100 at ~90 s)
    { id: 'dynamo', parent: 'thorium', name: 'Dynamo', cost: 2,
      desc: 'Nothing while standing still; makes energy from how fast you move.',
      regen: 0, dynamo: 1, maxDraw: 45 },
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

// After running dry, powered parts stay off until the battery is back to this share of its capacity.
export const BROWNOUT_RECOVER = 0.2;

export const PCT_MIN = 1, PCT_MAX = 40;       // percent of current energy per second
export const FLAT_STEP = 2, PCT_STEP = 1;     // how far one press of a power key moves the setting

export const system = (slot, id) => SYSTEMS[slot].find((n) => n.id === id) || SYSTEMS[slot][0];

// Total cost of a node: its own plus every ancestor's. `lookup(id)` returns { cost, parent } for an id.
export function treeCost(id, lookup) {
  let total = 0;
  for (let node = lookup(id), guard = 0; node && guard < 16; node = node.parent ? lookup(node.parent) : null, guard++) total += node.cost || 0;
  return total;
}

// The rate range (energy per second) of a powered part under a reactor.
export function powerRange(power, reactor) {
  const max = Math.min(power.max, reactor.maxDraw);
  return { min: power.min, max: Math.max(power.min, max) };
}

const clampInt = (v, lo, hi, fallback) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : fallback);

// A legal setting { mode, value } for a powered part.
export function normalizePower(raw, power, reactor) {
  const mode = raw?.mode === 'pct' ? 'pct' : 'flat';
  if (mode === 'pct') return { mode, value: clampInt(raw?.value, PCT_MIN, PCT_MAX, power.pct) };
  const { min, max } = powerRange(power, reactor);
  return { mode, value: clampInt(raw?.value, min, max, Math.max(min, Math.min(max, power.flat))) };
}
