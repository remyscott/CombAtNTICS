// What the browser draws that only the Mycelium has (shared/biomes/README.md), over its kinds (shared/biomes/mycelium.parts.js):
//   a puff           breathes a few spores while it is ripe; swelling, it sheds them hard and a ring grows out to as far
//                    as its cloud will reach, so a pilot sees how far to run before it goes
//   its cloud        haze and motes for as long and as far as it does harm, its edge marked by a slow ring
//   a lasher         rearing, it drools and a red arc shows how far its jaw can strike; the strike whips air
//   a rot sac        oozes where it hangs, trails slime as it falls, and splashes out to where it hurts
//   a springcap      a puff of spores and a ring of air when it throws
// Particles come from pooled emitters (ctx.part), capped by the graphics tier; the rings are one Graphics.
import { FX_TEX, FX_SIZE } from '../fx.js';

const SHEET = ['f0', 'f1', 'f2', 'f3'];
const CLOUD_R = 3.6, PUFF_FUSE = 0.9, SAC_R = 2.8, LASH_REACH = 5.6, LASH_REAR = 0.7;   // mycelium.parts.js
const HAZE_RATE = 13;               // puffs of haze a second in one cloud, at High
const PER = [0, 0.5, 1, 1.6];       // particles at each tier (0 Minimal draws none of this), against High
const SPORE = 0xd8e870, SLIME = 0xb4c83a, RAW = 0xff6a4a;

export default function create({ scene, PPM, DEPTH, tier, still, things, view, cue, part }) {
  const swell = (peak) => ({ onEmit: () => 0, onUpdate: (p, k, t) => peak * Math.sin(Math.PI * t) });
  const haze = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speedX: { min: -14, max: 14 }, speedY: { min: -16, max: 6 }, lifespan: { min: 1100, max: 1900 }, scale: { start: (1.1 * PPM) / FX_SIZE.puff, end: (1.9 * PPM) / FX_SIZE.puff }, alpha: swell(0.34), tint: [0x9aa83a, 0xb8c060, 0x7f8f3a] }, DEPTH.core + 2);
  const motes = part(FX_TEX.ember, { speed: { min: 8, max: 46 }, angle: { min: 0, max: 360 }, lifespan: { min: 900, max: 2000 }, scale: { start: 0.34, end: 0.1 }, alpha: swell(0.95), tint: [0xe8f08a, 0xc8e060, 0xfff4c0], blendMode: 'ADD' }, DEPTH.core + 3);
  const gust = part(FX_TEX.puff, { frame: SHEET, rotate: { min: 0, max: 360 }, speed: { min: 60, max: 230 }, angle: { min: 0, max: 360 }, lifespan: { min: 380, max: 760 }, scale: { start: 0.5, end: 1.9 }, alpha: { start: 0.6, end: 0 }, tint: [0xd8d890, 0xa8b048] }, DEPTH.core + 2);
  const drops = part(FX_TEX.ember, { speed: { min: 70, max: 300 }, angle: { min: 195, max: 345 }, gravityY: 760, lifespan: { min: 380, max: 900 }, scale: { start: 0.75, end: 0.25 }, alpha: { start: 1, end: 0.5 }, tint: [0x9fb034, 0x74842a, 0xc8d858] }, DEPTH.core + 3);
  // slow, heavy drops: what oozes off a sac, drools from a jaw, trails behind a sac on its way down
  const ooze = part(FX_TEX.ember, { speedX: { min: -8, max: 8 }, speedY: { min: 10, max: 40 }, gravityY: 520, lifespan: { min: 500, max: 1000 }, scaleX: { start: 0.32, end: 0.18 }, scaleY: { start: 0.5, end: 0.7 }, alpha: { start: 0.95, end: 0.4 }, tint: [0xa8bc3a, 0x7d8a2e, 0xc8d858] }, DEPTH.core + 3);
  // what a ripe puff breathes out: few, slow, rising
  const breath = part(FX_TEX.ember, { speedX: { min: -10, max: 10 }, speedY: { min: -34, max: -10 }, lifespan: { min: 1400, max: 2600 }, scale: { start: 0.22, end: 0.06 }, alpha: swell(0.8), tint: [0xe8f08a, 0xfff4c0], blendMode: 'ADD' }, DEPTH.core + 1);
  const all = [haze, motes, gust, drops, ooze, breath], CAPS = [90, 90, 40, 70, 40, 30];
  const g = scene.add.graphics().setDepth(DEPTH.core + 1);
  const acc = new Map();          // cloud id -> the share of a puff of haze still owed
  const shed = [], rings = [], rears = [];   // puffs about to burst; rings running out; lashers rearing
  let clock = 0, beat = 0, lastTier = -1, shown = true;

  const T = () => tier();
  const some = (n) => { const k = n * PER[T()] * (still() ? 0.5 : 1); return k <= 0 ? 0 : Math.max(1, Math.round(k)); };
  const around = (em, x, y, r, n) => { for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, d = r * Math.sqrt(Math.random()); em.emitParticleAt((x + Math.cos(a) * d) * PPM, (y + Math.sin(a) * d) * PPM, 1); } };
  const at = (em, x, y, n) => { const c = some(n); if (c) em.emitParticleAt(x * PPM, y * PPM, c); };
  const seen = (x, y, m = 4) => { const v = view(); return x * PPM > v.x - m * PPM && x * PPM < v.right + m * PPM && y * PPM > v.y - m * PPM && y * PPM < v.bottom + m * PPM; };
  // a ring running out from (x, y) to r m in `dur` s: `fill` the colour of the reach it marks
  const ringOut = (x, y, r, dur, color, w = 0.16) => { if (rings.length < 16) rings.push({ x, y, r, dur, t: 0, color, w }); };

  return {
    update(now, dt) {
      g.clear();
      if (!shown || dt > 0.25) return;
      const tr = T();
      if (tr !== lastTier) { lastTier = tr; all.forEach((e, i) => { e.maxAliveParticles = Math.max(1, Math.round(CAPS[i] * PER[tr])); }); }
      if (!tr) return;
      clock += dt; beat += dt;
      // the clouds: haze over all they reach, and a slow ring at the edge of it
      const clouds = things('myceliumCloud');
      for (const c of clouds) {
        if (!seen(c.x, c.y, CLOUD_R + 2)) continue;
        let due = (acc.get(c.id) || 0) + dt * HAZE_RATE * PER[tr];
        for (; due >= 1; due--) { around(haze, c.x, c.y, CLOUD_R - 0.9, 1); if (!still()) around(motes, c.x, c.y, CLOUD_R, 1); }
        acc.set(c.id, due);
        const p = still() ? 0.5 : 0.5 + 0.5 * Math.sin(clock * 3 + c.id);
        g.lineStyle(0.07 * PPM, SPORE, 0.16 + 0.12 * p).strokeCircle(c.x * PPM, c.y * PPM, (CLOUD_R + 0.05 * p) * PPM);
        if (tr >= 3) g.lineStyle(0.3 * PPM, SLIME, 0.05 + 0.04 * p).strokeCircle(c.x * PPM, c.y * PPM, (CLOUD_R - 0.2) * PPM);
      }
      if (acc.size > clouds.length) for (const id of acc.keys()) if (!clouds.some((c) => c.id === id)) acc.delete(id);
      // a puff about to go: spores shaken off it, faster as it nears, and its reach growing out round it
      for (let i = shed.length - 1; i >= 0; i--) {
        const s = shed[i], k = (clock - s.t0) / PUFF_FUSE;
        if (k > 1.15) { shed.splice(i, 1); continue; }
        for (s.acc += dt * (14 + 30 * k) * PER[tr]; s.acc >= 1; s.acc--) around(motes, s.x, s.y, 1.1, 1);
        const r = CLOUD_R * Math.min(1, k), flick = still() ? 0.5 : 0.5 + 0.5 * Math.sin(clock * (18 + 30 * k));
        g.fillStyle(SPORE, 0.05 + 0.07 * k).fillCircle(s.x * PPM, s.y * PPM, r * PPM);
        g.lineStyle((0.06 + 0.06 * k) * PPM, SPORE, (0.35 + 0.45 * k) * (0.6 + 0.4 * flick)).strokeCircle(s.x * PPM, s.y * PPM, r * PPM);
      }
      // a lasher rearing: how far its jaw will reach, red, brighter until it strikes
      for (let i = rears.length - 1; i >= 0; i--) {
        const r = rears[i], k = (clock - r.t0) / LASH_REAR;
        if (k > 1) { rears.splice(i, 1); continue; }
        const flick = still() ? 0.5 : 0.5 + 0.5 * Math.sin(clock * (14 + 26 * k));
        g.lineStyle((0.05 + 0.07 * k) * PPM, RAW, (0.2 + 0.5 * k) * (0.6 + 0.4 * flick)).strokeCircle(r.x * PPM, r.y * PPM, LASH_REACH * PPM);
      }
      // rings running out: a burst's cloud, a sac's splash, a springcap's throw
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i], k = (r.t += dt) / r.dur;
        if (k >= 1) { rings.splice(i, 1); continue; }
        const e = 1 - (1 - k) * (1 - k);
        g.lineStyle(r.w * (1 - k * 0.6) * PPM, r.color, 0.75 * (1 - k)).strokeCircle(r.x * PPM, r.y * PPM, r.r * e * PPM);
        if (tr >= 3) g.fillStyle(r.color, 0.1 * (1 - k)).fillCircle(r.x * PPM, r.y * PPM, r.r * e * PPM);
      }
      // so many beats a second, whatever the frame rate: the slow life of what stands about
      if (beat < 0.1) return;
      beat = 0;
      const chance = 0.5 * PER[tr] * (still() ? 0.4 : 1);
      for (const s of things('myceliumSac')) if ((s.scale || 1) > 0.9 && Math.random() < chance * 0.5 && seen(s.x, s.y)) ooze.emitParticleAt((s.x + (Math.random() - 0.5) * 0.3) * PPM, (s.y + 0.95) * PPM, 1);
      for (const s of things('myceliumSacFall')) if (seen(s.x, s.y)) ooze.emitParticleAt((s.x + (Math.random() - 0.5) * 0.6) * PPM, (s.y - 0.4) * PPM, Math.max(1, some(2)));
      for (const j of things('myceliumJawOpen')) if (Math.random() < 0.9 && seen(j.x, j.y)) ooze.emitParticleAt(j.x * PPM, j.y * PPM, Math.max(1, some(1)));
      if (tr >= 2) for (const p of things('myceliumPuff')) if ((p.scale || 1) >= 1 && Math.random() < chance * 0.35 && seen(p.x, p.y)) around(breath, p.x, p.y - 0.4, 0.6, 1);
    },
    event(ev) {
      if (!shown || !T()) return;
      const x = ev.x * PPM, y = ev.y * PPM;
      switch (ev.k) {
        case 'swell': if (shed.length < 12) shed.push({ x: ev.x, y: ev.y, t0: clock, acc: 0 }); at(gust, ev.x, ev.y, 2); cue('steam', ev.x, ev.y, 0.25); break;
        case 'burst':
          for (let i = shed.length - 1; i >= 0; i--) if (Math.hypot(shed[i].x - ev.x, shed[i].y - ev.y) < 2) shed.splice(i, 1);
          at(gust, ev.x, ev.y, 14); around(haze, ev.x, ev.y, CLOUD_R - 1, some(16)); around(motes, ev.x, ev.y, CLOUD_R * 0.8, some(22));
          ringOut(ev.x, ev.y, ev.r || CLOUD_R, 0.4, SPORE, 0.22); cue('steam', ev.x, ev.y, 0.8); break;
        case 'choke': around(motes, ev.x, ev.y, 0.6, some(4)); at(gust, ev.x, ev.y, 1); break;
        case 'spring': at(gust, ev.x, ev.y - 0.3, 4); around(motes, ev.x, ev.y - 0.3, 1.2, some(6)); ringOut(ev.x, ev.y - 0.2, 2.2, 0.3, 0xa8f0d0, 0.1); break;
        case 'rear':
          if (rears.length < 8) rears.push({ x: ev.x1 ?? ev.x, y: ev.y1 ?? ev.y, t0: clock });
          at(ooze, ev.x, ev.y, 3); cue('charge', ev.x, ev.y, 0.4); break;
        case 'strike':
          for (let i = rears.length - 1; i >= 0; i--) if (Math.hypot(rears[i].x - ev.x, rears[i].y - ev.y) < LASH_REACH + 0.6) rears.splice(i, 1);
          at(gust, ev.x, ev.y, 2); cue('swing', ev.x, ev.y, 0.8); break;
        case 'bite': drops.emitParticleAt(x, y, some(8)); at(gust, ev.x, ev.y, 2); cue('yank', ev.x, ev.y, 0.7); break;
        case 'cut': drops.emitParticleAt(x, y, some(12)); at(ooze, ev.x, ev.y, 4); break;
        case 'drop': drops.emitParticleAt(x, y, some(4)); break;
        case 'splash': drops.emitParticleAt(x, y, some(26)); at(gust, ev.x, ev.y, 8); ringOut(ev.x, ev.y, ev.r || SAC_R, 0.35, SLIME, 0.2); break;
      }
    },
    setVisible(v) { shown = v; g.setVisible(v); for (const em of all) { em.setVisible(v); if (!v) em.killAll(); } if (!v) { shed.length = rings.length = rears.length = 0; } },
    destroy() { for (const em of all) em.destroy(); g.destroy(); acc.clear(); shed.length = rings.length = rears.length = 0; },
  };
}
