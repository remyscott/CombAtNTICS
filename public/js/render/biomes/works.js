// What the browser draws that only the Foundry Works has (shared/biomes/README.md), beyond its kinds:
//   a gas jet      a live flame the length and width it burns (FLARE_LONG, 0.7 m either side): blue at the nozzle,
//                  orange and yellow down its body, a ragged tip that licks; it grows out over its first fifth of a
//                  second and gutters out at the end, throws embers and smoke and lights what is round it. Before it,
//                  the pilot sputters blue at the nozzle.
//   a pour         drips off the lip, sparks and spatter where it lands, smoke off the spill
//   a stamp        grit shaken off it while it is hauled up (with the lamp that lights then), dust, sparks and grit
//                  thrown out when it lands
//   the furnace    heat and embers off the melt, bubbles that burst and spit, smoke
// The stream, the jet and the spill themselves are things in the sim (works.parts.js): minimal graphics draws their
// shapes, and their looks are only the dull underlayer of what is drawn here. Particles and caps follow the graphics
// setting (tier): Low has the jet's length and licks at half the particles, High the full look, Ultra heat shimmer, a
// second light, longer smoke and embers that drift farther.
import { FX_TEX } from '../fx.js';
import { FLARE_LONG, FLARE_SECONDS } from '/shared/biomes/works.parts.js';

const SHEET = ['f0', 'f1', 'f2', 'f3'];
const HOT = [0xfff0b0, 0xffc050, 0xff7a1e];
const LAMP_DY = 0.02, HANG = 0.95;   // m: the lamp on a gantry's housing; how far under its gantry's middle a hammer hangs
const MUL = [0, 0.5, 1, 1.7], CAP = [0, 0.5, 1, 2];   // particles and caps by tier: Minimal, Low, High, Ultra
const SEGS = [0, 10, 16, 22];                          // lengths the jet's outline is drawn in, by tier
const GROW = 0.2, GUTTER = 0.35;                       // s: the jet grows out (as the sim's burn zone does), gutters out
// The jet's half width along it (u: 0 at the nozzle, 1 at the tip), as its burn zone (worksFlare's shape) has it.
const PROFILE = [[0, 0.16], [2.5 / FLARE_LONG, 0.5], [5.2 / FLARE_LONG, 0.62], [0.9, 0.42], [1, 0.08]];
const widthAt = (u) => {
  for (let i = 1; i < PROFILE.length; i++) if (u <= PROFILE[i][0]) { const [a, wa] = PROFILE[i - 1], [b, wb] = PROFILE[i]; return wa + (wb - wa) * (u - a) / (b - a); }
  return PROFILE[PROFILE.length - 1][1];
};
// The jet's layers, outside in: [width, length, colour, alpha, lowest tier]. The outermost, with the tongues past its
// end and its edges' licks, is about the burn zone: 7 m long, 0.7 m either side.
const LAYERS = [[1, 0.93, 0xff4210, 0.42, 1], [0.8, 0.86, 0xff7c1e, 0.55, 1], [0.54, 0.74, 0xffb840, 0.62, 1], [0.28, 0.56, 0xfff0b8, 0.7, 2]];
// A wobble from a handful of sines (no allocation, no state): about -1..1.
const wob = (a, t, s) => 0.5 * Math.sin(a * 7.1 - t * 23 + s) + 0.3 * Math.sin(a * 13.3 - t * 37 + s * 1.7) + 0.2 * Math.sin(a * 3.7 - t * 11 + s * 2.3);

export default function create({ scene, metal, PPM, DEPTH, quality, tier, still, cue, shake, view, things, part }) {
  const D_JET = DEPTH.core + 3;
  const sparks = part(FX_TEX.ember, { speed: { min: 60, max: 330 }, angle: { min: 200, max: 340 }, gravityY: 900, lifespan: { min: 300, max: 800 }, scale: { start: 0.34, end: 0.05 }, alpha: { start: 1, end: 0 }, tint: HOT, blendMode: 'ADD' }, DEPTH.fx);
  const drips = part(FX_TEX.ember, { speedX: { min: -22, max: 22 }, speedY: { min: 20, max: 90 }, gravityY: 800, lifespan: { min: 350, max: 750 }, scale: { start: 0.3, end: 0.12 }, alpha: { start: 1, end: 0.2 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 1);
  // the jet: fire thrown down its length, embers off it that rise and drift, one of each for each way it points
  const licksOf = (s) => part(FX_TEX.fire, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: s > 0 ? { min: 7 * PPM, max: 14 * PPM } : { min: -14 * PPM, max: -7 * PPM }, speedY: { min: -2.4 * PPM, max: 0.6 * PPM }, lifespan: { min: 260, max: 520 }, scale: { start: 0.3, end: 1.05 }, alpha: { start: 0.8, end: 0 }, tint: [0xffe0a0, 0xffa040, 0xff6a1a], blendMode: 'ADD' }, D_JET);
  const embersOf = (s, far) => part(FX_TEX.ember, { speedX: s > 0 ? { min: 2 * PPM, max: 9 * PPM } : { min: -9 * PPM, max: -2 * PPM }, speedY: { min: -4.5 * PPM, max: -0.8 * PPM }, gravityY: -1.2 * PPM, lifespan: far ? { min: 1300, max: 2600 } : { min: 500, max: 1100 }, scale: { start: 0.26, end: 0.04 }, alpha: { start: 1, end: 0 }, tint: [0xffe6a0, 0xffa040, 0xff6020], blendMode: 'ADD' }, D_JET + 1);
  const licks = { 1: licksOf(1), [-1]: licksOf(-1) }, embers = { 1: embersOf(1, false), [-1]: embersOf(-1, false) }, drifts = { 1: embersOf(1, true), [-1]: embersOf(-1, true) };
  const smoke = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -0.5 * PPM, max: 0.5 * PPM }, speedY: { min: -2.2 * PPM, max: -0.9 * PPM }, lifespan: { min: 1100, max: 2200 }, scale: { start: 0.45, end: 1.7 }, alpha: { start: 0.32, end: 0 }, tint: [0x2a2420, 0x3a322c] }, D_JET - 1);
  const longSmoke = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -0.4 * PPM, max: 0.4 * PPM }, speedY: { min: -1.4 * PPM, max: -0.6 * PPM }, lifespan: { min: 2600, max: 4400 }, scale: { start: 0.8, end: 2.8 }, alpha: { start: 0.18, end: 0 }, tint: 0x2a2420 }, D_JET - 1);
  const blue = part(FX_TEX.ember, { speed: { min: 20, max: 90 }, angle: { min: 0, max: 360 }, lifespan: { min: 120, max: 300 }, scale: { start: 0.2, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xbfe4ff, 0x6fb8ff], blendMode: 'ADD' }, D_JET + 1);
  // the stamps: dust along the floor, grit
  const dust = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -190, max: 190 }, speedY: { min: -40, max: 0 }, lifespan: { min: 350, max: 800 }, scale: { start: 0.25, end: 0.9 }, alpha: { start: 0.4, end: 0 }, tint: 0x6a5e56 }, DEPTH.prop + 1);
  const grit = part(FX_TEX.ember, { speedX: { min: -5 * PPM, max: 5 * PPM }, speedY: { min: -6 * PPM, max: -1 * PPM }, gravityY: 30 * PPM, lifespan: { min: 400, max: 900 }, scale: { start: 0.16, end: 0.1 }, alpha: { start: 1, end: 0.6 }, tint: [0x4a423a, 0x6a5e52, 0x2e2a26] }, DEPTH.prop + 1);
  // the melt: heat off it, and what a bursting bubble spits
  const haze = part(FX_TEX.ember, { speedX: { min: -14, max: 14 }, speedY: { min: -130, max: -40 }, lifespan: { min: 700, max: 1700 }, scale: { start: 0.28, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 1);
  const spit = part(FX_TEX.ember, { speedX: { min: -2.5 * PPM, max: 2.5 * PPM }, speedY: { min: -8 * PPM, max: -3 * PPM }, gravityY: 26 * PPM, lifespan: { min: 350, max: 800 }, scale: { start: 0.3, end: 0.1 }, alpha: { start: 1, end: 0.3 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 1);
  const pools = [
    [sparks, 160], [drips, 60], [licks[1], 70], [licks[-1], 70], [embers[1], 70], [embers[-1], 70], [drifts[1], 50], [drifts[-1], 50],
    [smoke, 60], [longSmoke, 40], [blue, 30], [dust, 70], [grit, 60], [haze, 60], [spit, 70],
  ];
  const all = pools.map(([e]) => e);
  const lamps = scene.add.graphics().setDepth(DEPTH.prop + 2);
  const fire = scene.add.graphics().setDepth(D_JET).setBlendMode('ADD');   // the jets, the pilots, the shimmer
  // a light for each jet burning in view (two on Ultra), made once
  const lights = [0, 1, 2, 3].map((i) => metal.glow(i % 2 ? 0xffb050 : 0xff8030, i % 2 ? 3 : 4.5, { light: true, intensity: 0, core: false }));
  for (const l of lights) l.setVisible(false);
  const T = () => (tier ? tier() : quality() < 1 ? 1 : 2);
  let tierWas = -1;
  const fitCaps = (t) => { if (t !== tierWas) { tierWas = t; for (const [em, cap] of pools) em.maxAliveParticles = Math.max(4, Math.round(cap * CAP[t])); } };
  let running = [], acc = 0, shown = true, clock = 0;   // pours under way: { x, y, h, from, till } (seconds of our own clock)
  const flares = new Map();   // a jet's view id -> { x, y, s, seed, born (ms), seen }
  const pts = Array.from({ length: 2 * (SEGS[3] + 1) + 8 }, () => ({ x: 0, y: 0 }));   // the outline being drawn, reused

  const near = (x, y, m) => { const v = view(); return x * PPM > v.x - m * PPM && x * PPM < v.right + m * PPM && y * PPM > v.y - m * PPM && y * PPM < v.bottom + m * PPM; };
  const q = () => MUL[T()] * (still() ? 0.4 : 1);
  // n of a particle at (x, y) m, n scaled by the tier; a fraction left over is thrown by chance
  const throwAt = (e, x, y, n) => { const k = n * q(), c = Math.floor(k) + (Math.random() < k % 1 ? 1 : 0); if (c > 0) e.emitParticleAt(x * PPM, y * PPM, c); };

  // One jet, from its nozzle (x, y) pointing s (1 right, -1 left), `age` s old.
  function drawJet(f, age, t, tr) {
    const grow = Math.min(1, age / GROW), left = FLARE_SECONDS - age, gut = left < GUTTER ? Math.max(0, left / GUTTER) : 1;
    const g = 1 - (1 - grow) * (1 - grow);
    const sp = gut < 1 ? 0.75 + 0.25 * Math.sin(t * 61 + f.seed) : 1;   // guttering: it sputters
    const L = FLARE_LONG * g * (0.55 + 0.45 * gut), W = (0.6 + 0.4 * gut) * sp, s = f.s, X = f.x * PPM, Y = f.y * PPM, n = SEGS[tr];
    const calm = still() ? 0.35 : 1;
    for (const [wk, lk, color, alpha, from] of LAYERS) {
      if (tr < from) continue;
      const len = L * lk, ph = f.seed + wk * 5;
      let k = 0;
      // the top edge out to the tip, its tongues flickering out past the end, and the bottom edge back: ragged,
      // licking, lifting a little as it goes
      const edge = (side, i) => {
        const u = i / n, a = u * len;
        const lift = -0.12 * u * u * len / FLARE_LONG + 0.06 * u * calm * Math.sin(u * 9 - t * 21 + ph);
        const rag = 1 + calm * (0.08 + 0.2 * u) * wob(u * 3 + (side > 0 ? 1.3 : 0), t, ph + side);
        const p = pts[k++];
        p.x = X + s * a * PPM; p.y = Y + (lift + side * widthAt(u) * wk * W * rag) * PPM;
      };
      for (let i = 0; i <= n; i++) edge(-1, i);
      if (len > 1) for (let i = 0, m = tr > 2 ? 3 : 2; i < m; i++) {
        const out = (0.15 + 0.6 * (0.5 + 0.5 * Math.sin(t * (26 + i * 7) + ph + i * 2.1))) * calm * lk;
        const p = pts[k++];
        p.x = X + s * (len + out) * PPM; p.y = Y + (-0.12 * len / FLARE_LONG + (m > 2 ? i - 1 : i - 0.5) * 0.24 * wk * W) * PPM;
      }
      for (let i = n; i >= 0; i--) edge(1, i);
      fire.fillStyle(color, alpha * (0.8 + 0.2 * gut) * (0.9 + 0.1 * Math.sin(t * 47 + ph))).beginPath().moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < k; i++) fire.lineTo(pts[i].x, pts[i].y);
      fire.closePath().fillPath();
    }
    // blue at the nozzle, where the gas has not caught yet
    const bl = Math.min(L, 1.25), bw = 0.85 * W;
    fire.fillStyle(0x4a8cff, 0.75).fillTriangle(X, Y - 0.15 * bw * PPM, X, Y + 0.15 * bw * PPM, X + s * bl * PPM, Y);
    fire.fillStyle(0xbfe4ff, 0.7).fillTriangle(X, Y - 0.07 * bw * PPM, X, Y + 0.07 * bw * PPM, X + s * bl * 0.55 * PPM, Y);
    // Ultra: the air over it shimmers
    if (tr > 2 && !still()) for (let i = 0; i < 3; i++) {
      const y0 = Y - (0.9 + i * 0.45) * PPM;
      fire.lineStyle(0.1 * PPM, 0xffe8c8, 0.06 * g * gut).beginPath();
      for (let j = 0; j <= 10; j++) { const u = 0.15 + 0.8 * j / 10, x = X + s * u * L * PPM, y = y0 - u * 0.3 * PPM + Math.sin(u * 14 - t * 9 + i * 2) * 0.09 * PPM; if (j) fire.lineTo(x, y); else fire.moveTo(x, y); }
      fire.strokePath();
    }
    return { L, gut, g };
  }

  // The pilot, sputtering blue at the nozzle: (x, y) its middle, s the way it points.
  function drawPilot(v, t, tr) {
    const s = Math.cos(v.a) >= 0 ? 1 : -1, X = (v.x - s * 0.3) * PPM, Y = v.y * PPM, ph = v.id * 1.7;
    const on = wob(0.4, t * 1.6, ph) > -0.45;   // it catches, and goes out, and catches
    if (!on) return;
    const len = (0.35 + 0.25 * (0.5 + 0.5 * Math.sin(t * 43 + ph))) * PPM, w = (0.1 + 0.03 * Math.sin(t * 57 + ph)) * PPM;
    fire.fillStyle(0x3a7cff, 0.6).fillTriangle(X, Y - w, X, Y + w, X + s * len, Y - 0.04 * PPM);
    fire.fillStyle(0xd0ecff, 0.75).fillTriangle(X, Y - w * 0.45, X, Y + w * 0.45, X + s * len * 0.5, Y);
    if (tr > 1 && Math.random() < 0.25 * q()) blue.emitParticleAt(X + s * len * 0.6, Y, 1);
  }

  return {
    event(ev) {
      if (ev.k === 'pour') {
        if (running.length < 24) running.push({ x: ev.x, y: ev.y, h: ev.h || 0, from: clock + (ev.after || 0), till: clock + (ev.after || 0) + ev.dur });
        if (near(ev.x, ev.y, 12)) cue('ignite', ev.x, ev.y, 0.6);
      } else if (ev.k === 'gas') { if (near(ev.x, ev.y, 12)) cue('steam', ev.x, ev.y, 0.6); }   // (the jet is drawn from the thing itself)
      else if (!near(ev.x, ev.y, 6)) return;
      else if (ev.k === 'stamp') {
        throwAt(dust, ev.x - 0.6, ev.y - 0.1, 4); throwAt(dust, ev.x + 0.6, ev.y - 0.1, 4);
        throwAt(sparks, ev.x, ev.y - 0.15, 5); throwAt(grit, ev.x, ev.y - 0.15, 7);
        if (near(ev.x, ev.y, -4) && !still()) shake(1.5);
      } else if (ev.k === 'lick') { throwAt(sparks, ev.x, ev.y, 18); throwAt(spit, ev.x, ev.y, 8); }
      else if (ev.k === 'tip') throwAt(drips, ev.x, ev.y - 1, 6);
    },
    update(now, dt) {
      if (!shown) return;
      dt = Math.min(dt, 0.1);
      clock += dt; acc += dt;
      const tr = Math.max(1, T()), t = clock, wall = performance.now();
      fitCaps(tr);
      if (running.length) running = running.filter((r) => r.till > clock);
      fire.clear();
      // the jets: each drawn from its thing, timed from when it came
      for (const f of flares.values()) f.seen = false;
      for (const v of things('worksFlare')) {
        let f = flares.get(v.id);
        if (!f) {
          f = { x: v.x, y: v.y, s: Math.cos(v.a) >= 0 ? 1 : -1, seed: (v.id * 2.399) % 6.28, born: v.born ?? wall };
          flares.set(v.id, f);
          if (wall - f.born < 400 && near(v.x, v.y, 14)) { cue('ignite', v.x, v.y, 0.9); if (near(v.x, v.y, 2) && !still()) shake(1); }
        }
        f.seen = true; f.x = v.x; f.y = v.y;
      }
      let li = 0;
      for (const [id, f] of flares) {
        if (!f.seen) {   // gone out: what is left of it
          flares.delete(id);
          if (near(f.x, f.y, 8)) { throwAt(smoke, f.x + f.s * 0.8, f.y - 0.2, 4); throwAt(embers[f.s], f.x + f.s * 1.5, f.y, 4); }
          continue;
        }
        if (!near(f.x, f.y, FLARE_LONG + 4)) continue;
        const age = (wall - f.born) / 1000, j = drawJet(f, age, t, tr);
        // its light, flickering, half way along it (and at its tip, on Ultra)
        const fl = 0.8 + 0.2 * Math.sin(t * 31 + f.seed) * Math.sin(t * 17), mid = f.x + f.s * j.L * 0.45;
        if (li < lights.length) lights[li++].setPosition(mid * PPM, (f.y - 0.15) * PPM).setIntensity(1.1 * fl * j.g * j.gut).setVisible(true);
        if (tr > 2 && li < lights.length) lights[li++].setPosition((f.x + f.s * j.L * 0.9) * PPM, (f.y - 0.3) * PPM).setIntensity(0.7 * fl * j.g * j.gut).setVisible(true);
        f.L = j.L; f.gut = j.gut;
      }
      for (let i = li; i < lights.length; i++) lights[i].setVisible(false);
      for (const v of things('worksPilot')) if (near(v.x, v.y, 6)) drawPilot(v, t, tr);
      // so many beats a second, whatever the frame rate
      for (; acc >= 0.04; acc -= 0.04) {
        for (const f of flares.values()) {
          if (!f.L || !near(f.x, f.y, FLARE_LONG + 4)) continue;
          const k = f.gut, s = f.s;
          throwAt(licks[s], f.x + s * Math.random() * Math.min(1.8, f.L), f.y - 0.05, 2 * k);
          throwAt(embers[s], f.x + s * f.L * (0.3 + 0.7 * Math.random()), f.y - 0.2, 1.2 * k);
          throwAt(smoke, f.x + s * f.L * (0.75 + 0.3 * Math.random()), f.y - 0.5, 0.45 * k);
          if (tr > 2) { throwAt(drifts[s], f.x + s * f.L * Math.random(), f.y - 0.3, 0.5 * k); throwAt(longSmoke, f.x + s * f.L * (0.6 + 0.5 * Math.random()), f.y - 0.9, 0.2 * k); }
        }
        for (const r of running) {
          if (clock < r.from || !near(r.x, r.y, 10)) continue;
          throwAt(drips, r.x, r.y, 2);
          if (clock - r.from > 0.3) { throwAt(sparks, r.x, r.y + r.h - 0.2, 4); throwAt(spit, r.x, r.y + r.h - 0.15, 1.5); }
        }
        for (const sp of things('worksSpill')) if (near(sp.x, sp.y, 5)) {
          throwAt(smoke, sp.x + (Math.random() - 0.5) * 2.6, sp.y - 0.3, 0.25);
          throwAt(haze, sp.x + (Math.random() - 0.5) * 2.8, sp.y - 0.2, 0.4);
        }
        for (const m of things('worksMelt')) {
          if (!near(m.x, m.y, 5)) continue;
          throwAt(haze, m.x + (Math.random() - 0.5) * 8, m.y - 0.7, 0.5);
          // a bubble bursts somewhere on it, and spits
          if (Math.random() < 0.12 * q()) { const x = m.x + (Math.random() - 0.5) * 8; spit.emitParticleAt(x * PPM, (m.y - 0.72) * PPM, 3 + Math.floor(Math.random() * 4)); }
          throwAt(smoke, m.x + (Math.random() - 0.5) * 8, m.y - 1, 0.12);
          if (tr > 2) throwAt(longSmoke, m.x + (Math.random() - 0.5) * 8, m.y - 1.5, 0.06);
        }
      }
      // Ultra: heat shimmering over the furnace's melt
      if (tr > 2 && !still()) for (const m of things('worksMelt')) {
        if (!near(m.x, m.y, 5)) continue;
        for (let i = 0; i < 3; i++) {
          const y0 = (m.y - 1.2 - i * 0.6) * PPM;
          fire.lineStyle(0.1 * PPM, 0xffd8a8, 0.05).beginPath();
          for (let j = 0; j <= 12; j++) { const x = (m.x - 4.2 + 8.4 * j / 12) * PPM, y = y0 + Math.sin(j * 1.3 - t * 6 + i * 2.1) * 0.08 * PPM; if (j) fire.lineTo(x, y); else fire.moveTo(x, y); }
          fire.strokePath();
        }
      }
      // the lamp over a hammer, lit while it is hauled up to drop, and the grit shaken off it then
      lamps.clear();
      const frames = things('worksGantry');
      if (!frames.length) return;
      const hung = things('worksStamp');
      for (const g of frames) {
        if (!near(g.x, g.y, 3)) continue;
        let lit = false, by = null;
        for (const s of hung) if (Math.abs(s.x - g.x) < 0.3 && Math.abs(s.y - g.y) < 6) { lit = s.y < g.y + HANG - 0.12; by = s; break; }
        const x = (g.x + 0.95) * PPM, y = (g.y + LAMP_DY) * PPM;
        lamps.fillStyle(0x14161a, 1).fillCircle(x, y, 0.19 * PPM);
        lamps.fillStyle(lit ? 0xff4a2a : 0x4a1a14, 1).fillCircle(x, y, 0.13 * PPM);
        if (lit) {
          lamps.fillStyle(0xff4a2a, 0.22).fillCircle(x, y, 0.42 * PPM); lamps.fillStyle(0xffd0b0, 0.9).fillCircle(x - 0.03 * PPM, y - 0.03 * PPM, 0.05 * PPM);
          if (by && tr > 1 && Math.random() < 6 * dt * q()) grit.emitParticleAt((by.x + (Math.random() - 0.5) * 1.8) * PPM, (by.y + 0.62) * PPM, 1);
        }
      }
    },
    setVisible(v) {
      shown = v; lamps.setVisible(v); fire.setVisible(v);
      for (const e of all) e.setVisible(v);
      if (!v) { running = []; flares.clear(); fire.clear(); for (const l of lights) l.setVisible(false); }
    },
    destroy() { for (const e of all) e.destroy(); lamps.destroy(); fire.destroy(); for (const l of lights) l.destroy(); running = []; flares.clear(); },
  };
}
