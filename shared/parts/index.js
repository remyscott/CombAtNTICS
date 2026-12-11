// The part registry. Listing a part here is all it takes to make it selectable, buildable and bot-usable.
// Order matters only for display in the hangar.
import { MATERIALS } from '../materials.js';
import { Hover } from './bodies/hover.js';
import { Walker } from './bodies/walker.js';
import { Ball } from './bodies/ball.js';
import { Thruster } from './bodies/thruster.js';
import { Rover } from './bodies/rover.js';
import { Dash } from './modules/dash.js';
import { Pulse } from './modules/pulse.js';
import { Afterburner } from './modules/afterburner.js';
import { Shield } from './modules/shield.js';
import { Magnet } from './modules/magnet.js';
import { Grapple } from './modules/grapple.js';
import { Sword } from './weapons/sword.js';
import { Greatsword } from './weapons/greatsword.js';
import { Axe } from './weapons/axe.js';
import { Scythe } from './weapons/scythe.js';
import { Flail } from './weapons/flail.js';
import { Ram } from './weapons/ram.js';
import { BoltGun } from './weapons/boltgun.js';
import { Railgun } from './weapons/railgun.js';
import { Shuriken } from './weapons/shuriken.js';
import { Sticky } from './weapons/sticky.js';
import { Mines } from './weapons/mines.js';

const ALL = [
  // bodies
  Hover, Walker, Ball, Thruster, Rover,
  // modules
  Dash, Pulse, Afterburner, Shield, Magnet, Grapple,
  // weapons
  Sword, Greatsword, Axe, Scythe, Flail, Ram, BoltGun, Railgun, Shuriken, Sticky, Mines,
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

export const DEFAULT_LOADOUT = { body: 'hover', material: 'steel', module: 'dash', weapons: ['sword', 'boltgun'] };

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
  const first = one(CATALOG.weapons);
  let second = rand() < 0.75 ? one(CATALOG.weapons) : 'none';
  // Two of the same weapon is legal but dull, and a mech with nothing but mines cannot fight: reroll once.
  if (second === first) second = one(CATALOG.weapons);
  if (second === first) second = 'none';
  const weapons = first === 'mines' && second === 'none' ? [first, 'boltgun'] : [first, second];
  return normalizeLoadout({ body: one(CATALOG.bodies), material: one(CATALOG.materials), module: one(CATALOG.modules), weapons });
}
