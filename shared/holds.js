// Background holds: the thin pieces of a map's decor (girders, scaffold legs and braces, poles, pipes, chains, ladder
// rails, gear spokes) that the Spider Monkey's arms can grab and climb, though nothing else touches them. Decor has no
// bodies, so they are found here by geometry, the same on the server and in the browser (the sim, and the drawn arms
// in public/js/spiderlegs.js).
//
// A hold is a four-cornered decor polygon no thicker than THICK and at least LONG long, taken as the segment down its
// middle (from the middle of one short end to the other). Broad pieces (a silo, a back plate) are not holds, so the
// background is not something to stick to anywhere.
//   nearestHold(map, x, y, R)            -> { x, y, d } the nearest point of a hold within R of (x, y), or null
//   raycastHolds(map, x0, y0, x1, y1)    -> { x, y, fraction } where the ray first crosses a hold, or null

const THICK = 0.8, LONG = 0.8;   // metres
const CELL = 4;                  // metres: the grid the holds are filed in
const cache = new WeakMap();     // decor array -> { n, segs, grid }

function build(decor) {
  const segs = [], grid = new Map();
  for (const d of decor) {
    const p = d && d.t === 'poly' && d.pts;
    if (!p || p.length !== 4) continue;
    const len = (a, b) => Math.hypot(p[b][0] - p[a][0], p[b][1] - p[a][1]);
    const s0 = (len(0, 1) + len(2, 3)) / 2, s1 = (len(1, 2) + len(3, 0)) / 2;
    const thick = Math.min(s0, s1), long = Math.max(s0, s1);
    if (thick > THICK || long < LONG) continue;
    const mid = (a, b) => [(p[a][0] + p[b][0]) / 2, (p[a][1] + p[b][1]) / 2];
    // The short ends are the edges of length `thick`: join their middles.
    const [a, b] = s0 <= s1 ? [mid(0, 1), mid(2, 3)] : [mid(1, 2), mid(3, 0)];
    const i = segs.length;
    segs.push([a[0], a[1], b[0], b[1]]);
    const cx0 = Math.floor(Math.min(a[0], b[0]) / CELL), cx1 = Math.floor(Math.max(a[0], b[0]) / CELL);
    const cy0 = Math.floor(Math.min(a[1], b[1]) / CELL), cy1 = Math.floor(Math.max(a[1], b[1]) / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
      const k = cx * 65536 + cy;
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      list.push(i);
    }
  }
  return { n: decor.length, segs, grid };
}

function index(map) {
  const decor = map?.decor;
  if (!decor || !decor.length) return null;
  let ix = cache.get(decor);
  if (!ix || ix.n !== decor.length) { ix = build(decor); cache.set(decor, ix); }
  return ix.segs.length ? ix : null;
}

// The holds filed in the cells a box touches (each once).
function near(ix, x0, y0, x1, y1) {
  const out = new Set();
  for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
    for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
      const list = ix.grid.get(cx * 65536 + cy);
      if (list) for (const i of list) out.add(i);
    }
  }
  return out;
}

export function nearestHold(map, x, y, R) {
  const ix = index(map);
  if (!ix) return null;
  let best = null, bd = R;
  for (const i of near(ix, x - R, y - R, x + R, y + R)) {
    const [ax, ay, bx, by] = ix.segs[i], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    const px = ax + dx * t, py = ay + dy * t, d = Math.hypot(px - x, py - y);
    if (d <= bd) { bd = d; best = { x: px, y: py, d }; }
  }
  return best;
}

export function raycastHolds(map, x0, y0, x1, y1) {
  const ix = index(map);
  if (!ix) return null;
  const rx = x1 - x0, ry = y1 - y0;
  let best = null;
  for (const i of near(ix, Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1))) {
    const [ax, ay, bx, by] = ix.segs[i], sx = bx - ax, sy = by - ay;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - x0) * sy - (ay - y0) * sx) / den, u = ((ax - x0) * ry - (ay - y0) * rx) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    if (!best || t < best.fraction) best = { x: x0 + rx * t, y: y0 + ry * t, fraction: t };
  }
  return best;
}
