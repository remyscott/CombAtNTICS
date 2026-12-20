// What the browser draws that only the Dry Wash has (shared/biomes/README.md): the sand that closes over what sinks in a
// pit and the slow draw of its surface, the dust a slide sheds before and as it goes, the dynamite's wire and the spark
// that runs along it.
import { FX_TEX } from '../fx.js';

const PIT = { hw: 3, d: 3 };      // a pit's half width and depth, m (drywash.parts.js drywashQuicksand)
const SAND = 0xb98f52, LIT = 0xe8c98c, DARK = 0x7d5c30, WIRE = 0x2a1a14;

export default function create(ctx) {
  const { scene, part, PPM, DEPTH, quality, still, things, view } = ctx;
  const back = scene.add.graphics().setDepth(DEPTH.prop - 1), front = scene.add.graphics().setDepth(DEPTH.core + 6);
  const dust = part(FX_TEX.puff, {
    frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedY: { min: -30, max: 40 }, speedX: { min: -70, max: 70 }, gravityY: 40,
    lifespan: { min: 600, max: 1500 }, scale: { start: 0.35, end: 1.5 }, alpha: { start: 0.42, end: 0 }, tint: [0xcaa070, 0xb0805a],
  }, DEPTH.core + 5);
  const grit = part(FX_TEX.ember, {
    speedY: { min: -60, max: 90 }, speedX: { min: -60, max: 60 }, gravityY: 900, lifespan: { min: 400, max: 900 }, scale: { min: 0.1, max: 0.24 }, alpha: { start: 1, end: 0.4 }, tint: [0xd8a878, 0x96593a],
  }, DEPTH.core + 5);
  const spark = part(FX_TEX.ember, {
    speed: { min: 60, max: 220 }, angle: { min: 200, max: 340 }, gravityY: 500, lifespan: { min: 160, max: 420 }, scale: { start: 0.34, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xfff4c0, 0xffc050], blendMode: 'ADD',
  }, DEPTH.core + 6);
  const list = [back, front, dust, grit, spark];
  let fuse = null, sunkAt = 0;    // the spark on a wire: { x, y, x2, y2, t, s }

  const inView = (wv, x, y, m) => x > wv.x / PPM - m && x < wv.right / PPM + m && y > wv.y / PPM - m && y < wv.bottom / PPM + m;
  const puff = (x, y, w, n) => {
    const k = quality() < 1 ? 0.5 : 1;
    for (let i = 0; i < n * k; i++) dust.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, (y + (Math.random() - 0.5) * 0.6) * PPM, 1);
    for (let i = 0; i < n * k * 1.6; i++) grit.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, y * PPM, 1);
  };

  function drawPits(now, dt, wv) {
    const sinks = things('drywashSink');
    for (const q of things('drywashQuicksand')) {
      if (!inView(wv, q.x, q.y, 5)) continue;
      const top = q.y - PIT.d / 2, s = sinks.find((o) => Math.abs(o.x - q.x) < 1), deep = s ? Math.max(0, s.y - 0.3 - top) : 0, t = still() ? 0.3 : now / 1000;
      // in front of what is sinking: the sand it has gone into, dished towards it
      if (deep > 0.04) {
        front.fillStyle(SAND, 0.84).beginPath();
        front.moveTo((q.x - PIT.hw) * PPM, (top + PIT.d) * PPM).lineTo((q.x - PIT.hw) * PPM, top * PPM);
        for (let i = 1; i < 12; i++) { const u = i / 6 - 1; front.lineTo((q.x + u * PIT.hw) * PPM, (top + Math.min(0.35, deep * 0.3) * (1 - u * u)) * PPM); }
        front.lineTo((q.x + PIT.hw) * PPM, top * PPM).lineTo((q.x + PIT.hw) * PPM, (top + PIT.d) * PPM).closePath().fillPath();
        if (now - sunkAt > 90) { sunkAt = now; grit.emitParticleAt((q.x + (Math.random() - 0.5) * 3) * PPM, (top + 0.1) * PPM, 1); }
      }
      // ripples drawn slowly in to the middle, faster when it has hold of something: the tell that this floor is not one
      const rate = deep > 0.04 ? 0.55 : 0.12;
      for (let i = 0; i < 5; i++) {
        const u = 1 - ((t * rate + i / 5) % 1), x = u * (PIT.hw - 0.15), y = top + 0.07 + (1 - u) * (0.16 + Math.min(0.3, deep * 0.25)), a = Math.min(1, (1 - u) * 5) * Math.min(1, u * 4);
        for (const d of [-1, 1]) {
          front.lineStyle(0.07 * PPM, DARK, 0.75 * a).lineBetween((q.x + d * x) * PPM, y * PPM, (q.x + d * (x + 0.42)) * PPM, (y - 0.08) * PPM);
          front.lineStyle(0.04 * PPM, LIT, 0.8 * a).lineBetween((q.x + d * x) * PPM, (y - 0.06) * PPM, (q.x + d * (x + 0.42)) * PPM, (y - 0.14) * PPM);
        }
      }
    }
  }

  function drawWires(wv) {
    const charges = things('drywashCharge');
    if (!charges.length) return;
    for (const p of things('drywashPlunger')) {
      if (!inView(wv, p.x, p.y, 20)) continue;
      let c = null, best = 20;
      for (const o of charges) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < best) { best = d; c = o; } }
      if (!c) continue;
      const y0 = p.y + 0.36, y1 = c.y + 0.4;
      back.lineStyle(0.07 * PPM, WIRE, 1).beginPath();
      back.moveTo(p.x * PPM, p.y * PPM);
      for (let i = 1; i < 8; i++) { const u = i / 8; back.lineTo((p.x + (c.x - p.x) * u) * PPM, (y0 + (y1 - y0) * u - 0.05 * Math.abs(Math.sin(u * 9))) * PPM); }
      back.lineTo(c.x * PPM, c.y * PPM).strokePath();
    }
  }

  return {
    event(ev) {
      if (ev.k === 'crack') puff(ev.x, ev.y, ev.w, 3);
      else if (ev.k === 'slide') puff(ev.x, ev.y, ev.w, 14);
      else if (ev.k === 'spit') spark.emitParticleAt(ev.x * PPM, ev.y * PPM, 4);
      else if (ev.k === 'fuse') fuse = { x: ev.x, y: ev.y + 0.3, x2: ev.x2, y2: ev.y2 + 0.3, t: 0, s: ev.s };
    },
    update(now, dt) {
      const wv = view();
      back.clear(); front.clear();
      drawPits(now, dt, wv);
      drawWires(wv);
      if (fuse) {
        fuse.t += dt;
        const u = fuse.t / (fuse.s * 0.8);   // (there a moment before it goes up)
        if (u >= 1) fuse = null;
        else spark.emitParticleAt((fuse.x + (fuse.x2 - fuse.x) * u) * PPM, (fuse.y + (fuse.y2 - fuse.y) * u) * PPM, 2);
      }
    },
    setVisible(v) { for (const o of list) o.setVisible(v); if (!v) { back.clear(); front.clear(); } },
    destroy() { for (const o of list) o.destroy(); list.length = 0; },
  };
}
