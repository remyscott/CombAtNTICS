// Player settings, kept in localStorage.
//   settings.get('volume')            -> value (or the default)
//   settings.set('quality', 'low')    -> stores it and tells the listeners
//   settings.on('quality', fn)        -> fn(value, key) on every change; returns a function that unsubscribes
const KEY = 'combantics.settings';

export const DEFAULTS = {
  volume: 0.7,        // master volume, 0..1
  quality: 'high',    // 'high' | 'low'
  showFps: true,      // ping + fps readout in the HUD
};

const valid = {
  volume: (v) => typeof v === 'number' && v >= 0 && v <= 1,
  quality: (v) => v === 'high' || v === 'low',
  showFps: (v) => typeof v === 'boolean',
};

let values = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  for (const key of Object.keys(DEFAULTS)) if (valid[key](saved?.[key])) values[key] = saved[key];
} catch { /* unreadable or blocked storage: defaults */ }

const listeners = new Map();

export const settings = {
  get(key) { return values[key]; },
  set(key, value) {
    if (valid[key] && !valid[key](value)) return;
    if (values[key] === value) return;
    values[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* stays in memory */ }
    for (const fn of listeners.get(key) || []) fn(value, key);
  },
  on(key, fn) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => listeners.get(key).delete(fn);
  },
};
