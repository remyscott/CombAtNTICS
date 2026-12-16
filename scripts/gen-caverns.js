// Draws the cavern maps (shared/caverns.data.js) from their seeds. Run: node scripts/gen-caverns.js
//
// 1. Herringbone Wang tiles. The map is cut into squares of N cells and paved with 2x1 and 1x2 tiles in a
//    herringbone. Every side of a square that two tiles share gets a random "colour": shut, or open over a span of
//    it. A tile is drawn for the colours round its edge (a meandering tunnel from each opening to a hub, sometimes a
//    chamber), and kept: the next tile with the same edges reuses it, as a Wang tile set would. Openings on the
//    shared sides match, so tunnels run on from tile to tile.
// 2b. Halls: before the caverns, each map gets a few big halls of their own kinds (an open arena with lifts and steam
//    vents, a forest of rock pillars, floating islands, tiers of steel bridges, a tall shaft of shelves), each with
//    doorways bored out at floor level, so the map has a larger structure than the tunnels alone.
// 2. Caverns of differing sizes are blown through the tiling (each a cluster of overlapping discs), bays and spurs
//    are bitten out of and grown on the walls, the rock is smoothed like a cave (cellular automaton), and every gap
//    narrower than 4 cells (6 m) is filled back in, so there is always room to turn and dodge. Pockets of air that
//    leaves cut off are joined back on by tunnels; crumbs of rock floating in the air are removed.
// 3. Getting about. Every place a 2x2-cell body can stand is a node; walking, stepping up a cell, falling, and jumps
//    of up to 3 cells (4.5 m) up and 3 across, after a drift of up to 2 out from under a ledge (the Foundry's rules
//    of thumb), are its edges. Decks are hung up every tall space first, staggered, from the bottom up; then,
//    wherever some floor is still outside the one big strongly connected part, more decks or steps of rock go in
//    until it is joined, and where no deck can do it, a lift or a steam vent up a clear shaft. A layout that still leaves anywhere you could fall into and not climb out of (or more than
//    a few ledges nobody can reach) is drawn again from the next seed.
// 4. Spawns, lamps, crate drops and furniture are placed on floors in that big part.
//
// DUMP=wang|halls|rooms|open node scripts/gen-caverns.js <id> prints the grid at that stage instead.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseGrid, shapeCells, AIR, ROCK, DECK, STEEL, CHARS, CELL } from '../shared/cavern.js';

const N = 14;   // cells to a square side; a tile is 2N x N or N x 2N

export const SPECS = [
  // halls: the big places (see 2b), w x h cells; rooms: radii of the lesser caverns
  { id: 'burrow', name: 'The Burrow', seed: 7031, sw: 5, sh: 3, halls: [{ type: 'open', w: 30, h: 22 }], rooms: [5], spawns: 10, look: 'moss' },
  { id: 'warrens', name: 'The Warrens', seed: 4127, sw: 7, sh: 4, halls: [{ type: 'pillars', w: 40, h: 26 }, { type: 'shaft', w: 13, h: 34 }], rooms: [5, 4], spawns: 12, look: 'iron' },
  { id: 'rootworks', name: 'Rootworks', seed: 9203, sw: 10, sh: 5, halls: [{ type: 'open', w: 40, h: 28 }, { type: 'islands', w: 32, h: 30 }, { type: 'bridges', w: 22, h: 40 }], rooms: [6, 4], spawns: 16, look: 'clay' },
  { id: 'hollows', name: 'The Hollows', seed: 2718, sw: 13, sh: 6, halls: [{ type: 'open', w: 52, h: 34 }, { type: 'pillars', w: 42, h: 30 }, { type: 'islands', w: 34, h: 32 }, { type: 'bridges', w: 24, h: 42 }, { type: 'shaft', w: 13, h: 50 }], rooms: [7, 5, 4], spawns: 22, look: 'moss' },
];

function rng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  next.int = (a, b) => a + Math.floor(next() * (b - a + 1));
  next.pick = (arr) => arr[Math.floor(next() * arr.length)];
  return next;
}

class Grid {
  constructor(w, h, fill = ROCK) {
    this.w = w; this.h = h; this.a = new Uint8Array(w * h).fill(fill);
    this.hall = new Int16Array(w * h); this.keep = new Uint8Array(w * h); this.halls = []; this.links = []; this.lifts = []; this.vents = [];
  }
  in(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  at(x, y) { return this.in(x, y) ? this.a[y * this.w + x] : ROCK; }
  set(x, y, v) { if (this.in(x, y)) this.a[y * this.w + x] = v; }
  disc(cx, cy, r2, v, keep = () => true) {
    const r = Math.ceil(Math.sqrt(r2));
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r2 && keep(x, y)) this.set(x, y, v);
    }
  }
  rows() { const ch = CHARS; const out = []; for (let y = 0; y < this.h; y++) { let s = ''; for (let x = 0; x < this.w; x++) s += ch[this.at(x, y)]; out.push(s); } return out; }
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
      const toHall = (o) => Math.hypot(Math.max(o.x0 - cx, 0, cx - o.x1), Math.max(o.y0 - cy, 0, cy - o.y1)) - size - 4;
      const gap = Math.min(...rooms.map((o) => Math.hypot(o.x - cx, o.y - cy) - o.size - size), ...g.halls.map(toHall), 99);
      if (!best || gap > best.gap) best = { x: cx, y: cy, gap };
    }
    const { x, y } = best;
    rooms.push({ x, y, size });
    // a cluster of overlapping discs, wider than tall (room to run), never a perfect circle
    const blobs = 4 + Math.round(size / 3);
    for (let k = 0; k < blobs; k++) {
      const rr = Math.round(size * (0.45 + r() * 0.35));
      const bx = x + Math.round((r() * 2 - 1) * size * 0.75), by = y + Math.round((r() * 2 - 1) * size * 0.35);
      g.disc(bx, by, rr * rr, AIR, (cx, cy) => !onHallFloor(g, cx, cy));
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
    if (g.halls && onHallFloor(g, x, y)) continue;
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

// ---- 2b. halls: the large structure ------------------------------------------------------------------------------
// Before the tunnels' detail, each map gets a few big halls, each its own kind of place with its own kind of footing:
//   open     a fully open arena: a flat floor, a low mound, steam vents that throw you up, and lifts by the walls
//            up to steel docks; nothing hangs in the middle
//   pillars  rock columns of staggered heights rising from the floor, some with caps, to climb from top to top
//   islands  boulders on the floor and floating islands of rock above them, tier on tier
//   bridges  steel bridges from wall to wall, tier on tier, each with gaps to pass up or drop through
//   shaft    a tall narrow chamber with thick rock shelves out of alternate walls
// The generic decks keep out of halls; the gap-filling decks only go in where a hall's own footing leaves a gap
// (and in an open arena only as ledges against its walls).
function placeHalls(g, spec, r) {
  const halls = [];
  for (const want of spec.halls || []) {
    for (let shrink = 0; shrink < 5; shrink++) {
      const w = Math.round(want.w * (1 - shrink * 0.1)), h = Math.round(want.h * (1 - shrink * 0.1));
      let placed = null;
      for (let t = 0; t < 400 && !placed; t++) {
        const x0 = r.int(4, g.w - 4 - w), y0 = r.int(4, g.h - 6 - h);
        if (halls.some((o) => x0 < o.x1 + 11 && x0 + w > o.x0 - 11 && y0 < o.y1 + 9 && y0 + h > o.y0 - 9)) continue;
        placed = { type: want.type, x0, y0, x1: x0 + w - 1, y1: y0 + h - 1 };
      }
      if (placed) { halls.push(placed); break; }
    }
  }
  halls.forEach((o, i) => {
    const w = o.x1 - o.x0 + 1, rt = Math.min(7, w >> 2), rb = 2;
    for (let y = o.y0; y <= o.y1; y++) for (let x = o.x0; x <= o.x1; x++) {
      // rounded corners: a big radius at the top (a vault), a small one at the floor
      const cr = y < o.y0 + rt ? rt : y > o.y1 - rb ? rb : 0;
      if (cr) {
        const cx = x < o.x0 + cr ? o.x0 + cr : x > o.x1 - cr ? o.x1 - cr : x, cy = y < o.y0 + cr ? o.y0 + cr : o.y1 - cr;
        if ((x - cx) ** 2 + (y - cy) ** 2 > cr * cr) continue;
      }
      g.set(x, y, AIR);
      g.hall[y * g.w + x] = i + 1;
    }
    // alcoves bitten into its walls and vault (never its floor), so it is no box
    for (let k = Math.round((w + o.y1 - o.y0) / 9); k > 0; k--) {
      const side = r.int(0, 2), rr = r.int(2, 4);
      const [ax, ay] = side === 0 ? [o.x0, r.int(o.y0 + 2, o.y1 - 6)] : side === 1 ? [o.x1, r.int(o.y0 + 2, o.y1 - 6)] : [r.int(o.x0 + rt, o.x1 - rt), o.y0];
      g.disc(ax, ay, rr * rr + rr, AIR, (x, y) => y < o.y1 - 4);
    }
    for (let x = o.x0 - 1; x <= o.x1 + 1; x++) for (let y = o.y1 + 1; y <= o.y1 + 2; y++) g.set(x, y, ROCK);   // a sound floor
  });
  return halls;
}
// (roughening and the lesser caverns keep off the halls, so the halls keep their shape and walls)
const onHallFloor = (g, x, y) => g.halls.some((o) => x >= o.x0 - 4 && x <= o.x1 + 4 && y >= o.y0 - 4 && y <= o.y1 + 3);

const wallAtRaw = (g, x, y, d) => { while (g.at(x, y) === AIR) x += d; return x; };   // first non-air cell going d from x

// Doorways: from each side of every hall, at floor level, a passage four high is bored out through the rock to the
// nearest air, with a floor under it, so a hall is always one walk from the tunnels beside it.
function hallDoors(g) {
  for (const o of g.halls) {
    const F = o.y1, mid = (o.x0 + o.x1) >> 1;
    for (const d of [-1, 1]) {
      let x = wallAtRaw(g, mid, F, d), n = 0;
      const open = (cx) => { for (let y = F - 3; y <= F; y++) if (g.at(cx, y) === AIR) return true; return false; };
      while (n < 40 && x > 3 && x < g.w - 4 && !(n > 0 && open(x))) { x += d; n++; }
      if (n >= 40 || x <= 3 || x >= g.w - 4) continue;
      for (let cx = wallAtRaw(g, mid, F, d); cx !== x + d; cx += d) {
        for (let y = F - 3; y <= F; y++) if (g.at(cx, y) === ROCK) g.set(cx, y, AIR);
        if (g.at(cx, F + 1) === AIR && Math.abs(cx - x) > 1) g.set(cx, F + 1, ROCK);
      }
    }
  }
}

function furnishHalls(g, r) {
  // first the halls are cleared again as carved: smoothing and tidying may have crept in at their edges
  for (let k = 0; k < g.w * g.h; k++) if (g.hall[k]) g.a[k] = AIR;
  for (const o of g.halls) {
    // (the walls as found from the middle, but never past the hall's own bounds: a doorway may lead on through)
    const wallAt = (gg, x, y, d) => d < 0 ? Math.max(o.x0 - 1, wallAtRaw(gg, x, y, d)) : Math.min(o.x1 + 1, wallAtRaw(gg, x, y, d));
    const H = o.y1 - o.y0 + 1, F = o.y1, mid = (o.x0 + o.x1) >> 1;
    const rock = (x, y) => { if (g.at(x, y) === AIR) g.set(x, y, ROCK); };
    if (o.type === 'open') {
      // a low mound in the middle: two steps, which build as ramps
      const half = r.int(4, 6);
      for (let x = mid - half - 2; x <= mid + half + 2; x++) rock(x, F);
      for (let x = mid - half; x <= mid + half; x++) rock(x, F - 1);
      // lifts beside the walls up to steel docks
      const sides = o.x1 - o.x0 >= 34 ? [-1, 1] : [r() < 0.5 ? -1 : 1];
      for (const d of sides) {
        for (let tries = 0; tries < 6; tries++) {
          const yd = o.y0 + r.int(4, Math.max(4, Math.min(8, H - 10)));
          const wall = wallAt(g, mid, yd, d);
          const dock = d < 0 ? [wall + 1, wall + 4] : [wall - 4, wall - 1];
          const col = d < 0 ? [wall + 5, wall + 8] : [wall - 8, wall - 5];
          let clear = true;
          for (let x = Math.min(dock[0], col[0]); x <= Math.max(dock[1], col[1]) && clear; x++) for (let y = yd - 3; y <= yd; y++) if (g.at(x, y) !== AIR) clear = false;
          for (let x = col[0]; x <= col[1] && clear; x++) for (let y = yd; y <= F; y++) if (g.at(x, y) !== AIR) clear = false;
          if (!clear) continue;
          for (let x = dock[0]; x <= dock[1]; x++) g.set(x, yd, STEEL);
          reserve(g, col[0], yd - 2, col[1], F);
          const bottom = (F + 1) * CELL - 0.45, top = yd * CELL + 0.3, cx = ((col[0] + col[1] + 1) / 2) * CELL;
          g.lifts.push({ x: +cx.toFixed(2), y: +((bottom + top) / 2).toFixed(2), dy: +((bottom - top) / 2).toFixed(2), period: +(6 + (F - yd) * 0.12).toFixed(1) });
          // for getting about: the lift joins the floor beside it to the dock
          const onDock = d < 0 ? dock[1] - 1 : dock[0], onFloor = col[0] + 1;
          g.links.push([[onFloor, F], [onDock, yd - 1]], [[onDock, yd - 1], [onFloor, F]]);
          break;
        }
      }
      // steam vents in the floor either side of the mound
      const h = +((H - 4) * CELL * 0.85).toFixed(1);
      for (const d of o.x1 - o.x0 >= 28 ? [-1, 1] : [r() < 0.5 ? -1 : 1]) {
        const x = mid + d * (half + 5 + r.int(0, 3));
        if (g.at(x, F) === AIR && g.at(x, F + 1) === ROCK) g.vents.push({ x: +((x + 0.5) * CELL).toFixed(2), y: +((F + 1) * CELL).toFixed(2), h, phase: +(r() * 3).toFixed(1) });
      }
    } else if (o.type === 'pillars') {
      // rock columns 3-5 wide with gaps of 4-5
      const left = wallAt(g, mid, F, -1) + 4, right = wallAt(g, mid, F, 1) - 4, cols = [];
      for (let x = left; ; ) {
        const pw = r.int(3, 5);
        if (x + pw > right) break;
        cols.push({ x, pw });
        x += pw + 4 + (r() < 0.3 ? 1 : 0);
      }
      // heights wander widely: the pits between are climbed by ledges, so neighbours need not be in a jump's reach
      let h = r.int(4, 8);
      for (const c of cols) { c.h = h; h = Math.max(3, Math.min(H - 9, h + r.pick([-1, 1]) * r.int(3, 8))); }
      for (const c of cols) for (let y = F - c.h + 1; y <= F; y++) for (let i = 0; i < c.pw; i++) rock(c.x + i, y);
      // every pit deeper than a jump (the walls count as tall) gets timber ledges up it, side to side, three rows apart
      const lw = wallAt(g, mid, F, -1), rw = wallAt(g, mid, F, 1);
      const pits = [[lw + 1, cols[0].x - 1, cols[0].h]];
      for (let k = 0; k + 1 < cols.length; k++) pits.push([cols[k].x + cols[k].pw, cols[k + 1].x - 1, Math.min(cols[k].h, cols[k + 1].h)]);
      const last = cols[cols.length - 1];
      pits.push([last.x + last.pw, rw - 1, last.h]);
      for (const [gx0, gx1, depth] of pits) {
        if (gx1 - gx0 < 3) continue;
        let stand = F, side = r() < 0.5 ? 0 : 1;
        while (stand - (F - depth) > 3) {
          stand -= 3;
          const lx = side ? gx1 - 1 : gx0;
          g.set(lx, stand + 1, DECK); g.set(lx + 1, stand + 1, DECK);
          side ^= 1;
        }
      }
    } else if (o.type === 'islands') {
      const period = 15;
      const left = wallAt(g, mid, F, -1) + 3, right = wallAt(g, mid, F, 1) - 3;
      // boulders on the floor
      for (let x = left + r.int(1, 4); x + 4 < right; x += period) {
        const bw = r.int(4, 6), bh = r.int(2, 3);
        for (let j = 0; j < bh; j++) for (let i = j === bh - 1 ? 0 : 0; i < bw; i++) rock(x + i, F - j);
      }
      // floating islands, three rows apart, each tier offset by half
      for (let k = 1, t = F - 1 - 3; t >= o.y0 + 4; k++, t -= 3) {
        for (let x = left + (k % 2 ? 8 : 1) + r.int(-1, 1); x + 4 < right; x += period) {
          if (r() < 0.15) continue;
          const iw = r.int(5, 7), ih = r() < 0.3 ? 3 : 2;
          let ok = true;
          for (let j = -3; j < ih && ok; j++) for (let i = 0; i < iw; i++) if (g.at(x + i, t + j) !== AIR) { ok = false; break; }
          if (!ok) continue;
          for (let j = 0; j < ih; j++) for (let i = j; i < iw - j; i++) rock(x + i, t + j);
        }
      }
    } else if (o.type === 'bridges') {
      // steel bridges wall to wall six rows apart, each with a gap or two; under every gap, three rows down, a short
      // steel landing to climb by (a jump rises three rows at most)
      const landing = (gx, y) => { for (let x = gx; x < gx + 5; x++) if (g.at(x, y) === AIR) g.set(x, y, STEEL); };
      for (let k = 0, yb = F - 5; yb >= o.y0 + 4; k++, yb -= 6) {
        const l = wallAt(g, mid, yb, -1) + 1, rr = wallAt(g, mid, yb, 1) - 1;
        if (rr - l < 12) break;
        const ng = rr - l > 22 ? 2 : 1, gaps = [];
        for (let n = 0; n < ng; n++) gaps.push(Math.max(l + 3, Math.min(rr - 7, l + Math.round(((n + 1) * (rr - l)) / (ng + 1)) - 2 + r.int(-3, 3) + (k % 2 ? 3 : -3))));
        for (let x = l; x <= rr; x++) if (!gaps.some((gx) => x >= gx && x < gx + 5) && g.at(x, yb) === AIR) g.set(x, yb, STEEL);
        for (const gx of gaps) landing(gx, yb + 3);
      }
    } else if (o.type === 'shaft') {
      // a block on the floor, then shelves two thick, three rows apart, from alternate walls
      let d = r() < 0.5 ? -1 : 1;
      for (let t = F - 2, first = true; t >= o.y0 + 4; t -= 3, d = -d, first = false) {
        const sw = r.int(4, 5);
        for (let y = t; y <= (first ? F : t + 1); y++) {
          const wall = wallAt(g, mid, y, d);
          for (let i = 1; i <= sw; i++) rock(wall - d * i, y);
        }
      }
    }
  }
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
  // a lift is a move the grid cannot see: from the floor beside it to its dock and back
  for (const [[ax, ay], [bx, by]] of g.links || []) {
    const inside = (x, y) => x >= 0 && y >= 0 && x < g.w && y < g.h;
    const a = inside(ax, ay) ? ids[ay * g.w + ax] : -1, b = inside(bx, by) ? ids[by * g.w + bx] : -1;
    if (a >= 0 && b >= 0) out[a].push(b);
  }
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
// Does a w x h block at (x, y) touch a hall (of the given type)?
function inHall(g, x, y, w, h, type = null) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    if (!g.in(x + i, y + j)) continue;
    const k = g.hall[(y + j) * g.w + x + i];
    if (k && (!type || g.halls[k - 1].type === type)) return true;
  }
  return false;
}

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
        if (!deckFits(g, x, y, w) || inHall(g, x, y, w, 1)) continue;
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
// Cells kept clear (a lift's shaft): nothing is built in them later.
function reserve(g, x0, y0, x1, y1) { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g.in(x, y)) g.keep[y * g.w + x] = 1; }
function reserved(g, x0, y0, x1, y1) {
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g.in(x, y) && g.keep[y * g.w + x]) return true;
  return false;
}

// A lift: a shaft four cells wide, clear from a floor up to the level of a place to stand beside its top. The
// platform rides from resting on the floor to level with that place. Shortest first; from and to are stand nodes.
function findLift(g, from, to, W = 4) {
  const fromKeys = new Set(from.map((n) => n.join(',')));
  let best = null;
  for (const [tx, ty] of to) {
    for (const d of [-1, 1]) {
      const cx = d > 0 ? tx + 2 : tx - W;
      if (reserved(g, cx - 1, ty - 3, cx + W, ty + 30)) continue;
      let ok = true;
      const cells = [...Array(W).keys()];
      for (let y = ty - 2; y <= ty && ok; y++) for (const i of cells) if (g.at(cx + i, y) !== AIR) ok = false;
      if (!ok) continue;
      let fy = ty + 1;
      while (fy < g.h && cells.every((i) => g.at(cx + i, fy) === AIR)) fy++;
      if (!cells.every((i) => g.at(cx + i, fy) !== AIR)) continue;   // a ragged bottom: no
      const sy = fy - 1, len = sy - ty;
      if (len < 4 || len > 26 || (best && len >= best.len)) continue;
      let sx = -1;
      for (let x = cx - 1; x <= cx + W - 1; x++) if (fromKeys.has(x + ',' + sy)) { sx = x; break; }
      if (sx < 0) continue;
      best = { cx, ty, tx, sy, sx, len, W };
    }
  }
  return best;
}
// A steam vent does the same up a shaft only two wide (and only up: back down is a fall).
function addVent(g, { cx, ty, tx, sy, sx }) {
  g.vents.push({ x: +((cx + 1) * CELL).toFixed(2), y: +((sy + 1) * CELL).toFixed(2), h: +((sy - ty + 3) * CELL).toFixed(1), phase: +((cx * 0.37) % 3).toFixed(1) });
  g.links.push([[sx, sy], [tx, ty]]);
  reserve(g, cx, ty - 2, cx + 1, sy);
}
function addLift(g, { cx, ty, tx, sy, sx }) {
  const bottom = (sy + 1) * CELL - 0.45, top = (ty + 1) * CELL + 0.3, x = (cx + 2) * CELL;
  g.lifts.push({ x: +x.toFixed(2), y: +((bottom + top) / 2).toFixed(2), dy: +((bottom - top) / 2).toFixed(2), period: +(5 + (sy - ty) * 0.15).toFixed(1) });
  g.links.push([[sx, sy], [tx, ty]], [[tx, ty], [sx, sy]]);
  reserve(g, cx, ty - 2, cx + 3, sy);
}

// How far each place is from the nearest of the targets for a body going through the air (not through the rock):
// across costs 1, up 2, down a half. A distance field over cells, by Dijkstra on doubled integer costs.
function airField(g, targets) {
  const n = g.w * g.h, dist = new Float64Array(n).fill(Infinity);
  const ok = (x, y) => free(g, x, y);
  const buckets = [[]];
  for (const [x, y] of targets) { dist[y * g.w + x] = 0; buckets[0].push(y * g.w + x); }
  for (let d = 0; d < buckets.length; d++) {
    const list = buckets[d];
    if (!list) continue;
    for (const k of list) {
      if (dist[k] * 2 !== d) continue;
      const x = k % g.w, y = (k - x) / g.w;
      // reversed edges: the move goes from (nx, ny) to (x, y)
      for (const [nx, ny, c] of [[x - 1, y, 2], [x + 1, y, 2], [x, y + 1, 4], [x, y - 1, 1]]) {
        if (!ok(nx, ny)) continue;
        const j = ny * g.w + nx, nd = d + c;
        if (nd / 2 < dist[j]) { dist[j] = nd / 2; (buckets[nd] ||= []).push(j); }
      }
    }
  }
  return dist;
}

function makeReachable(g, r, log) {
  const failed = new Set();
  let decks = 0, steps = 0, raised = 0, stuck = 0, lifts = 0, vents = 0;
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
    const field = airField(g, tgt);
    const fieldAt = (n) => field[n[1] * g.w + n[0]];
    const frontier = src.map((n) => [n, fieldAt(n)])
      .sort((a, b) => a[1] - b[1]).slice(0, 90).map((e) => e[0]);
    const cands = [], seenC = new Set();
    for (const [fx, fy] of frontier) {
      for (let y = fy - 4; y <= fy + 3; y++) for (let x = fx - 7; x <= fx + 5; x++) for (let w = 2; w <= 6; w++) {
        for (const hgt of [0, 1, 2]) {   // 0: a deck; 1, 2: a step of rock that tall
          if (hgt && w > 4) continue;
          const key = x + ',' + y + ',' + w + ',' + hgt;
          if (seenC.has(key)) continue;
          seenC.add(key);
          if (hgt ? !stepFits(g, x, y, w, hgt) : !deckFits(g, x, y, w)) continue;
          if (reserved(g, x - 1, y - 2, x + w, y + Math.max(1, hgt))) continue;
          // in an open arena, only a ledge against its wall
          const arena = inHall(g, x, y, w, Math.max(1, hgt), 'open');
          if (arena && !(w <= 3 && (g.at(x - 1, y) === ROCK || g.at(x + w, y) === ROCK))) continue;
          cands.push({ x, y, w, hgt });
        }
      }
    }
    const put = (c, on) => { for (let j = 0; j < Math.max(1, c.hgt); j++) for (let i = 0; i < c.w; i++) g.set(c.x + i, c.y + j, on ? (c.hgt ? ROCK : DECK) : AIR); };
    const toTgtMemo = new Map();
    const toTgt = (n) => { const k = n.join(','); if (!toTgtMemo.has(k)) toTgtMemo.set(k, Math.min(fieldAt(n), 1e6)); return toTgtMemo.get(k); };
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
    if (best && stuck < 60) { best.apply(); if (best.step) steps++; else decks++; if (best.score < 10) stuck++; else stuck = 0; continue; }
    stuck = 0;
    if (trap && T.length <= 10 && raised < 40) {
      for (const [x, y] of T) { g.set(x, y, ROCK); g.set(x + 1, y, ROCK); }
      raised++;
      continue;
    }
    // Last of all, a lift: up a clear shaft from a floor the cut-off side can stand on, to a place beside its top.
    const [up, down] = trap ? [R0, mainNodes] : [mainNodes, T];
    const lift = lifts < 10 && findLift(g, up, down, 4), vent = !lift && vents < 16 && findLift(g, up, down, 2);
    if (lift) { addLift(g, lift); lifts++; continue; }
    if (vent) { addVent(g, vent); vents++; continue; }
    failed.add(keyOf(C));
  }
  const graph = standGraph(g), { comp, main } = sccs(graph);
  const lost = graph.nodes.filter((_, i) => comp[i] !== main).length;
  log(`  decks ${decks}, steps ${steps}, lifts ${lifts}, vents ${vents}, floors raised ${raised}, floor spots outside the big part ${lost} of ${graph.nodes.length}`);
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
      const ok = graph.ids[y * g.w + x] >= 0 && flat(x, y) && headroom(x, y) >= 1 && !nearSpawn(x, y) && !reserved(g, x - 1, y - 1, x + 2, y);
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
  g.halls = placeHalls(g, spec, r);
  show('halls', g);
  const rooms = carveRooms(g, spec, r);
  show('rooms', g);
  roughen(g, r, Math.round(g.w * g.h / 90));
  smooth(g, 2);
  border(g, 3);
  openUp(g);
  hallDoors(g);
  tidy(g, r);
  furnishHalls(g, r);
  show('open', g);
  log(`  halls ${g.halls.map((o) => o.type).join(', ')}; scaffold decks ${scaffold(g, r)}`);
  const final = makeReachable(g, r, log);
  const hallRooms = g.halls.map((o) => ({ x: (o.x0 + o.x1) >> 1, y: (o.y0 + o.y1) >> 1, size: Math.min(o.x1 - o.x0, o.y1 - o.y0) >> 1 }));
  const furniture = furnish(g, spec, r, final, rooms.concat(hallRooms));
  // what is left outside the big part: places you could fall into and not climb out of (never acceptable), and
  // ledges nobody can get onto (harmless in small numbers: nothing is put there)
  const all = final.graph.nodes.map((_, i) => i), inMain = all.filter((i) => final.comp[i] === final.main);
  const fromMain = reach(final.graph, inMain);
  const trapped = all.filter((i) => final.comp[i] !== final.main && fromMain[i]).length;
  const unreached = all.filter((i) => !fromMain[i]).length;
  return { id: spec.id, name: spec.name, seed: spec.seed, look: spec.look, rows: g.rows(), ...furniture, lifts: g.lifts, vents: g.vents, links: g.links, trapped, unreached, spots: all.length };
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
