// The Drift's strip (shared/drift.js): what the generator promises, walked over ten thousand squares. One road all
// the way along that every body can travel, part of a wide hall in every arena-sized window, no air sealed off from
// the road, the same rock whatever order it is built in, and rows that shared/cavern.js builds into valid geometry.
// Then what each biome is made of: its own cells, its own shape, its cutters, and what stands in its squares.
// The long walks are over the bare ground (footing: false): ladders only ever turn air into deck (or rock into a
// bounce cap), which the tests of the footing itself check, and working them out is what takes the time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeStrip, BIOMES, SETS, PROPS, FEATURES, LIQUIDS, HEIGHTS, N, PLAY, TRAIL, LEAD, HALL_SLOT, HALL_MIN, STAIR_EACH, VENT_SLOT, VENT_CLEAR, FRAG_MAX,
  TUBE_SLOT, CRATER_SLOT, WEDGE_SLOT, FALL_SLOT, FLOOD_SLOT, AIR, ROCK, DECK, STEEL, LIQUID, SCAFFOLD, ICE, SOFT, CRUMBLE, GRATE, GLASS, BOUNCE, pass, open } from '../shared/drift.js';
import { PROP_KINDS, FEATURE_TYPES } from '../shared/driftparts.js';
import { BIOME_DECOR } from '../shared/biomes/parts.js';
import { cavernGeometry, CELL } from '../shared/cavern.js';

const SEED = 7031, LONG = 10000;
const HEADROOM = 4;   // cells of clear air over the road: 6 m
const walk = (strip, from, to, each) => { for (let k = from; k < to; k++) { each(k, strip.column(k)); if (k % 16 === 0) strip.forget(k); } };
// what the road may be floored with: never anything that breaks, throws or drowns
const ROADBED = new Set([ROCK, STEEL, DECK, ICE, SOFT, GRATE]);
const KNOWN = new Set([AIR, ROCK, DECK, STEEL, LIQUID, SCAFFOLD, ICE, SOFT, CRUMBLE, GRATE, GLASS, BOUNCE]);
// one square's road: floored, clear, no sudden step
const roadHolds = (s, k) => {
  for (let x = k * N; x < (k + 1) * N; x++) {
    const fl = s.floorAt(x);
    assert.ok(fl >= HEADROOM + 2 && fl < s.H - 1, `floor row ${fl} at ${x}`);
    assert.ok(Math.abs(fl - s.floorAt(x - 1)) <= 1, `a step of ${fl - s.floorAt(x - 1)} cells at ${x}`);
    assert.ok(ROADBED.has(s.cell(x, fl)), `nothing to stand on at ${x},${fl}: ${s.cell(x, fl)}`);
    for (let j = 1; j <= HEADROOM; j++) assert.ok(pass(s.cell(x, fl - j)), `the road is blocked at ${x},${fl - j}`);
  }
};
// hall i: wide, high, in its slot, at least half open
const hallHolds = (s, i) => {
  const h = s.hall(i);
  assert.ok(h.x1 - h.x0 >= 2 * N, `hall ${i} is ${h.x1 - h.x0} cells wide`);
  assert.ok(h.x0 >= i * HALL_SLOT * N && h.x1 <= (i + 1) * HALL_SLOT * N, `hall ${i} leaves its slot`);
  assert.ok(h.fy - h.top >= HALL_MIN, `hall ${i} is ${h.fy - h.top} cells high`);
  let clear = 0, all = 0;
  for (let x = h.x0; x < h.x1; x++) for (let y = h.top; y < s.floorAt(x); y++) { all++; if (pass(s.cell(x, y))) clear++; }
  assert.ok(clear / all >= 0.5, `hall ${i} (${h.type}) is only ${Math.round((clear / all) * 100)}% open`);
  return h;
};
// a flood from the road over the squares [k0, k0 + cols); returns how many open cells, away from the ends, it missed
const sealedIn = (s, k0, cols, margin = 9) => {
  const W = cols * N, H = s.H, X = k0 * N, g = new Uint8Array(W * H), seen = new Uint8Array(W * H), q = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = s.cell(X + x, y);
  for (let x = 0; x < W; x++) { const p = (s.floorAt(X + x) - 1) * W + x; seen[p] = 1; q.push(p); }
  while (q.length) {
    const p = q.pop(), x = p % W;
    for (const n of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) if (n >= 0 && n < W * H && !seen[n] && pass(g[n])) { seen[n] = 1; q.push(n); }
  }
  let sealed = 0, clear = 0;
  for (let y = 0; y < H; y++) for (let x = margin * N; x < (cols - margin) * N; x++) if (pass(g[y * W + x])) { clear++; if (!seen[y * W + x]) sealed++; }
  return { sealed, share: clear / ((cols - 2 * margin) * N * H) };
};

test('a strip is 3 to 6 squares tall and nothing else', () => {
  for (const height of HEIGHTS) assert.equal(makeStrip(SEED, { height }).H, height * N);
  assert.throws(() => makeStrip(SEED, { height: 2 }));
  assert.throws(() => makeStrip(SEED, { height: 7 }));
});

for (const height of HEIGHTS) {
  const squares = height === 4 ? LONG : 2500;

  test(`height ${height}: the road runs ${squares} squares, floored, with headroom, never steeper than one in two`, () => {
    const s = makeStrip(SEED, { height, footing: false });
    walk(s, 0, squares, (k) => {
      assert.ok(Math.abs(s.road(k + 1) - s.road(k)) <= N / 2, `square ${k} climbs ${s.road(k + 1) - s.road(k)} cells`);
      roadHolds(s, k);
    });
  });

  test(`height ${height}: every arena-sized window holds two squares or more of hall, and the halls are open`, () => {
    const s = makeStrip(SEED, { height, footing: false });
    const halls = Math.ceil(squares / HALL_SLOT), inHall = new Uint8Array((halls + 1) * HALL_SLOT * N);
    for (let i = 0; i <= halls; i++) {
      const h = hallHolds(s, i);
      for (let x = h.x0; x < h.x1; x++) inHall[x] = 1;
      if (i % 2 === 0) s.forget(i * HALL_SLOT);
    }
    let sum = 0;
    for (let x = 0; x < PLAY * N; x++) sum += inHall[x];
    for (let x = 0; x + PLAY * N < halls * HALL_SLOT * N; x++) {
      assert.ok(sum >= 2 * N, `the window at cell ${x} holds ${sum} columns of hall`);
      sum += inHall[x + PLAY * N] - inHall[x];
    }
  });

  test(`height ${height}: no air is sealed off from the road`, () => {
    // a flood from the road over one long run; what it cannot reach, away from the run's ends, is a sealed pocket
    const { sealed, share } = sealedIn(makeStrip(SEED + height, { height, footing: false }), 0, 400);
    assert.equal(sealed, 0, `${sealed} cells of air cannot be reached`);
    assert.ok(share > 0.4, 'the strip is mostly rock');
  });
}

test('repair takes back very little: the tiles already drain to the road', () => {
  const s = makeStrip(SEED, { height: 4, footing: false });
  let filled = 0, clear = 0;
  walk(s, 0, 2000, (k, c) => { filled += c.filled; for (const v of c) if (pass(v)) clear++; });
  assert.ok(filled / (clear + filled) < 0.02, `${((filled / (clear + filled)) * 100).toFixed(2)}% of the air was filled back in`);
});

test('a column is the same whatever was built before it, and after it has been forgotten', () => {
  const walked = makeStrip(SEED, { height: 5 }), kept = new Map();
  walk(walked, 0, 260, (k, c) => { if (k % 37 === 0 || k === 259) kept.set(k, Uint8Array.from(c)); });
  for (const [k, c] of [...kept].reverse()) {
    assert.deepEqual(Uint8Array.from(makeStrip(SEED, { height: 5 }).column(k)), c, `square ${k}, built on its own`);
    assert.deepEqual(Uint8Array.from(walked.column(k)), c, `square ${k}, built again after being forgotten`);
  }
  assert.notDeepEqual(Uint8Array.from(makeStrip(SEED + 1, { height: 5 }).column(111)), kept.get(111));
});

test('only the known cells appear, every one of them and every biome turns up, and no square is crowded with things that break', () => {
  const s = makeStrip(SEED, { height: 4 }), seen = new Set(), cells = new Set();
  walk(s, 0, 1500, (k, c) => {
    seen.add(s.biomeAt(k).id);
    let frag = 0;
    for (const v of c) { assert.ok(KNOWN.has(v), `cell ${v}`); cells.add(v); if (v === CRUMBLE || v === GLASS) frag++; }
    assert.ok(frag <= FRAG_MAX, `${frag} cells of crumble and glass in square ${k}`);
    if (!s.liquidAt(k)) assert.ok(!c.includes(LIQUID), `liquid in ${s.biomeAt(k).name}, which has none`);
  });
  assert.deepEqual([...seen].sort(), BIOMES.map((b) => b.id).sort());
  assert.deepEqual([...cells].sort((a, b) => a - b), [...KNOWN].sort((a, b) => a - b));
  assert.equal(s.biomeAt(0).id, 'mossrock');   // the strip opens somewhere familiar
});

test('solid and open: the new cells are solid, liquid and scaffold are not', () => {
  for (const m of [ICE, SOFT, CRUMBLE, GRATE, GLASS, BOUNCE, ROCK, STEEL]) { assert.ok(!pass(m)); assert.ok(!open(m)); }
  for (const m of [AIR, LIQUID, SCAFFOLD]) { assert.ok(pass(m)); assert.ok(open(m)); }
  assert.ok(pass(DECK) && !open(DECK));
});

test('every biome says what the map builder needs of it', () => {
  const archs = new Set(), halls = new Set();
  for (const b of BIOMES) {
    assert.ok(b.liquid === null || LIQUIDS.includes(b.liquid), b.id);
    assert.ok(b.open > 0.45 && b.open < 0.85, b.id);
    for (const p of b.sets) assert.ok(SETS[p] || b.pieces?.[p], `${b.id}: no set piece ${p}`);
    for (const p of b.props) assert.ok(PROP_KINDS.includes(p), `${b.id}: no prop ${p}`);
    for (const c of b.cutters || []) assert.ok(['bore', 'fault', 'duct', 'tube', 'crater', 'wedge', 'fall'].includes(c), `${b.id}: no cutter ${c}`);
    for (const m of b.machines) assert.ok(FEATURES.includes(m), `${b.id}: no machine ${m}`);
    if (b.flood || b.pools) assert.ok(b.liquid, `${b.id} is wet with nothing`);
    archs.add(b.arch); halls.add(b.hall);
  }
  assert.ok(archs.size >= 11, `${archs.size} ways of building`);
  assert.ok(halls.size >= 11, `${halls.size} kinds of hall`);
});

// ---- each biome on its own ----
for (const [i, biome] of BIOMES.entries()) {
  test(`${biome.name}: on its own it keeps the road, a hall and its open air`, () => {
    const s = makeStrip(4242, { height: 4, only: i, footing: false });
    let clear = 0, all = 0, filled = 0;
    walk(s, 0, 120, (k, c) => {
      filled += c.filled;
      for (const v of c) { all++; if (pass(v)) clear++; }
      for (let x = k * N; x < (k + 1) * N; x++) for (let j = 1; j <= HEADROOM; j++) assert.ok(pass(s.cell(x, s.floorAt(x) - j)));
    });
    assert.equal(s.hall(3).type, biome.hall);
    assert.ok(clear / all > 0.45 && clear / all < 0.85, `${Math.round((clear / all) * 100)}% open`);
    assert.ok(Math.abs(clear / all - biome.open) < 0.06, `${(clear / all).toFixed(3)} open, and it says ${biome.open}`);
    assert.ok(filled / (clear + filled) < 0.03, `${((filled / (clear + filled)) * 100).toFixed(2)}% filled back in`);
    if (biome.sky) assert.equal(s.cell(40, -1), AIR); else assert.equal(s.cell(40, -1), ROCK);
    assert.equal(s.liquidAt(7), biome.liquid);
  });

  for (const height of HEIGHTS) {
    test(`${biome.name}, height ${height}: road, halls, nothing sealed, nothing crowded, the same in any order`, () => {
      const s = makeStrip(900 + i, { height, only: i, footing: false }), squares = 240, kept = new Map();
      walk(s, 0, squares, (k, c) => {
        roadHolds(s, k);
        let frag = 0;
        for (const v of c) { assert.ok(KNOWN.has(v)); if (v === CRUMBLE || v === GLASS) frag++; }
        assert.ok(frag <= FRAG_MAX, `${frag} cells of crumble and glass in square ${k}`);
        if (!biome.liquid) assert.ok(!c.includes(LIQUID));
        if (k % 53 === 7) kept.set(k, Uint8Array.from(c));
      });
      for (let h = 0; h < squares / HALL_SLOT; h++) assert.equal(hallHolds(s, h).type, biome.hall);
      const { sealed } = sealedIn(makeStrip(900 + i, { height, only: i, footing: false }), 20, 110);
      assert.equal(sealed, 0, `${sealed} cells of air cannot be reached`);
      for (const [k, c] of [...kept].reverse()) assert.deepEqual(Uint8Array.from(makeStrip(900 + i, { height, only: i, footing: false }).column(k)), c, `square ${k}, built on its own`);
    });
  }
}

test('each biome is made of its own cells', () => {
  const count = (id, footing = false) => {
    const s = makeStrip(4242, { height: 4, only: BIOMES.findIndex((b) => b.id === id), footing }), n = new Array(13).fill(0);
    walk(s, 0, 120, (k, c) => { for (const v of c) n[v]++; });
    return n;
  };
  const per = (n, m) => n[m] / 120;   // cells a square
  assert.ok(per(count('coldstore'), ICE) > 8, 'ice in the cold store');
  assert.ok(per(count('coldstore'), LIQUID) > 2, 'water under the ice');
  assert.ok(per(count('mycelium'), SOFT) > 5 && per(count('drywash'), SOFT) > 5, 'soft ground in the mycelium and the wash');
  assert.ok(per(count('mycelium'), LIQUID) > 0.5, 'rot pools');
  assert.ok(per(count('mycelium', true), BOUNCE) > 0.2 && per(count('geode', true), BOUNCE) > 0.2, 'bounce caps');
  assert.ok(per(count('geode'), GLASS) > 0.5 && per(count('undercity'), GLASS) > 0.2, 'glass in the geode and the undercity');
  assert.ok(per(count('slagfall'), CRUMBLE) > 0.5 && per(count('drywash'), CRUMBLE) > 0.5, 'crumbling crusts');
  assert.ok(per(count('slagfall'), LIQUID) > 20 && per(count('sump'), LIQUID) > 20, 'slag and water standing');
  assert.ok(per(count('sump'), GRATE) > 1 && per(count('reactor'), GRATE) > 10, 'grates');
  assert.ok(per(count('reactor'), LIQUID) > 5, 'coolant');
  assert.ok(per(count('works'), STEEL) > 5 && per(count('reef'), STEEL) > 20, 'steel');
  for (const id of ['mossrock', 'works', 'reef', 'geode', 'undercity', 'daylight', 'drywash']) assert.equal(count(id)[LIQUID], 0, `${id} is dry`);
  for (const id of ['mossrock', 'works', 'sump', 'reactor']) assert.equal(count(id)[BOUNCE] + count(id)[ICE], 0);
});

test('the biomes differ in how they are built, not only in what they are made of', () => {
  // open share, how far air runs level and how far it runs upright, how much of the floor is flat, how much of the
  // solid is not rock, how much of the open is liquid: no two biomes are near each other on all of them at once
  const shape = (i, seed) => {
    const s = makeStrip(seed, { height: 4, only: i, footing: false }), H = s.H;
    let clear = 0, all = 0, hr = 0, hn = 0, vr = 0, vn = 0, fl = 0, flat = 0, sol = 0, foreign = 0, liquid = 0;
    walk(s, 0, 120, (k, c) => {
      for (let y = 0; y < H; y++) { let run = 0; for (let x = 0; x <= N; x++) { if (x < N && pass(c[y * N + x])) run++; else if (run) { hr += run; hn++; run = 0; } } }
      for (let x = 0; x < N; x++) { let run = 0; for (let y = 0; y <= H; y++) { if (y < H && pass(c[y * N + x])) run++; else if (run) { vr += run; vn++; run = 0; } } }
      for (let y = 1; y < H; y++) for (let x = 0; x < N; x++) {
        const m = c[y * N + x]; all++;
        if (pass(m)) { clear++; if (m === LIQUID) liquid++; continue; }
        sol++; if (m !== ROCK) foreign++;
        if (x > 0 && x < N - 1 && pass(c[(y - 1) * N + x])) { fl++; if (!pass(c[y * N + x - 1]) && !pass(c[y * N + x + 1]) && pass(c[(y - 1) * N + x - 1]) && pass(c[(y - 1) * N + x + 1])) flat++; }
      }
    });
    return { v: [clear / all, hr / hn / 10, vr / vn / 16, flat / fl, (foreign / sol) * 4, (liquid / clear) * 4], flat: flat / fl, upright: vr / vn, level: hr / hn };
  };
  const a = BIOMES.map((b, i) => shape(i, 4242)), far = (p, q) => Math.hypot(...p.v.map((n, j) => n - q.v[j]));
  for (let i = 0; i < a.length; i++) for (let j = i + 1; j < a.length; j++) assert.ok(far(a[i], a[j]) > 0.08, `${BIOMES[i].name} and ${BIOMES[j].name} are built alike (${far(a[i], a[j]).toFixed(3)})`);
  // and the difference is the biome's, not the seed's: a biome is nearer itself on another seed than its nearest neighbour is
  const dry = BIOMES.map((b, i) => i).filter((i) => !BIOMES[i].flood);
  for (const i of dry) {
    const again = shape(i, 99);
    let near = Infinity;
    for (let j = 0; j < a.length; j++) if (j !== i) near = Math.min(near, far(a[i], a[j]));
    assert.ok(far(a[i], again) < near, `${BIOMES[i].name} is no more like itself than like its neighbour`);
  }
  const of = (id) => a[BIOMES.findIndex((b) => b.id === id)];
  assert.ok(of('coldstore').flat > of('mossrock').flat + 0.1, 'freezer aisles have flatter floors than caves');
  assert.ok(of('undercity').flat > of('geode').flat + 0.1, 'vaults have flatter floors than a geode');
  assert.ok(of('reactor').upright < of('mossrock').upright - 2, 'galleries cut the height of the air');
});

// ---- cutters ----
test('the lava tube, the crater, the wedge and the collapse all turn up, open, and where they say', () => {
  // (over plain caves: a biome takes the cutters it names, and its own landforms go over them)
  const plain = { id: 'plain', name: 'Plain', arch: 'cave', hall: 'arena', sets: Object.keys(SETS), liquid: null, machines: [], props: [] };
  const s = makeStrip(SEED, { height: 5, footing: false, biomes: [plain], only: 0 }), squares = 1200;
  assert.ok(!makeStrip(SEED, { biomes: [{ ...plain, cutters: ['bore'] }], only: 0 }).cuts(3, 'tube') && s.cuts(3, 'tube'));
  // lava tube: its centre line is open nearly all the way
  let on = 0, all = 0, tubes = 0;
  for (let i = 0; i < squares / TUBE_SLOT; i++) {
    const t = s.tube(i);
    assert.ok(t.x0 >= i * TUBE_SLOT * N && t.x1 <= (i + 1) * TUBE_SLOT * N && t.x1 - t.x0 >= 4 * N, 'a tube keeps to its slot and is four squares long or more');
    assert.ok(Math.abs(t.s) <= 0.12, 'a tube slopes gently');
    tubes++;
    for (let x = t.x0 + 3; x < t.x1 - 3; x++) { all++; if (pass(s.cell(x, Math.round(s.tubeY(t, x))))) on++; }
    s.forget(i * TUBE_SLOT);
  }
  assert.ok(tubes >= 50 && on / all > 0.97, `${((on / all) * 100).toFixed(1)}% of the tubes' length is open`);
  // crater: a bowl at the top, and its blast vent reaches the road
  let craters = 0, vented = 0;
  for (let i = 0; i < squares / CRATER_SLOT; i++) {
    const c = s.crater(i);
    assert.ok(c.cx - c.r >= i * CRATER_SLOT * N && c.cx + c.r <= (i + 1) * CRATER_SLOT * N && c.d >= 8);
    // (a borehole's lining or a viaduct's steel may cross the vent, as may an island of the sky)
    let shut = 0;
    for (let y = 1; y < s.floorAt(c.cx); y++) if (!pass(s.cell(c.cx, y))) shut++;
    if (!shut) vented++;
    // (where there is sky, the islands of the sky hang in the bowl too)
    if (!s.biomeAt(Math.floor(c.cx / N)).sky) for (let y = 1; y < c.d * 0.6; y++) assert.ok(pass(s.cell(c.cx + Math.floor(c.r / 3), y)), `crater ${i}: its bowl is shut`);
    assert.ok(c.d <= s.floorAt(c.cx) - 6, 'a crater stays over the road');
    craters++;
    s.forget(i * CRATER_SLOT);
  }
  assert.ok(craters >= 60 && vented / craters > 0.8, `${vented} of ${craters} craters are open down to the road`);
  // wedge: a vein of foreign ground over a crack; most cracks end up open
  let wedges = 0, cracked = 0, veined = 0;
  for (let i = 0; i < squares / WEDGE_SLOT; i++) {
    const w = s.wedge(i);
    if (!w) continue;
    wedges++;
    assert.ok(w.len >= 14 && Math.abs(w.lean) <= 0.85 && w.y >= 2 && w.y + w.len < s.H - 1);
    const yc = w.y + Math.floor(w.len * 0.5), yv = w.y + 1;
    if (pass(s.cell(Math.round(w.x + w.lean * (yc - w.y)), yc))) cracked++;
    const v = s.cell(Math.round(w.x + w.lean), yv);
    if (v === ICE || v === SOFT) veined++;
    s.forget(i * WEDGE_SLOT);
  }
  assert.ok(wedges > 60 && wedges < (squares / WEDGE_SLOT) * 0.8, `${wedges} wedges`);
  assert.ok(cracked / wedges > 0.6, `${cracked} of ${wedges} cracks are open`);
  assert.ok(veined / wedges > 0.2, `${veined} of ${wedges} wedges show their vein`);
  // collapse: a dome broken open over the road, rubble on a ledge, some of it crumble, and a way up past it
  let falls = 0, rubble = 0, ways = 0;
  for (let i = 0; i < squares / FALL_SLOT; i++) {
    const f = s.fall(i);
    if (!f) continue;
    falls++;
    assert.equal(f.y, s.floorAt(f.cx) - 6);
    let shut = 0;   // (another cutter's steel may cross it)
    for (let y = f.y - 3; y < s.floorAt(f.cx + f.side * (f.r - 3)); y++) if (!pass(s.cell(f.cx + f.side * (f.r - 3), y))) shut++;
    if (!shut) ways++;
    for (let y = f.y - f.r; y <= f.y; y++) for (let x = f.cx - f.r; x <= f.cx + f.r; x++) if (s.cell(x, y) === CRUMBLE) rubble++;
    s.forget(i * FALL_SLOT);
  }
  assert.ok(falls > 40 && ways / falls > 0.8, `${ways} of ${falls} collapses have their way up past the ledge`);
  assert.ok(rubble / falls > 2 && rubble / falls <= FRAG_MAX, `${(rubble / falls).toFixed(1)} cells of crumble a collapse`);
});

test('a flooded biome stands in liquid up to a line under the road, and the flood line raises it for a few squares', () => {
  for (const id of ['sump', 'slagfall']) {
    const s = makeStrip(SEED, { height: 5, only: BIOMES.findIndex((b) => b.id === id), footing: false });
    let raised = 0, lines = 0;
    walk(s, 0, 600, (k) => {
      const wet = s.wetAt(k), w = s.wetline(Math.floor(k / FLOOD_SLOT));
      assert.ok(w.k0 >= Math.floor(k / FLOOD_SLOT) * FLOOD_SLOT && w.k1 <= (Math.floor(k / FLOOD_SLOT) + 1) * FLOOD_SLOT && w.k1 - w.k0 >= 3);
      if (k === w.k0) lines++;
      if (k >= w.k0 && k < w.k1 && wet < s.H - 8) raised++;
      for (let x = k * N; x < (k + 1) * N; x++) {
        assert.ok(s.floorAt(x) < wet, `the road is under the liquid at ${x}`);
        for (let y = wet; y < s.H - 1; y++) assert.notEqual(s.cell(x, y), AIR, `dry air under the line at ${x},${y}`);
        for (let j = 0; j <= HEADROOM; j++) assert.notEqual(s.cell(x, s.floorAt(x) - j), LIQUID, `the road is awash at ${x}`);
      }
    });
    assert.ok(lines >= 45 && raised > 40, `${id}: ${raised} squares with the liquid raised`);
  }
  assert.equal(makeStrip(SEED, { height: 5, only: 0 }).wetAt(30), 5 * N);   // a dry biome has no line at all
});

// ---- footing: ladders for a body on foot, and the rare steam vent ----
for (const height of HEIGHTS) {
  test(`height ${height}: ladders only turn air into deck (or rock into a bounce cap), a few to a square, and bring much more ground within reach on foot`, () => {
    const bare = makeStrip(SEED, { height, footing: false }), s = makeStrip(SEED, { height });
    let rungs = 0, squares = 0, spots = 0, home = 0, spots0 = 0, home0 = 0;
    for (const k0 of [30, 410]) {
      for (let k = k0; k < k0 + 40; k++) {
        const a = bare.column(k), b = s.column(k);
        let changed = 0;
        for (let p = 0; p < a.length; p++) if (a[p] !== b[p]) { assert.ok((a[p] === AIR && b[p] === DECK) || (a[p] === ROCK && b[p] === BOUNCE), `square ${k}: ${a[p]} became ${b[p]}`); changed++; }
        assert.equal(changed, b.decks + b.caps);
        // a rung is two cells; a ladder up the tallest climb has six of them
        assert.ok(changed <= 3 * STAIR_EACH * 12, `${changed} cells of rung in square ${k}`);
        rungs += changed; squares++;
        for (let x = k * N; x < (k + 1) * N; x++) for (let j = 1; j <= HEADROOM; j++) assert.ok(pass(s.cell(x, s.floorAt(x) - j)));
      }
      const r0 = bare.reach(k0, 40), r = s.reach(k0, 40);
      spots += r.spots; home += r.home; spots0 += r0.spots; home0 += r0.home;
    }
    assert.ok(rungs / squares <= 12, `${(rungs / squares).toFixed(1)} cells of rung a square`);
    assert.ok(rungs > 0);
    assert.ok(home / spots >= home0 / spots0 + 0.2, `on foot: ${Math.round((home0 / spots0) * 100)}% before, ${Math.round((home / spots) * 100)}% after`);
    assert.ok(home / spots >= 0.5, `only ${Math.round((home / spots) * 100)}% of the standing room is within reach on foot`);
  });
}

test('a bounce cap is plain floor at the foot of a tall clear drop, off the road, and only where the biome bounces', () => {
  let caps = 0;
  for (const id of ['geode', 'mycelium']) {
    const s = makeStrip(4242, { height: 5, only: BIOMES.findIndex((b) => b.id === id) });
    for (let k = 20; k < 110; k++) {
      const c = s.column(k);
      for (let p = 0; p < c.length; p++) {
        if (c[p] !== BOUNCE) continue;
        const x = k * N + (p % N), y = Math.floor(p / N);
        assert.notEqual(y, s.floorAt(x), `a cap in the road at ${x}`);
        for (let j = 1; j <= 5; j++) assert.ok(open(s.cell(x, y - j)) || s.cell(x, y - j) === DECK, `a cap at ${x},${y} with a roof ${j} rows over it`);
        caps++;
      }
      if (k % 16 === 0) s.forget(k);
    }
  }
  assert.ok(caps >= 30, `${caps} cap cells`);
});

test('steam vents are rare, only where the biome has steam, and only on bare road under a tall clear space', () => {
  const s = makeStrip(SEED, { height: 4 }), squares = 640;
  assert.ok(BIOMES.filter((b) => b.vents).length <= 4, 'most biomes have no steam');
  let n = 0;
  for (let k0 = 0; k0 < squares; k0 += 16) {
    const vents = s.vents(k0, 16);
    assert.ok(vents.length <= 16 / VENT_SLOT);
    for (const v of vents) {
      const x = Math.floor(v.x / CELL), fl = Math.round(v.y / CELL);
      assert.ok(x >= k0 * N && x < (k0 + 16) * N);
      assert.ok(s.biomeAt(Math.floor(x / N)).vents > 0, `a vent in ${s.biomeAt(Math.floor(x / N)).name}`);
      assert.equal(fl, s.floorAt(x));
      assert.ok(s.cell(x, fl) === ROCK || s.cell(x, fl) === STEEL);
      for (let j = 1; j <= VENT_CLEAR; j++) assert.equal(s.cell(x, fl - j), AIR, `a vent with something ${j} rows over it`);
      assert.ok(v.h > 0 && v.h <= 24 * CELL);
      assert.deepEqual(s.features(Math.floor(x / N)).filter((f) => f.type === 'vent'), [{ type: 'vent', ...v }], 'the vent is among its square\'s features');
      n++;
    }
    s.forget(k0);
  }
  assert.ok(n >= 3, `${n} vents in ${squares} squares`);
  assert.ok(n <= squares / 20, `${n} vents in ${squares} squares`);
  for (const [i, b] of BIOMES.entries()) if (!b.vents) assert.equal(makeStrip(4242, { height: 4, only: i }).vents(0, 48).length, 0, b.name);
});

// ---- what stands in a square ----
const SHAPES = {
  prop: ['kind', 'x', 'y'], vent: ['x', 'y', 'h', 'phase'], belt: ['x0', 'x1', 'y', 'speed'], press: ['x', 'y', 'h', 'period', 'phase'], door: ['x', 'y', 'h', 'period', 'phase'],
  laser: ['x', 'y', 'len', 'dir', 'period', 'phase'], fan: ['x', 'y', 'w', 'h', 'dir'], gravlift: ['x', 'y', 'w', 'h'], lift: ['x', 'y0', 'y1', 'period'], pad: ['x', 'y', 'dir'],
  spinner: ['x', 'y'], ball: ['x', 'y', 'links'], hopper: ['x', 'y'], incinerator: ['x', 'y', 'w', 'h'], railcar: ['x0', 'x1', 'y', 'period'],
};
const SQ = N * CELL, solidCell = (m) => !pass(m);
// One of a biome's own features (shared/biomes/README.md): its `box` is open air, in its square, and it says so if
// it hurts; on the road only what is harmless.
function ownHolds(s, k, f, biome) {
  assert.ok(biome.features && (FEATURE_TYPES.includes(f.type) || Object.hasOwn(BIOME_DECOR, f.type)), `a ${f.type} in ${biome.name}: nothing makes one`);
  assert.ok(Array.isArray(f.box) && f.box.length === 4 && f.box.every(Number.isFinite), `a ${f.type} needs its box`);
  const [x0, y0, x1, y1] = f.box, xa = Math.floor(x0 / CELL + 0.01), xb = Math.ceil(x1 / CELL - 0.01) - 1, ya = Math.floor(y0 / CELL + 0.01), yb = Math.ceil(y1 / CELL - 0.01) - 1;
  assert.ok(x0 >= k * SQ - 0.01 && x1 <= (k + 1) * SQ + 0.01 && y0 >= 0 && y1 <= s.H * CELL, `a ${f.type} outside its square`);
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) assert.ok(open(s.cell(x, y)), `a ${f.type} with something in its space at ${x},${y}`);
  if (f.danger) assert.ok(f.danger.length === 4 && f.danger.every(Number.isFinite) && f.danger[2] > f.danger[0] && f.danger[3] > f.danger[1], `a ${f.type}'s danger`);
  if (f.road) { assert.ok(!f.danger, `a ${f.type} that hurts stands in the road`); return null; }
  if (f.danger) for (let x = Math.floor(f.danger[0] / CELL); x <= Math.floor(f.danger[2] / CELL); x++) assert.ok(f.danger[3] / CELL <= s.floorAt(x) - 5 + 0.01 || f.danger[1] / CELL >= s.floorAt(x) + 1 - 0.01, `a ${f.type} reaches into the road`);
  return [xa, ya, xb, yb];
}
// Checks one feature of square k against the cells. Returns the cells it must keep out of the road: [xa, ya, xb, yb].
function featureHolds(s, k, f, biome) {
  if (!FEATURES.includes(f.type)) return ownHolds(s, k, f, biome);
  assert.deepEqual(Object.keys(f).sort(), ['type', ...SHAPES[f.type]].sort(), `the shape of a ${f.type}`);
  for (const key of SHAPES[f.type]) if (key !== 'kind' && key !== 'dir') assert.ok(Number.isFinite(f[key]), `${f.type}.${key}`);
  const at = (x, y) => s.cell(x, y), cx = Math.floor((f.x ?? f.x0) / CELL), row = (m) => Math.round(m / CELL);
  assert.ok((f.x ?? f.x0) >= k * SQ && (f.x ?? f.x0) <= (k + 1) * SQ, `a ${f.type} outside its square`);
  for (const key of ['y', 'y0', 'y1']) if (key in f) assert.ok(f[key] > 0 && f[key] < s.H * CELL, `a ${f.type} off the strip`);
  const airBox = (xa, ya, xb, yb) => { for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) assert.equal(at(x, y), AIR, `a ${f.type} with something in its space at ${x},${y}`); return [xa, ya, xb, yb]; };
  switch (f.type) {
    case 'prop': {
      assert.ok(PROP_KINDS.includes(f.kind), f.kind);
      assert.ok(biome.props.includes(f.kind) || ['crateSteel', 'cableDrum', 'crate'].includes(f.kind), `a ${f.kind} in ${biome.name}`);
      const y = row(f.y);
      assert.ok(solidCell(at(cx, y)) && at(cx, y) !== BOUNCE, `a ${f.kind} with no floor`);
      assert.notEqual(y, s.floorAt(cx), 'a prop on the road');
      return airBox(cx, y - 2, cx, y - 1);
    }
    case 'vent': return null;
    case 'belt': {
      const y = row(f.y), xa = row(f.x0), xb = row(f.x1) - 1;
      assert.ok(xb - xa >= 3 && f.x1 <= (k + 1) * SQ && f.speed !== 0 && Math.abs(f.speed) <= 4);
      for (let x = xa; x <= xb; x++) assert.ok(at(x, y) === ROCK || at(x, y) === STEEL, 'a belt off its floor');
      return airBox(xa, y - 3, xb, y - 1);
    }
    case 'press': case 'door': case 'laser': {
      const h = row(f.type === 'laser' ? f.len : f.h), top = f.type === 'door' ? row(f.y) - h : row(f.y);
      assert.ok(h >= 3 && h <= (f.type === 'laser' ? 8 : 5) && f.period >= 3 && f.phase >= 0);
      if (f.type === 'laser') assert.equal(f.dir, 'down');
      assert.ok(solidCell(at(cx, top - 1)) && solidCell(at(cx, top + h)), `a ${f.type} that does not span floor to ceiling`);
      return airBox(cx, top, cx, top + h - 1);
    }
    case 'fan': case 'gravlift': case 'incinerator': {
      const w = row(f.w), h = row(f.h), xa = Math.round(f.x / CELL - w / 2), y = row(f.y);
      if (f.type === 'fan') assert.ok(['up', 'left', 'right'].includes(f.dir));
      assert.ok(w >= 2 && h >= 3);
      for (let x = xa; x < xa + w; x++) assert.ok(solidCell(at(x, y)), `a ${f.type} with no floor under it`);
      return airBox(xa, y - h, xa + w - 1, y - 1);
    }
    case 'lift': {
      const y0 = row(f.y0), y1 = row(f.y1), x = row(f.x);
      assert.ok(y1 - y0 >= 6 && f.period >= 6);
      assert.ok(!open(at(x - 1, y1)) || !open(at(x, y1)), 'a lift with no floor at its foot');
      airBox(x - 1, y0 - 2, x, y1 - 1);
      return null;   // a lift shaft's own lift stands on the road, flush with it
    }
    case 'pad': {
      const y = row(f.y), x = row(f.x);
      assert.equal(f.dir, 'up');
      assert.ok(solidCell(at(x - 1, y)) && solidCell(at(x, y)));
      return airBox(x - 1, y - 8, x, y - 1);
    }
    case 'spinner': return airBox(cx - 3, Math.round(f.y / CELL - 0.5) - 3, cx + 3, Math.round(f.y / CELL - 0.5) + 3);
    case 'ball': {
      const y = row(f.y);
      assert.ok(f.links >= 3 && solidCell(at(cx, y - 1)), 'a ball hung from nothing');
      return airBox(cx - 4, y, cx + 4, y + Math.ceil((f.links + 2) / CELL));
    }
    case 'hopper': return airBox(cx - 1, row(f.y), cx + 1, row(f.y) + 2);
    case 'railcar': {
      const y = row(f.y), xa = row(f.x0), xb = row(f.x1) - 1;
      assert.ok(xb - xa >= 7 && f.period >= 8);
      for (let x = xa; x <= xb; x++) assert.equal(at(x, y), STEEL, 'a railcar off its deck');
      return airBox(xa, y - 3, xb, y - 1);
    }
  }
  return null;
}

for (const [i, biome] of BIOMES.entries()) {
  test(`${biome.name}: what stands in it is in place, off the road, sparse, its own, and the same whoever asks`, () => {
    const s = makeStrip(4242, { height: 4, only: i }), squares = 120, seen = new Set(), kept = new Map();
    let props = 0, machines = 0, owns = 0;
    for (let k = 0; k < squares; k++) {
      const list = s.features(k);
      let p = 0, m = 0, o = 0;
      for (const f of list) {
        seen.add(f.type);
        if (!FEATURES.includes(f.type)) o++; else if (f.type === 'prop') p++; else if (f.type !== 'vent') m++;
        const box = featureHolds(s, k, f, biome);
        // nothing but a vent and a lift shaft's lift comes near the road: not its floor, not its headroom
        if (box) for (let x = box[0]; x <= box[2]; x++) assert.ok(box[3] < s.floorAt(x) - 5 || box[1] > s.floorAt(x), `a ${f.type} in the road at column ${x} of square ${k}`);
        if (f.type === 'press' || f.type === 'door') {
          // shut it, and both sides of it are still within reach of the road
          const h = Math.round(f.h / CELL), cx = Math.floor(f.x / CELL), top = f.type === 'door' ? Math.round(f.y / CELL) - h : Math.round(f.y / CELL);
          const W = 7 * N, X = (k - 3) * N, g = new Uint8Array(W * s.H), mark = new Uint8Array(W * s.H), q = [];
          for (let y = 0; y < s.H; y++) for (let x = 0; x < W; x++) g[y * W + x] = pass(s.cell(X + x, y)) && !(X + x === cx && y >= top && y < top + h) ? 1 : 0;
          for (let x = 0; x < W; x++) { const at = (s.floorAt(X + x) - 1) * W + x; mark[at] = 1; q.push(at); }
          while (q.length) { const at = q.pop(), x = at % W; for (const n of [x > 0 ? at - 1 : -1, x < W - 1 ? at + 1 : -1, at - W, at + W]) if (n >= 0 && n < W * s.H && g[n] && !mark[n]) { mark[n] = 1; q.push(n); } }
          for (const d of [-1, 1]) assert.ok(mark[(top + h - 1) * W + cx + d - X], `a ${f.type} in square ${k} is the only way through`);
        }
      }
      assert.ok(p <= 4 && m <= 4, `square ${k} holds ${p} props and ${m} machines`);
      assert.ok(o <= 8, `square ${k} holds ${o} things of the biome's own`);
      owns += o;
      props += p; machines += m;
      if (k % 29 === 3) kept.set(k, JSON.stringify(list));
      if (k % 16 === 0) s.forget(k);
    }
    assert.ok(props / squares >= 1 && props / squares <= 3, `${(props / squares).toFixed(2)} props a square`);
    assert.ok((biome.features || machines / squares >= 0.2) && machines / squares <= 1.5, `${(machines / squares).toFixed(2)} machines a square`);
    if (biome.features) assert.ok(owns / squares >= 0.8, `${(owns / squares).toFixed(2)} things of its own a square`);
    for (const m of biome.machines) assert.ok(seen.has(m), `no ${m} in ${squares} squares of ${biome.name}`);
    for (const [k, json] of [...kept].reverse()) {
      assert.equal(JSON.stringify(makeStrip(4242, { height: 4, only: i }).features(k)), json, `square ${k}, asked on its own`);
      assert.equal(JSON.stringify(s.features(k)), json, `square ${k}, asked again after being forgotten`);
    }
  });
}

test('the set pieces and the halls bring their own machines: a lift in a shaft, a ball on a gantry, belts in a gallery, a car in a station', () => {
  const s = makeStrip(SEED, { height: 5 }), got = { lift: 0, crane: 0, silo: 0, belt: 0, station: 0 }, of = { lift: 0, crane: 0, silo: 0, belt: 0, station: 0 }, types = new Set();
  for (let i = 0; i < 400; i++) {
    const p = s.piece(i);
    if (p) types.add(p.type);
    if (p && p.type in of) {
      const want = { lift: 'lift', crane: 'ball', silo: 'hopper' }[p.type];
      of[p.type]++;
      if (s.features(Math.floor(p.cx / N)).some((f) => f.type === want)) got[p.type]++;
    }
    s.forget(i * 5);
  }
  for (const t of types) assert.ok(SETS[t] || BIOMES.some((b) => b.pieces?.[t]), `a ${t}`);
  for (let i = 0; i < 300; i++) {
    const h = s.hall(i);
    if (h.type !== 'belt' && h.type !== 'station') continue;
    of[h.type]++;
    let n = 0;
    for (let k = Math.floor(h.x0 / N); k <= Math.floor(h.x1 / N); k++) n += s.features(k).filter((f) => f.type === (h.type === 'belt' ? 'belt' : 'railcar')).length;
    if (n) got[h.type]++;
    if (h.type === 'station') assert.ok(n <= 1, 'one car to a station');
    s.forget(i * HALL_SLOT);
  }
  for (const key of Object.keys(of)) assert.ok(of[key] >= 5 && got[key] / of[key] >= (key === 'crane' ? 0.4 : 0.5), `${got[key]} of ${of[key]} ${key}s have their machine`);
});

// ---- the strip as cavern rows: what the game will build its solids from ----
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const LOOK = { rock: { finish: 'rock' }, deck: { finish: 'deck' }, bridge: { finish: 'bridge' }, prop: {}, chain: {}, frame: { finish: 'frame' } };
const LIVE = TRAIL + PLAY + LEAD;

test('rows give cavern.js rock, decks and thin steel bridges, and leave every other cell to whoever builds the map', () => {
  const s = makeStrip(SEED, { height: 4 });
  let thick = 0, bridge = 0;
  for (const k0 of [0, 96, 500, 901]) {
    const rows = s.rows(k0, 12);
    for (let y = 0; y < s.H; y++) for (let x = 0; x < 12 * N; x++) {
      const m = s.cell(k0 * N + x, y), ch = rows[y][x];
      if (m === ROCK) assert.equal(ch, '#');
      else if (m === DECK) assert.equal(ch, '=');
      else if (m === STEEL) { const thin = pass(s.cell(k0 * N + x, y - 1)) && pass(s.cell(k0 * N + x, y + 1)); assert.equal(ch, thin ? '-' : '.'); if (thin) bridge++; else thick++; }
      else assert.equal(ch, '.', `cell ${m} is given as ${ch}`);
    }
    s.forget(k0);
  }
  assert.ok(thick > 0 && bridge > 0);
});

for (const height of HEIGHTS) {
  test(`height ${height}: a live window builds into convex solids of at most 12 points, seams shared`, () => {
    const s = makeStrip(SEED, { height });
    for (const k0 of [0, 61, 333]) {
      const rows = s.rows(k0, LIVE);
      assert.equal(rows.length, height * N);
      for (const r of rows) assert.match(r, new RegExp(`^[#.=-]{${LIVE * N}}$`));
      const { W, H, solids } = cavernGeometry(rows, LOOK);
      assert.equal(W, LIVE * N * CELL);
      assert.equal(H, height * N * CELL);
      for (const p of solids) {
        assert.ok(p.pts.length >= 3 && p.pts.length <= 12, `${p.pts.length} points`);
        let sign = 0;
        for (let i = 0; i < p.pts.length; i++) {
          const c = cross(p.pts[i], p.pts[(i + 1) % p.pts.length], p.pts[(i + 2) % p.pts.length]);
          if (Math.abs(c) < 1e-9) continue;
          assert.ok(!sign || Math.sign(c) === sign, `not convex: ${JSON.stringify(p.pts)}`);
          sign = Math.sign(c);
        }
        assert.ok(sign > 0, 'wound like rect()');
      }
      const rock = solids.filter((p) => p.finish === 'rock'), corners = new Set(rock.flatMap((p) => p.pts.map((q) => q.join(','))));
      for (const p of rock) for (let i = 0; i < p.pts.length; i++) {
        const a = p.pts[i], b = p.pts[(i + 1) % p.pts.length];
        if (a[0] !== b[0] && a[1] !== b[1]) continue;
        const steps = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL / 2));
        for (let n = 1; n < steps; n++) {
          const q = [a[0] + ((b[0] - a[0]) * n) / steps, a[1] + ((b[1] - a[1]) * n) / steps];
          assert.ok(!corners.has(q.join(',')), `${q} lies inside an edge`);
        }
      }
    }
  });
}
