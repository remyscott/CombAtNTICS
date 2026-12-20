// What the browser draws that only the Mossrock has (shared/biomes/README.md):
//   the great roots   the strip gives them as rock (shared/biomes/mossrock.js rootOf): here the same cells are laid over
//                     with bark, exactly as the ground is cut, and strands are wound along every limb and the trunk
//   a stalactite      drips now and then while it hangs. Cracked, a crack opens across its neck as it trembles, grit
//                     pours from it, and the spot on the floor it will land on is marked and kicks up dust, until it
//                     comes away; falling, it sheds grit
//   breaking          pale chips, dust and a burst of it along the floor where one lands; splinters from a stump that is
//                     shot, sawdust from one that is about to give, and splinters as it lets its load go
//   heavy things      a boulder, a log or a burl going fast throws up dust and grit where it rolls
// Particles come from pooled emitters (ctx.part), capped by the graphics tier; the marks are one Graphics.
import { N, pass, open } from '/shared/drift.js';
import { LIVE } from '/shared/driftmap.js';
import { rootOf, inRoot, limbY, limbR, trunkX, trunkR, ROOT_SPAN, ROOT_REACH } from '/shared/biomes/mossrock.js';
import { TREMBLE } from '/shared/biomes/mossrock.parts.js';
import { clipPoly, finishJobs } from '../terrain.js';
import { FX_TEX } from '../fx.js';

const CELL = 1.5;
const BARK = { metal: 'basalt', tint: 0x6a4e34, rust: 0.2, moss: 0.35, under: 'roots' }, STRAND = { metal: 'concrete', tint: 0x7d5f40, rust: 0.3 };
const BAKE_MS = 3;          // a frame, at most, baking the bark's tiles before the first root is laid
const PER = [0, 0.5, 1, 1.6];   // particles at each tier (0 Minimal draws none of this), against High
const HEAVY = [['mossrockBoulder', 1.2], ['mossrockLog', 0.6], ['mossrockBurl', 0.62]];   // what rolls, and its radius (mossrock.parts.js)
const CRACK = [[-0.62, 0.3], [-0.34, 0.16], [-0.1, 0.4], [0.16, 0.2], [0.36, 0.42], [0.6, 0.26]];   // across the neck, m from its root

export default function create(ctx) {
  const { scene, metal, PPM, DEPTH, tier, still, part, things, view } = ctx;
  const laid = new Map();   // which root, and between which squares -> its bark
  let map = null, shown = true, jobs = null, todo = [];
  const g = scene.add.graphics().setDepth(DEPTH.prop + 1), cracks = [];
  const dust = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedY: { min: 10, max: 60 }, speedX: { min: -35, max: 35 }, lifespan: { min: 500, max: 1100 }, scale: { start: 0.25, end: 1 }, alpha: { start: 0.4, end: 0 }, tint: 0xb9ad94 }, DEPTH.prop + 2);
  // dust thrown along the floor: where a stalactite will land, where one has, under what rolls
  const sweep = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -150, max: 150 }, speedY: { min: -50, max: -8 }, lifespan: { min: 600, max: 1300 }, scale: { start: 0.3, end: 1.3 }, alpha: { start: 0.45, end: 0 }, tint: [0xb9ad94, 0x9a8e76] }, DEPTH.prop + 2);
  const chips = (tint) => part(FX_TEX.bar, { speed: { min: 60, max: 260 }, angle: { min: 200, max: 340 }, gravityY: 760, rotate: { min: 0, max: 360 }, lifespan: { min: 350, max: 800 }, scale: { start: 0.45, end: 0.2 }, alpha: { start: 1, end: 0.6 }, tint }, DEPTH.prop + 2);
  const stone = chips([0xe2d8bc, 0xb5a888]), wood = chips([0xd9b078, 0x7d5330]);
  const grit = part(FX_TEX.ember, { speedY: { min: 60, max: 140 }, speedX: { min: -10, max: 10 }, gravityY: 700, lifespan: { min: 400, max: 800 }, scale: { min: 0.08, max: 0.16 }, alpha: { start: 1, end: 0.3 }, tint: 0xd8ccb0 }, DEPTH.prop + 2);
  // water off a tip: a thin fast streak
  const drip = part(FX_TEX.ember, { speedY: { min: 30, max: 60 }, gravityY: 900, lifespan: { min: 700, max: 1100 }, scaleX: 0.08, scaleY: { start: 0.22, end: 0.4 }, alpha: { start: 0.7, end: 0.2 }, tint: 0xcfe0e4, blendMode: 'ADD' }, DEPTH.prop + 2);
  const all = [dust, sweep, stone, wood, grit, drip], CAPS = [60, 60, 60, 50, 80, 20];
  let lastTier = -1, beat = 0;
  const T = () => tier();
  const some = (n) => { const k = n * PER[T()] * (still() ? 0.5 : 1); return k <= 0 ? 0 : Math.max(1, Math.round(k)); };
  const at = (em, x, y, n, w = 0) => { for (let i = 0, c = some(n); i < c; i++) em.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, y * PPM, 1); };
  const seen = (x, y, m = 4) => { const v = view(); return x * PPM > v.x - m * PPM && x * PPM < v.right + m * PPM && y * PPM > v.y - m * PPM && y * PPM < v.bottom + m * PPM; };
  // the floor under (x, y), m: the first cell down that a falling stone would stop on
  const floorUnder = (x, y) => {
    if (!map) return null;
    const s = map.drift.strip, cx = Math.floor(x / CELL);
    for (let cy = Math.floor(y / CELL) + 1, end = cy + 24; cy < end; cy++) if (!open(s.cell(cx, cy))) return cy * CELL;
    return null;
  };
  const last = new Map();   // what rolls and what can break: id -> { x, y, hp, t }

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
  // a strand wound over rock a dig has taken goes with it
  const kept = (quads) => (ctx.dugAt ? quads.filter((q) => { let x = 0, y = 0; for (const p of q) { x += p[0]; y += p[1]; } return !ctx.dugAt(x / q.length, y / q.length); }) : quads);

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
    // The ground was dug (discs: x, y, r m, ...): a root a dig reached is laid again as the rock now is (its bark is
    // cut from the rock), its old bark staying until then.
    dug(discs) {
      if (!map) return;
      const s = map.drift.strip;
      for (const key of laid.keys()) {
        if (todo.some(([k]) => k === key)) continue;
        const [, , i, xa, xb] = key.split(',').map(Number);
        for (let j = 0; j + 2 < discs.length; j += 3) if (discs[j] + discs[j + 2] + 1 > xa * CELL && discs[j] - discs[j + 2] - 1 < xb * CELL) { todo.push([key, [rootOf(i, s), xa, xb]]); break; }
      }
    },
    event(ev) {
      if (!shown || !T()) return;
      if (ev.k === 'crack') {
        if (cracks.length < 12) cracks.push({ x: ev.x, y: ev.y, t: 0, grit: 0, sweep: 0, floor: floorUnder(ev.x, ev.y + 2.8) });
        at(dust, ev.x, ev.y + 0.15, 4, 1);
      } else if (ev.k === 'shatter') {
        const s = ev.s || 1;
        at(stone, ev.x, ev.y, 14 * s, 0.4); at(dust, ev.x, ev.y, 7, 0.6); at(sweep, ev.x, ev.y - 0.1, 8 * s, 1.2);
        if (T() >= 3) at(grit, ev.x, ev.y - 0.4, 10, 1.4);
      } else if (ev.k === 'loose') {
        at(wood, ev.x, ev.y - 0.6, 12, 0.4); at(dust, ev.x, ev.y, 3, 0.6); at(sweep, ev.x, ev.y, 4, 1);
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
          const h = metal.terrainGroup([{ polys: barkOf(r, xa, xb), finish: BARK }, { polys: kept(strandsOf(r, xa, xb)), finish: STRAND }], DEPTH.terrain + 0.5);
          const mine = key.split(',').slice(0, 3).join() + ',';
          for (const old of [...laid.keys()]) if (old.startsWith(mine)) drop(old);
          laid.set(key, h);
        }
      }
      g.clear();
      const tr = T();
      if (tr !== lastTier) { lastTier = tr; all.forEach((e, i) => { e.maxAliveParticles = Math.max(1, Math.round(CAPS[i] * PER[tr])); }); }
      if (!shown || !tr) return;
      const s = Math.min(0.1, dt > 1 ? dt / 1000 : dt);
      // cracked: the neck splits, grit pours, and where it will land is marked
      if (cracks.length) {
        const hung = things('mossrockStalactite');
        for (let i = cracks.length; i--;) {
          const c = cracks[i], k = Math.min(1, (c.t += s) / TREMBLE), v = hung.find((h) => Math.abs(h.x - c.x) < 0.5 && Math.abs(h.y - c.y) < 0.8);
          if (c.t > TREMBLE + 0.4 || (!v && c.t > 0.3)) { cracks.splice(i, 1); continue; }
          if (!v) continue;
          const z = v.scale || 1, n = Math.max(2, Math.ceil(k * 1.6 * CRACK.length));
          g.lineStyle((0.05 + 0.1 * k) * PPM, 0x1c1712, 0.95).beginPath();
          CRACK.slice(0, n).forEach(([a, b], j) => (j ? g.lineTo((v.x + a * z) * PPM, (v.y + b * z) * PPM) : g.moveTo((v.x + a * z) * PPM, (v.y + b * z) * PPM)));
          g.strokePath();
          if (tr >= 2) {   // the fresh stone in the split, pale under the dark line
            g.lineStyle(0.03 * PPM, 0xf2ead4, 0.6 * k).beginPath();
            CRACK.slice(0, n).forEach(([a, b], j) => (j ? g.lineTo((v.x + a * z) * PPM, (v.y + (b + 0.07) * z) * PPM) : g.moveTo((v.x + a * z) * PPM, (v.y + (b + 0.07) * z) * PPM)));
            g.strokePath();
          }
          // (grit is the tell: under reduced motion it still runs, only thinner)
          if ((c.grit -= s) <= 0) { c.grit = (still() ? 0.14 : 0.05 - 0.025 * k) / Math.max(0.5, PER[tr]); grit.emitParticleAt((v.x + (Math.random() - 0.5) * z) * PPM, (v.y + (0.4 + 2 * Math.random()) * z) * PPM, 1); }
          if (c.floor != null) {
            const fx = v.x * PPM, fy = c.floor * PPM, w = 0.9 * z * (0.6 + 0.4 * k), flick = still() ? 0.5 : 0.5 + 0.5 * Math.sin(c.t * (16 + 30 * k));
            g.fillStyle(0x0c0a08, 0.18 + 0.22 * k).fillEllipse(fx, fy - 0.04 * PPM, w * 2 * PPM, 0.22 * PPM);
            g.lineStyle(0.05 * PPM, 0xf2ead4, (0.25 + 0.5 * k) * (0.6 + 0.4 * flick)).strokeEllipse(fx, fy - 0.06 * PPM, w * 2.2 * PPM, 0.3 * PPM);
            if ((c.sweep -= s) <= 0) { c.sweep = 0.12; at(sweep, v.x, c.floor - 0.1, 1, w * 2); }
          }
        }
      }
      // so many beats a second, whatever the frame rate: what moves and what drips
      if ((beat += s) < 0.06) return;
      const step = beat; beat = 0;
      for (const f of things('mossrockSpike')) if (seen(f.x, f.y)) { at(grit, f.x, f.y + 1.2 * (f.scale || 1), 2, 0.6); if (tr >= 2) at(dust, f.x, f.y + 0.4, 1, 0.6); }
      if (tr >= 2 && !still()) for (const h of things('mossrockStalactite')) if (Math.random() < 0.012 * PER[tr] && seen(h.x, h.y)) drip.emitParticleAt(h.x * PPM, (h.y + 2.7 * (h.scale || 1)) * PPM, 1);
      const live = new Set();
      for (const [name, r] of HEAVY) for (const e of things(name)) {
        live.add(e.id);
        const was = last.get(e.id);
        last.set(e.id, { x: e.x, y: e.y });
        if (!was || !seen(e.x, e.y)) continue;
        const v = Math.hypot(e.x - was.x, e.y - was.y) / step, k = Math.min(1, (v - 3) / 9);
        if (k <= 0) continue;
        const foot = floorUnder(e.x, e.y);
        if (foot == null || foot - e.y > r * (e.scale || 1) + 1) continue;   // (in the air, or swinging)
        at(sweep, e.x, foot - 0.1, 1 + 2 * k, r); if (k > 0.4) at(grit, e.x, foot - 0.2, 2 * k, r);
      }
      // a stump that is shot splinters; one nearly through sheds sawdust
      for (const e of things('mossrockStump')) {
        live.add(e.id);
        const was = last.get(e.id), hp = e.hp ?? e.maxHp;
        last.set(e.id, { hp });
        if (!seen(e.x, e.y)) continue;
        if (was && was.hp != null && hp < was.hp) at(wood, e.x, e.y - 0.9, 5, 0.4);
        if (e.maxHp && hp < e.maxHp * 0.5 && Math.random() < 0.25 * PER[tr]) at(grit, e.x, e.y - 0.8, 1, 0.3);
      }
      if (last.size > live.size + 16) for (const id of last.keys()) if (!live.has(id)) last.delete(id);
    },
    setVisible(v) { shown = v; for (const h of laid.values()) h.setVisible(v); g.setVisible(v); for (const e of all) { e.setVisible(v); if (!v) e.killAll?.(); } if (!v) { cracks.length = 0; last.clear(); } },
    destroy() { for (const key of [...laid.keys()]) drop(key); todo = []; map = null; g.destroy(); for (const e of all) e.destroy(); cracks.length = 0; last.clear(); },
  };
}
