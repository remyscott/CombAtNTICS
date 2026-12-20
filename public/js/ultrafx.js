// What only Ultra graphics draw (settings.quality 'ultra', offered by render/bench.js to machines with frame time to
// spare): the marks heat leaves behind.
//   scorch marks   an explosion (a 'boom', a wreck going up) chars the map round it in a star of rays; flame leaves
//                  blotches of brown char that darken as it plays on them and climb the walls. Both are cut to the
//                  rock's own outline (render/scorch.js), glow at first (a blast's), and fade over SCORCH_S.
//   heated things  what fire, plasma, beams or lightning hits takes heat and glows in its own shape, from dull red
//                  through orange to yellow-white, and cools over several seconds (stone slowest). Props, boulders,
//                  hulls, plates and weapons. Not wood, which burns, nor ice.
//   heated rock    the map itself glows where they play on it: a spot sunk into the surface.
//   heated shields a deflector field holds the heat of what it turns: modfx.js tints it by shieldHeat(pid).
// Pooled and capped: SCORCH_MAX decals (the oldest goes first), HOT_MAX glowing things. Nothing here is made or
// updated unless on() is true, and nothing is drawn off screen.
import Phaser from 'phaser';
import { AABB, Vec2 } from 'planck';
import { FX_TEX, FX_SIZE } from './render/fx.js';
import { scorchMesh, bakeScorch, SCORCH_TEX, SCORCH_LOOKS } from './render/scorch.js';

const SCORCH_MAX = { blast: 32, fire: 40 }, SCORCH_S = 40, SCORCH_GLOW_S = 2.6;
const SCORCH_CHECK = 400;                                // how often (ms) the marks look whether their rock still stands (the Drift's goes)
const CHAR_R = 1.5, CHAR_NEAR = 0.75, CHAR_OFF = 0.2;   // a patch of fire's char: its reach, how near another feeds it instead, how far off the rock it is cast from, m
const CHAR_PUFF = 0.07, CHAR_SPARK = 0.3;                // how much (0..1) a flame puff chars, and a burning round
const HOT_MAX = 60, COOL_S = 3.2, STONE_COOL_S = 5.5, FIELD_COOL_S = 2.4;   // heat falls to 1/e in this long
const HEATS = { fire: 0.03, plasma: 0.022, shock: 0.05, energy: 0.022 };   // heat (0..1) per point of damage, by element (energy: a beam or lance)
const RUBBER_MAX = 0.5;                                  // rubber only smoulders: dull red
const FIELD_MIN = 5;                                     // a field's hits are told by what they cost it, which is little for a bolt: at least this
const SPOT_MAX = 48, SPOT_R = 0.55;                      // hot spots on the map; one takes the heat of all that lands this near it, m
const TOUCH = 0.2, BEAM_HEAT = 1.1, LANCE_HEAT = 0.8;    // heat of a bolt on something that takes no damage; a beam's, a second; a lance's
const PUFF_HEAT = 0.02, PUFF_EVERY = 60;                 // heat a flame puff gives the surface it rolls on, every this many ms
const isGround = (e) => !!e.isGround;
const takesHeat = (k) => !!k && !k.flammable && !k.sensor && !k.fx && k.cat !== 'proj' && k.name !== 'spark' && k.finish?.metal !== 'ice';
// Things that take no damage get no 'hit' event: plates, weapons, machines, chains.
const unhurt = (k) => takesHeat(k) && k.hp == null && !k.vital && !k.hull;

/** Whether (px, py), in a kind's own frame, is inside one of its shapes or within `pad` of it. */
export function touchesKind(kind, px, py, pad) {
  for (const sh of kind.shapes || []) {
    if (sh.t === 'circle') { if (Math.hypot(px - sh.x, py - sh.y) <= sh.r + pad) return true; continue; }
    if (!sh.pts) continue;
    const n = sh.pts.length;
    let cx = 0, cy = 0, inside = true;
    for (const q of sh.pts) { cx += q[0] / n; cy += q[1] / n; }
    for (let i = 0; i < n && inside; i++) {
      const a = sh.pts[i], b = sh.pts[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = (b[1] - a[1]) / L, ny = (a[0] - b[0]) / L, out = (a[0] - cx) * nx + (a[1] - cy) * ny < 0 ? -1 : 1;
      if (((px - a[0]) * nx + (py - a[1]) * ny) * out > pad) inside = false;
    }
    if (inside) return true;
  }
  return false;
}

const lerpCh = (a, b, k, s) => Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * k);
const lerp = (a, b, k) => (lerpCh(a, b, k, 16) << 16) | (lerpCh(a, b, k, 8) << 8) | lerpCh(a, b, k, 0);
/** The colour of metal at heat h (0..1): black-red, red, orange, yellow-white. */
export function glowColor(h) {
  if (h < 0.35) return lerp(0x3a0500, 0xc81e04, h / 0.35);
  if (h < 0.7) return lerp(0xc81e04, 0xff7a14, (h - 0.35) / 0.35);
  return lerp(0xff7a14, 0xffe9a8, Math.min(1, (h - 0.7) / 0.3));
}

/**
 * ctx: { scene, client, fx, PPM, on() (ultra, and not flat shapes), onScreen(xPx, yPx, marginPx),
 *        depthMark (over the terrain, under the props), depthGlow (over the parts) }
 */
export function createUltraFx({ scene, client, fx, PPM, on, onScreen, depthMark, depthGlow }) {
  const marks = [];        // { kind, x, y, r, turn, look (m), solids, im, hot (its glow, a blast's), k (0..1), born (ms) }, oldest first
  let checkAt = 0;
  const hot = new Map();   // entity id -> { h, cool (s), max }
  const fields = new Map();   // pid -> heat of its deflector field
  const spots = [];        // hot rock: { x, y (m), nx, ny, rot, h }
  let gfx = null;          // the heated shapes, additive
  const PT = [];           // scratch points for one polygon

  // The map's solids within r of (x, y), as outlines. Not the gates and hulls that move, nor gratings.
  function rockNear(x, y, r) {
    const sim = client.sim, solids = [], polys = [];
    sim.world.queryAABB(new AABB(Vec2(x - r, y - r), Vec2(x + r, y + r)), (f) => {
      const solid = f.getUserData();
      if (f.isSensor() || !f.getBody().getUserData()?.isGround || solid?.grate || f === sim._gate || f === sim._hull) return true;
      const sh = f.getShape();
      if (sh.m_vertices) polys.push(sh.m_vertices.map((p) => [p.x, p.y]));
      else if (sh.m_p) polys.push(Array.from({ length: 24 }, (_, i) => [sh.m_p.x + sh.m_radius * Math.cos(i * Math.PI / 12), sh.m_p.y + sh.m_radius * Math.sin(i * Math.PI / 12)]));
      else return true;
      solids.push(solid);
      return true;
    });
    return { solids, polys };
  }

  function texture(kind, look) {
    const key = SCORCH_TEX[kind] + look;
    if (!scene.textures.exists(key)) {
      const { data, w, h } = bakeScorch(kind, look), canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
      scene.textures.addCanvas(key, canvas);
    }
    return key;
  }
  const meshOf = (kind, look, mesh, depth) => scene.add.mesh2d(0, 0, texture(kind, look), mesh.vertices, mesh.indices, true).setRenderAsTriangles(true).setDepth(depth).setAlpha(0);
  function unlay(m) { m.im?.destroy(); m.hot?.destroy(); m.im = m.hot = null; }

  /** Cut a mark to the rock as it stands now; false if there is none in reach. */
  function lay(m) {
    unlay(m);
    const rise = m.kind === 'fire' ? 0.7 : 0, { solids, polys } = rockNear(m.x, m.y, m.r * (1 + rise));
    const mesh = polys.length ? scorchMesh(polys, m.x, m.y, m.r, { turn: m.turn, rise, ...(m.kind === 'fire' && { rock: 1.3 }) }) : null;
    if (!mesh) return false;
    for (let i = 0; i < mesh.vertices.length; i += 4) { mesh.vertices[i] *= PPM; mesh.vertices[i + 1] *= PPM; }
    m.solids = solids; m.near = mesh.near;
    m.im = meshOf(m.kind, m.look, mesh, depthMark);
    if (m.kind === 'blast') m.hot = meshOf('hot', m.look, mesh, depthMark + 0.5).setBlendMode(Phaser.BlendModes.ADD);
    return true;
  }
  function mark(kind, x, y, r, k) {
    const m = { kind, x, y, r, turn: Math.random() * Math.PI * 2, look: (Math.random() * SCORCH_LOOKS) | 0, k, born: performance.now(), im: null, hot: null };
    if (!lay(m)) return;
    let n = 0, first = -1;
    for (let i = 0; i < marks.length; i++) if (marks[i].kind === kind) { n++; if (first < 0) first = i; }
    if (n >= SCORCH_MAX[kind]) unlay(marks.splice(first, 1)[0]);
    marks.push(m);
    return m;
  }

  function scorch(x, y, r) {
    if (!client.sim) return;
    const R = Math.max(1.6, Math.min(8, r * 1.3));
    // Two blasts in one place (a wreck and its reactor) are one mark, the bigger one's.
    const i = marks.findIndex((m) => m.kind === 'blast' && Math.hypot(m.x - x, m.y - y) < 0.3 * Math.max(R, m.r));
    if (i >= 0) {
      const m = marks.splice(i, 1)[0];
      if (m.r >= R) { m.born = performance.now(); marks.push(m); return; }
      unlay(m);
    }
    const m = mark('blast', x, y, R, 1);
    if (m) m.k = 1 - 0.55 * Math.min(1, m.near / R);
  }

  // Fire on the map at (x, y), metres, its surface facing (nx, ny): it chars there, more the longer it plays.
  function char(x, y, nx, ny, amount) {
    const cx = x + nx * CHAR_OFF, cy = y + ny * CHAR_OFF;
    let m = null, near = CHAR_NEAR;
    for (const o of marks) if (o.kind === 'fire') { const d = Math.hypot(o.x - cx, o.y - cy); if (d < near) { near = d; m = o; } }
    if (m) { m.k = Math.min(1, m.k + amount); m.born = performance.now(); } else mark('fire', cx, cy, CHAR_R * (0.85 + 0.3 * Math.random()), amount);
  }

  // Rock that has gone or changed under a mark: it is cut again to what is there, or goes with it.
  function recheck(now) {
    if (now < checkAt || !marks.length || !client.sim) return;
    checkAt = now + SCORCH_CHECK;
    const there = new Set();
    for (let f = client.sim.ground.getFixtureList(); f; f = f.getNext()) there.add(f.getUserData());
    for (let i = marks.length - 1; i >= 0; i--) if (marks[i].solids.some((s) => !there.has(s)) && !lay(marks[i])) marks.splice(i, 1);
  }

  function heatUp(ev) {
    const per = HEATS[ev.e || ev.k];
    if (per && ev.id != null && ev.d > 0) warm(ev.id, per * ev.d);
  }
  function warm(id, amount) {
    let o = hot.get(id);
    if (!o) {
      const kind = client.views.get(id)?.kind;
      if (!takesHeat(kind) || hot.size >= HOT_MAX) return;
      hot.set(id, o = { h: 0, cool: kind.sound === 'stone' ? STONE_COOL_S : COOL_S, max: kind.sound === 'rubber' ? RUBBER_MAX : 1 });
    }
    o.h = Math.min(o.max, o.h + amount);
  }

  // Heat on the map at (x, y), metres, its surface facing (nx, ny).
  function warmRock(x, y, nx, ny, amount) {
    let s = null;
    for (const o of spots) if (Math.hypot(o.x - x, o.y - y) < SPOT_R && o.nx * nx + o.ny * ny > 0.7) { s = o; break; }
    if (!s) {
      if (spots.length >= SPOT_MAX) {   // full: the coolest makes way
        let c = 0;
        for (let i = 1; i < spots.length; i++) if (spots[i].h < spots[c].h) c = i;
        spots.splice(c, 1);
      }
      spots.push(s = { x, y, nx, ny, rot: Math.atan2(nx, -ny), h: 0 });
    }
    s.h = Math.min(1, s.h + amount);
  }

  const inRock = (x, y) => {
    let found = false;
    client.sim.world.queryAABB(new AABB(Vec2(x - 0.01, y - 0.01), Vec2(x + 0.01, y + 0.01)), (f) => {
      if (!f.isSensor() && f.getBody().getUserData()?.isGround && f.testPoint(Vec2(x, y))) found = true;
      return !found;
    });
    return found;
  };
  // Something hot landed at (x, y): it warms the thing there (unless its damage already told us, as a 'hit'), else the map.
  function landed(x, y, amount, burns = false) {
    if (!client.sim) return;
    for (const [id, v] of client.views) {
      const k = v.kind;
      if (!v.ready || v.hidden || k.cat === 'proj' || k.sensor || k.fx || k.name === 'spark') continue;
      const s = v.scale || 1, dx = (v.x - x) / s, dy = (v.y - y) / s, ca = Math.cos(v.a || 0), sa = Math.sin(v.a || 0);
      if (!touchesKind(k, -dx * ca - dy * sa, dx * sa - dy * ca, 0.25 / s)) continue;
      if (unhurt(k)) warm(id, amount);
      return;
    }
    // The surface it struck: felt for from the open air round it.
    let best = null, near = Infinity;
    for (let i = 0; i < 8; i++) {
      const dx = Math.cos(i * Math.PI / 4), dy = Math.sin(i * Math.PI / 4), x0 = x + dx * 0.5, y0 = y + dy * 0.5;
      if (inRock(x0, y0)) continue;
      const hit = client.sim.raycast(x0, y0, x - dx * 0.4, y - dy * 0.4, isGround);
      const d = hit ? Math.hypot(hit.x - x, hit.y - y) : Infinity;
      if (d < near) { near = d; best = hit; }
    }
    if (best) { warmRock(best.x, best.y, best.nx, best.ny, amount); if (burns) char(best.x, best.y, best.nx, best.ny, CHAR_SPARK); }
  }

  /** A beam is on `hit` (shared/parts/weapons/energy.js beamHit) for `dt` seconds. */
  function beam(hit, dt) {
    if (!on() || !hit || hit.shield) return;
    if (hit.ent.isGround) warmRock(hit.x, hit.y, hit.nx, hit.ny, BEAM_HEAT * dt);
    else if (unhurt(hit.ent.kind)) warm(hit.ent.id, BEAM_HEAT * dt);
  }

  // Flame rolling along the map or over something unbreakable: each puff feels ahead of itself and to either side.
  function flames(now) {
    if (!client.sim) return;
    for (const v of client.views.values()) {
      const fl = v.kind.flame;
      if (!fl || !v.ready || v.hidden || now < (v.heatAt || 0)) continue;
      const first = v.heatAt == null, dx = v.x - v.heatX, dy = v.y - v.heatY, d = Math.hypot(dx, dy);
      v.heatAt = now + PUFF_EVERY; v.heatX = v.x; v.heatY = v.y;
      if (first || !onScreen(v.x * PPM, v.y * PPM, 2 * PPM)) continue;
      const t = Math.min(1, (now - (v.seenAt ?? now)) / (fl.ttl * 1000)), R = Math.max(0.35, fl.radius(t) * (v.scale || 1) * 0.8);
      const a0 = d > 0.01 ? Math.atan2(dy, dx) : Math.PI / 2;
      for (const off of [0, Math.PI / 2, -Math.PI / 2]) {
        const a = a0 + off, hit = client.sim.raycast(v.x, v.y, v.x + Math.cos(a) * R, v.y + Math.sin(a) * R, (e) => !!e.isGround || (!e.mech && unhurt(e.kind)));
        if (!hit) continue;
        if (hit.ent.isGround) { warmRock(hit.x, hit.y, hit.nx, hit.ny, PUFF_HEAT); char(hit.x, hit.y, hit.nx, hit.ny, CHAR_PUFF); } else warm(hit.ent.id, PUFF_HEAT);
      }
    }
  }

  function clear() {
    for (const m of marks) unlay(m);
    marks.length = 0; spots.length = 0; hot.clear(); fields.clear();
    gfx?.clear();
  }

  function draw(now, dt) {
    if (!on()) { if (marks.length || hot.size || spots.length || fields.size) clear(); return; }
    // The marks: fading out over their last third. A blast's glow: its first seconds.
    recheck(now);
    for (let i = marks.length - 1; i >= 0; i--) {
      const m = marks[i], age = (now - m.born) / 1000;
      if (age > SCORCH_S) { unlay(m); marks.splice(i, 1); continue; }
      const seen = onScreen(m.x * PPM, m.y * PPM, m.r * 1.7 * PPM), glows = seen && !!m.hot && age < SCORCH_GLOW_S;
      if (m.im.visible !== seen) m.im.setVisible(seen);
      if (m.hot && m.hot.visible !== glows) m.hot.setVisible(glows);
      if (seen) m.im.setAlpha(m.k * Math.min(1, (SCORCH_S - age) / (SCORCH_S / 3)));
      if (glows) { const g = 1 - age / SCORCH_GLOW_S; m.hot.setTint(glowColor(0.2 + 0.7 * g)).setAlpha(0.85 * g * g * m.k); }
    }
    flames(now);
    const coolField = Math.exp(-dt / FIELD_COOL_S), coolRock = Math.exp(-dt / STONE_COOL_S);
    for (const [pid, h] of fields) if (h * coolField < 0.03) fields.delete(pid); else fields.set(pid, h * coolField);
    for (let i = spots.length - 1; i >= 0; i--) {
      const s = spots[i];
      s.h *= coolRock;
      if (s.h < 0.03) { spots.splice(i, 1); continue; }
      const x = s.x * PPM, y = s.y * PPM, r = (0.55 + 0.5 * s.h) * PPM;
      if (!onScreen(x, y, r)) continue;
      // A wide glow soaked into the rock, and a hotter heart at the surface.
      const fl = 0.94 + 0.06 * Math.sin(now / 90 + s.x * 7), k = r / FX_SIZE.puff, sink = 0.12 * PPM;
      fx.place(fx.img(FX_TEX.puff, depthMark + 0.5, 140), x - s.nx * sink, y - s.ny * sink, s.rot, k, k * 0.55, glowColor(s.h * 0.75), Math.min(0.8, 0.15 + 0.75 * s.h) * fl);
      if (s.h > 0.2) fx.place(fx.img(FX_TEX.puff, depthMark + 0.5, 140), x - s.nx * sink * 0.4, y - s.ny * sink * 0.4, s.rot, k * 0.6, k * 0.24, glowColor(s.h), 0.8 * s.h * fl);
    }
    if (!hot.size) { if (gfx) gfx.clear(); return; }
    gfx ||= scene.add.graphics().setDepth(depthGlow).setBlendMode(Phaser.BlendModes.ADD);
    gfx.clear();
    for (const [id, o] of hot) {
      o.h *= Math.exp(-dt / o.cool);
      const v = client.views.get(id);
      if (o.h < 0.03 || !v) { hot.delete(id); continue; }
      if (!v.ready || !onScreen(v.x * PPM, v.y * PPM)) continue;
      const s = v.scale || 1, ca = Math.cos(v.a || 0) * s, sa = Math.sin(v.a || 0) * s, color = glowColor(o.h);
      const flick = 0.92 + 0.08 * Math.sin(now / 70 + id);
      gfx.fillStyle(color, Math.min(0.8, 0.12 + 0.7 * o.h) * flick);
      let big = 0.3;
      for (const sh of v.kind.shapes || []) {
        if (sh.t === 'circle') {
          gfx.fillCircle((v.x + sh.x * ca - sh.y * sa) * PPM, (v.y + sh.x * sa + sh.y * ca) * PPM, sh.r * s * PPM);
          big = Math.max(big, sh.r + Math.hypot(sh.x, sh.y));
        } else if (sh.pts) {
          for (let i = 0; i < sh.pts.length; i++) {
            const p = PT[i] || (PT[i] = { x: 0, y: 0 }), q = sh.pts[i];
            p.x = (v.x + q[0] * ca - q[1] * sa) * PPM; p.y = (v.y + q[0] * sa + q[1] * ca) * PPM;
            big = Math.max(big, Math.hypot(q[0], q[1]));
          }
          PT.length = sh.pts.length;
          gfx.fillPoints(PT, true);
        }
      }
      // The light it throws on what is round it, once it is properly hot.
      if (o.h > 0.3) {
        const r = (big * s * 1.5 * PPM) / FX_SIZE.puff;
        fx.place(fx.img(FX_TEX.puff, depthGlow, HOT_MAX), v.x * PPM, v.y * PPM, 0, r, r, color, 0.3 * (o.h - 0.3) * flick);
      }
    }
  }

  /** An event the scene drew: what it leaves behind. */
  function onFx(ev) {
    if (!on()) return;
    if (ev.t === 'hit') heatUp(ev);
    else if (ev.t === 'shieldHit') { if (HEATS[ev.e]) fields.set(ev.pid, Math.min(1, (fields.get(ev.pid) || 0) + HEATS[ev.e] * Math.max(ev.e === 'fire' ? 1 : FIELD_MIN, ev.d || 0))); }
    else if (ev.t === 'spark') { if (HEATS[ev.e]) landed(ev.x, ev.y, TOUCH, ev.e === 'fire'); }
    else if (ev.t === 'pulseBeam') landed(ev.x2, ev.y2, LANCE_HEAT);
    else if (ev.t === 'boom') scorch(ev.x, ev.y, ev.r || 2.5);
    else if (ev.t === 'kill') scorch(ev.x, ev.y, 3);
  }

  /** How hot a mech's deflector field is (0..1). */
  const shieldHeat = (pid) => (on() && fields.get(pid)) || 0;

  return { draw, onFx, beam, shieldHeat, clear, stats: () => ({ marks: marks.length, hot: hot.size, spots: spots.length, fields: fields.size }) };
}
