// What the browser draws that only the Geode has (shared/biomes/README.md):
//   a singer ringing   light climbs it from the root, cracks open across it, it trembles, and the spikes it is about to
//                      snap shiver with a bright edge; the nearer the burst, the faster
//   its burst          splinters and a thin shock running out to as far as it reached
//   a beam under fire  cracks, more of them the nearer it is to coming down
// All of it in one Graphics, drawn from lists that are kept short.
const LIGHT = 0xf6e8ff, EDGE = 0xd9b0ff, CRACK = 0x2a1650;
const BODY = [[-0.62, 0], [-0.55, -2.5], [0, -3.5], [0.5, -2.7], [0.62, 0]];   // the singer's middle crystal (geode.parts.js)
const VEINS = [[[-0.5, -0.7], [-0.1, -1], [0.1, -0.8], [0.55, -1.2]], [[-0.55, -1.7], [-0.2, -1.5], [0.05, -1.9], [0.5, -1.7]], [[-0.4, -2.6], [0, -2.3], [0.15, -2.6], [0.45, -2.4]], [[0, -3.4], [0.1, -2.9], [-0.1, -2.5], [0.02, -2]]];
const SPIKES = [['geodeTeeth', 1.15, 0.24], ['geodeFang', 2.4, 0.38], ['geodeSpear', 4.2, 0.56]];
const BEAM = [2.6, 0.95];   // half a piece of a beam
const MAX_BITS = 90;

export default function create({ scene, metal, PPM, DEPTH, quality, still, shake, things, view }) {
  const g = scene.add.graphics().setDepth(DEPTH.glow - 1), rings = [], bursts = [], bits = [];
  let shown = true, beams = [], look = 0;
  const halo = metal.glow(EDGE, 5, { light: true, intensity: 0 });   // one light, for whichever rings loudest
  halo.setVisible(false);
  const path = (pts, x, y, close) => {
    g.beginPath();
    pts.forEach(([a, b], i) => (i ? g.lineTo((x + a) * PPM, (y + b) * PPM) : g.moveTo((x + a) * PPM, (y + b) * PPM)));
    if (close) g.closePath();
  };

  function drawRing(r, now) {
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
    return k * (0.7 + 0.3 * beat);
  }
  function drawBeam(b) {
    const hurt = b.maxHp ? 1 - b.hp / b.maxHp : 0;
    if (!(hurt > 0.08)) return;
    const c = Math.cos(b.a), s = Math.sin(b.a), n = Math.ceil(hurt * 7), [hl, hh] = BEAM, k = b.scale || 1;
    for (let i = 0; i < n; i++) {
      const u = ((b.id * 0.37 + i * 0.618) % 1) * 2 - 1, x = u * hl * 0.9, pts = [[x, -hh], [x + 0.22, -hh * 0.35], [x - 0.12, hh * 0.2], [x + 0.16, hh * (hurt > 0.5 ? 1 : 0.6)]];
      g.lineStyle((0.04 + 0.05 * hurt) * PPM, CRACK, 0.85).beginPath();
      pts.forEach(([a, q], j) => { const X = (b.x + (c * a - s * q) * k) * PPM, Y = (b.y + (s * a + c * q) * k) * PPM; if (j) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.strokePath();
    }
  }

  return {
    event(ev) {
      if (ev.k === 'ring') {
        const now = scene.time.now, near = SPIKES.map(([name, len, hw]) => [things(name).filter((v) => Math.hypot(v.x - ev.x, v.y - ev.y) < ev.r), len, hw]);
        if (rings.length < 8) rings.push({ id: ev.id, x: ev.x, foot: ev.y + 1.6, s: ev.s, t0: now, end: now + ev.s * 1000, near });
      } else if (ev.k === 'burst') {
        for (let i = rings.length; i--;) if (Math.abs(rings[i].x - ev.x) < 0.5 && Math.abs(rings[i].foot - ev.y - 1.8) < 1) rings.splice(i, 1);
        if (bursts.length < 6) bursts.push({ x: ev.x, y: ev.y, r: ev.r, t: 0 });
        shake?.(still() ? 0 : 14);
        for (let i = quality() < 1 ? 14 : 34; i-- && bits.length < MAX_BITS;) {
          const a = Math.random() * Math.PI * 2, v = 5 + Math.random() * 16;
          bits.push({ x: ev.x + Math.cos(a) * 0.5, y: ev.y + Math.sin(a) * 1.2, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, a, w: (Math.random() - 0.5) * 20, l: 0.12 + Math.random() * 0.3, t: 0, life: 0.5 + Math.random() * 0.7 });
        }
      }
    },
    update(now, dt) {
      g.clear();
      if (!shown) { halo.setVisible(false); return; }
      const t = scene.time.now;
      let loud = 0, at = null;
      for (let i = rings.length; i--;) {
        if (t > rings[i].end + 400) { rings.splice(i, 1); continue; }   // (its burst was never heard of)
        const l = drawRing(rings[i], t);
        if (l > loud) { loud = l; at = rings[i]; }
      }
      halo.setVisible(!!at);
      if (at) halo.setPosition(at.x * PPM, (at.foot - 1.8) * PPM).setIntensity(1.6 * loud);
      if (--look <= 0) { look = 12; const v = view(); beams = things('geodeBeam').filter((b) => b.hp < b.maxHp && b.x * PPM > v.x - 200 && b.x * PPM < v.x + v.width + 200); }
      for (const b of beams) drawBeam(b);
      for (let i = bursts.length; i--;) {
        const b = bursts[i], k = (b.t += dt) / 0.35;
        if (k >= 1) { bursts.splice(i, 1); continue; }
        g.lineStyle((1 - k) * 0.22 * PPM, LIGHT, 0.7 * (1 - k)).strokeCircle(b.x * PPM, b.y * PPM, b.r * Math.sqrt(k) * PPM);
      }
      for (let i = bits.length; i--;) {
        const b = bits[i];
        if ((b.t += dt) > b.life) { bits[i] = bits[bits.length - 1]; bits.pop(); continue; }
        b.vy += 24 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.w * dt;
        const c = Math.cos(b.a) * b.l, s = Math.sin(b.a) * b.l, f = 1 - b.t / b.life;
        g.fillStyle(i & 1 ? LIGHT : EDGE, 0.9 * f).fillTriangle((b.x + c) * PPM, (b.y + s) * PPM, (b.x - c - s * 0.3) * PPM, (b.y - s + c * 0.3) * PPM, (b.x - c + s * 0.3) * PPM, (b.y - s - c * 0.3) * PPM);
      }
    },
    setVisible(v) { shown = v; g.setVisible(v); },
    destroy() { g.destroy(); halo.destroy(); rings.length = bursts.length = bits.length = 0; },
  };
}
