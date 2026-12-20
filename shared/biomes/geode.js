// A hollow of amethyst in black basalt. Everything open is round: lenses in the rock, joined by necks a few cells wide,
// and every few squares one great geode with smaller ones budding off it, the road a timber bridge through its middle.
// Crystal beams lie across it from wall to wall, and its walls are lined with real spikes, pointing in.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in geode.parts.js, what the browser draws of its own
// in public/js/render/biomes/geode.js, its tests in test/biomes/geode.test.js.
import { AIR, ROCK, DECK, STEEL, GLASS, BOUNCE, CELL, N, solid } from './cells.js';
import { TIMBER, IRON, MESH, ASH, PAD, cells } from './finishes.js';

const SLOT = 6;          // squares to a great geode: drift.js's HALL_SLOT, since it is the hall
const r2 = (v) => +v.toFixed(2), r3 = (v) => +v.toFixed(3);

// ---- the ground ------------------------------------------------------------------------------------------------

// One tile: a lens the length of it, or two beads on a neck, and a straight neck a few cells wide from every doorway.
// (The doorways come cut as wide as any biome's: they are closed up again and opened only as far as the neck. The tile on
// the other side does the same about the same middle.)
function tile({ w, h, a, put, hubs, doors, onRoad, r }) {
  const wide = w > h, cx = (w - 1) / 2, cy = (h - 1) / 2, voids = [];
  a.fill(ROCK);
  if (!doors.length && !onRoad) return;
  if (r() < 0.5) { const l = r.int(8, 11), s = 3.9 + r() * 0.9; voids.push(wide ? [cx, cy, l, s] : [cx, cy, s, l]); }
  else for (const s of [-1, 1]) { const q = 3.6 + r() * 1.3; voids.push(wide ? [cx + s * 6.5, cy + r.int(-1, 1), q, q] : [cx + r.int(-1, 1), cy + s * 6.5, q, q]); }
  for (const [x0, y0, rx, ry] of voids) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (((x - x0) / rx) ** 2 + ((y - y0) / ry) ** 2 <= 1) put(x, y, AIR);
  const neck = (xa, ya, xb, yb, hw) => {
    const n = Math.ceil(Math.hypot(xb - xa, yb - ya)) || 1, m = Math.ceil(hw);
    for (let i = 0; i <= n; i++) {
      const x = xa + ((xb - xa) * i) / n, y = ya + ((yb - ya) * i) / n;
      for (let q = Math.max(0, Math.floor(y) - m); q <= Math.min(h - 1, y + m); q++) for (let p = Math.max(0, Math.floor(x) - m); p <= Math.min(w - 1, x + m); p++) if ((p - x) ** 2 + (q - y) ** 2 <= hw * hw) a[q * w + p] = AIR;
    }
  };
  if (voids.length > 1) neck(voids[0][0], voids[0][1], voids[1][0], voids[1][1], 1.6);
  const into = (x, y) => { const v = voids.reduce((p, q) => (Math.hypot(q[0] - x, q[1] - y) < Math.hypot(p[0] - x, p[1] - y) ? q : p)); neck(x, y, v[0], v[1], 2.1); };
  for (const [x, y] of doors) { const ex = x === 2 ? 0 : x === w - 3 ? w - 1 : x, ey = y === 2 && x !== 2 && x !== w - 3 ? 0 : y === h - 3 && x !== 2 && x !== w - 3 ? h - 1 : y; neck(ex, ey, x, y, 2.1); into(x, y); }
  if (onRoad) for (const p of hubs) into(p[0], p[1]);
  // (no crumbs left standing between two curves)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const p = y * w + x; if (a[p] && a[p - 1] + a[p + 1] + a[p - w] + a[p + w] < 2) a[p] = AIR; }
  // a thin sheet of crystal out from one wall of a void, over what grows below: it holds until it is hit
  const [x0, y0, , ry] = voids[r.int(0, voids.length - 1)], y = Math.round(y0 + ry * 0.25), side = r() < 0.5 ? -1 : 1, len = r.int(2, 4);
  let x = Math.round(x0);
  while (x > 0 && x < w - 1 && a[y * w + x] === AIR) x += side;
  if (a[y * w + x] === ROCK && Math.abs(x - x0) > len) for (let i = 1; i <= len; i++) a[y * w + x - side * i] = GLASS;
}

// A great geode and what buds off it, worked out once for its hall. u(x, y) is below 1 inside the great void.
const shape = (g, kit) => kit.event('geode:void', g.i, SLOT, () => {
  const rx = (g.x1 - g.x0) / 2 - 1.5, up = Math.min(g.fy - 3, Math.max(g.fy - g.top - 1, rx * 0.95)), dn = Math.max(0, Math.min(kit.H - 3 - g.fy, Math.round(rx * 0.75)));
  const u = (i) => kit.h(g.i, i, 40), lo = g.i * SLOT * N, hi = lo + SLOT * N, buds = [], necks = [];
  const edge = (a) => 1 / Math.hypot(Math.cos(a) / rx, Math.sin(a) / (Math.sin(a) < 0 ? up : Math.max(3, dn)));
  const fits = (b) => b.x - b.r > lo + 2 && b.x + b.r < hi - 2 && b.y - b.r > 2 && b.y + b.r < kit.H - 2
    && Math.hypot(b.x - g.mid, b.y - g.fy) > edge(Math.atan2(b.y - g.fy, b.x - g.mid)) + b.r + 1.4 && !buds.some((o) => Math.hypot(o.x - b.x, o.y - b.y) < o.r + b.r + 1.4);
  const bud = (from, dist, a, r, hw) => {
    const b = { x: from.x + Math.cos(a) * (dist + r), y: from.y + Math.sin(a) * (dist + r), r, ox: Math.cos(a), oy: Math.sin(a) };
    if (!fits(b)) return null;
    buds.push(b);
    necks.push([from.x, from.y, b.x, b.y, hw]);
    return b;
  };
  // up and out to either side, down and out, and straight up: each a bead, and off some a second, smaller
  const ways = [-0.62, -2.52, 0.5, 2.64, -1.57, -1.05, -2.1];
  for (const [j, way] of ways.entries()) {
    const a = way + (u(j) - 0.5) * 0.5, c = { x: g.mid, y: g.fy };
    for (let r = 5.5 + u(j + 10) * 3.5, got = null; r >= 4.5 && !got; r -= 1) {
      got = bud(c, edge(a) + 2 + u(j + 20) * 2.5, a, r, 1.9);
      if (got) for (const k of [0, 1]) bud(got, got.r + 2, a + (k ? -1 : 1) * (0.5 + u(j + 30 + k) * 0.7), 4 + u(j + 50 + k) * 2, 1.7);
    }
  }
  return { rx, up, dn, buds, necks };
});
const inside = (g, s, x, y) => Math.hypot((x + 0.5 - g.mid) / s.rx, y < g.fy ? (g.fy - y) / s.up : s.dn ? (y - g.fy + 1) / s.dn : 9);

function hallCell(g, x, y, ry, kit) {
  return inside(g, shape(g, kit), x, y) <= 1 ? AIR : -1;
}

// The shell round the great geode, and its buds. A cave that came up against the shell is stopped there, so it is whole
// but for its necks and the road. (A bud's is left open on the side away from its parent: a cave it came up against
// there would otherwise be shut in, and filled.)
function cut(x, y, cur, c, kit) {
  const g = c.hall, s = shape(g, kit), q = inside(g, s, x, y);
  if (q <= 1) return cur;
  const px = x + 0.5, py = y + 0.5;
  let shell = (q - 1) * Math.min(s.rx, y < g.fy ? s.up : s.dn || 9) < 2.6;
  for (const b of s.buds) { const d = (px - b.x) ** 2 + (py - b.y) ** 2; if (d <= b.r * b.r) return AIR; if (d <= (b.r + 1.7) ** 2 && (px - b.x) * b.ox + (py - b.y) * b.oy < b.r * 0.8) shell = true; }
  for (const [x0, y0, x1, y1, hw] of s.necks) {
    const dx = x1 - x0, dy = y1 - y0, t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / (dx * dx + dy * dy)));
    if ((px - x0 - dx * t) ** 2 + (py - y0 - dy * t) ** 2 <= hw * hw) return AIR;
  }
  const built = c.piece && x > c.piece.cx - 18 && x < c.piece.cx + 6;
  return shell && !built && (cur === AIR || cur === GLASS) ? ROCK : cur;
}

// ---- what grows in it ------------------------------------------------------------------------------------------

// The beams of a great geode: long crystals from wall to wall over the road, crossing. Each is a straight line through
// open cells with its ends sunk in the rock; every square it crosses brings the pieces whose middles lie in it.
const BEAM_W = 1;        // cells either side of its line kept clear
export const PIECE = 5.4; // m: one piece of a beam
function beams(g, kit, at) {
  const s = shape(g, kit), u = (i) => kit.h(g.i, i, 41), out = [], open = (x, y) => at(Math.floor(x), Math.floor(y)) === AIR, rock = (x, y) => at(Math.floor(x), Math.floor(y)) === ROCK;
  for (let j = 0; j < 3; j++) for (let n = 0; n < 14; n++) {
    // through a point near the middle, sloping one way and then the other, out to the rock on both sides
    const v = j * 60 + n * 4, flip = (j + (u(0) < 0.5 ? 1 : 0)) & 1 ? -1 : 1, t = 0.14 + u(v + 1) * 0.42;
    const px = g.mid + (u(v + 2) - 0.5) * s.rx * 0.7, py = g.fy - s.up * (0.42 + u(v + 3) * 0.42), dx = Math.cos(t), dy = Math.sin(t) * flip;
    if (out.some((o) => o.flip === flip && Math.abs(o.x0 + ((py - o.y0) / (o.y1 - o.y0)) * (o.x1 - o.x0) - px) * Math.abs(dy) < 6)) continue;
    const ends = [-1, 1].map((d) => {
      for (let i = 0; i < 32; i += 0.5) {
        const x = px + dx * d * i, y = py + dy * d * i;
        if (rock(x, y)) return rock(x + dx * d, y + dy * d) ? [x + dx * d * 0.8, y + dy * d * 0.8, i] : null;
        if (y + 1.5 >= kit.floorAt(Math.floor(x)) - 6 || !open(x, y)) return null;
        // (clear either side of it, but where it nears the wall)
        for (const w of [-BEAM_W, BEAM_W]) if (!open(x - dy * w, y + dx * w) && !rock(x + dx * d * 2, y + dy * d * 2) && !rock(x + dx * d * 4, y + dy * d * 4)) return null;
      }
      return null;
    });
    if (!ends[0] || !ends[1] || ends[0][2] + ends[1][2] < 13) continue;
    out.push({ flip, x0: ends[0][0], y0: ends[0][1], x1: ends[1][0], y1: ends[1][1] });
    break;
  }
  return out;
}
// The pieces of a beam whose middles are in the columns [xa, xb): [[x, y]...] in metres, and its angle and their length.
function pieces({ x0, y0, x1, y1 }, xa, xb) {
  const l = Math.hypot(x1 - x0, y1 - y0) * CELL, n = Math.round(l / PIECE), list = [];
  for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, x = x0 + (x1 - x0) * t; if (x >= xa && x < xb) list.push([r2(x * CELL), r2((y0 + (y1 - y0) * t) * CELL)]); }
  return { list, a: r3(Math.atan2(y1 - y0, x1 - x0)), len: r3(l / n / PIECE) };
}

// A spike by its size: how far its point stands out (m), and how many cells its line must be clear for, so that there is
// always a way past it.
export const SPIKES = { teeth: { out: 1.1, room: 5, half: 1.1 }, fang: { out: 2.4, room: 6, half: 0.7 }, spear: { out: 4.2, room: 8, half: 1 } };
const STANDS = 3, STAND = 3, APART = 8;   // stands of spikes in a square at most, spikes in a stand, and cells between two stands: bare rock to fight on

function features(f, kit) {
  const { at, M, x0: X0 } = f, H = kit.H, taken = [];
  let own = 0;   // (a square holds eight things of a biome's own at most)
  const put = (feat, x, y) => { f.put(feat, x, y); own++; };
  const far = (x, y, d) => !taken.some(([a, b, r]) => Math.hypot(a - x, b - y) < d + r);
  const put1 = (feat, x, y, r) => { put(feat, x, y); taken.push([x, y, r]); };
  const cellBox = (x, y) => [M(x), M(y), M(x + 1), M(y + 1)];

  // the beams
  const g = f.hall;
  if (X0 + N > g.x0 - 14 && X0 < g.x1 + 14) for (const b of beams(g, kit, at)) {
    const { list, a, len } = pieces(b, X0, X0 + N);
    const mid = list.find(([x, y]) => at(Math.floor(x / CELL), Math.floor(y / CELL)) === AIR);
    if (!mid) continue;
    put({ type: 'geodeBeam', x: mid[0], y: mid[1], a, len, at: list, box: cellBox(Math.floor(mid[0] / CELL), Math.floor(mid[1] / CELL)) }, Math.floor(mid[0] / CELL), Math.floor(mid[1] / CELL));
    for (const [x, y] of list) for (const d of [-1.2, 0, 1.2]) taken.push([x / CELL + Math.cos(a) * d, y / CELL + Math.sin(a) * d, 1.6]);
  }

  // a crystal that sings, and a polished one that turns rounds: each on a level floor of its own
  const stand = (odds, i, wide, high, make) => {
    if (f.u(i) >= odds) return;
    const list = f.floors.filter(([x, y]) => x > X0 + wide && x < X0 + N - 1 - wide && far(x, y, 4) && [-1, 0, 1].every((d) => at(x + d, y) === ROCK)
      && f.clear(x - wide, y - high, x + wide, y - 1) && f.offRoad(x - wide, y - high, x + wide, y) && f.apart(x, y));
    const s = f.pick(list, i + 1);
    if (s) put1(make(s[0], s[1]), s[0], s[1], 3);
  };
  stand(0.6, 1, 1, 4, (x, y) => ({ type: 'geodeSinger', x: M(x + 0.5), y: M(y), box: [M(x - 1), M(y - 4), M(x + 2), M(y)] }));
  stand(0.4, 3, 1, 3, (x, y) => ({ type: 'geodeMirror', x: M(x + 0.5), y: M(y), box: [M(x - 1), M(y - 3), M(x + 2), M(y)] }));

  // The spikes. Every open cell against rock has a way out (the mean direction away from the rock round it); a spike
  // stands there along it if its line is clear, nothing it could stop a climb to is near, and it keeps off the road.
  const sites = [];
  for (let x = X0 + 1; x < X0 + N - 1; x++) for (let y = 2; y < H - 2; y++) {
    if (at(x, y) !== AIR || !(at(x - 1, y) === ROCK || at(x + 1, y) === ROCK || at(x, y - 1) === ROCK || at(x, y + 1) === ROCK)) continue;
    const fl = kit.floorAt(x);
    if (y >= fl - 6 && y <= fl) continue;
    let nx = 0, ny = 0, bad = false;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
      const m = at(x + a, y + b);
      if (m === DECK || m === BOUNCE || m === GLASS || m === STEEL) bad = true;
      if (solid(m)) { nx -= a; ny -= b; }
    }
    const l = Math.hypot(nx, ny);
    if (bad || l < 9) continue;   // (a ladder, a cap, a sheet by it; or a nook with rock on every side)
    nx /= l; ny /= l;
    let room = 0;
    while (room < 9 && at(Math.floor(x + 0.5 + nx * room), Math.floor(y + 0.5 + ny * room)) === AIR) room++;
    if (room >= SPIKES.teeth.room) sites.push({ x, y, nx, ny, room, u: kit.h(x, y, 42), up: ny < -0.6 });
  }
  const reach = (s, size) => {
    const { out, half } = SPIKES[size], bx = (s.x + 0.5) * CELL, by = (s.y + 0.5) * CELL, xs = [], ys = [];
    for (const [d, w] of [[-0.75, half], [-0.75, -half], [out, 0]]) { xs.push(bx + s.nx * d - s.ny * w); ys.push(by + s.ny * d + s.nx * w); }
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const fits = (s, size) => {
    if (s.room < SPIKES[size].room) return false;
    const [xa, ya, xb, yb] = reach(s, size).map((v) => v / CELL);
    return f.offRoad(Math.floor(xa), Math.floor(ya), Math.floor(xb), Math.floor(yb)) && far(s.x, s.y, size === 'spear' ? 1.5 : 1);
  };
  const order = [...sites].sort((a, b) => a.u - b.u);
  const stood = [], near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let stands = 0, floors = 0;
  for (const s of order) {
    if (stands >= STANDS || own >= 8) break;
    if (!far(s.x, s.y, 2.5) || stood.some((o) => near(o, s) < APART) || (s.up && (floors || f.u(6) < 0.5)) || !f.apart(s.x, s.y)) continue;
    // the tallest that fits, though on a floor seldom the tallest there is
    const size = ['spear', 'fang', 'teeth'].find((k) => fits(s, k) && !(k === 'spear' && (s.up ? s.u * 7919 % 1 > 0.25 : s.u * 7919 % 1 > 0.6)));
    if (!size) continue;
    const of = [[s, size]];
    for (const o of order) {
      if (of.length >= STAND) break;
      const d = near(o, s);
      if (d > 3.2 || d < (size === 'spear' ? 1.9 : 1.5) || o.nx * s.nx + o.ny * s.ny < 0.5 || of.some(([p, k], i) => i && near(p, o) < (k === 'fang' ? 1.6 : 1.5))) continue;
      const small = size !== 'teeth' && d < 2.8 && fits(o, 'fang') ? 'fang' : fits(o, 'teeth') ? 'teeth' : null;
      if (small) of.push([o, small]);
    }
    const all = of.map(([o, k]) => reach(o, k)), danger = [0, 1, 2, 3].map((i) => r2((i < 2 ? Math.min : Math.max)(...all.map((b) => b[i]))));
    if (!f.offRoad(Math.floor(danger[0] / CELL), Math.floor(danger[1] / CELL), Math.floor(danger[2] / CELL), Math.floor(danger[3] / CELL))) continue;
    put1({
      type: 'geodeSpikes', x: M(s.x + 0.5), y: M(s.y + 0.5), box: cellBox(s.x, s.y), danger,
      of: of.map(([o, k]) => [k, M(o.x + 0.5), M(o.y + 0.5), r3(Math.atan2(o.ny, o.nx))]),
    }, s.x, s.y, 2.5);
    stood.push(s);
    stands++;
    if (s.up) floors++;
  }
}

export const biome = {
  id: 'geode', name: 'Geode', look: 'iron', arch: 'geode', hall: 'hollow', sets: ['tower', 'drill'], liquid: null, open: 0.58, frag: 'glass', bounce: true,
  relief: 0.7, cutters: [], tile, hallCell, cut, features,
  machines: [], props: ['boulder', 'lantern'],
};

export const look = {
  palette: { core: [0x86809c, 0x9a6ee6], accent: 0xe8cef4 },
  rock: { finish: { metal: 'basalt', tint: 0x86809c, rust: 0.15, top: 'rubble' } },
  deck: { finish: TIMBER }, post: { finish: TIMBER }, steel: { finish: IRON }, bridge: { finish: MESH },
  cells: cells({ metal: 'crystal', rust: 0 }, ASH, MESH, PAD, TIMBER),
  liquid: { color: 0x3a2a6a, glow: 0.3 },
  lamps: [0xd9b8ff, 0xfff1d0], lampWarm: 0xe8cef4,
  grade: { tint: 0xb49bff, amount: 0.16 },
  air: ['shafts', 'drips'], backdrop: 'crystalwall', scour: { color: 0xff4a5a },
};
