// What the browser draws that only the Mossrock has (shared/biomes/README.md):
//   the great roots   the strip gives them as rock (shared/biomes/mossrock.js rootOf): here the same cells are laid over
//                     with bark, exactly as the ground is cut, and strands are wound along every limb and the trunk
//   a stalactite      a crack opens across its neck as it trembles, and grit runs from it, until it comes away
//   breaking          pale chips and dust where one lands; splinters from a stump that has let its load go
import { N, pass } from '/shared/drift.js';
import { LIVE } from '/shared/driftmap.js';
import { rootOf, inRoot, limbY, limbR, trunkX, trunkR, ROOT_SPAN, ROOT_REACH } from '/shared/biomes/mossrock.js';
import { TREMBLE } from '/shared/biomes/mossrock.parts.js';
import { clipPoly, finishJobs } from '../terrain.js';
import { FX_TEX } from '../fx.js';

const CELL = 1.5;
const BARK = { metal: 'basalt', tint: 0x6a4e34, rust: 0.2, moss: 0.35, under: 'roots' }, STRAND = { metal: 'concrete', tint: 0x7d5f40, rust: 0.3 };
const BAKE_MS = 3;          // a frame, at most, baking the bark's tiles before the first root is laid
const CRACK = [[-0.62, 0.3], [-0.34, 0.16], [-0.1, 0.4], [0.16, 0.2], [0.36, 0.42], [0.6, 0.26]];   // across the neck, m from its root

export default function create({ scene, metal, PPM, DEPTH, quality, still, part, things }) {
  const laid = new Map();   // which root, and between which squares -> its bark
  let map = null, shown = true, jobs = null, todo = [];
  const g = scene.add.graphics().setDepth(DEPTH.prop + 1), cracks = [];
  const dust = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedY: { min: 10, max: 60 }, speedX: { min: -35, max: 35 }, lifespan: { min: 500, max: 1100 }, scale: { start: 0.25, end: 1 }, alpha: { start: 0.4, end: 0 }, tint: 0xb9ad94 }, DEPTH.prop + 2);
  const chips = (tint) => part(FX_TEX.bar, { speed: { min: 60, max: 260 }, angle: { min: 200, max: 340 }, gravityY: 760, rotate: { min: 0, max: 360 }, lifespan: { min: 350, max: 800 }, scale: { start: 0.45, end: 0.2 }, alpha: { start: 1, end: 0.6 }, tint }, DEPTH.prop + 2);
  const stone = chips([0xe2d8bc, 0xb5a888]), wood = chips([0xd9b078, 0x7d5330]);
  const grit = part(FX_TEX.ember, { speedY: { min: 60, max: 140 }, speedX: { min: -10, max: 10 }, gravityY: 700, lifespan: { min: 400, max: 800 }, scale: { min: 0.08, max: 0.16 }, alpha: { start: 1, end: 0.3 }, tint: 0xd8ccb0 }, DEPTH.prop + 2);
  for (const e of [dust, stone, wood, grit]) e.maxAliveParticles = 60;

  // (what the ground's shaping fills a corner between two of its cells with is root too)
  const webbed = (r, x, y) => pass(map.drift.strip.cell(x, y)) && (inRoot(r, x - 1, y) || inRoot(r, x + 1, y) || inRoot(r, x, y - 1) || inRoot(r, x, y + 1));
  // The root's own cells of the ground, as polygons, between the columns [xa, xb).
  function barkOf(r, xa, xb) {
    const cells = new Map(), out = [], H = map.drift.strip.H;
    for (const s of map.solids) {
      if (!s.pts || s.frame || s.bulkhead || s.oneWay) continue;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [x, y] of s.pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const ca = Math.max(xa, Math.floor(x0 / CELL + 1e-6)), cb = Math.min(xb - 1, Math.ceil(x1 / CELL - 1e-6) - 1);
      for (let x = ca; x <= cb; x++) for (let y = Math.max(0, Math.floor(y0 / CELL + 1e-6)); y <= Math.min(H - 1, Math.ceil(y1 / CELL - 1e-6) - 1); y++) {
        const key = y * 1e6 + x;
        let is = cells.get(key); if (is === undefined) cells.set(key, is = inRoot(r, x, y) || webbed(r, x, y));
        if (!is) continue;
        const q = clipPoly(s.pts, x * CELL, y * CELL, (x + 1) * CELL, (y + 1) * CELL).filter((b, i, all) => { const a = all[(i + 1) % all.length]; return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 1e-6; });
        // (points along a side are the weld's: without them, neighbouring cells share whole sides and show no seam)
        const p = q.filter((b, i) => { const a = q[(i + q.length - 1) % q.length], c = q[(i + 1) % q.length]; return Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-6; });
        if (p.length >= 3) out.push(p);
      }
    }
    return out;
  }
  // A strand wound along a line: at(t) gives its middle and half its width there, in cells, for t from `from` to `to`;
  // `up` for a line that runs downward rather than across.
  function strand(out, at, from, to, xa, xb, up) {
    let was = null;
    for (let t = from; t <= to; t += 0.9) {
      const [x, y, w] = at(t), now = up ? [[x - w, y], [x + w, y]] : [[x, y - w], [x, y + w]];
      if (was && Math.min(was[0][0], now[0][0]) >= xa && Math.max(was[1][0], now[1][0]) <= xb) {
        const q = up ? [was[0], was[1], now[1], now[0]] : [was[0], now[0], now[1], was[1]];
        out.push(q.map(([a, b]) => [a * CELL, b * CELL]));
      }
      was = now;
    }
  }
  function strandsOf(r, xa, xb) {
    const out = [];
    for (const turn of [0, 2.1, 4.2]) {
      strand(out, (y) => { const w = trunkR(r, y); return [trunkX(r, y) + Math.sin(y * 0.33 + turn) * w * 0.55, y, 0.12 + w * 0.06]; }, 0.2, r.tap - 1, xa, xb, true);
      for (const l of r.limbs) {
        if (l.d0 && turn) continue;
        strand(out, (d) => { const w = limbR(l, d); return [r.cx + l.side * d, limbY(l, d) + Math.sin(d * 0.55 + turn) * w * 0.5, 0.1 + w * 0.07]; }, l.d0 + 0.5, l.d0 + l.len - 0.8, xa, xb, false);
      }
    }
    return out;
  }
  const drop = (key) => { laid.get(key)?.destroy(); laid.delete(key); };

  return {
    stand(m) {
      const s = m.drift.strip, k0 = m.drift.k0, x0 = k0 * N, x1 = (k0 + LIVE) * N, want = new Map();
      map = m;
      for (let i = Math.floor(k0 / ROOT_SPAN); i * ROOT_SPAN < k0 + LIVE; i++) {
        const r = rootOf(i, s);
        if (!r) continue;
        const xa = Math.max(x0, r.cx - ROOT_REACH), xb = Math.min(x1, r.cx + ROOT_REACH + 1);
        if (xb > xa) want.set([s.seed, s.height, i, xa, xb].join(), [r, xa, xb]);
      }
      // a root that has only been cut shorter by the window's edge keeps its old bark until the new is laid
      todo = [...want].filter(([key]) => !laid.has(key));
      for (const key of [...laid.keys()]) if (!want.has(key)) { const mine = key.split(',').slice(0, 3).join(); if (!todo.some(([k]) => k.startsWith(mine + ','))) drop(key); }
    },
    event(ev) {
      const n = quality() < 0.6 ? 0.5 : 1, x = ev.x * PPM, y = ev.y * PPM;
      if (ev.k === 'crack') {
        if (cracks.length < 12) cracks.push({ x: ev.x, y: ev.y, t: 0, grit: 0 });
        dust.emitParticleAt(x, y + 8, Math.ceil(4 * n));
      } else if (ev.k === 'shatter') {
        stone.emitParticleAt(x, y, Math.ceil(14 * n * (ev.s || 1))); dust.emitParticleAt(x, y, Math.ceil(7 * n));
      } else if (ev.k === 'loose') {
        wood.emitParticleAt(x, y - 0.6 * PPM, Math.ceil(12 * n)); dust.emitParticleAt(x, y, Math.ceil(3 * n));
      }
    },
    update(now, dt) {
      if (todo.length && shown) {
        // the bark's tiles first, a little a frame, then one root a frame
        jobs ||= [BARK, STRAND].flatMap((f) => finishJobs(metal.store, f));
        const t = performance.now();
        while (jobs.length && performance.now() - t < BAKE_MS) if (jobs[0].step()) jobs.shift();
        if (!jobs.length) {
          const [key, [r, xa, xb]] = todo.shift();
          const h = metal.terrainGroup([{ polys: barkOf(r, xa, xb), finish: BARK }, { polys: strandsOf(r, xa, xb), finish: STRAND }], DEPTH.terrain + 0.5);
          const mine = key.split(',').slice(0, 3).join() + ',';
          for (const old of [...laid.keys()]) if (old.startsWith(mine)) drop(old);
          laid.set(key, h);
        }
      }
      g.clear();
      if (!cracks.length) return;
      const hung = things('mossrockStalactite'), s = Math.min(0.1, dt > 1 ? dt / 1000 : dt);
      for (let i = cracks.length; i--;) {
        const c = cracks[i], k = Math.min(1, (c.t += s) / TREMBLE), v = hung.find((h) => Math.abs(h.x - c.x) < 0.5 && Math.abs(h.y - c.y) < 0.8);
        if (c.t > TREMBLE + 0.4 || (!v && c.t > 0.3)) { cracks.splice(i, 1); continue; }
        if (!v) continue;
        const z = v.scale || 1, n = Math.max(2, Math.ceil(k * 1.6 * CRACK.length));
        g.lineStyle((0.05 + 0.1 * k) * PPM, 0x1c1712, 0.95).beginPath();
        CRACK.slice(0, n).forEach(([a, b], j) => (j ? g.lineTo((v.x + a * z) * PPM, (v.y + b * z) * PPM) : g.moveTo((v.x + a * z) * PPM, (v.y + b * z) * PPM)));
        g.strokePath();
        if (!still() && (c.grit -= s) <= 0) { c.grit = 0.06; grit.emitParticleAt((v.x + (Math.random() - 0.5) * z) * PPM, (v.y + 0.4 * z) * PPM, 1); }
      }
    },
    setVisible(v) { shown = v; for (const h of laid.values()) h.setVisible(v); g.setVisible(v); for (const e of [dust, stone, wood, grit]) e.setVisible(v); },
    destroy() { for (const key of [...laid.keys()]) drop(key); todo = []; map = null; g.destroy(); for (const e of [dust, stone, wood, grit]) e.destroy(); },
  };
}
