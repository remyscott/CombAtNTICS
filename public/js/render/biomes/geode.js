// What the browser draws that only the Geode has (shared/biomes/README.md):
//   a singer ringing   light climbs it from the root, cracks open across it, it trembles, motes of light lift off it, the
//                      spikes it is about to snap shiver with a bright edge, and a thin ring stands out at the reach of its
//                      burst, brighter as it nears; the nearer the burst, the faster
//   its burst          a flash, splinters, glittering dust and a thin shock running out to as far as it reached
//   what flies         shards and shafts thrown fast leave a glint behind them
//   a beam under fire  cracks, more of them the nearer it is to coming down, and crystal dust sifting from the worst
//   standing crystal   (High up) now and then a glint on a singer or a spike; light sweeps up a mirror's faces
// The shapes in one Graphics, drawn from lists that are kept short; particles from pooled emitters (ctx.part), capped by
// the graphics tier.
import { FX_TEX } from '../fx.js';

const LIGHT = 0xf6e8ff, EDGE = 0xd9b0ff, CRACK = 0x2a1650;
const BODY = [[-0.62, 0], [-0.55, -2.5], [0, -3.5], [0.5, -2.7], [0.62, 0]];   // the singer's middle crystal (geode.parts.js)
const VEINS = [[[-0.5, -0.7], [-0.1, -1], [0.1, -0.8], [0.55, -1.2]], [[-0.55, -1.7], [-0.2, -1.5], [0.05, -1.9], [0.5, -1.7]], [[-0.4, -2.6], [0, -2.3], [0.15, -2.6], [0.45, -2.4]], [[0, -3.4], [0.1, -2.9], [-0.1, -2.5], [0.02, -2]]];
const SPIKES = [['geodeTeeth', 1.15, 0.24], ['geodeFang', 2.4, 0.38], ['geodeSpear', 4.2, 0.56]];
const FACES = [[[-1.35, 0.3], [-0.4, -2.75]], [[1.35, 0.3], [0.4, -2.75]]];   // a mirror's two faces, foot to top (geode.parts.js)
const BEAM = [2.6, 0.95];   // half a piece of a beam
const PER = [0, 0.5, 1, 1.6];   // particles at each tier (0 Minimal draws none of this), against High
const BITS = [0, 14, 34, 52], MAX_BITS = 120;

export default function create({ scene, metal, PPM, DEPTH, tier, still, shake, things, view, part }) {
  const g = scene.add.graphics().setDepth(DEPTH.glow - 1), rings = [], bursts = [], bits = [];
  let shown = true, beams = [], look = 0, beat = 0, lastTier = -1;
  const glint = part(FX_TEX.ember, { speed: { min: 0, max: 18 }, angle: { min: 0, max: 360 }, lifespan: { min: 220, max: 520 }, scale: { start: 0.42, end: 0 }, alpha: { start: 1, end: 0 }, tint: [LIGHT, EDGE, 0xffffff], blendMode: 'ADD' }, DEPTH.glow - 1);
  const motes = part(FX_TEX.ember, { speedX: { min: -16, max: 16 }, speedY: { min: -80, max: -30 }, lifespan: { min: 500, max: 1100 }, scale: { start: 0.3, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: [LIGHT, EDGE], blendMode: 'ADD' }, DEPTH.glow - 1);
  const dust = part(FX_TEX.ember, { speed: { min: 30, max: 240 }, angle: { min: 0, max: 360 }, gravityY: 260, lifespan: { min: 500, max: 1400 }, scale: { min: 0.08, max: 0.2 }, alpha: { start: 1, end: 0 }, tint: [LIGHT, EDGE, 0xb890f0], blendMode: 'ADD' }, DEPTH.glow - 1);
  const sift = part(FX_TEX.ember, { speedX: { min: -8, max: 8 }, speedY: { min: 20, max: 60 }, gravityY: 300, lifespan: { min: 500, max: 900 }, scale: { min: 0.07, max: 0.14 }, alpha: { start: 0.9, end: 0.2 }, tint: [0xc9b2f0, 0xf3eaff] }, DEPTH.glow - 1);
  const all = [glint, motes, dust, sift], CAPS = [90, 60, 140, 40];
  const halo = metal.glow(EDGE, 5, { light: true, intensity: 0 });    // one light, for whichever rings loudest (High up)
  const flash = metal.glow(LIGHT, 7, { light: true, intensity: 0 });  // a burst's flash (Ultra)
  halo.setVisible(false); flash.setVisible(false);
  let flashT = 1, flashAt = null;
  const last = new Map();   // a loose piece's last place: id -> [x, y]
  const T = () => tier();
  const some = (n) => { const k = n * PER[T()] * (still() ? 0.5 : 1); return k <= 0 ? 0 : Math.max(1, Math.round(k)); };
  const seen = (x, y, m = 4) => { const v = view(); return x * PPM > v.x - m * PPM && x * PPM < v.right + m * PPM && y * PPM > v.y - m * PPM && y * PPM < v.bottom + m * PPM; };
  const path = (pts, x, y, close) => {
    g.beginPath();
    pts.forEach(([a, b], i) => (i ? g.lineTo((x + a) * PPM, (y + b) * PPM) : g.moveTo((x + a) * PPM, (y + b) * PPM)));
    if (close) g.closePath();
  };

  function drawRing(r, now, dt, tr) {
    const left = Math.max(0, (r.end - now) / 1000), k = 1 - left / r.s, beat = still() ? 0.5 : 0.5 + 0.5 * Math.sin((now - r.t0) * (0.012 + 0.05 * k * k));
    const jx = still() ? 0 : Math.sin(now * 0.11) * 0.06 * k, x = r.x + jx, y = r.foot, top = -3.5 * Math.min(1, 0.15 + k * 1.1);
    // lit from the root up to where the charge has got to
    const lit = BODY.map(([a, b]) => [a, Math.max(b, top)]);
    path(lit, x, y, true);
    g.fillStyle(LIGHT, 0.15 + 0.45 * k + 0.2 * beat * k).fillPath();
    VEINS.forEach((v, i) => { if (k * 4.6 > i + 0.4) { path(v, x, y, false); g.lineStyle(0.05 * PPM, LIGHT, 0.6 + 0.4 * beat).strokePath(); } });
    // what it is about to snap
    for (const [list, len, hw] of r.near) for (const v of list) {
      const c = Math.cos(v.a), s = Math.sin(v.a), j = still() ? 0 : Math.sin(now * 0.09 + v.id) * 0.04 * k;
      const at = (a, b) => [(v.x + c * a - s * (b + j)) * PPM, (v.y + s * a + c * (b + j)) * PPM], p = at(len * 0.15, -hw), q = at(len, 0), e = at(len * 0.15, hw);
      g.lineStyle(0.05 * PPM, LIGHT, (0.2 + 0.7 * k) * (0.5 + 0.5 * beat)).beginPath().moveTo(p[0], p[1]).lineTo(q[0], q[1]).lineTo(e[0], e[1]).strokePath();
    }
    // how far it will reach: a thin ring at the burst's edge, and (High up) a fainter one closing in on it
    const cy = y - 1.8;
    g.lineStyle((0.05 + 0.06 * k) * PPM, EDGE, (0.12 + 0.5 * k) * (0.55 + 0.45 * beat)).strokeCircle(x * PPM, cy * PPM, r.r * PPM);
    if (tr >= 2) g.lineStyle(0.04 * PPM, LIGHT, 0.35 * k).strokeCircle(x * PPM, cy * PPM, r.r * (1.6 - 0.6 * k) * PPM);
    // light lifting off it, faster as it nears
    for (r.acc += dt * (6 + 40 * k * k) * PER[tr] * (still() ? 0.4 : 1); r.acc >= 1; r.acc--) motes.emitParticleAt((x + (Math.random() - 0.5) * 1.1) * PPM, (y + top * Math.random()) * PPM, 1);
    return k * (0.7 + 0.3 * beat);
  }
  function drawBeam(b, tr, sifting) {
    const hurt = b.maxHp ? 1 - b.hp / b.maxHp : 0;
    if (!(hurt > 0.08)) return;
    const c = Math.cos(b.a), s = Math.sin(b.a), n = Math.ceil(hurt * 7), [hl, hh] = BEAM, k = b.scale || 1;
    for (let i = 0; i < n; i++) {
      const u = ((b.id * 0.37 + i * 0.618) % 1) * 2 - 1, x = u * hl * 0.9, pts = [[x, -hh], [x + 0.22, -hh * 0.35], [x - 0.12, hh * 0.2], [x + 0.16, hh * (hurt > 0.5 ? 1 : 0.6)]];
      g.lineStyle((0.04 + 0.05 * hurt) * PPM, CRACK, 0.85).beginPath();
      pts.forEach(([a, q], j) => { const X = (b.x + (c * a - s * q) * k) * PPM, Y = (b.y + (s * a + c * q) * k) * PPM; if (j) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.strokePath();
      // dust sifting out of the cracks of one that is nearly through
      if (sifting && hurt > 0.45 && Math.random() < hurt * 0.5 * PER[tr]) { const a = x + 0.16, q = hh; sift.emitParticleAt((b.x + (c * a - s * q) * k) * PPM, (b.y + (s * a + c * q) * k) * PPM, 1); }
    }
  }
  // light running up a mirror's faces every few seconds, each mirror on its own beat
  function drawMirror(m, t, tr) {
    const u = ((t / 1000 + m.id * 0.73) % 3.2) / 1.1;
    if (u > 1) return;
    const c = Math.cos(m.a || 0), s = Math.sin(m.a || 0), z = m.scale || 1, W = (x, y) => [(m.x + (c * x - s * y) * z) * PPM, (m.y + (s * x + c * y) * z) * PPM];
    for (const [[x0, y0], [x1, y1]] of FACES) {
      const h = (k) => [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k], a = h(Math.max(0, u - 0.12)), b = h(Math.min(1, u + 0.04));
      const p = W(a[0], a[1]), q = W(b[0], b[1]), alpha = (tr >= 3 ? 0.55 : 0.35) * Math.sin(Math.PI * u);
      g.lineStyle(0.12 * PPM, LIGHT, alpha).beginPath().moveTo(p[0], p[1]).lineTo(q[0], q[1]).strokePath();
    }
  }

  return {
    event(ev) {
      if (!shown || !T()) return;
      if (ev.k === 'ring') {
        const now = scene.time.now, near = SPIKES.map(([name, len, hw]) => [things(name).filter((v) => Math.hypot(v.x - ev.x, v.y - ev.y) < ev.r), len, hw]);
        if (rings.length < 8) rings.push({ id: ev.id, x: ev.x, foot: ev.y + 1.6, s: ev.s, r: ev.r || 9, t0: now, end: now + ev.s * 1000, near, acc: 0 });
        glint.emitParticleAt(ev.x * PPM, (ev.y - 0.5) * PPM, some(6));
      } else if (ev.k === 'burst') {
        for (let i = rings.length; i--;) if (Math.abs(rings[i].x - ev.x) < 0.5 && Math.abs(rings[i].foot - ev.y - 1.8) < 1) rings.splice(i, 1);
        if (bursts.length < 6) bursts.push({ x: ev.x, y: ev.y, r: ev.r, t: 0 });
        shake?.(still() ? 0 : 14);
        const tr = T();
        for (let i = BITS[tr]; i-- && bits.length < MAX_BITS;) {
          const a = Math.random() * Math.PI * 2, v = 5 + Math.random() * 16;
          bits.push({ x: ev.x + Math.cos(a) * 0.5, y: ev.y + Math.sin(a) * 1.2, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, a, w: (Math.random() - 0.5) * 20, l: 0.12 + Math.random() * 0.3, t: 0, life: 0.5 + Math.random() * 0.7 });
        }
        dust.emitParticleAt(ev.x * PPM, ev.y * PPM, some(36));
        glint.emitParticleAt(ev.x * PPM, ev.y * PPM, some(12));
        if (tr >= 3) { flashT = 0; flashAt = ev; }
      }
    },
    update(now, dt) {
      g.clear();
      const tr = T();
      if (tr !== lastTier) { lastTier = tr; all.forEach((e, i) => { e.maxAliveParticles = Math.max(1, Math.round(CAPS[i] * PER[tr])); }); }
      if (!shown || !tr) { halo.setVisible(false); flash.setVisible(false); return; }
      dt = Math.min(dt, 0.1);
      const t = scene.time.now;
      let loud = 0, at = null;
      for (let i = rings.length; i--;) {
        if (t > rings[i].end + 400) { rings.splice(i, 1); continue; }   // (its burst was never heard of)
        const l = drawRing(rings[i], t, dt, tr);
        if (l > loud) { loud = l; at = rings[i]; }
      }
      halo.setVisible(!!at && tr >= 2);
      if (at && tr >= 2) halo.setPosition(at.x * PPM, (at.foot - 1.8) * PPM).setIntensity((tr >= 3 ? 2 : 1.6) * loud);
      flashT += dt;
      flash.setVisible(flashT < 0.3 && !!flashAt);
      if (flashT < 0.3 && flashAt) flash.setPosition(flashAt.x * PPM, flashAt.y * PPM).setIntensity(3 * (1 - flashT / 0.3));
      beat += dt;
      const ticking = beat >= 0.05, step = beat;
      if (ticking) beat = 0;
      if (--look <= 0) { look = 12; const v = view(); beams = things('geodeBeam').filter((b) => b.hp < b.maxHp && b.x * PPM > v.x - 200 && b.x * PPM < v.x + v.width + 200); }
      for (const b of beams) drawBeam(b, tr, ticking && !still());
      if (tr >= 2 && !still()) for (const m of things('geodeMirror')) if (seen(m.x, m.y)) drawMirror(m, t, tr);
      for (let i = bursts.length; i--;) {
        const b = bursts[i], k = (b.t += dt) / 0.35;
        if (k >= 1) { bursts.splice(i, 1); continue; }
        g.lineStyle((1 - k) * 0.22 * PPM, LIGHT, 0.7 * (1 - k)).strokeCircle(b.x * PPM, b.y * PPM, b.r * Math.sqrt(k) * PPM);
        if (k < 0.4) g.fillStyle(LIGHT, 0.5 * (1 - k / 0.4)).fillCircle(b.x * PPM, b.y * PPM, (1.2 + 2 * k) * PPM);
        if (tr >= 3) g.lineStyle((1 - k) * 0.1 * PPM, EDGE, 0.5 * (1 - k)).strokeCircle(b.x * PPM, b.y * PPM, b.r * Math.sqrt(k) * 0.7 * PPM);
      }
      for (let i = bits.length; i--;) {
        const b = bits[i];
        if ((b.t += dt) > b.life) { bits[i] = bits[bits.length - 1]; bits.pop(); continue; }
        b.vy += 24 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.w * dt;
        const c = Math.cos(b.a) * b.l, s = Math.sin(b.a) * b.l, f = 1 - b.t / b.life;
        g.fillStyle(i & 1 ? LIGHT : EDGE, 0.9 * f).fillTriangle((b.x + c) * PPM, (b.y + s) * PPM, (b.x - c - s * 0.3) * PPM, (b.y - s + c * 0.3) * PPM, (b.x - c + s * 0.3) * PPM, (b.y - s - c * 0.3) * PPM);
      }
      if (!ticking) return;
      // so many beats a second, whatever the frame rate: what flies glints behind it; what stands glints now and then
      const live = new Set();
      for (const name of ['geodeShard', 'geodeShaft']) for (const e of things(name)) {
        live.add(e.id);
        const was = last.get(e.id);
        last.set(e.id, [e.x, e.y]);
        if (!was || !seen(e.x, e.y)) continue;
        const v = Math.hypot(e.x - was[0], e.y - was[1]) / step;
        if (v > 7 && Math.random() < PER[tr] * 0.8) glint.emitParticleAt(e.x * PPM, e.y * PPM, 1);
      }
      if (last.size > live.size + 32) for (const id of last.keys()) if (!live.has(id)) last.delete(id);
      if (tr >= 2 && !still()) {
        const p = 0.02 * PER[tr];
        for (const s of things('geodeSinger')) if (Math.random() < p * 2 && seen(s.x, s.y)) glint.emitParticleAt((s.x + (Math.random() - 0.5) * 1.1) * PPM, (s.y - Math.random() * 3.3) * PPM, 1);
        for (const [name, len] of SPIKES) for (const v of things(name)) if (Math.random() < p * 0.4 && seen(v.x, v.y)) glint.emitParticleAt((v.x + Math.cos(v.a) * len * 0.9) * PPM, (v.y + Math.sin(v.a) * len * 0.9) * PPM, 1);
      }
    },
    setVisible(v) {
      shown = v; g.setVisible(v);
      for (const e of all) { e.setVisible(v); if (!v) e.killAll?.(); }
      if (!v) { halo.setVisible(false); flash.setVisible(false); rings.length = bursts.length = bits.length = 0; last.clear(); }
    },
    destroy() { g.destroy(); halo.destroy(); flash.destroy(); for (const e of all) e.destroy(); rings.length = bursts.length = bits.length = 0; last.clear(); },
  };
}
