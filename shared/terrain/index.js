// The Drift's rock: a density field over the strip, meshed by marching squares, that can be dug. Both the server and
// every browser build it from integers only, so a dig sent as four whole numbers gives the same ground everywhere.
//
// The contract other parts of the game rely on (the renderer, the netcode, the bots, the weapons):
//
// Field     A lattice of 8-bit densities at half a cell's pitch (LAT, 0.75 m), on every cell's corners, edge midpoints
//           and centre. Rock where density >= ISO (128). density = base - dug, held at 0. base is a pure function of
//           the strip (field.js squareBase), the same for a lattice column whichever square asks; dug is what digs
//           have taken, a saturating sum, so digs in any order give the same field.
// Shape     Where the grid has a level floor the surface lies exactly on the cell line. No rock where the grid has
//           air beyond what the old shaper put there (the foot of a one-cell step, an inside-corner fillet); a
//           one-cell step is a ramp of one in two at most; rock lies flush against built cells and never in one.
//           Corners come out rounded, walls and ceilings get a little relief.
// Mesh      Each square is meshed in chunks of CHUNK cells a side; no polygon crosses a chunk or a square. A solid is
//           { t: 'poly', pts (m, convex, wound as rects are, at most MAX_VERTS), finish, sq, rock: true, ch }. Within a
//           square every seam between two pieces is an edge with the very same two ends in both; only edges on the
//           surface are unshared. Every coordinate is a whole multiple of UNIT (3/64 m), so shared points are equal.
// Identity  A chunk whose lattice points did not change keeps its solid objects; in a chunk that did, a polygon that
//           comes out with the same points is the same object.
// Digs      quantDig(x, y, r, s) gives [X, Y, R, S] (1/8 m, S 1..255), what goes on the wire. A dig takes density
//           from a disc with an edge that fades over a lattice step. Only rock changes: built cells, decks and
//           everything not rock are untouched. Digs outside the live window do nothing; what was dug in a square is
//           forgotten when the square is. All that was dug in the window goes to a late joiner as
//           { v: 1, sq: [[k, ...tokens]] }, each square's removal run-length coded (pack below), so it is as big as
//           what was dug and not as long as the list of digs.
//
// This file keeps the field and mesh of each square a map is built with (terrain(strip)); shared/driftmap.js puts
// them on the map (map.drift.dig, digState, setDigState, solidAt, dirty, rev).
import { N } from '../biomes/cells.js';
import { CELL } from '../cavern.js';
import { LAT, Q, UNIT, ISO, CHUNK, CL, LW, DIG, SOFT, squareBase, digAt } from './field.js';
import { meshChunk } from './mesh.js';

export { quantDig, LAT, UNIT, ISO, CHUNK, DIG, MARGIN, BUILT_SOLID, squareBase, baseShapeAt, squareGrid } from './field.js';
export { meshChunk } from './mesh.js';

const STEP = LAT * DIG, DW = 2 * N;   // dig units in a lattice step; lattice columns a square keeps digs for (its left border, not its right)
const PA = CL + 3, MA = CL + 2;   // a chunk's points and cells a side, with their apron

// Run-length form of a square's digs for the wire, row by row as stored: -n is n zeros, v (1..255) one value, and
// 256n + v a run of n of value v (the middle of a hole is a long run of the same value); trailing zeros left off.
function pack(a) {
  const out = [];
  for (let i = 0; i < a.length;) {
    let j = i + 1;
    while (j < a.length && a[j] === a[i]) j++;
    if (!a[i]) { if (j < a.length) out.push(i - j); } else out.push(j - i > 1 ? 256 * (j - i) + a[i] : a[i]);
    i = j;
  }
  return out;
}
function unpack(tokens, n) {
  const a = new Uint8Array(n);
  let i = 0;
  for (const t of tokens) {
    if (!Number.isInteger(t)) continue;
    if (t < 0) { i -= t; continue; }
    const v = t & 255, run = t > 255 ? t >> 8 : 1;
    for (let r = 0; r < run && i < n; r++) a[i++] = v;
  }
  return a;
}

export function terrain(strip) {
  const H = strip.H, H1 = 2 * H + 1, NCY = H / CHUNK, NCH = 2 * NCY;
  const sqs = new Map();   // square -> { k, g, base, fixed, finish, dug (Uint8Array DW by H1, or null), chunks: [{ polys, solids, keys }] }
  let dirty = [];

  // A chunk's densities, with a point of apron all round (what lies past the square's own edges is left 0: the mesher
  // only reads the apron across a border to another chunk of the square): base less what was dug, the right border
  // column's digs being the next square's.
  const densities = (s, cx, cy) => {
    const d = new Uint8Array(PA * PA), right = sqs.get(s.k + 1)?.dug || null;
    for (let jj = -1; jj <= CL + 1; jj++) for (let ii = -1; ii <= CL + 1; ii++) {
      const i = cx * CL + ii, j = cy * CL + jj;
      if (i < 0 || i >= LW || j < 0 || j >= H1) continue;
      const b = s.base[j * LW + i], u = i < DW ? (s.dug ? s.dug[j * DW + i] : 0) : right ? right[j * DW] : 0;
      d[(jj + 1) * PA + ii + 1] = b > u ? b - u : 0;
    }
    return d;
  };
  // Which of its cells (and a cell of apron) a chunk keeps clear of rock: those in built cells, and those past the square.
  const maskOf = (s, cx, cy) => {
    const m = new Uint8Array(MA * MA).fill(1);
    for (let r = -1; r <= CL; r++) for (let c = -1; c <= CL; c++) {
      const mc = cx * CL + c, mr = cy * CL + r;
      if (mc >= 0 && mc < DW && mr >= 0 && mr < 2 * H) m[(r + 1) * MA + c + 1] = s.fixed[(mr >> 1) * N + (mc >> 1)];
    }
    return m;
  };
  // (Re)meshes one chunk; true if its polygons changed. Polygons that come out the same keep their objects.
  const meshOf = (s, ch) => {
    const cx = ch % 2, cy = (ch - cx) / 2, inner = (cx > 0 ? 1 : 0) | (cx < 1 ? 2 : 0) | (cy > 0 ? 4 : 0) | (cy < NCY - 1 ? 8 : 0);
    const polys = meshChunk(densities(s, cx, cy), maskOf(s, cx, cy), inner);
    const ox = (s.k * DW + cx * CL) * Q, oy = cy * CL * Q, old = s.chunks[ch], keys = new Map(), solids = [];
    let changed = !old || old.solids.length !== polys.length;
    for (const p of polys) {
      const key = p.join(';');
      let solid = old?.keys.get(key);
      if (!solid) { solid = { t: 'poly', pts: p.map(([x, y]) => [(ox + x) * UNIT, (oy + y) * UNIT]), finish: s.finish, sq: s.k, rock: true, ch }; changed = true; }
      keys.set(key, solid); solids.push(solid);
    }
    s.chunks[ch] = { solids, keys };
    return changed;
  };
  const rockOf = (s) => { if (!s.rock) s.rock = s.chunks.flatMap((c) => c.solids); return s.rock; };

  const T = {
    // Square k's field, grid and mesh, built when first asked for. `finish` is what its rock is drawn with.
    square(k, finish) {
      let s = sqs.get(k);
      if (s) return s;
      const { g, base, fixed } = squareBase(strip, k);
      sqs.set(k, s = { k, g, base, fixed, finish, dug: null, chunks: new Array(NCH), rock: null });
      for (let ch = 0; ch < NCH; ch++) meshOf(s, ch);
      return s;
    },
    grid: (k, finish) => T.square(k, finish).g,
    rock: (k, finish) => rockOf(T.square(k, finish)),
    // Forgets every square `drop(k)` says to, digs and all.
    forget(drop) { for (const k of [...sqs.keys()]) if (drop(k)) sqs.delete(k); },
    // Takes a dig ([X, Y, R, S], quantDig) out of the squares [k0, k1). Returns the squares whose rock changed.
    dig(X, Y, R, S, k0, k1) {
      const out = new Set(), touched = new Map();   // square -> Set of chunks to remesh
      const mark = (k, ch) => { if (k < k0 || k >= k1) return; let t = touched.get(k); if (!t) touched.set(k, t = new Set()); t.add(ch); };
      const reach = R + SOFT;
      const i0 = Math.max(k0 * DW, Math.ceil((X - reach) / STEP)), i1 = Math.min(k1 * DW - 1, Math.floor((X + reach) / STEP));
      const j0 = Math.max(0, Math.ceil((Y - reach) / STEP)), j1 = Math.min(H1 - 1, Math.floor((Y + reach) / STEP));
      for (let i = i0; i <= i1; i++) {
        const k = Math.floor(i / DW), s = sqs.get(k), li = i - k * DW;
        if (!s) continue;
        for (let j = j0; j <= j1; j++) {
          const amt = digAt(X, Y, R, S, i * STEP, j * STEP);
          if (!amt) continue;
          const dug = s.dug ||= new Uint8Array(DW * H1), was = dug[j * DW + li], now = Math.min(255, was + amt);
          if (now === was) continue;
          dug[j * DW + li] = now;
          if (s.base[j * LW + li] <= was) continue;   // (already air: nothing to mesh again)
          // every chunk whose points, or apron, hold this one; and the last square's, whose right border is its left
          const cys = [];
          for (let c = Math.max(0, Math.ceil((j - CL - 1) / CL)); c <= Math.min(NCY - 1, Math.floor((j + 1) / CL)); c++) cys.push(c);
          for (let cx = Math.max(0, Math.ceil((li - CL - 1) / CL)); cx <= Math.min(1, Math.floor((li + 1) / CL)); cx++) for (const c of cys) mark(k, c * 2 + cx);
          if (li === 0) for (const c of cys) mark(k - 1, c * 2 + 1);
        }
      }
      for (const [k, chs] of touched) {
        const s = sqs.get(k);
        if (!s) continue;
        for (const ch of [...chs].sort((a, b) => a - b)) if (meshOf(s, ch)) { out.add(k); dirty.push([k, ch]); s.rock = null; }
      }
      return out;
    },
    // Is the point (x, y) (m) in rock now? Only squares that are built know.
    solidAt(x, y) {
      const k = Math.floor(x / (N * CELL)), s = sqs.get(k);
      if (!s || !(y >= 0 && y <= H * CELL)) return false;
      const cx = Math.floor(x / CELL) - k * N, cy = Math.floor(y / CELL);
      if (cy >= H || s.fixed[cy * N + cx]) return false;
      const li = x / LAT - k * DW, lj = y / LAT, ccx = Math.min(1, Math.floor(li / CL)), ccy = Math.min(NCY - 1, Math.floor(lj / CL));
      for (const sol of s.chunks[ccy * 2 + ccx].solids) {
        const p = sol.pts;
        let ok = true;
        for (let i = 0; i < p.length && ok; i++) { const a = p[i], b = p[(i + 1) % p.length]; if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-9) ok = false; }
        if (ok) return true;
      }
      return false;
    },
    // All that was dug in the squares [k0, k1), for a browser that joins late.
    state(k0, k1) {
      const sq = [];
      for (let k = k0; k < k1; k++) { const s = sqs.get(k); if (s?.dug && s.dug.some((v) => v)) sq.push([k, ...pack(s.dug)]); }
      return { v: 1, sq };
    },
    // Loads state() into the squares [k0, k1) (what is not in it is undug). Returns the squares whose rock changed.
    load(state, k0, k1) {
      const want = new Map((state?.sq || []).map(([k, ...t]) => [k, t])), out = new Set(), redo = new Set();
      for (let k = k0; k < k1; k++) {
        const s = sqs.get(k);
        if (!s) continue;
        const next = want.has(k) ? unpack(want.get(k), DW * H1) : null, was = s.dug;
        if (!next && !was) continue;
        if (next && was && next.every((v, i) => v === was[i])) continue;
        s.dug = next;
        redo.add(k);
        if (k - 1 >= k0) redo.add(k - 1);   // (its right border is this square's left one)
      }
      for (const k of [...redo].sort((a, b) => a - b)) {
        const s = sqs.get(k);
        for (let ch = 0; ch < NCH; ch++) if (meshOf(s, ch)) { out.add(k); dirty.push([k, ch]); s.rock = null; }
      }
      return out;
    },
    // [square, chunk] of every chunk meshed again since this was last asked.
    takeDirty() { const d = dirty; dirty = []; return d; },
  };
  return T;
}
