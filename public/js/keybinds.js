// Customisable controls. Every action has two binding slots, each holding a key code (KeyboardEvent.code, e.g.
// 'KeyW', 'ArrowLeft', 'ShiftLeft') or a mouse button ('Mouse0' left, 'Mouse1' middle, 'Mouse2' right, 'Mouse3',
// 'Mouse4'), or null. Kept in localStorage; input.js and the HUD read from here.
//
//   keybinds.actions                  -> ACTIONS (id, label, group, bit | ui)
//   keybinds.get(id)                  -> [code|null, code|null]
//   keybinds.set(id, slot, code)      -> binds; a code may drive several actions at once (one key to dash and
//                                        raise the shield). Only the interface actions keep a key to themselves.
//   keybinds.clear(id, slot)
//   keybinds.reset()                  -> back to the defaults
//   keybinds.bitsFor(code)            -> the BTN bits a code drives (0 if none)
//   keybinds.uiActionFor(code)        -> 'chat' | 'scoreboard' | null
//   keybinds.hint(id)                 -> short label for HUD key hints, e.g. "← / Q"
//   keybinds.label(code)              -> human label for one code, e.g. "Left mouse", "Shift", "Q"
//   keybinds.on(fn)                   -> fn() after any change; returns an unsubscribe function
// Esc (menu) is fixed and cannot be rebound, so a player can never lock themselves out of the settings.
import { BTN } from '/shared/constants.js';

export const ACTIONS = [
  { id: 'up', label: 'Move up', group: 'Movement', bit: BTN.UP },
  { id: 'left', label: 'Move left', group: 'Movement', bit: BTN.LEFT },
  { id: 'down', label: 'Move down', group: 'Movement', bit: BTN.DOWN },
  { id: 'right', label: 'Move right', group: 'Movement', bit: BTN.RIGHT },
  { id: 'jump', label: 'Jump', group: 'Movement', bit: BTN.JUMP },
  { id: 'dash', label: 'Dash', group: 'Modules', bit: BTN.ABILITY },
  { id: 'shield', label: 'Shield generator on / off', group: 'Modules', bit: BTN.SHIELD },
  { id: 'repair', label: 'Repair nanobots on / off', group: 'Modules', bit: BTN.REPAIR },
  { id: 'grapple', label: 'Grappling hook (hold to reel, tap to let go)', group: 'Modules', bit: BTN.GRAPPLE },
  { id: 'brace', label: 'Brace the Aegis Plate (hold)', group: 'Modules', bit: BTN.BRACE },
  { id: 'magnet', label: 'Electromagnet (hold)', group: 'Modules', bit: BTN.MAGNET },
  { id: 'burn', label: 'Rocket booster (hold)', group: 'Modules', bit: BTN.BURN },
  { id: 'fire1', label: 'Fire weapon 1', group: 'Weapons', bit: BTN.FIRE1 },
  { id: 'fire2', label: 'Fire weapon 2', group: 'Weapons', bit: BTN.FIRE2 },
  { id: 'reload', label: 'Reload guns', group: 'Weapons', bit: BTN.RELOAD },
  { id: 'spinCw', label: 'Spin sword clockwise', group: 'Weapons', bit: BTN.SPIN_CW },
  { id: 'spinCcw', label: 'Spin sword counter-clockwise', group: 'Weapons', bit: BTN.SPIN_CCW },
  { id: 'brake', label: 'Steady (brake sword, or slow aim + scope)', group: 'Weapons', bit: BTN.BRAKE },
  { id: 'overclock', label: 'Boost (hold): a rover\'s nitro', group: 'Movement', bit: BTN.OVERCLOCK },
  { id: 'chat', label: 'Chat', group: 'Interface', ui: true },
  { id: 'scoreboard', label: 'Scoreboard (hold)', group: 'Interface', ui: true },
];

export const DEFAULTS = {
  up: ['KeyW', null], left: ['KeyA', null], down: ['KeyS', null], right: ['KeyD', null],
  jump: ['KeyW', null], dash: ['ShiftLeft', 'ShiftRight'], shield: ['KeyC', null], repair: ['KeyV', null], reload: ['KeyR', null],
  grapple: ['KeyG', null], brace: ['KeyT', null], magnet: ['KeyB', null], burn: ['KeyH', null],
  fire1: ['Mouse0', null], fire2: ['Mouse2', null],
  spinCw: ['ArrowRight', 'KeyE'], spinCcw: ['ArrowLeft', 'KeyQ'], brake: ['Space', 'ArrowDown', 'KeyF'],
  overclock: ['KeyX', null],
  chat: ['Enter', null], scoreboard: ['Tab', null],
};

// The keybind action that drives a module, by the BTN name in its meta.btn (no meta.btn: the dash key).
export const MODULE_ACTION = { ABILITY: 'dash', SHIELD: 'shield', REPAIR: 'repair', GRAPPLE: 'grapple', BRACE: 'brace', MAGNET: 'magnet', BURN: 'burn' };

const ADDED = ['grapple', 'brace', 'magnet', 'burn'];   // actions newer than many saved bindings

const KEY = 'combantics.keybinds';
const VERSION = 2;   // 2: Space is the steady key and W jumps (it was Space to jump)
const SLOTS = 3;
const RESERVED = new Set(['Escape']);
const byId = new Map(ACTIONS.map((a) => [a.id, a]));

let binds = load();
let bitMap = new Map(), uiMap = new Map();
rebuild();
const listeners = new Set();

function load() {
  const out = {};
  for (const a of ACTIONS) out[a.id] = [...DEFAULTS[a.id]];
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && typeof saved === 'object') {
      for (const a of ACTIONS) {
        const v = saved[a.id];
        if (Array.isArray(v)) out[a.id] = Array.from({ length: SLOTS }, (_, i) => (typeof v[i] === 'string' && !RESERVED.has(v[i]) ? v[i] : null));
      }
      // Saved before the fire actions existed, when the mouse buttons spun the sword: hand them to the guns.
      if (!('fire1' in saved)) {
        for (const id of ['spinCw', 'spinCcw']) out[id] = out[id].map((c) => (c === 'Mouse0' || c === 'Mouse2' ? null : c));
        out.fire1 = [...DEFAULTS.fire1]; out.fire2 = [...DEFAULTS.fire2];
      }
      // Saved when Space jumped: if those two were still as they came, move them to the new defaults.
      if (saved._v !== VERSION && out.jump.filter(Boolean).join() === 'Space' && !out.brake.includes('Space')) {
        out.jump = [...DEFAULTS.jump];
        const free = out.brake.indexOf(null);
        if (free >= 0) out.brake[free] = 'Space'; else out.brake = [...DEFAULTS.brake];
      }
      // Module keys added since this was saved come with their defaults, less any key the player has put to another use.
      const taken = new Set(ACTIONS.filter((a) => a.id in saved).flatMap((a) => out[a.id]).filter(Boolean));
      for (const id of ADDED) if (!(id in saved)) out[id] = out[id].map((c) => (c && taken.has(c) ? null : c));
    }
  } catch { /* unreadable storage: defaults */ }
  for (const a of ACTIONS) while (out[a.id].length < SLOTS) out[a.id].push(null);
  return out;
}

function rebuild() {
  bitMap = new Map(); uiMap = new Map();
  for (const a of ACTIONS) for (const code of binds[a.id]) {
    if (!code) continue;
    if (a.ui) uiMap.set(code, a.id);
    else bitMap.set(code, (bitMap.get(code) || 0) | a.bit);
  }
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ ...binds, _v: VERSION })); } catch { /* stays in memory */ }
  rebuild();
  for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } }
}

const NAMES = {
  Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Space: 'Space', Enter: 'Enter', Tab: 'Tab',
  ShiftLeft: 'Shift', ShiftRight: 'Right Shift', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl',
  AltLeft: 'Alt', AltRight: 'Right Alt', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', CapsLock: 'Caps Lock',
  Backspace: 'Backspace',
};
const SHORT = { Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5', ShiftRight: 'RShift' };

function label(code) {
  if (!code) return '';
  if (NAMES[code]) return NAMES[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return 'Num ' + code.slice(6);
  return code;
}

export const keybinds = {
  actions: ACTIONS,
  slots: SLOTS,
  get(id) { return [...(binds[id] || [])]; },
  set(id, slot, code) {
    if (!byId.has(id) || slot < 0 || slot >= SLOTS || !code || RESERVED.has(code)) return false;
    // The same key twice on one action is once. An interface key (chat, scoreboard) does that one thing only.
    const ui = byId.get(id).ui;
    for (const a of ACTIONS) if (a.id === id || ui || a.ui) binds[a.id] = binds[a.id].map((c) => (c === code ? null : c));
    binds[id][slot] = code;
    save();
    return true;
  },
  clear(id, slot) { if (binds[id]) { binds[id][slot] = null; save(); } },
  reset() {
    try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
    binds = load();
    save();
  },
  bitsFor(code) { return bitMap.get(code) || 0; },
  uiActionFor(code) { return uiMap.get(code) || null; },
  label,
  // The other actions a code also drives, for the editor to say so.
  sharedWith(id, code) { return ACTIONS.filter((a) => a.id !== id && binds[a.id].includes(code)); },
  hint(id) { return (binds[id] || []).filter(Boolean).slice(0, 2).map((c) => SHORT[c] || label(c)).join(' / '); },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
