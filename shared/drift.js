// The Drift: an endless strip of ground, built square by square as the arena creeps along it. Nothing here is stored:
// any column of the strip is a pure function of (seed, height, biomes), so the server and every browser build the
// same rock, in any order, from integers only.
//
// The tiling is the herringbone of scripts/gen-caverns.js (dominoes of two 14-cell squares, doorways matched across
// every shared edge). On top of it, in order, each layer free to wreck the one before:
//   1 road      one floor all the way along, never steeper than one in two, five cells of headroom
//   2 tiles     each domino drawn the way its biome builds (caves, rooms, stacks, teeth, a geode, benches, aisles...)
//   3 halls     one wide open space every HALL_SLOT squares, floored by the road
//   4 pieces    built things laid into the ground; their walls replace rock only, so they never block a way through
//   5 cutters   a borehole, a fault, a viaduct, a lava tube, a crater, a wedge, a collapse, a flood line
//   6 dress     what the biome's ground is made of: ice or soft floors, pools in hollows, thin ledges that break
//   7 repair    air that cannot be reached from the road is filled back in
//   8 footing   a few flights of decks (or a bounce cap) up to ledges a body on foot could not reach
// and, read off the finished cells, what stands in each square: features() (machines, loose furniture, steam vents).
// Cells are shared/cavern.js's (AIR, ROCK, DECK, STEEL) and those it does not know: LIQUID and SCAFFOLD (drawn, not
// solid), and the solids ICE (slippery), SOFT (sand or mud), CRUMBLE (can be destroyed), GRATE (shots pass), GLASS
// (breaks) and BOUNCE (a cap that throws you up). A DECK here is meant to be dropped through and jumped up through,
// so the repair pass floods past it.
import { CHARS } from './cavern.js';
import { AIR, ROCK, DECK, STEEL, CELL, LIQUID, SCAFFOLD, ICE, SOFT, CRUMBLE, GRATE, GLASS, BOUNCE, N, h3, rng, fr, vn, open, pass, solid } from './biomes/cells.js';
import { BIOMES } from './biomes/index.js';
export { AIR, ROCK, DECK, STEEL, LIQUID, SCAFFOLD, ICE, SOFT, CRUMBLE, GRATE, GLASS, BOUNCE, N, h3, open, pass, BIOMES };
export const TRAIL = 2, PLAY = 10, LEAD = 3;   // squares kept behind the arena, in play, built ahead
export const DRIFT = 7 / 60;         // m/s: one square every three minutes
export const SPEEDS = { min: 0.25, max: 5 };   // times that a lobby may ask for (src/game/lobbies.js)
export const HEIGHTS = [3, 4, 5, 6]; // squares a lobby may choose for its world's height
export const HALL_SLOT = 6, SET_SLOT = 5, BORE_SLOT = 16, FAULT_SLOT = 11, DUCT_SLOT = 9;   // squares
export const TUBE_SLOT = 23, CRATER_SLOT = 19, WEDGE_SLOT = 7, FALL_SLOT = 13, FLOOD_SLOT = 12;   // squares
export const FRAG_MAX = 12;         // CRUMBLE and GLASS cells in one square at most: each becomes a live thing
export const HALL_MIN = 15;         // cells: the least a hall stands clear of its floor, 22 m
export const STAIR_MAX = 19;        // rows: the tallest climb a ladder is hung for
export const STAIR_WORTH = 24;       // places to stand a ladder must bring home to be worth hanging
export const STAIR_EACH = 1;          // ladders hung from one square at most (one more in a strip of STAIR_TALL or over)
const STAIR_TALL = 6;
const STAIR_TRIES = 8;               // ladders tried in a square before it is left as it is
export const VENT_SLOT = 8, VENT_CLEAR = 10;   // squares to a vent at most; rows of clear air one needs over it
const REACH = 4;                     // squares either side of a stretch of road that its flood may run

// Doorways are rarer and wider than the cavern maps': fewer links, none of them a crawlway. Colour 5 is "fused":
// the whole edge is open, so the two dominoes either side read as one four-square piece.
export const SPANS = [null, [4, 11], [2, 12], [6, 13], [1, 8], [1, 13]];
const SIDE_ODDS = [0.6, 0.14, 0.1, 0.06, 0.05, 0.05], FLOOR_ODDS = [0.8, 0.07, 0.05, 0.03, 0.02, 0.03];
const pickColour = (u, odds) => { let i = 0; while (i < odds.length - 1 && u >= odds[i]) u -= odds[i++]; return i; };

// One tile, drawn the way its biome builds: the doorways on its edges are given, what joins them is the architecture.
function drawTile(w, h, edges, roadHubs, r, b) {
  const a = new Uint8Array(w * h).fill(1);
  const raw = (x, y, v) => { if (x >= 0 && y >= 0 && x < w && y < h) a[y * w + x] = v; };
  const put = (x, y, v) => { if (x >= 1 && y >= 1 && x < w - 1 && y < h - 1) a[y * w + x] = v; };
  const rect = (x0, y0, x1, y1, v = 0) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) put(x, y, v); };
  const disc = (cx, cy, r2) => {
    const rr = Math.ceil(Math.sqrt(r2));
    for (let y = cy - rr; y <= cy + rr; y++) for (let x = cx - rr; x <= cx + rr; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) put(x, y, 0);
  };
  const doors = [];
  for (const e of edges) {
    if (!e.colour) continue;
    const [s0, s1] = SPANS[e.colour];
    for (let i = s0; i < s1; i++) {
      const u = e.off + i;
      for (let d = 0; d < 2; d++) {
        if (e.side === 't') raw(u, d, 0); else if (e.side === 'b') raw(u, h - 1 - d, 0); else if (e.side === 'l') raw(d, u, 0); else raw(w - 1 - d, u, 0);
      }
    }
    const u = e.off + ((s0 + s1) >> 1);
    doors.push(e.side === 't' ? [u, 2] : e.side === 'b' ? [u, h - 3] : e.side === 'l' ? [2, u] : [w - 3, u]);
  }
  if (!doors.length) return a;
  const wide = w > h;
  let hubs = wide ? [[r.int(4, N - 2), r.int(3, h - 4)], [r.int(N + 1, w - 5), r.int(3, h - 4)]] : [[r.int(3, w - 4), r.int(4, N - 2)], [r.int(3, w - 4), r.int(N + 1, h - 5)]];
  if (roadHubs) hubs = roadHubs;
  const worm = (x, y, tx, ty, r2) => {
    for (let step = 0; step < 220; step++) {
      disc(x, y, r2);
      if (x === tx && y === ty) break;
      const dx = Math.sign(tx - x), dy = Math.sign(ty - y), u = r(), major = Math.abs(tx - x) >= Math.abs(ty - y);
      if (u < 0.6) { if (major) x += dx; else y += dy; }
      else if (u < 0.88) { if (major && dy) y += dy; else if (!major && dx) x += dx; else if (major) x += dx; else y += dy; }
      else { const d = r.pick([[1, 0], [-1, 0], [0, 1], [0, -1]]); x = Math.max(1, Math.min(w - 2, x + d[0])); y = Math.max(1, Math.min(h - 2, y + d[1])); }
    }
  };
  const ortho = (x, y, tx, ty, hh) => { rect(Math.min(x, tx) - 1, y - hh, Math.max(x, tx) + 1, y + hh); rect(tx - 2, Math.min(y, ty) - hh, tx + 2, Math.max(y, ty) + hh); };
  const hubOf = (i) => hubs[doors.length > 1 ? i % 2 : 0];
  const link = (fn) => { doors.forEach((d, i) => fn(d[0], d[1], hubOf(i)[0], hubOf(i)[1])); fn(hubs[0][0], hubs[0][1], hubs[1][0], hubs[1][1]); };
  const bay = () => rect(2, 2, w - 3, h - 3);

  const build = (arch) => {
  if (arch === 'cave' || arch === 'bulbs') {
    // winding tunnels into round chambers; a tile with one doorway always ends in a chamber, never a corridor tip
    link((x, y, tx, ty) => worm(x, y, tx, ty, r() < 0.6 ? 5 : 8));
    const rooms = arch === 'bulbs' ? 2 : doors.length === 1 || r() < 0.45 ? 1 : 0;
    for (let n = 0; n < rooms; n++) { const [hx, hy] = hubs[n % 2]; for (let k = r.int(2, 3); k > 0; k--) disc(hx + r.int(-2, 2), hy + r.int(-1, 1), arch === 'bulbs' ? r.int(14, 24) : r.int(9, 16)); }
  } else if (arch === 'works') {
    // square rooms on level steel floors, joined by straight corridors with one corner each
    link((x, y, tx, ty) => ortho(x, y, tx, ty, 2));
    const rooms = hubs.map(([hx, hy]) => { const rw = r.int(4, 6); rect(hx - rw, hy - r.int(3, 4), hx + rw, hy + 2); return [hx - rw, hx + rw, hy + 3]; });
    for (const [xa, xb, y] of rooms) for (let x = xa; x <= xb; x++) if (x >= 1 && x < w - 1 && y < h - 1 && a[y * w + x] === 1) a[y * w + x] = STEEL;
  } else if (arch === 'vaults') {
    // brick vaults twice the size of a room, each under a barrel roof
    link((x, y, tx, ty) => ortho(x, y, tx, ty, 2));
    for (const [hx, hy] of hubs) {
      const rw = r.int(6, 9), rh = r.int(6, 8);
      for (let y = hy - rh; y <= hy + 2; y++) for (let x = hx - rw; x <= hx + rw; x++) if (y >= hy - 2 || ((x - hx) / (rw + 0.5)) ** 2 + ((y - hy + 2) / (rh - 1.5)) ** 2 <= 1) put(x, y, 0);
    }
  } else if (arch === 'aisles') {
    // straight freezer aisles the length of the tile, one through each hub, a door frame every nine cells
    link((x, y, tx, ty) => ortho(x, y, tx, ty, 2));
    for (const [, hy] of hubs) { rect(2, hy - 3, w - 3, hy + 2); for (let x = 6 + r.int(0, 3); x < w - 5; x += 9) rect(x, hy - 3, x, hy - 2, STEEL); }
  } else if (arch === 'cisterns') {
    // pipes between tall tanks; a grate landing across each tank, standing water in its foot
    link((x, y, tx, ty) => ortho(x, y, tx, ty, 2));
    const tanks = hubs.map(([hx, hy]) => { const rw = r.int(3, 4), y0 = Math.max(2, hy - r.int(5, 9)), y1 = Math.min(h - 3, hy + r.int(3, 6)); rect(hx - rw, y0, hx + rw, y1); return [hx, hy, rw, y0, y1, r() < 0.5]; });
    for (const [hx, hy, rw, y0, y1, left] of tanks) {
      if (hy - 5 > y0 + 2) for (let x = hx - rw; x <= hx + rw; x++) if (left ? x > hx - rw + 2 : x < hx + rw - 2) put(x, hy - 5, GRATE);
      for (let x = hx - rw; x <= hx + rw; x++) { put(x, y1 - 1, LIQUID); put(x, y1, LIQUID); }
    }
  } else if (arch === 'galleries') {
    // one tall bay crossed by grated galleries five rows apart, each broken by gaps to climb and fly through
    bay();
    if (!roadHubs) for (let x = 2; x <= w - 3; x++) put(x, h - 3, LIQUID);   // a coolant channel along the foot of a bay the road does not use
    for (let y = 6; y < h - 4; y += 5) for (let x = 2 + r.int(0, 3); x < w - 3;) { const len = r.int(4, 8); for (let i = x; i < Math.min(w - 2, x + len); i++) put(i, y, GRATE); x += len + r.int(3, 4); }
  } else if (arch === 'stacks') {
    // one open bay, crowded from the floor with stacked hulls; the top five rows and the gaps stay clear
    bay();
    for (let x = 4; x < w - 7;) { const sw = r.int(3, 5), top = r.int(7, h - 4); for (let y = top; y <= h - 3;) { const bh = r.int(2, 4); rect(x, y, x + sw - 1, Math.min(h - 3, y + bh - 1), r() < 0.65 ? STEEL : ROCK); y += bh; } x += sw + r.int(2, 3); }
  } else if (arch === 'columns') {
    // a tall gallery of teeth from the roof and the floor, every pair leaving a gap of five cells or more
    bay();
    for (let x = 4; x < w - 6; x += r.int(4, 6)) {
      const room = h - 4 - 5, up = r.int(0, room), dn = r.int(0, room - up);
      for (let j = 0; j < up; j++) { const wd = j < up * 0.55 ? 3 : j < up - 1 ? 2 : 1; rect(x + ((3 - wd) >> 1), 2 + j, x + ((3 - wd) >> 1) + wd - 1, 2 + j, 1); }
      for (let j = 0; j < dn; j++) { const wd = j < dn * 0.55 ? 3 : j < dn - 1 ? 2 : 1; rect(x + ((3 - wd) >> 1), h - 3 - j, x + ((3 - wd) >> 1) + wd - 1, h - 3 - j, 1); }
    }
  } else if (arch === 'geode') {
    // one round void with crystal teeth pointing at its middle
    const cx = (w - 1) / 2, cy = (h - 1) / 2, K = r.int(7, 11), ph = r();
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const dx = (x - cx) / (w / 2 - 2), dy = (y - cy) / (h / 2 - 2);
      if (Math.hypot(dx, dy) < 1 - 0.42 * Math.abs(fr(Math.atan2(dy, dx) / (2 * Math.PI) * K + ph) * 2 - 1)) put(x, y, 0);
    }
    const mid = [Math.round(cx), Math.round(cy)];
    doors.forEach((d) => worm(d[0], d[1], mid[0], mid[1], 5));
    if (roadHubs) for (const p of roadHubs) worm(p[0], p[1], mid[0], mid[1], 5);
  } else if (arch === 'shelves') {
    // wide low benches with flat floors, cut along the bedding
    link((x, y, tx, ty) => ortho(x, y, tx, ty, 2));
    for (const [hx, hy] of hubs) {
      const rx = r.int(8, 11), ry = r.int(3, 5);
      for (let y = hy - ry; y <= hy + 2; y++) for (let x = hx - rx; x <= hx + rx; x++) if (y > hy || ((x - hx) / rx) ** 2 + ((y - hy) / ry) ** 2 <= 1) put(x, y, 0);
    }
  }
  };
  if (b.tile) b.tile({ w, h, a, put, rect, disc, worm, ortho, link, bay, build, hubs, doors, onRoad: !!roadHubs, r }); else build(b.arch);
  return a;
}

// A body on foot, on a grid of 0 air, 1 solid, 2 deck, 3 a bounce cap (solid): two cells wide and two high, standing on solid or on a deck,
// jumping three rows up and four cells across (the jump of scripts/gen-caverns.js), passing up through decks and
// dropping down through them. `node` marks the places it can stand (by the lower left cell of the body), rebuild()
// works out the moves from every such place in a band of columns, home() is the places it can reach from the road
// and get back to the road from.
function footWalk(W, H, g, roadStand) {
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 1 : g[y * W + x]);
  const blk = (x, y) => (at(x, y) & 1) === 1;   // 1 solid, 3 a bounce cap
  const free = (x, y) => !blk(x, y) && !blk(x + 1, y) && !blk(x, y - 1) && !blk(x + 1, y - 1);
  const floored = (x, y) => at(x, y + 1) !== 0 || at(x + 1, y + 1) !== 0;
  const stands = (x, y) => x >= 0 && x < W - 1 && y >= 1 && y < H - 1 && free(x, y) && floored(x, y);
  const land = (x, y) => { while (y < H - 1 && free(x, y) && !floored(x, y)) y++; return stands(x, y) ? y : -1; };
  const canJump = (x, y, tx, ty) => {
    const top = Math.min(y, ty);
    for (let xm = x - 2; xm <= x + 2; xm++) {
      if (Math.abs(tx - xm) > (ty < y ? 3 : 4)) continue;
      let ok = true;
      for (let i = x; i !== xm && ok; i += Math.sign(xm - x)) ok = free(i + Math.sign(xm - x), y);
      for (let r = y; r >= top && ok; r--) ok = free(xm, r);
      for (let i = xm; i !== tx && ok; i += Math.sign(tx - xm)) ok = free(i + Math.sign(tx - xm), top);
      for (let r = top; r <= ty && ok; r++) ok = free(tx, r);
      if (ok) return true;
    }
    return false;
  };
  const node = new Uint8Array(W * H), out = new Array(W * H);
  const movesFrom = (x, y) => {
    const res = [];
    for (const d of [-1, 1]) {
      if (free(x + d, y)) { const yy = land(x + d, y); if (yy >= 0) res.push(yy * W + x + d); }
      if (free(x, y - 1) && stands(x + d, y - 1)) res.push((y - 1) * W + x + d);
    }
    if (!blk(x, y + 1) && !blk(x + 1, y + 1) && free(x, y + 1)) { const yy = land(x, y + 1); if (yy >= 0) res.push(yy * W + x); }
    for (let ty = y - 3; ty <= y + 6; ty++) for (let tx = x - 6; tx <= x + 6; tx++) {
      if ((tx !== x || ty !== y) && stands(tx, ty) && canJump(x, y, tx, ty)) res.push(ty * W + tx);
    }
    // a bounce cap underfoot throws a body straight up, as far as a ladder would have reached
    if (at(x, y + 1) === 3 || at(x + 1, y + 1) === 3) for (let t = y - 1; t >= y - STAIR_MAX && t >= 1 && free(x, t); t--) {
      for (const o of [0, 1, -1, 2, -2]) if (stands(x + o, t) && (Math.abs(o) < 2 || free(x + o / 2, t))) res.push(t * W + x + o);
    }
    return res;
  };
  const rebuild = (xa, xb) => {
    xa = Math.max(0, xa); xb = Math.min(W - 2, xb);
    for (let y = 1; y < H - 1; y++) for (let x = xa; x <= xb; x++) node[y * W + x] = stands(x, y) ? 1 : 0;
    for (let y = 1; y < H - 1; y++) for (let x = xa; x <= xb; x++) { const p = y * W + x; out[p] = node[p] ? movesFrom(x, y) : null; }
  };
  const home = () => {
    const back = new Map();
    for (let p = 0; p < W * H; p++) if (node[p]) for (const t of out[p]) { let l = back.get(t); if (!l) back.set(t, l = []); l.push(p); }
    const flood = (next) => {
      const seen = new Uint8Array(W * H), q = [];
      for (let x = 0; x < W - 1; x++) { const p = roadStand(x) * W + x; if (node[p]) { seen[p] = 1; q.push(p); } }
      while (q.length) for (const t of next(q.pop()) || []) if (node[t] && !seen[t]) { seen[t] = 1; q.push(t); }
      return seen;
    };
    const mask = flood((p) => out[p]), from = flood((p) => back.get(p));
    let count = 0;
    for (let p = 0; p < W * H; p++) { mask[p] &= from[p]; count += mask[p]; }
    return { mask, count };
  };
  return { node, free, rebuild, home };
}

// A strip: `height` squares tall, its biomes drawn from `biomes` (or all of it biome `only`).
// `footing: false` leaves the ladders out (the bare ground is the same either way).
export function makeStrip(seed, { height: SH = 4, biomes = BIOMES, only = null, footing = true } = {}) {
  if (typeof only === 'string') only = biomes.findIndex((b) => b.id === only);
  if (only === -1) throw new Error('no such biome');
  if (!HEIGHTS.includes(SH)) throw new Error('a strip is ' + HEIGHTS.join(', ') + ' squares tall, not ' + SH);
  const H = N * SH, roadArr = [], segs = [], infoM = new Map(), forceM = new Map(), gridM = new Map(), cutM = new Map(), baseM = new Map(), featM = new Map(), rawM = new Map(), floodM = new Map(), bareM = new Map(), stairM = new Map(), finM = new Map(), memo = new Map();
  const slot = (tag, i, span, make) => { const k = tag + i; let m = memo.get(k); if (!m) memo.set(k, m = { end: (i + 1) * span, v: make(i) }); return m.v; };

  // 1. the road: a floor height on every column line, a bounded walk of at most half a square a step
  const road = (k) => {
    // (never nearer the roof than HALL_MIN + 3 rows, so a hall always has its height)
    const start = H - 11, lo = Math.max(HALL_MIN + 3, H - 3 * N), hi = H - 3;
    if (k <= 0) return start;
    while (roadArr.length <= k) { const j = roadArr.length; roadArr.push(j ? Math.max(lo, Math.min(hi, roadArr[j - 1] + Math.round((h3(j, 0, seed + 5) * 2 - 1) * 7 * (biomes[biome(j)].relief ?? 1)))) : start); }
    return roadArr[k];
  };
  const roadY = (x) => { const k = Math.floor(x / N), u = (x - k * N + 0.5) / N; return road(k) + (road(k + 1) - road(k)) * u; };
  const floorAt = (x) => Math.ceil(roadY(x));   // the row of the road's floor in column x; you stand in the row above
  // 1 road air, 2 its floor, 0 neither
  const stamp = (x, y) => { const fl = roadY(x); return y < fl && y >= fl - 5 ? 1 : y >= fl && y < fl + 1 ? 2 : 0; };

  const biome = (k) => {
    if (only != null) return only;
    if (k < 0) k = 0;
    while (!segs.length || segs[segs.length - 1].end <= k) {
      const i = segs.length, start = i ? segs[i - 1].end : 0;
      let id = i ? Math.floor(h3(i, 2, seed + 7) * biomes.length) : 0;
      if (i && id === segs[i - 1].id) id = (id + 1) % biomes.length;
      segs.push({ id, end: start + 5 + Math.floor(h3(i, 1, seed + 7) * 5) });
    }
    for (let i = segs.length - 1; i >= 0; i--) if (i === 0 || segs[i - 1].end <= k) return segs[i].id;
    return 0;
  };

  // What a biome's own hooks are given of the strip (shared/biomes/README.md).
  const kit = {
    seed, H, N, roadY, floorAt, h: (a, c, salt) => h3(a, c, seed + 1000 + salt), noise: (x, y, salt) => vn(x, y, seed + 1000 + salt),
    event: (name, i, span, make) => slot('own:' + name + ':', i, span, make), biomeAt: (k) => biomes[biome(k)], road,
  };

  // 2. tiles
  const tileOf = (sx, sy) => {
    const d = (((sx - sy) % 4) + 4) % 4;
    return d === 0 ? { o: 'h', a: sx, b: sy } : d === 1 ? { o: 'h', a: sx - 1, b: sy } : d === 3 ? { o: 'v', a: sx, b: sy } : { o: 'v', a: sx, b: sy - 1 };
  };
  const id = (t) => t.o + t.a + ',' + t.b;
  const baseColour = (kind, x, y) => (kind === 'h'
    ? (y <= 0 || y >= SH ? 0 : pickColour(h3(x, y, seed + 29), FLOOR_ODDS))
    : (y < 0 || y >= SH ? 0 : pickColour(h3(x, y, seed + 11), SIDE_ODDS)));
  const edgesOf = (t) => {
    const out = [], e = (kind, x, y, side, off) => out.push({ kind, x, y, side, off, key: kind + x + ',' + y });
    if (t.o === 'h') {
      for (const i of [0, 1]) { e('h', t.a + i, t.b, 't', i * N); e('h', t.a + i, t.b + 1, 'b', i * N); }
      e('v', t.a, t.b, 'l', 0); e('v', t.a + 2, t.b, 'r', 0);
    } else {
      for (const i of [0, 1]) { e('v', t.a, t.b + i, 'l', i * N); e('v', t.a + 1, t.b + i, 'r', i * N); }
      e('h', t.a, t.b, 't', 0); e('h', t.a, t.b + 2, 'b', 0);
    }
    return out;
  };
  // where the road runs through a tile (its hubs go there), or which way the road lies
  const info = (t) => {
    const k = id(t);
    let inf = infoM.get(k);
    if (inf) return inf;
    const w = t.o === 'h' ? 2 * N : N, h = t.o === 'h' ? N : 2 * N, x0 = t.a * N, y0 = t.b * N, pts = [];
    for (let lx = 3; lx <= w - 4; lx++) { const ly = Math.round(roadY(x0 + lx)) - 3 - y0; if (ly >= 3 && ly <= h - 3) pts.push([lx, ly]); }
    inf = { w, h, x0, y0, a: t.a, hubs: pts.length ? [pts[Math.floor(pts.length * 0.25)], pts[Math.floor(pts.length * 0.75)]] : null, face: pts.length ? null : y0 + h / 2 > roadY(x0 + w / 2) ? 't' : 'b' };
    infoM.set(k, inf);
    return inf;
  };
  // A tile with a doorway that the road misses opens one on its road-facing side, so every open tile drains to the
  // road. Returns the key of the edge it forces open, or null.
  const forces = (t) => {
    const k = id(t);
    if (forceM.has(k)) return forceM.get(k);
    forceM.set(k, null);
    const inf = info(t);
    if (!inf.face) return null;
    const edges = edgesOf(t), facing = edges.filter((e) => e.side === inf.face && e.y > 0 && e.y < SH);
    if (!facing.length || facing.some((e) => baseColour(e.kind, e.x, e.y))) return null;
    const far = inf.face === 't' ? 'b' : 't';
    let has = edges.some((e) => baseColour(e.kind, e.x, e.y));
    if (!has) for (const e of edges) if (e.side === far && e.y > 0 && e.y < SH && forces(tileOf(e.x, far === 'b' ? e.y : e.y - 1)) === e.key) has = true;
    const out = has ? facing[Math.floor(h3(t.a, t.b, seed + 41) * facing.length)].key : null;
    forceM.set(k, out);
    return out;
  };
  const colour = (kind, x, y) => {
    const c = baseColour(kind, x, y);
    if (c || kind !== 'h' || y <= 0 || y >= SH) return c;
    const key = 'h' + x + ',' + y;
    return forces(tileOf(x, y)) === key || forces(tileOf(x, y - 1)) === key ? 2 : 0;
  };
  const gridOf = (t) => {
    const k = id(t);
    let g = gridM.get(k);
    if (!g) {
      const inf = info(t), edges = edgesOf(t).map((e) => ({ ...e, colour: colour(e.kind, e.x, e.y) }));
      g = drawTile(inf.w, inf.h, edges, inf.hubs, rng(Math.floor(h3(t.a, t.b, seed + 3) * 4294967296)), biomes[biome(t.a)]);
      g.a0 = t.a; gridM.set(k, g);
    }
    return g;
  };
  const tileCell = (x, y) => { const t = tileOf(Math.floor(x / N), Math.floor(y / N)), g = gridOf(t); return g[(y - t.b * N) * (t.o === 'h' ? 2 * N : N) + (x - t.a * N)]; };

  // 3. halls: one every HALL_SLOT squares, at least two squares wide, floored by the road
  const hall = (i) => slot('H', i, HALL_SLOT, () => {
    const w = 28 + Math.floor(h3(i, 1, seed + 50) * 17), x0 = i * HALL_SLOT * N + Math.floor(h3(i, 2, seed + 50) * (HALL_SLOT * N - w)), x1 = x0 + w;
    let fy = 0; for (let x = x0; x < x1; x++) fy = Math.max(fy, Math.ceil(roadY(x)));
    const mid = (x0 + x1) / 2, b = biomes[biome(Math.floor(mid / N))];
    // (a switchback wants height for its second leg, a station for its rail deck)
    const hh = Math.min(fy - 3, HALL_MIN + Math.floor(h3(i, 3, seed + 50) * Math.min(13, H * 0.3)) + (b.hall === 'switchback' ? 10 : b.hall === 'station' ? 5 : 0));
    return { i, x0, x1, fy, top: fy - hh, mid, type: b.hall, own: b.hallCell || null, ice: b.floor === 'ice', core: !!b.core, cy: floorAt(Math.floor(mid)) - 10 };
  });
  // A switchback's ramps: legs of one in two, two cells thick, from the road to the roof and back across. Where a leg
  // runs close over the one below (or over the road) it is a deck, so what climbs the lower one comes up through it.
  const ramp = (g, x, y, ry) => {
    const xa = g.x0 + 3, xb = g.x1 - 4, R = (xb - xa) >> 1;
    if (x < xa || x > xb) return -1;
    for (let j = 0, base = g.fy; base > g.top + 4; j++, base -= R) {
      const s = base - ((j & 1 ? xb - x : x - xa) >> 1);
      if (s < g.top + 3 || (y !== s && y !== s + 1)) continue;
      const under = j ? base + R - ((j & 1 ? x - xa : xb - x) >> 1) : Math.floor(ry);
      if (under - s < 6) return y === s ? DECK : -1;
      return ROCK;
    }
    return -1;
  };
  // (ry: the road's height in column x)
  const hallCell = (g, x, y, ry) => {
    if (x < g.x0 || x >= g.x1) return -1;
    if (g.own) return g.own(g, x, y, ry, kit);
    const t = g.type, lx = x - g.x0;
    if (t === 'bowl') {
      // a sinkhole open to the sky: flat in the middle, its sides cliffs up to the surface
      const u = Math.abs((x + 0.5 - g.mid) / ((g.x1 - g.x0) / 2));
      return y < Math.floor(ry) && (u < 0.6 || y < g.fy - ((g.fy - 1) * (u - 0.6)) / 0.4) ? AIR : -1;
    }
    if (y < g.top) return -1;
    if (t === 'lake') return y >= g.fy + 4 ? -1 : y > g.fy ? LIQUID : y === g.fy ? (g.ice ? ICE : LIQUID) : AIR;
    if (t === 'cistern') {
      // a basin of water under the road's bridge, on piers, with a grate catwalk overhead
      if (y >= g.fy + 7) return -1;
      if (y > Math.ceil(ry)) return lx % 10 < 2 && lx > 3 && g.x1 - x > 4 ? ROCK : y > g.fy ? LIQUID : AIR;
      if (y >= Math.floor(ry)) return AIR;
      return y === g.fy - 9 && y > g.top + 3 && (lx + 5) % 16 < 9 ? GRATE : AIR;
    }
    if (y >= Math.floor(ry)) return -1;
    if (t === 'dome') {
      if (((x - g.mid) / ((g.x1 - g.x0) / 2)) ** 2 + ((y - g.fy) / (g.fy - g.top)) ** 2 > 1) return -1;
      return g.core && Math.hypot(x + 0.5 - g.mid, y - g.cy) <= 2.7 ? STEEL : AIR;
    }
    if (t === 'pillars') {
      const n = Math.floor(lx / 14);   // columns three cells wide, 16 m of clear floor between
      return lx % 14 < 3 && lx > 3 && g.x1 - x > 5 && Math.abs(y - (g.top + 5 + h3(n, g.i, seed + 51) * (g.fy - g.top - 10))) >= 3.5 ? 1 : 0;
    }
    if (t === 'islands') return y < g.fy - 6 && y > g.top + 2 && vn(x * 0.16, y * 0.3, seed + 52) > 0.66 ? 1 : 0;
    if (t === 'tiers') return y > g.top + 3 && y < g.fy - 5 && (y - g.top) % 6 === 0 && h3(Math.floor(x / 5), y, seed + 53) < 0.6 ? DECK : AIR;
    if (t === 'belt') {
      // two steel galleries, staggered, eight cells of floor and four of gap; the belts run on them
      const lv = g.fy - y;
      return (lv === 7 || (lv === 13 && y > g.top + 3)) && lx > 2 && g.x1 - x > 3 && (lx + (lv === 7 ? 0 : 6)) % 12 < 8 ? STEEL : AIR;
    }
    if (t === 'station') {
      // a barrel vault over a rail deck that stops short of both ends, glass panes under the crown
      if (((x + 0.5 - g.mid) / ((g.x1 - g.x0) * 0.58)) ** 2 + ((y - g.fy) / (g.fy - g.top)) ** 2 > 1) return -1;
      if (y === g.fy - 11) return lx > 3 && g.x1 - x > 4 ? STEEL : AIR;
      return y === g.top + 2 && lx % 11 < 2 ? GLASS : AIR;
    }
    if (t === 'switchback') { const m = ramp(g, x, y, ry); return m < 0 ? AIR : m; }
    return 0;
  };

  // 4. set pieces: built things laid into the ground. Their walls replace rock only, so where a cave already ran
  // through, the wall is breached: a ruin, and never a blocked route. (A beam, a floor plate or a vault's own walls
  // are laid whatever they cross: none of them lies in the road.)
  const piece = (i) => slot('S', i, SET_SLOT, () => {
    if (h3(i, 0, seed + 60) > 0.82) return null;
    const cx = i * SET_SLOT * N + 22 + Math.floor(h3(i, 1, seed + 60) * (SET_SLOT * N - 44)), b = biomes[biome(Math.floor(cx / N))], list = b.sets, type = list[Math.floor(h3(i, 2, seed + 60) * list.length)];
    return { i, cx, fl: Math.round(roadY(cx)), type, own: b.pieces?.[type] || null };
  });
  const pieceCell = (p, x, y, cur) => {
    const dx = x - p.cx, fl = p.fl, wall = cur === ROCK ? STEEL : -1, ad = Math.abs(dx);
    if (ad > 23) return -1;
    if (p.own) return p.own(p, x, y, cur, kit);
    switch (p.type) {
      case 'bunker':
        if (dx < -9 || dx > 9 || y < fl - 10 || y > fl) return -1;
        if (y === fl - 10) return Math.abs(dx - 4) < 2 ? 0 : wall;
        if (dx === -9 || dx === 9 || y === fl) return wall;
        return y === fl - 5 && dx < 5 ? DECK : AIR;
      case 'tower': {
        const top = Math.max(3, fl - 25);
        if (dx < -4 || dx > 3 || y < top || y >= fl) return -1;
        if (dx === -4 || dx === 3) return cur === ROCK ? STEEL : SCAFFOLD;
        const lvl = Math.floor((fl - y) / 6);
        return (fl - y) % 6 === 0 && (lvl & 1 ? dx > -2 : dx < 1) ? DECK : AIR;
      }
      case 'main': {
        const py = fl - 10;
        if (dx >= -2 && dx <= 1 && y > py + 2 && y < fl) return 0;
        if (dx < -22 || dx > 22 || y < py - 3 || y > py + 3 || py < 6) return -1;
        if (y === py - 3 || y === py + 3) return (dx + 110) % 9 < 3 ? (cur === ROCK ? AIR : -1) : STEEL;
        return 0;
      }
      case 'tank': {
        const d = Math.hypot(dx, y - (fl - 8));
        return d <= 6.5 ? 0 : d <= 8 ? wall : -1;
      }
      case 'crane': {
        // a bay under a steel beam on two legs; the ball hangs from the beam (features)
        const top = fl - 13;
        if (ad > 10 || y < top || y >= fl || top < 4) return -1;
        if (y === top) return STEEL;
        if (ad === 10) return cur === ROCK ? STEEL : SCAFFOLD;
        return AIR;
      }
      case 'lift': {
        // a clear shaft four cells wide, up as far as thirty rows; the platform is a feature
        const top = Math.max(3, fl - 30);
        if (dx < -3 || dx > 2 || y < top || y >= fl) return -1;
        return dx === -3 || dx === 2 || y === top ? wall : AIR;
      }
      case 'control': {
        // a room on a floor plate over the road, a hatch in the plate, a window at each end
        const f = fl - 7, top = fl - 12;
        if (ad > 6 || y < top || y > f || top < 3) return -1;
        if (y === f) return dx === 0 || dx === 1 ? DECK : STEEL;
        if (y === top) return wall;
        if (ad === 6) return y >= f - 2 ? GLASS : wall;
        return AIR;
      }
      case 'silo': {
        // a tall bin narrowing to a chute over the road
        const top = Math.max(3, fl - 23), hw = y >= fl - 8 ? 1 : y === fl - 9 ? 2 : 3;
        if (ad > 4 || y < top || y >= fl) return -1;
        if (y === top) return wall;
        return ad <= hw ? AIR : ad === hw + 1 && y < fl - 5 ? wall : -1;
      }
      case 'subway': {
        // a car left on a ledge over the road: floor and roof plates, a windscreen over the open door at each end
        const f = fl - 8, top = fl - 13;
        if (top < 3) return -1;
        if ((dx === 0 || dx === 1) && y > f && y < fl) return AIR;
        if (ad > 9 || y < top || y > f) return -1;
        if (y === f) return dx === 0 || dx === 1 ? DECK : STEEL;
        if (y === top) return STEEL;
        return ad === 9 && y <= top + 2 ? GLASS : AIR;
      }
      case 'wreck': {
        // a hull keel down on the road: a shell of plate, a main deck across the top, a lower deck, a mast
        const dk = fl - 10;
        if (dk < 4) return -1;
        if (dx === 2 && y < dk && y >= dk - 8) return open(cur) ? SCAFFOLD : -1;
        if (y < dk || y > fl) return -1;
        if (y === dk) return ad <= 13 ? DECK : -1;
        const half = 14 * Math.sqrt(Math.max(0, 1 - ((y - dk) / 10.5) ** 2));
        if (ad <= half - 1 && y < fl) return y === dk + 5 && dx < 4 ? DECK : AIR;
        return ad <= half + 0.5 ? wall : -1;
      }
      case 'drill': {
        // the bore a drill came down, and its head, jammed in the roof of the road
        if (fl < 28) return -1;
        if (Math.hypot(dx, y - (fl - 9)) <= 2.7) return STEEL;
        if (dx < -16 || dx > -3) return -1;
        const yl = fl - 24 + ((dx + 16) * 15) / 16;
        if (Math.abs(y - yl) <= 2.6 || (dx >= -5 && y > yl && y < fl)) return AIR;
        return Math.abs(y - yl) <= 3.6 && cur === ROCK && (dx + 16) % 5 === 0 ? STEEL : -1;
      }
      case 'vault': {
        // walls two cells thick and whole, one door: a hatch in the floor over a shaft down to the road
        const f = fl - 11, top = fl - 20;
        if (top < 3) return -1;
        if (ad <= 1 && y >= f - 1 && y < fl) return y === f - 1 ? DECK : AIR;
        if (ad > 8 || y < top || y > f) return -1;
        return ad >= 7 || y <= top + 1 || y >= f - 1 ? STEEL : AIR;
      }
    }
    return -1;
  };

  // 5. cutters: run across everything already there, each on its own slot so they are events, not texture.
  //   borehole   a lined shaft the whole height, decks down it
  //   fault      a ragged crack the whole height
  //   viaduct    a level deck for a few squares: steel where it is cut through rock, a deck where it crosses open air
  //   lava tube  a long round tunnel across four to seven squares, on a gentle slope
  //   crater     a bowl blasted out of the top (open to the sky where there is one), a blast vent down to the road
  //   wedge      a diagonal crack prised open: the wedge itself (ice, or packed earth) a vein in the rock above it
  //   collapse   a broken dome over the road, a ledge across it heaped with rubble, some of it CRUMBLE
  //   flood line (wetAt, below) a few squares where the liquid of a flooded biome stands right up under the road
  const bore = (i) => slot('B', i, BORE_SLOT, () => ({ x: i * BORE_SLOT * N + 24 + Math.floor(h3(i, 1, seed + 61) * (BORE_SLOT * N - 48)), s: (h3(i, 2, seed + 61) - 0.5) * 0.4 }));
  const fault = (i) => slot('F', i, FAULT_SLOT + 6, () => ({ x: (i * FAULT_SLOT + 5) * N + Math.floor(h3(i, 1, seed + 62) * 40), dir: h3(i, 2, seed + 62) < 0.5 ? -1 : 1 }));
  const duct = (i) => slot('D', i, DUCT_SLOT + 8, () => {
    const ks = i * DUCT_SLOT + Math.floor(h3(i, 1, seed + 63) * 4), len = 3 + Math.floor(h3(i, 2, seed + 63) * 3);
    return { x0: ks * N, x1: (ks + len) * N, y: Math.max(8, road(ks) - 9 - Math.floor(h3(i, 3, seed + 63) * 8)), fl: road(ks) };
  });
  const tube = (i) => slot('T', i, TUBE_SLOT, () => {
    const len = (4 + Math.floor(h3(i, 2, seed + 64) * 4)) * N, x0 = i * TUBE_SLOT * N + Math.floor(h3(i, 1, seed + 64) * (TUBE_SLOT * N - len));
    return { i, x0, x1: x0 + len, y: 9 + Math.floor(h3(i, 3, seed + 64) * (H - 22)), s: (h3(i, 4, seed + 64) - 0.5) * 0.24, r: 2.6 + h3(i, 5, seed + 64) * 0.8 };
  });
  const tubeY = (t, x) => Math.max(6, Math.min(H - 7, t.y + (x - t.x0) * t.s + (vn(x * 0.07, t.i, seed + 64) - 0.5) * 3));
  const crater = (i) => slot('C', i, CRATER_SLOT, () => {
    const r = 9 + Math.floor(h3(i, 2, seed + 65) * 6), cx = i * CRATER_SLOT * N + r + 2 + Math.floor(h3(i, 1, seed + 65) * (CRATER_SLOT * N - 2 * r - 4));
    let top = H; for (let k = Math.floor((cx - r) / N); k <= Math.floor((cx + r) / N) + 1; k++) top = Math.min(top, road(k));
    return { cx, r, d: Math.min(top - 9, 8 + Math.floor(h3(i, 3, seed + 65) * H * 0.3)) };
  });
  const wedge = (i) => slot('W', i, WEDGE_SLOT, () => (h3(i, 0, seed + 66) > 0.6 ? null : {
    x: i * WEDGE_SLOT * N + 22 + Math.floor(h3(i, 1, seed + 66) * (WEDGE_SLOT * N - 44)), y: 2 + Math.floor(h3(i, 2, seed + 66) * (H - 26)),
    len: 14 + Math.floor(h3(i, 3, seed + 66) * 9), lean: (h3(i, 4, seed + 66) < 0.5 ? -1 : 1) * (0.45 + h3(i, 5, seed + 66) * 0.4),
  }));
  const fall = (i) => slot('K', i, FALL_SLOT, () => {
    if (h3(i, 0, seed + 67) > 0.7) return null;
    const cx = i * FALL_SLOT * N + 12 + Math.floor(h3(i, 1, seed + 67) * (FALL_SLOT * N - 24));
    return { cx, y: floorAt(cx) - 6, r: 7 + Math.floor(h3(i, 2, seed + 67) * 3), side: h3(i, 3, seed + 67) < 0.5 ? -1 : 1, hc: 4 + Math.floor(h3(i, 4, seed + 67) * 2) };
  });
  const wetline = (i) => slot('L', i, FLOOD_SLOT, () => {
    const k0 = i * FLOOD_SLOT + Math.floor(h3(i, 1, seed + 69) * 6), k1 = k0 + 3 + Math.floor(h3(i, 2, seed + 69) * 3);
    let y = 0; for (let k = k0; k <= k1; k++) y = Math.max(y, road(k));
    return { k0, k1, y: y + 1 };
  });
  // The row from which open cells in square k are liquid: always under the road's floor, so the road is a bridge or a
  // causeway over it and never a ford. H where the biome is dry.
  const wetAt = (k) => {
    if (!biomes[biome(k)].flood) return H;
    const own = Math.max(H - 8, Math.max(road(k), road(k + 1)) + 1), w = wetline(Math.floor(k / FLOOD_SLOT));
    return k >= w.k0 && k < w.k1 ? Math.min(own, w.y) : own;
  };
  // What square k is cut from: its biome and every slot that reaches it, looked up once for the square.
  const cuts = (k, name) => { const list = biomes[biome(k)].cutters; return !list || list.includes(name); };
  const ctx = (k) => ({
    k, b: biomes[biome(k)], hall: hall(Math.floor(k / HALL_SLOT)), piece: piece(Math.floor(k / SET_SLOT)), bore: cuts(k, 'bore') ? bore(Math.floor(k / BORE_SLOT)) : null,
    fault: cuts(k, 'fault') ? fault(Math.floor((k - 5) / FAULT_SLOT)) : null, duct: cuts(k, 'duct') ? duct(Math.floor(k / DUCT_SLOT)) : null, tube: cuts(k, 'tube') ? tube(Math.floor(k / TUBE_SLOT)) : null,
    crater: cuts(k, 'crater') ? crater(Math.floor(k / CRATER_SLOT)) : null, wedge: cuts(k, 'wedge') ? wedge(Math.floor(k / WEDGE_SLOT)) : null, fall: cuts(k, 'fall') ? fall(Math.floor(k / FALL_SLOT)) : null, wet: wetAt(k),
  });
  const cut = (x, y, cur, c, ry) => {
    const b = c.bore, bd = b ? x - (b.x + (y - H / 2) * b.s) : 99;
    if (bd >= -3 && bd < 3) return y % 7 === 3 && ((Math.floor(y / 7) & 1) ? bd < 0 : bd >= 0) ? DECK : AIR;
    if (bd >= -4 && bd < 4 && cur === ROCK && y % 6 < 4) return STEEL;
    const f = c.fault, fx = f ? x - (f.x + f.dir * (y - H / 2) * 0.7) : 99;
    if (fx > -4.3 && fx < 4.3 && Math.abs(fx - (vn(y * 0.2, f.x, seed + 62) - 0.5) * 4) < 2.2) return 0;
    const d = c.duct;
    if (d && x >= d.x0 && x < d.x1) { if (y === d.y) return cur === ROCK ? STEEL : DECK; if (y < d.y && y >= d.y - 5) return 0; }
    if (d && x >= d.x0 + 2 && x < d.x0 + 6 && y > d.y && y < d.fl) return 0;   // the stair down from the viaduct to the road
    const t = c.tube;
    if (t && x >= t.x0 && x < t.x1 && Math.abs(y - c.ty) <= t.r * Math.min(1, (x - t.x0 + 1) / 3, (t.x1 - x) / 3)) return AIR;
    const cr = c.crater, u = cr ? (x - cr.cx) / cr.r : 9;
    if (u > -1 && u < 1 && (y < cr.d * (1 - u * u) + c.cj || (x >= cr.cx - 1 && x <= cr.cx + 1 && y < ry))) return AIR;
    const w = c.wedge;
    if (w && y >= w.y && y < w.y + w.len) {
      const tt = (y - w.y) / w.len;
      if (Math.abs(x - (w.x + w.lean * (y - w.y))) <= 2.4 * (1 - tt) + 0.5) return tt >= 0.3 ? AIR : cur === ROCK ? (c.b.floor === 'ice' ? ICE : SOFT) : cur;
    }
    const k = c.fall;
    if (k && y <= k.y && Math.abs(x - k.cx) <= k.r + 1) {
      const dx = x - k.cx;
      if (Math.hypot(dx, y - k.y) <= k.r + (h3(x, y >> 1, seed + 67) - 0.5) * 1.6) {
        if (dx * k.side >= k.r - 4) return AIR;   // the way up past the ledge
        if (y === k.y) return ROCK;
        return k.y - y <= k.hc - Math.abs(dx + k.side * 2) / 1.3 ? (h3(x, y, seed + 68) < 0.3 ? CRUMBLE : ROCK) : AIR;
      }
    }
    return cur;
  };

  // One cell before dressing and repair. c is ctx() of its square with this column's own numbers set on it (ry the
  // road's height, sf the sky's floor, ty and cj the lava tube's and the crater's lines); T is the tile it lies in.
  const raw = (x, y, c, T) => {
    const b = c.b, ry = c.ry;
    if (y >= H - 1) return ROCK;
    if (y < 1) return b.sky ? AIR : ROCK;
    const s = y < ry && y >= ry - 5 ? 1 : y >= ry && y < ry + 1 ? 2 : 0;   // 1 road air, 2 its floor
    if (s === 1) return c.hall.type === 'switchback' && y >= c.hall.top && x >= c.hall.x0 && x < c.hall.x1 && ramp(c.hall, x, y, ry) === DECK ? DECK : AIR;
    let m = T[0][(y - T[3]) * T[1] + x - T[2]];
    const hm = hallCell(c.hall, x, y, ry); if (hm >= 0) m = hm;
    if (c.piece) { const pm = pieceCell(c.piece, x, y, m); if (pm >= 0) m = pm; }
    m = cut(x, y, m, c, ry);
    if (b.cut) m = b.cut(x, y, m, c, kit);
    if (b.sky && !b.cut && y < c.sf) m = y > 4 && y < c.sf - 6 && vn(x * 0.1, y * 0.22, seed + 71) > 0.7 ? 1 : 0;
    if (m === AIR && y >= c.wet) m = LIQUID;
    if (m === LIQUID && !b.liquid) m = AIR;
    // where the road crosses open air it is a bridge one cell thick; its floor is never something that breaks
    if (s === 2) { if (open(m)) m = DECK; else if (m === CRUMBLE || m === GLASS || m === BOUNCE) m = ROCK; }
    return m;
  };
  const cutCol = (k) => {
    let col = cutM.get(k);
    if (col) return col;
    col = new Uint8Array(N * H);
    const c = ctx(k), tiles = [];
    for (let sy = 0; sy < SH; sy++) { const t = tileOf(k, sy); tiles.push([gridOf(t), t.o === 'h' ? 2 * N : N, t.a * N, t.b * N]); }
    for (let x = k * N; x < (k + 1) * N; x++) {
      c.ry = roadY(x);
      c.sf = c.b.sky ? H * 0.34 + (vn(x * 0.045, 0.5, seed + 70) - 0.5) * H * 0.36 : 0;
      c.ty = c.tube && x >= c.tube.x0 && x < c.tube.x1 ? tubeY(c.tube, x) : 0;
      c.cj = c.crater && Math.abs(x - c.crater.cx) < c.crater.r ? (vn(x * 0.3, 3, seed + 65) - 0.5) * 2 : 0;
      for (let y = 0; y < H; y++) col[y * N + x - k * N] = raw(x, y, c, tiles[(y / N) | 0]);
    }
    cutM.set(k, col);
    return col;
  };
  // ... and the specks gone: a bit of rock of SPECK cells or fewer with air all round it (where two of the layers above
  // just miss each other) is air.
  const SPECK = 3;
  // ... and the liquid under the road held in: open ground beside it is a bank, down to the bed, and open ground under
  // it is the bed. Over the road a biome's own `dress` lets what is not held run out; one that `drains` does so under it
  // too, and keeps its tunnels open. Where one biome gives way to the next there is no bank (it would shut the way
  // through): the liquid thins out there, as it is drawn (public/js/render/liquidshape.js).
  const bank = (k, col, at) => {
    const L = biome(k - 1) === biome(k), R = biome(k + 1) === biome(k), X0 = k * N;
    for (let x = 0; x < N; x++) {
      let down = false;
      for (let y = floorAt(X0 + x) + 1; y < H - 1; y++) {
        const m = at(x, y);
        if (!pass(m)) { down = false; continue; }
        if (m === LIQUID) { if (down) col[y * N + x] = ROCK; continue; }
        down = (x > 0 || L) && at(x - 1, y) === LIQUID || (x < N - 1 || R) && at(x + 1, y) === LIQUID;
        if (down || at(x, y - 1) === LIQUID) col[y * N + x] = ROCK;
      }
    }
  };
  const baseCol = (k) => {
    let col = baseM.get(k);
    if (col) return col;
    const cut = cutCol(k), L = cutCol(k - 1), R = cutCol(k + 1);
    const at = (x, y) => (y < 0 || y >= H ? ROCK : x < 0 ? L[y * N + x + N] : x >= N ? R[y * N + x - N] : cut[y * N + x]);
    col = Uint8Array.from(cut);
    for (let y = 1; y < H - 1; y++) for (let x = 0; x < N; x++) {
      if (cut[y * N + x] !== ROCK) continue;
      const bit = [[x, y]];
      let speck = true;
      for (let i = 0; i < bit.length && speck; i++) for (let d = 0; d < 9 && speck; d++) {
        const nx = bit[i][0] + (d % 3) - 1, ny = bit[i][1] + Math.floor(d / 3) - 1, m = at(nx, ny);
        if (m === AIR || bit.some((q) => q[0] === nx && q[1] === ny)) continue;
        if (m !== ROCK || bit.length >= SPECK) speck = false; else bit.push([nx, ny]);
      }
      if (speck) col[y * N + x] = AIR;
    }
    if (biomes[biome(k)].liquid && !biomes[biome(k)].drains) bank(k, col, at);
    baseM.set(k, col);
    return col;
  };
  // 6. dress: what the ground is made of, from the biome. Solid stays solid and open stays open, so the ways through
  // are unchanged. On the road's own floor only ice and soft ground are laid, and only where it runs level (the
  // one-in-two ramps of shared/cavern.js are cut from rock).
  //   floor   'ice' or 'soft': floors are topped with it, in stretches
  //   pools   hollows: a dip in a floor off the road, at most eight cells across and walled at both ends, holds
  //           one row of liquid
  //   frag    'crumble' or 'glass': rock one cell thick with air over and under it, some of it, off the road
  //   bounce  a cell of floor at the foot of a wall five rows high or more, here and there, is a BOUNCE cap
  // No square keeps more than FRAG_MAX cells of CRUMBLE and GLASS together, wherever they came from.
  const rawCol = (k) => {
    let c = rawM.get(k);
    if (c) return c;
    const base = baseCol(k), b = biomes[biome(k)], X0 = k * N;
    c = Uint8Array.from(base);
    if (b.floor || b.pools || b.frag || b.bounce || b.dress) {
      const L = baseCol(k - 1), R = baseCol(k + 1);
      const at = (x, y) => (x < X0 ? L[y * N + x - X0 + N] : x >= X0 + N ? R[y * N + x - X0 - N] : base[y * N + x - X0]);
      const lvl = (x, y) => at(x, y) === ROCK && at(x, y - 1) === AIR;
      const top = b.floor === 'ice' ? ICE : SOFT, frag = b.frag === 'glass' ? GLASS : CRUMBLE;
      for (let x = X0; x < X0 + N; x++) {
        const fl = floorAt(x);
        for (let y = 2; y < H - 1; y++) {
          if (base[y * N + x - X0] !== ROCK || base[(y - 1) * N + x - X0] !== AIR) continue;
          const onRoad = y === fl;
          if (b.floor && (onRoad ? lvl(x - 1, y) && lvl(x + 1, y) && lvl(x - 2, y) && lvl(x + 2, y) : true) && vn(x * 0.11, (y >> 2) * 1.7, seed + 81) < b.cover) c[y * N + x - X0] = top;
          if (onRoad || y - 1 >= fl - 5 && y - 1 < fl) continue;
          if (b.pools) {
            // the air cell over this floor: is it in a dip?
            const dip = (i) => at(i, y - 1) === AIR && solid(at(i, y)) && !(y - 1 >= floorAt(i) - 5 && y - 1 <= floorAt(i));
            let xa = x, xb = x;
            while (x - xa < 8 && dip(xa - 1)) xa--;
            while (xb - xa < 8 && dip(xb + 1)) xb++;
            if (xb - xa < 8 && solid(at(xa - 1, y - 1)) && solid(at(xb + 1, y - 1)) && h3(xa, y, seed + 84) < b.pools) c[(y - 1) * N + x - X0] = LIQUID;
          }
          if (b.frag && open(base[(y + 1) * N + x - X0]) && h3(x, y, seed + 82) < 0.3) { c[y * N + x - X0] = frag; continue; }
          if (b.bounce && h3(x >> 1, y, seed + 85) < 0.7) for (const d of [-1, 1, -2, 2]) {
            if (!solid(at(x + d, y - 1))) continue;
            let t = y - 2;
            while (t > 1 && y - t <= 16 && solid(at(x + d, t)) && at(x, t) === AIR) t--;
            if (y - t >= 6 && y - t <= 16 && at(x + d, t) === AIR && at(x, t) === AIR && at(x, t - 1) === AIR) { c[y * N + x - X0] = BOUNCE; break; }
          }
        }
      }
      // the biome's own: it may change what a cell is made of, never whether a body can pass it
      if (b.dress) b.dress({
        k, X0, at, wet: wetAt(k), get: (x, y) => c[y * N + x - X0],
        set: (x, y, m) => {
          if (x < X0 || x >= X0 + N || y < 1 || y >= H - 1) return false;
          const p = y * N + x - X0, onRoad = y === floorAt(x);
          if (pass(m) !== pass(c[p]) || (m === LIQUID && !b.liquid) || m === DECK || c[p] === DECK) return false;
          if (onRoad && (m === CRUMBLE || m === GLASS || m === BOUNCE) || y < floorAt(x) && y >= floorAt(x) - 5) return false;
          c[p] = m;
          return true;
        },
      }, kit);
    }
    for (let i = 0, n = 0, off = (((k * 131) % (N * H)) + N * H) % (N * H); i < N * H; i++) {
      const p = (i * 577 + off) % (N * H);
      if ((c[p] === CRUMBLE || c[p] === GLASS) && ++n > FRAG_MAX) c[p] = c[p] === GLASS ? STEEL : ROCK;
    }
    rawM.set(k, c);
    return c;
  };
  // 7. repair. From the road in each square, a flood runs through everything passable within REACH squares either
  // side. What some flood reaches is kept; the rest is filled back in. Because a kept cell's whole way to the road
  // lies inside the one flood that found it, every cell on that way is kept too: nothing kept is ever cut off by a
  // neighbour's repair, whichever columns are built first.
  const W = (2 * REACH + 1) * N;
  const floodFrom = (c) => {
    let seen = floodM.get(c);
    if (seen) return seen;
    const g = new Uint8Array(W * H), q = [];
    seen = new Uint8Array(W * H);
    for (let j = 0; j <= 2 * REACH; j++) { const rc = rawCol(c - REACH + j); for (let y = 0; y < H; y++) for (let x = 0; x < N; x++) g[y * W + j * N + x] = rc[y * N + x]; }
    for (let x = REACH * N; x < (REACH + 1) * N; x++) { const p = (floorAt((c - REACH) * N + x) - 1) * W + x; if (pass(g[p])) { seen[p] = 1; q.push(p); } }
    while (q.length) {
      const p = q.pop(), x = p % W, y = (p - x) / W;
      if (x > 0 && !seen[p - 1] && pass(g[p - 1])) { seen[p - 1] = 1; q.push(p - 1); }
      if (x < W - 1 && !seen[p + 1] && pass(g[p + 1])) { seen[p + 1] = 1; q.push(p + 1); }
      if (y > 0 && !seen[p - W] && pass(g[p - W])) { seen[p - W] = 1; q.push(p - W); }
      if (y < H - 1 && !seen[p + W] && pass(g[p + W])) { seen[p + W] = 1; q.push(p + W); }
    }
    floodM.set(c, seen);
    return seen;
  };
  // One square-wide column after repair, before any footing is hung in it.
  const bare = (k) => {
    let c = bareM.get(k);
    if (c) return c;
    const rc = rawCol(k);
    c = new Uint8Array(N * H);
    const keep = new Uint8Array(N * H);
    for (let j = k - REACH; j <= k + REACH; j++) {
      const seen = floodFrom(j), off = (k - j + REACH) * N;
      for (let y = 0; y < H; y++) for (let x = 0; x < N; x++) if (seen[y * W + off + x]) keep[y * N + x] = 1;
    }
    let filled = 0;
    for (let p = 0; p < N * H; p++) { if (pass(rc[p]) && !keep[p]) { c[p] = ROCK; filled++; } else c[p] = rc[p]; }
    c.filled = filled;
    bareM.set(k, c);
    return c;
  };
  const bareAt = (x, y) => { const k = Math.floor(x / N); return y < 0 || y >= H ? ROCK : bare(k)[y * N + x - k * N]; };

  // 8. footing: a few ladders, so a body on foot is not held to the road. For each square, the ground two squares
  // either side is walked as a body on foot would (footWalk, above), and "home" is everywhere it can get to from
  // the road and back again. A ladder is a stack of two-cell decks three rows apart, climbed by jumping up through
  // them; it may be hung in this square where it would join a place that is home to one that is not, 4 to
  // STAIR_MAX rows apart. The shortest are tried first, one is kept only if it brings STAIR_WORTH places to stand
  // home, and a square keeps STAIR_EACH at most (one more where it is tall): small shelves and far corners are left to the flyers, and wheels
  // keep to the road. Rungs only ever replace air. In a biome that bounces, a climb of six rows or more off plain
  // rock that is not the road gets a BOUNCE cap in the floor at its foot instead of rungs. A square's footing comes
  // from the bare ground alone, never from another square's, so it is the same whatever is built first.
  const FR = 2, WF = (2 * FR + 1) * N;
  const walkable = (m) => (m === DECK ? 2 : open(m) ? 0 : m === BOUNCE ? 3 : 1);
  const stairs = (c) => {
    let out = stairM.get(c);
    if (out) return out;
    out = [];
    out.hung = 0;
    stairM.set(c, out);
    if (!footing) return out;
    const X0 = (c - FR) * N, g = new Uint8Array(WF * H), bouncy = !!biomes[biome(c)].bounce;
    for (let j = 0; j <= 2 * FR; j++) { const col = bare(c - FR + j); for (let y = 0; y < H; y++) for (let x = 0; x < N; x++) g[y * WF + j * N + x] = walkable(col[y * N + x]); }
    const fw = footWalk(WF, H, g, (x) => floorAt(X0 + x) - 1);
    fw.rebuild(0, WF - 1);
    let home = fw.home();
    // every ladder that could be hung from a place to stand in this square: [rise, x, y]
    const cands = [];
    for (let x = FR * N; x < (FR + 1) * N; x++) for (let y = 5; y < H - 1; y++) {
      if (!fw.node[y * WF + x]) continue;
      for (let t = y - 1; t >= Math.max(2, y - STAIR_MAX) && fw.free(x, t); t--) {
        if (y - t < 4) continue;
        const a = home.mask[y * WF + x];
        let joins = false;
        for (const o of [0, 2, -2, 1, -1]) { const p = t * WF + x + o; if (x + o >= 0 && x + o < WF - 1 && fw.node[p] && home.mask[p] !== a) joins = true; }
        if (joins) cands.push([y - t, x, y]);
      }
    }
    cands.sort((p, q) => p[0] - q[0] || q[2] - p[2] || p[1] - q[1]);
    const spurned = [];
    let tries = 0;
    for (const [rise, x, y] of cands) {
      if (tries >= STAIR_TRIES) break;
      if (spurned.some(([sx, sy]) => Math.abs(sx - x) <= 3 && Math.abs(sy - y) <= 3)) continue;
      const cap = bouncy && rise >= 6 && y + 1 < H - 1 && [x, x + 1].every((cx) => bareAt(X0 + cx, y + 1) === ROCK && floorAt(X0 + cx) !== y + 1);
      const rungs = [];
      let ok = true;
      if (cap) rungs.push((y + 1) * WF + x, (y + 1) * WF + x + 1);
      else for (let i = 1; i <= Math.ceil(rise / 3) - 1 && ok; i++) for (const cx of [x, x + 1]) { const p = (y - 3 * i + 1) * WF + cx; ok = g[p] === 0; rungs.push(p); }
      if (!ok || !rungs.length) continue;
      tries++;
      for (const p of rungs) g[p] = cap ? 3 : 2;
      fw.rebuild(x - 8, x + 9);
      const now = fw.home();
      if (now.count - home.count >= STAIR_WORTH) {
        home = now;
        for (const p of rungs) out.push([X0 + (p % WF), Math.floor(p / WF), cap ? BOUNCE : DECK]);
        if (++out.hung >= STAIR_EACH + (SH >= STAIR_TALL ? 1 : 0)) break;
      } else { for (const p of rungs) g[p] = cap ? 1 : 0; fw.rebuild(x - 8, x + 9); spurned.push([x, y]); }
    }
    return out;
  };
  // One finished square-wide column of the strip: N * H cells, row by row. `filled` counts what repair took back,
  // `decks` the cells of rung hung in it, `caps` the cells of bounce cap set in its floors.
  const column = (k) => {
    let c = finM.get(k);
    if (c) return c;
    const b = bare(k);
    c = Uint8Array.from(b);
    c.filled = b.filled; c.decks = 0; c.caps = 0;
    for (let j = k - 1; j <= k + 1; j++) for (const [x, y, m] of stairs(j)) {
      const p = y * N + x - k * N;
      if (x < k * N || x >= (k + 1) * N || c[p] !== (m === BOUNCE ? ROCK : AIR)) continue;
      c[p] = m;
      if (m === BOUNCE) c.caps++; else c.decks++;
    }
    finM.set(k, c);
    return c;
  };
  // Steam vents in the squares [k0, k0 + cols), as shared/maps.js spawns them ({ x, y, h, phase }, metres from the
  // strip's start). They throw a body up, which a flyer does not thank you for, so they are rare: at most one in
  // VENT_SLOT squares, only in a biome that has steam (`vents`), only on bare road rock under a tall clear space.
  const vent = (i) => slot('V', i, VENT_SLOT, () => {
    const x0 = i * VENT_SLOT * N, from = Math.floor(h3(i, 1, seed + 90) * VENT_SLOT * N);
    if (h3(i, 2, seed + 90) >= (biomes[biome(i * VENT_SLOT)].vents || 0)) return null;
    for (let j = 0; j < VENT_SLOT * N; j++) {
      const x = x0 + ((from + j) % (VENT_SLOT * N)), fl = floorAt(x);
      if (!biomes[biome(Math.floor(x / N))].vents || floorAt(x - 1) !== fl || floorAt(x + 1) !== fl) continue;
      const m = cell(x, fl);
      if (m !== ROCK && m !== STEEL) continue;
      let clear = 0;
      while (clear < 24 && fl - 1 - clear > 0 && cell(x, fl - 1 - clear) === AIR) clear++;
      if (clear < VENT_CLEAR) continue;
      return { x: +((x + 0.5) * CELL).toFixed(2), y: +(fl * CELL).toFixed(2), h: +((clear - 3) * CELL * 0.85).toFixed(1), phase: +(h3(i, 3, seed + 90) * 3).toFixed(1) };
    }
    return null;
  });
  const vents = (k0, cols) => {
    const out = [];
    for (let i = Math.floor(k0 / VENT_SLOT); i * VENT_SLOT < k0 + cols; i++) { const v = vent(i); if (v && v.x >= k0 * N * CELL && v.x < (k0 + cols) * N * CELL) out.push(v); }
    return out;
  };
  const cell = (x, y) => { const k = Math.floor(x / N); return y < 0 ? (biomes[biome(k)].sky ? AIR : ROCK) : y >= H ? ROCK : column(k)[y * N + x - k * N]; };

  // What stands in square k, read off its finished cells: an array of things in metres (x from the strip's start, y
  // down), each one of
  //   { type: 'prop', kind, x, y }                     loose furniture; y is the floor it stands on
  //   { type: 'vent', x, y, h, phase }                 a steam vent in the road (vents(), above)
  //   { type: 'belt', x0, x1, y, speed }               a conveyor along a level floor; speed in m/s, signed (+ is right)
  //   { type: 'press', x, y, h, period, phase }        hangs from the ceiling at y over a gap h tall
  //   { type: 'door', x, y, h, period, phase }         x, y the middle of its sill; shuts a gap h tall
  //   { type: 'laser', x, y, len, dir, period, phase } from x, y for len metres; dir is always 'down'
  //   { type: 'fan', x, y, w, h, dir }                 x, y the bottom middle of the w by h space it blows through; dir 'up', 'left', 'right'
  //   { type: 'gravlift', x, y, w, h }                 x, y the bottom middle of a clear shaft
  //   { type: 'lift', x, y0, y1, period }              a platform whose top travels between y0 (up) and y1 (the floor at its foot)
  //   { type: 'pad', x, y, dir }                       a launch pad in a floor; dir is always 'up'
  //   { type: 'spinner', x, y }                        its hub, with 4.5 m clear all round
  //   { type: 'ball', x, y, links }                    a wrecking ball; x, y where its chain hangs from, links of about a metre
  //   { type: 'hopper', x, y }                         under a ceiling at y, clear below
  //   { type: 'incinerator', x, y, w, h }              x, y the bottom middle of the space it burns
  //   { type: 'railcar', x0, x1, y, period }           runs a station's rail deck; y the top of the deck
  // A biome's `machines` and `props` say which it has. Everything but a vent and a lift shaft's own lift keeps wholly
  // clear of the road (its floor, its five rows of headroom and a row over them), and props stand on floors that are
  // not the road's. A door or a press is only set where both sides of it can still be reached from the road without
  // going through it. About one to three props a square and a machine every square or two.
  const M = (cells) => +(cells * CELL).toFixed(2);
  const features = (k) => {
    let out = featM.get(k);
    if (out) return out;
    out = [];
    featM.set(k, out);
    const b = biomes[biome(k)], x0 = k * N, col = column(k), u = (i) => h3(k, i, seed + 110);
    const at = (x, y) => (y >= 0 && y < H && x >= x0 && x < x0 + N ? col[y * N + x - x0] : cell(x, y));
    const clear = (xa, ya, xb, yb) => { for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) if (at(x, y) !== AIR) return false; return true; };
    const offRoad = (xa, ya, xb, yb) => { for (let x = xa; x <= xb; x++) { const fl = floorAt(x); if (yb >= fl - 6 && ya <= fl) return false; } return true; };
    const used = [];
    const apart = (x, y) => !used.some(([ux, uy]) => Math.abs(ux - x) < 4 && Math.abs(uy - y) < 6);
    const put = (f, x, y) => { out.push(f); used.push([x, y]); };
    for (const v of vents(k, 1)) out.push({ type: 'vent', ...v });
    // floors off the road with two cells of air over them, and ceilings with air under them: [x, y] of the solid cell
    const floors = [], ceils = [];
    for (let x = x0 + 1; x < x0 + N - 1; x++) {
      const fl = floorAt(x);
      for (let y = 3; y < H - 1; y++) {
        if (!solid(col[y * N + x - x0])) continue;
        if (y !== fl && col[(y - 1) * N + x - x0] === AIR && col[(y - 2) * N + x - x0] === AIR) floors.push([x, y]);
        if (y < H - 6 && col[(y + 1) * N + x - x0] === AIR && col[(y + 2) * N + x - x0] === AIR) ceils.push([x, y]);
      }
    }
    const isFloor = (x, y) => x > x0 && x < x0 + N - 1 && y !== floorAt(x) && solid(at(x, y)) && at(x, y - 1) === AIR && at(x, y - 2) === AIR;
    const rise = (x, y, most) => { let n = 0; while (n < most && y - 1 - n > 1 && at(x, y - 1 - n) === AIR && at(x + 1, y - 1 - n) === AIR) n++; return n; };
    // Can both sides of column bx, rows ya..yb, still be reached from the road with that gap shut?
    const detour = (bx, ya, yb) => {
      const Wd = 3 * N, X = x0 - N, g = new Uint8Array(Wd * H), seen = new Uint8Array(Wd * H), q = [];
      for (let j = 0; j < 3; j++) { const cc = column(k - 1 + j); for (let y = 0; y < H; y++) for (let x = 0; x < N; x++) g[y * Wd + j * N + x] = pass(cc[y * N + x]) ? 1 : 0; }
      for (let y = ya; y <= yb; y++) g[y * Wd + bx - X] = 0;
      for (let x = 0; x < Wd; x++) { const p = (floorAt(X + x) - 1) * Wd + x; if (g[p]) { seen[p] = 1; q.push(p); } }
      while (q.length) {
        const p = q.pop(), x = p % Wd;
        for (const n of [x > 0 ? p - 1 : -1, x < Wd - 1 ? p + 1 : -1, p - Wd, p + Wd]) if (n >= 0 && n < Wd * H && g[n] && !seen[n]) { seen[n] = 1; q.push(n); }
      }
      return seen[yb * Wd + bx - 1 - X] === 1 && seen[yb * Wd + bx + 1 - X] === 1;
    };
    // a gap in a passage: a floor, 3 to `most` rows of air, a ceiling, and the passage running on both sides
    const gaps = (most) => {
      const res = [];
      for (const [x, y] of floors) {
        let h = 0;
        while (h <= most && at(x, y - 1 - h) === AIR) h++;
        if (h < 3 || h > most || !solid(at(x, y - 1 - h)) || !clear(x - 1, y - 2, x + 1, y - 1) || !offRoad(x - 1, y - h - 1, x + 1, y) || !apart(x, y)) continue;
        res.push([x, y, h]);
      }
      return res;
    };
    const pick = (list, i) => (list.length ? list[Math.floor(u(i) * list.length)] : null);
    const timing = (i) => ({ period: 3 + Math.floor(u(i) * 4), phase: +(u(i + 1) * 3).toFixed(1) });
    // level runs of floor in this square, three cells of air over them: [xa, xb, y]
    const runs = (min, test) => {
      const res = [];
      for (let y = 4; y < H - 1; y++) for (let x = x0; x < x0 + N; x++) {
        let e = x;
        while (e < x0 + N && test(at(e, y)) && y !== floorAt(e) && clear(e, y - 3, e, y - 1) && offRoad(e, y - 3, e, y)) e++;
        if (e - x >= min) res.push([x, e - 1, y]);
        x = Math.max(x, e);
      }
      return res;
    };
    // one machine of a kind, where the square has a place for it: [feature, x, y] or null
    const machine = (type, i) => {
      if (type === 'belt') {
        const r = pick(runs(4, (m) => m === ROCK || m === STEEL).filter(([xa, , y]) => apart(xa, y)), i);
        return r && [{ type, x0: M(r[0]), x1: M(r[1] + 1), y: M(r[2]), speed: (u(i + 1) < 0.5 ? -1 : 1) * (2 + Math.floor(u(i + 2) * 3)) }, r[0], r[2]];
      }
      if (type === 'press' || type === 'door') {
        const list = gaps(5);
        for (let n = 0, j = Math.floor(u(i) * list.length); n < Math.min(3, list.length); n++, j = (j + 5) % list.length) {
          const [x, y, h] = list[j];
          if (!detour(x, y - h, y - 1)) continue;
          return [type === 'press' ? { type, x: M(x + 0.5), y: M(y - h), h: M(h), ...timing(i + 1) } : { type, x: M(x + 0.5), y: M(y), h: M(h), ...timing(i + 1) }, x, y];
        }
        return null;
      }
      if (type === 'laser') {
        const g = pick(gaps(8), i);
        return g && [{ type, x: M(g[0] + 0.5), y: M(g[1] - g[2]), len: M(g[2]), dir: 'down', ...timing(i + 1) }, g[0], g[1]];
      }
      if (type === 'fan' && u(i + 3) < 0.5) {
        // along a passage, from a wall: six cells by three
        const list = [];
        for (const [x, y] of floors) for (const d of [1, -1]) {
          const xa = d > 0 ? x : x - 5, xb = xa + 5;
          let floored = true;
          for (let i = xa; i <= xb && floored; i++) floored = solid(at(i, y));
          if (floored && xa > x0 && xb < x0 + N - 1 && solid(at(x - d, y - 1)) && clear(xa, y - 3, xb, y - 1) && offRoad(xa, y - 3, xb, y) && apart(x, y)) list.push([xa, y, d]);
        }
        const s = pick(list, i);
        if (s) return [{ type, x: M(s[0] + 3), y: M(s[1]), w: M(6), h: M(3), dir: s[2] > 0 ? 'right' : 'left' }, s[0] + 3, s[1]];
      }
      if (type === 'fan' || type === 'gravlift' || type === 'lift' || type === 'pad') {
        // up a clear shaft two cells wide over a level floor
        const need = type === 'fan' ? 6 : type === 'lift' ? 10 : 8, most = type === 'fan' ? 10 : 16, list = [];
        for (const [x, y] of floors) {
          if (!isFloor(x + 1, y) || !apart(x, y)) continue;
          const h = rise(x, y, most);
          if (h >= need && offRoad(x, y - h, x + 1, y)) list.push([x, y, h]);
        }
        const s = pick(list, i);
        if (!s) return null;
        const [x, y, h] = s;
        if (type === 'pad') return [{ type, x: M(x + 1), y: M(y), dir: 'up' }, x, y];
        if (type === 'lift') return [{ type, x: M(x + 1), y0: M(y - h + 3), y1: M(y), period: 6 + Math.floor(u(i + 1) * 5) }, x, y];
        return [type === 'fan' ? { type, x: M(x + 1), y: M(y), w: M(2), h: M(h), dir: 'up' } : { type, x: M(x + 1), y: M(y), w: M(2), h: M(h) }, x, y];
      }
      if (type === 'spinner') {
        const s = pick(floors.filter(([x, y]) => y > 9 && apart(x, y) && clear(x - 3, y - 7, x + 3, y - 1) && offRoad(x - 3, y - 7, x + 3, y - 1)), i);
        return s && [{ type, x: M(s[0] + 0.5), y: M(s[1] - 3.5) }, s[0], s[1] - 4];
      }
      if (type === 'ball' || type === 'hopper') {
        const r = type === 'ball' ? 4 : 1;
        const s = pick(ceils.filter(([x, y]) => apart(x, y) && clear(x - r, y + 1, x + r, y + 5) && offRoad(x - r, y + 1, x + r, y + 5)), i);
        return s && [type === 'ball' ? { type, x: M(s[0] + 0.5), y: M(s[1] + 1), links: 4 } : { type, x: M(s[0] + 0.5), y: M(s[1] + 1) }, s[0], s[1]];
      }
      if (type === 'incinerator') {
        const s = pick(floors.filter(([x, y]) => isFloor(x + 1, y) && isFloor(x + 2, y) && apart(x, y) && clear(x, y - 3, x + 2, y - 1) && offRoad(x, y - 3, x + 2, y)), i);
        return s && [{ type, x: M(s[0] + 1.5), y: M(s[1]), w: M(3), h: M(3) }, s[0], s[1]];
      }
      return null;
    };
    // what the set piece standing in this square brings
    const p = piece(Math.floor(k / SET_SLOT));
    if (p && Math.floor(p.cx / N) === k) {
      const fl = floorAt(p.cx);
      if (p.type === 'lift') {
        let n = 0;
        while (n < 30 && fl - 1 - n > 2 && at(p.cx - 1, fl - 1 - n) === AIR && at(p.cx, fl - 1 - n) === AIR) n++;
        if (n >= 9) put({ type: 'lift', x: M(p.cx), y0: M(fl - n + 3), y1: M(fl), period: 6 + Math.floor(u(30) * 5) }, p.cx, fl);
      } else if (p.type === 'crane') {
        const y = p.fl - 12;
        if (solid(at(p.cx, y - 1)) && clear(p.cx - 4, y, p.cx + 4, y + 4) && offRoad(p.cx - 4, y, p.cx + 4, y + 4)) put({ type: 'ball', x: M(p.cx + 0.5), y: M(y), links: 4 }, p.cx, y);
      } else if (p.type === 'silo') {
        const y = p.fl - 10;
        if (clear(p.cx - 1, y - 2, p.cx + 1, y + 2) && offRoad(p.cx - 1, y - 2, p.cx + 1, y + 2)) put({ type: 'hopper', x: M(p.cx + 0.5), y: M(y) }, p.cx, y);
      } else if (p.type === 'vault' || p.type === 'control' || p.type === 'subway') {
        const y = p.fl - (p.type === 'vault' ? 12 : p.type === 'control' ? 7 : 8), x = p.cx - 4;
        if (isFloor(x, y)) put({ type: 'prop', kind: p.type === 'vault' ? 'crateSteel' : p.type === 'control' ? 'cableDrum' : 'crate', x: M(x + 0.5), y: M(y) }, x, y);
      }
    }
    // what the hall this square lies in brings
    const hl = hall(Math.floor(k / HALL_SLOT));
    if (hl.type === 'belt' && x0 + N > hl.x0 && x0 < hl.x1) {
      for (const [xa, xb, y] of runs(4, (m) => m === STEEL).filter(([, , y]) => y === hl.fy - 7 || y === hl.fy - 13).slice(0, 2)) put({ type: 'belt', x0: M(xa), x1: M(xb + 1), y: M(y), speed: ((hl.fy - y === 7) === ((hl.i & 1) === 0) ? 1 : -1) * 3 }, xa, y);
    }
    if (hl.type === 'station') {
      // the longest whole stretch of the rail deck; the car belongs to the square it starts in
      const y = hl.fy - 11;
      let best = null;
      for (let x = hl.x0 + 5, s = -1; x <= hl.x1 - 5; x++) {
        const ok = x < hl.x1 - 5 && cell(x, y) === STEEL && cell(x, y - 1) === AIR && cell(x, y - 2) === AIR && cell(x, y - 3) === AIR && offRoad(x, y - 3, x, y);
        if (ok && s < 0) s = x;
        if (!ok && s >= 0) { if (!best || x - s > best[1] - best[0]) best = [s, x]; s = -1; }
      }
      if (best && best[1] - best[0] >= 8 && Math.floor(best[0] / N) === k) put({ type: 'railcar', x0: M(best[0]), x1: M(best[1]), y: M(y), period: 8 + Math.floor(u(31) * 6) }, best[0], y);
    }
    // the biome's own things (<id>.parts.js), before the shared ones so they have first pick of the ground
    if (b.features) b.features({
      k, x0, at, u: (i) => h3(k, i, seed + 111), clear, offRoad, apart, floors, ceils, isFloor, rise, gaps, runs, detour, pick, M, hall: hl, piece: p,
      put: (f, x, y) => put(f, x, y), machine,
    }, kit);
    // a machine most squares, and one to three loose props
    if (b.machines && b.machines.length && u(0) < 0.65) {
      const got = machine(b.machines[Math.floor(u(1) * b.machines.length)], 2);
      if (got) put(got[0], got[1], got[2]);
    }
    if (b.props && b.props.length) for (let n = 1 + Math.floor(u(20) * 3), i = 0; i < n; i++) {
      const s = pick(floors.filter(([x, y]) => apart(x, y) && at(x, y) !== BOUNCE), 21 + i * 2);
      if (s) put({ type: 'prop', kind: b.props[Math.floor(u(22 + i * 2) * b.props.length)], x: M(s[0] + 0.5), y: M(s[1]) }, s[0], s[1]);
    }
    return out;
  };
  // Drops what was kept for squares well behind k. Anything dropped is built again, the same, if it is asked for.
  const forget = (k) => {
    for (const j of cutM.keys()) if (j < k - 2 * REACH - 4) cutM.delete(j);
    for (const j of baseM.keys()) if (j < k - 2 * REACH - 3) baseM.delete(j);
    for (const j of rawM.keys()) if (j < k - 2 * REACH - 2) rawM.delete(j);
    for (const j of floodM.keys()) if (j < k - REACH - 2) floodM.delete(j);
    for (const j of bareM.keys()) if (j < k - FR - 3) bareM.delete(j);
    for (const j of stairM.keys()) if (j < k - 3) stairM.delete(j);
    for (const j of finM.keys()) if (j < k - 2) finM.delete(j);
    for (const j of featM.keys()) if (j < k - 2) featM.delete(j);
    for (const [key, g] of gridM) if (g.a0 < k - 2 * REACH - 6) { gridM.delete(key); infoM.delete(key); forceM.delete(key); }
    for (const [key, m] of memo) if (m.end < k - 2 * REACH - 6) memo.delete(key);
  };
  // The squares [k0, k0 + cols) as shared/cavern.js rows, for cavernGeometry, which knows rock, decks and bridges:
  // steel one cell thick with room above and below is a bridge. Every other cell is given as air (thicker steel,
  // liquid, scaffold, ice, soft ground, crumble, grate, glass, bounce): whoever builds the map makes those from cell().
  const rows = (k0, cols) => {
    const out = [];
    for (let y = 0; y < H; y++) {
      let line = '';
      for (let x = k0 * N; x < (k0 + cols) * N; x++) {
        const m = cell(x, y);
        line += CHARS[m === ROCK || m === DECK ? m : m === STEEL && pass(cell(x, y - 1)) && pass(cell(x, y + 1)) ? STEEL : AIR];
      }
      out.push(line);
    }
    return out;
  };
  // Square k's cells in the pieces they are worked out in, for a map that spreads its next square over many ticks:
  // [() => ...], to be run in this order. (Kept, as anything asked for early is.)
  const ahead = (k) => [() => bare(k + FR + 1), () => stairs(k + 1), () => column(k)];
  // How much of the squares [k0, k0 + cols) a body on foot can get to from the road and back: { spots, home }.
  const reach = (k0, cols) => {
    const w = cols * N, g = new Uint8Array(w * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) g[y * w + x] = walkable(cell(k0 * N + x, y));
    const fw = footWalk(w, H, g, (x) => floorAt(k0 * N + x) - 1);
    fw.rebuild(0, w - 1);
    let spots = 0;
    for (let p = 0; p < w * H; p++) spots += fw.node[p];
    return { spots, home: fw.home().count };
  };
  const biomeAt = (k) => biomes[biome(k)];
  const liquidAt = (k) => biomes[biome(k)].liquid || null;
  return { seed, height: SH, H, cell, column, ahead, rows, vents, features, reach, road, roadY, floorAt, biome, biomeAt, liquidAt, cuts, forget, hall, piece, bore, fault, duct, tube, tubeY, crater, wedge, fall, wetline, wetAt, tileOf, colour };
}

// What a set piece is called, and how far it reaches left, right and up from where it stands on the road (cells).
export const SETS = {
  bunker: ['bunker', 9, 10, 10], tower: ['scaffold tower', 4, 4, 25], main: ['pipe main', 22, 22, 13], tank: ['tank', 8, 8, 16],
  crane: ['crane gantry', 10, 11, 13], lift: ['lift shaft', 3, 3, 30], control: ['control room', 6, 7, 12], silo: ['silo', 4, 5, 23],
  subway: ['subway car', 9, 10, 13], wreck: ['shipwreck hull', 14, 15, 18], drill: ['crashed drill head', 16, 3, 27], vault: ['vault', 8, 9, 20],
};
export const LIQUIDS = ['water', 'coolant', 'slag', 'rot'];
export const PROPS = ['crate', 'crateSteel', 'barrel', 'tire', 'gasCanister', 'lantern', 'iceBlock', 'shardCluster', 'sporePod', 'quenchBarrel', 'boulder', 'log', 'clayPot', 'cableDrum', 'sandbag', 'puffball'];
export const FEATURES = ['prop', 'vent', 'belt', 'press', 'door', 'laser', 'fan', 'gravlift', 'lift', 'pad', 'spinner', 'ball', 'hopper', 'incinerator', 'railcar'];

// How each biome builds; what it looks like belongs to the renderer (`look` is which of the rock finishes that exist
// it wears for now, shared/maps.js).
//   arch      how its tiles are drawn: cave, works, stacks, cisterns, geode, columns, aisles, bulbs, vaults, galleries, shelves
//   hall      its wide open space: arena, belt, tiers, cistern, dome, islands, lake, pillars, station, bowl, switchback
//   sets      the set pieces laid into it (SETS)
//   liquid    what its LIQUID cells are, 'water', 'coolant', 'slag' or 'rot'; null and it has none at all
//   open      the share of its cells that are open, near enough (the map builder's target; the tests hold it to this)
//   sky       opens the roof: no ceiling, islands in the air
//   flood     its liquid stands in everything open under the road's level (and see the flood line)
//   drains    its own `dress` lets out whatever nothing holds in, so no banks are built round its liquid
//   floor     'ice' or 'soft': what its level floors are topped with, and `cover` how much of them (0 to 1, by noise)
//   pools     the odds a hollow in a floor off the road holds liquid
//   frag      'crumble' or 'glass': what its thin ledges are made of
//   bounce    tall climbs get a BOUNCE cap at the foot instead of a ladder
//   core      its dome hall stands round a steel core
//   vents     the odds a vent slot in it holds a steam vent (none: the biome has no steam)
//   machines  the features (FEATURES) it is fitted with, one to a square at most
//   props     the loose furniture (PROPS) that stands in it
// and, where a biome builds something no other has, hooks of its own (shared/biomes/README.md has what each is given):
//   relief    0 to 1: how hilly its road is (1 when left out)
//   cutters   which of the shared cutters run through it ('bore', 'fault', 'duct', 'tube', 'crater', 'wedge', 'fall'); all when left out
//   tile      draws its tiles in place of `arch`; hallCell its hall in place of `hall`; pieces { name: cell } set pieces of its own
//   cut       its own landform, after the shared cutters; dress: what its ground is made of, after the shared dressing
//   features  its own things, with first pick of each square
// The rows are in shared/biomes/, a file to a biome.
