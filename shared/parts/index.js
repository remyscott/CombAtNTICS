// The part registry. Listing a part here is all it takes to make it selectable, buildable and bot-usable.
// Order matters only for display in the hangar.
import { MATERIALS } from '../materials.js';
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

export const DEFAULT_LOADOUT = { body: 'hover', material: 'steel', module: 'dash', weapons: ['sword', 'none'] };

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
  return out;
}

export function randomLoadout(rand = Math.random) {
  const one = (list) => list[Math.floor(rand() * list.length)].id;
  return normalizeLoadout({
    body: one(CATALOG.bodies), material: one(CATALOG.materials),
    module: rand() < 0.75 ? one(CATALOG.modules) : 'none',
    weapons: [one(CATALOG.weapons), 'none'],
  });
}
