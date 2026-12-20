// A cavern the fungus has taken: giant mushrooms are the landform. Thick stems stand up out of the ground and carry
// broad domed caps at every height; bracket fungus steps up the stems and the walls; what rock is left between is
// bubbled out into strings of round chambers. A giant puffball stands over the road here and there, hollow, and under
// other stretches of it lies a well of rot.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in mycelium.parts.js, what the browser draws of its own
// in public/js/render/biomes/mycelium.js, its tests in test/biomes/mycelium.test.js.
import { DRY_TIMBER, MESH, SLICK, FUNGUS, cells } from './finishes.js';
import { AIR, ROCK, LIQUID, SOFT, BOUNCE, N } from './cells.js';

const ID = 'mycelium';

// ---- wells of rot ----
// A bowl of rot under the road, which crosses it on planks: one to a WELL_SLOT of squares, about three times in five.
const WELL_SLOT = 5, WELL_R = 14, WELL_D = 8;
const wellAt = (kit, i) => kit.event(ID + ':well', i, WELL_SLOT, () => {
  if (i < 0 || kit.h(i, 0, 21) > 0.62) return null;
  const cx = i * WELL_SLOT * N + WELL_R + 2 + Math.floor(kit.h(i, 1, 21) * (WELL_SLOT * N - 2 * WELL_R - 4));
  for (const x of [cx - WELL_R, cx, cx + WELL_R]) if (kit.biomeAt(Math.floor(x / N)).id !== ID) return null;
  return { cx, fl: kit.floorAt(cx) };
});
const wellsBy = (kit, k) => { const i = Math.floor(k / WELL_SLOT); return [wellAt(kit, i - 1), wellAt(kit, i), wellAt(kit, i + 1)].filter(Boolean); };
function wellCell(w, x, y, kit) {
  const dx = (x - w.cx) / WELL_R, dy = (y - w.fl) / (WELL_D + 0.6), d = dx * dx + dy * dy;
  if (Math.abs(dx) > 1.2 || y >= kit.H - 1) return -1;
  if (y < w.fl) return y >= kit.floorAt(x) && Math.abs(dx) < 0.8 ? AIR : -1;
  if (d > 1.35) return -1;
  return d > 1 ? (y > w.fl + 2 ? ROCK : -1) : y <= w.fl + 2 ? AIR : LIQUID;
}

// ---- the giant mushrooms ----
// One to a square at most in each of three storeys: 0 over the road, 1 in the deep ground under a high road, 2 on a ledge of
// its own in the upper half of a tall strip. { cx, top (the crown's row), hw (half the cap's width), hh (its height),
// s (half the stem's width, beside its middle column), base (the row its stem stands on), low, high, side }
const gapAt = (kit, i, storey) => kit.h(i, 0, 11 + storey) < [0.1, 0.2, 0.25][storey];   // no mushroom here
const middle = (kit, i, storey) => i * N + 3 + Math.floor(kit.h(i, 1, 11 + storey) * 8);
const shroomAt = (kit, i, storey) => kit.event(ID + ':cap' + storey, i, 1, () => {
  const u = (n) => kit.h(i, n, 11 + storey);
  if (i < 0 || gapAt(kit, i, storey)) return null;
  const cx = middle(kit, i, storey), fl = kit.floorAt(cx), tall = fl >= 48, big = u(2) < 0.45, low = storey === 1;
  if (storey === 2 && !tall) return null;
  if (low && wellsBy(kit, i).some((w) => Math.abs(w.cx - cx) < 32)) return null;   // (a well has the ground to itself)
  const hh = big ? 4 : 3, base = low ? kit.H - 2 : storey ? fl - 31 : fl;
  // (a whole mushroom or none: never one cut in half by the next biome)
  for (const k of [i - 1, i + 1]) if (kit.biomeAt(k).id !== ID) return null;
  // (a cap stops short of the next one's stem)
  let hw = big ? 8 + Math.floor(u(4) * 3) : 5 + Math.floor(u(4) * 2);
  for (const j of [i - 1, i + 1]) if (!gapAt(kit, j, storey)) hw = Math.min(hw, Math.max(4, Math.abs(middle(kit, j, storey) - cx) - 4));
  // neighbours stand tall and short by turns, so the caps come at several heights
  const least = hh + (storey === 2 ? 5 : 8), most = Math.min(low ? base - fl - 8 : base - 6, tall ? 24 : 32);
  if (most < least) return null;
  const rise = least + Math.floor((most - least) * ((i + storey) & 1 ? 0.5 + 0.5 * u(5) : 0.45 * u(5)));
  return { cx, top: base - rise, hw, hh, s: big ? 2 : 1, base, low, high: storey === 2, side: u(6) < 0.5 ? -1 : 1 };
});
const around = (kit, k) => {
  const out = [];
  for (let i = k - 1; i <= k + 1; i++) for (let s = 0; s < 3; s++) { const m = shroomAt(kit, i, s); if (m) out.push(m); }
  return out;
};
// The round clearing a mushroom stands in: how far in from its rim (x, y) is, in cells (negative: outside it). Where two
// come near each other they run together, so no sliver of rock is left hanging between them.
const inRim = (m, x, y) => {
  const c = m.top + 2, r = m.hw + 5, t = y < c ? (c - y) / 9 : (y - c) / Math.max(1, m.base - c);
  return t >= 1 ? -9 : r * (y < c ? Math.sqrt(1 - t * t) : 1 - 0.45 * t * t) - Math.abs(x - m.cx);
};
const clearing = (own, x, y, deep) => {
  let a = -9, b = -9;   // the two it is deepest in
  for (const m of own) if (m.low === deep) { const d = inRim(m, x, y); if (d > a) { b = a; a = d; } else if (d > b) b = d; }
  return b > -4 ? a + 0.3 * (b + 4) : a;
};
// What of the mushroom is at dx columns from its middle, row y: ROCK, SOFT (gills and brackets), or -1.
function shroomCell(m, dx, y) {
  const ad = Math.abs(dx), lip = m.top + m.hh;
  if (y >= m.top && y < lip) { const t = (lip - y - 0.5) / m.hh; return ad <= m.hw * Math.sqrt(1 - t * t * 0.96) ? ROCK : -1; }
  if (y < m.top) return -1;
  if (y === lip && ad <= m.hw - 2) return SOFT;   // the gills
  const foot = m.base - 6;       // the road runs through the foot of it, under row `foot`
  if (m.low || m.high || y < m.base) {
    if (y >= m.base) return m.high && y < m.base + 5 && ad <= 7 - (y - m.base) * 1.5 ? ROCK : -1;   // (the ledge it stands on)
    const up = (m.low || m.high ? m.base : foot) - y, flare = up < 1 ? 3 : up < 2 ? 2 : up < 4 ? 1 : 0, neck = y < lip + 2 ? 1 : 0;
    if (ad <= m.s + flare + neck) return ROCK;
    // brackets up the stem, one side and then the other
    const n = y - lip;
    if (up >= 4 && n >= 4 && n % 3 === 1) { const side = ((n / 3) | 0) & 1 ? 1 : -1, out = dx * side - m.s; if (out > 0 && out <= 3) return SOFT; }
    return -1;
  }
  // the root of it, into the ground under the road
  const dn = y - m.base;
  return dn < 8 && ad <= Math.max(0, m.s + 3 - (dn >> 1)) ? ROCK : -1;
}

// A puffhouse (below) keeps the mushrooms out of its own space.
const inHouse = (p, x, y) => !!p && p.type === 'puffhouse' && Math.hypot(x - p.cx, y - (p.fl - 8)) <= 10.9;

// Upright rock faces in a square with room beside them for a bracket: [x, y, the way it grows], (x, y) the open cell.
const wallsIn = (f, kit) => {
  const out = [], rocky = (x, y) => f.at(x, y) === ROCK;
  for (let x = f.x0 + 1; x < f.x0 + N - 1; x++) for (let y = 5; y < kit.H - 4; y++) for (const d of [1, -1]) {
    if (rocky(x - d, y) && rocky(x - d, y - 1) && rocky(x - d, y + 1) && f.at(x, y) === AIR && f.offRoad(Math.min(x, x + d), y - 1, Math.max(x, x + d), y + 1) && f.clear(Math.min(x, x + 2 * d), y - 3, Math.max(x, x + 2 * d), y + 2)) out.push([x, y, d]);
  }
  return out;
};

export const biome = {
  id: ID, name: 'Mycelium', look: 'moss', arch: 'bulbs', hall: 'pillars', sets: ['puffhouse'], liquid: 'rot', open: 0.6, cover: 0.5, pools: 0.8, bounce: true,
  relief: 0.8, cutters: ['tube'],
  machines: [], props: ['puffball', 'log'],

  // strings of bubbles from every doorway to the middle of the tile, swelling to a chamber there
  tile(t) {
    const { r, doors, hubs, disc } = t;
    const beads = (x, y, tx, ty) => {
      const n = Math.max(1, Math.round(Math.hypot(tx - x, ty - y) / 2)), bend = (r() - 0.5) * 6;
      for (let i = 0; i <= n; i++) {
        const u = i / n, b = Math.sin(Math.PI * u) * bend, across = Math.abs(tx - x) > Math.abs(ty - y);
        disc(Math.round(x + (tx - x) * u + (across ? 0 : b)), Math.round(y + (ty - y) * u + (across ? b : 0)), i % 3 === 0 ? 10 : 5);
      }
    };
    t.link(beads);
    for (const [x, y] of doors.length > 1 ? hubs : [hubs[0]]) { disc(x, y, r.int(14, 22)); disc(x + r.pick([-3, 3]), y + r.int(-2, 1), r.int(8, 12)); }
    // what is left of the rock between two bubbles is rubbed away where it is a sliver
    const { w, h, a } = t, at = (x, y) => a[y * w + x];
    for (let pass = 0; pass < 2; pass++) for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      if (at(x, y) && ((!at(x - 1, y) && !at(x + 1, y)) || (!at(x, y - 1) && !at(x, y + 1)))) t.put(x, y, AIR);
    }
  },

  // a great hall of them: one bubbled vault, and the mushrooms that stand in it are the ones cut() draws
  hallCell(g, x, y, ry) {
    if (y < g.top || y >= Math.floor(ry)) return -1;
    const lx = x + 0.5 - g.x0, wide = g.x1 - g.x0, u = (lx / wide) * 3, lobe = Math.sqrt(1 - (2 * (u - Math.floor(u)) - 1) ** 2 * 0.9);
    const side = Math.min(lx, wide - lx);
    return y >= g.top + 5 * (1 - lobe) + Math.max(0, 5 - side) ? AIR : -1;
  },

  pieces: {
    // a giant puffball over the road, hollow: in by the road or down through the pore in its crown, a gallery round it inside
    puffhouse(p, x, y) {
      const dx = x - p.cx, cy = p.fl - 8, d = Math.hypot(dx, y - cy), side = p.i & 1 ? 1 : -1;
      if (p.fl < 22 || d > 10.9 || y >= p.fl) return -1;
      if (d > 8.5) return y < cy && Math.abs(dx) <= 1 || dx * side > 6 && y >= cy - 4 && y <= cy - 1 ? AIR : ROCK;
      return y === cy + 1 && Math.abs(dx) >= 5 ? SOFT : AIR;
    },
  },

  cut(x, y, cur, c, kit) {
    // (worked out once a square and kept with it)
    const own = c.shrooms || (c.shrooms = around(kit, c.k).filter((m) => !(c.piece && !m.low && Math.abs(m.cx - c.piece.cx) < 13)));
    const wells = c.wells || (c.wells = wellsBy(kit, c.k));
    if (inHouse(c.piece, x, y)) return cur;
    if (y >= Math.floor(c.ry)) for (const w of wells) { const got = wellCell(w, x, y, kit); if (got >= 0) return got; }
    const deep = y >= Math.floor(c.ry), rough = (kit.noise(x * 0.14, y * 0.14, 13) - 0.5) * 4;
    // a chimney down from the road into the deep clearings, beside the cap
    if (deep) for (const m of own) if (m.low && y < m.top + 5 && Math.abs(x - m.cx - m.side * (m.hw + 1)) < 2) return AIR;
    for (const m of own) { const got = shroomCell(m, x - m.cx, y); if (got >= 0) return got; }
    // and one up either side of the top storey, past its ledge
    if (!deep) for (const m of own) if (m.high && y > m.top + 2 && Math.abs(Math.abs(x - m.cx) - m.hw - 2) < 2) return AIR;
    const in_ = clearing(own, x, y, deep) + rough;
    return in_ > 0 ? AIR : cur;
  },

  // a flesh of fungus over what lies level; a slope stays bare
  dress(d, kit) {
    const crowns = around(kit, d.k);
    for (let x = d.X0; x < d.X0 + N; x++) for (let y = 3; y < kit.H - 1; y++) {
      if (d.at(x, y) !== ROCK || kit.noise(x * 0.12, (y >> 2) * 1.7, 15) > 0.55) continue;
      if (crowns.some((m) => y >= m.top && y < m.top + m.hh && Math.abs(x - m.cx) <= m.hw)) continue;   // (a cap keeps its dome)
      let level = true;
      for (let i = -2; i <= 2 && level; i++) level = d.at(x + i, y) === ROCK && d.at(x + i, y - 1) === AIR;
      if (level && d.get(x, y) === ROCK) d.set(x, y, SOFT);
    }
  },

  // What grows here (mycelium.parts.js). In cells until put(): the reach of what hurts is kept off the road whole.
  features(f, kit) {
    const { k, x0, at, u, M, clear, offRoad, apart } = f, x1 = x0 + N - 1;
    // the roots a giant stands on, either side of the road that runs between them (drawn, not solid)
    const m = shroomAt(kit, k, 0), fl = m && kit.floorAt(m.cx);
    if (m && !(f.piece && Math.abs(m.cx - f.piece.cx) < 13) && clear(m.cx, fl - 5, m.cx, fl - 1)) {
      const foot = fl - 6;
      if (at(m.cx, foot) === ROCK) f.put({ type: 'myceliumRoots', x: M(m.cx + 0.5), y: M(fl), big: m.s > 1, road: true, box: [M(m.cx), M(fl - 5), M(m.cx + 1), M(fl)] }, m.cx, fl - 3);
    }
    const box = (xa, ya, xb, yb) => [M(xa), M(ya), M(xb + 1), M(yb + 1)];
    const firm = ([x, y]) => at(x - 1, y) > 0 && at(x + 1, y) > 0 && at(x - 1, y) !== LIQUID && at(x + 1, y) !== LIQUID;   // not the very edge of a ledge
    const one = (list, i, make) => { const s = f.pick(list, i); if (s) make(s); };
    // a springcap, where there is height to be thrown into
    if (u(8) < 0.85) one(f.floors.filter(([x, y]) => x + 1 < x1 && x - 1 >= x0 && f.isFloor(x + 1, y) && apart(x, y) && f.rise(x, y, 8) >= 8 && clear(x - 1, y - 2, x + 2, y - 1) && offRoad(x - 1, y - 4, x + 2, y)), 9, ([x, y]) => {
      f.put({ type: 'myceliumSpring', x: M(x + 1), y: M(y), box: box(x, y - 8, x + 1, y - 1) }, x, y);
    });
    // a lasher: a bulb on a floor or in a roof, LASH cells of reach all round it
    const reach = 4;
    if (u(1) < 0.6) {
      const up = f.floors.filter(firm).filter(([x, y]) => apart(x, y) && clear(x, y - 4, x, y - 1) && offRoad(x - reach, y - reach - 1, x + reach, y + reach - 1)).map(([x, y]) => [x, y, -1]);
      const down = f.ceils.filter(firm).filter(([x, y]) => y > 2 && apart(x, y) && clear(x, y + 1, x, y + 4) && offRoad(x - reach, y - reach + 1, x + reach, y + reach + 1)).map(([x, y]) => [x, y, 1]);
      one(u(2) < 0.45 && up.length || !down.length ? up : down, 3, ([x, y, d]) => {
        const by = d < 0 ? M(y) : M(y + 1), mx = M(x + 0.5);
        f.put({ type: 'myceliumLasher', x: mx, y: by, dir: d, phase: +(u(4) * 6).toFixed(2), box: d < 0 ? box(x, y - 2, x, y - 1) : box(x, y + 1, x, y + 2), danger: [mx - 6, by - 6, mx + 6, by + 6] }, x, y);
      });
    }
    // puffs, in ones and twos
    for (let n = 0; n < (u(5) < 0.35 ? 2 : u(5) < 0.85 ? 1 : 0); n++) {
      one(f.floors.filter(firm).filter(([x, y]) => apart(x, y) && at(x, y) !== BOUNCE && clear(x - 1, y - 2, x + 1, y - 1) && x > x0 && x < x1 && offRoad(x - 3, y - 4, x + 3, y + 2)), 6 + n, ([x, y]) => {
        f.put({ type: 'myceliumPuff', x: M(x + 0.5), y: M(y), box: box(x - 1, y - 2, x + 1, y - 1), danger: [M(x + 0.5) - 3.6, M(y) - 4.6, M(x + 0.5) + 3.6, M(y) + 2.6] }, x, y);
      });
    }
    // a sac of rot hung from a roof with a drop under it: over the road is best of all
    if (u(10) < 0.65) one(f.ceils.filter(firm).filter(([x, y]) => y > 1 && apart(x, y) && x > x0 && x < x1 && clear(x - 1, y + 1, x + 1, y + 6) && offRoad(x - 1, y + 1, x + 1, y + 2)), 11, ([x, y]) => {
      f.put({ type: 'myceliumSac', x: M(x + 0.5), y: M(y + 1), box: box(x - 1, y + 1, x + 1, y + 2) }, x, y);
    });
    // brackets up the walls, a jump apart
    for (let n = 0, i = 12; n < 2; n++, i += 2) one(f.walls || (f.walls = wallsIn(f, kit)), i, ([x, y, d]) => {
      if (!apart(x, y) || !clear(Math.min(x, x + d), y - 2, Math.max(x, x + d), y) ) return;
      f.put({ type: 'myceliumBracket', x: d > 0 ? M(x) : M(x + 1), y: M(y) + 0.3, dir: d, box: box(Math.min(x, x + d), y, Math.max(x, x + d), y) }, x, y);
    });
  },
};

export const look = {
  palette: { core: [0x5a4e60, 0xa87884], accent: 0x54e2ae },
  rock: { finish: { metal: 'rock', tint: 0x5a4e60, rust: 0.3, moss: 0.55, grow: 'lichen', top: 'caps', under: 'roots' } },
  deck: { finish: FUNGUS }, steel: { finish: { metal: 'fungus', tint: 0xa87884, rust: 0.2 } }, bridge: { finish: DRY_TIMBER },
  post: { finish: { metal: 'fungus', tint: 0xa87884, rust: 0.2 } }, hang: { finish: { metal: 'fungus', tint: 0xa87884, rust: 0.2 } },
  cells: cells(SLICK, FUNGUS, MESH, { metal: 'fungus', tint: 0x3fae8c, rust: 0.1 }, DRY_TIMBER),
  liquid: { color: 0x66702e, glow: 0.2 },
  lamps: [0x54e2ae, 0xb49bff], lampWarm: 0xb49bff,
  grade: { tint: 0x8a7ab8, amount: 0.18 },
  air: ['spores', 'fireflies'], backdrop: 'gills', scour: { color: 0xff6a3a },
};
