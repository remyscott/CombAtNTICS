// Customisable controls. Every action has three binding slots, each holding a key code (KeyboardEvent.code, e.g.
// 'KeyW', 'ArrowLeft', 'ShiftLeft') or a mouse button ('Mouse0' left, 'Mouse1' middle, 'Mouse2' right, 'Mouse3',
// 'Mouse4'), or null. Kept in localStorage; input.js and the HUD read from here.
//
//   keybinds.actions                  -> ACTIONS (id, label, group, bit | action | ui)
//   keybinds.get(id)                  -> [code|null, code|null, code|null]
//   keybinds.set(id, slot, code)      -> binds; a code may drive several actions at once (one key to jump and
//                                        steady the aim). Only the interface actions keep a key to themselves.
//   keybinds.clear(id, slot)
//   keybinds.reset()                  -> back to the defaults
//   keybinds.bitsFor(code)            -> the BTN bits a code drives (0 if none)
//   keybinds.uiActionFor(code)        -> 'chat' | 'scoreboard' | 'emote' | 'cycleActions' | null
//   keybinds.hint(id)                 -> short label for HUD key hints, e.g. "← / Z"
//   keybinds.label(code)              -> human label for one code, e.g. "Left mouse", "Shift", "Q"
//   keybinds.on(fn)                   -> fn() after any change; returns an unsubscribe function
//   keybinds.options                  -> OPTIONS (id, label, group): on/off choices about the controls, not keys
//   keybinds.option(id)               -> true | false
//   keybinds.setOption(id, on)
// Esc (menu) is fixed and cannot be rebound, so a player can never lock themselves out of the settings.
//
// Modules have no keys of their own. There is a pool of action keys (Action 1..4) and the modules of the mech being
// flown that need a key take them in slot order (shared/actionkeys.js); the cycle key turns that, per build.
//   keybinds.fit(metas, build, body)  -> the mech flown now: its module metas in slot order, its build's name, its body.
//                                        From then on Action n drives the button bit of the module on it.
//   keybinds.cycle()                  -> one press of the cycle key: every keyed module moves to the next action key
//                                        (wrapping), remembered for the build; returns the new { actions } or null
//   keybinds.moduleAction(index)      -> the action id ('action1'..) module slot `index` of the mech flown is on
//   keybinds.assign(metas, build, body) -> the same for any build (the hangar's list): action id or null per slot
import { BTN } from '/shared/constants.js';
import { ACTION_KEYS, assignActions, keyedModules, nextRotation, cleanRotations } from '/shared/actionkeys.js';

export const ACTION_IDS = Array.from({ length: ACTION_KEYS }, (_, i) => `action${i + 1}`);

export const ACTIONS = [
  { id: 'up', label: 'Move up', group: 'Movement', bit: BTN.UP },
  { id: 'left', label: 'Move left', group: 'Movement', bit: BTN.LEFT },
  { id: 'down', label: 'Move down', group: 'Movement', bit: BTN.DOWN },
  { id: 'right', label: 'Move right', group: 'Movement', bit: BTN.RIGHT },
  { id: 'jump', label: 'Jump', group: 'Movement', bit: BTN.JUMP },
  ...ACTION_IDS.map((id, i) => ({ id, label: `Action ${i + 1}`, group: 'Modules', action: i })),
  { id: 'cycleActions', label: 'Cycle module keys', group: 'Modules', ui: true },
  { id: 'fire1', label: 'Fire weapon 1', group: 'Weapons', bit: BTN.FIRE1 },
  { id: 'fire2', label: 'Fire weapon 2', group: 'Weapons', bit: BTN.FIRE2 },
  { id: 'reload', label: 'Reload guns', group: 'Weapons', bit: BTN.RELOAD },
  { id: 'spinCw', label: 'Spin sword clockwise', group: 'Weapons', bit: BTN.SPIN_CW },
  { id: 'spinCcw', label: 'Spin sword counter-clockwise', group: 'Weapons', bit: BTN.SPIN_CCW },
  { id: 'brake', label: 'Steady (brake sword, or slow aim + scope, and brake rover)', group: 'Weapons', bit: BTN.BRAKE },
  { id: 'overclock', label: 'Boost (hold): a rover\'s nitro, an energy gun\'s overdrive', group: 'Movement', bit: BTN.OVERCLOCK },
  { id: 'chat', label: 'Chat', group: 'Interface', ui: true },
  { id: 'scoreboard', label: 'Scoreboard (hold)', group: 'Interface', ui: true },
  { id: 'emote', label: 'Emotes', group: 'Interface', ui: true },
];

// A line under a group's heading in the controls editor.
export const GROUP_NOTES = {
  Modules: 'Your modules take the action keys in slot order; passive ones take none. The cycle key moves each module to the next key, and each build remembers it.',
};

// On/off choices shown in the controls editor under their group. swordMouse: holding a sword's fire button swings
// the blade to the cursor and holds it there (main.js sends it with the loadout as config.swordAim); the spin keys
// and the brake work either way, and win.
export const OPTIONS = [
  { id: 'swordMouse', label: 'Hold fire: sword swings to the cursor', group: 'Weapons', on: true },
];

export const DEFAULTS = {
  up: ['KeyW', null], left: ['KeyA', null], down: ['KeyS', null], right: ['KeyD', null],
  jump: ['KeyW', null], reload: ['KeyR', null],
  action1: ['ShiftLeft', 'ShiftRight'], action2: ['KeyF', null], action3: ['KeyV', null], action4: ['KeyQ', null],
  cycleActions: ['KeyN', null],
  fire1: ['Mouse0', null], fire2: ['Mouse2', null],
  spinCw: ['ArrowRight', 'KeyE'], spinCcw: ['ArrowLeft', 'KeyZ'], brake: ['Space', 'ArrowDown'],
  overclock: ['KeyX', null],
  chat: ['Enter', null], scoreboard: ['Tab', null], emote: ['KeyT', null],
};

const KEY = 'combantics.keybinds';
const OPT_KEY = 'combantics.controlOptions';   // { id: true | false }
const ROT_KEY = 'combantics.moduleKeys';   // { v: 1, rot: { buildName: rotation } } (shared/actionkeys.js cleanRotations)
// 2: Space is the steady key and W jumps (it was Space to jump). 3: the action keys replace the module keys.
const VERSION = 3;
const SLOTS = 3;
const RESERVED = new Set(['Escape']);
const byId = new Map(ACTIONS.map((a) => [a.id, a]));

// Version 3. The module keys before it (one per family) are gone; the action keys take Shift, F, V and Q. Q was the
// sword's second counter-clockwise key (it moves to Z) and F its third steady key (dropped).
const OLD_MODULE_ACTIONS = ['dash', 'shield', 'repair', 'grapple', 'brace', 'magnet', 'burn'];
const MOVED = { KeyQ: { id: 'spinCcw', to: 'KeyZ' }, KeyF: { id: 'brake', to: null } };
// An action key whose default the player had already put to another use gets one of their old module keys, or else
// the first of these that is free.
const FALLBACK = ['KeyC', 'KeyG', 'KeyB', 'KeyT', 'KeyH', 'KeyY', 'KeyU', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];

/**
 * Bindings saved before version 3, already read into `out` (every action of today; the action keys and the cycle key
 * at their defaults), moved to the action keys without two actions on one key and without an action key left unbound.
 * `saved` is the stored object. Exported for the tests.
 */
export function migrateActionKeys(out, saved) {
  const oldKeys = OLD_MODULE_ACTIONS.flatMap((id) => (Array.isArray(saved[id]) ? saved[id] : [])).filter((c) => typeof c === 'string' && !RESERVED.has(c));
  const pool = new Set([...ACTION_IDS, 'cycleActions']);
  const othersHold = (code) => ACTIONS.some((a) => !pool.has(a.id) && out[a.id].includes(code));
  // The defaults the action keys take over, moved off where version 2 had them.
  for (const [code, { id, to }] of Object.entries(MOVED)) {
    const i = out[id].indexOf(code);
    if (i < 0) continue;
    out[id][i] = null;
    if (to && !othersHold(to)) out[id][i] = to;
  }
  // Any other action still on one of them is the player's own choice: it keeps the key, and the action key looks
  // elsewhere.
  const used = new Set();
  for (const id of [...ACTION_IDS, 'cycleActions']) {
    out[id] = out[id].map((c) => (c && !othersHold(c) && !used.has(c) ? c : null));
    if (id !== 'cycleActions' && !out[id].some(Boolean)) {
      const pick = [...oldKeys, ...FALLBACK].find((c) => !othersHold(c) && !used.has(c));
      if (pick) out[id][0] = pick;
    }
    for (const c of out[id]) if (c) used.add(c);
  }
  return out;
}

// A body may want other defaults. The Spider Monkey jumps with Shift (the Action 1 keys), so W is up alone and WASD
// all scramble, and its modules start at Action 2. Only while jump is still on its own default: a key the player
// chose for jump wins, and then the modules keep Action 1.
const BODY_JUMP = { spiderLegs: ['ShiftLeft', 'ShiftRight', null] };
const jumpUntouched = () => (binds.jump || []).every((c, i) => c === (DEFAULTS.jump[i] ?? null));
const bodyJump = (body) => (BODY_JUMP[body] && jumpUntouched() ? BODY_JUMP[body] : null);
function bindsFor(id, body) {
  return (id === 'jump' && bodyJump(body)) || binds[id] || [];
}
// Who sits on which action key, for a body: with its jump on Action 1, the modules take the keys after it.
function assignFor(metas, rotation, body) {
  if (!bodyJump(body)) return assignActions(metas, rotation);
  const a = assignActions(metas, rotation, ACTION_KEYS - 1);
  return { actions: [null, ...a.actions], byModule: new Map([...a.byModule].map(([k, v]) => [k, v + 1])) };
}

let binds = load();
let opts = loadOptions();
let bitMap = new Map(), uiMap = new Map();
// The mech flown now (fit): its module metas, its build's name, and who sits on which action key.
let live = { metas: [], build: null, body: null, actions: Array(ACTION_KEYS).fill(null), byModule: new Map() };
let rotations = loadRotations();
const sessionRot = new Map();   // rotations of builds with no name (kept until the page closes)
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
      for (const a of ACTIONS) while (out[a.id].length < SLOTS) out[a.id].push(null);
      // Saved before the fire actions existed, when the mouse buttons spun the sword: hand them to the guns.
      if (!('fire1' in saved)) {
        for (const id of ['spinCw', 'spinCcw']) out[id] = out[id].map((c) => (c === 'Mouse0' || c === 'Mouse2' ? null : c));
        out.fire1 = [...DEFAULTS.fire1, null]; out.fire2 = [...DEFAULTS.fire2, null];
      }
      // Saved when Space jumped: if those two were still as they came, move them to the new defaults.
      if (!(saved._v >= 2) && out.jump.filter(Boolean).join() === 'Space' && !out.brake.includes('Space')) {
        out.jump = [...DEFAULTS.jump, null];
        const free = out.brake.indexOf(null);
        if (free >= 0) out.brake[free] = 'Space'; else out.brake = [...DEFAULTS.brake, null];
      }
      // Saved before the action keys: the module keys become the action keys.
      if (!('action1' in saved)) migrateActionKeys(out, saved);
    }
  } catch { /* unreadable storage: defaults */ }
  for (const a of ACTIONS) while (out[a.id].length < SLOTS) out[a.id].push(null);
  return out;
}

function loadOptions() {
  const out = Object.fromEntries(OPTIONS.map((o) => [o.id, o.on]));
  try {
    const saved = JSON.parse(localStorage.getItem(OPT_KEY) || 'null');
    if (saved && typeof saved === 'object') for (const o of OPTIONS) if (typeof saved[o.id] === 'boolean') out[o.id] = saved[o.id];
  } catch { /* unreadable storage: defaults */ }
  return out;
}

function loadRotations() {
  try { return cleanRotations(JSON.parse(localStorage.getItem(ROT_KEY) || 'null')?.rot); } catch { return {}; }
}
const rotationOf = (build) => (build ? rotations[build] ?? 0 : sessionRot.get('') ?? 0);
function setRotation(build, r) {
  if (!build) { sessionRot.set('', r); return; }
  const next = { ...rotations };
  delete next[build];          // re-added last: the most recently changed build is the last one dropped
  if (r) next[build] = r;
  rotations = cleanRotations(next);
  try { localStorage.setItem(ROT_KEY, JSON.stringify({ v: 1, rot: rotations })); } catch { /* stays in memory */ }
}

function refit() {
  const a = assignFor(live.metas, rotationOf(live.build), live.body);
  live.actions = a.actions; live.byModule = a.byModule;
}

function rebuild() {
  bitMap = new Map(); uiMap = new Map();
  for (const a of ACTIONS) for (const code of bindsFor(a.id, live.body)) {
    if (!code) continue;
    if (a.ui) uiMap.set(code, a.id);
    else {
      const bit = a.action != null ? live.actions[a.action]?.bit || 0 : a.bit;
      if (bit) bitMap.set(code, (bitMap.get(code) || 0) | bit);
    }
  }
}

function changed() {
  rebuild();
  for (const fn of listeners) { try { fn(); } catch (err) { console.error(err); } }
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ ...binds, _v: VERSION })); } catch { /* stays in memory */ }
  changed();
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
  groupNotes: GROUP_NOTES,
  // (body: whose defaults to show; the mech flown by default.)
  get(id, body = live.body) { return [...bindsFor(id, body)]; },
  set(id, slot, code) {
    if (!byId.has(id) || slot < 0 || slot >= SLOTS || !code || RESERVED.has(code)) return false;
    // The same key twice on one action is once. An interface key (chat, scoreboard, cycle) does that one thing only.
    const ui = byId.get(id).ui;
    for (const a of ACTIONS) if (a.id === id || ui || a.ui) binds[a.id] = binds[a.id].map((c) => (c === code ? null : c));
    binds[id][slot] = code;
    save();
    return true;
  },
  clear(id, slot) { if (binds[id]) { binds[id][slot] = null; save(); } },
  reset() {
    try { localStorage.removeItem(KEY); localStorage.removeItem(OPT_KEY); } catch { /* nothing stored */ }
    binds = load();
    opts = loadOptions();
    save();
  },
  options: OPTIONS,
  option(id) { return !!opts[id]; },
  setOption(id, on) {
    if (!(id in opts) || opts[id] === !!on) return;
    opts[id] = !!on;
    try { localStorage.setItem(OPT_KEY, JSON.stringify(opts)); } catch { /* stays in memory */ }
    changed();
  },
  bitsFor(code) { return bitMap.get(code) || 0; },
  uiActionFor(code) { return uiMap.get(code) || null; },
  label,
  // The other actions a code also drives, for the editor to say so.
  sharedWith(id, code) { return ACTIONS.filter((a) => a.id !== id && binds[a.id].includes(code)); },
  hint(id) { return bindsFor(id, live.body).filter(Boolean).slice(0, 2).map((c) => SHORT[c] || label(c)).join(' / '); },
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  // ---- the action keys ----
  fit(metas, build = null, body = null) {
    live.metas = Array.isArray(metas) ? [...metas] : [];
    live.build = typeof build === 'string' && build ? build : null;
    live.body = typeof body === 'string' && body ? body : null;
    refit();
    changed();
  },
  cycle() {
    const n = keyedModules(live.metas).length;
    if (n < 2) return null;
    setRotation(live.build, nextRotation(rotationOf(live.build), n));
    refit();
    changed();
    return { actions: [...live.actions] };
  },
  moduleAction(index) { const a = live.byModule.get(index); return a == null ? null : ACTION_IDS[a]; },
  assign(metas, build = null, body = null) {
    const { byModule } = assignFor(metas, rotationOf(typeof build === 'string' && build ? build : null), body);
    return (metas || []).map((_, i) => (byModule.has(i) ? ACTION_IDS[byModule.get(i)] : null));
  },
  rotation(build = null) { return rotationOf(typeof build === 'string' && build ? build : null); },
};
