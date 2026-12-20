// Laser sights: the line from a steadied scoped gun (shared/sim/mech.js scoping) to where its shot would land, curving
// as the round falls (shared/ballistics.js). Yours and everyone else's, all on the drawn timeline: from the gun as it is
// drawn, at the speed its mech is drawn moving, to the mechs where they are drawn.
//
//   yours    green: a band as wide as the bore down the path, range ticks every five metres, a reticle at its end
//   others'  red: a thin beam out of a lit emitter on the gun, nothing on it. Resting on you it is thick and hot, and
//            burns a spot on your hull. A cloaked mech's is not drawn, nor does a laser stop on one
//
// scene.js calls update(now) once a frame after the client's, then draw(g, fx, px, now). own(): whether your own sights are on
// (the camera slides out, the reticle leaves out its muzzle line); pathOf(part): your own gun's path, on or not.
import { FLAG } from '/shared/constants.js';
import { flightPath, tracePath } from '/shared/ballistics.js';
import { boreHalf, bandOf } from './crosshair.js';

const FADE_MS = 100;         // a laser coming on and going off
const PACE_TICKS = 3;        // a drawn mech's speed: between where it is this long either side of the moment drawn
const VIEW_MARGIN = 3;       // m round the view in which another's laser still counts as in sight
const TICKS_EVERY = 5;       // m between your range ticks, measured from the core
const MINE = 0x62f59a, MINE_LOCK = 0xc8ffd8, THEIRS = 0xff2a1c, HOT = 0xffe2d4;

// ---- the drawn world (pure) ------------------------------------------------------------------------------------

// How fast a view is drawn moving at render tick `rt`, m/s, from its snapshot buffer.
export function paceOf(buf, rt) {
  const n = buf.length;
  if (n < 2) return { vx: 0, vy: 0 };
  const at = (t) => {
    if (t <= buf[0].t) return buf[0];
    for (let i = n - 1; i > 0; i--) {
      const a = buf[i - 1], b = buf[i];
      if (t >= b.t) return b;
      if (t >= a.t) { const k = (t - a.t) / (b.t - a.t); return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }; }
    }
    return buf[0];
  };
  const a = at(rt - PACE_TICKS), b = at(rt + PACE_TICKS), s = (b.t - a.t) / 60;
  return s > 0 ? { vx: (b.x - a.x) / s, vy: (b.y - a.y) / s } : { vx: 0, vy: 0 };
}

// Where a segment first meets the circle (cx, cy, r), as a fraction of it, or null; null too from inside, unless `inside`.
export function hitCircle(cx, cy, r, x1, y1, x2, y2, inside = false) {
  const dx = x2 - x1, dy = y2 - y1, fx = x1 - cx, fy = y1 - cy, a = dx * dx + dy * dy, b = fx * dx + fy * dy, c = fx * fx + fy * fy - r * r;
  if (c <= 0) return inside ? 0 : null;
  const disc = b * b - a * c;
  if (a === 0 || b >= 0 || disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / a;
  return t <= 1 ? t : null;
}

// The same for a physics shape of a thing drawn at view v (a convex polygon or a circle); 0 from inside it.
export function hitShape(sh, v, x1, y1, x2, y2) {
  const c = Math.cos(v.a), s = Math.sin(v.a);
  const ax = (x1 - v.x) * c + (y1 - v.y) * s, ay = -(x1 - v.x) * s + (y1 - v.y) * c;
  const bx = (x2 - v.x) * c + (y2 - v.y) * s, by = -(x2 - v.x) * s + (y2 - v.y) * c;
  if (sh.t === 'circle') return hitCircle(sh.x || 0, sh.y || 0, sh.r, ax, ay, bx, by, true);
  const p = sh.pts, n = p.length, dx = bx - ax, dy = by - ay;
  let area = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) area += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  let from = 0, to = 1;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    // The outward normal of edge j -> i; the part of the segment on its inner side.
    const w = area > 0 ? 1 : -1, nx = (p[i][1] - p[j][1]) * w, ny = -(p[i][0] - p[j][0]) * w;
    const d = (ax - p[j][0]) * nx + (ay - p[j][1]) * ny, q = dx * nx + dy * ny;
    if (q === 0) { if (d > 0) return null; continue; }
    const t = -d / q;
    if (q < 0) from = Math.max(from, t); else to = Math.min(to, t);
    if (from > to) return null;
  }
  return from;
}

// Whether a segment touches a box { x0, y0, x1, y1 }.
export function crosses(b, x1, y1, x2, y2) {
  let t0 = 0, t1 = 1;
  for (const [p, d, lo, hi] of [[x1, x2 - x1, b.x0, b.x1], [y1, y2 - y1, b.y0, b.y1]]) {
    if (d === 0) { if (p < lo || p > hi) return false; continue; }
    const a = (lo - p) / d, c = (hi - p) / d;
    t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
    if (t0 > t1) return false;
  }
  return true;
}

// ---- the sights ------------------------------------------------------------------------------------------------

// hidden(pid): someone else's mech under a cloak (cloakfx.js). view(): what is on screen, { x0, y0, x1, y1 } in metres.
// tex, size: render/fx.js's FX_TEX and FX_SIZE (handed in, so that this file runs without Phaser).
export function createSights(client, { ppm, hidden, view, tex, size }) {
  const beams = new Map();   // gun view id -> { k (0..1 faded in), on, pid, own, path: { pts, hit } | null, bore, core }
  const extents = new Map(); // kind -> how far its shapes reach from its origin, at scale 1
  let mine = false, last = 0;

  const extent = (kind) => {
    let r = extents.get(kind);
    if (r == null) {
      r = 0;
      for (const sh of kind.shapes) {
        if (sh.t === 'circle') r = Math.max(r, Math.hypot(sh.x || 0, sh.y || 0) + sh.r);
        else for (const [x, y] of sh.pts) r = Math.max(r, Math.hypot(x, y));
      }
      extents.set(kind, r);
    }
    return r;
  };

  // What a round from mech `pid` would first meet on a segment: the map, loose things, and every other mech where it is
  // drawn (its parts, or the edge of its raised field, as beamHit has it), but for the cloaked.
  const caster = (pid) => (x1, y1, x2, y2) => {
    let best = client.sim.raycast(x1, y1, x2, y2, (ent) => ent.isGround || (!ent.mech && ent.kind.cat !== 'proj' && !ent.kind.noProj));
    const take = (f, who) => { if (f != null && (!best || f < best.fraction)) best = { fraction: f, x: x1 + (x2 - x1) * f, y: y1 + (y2 - y1) * f, pid: who }; };
    for (const [who, m] of client.mechs) {
      if (who === pid || hidden(who)) continue;
      const core = client.views.get(m.core);
      if (!core?.ready || core.hidden) continue;
      for (const id of m.ids) {
        const v = client.views.get(id);
        if (!v?.ready || v.hidden || v.kind.noProj || v.kind.fx || v.kind.sensor || v.kind.cat === 'proj') continue;
        const k = v.scale || 1;
        if (hitCircle(v.x, v.y, extent(v.kind) * k, x1, y1, x2, y2, true) == null) continue;
        for (const sh of client.sim.shapesOf(v.kind, k)) if (!sh.sensor) take(hitShape(sh, v, x1, y1, x2, y2), who);
      }
      const mech = who === client.me?.pid ? client.mech : client.remote.get(who), field = mech?.modules.find((p) => p.fieldRadius && p.active());
      if (!field) continue;
      const f = hitCircle(core.x, core.y, field.fieldRadius(), x1, y1, x2, y2);
      if (f == null) continue;
      const b = mech.core.body.getPosition();   // (a plate covers an arc, told by where its own sim has the core)
      if (!field.covers || field.covers(x1 + (x2 - x1) * f - core.x + b.x, y1 + (y2 - y1) * f - core.y + b.y)) take(f, who);
    }
    return best;
  };

  // A gun's path as it is drawn, or null when it is not on screen yet. `box`: give up (undefined) when none of it would cross
  // this, before any ray is cast, and follow it no further than where it last does.
  function trace(mech, part, box = null) {
    const core = client.views.get(mech.core.id), v = client.views.get(part.ent?.id);
    if (!core?.ready || core.hidden || !v?.ready) return null;
    const flight = flightPath(part, { x: core.x, y: core.y, angle: v.a, ...paceOf(core.buf, client._rt()) });
    if (box) {
      const p = flight.pts;
      let n = p.length - 1;
      while (n > 0 && !crosses(box, p[n - 1].x, p[n - 1].y, p[n].x, p[n].y)) n--;
      if (!n) return null;
      flight.pts = p.slice(0, n + 1);
    }
    return { ...tracePath(flight, caster(mech.pid)), free: flight.pts, straight: flight.straight, core: { x: core.x, y: core.y } };
  }

  function update(now) {
    const dk = Math.min(1, Math.max(0, now - last) / FADE_MS);
    last = now;
    for (const b of beams.values()) b.on = false;
    const add = (mech, own, box) => {
      for (const part of mech.scopes) {
        const path = part.ent && trace(mech, part, box);
        if (!path) continue;
        let b = beams.get(part.ent.id);
        if (!b) beams.set(part.ent.id, b = { k: 0 });
        Object.assign(b, { on: true, pid: mech.pid, own, path, bore: boreHalf(part.meta) * (mech.scale || 1) });
      }
    };
    mine = !!client.mech?.scoping();
    if (mine) add(client.mech, true, null);
    let box = null;
    for (const [pid, mech] of client.remote) {
      // (the flag as drawn: it reaches remote.scoping() a moment before the mech is seen to do it)
      if (!mech.scopes.length || !((client.mechs.get(pid)?.flags || 0) & FLAG.SCOPE) || hidden(pid)) continue;
      if (!box) { const w = view(); box = { x0: w.x0 - VIEW_MARGIN, y0: w.y0 - VIEW_MARGIN, x1: w.x1 + VIEW_MARGIN, y1: w.y1 + VIEW_MARGIN }; }
      add(mech, false, box);
    }
    for (const [id, b] of beams) {
      b.k = Math.max(0, Math.min(1, b.k + (b.on ? dk : -dk)));
      if (!b.on && (b.k <= 0 || (!b.own && hidden(b.pid)))) beams.delete(id);
    }
  }

  const px2 = (pts) => pts.map((p) => ({ x: p.x * ppm, y: p.y * ppm }));

  function draw(g, fx, px, now) {
    for (const b of beams.values()) if (!b.own) drawTheirs(g, fx, b, px, now);
    for (const b of beams.values()) if (b.own) drawMine(g, b, px, now);
  }

  function drawMine(g, b, px, now) {
    const { pts: P, hit, core } = b.path, pts = px2(P), n = pts.length, end = pts[n - 1], a = b.k, lock = hit?.pid != null, color = MINE;
    // A band as wide as the bore, its edges drawn, the beam down its middle.
    const w = Math.max(b.bore * ppm, 2.5 * px), { left, right } = bandOf(pts, w);
    g.fillStyle(color, 0.12 * a).fillPoints([...left, ...right.slice().reverse()], true);
    g.lineStyle(px, color, 0.5 * a).strokePoints(left).strokePoints(right);
    g.lineStyle(1.6 * px, color, 0.9 * a).strokePoints(pts);
    // Range ticks, along the path.
    let d = Math.hypot(P[0].x - core.x, P[0].y - core.y), m = Math.ceil((d + 0.01) / TICKS_EVERY) * TICKS_EVERY;
    g.lineStyle(1.3 * px, color, 0.75 * a);
    for (let i = 1; i < n; i++) {
      const p = P[i - 1], q = P[i], l = Math.hypot(q.x - p.x, q.y - p.y);
      for (; l > 0 && m <= d + l; m += TICKS_EVERY) {
        const k = (m - d) / l, x = (p.x + (q.x - p.x) * k) * ppm, y = (p.y + (q.y - p.y) * k) * ppm, t = w + (m % 10 ? 3 : 7) * px;
        const nx = (-(q.y - p.y) / l) * t, ny = ((q.x - p.x) / l) * t;
        g.lineBetween(x - nx, y - ny, x + nx, y + ny);
      }
      d += l;
    }
    if (!hit) return;
    // Where it lands: a dot and a reticle that tightens onto a mech.
    const c = lock ? MINE_LOCK : color, r = (lock ? 0.55 + 0.06 * Math.sin(now / 60) : 0.4) * ppm;
    g.fillStyle(color, 0.5 * a).fillCircle(end.x, end.y, 5 * px);
    g.fillStyle(0xffffff, 0.95 * a).fillCircle(end.x, end.y, 2.2 * px);
    g.lineStyle((lock ? 2.4 : 1.4) * px, c, 0.9 * a).strokeCircle(end.x, end.y, r);
    for (let i = 0; i < 4; i++) {
      const cs = Math.cos(i * Math.PI / 2), sn = Math.sin(i * Math.PI / 2);
      g.lineBetween(end.x + cs * r * 0.7, end.y + sn * r * 0.7, end.x + cs * r * 1.45, end.y + sn * r * 1.45);
    }
  }

  function drawTheirs(g, fx, b, px, now) {
    const { pts: P, hit } = b.path, pts = px2(P), end = pts[pts.length - 1], on = hit?.pid != null && hit.pid === client.me?.pid, a = b.k;
    const glow = (x, y, r, color, alpha) => { const im = fx.img(tex.ember); if (im) fx.place(im, x, y, 0, r / size.ember, r / size.ember, color, alpha); };
    if (on) {
      g.lineStyle(9 * px, THEIRS, 0.2 * a).strokePoints(pts);
      g.lineStyle(4 * px, THEIRS, 0.5 * a).strokePoints(pts);
      g.lineStyle(1.6 * px, HOT, 0.95 * a).strokePoints(pts);
    } else {
      g.lineStyle(3.6 * px, THEIRS, 0.13 * a).strokePoints(pts);
      g.lineStyle(1.2 * px, THEIRS, 0.6 * a).strokePoints(pts);
    }
    // The emitter on the gun.
    glow(pts[0].x, pts[0].y, (on ? 0.5 : 0.32) * ppm, THEIRS, 0.9 * a);
    g.fillStyle(HOT, a).fillCircle(pts[0].x, pts[0].y, Math.max(1.6 * px, 0.045 * ppm));
    if (!hit) return;
    if (!on) { glow(end.x, end.y, 0.22 * ppm, THEIRS, 0.8 * a); g.fillStyle(THEIRS, 0.9 * a).fillCircle(end.x, end.y, 2 * px); return; }
    // On your hull: a white-hot spot in a glare that throbs, its spikes square to the beam.
    const beat = 0.85 + 0.15 * Math.sin(now / 45), r = Math.max(5 * px, 0.15 * ppm), q = pts[pts.length - 2] || pts[0], dir = Math.atan2(end.y - q.y, end.x - q.x);
    glow(end.x, end.y, 1.25 * ppm * beat, THEIRS, 0.85 * a);
    glow(end.x, end.y, 0.42 * ppm, HOT, 0.6 * a);
    for (const [turn, l] of [[0, 1.5], [Math.PI / 2, 2.1]]) {
      const im = fx.img(tex.bar);
      if (im) fx.place(im, end.x, end.y, dir + turn, (l * ppm * beat) / size.barW, (0.1 * ppm) / size.barH, 0xff5a40, 0.9 * a);
    }
    g.fillStyle(THEIRS, a).fillCircle(end.x, end.y, r * 1.5);
    g.fillStyle(0xffffff, a).fillCircle(end.x, end.y, r * 0.85);
  }

  return {
    update, draw,
    own: () => mine,
    pathOf: (part) => {
      const b = beams.get(part.ent?.id);
      return b?.on && b.own ? b.path : client.mech && trace(client.mech, part);
    },
  };
}
