// What the browser draws that only the Slagfall has (shared/biomes/README.md), over its kinds (shared/biomes/slagfall.parts.js):
// the run of the slag down a fall and the splash at its foot, the spit of a hornito and the trail of what it throws,
// the glow seeping out of a crust that is giving and the flakes off it when it goes, the dust of a column coming down.
// Scaled by the graphics tier (Low: the same tells at about half the particles, no extra glow; Ultra: heat haze, more).
import { FX_TEX } from '../fx.js';

const SHEET4 = ['f0', 'f1', 'f2', 'f3'], POURS = [8, 4, 2, 1].map((n) => ['slagfallPour' + n, n * 0.75]);
const HALF = 1.2;                               // m: half a pour's width
const CRACKS = [-0.74, -0.1, 0.62];             // m: where the cracked plate's seams run (slagfallCrustCracked)
const TIER_K = [0, 0.5, 1, 1.6];                // particles by graphics tier
const TIER_CAP = [0, 0.55, 1, 1.8];             // the most alive at once
const LANES = [0, 3, 5, 7];                     // bright runs down a fall
const SCABS = [0, 1, 3, 5];                     // dark scabs riding it

export default function create({ scene, PPM, DEPTH, quality, tier: tierOf, flat, still, cue, shake, view, things, part }) {
  const tier = () => (flat() ? 0 : tierOf ? tierOf() : quality() < 1 ? 1 : 2);
  const swell = (peak) => ({ onEmit: () => 0, onUpdate: (p, k, u) => peak * Math.sin(Math.PI * u) });
  const HOT = [0xffe0a0, 0xffa040, 0xff6416];
  const caps = [];
  const mk = (tex, cfg, depth, cap) => { const e = part(tex, cfg, depth); caps.push([e, cap]); return e; };
  const drops = mk(FX_TEX.ember, { speedX: { min: -150, max: 150 }, speedY: { min: -330, max: -90 }, gravityY: 900, lifespan: { min: 350, max: 800 }, scale: { start: 0.55, end: 0.08 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 3, 90);
  const embers = mk(FX_TEX.ember, { speedX: { min: -16, max: 16 }, speedY: { min: -80, max: -24 }, accelerationX: { min: -30, max: 30 }, gravityY: -10, lifespan: { min: 450, max: 1200 }, scale: { start: 0.36, end: 0 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 2, 90);
  const flakes = mk(FX_TEX.ember, { speedX: { min: -110, max: 110 }, speedY: { min: -190, max: -30 }, gravityY: 800, lifespan: { min: 350, max: 700 }, scale: { min: 0.3, max: 0.6 }, alpha: { start: 1, end: 0.4 }, tint: [0x3a3634, 0x4c4744, 0x241f1e] }, DEPTH.prop + 3, 60);
  const smoke = mk(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedX: { min: -24, max: 24 }, speedY: { min: -70, max: -26 }, lifespan: { min: 900, max: 1900 }, scale: { start: 0.5, end: 2.1 }, alpha: swell(0.3), tint: [0x4a423e, 0x5e5048] }, DEPTH.prop + 1, 24);
  // a tongue of flame out of a hornito's throat as it throws, and out of a crust as it goes
  const fire = mk(FX_TEX.fire, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedX: { min: -40, max: 40 }, speedY: { min: -170, max: -60 }, lifespan: { min: 220, max: 460 }, scale: { start: 0.35, end: 0.9 }, alpha: { start: 0.9, end: 0 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 2, 24);
  // (Ultra) the air wavering over the heat
  const haze = mk(FX_TEX.puff, { frame: SHEET4, rotate: { min: -6, max: 6 }, speedX: { min: -6, max: 6 }, speedY: { min: -40, max: -20 }, lifespan: { min: 1200, max: 2200 }, scaleX: { start: 0.6, end: 1.1 }, scaleY: { start: 1.3, end: 2.6 }, alpha: swell(0.07), tint: 0xffb070, blendMode: 'ADD' }, DEPTH.prop + 1, 20);
  const all = caps.map(([e]) => e);
  // over the pour's own look: dark scabs riding it, then the bright runs and glows
  const scab = scene.add.graphics().setDepth(DEPTH.prop + 0.4);
  const flow = scene.add.graphics().setDepth(DEPTH.prop + 0.5).setBlendMode('ADD');
  let shown = true, capT = -1, splashes = [], swells = [], cracks = [], flashes = [];
  const pts = Array.from({ length: 12 }, () => ({ x: 0, y: 0 }));
  const seen = (x, y, m = 3) => { const v = view(); return x > v.x / PPM - m && x < v.right / PPM + m && y > v.y / PPM - m && y < v.bottom / PPM + m; };
  const spray = (em, x, y, n, w = 0) => {
    const T = tier();
    if (!T) return;
    for (let i = 0, k = Math.max(1, Math.round(n * (still() ? 0.35 : 1) * TIER_K[T])); i < k; i++) em.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, y * PPM, 1);
  };
  // so many a second, whatever the frame rate: n this frame, the fraction by chance
  const some = (rate, dt) => { const n = rate * dt; return Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); };
  const flash = (x, y, r, life = 0.25) => { if (tier() > 1 && !still()) flashes.push({ x, y, r, life, left: life }); };

  // one run of bright slag down a fall, from a to b of the length it would have from y0 to y1, wavering as it goes
  function run(x, y0, y1, a, b, w, ph, t, color, alpha) {
    const n = 5;
    for (let i = 0; i <= n; i++) {
      const y = a + ((b - a) * i) / n, u = (y - y0) / (y1 - y0), half = w * (0.3 + 0.7 * Math.sin(Math.PI * Math.max(0, Math.min(1, u)))), wx = x + wob(y, ph, t);
      pts[i].x = (wx - half) * PPM; pts[i].y = y * PPM;
      pts[2 * n + 1 - i].x = (wx + half) * PPM; pts[2 * n + 1 - i].y = y * PPM;
    }
    flow.fillStyle(color, alpha).fillPoints(pts, true);
  }
  const wob = (y, ph, t) => 0.07 * Math.sin(y * 1.9 + ph - t * 4.2) + 0.035 * Math.sin(y * 4.3 - ph * 1.7 - t * 7);

  // A length of a fall: its sides waver, bright runs and dark scabs ride down it each at its own pace (laid out from the
  // world's own rows, so a run goes on from one length of the pour into the next), and it sheds embers off its edges.
  function fall(p, hh, T, t, dt, v) {
    const top = p.y - hh, bottom = p.y + hh, y0 = Math.max(top, v.y / PPM - 1), y1 = Math.min(bottom, v.bottom / PPM + 1);
    if (y1 <= y0) return;
    const calm = still();
    // the whole sheet breathes
    if (T > 1) flow.fillStyle(0xff7a28, 0.07 + 0.04 * Math.sin(t * 3.1 + p.x)).fillRect((p.x - HALF) * PPM, y0 * PPM, HALF * 2 * PPM, (y1 - y0) * PPM);
    // its edges: a wavering lip of brighter slag either side
    for (const side of [-1, 1]) {
      flow.lineStyle(0.08 * PPM, 0xffb050, 0.32).beginPath();
      for (let y = y0, first = true; ; y = Math.min(y1, y + 0.35), first = false) {
        const x = (p.x + side * (HALF - 0.1) + wob(y, side * 2.1, t)) * PPM;
        if (first) flow.moveTo(x, y * PPM); else flow.lineTo(x, y * PPM);
        if (y >= y1) break;
      }
      flow.strokePath();
    }
    const lanes = LANES[T];
    for (let lane = 0; lane < lanes; lane++) {
      const lx = -HALF + 0.25 + ((lane + 0.5) / lanes) * (HALF * 2 - 0.5), ph = lane * 2.37;
      const speed = 8 + ((lane * 7) % 4), gap = 1.6 + ((lane * 5) % 3) * 0.5, len = 0.8 + ((lane * 3) % 4) * 0.3;
      const mid = lane === lanes >> 1, color = mid ? 0xffe2a0 : lane & 1 ? 0xffc060 : 0xff8a30, w = mid ? 0.13 : 0.09;
      const start = y0 - len, off = t * speed + lane * 1.7;
      for (let y = start + (((off - start) % gap) + gap) % gap; y < y1; y += gap) {
        const a = Math.max(y0, y), b = Math.min(y1, y + len);
        if (b > a) run(p.x + lx, y, y + len, a, b, w, ph, t, color, mid ? 0.5 : 0.38);
      }
    }
    for (let k = 0; k < SCABS[T]; k++) {
      const lx = -HALF + 0.35 + ((k * 0.618) % 1) * (HALF * 2 - 0.7), speed = 5 + (k % 3) * 1.3, gap = 2.9 + k * 0.7;
      const start = y0 - 0.3, off = t * speed + k * 2.3;
      for (let y = start + (((off - start) % gap) + gap) % gap; y < y1; y += gap) {
        const x = p.x + lx + wob(y, k * 1.3, t);
        scab.fillStyle(0x2a1a14, 0.82).fillEllipse(x * PPM, y * PPM, (0.2 + (k % 2) * 0.1) * PPM, 0.13 * PPM);
        scab.fillStyle(0x4a2a1a, 0.6).fillEllipse((x - 0.03) * PPM, (y - 0.03) * PPM, 0.1 * PPM, 0.05 * PPM);
      }
    }
    if (calm) return;
    // what it sheds off its edges, and (Ultra) the air wavering beside it
    const m = y1 - y0;
    for (let i = some(0.7 * m * TIER_K[T], dt); i > 0; i--) embers.emitParticleAt((p.x + (Math.random() < 0.5 ? -1 : 1) * HALF) * PPM, (y0 + Math.random() * m) * PPM, 1);
    if (T > 2) for (let i = some(0.18 * m, dt); i > 0; i--) haze.emitParticleAt((p.x + (Math.random() < 0.5 ? -1.3 : 1.3) * HALF) * PPM, (y0 + Math.random() * m) * PPM, 1);
  }

  return {
    event(ev) {
      if (ev.k === 'pour') splashes.push({ x: ev.x, y: ev.y + ev.h, left: ev.dur });
      if (ev.k === 'swell') swells.push({ x: ev.x, y: ev.y, left: ev.dur || 1, dur: ev.dur || 1 });
      if (ev.k === 'crack') cracks.push({ x: ev.x, y: ev.y, left: ev.dur || 0.6 });
      if (!shown || flat()) return;
      // a fall is tall: it is in view if any of it is
      const v = view(), y = ev.h ? Math.max(ev.y, Math.min(ev.y + ev.h, (v.y + v.height / 2) / PPM)) : ev.y;
      if (!seen(ev.x, y)) return;
      switch (ev.k) {
        case 'dribble': spray(embers, ev.x, ev.y + 0.6, 6, 1); spray(smoke, ev.x, ev.y + 0.6, 2, 1); cue('ignite', ev.x, y, 0.4); break;
        case 'pour': spray(drops, ev.x, ev.y + ev.h - 0.1, 16, 2); spray(smoke, ev.x, ev.y + ev.h - 0.3, 5, 2.4); flash(ev.x, ev.y + ev.h - 0.2, 1.8, 0.4); cue('steam', ev.x, y, 0.8); shake?.(0.05); break;
        case 'swell': spray(embers, ev.x, ev.y, 4, 0.8); spray(smoke, ev.x, ev.y - 0.3, 1, 0.4); break;
        case 'lob': spray(drops, ev.x, ev.y - 0.2, 14, 0.8); spray(fire, ev.x, ev.y - 0.3, 7, 0.6); spray(smoke, ev.x, ev.y - 0.4, 3, 0.8); flash(ev.x, ev.y - 0.2, 1.2, 0.3); cue('ignite', ev.x, ev.y, 0.8); break;
        case 'burst': spray(drops, ev.x, ev.y - 0.05, 9, 0.3); spray(embers, ev.x, ev.y - 0.05, 4, 0.4); spray(smoke, ev.x, ev.y, 1, 0.2); flash(ev.x, ev.y, 0.6, 0.2); break;
        case 'crack': spray(flakes, ev.x, ev.y - 0.2, 7, 2.6); spray(embers, ev.x, ev.y, 6, 2.4); cue('land', ev.x, ev.y, 0.8); break;
        case 'crust': spray(flakes, ev.x, ev.y - 0.2, 14, 2.6); spray(drops, ev.x, ev.y - 0.1, 10, 2.4); spray(fire, ev.x, ev.y - 0.1, 4, 2); spray(smoke, ev.x, ev.y - 0.3, 2, 2); flash(ev.x, ev.y, 1.5, 0.35); break;
        case 'topple': spray(flakes, ev.x, ev.y - 0.4, 12, 1.4); spray(smoke, ev.x, ev.y - 0.3, 4, 1.6); cue('slam', ev.x, ev.y, 0.6); break;
      }
    },
    update(now, dt) {
      dt = Math.min(dt, 0.1);   // s
      flow.clear(); scab.clear();
      const tick = (l) => l.filter((s) => (s.left -= dt) > 0);
      splashes = tick(splashes); swells = tick(swells); cracks = tick(cracks); flashes = tick(flashes);
      const T = tier();
      if (T !== capT) { capT = T; for (const [e, c] of caps) e.maxAliveParticles = Math.max(1, Math.round(c * TIER_CAP[T])); }
      if (!shown || !T) return;
      const v = view(), calm = still(), t = calm ? now / 4000 : now / 1000, K = TIER_K[T] * (calm ? 0.35 : 1);
      for (const [name, hh] of POURS) for (const p of things(name)) {
        if ((p.x + 2) * PPM < v.x || (p.x - 2) * PPM > v.right || (p.y + hh) * PPM < v.y || (p.y - hh) * PPM > v.bottom) continue;
        fall(p, hh, T, t, dt, v);
      }
      // where it lands: a pool of light that churns, spatter and steam
      for (const s of splashes) {
        if (!seen(s.x, s.y)) continue;
        const f = 0.5 + 0.5 * Math.sin(t * 9 + s.x);
        flow.fillStyle(0xff8a30, 0.16 + 0.1 * f).fillEllipse(s.x * PPM, s.y * PPM, HALF * 3.2 * PPM, 1 * PPM);
        if (T > 2) flow.fillStyle(0xff6416, 0.08).fillEllipse(s.x * PPM, (s.y - 0.6) * PPM, HALF * 5 * PPM, 2.4 * PPM);
        for (let i = some(28 * K, dt); i > 0; i--) drops.emitParticleAt((s.x + (Math.random() - 0.5) * HALF * 2) * PPM, (s.y - 0.1) * PPM, 1);
        for (let i = some(4 * K, dt); i > 0; i--) smoke.emitParticleAt((s.x + (Math.random() - 0.5) * HALF * 2.4) * PPM, (s.y - 0.4) * PPM, 1);
        for (let i = some(10 * K, dt); i > 0; i--) embers.emitParticleAt((s.x + (Math.random() - 0.5) * HALF * 2.4) * PPM, (s.y - 0.2) * PPM, 1);
      }
      // a hornito about to throw: its throat brightens and flickers, and embers come up thicker the nearer it is
      for (const s of swells) {
        if (!seen(s.x, s.y)) continue;
        const u = 1 - s.left / s.dur, f = calm ? 0.7 : 0.6 + 0.4 * Math.sin(t * (14 + 20 * u));
        flow.fillStyle(0xff8a30, (0.12 + 0.3 * u) * f).fillCircle(s.x * PPM, (s.y - 0.2) * PPM, (0.35 + 0.55 * u) * PPM);
        if (T > 1) flow.fillStyle(0xffe0a0, (0.1 + 0.3 * u) * f).fillCircle(s.x * PPM, (s.y - 0.15) * PPM, (0.15 + 0.2 * u) * PPM);
        for (let i = some((8 + 34 * u) * K, dt); i > 0; i--) embers.emitParticleAt((s.x + (Math.random() - 0.5) * 0.6) * PPM, (s.y - 0.2) * PPM, 1);
        if (T > 2 && !calm) for (let i = some(5, dt); i > 0; i--) haze.emitParticleAt(s.x * PPM, (s.y - 0.6) * PPM, 1);
      }
      // a crust about to give: the slag shows through its seams and breathes out of them
      for (const c of cracks) {
        if (!seen(c.x, c.y)) continue;
        const f = calm ? 0.7 : 0.55 + 0.45 * Math.sin(t * 22 + c.x * 3);
        for (const dx of CRACKS) {
          flow.lineStyle(0.12 * PPM, 0xff9a40, 0.5 * f).lineBetween((c.x + dx + 0.06) * PPM, (c.y - 0.2) * PPM, (c.x + dx - 0.04) * PPM, (c.y + 0.2) * PPM);
          if (T > 1) flow.fillStyle(0xff6416, 0.14 * f).fillEllipse((c.x + dx) * PPM, (c.y - 0.25) * PPM, 0.6 * PPM, 0.5 * PPM);
        }
        for (let i = some(30 * K, dt); i > 0; i--) embers.emitParticleAt((c.x + CRACKS[Math.floor(Math.random() * 3)] + (Math.random() - 0.5) * 0.15) * PPM, (c.y - 0.22) * PPM, 1);
        for (let i = some(3 * K, dt); i > 0; i--) smoke.emitParticleAt((c.x + (Math.random() - 0.5) * 2) * PPM, (c.y - 0.4) * PPM, 1);
      }
      // the flash of a spit, a splash or a crust going
      for (const s of flashes) {
        const u = 1 - s.left / s.life, r = s.r * (0.6 + 0.6 * u);
        flow.fillStyle(0xffb050, 0.5 * (1 - u)).fillCircle(s.x * PPM, s.y * PPM, r * PPM);
        flow.fillStyle(0xfff0c8, 0.5 * (1 - u) * (1 - u)).fillCircle(s.x * PPM, s.y * PPM, r * 0.4 * PPM);
      }
      // what comes off a gob as it flies: a trail of embers, and (High up) a thread of smoke; under reduced motion too, thinner: it is coming down
      for (const g of things('slagfallGob')) {
        if (!seen(g.x, g.y, 1)) continue;
        for (let i = some(24 * K, dt); i > 0; i--) embers.emitParticleAt((g.x + (Math.random() - 0.5) * 0.3) * PPM, g.y * PPM, 1);
        if (T > 1) for (let i = some(T > 2 ? 6 : 3, dt); i > 0; i--) smoke.emitParticleAt(g.x * PPM, g.y * PPM, 1);
      }
    },
    setVisible(v) { shown = v; flow.setVisible(v); scab.setVisible(v); for (const e of all) { e.setVisible(v); if (!v) e.killAll?.(); } if (!v) { splashes = []; swells = []; cracks = []; flashes = []; } },
    destroy() { flow.destroy(); scab.destroy(); for (const e of all) e.destroy(); splashes = []; swells = []; cracks = []; flashes = []; },
  };
}
