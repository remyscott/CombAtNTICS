// What the browser draws that only the Scrap Reef has (shared/biomes/README.md): the far side of every ship behind its
// hold, so a hull reads whole where the road runs through it; the magnet's falls, its coil warming (a glow that
// brightens, the field coming up, sparks crawling the face), its field and the filings in it, and the stutter before it
// lets go (sparks off the face at every flicker); an anchor's chain grinding through its broken shackle, and what the
// anchor does to the place it lands.
// Graphics quality (README "Motion and graphics quality"): Low keeps every tell (the warming glow, the stutter's sparks,
// the chain's grind) at half the particles; High is the full look; Ultra adds a second glow on the coil, more filings
// and a wider cloud where an anchor lands.
import { FX_TEX } from '../fx.js';
import { reaching, deckAt, keelAt } from '/shared/biomes/reef.js';
import { h3, N } from '/shared/drift.js';
import { SQ } from '/shared/driftmap.js';
import { SLIP, WARM } from '/shared/biomes/reef.parts.js';

const TOPSIDES = 0x262a31, BOTTOM = 0x351b15, SEAM = 0x14151a, FRAME = 0x4a3a33, PORT = 0x6b5a3c;   // dark: it is behind the fight
const STEPS = 26;
const LEVEL = [0, 0.5, 1, 1.7];   // particles by graphics tier, of High's
const FACE = 1.15;                // m: half the coil's face (reef.parts.js COIL)

export default function create(ctx) {
  const { scene, PPM, DEPTH } = ctx, M = (SQ / N) * PPM;   // px to a cell
  const tier = ctx.tier || (() => (ctx.flat() ? 0 : ctx.quality() < 1 ? 1 : 2));
  let on = true;
  const hulls = new Map();   // ship or ribcage -> its far side
  const falls = scene.add.graphics().setDepth(DEPTH.prop - 1), field = scene.add.graphics().setDepth(DEPTH.fx - 1).setBlendMode('ADD');
  const filings = ctx.part(FX_TEX.streak, { speedY: { min: -560, max: -300 }, angle: 0, rotate: 90, lifespan: { min: 180, max: 340 }, scaleX: { min: 0.25, max: 0.6 }, scaleY: 0.12, alpha: { start: 0, end: 0.8 }, tint: 0xa8dcff, blendMode: 'ADD' }, DEPTH.fx - 1);
  const flakes = ctx.part(FX_TEX.ember, { speed: { min: 40, max: 260 }, angle: { min: 20, max: 160 }, gravityY: 620, lifespan: { min: 300, max: 800 }, scale: { start: 0.35, end: 0 }, alpha: { start: 1, end: 0.2 }, tint: [0xffc070, 0xd06a30, 0xfff0c8] }, DEPTH.fx);
  const dust = ctx.part(FX_TEX.puff, { frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -190, max: 190 }, speedY: { min: -70, max: -8 }, lifespan: { min: 600, max: 1300 }, scale: { start: 0.5, end: 1.7 }, alpha: { start: 0.4, end: 0 }, tint: 0x8a6a54 }, DEPTH.fx);
  const zap = ctx.part(FX_TEX.ember, { speed: { min: 60, max: 280 }, angle: { min: 0, max: 180 }, gravityY: 700, lifespan: { min: 150, max: 450 }, scale: { start: 0.3, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xffffff, 0xbfe8ff, 0x7fd8ff], blendMode: 'ADD' }, DEPTH.fx);
  const caps = [[filings, 60], [flakes, 60], [dust, 30], [zap, 70]];
  let acc = 0, clock = 0, T = -1;
  const retier = () => { const t = tier(); if (t === T) return; T = t; for (const [e, c] of caps) e.maxAliveParticles = Math.max(1, Math.round(c * (LEVEL[t] || 0.5))); };
  retier();
  // n at High, scaled by the tier (a fraction is a chance); w: how wide, m
  const spray = (e, x, y, n, w = 0) => { const k = n * (LEVEL[T] || 0.5) * (ctx.still() ? 0.4 : 1); for (let i = Math.floor(k) + (Math.random() < k % 1 ? 1 : 0); i > 0; i--) e.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, y * PPM, 1); };
  const coils = new Map();          // head id -> { state, since, flips: [s] }: what its coil is doing, from the kinds it shows
  const slips = [];                 // { x, y, till }: a chain slipping through its broken shackle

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
    // the coil of each head: warming, live, or stuttering before it lets go
    const warm = ctx.things('reefCoilWarm'), live = ctx.things('reefCoilLive'), ids = new Set();
    for (const h of heads) {
      ids.add(h.id);
      const fy = h.y + 0.55, on = (list) => list.find((c) => Math.abs(c.x - h.x) < 1.5 && Math.abs(c.y - fy) < 1.2);
      const w = on(warm), l = on(live), state = l ? 'live' : w ? 'warm' : null;
      let c = coils.get(h.id);
      if (!c) coils.set(h.id, c = { state, since: clock, flips: [] });
      if (state !== c.state) {
        // (live and warm by turns, fast: the stutter. Each flicker throws sparks off the face)
        if (state && c.state && clock - c.since < 0.3) { c.flips.push(clock); if (h.x * PPM > wv.x - 100 && h.x * PPM < wv.right + 100) { spray(zap, h.x - FACE, fy, 3); spray(zap, h.x + FACE, fy, 3); } }
        c.state = state; c.since = clock;
      }
      c.flips = c.flips.filter((t) => clock - t < 0.5);
      const x = h.x * PPM, y = fy * PPM;
      if (x < wv.x - 400 || x > wv.right + 400 || y < wv.y - 400 || y > wv.bottom + 400) continue;
      if (c.flips.length) {
        // stuttering: the face flashes hot, about to let go
        const a = still ? 0.4 : 0.25 + 0.4 * Math.random();
        field.fillStyle(0xffd0a0, a).fillRect(x - FACE * PPM, y - 0.07 * PPM, FACE * 2 * PPM, 0.14 * PPM);
        if (T >= 2) field.fillStyle(0xffa060, a * 0.3).fillEllipse(x, y + 0.2 * PPM, FACE * 3 * PPM, 0.9 * PPM);
      } else if (state === 'warm') {
        // warming: the face brightens from dull to hot, the field comes up faint under it, sparks crawl along it
        const k = Math.min(1, (clock - c.since) / WARM), pulse = still ? 1 : 0.75 + 0.25 * Math.sin(clock * (14 + 20 * k));
        field.fillStyle(0xffa030, (0.15 + 0.5 * k) * pulse).fillRect(x - FACE * PPM, y - 0.06 * PPM, FACE * 2 * PPM, 0.12 * PPM);
        if (T >= 3) field.fillStyle(0xffa030, 0.1 * k * pulse).fillEllipse(x, y + 0.15 * PPM, FACE * 2.8 * PPM, 0.8 * PPM);
        for (let i = 1; i <= 2; i++) {
          const wd = (0.45 + i * 0.75) * PPM, deep = (1 + i * 1.5) * PPM;
          field.lineStyle(2, 0x8fd8ff, 0.12 * k * pulse);
          for (const s of [-1, 1]) {
            field.beginPath().moveTo(x + s * 0.25 * PPM, y);
            for (let n = 1; n <= 9; n++) { const q = (n / 9) * Math.PI; field.lineTo(x + s * (0.25 * PPM + (wd * (1 - Math.cos(q))) / 2), y + Math.sin(q) * deep * 0.6); }
            field.strokePath();
          }
        }
        if (!still && Math.random() < dt * (6 + 24 * k)) spray(zap, h.x, fy, 1.5, FACE * 2);
      }
    }
    for (const id of coils.keys()) if (!ids.has(id)) coils.delete(id);
    for (const c of live) {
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
      if (T >= 3) field.fillStyle(0x6fd3ff, 0.05 + (still ? 0 : 0.03 * Math.sin(now * 0.02))).fillEllipse(x, y + 2.5 * PPM, 5 * PPM, 5 * PPM);
      if (!still) for (acc += dt * [0, 17, 34, 58][T]; acc >= 1; acc--) { const r = Math.random(); filings.emitParticleAt(x + (Math.random() - 0.5) * (1.6 + 4.4 * r) * PPM, y + (1.6 + r * 8) * PPM); }
    }
  }

  return {
    stand,
    update(now, dt) {
      if (!on) return;
      dt = Math.min(dt, 0.1);
      clock += dt;
      retier();
      magnets(now, dt);
      // the chain grinding through the broken shackle: sparks and rust off it until it goes
      for (let i = slips.length - 1; i >= 0; i--) {
        const s = slips[i];
        if (clock > s.till) { slips.splice(i, 1); continue; }
        if (Math.random() < dt * 40) spray(zap, s.x, s.y + 0.4, 1.5, 0.4);
        if (Math.random() < dt * 25) spray(flakes, s.x, s.y + 0.5, 1, 0.5);
      }
    },
    event(ev) {
      if (!on) return;
      const x = ev.x * PPM, y = ev.y * PPM;
      if (ev.k === 'slip') { spray(flakes, ev.x, ev.y, 16, 0.4); spray(zap, ev.x, ev.y + 0.3, 8, 0.4); slips.push({ x: ev.x, y: ev.y, till: clock + SLIP }); if (slips.length > 6) slips.shift(); }
      else if (ev.k === 'land') {
        spray(dust, ev.x, ev.y, 9, 1.2); spray(flakes, ev.x, ev.y, 18, 1);
        if (T >= 3) { spray(dust, ev.x - 1.5, ev.y, 4, 1); spray(dust, ev.x + 1.5, ev.y, 4, 1); }
        const v = ctx.view();
        if (!ctx.still() && x > v.x && x < v.right && y > v.y && y < v.bottom) ctx.shake(9);
      }
    },
    setVisible(v) { on = v; for (const o of [falls, field, filings, flakes, dust, zap, ...hulls.values()]) o.setVisible(v); if (!v) { falls.clear(); field.clear(); for (const [e] of caps) e.killAll?.(); slips.length = 0; coils.clear(); } },
    destroy() { for (const o of [falls, field, filings, flakes, dust, zap, ...hulls.values()]) o.destroy(); hulls.clear(); slips.length = 0; coils.clear(); },
  };
}
