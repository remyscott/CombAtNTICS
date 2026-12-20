// Action keys: which key drives which module. Plain data and pure functions, the same in the browser
// (public/js/keybinds.js) and in node (test/actionkeys.test.js).
//
// A player has a pool of ACTION_KEYS action keys (Action 1..4; the keys themselves are bindings, keybinds.js). The
// modules that need a key (not the passive ones: core ballast, Vampire Nanites) take them in slot order: the first
// such module gets Action 1, the second Action 2, and so on. No key belongs to a kind of module.
//
// The wire does not change for it: every module family still reads its own button bit (meta.btn, BTN in
// shared/constants.js), and the browser turns "Action n is held" into the bit of the module on Action n before the
// input is sent (keybinds.bitsFor). A build carries at most one module per family, so two modules never share a bit.
// The server, the bots and the browser's prediction see the same bits they always did.
//
// A rotation (an integer, kept per build in the browser) turns the assignment: with rotation r the module in keyed
// position i takes Action ((i + r) mod n), n being the number of modules that take a key. The cycle key adds one.
import { BTN } from './constants.js';

export const ACTION_KEYS = 4;
export const ROTATION_MAX = 7;          // stored rotations are 0..ROTATION_MAX (any build has fewer keyed modules)
export const ROTATIONS_MAX = 48;        // builds remembered at once (the oldest go first)

// The button bit a module part reads: its meta.btn, or the dash key's (ABILITY) for a module that names none. An
// active (meta.btn 'SLOT') reads the bit of the module slot it is in (`index`), ACT0 or ACT1.
export const moduleBit = (meta, index = 0) => (meta?.btn === 'SLOT' ? (index ? BTN.ACT1 : BTN.ACT0) : BTN[meta?.btn] || BTN.ABILITY);

// The modules of a build (their metas, in slot order; null or undefined for an empty slot) that take a key:
// [{ index (module slot), bit }], in slot order.
export function keyedModules(metas) {
  const out = [];
  (metas || []).forEach((meta, index) => { if (meta && meta.slot !== 'body' && meta.slot !== 'weapon' && !meta.passive) out.push({ index, bit: moduleBit(meta, index) }); });
  return out;
}

// Who sits on which action key: { actions, byModule }.
//   actions[n]   the module on Action n+1 ({ index, bit }) or null, ACTION_KEYS long (pool keys)
//   byModule     module slot index -> action number (0-based), for the keyed modules that got a key
// More keyed modules than keys: the ones whose turn lands past the pool get none.
export function assignActions(metas, rotation = 0, pool = ACTION_KEYS) {
  const keyed = keyedModules(metas), n = keyed.length;
  const actions = Array.from({ length: pool }, () => null), byModule = new Map();
  const r = n ? ((Math.trunc(rotation) % n) + n) % n : 0;
  keyed.forEach((m, i) => {
    const a = (i + r) % n;
    if (a < pool) { actions[a] = m; byModule.set(m.index, a); }
  });
  return { actions, byModule };
}

// The rotation after one press of the cycle key, for a build with `count` keyed modules (stays in 0..count-1).
export const nextRotation = (rotation, count) => (count > 1 ? (((Math.trunc(rotation) || 0) % count) + count + 1) % count : 0);

// Stored rotations ({ buildName: rotation }) as kept: names that are strings of at most 64 characters, rotations
// integers 1..ROTATION_MAX (0 is the default and is not stored), at most ROTATIONS_MAX of them (the last ones).
export function cleanRotations(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const keep = Object.entries(raw).filter(([k, v]) => typeof k === 'string' && k.length > 0 && k.length <= 64 && Number.isInteger(v) && v > 0 && v <= ROTATION_MAX);
  for (const [k, v] of keep.slice(-ROTATIONS_MAX)) out[k] = v;
  return out;
}
