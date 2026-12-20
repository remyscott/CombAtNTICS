// The drain under everything: dark engineering brick, slime on it, standing water.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in sump.parts.js, what the browser draws of its own
// in public/js/render/biomes/sump.js, its tests in test/biomes/sump.test.js.
//
// Everything in it is round or arched, and water lies in the bottom of whatever holds it:
//   drains     storm drains: round pipes seen end on, 16 to 27 m across, whole circles in brick. One on the road (which
//              crosses its water on a deck), often a smaller one over it, joined by a laddered neck
//   the main   one long round pipe high over the road from end to end of the place, broken where it has fallen in
//   spillway   a flight of stepped basins, water behind the lip of each, climbing away from the road
//   shafts     tall tanks with a domed roof, a round foot and grated landings (the upright tiles); the level tiles are
//              pipes between round chambers
//   cistern    the hall: two tiers of arches, the road between them on a viaduct over a flooded undercroft
import { ZINC, MESH, SLICK, FUNGUS, PAD, cells } from './finishes.js';
import { AIR, ROCK, DECK, STEEL, LIQUID, GRATE, N } from './cells.js';

const SLOT = 6;               // squares: the strip's halls stand one to a slot, and what is built here keeps clear of them
const MAIN_R = 3.4;           // cells: the main's radius
const RING = 3;               // cells of brick round a drain
const mainY = (i, kit) => 6 + Math.floor(kit.h(i, 1, 1) * 5);   // the row of its middle, a step to each slot

// What stands either side of the hall in its slot: { drains: [{ cx, cy, r, wet, side }], necks, spill, ... }, from the hall alone.
export function sumpWorks(hall, kit) {
  const i = hall.i, S0 = i * SLOT * N, out = { drains: [], necks: [], spill: null, main: mainY(i, kit), last: mainY(i - 1, kit), S0, hatch: hall.x0 + 8 + Math.floor(kit.h(i, 9, 1) * (hall.x1 - hall.x0 - 16)), broken: S0 + 16 + Math.floor(kit.h(i, 2, 1) * 50), shut: kit.h(i, 3, 1) < 0.6 };
  const sides = [[S0 + 1, hall.x0 - 3], [hall.x1 + 2, S0 + SLOT * N - 2]];
  for (const [s, [xa, xb]] of sides.entries()) {
    const w = xb - xa;
    if (w < 17) continue;
    if (w >= 30 && kit.h(i, 4 + s, 1) < 0.4) {
      // a spillway: treads six wide, three rows to a step, rising away from the hall
      const up = s ? 1 : -1, x0 = s ? xa + 1 : xb - 1, n = Math.min(Math.floor((w - 2) / 6), 7);
      let fl = kit.H;
      for (let x = xa; x <= xb; x++) fl = Math.min(fl, kit.floorAt(x));
      out.spill = { x0, up, n: Math.min(n, Math.floor((fl - 6 - 9) / 3)), y: fl - 8 };
      continue;
    }
    const r = Math.min(11, Math.floor((w - 4) / 2)), slack = w - 2 * r - 3;
    const cx = xa + r + 2 + Math.floor(kit.h(i, 6 + s, 1) * slack), fl = kit.floorAt(cx);
    const cy = Math.max(r + 2, Math.min(fl - Math.round(r * 0.42), kit.H - 3 - r));
    const low = { cx, cy, r, wet: Math.max(fl + 2, cy + Math.round(r * 0.5)) };
    out.drains.push(low);
    // and up from it, one over another as far as the roof allows, the topmost one on the main
    for (let under = low, n = 0; n < 4; n++) {
      const room = under.cy - under.r - 3, ru = Math.min(8 - Math.floor(kit.h(i * 4 + n, 8 + s, 1) * 3), Math.floor((room - 2) / 2));
      if (ru < 5) break;
      const last = room - 2 * ru < 14, uy = last ? Math.max(ru + 2, Math.min(out.main + 1, room - ru)) : room - ru - 2, top = { cx, cy: uy, r: ru, wet: uy + Math.round(ru * 0.6), side: true };
      out.drains.push(top);
      out.necks.push({ cx, y0: uy, y1: under.cy - under.r + 3, wet: top.wet });
      if (last) break;
      under = top;
    }
  }
  return out;
}

// A round room with water in its foot. (dx, dy from its middle; -1 outside it)
const round = (dx, dy, r, wet) => (dx * dx + dy * dy > r * r ? -1 : dy >= wet ? LIQUID : AIR);

// Takes out the crumbs of rock left hanging where two rooms met.
function crumbs({ w, h, a }) {
  const seen = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (seen[p] || a[p] !== ROCK) continue;
    const bit = [p]; let rim = false;
    seen[p] = 1;
    for (let i = 0; i < bit.length; i++) {
      const q = bit[i], x = q % w, y = (q - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { rim = true; continue; }
      for (const n of [q - 1, q + 1, q - w, q + w]) if (!seen[n] && a[n] === ROCK) { seen[n] = 1; bit.push(n); }
    }
    if (!rim && bit.length < 20) for (const q of bit) a[q] = AIR;
  }
}

// Level tiles: round chambers strung on straight pipes. Upright ones: one tall tank, domed over and round in the foot.
function tile(t) {
  const { w, h, r, hubs, doors, disc, put, ortho, link, onRoad } = t;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (w > h) {
    link((x, y, tx, ty) => ortho(x, y, tx, ty, 2));
    const rooms = doors.length === 1 ? 2 : r() < 0.45 ? 2 : 1, first = r.int(0, 1);
    for (let n = 0; n < rooms; n++) {
      const [hx, hy] = hubs[(first + n) % 2], big = r() < 0.75, cx = clamp(hx, 7, w - 8), cy = big ? (hy < h / 2 ? 6 : 7) : clamp(hy, 6, h - 7), r2 = big ? 32 : 22, rr = Math.sqrt(r2);
      disc(cx, cy, r2);
      const wet = onRoad ? hy + 5 : cy + Math.floor(rr) - 1;
      for (let y = wet; y <= cy + 6; y++) for (let x = cx - 6; x <= cx + 6; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) put(x, y, LIQUID);
    }
    crumbs(t);
    return;
  }
  link((x, y, tx, ty) => ortho(x, y, tx, ty, 2));
  const hw = r.int(3, 4) + 0.5, cx = 6.5, y0 = r.int(2, 5), y1 = h - 3 - r.int(0, 3), side = r() < 0.5;
  for (let y = y0; y <= y1; y++) for (let x = 1; x < w - 1; x++) {
    const dx = Math.abs(x - cx), end = y < y0 + hw ? y0 + hw - y : y > y1 - hw + 1 ? y - (y1 - hw + 1) : 0;
    if (dx > hw || dx * dx + end * end > (hw + 0.4) ** 2) continue;
    const step = y - y0 - 5, left = side === ((step / 6) % 2 === 0);
    put(x, y, y > y1 - 3 ? LIQUID : step >= 0 && step % 6 === 0 && y < y1 - 4 && (left ? x < cx - 0.5 : x > cx + 0.5) ? GRATE : AIR);
  }
  crumbs(t);
}

// The hall: bays twelve cells wide between piers of three. Over the road each bay has its own round vault, the piers
// between them stopping short as bosses; under it the same piers carry the viaduct, arch to arch, over deep water.
const BAY = 12;
function hallCell(g, x, y, ry) {
  if (y < g.top) return -1;
  const bays = Math.max(2, Math.round((g.x1 - g.x0 - 3) / BAY)), bw = (g.x1 - g.x0 - 3) / bays, lx = x - g.x0;
  const b = Math.min(bays - 1, Math.max(0, Math.floor((lx - 1.5) / bw))), dx = Math.abs(lx - 1.5 - (b + 0.5) * bw + 0.5), span = bw / 2 - 1.4;
  const fl = Math.ceil(ry);
  if (y < Math.floor(ry)) {
    // the vaults: springing from bosses that hang eight rows clear of the road at the least
    const spring = g.top + span * 1.15, boss = Math.min(g.fy - 9, Math.round(spring + (g.fy - g.top) * 0.28));
    if (dx <= span) return y >= spring || (dx / span) ** 2 + ((y - spring) / (spring - g.top)) ** 2 <= 1 ? AIR : ROCK;
    if (lx < 1.5 || lx >= g.x1 - g.x0 - 1.5) return y > boss ? AIR : ROCK;
    return y > boss || (y === boss && dx < bw / 2 - 1) ? AIR : ROCK;
  }
  const deep = g.fy + 6;
  if (y > deep) return -1;
  if (y <= fl) return AIR;
  if (dx > span) return y >= g.fy + 2 && y <= g.fy + 4 && lx > 3 && g.x1 - x > 4 ? LIQUID : ROCK;   // (a culvert through the foot of each pier)
  if (y === fl + 1 && dx > span - 1.2) return ROCK;                // the haunches of the arch
  if (y === deep && dx > span - 1.2) return ROCK;
  if ((y === g.fy + 3) && lx % BAY > 2 && dx > span - 3 && lx - 1.5 < (b + 0.5) * bw) return DECK;   // a step out of the water
  return y > g.fy ? LIQUID : AIR;
}

// The drains, the main and the spillway, over everything but the hall.
function cut(x, y, cur, c, kit) {
  const g = c.hall, own = c.sump || (c.sump = sumpWorks(g, kit)), H = kit.H, low = g.top < own.main + 3;   // (low: the hall stands as high as the main, which stops at it)
  if (x >= g.x0 && x < g.x1 && y >= g.top - 2) {
    // (a roof two cells thick over the vaults, with one manhole through it)
    if (low) { if ((x < g.x0 + 4 || x >= g.x1 - 4) && y >= Math.max(g.top, own.main - 2) && y <= Math.max(g.top + 3, own.main + 2) && y < c.ry - 6) return AIR; if (y < g.top) return ROCK; }   // the main lets into the hall
    if (y < g.top) return Math.abs(x - own.hatch) < 2 ? AIR : ROCK;
    return cur;
  }
  let m = Math.abs(x - own.hatch) < 2 && y < g.top && y >= own.main ? AIR : cur;   // (the manhole's shaft, up to the main)
  // the main: a long pipe with rounded ends where it has fallen in, a row of water in its invert, a step to each slot
  const step = x - own.S0 < 3, lo = step ? Math.max(own.main, own.last) : own.main, hi = step ? Math.min(own.main, own.last) : own.main;
  if (!(low && x >= g.x0 && x < g.x1) && y < c.ry - 7 && !(m === AIR && cur !== AIR && y > lo)) {
    const end = own.shut ? Math.max(0, 11 - Math.abs(x - own.broken)) : 0, dy = y < hi ? hi - y : y > lo ? y - lo : 0;
    const h = end > MAIN_R ? -1 : Math.sqrt(MAIN_R * MAIN_R - end * end);
    if (dy <= h) m = y > lo + MAIN_R - 1 ? LIQUID : AIR;
    else if (h > 0 && dy <= h + 1.6 && kit.h(c.k, 8, 1) < 0.6) m = ROCK;   // its walls stand where it crosses open air, most of the way
  }
  for (const d of own.drains) {
    const dx = x - d.cx, dy = y - d.cy;
    if (Math.abs(dx) > d.r + RING || Math.abs(dy) > d.r + RING) continue;
    const v = round(dx, dy, d.r + 0.3, d.wet - d.cy);
    if (v >= 0) m = v;
    else if (d.side && dy > -3 && dy < 2 && Math.abs(dx) > d.r - 1) m = m === GRATE ? GRATE : AIR;   // a pipe in at either side
    else if (dx * dx + dy * dy <= (d.r + RING) ** 2 && Math.abs(y - own.main) > MAIN_R + 0.5) m = ROCK;   // its ring of brick
  }
  for (const n of own.necks) {
    const dx = x - n.cx;
    if (dx < -3 || dx > 2 || y < n.y0 + 2 || y > n.y1) continue;
    if (dx < -2 || dx > 1) { if (y >= n.wet && y <= n.wet + 4) m = ROCK; continue; }   // a kerb, so the drain over it keeps its water
    m = (y - n.y0) % 3 === 0 && ((y - n.y0) % 6 === 0 ? dx < 0 : dx >= 0) ? DECK : AIR;
  }
  const s = own.spill;
  if (s && s.n > 1) {
    const u = (x - s.x0) * s.up, j = Math.floor(u / 6), f = u - j * 6;
    if (u >= 0 && j < s.n) {
      const fy = s.y - j * 3, d = y - fy;        // the floor row of this tread
      if (d >= 0 && d <= 2 && y < H - 1) m = ROCK;
      else if (d === -1) m = f === 0 ? STEEL : LIQUID;
      else if (d < 0 && d >= -8) m = AIR;
      else if (d === 3 && (f === 0 || f === 5)) m = m === AIR ? m : ROCK;
    }
  }
  return m;
}

// Water finds its level: a row of it with nothing under it, or over a row that has run out at one end, drains away.
// (Only over the road: under it the flood fills whatever is open.)
function dress(d, kit) {
  const { k, X0, at, set } = d, W = 3 * N, XL = X0 - N, lim = Math.max(kit.road(k), kit.road(k + 1));
  let under = new Uint8Array(W).fill(1);          // whether the row below holds water up, column by column
  for (let x = 0; x < W; x++) { const m = at(XL + x, lim + 1); if (m === AIR || m === DECK) under[x] = 0; }
  for (let y = lim; y > 1; y--) {
    const now = new Uint8Array(W);
    for (let x = 0; x < W; x++) {
      const m = at(XL + x, y);
      if (m !== LIQUID) { now[x] = m === AIR || m === DECK ? 0 : 1; continue; }
      let e = x, held = 1;
      while (e < W && at(XL + e, y) === LIQUID) held &= under[e++];
      const shut = (i) => i < 0 || i >= W || at(XL + i, y) !== AIR && at(XL + i, y) !== DECK;
      const full = held && shut(x - 1) && shut(e);
      for (let i = x; i < e; i++) { now[i] = full ? 1 : 0; if (!held && i >= N && i < 2 * N) set(XL + i, y, AIR); }
      x = e - 1;
    }
    under = now;
  }
}

// Where its own things stand (sump.parts.js): outfalls in walls with room in front of them; and in each pool a pump on
// the bed where it is deep, or a live cable hung over it, and a raft or drums afloat.
function features(f, kit) {
  const { k, x0, at, put, clear, offRoad, apart, u, M } = f, H = kit.H, phase = (i) => +(u(i) * 8).toFixed(1);
  const boxOf = (xa, ya, xb, yb) => [M(xa), M(ya), M(xb + 1), M(yb + 1)];
  // a stretch of rows that keeps out of the road in every column it crosses
  const dry = (xa, ya, xb, yb) => { for (let x = xa; x <= xb; x++) { const fl = kit.floorAt(x); if (yb >= fl - 5 && ya <= fl) return false; } return true; };
  // the pools' surfaces: [xa, xb, y], level stretches of water with air on them
  const pools = [];
  for (let y = 3; y < H - 1; y++) for (let x = x0 + 1; x < x0 + N - 1; x++) {
    let e = x;
    while (e < x0 + N - 1 && at(e, y) === LIQUID && at(e, y - 1) === AIR) e++;
    if (e - x >= 3) pools.push([x, e - 1, y]);
    if (e > x) x = e;
  }
  let n = 0, live = k % 2 === 0;   // (a cable every other square at most, so one pool does not answer to two)
  for (const [i, [xa, xb, y]] of pools.entries()) {
    if (n >= 5) break;
    const depth = (x) => { let d = 0; while (d < 9 && at(x, y + d) === LIQUID) d++; return d; }, want = u(10 + i) < 0.55;
    let hazard = false;
    if (want) {
      // a pump on the bed: three cells by three of water, and water over it
      for (let j = 0, w = xb - xa - 1; j < w && !hazard; j++) {
        const x = xa + 1 + ((j + Math.floor(u(20 + i) * w)) % w), d = Math.min(depth(x - 1), depth(x), depth(x + 1));
        if (d < 4 || !apart(x, y + d) || at(x, y + d) === AIR || !dry(x - 1, y + d - 3, x + 1, y + d - 1)) continue;
        put({ type: 'sumpPump', x: M(x + 0.5), y: M(y + d - 1.5), phase: phase(30 + i), box: boxOf(x - 1, y + d - 3, x + 1, y + d - 1), danger: boxOf(x - 1, y + d - 3, x + 1, y + d - 1) }, x, y + d);
        hazard = true; n++;
      }
    }
    if (!hazard && live && u(80 + i) < 0.8) {
      // a live cable: from the nearest ceiling over the pool, or from the planks of the road where it bridges it
      for (let j = 0, w = xb - xa + 1; j < w && !hazard; j++) {
        const x = xa + ((j + Math.floor(u(20 + i) * w)) % w);
        let h = 1;
        while (h < 9 && at(x, y - 1 - h) === AIR) h++;
        const roof = at(x, y - 1 - h);
        if (h < 2 || h > 7 || roof === LIQUID || roof === AIR || !apart(x, y) || !dry(x, y - h, x, y)) continue;
        // all of the pool it lies in, as far as it runs level
        const far = depth(x) < 2 ? 5 : 12;
        let za = x, zb = x, deep = 0;
        const joined = (q, d) => [0, 1, 2, 3, 4].some((r) => at(q, y + r) === LIQUID && at(q + d, y + r) === LIQUID);   // (under an arch, too)
        while (x - za < far && joined(za, -1)) za--;
        while (zb - x < far && joined(zb, 1)) zb++;
        for (let q = za; q <= zb; q++) for (let r = 0; r < 9; r++) if (at(q, y + r) === LIQUID) deep = Math.max(deep, r + 1);
        if (!dry(za, y, zb, y + deep - 1)) continue;
        const zone = boxOf(za, y, zb, y + deep - 1);
        put({ type: 'sumpLive', x: M(x + 0.5), y: M(y - h), h: M(h), phase: phase(30 + i), zone, box: boxOf(x, y - h, x, y - 1), danger: zone }, x, y - 1);
        hazard = true; live = false; n++;
      }
    }
    // afloat
    if (u(40 + i) < 0.55 && xb - xa >= 3) {
      const x = xa + 1 + Math.floor(u(50 + i) * (xb - xa - 2));
      if (clear(x, y - 1, x + 1, y - 1) && dry(x - 1, y - 1, x + 2, y) && [x - 1, x, x + 1, x + 2].every((q) => at(q, y) === LIQUID && at(q, y - 1) === AIR) && apart(x, y - 7)) { put({ type: 'sumpRaft', x: M(x + 1), y: M(y), box: boxOf(x - 1, y - 1, x + 2, y) }, x, y - 7); n++; }
    } else if (u(40 + i) < 0.85) {
      const x = xa + Math.floor(u(50 + i) * (xb - xa + 1));
      if (dry(x, y - 1, x, y)) { put({ type: 'sumpDrum', x: M(x + 0.5), y: M(y), tilt: +(u(60 + i) * 1.4 - 0.7).toFixed(1), box: boxOf(x, y - 1, x, y) }, x, y - 7); n++; }
    }
  }
  // outfalls: two rows of wall with five clear cells of air before it
  const mouths = [];
  for (let x = x0 + 1; x < x0 + N - 1; x++) for (let y = 5; y < H - 2; y++) for (const d of [1, -1]) {
    const w = x - d, xa = d > 0 ? x : x - 4;
    if (xa < x0 || xa + 4 >= x0 + N || at(w, y - 1) !== ROCK || at(w, y - 2) !== ROCK) continue;
    if (clear(xa, y - 3, xa + 4, y - 1) && offRoad(xa, y - 3, xa + 4, y - 1)) mouths.push([x, y, d, xa]);
  }
  for (let i = 0; i < 2 && n < 7; i++) {
    const free = mouths.filter(([x, y]) => apart(x, y)), m = free.length && u(70 + i) < (i ? 0.45 : 0.85) ? free[Math.floor(u(72 + i) * free.length)] : null;
    if (!m) continue;
    const [x, y, d, xa] = m;
    put({ type: 'sumpOutfall', x: M(d > 0 ? x : x + 1), y: M(y - 1), dir: d, period: 5 + Math.floor(u(74 + i) * 4), phase: phase(76 + i), box: boxOf(xa, y - 3, xa + 4, y - 1) }, x, y);
    n++;
  }
}

export const biome = {
  id: 'sump', name: 'The Sump', look: 'moss', arch: 'cisterns', hall: 'cistern', sets: ['main', 'tank', 'lift'], liquid: 'water', open: 0.63, flood: true, vents: 0.35,
  relief: 0.6, cutters: [], tile, hallCell, cut, dress, features,
  machines: ['lift', 'door'], props: ['barrel', 'crate', 'log'],
};

export const look = {
  palette: { core: [0x4a5e60, 0x40846a], accent: 0x7cffb0 },
  rock: { finish: { metal: 'brick', tint: 0x4a5e60, rust: 0.3, moss: 0.55, grow: 'slime', under: 'stalactites' } },
  deck: { finish: MESH }, steel: { finish: ZINC }, bridge: { finish: MESH },
  cells: cells(SLICK, FUNGUS, MESH, PAD, ZINC),
  liquid: { color: 0x1a7480, glow: 0.15 },
  lamps: [0x7cffb0, 0x6fd3ff], lampWarm: 0xd8f0ff,
  grade: { tint: 0x6ab0a8, amount: 0.18 },
  air: ['drips', 'bubbles', 'wisp'], backdrop: 'cisterns', scour: { color: 0xff8a1e },
};
