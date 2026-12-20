// What the browser draws that only the Dry Wash has (shared/biomes/README.md): the sand that closes over what sinks in a
// pit and the slow draw of its surface, the dust and grit a slide sheds before and as it goes, the dynamite's wire and
// the fuse that burns along it (charring the wire behind it, the crate's own fuse spitting, the blast's reach drawn
// while it burns), and the wash's wind lifting sand off the floor when it blows.
// Graphics quality (README "Motion and graphics quality"): Low keeps every tell (the burning fuse and the blast ring,
// the ripples, the grit off a rock about to go) at half the particles; High adds the fuse's smoke, the dust over a pit
// that has hold of something and the blown sand; Ultra the sand forever trickling into a pit, a second glow on the fuse
// and more of everything.
import { FX_TEX } from '../fx.js';
import { TICK_RATE } from '/shared/constants.js';
import { GUST, FUSE, CHARGE_R } from '/shared/biomes/drywash.parts.js';

const PIT = { hw: 3, d: 3 };      // a pit's half width and depth, m (drywash.parts.js drywashQuicksand)
const SAND = 0xb98f52, LIT = 0xe8c98c, DARK = 0x7d5c30, WIRE = 0x2a1a14, ASH = 0x6a625a;
const LEVEL = [0, 0.5, 1, 1.7];   // particles by graphics tier, of High's
const STUB = [0.1, -0.9];         // the fuse stub on a crate, from its middle (drywashCharge's look)

export default function create(ctx) {
  const { scene, part, client, PPM, DEPTH, quality, flat, still, things, view } = ctx;
  const tier = ctx.tier || (() => (flat() ? 0 : quality() < 1 ? 1 : 2));
  const back = scene.add.graphics().setDepth(DEPTH.prop - 1), front = scene.add.graphics().setDepth(DEPTH.core + 6);
  const glow = scene.add.graphics().setDepth(DEPTH.core + 6.5).setBlendMode('ADD');
  const dust = part(FX_TEX.puff, {
    frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedY: { min: -30, max: 40 }, speedX: { min: -70, max: 70 }, gravityY: 40,
    lifespan: { min: 600, max: 1500 }, scale: { start: 0.35, end: 1.5 }, alpha: { start: 0.42, end: 0 }, tint: [0xcaa070, 0xb0805a],
  }, DEPTH.core + 5);
  const grit = part(FX_TEX.ember, {
    speedY: { min: -60, max: 90 }, speedX: { min: -60, max: 60 }, gravityY: 900, lifespan: { min: 400, max: 900 }, scale: { min: 0.1, max: 0.24 }, alpha: { start: 1, end: 0.4 }, tint: [0xd8a878, 0x96593a],
  }, DEPTH.core + 5);
  const spark = part(FX_TEX.ember, {
    speed: { min: 60, max: 220 }, angle: { min: 200, max: 340 }, gravityY: 500, lifespan: { min: 160, max: 420 }, scale: { start: 0.34, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xfff4c0, 0xffc050, 0xff8a30], blendMode: 'ADD',
  }, DEPTH.core + 6);
  const smoke = part(FX_TEX.puff, {
    frame: ['f0', 'f1', 'f2', 'f3'], rotate: { min: 0, max: 360 }, speedX: { min: -12, max: 12 }, speedY: { min: -50, max: -20 }, lifespan: { min: 500, max: 1100 }, scale: { start: 0.12, end: 0.6 }, alpha: { start: 0.35, end: 0 }, tint: [0x8a8076, 0x6a625a],
  }, DEPTH.core + 5);
  // sand off the floor in the wind: streaks low along it, faint (it is not the fight)
  let blow = 1;
  const drift = part(FX_TEX.streak, { speedX: { onEmit: () => blow * (300 + Math.random() * 200) }, speedY: { min: -10, max: 6 }, lifespan: { min: 400, max: 800 }, scaleX: { min: 0.4, max: 1 }, scaleY: 0.1, alpha: { start: 0.22, end: 0 }, tint: 0xd8b880 }, DEPTH.terrain + 0.5);
  const caps = [[dust, 50], [grit, 90], [spark, 80], [smoke, 30], [drift, 40]];
  const list = [back, front, glow, dust, grit, spark, smoke, drift];
  let fuse = null;                // the fire on a wire: { px, py, cx, cy, plunger, charge (ids), t, s }
  const lit = [];                 // crates going up: { id, x, y, t, till } (s of our own clock)
  const spent = new Set();        // plungers whose wire has burnt
  const creaks = [];              // rocks about to go: { x, y, w, till }
  let clock = 0, T = -1, sunk = 0, rim = 0, sand = 0, burn = 0;

  const retier = () => { const t = tier(); if (t === T) return; T = t; for (const [e, c] of caps) e.maxAliveParticles = Math.max(1, Math.round(c * (LEVEL[t] || 0.5))); };
  retier();
  const inView = (wv, x, y, m) => x > wv.x / PPM - m && x < wv.right / PPM + m && y > wv.y / PPM - m && y < wv.bottom / PPM + m;
  // how many of n (at High) this tier throws; a fraction is a chance
  const count = (n) => { const w = n * (LEVEL[T] || 0.5) * (still() ? 0.4 : 1); return Math.floor(w) + (Math.random() < w % 1 ? 1 : 0); };
  const emit = (e, x, y, n, w = 0, h = 0) => { for (let i = count(n); i > 0; i--) e.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, (y + (Math.random() - 0.5) * h) * PPM, 1); };
  const puff = (x, y, w, n) => { emit(dust, x, y, n, w, 0.6); emit(grit, x, y, n * 1.6, w); };
  const byId = (name, id) => { if (id == null) return null; for (const o of things(name)) if (o.id === id) return o; return null; };
  const nearest = (name, x, y, most) => { let best = null, d0 = most; for (const o of things(name)) { const d = Math.hypot(o.x - x, o.y - y); if (d < d0) { d0 = d; best = o; } } return best; };

  // the wire from a plunger to its crate, u 0..1 along it (sagging between, as it is drawn)
  const wireAt = (px, py, cx, cy, u) => {
    if (u <= 0) return [px, py];
    if (u >= 1) return [cx, cy];
    const y0 = py + 0.36, y1 = cy + 0.4;
    return [px + (cx - px) * u, y0 + (y1 - y0) * u - 0.05 * Math.abs(Math.sin(u * 9))];
  };
  const strokeWire = (g, px, py, cx, cy, from, to, w, color, a) => {
    g.lineStyle(w * PPM, color, a).beginPath();
    let [x, y] = wireAt(px, py, cx, cy, from);
    g.moveTo(x * PPM, y * PPM);
    for (let i = Math.ceil(from * 8 + 1e-6); i < to * 8; i++) { [x, y] = wireAt(px, py, cx, cy, i / 8); g.lineTo(x * PPM, y * PPM); }
    [x, y] = wireAt(px, py, cx, cy, to);
    g.lineTo(x * PPM, y * PPM).strokePath();
  };

  function drawPits(now, dt, wv) {
    const sinks = things('drywashSink');
    sunk += dt; rim += dt;
    for (const q of things('drywashQuicksand')) {
      if (!inView(wv, q.x, q.y, 5)) continue;
      const top = q.y - PIT.d / 2, s = sinks.find((o) => Math.abs(o.x - q.x) < 1), deep = s ? Math.max(0, s.y - 0.3 - top) : 0, t = still() ? 0.3 : now / 1000;
      // in front of what is sinking: the sand it has gone into, dished towards it
      if (deep > 0.04) {
        front.fillStyle(SAND, 0.84).beginPath();
        front.moveTo((q.x - PIT.hw) * PPM, (top + PIT.d) * PPM).lineTo((q.x - PIT.hw) * PPM, top * PPM);
        for (let i = 1; i < 12; i++) { const u = i / 6 - 1; front.lineTo((q.x + u * PIT.hw) * PPM, (top + Math.min(0.35, deep * 0.3) * (1 - u * u)) * PPM); }
        front.lineTo((q.x + PIT.hw) * PPM, top * PPM).lineTo((q.x + PIT.hw) * PPM, (top + PIT.d) * PPM).closePath().fillPath();
        // sand running in round it, and (High up) dust stirred off the surface as it goes down
        if (sunk > 0.09) { emit(grit, q.x, top + 0.1, 1.5, 3); if (T >= 2 && Math.random() < 0.35) emit(dust, q.x, top - 0.1, 1, 2.4); }
      }
      // (Ultra) a grain or two forever sliding in off the rim
      if (T >= 3 && rim > 0.25 && !still()) { const d = Math.random() < 0.5 ? -1 : 1; grit.emitParticleAt((q.x + d * (PIT.hw - 0.2)) * PPM, (top + 0.05) * PPM, 1); }
      // ripples drawn slowly in to the middle, faster when it has hold of something: the tell that this floor is not one
      const rate = deep > 0.04 ? 0.55 : 0.12, rings = T >= 3 ? 7 : 5;
      for (let i = 0; i < rings; i++) {
        const u = 1 - ((t * rate + i / rings) % 1), x = u * (PIT.hw - 0.15), y = top + 0.07 + (1 - u) * (0.16 + Math.min(0.3, deep * 0.25)), a = Math.min(1, (1 - u) * 5) * Math.min(1, u * 4);
        for (const d of [-1, 1]) {
          front.lineStyle(0.07 * PPM, DARK, 0.75 * a).lineBetween((q.x + d * x) * PPM, y * PPM, (q.x + d * (x + 0.42)) * PPM, (y - 0.08) * PPM);
          front.lineStyle(0.04 * PPM, LIT, 0.8 * a).lineBetween((q.x + d * x) * PPM, (y - 0.06) * PPM, (q.x + d * (x + 0.42)) * PPM, (y - 0.14) * PPM);
        }
      }
    }
    if (sunk > 0.09) sunk = 0;
    if (rim > 0.25) rim = 0;
  }

  function drawWires(wv) {
    const charges = things('drywashCharge');
    if (!charges.length) return;
    for (const p of things('drywashPlunger')) {
      if (!inView(wv, p.x, p.y, 20)) continue;
      let c = null, best = 20;
      for (const o of charges) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < best) { best = d; c = o; } }
      if (!c) continue;
      if (fuse && fuse.plunger === p.id) continue;   // (the burning one is drawn with its fire)
      if (spent.has(p.id)) strokeWire(back, p.x, p.y, c.x, c.y, 0, 1, 0.06, ASH, 0.9);
      else strokeWire(back, p.x, p.y, c.x, c.y, 0, 1, 0.07, WIRE, 1);
    }
  }

  // The fuse: the fire runs along the wire from the plunger, the wire black and spent behind it, sparks and smoke off the
  // burning point; then the crate's own stub spits until it goes. While it burns the blast's reach is drawn round the crate.
  function drawFuse(dt, wv) {
    if (fuse) {
      fuse.t += dt;
      const P = byId('drywashPlunger', fuse.plunger), C = byId('drywashCharge', fuse.charge);
      if (P) { fuse.px = P.x; fuse.py = P.y; }
      if (C) { fuse.cx = C.x; fuse.cy = C.y; }
      const u = fuse.t / (fuse.s * 0.8);   // (there a moment before it goes up)
      if (u >= 1 || fuse.charge != null && !C) { if (fuse.plunger != null) spent.add(fuse.plunger); fuse = null; }
      else {
        const { px, py, cx, cy } = fuse;
        strokeWire(back, px, py, cx, cy, 0, u, 0.06, ASH, 0.9);
        strokeWire(back, px, py, cx, cy, u, 1, 0.07, WIRE, 1);
        const [x, y] = wireAt(px, py, cx, cy, u), flick = still() ? 1 : 0.75 + 0.5 * Math.random();
        if (inView(wv, x, y, 3)) {
          glow.fillStyle(0xff8a30, 0.35 * flick).fillCircle(x * PPM, y * PPM, 0.32 * PPM);
          glow.fillStyle(0xfff0c0, 0.95).fillCircle(x * PPM, y * PPM, 0.08 * PPM * flick);
          if (T >= 3) glow.fillStyle(0xffb040, 0.12 * flick).fillCircle(x * PPM, y * PPM, 0.8 * PPM);
          for (burn += dt * 70; burn >= 1; burn--) emit(spark, x, y, 1);
          if (T >= 2 && Math.random() < dt * 14) emit(smoke, x, y - 0.1, 1);
        }
      }
    }
    for (let i = lit.length - 1; i >= 0; i--) {
      const L = lit[i], C = byId('drywashCharge', L.id);
      if (!C || clock > L.till) { lit.splice(i, 1); continue; }
      L.x = C.x; L.y = C.y;
      if (!inView(wv, C.x, C.y, CHARGE_R + 1)) continue;
      // the reach of the blast, closing in and quickening as the fuse runs down
      const k = Math.max(0, Math.min(1, (clock - L.t) / (L.till - L.t))), beat = still() ? 0.6 : 0.5 + 0.5 * Math.sin(clock * (10 + 26 * k));
      glow.lineStyle(0.08 * PPM, 0xff6a2a, (0.12 + 0.28 * k) * (0.6 + 0.4 * beat)).strokeCircle(C.x * PPM, C.y * PPM, CHARGE_R * PPM);
      if (T >= 2) glow.fillStyle(0xff6a2a, 0.04 + 0.06 * k * beat).fillCircle(C.x * PPM, C.y * PPM, CHARGE_R * PPM);
      // the crate's own stub, lit
      const sx = C.x + STUB[0], sy = C.y + STUB[1];
      glow.fillStyle(0xffa040, 0.3 + 0.3 * beat).fillCircle(sx * PPM, sy * PPM, (0.2 + 0.12 * k) * PPM).fillStyle(0xfff0c0, 0.9).fillCircle(sx * PPM, sy * PPM, 0.06 * PPM);
      if (Math.random() < dt * (8 + 20 * k)) emit(spark, sx, sy, 1);
    }
  }

  // A rock about to go: grit trickling off it between the creaks, so it is plain which one.
  function drawCreaks(dt, wv) {
    for (let i = creaks.length - 1; i >= 0; i--) {
      const c = creaks[i];
      if (clock > c.till) { creaks.splice(i, 1); continue; }
      if (inView(wv, c.x, c.y, 3) && Math.random() < dt * 30) emit(grit, c.x, c.y, 1, c.w);
    }
  }

  // The wash's wind (drywash.parts.js, the tumbleweed): a gust one way or the other every GUST seconds.
  function drawWind(dt, wv) {
    if (T < 2 || still()) return;
    const t = (client.serverTick || 0) / TICK_RATE, n = Math.floor(t / GUST), u = t / GUST - n;
    if (u > 0.4) return;
    const g = Math.sin((u / 0.4) * Math.PI);
    blow = n & 1 ? -1 : 1;
    for (sand += dt * (T >= 3 ? 18 : 10) * g; sand >= 1; sand--) {
      const x = wv.x / PPM + Math.random() * wv.width / PPM, y = wv.y / PPM + (0.3 + Math.random() * 0.7) * wv.height / PPM;
      drift.emitParticleAt(x * PPM, y * PPM, 1);
    }
    // a tumbleweed bowling along kicks up a little dust
    if (g > 0.5) for (const w of things('drywashTumbleweed')) if (inView(wv, w.x, w.y, 1) && Math.random() < dt * 3 * g) emit(dust, w.x, w.y + 0.5, 1, 0.6);
  }

  return {
    event(ev) {
      if (ev.k === 'crack') { puff(ev.x, ev.y, ev.w, 3); creaks.push({ x: ev.x, y: ev.y, w: ev.w, till: clock + 0.3 }); if (creaks.length > 12) creaks.shift(); }
      else if (ev.k === 'slide') puff(ev.x, ev.y, ev.w, 14);
      else if (ev.k === 'spit') { emit(spark, ev.x, ev.y, 6, 0.2); emit(smoke, ev.x, ev.y, 1); }
      else if (ev.k === 'fuse') {
        const P = nearest('drywashPlunger', ev.x, ev.y, 1), C = nearest('drywashCharge', ev.x2, ev.y2, 2);
        fuse = { px: ev.x, py: ev.y, cx: ev.x2, cy: ev.y2, plunger: P?.id, charge: C?.id, t: 0, s: ev.s || FUSE };
        if (C) { lit.push({ id: C.id, x: C.x, y: C.y, t: clock, till: clock + fuse.s + 0.3 }); if (lit.length > 6) lit.shift(); }
      }
    },
    update(now, dt) {
      dt = Math.min(dt, 0.1);
      clock += dt;
      retier();
      const wv = view();
      back.clear(); front.clear(); glow.clear();
      drawPits(now, dt, wv);
      drawWires(wv);
      drawFuse(dt, wv);
      drawCreaks(dt, wv);
      drawWind(dt, wv);
    },
    setVisible(v) {
      for (const o of list) o.setVisible(v);
      if (!v) { back.clear(); front.clear(); glow.clear(); for (const [e] of caps) e.killAll?.(); fuse = null; lit.length = 0; creaks.length = 0; }
    },
    destroy() { for (const o of list) o.destroy(); list.length = 0; fuse = null; lit.length = 0; creaks.length = 0; spent.clear(); },
  };
}
