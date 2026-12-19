// Player settings, kept in localStorage.
//   settings.get('volume')            -> value (or the default)
//   settings.set('quality', 'low')    -> stores it and tells the listeners
//   settings.on('quality', fn)        -> fn(value, key) on every change; returns a function that unsubscribes
// Keys: volume (0..1), quality ('high' | 'low' | 'minimal': flat shapes, render/flat.js), showFps (bool), hitboxes (bool: the scene outlines every collision shape),
// nearMiss (bool: the whizz of enemy rounds passing close, scene.js), killFx (bool: your kills' hit-stop, camera punch
// and screen pulse, scene.js and ui/hud.js; prefers-reduced-motion turns those off whatever this says), viewZoom
// (number: the arena's scroll-wheel zoom over its fitted view, VIEW_ZOOM.min..max, scene.js), perfRecord (bool: the
// developer's performance recorder, perfrec.js: a report of every run's frame drops, written out at its end).
const KEY = 'combantics.settings';
const VERSION = 2;
export const VIEW_ZOOM = { min: 0.7, max: 1.6 };

export const DEFAULTS = {
  volume: 0.7,        // master volume, 0..1
  quality: 'high',    // 'ultra' (render/bench.js turns it on where frames hold; ultrafx.js) | 'high' | 'low' | 'minimal'
  qualityPicked: false,   // the player chose the quality by hand: the benchmark leaves it alone
  ultraBench: null,   // what the benchmark last measured: { ok, hz, p95, at }
  showFps: false,     // ping + fps readout in the HUD
  hitboxes: false,    // draw collision shapes over the arena (read by scene.js)
  nearMiss: true,     // near-miss whizzes
  killFx: true,       // kill impact: hit-stop, camera punch, screen pulse
  viewZoom: 1,        // arena zoom over the fitted view (scroll wheel)
  perfRecord: false,  // developer: record each run's frame times and export a report (perfrec.js)
};

const valid = {
  volume: (v) => typeof v === 'number' && v >= 0 && v <= 1,
  quality: (v) => v === 'ultra' || v === 'high' || v === 'low' || v === 'minimal',
  qualityPicked: (v) => typeof v === 'boolean',
  ultraBench: (v) => v === null || (typeof v === 'object' && typeof v.ok === 'boolean'),
  showFps: (v) => typeof v === 'boolean',
  hitboxes: (v) => typeof v === 'boolean',
  nearMiss: (v) => typeof v === 'boolean',
  killFx: (v) => typeof v === 'boolean',
  viewZoom: (v) => typeof v === 'number' && v >= VIEW_ZOOM.min && v <= VIEW_ZOOM.max,
  perfRecord: (v) => typeof v === 'boolean',
};

let values = { ...DEFAULTS };
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  // Version 1 stored every key, so its showFps: true was the old default rather than a choice.
  if (saved.v !== VERSION) delete saved.showFps;
  for (const key of Object.keys(DEFAULTS)) if (valid[key](saved[key])) values[key] = saved[key];
} catch { /* unreadable or blocked storage: defaults */ }

const listeners = new Map();

export const settings = {
  get(key) { return values[key]; },
  set(key, value) {
    if (valid[key] && !valid[key](value)) return;
    if (values[key] === value) return;
    values[key] = value;
    try { localStorage.setItem(KEY, JSON.stringify({ v: VERSION, ...values })); } catch { /* stays in memory */ }
    for (const fn of [...(listeners.get(key) || [])]) {
      try { fn(value, key); } catch (e) { console.error(e); }
    }
  },
  on(key, fn) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    return () => listeners.get(key)?.delete(fn);
  },
};
