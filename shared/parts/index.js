// The part registry. Listing a part here is all it takes to make it selectable, buildable and bot-usable.
// Order matters only for display in the hangar. Upgrades are parts too: meta.parent names the part they
// improve on and meta.cost is what they add (see shared/upgrades.js). A part may also offer mods (meta.mods):
// extras that stack, any number at once, each for its own cost.
//
// A loadout:
//   { body, material, reactor, battery,              one node each
//     armor: 0..ARMOR.max,                          steps of Armor Plating (shared/upgrades.js)
//     size: SIZE.min..SIZE.max,                      steps of the size upgrade (shared/upgrades.js); -1 = Small Frame
//     weapons: [a, b],                               'none' for an empty mount
//     modules: [ids],                                up to MODULE_SLOTS, any module in any slot, at most one per
//                                                    family (a root and its upgrades): dash, shield, repair,
//                                                    grapple, aegis (the plate), magnet, afterburner, cloak
//     mods: { body: [ids], weapon0, weapon1,         mods fitted to the part in that slot,
//             dash, shield, ...: [ids],              to a module (keyed by its family: the root of its tree),
//             reactor, battery: [ids] },             and to the reactor and battery (only keys that have any)
//     config: { dashAim, swordAim, repairAuto, repairAt, shieldAuto, shieldAt } }    how the player wants parts to behave (CONFIG below)
import { MATERIALS, LEGACY_MATERIALS, materialCost } from '../materials.js';
import { defineWrecks } from '../wrecks.js';
import { SYSTEMS, SYSTEM_MODS, SYSTEM_DEFAULTS, BUDGET, START_POINTS, MAX_POINTS, SIZE, ARMOR, armorOf, armorCost, system, treeCost } from '../upgrades.js';
import { Hover, HoverHO, HoverOver, HoverGravity } from './bodies/hover.js';
import { Walker, SpringLegs, JumpJets, Pogo, Jetpack, SpiderLegs } from './bodies/walker.js';
import { Rover, MonsterRover, CrusherRover, DragsterRover, TreadsRover, UnicycleRover } from './bodies/rover.js';
import { Dash, BlinkDash, PhaseBlink, RamDash } from './modules/dash.js';
import { ShieldGen, HardShield, FortressField, MirrorField, RiotPlate } from './modules/shieldgen.js';
import { Repair, RepairSwarm, RepairHive, RepairScavenger, RepairVampire } from './modules/repair.js';
import { Grapple, Harpoon } from './modules/grapple.js';
import { AegisPlate } from './modules/shield.js';
import { Magnet } from './modules/magnet.js';
import { Afterburner } from './modules/afterburner.js';
import { Cloak } from './modules/cloak.js';
import { Sword, BigSword } from './weapons/sword.js';
import { Greatsword } from './weapons/greatsword.js';
import { Katana, Nodachi, TwinKatana } from './weapons/katana.js';
import { ArmBlade, TitanArm } from './weapons/armblade.js';
import { Gun, Smg, Minigun, Vulcan, Shotgun, SawedOff, UltraShotgun, UltraUltraShotgun, Heavy, Cannon, Howitzer, Sniper, Amr, Akimbo, DragonsBreath, NapalmThrower, ScrapCannon, BuzzsawLauncher } from './weapons/guns.js';
import { Railgun } from './weapons/railgun.js';
import { Plasma, ScatterPlasma, BouncePlasma, SinePlasma, BallLightning, StormCell, ChainLightning, Gargantua, Beam, PrismBeam, CuttingTorch, LeechBeam, TractorBeam, Pulse, PulseRepeater, PulseLance, PulseAtomizer, PulseNova } from './weapons/energy.js';

const ALL = [
  // bodies, each followed by its upgrades
  Hover, HoverHO, HoverOver, HoverGravity, Walker, SpringLegs, Pogo, JumpJets, Jetpack, SpiderLegs, Rover, MonsterRover, CrusherRover, DragsterRover, TreadsRover, UnicycleRover,
  // modules
  Dash, BlinkDash, PhaseBlink, RamDash, ShieldGen, HardShield, FortressField, MirrorField, RiotPlate, Repair, RepairSwarm, RepairHive, RepairScavenger, RepairVampire,
  Grapple, Harpoon, AegisPlate, Magnet, Afterburner, Cloak,
  // weapons: melee, ballistic (ammo, no energy), energy
  Sword, BigSword, Greatsword, Katana, Nodachi, TwinKatana, ArmBlade, TitanArm,
  Gun, Smg, Minigun, Vulcan, Akimbo, Shotgun, SawedOff, UltraShotgun, UltraUltraShotgun, DragonsBreath, NapalmThrower, ScrapCannon, Heavy, Cannon, Howitzer, BuzzsawLauncher, Sniper, Amr, Railgun,
  Plasma, ScatterPlasma, BouncePlasma, SinePlasma, BallLightning, StormCell, ChainLightning, Gargantua, Beam, PrismBeam, CuttingTorch, LeechBeam, TractorBeam, Pulse, PulseRepeater, PulseLance, PulseAtomizer, PulseNova,
  // Parked for now (files kept, not selectable): bodies ball, thruster; modules pulse and the core ballasts
  // (modules/ballast.js: Armor Plating took their place); weapons ram, shuriken, sticky, mines, boltgun.
];

// Every part kind is registered by now: give each one the rusted wreck it leaves behind (shared/wrecks.js).
defineWrecks();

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

// Parts that became a mod of another part: a build that names one gets the part with the mod fitted.
const LEGACY_PARTS = { roverTorque: { id: 'rover', mod: 'torque' } };

// The core ballast modules, retired: a build that names one gets that many steps of Armor Plating instead (one
// family a mech, so at most one of them counts). The older `core` field too.
const LEGACY_CORES = { coreTitanium: 1, coreTungsten: 2, coreUranium: 3, coreGyro: 1, coreReactive: 1, coreMagnetic: 1, coreHollow: 0 };
const LEGACY_CORE_FIELD = { titanium: 1, tungsten: 2 };

// What a loadout's Armor Plating adds to the core: { look, mass, hp } (null with none). The mass goes into the core
// body and the hull into max HP (shared/sim/mech.js); the browser draws the plate block from `look`.
export function ballastOf(loadout) {
  const n = Math.max(0, Math.min(ARMOR.max, loadout?.armor | 0));
  if (!n) return null;
  return { ...armorOf(n), look: n >= 4 ? 'tungstenBallast' : 'titaniumBallast' };
}

// Mods on offer: a short list of plain, always-on extras for each part. The rest are parked: their code stays
// in the part files (and a Mech built directly with one still runs it), but no build in a game can fit one.
// Parked are the ones that brought a key, a charge or a state of their own, and everything about heat.
export const OFFERED_MODS = new Set([
  'dampers', 'ramPlating', 'groundEffect',                  // hover
  'wallClaws', 'magBoots', 'glideFins',                     // walker
  'torque', 'bigWheels', 'nitroTank', 'suspension',         // rover
  'secondCharge', 'groundRecharge',                         // dash
  'capacitive', 'spiked',                                   // shield
  'fieldWeld', 'overplate',                                 // repair
  'counterweight', 'serrated', 'doubleBlade', 'energized',  // blades
  'extMag', 'fastReload', 'apRounds',                       // guns
  'focusLens', 'efficient',                                 // energy weapons
]);
const offered = (defs) => (defs || []).filter((d) => OFFERED_MODS.has(d.id));

// Hangar entry for a part or system node: its own fields plus the total cost of owning it.
const entry = (meta, lookup) => ({ ...meta, ...(meta.mods ? { mods: offered(meta.mods) } : null), total: treeCost(meta.id, lookup) });
const partLookup = (id) => PARTS[id]?.meta;
const bySlot = (slot) => ALL.filter((P) => P.meta.slot === slot).map((P) => entry(P.meta, partLookup));
const systemList = (slot) => SYSTEMS[slot].map((n) => ({ ...entry(n, (id) => system(slot, id)), mods: SYSTEM_MODS[slot] }));

// What the hangar shows. Plain data, safe to JSON.
export const CATALOG = {
  bodies: bySlot('body'),
  materials: Object.values(MATERIALS).map(({ id, parent, name, desc, cost, density, hp, taken, dealt }) => ({ id, parent, name, desc, cost, total: materialCost(id), density, hp, taken, dealt })),
  // Armor Plating steps, as a little tree of their own like the sizes. The id is the step (loadout.armor).
  armor: Array.from({ length: ARMOR.max + 1 }, (_, n) => ({
    id: n, parent: n ? n - 1 : undefined, cost: n ? ARMOR.cost : 0, total: n * ARMOR.cost,
    name: n ? `Armor Plating ${['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'][n] || n}` : 'No Plating',
    desc: n ? `+${Math.round(n * ARMOR.hp * 100)}% hull for ${(n * ARMOR.mass).toFixed(2)} kg of plate in the core: slower to get going, harder to shove.` : 'No extra plate.',
    facts: n ? `+${Math.round(n * ARMOR.hp * 100)}% hull · +${(n * ARMOR.mass).toFixed(2)} kg` : 'no plate',
  })),
  modules: bySlot('module'),
  weapons: bySlot('weapon'),
  reactor: systemList('reactor'),
  battery: systemList('battery'),
  // Size steps, as a little tree of their own. The id is the level (loadout.size). The Small Frame (-1) is last,
  // so every other step's index is still its id; it branches off the standard frame and gives a point back.
  sizes: [...Array.from({ length: SIZE.max + 1 }, (_, n) => ({
    id: n, parent: n ? n - 1 : undefined, cost: n ? SIZE.cost : 0, total: n * SIZE.cost,
    name: ['Standard Frame', 'Large Frame', 'Colossus Frame'][n] || `Frame ${n}`,
    scale: Math.pow(SIZE.step, n),
    desc: n ? `${Math.pow(SIZE.step, n).toFixed(2)} times the size: +${Math.round((Math.pow(SIZE.step, 2 * n) - 1) * 100)}% hull and shots hit ${Math.round((Math.pow(SIZE.step, n) - 1) * 100)}% harder. Same weight, bigger target.` : 'Normal size.',
    facts: n ? `×${Math.pow(SIZE.step, n).toFixed(2)} size · +${Math.round((Math.pow(SIZE.step, 2 * n) - 1) * 100)}% hull` : 'normal size',
  })), {
    id: SIZE.min, parent: 0, cost: -SIZE.refund, total: -SIZE.refund, name: 'Small Frame', scale: SIZE.small,
    desc: `${SIZE.small} times the size: ${Math.round((1 - SIZE.small * SIZE.small) * 100)}% less hull and shots hit ${Math.round((1 - SIZE.small) * 100)}% less hard, but a smaller target. Refunds ${SIZE.refund} point.`,
    facts: `×${SIZE.small} size · −${Math.round((1 - SIZE.small * SIZE.small) * 100)}% hull · +${SIZE.refund} pt`,
  }],
  budget: BUDGET,
  startPoints: START_POINTS, maxPoints: MAX_POINTS,   // the lobby's progression (shared/upgrades.js)
  moduleSlots: MODULE_SLOTS,
};

// Per-build options. dashAim: 'keys' (hold, aim with the movement keys, release) or 'mouse' (press: dash at
// the cursor). swordAim: 'off' or 'mouse' (holding a blade's fire button spins it to the cursor). repairAuto / repairAt: nanobots start by themselves whenever energy is at or above repairAt
// percent of capacity.
// shieldAuto / shieldAt: the same for the deflector field.
export const CONFIG = { dashAim: 'keys', swordAim: 'off', repairAuto: true, repairAt: 60, shieldAuto: true, shieldAt: 30 };

export const DEFAULT_LOADOUT = {
  body: 'hover', material: 'steel', armor: 0, modules: ['dash'], weapons: ['sword', 'none'], size: 0, mods: {},
  ...SYSTEM_DEFAULTS,

  config: { ...CONFIG },
};

export { BUDGET, START_POINTS, MAX_POINTS };

// Slots that hold one part.
export const PART_SLOTS = ['body', 'weapon0', 'weapon1'];
export const SYSTEM_SLOTS = ['reactor', 'battery'];

const getSlot = (l, slot) => (slot.startsWith('weapon') ? (l.weapons || [])[+slot.slice(6)] : l[slot]);

// The part fitted in a part slot, or null.
export function partIn(loadout, slot) {
  const id = getSlot(loadout, slot);
  return id && id !== 'none' ? PARTS[id] || null : null;
}

// The mods of `wanted` that the part `P` offers, in the part's own order; of two that exclude each other the
// first listed stays.
function cleanMods(wanted, defs) {
  if (!defs || !Array.isArray(wanted)) return [];
  const out = [];
  for (const d of defs) {
    if (!wanted.includes(d.id)) continue;
    if (out.some((o) => d.excludes?.includes(o.id) || o.excludes?.includes(d.id))) continue;
    out.push(d);
  }
  return out;
}
// The mods a loadout has fitted in a part slot, as their definitions: [{ id, name, desc, cost }].
// Everything in a build that can take mods: [key in loadout.mods, the mods on offer].
function modKeys(l) {
  const out = PART_SLOTS.map((slot) => [slot, offered(partIn(l, slot)?.meta.mods)]);
  for (const id of l?.modules || []) if (PARTS[id]) out.push([rootOf(id), offered(PARTS[id].meta.mods)]);
  for (const slot of SYSTEM_SLOTS) out.push([slot, SYSTEM_MODS[slot]]);
  return out.filter(([, defs]) => defs?.length);
}
// The mods a loadout has fitted under a key (a part slot, a module family, 'reactor', 'battery'), as their
// definitions: [{ id, name, desc, cost }].
export const modsIn = (loadout, key) => cleanMods(loadout?.mods?.[key], modKeys(loadout).find(([k]) => k === key)?.[1]);
// Every fitted mod of a build: [[key, definition], ...].
export const allMods = (loadout) => modKeys(loadout).flatMap(([key, defs]) => cleanMods(loadout?.mods?.[key], defs).map((m) => [key, m]));

export const partCost = (id) => (id && id !== 'none' ? treeCost(id, partLookup) : 0);

// Every priced choice in a build: { node: { cost, parent }, down() } where down() steps it one node back
// (to its parent, to nothing, or to steel).
function choices(l) {
  const out = [];
  out.push({ node: PARTS[l.body]?.meta, down: () => { l.body = PARTS[l.body].meta.parent || l.body; } });
  l.weapons.forEach((w, i) => { if (w !== 'none') out.push({ node: PARTS[w].meta, down: () => { l.weapons[i] = PARTS[w].meta.parent || 'none'; } }); });
  l.modules.forEach((m, i) => out.push({ node: PARTS[m].meta, down: () => { const p = PARTS[m].meta.parent; if (p) l.modules[i] = p; else l.modules.splice(i, 1); } }));
  for (const [key, m] of allMods(l)) out.push({ node: m, down: () => { l.mods[key] = l.mods[key].filter((id) => id !== m.id); } });
  for (const slot of SYSTEM_SLOTS) out.push({ node: system(slot, l[slot]), down: () => { l[slot] = system(slot, l[slot]).parent || SYSTEM_DEFAULTS[slot]; } });
  out.push({ node: MATERIALS[l.material], down: () => { l.material = MATERIALS[l.material].parent || 'steel'; } });
  if (l.armor > 0) out.push({ node: { cost: ARMOR.cost }, down: () => { l.armor--; } });
  if (l.size > 0) out.push({ node: { cost: SIZE.cost }, down: () => { l.size--; } });
  return out;
}

// Points a build spends.
export function loadoutCost(l) {
  const size = clampInt(l.size, SIZE.min, SIZE.max, 0);   // the Small Frame (-1) gives SIZE.refund back, once
  let total = materialCost(l.material) + armorCost(l.armor) + (size < 0 ? -SIZE.refund : size * SIZE.cost);
  total += partCost(l.body);
  for (const w of l.weapons || []) total += partCost(w);
  for (const m of l.modules || (l.module ? [l.module] : [])) total += partCost(m);
  for (const [, m] of allMods(l)) total += m.cost || 0;
  for (const slot of SYSTEM_SLOTS) total += treeCost(l[slot], (id) => system(slot, id));
  return total;
}

const has = (id, slot) => !!PARTS[id] && PARTS[id].meta.slot === slot;
const clampInt = (v, lo, hi, fallback) => (Number.isFinite(+v) ? Math.max(lo, Math.min(hi, Math.round(+v))) : fallback);

// Turns anything a client sends into a legal loadout that spends at most `budget` points.
export function normalizeLoadout(raw, budget = BUDGET) {
  const l = raw && typeof raw === 'object' ? raw : {};
  const weapons = Array.isArray(l.weapons) ? l.weapons : [];
  const pick = (w, fallback) => (w === 'none' ? 'none' : has(w, 'weapon') ? w : fallback);
  // Modules: the list (slot order), or the old single `module`; the old `core` field is a module now. One per
  // family, and no more than there are slots.
  const wanted = Array.isArray(l.modules) ? [...l.modules] : l.module !== undefined ? [l.module] : [...DEFAULT_LOADOUT.modules];
  // Retired things become plating: a core ballast module, the old `core` field, a heavy material that was dropped.
  const legacyMat = LEGACY_MATERIALS[l.material];
  const legacyArmor = Math.max(0, ...wanted.map((id) => LEGACY_CORES[id] || 0)) || LEGACY_CORE_FIELD[l.core] || 0;
  const modules = [];
  for (const id of wanted) if (modules.length < MODULE_SLOTS && has(id, 'module') && !modules.some((m) => rootOf(m) === rootOf(id))) modules.push(id);
  const legacy = LEGACY_PARTS[l.body];
  const out = {
    body: legacy ? legacy.id : has(l.body, 'body') ? l.body : DEFAULT_LOADOUT.body,
    material: MATERIALS[l.material] ? l.material : legacyMat?.material || DEFAULT_LOADOUT.material,
    armor: clampInt((Number.isFinite(+l.armor) ? +l.armor : 0) + legacyArmor + (legacyMat?.armor || 0), 0, ARMOR.max, 0),
    modules,
    weapons: [pick(weapons[0], DEFAULT_LOADOUT.weapons[0]), pick(weapons[1], 'none')],
    size: clampInt(l.size, SIZE.min, SIZE.max, 0),
  };
  const swapped = out.weapons[0] === 'none' && out.weapons[1] !== 'none';
  if (swapped) out.weapons.reverse();
  // Mods: only those the part in the slot offers. (A weapon that moved to the first mount takes its mods along.)
  const rawMods = l.mods && typeof l.mods === 'object' ? l.mods : {};
  const wantedMods = { ...rawMods, body: [...(Array.isArray(rawMods.body) ? rawMods.body : []), ...(legacy ? [legacy.mod] : [])], weapon0: swapped ? rawMods.weapon1 : rawMods.weapon0, weapon1: swapped ? rawMods.weapon0 : rawMods.weapon1 };
  const setMods = (from) => { out.mods = {}; for (const [key, defs] of modKeys(out)) { const ids = cleanMods(from[key], defs).map((m) => m.id); if (ids.length) out.mods[key] = ids; } };
  for (const slot of SYSTEM_SLOTS) out[slot] = system(slot, l[slot]).id;
  setMods(wantedMods);
  // Over budget: step the costliest choice back down its tree (or off) until it fits. The first weapon is the
  // last thing to come off altogether: a small budget buys a weapon before anything else.
  for (let guard = 0; loadoutCost(out) > budget && guard < 48; guard++) {
    let worst = null, gun = null;
    for (const c of choices(out)) {
      if (!c.node || !(c.node.cost > 0)) continue;
      if (c.node.id === out.weapons[0] && !c.node.parent) gun = c;
      else if (c.node.cost > (worst?.node.cost || 0)) worst = c;
    }
    worst ||= gun;
    if (!worst) break;
    worst.down();
  }
  setMods(out.mods);   // a part stepped down may not offer what the one above it did
  const c = l.config && typeof l.config === 'object' ? l.config : {};
  out.config = {
    dashAim: c.dashAim === 'mouse' ? 'mouse' : 'keys',
    swordAim: c.swordAim === 'mouse' ? 'mouse' : 'off',
    // When the repair and the shield start on their own is fixed: one less thing to set.
    repairAuto: CONFIG.repairAuto, repairAt: CONFIG.repairAt, shieldAuto: CONFIG.shieldAuto, shieldAt: CONFIG.shieldAt,
  };
  return out;
}

// A random legal build: random parts and upgrades, trimmed to the budget.
export function randomLoadout(rand = Math.random, budget = BUDGET) {
  const one = (list) => list[Math.floor(rand() * list.length)].id;
  const families = [...new Set(CATALOG.modules.map((m) => rootOf(m.id)))];
  const modules = families.map((f) => [rand(), f]).sort((a, b) => a[0] - b[0]).slice(0, Math.floor(rand() * (MODULE_SLOTS + 1)))
    .map(([, f]) => one(CATALOG.modules.filter((m) => rootOf(m.id) === f)));
  const build = {
    body: one(CATALOG.bodies), material: one(CATALOG.materials),
    modules,
    weapons: [one(CATALOG.weapons), rand() < 0.3 ? one(CATALOG.weapons) : 'none'],
    size: rand() < 0.25 ? 1 + Math.floor(rand() * Math.min(2, SIZE.max)) : 0,   // random builds stay modest
    armor: rand() < 0.35 ? 1 + Math.floor(rand() * 3) : 0,
    reactor: one(CATALOG.reactor), battery: one(CATALOG.battery),

  };
  // A mod here and there on whatever it landed on.
  build.mods = {};
  for (const [key, defs] of modKeys(build)) build.mods[key] = defs.filter(() => rand() < 0.25).map((m) => m.id);
  return normalizeLoadout(build, budget);
}
