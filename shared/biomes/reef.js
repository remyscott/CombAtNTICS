// A breakers' yard: whole ships lying where they were dropped, on their keels, on their decks, or stood on end with
// the bow in the air, and the road goes through them. Dark plate, red rust, a salt bloom on it.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in reef.parts.js, what the browser draws of its own
// in public/js/render/biomes/reef.js, its tests in test/biomes/reef.test.js.
//
// The ground is drawn in `cut`, whole, over whatever the tiles made (they show only in a tile that runs on into the
// next biome). From the front:
//   halls    the breaking floor: wide and clear, a gantry over it for the magnet (reef.parts.js)
//   ships    between one hall and the next, the road through their holds: right way up, keel up, stood on end, or
//            stripped to the ribs. More stacked above, and more buried under the road where there is the depth. A shell
//            two cells thick, a holed deck inside, a bridge house aft, a raked mast; hatches in the deck (to drop
//            through) and plates gone from the bottom are the ways in
//   bales    crushed scrap stacked in steps where there is no room for a ship, the road tunnelled through
//   roof     the bellies of the hulls piled higher still
//   bed      packed scrap under the road
import { AIR, ROCK, DECK, STEEL, SCAFFOLD, N, h3, open, solid } from './cells.js';
import { PAINTED, ZINC, MESH, SHEET, SLICK, ASH, PAD, cells } from './finishes.js';

const HALLS = 6, BERTH = HALLS * N, SHELL = 2.1, BELLY = 27, ABOVE = 44;
// Where hall i stands (as shared/drift.js lays them; test/biomes/reef.test.js holds the two together).
export const hallSpan = (seed, i) => { const w = 28 + Math.floor(h3(i, 1, seed + 50) * 17), x0 = i * BERTH + Math.floor(h3(i, 2, seed + 50) * (BERTH - w)); return [x0, x0 + w]; };

// A ship. Cells: cx cy its middle, L long, D deep, ang its lean (radians); dir which way the bow points; flip keel up;
// end stood on its stern; ribs stripped of its plates; cargo boxes still on deck; aloft stacked over another;
// low buried.
const ship = (seed, h) => {
  const co = Math.cos(h.ang), si = Math.sin(h.ang), top = h.D / 2 + 9;   // (9: the bridge house and the mast)
  return { seed, co, si, rx: (Math.abs(co) * h.L) / 2 + Math.abs(si) * top + 1, ry: (Math.abs(si) * h.L) / 2 + Math.abs(co) * top + 1, ...h };
};
// What lies on the road between hall i and the next: { ships, bones, bales }.
const berth = (kit, i) => kit.event('reef:berth', i, HALLS * 2, () => {
  const out = { ships: [], bones: [], bales: [] }, xa = i < 0 ? 0 : hallSpan(kit.seed, i)[1], xb = hallSpan(kit.seed, i + 1)[0], n = Math.max(1, Math.round((xb - xa) / 44)), w = (xb - xa) / n;
  for (let j = 0; j < n; j++) {
    const u = (a) => kit.h((i + 2) * 4 + j, a, 1), cx = xa + w * (j + 0.5), road = kit.roadY(cx), seed = i * 4 + j, dir = u(1) < 0.5 ? -1 : 1, kind = u(0);
    if (w < 24) { if (w > 7) out.bales.push({ x: cx, w: w / 2 + 2, y: road - 9 - u(2) * 8 }); continue; }
    if (kind < 0.24 && road > 31) out.ships.push(ship(seed, { cx, cy: road - 12, L: 40 + u(3) * 6, D: 12 + u(4) * 2, ang: -(1.02 + u(5) * 0.24) * dir, dir, flip: false, end: true }));
    else if (kind < 0.44) out.bones.push({ x: cx, w: Math.min(w, 46) / 2, up: 12 + u(3) * 2.5, seed, road });
    else {
      const D = 15 + u(4) * 3, L = Math.min(48, Math.max(30, w + 2));
      out.ships.push(ship(seed, { cx, cy: road - D / 2 + 2, L, D, ang: (u(5) - 0.5) * 0.36, dir, flip: kind > 0.84, cargo: u(6) < 0.75 }));
    }
  }
  return out;
});
// Stacked above those, each leaning the other way to its neighbour, so that their ends come near to meeting.
const aloft = (kit, i) => kit.event('reef:aloft', i, 4, () => {
  const out = [], mid = (i + 0.5) * ABOVE;
  for (let j = 0, y = kit.roadY(mid) - 35; y > 6; j++, y -= 25) {
    const u = (a) => kit.h(i * 8 + j, a, 2);
    if (u(0) < 0.12) continue;
    out.push(ship(i * 8 + j + 5000, { cx: mid + (u(2) - 0.5) * 10, cy: y + (u(6) - 0.5) * 4, L: 32 + u(3) * 12, D: 11 + u(4) * 3, ang: ((i + j) & 1 ? 1 : -1) * (0.1 + u(5) * 0.4), dir: u(1) < 0.5 ? -1 : 1, flip: u(7) < 0.25, ribs: u(8) < 0.3, aloft: true, cargo: u(9) < 0.7 }));
  }
  return out;
});
// Buried, long enough to run into the next; two shafts come down to each from the road, at its hatches.
const buried = (kit, i) => kit.event('reef:buried', i, 4, () => {
  const out = [], cx = (i + 0.5) * ABOVE;
  for (let j = 0, y = kit.roadY(cx) + 5; ; j++) {
    const u = (a) => kit.h(i * 8 + j, a, 3), L = 50, ang = (u(5) - 0.5) * 0.16, lean = Math.abs(ang) * L * 0.4, D = Math.min(13 + u(4) * 4, kit.H - 2 - y - lean);
    if (D < 10) break;
    out.push(ship(i * 8 + j + 9000, { cx, cy: y + lean / 2 + D / 2, L, D, ang, dir: u(1) < 0.5 ? -1 : 1, flip: false, low: true }));
    y += lean + D + 5;
  }
  return out;
});
// What the roof hangs down to over column x: bellies side by side, sharp cusps between them.
const roof = (kit, x) => {
  const i = Math.floor(x / BELLY), t = ((x + 0.5) / BELLY - i) * 2 - 1;
  return 1.5 + Math.sqrt(Math.max(0, 1 - t * t)) * (3 + kit.h(i, 0, 4) * 0.11 * kit.H);
};

// The outline of a ship at t (0 the stern, 1 the bow): its deck and its keel, down from its middle.
export const deckAt = (s, t) => -s.D / 2 - (t > 0.75 ? ((t - 0.75) * 4) ** 2 * 1.5 : 0);
export const keelAt = (s, t) => -s.D / 2 + s.D * (t < 0.14 ? 0.5 + 0.5 * Math.sqrt(t / 0.14) : t > 0.68 ? 1 - 0.9 * ((t - 0.68) / 0.32) ** 2 : 1);
// Whether (u, v) (along the ship from its middle, bow ahead; down from its middle) is within its outline.
const within = (s, u, v) => { const t = u / s.L + 0.5; return t >= 0 && t <= 1 && v >= deckAt(s, t) && v <= keelAt(s, t); };
// Cell of ship s at (x, y), or -1 outside it.
const shipCell = (s, x, y, kit) => {
  const dx = x + 0.5 - s.cx, dy = y + 0.5 - s.cy;
  if (Math.abs(dx) > s.rx || Math.abs(dy) > s.ry) return -1;
  const u = (dx * s.co + dy * s.si) * s.dir, w = dy * s.co - dx * s.si, v = s.flip ? -w : w, top = -s.D / 2, t = u / s.L + 0.5;
  if (!within(s, u, v)) {
    if (s.ribs || s.low || s.flip || v > top) return -1;
    // the bridge house over the stern third, stepped back as it goes up, then the funnel, raked
    const a = u + s.L * 0.42, b = top - v, f = a - 12 + b * 0.25;
    if ((a >= 0 && a < 9.5 && b <= 3.6) || (a >= 1 && a < 7.5 && b <= 6.6) || (a >= 2 && a < 5.5 && b <= 8.6) || (f >= 0 && f < 3.4 && b <= 5.6)) return STEEL;
    // forward, what cargo is left, in stacks of boxes three cells long (a hatch's width between them); or the mast
    if (s.cargo) {
      const p = u - s.L * 0.5 + s.L * 0.45, n = Math.floor(p / 8.4), q = p - n * 8.4;
      return n >= 0 && n < 2 && q < 6 && b <= 2 * Math.floor(1 + kit.h(s.seed, n * 2 + (q >= 3 ? 1 : 0), 8) * 3.6) ? STEEL : -1;
    }
    const m = u - s.L * 0.2 + b * 0.12;
    return !s.end && ((Math.abs(m) < 0.6 && b < 9) || (b > 5.5 && b < 6.5 && Math.abs(m) < 2.6)) ? SCAFFOLD : -1;
  }
  if (s.ribs) {
    // stripped: the keel, and ribs up from it, broken off at their own heights
    if (!within(s, u, v + SHELL)) return ROCK;
    const n = Math.floor(u / 6 + 40), r = u - (n - 40) * 6, tall = s.D * (0.35 + 0.5 * kit.h(s.seed, n, 5));
    return r < 1.3 && Math.abs(t - 0.5) < 0.42 && !within(s, u, v + tall) ? STEEL : AIR;
  }
  if (!(within(s, u - SHELL, v) && within(s, u + SHELL, v) && within(s, u, v - SHELL) && within(s, u, v + SHELL))) {
    const deckSide = v < top + SHELL + 0.3;
    // the ways in: hatches in the deck, plates gone from the bottom, the stern stove in (the road opens both ends of a
    // ship that lies on it, so that one keeps her plates)
    const onRoad = !s.end && !s.aloft && !s.low, most = s.end || s.aloft || s.flip ? 1 : 2;
    if (deckSide) return Math.abs(t - 0.5) < 2.1 / s.L || (most > 1 && Math.abs(t - 0.72) < 2.1 / s.L) ? (s.flip || s.end || v >= top + 1 ? AIR : DECK) : ROCK;
    for (let n = 0; n < (onRoad && !s.flip ? 0 : most); n++) if (Math.abs(t - 0.28 - n * 0.4 - kit.h(s.seed, n, 4) * 0.12) < (1.8 + kit.h(s.seed, n + 2, 4)) / s.L) return AIR;
    return !onRoad && t < 0.09 && v > top + 3 && v < top + 7 ? AIR : ROCK;
  }
  // inside: on end, level landings from wall to wall with a gap; otherwise a deck along the middle, holed
  if (s.end) { const n = Math.floor((y - Math.floor(s.cy) + 60) / 6), e = dx - (dy * s.co) / s.si; return (y - Math.floor(s.cy) + 60) % 6 === 0 && Math.abs(e - (n & 1 ? 3 : -3)) > 1.6 ? DECK : AIR; }
  return Math.abs(v + s.D * 0.04) < 0.5 && kit.h(s.seed, Math.floor(u / 5), 6) < 0.62 ? DECK : AIR;
};

// What of this reaches square k (the browser asks too, to draw the far side of every hull: render/biomes/reef.js).
export const reaching = (kit, k) => {
  const xa = k * N, xb = xa + N, near = (s) => s.cx + s.rx > xa && s.cx - s.rx < xb, i = Math.floor(k / HALLS), m = Math.floor(xa / ABOVE);
  const road = [i - 1, i].map((j) => berth(kit, j));
  return {
    ships: road.flatMap((b) => b.ships).filter(near),
    stacked: [m - 1, m, m + 1].flatMap((j) => (j < 0 ? [] : aloft(kit, j))).filter(near),
    under: [m - 1, m, m + 1].flatMap((j) => (j < 0 ? [] : buried(kit, j))).filter(near),
    bones: road.flatMap((b) => b.bones), bales: road.flatMap((b) => b.bales),
  };
};

// What stands in a square (reef.parts.js makes them).
const features = (f, kit) => {
  const { at, M, u, x0 } = f;
  // the yard's magnet, under the gantry of the hall whose middle is in this square: as long a run as is clear
  const g = f.hall;
  if (Math.floor(g.mid / N) === f.k) {
    const y0 = g.fy - 13, xa = Math.max(x0, Math.ceil(g.mid) - 8), xb = Math.min(x0 + N, Math.floor(g.mid) + 8);
    let best = null;
    for (let a = xa; a < xb; a++) for (let b = a, y1 = kit.H; b < xb; b++) {
      y1 = Math.min(y1, kit.floorAt(b) - 7);
      if (y1 - y0 < 3 || at(b, y0 - 1) !== STEEL || !f.clear(b, y0, b, y1)) break;
      if (b - a >= 5 && b - a > (best ? best[1] - best[0] : 0)) best = [a, b, y1];
    }
    if (best) {
      const [a, b, y1] = best, x = (a + b + 1) / 2;
      f.put({ type: 'reefMagnet', x: M(x), y: M(y0), x0: M(a), x1: M(b + 1), y1: M(y1 + 1), far: M(Math.max(kit.floorAt(a + 1), kit.floorAt(b - 1)) - y1 - 1), phase: +(u(0) * 16).toFixed(1), box: [M(a), M(y0), M(b + 1), M(y1 + 1)] }, Math.floor(x), y0 + 2);
    }
  }
  // an anchor on its chain, where it would fall a long way, over the road for choice
  if (u(1) < 0.62) {
    const under = f.ceils.filter(([x, y]) => (x < g.x0 || x >= g.x1 || y !== g.fy - 14) && x > x0 && x < x0 + N - 1 && solid(at(x - 1, y)) && solid(at(x + 1, y)) && f.apart(x, y) && f.apart(x, y + 4) && f.clear(x - 1, y + 1, x + 1, y + 6) && f.offRoad(x - 1, y + 1, x + 1, y + 6));
    const s = f.pick(under.filter(([x, y]) => kit.floorAt(x) > y && f.clear(x, y + 1, x, kit.floorAt(x) - 1)), 2) || f.pick(under, 2);
    if (s) f.put({ type: 'reefAnchor', x: M(s[0] + 0.5), y: M(s[1] + 1), box: [M(s[0] - 1), M(s[1] + 1), M(s[0] + 2), M(s[1] + 6)] }, s[0], s[1] + 3);
  }
  // crushed cars, stacked as high as they will just stand
  if (u(3) < 0.6) {
    const s = f.pick(f.floors.filter(([x, y]) => f.isFloor(x - 1, y) && f.isFloor(x + 1, y) && f.apart(x, y) && f.clear(x - 1, y - 4, x + 1, y - 1) && f.offRoad(x - 1, y - 4, x + 1, y)), 4);
    if (s) f.put({ type: 'reefStack', x: M(s[0] + 0.5), y: M(s[1]), n: 3 + Math.floor(u(5) * 2), seed: Math.floor(u(6) * 1000), box: [M(s[0] - 1), M(s[1] - 4), M(s[0] + 2), M(s[1])] }, s[0], s[1]);
  }
  // torn plating and rebar, out of a floor, a wall or a roof; at a broken edge for choice
  for (let n = 0; n < 2; n++) {
    let found = null;
    for (let t = 0; t < 40 && !found?.lip; t++) {
      const i = 20 + n * 200 + t * 3, x = x0 + 1 + Math.floor(u(i) * (N - 2)), y = 3 + Math.floor(u(i + 1) * (kit.H - 6)), turn = Math.floor(u(i + 2) * 4);
      // out of the surface (nx, ny), along it (ax, ay); (x, y) is the first of its two solid cells
      const nx = [0, 1, 0, -1][turn], ny = [-1, 0, 1, 0][turn], ax = ny ? 1 : 0, ay = ny ? 0 : 1;
      if (!solid(at(x, y)) || !solid(at(x + ax, y + ay)) || !open(at(x + nx, y + ny))) continue;
      const xa = Math.min(x + nx, x + 2 * nx), ya = Math.min(y + ny, y + 2 * ny), xb = Math.max(x + nx, x + 2 * nx) + ax, yb = Math.max(y + ny, y + 2 * ny) + ay;
      if (xa < x0 || xb >= x0 + N || !f.clear(xa, ya, xb, yb) || !f.offRoad(xa - 1, ya - 1, xb + 1, yb + 1) || !f.apart(x, y)) continue;
      const lip = !solid(at(x - ax, y - ay)) || !solid(at(x + 2 * ax, y + 2 * ay));
      if (lip || !found) found = { x, y, turn, lip, box: [M(xa), M(ya), M(xb + 1), M(yb + 1)], sx: x + (ax ? 1 : nx > 0 ? 1 : 0), sy: y + (ay ? 1 : ny > 0 ? 1 : 0) };
    }
    if (found) f.put({ type: 'reefTear', x: M(found.sx), y: M(found.sy), turn: found.turn, rebar: u(10 + n) < 0.4, box: found.box, danger: found.box }, found.x, found.y);
  }
};

export const biome = {
  id: 'reef', name: 'Scrap Reef', look: 'iron', arch: 'stacks', hall: 'tiers', sets: ['wreck'], liquid: null, open: 0.61,
  relief: 0.7, cutters: [],
  machines: ['ball', 'fan'], props: ['tire', 'cableDrum', 'crateSteel', 'barrel'],
  hallCell: (g, x, y, ry) => {
    if (y < g.top || y >= ry) return -1;
    const a = Math.min(x - g.x0, g.x1 - 1 - x), up = g.fy - y, m = Math.abs(x + 0.5 - g.mid);
    if ((up === 14 || up === 15) && m < 9) return STEEL;
    if (up > 15 && m > 7 && m < 8) return SCAFFOLD;
    return up > 5 && (up - 8) % 5 === 0 && a < 3 + ((up * 7 + g.i * 3) % 4) ? (a < 3 ? STEEL : DECK) : AIR;   // staging up both sides
  },
  features,
  pieces: { wreck: () => -1 },   // (its ships are laid in `cut`, between the halls)
  cut: (x, y, cur, c, kit) => {
    const g = c.hall, ry = c.ry, R = (c.reef ??= reaching(kit, c.k));
    if (x >= g.x0 && x < g.x1 && y >= g.top && y < ry) return cur;
    if (y >= ry) {
      for (const s of R.under) {
        const v = shipCell(s, x, y, kit);
        if (v >= 0) return v;
        if (y < s.cy && (Math.abs(x + 0.5 - s.cx) < 2 || Math.abs(x + 0.5 - s.cx - s.dir * s.co * s.L * 0.22) < 2)) return AIR;
      }
      return ROCK;
    }
    // (a ship keeps her hold under the roof, but what stood on her deck is packed into it)
    const deep = roof(kit, x), seen = (v) => (v === STEEL && y < deep ? ROCK : v);
    for (const s of R.ships) { const v = shipCell(s, x, y, kit); if (v >= 0) return seen(v); }
    for (const b of R.bones) {
      // a ship's bones, keel up: the road runs under her ribs
      const dx = x + 0.5 - b.x, up = b.road - y, arch = b.up - 7.5 * (dx / b.w) ** 2;
      if (Math.abs(dx) > b.w || up > arch) continue;
      if (up > arch - 2) return ROCK;
      const n = Math.floor(dx / 6 + 40);
      return dx - (n - 40) * 6 < 1 && up > 5 + kit.h(b.seed, n, 5) * 5 ? STEEL : AIR;
    }
    for (const b of R.bales) if (y >= b.y + Math.floor(Math.abs(x + 0.5 - b.x) / 2.5) * 3 && Math.abs(x + 0.5 - b.x) < b.w) return STEEL;
    for (const s of R.stacked) { const v = shipCell(s, x, y, kit); if (v >= 0) return seen(v); }
    return y < deep ? ROCK : AIR;
  },
};

export const look = {
  palette: { core: [0x545864, 0x8a4620, 0x347074], accent: 0x6fd3ff },
  rock: { finish: { metal: 'tungsten', rust: 0.55, moss: 0.3, grow: 'salt' } },
  deck: { finish: PAINTED }, steel: { finish: SHEET }, bridge: { finish: MESH },
  cells: cells(SLICK, ASH, MESH, PAD, ZINC),
  liquid: { color: 0x2c4a52, glow: 0 },
  lamps: [0x6fd3ff, 0xffc070], lampWarm: 0xffc070,
  grade: { tint: 0xc89a78, amount: 0.1 },
  air: ['shafts', 'sparks', 'drips'], backdrop: 'hulks', scour: { color: 0xff7a2a },
};
