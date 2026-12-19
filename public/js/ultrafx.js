// What only Ultra graphics draw (settings.quality 'ultra', offered by render/bench.js to machines with frame time to
// spare): the marks heat leaves behind.
//   scorch marks   an explosion (a 'boom', a wreck going up) burns the floor, walls and ceiling within its reach: a
//                  soot smudge sunk into the surface, its middle glowing for a couple of seconds, fading over SCORCH_S.
//   heated things  what fire, plasma, beams or lightning hits takes heat and glows in its own shape, from dull red
//                  through orange to yellow-white, and cools over several seconds (stone slowest). Props, boulders,
//                  hulls, plates and weapons. Not wood, which burns, nor ice.
//   heated rock    the map itself glows where they play on it: a spot sunk into the surface.
//   heated shields a deflector field holds the heat of what it turns: modfx.js tints it by shieldHeat(pid).
// Pooled and capped: SCORCH_MAX decals (the oldest goes first), HOT_MAX glowing things. Nothing here is made or
// updated unless on() is true, and nothing is drawn off screen.
import Phaser from 'phaser';
import { AABB, Vec2 } from 'planck';
import { FX_TEX, FX_SIZE, SHEET } from './render/fx.js';

const SCORCH_MAX = 28, SCORCH_S = 40, SCORCH_GLOW_S = 2.6;
const HOT_MAX = 60, COOL_S = 3.2, STONE_COOL_S = 5.5, FIELD_COOL_S = 2.4;   // heat falls to 1/e in this long
const HEATS = { fire: 0.03, plasma: 0.022, shock: 0.05, energy: 0.022 };   // heat (0..1) per point of damage, by element (energy: a beam or lance)
const RUBBER_MAX = 0.5;                                  // rubber only smoulders: dull red
const FIELD_MIN = 5;                                     // a field's hits are told by what they cost it, which is little for a bolt: at least this
const SPOT_MAX = 48, SPOT_R = 0.55;                      // hot spots on the map; one takes the heat of all that lands this near it, m
const TOUCH = 0.2, BEAM_HEAT = 1.1, LANCE_HEAT = 0.8;    // heat of a bolt on something that takes no damage; a beam's, a second; a lance's
const PUFF_HEAT = 0.02, PUFF_EVERY = 60;                 // heat a flame puff gives the surface it rolls on, every this many ms
const RAYS = [[0, 1], [0, -1], [1, 0], [-1, 0]];         // where a blast looks for something to burn
const isSolid = (e) => !!e.isGround || e.body?.isStatic?.();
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
  const marks = [];        // { im, x, y (px), rot, sx, sy, born (ms), r (m) }, oldest first
  const spare = [];        // their images, kept
  const hot = new Map();   // entity id -> { h, cool (s), max }
  const fields = new Map();   // pid -> heat of its deflector field
  const spots = [];        // hot rock: { x, y (m), nx, ny, rot, h }
  let gfx = null;          // the heated shapes, additive
  const PT = [];           // scratch points for one polygon

  function scorch(x, y, r) {
    if (!client.sim) return;
    const reach = Math.max(1.5, r * 1.15), now = performance.now();
    for (const [dx, dy] of RAYS) {
      const hit = client.sim.raycast(x, y, x + dx * reach, y + dy * reach, isSolid);
      if (!hit) continue;
      const k = 1 - hit.fraction * 0.6, along = Math.max(0.6, r * 0.85 * k), deep = Math.max(0.22, along * 0.3);
      let m = marks.length >= SCORCH_MAX ? marks.shift() : null;
      const im = m ? m.im : spare.pop() || scene.add.image(0, 0, FX_TEX.puff).setDepth(depthMark).setTint(0x000000);
      m ||= { im };
      // Sunk into what it burned (the normal points out of it), so the soot lies on the surface, not in the air.
      m.x = (hit.x - hit.nx * deep * 0.55) * PPM; m.y = (hit.y - hit.ny * deep * 0.55) * PPM;
      m.gx = hit.x * PPM; m.gy = hit.y * PPM;
      m.rot = Math.atan2(hit.nx, -hit.ny); m.r = along; m.k = k; m.born = now;
      im.setFrame(SHEET[(Math.random() * 4) | 0]).setPosition(m.x, m.y).setScale((along * PPM) / FX_SIZE.puff, (deep * PPM) / FX_SIZE.puff).setVisible(true);
      im.rotation = m.rot;
      marks.push(m);
    }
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
  function landed(x, y, amount) {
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
    if (best) warmRock(best.x, best.y, best.nx, best.ny, amount);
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
        if (hit.ent.isGround) warmRock(hit.x, hit.y, hit.nx, hit.ny, PUFF_HEAT); else warm(hit.ent.id, PUFF_HEAT);
      }
    }
  }

  function clear() {
    for (const m of marks) { m.im.setVisible(false); spare.push(m.im); }
    marks.length = 0; spots.length = 0; hot.clear(); fields.clear();
    gfx?.clear();
  }

  function draw(now, dt) {
    if (!on()) { if (marks.length || hot.size || spots.length || fields.size) clear(); return; }
    // The soot: fading out over its last third. Its glow: the first seconds, where the blast was nearest.
    while (marks.length && now - marks[0].born > SCORCH_S * 1000) { const m = marks.shift(); m.im.setVisible(false); spare.push(m.im); }
    for (const m of marks) {
      const age = (now - m.born) / 1000, seen = onScreen(m.x, m.y, m.r * PPM);
      if (m.im.visible !== seen) m.im.setVisible(seen);
      if (!seen) continue;
      m.im.setAlpha(0.62 * m.k * Math.min(1, (SCORCH_S - age) / (SCORCH_S / 3)));
      if (age < SCORCH_GLOW_S) {
        const g = 1 - age / SCORCH_GLOW_S, s = (m.r * 0.55 * PPM) / FX_SIZE.puff;
        fx.place(fx.img(FX_TEX.puff, depthMark + 0.5, 140), m.gx, m.gy, m.rot, s, s * 0.35, glowColor(0.25 + 0.6 * g), 0.55 * g * g * m.k);
      }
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
    else if (ev.t === 'spark') { if (HEATS[ev.e]) landed(ev.x, ev.y, TOUCH); }
    else if (ev.t === 'pulseBeam') landed(ev.x2, ev.y2, LANCE_HEAT);
    else if (ev.t === 'boom') scorch(ev.x, ev.y, ev.r || 2.5);
    else if (ev.t === 'kill') scorch(ev.x, ev.y, 3);
  }

  /** How hot a mech's deflector field is (0..1). */
  const shieldHeat = (pid) => (on() && fields.get(pid)) || 0;

  return { draw, onFx, beam, shieldHeat, clear, stats: () => ({ marks: marks.length, hot: hot.size, spots: spots.length, fields: fields.size }) };
}
