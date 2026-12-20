// What the browser draws that only the Scrap Reef has (shared/biomes/README.md): the far side of every ship behind its
// hold, so a hull reads whole where the road runs through it; the magnet's falls and its field; what an anchor does to
// the place it lands.
import { FX_TEX } from '../fx.js';
import { reaching, deckAt, keelAt } from '/shared/biomes/reef.js';
import { h3, N } from '/shared/drift.js';
import { SQ } from '/shared/driftmap.js';

const TOPSIDES = 0x262a31, BOTTOM = 0x351b15, SEAM = 0x14151a, FRAME = 0x4a3a33, PORT = 0x6b5a3c;   // dark: it is behind the fight
const STEPS = 26;

export default function create(ctx) {
  const { scene, PPM, DEPTH } = ctx, M = (SQ / N) * PPM;   // px to a cell
  let on = true;
  const hulls = new Map();   // ship or ribcage -> its far side
  const falls = scene.add.graphics().setDepth(DEPTH.prop - 1), field = scene.add.graphics().setDepth(DEPTH.fx - 1).setBlendMode('ADD');
  const filings = ctx.part(FX_TEX.streak, { speedY: { min: -560, max: -300 }, angle: 0, rotate: 90, lifespan: { min: 180, max: 340 }, scaleX: { min: 0.25, max: 0.6 }, scaleY: 0.12, alpha: { start: 0, end: 0.8 }, tint: 0xa8dcff, blendMode: 'ADD' }, DEPTH.fx - 1);
  const flakes = ctx.part(FX_TEX.ember, { speed: { min: 40, max: 260 }, angle: { min: 20, max: 160 }, gravityY: 620, lifespan: { min: 300, max: 800 }, scale: { start: 0.35, end: 0 }, alpha: { start: 1, end: 0.2 }, tint: [0xffc070, 0xd06a30, 0xfff0c8] }, DEPTH.fx);
  const dust = ctx.part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -190, max: 190 }, speedY: { min: -70, max: -8 }, lifespan: { min: 600, max: 1300 }, scale: { start: 0.5, end: 1.7 }, alpha: { start: 0.4, end: 0 }, tint: 0x8a6a54 }, DEPTH.fx);
  filings.maxAliveParticles = 60; flakes.maxAliveParticles = 60; dust.maxAliveParticles = 30;
  let acc = 0;

  // ---- the far side of a ship -------------------------------------------------------------------------------------
  function farSide(s) {
    const g = scene.add.graphics().setDepth(DEPTH.terrain - 1.2);
    const at = (t, v) => { const u = (t - 0.5) * s.L * s.dir, w = s.flip ? -v : v; return { x: (s.cx + u * s.co - w * s.si) * M, y: (s.cy + u * s.si + w * s.co) * M }; };
    const between = (top, foot) => { const pts = []; for (let i = 0; i <= STEPS; i++) pts.push(at(i / STEPS, top(i / STEPS))); for (let i = STEPS; i >= 0; i--) pts.push(at(i / STEPS, foot(i / STEPS))); return pts; };
    const deck = (t) => deckAt(s, t), keel = (t) => keelAt(s, t), water = s.D * 0.12;
    const along = (v, w, c, a) => { g.lineStyle(w, c, a).beginPath(); let up = false; for (let i = 0; i <= STEPS; i++) { const t = i / STEPS; if (v < deck(t) || v > keel(t)) { up = false; continue; } const p = at(t, v); if (up) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); up = true; } g.strokePath(); };
    g.fillStyle(TOPSIDES, s.ribs ? 0.35 : 0.9).fillPoints(between(deck, (t) => Math.min(keel(t), water)), true);
    g.fillStyle(BOTTOM, s.ribs ? 0.35 : 0.9).fillPoints(between((t) => Math.min(keel(t), water), keel), true);
    // strakes, then the frames standing on them, then a row of ports under the deck
    for (let v = -s.D / 2 + 2; v < s.D / 2; v += 2) along(v, 2, SEAM, 0.7);
    along(water, 3, 0x6a5f52, 0.35);
    for (let u = -s.L / 2 + 1.5; u < s.L / 2; u += 3) { const t = u / s.L + 0.5, a = at(t, deck(t)), b = at(t, keel(t)); g.lineStyle(s.ribs ? 9 : 5, FRAME, 0.55).lineBetween(a.x, a.y, b.x, b.y); }
    if (!s.ribs && !s.low) for (let u = -s.L * 0.36; u < s.L * 0.3; u += 3) { const p = at((u + 1.5) / s.L + 0.5, -s.D / 2 + 3); g.fillStyle(SEAM, 1).fillCircle(p.x, p.y, 0.3 * PPM).fillStyle(PORT, 0.5).fillCircle(p.x, p.y, 0.2 * PPM); }
    return g;
  }
  // The other half of a ribcage: ribs all the way to the ground, behind the road.
  function farRibs(b) {
    const g = scene.add.graphics().setDepth(DEPTH.terrain - 1.2);
    for (let dx = -b.w + 2; dx < b.w - 1; dx += 3) {
      const x = (b.x + dx) * M, lean = (dx / b.w) * 1.6 * M, top = (b.road - b.up + 7.5 * (dx / b.w) ** 2 + 1) * M;
      g.lineStyle(0.55 * PPM, FRAME, 0.55).lineBetween(x, top, x + lean, (b.road + 1) * M);
      g.lineStyle(0.14 * PPM, 0x7a6254, 0.35).lineBetween(x - 0.16 * PPM, top, x + lean - 0.16 * PPM, (b.road + 1) * M);
    }
    return g;
  }
  function stand(map) {
    const st = map.drift.strip, want = new Map();
    const kit = { seed: st.seed, H: st.H, N, roadY: st.roadY, h: (a, c, salt) => h3(a, c, st.seed + 1000 + salt), event: (name, i, span, make) => make(i) };
    for (const k of ctx.squares()) {
      if (k < 0) continue;
      const R = reaching(kit, k);
      for (const s of [...R.ships, ...R.stacked, ...R.under]) want.set(`${st.seed}:${s.seed}`, () => farSide(s));
      for (const b of R.bones) if (b.x + b.w > k * N && b.x - b.w < (k + 1) * N) want.set(`${st.seed}:b${b.seed}`, () => farRibs(b));
    }
    for (const [key, g] of hulls) if (!want.has(key)) { g.destroy(); hulls.delete(key); }
    for (const [key, make] of want) if (!hulls.has(key)) hulls.set(key, make().setVisible(on));
  }

  // ---- the magnet -------------------------------------------------------------------------------------------------
  function magnets(now, dt) {
    falls.clear(); field.clear();
    const heads = ctx.things('reefMagnet');
    if (!heads.length) return;
    for (const t of ctx.things('reefTrolley')) {
      const h = heads.find((m) => Math.abs(m.x - t.x) < 1.5 && m.y > t.y && m.y - t.y < 16);
      if (!h) continue;
      // four parts of wire from the trolley's block to the head's bail
      for (const d of [-0.24, -0.09, 0.09, 0.24]) {
        falls.lineStyle(0.075 * PPM, 0x15171c, 1).lineBetween((t.x + d) * PPM, (t.y + 0.5) * PPM, (h.x + d * 0.5) * PPM, (h.y - 0.85) * PPM);
        falls.lineStyle(0.025 * PPM, 0x8a94a2, 0.8).lineBetween((t.x + d - 0.015) * PPM, (t.y + 0.5) * PPM, (h.x + d * 0.5 - 0.015) * PPM, (h.y - 0.85) * PPM);
      }
    }
    const wv = ctx.view(), still = ctx.still();
    for (const c of ctx.things('reefCoilLive')) {
      const x = c.x * PPM, y = c.y * PPM;
      if (x < wv.x - 400 || x > wv.right + 400 || y < wv.y - 600 || y > wv.bottom + 200) continue;
      // its field: loops from one rim of the face down and back to the other, as filings lie round a magnet
      for (let i = 1; i <= 4; i++) {
        const w = (0.45 + i * 0.75) * PPM, deep = (1 + i * 1.5) * PPM, a = (still ? 0.16 : 0.12 + 0.1 * Math.sin(now * 0.02 - i * 1.3)) * (1.1 - i * 0.15);
        field.lineStyle(2, 0x8fd8ff, a);
        for (const s of [-1, 1]) {
          field.beginPath().moveTo(x + s * 0.25 * PPM, y);
          for (let n = 1; n <= 9; n++) { const q = (n / 9) * Math.PI; field.lineTo(x + s * (0.25 * PPM + (w * (1 - Math.cos(q))) / 2), y + Math.sin(q) * deep * 0.6); }
          field.strokePath();
        }
      }
      if (!still) for (acc += dt * 34 * ctx.quality(); acc >= 1; acc--) { const r = Math.random(); filings.emitParticleAt(x + (Math.random() - 0.5) * (1.6 + 4.4 * r) * PPM, y + (1.6 + r * 8) * PPM); }
    }
  }

  return {
    stand,
    update(now, dt) { if (on) magnets(now, Math.min(dt, 0.1)); },
    event(ev) {
      if (!on) return;
      const x = ev.x * PPM, y = ev.y * PPM;
      if (ev.k === 'slip') flakes.emitParticleAt(x, y, 16);
      else if (ev.k === 'land') { dust.emitParticleAt(x, y, 9); flakes.emitParticleAt(x, y, 18); const v = ctx.view(); if (x > v.x && x < v.right && y > v.y && y < v.bottom) ctx.shake(9); }
    },
    setVisible(v) { on = v; for (const o of [falls, field, filings, flakes, dust, ...hulls.values()]) o.setVisible(v); if (!v) { falls.clear(); field.clear(); } },
    destroy() { for (const o of [falls, field, filings, flakes, dust, ...hulls.values()]) o.destroy(); hulls.clear(); },
  };
}
