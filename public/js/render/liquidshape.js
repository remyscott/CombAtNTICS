// Where a liquid of the Drift is, to the half cell: the shape its cells have once the rock has been cut to slopes,
// fillets and cut-back corners (shared/cavern.js), which the sim's plain rectangles (map.liquids) do not follow.
// Pure, so test/liquidshape.test.js runs it.
//
// Within a cell column the rock's polygons are straight between their corners, so the column is taken in strips split
// at every corner in it, and where an edge crosses the rows' top or foot (and at least in its two halves). In each
// strip every edge is then one straight line that crosses nothing, and what is left open between them is a stack of
// quads with upright sides.
//
// liquidShape({ cell, wet, solid, rock, solids, k, n, size, height, bounds }) -> [{ xa, xb, ta, tb, ba, bb, y0, da, db, open }]
//   cell(x, y)     the strip's cell; solid(m), rock(m): whether it stops a body, whether its corners may be cut back
//   wet(x, y)      whether the cell is under liquid
//   solids         the map's polygons [[x, y], ...] (m) standing in or beside square k
//   k, n           the square, and how many cells wide it is; size: a cell, m; height: rows
//   bounds         [first, end) columns there is ground for: nothing runs past them
// Each quad goes from xa to xb (a strip of a column, half a cell wide or less); ta, tb are its top at either side and
// ba, bb its foot. y0 is the surface of the body it is part of, and `open` is set on the quads that lie at a surface
// with air over it. da and db (0 to 1) are how full the liquid stands at either side: 1, or less where it thins out to
// an end nothing holds.

const EPS = 1e-6, THIN = 1.5;   // THIN: cells over which an unheld end runs out

// The span of y a convex polygon covers at x, or null.
function spanAt(pts, x) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if ((a[0] < x - EPS && b[0] < x - EPS) || (a[0] > x + EPS && b[0] > x + EPS)) continue;
    if (Math.abs(a[0] - b[0]) < EPS) { lo = Math.min(lo, a[1], b[1]); hi = Math.max(hi, a[1], b[1]); continue; }
    const y = a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
    if (y < lo) lo = y; if (y > hi) hi = y;
  }
  return hi >= lo ? [lo, hi] : null;
}

export function liquidShape({ cell, wet, solid, rock, solids, k, n, size, height, bounds }) {
  const out = [], half = size / 2, X0 = k * n;
  // the polygons that reach into each cell column, by column
  const byCol = new Map();
  for (const pts of solids) {
    let x0 = Infinity, x1 = -Infinity;
    for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; }
    const s = { pts, x0, x1 };
    for (let c = Math.floor(x0 / size + EPS); c <= Math.ceil(x1 / size - EPS) - 1; c++) { const l = byCol.get(c); if (l) l.push(s); else byCol.set(c, [s]); }
  }
  // The strips of rows [ya, yb] of cell column x: [xa, xb] pairs split at its middle, at every corner of a polygon in
  // it, and wherever an edge crosses the top or the foot (a strip narrower than a millimetre is not worth one).
  const stripsOf = (x, ya, yb) => {
    const a = x * size, b = a + size, cuts = [a, a + half, b], inside = (u) => u > a + 1e-3 && u < b - 1e-3;
    for (const s of byCol.get(x) || []) for (let i = 0; i < s.pts.length; i++) {
      const p = s.pts[i], q = s.pts[(i + 1) % s.pts.length];
      if (inside(p[0])) cuts.push(p[0]);
      for (const y of [ya, yb]) if ((p[1] - y) * (q[1] - y) < 0) { const u = p[0] + ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]); if (inside(u)) cuts.push(u); }
    }
    cuts.sort((u, v) => u - v);
    const out = [];
    for (let i = 1, from = a; i < cuts.length; i++) if (cuts[i] - from > 1e-3 || i === cuts.length - 1) { if (cuts[i] - from > 1e-6) out.push([from, cuts[i]]); from = cuts[i]; }
    return out;
  };
  const isWet = (x, y) => x >= bounds[0] && x < bounds[1] && wet(x, y);
  const stops = (x, y) => x < bounds[0] || x >= bounds[1] || solid(cell(x, y));
  // the open quads between rows ya and yb of the strip [xa, xb] of column x
  const openIn = (x, xa, xb, ya, yb) => {
    const e = Math.min(half * 1e-3, (xb - xa) / 4);
    let free = [{ ta: ya, tb: ya, ba: yb, bb: yb }];
    for (const s of byCol.get(x) || []) {
      if (s.x1 <= xa + EPS || s.x0 >= xb - EPS) continue;
      // (taken just inside the strip, so an upright side on its edge counts for neither, and carried out to its edges:
      // every edge is straight across it)
      const pi = spanAt(s.pts, xa + e), qi = spanAt(s.pts, xb - e);
      if (!pi || !qi) continue;
      const ex = e / (xb - xa - 2 * e), p = [0, 1].map((j) => pi[j] + (pi[j] - qi[j]) * ex), q = [0, 1].map((j) => qi[j] + (qi[j] - pi[j]) * ex);
      const next = [];
      for (const f of free) {
        if (p[1] <= f.ta + 0.01 && q[1] <= f.tb + 0.01 || p[0] >= f.ba - 0.01 && q[0] >= f.bb - 0.01) { next.push(f); continue; }
        const up = { ta: f.ta, tb: f.tb, ba: Math.min(f.ba, Math.max(f.ta, p[0])), bb: Math.min(f.bb, Math.max(f.tb, q[0])) };
        const dn = { ta: Math.max(f.ta, Math.min(f.ba, p[1])), tb: Math.max(f.tb, Math.min(f.bb, q[1])), ba: f.ba, bb: f.bb };
        for (const g of [up, dn]) if (g.ba - g.ta > 0.02 || g.bb - g.tb > 0.02) next.push(g);
      }
      free = next;
    }
    return free;
  };
  // the top row of the liquid standing at (x, y)
  const topOf = (x, y) => { while (y > 0 && isWet(x, y - 1)) y--; return y; };
  // ... and the surface of the body that is part of: higher than that where a lid (ice) lies on it and it is open beside
  const REACH = 14, levels = new Map();
  const level = (x, row) => {
    const key = x * height + row;
    let top = levels.get(key);
    if (top !== undefined) return top;
    top = row;
    for (const d of [-1, 1]) for (let i = 1; i <= REACH && isWet(x + d * i, row); i++) top = Math.min(top, topOf(x + d * i, row));
    levels.set(key, top);
    return top;
  };
  const push = (x, [xa, xb], f, row, full) => out.push({ xa, xb, ta: f.ta, tb: f.tb, ba: f.ba, bb: f.bb, y0: level(x, row) * size, da: full(xa), db: full(xb), open: false, row });
  for (let x = X0; x < X0 + n; x++) for (let y = 0; y < height; y++) {
    if (isWet(x, y)) {
      // (a column of it at a time)
      let y1 = y; while (y1 + 1 < height && isWet(x, y1 + 1)) y1++;
      // how far off an end nothing holds is, either side, along the surface
      const end = (d) => { for (let i = 1; i <= Math.ceil(THIN) + 1; i++) { if (isWet(x + d * i, y)) continue; return stops(x + d * i, y) ? Infinity : d > 0 ? (x + i) * size : (x + 1 - i) * size; } return Infinity; };
      const r = end(1), l = end(-1);
      const full = (at) => { const t = Math.min(1, Math.min(Math.abs(r - at), Math.abs(at - l)) / (THIN * size)); return t * (2 - t); };
      for (const st of stripsOf(x, y * size, (y1 + 1) * size)) for (const f of openIn(x, st[0], st[1], y * size, (y1 + 1) * size)) push(x, st, f, y, full);
      y = y1;
      continue;
    }
    // rock beside it or under it, cut back (or dug out): the liquid lies in the cut too
    if (!rock(cell(x, y))) continue;
    const sides = [-1, 1].filter((d) => isWet(x + d, y)), over = isWet(x, y - 1);
    if (!sides.length && !over) continue;
    const from = sides.length ? x + sides[0] : x, row = topOf(from, sides.length ? y : y - 1), one = () => 1;
    const strips = stripsOf(x, y * size, (y + 1) * size), opens = strips.map((st) => openIn(x, st[0], st[1], y * size, (y + 1) * size)), got = strips.map(() => new Set()), last = strips.length - 1;
    const todo = [];
    const take = (i, f) => { if (!got[i].has(f)) { got[i].add(f); todo.push([i, f]); } };
    if (sides.includes(-1)) for (const f of opens[0]) if (f.ba - f.ta > 0.02) take(0, f);
    if (sides.includes(1)) for (const f of opens[last]) if (f.bb - f.tb > 0.02) take(last, f);
    if (over) for (let i = 0; i <= last; i++) for (const f of opens[i]) if (f.ta - y * size < 0.02 && f.tb - y * size < 0.02) take(i, f);
    // ... and on across the strips wherever the cut reaches from one into the next
    while (todo.length) {
      const [i, f] = todo.pop();
      if (i < last) for (const g of opens[i + 1]) if (Math.min(f.bb, g.ba) - Math.max(f.tb, g.ta) > 0.02) take(i + 1, g);
      if (i > 0) for (const g of opens[i - 1]) if (Math.min(f.ba, g.bb) - Math.max(f.ta, g.tb) > 0.02) take(i - 1, g);
    }
    for (let i = 0; i <= last; i++) for (const f of got[i]) push(from, strips[i], f, row, one);
  }
  // the quads at the surface, where nothing solid lies on it
  for (const q of out) {
    const cx = Math.floor((q.xa + q.xb) / 2 / size);
    const over = solid(cell(cx, q.row)) ? [cx - 1, cx + 1].find((i) => isWet(i, q.row)) ?? cx : cx;
    const top = q.row * size;
    q.open = q.ta - top < 0.02 && q.tb - top < 0.02 ? q.row === 0 || !solid(cell(over, q.row - 1)) : false;
    delete q.row;
  }
  return out;
}
