// The old city's lowest level, buried where it stood: tenement fronts with their rooms open to a sunken street, arcades
// of brick vaults, the round bores of old tunnels cut across, and a railway that still runs.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in undercity.parts.js, what the browser draws of its own
// in public/js/render/biomes/undercity.js, its tests in test/biomes/undercity.test.js.
//
//   tiles    upright ones are a street with a building front down one side, or a stairwell; level ones an arcade, a
//            gallery of shops with rooms over it, or two bores. Each has one way right through it (the street, the
//            gallery), and every doorway runs straight to that, so the corners are all square.
//   hall     the terminus: a barrel vault with a building front at each end and a footbridge between them
//   the line a level railway tunnel three or four squares long, over the road or under it (lineAt)
import { DRY_TIMBER, ZINC, MESH, SLICK, ASH, PAD, cells } from './finishes.js';
import { AIR, ROCK, DECK, STEEL, SCAFFOLD, GRATE, GLASS, N } from './cells.js';

// ---- the line --------------------------------------------------------------------------------------------------
// One to each stretch of the biome, in its own squares: an end square either side (a ledge and the escalator down from
// it), and the track between, dead level. T is the row of the trackbed; the tunnel is the five rows over it. Under the
// road when there is room, over it when not: the road itself is never crossed. In a Drift that is all Undercity a
// stretch is RUN squares.
const RUN = 9, MOST = 4, TUNNEL = 5;
export const ESC_RUN = 7, ESC_RISE = 4;   // cells an escalator runs and climbs
const mine = (kit, k) => kit.biomeAt(k).id === 'undercity';
export function lineAt(kit, k) {
  if (!mine(kit, k)) return null;
  let s = k;
  while (s > k - RUN && s > 0 && mine(kit, s - 1)) s--;
  let e = k;
  if (mine(kit, s + RUN)) { s = Math.floor(k / RUN) * RUN; e = s + RUN - 1; }   // longer than any stretch of a mixed Drift
  else while (mine(kit, e + 1)) e++;
  const line = kit.event('undercity line', s, 1, () => {
    const most = Math.min(e - s + 1, MOST + 2), a = s + Math.floor(kit.h(s, 1, 1) * (e - s + 2 - most)), b = a + most - 1;
    if (most < 5) return null;
    let hi = Infinity, lo = 0;   // the road's highest and lowest rows along it
    for (let j = a; j <= b + 1; j++) { const r = kit.road(j); hi = Math.min(hi, Math.floor(r)); lo = Math.max(lo, Math.ceil(r)); }
    const under = lo + TUNNEL + 2, over = hi - TUNNEL - 2, deep = under <= kit.H - 3;
    const below = deep && (over < 12 || kit.h(s, 2, 1) < 0.75);
    if (!below && over < 12) return null;
    // (over the road it runs close above it, or a storey and more higher, clear over a terminus's footbridge)
    const high = over - 8 >= 12 && kit.h(s, 4, 1) < 0.6 ? 8 : 0;
    return { id: s, a, b, k0: a + 1, k1: b - 1, below, T: below ? under : over - high, up: kit.h(s, 3, 1) < 0.7 };
  });
  return line && k >= line.a && k <= line.b ? line : null;
}
// Where a shaft joins the track to the road: the middle of every square of track but the two the train stands in.
const SHAFT = 5;
const shaftAt = (line, k, lx) => k > line.k0 && k < line.k1 && lx >= SHAFT && lx < SHAFT + 4;

function lineCell(line, x, y, cur, c, kit) {
  const k = c.k, lx = x - k * N, T = line.T, f = Math.floor(c.ry), top = T - TUNNEL;
  if (y > T || (y < top - 5 && !line.below)) {
    // an elevated line's shafts come down to the road, a landing every three rows
    if (!line.below && y > T && y < f && shaftAt(line, k, lx)) return (y - T) % 3 === 0 && y < f - 5 ? DECK : AIR;
    return line.below && y > T && y <= T + 2 && kit.H - T < 8 ? ROCK : cur;   // (no crawlway under the lowest trackbed)
  }
  if (k === line.a || k === line.b) {
    // u: cells from the line's far end. The ledge, the escalator's well, and the foot of the tunnel.
    const u = k === line.a ? lx : N - 1 - lx, L = T - ESC_RISE;
    if (u < 1) return y >= L - TUNNEL && y <= T && y > f ? STEEL : cur;
    if (u <= 5) {
      if (y >= L) return STEEL;
      if (y >= L - TUNNEL && y > f + 1) return AIR;
      if (line.below && y >= Math.floor(c.ry) && u <= 4) return y > f && (L - y) % 3 === 0 ? DECK : AIR;   // up through the road
      return !line.below && y >= L - TUNNEL ? AIR : cur;
    }
    if (y === T) return STEEL;
    return y > f + 1 || !line.below ? (y >= L - TUNNEL ? AIR : cur) : cur;
  }
  if (y === T) {
    if (shaftAt(line, k, lx) ? !line.below || cur !== ROCK : cur !== ROCK && cur !== STEEL && x % 9 < 2) return DECK;
    // (in a hall whose footbridge would be on this very row it is grating: the trolley's deck is steel, and it is not to run here)
    return c.hall.fy - 11 === T ? GRATE : STEEL;
  }
  if (y >= top) {
    // a refuge each side of a shaft: a landing clear of the train's roof
    return k > line.k0 && k < line.k1 && y === T - 3 && (lx === SHAFT - 2 || lx === SHAFT - 1 || lx === SHAFT + 4 || lx === SHAFT + 5) ? DECK : AIR;
  }
  if (line.below) {
    if (shaftAt(line, k, lx) && y >= f) return y === top - 1 && y > f + 1 ? DECK : AIR;
    return y === top - 1 && y > f && cur === ROCK ? STEEL : cur;
  }
  // over the road the tunnel is an arcade too, its ribs hung clear of the train
  const i = ((x % BAY) + BAY) % BAY;
  return i < 7 ? (y >= top - ARCH[i] ? AIR : cur) : y >= top - 4 && cur !== AIR ? STEEL : cur;
}

// ---- tiles -----------------------------------------------------------------------------------------------------
// A building front, seen from the street: rooms four rows high with two rows of brick between one floor and the next,
// every one open to the street by a window three rows high over an iron balcony. x0: the column of the front wall;
// dir: which way is in. (Brick is STEEL: it keeps its corners where rock is rounded off.)
function front(t, x0, dir, deep, yTop, yFoot) {
  const { put, rect } = t, span = (i0, i1, ya, yb, v) => rect(Math.min(x0 + dir * i0, x0 + dir * i1), ya, Math.max(x0 + dir * i0, x0 + dir * i1), yb, v);
  for (let y = yFoot, n = 0; y - 4 >= yTop; y -= 6, n++) {
    span(1, deep, y - 4, y - 1, 0);
    put(x0, y - 4, STEEL);
    for (let j = 1; j <= 3; j++) put(x0, y - j, 0);
    if (!n) continue;
    span(0, deep, y, y + 1, STEEL);
    for (const i of [1, 2]) put(x0 - dir * i, y, STEEL);
    for (const i of [3, 4]) put(x0 - dir * i, y + 3, DECK);   // the fire escape, half way up to it
  }
}
// The ceiling of one arcade vault, seven cells wide, and the brick rib between it and the next on its iron column.
const ARCH = [1, 3, 4, 4, 4, 3, 1], BAY = ARCH.length + 1;

// Takes out what the doorways have left standing on its own: any scrap of wall under six cells, or under twelve in
// mid air.
function sweep({ w, h, a }) {
  const seen = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (seen[p] || !a[p] || a[p] === DECK || a[p] === SCAFFOLD) continue;
    const q = [p];
    let rim = false;
    seen[p] = 1;
    for (let i = 0; i < q.length; i++) {
      const c = q[i], x = c % w, y = (c - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) rim = true;
      for (const n of [x ? c - 1 : p, x < w - 1 ? c + 1 : p, y ? c - w : p, y < h - 1 ? c + w : p]) if (!seen[n] && a[n] && a[n] !== DECK && a[n] !== SCAFFOLD) { seen[n] = 1; q.push(n); }
    }
    if (q.length < (rim ? 6 : 12)) for (const c of q) a[c] = 0;
  }
}

function tile(t) {
  const { w, h, rect, put, disc, doors, hubs, onRoad, r } = t;
  if (h > w) {
    // upright: a street (or a stairwell) the whole height of the tile
    const right = r() < 0.5, well = !onRoad && r() < 0.35, foot = h - 3;
    const s0 = well ? 2 : right ? 1 : 7, s1 = well ? 11 : right ? 6 : 12;
    rect(s0, 2, s1, foot);
    if (well) {
      // landings to one side and the other, six rows apart, a solid flight of steps on each up to the next
      for (let y = foot + 1, n = 0; y - 6 > 4; y -= 6, n++) {
        const left = n % 2 === 0;
        if (n) for (let i = 0; i < 6; i++) put(left ? s0 + i : s1 - i, y, ROCK);
        for (let i = 0; i < 3; i++) for (let j = 1; j <= 3 - i; j++) put(left ? s0 + i : s1 - i, y - j, ROCK);
      }
    } else front(t, right ? 7 : 6, right ? 1 : -1, 5, 2, foot + 1);
    for (const [x, y] of doors) {
      if (y > 2 && y < h - 3) rect(Math.min(x, s0), y - 2, Math.max(x, s1), y + 2);
      else rect(Math.min(x - 2, s0), y < N ? 1 : foot - 4, Math.max(x + 2, s1), y < N ? 5 : h - 2);
    }
    sweep(t);
    return;
  }
  // level: a gallery the whole length of the tile, its floor at g
  const u = r(), shops = u >= 0.62, road = Math.max(hubs[0][1], hubs[1][1]) + 3, g = Math.min(12, onRoad ? road : shops ? 12 : r.int(9, 12));
  if (u < 0.28) {
    // two old bores, cut across
    for (const cx of [7, 20]) { disc(cx, Math.min(7, g - 4), 30); rect(cx - 5, g, cx + 5, 12, ROCK); }
    rect(2, g - 5, w - 3, g - 1);
  } else if (!shops || g < 12) {
    // an arcade: vaults seven cells wide, the ribs between them each on an iron column
    rect(2, g - 5, w - 3, g - 1);
    const off = r.int(0, 2);
    for (let x = 2; x <= w - 3; x++) {
      const i = (x + BAY - 2 - off) % BAY;
      if (i < 7) rect(x, g - 5 - ARCH[i], x, g - 5);
      else { rect(x, g - 9, x, g - 5, STEEL); rect(x, g - 4, x, g - 1, SCAFFOLD); }
    }
  } else {
    // shops: a row of rooms over the gallery, party walls between them with a doorway in each, stair hatches down
    rect(2, g - 4, w - 3, g - 1);
    rect(2, g - 10, w - 3, g - 7);
    rect(2, g - 6, w - 3, g - 5, STEEL);
    const off = r.int(0, 2);
    for (let x = 6 + off; x < w - 4; x += 8) {
      put(x, g - 10, STEEL);
      for (const i of [3, 4]) { put(x + i, g - 6, DECK); put(x + i, g - 5, 0); }
    }
  }
  for (const [x, y] of doors) {
    if (x > 2 && x < w - 3) {
      if (y < 7) rect(x - 2, 1, x + 2, g - 1); else { rect(x - 2, g, x + 2, 12); rect(x - 2, g, x + 2, g, DECK); }
    } else {
      const near = x < N, x0 = near ? 1 : w - 6, x1 = near ? 5 : w - 2;
      rect(x0, Math.min(y - 2, g - 4), x1, Math.max(y + 2, g - 1));
    }
  }
  sweep(t);
}

// ---- the hall: a terminus --------------------------------------------------------------------------------------
// A brick barrel vault over the road, its sides upright to SPRING rows up and round from there, with a louvre open along
// the crown between two skylights. At each end a building front seven cells deep; between them, eleven rows up, the
// footbridge the trolley runs on, and balconies on the fronts above it.
const FRONT = 7, SPRING = 9, SHELL = 2;
function hallCell(g, x, y, ry) {
  if (y >= Math.floor(ry) || y < g.top - SHELL) return -1;
  const half = (g.x1 - g.x0) / 2, off = Math.abs(x + 0.5 - g.mid), up = g.fy - y, rise = up - SPRING, tall = g.fy - g.top - SPRING;
  if (rise > 0 && (off / half) ** 2 + (rise / tall) ** 2 > 1) return (off / (half + SHELL)) ** 2 + (rise / (tall + SHELL)) ** 2 <= 1 ? (off < 2 ? AIR : off < 4 ? GLASS : STEEL) : -1;
  if (y >= ry - 6) return AIR;   // the road's own room
  const i = Math.min(x - g.x0, g.x1 - 1 - x);
  if (i < FRONT) {
    if (up > 9 && up % 6 === 5) return i !== 2 && i !== 3 ? STEEL : DECK;
    if (up > 9 && up % 6 === 4) return i !== 2 && i !== 3 ? STEEL : AIR;
    return i === FRONT - 1 && up % 6 === 3 && up > 8 ? STEEL : AIR;   // the lintel over each window
  }
  if (up === 11 || (up > 11 && up % 6 === 5 && i < FRONT + 2)) return STEEL;
  return AIR;
}

// ---- what stands in a square -----------------------------------------------------------------------------------
function features(f, kit) {
  const { k, x0, at, u, clear, offRoad, apart, M } = f, line = lineAt(kit, k);
  const onLine = (xa, ya, xb, yb) => !!line && yb >= line.T - 9 && ya <= line.T + 1;
  if (line) {
    const T = line.T, y = M(T);
    if (k === line.a || k === line.b) {
      const left = k === line.a, xa = left ? x0 + 6 : x0 + N - 6 - ESC_RUN, b = [M(xa), M(T - ESC_RISE), M(xa + ESC_RUN), y];
      if (clear(xa, T - ESC_RISE, xa + ESC_RUN - 1, T - 1)) f.put({ type: 'undercityEscalator', x: (b[0] + b[2]) / 2, y, left, up: left === line.up, box: b }, xa + 3, T - 2);
    } else if (k === line.k0) {
      // the train stands at this end to begin with; its track is the whole line
      const xa = x0 + 1, len = 12;
      f.put({
        type: 'undercityTrain', x: M(xa), y, x1: M((line.k1 + 1) * N - 1 - len), k0: line.k0, k1: line.k1, wait: +(u(3) * 4).toFixed(1),
        box: [M(xa), M(T - 2), M(xa + len), y], danger: [M(line.k0 * N), M(T - 2), M((line.k1 + 1) * N), y],
      }, xa + 5, T);
    }
  }
  // a lift, where there is width for its platform and it is not on the line
  if (u(0) < 0.6) for (let i = 20; i < 32; i += 4) {
    const m = f.machine('lift', i);
    if (!m) break;
    const [lift, x, y] = m, y0 = Math.round(lift.y0 / M(1)) - 2;
    if (!clear(x - 1, y0, x + 2, y - 1) || !offRoad(x - 1, y0, x + 2, y) || onLine(x, y0, x, y)) continue;
    f.put(lift, x, y);
    break;
  }
  // shop windows: a pane in an opening three rows high, with the wall over it
  let panes = 0;
  for (let x = x0 + 1; x < x0 + N - 1 && panes < 3; x++) for (let y = 6; y < kit.H - 1 && panes < 3; y++) {
    if (at(x, y - 4) !== STEEL || at(x, y) === AIR || at(x, y) === DECK || at(x - 1, y - 4) === STEEL || at(x + 1, y - 4) === STEEL) continue;
    if (!clear(x - 1, y - 3, x + 1, y - 1) || !offRoad(x, y - 3, x, y) || onLine(x, y - 3, x, y) || kit.h(x, y, 2) > 0.55) continue;
    f.put({ type: 'undercityPane', x: M(x + 0.5), y: M(y), box: [M(x), M(y - 3), M(x + 1), M(y)] }, x, y);
    panes++;
  }
  // a length of live rail on a dead track, and the box that feeds it
  // (never on a terminus's footbridge, where the trolley runs)
  const bridge = (x, y) => y === f.hall.fy - 11 && x >= f.hall.x0 - 5 && x < f.hall.x1;
  const level = f.runs(5, (m) => m === ROCK || m === STEEL).filter(([xa, , y]) => !bridge(xa, y) && !onLine(xa, y - 3, xa, y) && apart(xa + 2, y));
  const r = f.pick(level, 5);
  if (r && u(6) < 0.6) {
    const xa = r[0] + Math.floor(u(7) * (r[1] - r[0] - 3)), y = r[2], side = u(8) < 0.5 ? 1 : -1, b = [M(xa), M(y - 2), M(xa + 5), M(y)];
    if (clear(xa, y - 2, xa + 4, y - 1)) {
      const rx = side > 0 ? xa : xa + 1;
      f.put({ type: 'undercityRail', x: M(rx + 2), y: M(y), box: b, feed: M(side > 0 ? xa + 4.5 : xa + 0.5), phase: +(u(9) * 4).toFixed(1), danger: [M(rx), M(y - 1), M(rx + 4), M(y)] }, xa + 2, y);
    }
  }
  // a vending machine, on level floor
  const spots = f.floors.filter(([x, y]) => apart(x, y) && !onLine(x, y - 2, x, y) && clear(x - 1, y - 2, x + 1, y - 1) && offRoad(x, y - 2, x, y) && f.isFloor(x - 1, y) && f.isFloor(x + 1, y));
  const v = f.pick(spots, 10);
  if (v && u(11) < 0.6) f.put({ type: 'undercityVendor', x: M(v[0] + 0.5), y: M(v[1]), box: [M(v[0]), M(v[1] - 2), M(v[0] + 1), M(v[1])] }, v[0], v[1]);
}

export const biome = {
  id: 'undercity', name: 'Undercity', look: 'clay', arch: 'vaults', hall: 'station', sets: ['subway'], liquid: null, open: 0.67,
  machines: [], props: ['lantern', 'crate', 'barrel', 'tire'],
  relief: 0.4, cutters: [], tile, hallCell, features,
  cut(x, y, cur, c, kit) {
    const line = c.undercity === undefined ? (c.undercity = lineAt(kit, c.k)) : c.undercity;
    return line ? lineCell(line, x, y, cur, c, kit) : cur;
  },
};

export const look = {
  palette: { core: [0xb9c2b0, 0x924e3a], accent: 0xffb84a },
  rock: { finish: { metal: 'tile', tint: 0xb9c2b0, rust: 0.5, moss: 0.3, grow: 'soot', top: 'rubble' } },
  deck: { finish: DRY_TIMBER }, post: { finish: DRY_TIMBER }, steel: { finish: { metal: 'brick', rust: 0.4 } }, bridge: { finish: MESH },
  cells: cells(SLICK, ASH, MESH, PAD, ZINC),
  liquid: { color: 0x3a5a50, glow: 0 },
  lamps: [0xffb84a, 0xfff1d0], lampWarm: 0xffb84a,
  grade: { tint: 0xe8c890, amount: 0.14 },
  air: ['shafts', 'drips', 'sparks'], backdrop: 'concourse', scour: { color: 0xff4a2a },
};
