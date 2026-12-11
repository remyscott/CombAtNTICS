// Short key labels for hints, always derived from the live bindings in keybinds.js.
import { keybinds } from '../keybinds.js';

const MOUSE_SHORT = { Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5' };

// One code -> a compact label ("Q", "←", "Shift", "LMB").
export const shortKey = (code) => (code ? MOUSE_SHORT[code] || keybinds.label(code) : '');

// Every bound code of an action, in slot order.
export const codesOf = (id) => keybinds.get(id).filter(Boolean);

// The first bound key of an action ('' when unbound).
export const firstKey = (id) => shortKey(codesOf(id)[0]);

// Two opposed actions as pairs per slot, e.g. spinCcw + spinCw -> [["←", "→"], ["Q", "E"], ["LMB", "RMB"]].
export function pairs(a, b) {
  const A = keybinds.get(a), B = keybinds.get(b), out = [];
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    const pair = [A[i], B[i]].filter(Boolean).map(shortKey);
    if (pair.length) out.push(pair);
  }
  return out;
}

// The sword's HUD hint: the first two pairs, "← → / Q E".
export const swordHint = () => pairs('spinCcw', 'spinCw').slice(0, 2).map((p) => p.join(' ')).join(' / ');
