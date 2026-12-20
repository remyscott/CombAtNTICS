// The roof has fallen in: sandstone buttes and sea stacks under a storm sky, grass on every ledge, the road running
// through their arches and over the canyons between them on timber bridges.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in daylight.parts.js, what the browser draws of its own
// in public/js/render/biomes/daylight.js, its tests in test/biomes/daylight.test.js.
import { AIR, ROCK, DECK, N, solid, rng } from './cells.js';
import { TIMBER, MESH, SLICK, SAND, PAD, cells } from './finishes.js';

// ---- the ground --------------------------------------------------------------------------------------------------
// The whole of it is cut, not tiled: one slot of the strip (as long as a hall's, six squares) is drawn at a time, onto a
// plain of rock at the road's height. In order, from the hall outwards:
//   canyon   under the hall, the road crossing it on a timber bridge, rock piers under that, a ladder out
//   stacks   tall necks of rock under wide caps, in the hall: two of one height with a rope bridge between
//   buttes   either side of it: flat caps that overhang, terraced sides, an arch over the road, alcoves in the tall
//            ones and a chimney with ledges up the middle of them
//   caves    where there is rock to spare under the road, a gallery through it from the canyon to a shaft
// What stands over the road is rock down to just over its headroom; the browser draws the foot of it behind the road.
const SLOT = 6, W = SLOT * N, HEAD = 6;        // (HEAD: rows over the road's floor where rock may begin)
const ROOF = 6;                                // rows of sky over the highest cap
const GAP = 8;                                 // cells a rope bridge spans

// The height of the caps either side of where slot i begins: the two slots share it, so a bridge can join them.
const rim = (i, kit) => { const fl = kit.floorAt(i * W), most = fl - HEAD - ROOF; return fl - HEAD - Math.round(Math.min(most, 9 + (0.35 + 0.65 * kit.h(i, 0, 1)) * (most - 9))); };

function land(hall, kit) {
  const { H } = kit, i = hall.i, X = i * W, g = new Uint8Array(W * H), r = rng(Math.floor(kit.h(i, 1, 2) * 4294967296));
  const fl = new Int16Array(W);
  for (let x = 0; x < W; x++) { fl[x] = kit.floorAt(X + x); for (let y = fl[x]; y < H; y++) g[y * W + x] = ROCK; }
  const put = (x, y, v) => { if (x >= 0 && x < W && y >= 1 && y < H - 1) g[y * W + x] = v; };
  const rect = (xa, ya, xb, yb, v) => { for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) put(x, y, v); };
  const foot = (x) => fl[Math.max(0, Math.min(W - 1, x))] - HEAD;   // the lowest row of rock over the road
  // rock over the road from xa to xb in row y, as far down as the road lets it
  const over = (xa, xb, y) => { for (let x = xa; x <= xb; x++) if (y <= foot(x)) put(x, y, ROCK); };
  // ledges two cells wide and three rows apart from row yb up to row ya, stepping from side to side between xa and xb
  const ladder = (xa, xb, ya, yb) => { for (let y = yb - 3, n = 0; y >= ya; y -= 3, n++) { const x = n & 1 ? xb - 1 : xa; put(x, y, DECK); put(x + 1, y, DECK); } };
  const heightAt = (x) => { const most = foot(x) - ROOF; return Math.round(Math.min(most, 9 + (0.35 + 0.65 * r()) * (most - 9))); };

  // A butte over columns a to b, its cap at row `top`. `flush`: that side is sheer (a bridge lands on it).
  const butte = (a, b, top, flush = 0) => {
    let base = 0; for (let x = a; x <= b; x++) base = Math.max(base, foot(x));
    const tall = base - top, wide = b - a + 1;
    // terraces: the sides step in as they go up, one ledge every seven rows or so, more on the side that is not sheer
    const steps = Math.min(2, Math.floor(tall / 8)), room = Math.max(0, wide - 11);
    let ca = a, cb = b;
    const ledges = [];
    for (let s = 0; s < steps; s++) {
      const left = flush < 0 ? 0 : Math.min(r.int(1, 4), room >> 2), right = flush > 0 ? 0 : Math.min(r.int(1, 4), room >> 2);
      ledges.push([base - Math.round(((s + 1) * (tall - 4)) / (steps + 1)), left, right]);
      ca += left; cb -= right;
    }
    for (let y = top; y <= base; y++) {
      let xa = ca, xb = cb;
      for (const [ly, left, right] of ledges) if (y >= ly) { xa -= left; xb += right; }
      // the bedding: hard beds stand out, soft ones are worn back, the cap overhangs them all
      const d = y - top, bed = d >= 3 && (d - 3) % 7 < 4 ? 1 : 0;
      over(xa + (flush < 0 ? 0 : bed), xb - (flush > 0 ? 0 : bed), y);
    }
    // the arch the road runs through, a leg of four cells or more either side of it
    const ah = Math.min(tall - 7, 4 + r.int(0, 5)), aw = (wide >> 1) - r.int(4, 5), ac = (a + b) / 2;
    let crown = base + 1;
    if (ah >= 2 && aw >= 3) for (let x = Math.ceil(ac - aw); x <= ac + aw; x++) {
      const up = Math.round(ah * Math.sqrt(Math.max(0, 1 - ((x - ac) / (aw + 0.5)) ** 2)));
      rect(x, foot(x) - up + 1, x, foot(x), AIR);
      crown = Math.min(crown, foot(x) - up + 1);
    }
    // a chimney up the middle of a wide one, ledge by ledge, rooms off it to one side and then the other, and alcoves in
    // from the cliff across from them: each leaves three cells of wall, so the butte stands on both its legs
    if (cb - ca < 16 || tall < 10) return;
    const cx = Math.round((ca + cb) / 2) + r.int(-1, 1);
    let side = r() < 0.5 ? -1 : 1;
    for (let y = crown - 4; y - 4 > top + 3; y -= 8, side = -side) {
      let in0 = ca, in1 = cb;
      for (const [ly, left, right] of ledges) if (y - 4 >= ly) { in0 -= left; in1 += right; }
      if (side < 0) { rect(in0 + 4, y - 4, cx, y, AIR); if (in1 - cx > 8) rect(cx + 5, y - 4, in1 + 2, y, AIR); }
      else { rect(cx, y - 4, in1 - 4, y, AIR); if (cx - in0 > 8) rect(in0 - 2, y - 4, cx - 6, y, AIR); }
    }
    rect(cx - 2, top, cx + 1, crown, AIR);
    ladder(cx - 2, cx + 1, top, foot(cx) + 1);
  };
  // A sea stack: a neck three cells wide, worn thinnest under its cap, thicker towards its foot.
  const stack = (cx, top, cap = 3) => {
    const base = foot(cx), tall = base - top;
    for (let y = top; y <= base + 3; y++) {
      const d = y - top, hw = d < 2 ? cap : d < 3 ? cap - 1 : d > tall * 0.62 ? 2 : 1;
      over(cx - hw, cx + hw + (d > 6 && d < tall * 0.5 && ((d / 5) | 0) & 1 ? 1 : 0), y);
    }
  };

  const ha = hall.x0 - X, hb = hall.x1 - X - 1;   // the hall, first and last column
  // ---- the canyon
  let low = 0; for (let x = ha; x <= hb; x++) low = Math.max(low, fl[x]);
  const deep = Math.min(H - 3 - low, 7 + r.int(0, 10)), bed = low + deep, canyon = deep >= 5;
  const mid = X + ((ha + hb) >> 1);
  // two stacks of one height with a rope bridge's gap between, all of the gap in one square
  let sa = Math.max(Math.floor(mid / N) * N + 3, X) - X;
  const cap = 3, left = sa - 1 - cap, right = sa + GAP + cap;
  const span = r() < 0.35, twin = !span && left - cap > ha + 1 && right + cap < hb - 1;
  if (canyon) {
    const wall = [0, 0];
    for (let y = low - 6; y <= bed; y++) {
      if (y > low && (y - low) % 4 === 0) { wall[0] += r.int(0, 2); wall[1] += r.int(0, 2); }
      for (let x = ha + 3 + wall[0]; x <= hb - 3 - wall[1]; x++) if (y >= fl[x]) put(x, y, AIR);
    }
    // piers under the bridge, under the stacks where there are any
    const xa = ha + 4 + wall[0], xb = hb - 4 - wall[1];
    const piers = twin ? [left, right] : [xa + Math.round((xb - xa) / 2)];
    for (const p of piers) for (let y = fl[p]; y <= bed; y++) { const hw = y - fl[p] < 2 || bed - y < 2 ? 2 : 1; for (let x = p - hw; x <= p + hw; x++) if (y >= fl[x]) put(x, y, ROCK); }
    const lx = r() < 0.5 && xa + 3 < piers[0] - 3 ? xa : xb - 3;
    ladder(lx, lx + 3, fl[lx] + 1, bed + 1);
  }
  // over it, one of three: two stacks and their rope bridge, a great arch from side to side, or a stack on its own
  const most = hall.fy - hall.top + 6;
  if (span) {
    const mx = (ha + hb) / 2, half = (hb - ha) / 2 + 2, thick = 3 + r.int(0, 1);
    let top = 0; for (let x = ha; x <= hb; x++) top = Math.max(top, foot(x));
    const rise = Math.min(top - ROOF, Math.max(10, Math.round(heightAt(Math.round(mx)) * 0.9))), y0 = top - rise;
    for (let x = Math.max(0, Math.ceil(mx - half)); x <= Math.min(W - 1, mx + half); x++) {
      const u = (x - mx) / half, out = y0 + Math.round(rise * 0.3 * u * u), v = Math.min(1, Math.abs(u) * half / (half - 4));
      const under = v >= 1 ? H : y0 + thick + Math.round((rise + 1 - thick) * (1 - Math.sqrt(1 - v * v)));
      for (let y = out; y < Math.max(under, out + 3); y++) over(x, x, y);
    }
  } else if (twin) {
    const tall = Math.max(8, Math.min(heightAt((left + right) >> 1), most)), top = Math.max(ROOF, Math.min(foot(left), foot(right)) - tall);
    stack(left, top); stack(right, top);
  } else { const cx = (ha + hb) >> 1; stack(cx, foot(cx) - heightAt(cx), r.int(3, 4)); }

  // ---- either side of the hall: [first column, last, the side that keeps its rim for the next slot]
  const fill = (a, b, edge) => {
    const w = b - a + 1;
    if (w < 8) return;
    const at = edge ? Math.max(ROOF, rim(edge < 0 ? i : i + 1, kit)) : 0;
    const topOf = (x) => foot(x) - heightAt(x);
    if (w < 15) { if (edge) butte(a, b, at, edge); else stack((a + b) >> 1, topOf((a + b) >> 1)); return; }
    if (w < 34) { butte(a, b, edge ? at : topOf((a + b) >> 1), edge); return; }
    // room for two, with a bridge's gap between them in one square
    let gx = (Math.floor((X + a + w / 2) / N)) * N + 3 - X;
    if (gx - a < 11) gx += N;
    if (b - (gx + GAP) < 8) gx -= N;
    if (gx - a < 11 || b - (gx + GAP) < 8) { butte(a, b, edge ? at : topOf((a + b) >> 1), edge); return; }
    const t = edge ? at : topOf(gx);
    butte(a, gx - 1, t, 1);
    butte(gx + GAP, b, t, -1);
  };
  fill(3 + GAP, ha - 2, -1);
  // (the last of the butte before this slot, so the rope bridge to it has both its ends in one square)
  if (ha - 2 - GAP - 3 >= 7) for (let y = Math.max(ROOF, rim(i, kit)); y <= foot(0) + 2; y++) over(0, 2, y);
  fill(hb + 2, W - 1, 1);

  // ---- a gallery under the road, where there is rock enough: from the canyon's side to a shaft up to the road
  if (canyon) for (const [a, b, d] of [[4, ha - 1, -1], [hb + 1, W - 5, 1]]) {
    let sunk = 0; for (let x = a; x <= b; x++) sunk = Math.max(sunk, fl[x]);
    const y = Math.max(sunk + 8, Math.min(bed, H - 4));
    if (b - a < 12 || y > Math.min(bed, H - 4) || y - 4 <= low - 2) continue;
    const end = d < 0 ? a : b, from = d < 0 ? ha + 12 : hb - 12;
    for (let x = Math.min(end, from); x <= Math.max(end, from); x++) {
      const up = 4 + Math.round(kit.noise((X + x) * 0.16, i, 3) * 2);
      for (let yy = y - up; yy <= y; yy++) if (yy > fl[Math.max(0, Math.min(W - 1, x))] + 1 && g[yy * W + x] === ROCK) put(x, yy, AIR);
    }
    const sx = d < 0 ? a : b - 3;
    for (let x = sx; x < sx + 4; x++) for (let yy = fl[x]; yy <= y; yy++) put(x, yy, AIR);
    ladder(sx, sx + 3, fl[sx] + 1, y + 1);
  }
  // slits over the road that nothing could get into are closed
  for (let y = ROOF; y < H; y++) for (let x = 1; x < W - 2; x++) {
    if (g[y * W + x] || g[y * W + x - 1] !== ROCK || y > foot(x)) continue;
    if (g[y * W + x + 1] === ROCK) put(x, y, ROCK);
    else if (!g[y * W + x + 1] && g[y * W + x + 2] === ROCK && y <= foot(x + 1)) { put(x, y, ROCK); put(x + 1, y, ROCK); }
  }
  return g;
}

// ---- what stands on it ---------------------------------------------------------------------------------------------
function features(f, kit) {
  const { x0, at, clear, offRoad, M, put } = f, slot = Math.floor(f.k / SLOT);
  // a rope bridge between two rims of one height, seven to nine cells apart
  let bridge = null;
  for (let y = 4; y < kit.H - 4 && !bridge; y++) for (let x = x0 + 1; x < x0 + N - GAP; x++) {
    if (!solid(at(x, y)) || at(x + 1, y) !== AIR) continue;
    let b = x + 1; while (b < x0 + N && at(b, y) === AIR) b++;
    const n = b - x - 1;
    if (n < 6 || n > 9 || b >= x0 + N || !solid(at(b, y)) || !clear(x, y - 3, b, y - 1) || !clear(x + 1, y, b - 1, y + 2) || !offRoad(x, y - 3, b, y + 2)) continue;
    bridge = [x, b, y];
    put({ type: 'daylightBridge', x: M(x + 1), y: M(y), x1: M(b), box: [M(x), M(y - 2), M(b + 1), M(y)] }, (x + b) >> 1, y);
    break;
  }
  // the high ground: floors open to the sky, highest first
  const roomy = (x, y, up, hw = 1) => x - hw > x0 && x + hw < x0 + N - 1 && clear(x - hw, y - up, x + hw, y - 1) && offRoad(x - hw, y - up, x + hw, y) && f.apart(x, y) && !(bridge && Math.abs(y - bridge[2]) < 4 && x >= bridge[0] - 1 && x <= bridge[1] + 1);
  const skyward = f.floors.filter(([x, y]) => clear(x, 1, x, y - 1)).sort((p, q) => p[1] - q[1] || p[0] - q[0]);
  const high = skyward.filter(([x, y]) => y < kit.floorAt(x) - 9);
  const near = (x, y) => { for (let i = -3; i <= 3; i++) if (y > kit.floorAt(x + i) - 6) return false; return true; };
  const flat = (x, y) => [-1, 1].every((d) => solid(at(x + d, y)) && at(x + d, y - 1) === AIR);
  // (a rod to every other square: each has a wide patch of the storm)
  const rod = (f.k & 1) === 0 && f.u(1) < 0.9 && high.find(([x, y]) => y > 6 && flat(x, y) && roomy(x, y, 5, 0) && near(x, y));
  if (rod) {
    const [x, y] = rod, X = M(x + 0.5), Y = M(y);
    put({ type: 'daylightRod', x: X, y: Y, period: 11 + Math.floor(f.u(2) * 6), phase: +(f.u(3) * 12).toFixed(1), box: [M(x), M(y - 5), M(x + 1), Y], danger: [X - 3, Y - 7.5, X + 3, Y] }, x, y);
  }
  // the wind blows one way along a slot of the strip, its front going along with it
  const dir = kit.h(slot, 0, 9) < 0.5 ? -1 : 1;
  const sock = f.pick(high.filter(([x, y]) => flat(x, y) && roomy(x, y, 4, 0)), 4);
  if (sock && f.u(5) < 0.6) {
    const [x, y] = sock;
    put({ type: 'daylightGust', x: M(x + 0.5), y: M(y), x0: M(x0), x1: M(x0 + N), up: M(Math.min(y - 1, 11)), down: 3, dir, period: 10, phase: +(((((dir < 0 ? f.k : -f.k) % 6) + 6) % 6) * 0.8).toFixed(1), box: [M(x), M(y - 4), M(x + 1), M(y)] }, x, y);
  }
  // a hoist up the cliffs, where it passes clear of the bridge (so it is hung here, and not in `machines`)
  for (let n = 0; n < 3; n++) {
    const got = f.machine('lift', 12 + n * 3);
    if (!got || (bridge && got[1] > bridge[0] - 4 && got[1] < bridge[1] + 4)) continue;
    put(...got);
    break;
  }
  const trees = f.floors.filter(([x, y]) => at(x - 1, y) !== AIR && at(x + 1, y) !== AIR && roomy(x, y, 5));
  for (let n = 0; n < 2; n++) {
    const t = f.u(6 + n) < 0.75 && f.pick(trees.filter(([x, y]) => roomy(x, y, 5)), 8 + n);
    if (t) put({ type: 'daylightTree', x: M(t[0] + 0.5), y: M(t[1]), lean: f.u(10 + n) < 0.5 ? -1 : 1, box: [M(t[0] - 1), M(t[1] - 5), M(t[0] + 2), M(t[1])] }, t[0], t[1]);
  }
}

export const biome = {
  id: 'daylight', name: 'Daylight', look: 'moss', arch: 'cave', hall: 'bowl', sets: ['tower'], liquid: null, open: 0.6, sky: true, relief: 0.8, cutters: [],
  machines: [], props: ['log', 'boulder', 'clayPot', 'crate'],
  tile: (t) => t.bay(),   // (seen only where a tile reaches into the biome next door: here `cut` draws everything)
  cut(x, y, cur, c, kit) {
    c.sf = 0;             // (the sky's loose islands, shared/drift.js raw(), would be laid over what stands up into it)
    const i = c.hall.i, g = kit.event('daylight:land', i, SLOT, () => land(c.hall, kit));
    return g[y * W + x - i * W];
  },
  features,
};

export const look = {
  palette: { core: [0x9a8a66, 0x688a3a, 0x7e7c76], accent: 0xffe2a8 },
  rock: { finish: { metal: 'rock', tint: 0x9a8a66, rust: 0.3, moss: 0.5, top: 'grass', under: 'roots' } },
  deck: { finish: TIMBER }, post: { finish: TIMBER }, steel: { finish: { metal: 'concrete', rust: 0.3, moss: 0.4 } }, bridge: { finish: TIMBER },
  cells: cells(SLICK, SAND, MESH, PAD, TIMBER),
  liquid: { color: 0x3a8aa0, glow: 0 },
  lamps: [0xfff1d0, 0xffe2a8], lampWarm: 0xffe2a8,
  grade: { tint: 0xffe8b8, amount: 0.1 },
  air: ['shafts', 'spores'], backdrop: 'sky', scour: { color: 0xff5a14 },
};
