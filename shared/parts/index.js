// The part registry. Listing a part here is all it takes to make it selectable, buildable and bot-usable.
// Order matters only for display in the hangar. Upgrades are parts too: meta.parent names the part they
// improve on and meta.cost is what they add (see shared/upgrades.js).
import { MATERIALS } from '../materials.js';
import { SYSTEMS, SYSTEM_DEFAULTS, BUDGET, system, treeCost, normalizePower } from '../upgrades.js';
import { Hover, HoverHO } from './bodies/hover.js';
import { Walker, SpringLegs } from './bodies/walker.js';
import { Ball, VulcanisedBall } from './bodies/ball.js';
import { Thruster, AfterburningThruster } from './bodies/thruster.js';
import { Rover, TorqueRover } from './bodies/rover.js';
import { Dash, BlinkDash } from './modules/dash.js';
import { Sword, BigSword } from './weapons/sword.js';
import { BoltGun } from './weapons/boltgun.js';

const ALL = [
  // bodies, each followed by its upgrade
  Hover, HoverHO, Walker, SpringLegs, Ball, VulcanisedBall, Thruster, AfterburningThruster, Rover, TorqueRover,
  // modules
  Dash, BlinkDash,
  // weapons
  Sword, BigSword, BoltGun,
  // Parked for now (files kept, not selectable): modules pulse, afterburner, shield, magnet, grapple;
  // weapons greatsword, axe, scythe, flail, ram, railgun, shuriken, sticky, mines.
];

export const PARTS = {};
for (const P of ALL) {
  if (PARTS[P.meta.id]) throw new Error(`part "${P.meta.id}" listed twice`);
  PARTS[P.meta.id] = P;
}

// Hangar entry for a part or system node: its own fields plus the total cost of owning it.
const entry = (meta, lookup) => ({ ...meta, total: treeCost(meta.id, lookup) });
const partLookup = (id) => PARTS[id]?.meta;
const bySlot = (slot) => ALL.filter((P) => P.meta.slot === slot).map((P) => entry(P.meta, partLookup));
const systemList = (slot) => SYSTEMS[slot].map((n) => entry(n, (id) => system(slot, id)));

// What the hangar shows. Plain data, safe to JSON.
export const CATALOG = {
  bodies: bySlot('body'),
  materials: Object.values(MATERIALS).map(({ id, name, desc }) => ({ id, name, desc })),
  modules: bySlot('module'),
  weapons: bySlot('weapon'),
  core: systemList('core'),
  reactor: systemList('reactor'),
  battery: systemList('battery'),
  budget: BUDGET,
};

export const DEFAULT_LOADOUT = {
  body: 'hover', material: 'steel', module: 'dash', weapons: ['sword', 'none'],
  ...SYSTEM_DEFAULTS,
  power: {},   // empty: each powered part's own default
};

export { BUDGET };

// Slots that hold a part: 'body', 'module', 'weapon0', 'weapon1'.
export const PART_SLOTS = ['body', 'module', 'weapon0', 'weapon1'];
export const SYSTEM_SLOTS = ['core', 'reactor', 'battery'];

const getSlot = (l, slot) => (slot === 'body' ? l.body : slot === 'module' ? l.module : slot.startsWith('weapon') ? l.weapons[+slot.slice(6)] : l[slot]);
const setSlot = (l, slot, v) => { if (slot.startsWith('weapon')) l.weapons[+slot.slice(6)] = v; else l[slot] = v; };
const nodeOf = (slot, id) => (SYSTEM_SLOTS.includes(slot) ? system(slot, id) : id && id !== 'none' ? PARTS[id]?.meta : null);

// The part fitted in a part slot, or null.
export function partIn(loadout, slot) {
  const id = getSlot(loadout, slot);
  return id && id !== 'none' ? PARTS[id] || null : null;
}

export const partCost = (id) => (id && id !== 'none' ? treeCost(id, partLookup) : 0);

// Points a build spends.
export function loadoutCost(l) {
  let total = 0;
  for (const slot of PART_SLOTS) total += partCost(getSlot(l, slot));
  for (const slot of SYSTEM_SLOTS) total += treeCost(getSlot(l, slot), (id) => system(slot, id));
  return total;
}

const has = (id, slot) => !!PARTS[id] && PARTS[id].meta.slot === slot;

// Turns anything a client sends into a legal loadout.
export function normalizeLoadout(raw) {
  const l = raw && typeof raw === 'object' ? raw : {};
  const weapons = Array.isArray(l.weapons) ? l.weapons : [];
  const pick = (w, fallback) => (w === 'none' ? 'none' : has(w, 'weapon') ? w : fallback);
  const out = {
    body: has(l.body, 'body') ? l.body : DEFAULT_LOADOUT.body,
    material: MATERIALS[l.material] ? l.material : DEFAULT_LOADOUT.material,
    module: l.module === 'none' ? 'none' : has(l.module, 'module') ? l.module : DEFAULT_LOADOUT.module,
    weapons: [pick(weapons[0], DEFAULT_LOADOUT.weapons[0]), pick(weapons[1], 'none')],
  };
  if (out.weapons[0] === 'none' && out.weapons[1] !== 'none') out.weapons.reverse();
  for (const slot of SYSTEM_SLOTS) out[slot] = system(slot, l[slot]).id;
  // Over budget: step the costliest choice back down its tree (or off, for modules and weapons) until it fits.
  for (let guard = 0; loadoutCost(out) > BUDGET && guard < 32; guard++) {
    let worst = null, worstCost = 0;
    for (const slot of [...PART_SLOTS, ...SYSTEM_SLOTS]) {
      const node = nodeOf(slot, getSlot(out, slot));
      if (node && node.cost > worstCost) { worst = slot; worstCost = node.cost; }
    }
    if (!worst) break;
    const node = nodeOf(worst, getSlot(out, worst));
    setSlot(out, worst, node.parent || 'none');
  }
  // Power settings only for parts that have one; the reactor caps the range.
  const reactor = system('reactor', out.reactor);
  out.power = {};
  for (const slot of PART_SLOTS) {
    const P = partIn(out, slot);
    if (P?.meta.power) out.power[slot] = normalizePower(l.power?.[slot], P.meta.power, reactor);
  }
  return out;
}

// A random legal build: random parts and upgrades, trimmed to the budget.
export function randomLoadout(rand = Math.random) {
  const one = (list) => list[Math.floor(rand() * list.length)].id;
  return normalizeLoadout({
    body: one(CATALOG.bodies), material: one(CATALOG.materials),
    module: rand() < 0.8 ? one(CATALOG.modules) : 'none',
    weapons: [one(CATALOG.weapons), 'none'],
    core: one(CATALOG.core), reactor: one(CATALOG.reactor), battery: one(CATALOG.battery),
    power: {},
  });
}
