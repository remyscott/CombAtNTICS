// What the browser draws that only the Foundry Works has (shared/biomes/README.md), beyond its kinds: sparks off a pour
// and where it lands, the licks of a gas jet, dust under a stamp and the lamp that lights before it drops, and the heat
// off everything molten. The stream, the jet and the spill themselves are things in the sim (works.parts.js), so they
// are there to be seen with all of this turned off.
import { FX_TEX } from '../fx.js';

const SHEET = ['f0', 'f1', 'f2', 'f3'];
const HOT = [0xfff0b0, 0xffc050, 0xff7a1e];
const LAMP_DY = 0.02, HANG = 0.95;   // m: the lamp on a gantry's housing; how far under its gantry's middle a hammer hangs

export default function create({ scene, PPM, DEPTH, quality, still, cue, shake, view, things, part }) {
  const sparks = part(FX_TEX.ember, { speed: { min: 60, max: 330 }, angle: { min: 200, max: 340 }, gravityY: 900, lifespan: { min: 300, max: 800 }, scale: { start: 0.34, end: 0.05 }, alpha: { start: 1, end: 0 }, tint: HOT, blendMode: 'ADD' }, DEPTH.fx);
  const drips = part(FX_TEX.ember, { speedX: { min: -22, max: 22 }, speedY: { min: 20, max: 90 }, gravityY: 800, lifespan: { min: 350, max: 750 }, scale: { start: 0.3, end: 0.12 }, alpha: { start: 1, end: 0.2 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 1);
  const licks = { '1': null, '-1': null };
  for (const s of [1, -1]) licks[s] = part(FX_TEX.fire, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: s > 0 ? { min: 260, max: 520 } : { min: -520, max: -260 }, speedY: { min: -70, max: 30 }, lifespan: { min: 240, max: 520 }, scale: { start: 0.35, end: 1.15 }, alpha: { start: 0.85, end: 0 }, tint: [0xffe0a0, 0xffa040, 0xff6a1a], blendMode: 'ADD' }, DEPTH.prop + 1);
  const dust = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -190, max: 190 }, speedY: { min: -40, max: 0 }, lifespan: { min: 350, max: 800 }, scale: { start: 0.25, end: 0.9 }, alpha: { start: 0.4, end: 0 }, tint: 0x6a5e56 }, DEPTH.prop + 1);
  const haze = part(FX_TEX.ember, { speedX: { min: -14, max: 14 }, speedY: { min: -130, max: -40 }, lifespan: { min: 700, max: 1700 }, scale: { start: 0.28, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 1);
  const all = [sparks, drips, licks[1], licks[-1], dust, haze], caps = [160, 60, 60, 60, 70, 60];
  all.forEach((e, i) => { e.maxAliveParticles = caps[i]; });
  const lamps = scene.add.graphics().setDepth(DEPTH.prop + 2);
  let running = [], acc = 0, shown = true;   // pours and jets under way: { k, x, y, h, s, from, till } (seconds of our own clock)
  let clock = 0;

  const near = (x, y, m) => { const v = view(); return x * PPM > v.x - m * PPM && x * PPM < v.right + m * PPM && y * PPM > v.y - m * PPM && y * PPM < v.bottom + m * PPM; };
  const q = () => (quality() < 1 ? 0.5 : 1) * (still() ? 0.4 : 1);
  const throwAt = (e, x, y, n) => { const c = Math.round(n * q()); if (c > 0) e.emitParticleAt(x * PPM, y * PPM, c); };

  return {
    event(ev) {
      if (ev.k === 'pour' || ev.k === 'gas') {
        const after = ev.after || 0;
        if (running.length < 24) running.push({ k: ev.k, x: ev.x, y: ev.y, h: ev.h || 0, s: ev.s || 1, from: clock + after, till: clock + after + ev.dur });
        if (near(ev.x, ev.y, 12)) cue(ev.k === 'gas' ? 'steam' : 'ignite', ev.x, ev.y, 0.6);
      } else if (!near(ev.x, ev.y, 6)) return;
      else if (ev.k === 'stamp') { throwAt(dust, ev.x, ev.y - 0.1, 7); throwAt(sparks, ev.x, ev.y - 0.15, 4); if (near(ev.x, ev.y, -4) && !still()) shake(1.5); }
      else if (ev.k === 'lick') throwAt(sparks, ev.x, ev.y, 18);
      else if (ev.k === 'tip') throwAt(drips, ev.x, ev.y - 1, 6);
    },
    update(now, dt) {
      if (!shown) return;
      dt = Math.min(dt, 0.1);
      clock += dt; acc += dt;
      if (running.length) running = running.filter((r) => r.till > clock);
      // so many beats a second, whatever the frame rate
      for (; acc >= 0.04; acc -= 0.04) {
        for (const r of running) {
          if (clock < r.from || !near(r.x, r.y, 10)) continue;
          if (r.k === 'gas') { throwAt(licks[r.s], r.x + r.s * Math.random() * 1.5, r.y, 2); continue; }
          throwAt(drips, r.x, r.y, 2);
          if (clock - r.from > 0.3) throwAt(sparks, r.x, r.y + r.h - 0.2, 4);
        }
        for (const m of things('worksMelt')) if (Math.random() < 0.3 && near(m.x, m.y, 5)) throwAt(haze, m.x + (Math.random() - 0.5) * 8, m.y - 0.7, 1.6);
      }
      // the lamp over a hammer, lit while it is hauled up to drop
      lamps.clear();
      const frames = things('worksGantry');
      if (!frames.length) return;
      const hung = things('worksStamp');
      for (const g of frames) {
        if (!near(g.x, g.y, 3)) continue;
        let lit = false;
        for (const s of hung) if (Math.abs(s.x - g.x) < 0.3 && Math.abs(s.y - g.y) < 6) { lit = s.y < g.y + HANG - 0.12; break; }
        const x = (g.x + 0.95) * PPM, y = (g.y + LAMP_DY) * PPM;
        lamps.fillStyle(0x14161a, 1).fillCircle(x, y, 0.19 * PPM);
        lamps.fillStyle(lit ? 0xff4a2a : 0x4a1a14, 1).fillCircle(x, y, 0.13 * PPM);
        if (lit) { lamps.fillStyle(0xff4a2a, 0.22).fillCircle(x, y, 0.42 * PPM); lamps.fillStyle(0xffd0b0, 0.9).fillCircle(x - 0.03 * PPM, y - 0.03 * PPM, 0.05 * PPM); }
      }
    },
    setVisible(v) { shown = v; lamps.setVisible(v); for (const e of all) e.setVisible(v); if (!v) running = []; },
    destroy() { for (const e of all) e.destroy(); lamps.destroy(); running = []; },
  };
}
