// What the browser draws that only the Reactor Hall has (shared/biomes/README.md): the drive stems the control rods
// hang from and the lamps that flash before they fall, the arc and the sparks that climb the terminals before it, the
// core running critical and going up, and the pulse of an accelerator. Where each thing stands is read off
// the strip and when off the server's tick, as the sim does it; what only the sim knows comes as 'biome' events.
// Beyond the light: grit shaken off a rod's latch and the sparks where it lands, sparks crawling out of the terminals and
// spraying off what an arc strikes, the core spitting from its seams and steaming as it runs down, a loose fuel slug fizzing with the reach of its blast marked round it, and the light that
// runs round an accelerator's coils. The core's explosion (blowUp) is the arena's own (scene.js blast) with a torn
// front of fire (textures.js bakeFireFront, `billow`) that goes out with the sim's ring and stops at the walls. All of it out of pooled emitters, as many as the graphics setting (tier) allows.
import { FX_TEX, FX_SIZE, fireFrontTex, FIRE_FRONT_CREST } from '../fx.js';
import { ROD_LATCH, ROD_FALL, ROD_DROP, ROD_LIFT, rodTime, ARC_PERIOD, ARC_CHARGE, ARC_TIP, arcTime, CORE_FUSE, SLUG_FUSE, SLUG_R } from '/shared/biomes/reactor.parts.js';

const COOL = 0x46deff, PALE = 0xeaf6ff, ARC = 0x9fc4ff, HEAT = 0xff7a2a, WARN = 0xffb020;
const HALF = 3.75;   // m: half a control rod
const SHEET = ['f0', 'f1', 'f2', 'f3'], ALL = { min: 0, max: 360 };
const MUL = [0, 0.5, 1, 1.7], CAP = [0, 0.5, 1, 2];   // particles and caps by tier: Minimal, Low, High, Ultra

export default function create({ scene, client, PPM, DEPTH, still, quality, tier, cue, shake, boom, map, view, squares, things, part }) {
  const steel = scene.add.graphics().setDepth(DEPTH.prop - 1);                          // what is solid: the stems
  const light = scene.add.graphics().setDepth(DEPTH.fx).setBlendMode('ADD');            // what is light
  const swell = (peak) => ({ onEmit: () => 0, onUpdate: (p, k, u) => peak * Math.sin(Math.PI * u) });
  // blue-white sparks off the electrodes and the rods' latches; orange ones off anything hot; steam, smoke, grit
  const sparks = part(FX_TEX.ember, { speed: { min: 70, max: 340 }, angle: ALL, gravityY: 520, lifespan: { min: 160, max: 480 }, scale: { start: 0.3, end: 0.03 }, alpha: { start: 1, end: 0 }, tint: [0xffffff, 0xcfe0ff, ARC, 0x6f9cff], blendMode: 'ADD' }, DEPTH.fx);
  const fire = part(FX_TEX.ember, { speed: { min: 90, max: 420 }, angle: ALL, gravityY: 640, lifespan: { min: 260, max: 760 }, scale: { start: 0.4, end: 0.05 }, alpha: { start: 1, end: 0 }, tint: [0xfff0c0, 0xffb050, HEAT, 0xff5a1a], blendMode: 'ADD' }, DEPTH.fx);
  const steam = part(FX_TEX.puff, { frame: SHEET, rotate: ALL, speedX: { min: -22, max: 22 }, speedY: { min: -80, max: -26 }, lifespan: { min: 700, max: 1400 }, scale: { start: 0.35, end: 1.5 }, alpha: swell(0.32), tint: [0xe4eef4, 0xc8d8e2] }, DEPTH.prop + 1);
  const smoke = part(FX_TEX.puff, { frame: SHEET, rotate: ALL, speedX: { min: -40, max: 40 }, speedY: { min: -60, max: -14 }, lifespan: { min: 1200, max: 2200 }, scale: { start: 0.6, end: 2.4 }, alpha: swell(0.3), tint: [0x3a3632, 0x4a423c, 0x2a2624] }, DEPTH.prop + 1);
  const grit = part(FX_TEX.ember, { speedX: { min: -30, max: 30 }, speedY: { min: -20, max: 60 }, gravityY: 700, lifespan: { min: 300, max: 700 }, scale: { min: 0.1, max: 0.2 }, alpha: { start: 0.9, end: 0.3 }, tint: [0x8a9096, 0x5c6268, 0xb0b8be] }, DEPTH.prop + 1);
  const shimmer = part(FX_TEX.puff, { frame: SHEET, rotate: ALL, speedX: { min: -12, max: 12 }, speedY: { min: -90, max: -40 }, lifespan: { min: 600, max: 1100 }, scale: { start: 0.5, end: 1.6 }, alpha: swell(0.12), tint: [0xff8a3a, 0xffc070], blendMode: 'ADD' }, DEPTH.prop + 1);
  // the core's explosion: billows of flame carried out on its front, and the black smoke it leaves standing in the hall
  const billow = part(FX_TEX.fire, { frame: SHEET, rotate: ALL, speed: { min: 60, max: 230 }, angle: ALL, gravityY: -70, lifespan: { min: 450, max: 1250 }, scale: { start: 1.1, end: 3.1 }, alpha: { start: 0.6, end: 0 }, color: [0xfff2cc, 0xffc060, 0xff8030, 0xc8401a, 0x4a1408], blendMode: 'ADD' }, DEPTH.fx);
  const pall = part(FX_TEX.puff, { frame: SHEET, rotate: ALL, speedX: { min: -46, max: 46 }, speedY: { min: -64, max: -6 }, lifespan: { min: 2200, max: 4400 }, scale: { start: 1.5, end: 4.6 }, alpha: swell(0.8), tint: [0x1c1816, 0x2c2622, 0x120f0e] }, DEPTH.proj - 1);
  const pools = [[billow, 150], [pall, 90], [sparks, 140], [fire, 160], [steam, 50], [smoke, 40], [grit, 50], [shimmer, 30]];
  let rods = [], arcs = [], tierWas = -1, shown = true;
  const bolts = [], cores = [], pulses = [];   // live effects, each with the time it ends
  const rodWas = new Map();                     // rod -> s into its cycle last frame (to catch the frame it lands)
  const slugs = new Map();                      // a fuel slug's view id -> when it was first seen
  const P = (m) => m * PPM;
  const seen = (x, y, r) => { const v = view(); return P(x + r) > v.x && P(x - r) < v.right && P(y + r) > v.y && P(y - r) < v.bottom; };
  const near = (list, x, y) => list.find((v) => Math.abs(v.x - x) < 0.5 && Math.abs(v.y - y) < 0.5);
  const T = () => (tier ? tier() : quality() < 1 ? 1 : 2);
  const rnd = (a) => (Math.random() - 0.5) * 2 * a;
  // `k` particles (a rate times dt is fine: the fraction is thrown on the odds) at (x, y) m, scattered `j` m, flying
  // within `deg` either side of the bearing `at` (degrees; all round if not given)
  const spray = (em, x, y, k, j = 0, at = null, deg = 30) => {
    const c = Math.floor(k * MUL[T()] * (still() ? 0.5 : 1) + Math.random());
    if (c <= 0) return;
    if (at != null) em.setEmitterAngle({ min: at - deg, max: at + deg });
    for (let i = 0; i < c; i++) em.emitParticleAt(P(x + rnd(j)), P(y + rnd(j)), 1);
    if (at != null) em.setEmitterAngle(ALL);
  };
  const fitCaps = (t) => {
    if (t === tierWas) return;
    tierWas = t;
    for (const [em, cap] of pools) em.maxAliveParticles = Math.max(4, Math.round(cap * CAP[t]));
    smoke.setParticleLifespan(t >= 3 ? { min: 1800, max: 3400 } : { min: 1200, max: 2200 });   // Ultra: longer smoke
  };

  // ---- the core's fire: two layers of the front, turning over each other, and the glow at the heart. A set for each core
  // running at once, kept and used again. The two fronts are fans cut to the walls (`reach`, m along each of RAYS).
  const RAYS = 64, TAU = Math.PI * 2, AFTER = 620;   // AFTER: ms the front takes to die at its reach
  const rigs = [];
  const fan = () => {
    const vertices = new Array((RAYS + 2) * 4).fill(0.5), indices = [];
    for (let i = 1; i <= RAYS; i++) indices.push(0, i, i + 1, 0);
    return scene.add.mesh2d(0, 0, fireFrontTex(scene), vertices, indices, false).setRenderAsTriangles(true).setDepth(DEPTH.fx).setBlendMode('ADD').setVisible(false);
  };
  const takeRig = () => {
    let g = rigs.find((o) => !o.busy);
    if (!g) rigs.push(g = { front: fan(), body: fan(), heart: scene.add.image(0, 0, FX_TEX.ember).setDepth(DEPTH.prop + 1).setBlendMode('ADD').setVisible(false) });
    g.busy = true;
    return g;
  };
  const hideRig = (g) => { g.front.setVisible(false); g.body.setVisible(false); g.heart.setVisible(false); };
  const dropRig = (c) => { hideRig(c.rig); c.rig.busy = false; };
  const newCore = (ev, at) => { const c = { x: ev.x, y: ev.y, r: ev.r, at, vent: 0, beat: -1, rig: takeRig(), reach: null }; c.reach = reachOf(c); cores.push(c); return c; };
  // How far the fire gets each way before the ground stops it (m; past the ring's reach where nothing does).
  function reachOf(c) {
    const out = [], L = c.r * 1.3;
    for (let i = 0; i < RAYS; i++) {
      const a = (i / RAYS) * TAU, hit = client.sim?.raycast(c.x, c.y, c.x + Math.cos(a) * L, c.y + Math.sin(a) * L, (e) => !!e?.isGround);
      out.push(hit ? hit.fraction * L : L);
    }
    // round the edge of what a wall shadows (2.4 m a ray at most), rather than a straight cut out of the fire
    for (let n = 1; n <= 2 * RAYS; n++) { const i = n % RAYS, j = (2 * RAYS - n) % RAYS; out[i] = Math.min(out[i], out[(i + RAYS - 1) % RAYS] + 2.4); out[j] = Math.min(out[j], out[(j + 1) % RAYS] + 2.4); }
    return out;
  }
  // Lay a front with its crest at `r` m round core `c`, turned by `spin`.
  const layFan = (m, c, r, spin, tint, alpha) => {
    const v = m.vertices, H = r / FIRE_FRONT_CREST;
    for (let i = 0; i <= RAYS; i++) {
      const a = (i / RAYS) * TAU, d = Math.min(H, c.reach[i % RAYS] + 0.3), k = (0.5 * d) / H, j = (i + 1) * 4;
      v[j] = P(Math.cos(a) * d); v[j + 1] = P(Math.sin(a) * d);
      v[j + 2] = 0.5 + Math.cos(a + spin) * k; v[j + 3] = 0.5 + Math.sin(a + spin) * k;
    }
    v[0] = v[1] = 0;
    m.setPosition(P(c.x), P(c.y)).setTint(tint).setAlpha(Math.max(0, Math.min(1, alpha))).setVisible(alpha > 0.01);
  };
  const layHeart = (c, r, tint, alpha) => c.rig.heart.setPosition(P(c.x), P(c.y)).setScale(P(r) / FX_SIZE.ember).setTint(tint).setAlpha(Math.max(0, Math.min(1, alpha))).setVisible(alpha > 0.01);
  // Bits of the casing thrown off core `c`, `n` of them, v0..v1 m/s.
  const throwPlates = (c, n, v0, v1, tint, hot) => {
    for (let i = 0, m = Math.round(n * Math.min(1, MUL[T()])); i < m; i++) {
      const a = ((i + Math.random() * 0.6) / m) * TAU, v = v0 + Math.random() * (v1 - v0);
      boom.fragment(boom.frags[i % 3], c.x + Math.cos(a) * 2.4, c.y + Math.sin(a) * 2.4, Math.cos(a) * v, Math.sin(a) * v - 4, 0.22 + Math.random() * 0.34, 1.2 + Math.random() * 1.1, 18, tint, hot, hot);
    }
  };
  // The core goes up: a blue-white snap of the bare core, then the fireball, the casing thrown out burning, fire off
  // whatever the front has reached, a second detonation in the middle, and smoke that hangs over it.
  function blowUp(c) {
    const { x, y, r } = c, w = Array.from({ length: 16 }, (_, i) => Math.ceil(Math.min(1, c.reach[i * (RAYS / 16)] / r) * 10));
    const from = Math.hypot(x - client.focus.x, y - client.focus.y), close = Math.max(0, 1 - from / 32), t = T();
    if (!still()) shake(46 * close);
    boom.keyed(() => {
      boom.flash(x, y, 0xc8f4ff, r * 2.4, 5, 0.12);
      boom.flash(x, y, 0xff8a34, r * 2.4, 3.2, 1.8);
      boom.blast(x, y, r, { glow: 0xffa850, ember: 0xff4a18, ring: null, few: 0.8, reach: w });
      throwPlates(c, 16, 9, 26, 0xa08e84, true);
      boom.sparkSpray(x, y, Math.round(26 * MUL[t]), 0, -1, TAU, 14, 38);
    });
    boom.scorch(x, y, r * 0.62);
    cue('boom', x, y, 1, { r: 9 });
    const n = t >= 2 ? 5 : 3, turn = Math.random() * TAU;
    for (let i = 0; i < n; i++) {
      const g = Math.floor(((i + Math.random() * 0.5) / n + turn / TAU) * RAYS) % RAYS, a = (g / RAYS) * TAU, d = Math.max(1.5, Math.min(c.reach[g] - 0.7, r * (0.5 + 0.3 * Math.random())));
      boom.later(0.14 + i * 0.09, () => boom.blast(x + Math.cos(a) * d, y + Math.sin(a) * d, 1.9, { few: 0.5, ring: null, glow: 0xffb060 }));
    }
    boom.later(0.55, () => {
      boom.blast(x, y, r * 0.52, { glow: 0xffc070, ring: null, reach: w.map((v) => Math.min(10, Math.ceil(v / 0.52))) });
      cue('boom', x, y, 0.8, { r: 5 });
      if (!still()) shake(24 * close);
    });
    // the smoke: rolling out behind the front, then more of it off the burnt-out core
    for (let i = 0; i < 6; i++) boom.later(0.2 + i * 0.14, () => {
      if (!shown) return;
      for (let j = 0; j < 12; j++) { const g = Math.floor(Math.random() * RAYS), a = (g / RAYS) * TAU, d = Math.min(c.reach[g] - 0.6, r * (0.15 + 0.8 * Math.random())); spray(pall, x + Math.cos(a) * d, y + Math.sin(a) * d, 1, 0.4); }
    });
  }

  // A jagged line from (x0, y0) to (x1, y1), `amp` m off true at most, the same for the same seed.
  const jag = (x0, y0, x1, y1, amp, seed, width, colour, alpha) => {
    const len = Math.hypot(x1 - x0, y1 - y0) || 1, n = Math.max(3, Math.round(len / 0.45)), nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    light.lineStyle(P(width), colour, alpha).beginPath().moveTo(P(x0), P(y0));
    for (let i = 1; i < n; i++) {
      const s = Math.sin((i + 1) * 127.1 + seed * 311.7) * 43758.5453, o = (s - Math.floor(s) - 0.5) * 2 * amp, t = i / n;
      light.lineTo(P(x0 + (x1 - x0) * t + nx * o), P(y0 + (y1 - y0) * t + ny * o));
    }
    light.lineTo(P(x1), P(y1)).strokePath();
  };
  const bolt = (x0, y0, x1, y1, seed, k) => {
    jag(x0, y0, x1, y1, 0.34, seed, 0.5, 0x3a62ff, 0.22 * k);
    jag(x0, y0, x1, y1, 0.34, seed, 0.2, ARC, 0.65 * k);
    jag(x0, y0, x1, y1, 0.34, seed, 0.07, 0xffffff, k);
    if (T() >= 2) jag(x0, y0, x1, y1, 0.75, seed + 7, 0.05, ARC, 0.5 * k);
    if (T() >= 3) jag(x0, y0, x1, y1, 0.34, seed, 1.1, 0x2a48ff, 0.1 * k);   // Ultra: the air round it lit too
  };

  return {
    stand(m) {
      rods = []; arcs = []; rodWas.clear();
      fireFrontTex(scene);   // (baked now, once, not in the frame a core goes)
      for (const k of squares()) for (const f of m.drift.strip.features(k)) { if (f.type === 'reactorRod') rods.push(f); else if (f.type === 'reactorArc') arcs.push(f); }
    },
    event(ev) {
      const now = performance.now();
      if (ev.k === 'arc') {
        bolts.push({ x: ev.x, y: ev.y, x2: ev.x2, y2: ev.y2, end: now + 100, seed: now % 997 });
        if (ev.first) cue('zap', (ev.x + ev.x2) / 2, (ev.y + ev.y2) / 2, 0.7);
        // where it goes to ground throws sparks, the first stroke most
        if (shown && seen(ev.x2, ev.y2, 3)) {
          spray(sparks, ev.x2, ev.y2, ev.first ? 16 : 6, 0.15);
          spray(sparks, ev.x, ev.y, ev.first ? 6 : 2, 0.1);
          if (ev.first && T() >= 2) spray(smoke, ev.x2, ev.y2, 2, 0.2);
        }
      } else if (ev.k === 'critical') {
        const c = newCore(ev, now);
        cue('shieldBreak', ev.x, ev.y, 0.8);
        if (shown && seen(ev.x, ev.y, 4)) { spray(fire, ev.x, ev.y, 24, 2); spray(smoke, ev.x, ev.y, 6, 2.4); throwPlates(c, 8, 5, 13, 0xd8dee2, false); }   // the casing coming off
      } else if (ev.k === 'vent') {
        let c = cores.find((o) => Math.abs(o.x - ev.x) < 1 && Math.abs(o.y - ev.y) < 1);
        if (!c) c = newCore(ev, now - CORE_FUSE * 1000);
        c.vent = now; c.dur = ev.dur * 1000;
        cue('railBlast', ev.x, ev.y, 1);
        c.reach = reachOf(c);   // (blasts may have dug the walls since)
        if (shown && seen(ev.x, ev.y, ev.r)) blowUp(c);
      } else if (ev.k === 'ring') {
        pulses.push({ x: ev.x, y: ev.y, at: ev.at, dir: ev.dir, t: now });
        cue('rail', ev.x, ev.at, 0.35);
        // a jet of sparks out of the side it left by, along the way it is going
        if (shown && seen(ev.x, ev.at, 3)) spray(sparks, ev.x + ev.dir * 0.8, ev.at, 14, 0.4, ev.dir > 0 ? 0 : 180, 14);
      }
    },
    update(now, dt) {
      steel.clear(); light.clear();
      if (!map() || !shown) return;
      const tick = client.serverTick || 0, t0 = performance.now(), tr = T();
      if (!tr) return;
      fitCaps(tr);
      dt = Math.min(dt || 0.016, 0.1);   // s

      // control rods: the stem down from the socket's roof, and the lamps at its tip while it is off its latch
      const hung = things('reactorRod');
      for (const f of rods) {
        if (!seen(f.x, f.y + HALF + f.drop / 2, HALF + f.drop)) continue;
        const v = hung.find((o) => Math.abs(o.x - f.x) < 0.3 && Math.abs(o.y - f.y - HALF - f.drop / 2) < f.drop / 2 + 1.5);
        const t = rodTime(Math.floor(tick), f.phase), was = rodWas.get(f) ?? t;
        rodWas.set(f, t);
        if (!v) continue;
        const top = v.y - HALF, end = f.y + 2 * HALF + f.drop;
        // off its latch: grit and the odd spark shaken out of the socket as it trembles
        if (t > ROD_LATCH && t < ROD_FALL) { spray(grit, f.x, f.y + 0.2, 14 * dt, 0.35); spray(sparks, f.x + rnd(0.3), top, 5 * dt, 0.1, 90, 50); }
        // the frame it lands: sparks fanned up off the floor and dust out to the sides
        if (was < ROD_FALL + ROD_DROP && t >= ROD_FALL + ROD_DROP && t < ROD_FALL + ROD_DROP + 0.3) {
          spray(fire, f.x, end - 0.1, 16, 0.4, 270, 70);
          spray(grit, f.x, end - 0.1, 10, 0.5);
          spray(smoke, f.x, end - 0.3, 3, 0.6);
        }
        // drawn up again, it lets off the coolant it was standing in
        if (was < ROD_LIFT && t >= ROD_LIFT && tr >= 2) spray(steam, f.x, end - 0.4, 4, 0.4);
        if (top > f.y + 0.05) {
          steel.fillStyle(0x3c434c, 1).fillRect(P(f.x - 0.17), P(f.y), P(0.34), P(top - f.y));
          steel.fillStyle(0xb9c4cc, 1).fillRect(P(f.x - 0.09), P(f.y), P(0.1), P(top - f.y));
        }
        const tip = v.y + HALF;
        if (t > ROD_LATCH && t < ROD_FALL) {
          const k = (t - ROD_LATCH) / (ROD_FALL - ROD_LATCH), on = still() ? 0.7 : Math.sin(t * 38) > 0 ? 1 : 0.25;
          light.fillStyle(WARN, 0.85 * on).fillRect(P(f.x - 0.5), P(tip - 1.5), P(1), P(0.72));
          light.fillStyle(WARN, 0.1 + 0.14 * k * on).fillRect(P(f.x - 0.5), P(tip), P(1), P(f.drop - 0.6));   // the way it is about to come
        } else if (t >= ROD_FALL && t < ROD_FALL + ROD_DROP + 0.1 && top > f.y) {
          light.fillStyle(PALE, 0.22).fillRect(P(f.x - 0.32), P(f.y + 0.3), P(0.64), P(Math.max(0, top - f.y)));
        }
      }

      // electrodes: sparks climb both terminals and reach for each other, then the arc itself (from its event)
      const posts = arcs.length ? things('reactorElectrode') : [];
      for (const f of arcs) {
        if (!seen((f.x + f.x2) / 2, (f.y + f.y2) / 2, 8)) continue;
        const t = arcTime(Math.floor(tick), f.phase) - (ARC_PERIOD - ARC_CHARGE);
        if (t < 0 || !near(posts, f.x, f.y) || !near(posts, f.x2, f.y2)) continue;
        const k = Math.min(1, t / ARC_CHARGE), len = Math.hypot(f.x2 - f.x, f.y2 - f.y), ux = (f.x2 - f.x) / len, uy = (f.y2 - f.y) / len;
        const reach = 0.3 + k * k * (len / 2 - ARC_TIP) * 0.7, beat = still() ? 0 : Math.floor(t0 / 55);
        for (const [x, y, s] of [[f.x, f.y, 1], [f.x2, f.y2, -1]]) {
          const tx = x + ux * s * ARC_TIP, ty = y + uy * s * ARC_TIP;
          light.fillStyle(ARC, 0.2 + 0.35 * k).fillCircle(P(tx), P(ty), P(0.25 + 0.45 * k));
          light.fillStyle(0xffffff, 0.5 * k).fillCircle(P(tx), P(ty), P(0.12 + 0.16 * k));
          // sparks crawling off the tip, reaching across the gap, more and faster as it comes on
          spray(sparks, tx, ty, (8 + 46 * k * k) * dt, 0.12, (Math.atan2(uy * s, ux * s) * 180) / Math.PI, 70 - 35 * k);
          jag(tx, ty, tx + ux * s * reach, ty + uy * s * reach, 0.28, beat + x, 0.06, ARC, 0.35 + 0.5 * k);
          if (quality() >= 1) jag(tx, ty, tx + ux * s * reach * 0.7 - uy * 0.5 * k, ty + uy * s * reach * 0.7 + ux * 0.5 * k, 0.2, beat + y + 3, 0.05, ARC, 0.5 * k);
        }
      }
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i], k = (b.end - t0) / 100;
        if (k <= 0) { bolts.splice(i, 1); continue; }
        bolt(b.x, b.y, b.x2, b.y2, b.seed, Math.min(1, k * 1.5));
        light.fillStyle(ARC, 0.5 * k).fillCircle(P(b.x2), P(b.y2), P(0.7));
      }

      // the core: fire standing at the reach of the blast, a second front closing on the core as its time runs down and
      // sparks drawn in after it, then the front going out over everything
      for (let i = cores.length - 1; i >= 0; i--) {
        const c = cores[i], g = c.rig, t = (t0 - c.at) / 1000;
        if (c.vent ? t0 - c.vent > c.dur + 2600 : t > CORE_FUSE + 1) { dropRig(c); cores.splice(i, 1); continue; }
        if (!seen(c.x, c.y, c.r * 1.2)) hideRig(g);
        if (!c.vent) {
          const k = Math.min(1, t / CORE_FUSE), rate = 2 + 6 * k * k, flash = still() ? 0.6 : 0.5 + 0.5 * Math.cos(t * rate * Math.PI * 2 * 0.6);
          if (Math.floor(t * (1.5 + 2.5 * k)) !== c.beat) { c.beat = Math.floor(t * (1.5 + 2.5 * k)); cue('lowHull', c.x, c.y, 0.45); }
          if (!seen(c.x, c.y, c.r * 1.2)) continue;
          // it spits out of its seams, faster as it runs down, and steams off whatever coolant is on it
          for (let n = 0; n < 8; n++) {
            const a = (n / 8) * TAU;
            spray(fire, c.x + Math.cos(a) * 2.2, c.y + Math.sin(a) * 2.2, (1.5 + 9 * k * k) * dt, 0.1, (a * 180) / Math.PI, 18);
          }
          spray(steam, c.x, c.y - 2, (3 + 9 * k) * dt, 1.4);
          if (tr >= 3) spray(shimmer, c.x, c.y - 1.5, (4 + 8 * k) * dt, 1.8);
          const turn = still() ? 0 : t * 0.12;
          layFan(g.body, c, c.r, turn, 0xff9060, 0.2 + 0.3 * k);
          layFan(g.front, c, c.r + (2.3 - c.r) * k, -turn * 2, 0xffd090, 0.35 + 0.4 * k);
          layHeart(c, 5 + 2 * k, HEAT, (0.3 + 0.4 * k) * (0.55 + 0.45 * flash));
          // the last of it: the light goes blue-white and everything loose is drawn in
          if (k > 0.8) {
            const q = (k - 0.8) / 0.2, a = Math.random() * TAU, d = Math.min(c.reach[Math.floor((a / TAU) * RAYS)], 5.5);
            boom.sparkSpray(c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, Math.random() < (20 + 60 * q) * MUL[tr] * dt ? 2 : 0, -Math.cos(a), -Math.sin(a), 0.3, 9, 16);
            layHeart(c, 7 - 2.5 * q, 0xbff0ff, 0.55 + 0.45 * q);
          }
        } else {
          const ms = t0 - c.vent, u = ms / c.dur;
          if (!c.sent) c.sent = new Uint8Array(RAYS);
          if (!seen(c.x, c.y, c.r * 1.2)) continue;
          const over = Math.max(0, ms - c.dur) / AFTER, r = 2.3 + (c.r - 2.3) * Math.min(1, u) + 0.7 * Math.min(1, over), fade = Math.max(0, 1 - over) ** 1.5;
          layFan(g.front, c, r, 0.4 + u * 0.12, over > 0 ? 0xffa060 : 0xffffff, fade);
          layFan(g.body, c, Math.max(1, r * 0.93), 2.1 - u * 0.12, 0xffa060, 0.8 * fade);
          layHeart(c, 6.5, 0xff7a30, 0.9 * Math.max(0, 1 - ms / (c.dur + 2000)));   // the spent core glowing out
          if (u < 1.15) for (let n = 0, m = 4 + 4 * tr; n < m; n++) {   // flame rolling along with the front, and fire thrown off it
            const a = Math.random() * TAU, d = r * (0.72 + 0.24 * Math.random());
            if (c.reach[Math.floor((a / TAU) * RAYS)] < d + 0.4) continue;
            spray(billow, c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, 130 * dt / m, 0.3);
            spray(fire, c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, 160 * dt / m, 0.2, (a * 180) / Math.PI, 25);
          }
          // where it meets a wall, sparks and dust thrown back off it
          for (let n = 0; n < RAYS; n += 2) if (!c.sent[n] && c.reach[n] <= Math.min(r, c.r)) {
            c.sent[n] = 1;
            const a = (n / RAYS) * TAU, cx = Math.cos(a), sy = Math.sin(a), wx = c.x + cx * (c.reach[n] - 0.15), wy = c.y + sy * (c.reach[n] - 0.15);
            boom.sparkSpray(wx, wy, Math.round(3 * MUL[tr]), -cx, -sy, 2.2, 4, 15);
            if (n % 4 === 0) boom.puff(wx, wy, 1, -cx, -sy, { spread: 1.8, speed: 2.2, r: 0.4, r1: 1.7, life: 1.5, color: 0x5a524a, a: 0.45 });
          }
          if (u >= 1) spray(steam, c.x, c.y - 1, 10 * dt, 1.6);
        }
      }

      // a fuel slug: it fizzes as it rolls, and the reach of its blast is marked round it, blinking faster to the end
      const live = things('reactorSlug');
      for (const id of slugs.keys()) if (!live.some((o) => o.id === id)) slugs.delete(id);
      for (const o of live) {
        if (!slugs.has(o.id)) slugs.set(o.id, t0);
        if (!seen(o.x, o.y, SLUG_R)) continue;
        const k = Math.min(1, (t0 - slugs.get(o.id)) / 1000 / SLUG_FUSE), on = still() ? 0.75 : 0.5 + 0.5 * Math.cos(t0 / 1000 * Math.PI * 2 * (2 + 9 * k * k));
        spray(fire, o.x, o.y, (18 + 30 * k) * dt, 0.15, 270, 60);
        spray(smoke, o.x, o.y - 0.2, (3 + 3 * k) * dt, 0.1);
        light.lineStyle(P(0.06 + 0.06 * k), HEAT, (0.25 + 0.5 * k) * on).strokeCircle(P(o.x), P(o.y), P(SLUG_R));
        light.fillStyle(HEAT, (0.03 + 0.07 * k) * on).fillCircle(P(o.x), P(o.y), P(SLUG_R));
        light.fillStyle(0xfff0c8, 0.5 * on).fillCircle(P(o.x), P(o.y), P(0.25 + 0.2 * k));
      }

      // the accelerator at rest: points of light running round its coils, the near side brighter
      for (const r of things('reactorRing')) {
        if (!seen(r.x, r.y, 4)) continue;
        for (let n = 0, m = tr + 1; n < m; n++) {
          const a = ((still() ? 0 : t0 / 1000) * 2.4 + (n / m) * Math.PI * 2) % (Math.PI * 2), x = r.x + Math.cos(a) * 1.0, y = r.y + Math.sin(a) * 3.3, nearSide = Math.cos(a) > 0;
          light.fillStyle(COOL, nearSide ? 0.75 : 0.3).fillCircle(P(x), P(y), P(nearSide ? 0.13 : 0.09));
          if (tr >= 3) light.fillStyle(COOL, nearSide ? 0.16 : 0.06).fillCircle(P(x), P(y), P(0.4));
        }
      }

      // the accelerator: hoops of light thrown out of the side the thing left by
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i], k = (t0 - p.t) / 350;
        if (k >= 1) { pulses.splice(i, 1); continue; }
        for (let n = 0; n < 3; n++) {
          const at = k * (3 + n * 2.2);
          light.lineStyle(P(0.16 * (1 - k) + 0.03), COOL, (1 - k) * (0.85 - n * 0.2)).strokeEllipse(P(p.x + p.dir * at), P(p.y), P(2.2 * (1 - k * 0.4)), P(7.2 * (1 - k * 0.5)));
        }
        light.fillStyle(PALE, 0.4 * (1 - k)).fillEllipse(P(p.x), P(p.at), P(2.4), P(1.1));
      }
    },
    setVisible(v) {
      shown = v; steel.setVisible(v); light.setVisible(v);
      for (const [em] of pools) { em.setVisible(v); if (!v) em.killAll?.(); }
      if (!v) { steel.clear(); light.clear(); for (const g of rigs) hideRig(g); }
    },
    destroy() { steel.destroy(); light.destroy(); for (const [em] of pools) em.destroy(); for (const g of rigs) { g.front.destroy(); g.body.destroy(); g.heart.destroy(); } rigs.length = bolts.length = cores.length = pulses.length = 0; rodWas.clear(); slugs.clear(); },
  };
}
