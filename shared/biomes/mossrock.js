// A wet limestone cave under old forest: round chambers joined by meandering passages, flowstone columns where roof
// and floor met, and every few squares the roots of one great tree, come down through the roof like a hand.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in mossrock.parts.js, what the browser draws of its own
// in public/js/render/biomes/mossrock.js, its tests in test/biomes/mossrock.test.js.
import { AIR, ROCK, DECK, N, h3, pass } from './cells.js';
import { TIMBER, MESH, SLICK, FUNGUS, PAD, cells } from './finishes.js';

// ---- the tree's roots --------------------------------------------------------------------------------------------
// One great root to every ROOT_SPAN squares: a trunk down through the roof that throws out limbs, first to one side and
// then the other, the two greatest at its fork; each arches out and droops, and the taproot goes on down between them.
// They are solid and end in mid air, so there is always a way round them, and their backs are a way across; the cave
// has opened into a bell about them. Read by the browser too, which lays the bark on
// (public/js/render/biomes/mossrock.js): pure, from { seed, H, floorAt, biomeAt }.
export const ROOT_SPAN = 5, ROOT_REACH = 25;   // squares; cells either side of the trunk that one takes up
const TRUNK = 2.2;                             // cells: half the trunk's width
export function rootOf(i, s) {
  const u = (n) => h3(i, n, s.seed + 1301), cx = i * ROOT_SPAN * N + ROOT_REACH + Math.floor(u(1) * (ROOT_SPAN * N - 2 * ROOT_REACH));
  if (i < 0 || s.biomeAt(Math.floor((cx - ROOT_REACH) / N)).id !== 'mossrock' || s.biomeAt(Math.floor((cx + ROOT_REACH) / N)).id !== 'mossrock') return null;
  let low = s.H; for (let x = cx - ROOT_REACH; x <= cx + ROOT_REACH; x++) low = Math.min(low, s.floorAt(x));
  low -= 7;   // the lowest a limb may hang: clear of the road's headroom anywhere under it
  const limbs = [], long = u(2) < 0.5 ? -1 : 1;
  // { side, d0, len: from d0 cells out to d0 + len; y0, y1: from and to; r0, r1: how thick }
  const limb = (side, len, y0, y1, n) => {
    const l = { side, d0: 0, len, y0, y1, r0: 1.9, r1: 0.75, ph: u(n) * 6.28 }, d = len * (0.45 + u(n + 1) * 0.15), y = limbY(l, d), room = Math.min(low, y + 7) - y;
    limbs.push(l);
    if (room > 3) limbs.push({ side, d0: d, len: 3.4 + u(n + 2) * 2, y0: y, y1: y + room, r0: 1.1, r1: 0.6, ph: 0 });   // a root off the root
  };
  for (const side of [-1, 1]) {
    const n = side === long ? 10 : 20, len = side === long ? 16 + u(n) * 4 : 11 + u(n) * 4, y1 = low - (side === long ? 0 : u(n + 1) * 5);
    limb(side, len, y1 - Math.min(y1 - 4, len * (0.55 + u(n + 2) * 0.3)), y1, n + 3);
  }
  const fork = Math.max(limbs[0].y0, ...limbs.map((l) => (l.d0 ? 0 : l.y0)));
  for (let y = Math.min(...limbs.map((l) => l.y0)) - 11, n = 30, side = long; y > 5 && n < 70; y -= 8 + u(n + 6) * 4, n += 10, side = -side) limb(side, 9 + u(n) * 5, y, y + 4 + u(n + 1) * 4, n + 2);
  const top = Math.min(...limbs.map((l) => l.y0)) - 4;   // no limb reaches over this
  return { i, cx, fork, top, limbs, tap: Math.min(low, fork + 6 + u(8) * 5), lean: u(9) * 6.28 };
}
// The middle line of a limb at `d` cells out from the trunk's middle, and how far it reaches up and down from that.
export const limbY = (l, d) => { const u = Math.max(0, Math.min(1, (d - l.d0) / l.len)); return l.y0 + (l.y1 - l.y0) * u ** 2.1 - (l.d0 ? 0 : Math.sin(Math.min(1, u * 2.2) * Math.PI) * 1.1) + Math.sin(d * 0.62 + l.ph) * 0.45 * u; };
export const limbR = (l, d) => { const u = Math.max(0, Math.min(1, (d - l.d0) / l.len)), s = ((l.y1 - l.y0) / l.len) * 2.1 * u ** 1.1; return (l.r0 + (l.r1 - l.r0) * u) * Math.sqrt(1 + s * s); };
export const trunkX = (r, y) => r.cx + Math.sin(y * 0.19 + r.lean) * 1.3 + Math.max(0, y - r.fork) ** 1.4 * 0.06 * r.limbs[0].side;
export const trunkR = (r, y) => (y <= r.fork ? TRUNK + 2.4 * Math.exp(-y / 2.5) : Math.max(0.6, TRUNK - (TRUNK - 0.6) * ((y - r.fork) / (r.tap - r.fork))));
/** Whether the cell (x, y) is root. */
export function inRoot(r, x, y) {
  const px = x + 0.5, py = y + 0.5, d = px - r.cx, a = Math.abs(d);
  if (py <= r.tap && Math.abs(px - trunkX(r, py)) <= trunkR(r, py)) return true;
  if (py < r.top) return false;
  for (const l of r.limbs) if (d * l.side > 0 && a >= l.d0 && a <= l.d0 + l.len && Math.abs(py - limbY(l, a)) <= limbR(l, a)) return true;
  return false;
}
// The bell of air about it: open under a roof that follows the limbs out, some cells over their backs.
function inBell(r, x, y, n) {
  const d = x + 0.5 - r.cx, a = Math.abs(d);
  if (y >= 1 && Math.abs(x + 0.5 - trunkX(r, y)) <= TRUNK + 2.5 + n * 4 && y < r.fork) return true;
  for (const l of r.limbs) {
    const past = Math.max(0, a - l.len);
    if (!l.d0 && d * l.side > 0 && past < 4.5 && y > limbY(l, a) - limbR(l, a) - 4 - n * 2.5 + past * past * 0.9 && (l.y1 >= r.fork || y < limbY(l, a) + limbR(l, a) + 4 + n * 3)) return true;
  }
  return false;
}
const rootAt = (x, kit) => kit.event('mossrock root', Math.floor(x / (ROOT_SPAN * N)), ROOT_SPAN, (i) => rootOf(i, kit));

// ---- chambers ----------------------------------------------------------------------------------------------------
// One tile: a round chamber at each hub, floored level, and passages that wander between them and the doorways.
function tile(t) {
  const { w, h, a, put, r } = t;
  const bore = (x0, y0, x1, y1) => {
    // a passage swings either side of the straight way, and swells and narrows as it goes
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1, swing = Math.min(3, len * 0.16) * (r() < 0.5 ? -1 : 1), ph = r() * 6.28, n = Math.ceil(len);
    for (let i = 0; i <= n; i++) {
      const u = i / n, off = Math.sin(u * Math.PI * (len > 14 ? 2 : 1)) * swing;
      t.disc(Math.round(x0 + dx * u - (dy / len) * off), Math.round(y0 + dy * u + (dx / len) * off), 6.3 + 2.6 * Math.sin(i * 0.55 + ph));
    }
  };
  t.link(bore);
  const at = (x, y) => (x < 1 || y < 1 || x >= w - 1 || y >= h - 1 ? 1 : a[y * w + x]), across = [];
  for (const [n, [hx, hy]] of t.hubs.entries()) {
    if (n && !t.onRoad && r() < 0.3) continue;
    const rx = Math.min(r.int(6, 9), w / 2 - 1), ry = r.int(4, 6), floor = hy + Math.ceil(ry * 0.55);
    for (let y = hy - ry; y <= floor; y++) for (let x = Math.round(hx - rx); x <= hx + rx; x++) if (((x - hx) / (rx + 0.4)) ** 2 + ((y - hy) / (ry + 0.4)) ** 2 <= 1) put(x, y, 0);
    // a root grown across a tall chamber, wall to wall, sagging: a way over
    if (ry < 5 || t.onRoad && r() < 0.5) continue;
    across.push([hx, hy, rx]);
  }
  // what the water left hanging in the middle of the air is washed away
  const seen = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (a[p] !== 1 || seen[p]) continue;
    const blob = [p]; seen[p] = 1;
    for (let j = 0; j < blob.length; j++) {
      const q = blob[j], x = q % w;
      for (const n of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) if (n >= 0 && n < w * h && a[n] === 1 && !seen[n]) { seen[n] = 1; blob.push(n); }
    }
    if (blob.length < 12) for (const q of blob) put(q % w, (q / w) | 0, 0);
  }
  for (const [hx, hy, rx] of across) {
    for (const d of [-1, 1]) for (let x = hx + (d > 0 ? 1 : 0); Math.abs(x - hx) <= rx; x += d) {
      const y = hy - (Math.abs(x - hx) > rx * 0.6 ? 2 : 1);
      if (at(x, y) !== 0) break;
      put(x, y, DECK);
    }
  }
}

// The hall: two or three bays under round roofs, a flowstone column coming down where they meet. The columns stand clear
// of the road: what was their foot is the arch it runs under. From the wall at one end or both a shelf juts out over it.
// (worked out once for each hall and kept on it)
function plan(g, kit) {
  const w = g.x1 - g.x0, bays = w >= 38 ? 3 : 2, bw = w / bays, u = (j, n) => kit.h(g.i, j, n), both = u(2, 36) >= 0.4, first = u(1, 36) < 0.5 ? 0 : 1;
  // where the bays meet, how high over the road each column ends, and how high the shelf at each end stands (0: none)
  return {
    bays, bw, at: Array.from({ length: bays + 1 }, (_, j) => g.x0 + j * bw + (j && j < bays ? (u(j, 31) - 0.5) * 5 : 0)), foot: [0, u(1, 32), u(2, 32)].map((v) => 8 + v * 3),
    shelf: [0, 1].map((side) => (both || side === first ? 8 + Math.floor(u(3 + side, 36) * 3) : 0)),
  };
}
function hallCell(g, x, y, ry, kit) {
  if (y < g.top || y >= Math.floor(ry)) return -1;
  const p = g.moss ||= plan(g, kit), n = Math.min(p.bays - 1, Math.floor((x + 0.5 - g.x0) / p.bw));
  for (const j of [n, n + 1]) {
    if (j <= 0 || j >= p.bays) continue;
    const v = (y - g.top) / Math.max(1, ry - p.foot[j] - g.top);
    if (v <= 1 && Math.abs(x + 0.5 - p.at[j]) <= 1.4 + 3.6 * Math.abs(v * 1.75 - 1) ** 2.4 - (v > 0.9 ? 1.2 : 0)) return ROCK;
  }
  for (const side of [0, 1]) {
    const out = side ? g.x1 - 1 - x : x - g.x0, lip = 6 + side;
    if (!p.shelf[side] || out >= lip) continue;
    const f = Math.min(g.fy, Math.floor(ry)) - p.shelf[side];
    if (y >= f && out < lip - Math.max(0, y - f - 1) * 1.8) return ROCK;
    if (y < f && y >= f - 4 && y > g.top) return AIR;
  }
  const xa = p.at[n], xb = p.at[n + 1], u = Math.abs((2 * (x + 0.5) - xa - xb) / (xb - xa)), edge = (n === 0 && x < (xa + xb) / 2) || (n === p.bays - 1 && x > (xa + xb) / 2);
  return y >= g.top + (g.fy - g.top) * (edge ? 0.75 : 0.3) * u * u * u + (kit.noise(x * 0.3, g.i, 33) - 0.3) * 2 ? AIR : -1;
}

// An aven: a chimney the water wore up through the rock, bulb over bulb, with lips of flowstone either side by turns and
// root between them to climb by.
function aven(p, x, y, cur, kit) {
  const up = p.fl - y, top = Math.max(3, p.fl - 22 - Math.floor(kit.h(p.i, 1, 34) * 8));
  if (y < top || up <= 0) return -1;
  const ph = kit.h(p.i, 2, 34) * 6.28, d = x + 0.5 - p.cx - Math.sin(up * 0.21 + ph) * 2, r = 4.1 + Math.sin(up * 0.52 + ph) * 0.9 - (y < top + 2 ? top + 2 - y : 0);
  if (Math.abs(d) > r) return -1;
  const side = Math.floor(up / 6) & 1 ? 1 : -1;
  if (up > 6 && up % 6 === 0 && d * side > 1.2) return cur === ROCK ? ROCK : DECK;
  return up > 6 && up % 6 === 3 && d * side < -0.6 && d * side > -3.4 ? DECK : AIR;
}

// ---- what stands in it (mossrock.parts.js) ------------------------------------------------------------------------
function features(f, kit) {
  const { M, at, u, clear, offRoad, apart } = f;
  // a load on a ledge, held by one stump of root at its lip: [the lip's column, floor row, which way it would go]
  const lips = [];
  for (const [xa, xb, y] of f.runs(3, (m) => m === ROCK)) for (const d of [-1, 1]) {
    const x = d > 0 ? xb : xa;
    if (x + d < f.x0 || x + d >= f.x0 + N || !apart(x, y)) continue;
    let drop = 0; while (drop < 4 && at(x + d, y - 2 + drop) === AIR) drop++;
    if (drop === 4 && !pass(at(x - 3 * d, y))) lips.push([x, y, d]);   // (the corner of a ledge is cut away: three level cells and one behind them)
  }
  const lip = u(0) < 0.75 && f.pick(lips, 1);
  if (lip) {
    const [x, y, d] = lip, far = x - 2 * d, xa = Math.min(x, far), xb = Math.max(x, far);
    f.put({ type: 'mossrockPerch', x: M(x + 0.5), y: M(y), dir: d, load: u(2) < 0.5 ? 'boulder' : 'logs', box: [M(xa), M(y - 2), M(xb + 1), M(y)] }, x, y);
  }
  // stalactites in flat roof, with a clear fall. One over the road comes down only when it is shot down.
  const root = rootAt(f.x0, kit), wood = (x, y) => !!root && inRoot(root, x, y);
  const hangs = f.ceils.filter(([x, y]) => clear(x - 1, y + 1, x + 1, y + 5) && !pass(at(x - 1, y)) && !pass(at(x + 1, y)) && offRoad(x, y + 1, x, y + 3));
  for (let n = 0; n < 3; n++) {
    const s = f.pick(hangs.filter(([x, y]) => at(x, y) === ROCK && !wood(x, y) && apart(x, y)), 3 + n);
    if (!s) break;
    const [x, y] = s, fl = kit.floorAt(x);
    let foot = y + 1; while (foot < y + 24 && at(x, foot) === AIR) foot++;
    const free = foot <= fl - 5 || y >= fl;   // nothing under it is road
    f.put({ type: 'mossrockStalactite', x: M(x + 0.5), y: M(y + 1), box: [M(x), M(y + 1), M(x + 1), M(y + 4)], ...(free && foot - y < 18 && { reach: M(foot - y - 1), danger: [M(x) + 0.1, M(y + 1), M(x + 1) - 0.1, M(foot)] }) }, x, y);
  }
  // ropes of root with a burl on the end, from the great root's limbs where there are any
  const ropes = f.ceils.filter(([x, y]) => clear(x, y + 1, x, y + 1) && clear(x - 1, y + 2, x + 1, y + 5) && offRoad(x - 1, y + 1, x + 1, y + 5)), limbs = ropes.filter(([x, y]) => wood(x, y));
  for (let n = 0; n < 2; n++) {
    const s = u(8 + n) < (n ? 0.3 : limbs.length ? 0.8 : 0.35) && f.pick((limbs.length ? limbs : ropes).filter(([x, y]) => apart(x, y)), 10 + n);
    if (s) f.put({ type: 'mossrockVine', x: M(s[0] + 0.5), y: M(s[1] + 1), links: 4, box: [M(s[0]), M(s[1] + 1), M(s[0] + 1), M(s[1] + 5)] }, s[0], s[1]);
  }
}

export const biome = {
  id: 'mossrock', name: 'Mossrock', look: 'moss', arch: 'cave', hall: 'arena', sets: ['aven'], pieces: { aven }, liquid: null, open: 0.64,
  relief: 0.75, cutters: ['tube'], tile, hallCell,
  cut(x, y, cur, c, kit) {
    const r = c.mossRoot === undefined ? c.mossRoot = rootAt(x, kit) : c.mossRoot;   // (c is made for one square, and a square has one)
    if (!r || Math.abs(x - r.cx) > ROOT_REACH) return cur;
    if (inRoot(r, x, y)) return ROCK;
    return !pass(cur) && y < c.ry && inBell(r, x, y, kit.noise(x * 0.2, y * 0.2, 35)) ? AIR : cur;
  },
  features, machines: [], props: ['log', 'boulder', 'lantern'],
};

export const look = {
  palette: { core: [0x7e7c76, 0x688a3a, 0x5a6e52], accent: 0xffc070 },
  rock: { finish: { metal: 'concrete', rust: 0.35, moss: 0.6, under: 'roots' } },
  deck: { finish: TIMBER }, post: { finish: TIMBER }, steel: { finish: { metal: 'painted', tint: 0x5a6e52, rust: 0.45 } }, bridge: { finish: MESH },
  cells: cells(SLICK, FUNGUS, MESH, PAD, TIMBER),
  liquid: { color: 0x2a6a5a, glow: 0 },
  lamps: [0xffc070, 0xfff1d0, 0x7cffb0], lampWarm: 0xfff1d0,
  grade: { tint: 0x9ab87a, amount: 0.1 },
  air: ['drips', 'fireflies', 'wisp'], backdrop: 'rootmats', scour: { color: 0xff6b1a },
};
