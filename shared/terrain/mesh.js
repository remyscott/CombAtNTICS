// One chunk of the Drift's density field (shared/terrain/field.js) to convex pieces of rock, by marching squares.
// Pure: the pieces are a function of the chunk's own lattice points and one more row of points beyond each border
// another chunk of the square lies across, and nothing else, so a chunk whose points did not change comes out the
// same, on the server and in every browser.
//
// Coordinates here are whole mesh units (1/Q of a lattice step) from the chunk's corner. A surface vertex sits on a
// lattice edge at a whole unit, worked out from that edge's two ends alone, so the chunks either side of an edge (and
// the cells either side of it within a chunk) put it in the very same place.
//
// Each marching cell gives one convex polygon (two, at a saddle whose middle is air). Pieces are grown from them as
// cavern.js mergeRects grows rectangles: from the first cell not yet taken, a whole column to the right at a time
// while what results is convex, then a whole row below. Then any two left that share a whole edge are joined.
//
// Seams. Within the chunk every seam is split where another piece has a corner on it (a weld), so both sides of it
// are the same edge. Across a border to the next chunk the two sides cannot see each other's pieces, so they agree
// beforehand on where a corner may fall on it: the border's stops, the lattice points next to a cell (on either side)
// that is not whole rock, and a few fixed ones. A piece only ever has a corner on the border at a stop, and every seam
// along the border is split at every stop it covers, so the two sides come out the same. A piece that would end up
// with more than MAX_VERTS points is grown smaller and the chunk tried again.
import { Q, ISO, CL } from './field.js';
import { MAX_VERTS } from '../cavern.js';

const PA = CL + 3, MA = CL + 2, E = CL * Q;   // apron-wide rows of points and cells; the chunk's far border in units
const SLIVER = 18;                            // twice the area, in units^2, below which a piece is dropped (0.02 m^2)
const CAP = CL;                               // cells a side a piece may span, before any is made smaller
const FIXED_STOPS = [1, 5, 9, CL - 1];        // lattice points along every inner border that are always stops

// Where the iso-surface crosses the edge from a (density da) to b (db), in units from a; -1 if it does not.
function cross(da, db) {
  if ((da >= ISO) === (db >= ISO)) return -1;
  const num = ISO - da, den = db - da;
  return Math.floor((2 * Q * num + den) / (2 * den));
}

const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
export const area2 = (pts) => { let s = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s; };

// Drops repeated and collinear points; null if what is left is not a convex polygon (wound positive, as rects are).
function tidy(pts) {
  const out = [];
  for (const p of pts) if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  for (let changed = true; changed && out.length >= 3;) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const t = turn(out[(i + out.length - 1) % out.length], out[i], out[(i + 1) % out.length]);
      if (t < 0) return null;
      if (t === 0) { out.splice(i, 1); changed = true; break; }
    }
  }
  return out.length >= 3 ? out : null;
}

// The polygons of marching cell (c, r) (c, r in -1..CL: the apron's cells too): [] for air or a cell the mask keeps
// clear, else one polygon (two at a saddle whose middle is air).
function cellPolys(d, mask, c, r) {
  const out = [];
  if (mask[(r + 1) * MA + c + 1]) return out;
  const i = (r + 1) * PA + c + 1, a = d[i], b = d[i + 1], e = d[i + PA + 1], f = d[i + PA];
  const s = [a >= ISO, b >= ISO, e >= ISO, f >= ISO], n = s[0] + s[1] + s[2] + s[3];
  if (!n) return out;
  const x = c * Q, y = r * Q, corner = [[x, y], [x + Q, y], [x + Q, y + Q], [x, y + Q]];
  if (n === 4) { out.push(corner); return out; }
  // the crossing on each side: top and bottom measured from the left, left and right from the top
  const at = [() => [x + cross(a, b), y], () => [x + Q, y + cross(b, e)], () => [x + cross(f, e), y + Q], () => [x, y + cross(a, f)]];
  if (n === 2 && s[0] === s[2] && a + b + e + f < 4 * ISO) {   // a saddle whose middle is air: two corners
    for (let k = 0; k < 4; k++) if (s[k]) { const p = tidy([corner[k], at[k](), at[(k + 3) % 4]()]); if (p) out.push(p); }
    return out;
  }
  const pts = [];
  for (let k = 0; k < 4; k++) { if (s[k]) pts.push(corner[k]); if (s[k] !== s[(k + 1) % 4]) pts.push(at[k]()); }
  const p = tidy(pts);
  if (p) out.push(p);
  return out;
}
const isWhole = (polys) => polys.length === 1 && polys[0].length === 4 && area2(polys[0]) === 2 * Q * Q;

// The union of convex a and b across the edge they share (a[i] -> a[i + 1] is b[j + 1] -> b[j]), tidied, or null.
function glue(a, i, b, j) {
  const pts = [];
  for (let k = 0; k < a.length; k++) pts.push(a[(i + 1 + k) % a.length]);
  for (let k = 0; k < b.length - 2; k++) pts.push(b[(j + 2 + k) % b.length]);
  return tidy(pts);
}
// a and b joined across the line where coordinate `axis` is v, if they share a whole edge on it and the union is convex.
function join(a, b, axis, v) {
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = a[(i + 1) % a.length];
    if (p[axis] !== v || q[axis] !== v) continue;
    for (let j = 0; j < b.length; j++) if (same(b[j], q) && same(b[(j + 1) % b.length], p)) return glue(a, i, b, j);
  }
  return null;
}

// The chunk's rock: convex polygons in units from its corner, wound as rects are, at most MAX_VERTS points each.
// d: Uint8Array (CL + 3)^2 densities, row by row, with one point of apron all round (only read across inner borders);
// mask: Uint8Array (CL + 2)^2, 1 where no rock may be, with one cell of apron; inner: which borders another chunk of
// the same square lies beyond (1 left, 2 right, 4 top, 8 bottom).
export function meshChunk(d, mask, inner) {
  const cells = new Array(CL * CL), full = new Uint8Array(CL * CL);
  for (let r = 0; r < CL; r++) for (let c = 0; c < CL; c++) { const p = cells[r * CL + c] = cellPolys(d, mask, c, r); full[r * CL + c] = isWhole(p) ? 1 : 0; }
  const whole = (c, r) => (c >= 0 && r >= 0 && c < CL && r < CL ? full[r * CL + c] === 1 : isWhole(cellPolys(d, mask, c, r)));
  // The stops of each inner border (0 left, 1 right, 2 top, 3 bottom): stops[side][t] for lattice point t along it.
  const stops = [1, 2, 4, 8].map((bit, side) => {
    if (!(inner & bit)) return null;
    const st = new Uint8Array(CL + 1);
    st[0] = st[CL] = 1;
    for (const t of FIXED_STOPS) st[t] = 1;
    const vertical = side < 2, line = side === 0 || side === 2 ? 0 : CL;
    for (let t = 1; t < CL; t++) {
      if (st[t]) continue;
      for (const across of [line - 1, line]) for (const along of [t - 1, t]) if (!(vertical ? whole(across, along) : whole(along, across))) st[t] = 1;
    }
    return st;
  });
  // The inner border an edge p -> q lies along (0 left, 1 right, 2 top, 3 bottom), or -1.
  const sideOf = (p, q) => {
    if (p[0] === q[0] && p[0] === 0 && stops[0]) return 0;
    if (p[0] === q[0] && p[0] === E && stops[1]) return 1;
    if (p[1] === q[1] && p[1] === 0 && stops[2]) return 2;
    if (p[1] === q[1] && p[1] === E && stops[3]) return 3;
    return -1;
  };
  // Lattice points strictly inside the edge p -> q on an inner border where it must be split: its stops, where the
  // border is a seam (that point or one either side of it along the border is rock).
  const solidOn = (side, t) => {
    if (t < 0 || t > CL) return false;
    const line = side === 0 || side === 2 ? 0 : CL, x = side < 2 ? line : t, y = side < 2 ? t : line;
    return d[(y + 1) * PA + x + 1] >= ISO;
  };
  const splits = (p, q) => {
    const side = sideOf(p, q);
    if (side < 0) return null;
    const axis = side < 2 ? 1 : 0, lo = Math.min(p[axis], q[axis]), hi = Math.max(p[axis], q[axis]), at = [];
    for (let t = Math.floor(lo / Q) + 1; t * Q < hi; t++) if (stops[side][t] && (solidOn(side, t) || solidOn(side, t - 1) || solidOn(side, t + 1))) at.push(t * Q);
    return { axis, at };
  };
  // Whether every corner a polygon has on an inner border, at a lattice point, is at one of its stops.
  const legal = (pts) => {
    for (const p of pts) for (let side = 0; side < 4; side++) {
      if (!stops[side]) continue;
      const onX = side < 2, v = side === 0 || side === 2 ? 0 : E;
      if ((onX ? p[0] : p[1]) !== v) continue;
      const along = onX ? p[1] : p[0];
      if (along % Q === 0 && !stops[side][along / Q]) return false;
    }
    return true;
  };
  const added = (pts) => { let n = 0; for (let i = 0; i < pts.length; i++) { const s = splits(pts[i], pts[(i + 1) % pts.length]); if (s) n += s.at.length; } return n; };
  const nextStop = (side, t) => { let u = t + 1; while (u < CL && !stops[side][u]) u++; return u; };

  const caps = new Uint8Array(CL * CL).fill(CAP);
  for (let pass = 0; pass < 40; pass++) {
    const pieces = [], taken = new Uint8Array(CL * CL);
    const one = (r, c) => !taken[r * CL + c] && cells[r * CL + c].length === 1;
    // The cells (c, r0..r1) glued top to bottom, or (c0..c1, r) left to right, as one polygon, or null.
    const column = (c, r0, r1) => {
      let rect = true;
      for (let r = r0; r <= r1; r++) { if (!one(r, c)) return null; if (!full[r * CL + c]) rect = false; }
      if (rect) return [[c * Q, r0 * Q], [c * Q + Q, r0 * Q], [c * Q + Q, r1 * Q + Q], [c * Q, r1 * Q + Q]];
      let pts = cells[r0 * CL + c][0];
      for (let r = r0 + 1; r <= r1 && pts; r++) pts = join(pts, cells[r * CL + c][0], 1, r * Q);
      return pts;
    };
    const row = (r, c0, c1) => {
      let rect = true;
      for (let c = c0; c <= c1; c++) { if (!one(r, c)) return null; if (!full[r * CL + c]) rect = false; }
      if (rect) return [[c0 * Q, r * Q], [c1 * Q + Q, r * Q], [c1 * Q + Q, r * Q + Q], [c0 * Q, r * Q + Q]];
      let pts = cells[r * CL + c0][0];
      for (let c = c0 + 1; c <= c1 && pts; c++) pts = join(pts, cells[r * CL + c][0], 0, c * Q);
      return pts;
    };
    const fits = (pts, c0, r0, c1, r1, cap) => c1 - c0 < cap && r1 - r0 < cap && legal(pts) && pts.length + added(pts) <= MAX_VERTS;
    const take = (A) => { for (let r = A.r0; r <= A.r1; r++) for (let c = A.c0; c <= A.c1; c++) taken[r * CL + c] = 1; };
    // How far down (or right) a piece must reach to end at a stop of an inner border it lies along.
    const downTo = (A, r) => { let to = r; if (A.c0 === 0 && stops[0]) to = Math.max(to, nextStop(0, A.r1 + 1) - 1); if (A.c1 === CL - 1 && stops[1]) to = Math.max(to, nextStop(1, A.r1 + 1) - 1); return Math.min(CL - 1, to); };
    const rightTo = (A, c) => { let to = c; if (A.r0 === 0 && stops[2]) to = Math.max(to, nextStop(2, A.c1 + 1) - 1); if (A.r1 === CL - 1 && stops[3]) to = Math.max(to, nextStop(3, A.c1 + 1) - 1); return Math.min(CL - 1, to); };
    // (`must`: the reach along a border a whole cell on it needs, made whatever the caps say)
    const growDown = (A, to, cap, must) => {
      let pts = A.pts;
      for (let r = A.r1 + 1; r <= to && pts; r++) { const s = row(r, A.c0, A.c1); pts = s && join(pts, s, 1, r * Q); }
      if (!pts || !(must ? legal(pts) : fits(pts, A.c0, A.r0, A.c1, to, cap))) return false;
      A.pts = pts; A.r1 = to; take(A); return true;
    };
    const growRight = (A, to, cap, must) => {
      let pts = A.pts;
      for (let c = A.c1 + 1; c <= to && pts; c++) { const s = column(c, A.r0, A.r1); pts = s && join(pts, s, 0, c * Q); }
      if (!pts || !(must ? legal(pts) : fits(pts, A.c0, A.r0, to, A.r1, cap))) return false;
      A.pts = pts; A.c1 = to; take(A); return true;
    };
    for (let r = 0; r < CL; r++) for (let c = 0; c < CL; c++) {
      const at = r * CL + c;
      if (taken[at]) continue;
      taken[at] = 1;
      if (cells[at].length !== 1) { for (const pts of cells[at]) pieces.push({ pts, c0: c, r0: r, c1: c, r1: r }); continue; }
      const A = { pts: cells[at][0], c0: c, r0: r, c1: c, r1: r }, cap = caps[at];
      // a whole cell on an inner border first reaches along it to its next stop (the cells up to there are whole too)
      if (!legal(A.pts)) growDown(A, downTo(A, r), cap, true);
      if (!legal(A.pts)) growRight(A, rightTo(A, c), cap, true);
      for (let grew = true; grew;) {
        grew = false;
        while (A.c1 + 1 < CL && growRight(A, rightTo(A, A.c1 + 1), cap, false)) grew = true;
        while (A.r1 + 1 < CL && growDown(A, downTo(A, A.r1 + 1), cap, false)) grew = true;
      }
      pieces.push(A);
    }
    // then any two that still share a whole edge
    for (let again = true; again;) {
      again = false;
      for (const A of pieces) for (const B of pieces) {
        if (A.dead || B.dead || A === B) continue;
        let u = null;
        if (A.r1 + 1 === B.r0) u = join(A.pts, B.pts, 1, B.r0 * Q);
        if (!u && A.c1 + 1 === B.c0) u = join(A.pts, B.pts, 0, B.c0 * Q);
        if (!u) continue;
        const c0 = Math.min(A.c0, B.c0), r0 = Math.min(A.r0, B.r0), c1 = Math.max(A.c1, B.c1), r1 = Math.max(A.r1, B.r1);
        if (!fits(u, c0, r0, c1, r1, Math.min(caps[A.r0 * CL + A.c0], caps[B.r0 * CL + B.c0]))) continue;
        Object.assign(A, { pts: u, c0, r0, c1, r1 }); B.dead = true; again = true;
      }
    }
    const live = pieces.filter((A) => !A.dead && Math.abs(area2(A.pts)) >= SLIVER);
    // weld: every axis-aligned edge split at the corners of others along it, and at the stops of an inner border
    const byX = new Map(), byY = new Map();
    const add = (m, k, v) => { let s = m.get(k); if (!s) m.set(k, s = new Set()); s.add(v); };
    for (const A of live) for (const [x, y] of A.pts) { add(byX, x, y); add(byY, y, x); }
    let over = false;
    const out = live.map((A) => {
      const res = [], pts = A.pts;
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        res.push(p);
        let axis, along;
        if (p[0] === q[0]) { axis = 1; along = byX.get(p[0]); } else if (p[1] === q[1]) { axis = 0; along = byY.get(p[1]); } else continue;
        const lo = Math.min(p[axis], q[axis]), hi = Math.max(p[axis], q[axis]), mid = new Set();
        for (const v of along) if (v > lo && v < hi) mid.add(v);
        const b = splits(p, q);
        if (b) for (const v of b.at) mid.add(v);
        const vs = [...mid].sort((u, w) => u - w);
        if (p[axis] > q[axis]) vs.reverse();
        for (const v of vs) res.push(axis === 1 ? [p[0], v] : [v, p[1]]);
      }
      if (res.length > MAX_VERTS) {
        over = true;
        const cap = Math.max(1, Math.ceil((Math.max(A.c1 - A.c0, A.r1 - A.r0) + 1) / 2));
        for (let r = A.r0; r <= A.r1; r++) for (let c = A.c0; c <= A.c1; c++) caps[r * CL + c] = Math.min(cap, caps[r * CL + c]);
      }
      return res;
    });
    if (!over) return out;
  }
  throw new Error('a chunk of the Drift would not mesh under ' + MAX_VERTS + ' points a piece');
}
