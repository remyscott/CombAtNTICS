// Geometry shared by the hangar's two drawings of a build (ui/preview.js: the schematic; ui/preview-stage.js: the
// game's own renderer): which part is under a point, how far a build reaches, and how to frame it in a box.
// Pure functions on a Mech in a throwaway Sim, no DOM, so test/preview-geom.test.js runs them in node.

// A Mech that remembers which part spawned each of its entities (mech.owners: ent -> { slot, index, id }), so the
// pointer can be told what it is over. Parts spawn their bodies as they are added (Part's constructor calls build()).
export function previewMech(Mech) {
  return class PreviewMech extends Mech {
    _add(PartClass, slot, index) {
      this.owners ??= new Map();   // no class field: this runs inside Mech's constructor
      const from = this.ents.length;
      const part = super._add(PartClass, slot, index);
      for (let i = from; i < this.ents.length; i++) this.owners.set(this.ents[i], { slot, index, id: PartClass.meta?.id });
      return part;
    }
  };
}

// Is the point (x, y) inside the polygon, or within `tol` of its outline (thin blades and barrels are hard to hit)?
export function inPolygon(pts, x, y, tol) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi, dy = yj - yi, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / len)) : 0;
    if (Math.hypot(x - (xi + t * dx), y - (yi + t * dy)) <= tol) return true;
  }
  return inside;
}

// A kind's drawn outline (kind.look: the katana's curve, the grapple's hook) at an entity's size, or null.
export function lookOf(ent) {
  const look = ent.kind.look;
  if (!look) return null;
  const k = ent.scale || 1;
  return k === 1 ? look : look.map((s) => (s.t === 'circle' ? { ...s, r: s.r * k, x: (s.x || 0) * k, y: (s.y || 0) * k } : { ...s, pts: s.pts.map(([x, y]) => [x * k, y * k]) }));
}

// The shapes a pointer can find an entity by: its collision shapes, and its drawn look when it has one (a hook
// with no collision shape at all is still a thing on screen). Sensors are neither seen nor hit.
export function hitShapes(sim, ent) {
  if (ent.kind.sensor) return [];
  const out = sim.shapesOf(ent.kind, ent.scale).filter((s) => !s.sensor);
  const look = lookOf(ent);
  if (look) for (const s of look) if (!s.sensor) out.push(s);
  return out;
}

// Is the point (wx, wy) in metres on this shape of an entity whose body is at p, turned by a (radians)?
function onShape(s, p, a, wx, wy, tol) {
  const cos = Math.cos(a), sin = Math.sin(a);
  const dx = wx - p.x, dy = wy - p.y, lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
  return s.t === 'circle' ? Math.hypot(lx - (s.x || 0), ly - (s.y || 0)) <= s.r + tol : inPolygon(s.pts, lx, ly, tol);
}

// The part under the point (wx, wy) in sim metres, within `tol` metres: { slot, index, id } or null.
// Topmost first, as both drawings stack them: the core (the hull sits over the weapons pinned to it), then the
// rest, the last spawned on top.
export function pickPart(mech, sim, wx, wy, tol = 0) {
  if (!mech) return null;
  const order = [...mech.ents].reverse().sort((a, b) => (b === mech.core) - (a === mech.core));
  for (const ent of order) {
    const p = ent.body.getPosition(), a = ent.body.getAngle();
    for (const s of hitShapes(sim, ent)) {
      if (onShape(s, p, a, wx, wy, tol)) { const o = mech.owners?.get(ent); return o ? { ...o } : null; }
    }
  }
  return null;
}

// Spider Monkey's four arms at rest, as [shoulder, elbow, wrist, fingertips] in metres from the core: hands flat on
// the floor it stands over (the upper pair far out, the lower pair close in), elbows folded up high, a Lukki's (the same
// lengths as the game's arms, public/js/spiderlegs.js). Empty for any other body.
export const SPIDER_FLOOR = 1.15;   // metres below the core (times the build's size) the hands stand on
export function spiderPose(mech) {
  if (!mech?.body?.meta?.spider) return [];
  const s = mech.scale || 1, L1 = 1.9 * s, L2 = 2.1 * s, HAND = 0.34 * s, floor = SPIDER_FLOOR * s, out = [];
  for (const side of [1, -1]) {
    // [shoulder x, shoulder y, fingertip x]: upper arm, lower arm.
    [[0.36, -0.18, 2.05], [0.36, 0.14, 1.2]].forEach(([hx, hy, tx]) => {
      const h = [side * hx * s, hy * s], f = [side * tx * s, floor], w = [f[0], floor - HAND];
      const dx = w[0] - h[0], dy = w[1] - h[1], d = Math.min(Math.hypot(dx, dy), L1 + L2 - 1e-3);
      const bend = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
      const a = Math.atan2(dy, dx) - side * bend;   // the elbow up and out
      out.push([h, [h[0] + Math.cos(a) * L1, h[1] + Math.sin(a) * L1], w, f]);
    });
  }
  return out;
}

// ---- boxes: { x0, y0, x1, y1 } in metres ----
export const emptyBox = () => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
export const boxEmpty = (b) => !(b.x1 >= b.x0 && b.y1 >= b.y0);
export function addPoint(b, x, y, r = 0) {
  if (x - r < b.x0) b.x0 = x - r;
  if (y - r < b.y0) b.y0 = y - r;
  if (x + r > b.x1) b.x1 = x + r;
  if (y + r > b.y1) b.y1 = y + r;
  return b;
}
export const unionBox = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
export const boxContains = (outer, inner) => inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;

// Everything a build shows, collision shapes and drawn looks, as a box in metres around the point `origin`
// (default: the core's position now), plus its legs at rest for Spider Legs.
export function mechBounds(mech, sim, origin = null) {
  const o = origin || mech.core.body.getPosition();
  const b = emptyBox();
  for (const ent of mech.ents) {
    if (ent.kind.sensor) continue;
    const p = ent.body.getPosition(), a = ent.body.getAngle(), cos = Math.cos(a), sin = Math.sin(a);
    const look = lookOf(ent), shapes = sim.shapesOf(ent.kind, ent.scale);
    for (const s of look ? [...shapes, ...look] : shapes) {
      if (s.sensor) continue;
      if (s.t === 'circle') {
        const x = s.x || 0, y = s.y || 0;
        addPoint(b, p.x + x * cos - y * sin - o.x, p.y + x * sin + y * cos - o.y, s.r);
      } else {
        for (const [x, y] of s.pts) addPoint(b, p.x + x * cos - y * sin - o.x, p.y + x * sin + y * cos - o.y);
      }
    }
  }
  const c = mech.core.body.getPosition();
  for (const leg of spiderPose(mech)) for (const [x, y] of leg) addPoint(b, c.x + x - o.x, c.y + y - o.y, 0.12 * (mech.scale || 1));
  return b;
}

/**
 * Frame a box (metres) in a w x h pixel view: { s (pixels per metre), mx, my (the metre point at the view's
 * centre) }. pad is the share of each side kept clear; a box smaller than minSpan metres across is framed as if it
 * were that big (a tiny build stays small rather than filling the view with magnified texture).
 */
export function fitView(box, w, h, { pad = 0.08, minSpan = 0 } = {}) {
  const bw = Math.max(box.x1 - box.x0, minSpan, 1e-3), bh = Math.max(box.y1 - box.y0, minSpan * (h / Math.max(w, 1)), 1e-3);
  const s = Math.min((w * (1 - 2 * pad)) / bw, (h * (1 - 2 * pad)) / bh);
  return { s: Math.max(1e-3, s), mx: (box.x0 + box.x1) / 2, my: (box.y0 + box.y1) / 2 };
}

/**
 * How many canvas pixels to render per CSS pixel of the preview box: the device's pixel ratio, but no finer than
 * maxPxPerM pixels per metre (the textures are baked at 64 px/m: past that it is only magnified blur, at a GPU
 * cost) and never more than the game canvas the frame is drawn on can hold. At least 1 when the canvas allows.
 */
export function renderScale({ cssW, cssH, dpr = 1, maxW = Infinity, maxH = Infinity, cssPxPerM = 0, maxPxPerM = Infinity }) {
  let k = Math.max(1, dpr);
  if (cssPxPerM > 0) k = Math.min(k, Math.max(1, maxPxPerM / cssPxPerM));
  const fit = Math.min(maxW / Math.max(1, cssW), maxH / Math.max(1, cssH));
  return Math.max(0.25, Math.min(k, fit));
}

// Every outline point (circles as their centre and radius) of the entities `want` picks, in metres from the core.
function eachPoint(mech, sim, want, fn) {
  const c = mech.core.body.getPosition();
  for (const ent of mech.ents) {
    if (ent.kind.sensor || !want(ent)) continue;
    const p = ent.body.getPosition(), a = ent.body.getAngle(), cos = Math.cos(a), sin = Math.sin(a);
    const look = lookOf(ent), shapes = sim.shapesOf(ent.kind, ent.scale);
    for (const s of look ? [...shapes, ...look] : shapes) {
      if (s.sensor) continue;
      if (s.t === 'circle') { const x = s.x || 0, y = s.y || 0; fn(p.x + x * cos - y * sin - c.x, p.y + x * sin + y * cos - c.y, s.r); }
      else for (const [x, y] of s.pts) fn(p.x + x * cos - y * sin - c.x, p.y + x * sin + y * cos - c.y, 0);
    }
  }
}

// Where a part ({ slot, index }) is: the middle of its box and half its size, in metres from the core; or null.
export function partSpot(mech, sim, ref) {
  if (!mech || !ref) return null;
  const owned = (ent) => { const o = mech.owners?.get(ent); return !!o && o.slot === ref.slot && (o.index ?? 0) === (ref.index ?? 0); };
  const b = emptyBox();
  eachPoint(mech, sim, owned, (x, y, r) => addPoint(b, x, y, r));
  if (boxEmpty(b)) return null;
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, r: Math.max(0.15, Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2) };
}

// How far the build reaches from its core in any direction (metres): a blade swung round stays inside this circle.
export function mechReach(mech, sim) {
  if (!mech) return 0;
  let most = 0;
  eachPoint(mech, sim, () => true, (x, y, r) => { most = Math.max(most, Math.hypot(x, y) + r); });
  for (const leg of spiderPose(mech)) for (const [x, y] of leg) most = Math.max(most, Math.hypot(x, y));
  return most;
}
