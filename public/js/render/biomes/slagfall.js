// What the browser draws that only the Slagfall has (shared/biomes/README.md), over its kinds (shared/biomes/slagfall.parts.js):
// the run of the slag down a fall and the splash at its foot, the spit of a hornito and the trail of what it throws,
// the flakes off a crust that gives, the dust of a column coming down.
import { FX_TEX } from '../fx.js';

const SHEET4 = ['f0', 'f1', 'f2', 'f3'], POURS = [8, 4, 2, 1].map((n) => ['slagfallPour' + n, n * 0.75]);
const HALF = 1.2;   // m: half a pour's width

export default function create({ scene, PPM, DEPTH, quality, flat, still, cue, shake, view, things, part }) {
  const swell = (peak) => ({ onEmit: () => 0, onUpdate: (p, k, u) => peak * Math.sin(Math.PI * u) });
  const HOT = [0xffe0a0, 0xffa040, 0xff6416];
  const drops = part(FX_TEX.ember, { speedX: { min: -150, max: 150 }, speedY: { min: -330, max: -90 }, gravityY: 900, lifespan: { min: 350, max: 800 }, scale: { start: 0.55, end: 0.08 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 3);
  const embers = part(FX_TEX.ember, { speedX: { min: -14, max: 14 }, speedY: { min: -60, max: -20 }, lifespan: { min: 300, max: 700 }, scale: { start: 0.36, end: 0 }, tint: HOT, blendMode: 'ADD' }, DEPTH.prop + 2);
  const flakes = part(FX_TEX.ember, { speedX: { min: -110, max: 110 }, speedY: { min: -190, max: -30 }, gravityY: 800, lifespan: { min: 350, max: 700 }, scale: { min: 0.3, max: 0.6 }, alpha: { start: 1, end: 0.4 }, tint: [0x3a3634, 0x4c4744, 0x241f1e] }, DEPTH.prop + 3);
  const smoke = part(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedX: { min: -24, max: 24 }, speedY: { min: -70, max: -26 }, lifespan: { min: 900, max: 1900 }, scale: { start: 0.5, end: 2.1 }, alpha: swell(0.3), tint: [0x4a423e, 0x5e5048] }, DEPTH.prop + 1);
  drops.maxAliveParticles = 90; embers.maxAliveParticles = 70; flakes.maxAliveParticles = 60; smoke.maxAliveParticles = 24;
  const all = [drops, embers, flakes, smoke], flow = scene.add.graphics().setDepth(DEPTH.prop + 0.5).setBlendMode('ADD');
  let shown = true, spill = 0, trail = 0, splashes = [];
  const seen = (x, y, m = 3) => { const v = view(); return x > v.x / PPM - m && x < v.right / PPM + m && y > v.y / PPM - m && y < v.bottom / PPM + m; };
  const spray = (em, x, y, n, w = 0) => {
    for (let i = 0, k = Math.max(1, Math.round(n * (still() ? 0.35 : 1) * (quality() < 1 ? 0.5 : 1))); i < k; i++) em.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, y * PPM, 1);
  };

  return {
    event(ev) {
      if (ev.k === 'pour') splashes.push({ x: ev.x, y: ev.y + ev.h, left: ev.dur * 1000 });
      if (!shown || flat()) return;
      // a fall is tall: it is in view if any of it is
      const v = view(), y = ev.h ? Math.max(ev.y, Math.min(ev.y + ev.h, (v.y + v.height / 2) / PPM)) : ev.y;
      if (!seen(ev.x, y)) return;
      switch (ev.k) {
        case 'dribble': spray(embers, ev.x, ev.y + 0.6, 6, 1); spray(smoke, ev.x, ev.y + 0.6, 2, 1); cue('ignite', ev.x, y, 0.4); break;
        case 'pour': spray(drops, ev.x, ev.y + ev.h - 0.1, 16, 2); spray(smoke, ev.x, ev.y + ev.h - 0.3, 5, 2.4); cue('steam', ev.x, y, 0.8); shake?.(0.05); break;
        case 'swell': spray(embers, ev.x, ev.y, 5, 0.8); spray(smoke, ev.x, ev.y - 0.3, 1, 0.4); break;
        case 'lob': spray(drops, ev.x, ev.y - 0.2, 12, 0.8); spray(smoke, ev.x, ev.y - 0.4, 3, 0.8); cue('ignite', ev.x, ev.y, 0.8); break;
        case 'burst': spray(drops, ev.x, ev.y - 0.05, 8, 0.3); spray(smoke, ev.x, ev.y, 1, 0.2); break;
        case 'crack': spray(flakes, ev.x, ev.y - 0.2, 7, 2.6); spray(embers, ev.x, ev.y, 6, 2.4); cue('land', ev.x, ev.y, 0.8); break;
        case 'crust': spray(flakes, ev.x, ev.y - 0.2, 14, 2.6); spray(drops, ev.x, ev.y - 0.1, 8, 2.4); break;
        case 'topple': spray(flakes, ev.x, ev.y - 0.4, 12, 1.4); spray(smoke, ev.x, ev.y - 0.3, 4, 1.6); cue('slam', ev.x, ev.y, 0.6); break;
      }
    },
    update(now, dt) {
      flow.clear();
      splashes = splashes.filter((s) => (s.left -= dt) > 0);
      if (!shown || flat()) return;
      // the slag running down the pour: bright slugs and dark scabs of crust in lanes, each lane at its own pace
      for (const [name, hh] of POURS) for (const p of things(name)) {
        const v = view();
        if ((p.x + 2) * PPM < v.x || (p.x - 2) * PPM > v.right || (p.y + hh) * PPM < v.y || (p.y - hh) * PPM > v.bottom) continue;
        for (let lane = 0; lane < 6; lane++) {
          const x = p.x - HALF + 0.2 + lane * 0.4, gap = 2.1 + ((lane * 5) % 3) * 0.45, run = (now / 1000) * (still() ? 3 : 9 + (lane * 7) % 4) + lane * 1.7, len = 0.7 + ((lane * 3) % 4) * 0.22;
          const top = p.y - hh, bottom = p.y + hh;
          // (laid out from the strip's own rows, so a slug goes on from one length of the pour into the next)
          for (let y = top - len + (((run - (top - len)) % gap) + gap) % gap; y < bottom; y += gap) {
            const a = Math.max(top, y), b = Math.min(bottom, y + len);
            if (b > a) flow.fillStyle(lane & 1 ? 0xffc060 : 0xff8a30, 0.34).fillRect((x - 0.09) * PPM, a * PPM, 0.18 * PPM, (b - a) * PPM);
          }
        }
      }
      // where it lands, and what comes off a gob as it flies
      spill += dt; trail += dt;
      if (spill > 70) {
        spill = 0;
        for (const s of splashes) if (seen(s.x, s.y)) { spray(drops, s.x, s.y - 0.1, 2, HALF * 2); if (Math.random() < 0.3) spray(smoke, s.x, s.y - 0.4, 1, HALF * 2.4); }
      }
      if (trail > 45) { trail = 0; for (const g of things('slagfallGob')) if (seen(g.x, g.y, 1)) spray(embers, g.x, g.y, 1, 0.3); }
    },
    setVisible(v) { shown = v; flow.setVisible(v); for (const e of all) { e.setVisible(v); if (!v) e.killAll?.(); } if (!v) splashes = []; },
    destroy() { flow.destroy(); for (const e of all) e.destroy(); splashes = []; },
  };
}
