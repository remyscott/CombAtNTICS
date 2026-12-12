// The part registry. Listing a part here is all it takes to make it selectable, buildable and bot-usable.
// Order matters only for display in the hangar. Upgrades are parts too: meta.parent names the part they
// improve on and meta.cost is what they add (see shared/upgrades.js).
//
// A loadout:
//   { body, material, reactor, battery,              one node each
//     size: 0..SIZE.max,                             steps of the size upgrade (shared/upgrades.js)
//     weapons: [a, b],                               'none' for an empty mount
//     modules: [ids],                                up to MODULE_SLOTS, any module in any slot, at most one per
//                                                    family (a root and its upgrades): dash, shield, repair, core
//     power: { body, weapon0, weapon1 },             settings of powered parts
//     config: { dashAim, repairAuto, repairAt, shieldAuto, shieldAt } }    how the player wants parts to behave (CONFIG below)
import { MATERIALS } from '../materials.js';
import { SYSTEMS, SYSTEM_DEFAULTS, BUDGET, SIZE, system, treeCost, normalizePower } from '../upgrades.js';
import { Hover, HoverHO } from './bodies/hover.js';
import { Walker, SpringLegs, JumpJets } from './bodies/walker.js';
import { Rover, TorqueRover, MonsterRover } from './bodies/rover.js';
import { Dash, BlinkDash } from './modules/dash.js';
import { ShieldGen, HardShield } from './modules/shieldgen.js';
import { Repair, RepairSwarm } from './modules/repair.js';
import { TitaniumCore, TungstenCore } from './modules/ballast.js';
import { Sword, BigSword } from './weapons/sword.js';
import { Gun, Smg, Minigun, Vulcan, Shotgun, SawedOff, UltraShotgun, UltraUltraShotgun, Heavy, Cannon, Howitzer, Sniper, Amr } from './weapons/guns.js';
import { Plasma, Beam, Pulse, PulseRepeater } from './weapons/energy.js';

const ALL = [
  // bodies, each followed by its upgrades
  Hover, HoverHO, Walker, SpringLegs, JumpJets, Rover, TorqueRover, MonsterRover,
  // modules
  Dash, BlinkDash, ShieldGen, HardShield, Repair, RepairSwarm, TitaniumCore, TungstenCore,
  // weapons: melee, ballistic (ammo, no energy), energy
  Sword, BigSword,
  Gun, Smg, Minigun, Vulcan, Shotgun, SawedOff, UltraShotgun, UltraUltraShotgun, Heavy, Cannon, Howitzer, Sniper, Amr,
  Plasma, Beam, Pulse, PulseRepeater,
  // Parked for now (files kept, not selectable): bodies ball, thruster; modules pulse, afterburner, shield (the
  // plate), magnet, grapple; weapons greatsword, axe, scythe, flail, ram, railgun, shuriken, sticky, mines, boltgun.
];

export const PARTS = {};
for (const P of ALL) {
  if (PARTS[P.meta.id]) throw new Error(`part "${P.meta.id}" listed twice`);
  PARTS[P.meta.id] = P;
}

// The root of a part's tree: 'bigSword' -> 'sword'. Modules of one family share a key and exclude each other.
export function rootOf(id) {
  let meta = PARTS[id]?.meta;
  for (let guard = 0; meta?.parent && PARTS[meta.parent] && guard < 16; guard++) meta = PARTS[meta.parent].meta;
  return meta?.id ?? id;
}

// Module slots on a mech. Every module competes for them.
export const MODULE_SLOTS = 2;

// The old `core` field of a loadout, now modules.
const LEGACY_CORE = { titanium: 'coreTitanium', tungsten: 'coreTungsten' };

// The core ballast a loadout carries: { look, mass, hp } or null.
export function ballastOf(loadout) {
  for (const id of loadout?.modules || []) if (PARTS[id]?.meta.ballast) return PARTS[id].meta.ballast;
  return PARTS[LEGACY_CORE[loadout?.core]]?.meta.ballast || null;
}

// Hangar entry for a part or system node: its own fields plus the total cost of owning it.
const entry = (meta, lookup) => ({ ...meta, total: treeCost(meta.id, lookup) });
const partLookup = (id) => PARTS[id]?.meta;
const bySlot = (slot) => ALL.filter((P) => P.meta.slot === slot).map((P) => entry(P.meta, partLookup));
const systemList = (slot) => SYSTEMS[slot].map((n) => entry(n, (id) => system(slot, id)));

// What the hangar shows. Plain data, safe to JSON.
export const CATALOG = {
  bodies: bySlot('body'),
  materials: Object.values(MATERIALS).map(({ id, name, desc, cost, density, hp, taken }) => ({ id, name, desc, cost, total: cost, density, hp, taken })),
  modules: bySlot('module'),
  weapons: bySlot('weapon'),
  reactor: systemList('reactor'),
  battery: systemList('battery'),
  // Size steps, as a little tree of their own. The id is the level (loadout.size).
  sizes: Array.from({ length: SIZE.max + 1 }, (_, n) => ({
    id: n, parent: n ? n - 1 : undefined, cost: n ? SIZE.cost : 0, total: n * SIZE.cost,
    name: ['Standard Frame', 'Large Frame', 'Colossus Frame'][n] || `Frame ${n}`,
    scale: Math.pow(SIZE.step, n),
    desc: n ? `Everything ${Math.pow(SIZE.step, n).toFixed(2)} times bigger along each axis: hull, weapons, wheels, shots. ${Math.round((Math.pow(SIZE.step, 2 * n) - 1) * 100)}% more hull and shots that hit ${Math.round((Math.pow(SIZE.step, n) - 1) * 100)}% harder. It weighs the same, and it is a bigger thing to hit.` : 'The size it came in.',
    facts: n ? `×${Math.pow(SIZE.step, n).toFixed(2)} size · +${Math.round((Math.pow(SIZE.step, 2 * n) - 1) * 100)}% hull` : 'normal size',
  })),
  budget: BUDGET,
  moduleSlots: MODULE_SLOTS,
};

// Per-build options. dashAim: 'keys' (hold, aim with the movement keys, release) or 'mouse' (press: dash at
// the cursor). repairAuto / repairAt: nanobots start by themselves whenever energy is at or above repairAt
// percent of capacity.
// shieldAuto / shieldAt: the same for the deflector field.
export const CONFIG = { dashAim: 'keys', repairAuto: true, repairAt: 60, shieldAuto: true, shieldAt: 30 };

export const DEFAULT_LOADOUT = {
  body: 'hover', material: 'steel', modules: ['dash'], weapons: ['sword', 'none'], size: 0,
  ...SYSTEM_DEFAULTS,
  power: {},   // empty: each powered part's own default
  config: { ...CONFIG },
};

export { BUDGET };

// Slots that hold one part and may have a power setting.
export const PART_SLOTS = ['body', 'weapon0', 'weapon1'];
export const SYSTEM_SLOTS = ['reactor', 'battery'];

const getSlot = (l, slot) => (slot.startsWith('weapon') ? l.weapons[+slot.slice(6)] : l[slot]);

// The part fitted in a part slot, or null.
export function partIn(loadout, slot) {
  const id = getSlot(loadout, slot);
  return id && id !== 'none' ? PARTS[id] || null : null;
}

export const partCost = (id) => (id && id !== 'none' ? treeCost(id, partLookup) : 0);

// Every priced choice in a build: { node: { cost, parent }, down() } where down() steps it one node back
// (to its parent, to nothing, or to steel).
function choices(l) {
  const out = [];
  out.push({ node: PARTS[l.body]?.meta, down: () => { l.body = PARTS[l.body].meta.parent || l.body; } });
  l.weapons.forEach((w, i) => { if (w !== 'none') out.push({ node: PARTS[w].meta, down: () => { l.weapons[i] = PARTS[w].meta.parent || 'none'; } }); });
  l.modules.forEach((m, i) => out.push({ node: PARTS[m].meta, down: () => { const p = PARTS[m].meta.parent; if (p) l.modules[i] = p; else l.modules.splice(i, 1); } }));
  for (const slot of SYSTEM_SLOTS) out.push({ node: system(slot, l[slot]), down: () => { l[slot] = system(slot, l[slot]).parent || SYSTEM_DEFAULTS[slot]; } });
  out.push({ node: { cost: MATERIALS[l.material]?.cost || 0 }, down: () => { l.material = 'steel'; } });
  if (l.size > 0) out.push({ node: { cost: SIZE.cost }, down: () => { l.size--; } });
  return out;
}

// Points a build spends.
export function loadoutCost(l) {
  let total = (MATERIALS[l.material]?.cost || 0) + clampInt(l.size, 0, SIZE.max, 0) * SIZE.cost;
  total += partCost(l.body);
  for (const w of l.weapons || []) total += partCost(w);
  for (const m of l.modules || (l.module ? [l.module] : [])) total += partCost(m);
  for (const slot of SYSTEM_SLOTS) total += treeCost(l[slot], (id) => system(slot, id));
  return total;
}

const has = (id, slot) => !!PARTS[id] && PARTS[id].meta.slot === slot;
const clampInt = (v, lo, hi, fallback) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : fallback);

// Turns anything a client sends into a legal loadout.
export function normalizeLoadout(raw) {
  const l = raw && typeof raw === 'object' ? raw : {};
  const weapons = Array.isArray(l.weapons) ? l.weapons : [];
  const pick = (w, fallback) => (w === 'none' ? 'none' : has(w, 'weapon') ? w : fallback);
  // Modules: the list (slot order), or the old single `module`; the old `core` field is a module now. One per
  // family, and no more than there are slots.
  const wanted = Array.isArray(l.modules) ? [...l.modules] : l.module !== undefined ? [l.module] : [...DEFAULT_LOADOUT.modules];
  if (LEGACY_CORE[l.core]) wanted.push(LEGACY_CORE[l.core]);
  const modules = [];
  for (const id of wanted) if (modules.length < MODULE_SLOTS && has(id, 'module') && !modules.some((m) => rootOf(m) === rootOf(id))) modules.push(id);
  const out = {
    body: has(l.body, 'body') ? l.body : DEFAULT_LOADOUT.body,
    material: MATERIALS[l.material] ? l.material : DEFAULT_LOADOUT.material,
    modules,
    weapons: [pick(weapons[0], DEFAULT_LOADOUT.weapons[0]), pick(weapons[1], 'none')],
    size: clampInt(l.size, 0, SIZE.max, 0),
  };
  if (out.weapons[0] === 'none' && out.weapons[1] !== 'none') out.weapons.reverse();
  for (const slot of SYSTEM_SLOTS) out[slot] = system(slot, l[slot]).id;
  // Over budget: step the costliest choice back down its tree (or off) until it fits.
  for (let guard = 0; loadoutCost(out) > BUDGET && guard < 48; guard++) {
    let worst = null;
    for (const c of choices(out)) if (c.node && c.node.cost > (worst?.node.cost || 0)) worst = c;
    if (!worst) break;
    worst.down();
  }
  // Power settings only for parts that have one; the reactor caps the range.
  const reactor = system('reactor', out.reactor);
  out.power = {};
  for (const slot of PART_SLOTS) {
    const P = partIn(out, slot);
    if (P?.meta.power) out.power[slot] = normalizePower(l.power?.[slot], P.meta.power, reactor);
  }
  const c = l.config && typeof l.config === 'object' ? l.config : {};
  out.config = {
    dashAim: c.dashAim === 'mouse' ? 'mouse' : 'keys',
    repairAuto: c.repairAuto === undefined ? CONFIG.repairAuto : !!c.repairAuto,
    repairAt: clampInt(c.repairAt, 5, 100, CONFIG.repairAt),
    shieldAuto: c.shieldAuto === undefined ? CONFIG.shieldAuto : !!c.shieldAuto,
    shieldAt: clampInt(c.shieldAt, 5, 100, CONFIG.shieldAt),
  };
  return out;
}

// A random legal build: random parts and upgrades, trimmed to the budget.
export function randomLoadout(rand = Math.random) {
  const one = (list) => list[Math.floor(rand() * list.length)].id;
  const families = [...new Set(CATALOG.modules.map((m) => rootOf(m.id)))];
  const modules = families.map((f) => [rand(), f]).sort((a, b) => a[0] - b[0]).slice(0, Math.floor(rand() * (MODULE_SLOTS + 1)))
    .map(([, f]) => one(CATALOG.modules.filter((m) => rootOf(m.id) === f)));
  return normalizeLoadout({
    body: one(CATALOG.bodies), material: one(CATALOG.materials),
    modules,
    weapons: [one(CATALOG.weapons), rand() < 0.3 ? one(CATALOG.weapons) : 'none'],
    size: rand() < 0.25 ? 1 + Math.floor(rand() * Math.min(2, SIZE.max)) : 0,   // random builds stay modest
    reactor: one(CATALOG.reactor), battery: one(CATALOG.battery),
    power: {},
  });
}
