// A slot canyon a river left long ago: tall winding slots cut down through level beds, hard beds standing out as ledges
// and soft ones worn back under them; a natural bridge of hoodoos over the wide places; dry falls going up in steps,
// each with its plunge basin; the timber trestles and ladders of a mine nobody works. Its own things are in
// drywash.parts.js, what the browser draws of its own in public/js/render/biomes/drywash.js, its tests in
// test/biomes/drywash.test.js (the hooks: shared/biomes/README.md).
import { DRY_TIMBER, MESH, SLICK, SAND, PAD, cells } from './finishes.js';
import { AIR, ROCK, DECK, STEEL, SCAFFOLD, SOFT, CRUMBLE, N, solid } from './cells.js';

const TILT = 2 * N;                  // cells from one slot canyon to the next (two squares)
export const PIT_W = 4, PIT_D = 2;   // a quicksand pit, cells
const RUN = 8, STEP = 3, DROP = 8, BASIN = 10;   // dry falls: a tread and its riser, a fall and the basin at its foot

// The beds, the same the whole way along: { top, end, soft } and the bed of every row. A soft bed is three or four rows,
// a hard one two.
const beds = (kit) => kit.event('drywashBeds', 0, 1e9, () => {
  const list = [], at = [];
  for (let y = 0, j = 0; y < kit.H; j++) {
    const soft = j % 2 === 1, t = soft ? 3 + Math.floor(kit.h(j, 1, 1) * 2) : 2;
    for (let i = 0; i < t && y < kit.H; i++, y++) at.push(j);
    list.push({ j, top: y - t, end: y, soft });
  }
  return { list, at };
});

// Slot canyon i. l, r: its walls at every row, level the height of a bed. top: its roof; bot: its floor, under the road
// where there is depth for a gorge, else the road's own. ways: [ya, yb] rows worn right through to the next canyon.
const midOf = (kit, i) => i * TILT + N + Math.round((kit.h(i, 2, 2) - 0.5) * 11);
const botOf = (kit, i) => (kit.H - 3 - kit.floorAt(midOf(kit, i)) >= 10 ? kit.H - 4 - Math.floor(kit.h(i, 3, 2) * 3) : 0);
// The canyons wind as one, each a little behind the last, so the walls between them lean and turn and keep their width.
const sway = (kit, i, y) => 3.6 * Math.sin(y * 0.15 + i * 0.6 + kit.h(0, 1, 8) * 6.3) + (kit.noise(i * 7.31, y * 0.05, 3) - 0.5) * 3;
const slot = (kit, i) => kit.event('drywashSlot', i, 2, () => {
  const { list } = beds(kit), H = kit.H, cx = midOf(kit, i), nx = midOf(kit, i + 1), px = midOf(kit, i - 1), l = new Int32Array(H), r = new Int32Array(H);
  const half = 3 + kit.h(i, 4, 2) * 1.8;
  for (const b of list) {
    const at = (n) => sway(kit, n, b.j >> 1 ? list[b.j & ~1].top : b.top), wind = cx + at(i), worn = (s) => half + (b.soft ? 3.4 + kit.h(i * 2 + s, b.j, 4) * 1.4 : 0);
    // (a wall between two canyons is never under six cells)
    const x0 = Math.max(Math.round((px + at(i - 1) + wind) / 2) + 3, Math.round(wind - worn(0))), x1 = Math.min(Math.round((nx + at(i + 1) + wind) / 2) - 3, Math.round(wind + worn(1)));
    for (let y = b.top; y < b.end; y++) { l[y] = x0; r[y] = x1; }
  }
  const ry = Math.min(kit.floorAt(cx), kit.floorAt(nx), kit.floorAt((cx + nx) >> 1)), ways = [];
  const open = list.filter((b) => b.soft && b.top >= 4 && b.end <= ry - 9);
  for (let n = Math.floor(ry / 50 - 0.4 + kit.h(i, 12, 2)), j = Math.floor(kit.h(i, 5, 2) * Math.max(1, open.length - 3)); n > 0 && j < open.length; n--, j += 3 + Math.floor(kit.h(i, 6 + n, 2) * 2)) ways.push([open[j].top, open[j].end]);
  let at1 = beds(kit).at[2 + Math.floor(kit.h(i, 9, 2) ** 2 * ry * 0.2)]; if (!list[at1].soft) at1++;
  const bot = botOf(kit, i), next = botOf(kit, i + 1);
  return { cx, nx, l, r, top: list[at1].top, bot, ways, low: bot && next ? Math.min(bot, next) : 0, pit: pitIn(Math.round((cx + nx) / 2) - 2), pitWay: kit.h(i, 10, 2) < 0.8 ? 0 : -1, sand: bot && kit.h(i, 11, 2) < 0.8 ? pitIn(cx - 2) : null };
});
// A pit lies in one square: its left column, moved off a seam.
const pitIn = (x) => { const at = ((x % N) + N) % N; return at < 1 ? x + 1 - at : at + PIT_W > N - 1 ? x - (at + PIT_W - N + 1) : x; };

// The dry falls of one hall's slot, going up from the hall's side: floor[] and roof[] by column from xa; caves, the
// hollows worn behind the falls; pits, their basins. Null where the slot has not the room.
export const FALLS_MIN = 30;
const falls = (kit, g) => kit.event('drywashFalls', g.i, 6, () => {
  const a = g.i * 6 * N, b = a + 6 * N, left = g.x0 - a, right = b - g.x1;
  const dir = right >= left ? 1 : -1, w = Math.min(44, Math.max(left, right));
  if (w < FALLS_MIN || kit.h(g.i, 1, 9) > 0.6) return null;
  const from = dir > 0 ? g.x1 : g.x0 - 1, at = (u) => from + dir * u;
  let hi = kit.H; for (let u = 0; u < w; u++) hi = Math.min(hi, kit.floorAt(at(u)));
  const floor = new Int32Array(w), roof = new Int32Array(w), caves = [], pits = [];
  let y = hi - 9, u = 0;
  const tread = (n) => { for (let e = Math.min(w, u + n); u < e; u++) { floor[u] = y; roof[u] = Math.max(2, y - 14); } };
  for (let n = 0; n < 4; n++) floor[u] = 999, roof[u++] = Math.max(2, y - 14);   // open down to the road
  while (u < w) {
    if (y - DROP < 9 || u + BASIN + 6 > w) { tread(RUN); if (y - STEP < 9) { tread(w); break; } y -= STEP; continue; }
    // a basin, the fall over it and the hollow behind
    const p = pitIn(dir > 0 ? at(u + 4) : at(u + 7));
    pits.push([p, y]);
    tread(BASIN);
    const c = u; caves.push(dir > 0 ? [at(c), at(c + 2), y - 5, y] : [at(c + 2), at(c), y - 5, y]);
    y -= DROP; tread(RUN);
    if (y - STEP >= 9) y -= STEP;
  }
  return { from, dir, w, floor, roof, caves, pits };
});

// The hall: a wide amphitheatre with a natural bridge over the road and hoodoos standing on it.
const bridge = (kit, g) => kit.event('drywashBridge', g.i, 6, () => {
  let hi = kit.H; for (let x = g.x0; x < g.x1; x++) hi = Math.min(hi, kit.floorAt(x));
  const w = g.x1 - g.x0, fa = falls(kit, g), st = hi - 8, top = Math.max(2, Math.min(g.top, st - 13)), side = fa ? fa.dir < 0 : kit.h(g.i, 1, 5) < 0.5;
  const len = Math.round(w * (0.66 + kit.h(g.i, 2, 5) * 0.14)), xa = side ? g.x1 - len : g.x0, xb = xa + len, rocks = [];
  for (let x = xa + (xa === g.x0 ? 9 : 5), n = 0; x <= xb - (xb === g.x1 ? 9 : 5); x += 12 + Math.floor(kit.h(g.i, 10 + n, 5) * 3), n++) rocks.push({ x, h: Math.min(st - top - 4, 8 + Math.floor(kit.h(g.i, 20 + n, 5) * 6)), lean: kit.h(g.i, 30 + n, 5) < 0.5 ? 0 : 1 });
  // a pit of quicksand beside one of them, clear of its foot and of the bridge's ends
  let pit = null;
  for (let n = 0, w = xb - xa - 11, o = Math.floor(kit.h(g.i, 3, 5) * w); n < w && pit === null; n++) { const p = xa + 4 + ((o + n) % w); if (pitIn(p) === p && rocks.every((r) => p > r.x + 2 || p + PIT_W < r.x - 2)) pit = p; }
  return { st, top, xa, xb, rocks, pit, falls: fa ? (fa.dir > 0 ? 1 : 0) : -1 };   // (falls: the side the dry falls come in from, 0 left, 1 right)
});
const amphitheatre = (g, x, y, ry, kit) => {
  if (x < g.x0 || x >= g.x1) return -1;
  const b = bridge(kit, g);
  if (y < b.top || y >= Math.floor(ry)) return -1;
  const bed = beds(kit).at[y], half = x < g.mid ? 0 : 1, wall = Math.min(x - g.x0, g.x1 - 1 - x);
  if (half !== b.falls && y < b.st - 1 && wall < (bed % 2 ? 0 : 3) + (kit.h(bed, g.i * 2 + half, 6) * 2) + Math.max(0, (b.st - y) / (b.st - b.top) - 0.6) * 10) return -1;
  if (b.pit !== null && x >= b.pit && x < b.pit + PIT_W && y >= b.st && y < b.st + PIT_D) return AIR;
  if (x >= b.xa && x < b.xb && y >= b.st && y < b.st + (x < b.xa + 3 && b.xa > g.x0 || x >= b.xb - 3 && b.xb < g.x1 ? 2 : 4)) return ROCK;
  if (y < b.st) for (const r of b.rocks) {
    // a hoodoo: a foot, a thin neck, a flat cap four times as wide
    const up = b.st - y, d = x - r.x;
    if (up > r.h || d < -4 || d > 3) continue;
    if (up > r.h - 3) return d + r.lean >= -3 && d + r.lean <= 4 ? ROCK : AIR;
    return (up === 1 ? d >= -2 && d <= 1 : d >= -1 && d <= 0) ? ROCK : AIR;
  }
  return AIR;
};

// Mine workings. An adit: a level gallery, propped, and a trestle where it comes out over a canyon. A ladderway: a
// timbered shaft up from the road with a landing every three rows.
const ADIT = 21;
const works = (p, x, y, m, ry) => {
  const dx = x - p.cx, fl = p.fl;
  if (p.type === 'ladderway') {
    const top = Math.max(4, fl - 27);
    if (dx < -3 || dx > 3 || y < top || y >= Math.floor(ry)) return m;
    if (dx === -3 || dx === 3) return m === ROCK ? m : SCAFFOLD;
    const n = fl - y;
    return n % 3 === 0 && n > 5 && ((n / 3) & 1 ? dx < 0 : dx > 0) ? DECK : AIR;
  }
  const f = fl - 12;
  if (f < 8 || dx < -ADIT || dx > ADIT || f > ry - 8) return m;
  const post = (dx + 63) % 7 === 0;
  if (y === f) return m === ROCK || m === SOFT ? m : STEEL;
  if (y < f && y >= f - 4) return post && m === ROCK ? SCAFFOLD : m === ROCK ? AIR : m;
  if (y > f && y <= f + 5 && y < ry - 6 && m === AIR && (post || y === f + 1 && (dx + 63) % 7 < 2)) return SCAFFOLD;
  return m;
};

// The canyons, the dry falls and the hall, at one cell.
const dug = (x, y, ry, g, kit) => {
  const inHall = x >= g.x0 && x < g.x1;
  if (inHall) { const m = amphitheatre(g, x, y, ry, kit); if (m >= 0) return m; }
  const i = Math.floor(x / TILT), B = beds(kit);
  let m = ROCK, shut = false, lid = inHall ? bridge(kit, g).top : 0;   // (lid: the roof of what is hollow below; no thin crust is left over it)
  const fa = inHall ? null : falls(kit, g);
  if (fa) {
    const u = (x - fa.from) * fa.dir;
    if (u >= 0 && u < fa.w && y < ry) {
      lid = fa.roof[u];
      if (y >= fa.floor[u]) {
        shut = true;
        for (const [x0, y0] of fa.pits) if (x >= x0 && x < x0 + PIT_W && y >= y0 && y < y0 + PIT_D) return AIR;
        for (const [x0, x1, y0, y1] of fa.caves) if (x >= x0 && x <= x1 && y >= y0 && y < y1) return AIR;
      } else if (y >= fa.roof[u]) return AIR;
    }
  }
  if (!shut) {
    // the wash itself: worn up to the top of the bed seven rows over the road
    if (y < ry && y >= B.list[B.at[Math.max(2, Math.floor(ry) - 7)]].top) m = AIR;
    for (let j = i - 1; j <= i + 1 && m === ROCK; j++) {
      const s = slot(kit, j);
      if (x >= s.l[y] && x <= s.r[y] && y >= s.top && (y < ry || s.bot && y < s.bot - 1 + Math.round(Math.sin(x * 0.45 + j)))) m = AIR;
      else if (x >= s.cx && x <= s.nx) {
        s.ways.forEach(([ya, yb], n) => {
          if (y >= ya && y < (lid > yb && lid - yb < 4 ? lid : yb) && y < ry - 6) m = AIR;
          else if (n === s.pitWay && y >= yb && y < yb + PIT_D && x >= s.pit && x < s.pit + PIT_W && yb < ry - 8) m = AIR;
        });
        if (s.low && y > ry + 2 && y >= s.low - 5 && y < s.low - 1) m = AIR;
      }
      if (s.sand !== null && x >= s.sand && x < s.sand + PIT_W && y >= s.bot - 2 && y < s.bot + PIT_D - 2 + 1 && y > ry + 5) m = AIR;
    }
  }
  return m;
};
// All of that for one hall's slot of squares, worked out once, with what was left hanging in the air as a splinter (fewer
// than SPLINTER cells, joined to nothing) taken out.
const SPLINTER = 34, SLOT_W = 6 * N;
const slotOf = (kit, g) => kit.event('drywashDug', g.i, 6, () => {
  const H = kit.H, a = g.i * SLOT_W, grid = new Uint8Array(SLOT_W * H), seen = new Uint8Array(SLOT_W * H), q = [];
  for (let x = 0; x < SLOT_W; x++) { const ry = kit.roadY(a + x); for (let y = 1; y < H; y++) grid[y * SLOT_W + x] = dug(a + x, y, ry, g, kit); grid[x] = ROCK; }
  for (let p = 0; p < grid.length; p++) {
    if (seen[p] || grid[p] !== ROCK) continue;
    let n = 0, held = false;
    q.length = 0; q.push(p); seen[p] = 1;
    while (n < q.length) {
      const c = q[n++], x = c % SLOT_W;
      if (x === 0 || x === SLOT_W - 1) held = true;
      for (const d of [x > 0 ? c - 1 : -1, x < SLOT_W - 1 ? c + 1 : -1, c - SLOT_W, c + SLOT_W]) if (d >= 0 && d < grid.length && !seen[d] && grid[d] === ROCK) { seen[d] = 1; q.push(d); }
    }
    if (!held && n < SPLINTER) for (const c of q) grid[c] = AIR;
  }
  return { a, grid };
});
const wash = (x, y, cur, c, kit) => {
  const ry = c.ry, g = c.hall, p = c.piece?.own ? c.piece : null, { a, grid } = slotOf(kit, g), at = (i) => (i < a || i >= a + SLOT_W ? ROCK : grid[y * SLOT_W + i - a]);
  const inHall = x >= g.x0 && x < g.x1;
  let m = at(x);
  // where a shaft goes down through a wall, no sliver of it is left beside the shaft
  if (m === ROCK && !inHall && p?.type === 'ladderway' && Math.abs(x - p.cx) < 9 && y < ry - 6) {
    let run = 1;
    for (const d of [-1, 1]) for (let i = x + d; run < 6 && Math.abs(i - p.cx) > 3 && at(i) === ROCK; i += d) run++;
    if (run < 6) m = AIR;
  }
  return p && !inHall ? works(p, x, y, m, ry) : m;
};

// Where a hard bed juts out one row thick it is cracked through: most of it gives way under a mech.
const dress = (d, kit) => {
  for (let x = d.X0; x < d.X0 + N; x++) for (let y = 4; y < kit.floorAt(x) - 6; y++) {
    if (solid(d.at(x, y)) && d.at(x, y) !== STEEL && d.at(x, y - 1) === AIR && d.at(x, y + 1) === AIR && kit.h(x >> 2, y, 7) < 0.8) d.set(x, y, CRUMBLE);
  }
  // the rim and bed of a quicksand pit are sand, and keep a square edge
  for (let x = d.X0 + 1; x + PIT_W < d.X0 + N; x++) for (let y = 4; y < kit.H - 4; y++) {
    if (d.at(x, y) !== AIR || !solid(d.at(x - 1, y)) || !solid(d.at(x + PIT_W, y)) || d.at(x - 1, y - 1) !== AIR || d.at(x + PIT_W, y - 1) !== AIR) continue;
    let pit = true;
    for (let i = x; i < x + PIT_W && pit; i++) pit = d.at(i, y) === AIR && d.at(i, y + 1) === AIR && solid(d.at(i, y + 2));
    if (!pit) continue;
    for (const i of [x - 1, x + PIT_W]) for (const j of [y, y + 1]) if (solid(d.at(i, j))) d.set(i, j, SOFT);
    for (let i = x; i < x + PIT_W; i++) d.set(i, y + 2, SOFT);
  }
};

// What stands in square k. The pits come from where `cut` dug them; the rest is put wherever the beds have left a place.
const things = (f, kit) => {
  const { k, M, u, at, clear, offRoad, apart, floors, isFloor, pick } = f, x0 = k * N, ground = (x, y) => isFloor(x, y) && (at(x, y) === ROCK || at(x, y) === SOFT);
  const box = (xa, ya, xb, yb) => [M(xa), M(ya), M(xb + 1), M(yb + 1)];
  // quicksand, where a pit came out whole and off the road
  const pit = (x, y) => {
    if (x == null || x < x0 + 1 || x + PIT_W > x0 + N - 1 || !clear(x, y, x + PIT_W - 1, y + PIT_D - 1) || !clear(x, y - 2, x + PIT_W - 1, y - 1)) return;
    for (let j = y; j < y + PIT_D; j++) if (!solid(at(x - 1, j)) || !solid(at(x + PIT_W, j))) return;
    for (let i = x; i < x + PIT_W; i++) { const fl = kit.floorAt(i); if (!solid(at(i, y + PIT_D)) || at(i, y + PIT_D) === CRUMBLE || !(y + PIT_D <= fl - 6 || y > fl + 1)) return; }
    f.put({ type: 'drywashQuicksand', x: M(x + PIT_W / 2), y: M(y), w: M(PIT_W), d: M(PIT_D), box: box(x, y, x + PIT_W - 1, y + PIT_D - 1), danger: box(x, y, x + PIT_W - 1, y + PIT_D - 1) }, x + 1, y);
  };
  for (const [x, y] of falls(kit, f.hall)?.pits || []) pit(x, y);
  const over = bridge(kit, f.hall);
  if (over.pit !== null) pit(over.pit, over.st);
  for (let i = Math.floor(x0 / TILT) - 1; i <= Math.floor(x0 / TILT) + 1; i++) {
    const s = slot(kit, i), way = s.ways[s.pitWay];
    if (way) pit(s.pit, way[1]);
    if (s.sand !== null) pit(s.sand, s.bot - 2);
  }
  // a crate of dynamite and the plunger it is wired to, along one level floor
  const runs = u(1) < 0.55 ? f.runs(7, (m) => m === ROCK || m === SOFT || m === STEEL) : [], mined = runs.filter(([xa, , y]) => at(xa, y) === STEEL), r = pick(mined.length ? mined : runs, 2);
  if (r) {
    const [a, b, y] = r, len = Math.min(b - a, 6 + Math.floor(u(3) * 4)), xa = a + Math.floor(u(4) * (b - a - len + 1)), xb = xa + len, flip = u(5) < 0.5, c = flip ? xb : xa, p = flip ? xa : xb;
    if (apart(c, y) && apart(p, y)) { f.put({ type: 'drywashCharge', x: M(c + 0.5), y: M(y), px: M(p + 0.5), box: box(xa, y - 2, xb, y - 1) }, c, y); f.put({ type: 'drywashPlunger', x: M(p + 0.5), y: M(y), box: box(p, y - 2, p, y - 1) }, p, y); }
  }
  // what hangs over a drop: a slide, two cells long with the drop beyond it, or a balanced rock
  const edges = [];
  for (const [x, y] of floors) for (const d of [-1, 1]) {
    if (!ground(x, y) || !ground(x - d, y) || !apart(x, y) || !clear(Math.min(x, x - d), y - 3, Math.max(x, x - d), y - 1) || !offRoad(Math.min(x, x - d), y - 3, Math.max(x, x - d), y)) continue;
    let deep = 0; while (deep < 5 && y - 2 + deep < kit.H && at(x + d, y - 2 + deep) === AIR && at(x + 2 * d, y - 2 + deep) === AIR) deep++;
    if (deep === 5) edges.push([x, y, d]);
  }
  const e = u(6) < 0.8 ? pick(edges, 7) : null;
  if (e) { const [x, y, d] = e, xa = Math.min(x, x - d); f.put({ type: u(8) < 0.5 ? 'drywashSlide' : 'drywashBalanced', x: M(xa + 1), y: M(y), dir: d, box: box(xa, y - 3, xa + 1, y - 1) }, x, y); }
  // saguaros, never where one would fill a passage
  for (let n = 0; n < 2; n++) {
    if (u(10 + n) > (n ? 0.4 : 0.8)) continue;
    const s = pick(floors.filter(([x, y]) => ground(x, y) && ground(x - 1, y) && ground(x + 1, y) && apart(x, y) && clear(x - 1, y - 3, x + 1, y - 1) && f.rise(x, y, 6) === 6 && offRoad(x - 1, y - 3, x + 1, y)), 12 + n);
    if (s) f.put({ type: 'drywashSaguaro', x: M(s[0] + 0.5), y: M(s[1]), flip: u(14 + n) < 0.5, box: box(s[0] - 1, s[1] - 3, s[0] + 1, s[1] - 1), danger: box(s[0] - 1, s[1] - 3, s[0] + 1, s[1] - 1) }, s[0], s[1]);
  }
  // a tumbleweed, as often as not on the road
  if (u(16) < 0.55) {
    const x = x0 + 2 + Math.floor(u(17) * (N - 4)), y = kit.floorAt(x);
    if (clear(x, y - 2, x, y - 1)) f.put({ type: 'drywashTumbleweed', x: M(x + 0.5), y: M(y), road: true, box: box(x, y - 2, x, y - 1) }, x, y);
  }
};

export const biome = {
  id: 'drywash', name: 'Dry Wash', look: 'clay', arch: 'shelves', hall: 'amphitheatre', sets: ['adit', 'adit', 'ladderway'], liquid: null, open: 0.53, floor: 'soft', cover: 0.5, frag: 'crumble',
  relief: 0.6, cutters: [], machines: ['lift', 'belt', 'hopper'], props: ['clayPot', 'boulder', 'log', 'sandbag', 'crate'],
  hallCell: amphitheatre,
  pieces: { adit: () => -1, ladderway: () => -1 },   // (laid by `cut`, which knows where the canyons run)
  cut: wash, dress, features: things,
};

export const look = {
  palette: { core: [0xa4694a, 0xc99a5a], accent: 0xf0d8a4 },
  rock: { finish: { metal: 'rock', tint: 0xa4694a, rust: 0.2, top: 'sand' } },
  deck: { finish: DRY_TIMBER }, post: { finish: DRY_TIMBER }, steel: { finish: { metal: 'wood', rust: 0.65 } }, bridge: { finish: DRY_TIMBER },   // (steel: the mine's timber)
  cells: cells(SLICK, SAND, MESH, PAD, DRY_TIMBER),
  liquid: { color: 0x7a6a4a, glow: 0 },
  lamps: [0xffc070, 0xffe2a8], lampWarm: 0xffc070,
  grade: { tint: 0xf0c890, amount: 0.14 },
  air: ['sand', 'shafts'], backdrop: 'strata', scour: { color: 0xff7a1a },
};
