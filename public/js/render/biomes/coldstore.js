// What the browser draws that only this biome has (shared/biomes/README.md): the frost shaken off an icicle before it
// drops, ice flying when something breaks, the freezing jets and the spit of frost before each, fog, and the cracks
// running through thin ice. Everything else here is drawn by its kind (shared/biomes/coldstore.parts.js).
import { FX_TEX } from '../fx.js';

const SHEET = ['f0', 'f1', 'f2', 'f3'];
const WHITE = [0xeaf6ff, 0xbfe2f6, 0xd8f0ff];
// the cracks in a sheet of thin ice, m from its middle: [when (the share of its time), points]
const CRACKS = [
  [0.1, [[-0.5, -0.2], [-0.2, 0], [-0.45, 0.2]]], [0.1, [[-0.2, 0], [0.5, -0.08]]],
  [0.45, [[0.5, -0.08], [0.9, 0.2]]], [0.45, [[0.5, -0.08], [1.2, -0.2]]], [0.45, [[-0.5, -0.2], [-1.1, 0.08], [-1, 0.2]]],
  [0.75, [[-1.1, 0.08], [-2.1, -0.15]]], [0.75, [[0.9, 0.2], [1.5, 0.02], [2.15, 0.12]]], [0.75, [[0.1, -0.2], [0.2, 0.2]]],
];

export default function create({ scene, PPM, DEPTH, quality, still, cue, part }) {
  const puffs = part(FX_TEX.puff, {
    frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -14, max: 14 }, speedY: { min: -12, max: 16 }, lifespan: { min: 500, max: 1000 },
    scale: { start: 0.3, end: 0.95 }, alpha: { start: 0.4, end: 0 }, tint: 0xe6f4ff,
  }, DEPTH.core + 4);
  const fogs = part(FX_TEX.puff, {
    frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -18, max: 18 }, speedY: { min: -10, max: 12 }, lifespan: { min: 900, max: 1600 },
    scale: { start: 0.9, end: 2.2 }, alpha: { start: 0.26, end: 0 }, tint: 0xcfeaff,
  }, DEPTH.core + 4);
  const chips = part(FX_TEX.ember, {
    speedX: { min: -190, max: 190 }, speedY: { min: -220, max: 40 }, gravityY: 640, lifespan: { min: 350, max: 800 }, scale: { start: 0.3, end: 0.1 },
    alpha: { start: 1, end: 0.1 }, tint: WHITE,
  }, DEPTH.core + 4);
  const dust = part(FX_TEX.ember, {
    speedX: { min: -12, max: 12 }, speedY: { min: 20, max: 90 }, gravityY: 260, lifespan: { min: 400, max: 900 }, scale: { start: 0.2, end: 0.06 },
    alpha: { start: 0.9, end: 0 }, tint: WHITE,
  }, DEPTH.core + 4);
  // the jet itself, one for each way it blows: streaks thrown the length of it
  const jetOf = (dir) => part(FX_TEX.puff, {
    frame: SHEET, rotate: { min: 0, max: 360 }, speedX: dir > 0 ? { min: 10 * PPM, max: 14 * PPM } : { min: -14 * PPM, max: -10 * PPM }, speedY: { min: -0.9 * PPM, max: 0.9 * PPM },
    lifespan: { min: 380, max: 520 }, scale: { start: 0.16, end: 0.95 }, alpha: { start: 0.65, end: 0 }, tint: [0xffffff, 0xd4efff, 0xa8dcff],
  }, DEPTH.core + 4);
  const jets = { 1: jetOf(1), [-1]: jetOf(-1) };
  const all = [puffs, fogs, chips, dust, jets[1], jets[-1]];
  puffs.maxAliveParticles = 60; fogs.maxAliveParticles = 70; chips.maxAliveParticles = 90; dust.maxAliveParticles = 60;
  jets[1].maxAliveParticles = jets[-1].maxAliveParticles = 80;
  const lines = scene.add.graphics().setDepth(DEPTH.terrain + 1);

  const going = [];      // what is blowing or shaking now: { k, x, y, d, r, l, left (s), acc }
  const cracks = [];     // sheets that are cracking: { x, y, n, left }
  let drawn = false;
  const rnd = (a) => (Math.random() - 0.5) * 2 * a;
  const RATE = { creak: 26, hiss: 16, jet: 48, fog: 20 };   // particles a second

  return {
    event(ev) {
      const x = ev.x * PPM, y = ev.y * PPM;
      if (ev.k === 'smash') {
        const w = (ev.w || 0.3) * PPM;
        for (let i = 0, n = Math.round((quality() < 1 ? 8 : 16) * (ev.s || 1)); i < n; i++) chips.emitParticleAt(x + rnd(w), y - Math.random() * 6, 1);
        for (let i = 0; i < 4; i++) puffs.emitParticleAt(x + rnd(w), y, 1);
        for (let i = cracks.length - 1; i >= 0; i--) if (Math.abs(cracks[i].x - ev.x) < 0.5 && Math.abs(cracks[i].y - ev.y) < 0.5) cracks.splice(i, 1);
        cue?.('break', ev.x, ev.y, 0.6);
      } else if (ev.k === 'crack') {
        const c = cracks.find((o) => o.x === ev.x && o.y === ev.y);
        if (c) { c.n = ev.n; c.left = 1.4; } else if (cracks.length < 12) cracks.push({ x: ev.x, y: ev.y, n: ev.n, left: 1.4 });
        for (let i = 0; i < 3; i++) chips.emitParticleAt(x + rnd(1.2 * PPM), y - 0.25 * PPM, 1);
        cue?.('thud', ev.x, ev.y, 0.35);
      } else if (RATE[ev.k] && going.length < 16) {
        if (ev.k !== 'hiss') cue?.(ev.k === 'creak' ? 'thud' : 'steam', ev.x, ev.y, 0.45);
        going.push({ k: ev.k, x, y, d: ev.d || 1, r: (ev.r || 0) * PPM, l: ev.l || 6, left: ev.k === 'creak' ? 0.7 : ev.s || 1, acc: 1 });
      }
    },
    update(now, dt) {
      const q = (quality() < 1 ? 0.5 : 1) * (still() ? 0.5 : 1), step = Math.min(dt, 0.1);
      for (let i = going.length - 1; i >= 0; i--) {
        const g = going[i];
        g.left -= step; g.acc += RATE[g.k] * q * step;
        for (; g.acc >= 1; g.acc--) {
          if (g.k === 'jet') jets[g.d > 0 ? 1 : -1].emitParticleAt(g.x, g.y + rnd(0.12 * PPM), 1);
          else if (g.k === 'creak') dust.emitParticleAt(g.x + rnd(0.7 * PPM), g.y + Math.random() * 0.4 * PPM, 1);
          else if (g.k === 'hiss') puffs.emitParticleAt(g.x + g.d * Math.random() * 0.7 * PPM, g.y + rnd(0.15 * PPM), 1);
          else { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * g.r * 0.85; fogs.emitParticleAt(g.x + Math.cos(a) * r, g.y + Math.sin(a) * r, 1); }
        }
        if (g.left <= 0) going.splice(i, 1);
      }
      if (!cracks.length && !drawn) return;
      lines.clear(); drawn = cracks.length > 0;
      for (let i = cracks.length - 1; i >= 0; i--) {
        const c = cracks[i];
        if ((c.left -= step) <= 0) { cracks.splice(i, 1); continue; }
        // white where the ice has parted, a dark line under it
        for (const [off, color, w] of [[1.5, 0x1c4a66, 3], [0, 0xffffff, 2]]) {
          lines.lineStyle(w, color, Math.min(1, c.left * 2));
          for (const [from, pts] of CRACKS) {
            if (from > c.n) continue;
            lines.beginPath(); lines.moveTo((c.x + pts[0][0]) * PPM, (c.y + pts[0][1]) * PPM + off);
            for (let j = 1; j < pts.length; j++) lines.lineTo((c.x + pts[j][0]) * PPM, (c.y + pts[j][1]) * PPM + off);
            lines.strokePath();
          }
        }
      }
    },
    setVisible(v) {
      lines.setVisible(v);
      for (const p of all) { p.setVisible(v); if (!v) p.killAll?.(); }
      if (!v) { going.length = cracks.length = 0; }
    },
    destroy() { for (const p of all) p.destroy(); lines.destroy(); },
  };
}
