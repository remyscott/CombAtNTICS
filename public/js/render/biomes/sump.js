// What the browser draws that only The Sump has (shared/biomes/README.md), beyond its kinds (shared/biomes/sump.parts.js):
// the ring of brick laid round each big drain, the water an outfall throws, the pull of a drowned pump, and the current
// off a live cable. All of it goes where the thing that makes it really acts: the jet is as long as it pushes, the
// current runs over the whole of the pool it shocks. The cable spits sparks before it goes and the pool it takes
// crackles and steams; the pump churns as it bites. Particles and caps follow the graphics setting (tier).
import { FX_TEX, FX_SIZE } from '../fx.js';
import { sumpWorks } from '/shared/biomes/sump.js';
import { PUMP, GUSH } from '/shared/biomes/sump.parts.js';
import { h3, N, HALL_SLOT, pass } from '/shared/drift.js';

const CELL = 1.5, WATER = 0x2f8f9a, FOAM = 0xd8f4f0, ARC = 0xbfefff, ARC_GLOW = 0x4fb8ff;
const MUL = [0, 0.5, 1, 1.7], CAP = [0, 0.5, 1, 2];   // particles and caps by tier: Minimal, Low, High, Ultra

export default function create(ctx) {
  const { scene, PPM, DEPTH, part, quality, tier, still, cue, shake } = ctx;
  const rings = scene.add.graphics().setDepth(DEPTH.terrain + 0.6);
  const water = scene.add.graphics().setDepth(DEPTH.core + 4);
  const arcs = scene.add.graphics().setDepth(DEPTH.core + 7).setBlendMode('ADD');
  const drops = part(FX_TEX.ember, { speed: { min: 20, max: 90 }, angle: { min: 60, max: 120 }, gravityY: 620, lifespan: { min: 300, max: 700 }, scale: { start: 0.2, end: 0.08 }, alpha: { start: 0.9, end: 0.2 }, tint: 0x9fd8d8 }, DEPTH.core + 4);
  const spray = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speed: { min: 40, max: 150 }, angle: { min: 200, max: 340 }, gravityY: 260, lifespan: { min: 350, max: 800 }, scale: { start: 0.35, end: 1.3 }, alpha: { start: 0.4, end: 0 }, tint: FOAM }, DEPTH.core + 5);
  const bubbles = part(FX_TEX.bubble, { speed: 0, lifespan: { min: 350, max: 600 }, scale: { min: (0.05 * PPM) / FX_SIZE.bubble, max: (0.12 * PPM) / FX_SIZE.bubble }, alpha: { start: 0.2, end: 0.8 }, tint: 0xdff6ff }, DEPTH.core + 5);
  // the cable's sparks, and the steam the current lifts off the pool
  const zaps = part(FX_TEX.ember, { speed: { min: 60, max: 300 }, angle: { min: 0, max: 360 }, gravityY: 500, lifespan: { min: 140, max: 420 }, scale: { start: 0.28, end: 0.03 }, alpha: { start: 1, end: 0 }, tint: [0xffffff, ARC, 0x8fd8ff, ARC_GLOW], blendMode: 'ADD' }, DEPTH.core + 7);
  const steam = part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -16, max: 16 }, speedY: { min: -60, max: -20 }, lifespan: { min: 600, max: 1200 }, scale: { start: 0.3, end: 1.2 }, alpha: { onEmit: () => 0, onUpdate: (p, k, u) => 0.26 * Math.sin(Math.PI * u) }, tint: 0xd8eef0 }, DEPTH.core + 5);
  const pools = [[drops, 60], [spray, 50], [bubbles, 60], [zaps, 90], [steam, 36]];
  const all = [rings, water, arcs, drops, spray, bubbles, zaps, steam];
  const T = () => (tier ? tier() : quality() < 1 ? 1 : 2);
  let tierWas = -1;
  const fitCaps = (t) => { if (t !== tierWas) { tierWas = t; for (const [em, cap] of pools) em.maxAliveParticles = Math.max(4, Math.round(cap * CAP[t])); } };
  // `k` particles (a rate times dt is fine: the fraction is thrown on the odds) at (x, y) m, `jx` and `jy` m either way
  const throwAt = (em, x, y, k, jx = 0, jy = jx) => {
    const c = Math.floor(k * MUL[T()] * (still() ? 0.5 : 1) + Math.random());
    for (let i = 0; i < c; i++) em.emitParticleAt((x + (Math.random() - 0.5) * 2 * jx) * PPM, (y + (Math.random() - 0.5) * 2 * jy) * PPM, 1);
  };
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
        // (nor where a dig has taken the rock it was laid in)
        else if (ctx.dugAt?.((cx + r * Math.cos(a)) * CELL, (cy + r * Math.sin(a)) * CELL)) rock = false;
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
    else if (k === 'gush') { start(jets, ev); cue?.('steam', x, y, 0.55); if (inView(x, y, 4) && !still()) shake?.(4); if (inView(x, y, 6)) throwAt(spray, x + ev.d * 0.4, y, 8, 0.3, 0.8); }
    else if (k === 'pump') start(pumps, { ...ev, s: ev.s + ev.on });
    else if (k === 'bite') { throwAt(spray, x, y, 8, 0.6); throwAt(bubbles, x, y, 14, 1.2); cue?.('clang', x, y, 0.8); }
    else if (k === 'jam') { for (const p of pumps) if (Math.hypot(p.x - x, p.y - y) < 1) p.t = 0; throwAt(spray, x, y, 4, 0.5); throwAt(bubbles, x, y, 10, 1.4); }
    else if (k === 'spit') { start(shocks, { ...ev, tell: true }); cue?.('crackle', x, y, 0.35); if (inView(x, y, 6)) throwAt(zaps, x, y, 10, 0.15); }
    else if (k === 'shock') {
      start(shocks, { ...ev, s: 0.34 });
      // the moment it takes the pool: sparks thrown up all along the water it lies in
      if (ev.z && inView((ev.z[0] + ev.z[2]) / 2, ev.z[1], (ev.z[2] - ev.z[0]) / 2 + 4)) {
        throwAt(zaps, x, y, 14, 0.2);
        for (const [a, b] of skins(ev.z[0], ev.z[2], ev.z[1])) throwAt(zaps, (a + b) / 2, ev.z[1], Math.min(40, (b - a) * 2.5), (b - a) / 2, 0.05);
      }
    }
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
    const tr = T();
    if (!tr) return;
    fitCaps(tr);
    dt = Math.min(dt || 0.016, 0.1);
    const q = MUL[tr], calm = still(), t = now / 1000;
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
      if (tr >= 2) throwAt(drops, d.x + d.d * (0.1 + (0.4 + u)), d.y + 3.3, 10 * u * dt, 0.3, 0);   // where it lands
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
      // short of its full reach it is hitting a wall: it bursts up and back off it
      if (out >= 1 && j.len < GUSH.reach - 0.5) throwAt(drops, j.x + j.d * (L - 0.2), j.y + sag(1), 30 * dt, 0.2, 1);
      if (tr >= 3) throwAt(steam, j.x + j.d * L * Math.random(), j.y + sag(0.5) - 1, 8 * dt, 0.3, 0.3);   // Ultra: the mist off it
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
      if (tr >= 2 && up > 0.8) throwAt(bubbles, p.x, p.y, 14 * dt, 1.3);   // the churn off its blades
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
        // sparks off the frayed end, faster as it comes on, and the glow at the tip swelling
        throwAt(zaps, s.x, s.y, (12 + 40 * u * u) * dt, 0.12);
        arcs.fillStyle(ARC_GLOW, (0.12 + 0.3 * u) * flick).fillCircle(s.x * PPM, s.y * PPM, (0.4 + 0.8 * u) * PPM);
        if (tr >= 3) arcs.fillStyle(ARC_GLOW, 0.08 * u * flick).fillCircle(s.x * PPM, s.y * PPM, (1.6 + 1.4 * u) * PPM);
      } else {
        const k = 1 - u;
        for (const [a, b] of skins(x0, x1, y0)) {
          bolt(a, y0 + 0.05, b, y0 + 0.05, 0.22, 2.6, k * flick); bolt(a, y0 + 0.7, b, y0 + 0.5, 0.45, 1.6, 0.7 * k * flick); arcs.fillStyle(ARC_GLOW, 0.2 * k).fillRect(a * PPM, y0 * PPM, (b - a) * PPM, 1.2 * PPM);
          if (tr >= 2) bolt(a, y0 + 0.3, b, y0 + 1.1, 0.6, 1.1, 0.45 * k * flick);
          throwAt(zaps, (a + b) / 2, y0, (b - a) * 30 * dt, (b - a) / 2, 0.05);
          if (tr >= 2) throwAt(steam, (a + b) / 2, y0 - 0.2, (b - a) * 3 * dt, (b - a) / 2, 0.1);
        }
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
    dug() { const m = ctx.map(); if (m) stand(m); },   // (the ground was dug: the rings are laid again in what rock is left)
    setVisible(v) { for (const o of all) { o.setVisible(v); if (!v) o.killAll?.(); } if (!v) { water.clear(); arcs.clear(); } },
    destroy() { for (const o of all) o.destroy(); drib.length = jets.length = pumps.length = shocks.length = 0; },
  };
}
