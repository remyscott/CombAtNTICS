// The Drift's ground as a density field (see shared/terrain/index.js for the contract): what a square's rock is before
// anyone digs it, worked out from the strip's cells with integers only, so the server and every browser get the same
// bytes for every lattice point, whichever square or window asks.
//
// The lattice has a point on every cell corner, edge midpoint and centre (pitch LAT, half a cell). A point's density
// is 0..255 and rock is where it is ISO or more. The base shape is the old shaper's (shared/cavern.js shapeCells): rock
// cells, a one-in-two ramp at each one-cell step, and an inside-corner fillet where it made one, but no cut corners.
// Each lattice point is classed against that shape as inside (255), on its edge (127: just air, so the surface runs
// exactly through the point) or outside (0), and then the shape is only ever carved: convex corners get an arc a cell
// across, fillets get a concave arc inside the old triangle, and walls and ceilings get a low relief of up to half a
// metre. Rock that meets a built cell (ice, steel, a deck, a crumbling block, the frame) is pinned at exactly ISO on
// the shared edge so it lies flush, and the mesher never puts rock inside a built cell.
import { parseGrid, CELL, AIR, ROCK, DECK, STEEL } from '../cavern.js';
import { N, pass } from '../biomes/cells.js';

export const LAT = CELL / 2;        // m between lattice points
export const Q = 16;                // a surface vertex sits on a lattice edge at a whole sixteenth of it
export const UNIT = LAT / Q;        // m in one mesh unit (3/64: every coordinate is an exact binary fraction)
export const ISO = 128;             // rock where the density is this or more
export const CHUNK = 7;             // cells a side in one chunk of a square's mesh
export const CL = 2 * CHUNK;        // lattice steps a side in one chunk
export const MARGIN = 7;            // cells of the neighbours either side a square's grid is built with
export const GW = N + 2 * MARGIN;
export const BUILT_SOLID = 9;       // a solid cell that is not rock, in a square's grid
export const LW = 2 * N + 1;        // lattice columns in a square (both borders)
export const DIG = 8;               // dig positions and radii are in 1/DIG m
const STEP = LAT * DIG;             // 6: a lattice step in dig units
export const SOFT = STEP / 2;       // a dig's edge fades over one lattice step, this either side of its radius

// A dig as it goes on the wire: metres and a strength 0..1 to whole numbers. [X, Y, R, S]: centre and radius in
// 1/8 m (R 1..255, so at most 32 m), S 1..255 (255 clears all rock; it takes more than half to clear any).
export function quantDig(x, y, r, s) {
  return [Math.round(x * DIG), Math.round(y * DIG), Math.max(1, Math.min(255, Math.round(r * DIG))), Math.max(1, Math.min(255, Math.round(s * 255)))];
}

// floor(sqrt(n)) for a whole number below 2^52, exactly.
export function isqrt(n) {
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

// How much a dig takes from the point (px, py) (dig units): S inside its radius less half a step, nothing beyond
// its radius plus half a step, and in a straight fade between.
export function digAt(X, Y, R, S, px, py) {
  const dx = px - X, dy = py - Y, d2 = dx * dx + dy * dy, out = R + SOFT;
  if (d2 >= out * out) return 0;
  const w = Math.min(STEP * 8, out * 8 - isqrt(d2 * 64));   // in 1/64 m, 0..48
  return w <= 0 ? 0 : Math.floor((S * w + STEP * 4) / (STEP * 8));
}

// The rows of cells [k*N - MARGIN, (k+1)*N + MARGIN) as cavern text. Before the strip's start there is rock.
function marginRows(strip, k) {
  const rows = strip.rows(k > 0 ? k - 1 : k, k > 0 ? 3 : 2);
  return k > 0 ? rows.map((r) => r.slice(N - MARGIN, N - MARGIN + GW)) : rows.map((r) => '#'.repeat(MARGIN) + r.slice(0, N + MARGIN));
}
// Square k's cells and MARGIN of its neighbours' either side: rock, air, decks and bridges as cavern.js has them, and
// every other solid cell (thick steel, ice, soft ground, crumble, grate, glass, bounce) as BUILT_SOLID.
export function squareGrid(strip, k) {
  const g = parseGrid(marginRows(strip, k));
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { const X = k * N - MARGIN + x; if (X >= 0 && g.at(x, y) === AIR && !pass(strip.cell(X, y))) g.a[y * g.w + x] = BUILT_SOLID; }
  return g;
}

// ---- the base shape ---------------------------------------------------------------------------------------------
// What of a cell the base shape holds, in half cells ([0, 2] a side, y down): nothing, all of it, the top of a ramp
// (going down to the right or left), the foot of one, or a fillet in one of the four inside corners.
const EMPTY = 0, FULL = 1, RAMP_R = 2, RAMP_L = 3, FOOT_R = 4, FOOT_L = 5, FIL = 6;   // FIL + (dx > 0) + 2 (dy > 0)
const filletOf = (dx, dy) => { const cx = dx < 0 ? 0 : 2, cy = dy > 0 ? 2 : 0; return [[cx, cy], [2 - cx, cy], [cx, 2 - cy]]; };
const SHAPES = [null, [[0, 0], [2, 0], [2, 2], [0, 2]], [[0, 0], [2, 1], [2, 2], [0, 2]], [[0, 1], [2, 0], [2, 2], [0, 2]],
  [[0, 1], [2, 2], [0, 2]], [[2, 1], [2, 2], [0, 2]], filletOf(-1, -1), filletOf(1, -1), filletOf(-1, 1), filletOf(1, 1)];
// How much of each quarter round each of a cell's nine lattice points its shape fills: 0 none, 1 some, 2 all.
// COV[shape * 36 + (py * 3 + px) * 4 + quarter], quarter = (toward +x) + 2 (toward +y).
const COV = new Uint8Array(SHAPES.length * 36);
{
  const inside = (pts, x, y) => { let pos = 0, neg = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]); if (c > 0) pos++; else if (c < 0) neg++; } return !(pos && neg); };
  for (let t = 1; t < SHAPES.length; t++) for (let py = 0; py < 3; py++) for (let px = 0; px < 3; px++) for (let q = 0; q < 4; q++) {
    const qx = q & 1 ? 1 : -1, qy = q & 2 ? 1 : -1;
    if (px + qx < 0 || px + qx > 2 || py + qy < 0 || py + qy > 2) continue;
    let n = 0;   // (no edge of a shape leaves a lattice point at any of these angles)
    for (const a of [15, 40, 50, 75]) { const r = (a * Math.PI) / 180; if (inside(SHAPES[t], px + qx * 0.05 * Math.cos(r), py + qy * 0.05 * Math.sin(r))) n++; }
    COV[t * 36 + (py * 3 + px) * 4 + q] = n === 4 ? 2 : n ? 1 : 0;
  }
}

// The old shaper's ramps and fillets (shared/cavern.js shapeCells, which also cut corners; these are carved here
// instead), as a shape for every cell of the grid.
function contents(g) {
  const { w, h, at } = g, ct = new Uint8Array(w * h), full = new Uint8Array(w * h), claimed = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (g.a[i] === ROCK) full[i] = 1;
  const air = (x, y) => at(x, y) === AIR && !(x >= 0 && y >= 0 && x < w && y < h && claimed[y * w + x]);
  const rock = (x, y) => at(x, y) === ROCK;
  const isFull = (x, y) => x < 0 || y < 0 || x >= w || y >= h || full[y * w + x] === 1;
  const rampTo = (x, y, d) => rock(x, y) && rock(x, y + 1) && air(x, y - 1) && air(x + d, y) && air(x + d, y - 1)
    && rock(x + d, y + 1) && air(x + 2 * d, y) && air(x + 2 * d, y - 1) && rock(x + 2 * d, y + 1);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const r = rampTo(x, y, 1), l = rampTo(x, y, -1);
    if (r === l) continue;
    const d = r ? 1 : -1;
    if (claimed[y * w + x + d]) continue;
    full[y * w + x] = 0; claimed[y * w + x + d] = 1;
    ct[y * w + x] = d > 0 ? RAMP_R : RAMP_L; ct[y * w + x + d] = d > 0 ? FOOT_R : FOOT_L;
  }
  const fillets = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    if (!air(x, y)) continue;
    for (const [dx, dy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      if (!(rock(x + dx, y) && rock(x, y + dy) && rock(x + dx, y + dy) && isFull(x + dx, y) && isFull(x, y + dy))) continue;
      if (!(air(x - dx, y) && air(x, y - dy))) continue;
      fillets.push([x, y, dx, dy]);
      break;
    }
  }
  for (const [x, y, dx, dy] of fillets) { claimed[y * w + x] = 1; ct[y * w + x] = FIL + (dx > 0 ? 1 : 0) + (dy > 0 ? 2 : 0); }
  for (let i = 0; i < w * h; i++) if (!ct[i] && full[i]) ct[i] = FULL;
  return ct;
}

// How far into the rock an arc a cell across cuts, by a point's offset from the arc's centre (whole lattice steps,
// 0..2 each way), in 1/255 of a step and held to -127..127: convex corners (rock inside the circle) and fillets
// (rock outside it).
const ARC_IN = new Int16Array(9), ARC_OUT = new Int16Array(9);
for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) {
  const r = Math.sqrt(dx * dx + dy * dy), cl = (v) => Math.max(-127, Math.min(127, Math.round(v * 255)));
  ARC_IN[dx * 3 + dy] = cl(2 - r); ARC_OUT[dx * 3 + dy] = cl(r - 2);
}

// A whole-number hash of three integers, 0..255.
function hash8(a, b, c) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return h >>> 24;
}
// How deep the relief cuts at the lattice point (i, j) of the whole strip, 0..RELIEF (1/255 of a step): value noise
// on a coarse lattice, zero over a good part of every wall so plain rock and worn rock alternate.
const RG = 6, RELIEF = 160, RFLOOR = 118;
function reliefAt(i, j, seed) {
  const ci = Math.floor(i / RG), cj = Math.floor(j / RG), fx = i - ci * RG, fy = j - cj * RG;
  const v = (hash8(ci, cj, seed) * (RG - fx) + hash8(ci + 1, cj, seed) * fx) * (RG - fy) + (hash8(ci, cj + 1, seed) * (RG - fx) + hash8(ci + 1, cj + 1, seed) * fx) * fy;
  return Math.max(0, Math.min(RELIEF, Math.floor(((v - RFLOOR * RG * RG) * RELIEF) / (100 * RG * RG))));
}

// Square k's base: { g (its grid), base (Uint8Array, LW columns by 2H + 1 rows: the square's lattice, both borders),
// fixed (Uint8Array, N by H: 1 where a cell is built solid, a deck or a bridge: no rock is meshed in it) }.
export function squareBase(strip, k) {
  const g = squareGrid(strip, k), { w, h, at } = g, ct = contents(g), H1 = 2 * h + 1;
  const isFixed = (x, y) => { if (y < 0 || y >= h) return true; const v = at(x, y); return v === DECK || v === STEEL || v === BUILT_SOLID; };
  // Every lattice point from two steps left of the square to two right of it: inside, on the edge or outside the
  // base shape (2, 1, 0), and whether it touches a fixed cell.
  const X0 = 2 * MARGIN - 2, CW = LW + 4, cls = new Uint8Array(CW * H1), touch = new Uint8Array(CW * H1);
  for (let j = 0; j < H1; j++) for (let c = 0; c < CW; c++) {
    const gi = X0 + c;
    let full = 0, any = 0, fix = 0;
    for (let q = 0; q < 4; q++) {
      const cx = (gi - (q & 1 ? 0 : 1)) >> 1, cy = (j - (q & 2 ? 0 : 1)) >> 1;
      if (isFixed(cx, cy)) { fix = 1; continue; }
      const t = ct[cy * w + cx];
      if (!t) continue;
      const v = COV[t * 36 + ((j - 2 * cy) * 3 + (gi - 2 * cx)) * 4 + q];
      if (v) any = 1;
      if (v === 2) full++;
    }
    cls[j * CW + c] = full === 4 ? 2 : any ? 1 : 0; touch[j * CW + c] = fix;
  }
  const C = (i, j) => (j < 0 || j >= H1 ? 0 : cls[j * CW + i + 2]), T = (i, j) => (j < 0 || j >= H1 ? 1 : touch[j * CW + i + 2]);
  // s: how far into rock each point of the square is, in 1/255 of a step, -127..127 (the edge is 0)
  const s = new Int16Array(LW * H1);
  for (let j = 0; j < H1; j++) for (let i = 0; i < LW; i++) { const c = C(i, j); s[j * LW + i] = c === 2 ? 127 : c === 1 ? 0 : -127; }
  const pinned = (i, j) => C(i, j) === 1 && T(i, j);
  const carve = (i, j, v) => { if (i >= 0 && i < LW && j >= 0 && j < H1 && !pinned(i, j) && v < s[j * LW + i]) s[j * LW + i] = v; };
  // arcs: a convex corner of a rock cell with open air round it, and every fillet
  const pureAir = (x, y) => !isFixed(x, y) && ct[y * w + x] === EMPTY;
  for (let cy = 0; cy < h; cy++) for (let cx = MARGIN - 1; cx <= MARGIN + N; cx++) {
    const t = ct[cy * w + cx], ox = 2 * (cx - MARGIN), oy = 2 * cy;
    if (t === FULL) {
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        if (!(pureAir(cx + sx, cy) && pureAir(cx, cy + sy) && pureAir(cx + sx, cy + sy))) continue;
        // (a cell open on both ends of a face is a stub: each corner keeps the plain chamfer the mesh gives it)
        if ((pureAir(cx - sx, cy) && pureAir(cx - sx, cy + sy)) || (pureAir(cx, cy - sy) && pureAir(cx + sx, cy - sy))) continue;
        const ax = sx > 0 ? 0 : 2, ay = sy > 0 ? 0 : 2;   // the arc's centre: the cell's far corner
        for (let py = 0; py < 3; py++) for (let px = 0; px < 3; px++) carve(ox + px, oy + py, ARC_IN[Math.abs(px - ax) * 3 + Math.abs(py - ay)]);
      }
    } else if (t >= FIL) {
      const dx = t & 1 ? 1 : -1, dy = t - FIL >= 2 ? 1 : -1, ax = dx < 0 ? 2 : 0, ay = dy > 0 ? 0 : 2;   // the far corner from the fillet's
      for (let py = 0; py < 3; py++) for (let px = 0; px < 3; px++) carve(ox + px, oy + py, ARC_OUT[Math.abs(px - ax) * 3 + Math.abs(py - ay)]);
    }
  }
  // relief: rock with open air beside it or under it, but never the top of a floor
  const open = (i, j) => C(i, j) === 0 && !T(i, j);
  for (let j = 0; j < H1; j++) for (let i = 0; i < LW; i++) {
    if (!C(i, j) || T(i, j) || open(i, j - 1)) continue;
    let depth;
    if (open(i - 1, j) || open(i + 1, j) || open(i, j + 1)) depth = 0;
    else if ((open(i - 2, j) && C(i - 1, j)) || (open(i + 2, j) && C(i + 1, j)) || (open(i, j + 2) && C(i, j + 1))) depth = 1;
    else continue;
    const e = reliefAt(2 * k * N + i, j, strip.seed + 7177);
    if (e) carve(i, j, 255 * depth - e);
  }
  const base = new Uint8Array(LW * H1);
  for (let j = 0; j < H1; j++) for (let i = 0; i < LW; i++) {
    const v = s[j * LW + i];
    base[j * LW + i] = pinned(i, j) ? ISO : v > 0 ? Math.min(255, ISO + v) : Math.max(0, ISO - 1 + v);
  }
  const fixed = new Uint8Array(N * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < N; x++) fixed[y * N + x] = isFixed(MARGIN + x, y) ? 1 : 0;
  return { g, base, fixed, ct };
}

// The base shape the field starts from, for tests: is the point (x, y) (half cells from the grid's origin) inside
// the old shaper's rock, ramps and fillets?
export function baseShapeAt(g, ct, x, y) {
  const cx = Math.floor(x / 2), cy = Math.floor(y / 2);
  if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h) return false;
  const t = ct[cy * g.w + cx];
  if (!t) return false;
  const pts = SHAPES[t], px = x - 2 * cx, py = y - 2 * cy;
  let pos = 0, neg = 0;
  for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], c = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]); if (c > 1e-9) pos++; else if (c < -1e-9) neg++; }
  return !(pos && neg);
}
