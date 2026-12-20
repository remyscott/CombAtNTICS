// The Drift as a map: a window of shared/drift.js's strip, built into the same parts every other map has (solids,
// decor, spawns, lamps, crate drops, what stands on it). Everything here is a pure function of (seed, height, k0),
// so the server and each browser build the same window and nobody is sent any rock.
//
// The window is TRAIL + PLAY + LEAD squares, in the strip's own coordinates (x keeps growing as the arena drifts):
//   kept behind   TRAIL squares already left to the Scour: its machine's body stands in them (hull), so nobody sees
//                 the world end
//   in play       PLAY squares; the first is the next to go, and nobody is set down in it
//   built ahead   LEAD squares behind the bulkhead, finished before anyone can see them
// A step moves the window on a square: drift.step(map) rebuilds the solids, and squareOf() gives what stands in the
// square that has just come into being.
import { makeStrip, h3, N, TRAIL, PLAY, LEAD, DRIFT, AIR, DECK, STEEL, LIQUID, SCAFFOLD, ICE, SOFT, CRUMBLE, GRATE, GLASS, BOUNCE, pass } from './drift.js';
import { spawnFeature } from './driftparts.js';
import { parseGrid, shapeCells, mergeRects, weld, wind, CELL, ROCK, DECK_DEPTH, BRIDGE_DEPTH, MAX_VERTS, MAX_RECT } from './cavern.js';
import { TICK_RATE } from './constants.js';

export const SQ = N * CELL;            // m: one square
export const LIVE = TRAIL + PLAY + LEAD;
const BULKHEAD = 1.5;                  // m thick
export const GATE_SECONDS = 2.1;       // how long the sector wall takes to haul clear once its sector opens
export const SCOUR_SECONDS = 5;        // how long the Scour takes to kill a mech that stays in it
export const SCOUR_MOUTH = 4;          // m from the Scour's edge back to its hull: the cutters, where a mech can still be

// Where the arena has got to, from the lobby's clock alone: squares drifted (a fraction), and the edge of the Scour,
// which creeps through the first square in play and reaches its far side as the window steps on.
export const driftSquares = (map, tick) => (tick * DRIFT * (map.drift.speed || 1)) / TICK_RATE / SQ;
export const scourEdge = (map, tick) => (driftSquares(map, tick) + TRAIL) * SQ;
// The Scour is a boring machine as tall as the strip: cutters along its edge, an open mouth SCOUR_MOUTH deep, and then
// its hull, solid, over everything further back. This is the hull's face.
export const scourHull = (map, tick) => scourEdge(map, tick) - SCOUR_MOUTH;
const LAMPS = [0xffc070, 0xffc070, 0xfff1d0, 0x6fd3ff, 0x7cffb0, 0xffa050];
export const SOFT_DRAG = 0.7, BOUNCE_H = 9, BELT_D = 0.45;   // how soft soft ground is; how high a cap throws; a belt's depth, m
// The cells cavernGeometry does not know. Each is built here as plain rectangles: solids with the flag the sim reads
// (shared/sim/sim.js setSolids), scenery, or a volume of liquid.
const BUILT = { [STEEL]: 'steel', [ICE]: 'ice', [SOFT]: 'soft', [GRATE]: 'grate', [BOUNCE]: 'bounce', [SCAFFOLD]: 'scaffold', [LIQUID]: 'liquid' };
const r2 = (v) => +v.toFixed(2);
// A cell that is solid but not rock (ice, soft ground, thick steel...), in a square's grid: rock is not cut back, nor
// given a fillet or a ramp, where it meets one, so the two lie flush.
const BUILT_SOLID = 9;

// What stands in square k: { spawn, lamps, drop, props, vents }, in metres. The road is where things are put: it is
// the one floor every square is sure to have.
export function squareOf(strip, k, look = null) {
  const u = (i) => h3(k, i, strip.seed + 100), x0 = k * N;
  // level road with nothing over it (a ladder's rung may hang in the road's headroom)
  const level = (x) => {
    const fl = strip.floorAt(x);
    if (fl !== strip.floorAt(x - 1) || fl !== strip.floorAt(x + 1) || strip.cell(x, fl) === AIR) return false;
    for (let i = -1; i <= 1; i++) for (let j = 1; j <= 5; j++) if (strip.cell(x + i, fl - j) !== AIR) return false;
    return true;
  };
  const clearAt = (x, y) => { for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (strip.cell(x + i, y + j) !== AIR) return false; return true; };
  const onRoad = (i) => { const from = Math.floor(u(i) * (N - 4)); for (let j = 0; j < N - 4; j++) { const x = x0 + 2 + ((from + j) % (N - 4)); if (level(x)) return x; } return null; };
  const feet = (x) => strip.floorAt(x) * CELL;
  const out = { spawn: null, lamps: [], drop: null, props: [], vents: strip.vents(k, 1) };
  const sx = onRoad(1);
  if (sx !== null) out.spawn = [r2((sx + 0.5) * CELL), r2(feet(sx) - 2)];
  const dx = onRoad(2);
  if (dx !== null) out.drop = [r2((dx + 0.5) * CELL), r2(feet(dx) - 5)];
  // a lamp over the road, and one more in open air somewhere else in the square (a hall gets a big one)
  const lx = x0 + 2 + Math.floor(u(3) * (N - 4)), hall = strip.hall(Math.floor(k / 6)), inHall = lx >= hall.x0 && lx < hall.x1;
  for (const up of inHall ? [9, 4, 3] : [4, 3]) {
    if (!clearAt(lx, strip.floorAt(lx) - up)) continue;
    out.lamps.push({ x: r2((lx + 0.5) * CELL), y: r2((strip.floorAt(lx) - up + 0.5) * CELL), color: look?.lampWarm ?? 0xfff1d0, radius: inHall ? 22 : 14, intensity: inHall ? 0.95 : 0.8 });
    break;
  }
  for (let t = 0; t < 12; t++) {
    const x = x0 + 1 + Math.floor(h3(k, 40 + t, strip.seed + 101) * (N - 2)), y = 3 + Math.floor(h3(k, 60 + t, strip.seed + 101) * (strip.H - 6));
    if (Math.abs(y - strip.floorAt(x)) < 8) continue;
    if (!clearAt(x, y)) continue;
    out.lamps.push({ x: r2((x + 0.5) * CELL), y: r2((y + 0.5) * CELL), color: (look?.lamps?.length ? look.lamps : LAMPS)[Math.floor(u(4) * (look?.lamps?.length || LAMPS.length))], radius: 10 + Math.floor(u(5) * 6), intensity: r2(0.6 + u(6) * 0.25) });
    break;
  }
  // What the strip itself says stands here (machines, furniture, vents); a strip that does not say gets a prop on
  // the road, as the first Drift had.
  if (strip.features) {
    out.vents = [];
    out.features = strip.features(k).filter((f) => f.type !== 'belt');
    out.belts = strip.features(k).filter((f) => f.type === 'belt');
    // the cells that break are live things, one each (the strip keeps them few)
    for (let x = x0; x < x0 + N; x++) for (let y = 0; y < strip.H; y++) {
      const c = strip.cell(x, y);
      if (c === CRUMBLE || c === GLASS) out.features.push({ type: c === CRUMBLE ? 'crumble' : 'glass', x: (x + 0.5) * CELL, y: (y + 0.5) * CELL });
    }
    return out;
  }
  const px = onRoad(7);
  if (px !== null && u(8) < 0.7 && (sx === null || Math.abs(px - sx) > 3) && strip.cell(px, strip.floorAt(px)) !== DECK) {
    const v = u(9), x = r2((px + 0.5) * CELL), y = r2(feet(px));
    out.props.push(v < 0.4 ? { kind: u(10) < 0.3 ? 'crateSteel' : 'crate', x, y } : v < 0.7 ? { kind: 'barrel', x, y } : v < 0.87 ? { kind: 'tire', x, y } : { kind: 'gasCanister', x, y });
  }
  return out;
}

const PROP_LIFT = { barrel: 0.62, tire: 0.56, gasCanister: 0.7 };
// Puts what stands in square k into the sim (the server does this once for each square, when it is built).
export function populateSquare(sim, strip, k) {
  const sq = squareOf(strip, k);
  for (const f of sq.features || []) spawnFeature(sim, f);
  for (const p of sq.props) sim.spawn(p.kind, { x: p.x, y: p.y - (PROP_LIFT[p.kind] ?? 0.8) });
  for (const v of sq.vents) sim.spawn('steamVent', { x: v.x, y: v.y - 0.1, data: { h: v.h, period: 4, burst: 1.6, lift: 20, phase: v.phase } });
}

// A Drift map standing with its window's first square at k0.
// ---- one square's geometry -------------------------------------------------------------------------------------
// A square is built on its own, from its cells and MARGIN cells of its neighbours either side (how rock is shaped at
// a cell depends on nothing further off), so a square is the same whichever window it is seen in: a step builds one
// new square and every other keeps the very objects it had (the sim keeps their fixtures, the renderer its tiles).
const MARGIN = 7, GW = N + 2 * MARGIN;
// The rows of cells [k*N - MARGIN, (k+1)*N + MARGIN) as cavern text. Before the strip's start there is rock.
function marginRows(strip, k) {
  const rows = strip.rows(k > 0 ? k - 1 : k, k > 0 ? 3 : 2);
  return k > 0 ? rows.map((r) => r.slice(N - MARGIN, N - MARGIN + GW)) : rows.map((r) => '#'.repeat(MARGIN) + r.slice(0, N + MARGIN));
}
// The square's rock before welding, in half cells from the strip's origin: its grid, which cells are whole rock, the
// shaped pieces that are its own (ramps, fillets, cut corners), and rects(size) to merge the whole cells.
function rawSquare(strip, k) {
  const g = parseGrid(marginRows(strip, k)), ox = (k * N - MARGIN) * 2;
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { const X = k * N - MARGIN + x; if (X >= 0 && g.at(x, y) === AIR && !pass(strip.cell(X, y))) g.a[y * g.w + x] = BUILT_SOLID; }
  const { full, shaped } = shapeCells(g);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (x < MARGIN || x >= MARGIN + N) full[y * g.w + x] = 0;
  const mine = shaped.map(wind).filter((p) => { let cx = 0; for (const q of p) cx += q[0]; cx = Math.floor(cx / p.length / 2); return cx >= MARGIN && cx < MARGIN + N; })
    .map((p) => p.map(([x, y]) => [x + ox, y]));
  const rects = (size) => mergeRects(g, full, (x, y) => size?.get(x + ',' + y) ?? MAX_RECT);
  const polys = (rs) => rs.map(({ x, y, x1, y1 }) => [[2 * x + ox, 2 * y], [2 * x1 + 2 + ox, 2 * y], [2 * x1 + 2 + ox, 2 * y1 + 2], [2 * x + ox, 2 * y1 + 2]]).concat(mine);
  return { g, rects, polys, plain: polys(rects(null)) };
}
// Rectangles of each built cell kind in one square: [{ kind, x0, y0, x1, y1 }] in cells from the strip's origin. Runs
// along a row, joined to the same run in the row above.
function builtRects(strip, k, g) {
  const out = [], kx = k * N, open = new Map();   // "kind:x0:x1" -> the rectangle still growing downward
  const kindAt = (x, y) => (g.at(MARGIN + x, y) === AIR || g.at(MARGIN + x, y) === BUILT_SOLID ? BUILT[strip.cell(kx + x, y)] : undefined);
  for (let y = 0; y < strip.H; y++) {
    const seen = new Set();
    for (let x = 0; x < N;) {
      const kind = kindAt(x, y);
      if (!kind) { x++; continue; }
      let x1 = x + 1;
      while (x1 < N && kindAt(x1, y) === kind) x1++;
      const key = kind + ':' + x + ':' + x1, r = open.get(key);
      if (r && r.y1 === y) r.y1 = y + 1;
      else { const n = { kind, x0: kx + x, y0: y, x1: kx + x1, y1: y + 1 }; open.set(key, n); out.push(n); }
      seen.add(key);
      x = x1;
    }
    for (const key of open.keys()) if (!seen.has(key)) open.delete(key);
  }
  return out;
}

// `lookOf(biomeId)` gives a biome's look (shared/driftlooks.js): finishes for rock, frame, deck, steel, bridge and the
// built cells, its lamp colours and its liquid. `fittings` gives { prop, chain, bulkhead, belt } (shared/maps.js).
export function driftMap({ id = 'drift', name = 'The Drift', seed = 7031, height = 4, only = null, k0 = 0, speed = 1, lookOf, fittings }) {
  const strip = makeStrip(seed, { height, only });   // (only: all of it one biome, to try one out: DRIFT_ONLY)
  const map = {
    id, name, drift: { seed, height, only, k0: -1, speed, strip },
    bounds: null, solids: [], decor: [], liquids: [], danger: [], spawns: [], lamps: [], crateDrops: [], crateTarget: 15, ambient: [],
    // a game's own copy: the one in MAPS stands still at square 0 (thumbnails, the hangar's backdrop), a lobby's moves
    instance: (o = {}) => driftMap({ id, name, seed, height, only, k0, speed, lookOf, fittings, ...o }),
    populate(sim) { for (let k = map.drift.k0; k < map.drift.k0 + LIVE; k++) populateSquare(sim, strip, k); },
  };
  const raws = new Map(), built = new Map();   // by square: its rock before welding, and everything it is made of
  const raw = (k) => { let r = raws.get(k); if (!r) raws.set(k, r = rawSquare(strip, k)); return r; };
  const rect = (x0, y0, x1, y1, extra) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
  // Everything square k is made of: { solids, decor, liquids, lamps, spawn, drop }. Each solid carries `sq`.
  const square = (k) => {
    let out = built.get(k);
    if (out) return out;
    const me = raw(k), look = lookOf(strip.biomeAt(k).id), g = me.g, half = CELL / 2, sq = k;
    // the rock, welded against the squares either side so every seam is a shared edge; a piece with too many points
    // along its sides is cut smaller and the square welded again
    const beside = (k > 0 ? raw(k - 1).plain : []).concat(raw(k + 1).plain), size = new Map();
    let rock = null;
    for (let pass = 0; pass < 8 && !rock; pass++) {
      const rs = me.rects(size), polys = me.polys(rs), welded = weld(polys.concat(beside)).slice(0, polys.length);
      const over = rs.filter((r, i) => welded[i].length > MAX_VERTS);
      if (!over.length) { rock = welded; break; }
      for (const r of over) size.set(r.x + ',' + r.y, Math.max(1, Math.ceil((Math.max(r.x1 - r.x, r.y1 - r.y) + 1) / 2)));
    }
    if (!rock) throw new Error('drift square ' + k + ' would not weld under ' + MAX_VERTS + ' points a piece');
    out = { solids: rock.map((p) => ({ t: 'poly', pts: p.map(([x, y]) => [x * half, y * half]), finish: look.rock.finish, sq })), decor: [], liquids: [] };
    // decks (drop-throughs: up through from below, down through with down held) and one-cell steel bridges, a plank
    // to each run; posts under the ones with a floor close below, chains over the ones hung from a ceiling
    for (const [kind, finish, depth] of [[DECK, look.deck.finish, DECK_DEPTH], [STEEL, look.bridge.finish, BRIDGE_DEPTH]]) {
      for (let y = 0; y < g.h; y++) for (let x = MARGIN; x < MARGIN + N; x++) {
        if (g.at(x, y) !== kind || (x > MARGIN && g.at(x - 1, y) === kind)) continue;
        let x1 = x; while (x1 + 1 < MARGIN + N && g.at(x1 + 1, y) === kind) x1++;
        const X0 = (k * N + x - MARGIN) * CELL, X1 = (k * N + x1 + 1 - MARGIN) * CELL, top = y * CELL;
        out.solids.push(rect(X0, top, X1, top + depth, { finish, sq, ...(kind === DECK && { oneWay: true }) }));
        for (const px of X1 - X0 > 2 ? [X0 + 0.45, X1 - 0.65] : [X0 + 0.45]) {
          const cx = Math.floor(px / CELL) - k * N + MARGIN;
          let down = y + 1; while (down < g.h && g.at(cx, down) === AIR) down++;
          let up = y - 1; while (up >= 0 && g.at(cx, up) === AIR) up--;
          if ((g.at(cx, down) === ROCK || g.at(cx, down) === BUILT_SOLID) && down - y <= 6) out.decor.push(rect(px, top + depth, px + 0.2, down * CELL, { finish: (look.post || fittings.prop).finish, sq }));
          else if ((g.at(cx, up) === ROCK || g.at(cx, up) === BUILT_SOLID) && y - up <= 9) out.decor.push(rect(px + 0.04, (up + 1) * CELL, px + 0.16, top, { finish: (look.hang || fittings.chain).finish, sq }));
        }
      }
    }
    for (const r of builtRects(strip, k, g)) {
      const x0 = r.x0 * CELL, x1 = r.x1 * CELL, y0 = r.y0 * CELL, y1 = r.y1 * CELL;
      if (r.kind === 'liquid') { out.liquids.push({ x0, y0, x1, y1, kind: strip.liquidAt?.(k) || 'water', sq }); continue; }
      const c = r.kind === 'steel' ? look.steel : look.cells[r.kind], poly = rect(x0, y0, x1, y1, { finish: c.finish, sq });
      if (r.kind === 'scaffold') { out.decor.push(poly); continue; }
      if (r.kind === 'ice') poly.friction = c.friction ?? 0.2;
      else if (r.kind === 'soft') poly.soft = SOFT_DRAG;
      else if (r.kind === 'grate') poly.grate = true;
      else if (r.kind === 'bounce') poly.bounce = BOUNCE_H;
      out.solids.push(poly);
    }
    const what = squareOf(strip, k, look);
    // a belt lies on its floor and carries what stands on it
    for (const b of what.belts || []) out.solids.push(rect(b.x0, b.y - 0.12, b.x1, b.y - 0.12 + BELT_D, { finish: fittings.belt.finish, conveyor: b.speed, sq }));
    // where a biome's own things hurt: nowhere a bot wants to stand (src/game/bots.js)
    out.danger = (what.features || []).filter((f) => f.danger).map(({ danger: [x0, y0, x1, y1] }) => ({ x0, y0, x1, y1, sq }));
    out.lamps = what.lamps; out.spawn = what.spawn; out.drop = what.drop; out.look = look;
    built.set(k, out);
    return out;
  };
  // Stands the window at square k: every part of the map that depends on where it is.
  map.drift.stand = (k) => {
    const H = strip.H * CELL, X = k * SQ, W = LIVE * SQ;
    for (const m of [raws, built]) for (const j of m.keys()) if (j < k - 1 || j > k + LIVE + 1) m.delete(j);
    map.solids = []; map.decor = []; map.liquids = []; map.danger = []; map.spawns = []; map.lamps = []; map.crateDrops = [];
    for (let j = 0; j < LIVE; j++) {
      const sq = square(k + j), play = j > TRAIL && j < TRAIL + PLAY;   // (nobody is set down in the square that goes next)
      for (const s of sq.solids) map.solids.push(s);
      for (const s of sq.decor) map.decor.push(s);
      for (const s of sq.liquids) map.liquids.push(s);
      for (const s of sq.danger) map.danger.push(s);
      for (const l of sq.lamps) map.lamps.push(l);
      if (play && sq.spawn) map.spawns.push(sq.spawn);
      if (play && sq.drop) map.crateDrops.push(sq.drop);
    }
    // the frame round the window, in the rock of the square each side stands against
    const top = (j) => square(k + j).look, frame = (look) => (look.frame || { finish: { ...look.rock.finish, seed: 11 } }).finish;
    for (let j = 0; j < LIVE; j++) {
      const f = { finish: frame(top(j)), sq: k + j, frame: true };
      map.solids.push(rect(X + j * SQ, -6, X + (j + 1) * SQ, 0, f), rect(X + j * SQ, H, X + (j + 1) * SQ, H + 6, f));
    }
    map.solids.push(rect(X - 6, -6, X, H + 6, { finish: frame(top(0)), sq: k, frame: true }), rect(X + W, -6, X + W + 6, H + 6, { finish: frame(top(LIVE - 1)), sq: k + LIVE - 1, frame: true }));
    // the bulkhead: what is built ahead stays shut away until the window moves on
    const bx = X + (TRAIL + PLAY) * SQ;
    map.solids.push(rect(bx, 0, bx + BULKHEAD, H, { finish: fittings.bulkhead.finish, bulkhead: true, sq: k + TRAIL + PLAY }));
    map.bounds = { x0: X, y0: 0, x1: X + W, y1: H, killY: H + 12 };
    map.drift.k0 = k;
    map.navId = id + ':' + seed + ':' + height + (only != null ? only : '') + ':' + k;   // the bots' maps of it are kept by this
    strip.forget(k - 2);
    return map;
  };
  // The sector wall the last step did away with, on its way up into the roof at `tick`: { solid, rise, k } or null
  // once it is clear. It leaves slowly off its locks, then fast; `solid` is what of it still stands in the way (null
  // when none does), `rise` how far it has gone, m, and k how far through the haul it is, 0..1. Worked out from the
  // tick alone, so the server, every browser's prediction and what is drawn all have it in the same place.
  let gateWas = null;
  map.drift.gate = (tick) => {
    const k = map.drift.k0, per = driftSquares(map, 1);
    if (k <= 0 || !(per > 0)) return null;
    const t = (tick - Math.ceil(k / per - 1e-9)) / TICK_RATE;   // s since the step that opened this window
    if (t < 0 || t >= GATE_SECONDS) return null;
    const H = strip.H * CELL, u = t / GATE_SECONDS, rise = (H + 4) * u * u * u, bx = (k - 1 + TRAIL + PLAY) * SQ;
    const key = k + ':' + Math.round(rise * 20);   // (the same object while it has moved under 5 cm: nothing is remade)
    if (gateWas?.key !== key) gateWas = { key, solid: H - rise > 0.3 ? rect(bx, 0, bx + BULKHEAD, H - rise, { finish: fittings.bulkhead.finish, gate: true }) : null };
    return { solid: gateWas.solid, rise, k: u };
  };
  // The Scour's hull at `tick`, as a solid: from behind the window up to its face. It creeps on at the drift's pace and
  // shoves what it meets. Worked out from the tick, as the gate is; the same object until it has moved 5 cm.
  let hullWas = null;
  map.drift.hull = (tick) => {
    const x = Math.round(scourHull(map, tick) * 20) / 20, key = map.drift.k0 + ':' + x;
    if (hullWas?.key !== key) hullWas = { key, solid: rect(map.bounds.x0 - 6, -6, x, strip.H * CELL + 6, { finish: fittings.hull?.finish, hull: true }) };
    return hullWas.solid;
  };
  return map.drift.stand(k0);
}
