// The part registry. Listing a part here is all it takes to make it selectable, buildable and bot-usable.
// Order matters only for display in the hangar.
import { MATERIALS } from '../materials.js';
import { normalizeLevels, normalizePower, levelSlots, MAX_LEVEL, BUDGET, LEVEL_COST, pointsUsed } from '../levels.js';
import { Hover } from './bodies/hover.js';
import { Walker } from './bodies/walker.js';
import { Ball } from './bodies/ball.js';
import { Thruster } from './bodies/thruster.js';
import { Rover } from './bodies/rover.js';
import { Dash } from './modules/dash.js';
import { Sword } from './weapons/sword.js';

const ALL = [
  // bodies
  Hover, Walker, Ball, Thruster, Rover,
  // modules
  Dash,
  // weapons
  Sword,
  // Parked for now (files kept, not selectable): modules pulse, afterburner, shield, magnet, grapple;
  // weapons greatsword, axe, scythe, flail, ram, boltgun, railgun, shuriken, sticky, mines.
];

export const PARTS = {};
for (const P of ALL) {
  if (PARTS[P.meta.id]) throw new Error(`part "${P.meta.id}" listed twice`);
  PARTS[P.meta.id] = P;
}

const bySlot = (slot) => ALL.filter((P) => P.meta.slot === slot).map((P) => P.meta);

// What the hangar shows. Plain data, safe to JSON.
export const CATALOG = {
  bodies: bySlot('body'),
  materials: Object.values(MATERIALS).map(({ id, name, desc }) => ({ id, name, desc })),
  modules: bySlot('module'),
  weapons: bySlot('weapon'),
};

export const DEFAULT_LOADOUT = {
  body: 'hover', material: 'steel', module: 'dash', weapons: ['sword', 'none'],
  levels: { reactor: 2, body: 2, module: 2, weapon0: 2 },   // 3 + 3 + 3 + 3 = 12 points
  power: {},                                                  // empty: each powered part's own default
};

// The part fitted in a level/power slot ('body', 'module', 'weapon0', 'weapon1'), or null.
export function partIn(loadout, slot) {
  const id = slot === 'body' ? loadout.body : slot === 'module' ? loadout.module : loadout.weapons?.[+slot.slice(6)];
  return id && id !== 'none' ? PARTS[id] || null : null;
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
  out.levels = normalizeLevels(l.levels ?? DEFAULT_LOADOUT.levels, out);
  // Power settings only for parts that have one; ranges depend on the part's level and the reactor's.
  out.power = {};
  for (const slot of levelSlots(out)) {
    const P = slot === 'reactor' ? null : partIn(out, slot);
    if (P?.meta.power) out.power[slot] = normalizePower(l.power?.[slot], P.meta.power, out.levels[slot], out.levels.reactor);
  }
  return out;
}

export function randomLoadout(rand = Math.random) {
  const one = (list) => list[Math.floor(rand() * list.length)].id;
  return normalizeLoadout({
    body: one(CATALOG.bodies), material: one(CATALOG.materials),
    module: rand() < 0.75 ? one(CATALOG.modules) : 'none',
    weapons: [one(CATALOG.weapons), 'none'],
    levels: randomLevels(rand), power: {},
  });
}

// Spend the budget at random: raise random slots while the next level still fits.
function randomLevels(rand) {
  const slots = ['reactor', 'body', 'module', 'weapon0'], levels = { reactor: 1, body: 1, module: 1, weapon0: 1 };
  for (let tries = 0; tries < 20; tries++) {
    const s = slots[Math.floor(rand() * slots.length)];
    if (levels[s] >= MAX_LEVEL) continue;
    levels[s]++;
    if (pointsUsed(levels, slots) > BUDGET) levels[s]--;
  }
  return levels;
}

export { MAX_LEVEL, BUDGET, LEVEL_COST };
