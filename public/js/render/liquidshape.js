// Where a liquid of the Drift is, to the half cell: the shape its cells have once the rock has been cut to slopes,
// fillets and cut-back corners (shared/cavern.js), which the sim's plain rectangles (map.liquids) do not follow.
// Pure, so test/liquidshape.test.js runs it.
//
// Every corner of the Drift's rock lies on the half-cell grid, so in a column half a cell wide each edge of it is one
// straight line, and what is left open between them is a stack of quads with upright sides.
//
// liquidShape({ cell, wet, solid, rock, solids, k, n, size, height, bounds }) -> [{ xa, xb, ta, tb, ba, bb, y0, da, db, open }]
//   cell(x, y)     the strip's cell; solid(m), rock(m): whether it stops a body, whether its corners may be cut back
//   wet(x, y)      whether the cell is under liquid
//   solids         the map's polygons [[x, y], ...] (m) standing in or beside square k
//   k, n           the square, and how many cells wide it is; size: a cell, m; height: rows
//   bounds         [first, end) columns there is ground for: nothing runs past them
// Each quad goes from xa to xb; ta, tb are its top at either side and ba, bb its foot. y0 is the surface of the body it
// is part of, and `open` is set on the quads that lie at a surface with air over it. da and db (0 to 1)
// are how full the liquid stands at either side: 1, or less where it thins out to an end nothing holds.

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
  const boxed = solids.map((pts) => { let x0 = Infinity, x1 = -Infinity; for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; } return { pts, x0, x1 }; });
  const isWet = (x, y) => x >= bounds[0] && x < bounds[1] && wet(x, y);
  const stops = (x, y) => x < bounds[0] || x >= bounds[1] || solid(cell(x, y));
  // the open quads between rows ya and yb of the half column that starts at xa
  const openIn = (xa, ya, yb) => {
    const xb = xa + half, e = half * 1e-3;
    let free = [{ ta: ya, tb: ya, ba: yb, bb: yb }];
    for (const s of boxed) {
      if (s.x1 <= xa + EPS || s.x0 >= xb - EPS) continue;
      // (taken just inside the column, so an upright side on its edge counts for neither)
      const p = spanAt(s.pts, xa + e), q = spanAt(s.pts, xb - e);
      if (!p || !q) continue;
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
  const push = (x, xa, f, row, full) => out.push({ xa, xb: xa + half, ta: f.ta, tb: f.tb, ba: f.ba, bb: f.bb, y0: level(x, row) * size, da: full(xa), db: full(xa + half), open: false, row });
  for (let x = X0; x < X0 + n; x++) for (let y = 0; y < height; y++) {
    if (isWet(x, y)) {
      // (a column of it at a time)
      let y1 = y; while (y1 + 1 < height && isWet(x, y1 + 1)) y1++;
      // how far off an end nothing holds is, either side, along the surface
      const end = (d) => { for (let i = 1; i <= Math.ceil(THIN) + 1; i++) { if (isWet(x + d * i, y)) continue; return stops(x + d * i, y) ? Infinity : d > 0 ? (x + i) * size : (x + 1 - i) * size; } return Infinity; };
      const r = end(1), l = end(-1);
      const full = (at) => { const t = Math.min(1, Math.min(Math.abs(r - at), Math.abs(at - l)) / (THIN * size)); return t * (2 - t); };
      for (let h = 0; h < 2; h++) for (const f of openIn(x * size + h * half, y * size, (y1 + 1) * size)) push(x, x * size + h * half, f, y, full);
      y = y1;
      continue;
    }
    // rock beside it or under it, cut back: the liquid lies in the cut too
    if (!rock(cell(x, y))) continue;
    const sides = [-1, 1].filter((d) => isWet(x + d, y)), over = isWet(x, y - 1);
    if (!sides.length && !over) continue;
    const from = sides.length ? x + sides[0] : x, row = topOf(from, sides.length ? y : y - 1), one = () => 1;
    const halves = [openIn(x * size, y * size, (y + 1) * size), openIn(x * size + half, y * size, (y + 1) * size)], got = [new Set(), new Set()];
    if (sides.includes(-1)) for (const f of halves[0]) if (f.ba - f.ta > 0.02) got[0].add(f);
    if (sides.includes(1)) for (const f of halves[1]) if (f.bb - f.tb > 0.02) got[1].add(f);
    if (over) for (const h of [0, 1]) for (const f of halves[h]) if (f.ta - y * size < 0.02 && f.tb - y * size < 0.02) got[h].add(f);
    // ... and on into the other half where the cut reaches it
    for (const h of [0, 1]) for (const f of [...got[h]]) for (const g of halves[1 - h]) {
      const [t, b] = h ? [f.ta, f.ba] : [f.tb, f.bb], [t2, b2] = h ? [g.tb, g.bb] : [g.ta, g.ba];
      if (Math.min(b, b2) - Math.max(t, t2) > 0.02) got[1 - h].add(g);
    }
    for (const h of [0, 1]) for (const f of got[h]) push(from, x * size + h * half, f, row, one);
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
