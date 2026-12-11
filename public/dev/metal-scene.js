// Runs the real public/js/scene.js (the integrator) against a mock GameClient on the foundry map, to prove the
// renderer API exactly as scene.js uses it. Same serving setup as metal-demo.html.
import { startScene } from '../js/scene.js';
import { foundry } from '/shared/maps.js';
import { KINDS, scaleShape } from '/shared/kinds.js';
import '/shared/parts/weapons/sword.js';
import '/shared/parts/bodies/ball.js';
import '/shared/parts/weapons/boltgun.js';

const listeners = {};
const views = new Map();
let nextId = 1;
const client = {
  on(t, f) { (listeners[t] ||= []).push(f); },
  off(t, f) { listeners[t] = (listeners[t] || []).filter((g) => g !== f); },
  emit(t, ev) { for (const f of listeners[t] || []) f(ev); },
  views,
  players: new Map([[1, { pid: 1, name: 'You', color: 0x4ad8ff }], [2, { pid: 2, name: 'Rival', color: 0xff5a3a }]]),
  me: { pid: 1 },
  focus: { x: 40, y: 40 },
  map: foundry,
  sim: { shapesOf: (kind, scale) => kind.shapes.map((s) => scaleShape(s, scale)) },
  input: null, onViewAdd: null, onViewRemove: null,
  update(now) { step(now / 1000); },
};

function add(name, x, y, extra = {}) {
  const view = { id: nextId++, kind: KINDS[name], x, y, a: 0, ready: true, hitAt: 0, mat: null, scale: 1, core: false, mechPid: 0, ...extra };
  views.set(view.id, view);
  client.onViewAdd?.(view);
  return view;
}

const crates = [];
for (let r = 0; r < 3; r++) for (let c = 0; c < 3 - (r % 2); c++) crates.push(add('crate', 18 + c * 1.6 + (r % 2) * 0.8, 60 - 0.8 - r * 1.58));
for (const [x, y] of [[30, 41], [42, 19], [8, 60]]) add('barrel', x, y - 0.62);
add('girder', 34, 18.7);
const spinner = add('spinner', 60, 22);
const mechs = [
  { core: add('ballCore', 40, 39.7, { core: true, mechPid: 1, mat: 'titanium' }), sword: add('sword', 40, 39.7), x: 40, y: 39.7 },
  { core: add('ballCore', 48, 39.7, { core: true, mechPid: 2, mat: 'steel' }), sword: add('sword', 48, 39.7), x: 48, y: 39.7 },
];
const bolts = [];
let spawned = 0, removed = 0, t0 = null;

function step(t) {
  if (t0 === null) t0 = t;
  const s = t - t0;
  spinner.a = s * 1.1;
  mechs.forEach((m, k) => {
    m.core.x = m.sword.x = m.x + Math.sin(s * 0.7 + k * 2) * 2.5;
    m.core.y = m.sword.y = m.y;
    m.sword.a = s * (k ? -2.4 : 1.8);
    if (Math.floor(s / 1.3) !== m.lastHit) { m.lastHit = Math.floor(s / 1.3); m.core.hitAt = performance.now(); }
  });
  client.focus.x = mechs[0].core.x; client.focus.y = mechs[0].core.y;
  // Projectile churn through onViewAdd / onViewRemove (railgun slugs have a glow).
  if (bolts.length < 12 && Math.random() < 0.2) {
    const v = add('bolt', 30, 34 + Math.random() * 8);
    v.vx = 30; bolts.push(v); spawned++;
  }
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i];
    b.x += b.vx / 60;
    if (b.x > 70) { views.delete(b.id); client.onViewRemove?.(b); bolts.splice(i, 1); removed++; }
  }
  window.__churn = { spawned, removed, live: bolts.length };
}

const handle = startScene(client, document.getElementById('game'), { quality: new URLSearchParams(location.search).get('quality') || 'high' });
setTimeout(() => {
  client.emit('fx', { t: 'hit', x: 44, y: 39.5, d: 12, vol: 1, pid: 2, by: 1 });
  client.emit('fx', { t: 'boom', x: 52, y: 41, r: 3, vol: 1 });
}, 1200);
window.__handle = handle;
window.__ready = true;
