// Foundry Works: a working foundry in sooted brick and dark plate. A building, not a cave: dead level floors STOREY rows
// apart over and under the road, square bays one square wide, sawtooth roofs, and two things that break the grid: the
// long nave of an assembly hall, and a blast furnace standing in a well of its own with its flue running up through
// every floor above it. What stands in it: ladles on overhead rails, lines of stamps, gas valves, and the furnace's
// open mouth (works.parts.js).
import { AIR, ROCK, DECK, STEEL, GRATE, GLASS, CELL, N, solid } from './cells.js';
import { PAINTED, IRON, MESH, ZINC, SLICK, ASH, PAD, cells } from './finishes.js';

export const STOREY = 13;            // rows from one floor to the next: eleven clear, two of slab
const CLEAR = STOREY - 2, LEAST = 5; // rows clear in a storey; a storey cut shorter than LEAST by the strip's edge is left solid

// Storey n's floor is the row F - STOREY * n, F the road's own floor. A solid block of brick stands in some bays, never
// in the road's storey and never where a neighbour along or over needs it open: every (k - n) % 3 at most.
const mod = (a, b) => ((a % b) + b) % b;
const block = (k, n, kit) => n !== 0 && mod(k - n, 3) === 0 && kit.h(k, n, 1) < 0.62;
// Whether floor n is open in bay k, a well down to the storey under it: some are, and one at the end of every run of
// bays that a block shuts off.
const well = (k, n, kit) => !block(k, n, kit) && !block(k, n - 1, kit) && (kit.h(k, n, 2) < 0.26 || (n > 0 ? block(k - 1, n, kit) : block(k + 1, n - 1, kit)));
const sawn = (k, n, kit) => kit.h(k >> 1, n, 3) < 0.5;         // a storey under a sawtooth roof, two bays at a time
const loft = (k, n, kit) => !sawn(k, n, kit) && kit.h(k >> 1, n, 4) < 0.6;   // or with a grated walk along it
// How far the roof comes down at column lx: teeth `long` cells from one to the next, each a slope of one in two and an
// upright face.
const tooth = (lx, long) => ((lx % long) + 1) >> 1;

// The building: cell (x, y), F the road's floor there. `shut`: how many of its floors over the road are kept whole,
// where the bay gives onto the hall or the furnace's well (way down enough, and no scraps of floor left between).
function works(x, y, F, shut, kit) {
  const k = Math.floor(x / N), lx = x - k * N, d = F - y, n = Math.floor((d - 1) / STOREY), dd = d - n * STOREY;   // dd 1..11 air, 12 13 slab
  const top = F - n * STOREY - CLEAR, foot = Math.min(F - n * STOREY, kit.H - 2);
  const above = F - (n + 1) * STOREY - LEAST >= 1;   // (whether there is a storey over this one)
  const hole = lx >= 4 && lx <= 10 && above && !(n >= 0 && n < shut) && foot - top >= LEAST && well(k, n + 1, kit);
  if (dd > CLEAR) {   // the slab over storey n
    return hole ? AIR : dd === STOREY && above ? STEEL : ROCK;
  }
  if (foot - Math.max(1, top) < LEAST || y >= foot || block(k, n, kit)) return ROCK;
  // the column line: a portal between one bay and the next, a wall down to its doorway or only a beam
  const wall = kit.h(k, n, 5) < 0.4 ? 6 : 9;
  if (lx < 2) return dd >= wall ? STEEL : AIR;
  if (sawn(k, n, kit)) return dd > CLEAR - tooth(lx, 7) && !hole ? ROCK : AIR;
  // the walk: whole but for a way up at one end of its two bays
  if (dd === 7 && top > 0 && loft(k, n, kit) && !well(k, n, kit) && ((k & 1) ? lx < 10 : true)) return GRATE;
  return AIR;
}

// The blast furnace of a hall's slot: in a square beside the hall (its well may open into it), the biome either side.
const SHAFT = 9;   // cells from its middle to the side of its well
export function furnaceOf(hall, kit) {
  return kit.event('works:furnace', hall.i, 6, () => {
    const at = [];
    for (let k = hall.i * 6 + 1; k < hall.i * 6 + 5; k++) {
      const m = k * N + N / 2;
      if (m + 7 <= hall.x0 || m - 7 >= hall.x1) if ([k - 1, k, k + 1].every((j) => kit.biomeAt(j).id === 'works')) at.push(k);
    }
    if (!at.length) return null;
    const k = at[Math.floor(kit.h(hall.i, 0, 6) * at.length)], F = kit.floorAt(k * N + 7), high = F > 2 * STOREY + 8 ? 2 * STOREY : STOREY;
    return F > high + 4 ? { k, mid: k * N + N / 2, F, high } : null;   // (high: its rim, level with a floor)
  });
}
function furnace(f, x, y) {
  const a = Math.abs(x + 0.5 - f.mid), h = f.F - y;
  if (h < 1) return -1;
  if (h > f.high + 8) return y > 1 && a < 2 ? AIR : a < 3 && y > 1 ? STEEL : -1;   // the flue
  if (a > SHAFT || y < 2) return -1;
  // the furnace, plate all through: hearth, belly, neck, and the cup its mouth opens in; a walk to it from the floor
  // over the road
  if (h < 6 || h > f.high) return AIR;
  const low = h - 6, up = f.high - h, half = up < 4 ? 5 : low < 2 ? 4 : low < 4 ? 3 : low < 6 ? 4 : low < 12 ? 5 : low < 14 ? 4 : 3;
  if (a >= half) return h === STOREY && f.high > STOREY ? DECK : AIR;
  return up < 3 && a < 3 ? AIR : STEEL;
}

// The assembly hall: a nave two storeys high or three under great sawteeth, a belt line on a steel gallery along one
// half of it and another, higher, along the other half.
const storeys = (g) => (g.fy - g.top > 2 * STOREY - 3 && g.fy > 3 * STOREY - 3 ? 3 : 2);
function nave(g, x, y, ry, kit) {
  if (x < g.x0 || x >= g.x1 || y >= Math.floor(ry)) return -1;
  const F = g.fy, high = storeys(g), top = F - STOREY * high + 2, bay = mod(x, N), lx = x - g.x0, w = g.x1 - g.x0, lv = F - y;
  if (y < Math.max(2, top)) return -1;
  if (y < Math.max(2, top) + tooth(lx, 12)) return bay >= 4 && bay <= 10 && well(Math.floor(x / N), high, kit) ? AIR : ROCK;
  const side = g.i & 1 ? w - 1 - lx : lx, half = w >> 1;
  if (lv === 7 && side > 2 && side < half - 1) return STEEL;
  if (lv === 13 && y > g.top + 1 && side > half + 2 && side < w - 1) return STEEL;
  return AIR;
}

// Set pieces, under the shared ones' names so the shared machines find them (the ball on a crane, a silo's hopper).
const pieces = {
  // the scrap bay: the road's storey opened out under its slab, where the breaker's ball swings
  crane: (p, x, y) => { const a = Math.abs(x - p.cx), h = p.fl - y; return a > 10 || h < 1 || h > 13 ? -1 : h === 13 ? STEEL : AIR; },
  // the charging bin: a steel bin in the storey over the road, its chute through the slab
  silo: (p, x, y) => {
    const a = Math.abs(x - p.cx), h = p.fl - y, hw = h < 15 ? 1 : h < 16 ? 2 : h < 17 ? 3 : 4;
    if (h < 1 || h > 23 || a > hw + 1 || p.fl < 27) return h >= 1 && h < 13 && a <= 1 ? AIR : -1;
    return a <= hw ? AIR : h > 10 ? STEEL : -1;
  },
  // the overseer's office: glazed, hung under the slab
  control: (p, x, y) => {
    const a = Math.abs(x - p.cx), h = p.fl - y;
    if (a > 6 || h < 7 || h > 13) return -1;
    if (h === 7) return x === p.cx || x === p.cx + 1 ? DECK : STEEL;
    return h === 13 ? STEEL : a === 6 ? (h < 10 ? GLASS : STEEL) : AIR;
  },
};

// Everything above, in order, in place of what the shared layers drew: a hall or a set piece that belongs to the biome
// next door is left as it was.
function cut(x, y, cur, c, kit) {
  const g = c.hall, p = c.piece, F = kit.floorAt(x);
  if (x >= g.x0 && x < g.x1) {
    if (g.own !== biome.hallCell) { if (y >= g.top) return cur; } else { const m = nave(g, x, y, c.ry, kit); if (m >= 0) return m; }
  }
  const f = furnaceOf(g, kit);
  if (f && Math.abs(x + 0.5 - f.mid) <= SHAFT) { const m = furnace(f, x, y); if (m >= 0) return m; }
  if (p && !(f && Math.abs(p.cx - f.mid) < SHAFT + 11)) {
    if (p.own) { const m = p.own(p, x, y, cur, kit); if (m >= 0) return m; } else if (Math.abs(x - p.cx) < 11 && y <= p.fl && y > p.fl - 26) return cur;
  }
  const xa = Math.floor(x / N) * N, xb = xa + N, over = (l, h) => xa < h && xb > l;
  return works(x, y, F, Math.max(g.own === biome.hallCell && over(g.x0, g.x1) ? storeys(g) - 1 : 0, f && over(f.mid - SHAFT, f.mid + SHAFT) ? f.high / STOREY : 0), kit);
}

function features(f, kit) {
  const { k, x0, at, clear, put, M, u } = f, F = kit.floorAt(x0 + 7);
  // the furnace's mouth: the melt lies across the bottom of its cup
  const fu = furnaceOf(f.hall, kit);
  if (fu && fu.k === k) {
    const y = fu.F - fu.high, m = M(fu.mid);
    if (clear(fu.mid - 3, y - 3, fu.mid + 2, y + 2)) put({ type: 'worksMelt', x: m, y: M(y + 3), box: [m - 4.5, M(y - 3), m + 4.5, M(y + 3)], danger: [m - 4.5, M(y + 1), m + 4.5, M(y + 3)] }, fu.mid, y);
  }
  // the long level floors of this square, off the road: [xa, xb, y]
  const floors = [];
  for (let y = 6; y < kit.H - 1; y++) for (let x = x0; x < x0 + N; x++) {
    const ok = (i) => i < x0 + N && solid(at(i, y)) && y !== F && clear(i, y - 4, i, y - 1) && f.offRoad(i, y - 4, i, y);
    if (!ok(x)) continue;
    let e = x;
    while (ok(e + 1)) e++;
    if (e - x >= 4) floors.push([x, e, y]);
    x = e;
  }
  const take = (test, salt) => { const l = floors.filter((s) => test(s) && f.apart(s[0], s[2])); return l.length ? l[Math.floor(u(salt) * l.length)] : null; };
  const gone = (s) => floors.splice(floors.indexOf(s), 1);
  // a ladle on its rail: over as long a floor as there is, eight rows up or more
  const tall = u(1) < 0.75 ? floors.map((s) => [s, Math.max(s[0], x0 + 2), s[1], s[2]]).filter(([s, a, b, y]) => b - a >= 7 && y > 9 && f.apart(a, y) && clear(a, y - 8, b, y - 1) && f.offRoad(a, y - 8, b, y)) : [];
  const lad = tall.length ? tall[Math.floor(u(2) * tall.length)] : null;
  if (lad) {
    const [s, a, b, y] = lad, top = y - 8, end = u(3) < 0.5 ? -1 : 1, px = end < 0 ? a + 2 : b - 1;
    put({ type: 'worksLadle', x: M((a + b + 1) / 2), y: M(y), x0: M(a), x1: M(b + 1), rail: M(y - 7), end, phase: +(u(4) * 12).toFixed(1), box: [M(a), M(top), M(b + 1), M(y)], danger: [M(px) - 3, M(y - 4), M(px) + 3, M(y)] }, (a + b) >> 1, y);
    gone(s);
  }
  // a line of stamps over a belt
  const st = u(5) < 0.5 && take(([a, b, y]) => b - a >= 7 && [ROCK, STEEL].includes(at(a, y)), 6);
  if (st) {
    const [a, b, y] = st, n = b - a >= 9 ? 4 : 3, xa = a + ((b - a + 1 - n * 2) >> 1), dir = u(7) < 0.5 ? -1 : 1;
    put({ type: 'worksStamps', x: M(xa + n), y: M(y), n, dir, phase: +(u(8) * 3).toFixed(1), box: [M(xa), M(y - 4), M(xa + 2 * n), M(y)], danger: [M(xa), M(y - 4), M(xa + 2 * n), M(y)] }, xa + n, y);
    // (a hall's galleries are given belts by the hall)
    if (!(F - y === 7 || F - y === 13) || !(a >= f.hall.x0 && b < f.hall.x1)) if (clear(a, y - 3, b, y - 1) && allOf(a, b, (x) => [ROCK, STEEL].includes(at(x, y)))) put({ type: 'belt', x0: M(a), x1: M(b + 1), y: M(y), speed: 3 * dir }, a, y);
    gone(st);
  }
  // a gas valve, its nozzle facing along the floor
  for (let i = 0; i < 2; i++) {
    const v = u(9 + i) < 0.7 && take(([a, b]) => b - a >= 6, 11 + i);
    if (!v) continue;
    const [a, b, y] = v, dir = u(13 + i) < 0.5 ? -1 : 1, x = dir > 0 ? a : b;
    put({ type: 'worksValve', x: M(x + 0.5), y: M(y), dir, box: dir > 0 ? [M(x), M(y - 3), M(x + 6), M(y)] : [M(x - 5), M(y - 3), M(x + 1), M(y)] }, x, y);
    gone(v);
  }
}
const allOf = (a, b, test) => { for (let x = a; x <= b; x++) if (!test(x)) return false; return true; };

export const biome = {
  id: 'works', name: 'Foundry Works', look: 'iron', arch: 'works', hall: 'belt', sets: ['crane', 'silo', 'control'], liquid: null, open: 0.65, vents: 0.5,
  relief: 0, cutters: [], hallCell: nave, pieces, cut, features,
  machines: ['press', 'belt', 'press', 'hopper', 'press'], props: ['crate', 'crateSteel', 'barrel', 'gasCanister', 'cableDrum'],
};

export const look = {
  palette: { core: [0x924e3a, 0x545864, 0x347074], accent: 0xff6a1a },
  rock: { finish: { metal: 'brick', rust: 0.4, moss: 0.4, grow: 'soot', top: 'soot' } },
  deck: { finish: PAINTED }, steel: { finish: IRON }, bridge: { finish: MESH },
  cells: cells(SLICK, ASH, MESH, PAD, ZINC),
  liquid: { color: 0xff6416, glow: 1 },
  lamps: [0xffa050, 0xfff1d0, 0xff6a1a], lampWarm: 0xffa050,
  grade: { tint: 0xffb070, amount: 0.14 },
  air: ['embers', 'smoke', 'sparks'], backdrop: 'foundry', scour: { color: 0xff5a14 },
};
