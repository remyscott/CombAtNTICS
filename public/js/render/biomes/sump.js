// What the browser draws that only The Sump has (shared/biomes/README.md), beyond its kinds (shared/biomes/sump.parts.js):
// the ring of brick laid round each big drain, the water an outfall throws, the pull of a drowned pump, and the current
// off a live cable. All of it goes where the thing that makes it really acts: the jet is as long as it pushes, the
// current runs over the whole of the pool it shocks.
import { FX_TEX, FX_SIZE } from '../fx.js';
import { sumpWorks } from '/shared/biomes/sump.js';
import { PUMP, GUSH } from '/shared/biomes/sump.parts.js';
import { h3, N, HALL_SLOT, pass } from '/shared/drift.js';

const CELL = 1.5, WATER = 0x2f8f9a, FOAM = 0xd8f4f0, ARC = 0xbfefff, ARC_GLOW = 0x4fb8ff;

export default function create(ctx) {
  const { scene, PPM, DEPTH, part, quality, still, cue, shake } = ctx;
  const rings = scene.add.graphics().setDepth(DEPTH.terrain + 0.6);
  const water = scene.add.graphics().setDepth(DEPTH.core + 4);
  const arcs = scene.add.graphics().setDepth(DEPTH.core + 7).setBlendMode('ADD');
  const drops = part(FX_TEX.ember, { speed: { min: 20, max: 90 }, angle: { min: 60, max: 120 }, gravityY: 620, lifespan: { min: 300, max: 700 }, scale: { start: 0.2, end: 0.08 }, alpha: { start: 0.9, end: 0.2 }, tint: 0x9fd8d8 }, DEPTH.core + 4);
  const spray = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speed: { min: 40, max: 150 }, angle: { min: 200, max: 340 }, gravityY: 260, lifespan: { min: 350, max: 800 }, scale: { start: 0.35, end: 1.3 }, alpha: { start: 0.4, end: 0 }, tint: FOAM }, DEPTH.core + 5);
  const bubbles = part(FX_TEX.bubble, { speed: 0, lifespan: { min: 350, max: 600 }, scale: { min: (0.05 * PPM) / FX_SIZE.bubble, max: (0.12 * PPM) / FX_SIZE.bubble }, alpha: { start: 0.2, end: 0.8 }, tint: 0xdff6ff }, DEPTH.core + 5);
  drops.maxAliveParticles = 60; spray.maxAliveParticles = 50; bubbles.maxAliveParticles = 60;
  const all = [rings, water, arcs, drops, spray, bubbles];
  const drib = [], jets = [], pumps = [], shocks = [];   // what is going on: { ...the event, t (s left), s (s in all) }
  const inView = (x, y, r = 14) => { const v = ctx.view(); return x * PPM > v.x - r * PPM && x * PPM < v.right + r * PPM && y * PPM > v.y - r * PPM && y * PPM < v.bottom + r * PPM; };
  const start = (list, ev) => { if (list.length < 12) list.push({ ...ev, t: ev.s || 0.3, s: ev.s || 0.3, acc: 0 }); };
  let dirty = false;

  // The big drains' rings: two courses of brick on edge round the bore, drawn only where there is rock to lay them in.
  function ring(strip, d, k0, k1) {
    const X = (x) => x * CELL * PPM, cx = d.cx + 0.5, cy = d.cy + 0.5, r0 = d.r + 0.95, r1 = r0 + 1.15, n = Math.round(d.r * 5.2);
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 0.92) / n) * Math.PI * 2, am = (a0 + a1) / 2;
      let rock = true;
      for (const r of [r0 - 0.15, r1 + 0.1]) for (const a of [a0, a1]) {
        const x = Math.floor(cx + r * Math.cos(a)), y = Math.floor(cy + r * Math.sin(a)), k = Math.floor(x / N);
        if (k < k0 || k > k1 || y < 1 || y >= strip.H || pass(strip.cell(x, y))) rock = false;
      }
      if (!rock) continue;
      const P = (r, a) => ({ x: X(cx + r * Math.cos(a)), y: X(cy + r * Math.sin(a)) });
      const face = [P(r0, a0), P(r1, a0), P(r1, a1), P(r0, a1)], lit = 0.5 - 0.5 * Math.sin(am);
      rings.fillStyle(i % 3 ? 0x2c3a3a : 0x3a4c48, 0.5).fillPoints(face, true);
      rings.lineStyle(1.5, 0x0a1011, 0.6).strokePoints(face, true);
      rings.lineStyle(1.2, 0xa8c8bc, 0.1 + 0.22 * lit).lineBetween(P(r1 - 0.06, a0).x, P(r1 - 0.06, a0).y, P(r1 - 0.06, a1).x, P(r1 - 0.06, a1).y);
    }
  }
  function stand(map) {
    rings.clear();
    const strip = map.drift.strip, squares = ctx.squares();
    if (!squares.length) return;
    const k0 = squares[0], k1 = squares[squares.length - 1], kit = { H: strip.H, floorAt: strip.floorAt, h: (a, c, salt) => h3(a, c, strip.seed + 1000 + salt) };
    for (let i = Math.floor(k0 / HALL_SLOT); i <= Math.floor(k1 / HALL_SLOT); i++) {
      for (const d of sumpWorks(strip.hall(i), kit).drains) if (strip.biomeAt(Math.floor(d.cx / N)).id === 'sump') ring(strip, d, k0, k1);
    }
  }

  function event(ev) {
    const { k, x, y } = ev;
    if (k === 'dribble') { start(drib, ev); if (inView(x, y, 6)) cue?.('thud', x, y, ev.hit ? 0.8 : 0.4); }
    else if (k === 'gush') { start(jets, ev); cue?.('steam', x, y, 0.55); if (inView(x, y, 4) && !still()) shake?.(4); }
    else if (k === 'pump') start(pumps, { ...ev, s: ev.s + ev.on });
    else if (k === 'bite') { spray.emitParticleAt(x * PPM, y * PPM, 5); cue?.('clang', x, y, 0.8); }
    else if (k === 'jam') { for (const p of pumps) if (Math.hypot(p.x - x, p.y - y) < 1) p.t = 0; spray.emitParticleAt(x * PPM, y * PPM, 3); }
    else if (k === 'spit') { start(shocks, { ...ev, tell: true }); cue?.('crackle', x, y, 0.35); }
    else if (k === 'shock') start(shocks, { ...ev, s: 0.34 });
    else if (k === 'dead') for (const s of shocks) if (Math.hypot(s.x - x, s.y - y) < 1) s.t = 0;
  }

  // a forked line from a to b, jagged by j metres
  function bolt(x0, y0, x1, y1, j, w, a) {
    const n = Math.max(3, Math.ceil(Math.abs(x1 - x0) / 0.7)), pts = [];
    for (let i = 0; i <= n; i++) { const u = i / n, e = i && i < n ? (Math.random() - 0.5) * 2 * j : 0; pts.push({ x: (x0 + (x1 - x0) * u) * PPM, y: (y0 + (y1 - y0) * u + e) * PPM }); }
    arcs.lineStyle(w * 3.2, ARC_GLOW, a * 0.3).strokePoints(pts);
    arcs.lineStyle(w, ARC, a).strokePoints(pts);
  }

  function update(now, dt) {
    const q = quality() < 1 ? 0.5 : 1, calm = still(), t = now / 1000;
    for (const list of [drib, jets, pumps, shocks]) for (let i = list.length - 1; i >= 0; i--) if ((list[i].t -= dt) <= 0) list.splice(i, 1);
    const busy = drib.length + jets.length + pumps.length + shocks.length > 0;
    if (!busy && !dirty) return;
    water.clear(); arcs.clear(); dirty = busy;
    // the dribble: a thin rope of water off the lip, fattening as it comes
    for (const d of drib) {
      if (!inView(d.x, d.y)) continue;
      const u = 1 - d.t / d.s, w = (0.06 + 0.2 * u) * PPM;
      water.lineStyle(w, WATER, 0.75).beginPath();
      for (let i = 0; i <= 6; i++) { const s = i / 6, px = (d.x + d.d * (0.1 + (0.4 + u) * s)) * PPM, py = (d.y + 0.75 + 2.6 * s * s) * PPM; if (i) water.lineTo(px, py); else water.moveTo(px, py); }
      water.strokePath();
      if ((d.acc += dt * 26 * q * (0.4 + u)) >= 1) { d.acc = 0; drops.emitParticleAt((d.x + d.d * 0.5) * PPM, (d.y + 1) * PPM, 1); }
    }
    // the gush: a bore of water as thick and as long as what it pushes, streaked, its nose and its end in foam
    for (const j of jets) {
      if (!inView(j.x, j.y, 20)) continue;
      const age = j.s - j.t, out = Math.min(1, age / 0.22), thin = Math.min(1, j.t / 0.35), L = j.len * out, n = 14, top = [], foot = [];
      const sag = (s) => 0.9 * (s * L / GUSH.reach) ** 2, half = (s) => (0.82 + 0.5 * s) * thin, wob = (s, p) => (calm ? 0 : 0.1 * Math.sin(s * 17 - t * 26 + p));
      for (let i = 0; i <= n; i++) {
        const s = i / n, px = (j.x + j.d * L * s) * PPM;
        top.push({ x: px, y: (j.y + sag(s) - half(s) + wob(s, 0)) * PPM }); foot.unshift({ x: px, y: (j.y + sag(s) + half(s) + wob(s, 2)) * PPM });
      }
      water.fillStyle(WATER, 0.62).fillPoints(top.concat(foot), true);
      water.lineStyle(0.1 * PPM, FOAM, 0.7).strokePoints(top);
      water.lineStyle(0.07 * PPM, FOAM, 0.45).strokePoints(foot);
      for (let i = 0; i < 7; i++) {
        const s0 = calm ? i / 7 : (i * 0.37 + t * 2.6) % 1, s1 = Math.min(1, s0 + 0.16), v = ((i * 0.618) % 1) * 1.5 - 0.75;
        water.lineStyle(0.06 * PPM, FOAM, 0.4).lineBetween((j.x + j.d * L * s0) * PPM, (j.y + sag(s0) + v * half(s0)) * PPM, (j.x + j.d * L * s1) * PPM, (j.y + sag(s1) + v * half(s1)) * PPM);
      }
      if (!calm && (j.acc += dt * 34 * q) >= 1) { j.acc = 0; spray.emitParticleAt((j.x + j.d * L) * PPM, (j.y + sag(1) + (Math.random() - 0.5) * 1.6) * PPM, 1); drops.emitParticleAt((j.x + j.d * L * Math.random()) * PPM, (j.y + sag(0.6) + 0.9) * PPM, 1); }
    }
    // the pump: streaks of bubbles drawn in from as far off as it pulls, along a curl
    for (const p of pumps) {
      if (!inView(p.x, p.y)) continue;
      const up = Math.min(1, (p.s - p.t) / PUMP.spin), n = 9;
      for (let i = 0; i < n; i++) {
        const u = calm ? 0.5 : (t * (0.5 + 0.5 * up) + i * 0.37) % 1, r = 1.9 + (PUMP.draw - 2.6) * (1 - u), a = i * 2.39 + u * 1.5, r2 = r + 0.5 + 0.8 * up, a2 = a - 0.16;
        const x = p.x + r * Math.cos(a), y = p.y + r * Math.sin(a), x2 = p.x + r2 * Math.cos(a2), y2 = p.y + r2 * Math.sin(a2);
        if (!inWater(x, y) || !inWater(x2, y2)) continue;
        water.lineStyle(0.07 * PPM, FOAM, 0.5 * up * Math.sin(Math.PI * u)).lineBetween(x * PPM, y * PPM, x2 * PPM, y2 * PPM);
      }
      if (!calm && (p.acc += dt * 20 * q * up) >= 1) { p.acc = 0; const a = Math.random() * 6.28, x = p.x + 1.7 * Math.cos(a), y = p.y + 1.7 * Math.sin(a); if (inWater(x, y)) bubbles.emitParticleAt(x * PPM, y * PPM, 1); }
    }
    // the cable: it spits at its tip, the water round it lit; then the current runs over all of the pool it lies in
    for (const s of shocks) {
      const [x0, y0, x1] = s.z, u = 1 - s.t / s.s;
      if (!inView((x0 + x1) / 2, s.y, (x1 - x0) / 2 + 4)) continue;
      const flick = calm ? 1 : 0.5 + 0.5 * Math.random();
      if (s.tell) {
        const R = 0.5 + 1.1 * u;
        for (let i = 0; i < 3; i++) { const a = calm ? i * 2.1 : Math.random() * 6.28; bolt(s.x, s.y, s.x + R * Math.cos(a), s.y + R * 0.6 * Math.sin(a), 0.16, 1.6, flick); }
        // the skin of the pool it is about to take prickles, so you can see how far it goes
        for (const [a, b] of skins(x0, x1, y0)) arcs.lineStyle(0.05 * PPM, ARC_GLOW, (0.15 + 0.45 * u) * flick).lineBetween(a * PPM, y0 * PPM, b * PPM, y0 * PPM);
      } else {
        const k = 1 - u;
        for (const [a, b] of skins(x0, x1, y0)) { bolt(a, y0 + 0.05, b, y0 + 0.05, 0.22, 2.6, k * flick); bolt(a, y0 + 0.7, b, y0 + 0.5, 0.45, 1.6, 0.7 * k * flick); arcs.fillStyle(ARC_GLOW, 0.2 * k).fillRect(a * PPM, y0 * PPM, (b - a) * PPM, 1.2 * PPM); }
      }
    }
  }
  const inWater = (x, y) => (ctx.map()?.liquids || []).some((l) => x > l.x0 && x < l.x1 && y > l.y0 && y < l.y1);
  // the stretches of open water along the row y0 between x0 and x1
  function skins(x0, x1, y0) {
    const out = [];
    for (const l of ctx.map()?.liquids || []) if (l.y0 <= y0 + 0.1 && l.y1 > y0 + 0.1 && l.x1 > x0 && l.x0 < x1) out.push([Math.max(x0, l.x0), Math.min(x1, l.x1)]);
    return out;
  }

  return {
    stand, event, update,
    setVisible(v) { for (const o of all) o.setVisible(v); if (!v) { water.clear(); arcs.clear(); } },
    destroy() { for (const o of all) o.destroy(); drib.length = jets.length = pumps.length = shocks.length = 0; },
  };
}
