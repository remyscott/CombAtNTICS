// What the browser draws that only the Mycelium has (shared/biomes/README.md): the haze of a burst puff, for as long and
// as far as it does harm; spores shaken off a puff that is about to go; drops thrown by a sac, a bite or a cut tendril.
// The things themselves are drawn by their kinds (shared/biomes/mycelium.parts.js).
import { FX_TEX, FX_SIZE } from '../fx.js';

const SHEET = ['f0', 'f1', 'f2', 'f3'];
const CLOUD_R = 3.6, HAZE_RATE = 13;   // m (mycelium.parts.js CLOUD_R); puffs of haze a second in one cloud

export default function create({ scene, PPM, DEPTH, quality, flat, still, things, view, cue }) {
  const part = (tex, cfg, depth) => scene.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
  const swell = (peak) => ({ onEmit: () => 0, onUpdate: (p, k, t) => peak * Math.sin(Math.PI * t) });
  const haze = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -14, max: 14 }, speedY: { min: -16, max: 6 }, lifespan: { min: 1100, max: 1900 }, scale: { start: (1.1 * PPM) / FX_SIZE.puff, end: (1.9 * PPM) / FX_SIZE.puff }, alpha: swell(0.34), tint: [0x9aa83a, 0xb8c060, 0x7f8f3a] }, DEPTH.core + 2);
  const motes = part(FX_TEX.ember, { speed: { min: 8, max: 46 }, angle: { min: 0, max: 360 }, lifespan: { min: 900, max: 2000 }, scale: { start: 0.34, end: 0.1 }, alpha: swell(0.95), tint: [0xe8f08a, 0xc8e060, 0xfff4c0], blendMode: 'ADD' }, DEPTH.core + 3);
  const gust = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speed: { min: 60, max: 230 }, angle: { min: 0, max: 360 }, lifespan: { min: 380, max: 760 }, scale: { start: 0.5, end: 1.9 }, alpha: { start: 0.6, end: 0 }, tint: [0xd8d890, 0xa8b048] }, DEPTH.core + 2);
  const drops = part(FX_TEX.ember, { speed: { min: 70, max: 300 }, angle: { min: 195, max: 345 }, gravityY: 760, lifespan: { min: 380, max: 900 }, scale: { start: 0.75, end: 0.25 }, alpha: { start: 1, end: 0.5 }, tint: [0x9fb034, 0x74842a, 0xc8d858] }, DEPTH.core + 3);
  const all = [haze, motes, gust, drops];
  haze.maxAliveParticles = 90; motes.maxAliveParticles = 90; gust.maxAliveParticles = 40; drops.maxAliveParticles = 70;
  const acc = new Map();          // cloud id -> the share of a puff of haze still owed
  const shed = [];                // puffs about to burst: { x, y, until, acc }
  const some = (n) => Math.max(1, Math.round(n * (quality() < 1 ? 0.5 : 1)));
  const around = (em, x, y, r, n) => { for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, d = r * Math.sqrt(Math.random()); em.emitParticleAt((x + Math.cos(a) * d) * PPM, (y + Math.sin(a) * d) * PPM, 1); } };

  return {
    update(now, dt) {
      if (flat() || dt > 0.25) return;
      const wv = view(), seen = things('myceliumCloud');
      for (const c of seen) {
        if (c.x * PPM < wv.x - 200 || c.x * PPM > wv.right + 200) continue;
        let due = (acc.get(c.id) || 0) + dt * HAZE_RATE * (quality() < 1 ? 0.6 : 1);
        for (; due >= 1; due--) { around(haze, c.x, c.y, CLOUD_R - 0.9, 1); if (!still()) around(motes, c.x, c.y, CLOUD_R, 1); }
        acc.set(c.id, due);
      }
      if (acc.size > seen.length) for (const id of acc.keys()) if (!seen.some((c) => c.id === id)) acc.delete(id);
      for (let i = shed.length - 1; i >= 0; i--) {
        const s = shed[i];
        if (now > s.until) { shed.splice(i, 1); continue; }
        for (s.acc += dt * 26; s.acc >= 1; s.acc--) around(motes, s.x, s.y, 1.1, 1);
      }
    },
    event(ev) {
      const x = ev.x * PPM, y = ev.y * PPM;
      switch (ev.k) {
        case 'swell': if (shed.length < 12) shed.push({ x: ev.x, y: ev.y, until: performance.now() + 900, acc: 0 }); cue('steam', ev.x, ev.y, 0.25); break;
        case 'burst': gust.emitParticleAt(x, y, some(14)); around(haze, ev.x, ev.y, CLOUD_R - 1, some(16)); around(motes, ev.x, ev.y, CLOUD_R * 0.8, some(22)); cue('steam', ev.x, ev.y, 0.8); break;
        case 'spring': gust.emitParticleAt(x, y, some(3)); break;
        case 'rear': cue('charge', ev.x, ev.y, 0.4); break;
        case 'strike': cue('swing', ev.x, ev.y, 0.8); break;
        case 'bite': drops.emitParticleAt(x, y, some(8)); cue('yank', ev.x, ev.y, 0.7); break;
        case 'cut': drops.emitParticleAt(x, y, some(12)); break;
        case 'drop': drops.emitParticleAt(x, y, some(4)); break;
        case 'splash': drops.emitParticleAt(x, y, some(26)); gust.emitParticleAt(x, y, some(8)); break;
      }
    },
    setVisible(v) { for (const em of all) { em.setVisible(v); if (!v) em.killAll(); } },
    destroy() { for (const em of all) em.destroy(); acc.clear(); shed.length = 0; },
  };
}
