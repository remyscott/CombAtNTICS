// The reactor hall: clean white panel, bare zinc, the coolant's blue glow. Everything in it is drawn with a compass and a
// square: spheres, square cells in pairs, straight wells ringed with galleries, all of it the same left and right.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in reactor.parts.js, what the browser draws of its own
// in public/js/render/biomes/reactor.js, its tests in test/biomes/reactor.test.js.
import { ZINC, MESH, SLICK, PAD, cells } from './finishes.js';
import { AIR, ROCK, DECK, STEEL, LIQUID, GRATE, GLASS, N, open, solid } from './cells.js';

// ---- the containment vessel --------------------------------------------------------------------------------------
// Two halls in three are one: a sphere in a wall two cells thick, the core hung in the middle of it on a stalk, a bank of
// control rods either side of the stalk, two ring galleries round the wall, the road crossing on a bridge over the sump.
// `cx` is a line between two columns, kept far enough into its square that the core stands in one square. null where the
// roof is too near the road for a sphere: that hall is a fuel pool.
export function vesselOf(g) {
  if (g.i % 3 === 1) return null;
  let cx = Math.round(g.mid);
  const u = ((cx % N) + N) % N;
  if (u < 3) cx += 3 - u; else if (u > N - 3) cx -= u - N + 3;
  const cy = g.fy - 11, R = Math.min(15, cx - g.x0 - 2, g.x1 - cx - 2, cy - 2);
  return R < 10 ? null : { cx, cy, R, head: Math.max(1, cy - R - 5) };
}
const vesselCell = (g, v, x, y, ry, kit) => {
  const dx = Math.abs(x + 0.5 - v.cx), dy = y + 0.5 - v.cy, r = Math.hypot(dx, dy);
  if (r <= v.R) {
    if (y > Math.floor(ry)) return y > g.fy ? LIQUID : AIR;
    if (dx < 1 && dy < -3) return STEEL;                                       // the stalk
    if (dx < 2 && dy < 1 - v.R + 3) return STEEL;
    return dx > 8 && (y === v.cy + 3 || y === v.cy - 5) ? GRATE : AIR;          // the ring galleries
  }
  if (dx > 4 && dx < 7 && dy < 0 && y > v.head) return AIR;                    // the rods' sockets, up into the head
  if (dx > 8 && y >= v.cy - 10 && y <= v.cy - 6 && trunkOf(g, x >= v.cx, kit)) return AIR;   // the port a trunk comes in by, level with the upper gallery
  if (dx > v.R + 3 || y < v.head || (dy < -v.R - 2 && dx > 9)) return y >= v.cy - 11 && y <= v.cy - 5 ? ROCK : -1;
  return ROCK;                                                                 // the block it is sunk in
};
// The fuel pool: a long hall with square shoulders, a deep basin of coolant under the road's bridge with racks standing in
// it, two storeys of gallery either side of a clear middle.
const poolCell = (g, x, y, ry) => {
  const side = Math.min(x - g.x0, g.x1 - 1 - x), dx = Math.abs(x + 0.5 - (g.x0 + g.x1) / 2), up = g.fy - y;
  if (y > Math.floor(ry)) {
    if (y > g.fy + 6) return -1;
    if (side < 3 || y > g.fy + 5) return ROCK;
    return y <= g.fy ? AIR : side > 4 && dx % 6 > 4 && y > g.fy + 1 ? STEEL : LIQUID;
  }
  if (y < g.top || side < 1) return -1;
  return (up === 8 && side < 13 && side > 0) || (up === 16 && y > g.top + 4 && side < 10) ? GRATE : AIR;
};

// ---- the service trunk --------------------------------------------------------------------------------------------
// A dead level corridor out of one end of a hall, or both, at the height of its upper gallery: five rows of air over a
// grating, two rows of coolant running under the grating, a hatch down to it every twelve cells, and at its far end a
// straight shaft down to the road.
const SLOT = 6 * N;   // cells to a hall (HALL_SLOT of shared/drift.js)
export function trunkOf(g, right, kit) {
  const y = g.fy - 16;
  if (y < 9 || kit.h(g.i, right ? 1 : 2, 1) > 0.62 || (!vesselOf(g) && g.top > y - 6)) return null;
  const from = right ? g.x1 : g.x0, room = right ? (g.i + 1) * SLOT - from : from - g.i * SLOT;
  const len = Math.min(room, 20 + Math.floor(kit.h(g.i, right ? 3 : 4, 1) * 24));
  return len < 14 ? null : { y, from, len };
}

export const ROD_CELLS = 5, ROD_STEP = 0.3;   // a control rod's length; s from one falling to the next

export const biome = {
  id: 'reactor', name: 'Reactor Hall', look: 'iron', arch: 'galleries', hall: 'dome', sets: ['tank', 'lift'], liquid: 'coolant', drains: true, open: 0.65,
  relief: 0.3, cutters: [],
  machines: ['laser', 'gravlift'], props: ['reactorCask', 'reactorCask', 'quenchBarrel'],

  tile({ w, h, a, put, rect, doors, hubs, onRoad, r }) {
    const wide = w > h, floor = onRoad ? Math.max(hubs[0][1], hubs[1][1]) + 4 : 99;
    // an open cell, or coolant where it lies under the road or in the foot of the chamber
    const lay = (x, y, foot) => put(x, y, y > (onRoad ? floor : foot) ? LIQUID : AIR);
    // a chamber, square and true, with coolant under row `foot`
    const chamber = (x0, y0, x1, y1, foot) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) lay(x, y, foot); };
    // a gallery round the wall at row y, open in the middle; not across a doorway in that wall
    const rings = [], ring = (y, x0, x1, gap) => rings.push([y, x0, x1, gap]);
    const hang = () => {
      for (const [y, x0, x1, gap] of rings) {
        const c = (x0 + x1) / 2, shut = (x) => doors.some(([dx, dy]) => Math.abs(dx - x) < 6 && Math.abs(dy - y) < 5 && (dx === 2 || dx === w - 3));
        for (let x = x0; x <= x1; x++) if (Math.abs(x - c) > gap / 2 && a[y * w + x] === AIR && !shut(x < c ? x0 : x1)) put(x, y, GRATE);
      }
    };
    const kind = r();
    if (wide) {
      if (kind < 0.45) {
        // a pair of square cells, and the passage between them
        for (const x of [2, 16]) chamber(x, 2, x + 9, 11, 9);
        rect(11, 5, 16, 8);
        for (const x of [2, 16]) ring(8, x, x + 9, 4);
      } else if (kind < 0.75) {
        // one long cell, a gallery at each end of it
        chamber(2, 2, 25, 11, 9);
        ring(7, 2, 25, 6);
      } else {
        // a colonnade: three bays between two piers, one passage through all three
        for (const [x0, x1] of [[2, 7], [12, 15], [20, 25]]) chamber(x0, 2, x1, 11, 9);
        rect(2, 5, 25, 9);
      }
    } else if (kind < 0.6) {
      // a containment well: straight up and down, galleries round the wall, coolant in its foot
      chamber(2, 2, 11, 25, 23);
      for (const y of [7, 13, 19]) ring(y, 2, 11, 4);
    } else {
      // two square cells, one over the other, and the neck between
      for (const y of [2, 16]) { chamber(2, y, 11, y + 9, y + 7); ring(y + 6, 2, 11, 4); }
      rect(5, 11, 8, 16);
    }
    if (onRoad) rings.length = 0;
    // every doorway straight in to the middle of the square it opens on; the road up to the chamber it passes
    for (const [x, y] of doors) {
      const cx = x < N ? 6 : 20, cy = y < N ? 6 : 20;
      if (x === 2 || x === w - 3) rect(Math.min(x, cx), y - 2, Math.max(x, cx), y + 2); else rect(x - 2, Math.min(y, cy), x + 2, Math.max(y, cy));
    }
    if (onRoad) for (const [x, y] of hubs) { const cy = y < N ? 6 : 20; rect(x - 2, Math.min(y, cy), x + 2, Math.max(y, cy)); }
    hang();
  },

  // Coolant lies only where it would: in a basin with a whole foot and whole sides. Where something else has cut the side
  // out of one it is drained, all of it that stood over the break.
  // A lone cell of panel left standing in the air, or two or three together, is plate instead: a fitting, not a crumb.
  dress({ X0, at, get, set }, kit) {
    for (let y = 2; y < kit.H - 2; y++) for (let x = X0; x < X0 + N; x++) {
      if (get(x, y) !== ROCK || y === kit.floorAt(x)) continue;
      if ((!open(at(x - 1, y)) && !open(at(x + 1, y))) || (!open(at(x, y - 1)) && !open(at(x, y + 1)))) continue;
      let lone = false;
      for (let n = 0; n < 4 && !lone; n++) {   // the four two by twos it is a corner of: nothing solid round one of them
        const xa = x - (n & 1), ya = y - (n >> 1);
        lone = open(at(xa - 1, ya)) && open(at(xa - 1, ya + 1)) && open(at(xa + 2, ya)) && open(at(xa + 2, ya + 1)) && open(at(xa, ya - 1)) && open(at(xa + 1, ya - 1)) && open(at(xa, ya + 2)) && open(at(xa + 1, ya + 2));
      }
      if (lone) set(x, y, STEEL);
    }
    const memo = new Map(), dam = (m) => solid(m) || m === DECK;
    const holds = (x, y) => {
      const key = y * 4096 + x - X0 + N;
      if (memo.has(key)) return memo.get(key);
      let xa = x, xb = x;
      while (xa > X0 - N && at(xa - 1, y) === LIQUID) xa--;
      while (xb < X0 + 2 * N - 1 && at(xb + 1, y) === LIQUID) xb++;
      let ok = (xa === X0 - N || dam(at(xa - 1, y))) && (xb === X0 + 2 * N - 1 || dam(at(xb + 1, y)));
      for (let i = xa; i <= xb && ok; i++) { const m = at(i, y + 1); ok = dam(m) || (m === LIQUID && holds(i, y + 1)); }
      for (let i = xa; i <= xb; i++) memo.set(key - x + i, ok);
      return ok;
    };
    for (let y = kit.H - 2; y > 0; y--) for (let x = X0; x < X0 + N; x++) if (get(x, y) === LIQUID && !holds(x, y)) set(x, y, AIR);
  },

  hallCell(g, x, y, ry, kit) {
    const v = vesselOf(g);
    return v ? vesselCell(g, v, x, y, ry, kit) : poolCell(g, x, y, ry);
  },

  pieces: {
    // a holding tank over the road: domed, square in the foot, the coolant standing round a shaft down to the road
    tank(p, x, y, cur) {
      const dx = Math.abs(x + 0.5 - p.cx), cy = p.fl - 19, dy = Math.abs(y + 0.5 - cy), d = Math.max(dx, dy, y < cy ? Math.hypot(dx, dy) : 0);
      if (cy < 9) return -1;
      if (dx < 2 && y >= cy && y < p.fl) return AIR;                // down to the road
      if (d > 9) return -1;
      if (d > 7) return dy < 3 ? (d > 8 ? AIR : GLASS) : ROCK;     // a window either side, to be broken through
      return y <= cy + 2 ? AIR : dx < 3 ? ROCK : LIQUID;            // the coolant stands round the way down
    },
  },

  cut(x, y, cur, c, kit) {
    const g = c.hall;
    if (x >= g.x0 && x < g.x1) {
      // a vessel is whole, whatever set piece was laid across it
      if (!c.piece || Math.abs(x - c.piece.cx) > 10) return cur;
      const v = vesselOf(g), m = v ? vesselCell(g, v, x, y, c.ry, kit) : -1;
      return m < 0 ? cur : m;
    }
    const t = trunkOf(g, x >= g.x1, kit);
    if (!t) return cur;
    const u = x >= g.x1 ? x - t.from : t.from - 1 - x, p = c.piece;   // cells along it, from the hall
    if (u >= t.len || (p?.type === 'tank' && Math.abs(x + 0.5 - p.cx) < 9)) return cur;
    if (u >= t.len - 4 && y >= t.y && y < c.ry) return AIR;
    if (y < t.y - 5 || y > t.y + 3) return cur;
    if (y < t.y) return AIR;
    if (y === t.y + 3 || u === t.len - 5 || u === 0) return y === t.y ? GRATE : ROCK;
    return u % 12 > 8 ? (y === t.y ? AIR : LIQUID) : y === t.y ? GRATE : LIQUID;
  },

  features(f, kit) {
    const { x0, at, u, put, clear, offRoad, apart, floors, M } = f;
    const air = (xa, ya, xb, yb) => [M(xa), M(ya), M(xb + 1), M(yb + 1)];
    let room = 8;                      // things of its own a square may hold
    const add = (thing, x, y) => { if (room > 0) { put(thing, x, y); room--; } };
    // the core and its six rods
    const v = vesselOf(f.hall), lift = f.piece?.type === 'lift' ? f.piece.cx : -99;   // (a lift's own column is the lift's)
    if (v) {
      if (!(lift > v.cx - 5 && lift < v.cx + 5) && v.cx - 3 >= x0 && v.cx + 3 <= x0 + N && clear(v.cx - 3, v.cy - 3, v.cx + 2, v.cy + 2) && offRoad(v.cx - 3, v.cy - 3, v.cx + 2, v.cy + 2)) {
        add({ type: 'reactorCore', x: M(v.cx), y: M(v.cy), box: air(v.cx - 3, v.cy - 3, v.cx + 2, v.cy + 2) }, v.cx, v.cy);
      }
      for (let n = 0; n < 6; n++) {
        const x = v.cx + (n < 3 ? n - 7 : n + 1), top = v.head + 1, foot = v.cy + 1;   // n: the order they fall in, left to right
        if (x < x0 || x >= x0 + N || Math.abs(x + 0.5 - lift) < 2 || !clear(x, top, x, foot) || !offRoad(x, top, x, foot)) continue;
        const a = air(x, top, x, foot);
        add({ type: 'reactorRod', x: M(x + 0.5), y: M(top), drop: M(foot + 1 - top - ROD_CELLS), phase: +(-n * ROD_STEP).toFixed(2), box: a, danger: a }, x, n % 3 ? -99 : foot);
      }
    }
    // an accelerator ring standing over the road, where it runs level
    if (kit.h(Math.floor(f.k / 3), 1, 2) * 3 >= f.k % 3 && kit.h(Math.floor(f.k / 3), 1, 2) * 3 < f.k % 3 + 1) for (let n = 0; n < N - 5; n++) {
      const x = x0 + 2 + ((n + Math.floor(u(1) * (N - 5))) % (N - 5)), fl = kit.floorAt(x);
      if (kit.floorAt(x - 1) !== fl || kit.floorAt(x + 1) !== fl || kit.floorAt(x + 2) !== fl || !clear(x, fl - 5, x + 1, fl - 1)) continue;
      add({ type: 'reactorRing', x: M(x + 1), y: M(fl - 2.5), road: true, box: air(x, fl - 5, x + 1, fl - 1) }, x, fl);
      break;
    }
    // Electrodes: across the open middle of a well or a chamber from one gallery's end to the other's, or from floor to ceiling.
    const arcs = [];
    for (let y = 4; y < kit.H - 4; y++) for (let x = x0; x < x0 + N - 5; x++) {
      if (at(x, y) !== GRATE || at(x + 1, y) !== AIR) continue;
      let e = x + 1;
      while (e < x0 + N - 1 && at(e, y) === AIR) e++;
      const len = e - x - 1;
      if (at(e, y) === GRATE && len >= 5 && len <= 9 && clear(x + 1, y - 1, e - 1, y + 1) && offRoad(x, y - 1, e, y + 1) && apart(x, y) && apart(e, y)) arcs.push([x + 1, y, e - 1, y]);
      x = e;
    }
    if (!arcs.length || u(5) < 0.3) for (const [x, y, h] of f.gaps(7)) if (h > 3 && clear(x - 1, y - h + 1, x + 1, y - 2)) arcs.push([x, y - h, x, y - 1]);
    for (let n = 0, want = u(2) < 0.2 ? 2 : u(2) < 0.85 ? 1 : 0; n < want; n++) {
      const a = f.pick(arcs.filter(([x, y, xb, yb]) => apart(x, yb) && apart(xb, yb)), 3 + n);
      if (!a) break;
      const [xa, ya, xb, yb] = a, box = air(xa, ya, xb, yb), up = xa === xb, mid = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
      add({
        type: 'reactorArc', x: up ? mid[0] : box[0], y: up ? box[1] : mid[1], x2: up ? mid[0] : box[2], y2: up ? box[3] : mid[1],
        phase: +(u(6 + n) * 3.6).toFixed(1), box, danger: box,
      }, (xa + xb) >> 1, yb);
    }
  },
};

export const look = {
  palette: { core: [0xd6dce0, 0xaab4bc], accent: 0x46deff },
  rock: { finish: { metal: 'panel', rust: 0.05 } },
  deck: { finish: MESH }, steel: { finish: { metal: 'galvanised', rust: 0.08 } }, bridge: { finish: MESH },
  cells: cells(SLICK, { metal: 'sand', tint: 0xaab4bc, rust: 0.1 }, MESH, PAD, ZINC),
  liquid: { color: 0x46deff, glow: 0.8 },
  lamps: [0x46deff, 0xeef7fd], lampWarm: 0xeef7fd,
  grade: { tint: 0x9adcf0, amount: 0.12 },
  air: ['bubbles', 'sparks', 'wisp'], backdrop: 'tankfarm', scour: { color: 0xff3b30 },
};
