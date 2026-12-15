// Draws the cavern maps (shared/caverns.data.js) from their seeds. Run: node scripts/gen-caverns.js
//
// 1. Herringbone Wang tiles. The map is cut into squares of N cells and paved with 2x1 and 1x2 tiles in a
//    herringbone. Every side of a square that two tiles share gets a random "colour": shut, or open over a span of
//    it. A tile is drawn for the colours round its edge (a meandering tunnel from each opening to a hub, sometimes a
//    chamber), and kept: the next tile with the same edges reuses it, as a Wang tile set would. Openings on the
//    shared sides match, so tunnels run on from tile to tile.
// 2. Caverns of differing sizes are blown through the tiling (each a cluster of overlapping discs), bays and spurs
//    are bitten out of and grown on the walls, the rock is smoothed like a cave (cellular automaton), and every gap
//    narrower than 4 cells (6 m) is filled back in, so there is always room to turn and dodge. Pockets of air that
//    leaves cut off are joined back on by tunnels; crumbs of rock floating in the air are removed.
// 3. Getting about. Every place a 2x2-cell body can stand is a node; walking, stepping up a cell, falling, and jumps
//    of up to 3 cells (4.5 m) up and 3 across, after a drift of up to 2 out from under a ledge (the Foundry's rules
//    of thumb), are its edges. Decks are hung up every tall space first, staggered, from the bottom up; then,
//    wherever some floor is still outside the one big strongly connected part, more decks or steps of rock go in
//    until it is joined. A layout that still leaves anywhere you could fall into and not climb out of (or more than
//    a few ledges nobody can reach) is drawn again from the next seed.
// 4. Spawns, lamps, crate drops and furniture are placed on floors in that big part.
//
// DUMP=wang|rooms|open node scripts/gen-caverns.js <id> prints the grid at that stage instead.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGrid, shapeCells, AIR, ROCK, DECK, CELL } from '../shared/cavern.js';

const N = 14;   // cells to a square side; a tile is 2N x N or N x 2N

export const SPECS = [
  { id: 'burrow', name: 'The Burrow', seed: 7031, sw: 4, sh: 3, rooms: [6, 4], spawns: 10, look: 'moss' },
  { id: 'warrens', name: 'The Warrens', seed: 4127, sw: 6, sh: 3, rooms: [8, 5, 4], spawns: 12, look: 'iron' },
  { id: 'rootworks', name: 'Rootworks', seed: 9203, sw: 8, sh: 4, rooms: [10, 7, 5, 4], spawns: 16, look: 'clay' },
  { id: 'hollows', name: 'The Hollows', seed: 2718, sw: 11, sh: 5, rooms: [13, 9, 7, 5, 4], spawns: 22, look: 'moss' },
];

function rng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.int = (a, b) => a + Math.floor(next() * (b - a + 1));
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  return next;
}

class Grid {
  constructor(w, h, fill = ROCK) { this.w = w; this.h = h; this.a = new Uint8Array(w * h).fill(fill); }
  in(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  at(x, y) { return this.in(x, y) ? this.a[y * this.w + x] : ROCK; }
  set(x, y, v) { if (this.in(x, y)) this.a[y * this.w + x] = v; }
  disc(cx, cy, r2, v, keep = () => true) {
    const r = Math.ceil(Math.sqrt(r2));
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r2 && keep(x, y)) this.set(x, y, v);
    }
  }
  rows() { const ch = ['.', '#', '=']; const out = []; for (let y = 0; y < this.h; y++) { let s = ''; for (let x = 0; x < this.w; x++) s += ch[this.at(x, y)]; out.push(s); } return out; }
}

// ---- 1. herringbone Wang tiles ------------------------------------------------------------------------------
// Pieces of the herringbone, in squares: the lattice (1,1), (2,-2) carries one horizontal and one vertical domino.
function herringbone(sw, sh) {
  const tiles = [], seen = new Map();
  for (let p = -sw - sh - 4; p <= sw + sh + 4; p++) for (let q = -sw - sh; q <= sw + sh; q++) {
    const a = p + 2 * q, b = p - 2 * q;
    for (const t of [{ o: 'h', a, b }, { o: 'v', a, b: b + 1 }]) {
      const sq = t.o === 'h' ? [[t.a, t.b], [t.a + 1, t.b]] : [[t.a, t.b], [t.a, t.b + 1]];
      if (!sq.some(([x, y]) => x >= 0 && y >= 0 && x < sw && y < sh)) continue;
      for (const [x, y] of sq) { const k = x + ',' + y; if (seen.has(k)) throw new Error('herringbone overlap at ' + k); seen.set(k, t); }
      tiles.push(t);
    }
  }
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (!seen.has(x + ',' + y)) throw new Error('herringbone hole at ' + x + ',' + y);
  return tiles;
}

// Where an edge of colour c is open, in cells along it.
const SPANS = [null, [5, 10], [3, 11], [8, 13], [2, 7]];
// Side edges (between tiles side by side) open more often than floors and ceilings do.
const SIDE_ODDS = [0.34, 0.28, 0.14, 0.12, 0.12];
const FLOOR_ODDS = [0.56, 0.18, 0.08, 0.09, 0.09];
const pickColour = (r, odds) => { let u = r(), i = 0; while (i < odds.length - 1 && u >= odds[i]) u -= odds[i++]; return i; };

// The edges round a tile, each { key, side, len, colour }: side t/b/l/r, `off` the cell offset of that unit edge
// along the tile's side.
function tileEdges(t) {
  const out = [];
  if (t.o === 'h') {
    for (const i of [0, 1]) {
      out.push({ key: `h:${t.a + i}:${t.b}`, side: 't', off: i * N });
      out.push({ key: `h:${t.a + i}:${t.b + 1}`, side: 'b', off: i * N });
    }
    out.push({ key: `v:${t.a}:${t.b}`, side: 'l', off: 0 }, { key: `v:${t.a + 2}:${t.b}`, side: 'r', off: 0 });
  } else {
    for (const i of [0, 1]) {
      out.push({ key: `v:${t.a}:${t.b + i}`, side: 'l', off: i * N });
      out.push({ key: `v:${t.a + 1}:${t.b + i}`, side: 'r', off: i * N });
    }
    out.push({ key: `h:${t.a}:${t.b}`, side: 't', off: 0 }, { key: `h:${t.a}:${t.b + 2}`, side: 'b', off: 0 });
  }
  return out;
}

// One tile for its edge colours: rock with a tunnel from every opening to a hub, and maybe a chamber at the hub.
function drawTile(o, edges, r) {
  const w = o === 'h' ? 2 * N : N, h = o === 'h' ? N : 2 * N, g = new Grid(w, h);
  const inside = (x, y) => x >= 1 && y >= 1 && x < w - 1 && y < h - 1;
  const doors = [];
  for (const e of edges) {
    if (!e.colour) continue;
    const [s0, s1] = SPANS[e.colour];
    for (let i = s0; i < s1; i++) {
      const u = e.off + i;
      for (let d = 0; d < 2; d++) {
        if (e.side === 't') g.set(u, d, AIR); else if (e.side === 'b') g.set(u, h - 1 - d, AIR);
        else if (e.side === 'l') g.set(d, u, AIR); else g.set(w - 1 - d, u, AIR);
      }
    }
    const u = e.off + ((s0 + s1) >> 1);
    doors.push(e.side === 't' ? [u, 2] : e.side === 'b' ? [u, h - 3] : e.side === 'l' ? [2, u] : [w - 3, u]);
  }
  if (!doors.length) return g;
  const hubs = o === 'h' ? [[r.int(4, N - 2), r.int(3, h - 4)], [r.int(N + 1, w - 5), r.int(3, h - 4)]] : [[r.int(3, w - 4), r.int(4, N - 2)], [r.int(3, w - 4), r.int(N + 1, h - 5)]];
  const worm = (x, y, tx, ty) => {
    const r2 = r() < 0.75 ? 5 : 8;
    for (let step = 0; step < 200; step++) {
      g.disc(x, y, r2, AIR, inside);
      if (x === tx && y === ty) break;
      const dx = Math.sign(tx - x), dy = Math.sign(ty - y), u = r();
      const major = Math.abs(tx - x) >= Math.abs(ty - y);
      if (u < 0.55) { if (major) x += dx; else y += dy; }
      else if (u < 0.85) { if (major && dy) y += dy; else if (!major && dx) x += dx; else if (major) x += dx; else y += dy; }
      else { const d = r.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]); x = Math.max(1, Math.min(w - 2, x + d[0])); y = Math.max(1, Math.min(h - 2, y + d[1])); }
    }
  };
  doors.forEach(([x, y], i) => worm(x, y, ...hubs[doors.length > 1 ? i % 2 : 0]));
  if (doors.length > 1) worm(...hubs[0], ...hubs[1]);
  if (r() < 0.35) {
    const [hx, hy] = r.pick(hubs);
    for (let k = r.int(2, 3); k > 0; k--) g.disc(hx + r.int(-2, 2), hy + r.int(-1, 1), r.int(5, 10), AIR, inside);
  }
  return g;
}

function wangLayout(spec, r) {
  const W = spec.sw * N, H = spec.sh * N, g = new Grid(W, H);
  const colours = new Map(), cache = new Map();
  const colourOf = (key) => {
    if (!colours.has(key)) colours.set(key, pickColour(r, key[0] === 'v' ? SIDE_ODDS : FLOOR_ODDS));
    return colours.get(key);
  };
  for (const t of herringbone(spec.sw, spec.sh)) {
    const edges = tileEdges(t).map((e) => ({ ...e, colour: colourOf(e.key) }));
    const variant = r.int(0, 1);
    const key = t.o + edges.map((e) => e.side + e.off + ':' + e.colour).join('|') + '#' + variant;
    if (!cache.has(key)) cache.set(key, drawTile(t.o, edges, r));
    const tile = cache.get(key);
    for (let y = 0; y < tile.h; y++) for (let x = 0; x < tile.w; x++) g.set(t.a * N + x, t.b * N + y, tile.at(x, y));
  }
  return { g, tiles: cache.size };
}

// ---- 2. caverns, smoothing, room to move ---------------------------------------------------------------------
function carveRooms(g, spec, r) {
  const rooms = [];
  for (const size of spec.rooms) {
    let best = null;
    for (let tries = 0; tries < 30; tries++) {   // keep caverns apart from one another
      const cx = r.int(size + 3, g.w - size - 4), cy = r.int(Math.min(size + 3, g.h >> 1), Math.max(g.h - size - 4, g.h >> 1));
      const gap = Math.min(...rooms.map((o) => Math.hypot(o.x - cx, o.y - cy) - o.size - size), 99);
      if (!best || gap > best.gap) best = { x: cx, y: cy, gap };
    }
    const { x, y } = best;
    rooms.push({ x, y, size });
    // a cluster of overlapping discs, wider than tall (room to run), never a perfect circle
    const blobs = 4 + Math.round(size / 3);
    for (let k = 0; k < blobs; k++) {
      const rr = Math.round(size * (0.45 + r() * 0.35));
      const bx = x + Math.round((r() * 2 - 1) * size * 0.75), by = y + Math.round((r() * 2 - 1) * size * 0.35);
      g.disc(bx, by, rr * rr, AIR);
    }
  }
  return rooms;
}

const neighbours = (g, x, y) => { let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && g.at(x + dx, y + dy) !== AIR) n++; return n; };

// Walls get bays and spurs before they are smoothed: discs of air bitten out of the rock and discs of rock grown out
// of it, at random points along the edges between them, big enough to outlast the 6 m clearance rule.
function roughen(g, r, count) {
  const edge = [];
  for (let y = 4; y < g.h - 4; y++) for (let x = 4; x < g.w - 4; x++) {
    const v = g.at(x, y);
    if ([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => g.at(x + dx, y + dy) !== v)) edge.push([x, y, v]);
  }
  for (let k = 0; k < count && edge.length; k++) {
    const [x, y, v] = edge[Math.floor(r() * edge.length)];
    const rr = r.int(2, 4);
    g.disc(x, y, rr * rr + r.int(0, rr), v === ROCK ? AIR : ROCK);
  }
}

function smooth(g, passes) {
  for (let p = 0; p < passes; p++) {
    const next = g.a.slice();
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      const n = neighbours(g, x, y);
      if (n >= 5) next[y * g.w + x] = ROCK; else if (n <= 2) next[y * g.w + x] = AIR;
    }
    g.a = next;
  }
}

function border(g, t) {
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (x < t || y < t || x >= g.w - t || y >= g.h - t) g.set(x, y, ROCK);
}

// Air that is not inside some 4x4 square of air is filled: nowhere is narrower than 6 m.
const OPEN = 4;
function openUp(g) {
  const keep = new Uint8Array(g.w * g.h);
  for (let y = 0; y + OPEN <= g.h; y++) for (let x = 0; x + OPEN <= g.w; x++) {
    let ok = true;
    for (let j = 0; j < OPEN && ok; j++) for (let i = 0; i < OPEN; i++) if (g.at(x + i, y + j) !== AIR) { ok = false; break; }
    if (ok) for (let j = 0; j < OPEN; j++) for (let i = 0; i < OPEN; i++) keep[(y + j) * g.w + x + i] = 1;
  }
  for (let k = 0; k < g.a.length; k++) if (g.a[k] === AIR && !keep[k]) g.a[k] = ROCK;
}

function components(g, match) {
  const id = new Int32Array(g.w * g.h).fill(-1), sizes = [];
  for (let k = 0; k < g.a.length; k++) {
    if (id[k] >= 0 || !match(g.a[k])) continue;
    const c = sizes.length, stack = [k]; id[k] = c; let n = 0;
    while (stack.length) {
      const m = stack.pop(); n++;
      const x = m % g.w, y = (m / g.w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (!g.in(nx, ny)) continue;
        const nk = ny * g.w + nx;
        if (id[nk] < 0 && match(g.a[nk])) { id[nk] = c; stack.push(nk); }
      }
    }
    sizes.push(n);
  }
  return { id, sizes };
}

// One body of air: every pocket of any size is joined to the biggest by a tunnel bored through the rock along the
// shortest way (a brush OPEN cells wide, wandering a little); crumbs too small to matter are filled.
function tidy(g, r) {
  for (let round = 0; round < 40; round++) {
    const air = components(g, (v) => v !== ROCK);
    const main = air.sizes.indexOf(Math.max(...air.sizes));
    let joined = false;
    for (let c = 0; c < air.sizes.length && !joined; c++) {
      if (c === main) continue;
      if (air.sizes[c] < 30) { for (let k = 0; k < g.a.length; k++) if (air.id[k] === c) g.a[k] = ROCK; continue; }
      // breadth-first from the pocket through anything to the nearest cell of the main body
      const prev = new Int32Array(g.w * g.h).fill(-2), q = [];
      for (let k = 0; k < g.a.length; k++) if (air.id[k] === c) { prev[k] = -1; q.push(k); }
      let hit = -1;
      for (let h = 0; h < q.length && hit < 0; h++) {
        const k = q[h], x = k % g.w, y = (k / g.w) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]].sort(() => r() - 0.5)) {
          const nx = x + dx, ny = y + dy;
          if (nx < 3 || ny < 3 || nx >= g.w - 3 || ny >= g.h - 3) continue;
          const nk = ny * g.w + nx;
          if (prev[nk] !== -2) continue;
          prev[nk] = k;
          if (air.id[nk] === main) { hit = nk; break; }
          q.push(nk);
        }
      }
      if (hit < 0) continue;
      for (let k = hit; k >= 0; k = prev[k]) {
        const x = k % g.w, y = (k / g.w) | 0;
        for (let j = 0; j < OPEN; j++) for (let i = 0; i < OPEN; i++) {
          const cx = x + i - (OPEN >> 1), cy = y + j - (OPEN >> 1);
          if (cx >= 3 && cy >= 3 && cx < g.w - 3 && cy < g.h - 3 && g.at(cx, cy) === ROCK) g.set(cx, cy, AIR);
        }
      }
      joined = true;
    }
    if (!joined) break;
  }
  // no crumbs of rock in mid-air (anything small not joined to the walls)
  const rock = components(g, (v) => v === ROCK), wall = rock.id[0];
  for (let k = 0; k < g.a.length; k++) if (g.a[k] === ROCK && rock.id[k] !== wall && rock.sizes[rock.id[k]] < 10) g.a[k] = AIR;
}

// ---- 3. getting about ------------------------------------------------------------------------------------------
const MAX_UP = 3, MAX_ACROSS_UP = 3, MAX_ACROSS = 4;
const free = (g, x, y) => g.at(x, y) === AIR && g.at(x + 1, y) === AIR && g.at(x, y - 1) === AIR && g.at(x + 1, y - 1) === AIR;
const floored = (g, x, y) => g.at(x, y + 1) !== AIR || g.at(x + 1, y + 1) !== AIR;
const stands = (g, x, y) => free(g, x, y) && floored(g, x, y);

// Can a body standing at (x, y) get to (tx, ty) in one move? Drift up to 2 cells aside at the start (out from under
// a ledge), rise to the higher of the two rows, cross at that height, drop onto the target.
function canJump(g, x, y, tx, ty) {
  const top = Math.min(y, ty);
  if (y - ty > MAX_UP) return false;
  for (let xm = x - 2; xm <= x + 2; xm++) {
    if (Math.abs(tx - xm) > (ty < y ? MAX_ACROSS_UP : MAX_ACROSS)) continue;
    let ok = true;
    for (let c = x; c !== xm && ok; c += Math.sign(xm - x)) if (!free(g, c + Math.sign(xm - x), y)) ok = false;
    for (let r = y; r >= top && ok; r--) if (!free(g, xm, r)) ok = false;
    for (let c = xm; c !== tx && ok; c += Math.sign(tx - xm)) if (!free(g, c + Math.sign(tx - xm), top)) ok = false;
    for (let r = top; r <= ty && ok; r++) if (!free(g, tx, r)) ok = false;
    if (ok) return true;
  }
  return false;
}

// Where a body standing at (x, y) can get to in one move: [[tx, ty]], every one a place to stand.
function movesFrom(g, x, y) {
  const out = [];
  for (const d of [-1, 1]) {
    // walk on or off an edge (and fall)
    if (free(g, x + d, y)) {
      let yy = y; while (yy < g.h && !floored(g, x + d, yy) && free(g, x + d, yy + 1)) yy++;
      if (stands(g, x + d, yy)) out.push([x + d, yy]);
    }
    // a ramp or a one-cell step
    if (free(g, x, y - 1) && free(g, x + d, y - 1) && stands(g, x + d, y - 1)) out.push([x + d, y - 1]);
  }
  for (let ty = y - MAX_UP; ty <= y + 6; ty++) for (let tx = x - MAX_ACROSS - 2; tx <= x + MAX_ACROSS + 2; tx++) {
    if ((tx !== x || ty !== y) && stands(g, tx, ty) && canJump(g, x, y, tx, ty)) out.push([tx, ty]);
  }
  return out;
}

export function standGraph(g) {
  const ids = new Int32Array(g.w * g.h).fill(-1), nodes = [];
  for (let y = 1; y < g.h - 1; y++) for (let x = 1; x < g.w - 2; x++) if (stands(g, x, y)) { ids[y * g.w + x] = nodes.length; nodes.push([x, y]); }
  const out = nodes.map(([x, y], i) => movesFrom(g, x, y).map(([tx, ty]) => ids[ty * g.w + tx]).filter((j) => j >= 0 && j !== i));
  return { nodes, out, ids };
}

// Strongly connected parts (Kosaraju, iterative). Returns comp[] and the id of the biggest.
export function sccs({ nodes, out }) {
  const n = nodes.length, seen = new Uint8Array(n), order = [];
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    const stack = [[s, 0]]; seen[s] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1], [v] = top;
      if (top[1] < out[v].length) { const u = out[v][top[1]++]; if (!seen[u]) { seen[u] = 1; stack.push([u, 0]); } }
      else { order.push(v); stack.pop(); }
    }
  }
  const back = nodes.map(() => []);
  out.forEach((list, v) => { for (const u of list) back[u].push(v); });
  const comp = new Int32Array(n).fill(-1), sizes = [];
  for (let k = n - 1; k >= 0; k--) {
    const s = order[k];
    if (comp[s] >= 0) continue;
    const c = sizes.length, stack = [s]; comp[s] = c; let size = 0;
    while (stack.length) { const v = stack.pop(); size++; for (const u of back[v]) if (comp[u] < 0) { comp[u] = c; stack.push(u); } }
    sizes.push(size);
  }
  return { comp, sizes, main: sizes.indexOf(Math.max(...sizes)) };
}

// Which nodes `from` reaches (or, with `rev`, which reach it).
function reach(graph, from, rev = false) {
  const n = graph.nodes.length, adj = rev ? graph.nodes.map(() => []) : graph.out;
  if (rev) graph.out.forEach((list, v) => { for (const u of list) adj[u].push(v); });
  const seen = new Uint8Array(n), stack = [...from];
  for (const s of from) seen[s] = 1;
  while (stack.length) { const v = stack.pop(); for (const u of adj[v]) if (!seen[u]) { seen[u] = 1; stack.push(u); } }
  return seen;
}

// A deck of w cells with its top at row y fits if there is room to stand on it, room to pass under it, and a way
// up beside it. Two cells is enough for a ledge off a wall; a deck in mid-air is at least three.
function deckFits(g, x, y, w) {
  for (let i = 0; i < w; i++) for (let j = -3; j <= 2; j++) if (g.at(x + i, y + j) !== AIR) return false;
  // a way past it: two clear columns beside it, from under it to over a body standing on it (a deck never plugs a shaft)
  const side = (c) => { for (let j = -3; j <= 2; j++) if (g.at(c, y + j) !== AIR) return false; return true; };
  if (!(side(x - 1) && side(x - 2)) && !(side(x + w) && side(x + w + 1))) return false;
  if (w < 3 && g.at(x - 1, y) !== ROCK && g.at(x + w, y) !== ROCK) return false;
  return true;
}
// A step of rock w x h with its top at row y: resting on rock below or built out from a wall beside, with room to
// stand on it and a way past.
function stepFits(g, x, y, w, h) {
  for (let i = 0; i < w; i++) for (let j = -3; j < h; j++) if (g.at(x + i, y + j) !== AIR) return false;
  let below = true; for (let i = 0; i < w; i++) if (g.at(x + i, y + h) !== ROCK) below = false;
  let wall = true; for (let j = 0; j < h; j++) if (g.at(x - 1, y + j) !== ROCK && g.at(x + w, y + j) !== ROCK) wall = false;
  if (!below && !(wall && h <= 2)) return false;
  const side = (c) => { for (let j = -3; j < h; j++) if (g.at(c, y + j) !== AIR) return false; return true; };
  return (side(x - 1) && side(x - 2)) || (side(x + w) && side(x + w + 1));
}
const placeDeck = (g, x, y, w, v = DECK) => { for (let i = 0; i < w; i++) g.set(x + i, y, v); };

// Scaffolding, before the fixing: working up from the bottom, decks are hung wherever there is tall air, something
// to jump onto them from (at most 3 cells below and beside), and no other deck close by. Each deck is something to
// jump from for the next, so tall caverns get staggered decks all the way up.
function scaffold(g, r) {
  let n = 0;
  const airBelow = (x, y) => { let d = 0; while (g.at(x, y + 1 + d) === AIR) d++; return d; };
  const airAbove = (x, y) => { let d = 0; while (g.at(x, y - 1 - d) === AIR && d < 12) d++; return d; };
  for (let y = g.h - 6; y >= 4; y--) {
    const xs = []; for (let x = 2; x < g.w - 4; x++) xs.push(x);
    for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [xs[i], xs[j]] = [xs[j], xs[i]]; }
    for (const x of xs) {
      for (const w of [2, 3, 4, 5, 6].sort(() => r() - 0.5)) {
        if (!deckFits(g, x, y, w)) continue;
        // only where the air above runs on up: a deck under a low ceiling gets nowhere
        if (airAbove(x + (w >> 1), y) < 6) continue;
        let crowded = false;
        for (let j = y - 2; j <= y + 2 && !crowded; j++) for (let i = x - 7; i < x + w + 7; i++) if (g.at(i, j) === DECK) { crowded = true; break; }
        if (crowded) break;
        placeDeck(g, x, y, w);
        let from = false;
        for (let sy = y - 1; sy <= y + 3 && !from; sy++) for (let sx = x - 5; sx <= x + w + 3 && !from; sx++) {
          if (sy === y - 1 && sx >= x - 1 && sx < x + w) continue;   // (on the deck itself)
          if (!stands(g, sx, sy)) continue;
          for (let tx = x - 1; tx < x + w; tx++) if (stands(g, tx, y - 1) && canJump(g, sx, sy, tx, y - 1)) { from = true; break; }
        }
        if (from) { n++; break; }
        placeDeck(g, x, y, w, AIR);
      }
    }
  }
  return n;
}

// Hangs decks (or builds steps of rock) until every floor is in the big part, working on one cut-off cluster at a
// time: each one must join some of it, or be nearer to where it leads than anywhere that can get onto it, so that
// a run of them climbs a shaft. A small pit nothing helps has its floor raised. Never cuts off what was joined.
function makeReachable(g, r, log) {
  const failed = new Set();
  let decks = 0, steps = 0, raised = 0, stuck = 0;
  const cost = (a, b) => Math.abs(a[0] - b[0]) + 2 * Math.max(0, a[1] - b[1]) + 0.5 * Math.max(0, b[1] - a[1]);
  for (let iter = 0; iter < 600; iter++) {
    const graph = standGraph(g), { comp, main } = sccs(graph);
    const mainNodes = graph.nodes.filter((_, i) => comp[i] === main);
    const fromMain = reach(graph, graph.nodes.map((_, i) => i).filter((i) => comp[i] === main));
    // the nodes outside the big part, in clusters by the moves between them
    const cl = new Int32Array(graph.nodes.length).fill(-1), clusters = [];
    const undirected = graph.nodes.map(() => []);
    graph.out.forEach((l, v) => { for (const u of l) { undirected[v].push(u); undirected[u].push(v); } });
    graph.nodes.forEach((_, s) => {
      if (comp[s] === main || cl[s] >= 0) return;
      const c = clusters.length, list = [], stack = [s]; cl[s] = c;
      while (stack.length) { const v = stack.pop(); list.push(v); for (const u of undirected[v]) if (comp[u] !== main && cl[u] < 0) { cl[u] = c; stack.push(u); } }
      clusters.push(list);
    });
    const keyOf = (c) => c.map((i) => graph.nodes[i].join(',')).sort()[0];
    const todo = clusters.filter((c) => !failed.has(keyOf(c))).sort((a, b) => b.length - a.length);
    if (!todo.length) break;
    const C = todo[0], T = C.map((i) => graph.nodes[i]);
    const trap = C.some((i) => fromMain[i]);
    // Work goes the way the cluster is cut off: for a pit, from what can be reached out of it up to the big part;
    // for a ledge, from the big part across to it.
    const outOf = (gr, comps, mainId, starts) => { const seen = reach(gr, starts); return gr.nodes.filter((_, j) => seen[j] && comps[j] !== mainId); };
    const R0 = trap ? outOf(graph, comp, main, C) : null;
    // Every deck (and step of rock) that fits near the frontier, tried first with a cheap local test: can the side
    // the cluster is cut off from (or the cluster itself, for a pit) get onto it, and does it lead on?
    const src = trap ? R0 : mainNodes, tgt = trap ? mainNodes : T;
    const tgtKeys = new Set(tgt.map((n) => n.join(',')));
    const frontier = src.map((n) => [n, Math.min(...tgt.map((t) => cost(n, t)))])
      .sort((a, b) => a[1] - b[1]).slice(0, 30).map((e) => e[0]);
    const cands = [], seenC = new Set();
    for (const [fx, fy] of frontier) {
      for (let y = fy - 4; y <= fy + 3; y++) for (let x = fx - 7; x <= fx + 5; x++) for (let w = 2; w <= 6; w++) {
        for (const hgt of [0, 1, 2]) {   // 0: a deck; 1, 2: a step of rock that tall
          if (hgt && w > 4) continue;
          const key = x + ',' + y + ',' + w + ',' + hgt;
          if (seenC.has(key)) continue;
          seenC.add(key);
          if (hgt ? !stepFits(g, x, y, w, hgt) : !deckFits(g, x, y, w)) continue;
          cands.push({ x, y, w, hgt });
        }
      }
    }
    const put = (c, on) => { for (let j = 0; j < Math.max(1, c.hgt); j++) for (let i = 0; i < c.w; i++) g.set(c.x + i, c.y + j, on ? (c.hgt ? ROCK : DECK) : AIR); };
    const toTgtMemo = new Map();
    const toTgt = (n) => { const k = n.join(','); if (!toTgtMemo.has(k)) toTgtMemo.set(k, Math.min(...tgt.map((t) => cost(n, t)))); return toTgtMemo.get(k); };
    const local = [];
    for (const c of cands) {
      put(c, true);
      const tops = [];
      for (let sx = c.x - 1; sx < c.x + c.w; sx++) if (stands(g, sx, c.y - 1)) tops.push([sx, c.y - 1]);
      const topKeys = new Set(tops.map((n) => n.join(',')));
      // progress here is local: the deck must be nearer the target than the best place that can get onto it
      let from = Infinity;
      if (tops.length) for (const sn of src) {
        if (Math.abs(sn[0] - c.x) > 10 || sn[1] - c.y < -14 || sn[1] - c.y > 6) continue;
        if (toTgt(sn) < from && movesFrom(g, sn[0], sn[1]).some((m) => topKeys.has(m.join(',')))) from = toTgt(sn);
      }
      if (from < Infinity) {
        const leads = tops.some(([tx, ty]) => movesFrom(g, tx, ty).some((m) => tgtKeys.has(m.join(','))));
        const closer = from - Math.min(...tops.map(toTgt));
        if (leads || closer >= 1) local.push({ c, closer, score: (leads ? 1000 : closer) - c.w * 0.1 - c.hgt * 0.3 });
      }
      put(c, false);
    }
    local.sort((a, b) => b.score - a.score);
    let best = null;
    for (const { c, closer: near1 } of local.slice(0, 8)) {
      put(c, true);
      const after = standGraph(g), s2 = sccs(after);
      const inMain = (n) => { const j = after.ids[n[1] * g.w + n[0]]; return j >= 0 && s2.comp[j] === s2.main; };
      const lost = mainNodes.some((n) => !inMain(n));
      let score = -1;
      if (!lost) {
        const joined = T.filter(inMain).length;
        const otherJoined = graph.nodes.filter((n, i) => comp[i] !== main && cl[i] !== cl[C[0]] && inMain(n)).length;
        const closer = near1;
        score = joined * 10 + otherJoined * 4 + (joined ? 0 : closer) - c.w * 0.1 - c.hgt * 0.3;
        if (!joined && !otherJoined && closer < 1) score = -1;
      }
      put(c, false);
      if (score > 0 && (!best || score > best.score)) best = { score, apply: () => put(c, true), step: c.hgt > 0 };
      if (best && best.score >= 10) break;
    }
    if (best && stuck < 30) { best.apply(); if (best.step) steps++; else decks++; if (best.score < 10) stuck++; else stuck = 0; continue; }
    stuck = 0;
    if (trap && T.length <= 10 && raised < 40) {
      for (const [x, y] of T) { g.set(x, y, ROCK); g.set(x + 1, y, ROCK); }
      raised++;
      continue;
    }
    failed.add(keyOf(C));
  }
  const graph = standGraph(g), { comp, main } = sccs(graph);
  const lost = graph.nodes.filter((_, i) => comp[i] !== main).length;
  log(`  decks ${decks}, steps ${steps}, floors raised ${raised}, floor spots outside the big part ${lost} of ${graph.nodes.length}`);
  return { graph, comp, main };
}

// ---- 4. spawns, lamps, crates, furniture -------------------------------------------------------------------------
const toWorld = ([x, y]) => [+((x + 1) * CELL).toFixed(2), +((y + 1) * CELL).toFixed(2)];   // feet of a body standing at (x, y)

function spread(points, n, r, avoid = []) {
  const out = [];
  if (!points.length) return out;
  const pts = points.slice();
  out.push(pts.splice(Math.floor(r() * pts.length), 1)[0]);
  const near = (p) => Math.min(...out.concat(avoid).map((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2));
  while (out.length < n && pts.length) {
    let bi = 0, bd = -1;
    for (let i = 0; i < pts.length; i++) { const d = near(pts[i]); if (d > bd) { bd = d; bi = i; } }
    out.push(pts.splice(bi, 1)[0]);
  }
  return out;
}

function furnish(g, spec, r, nav, rooms) {
  const { graph, comp, main } = nav;
  const good = graph.nodes.filter((_, i) => comp[i] === main);
  const { full } = shapeCells(parseGrid(g.rows()));
  const flat = (x, y) => full[(y + 1) * g.w + x] && full[(y + 1) * g.w + x + 1];
  const headroom = (x, y) => { let n = 0; while (n < 8 && g.at(x, y - 2 - n) === AIR && g.at(x + 1, y - 2 - n) === AIR) n++; return n; };
  const spawnAt = spread(good.filter(([x, y]) => flat(x, y) && headroom(x, y) >= 1), spec.spawns, r);
  const spawns = spawnAt.map((p) => { const [x, y] = toWorld(p); return [x, +(y - 2).toFixed(2)]; });

  // Lamps: one in each cavern, the rest spread through the air.
  const airCells = [];
  for (let y = 3; y < g.h - 3; y += 2) for (let x = 3; x < g.w - 3; x += 2) if (g.at(x, y) === AIR && neighbours(g, x, y) === 0) airCells.push([x, y]);
  const lampCount = Math.round((g.w * g.h * CELL * CELL) / 700);
  const roomLamps = rooms.filter((o) => g.at(o.x, o.y) === AIR).map((o) => [o.x, o.y]);
  const lampAt = roomLamps.concat(spread(airCells, Math.max(0, lampCount - roomLamps.length), r, roomLamps));
  const COLOURS = [0xffc070, 0xffc070, 0xfff1d0, 0x6fd3ff, 0x7cffb0, 0xffa050];
  const lamps = lampAt.map(([x, y], i) => ({
    x: +((x + 0.5) * CELL).toFixed(2), y: +((y + 0.5) * CELL).toFixed(2), color: i < roomLamps.length ? 0xfff1d0 : r.pick(COLOURS),
    radius: i < roomLamps.length ? Math.round(10 + rooms[i].size * 1.2) : r.int(10, 15), intensity: i < roomLamps.length ? 0.95 : +(0.6 + r() * 0.25).toFixed(2),
  }));

  // Crates fall in where there is room over a floor.
  const dropAt = spread(good.filter(([x, y]) => headroom(x, y) >= 4), Math.round(spec.spawns * 0.8), r, spawnAt);
  const crateDrops = dropAt.map((p) => { const [x, y] = toWorld(p); return [x, +(y - 5).toFixed(2)]; });

  // Furniture on flat runs of floor away from the spawns: crate stacks, barrels, tyres, gas bottles.
  const props = [], taken = new Set();
  const nearSpawn = (x, y) => spawnAt.some(([sx, sy]) => Math.abs(sx - x) < 3 && Math.abs(sy - y) < 2);
  const runs = [];
  for (let y = 1; y < g.h - 1; y++) {
    let x0 = -1;
    for (let x = 1; x < g.w - 1; x++) {
      const ok = graph.ids[y * g.w + x] >= 0 && flat(x, y) && headroom(x, y) >= 1 && !nearSpawn(x, y);
      if (ok && x0 < 0) x0 = x;
      if ((!ok || x === g.w - 2) && x0 >= 0) { if (x - x0 >= 3) runs.push({ x0, x1: x - 1, y }); x0 = -1; }
    }
  }
  for (const run of spread(runs.map((u) => [u.x0, u.y, u]), Math.round(runs.length * 0.7), r).map((p) => p[2])) {
    if (taken.has(run.y + ':' + run.x0)) continue;
    taken.add(run.y + ':' + run.x0);
    // the run's floor is full rock from x0 to x1 + 2 (a body is two cells wide); its end cells may hold a fillet
    const floor = +((run.y + 1) * CELL).toFixed(2), x = +((run.x0 + 1.5 + r() * (run.x1 - run.x0 - 1)) * CELL).toFixed(2);
    let room = 9; for (let i = run.x0; i <= run.x1; i++) room = Math.min(room, headroom(i, run.y));
    const span = [(run.x0 + 1) * CELL + 0.2, (run.x1 + 1) * CELL - 0.2], cols = Math.min(r.int(2, 3), Math.floor((span[1] - span[0]) / 1.6));
    const u = r();
    if (u < 0.45 && cols >= 1) {
      const left = span[0] + 0.8 + r() * Math.max(0, span[1] - span[0] - cols * 1.6);
      props.push({ kind: r() < 0.3 ? 'crateSteel' : 'crate', x: +left.toFixed(2), y: floor, cols, rows: room >= 1 && cols >= 2 ? 2 : 1 });
    }
    else if (u < 0.7) props.push({ kind: 'barrel', x, y: floor });
    else if (u < 0.85) props.push({ kind: 'tire', x, y: floor });
    else props.push({ kind: 'gasCanister', x, y: floor });
  }

  // Wrecking balls in the bigger caverns: from rock overhead, with a clear swing and room under the ball.
  const balls = [];
  for (const o of rooms.filter((q) => q.size >= 8)) {
    for (let t = 0; t < 40; t++) {
      const x = o.x + r.int(-3, 3);
      let y = o.y; while (y > 0 && g.at(x, y) === AIR) y--;
      if (g.at(x, y) !== ROCK) continue;
      let floor = y + 1; while (floor < g.h && g.at(x, floor) !== ROCK) floor++;
      const span = (floor - y - 1) * CELL, links = Math.min(8, Math.floor((span - 9) / 0.76) - 2);
      if (links < 4) continue;
      const swing = Math.ceil((links * 0.76 + 2) / CELL);
      let clear = true;
      for (let j = y + 1; j <= y + swing && clear; j++) for (let i = x - swing + 1; i <= x + swing - 1; i++) if (g.at(i, j) === ROCK) { clear = false; break; }
      if (!clear) continue;
      balls.push({ x: +((x + 0.5) * CELL).toFixed(2), y: +((y + 1) * CELL).toFixed(2), links });
      break;
    }
  }
  const ambient = spread(good.filter(([x, y]) => flat(x, y)), Math.max(2, Math.round(spec.spawns / 4)), r, spawnAt)
    .map((p) => { const [x, y] = toWorld(p); return { kind: 'wisp', x0: x - 0.7, x1: x + 0.7, y: y - 0.2, rate: 2 }; });
  return { spawns, lamps, crateDrops, crateTarget: Math.round(spec.spawns * 1.5), props, balls, ambient };
}

// A layout that cannot be made fully reachable is drawn again from the next seed (the seed that worked is kept).
export function generate(spec, log = () => {}, dump = null) {
  let best = null;
  const bad = (o) => o.trapped * 20 + o.unreached;
  for (let k = 0; k < 40; k++) {
    const out = generateOnce({ ...spec, seed: spec.seed + k }, log, dump);
    if (!best || bad(out) < bad(best)) best = out;
    if (out.trapped === 0 && out.unreached <= out.spots * 0.02) break;
    log(`  ${out.trapped} floor spots you could not get out of, ${out.unreached} you could not get to: trying seed ${spec.seed + k + 1}`);
  }
  if (best.trapped) throw new Error(`${spec.id}: every seed leaves somewhere you could not climb out of`);
  const { trapped: _t, unreached: _u, spots: _s, ...map } = best;
  return map;
}

export function generateOnce(spec, log = () => {}, dump = null) {
  const show = (stage, g) => { if (dump === stage) { console.log(g.rows().join('\n')); process.exit(0); } };
  const r = rng(spec.seed);
  const { g, tiles } = wangLayout(spec, r);
  log(`${spec.id}: ${g.w}x${g.h} cells (${g.w * CELL}x${g.h * CELL} m), ${tiles} distinct tiles`);
  show('wang', g);
  const rooms = carveRooms(g, spec, r);
  show('rooms', g);
  roughen(g, r, Math.round(g.w * g.h / 90));
  smooth(g, 2);
  border(g, 3);
  openUp(g);
  tidy(g, r);
  show('open', g);
  log(`  scaffold decks ${scaffold(g, r)}`);
  const final = makeReachable(g, r, log);
  const furniture = furnish(g, spec, r, final, rooms);
  // what is left outside the big part: places you could fall into and not climb out of (never acceptable), and
  // ledges nobody can get onto (harmless in small numbers: nothing is put there)
  const all = final.graph.nodes.map((_, i) => i), inMain = all.filter((i) => final.comp[i] === final.main);
  const fromMain = reach(final.graph, inMain);
  const trapped = all.filter((i) => final.comp[i] !== final.main && fromMain[i]).length;
  const unreached = all.filter((i) => !fromMain[i]).length;
  return { id: spec.id, name: spec.name, seed: spec.seed, look: spec.look, rows: g.rows(), ...furniture, trapped, unreached, spots: all.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const only = process.argv[2];
  const out = {};
  const file = new URL('../shared/caverns.data.js', import.meta.url);
  let prev = {};
  try { prev = (await import(file.href)).CAVERNS || {}; } catch { /* none yet */ }
  for (const spec of SPECS) {
    if (only && spec.id !== only) { if (prev[spec.id]) out[spec.id] = prev[spec.id]; continue; }
    const t0 = Date.now();
    out[spec.id] = generate(spec, (s) => console.log(s), process.env.DUMP);
    console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  const body = Object.values(out).map((m) => {
    const { rows, ...rest } = m;
    const json = JSON.stringify(rest).replace(/"([a-zA-Z_]\w*)":/g, '$1:');
    return `  ${m.id}: {\n    ...${json},\n    rows: [\n${rows.map((s) => `      '${s}',`).join('\n')}\n    ],\n  },`;
  }).join('\n');
  fs.writeFileSync(file, `// Generated by scripts/gen-caverns.js (herringbone Wang tiles, caverns, decks hung until every floor can be\n// reached and left). Do not edit by hand: change the spec or the seed there and run it again.\n// '#' rock, '.' air, '=' a timber deck; one character is 1.5 m.\nexport const CAVERNS = {\n${body}\n};\n`);
  console.log('wrote', fileURLToPath(file));
}
