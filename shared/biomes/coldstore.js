// A refrigerated vault the ice has got into: square white bays full of racking at one end, a glacier through the other.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in coldstore.parts.js, what the browser draws of its own
// in public/js/render/biomes/coldstore.js, its tests in test/biomes/coldstore.test.js.
//
//   bays      every tile is one insulated room, square and lined with white panel, racked from the floor up; ice has come
//             in by one end of it and swallowed the corners
//   glacier   a slab of ice nine rows thick, down through the rooms at one in two, split by crevasses, with a smooth
//             gallery under it: the slide, which throws you out over the road
//   lake      its halls: a frozen sheet, under the road's bridge where there is depth for it, with thin places in it
import { AIR, ROCK, DECK, STEEL, LIQUID, SCAFFOLD, ICE } from './cells.js';
import { ZINC, MESH, SHEET, ICE as ICE_FINISH, PAD, cells } from './finishes.js';

const openCell = (m) => m === AIR || m === LIQUID || m === SCAFFOLD || m === DECK;

// ---- the glacier: one every GLACIER squares ---------------------------------------------------------------------
export const GLACIER = 7;
const SLIDE_H = 6, THICK = 9, LONGEST = 58;   // rows: the gallery under the ice, the ice over it; columns it runs
export const glacierOf = (kit, k) => kit.event('coldstore:glacier', Math.floor(k / GLACIER), GLACIER, (i) => {
  const u = (n) => kit.h(i, n, 700), dir = u(1) < 0.5 ? -1 : 1, span = GLACIER * kit.N, room = span - LONGEST - 18;
  // x: the column of the lip the slide ends at, hung over the road; it climbs away from there, against `dir`
  const x = i * span + 9 + Math.floor(u(2) * room) + (dir > 0 ? LONGEST : 0);
  let y = Infinity;
  for (let j = -2; j <= 12; j++) y = Math.min(y, kit.floorAt(x - dir * j));
  return { i, x, y: y - 8, dir, run: Math.min(LONGEST, Math.max(0, (y - 8 - 9) * 2)) };
});
// how far up the slide column x is (0 at the lip), and the row of its floor there
const along = (g, x) => (g.dir > 0 ? g.x - x : x - g.x);
export const slideRow = (g, x) => g.y - (along(g, x) >> 1);
// the crevasses, 13 cells apart and 3 wide, leaning a little; the second goes on down through the slide's floor
const crevasse = (d, up) => { const e = d - 15 + Math.floor(up / 5); return e >= 0 && e % 13 < 3 ? 1 + Math.floor(e / 13) : 0; };

function cut(x, y, cur, c, kit) {
  const g = glacierOf(kit, c.k), d = along(g, x), hl = c.hall;
  if (d < -6 || d > g.run + 7) return cur;
  if (x >= hl.x0 - 1 && x <= hl.x1 && y >= hl.top - 2) return cur;    // it breaks off at the wall of a hall
  const F = g.y - (Math.min(d, g.run) >> 1), up = F - y;              // rows over the slide's floor
  if (d > g.run) return up > 0 && up < SLIDE_H ? AIR : cur;           // the landing it is got onto from
  if (d < 0) {
    // the snout, rounded off past the lip
    const s = (up - SLIDE_H - 1 - THICK * 0.45) / (THICK * 0.55);
    return up > SLIDE_H && (d / 6.5) ** 2 + s * s <= 1 ? ROCK : up > 0 && up <= SLIDE_H ? AIR : cur;
  }
  const crack = crevasse(d, up);
  if (up <= 0) return crack === 2 && up > -9 ? AIR : -up > 1 + Math.min(2, d >> 3) ? cur : ROCK;
  if (up <= SLIDE_H) return AIR;
  const top = SLIDE_H + THICK + Math.round((kit.noise(x * 0.09, g.i, 701) - 0.5) * 5);
  return crack && up <= top + 4 && y > 1 ? AIR : up > top ? cur : ROCK;
}

// ---- the bays ---------------------------------------------------------------------------------------------------
function tile(t) {
  const { w, h, r, put, rect, disc, a, doors } = t, wide = w > h, left = r() < 0.5;
  // an insulated room: panel round it wherever no doorway is
  for (let x = 1; x < w - 1; x++) for (let y = 1; y < h - 1; y++) {
    if (x > 1 && x < w - 2 && y > 1 && y < h - 2) put(x, y, AIR);
    else if (a[y * w + x] === ROCK) put(x, y, STEEL);
  }
  // racking from the floor up, three rows to a level, off the iced end; the rows over it are the rail's
  const low = wide && r() < 0.3;
  if (low) {
    // two low aisles, one over the other, with a way between them at the far end and in the middle
    const gap = left ? w - 7 : 3;
    rect(2, 6, w - 3, 7, STEEL); rect(gap, 6, gap + 3, 7, AIR); rect((w >> 1) - 2, 6, (w >> 1) + 1, 7, AIR);
  } else {
    const racks = wide ? (left ? [[11, 16], [20, 25]] : [[2, 7], [11, 16]]) : [left ? [7, 11] : [2, 6]];
    for (const [xa, xb] of racks) {
      const top = wide ? 6 : 6 + 3 * r.int(0, 2);
      for (let y = h - 5; y >= top; y -= 3) {
        const bare = r() < 0.15;
        for (let x = xa; x <= xb; x++) if (!bare || x === xa || x === xb) put(x, y, DECK);
      }
      for (let y = h - 3; y >= top; y--) for (const x of [xa, xb]) if (a[y * w + x] === AIR) put(x, y, SCAFFOLD);
    }
  }
  // the ice: round shoulders filling the corners at its end
  const shoulder = (cx, cy, rx, ry) => {
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) put(x, y, ROCK);
  };
  const side = left ? 1 : w - 2;
  if (low) shoulder(side, h - 2, 7, 4.2);
  else if (wide) { shoulder(side, h - 2, r.int(8, 10), r.int(4, 6)); shoulder(side, 1, r.int(6, 9), r.int(3, 4)); }
  else { shoulder(side, h - 2, r.int(7, 8), r.int(8, 12)); shoulder(w - 1 - side, 1, r.int(5, 7), r.int(4, 6)); }
  // and the ways in, melted through whatever came across them
  for (const [x, y] of doors) {
    const tx = wide ? Math.max(9, Math.min(w - 10, x)) : w >> 1, ty = !wide ? Math.max(8, Math.min(h - 9, y)) : low ? (y < 6 ? 4 : h - 5) : h - 6;
    const n = Math.max(Math.abs(tx - x), Math.abs(ty - y), 1);
    for (let i = 0; i <= n; i++) {
      const px = Math.round(x + ((tx - x) * i) / n), py = Math.round(y + ((ty - y) * i) / n);
      for (let j = -2; j <= 2; j++) for (let l = -2; l <= 2; l++) {
        if (j * j + l * l > 5 || px + l < 1 || px + l > w - 2 || py + j < 1 || py + j > h - 2) continue;
        const m = a[(py + j) * w + px + l];
        if (m === ROCK || m === STEEL) put(px + l, py + j, AIR);
      }
    }
  }
  if (t.onRoad) for (const [x, y] of t.hubs) disc(x, y, 5);
  // crumbs of wall and ice the ways in left hanging are cleared away
  const solidAt = (p) => a[p] === ROCK || a[p] === STEEL, seen = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (seen[p] || !solidAt(p)) continue;
    const q = [p]; seen[p] = 1;
    for (let i = 0; i < q.length; i++) {
      const c = q[i], x = c % w;
      for (const o of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (o >= 0 && o < w * h && !seen[o] && solidAt(o)) { seen[o] = 1; q.push(o); }
    }
    if (q.length < 10) for (const c of q) put(c % w, Math.floor(c / w), AIR);
  }
}

// ---- the frozen lake --------------------------------------------------------------------------------------------
const DEEP = 5;                        // rows from the lowest of the road down to the ice, where the strip is deep enough
export const lakeRow = (hall, H) => (hall.fy + DEEP <= H - 4 ? hall.fy + DEEP : hall.fy);
export const THIN = 3;                 // cells of open water under a thin place
const thin = (g, x) => { const lx = x - g.x0; return lx > 4 && g.x1 - x > 5 && lx % 8 >= 5; };
function hallCell(g, x, y, ry, kit) {
  const row = lakeRow(g, kit.H), sunk = row > g.fy, fl = Math.ceil(ry);
  if (x < g.x0 || x >= g.x1 || y < g.top - 6 || y > Math.min(kit.H - 2, row + 3)) return -1;
  // its roof is whole, but for a shaft every fourteen cells up into whatever room is over it
  if (y < g.top) return y < 2 ? ROCK : (x - g.x0 + 4) % 14 < 4 && x - g.x0 > 5 ? AIR : y < g.top - 2 ? -1 : ROCK;
  if (y > row) return LIQUID;
  if (y === row) return sunk && thin(g, x) ? LIQUID : ICE;
  if (y >= fl) {
    // under the bridge: open to the ice, a step up to the road at either end
    if (!sunk) return y === fl ? -1 : ROCK;
    return y === row - 3 && y > fl + 1 && (x - g.x0 < 4 || g.x1 - x <= 4) ? DECK : AIR;
  }
  // the roof sags in long smooth bellies of ice, and the walls lean in under it
  const wd = g.x1 - g.x0, u = (x + 0.5 - g.x0) / wd, e = Math.min(u, 1 - u) * wd;
  const sag = 4.5 * Math.max(0, Math.sin(u * Math.PI * 5 + g.i * 2)) ** 1.5 + (e < 6 ? (6 - e) ** 2 / 6 : 0);
  return y - g.top < Math.min(sag, fl - 7 - g.top) ? ROCK : AIR;
}

// ---- what its ground is made of: slick ice where a floor runs level, never on a slope (those stay smooth rock) ----------
function dress(d, kit) {
  const top = (x, y) => { const m = d.at(x, y); return (m === ROCK || m === STEEL || m === ICE) && d.at(x, y - 1) === AIR; };
  for (let x = d.X0; x < d.X0 + kit.N; x++) {
    const fl = kit.floorAt(x);
    for (let y = 2; y < kit.H - 1; y++) {
      if (!top(x, y) || !top(x - 1, y) || !top(x + 1, y)) continue;
      if (y === fl && !(top(x - 2, y) && top(x + 2, y))) continue;
      if (kit.noise(x * 0.06, (y >> 2) * 1.7, 710) < 0.6) d.set(x, y, ICE);
    }
  }
}

// ---- its own things ---------------------------------------------------------------------------------------------
const MOST = 8;
function features(f, kit) {
  const { x0, at, M, u } = f, X1 = x0 + kit.N;
  let n = 0;
  const put = (o, x, y) => { if (n < MOST) { f.put(o, x, y); n++; } };
  const boxOf = (xa, ya, xb, yb) => [M(xa), M(ya), M(xb + 1), M(yb + 1)];
  // thin ice over the holes in the lake
  const hl = f.hall, row = lakeRow(hl, kit.H);
  if (row > hl.fy) for (let x = Math.max(x0, hl.x0); x + THIN <= Math.min(X1, hl.x1); x++) {
    if (!thin(hl, x) || thin(hl, x - 1)) continue;
    let ok = true;
    for (let i = 0; i < THIN && ok; i++) ok = at(x + i, row) === LIQUID && at(x + i, row - 1) === AIR && kit.floorAt(x + i) < row;
    if (ok) put({ type: 'coldstoreThin', x: M(x + THIN / 2), y: M(row), box: boxOf(x, row, x + THIN - 1, row) }, x + 1, row);
  }
  // the ice the slide is glazed with, laid on the slope in sheets of seven cells or of four: two to a run, one lapping the
  // other (a sheet's box is the air over its middle)
  const g = glacierOf(kit, f.k), bare = (x) => { const d = along(g, x), y = slideRow(g, x); return d >= 0 && d < g.run && at(x, y) === ROCK && at(x, y - 1) === AIR && at(x, y - 2) === AIR; };
  for (let xa = x0, xb; xa < X1; xa = xb + 1) {
    xb = xa;
    if (!bare(xa)) continue;
    while (xb < X1 && bare(xb)) xb++;
    const len = xb - xa >= 7 ? 7 : 4;
    if (xb - xa >= 4) for (const x of xb - xa === len ? [xa] : [xa, xb - len]) {
      const bx = x + (len >> 1), by = slideRow(g, bx) - 2, y = g.y - (along(g, x + (len - 1) / 2) - 0.5) / 2;
      put({ type: 'coldstoreGlaze', x: M(x + len / 2), y: +(y * 1.5).toFixed(3), dir: g.dir, len, box: boxOf(bx, by, bx, by) }, bx, Math.round(y));
    }
  }
  // a run of hanging loads under a level ceiling
  let rail = null;                     // its cells: nothing else hangs or blows among them
  if (u(1) < 0.75) {
    const runs = [];
    for (let y = 1; y < kit.H - 8; y++) for (let x = x0; x + 10 <= X1; x++) {
      let ok = true;
      for (let i = 0; i < 10 && ok; i++) ok = !openCell(at(x + i, y)) && at(x + i, y + 1) === AIR;
      if (ok && f.clear(x, y + 1, x + 9, y + 4) && f.offRoad(x, y + 1, x + 9, y + 4) && f.apart(x + 5, y + 2)) runs.push([x, y]);
    }
    const s = f.pick(runs, 2);
    if (s) rail = s;
    if (s) put({ type: 'coldstoreRail', x: M(s[0] + 5), y: M(s[1] + 1), phase: +(u(3) * 3).toFixed(1), box: boxOf(s[0], s[1] + 1, s[0] + 9, s[1] + 4) }, s[0] + 5, s[1] + 2);
  }
  const clearOfRail = (xa, xb, y) => !rail || xb < rail[0] || xa > rail[0] + 9 || y > rail[1] + 5 || y < rail[1] - 1;
  // a burst coolant line in a wall at the height of a body
  if (u(4) < 0.6) {
    const walls = [];
    for (const [x, y] of f.floors) for (const d of [1, -1]) {
      const xa = d > 0 ? x : x - 4;
      if (openCell(at(x - d, y - 1)) || openCell(at(x - d, y - 2)) || xa < x0 || xa + 4 >= X1 || !f.clear(xa, y - 2, xa + 4, y - 1) || !f.offRoad(xa, y - 2, xa + 4, y) || !f.apart(x, y) || !clearOfRail(xa, xa + 4, y - 2)) continue;
      walls.push([x, y, d, xa]);
    }
    const s = f.pick(walls, 5);
    if (s) {
      const [x, y, d, xa] = s, box = boxOf(xa, y - 2, xa + 4, y - 1);
      put({ type: 'coldstoreJet', x: M(d > 0 ? xa : xa + 5), y: M(y - 1), dir: d, phase: +(u(6) * 4).toFixed(1), box, danger: box }, x + d * 2, y);
    }
  }
  // an icicle or two, over anywhere a body could stand but the road. Bots are kept from the spike itself and no more:
  // the rest of the way under it is safe for anyone who keeps moving
  const hung = [];
  for (const [x, y] of f.ceils) {
    let drop = 0;
    while (drop < 20 && at(x, y + 1 + drop) === AIR) drop++;
    if (drop < 5 || drop === 20 || at(x, y + 1 + drop) === SCAFFOLD || !f.offRoad(x, y + 1, x, y + drop) || !clearOfRail(x, x, y)) continue;
    hung.push([x, y, drop]);
  }
  for (let i = 0, last = null; i < 2; i++) {
    if (u(13 + i) > [0.85, 0.4][i]) continue;
    const s = f.pick(hung.filter(([x, y]) => f.apart(x, y + 1) && (!last || Math.abs(x - last[0]) > 6 || Math.abs(y - last[1]) > 12)), 7 + i);
    if (!s) break;
    last = s;
    const [x, y, drop] = s;
    put({ type: 'coldstoreIcicle', x: M(x + 0.5), y: M(y + 1), drop: M(drop), size: [0.8, 1, 1.2][Math.floor(u(11 + i) * 3)], box: boxOf(x, y + 1, x, y + 3), danger: boxOf(x, y + 1, x, y + 2) }, x, y + 1);
  }
  // a flask of coolant, to throw at somebody
  if (u(17) < 0.5) {
    const s = f.pick(f.floors.filter(([x, y]) => f.apart(x, y)), 16);
    if (s) put({ type: 'coldstoreFlask', x: M(s[0] + 0.5), y: M(s[1]), box: boxOf(s[0], s[1] - 2, s[0], s[1] - 1) }, s[0], s[1]);
  }
}

export const biome = {
  id: 'coldstore', name: 'Cold Store', look: 'iron', arch: 'aisles', hall: 'lake', sets: ['bunker', 'vault', 'lift'], liquid: 'water', open: 0.62, floor: 'ice', cover: 0,
  relief: 0.4, cutters: [], tile, cut, hallCell, dress, features,
  machines: ['door', 'fan', 'belt'], props: ['iceBlock', 'crateSteel', 'crate'],
};

export const look = {
  palette: { core: [0xc4d2dc, 0x8fb8d8], accent: 0x6fd3ff },
  // the ground is frozen rock and old blue ice; the panel is what was built in it
  rock: { finish: { metal: 'rock', tint: 0x8fb8d8, rust: 0.05, moss: 0.6, grow: 'frost', top: 'frost' } },
  deck: { finish: SHEET }, steel: { finish: { metal: 'panel', tint: 0xc4d2dc, rust: 0.2, moss: 0.35, grow: 'frost' } }, bridge: { finish: MESH },
  cells: cells(ICE_FINISH, { metal: 'sand', tint: 0xc4d2dc, rust: 0 }, MESH, PAD, ZINC),
  liquid: { color: 0x46deff, glow: 0.6 },
  lamps: [0x9fd4ff, 0xeef7fd, 0x6fd3ff], lampWarm: 0xeef7fd,
  grade: { tint: 0x9cc8f0, amount: 0.2 },
  air: ['snow', 'wisp'], backdrop: 'icecolumns', scour: { color: 0xff5a3c },
};
