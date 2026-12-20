// What the browser draws that only this biome has (shared/biomes/README.md): the frost shaken off an icicle before it
// drops, ice flying when something breaks, the freezing jets and the spit of frost before each, fog, and the cracks
// running through thin ice. Everything else here is drawn by its kind (shared/biomes/coldstore.parts.js).
// The tells are drawn where the harm will be: a burst line frosts the floor as far as its jet will blow before it goes,
// and the jet is a streaming bore of cold with ice glinting in it; an icicle about to drop glints at its point; a cloud
// of fog shows its edge; a swinging bale sheds rime. Particles and caps follow the graphics setting (tier).
import { FX_TEX } from '../fx.js';
import { JET_LEN, JET_TELL, FOG_R } from '/shared/biomes/coldstore.parts.js';

const SHEET = ['f0', 'f1', 'f2', 'f3'];
const WHITE = [0xeaf6ff, 0xbfe2f6, 0xd8f0ff];
const COLD = 0x8fdcff, PALE = 0xeaf8ff;
const MUL = [0, 0.5, 1, 1.7], CAP = [0, 0.5, 1, 2];   // particles and caps by tier: Minimal, Low, High, Ultra
// the cracks in a sheet of thin ice, m from its middle: [when (the share of its time), points]
const CRACKS = [
  [0.1, [[-0.5, -0.2], [-0.2, 0], [-0.45, 0.2]]], [0.1, [[-0.2, 0], [0.5, -0.08]]],
  [0.45, [[0.5, -0.08], [0.9, 0.2]]], [0.45, [[0.5, -0.08], [1.2, -0.2]]], [0.45, [[-0.5, -0.2], [-1.1, 0.08], [-1, 0.2]]],
  [0.75, [[-1.1, 0.08], [-2.1, -0.15]]], [0.75, [[0.9, 0.2], [1.5, 0.02], [2.15, 0.12]]], [0.75, [[0.1, -0.2], [0.2, 0.2]]],
];

export default function create({ scene, PPM, DEPTH, quality, tier, still, cue, part, view, things }) {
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
  // ice glinting in a jet's stream, one for each way it blows
  const glintOf = (dir) => part(FX_TEX.ember, {
    speedX: dir > 0 ? { min: 6 * PPM, max: 12 * PPM } : { min: -12 * PPM, max: -6 * PPM }, speedY: { min: -0.6 * PPM, max: 0.6 * PPM },
    lifespan: { min: 300, max: 600 }, scale: { start: 0.24, end: 0.04 }, alpha: { start: 1, end: 0 }, tint: [0xffffff, PALE, COLD], blendMode: 'ADD',
  }, DEPTH.core + 5);
  const glints = { 1: glintOf(1), [-1]: glintOf(-1) };
  const all = [puffs, fogs, chips, dust, jets[1], jets[-1], glints[1], glints[-1]];
  const pools = [[puffs, 60], [fogs, 70], [chips, 90], [dust, 60], [jets[1], 80], [jets[-1], 80], [glints[1], 50], [glints[-1], 50]];
  const lines = scene.add.graphics().setDepth(DEPTH.terrain + 1);
  const glow = scene.add.graphics().setDepth(DEPTH.core + 4).setBlendMode('ADD');   // the tells and the jets' cores
  const T = () => (tier ? tier() : quality() < 1 ? 1 : 2);
  let tierWas = -1, lit = false;
  const fitCaps = (t) => { if (t !== tierWas) { tierWas = t; for (const [em, cap] of pools) em.maxAliveParticles = Math.max(4, Math.round(cap * CAP[t])); } };
  const seen = (x, y, m) => { const v = view(); return x > v.x - m && x < v.right + m && y > v.y - m && y < v.bottom + m; };   // px
  const bales = new Map();   // a bale's view id -> where it was last frame (m)

  const going = [];      // what is blowing or shaking now: { k, x, y, d, r, l, left (s), acc }
  const cracks = [];     // sheets that are cracking: { x, y, n, left }
  let drawn = false;
  const rnd = (a) => (Math.random() - 0.5) * 2 * a;
  const RATE = { creak: 26, hiss: 16, jet: 48, fog: 20 };   // particles a second

  // What is about to hurt, and what is hurting, drawn where it will: g in px, u its share of its time gone.
  function tell(g, u, d, t, tr, calm, q, step) {
    const P = PPM;
    if (g.k === 'hiss') {
      // the floor frosts over as far as the jet will blow, brighter and pulsing faster as it comes; the mouth whitens
      const beat = calm ? 0.8 : 0.6 + 0.4 * Math.sin(t * (10 + 26 * u)), far = g.x + d * g.l;
      const H = 1.1 * P;   // the half height it freezes over (coldstore.parts.js blow)
      glow.fillStyle(COLD, (0.05 + 0.16 * u) * beat).fillRect(Math.min(g.x, far), g.y - H, g.l, 2 * H);
      glow.lineStyle(0.08 * P, PALE, (0.2 + 0.5 * u) * beat).lineBetween(g.x, g.y + H, far, g.y + H).lineBetween(g.x, g.y - H, far, g.y - H);
      glow.lineStyle(0.1 * P, PALE, (0.3 + 0.5 * u) * beat).lineBetween(far, g.y - H, far, g.y + H);
      glow.fillStyle(PALE, 0.25 + 0.5 * u * beat).fillCircle(g.x, g.y, (0.25 + 0.3 * u) * P);
      if (tr >= 3) glow.fillStyle(COLD, 0.12 * u * beat).fillCircle(g.x, g.y, (0.9 + 0.6 * u) * P);
      for (let k = Math.floor((10 + 30 * u) * q * step + Math.random()); k > 0; k--) chips.emitParticleAt(g.x + d * Math.random() * 0.3 * P, g.y + rnd(0.2 * P), 1);
    } else if (g.k === 'jet') {
      // a streaming bore of cold, tapering in at the mouth and out at its end, streaks running down it
      const out = Math.min(1, (g.all - g.left) / 0.15), thin = Math.min(1, g.left / 0.3), L = g.l * out, n = 10, top = [], foot = [];
      const half = (s) => (0.25 + 0.65 * s) * P * thin, wob = (s, p) => (calm ? 0 : 0.06 * P * Math.sin(s * 15 - t * 30 + p));
      for (let i = 0; i <= n; i++) { const s = i / n, x = g.x + d * L * s; top.push({ x, y: g.y - half(s) + wob(s, 0) }); foot.unshift({ x, y: g.y + half(s) + wob(s, 2) }); }
      if (tr >= 3) glow.fillStyle(COLD, 0.08 * thin).fillPoints(top.map((p, i) => ({ x: p.x, y: p.y - 0.35 * P * (i / n) })).concat(foot.map((p, i) => ({ x: p.x, y: p.y + 0.35 * P * (1 - i / n) }))), true);
      glow.fillStyle(COLD, 0.16 * thin).fillPoints(top.concat(foot), true);
      for (let i = 0, m = tr >= 2 ? 8 : 5; i < m; i++) {
        const s0 = calm ? i / m : (i * 0.37 + t * 3.2) % 1, s1 = Math.min(1, s0 + 0.18), v = ((i * 0.618) % 1) * 1.4 - 0.7;
        glow.lineStyle(0.05 * P, PALE, 0.5 * thin).lineBetween(g.x + d * L * s0, g.y + v * half(s0), g.x + d * L * s1, g.y + v * half(s1));
      }
      // where it ends it billows out along the floor
      if (out >= 1) for (let k = Math.floor(6 * q * step * thin + Math.random() * 0.5); k > 0; k--) fogs.emitParticleAt(g.x + d * L * (0.85 + 0.15 * Math.random()), g.y + rnd(0.5 * P), 1);
    } else if (g.k === 'creak') {
      // the icicle glints at its point as it shakes loose
      const tip = g.y + 3.1 * g.sz * P * 0.9, beat = calm ? 0.8 : Math.sin(t * 40) > 0 ? 1 : 0.35;
      glow.fillStyle(PALE, (0.35 + 0.5 * u) * beat).fillCircle(g.x, tip, (0.12 + 0.1 * u) * P);
      glow.fillStyle(COLD, (0.12 + 0.2 * u) * beat).fillCircle(g.x, tip, (0.4 + 0.3 * u) * P);
      if (tr >= 2) glow.lineStyle(0.04 * P, PALE, 0.4 * u * beat).lineBetween(g.x - 0.5 * P, tip, g.x + 0.5 * P, tip).lineBetween(g.x, tip - 0.5 * P, g.x, tip + 0.5 * P);
    } else if (g.k === 'fog') {
      // the edge of the cloud, as far as it freezes, swelling in and fading out over its time
      const a = Math.sin(Math.PI * Math.min(1, u * 1.15)), spin = calm ? 0 : t * 0.6;
      glow.lineStyle(0.06 * P, COLD, 0.28 * a).strokeCircle(g.x, g.y, g.r);
      glow.fillStyle(COLD, 0.05 * a).fillCircle(g.x, g.y, g.r);
      for (let i = 0, m = 6 + 4 * tr; i < m; i++) { const b = spin + (i / m) * Math.PI * 2; glow.fillStyle(PALE, 0.35 * a).fillCircle(g.x + Math.cos(b) * g.r, g.y + Math.sin(b) * g.r, 0.07 * P); }
    }
  }

  return {
    event(ev) {
      const x = ev.x * PPM, y = ev.y * PPM;
      if (ev.k === 'smash') {
        const w = (ev.w || 0.3) * PPM;
        for (let i = 0, n = Math.round(16 * MUL[T()] * (ev.s || 1)); i < n; i++) chips.emitParticleAt(x + rnd(w), y - Math.random() * 6, 1);
        for (let i = 0, n = Math.round(4 * MUL[T()] * (ev.s || 1)) + 1; i < n; i++) puffs.emitParticleAt(x + rnd(w), y, 1);
        for (let i = cracks.length - 1; i >= 0; i--) if (Math.abs(cracks[i].x - ev.x) < 0.5 && Math.abs(cracks[i].y - ev.y) < 0.5) cracks.splice(i, 1);
        cue?.('break', ev.x, ev.y, 0.6);
      } else if (ev.k === 'crack') {
        const c = cracks.find((o) => o.x === ev.x && o.y === ev.y);
        if (c) { c.n = ev.n; c.left = 1.4; } else if (cracks.length < 12) cracks.push({ x: ev.x, y: ev.y, n: ev.n, left: 1.4 });
        for (let i = 0; i < 3; i++) chips.emitParticleAt(x + rnd(1.2 * PPM), y - 0.25 * PPM, 1);
        cue?.('thud', ev.x, ev.y, 0.35);
      } else if (RATE[ev.k] && going.length < 16) {
        if (ev.k !== 'hiss') cue?.(ev.k === 'creak' ? 'thud' : 'steam', ev.x, ev.y, 0.45);
        const left = ev.k === 'creak' ? 0.7 : ev.s || (ev.k === 'hiss' ? JET_TELL : 1);
        going.push({ k: ev.k, x, y, d: ev.d || 1, r: (ev.r || FOG_R) * PPM, l: (ev.l || JET_LEN - 0.95) * PPM, sz: ev.s || 1, left, all: left, acc: 1 });
      }
    },
    update(now, dt) {
      const tr = T();
      if (!tr) return;
      fitCaps(tr);
      const calm = still(), q = MUL[tr] * (calm ? 0.5 : 1), step = Math.min(dt, 0.1), t = now / 1000;
      if (lit) glow.clear();
      lit = false;
      for (let i = going.length - 1; i >= 0; i--) {
        const g = going[i], u = 1 - g.left / g.all, d = g.d > 0 ? 1 : -1;
        g.left -= step; g.acc += RATE[g.k] * q * step;
        if (seen(g.x, g.y, (g.l || g.r) + 3 * PPM)) { lit = true; tell(g, u, d, t, tr, calm, q, step); }
        for (; g.acc >= 1; g.acc--) {
          if (g.k === 'jet') { jets[d].emitParticleAt(g.x, g.y + rnd(0.12 * PPM), 1); if (Math.random() < 0.6) glints[d].emitParticleAt(g.x + d * Math.random() * 0.3 * g.l, g.y + rnd(0.5 * PPM), 1); }
          else if (g.k === 'creak') dust.emitParticleAt(g.x + rnd(0.7 * PPM), g.y + Math.random() * 0.4 * PPM, 1);
          else if (g.k === 'hiss') puffs.emitParticleAt(g.x + g.d * Math.random() * 0.7 * PPM, g.y + rnd(0.15 * PPM), 1);
          else { const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * g.r * 0.85; fogs.emitParticleAt(g.x + Math.cos(a) * r, g.y + Math.sin(a) * r, 1); }
        }
        if (g.left <= 0) going.splice(i, 1);
      }
      // a swinging bale sheds rime as it goes, more the faster it swings
      const hung = things('coldstoreBale');
      for (const b of hung) {
        const was = bales.get(b.id), v = was ? Math.hypot(b.x - was.x, b.y - was.y) / Math.max(step, 0.001) : 0;
        if (was) { was.x = b.x; was.y = b.y; was.seen = now; } else bales.set(b.id, { x: b.x, y: b.y, seen: now });
        if (v > 2.5 && v < 40 && seen(b.x * PPM, b.y * PPM, 2 * PPM)) for (let k = Math.floor((v - 2.5) * 3 * q * step + Math.random()); k > 0; k--) dust.emitParticleAt((b.x + rnd(0.7)) * PPM, (b.y + rnd(0.8)) * PPM, 1);
      }
      if (bales.size > hung.length) for (const [id, o] of bales) if (o.seen !== now) bales.delete(id);
      // Ultra: now and then a glint runs down an icicle
      if (tr >= 3 && !calm) for (const c of things('coldstoreIcicle')) if (Math.random() < step * 0.6 && seen(c.x * PPM, c.y * PPM, PPM)) dust.emitParticleAt(c.x * PPM, (c.y + Math.random() * 2.4 * (c.scale || 1)) * PPM, 1);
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
      lines.setVisible(v); glow.setVisible(v);
      if (!v) { glow.clear(); lit = false; bales.clear(); }
      for (const p of all) { p.setVisible(v); if (!v) p.killAll?.(); }
      if (!v) { going.length = cracks.length = 0; }
    },
    destroy() { for (const p of all) p.destroy(); lines.destroy(); glow.destroy(); going.length = cracks.length = 0; bales.clear(); },
  };
}
