// What only the Drift draws (shared/drift.js, shared/driftmap.js): an endless strip of biomes, seen through a
// window that steps on a square at a time. Each biome is a place of its own (shared/driftlooks.js), so the arena
// (public/js/scene.js) hands this the map and it keeps, for as long as that map is the Drift:
//
//   the ground   a square of the strip at a time. A step of the window builds the square that arrived and drops the
//                one that left, and leaves the dozen between alone (building them all took a tenth of a second);
//   the grade    the biome under the camera casts its colour on everything: the ambient light, and one sheet the
//                frame is multiplied by. Crossing from one biome to the next fades between the two;
//   the far wall which backdrop stands behind which stretch (render/backdrop.js SETS);
//   liquids      map.liquids: a volume you can see into, a surface that moves, a glow off slag and coolant, and what
//                comes off each surface (embers, bubbles, smoke and splashes off slag; mist, gas, rings off the rest);
//   the air      each biome's own particles (AIR), behind the ground, so rock hides them and open air shows them;
//   the Scour    the machine that takes the strip from behind (render/scourfx.js);
//   the lights   now and then a brownout, a flash of lightning, a swell in the slag: worked out from the server's
//                tick, so every pilot sees the same one at the same moment.
//
// createDriftFx({ scene, metal, client, queue, lane, PPM, DEPTH, base, quality, flat, deckFade }) -> fx
//   base       the finish every terrain finish is laid over (scene.js TERRAIN_FINISH)
//   quality    () => 1 at high graphics, less below; flat: () => true while minimal graphics are on
//   tier       () => the graphics setting, 0 Minimal .. 3 Ultra (shared/biomes/README.md, Motion and graphics quality)
//   fx.stand(map)        the map is the Drift, or has stepped on: bring the ground up to it
//   fx.dug(msg)          the ground was dug (client 'dig': msg.d = [X, Y, R, S, ...] as quantDig gives them, already
//                        in the map): lay again the chunks of rock it reached, and throw what it broke off
//   fx.clear()           the map is not the Drift: everything of it goes
//   fx.ground            { destroy(), setVisible(v) }: the ground, as the arena holds any map's
//   fx.update(now, dt)   every frame, after the camera has moved
//   fx.overlay(g, px)    draw what goes over the action on graphics `g` (px: one screen pixel in world units)
//   fx.scour             where the Scour is this frame: { edge, hull } m (render/scourfx.js)
//   fx.lampK             what the map's lamps are multiplied by this frame (a brownout)
//   fx.setFlat()         minimal graphics went on or off
//
// On localhost, ?biome=<id> dresses every square as that biome (looks only: the strip itself is unchanged), and
// window.__drift.force(id | null) does the same from the console; __drift.grade(false) takes the colour sheet off;
// __drift.dig(x, y, r = 2, s = 1) digs this browser's own copy of the ground at (x, y) m (nobody else sees it, and the
// server's next word on the ground puts it right), to see a dig drawn before any weapon digs.
import Phaser from 'phaser';
import { driftLook, lookFinishes, forceLook, forcedLook, DRIFT_LOOKS } from '/shared/driftlooks.js';
import { SQ, LIVE, driftSquares } from '/shared/driftmap.js';
import { TICK_RATE } from '/shared/constants.js';
import { clipPoly, finishJobs, buildTerrain, edgeCounts } from './terrain.js';
import { QuadList } from './quads.js';
import { liquidShape } from './liquidshape.js';
import { createScour } from './scourfx.js';
import { FX_TEX, FX_SIZE } from './fx.js';
import { hash2 } from './noise.js';
import { OPEN, HALL, WORKS, SHAFT } from './backdrop.js';
import { N, ROCK, DECK, LIQUID, SCAFFOLD, pass, HALL_SLOT, SET_SLOT, BORE_SLOT } from '/shared/drift.js';
import { LAT, DIG, CHUNK, quantDig } from '/shared/terrain/index.js';
import { trussOf } from './decktruss.js';
import { BIOME_FX } from './biomes/index.js';
import { reducedMotion } from '../ui/dom.js';

const AMBIENT = 0x343944;        // the arena's own ambient light (render/metal.js)
const SEAM = 0.25;               // squares either side of a border over which one biome's cast gives way to the next
const LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
if (LOCAL) forceLook(new URLSearchParams(location.search).get('biome'));

// What a liquid looks like, by kind. Its colour is its biome's (look.liquid) where the biome names one for it; down
// into the dark it takes on the rock it lies in. a: how much it hides what is in it, at the surface, half a metre down
// and at the bottom of it (DEEP); glow: how much it lights what is round it; wave: its swell, m; slow: how fast its
// surface moves against water's; on: what lies on the surface.
const LIQUIDS = {
  water:   { color: 0x2a6a7a, a: [0.26, 0.4, 0.74], glow: 0, wave: 0.06, slow: 1, on: 'glint' },
  coolant: { color: 0x46deff, a: [0.3, 0.36, 0.66], glow: 0.7, wave: 0.04, slow: 0.7, on: 'glint' },
  slag:    { color: 0xff6416, a: [0.94, 0.9, 0.96], glow: 1, wave: 0.035, slow: 0.3, on: 'crust' },
  rot:     { color: 0x6f7a2c, a: [0.6, 0.66, 0.9], glow: 0.12, wave: 0.025, slow: 0.4, on: 'scum' },
};
const SKIN = 0.5, DEEP = 4;      // m: the lit skin under a surface; where a liquid is as dark as it gets
const BLEND = 3;                 // m either side of a border over which one liquid's colour gives way to another's

// The air: particles a second over the whole view at high graphics, and the most alive at once.
const AIR = {
  embers: { rate: 8, cap: 30 }, smoke: { rate: 1.6, cap: 12 }, wisp: { rate: 1.6, cap: 10 }, drips: { rate: 5, cap: 12 },
  snow: { rate: 24, cap: 150 }, spores: { rate: 8, cap: 60 }, fireflies: { rate: 2.2, cap: 14 }, shafts: { rate: 0.45, cap: 5 },
  sand: { rate: 12, cap: 30 }, sparks: { rate: 0.7, cap: 24, burst: 7 }, bubbles: { rate: 5, cap: 24 },
};
const STILL = { snow: 1, spores: 1, shafts: 1, wisp: 1 };   // what is left of it under reduced motion (the slow ones)

const ch = (c, s) => (c >> s) & 255;
function mix(a, b, k) {
  const r = ch(a, 16) + (ch(b, 16) - ch(a, 16)) * k, g = ch(a, 8) + (ch(b, 8) - ch(a, 8)) * k, bl = ch(a, 0) + (ch(b, 0) - ch(a, 0)) * k;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}
// `c` at the brightness of `like` (by the brightest channel).
function atLevel(c, like) {
  const m = Math.max(ch(c, 16), ch(c, 8), ch(c, 0), 1), k = Math.max(ch(like, 16), ch(like, 8), ch(like, 0)) / m;
  return (Math.min(255, Math.round(ch(c, 16) * k)) << 16) | (Math.min(255, Math.round(ch(c, 8) * k)) << 8) | Math.min(255, Math.round(ch(c, 0) * k));
}
const smooth = (t) => t * t * (3 - 2 * t);
const TAU = Math.PI * 2;
function inPoly(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

const CLOCK_EVERY = 10.5;        // m: one countdown display up the sector wall every so far
const CLOCK_W = 1.2, CLOCK_H = 0.52;   // m: set into the wall's face (the wall is 1.5 m thick), nothing standing proud of it
const CLOCK_FONT = '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif';
const hex = (c) => '#' + c.toString(16).padStart(6, '0');

export function createDriftFx({ scene, metal, client, queue, lane, PPM, DEPTH, base, quality, tier = () => (flat() ? 0 : quality() < 1 ? 1 : 2), flat, shake, cue, boom = null, deckFade = null }) {
  let map = null, desc = null, mapKey = '', visible = true, gradeOn = true;
  let still = false;               // the pilot asked for less motion (read once a frame)
  const sqs = new Map();           // square -> { solid, decks, decor, sig }: its ground
  const pending = [];              // squares whose ground no longer matches the map: one is rebuilt a frame
  let bulkhead = null;             // the sector wall: what is built ahead is shut behind it
  let gate = null;                 // where it stands: { x0, x1, y0, y1 } m
  let leaving = null;              // the wall the last step did away with, on its way up: { h, x, t }
  const clockBox = scene.add.graphics().setDepth(DEPTH.terrain + 1);   // the countdown displays' housings
  const clocks = [];               // their readouts
  let clockSecs = -1, clockHot = null, clockRes = 0;
  const biomeIds = new Map();      // square -> its biome's id
  const zones = new Map();         // biome id -> what the backdrop is told of it
  const queued = new Set();        // biome ids whose tiles have been sent to the bake queue
  const keys = new WeakMap();      // finish -> its JSON
  const keyOf = (f) => { let k = keys.get(f); if (!k) keys.set(f, k = JSON.stringify(f)); return k; };

  const biomeId = (k) => {
    let id = biomeIds.get(k);
    if (id === undefined) { try { id = map.drift.strip.biomeAt(Math.max(0, k)).id; } catch { id = 'mossrock'; } biomeIds.set(k, id); }
    return forcedLook() || id;
  };
  const lookAt = (k) => driftLook(biomeId(k));

  // ---- the ground, a square at a time ------------------------------------------------------------------------
  // Every solid is cut to the square it is built in (terrain.js `span`), so however the map happens to have cut
  // its rock into pieces this time, a square comes out the same, and squares built at different steps fit.
  //
  // A square's rock is laid a chunk at a time (shared/terrain/: CHUNK cells a side, two across a square), each chunk
  // into lists of its own (its plates, and its trims), and the square's layer is those lists one after another: all
  // the plates, then all the trims (so no chunk's plates cover a trim along the next), then the rest of the square.
  // A dig hands back new solids only for the chunks it reached, so only those are laid again and swapped in. Plates
  // are picked by where they lie in the world, so the ground beside a crater does not change when its chunk is laid
  // again.

  const described = new WeakMap(); // solid -> what describe() made of it, for the window it was made at
  const trusses = new WeakMap();   // deck -> the pieces it is drawn as (render/decktruss.js), made once
  const trussed = (s) => { let t = trusses.get(s); if (!t) trusses.set(s, t = trussOf(s)); return t; };
  function describe(m) {
    const b = m.bounds, k0 = m.drift.k0;
    const item = (s) => {
      let it = described.get(s);
      if (it?.k0 === k0) return it;
      let x0 = Infinity, x1 = -Infinity;
      for (const p of s.pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; }
      it = {
        s, x0, x1, k0, baked: !!(s.finish?.detail && s.finish.detail !== 'plate'),
        rim: x0 < b.x0 && x1 > b.x1,   // the frame over and under the whole window: each square gives it its own biome's finish
        sq: Math.max(k0, Math.min(k0 + LIVE - 1, s.sq ?? Math.floor((x0 + x1) / 2 / SQ))),
      };
      described.set(s, it);
      return it;
    };
    const solids = m.solids.filter((s) => s.pts && !s.bulkhead && !s.sensor);
    // each square's rock, by chunk: square -> chunk -> its solids, in the map's order
    const rock = new Map();
    for (const s of solids) {
      if (!s.rock) continue;
      let r = rock.get(s.sq); if (!r) rock.set(s.sq, r = new Map());
      const l = r.get(s.ch); if (l) l.push(s); else r.set(s.ch, [s]);
    }
    return { solids: solids.filter((s) => !s.oneWay).map(item), decks: solids.filter((s) => s.oneWay).flatMap(trussed).map(item), decor: (m.decor || []).filter((s) => s.pts).map(item), rock };
  }

  // What square k is built from: { solid, decks (drawn apart: they thin out, render/deckfade.js), decor } as calls for
  // buildTerrain, `rock` (how its own rock is laid, a chunk at a time: { finish, opts }, or null), and a signature of
  // the rest of the ground in it, for each of the three (how much of each finish, and where its weight lies), which
  // is the same however the pieces were cut.
  function plan(k) {
    const k0 = map.drift.k0, span = [k === k0 ? -1e6 : k * SQ, k === k0 + LIVE - 1 ? 1e6 : (k + 1) * SQ];
    const rimFinish = lookAt(k).frame.finish;
    // where the next square is another biome, its rock runs back into this one's (terrain.js `weave`)
    const next = biomeId(k + 1) !== biomeId(k) ? { x: (k + 1) * SQ, finish: { ...base, ...lookAt(k + 1).rock.finish } } : null;
    const rocks = [k, k - 1, k + 1].flatMap((j) => [keyOf(lookAt(j).rock.finish), keyOf(lookAt(j).frame.finish)]);
    const sigs = ['', '', ''];
    let rock = null;
    const calls = (items, opts, part) => {
      const groups = new Map();
      for (const it of items) {
        if (it.baked ? it.sq !== k : !(it.x1 >= span[0] - 0.01 && it.x0 <= span[1] + 0.01)) continue;
        const f = it.rim ? rimFinish : it.s.finish || base, key = keyOf(f);
        let G = groups.get(key);
        if (!G) groups.set(key, G = { polys: [], whole: [], finish: { ...base, ...f }, a: 0, mx: 0, my: 0, rock: false });
        if (it.baked) { G.polys.push(it.s); G.a += it.s.pts.length; G.mx += it.x0; G.my += it.x1; continue; }
        G.whole.push(it.s.pts);
        if (!(it.x1 > span[0] && it.x0 < span[1])) continue;   // (it only touches the square: there for `beyond`)
        if (it.s.rock && it.s.sq === k) { G.rock = true; continue; }   // (laid a chunk at a time: layRock)
        G.polys.push(it.s.pts);
        const c = clipPoly(it.s.pts, span[0], -1e9, span[1], 1e9);
        let a = 0, mx = 0, my = 0;
        for (let i = 0; i < c.length; i++) {
          const p = c[i], q = c[(i + 1) % c.length], cr = p[0] * q[1] - q[0] * p[1];
          a += cr; mx += (p[0] + q[0]) * cr; my += (p[1] + q[1]) * cr;
        }
        const sgn = a < 0 ? -1 : 1;
        G.a += a * sgn; G.mx += (mx * sgn) / 1000; G.my += (my * sgn) / 1000;
      }
      const out = [];
      for (const [key, G] of groups) {
        if (!G.polys.length && !G.rock) continue;
        // (one biome's rock carries on as the next one's)
        const whole = rocks.includes(key) ? rocks.filter((r, i) => rocks.indexOf(r) === i).flatMap((r) => groups.get(r)?.whole || []) : G.whole;
        const o = { ...opts, span, weave: next && rocks.indexOf(key) >= 0 && rocks.indexOf(key) < 2 ? next : null, beyond: (x, y) => { if (x >= span[0] && x <= span[1]) return false; for (const p of whole) if (inPoly(p, x, y)) return true; return false; } };
        if (G.rock) rock = { finish: G.finish, opts: o };
        if (!G.polys.length) continue;
        sigs[part] += key + Math.round(G.a * 20) + ',' + Math.round(G.mx * 20) + ',' + Math.round(G.my * 20) + ';';
        out.push({ polys: G.polys, finish: G.finish, opts: o });
      }
      return out;
    };
    const decor = calls(desc.decor, { trim: false, cell: 2 }, 0);
    // the frame under the window is the same rock as the ground that stands on it, and over it too, but where there is sky
    const solid = calls(desc.solids, { seams: map.drift.strip.biomeAt(Math.max(0, k)).sky ? [map.bounds.y1] : [map.bounds.y0, map.bounds.y1] }, 1);
    const decks = calls(desc.decks, {}, 2);
    return { solid, decks, decor, rock, sigs, sig: sigs.join('|') };
  }

  function dropSquare(k) {
    const e = sqs.get(k);
    if (!e) return;
    e.solid.destroy(); e.decks?.destroy(); e.decor?.destroy();
    sqs.delete(k);
  }
  function buildSquare(k, p = plan(k)) {
    const e = { sig: p.sig, sigs: p.sigs, decor: p.decor.length ? metal.terrainGroup(p.decor, DEPTH.terrain - 1) : null, solid: metal.terrainLayer(DEPTH.terrain), decks: p.decks.length ? metal.terrainGroup(p.decks, DEPTH.terrain) : null, rest: new QuadList(), chunks: new Map() };
    for (const c of p.solid) buildTerrain(metal, c.polys, c.finish, { ...c.opts, layer: e.rest });
    layRock(k, e, p, null);
    if (e.decks && deckFade) e.decks.object.fader = (x, y) => (deckFade.idle ? 1 : deckFade.alpha(x / PPM, y / PPM));
    if (!visible) { e.solid.setVisible(false); e.decks?.setVisible(false); e.decor?.setVisible(false); }
    dropSquare(k);
    sqs.set(k, e);
  }

  // Lays the chunks `chs` of square k's rock again (every chunk, if null) as the map has them now, and puts the
  // square's layer together from its chunks and the rest. The old quads stay drawn until the new are in.
  const NONE = new Map();
  function layRock(k, e, p, chs) {
    const now = desc.rock.get(k) || NONE;
    if (p.rock) {
      // (every chunk's edges are counted with all the square's rock: a seam between two chunks is not a surface)
      const all = [], fresh = freshNear(k);
      for (const l of now.values()) for (const s of l) all.push(s.pts);
      const edges = edgeCounts(all);
      for (const [ch, solids] of now) {
        if (chs && !chs.has(ch)) continue;
        const mine = new Set(solids.map((s) => s.pts)), c = { solids, plates: new QuadList(), trims: new QuadList() };
        buildTerrain(metal, solids, p.rock.finish, { ...p.rock.opts, near: all.filter((q) => !mine.has(q)), edges, fresh, flow: true, layer: c.plates, trimLayer: c.trims });
        e.chunks.set(ch, c);
      }
    }
    for (const ch of [...e.chunks.keys()]) if (!now.has(ch) || !p.rock) e.chunks.delete(ch);
    const order = [...e.chunks.keys()].sort((a, b) => a - b).map((ch) => e.chunks.get(ch));
    e.solid.set([...order.map((c) => c.plates), ...order.map((c) => c.trims), e.rest]);
  }
  // The chunks of square k's rock that are not drawn as the map has them now (shared/terrain/: a chunk no dig reached
  // keeps its very solids, so this is a matter of comparing objects).
  function stale(k, e) {
    const now = desc.rock.get(k) || NONE, out = new Set();
    for (const [ch, solids] of now) {
      const c = e.chunks.get(ch);
      if (!c || c.solids.length !== solids.length || c.solids.some((s, i) => s !== solids[i])) out.add(ch);
    }
    for (const ch of e.chunks.keys()) if (!now.has(ch)) out.add(ch);
    return out;
  }

  // ---- digging -----------------------------------------------------------------------------------------------
  // A dig asks for its chunks to be laid again (fx.dug). Every dig that came in a frame is taken at once in the next
  // update, and the chunks to lay again are queued by square: those whose solids changed, those beside them (a seam
  // with a chunk that changed may be a surface now, and what grows on a ledge looks at what is beside it), and those
  // a dig's disc reached (an edge a dig came near is drawn broken: `fresh`). They are laid a square at a time (the
  // whole of a square at once, so a crater across two chunks never shows half dug) until DIG_MS of the frame is gone.
  const DIG_MS = 3;
  const CHUNK_M = CHUNK * (SQ / N);   // m: a chunk's side
  const dugQ = new Map();          // square -> the chunks of its rock to lay again (and what stands on it)
  let digNews = false;             // a dig came in since the last update
  let discs = [];                  // the digs since: x, y, r (m), ...
  let seenRev = -1;                // map.drift.rev when the digs were last taken in (a dig that came by no event is seen by it)
  // What was dug, by square (map.drift.digState: the removal at every lattice point, DW columns by H1 rows), so an
  // edge a dig made is drawn broken (terrain.js `fresh`).
  const dugAt = new Map();
  let DW = 2 * N, H1 = 0;
  function unpack(tokens, n) {   // (shared/terrain/index.js: -n is n zeros, v one value, 256n + v a run of n)
    const a = new Uint8Array(n);
    let i = 0;
    for (const t of tokens) {
      if (!Number.isInteger(t)) continue;
      if (t < 0) { i -= t; continue; }
      const v = t & 255, run = t > 255 ? t >> 8 : 1;
      for (let r = 0; r < run && i < n; r++) a[i++] = v;
    }
    return a;
  }
  function readDug() {
    dugAt.clear();
    H1 = 2 * map.drift.strip.H + 1;
    for (const [k, ...t] of map.drift.digState?.().sq || []) dugAt.set(k, unpack(t, DW * H1));
  }
  // Whether a dig took the rock at (x, y): how much it took at the nearest lattice point. null where nothing was dug.
  const FRESH = 32;
  function freshNear(k) {
    if (!dugAt.has(k) && !dugAt.has(k - 1) && !dugAt.has(k + 1)) return null;
    return (x, y) => {
      const i = Math.round(x / LAT), j = Math.round(y / LAT), q = Math.floor(i / DW), a = dugAt.get(q);
      return !!a && j >= 0 && j < H1 && a[j * DW + i - q * DW] >= FRESH;
    };
  }
  // Queues chunk `ch` of square k to be laid again.
  const NCH = () => 2 * Math.ceil(map.drift.strip.H / CHUNK);
  function want(k, ch) {
    if (!sqs.has(k) || ch < 0 || ch >= NCH()) return;
    let q = dugQ.get(k); if (!q) dugQ.set(k, q = new Set());
    q.add(ch);
  }
  // ... and the chunks beside it in its square, and across the border in the next square
  function wantAround(k, ch) {
    const cx = ch % 2;
    want(k, ch); want(k, ch ^ 1); want(k, ch - 2); want(k, ch + 2);
    if (cx === 0) want(k - 1, ch + 1); else want(k + 1, ch - 1);
  }
  // Takes in every dig since the last frame: which chunks to lay again.
  function takeDigs() {
    digNews = false; seenRev = map.drift.rev;
    map.drift.dirty?.();   // (drained, so it does not grow: which chunks to lay again the solids themselves say, stale())
    desc = describe(map);
    readDug();
    const was = pools.size, ncy = NCH() / 2;
    for (const [k, e] of sqs) {
      const st = stale(k, e);
      if (!st.size) continue;
      for (const ch of st) wantAround(k, ch);
      // a liquid lies against the rock as it is cut (render/liquidshape.js): the pools beside it are worked out again
      for (let j = k - 1; j <= k + 1; j++) pools.delete(j);
    }
    for (let i = 0; i + 2 < discs.length; i += 3) {
      const x = discs[i], y = discs[i + 1], r = discs[i + 2] + 1;
      for (let k = Math.floor((x - r) / SQ); k <= Math.floor((x + r) / SQ); k++) {
        if (!sqs.has(k)) continue;
        for (let cx = 0; cx < 2; cx++) {
          const x0 = k * SQ + cx * CHUNK_M;
          if (x + r < x0 || x - r > x0 + CHUNK_M) continue;
          for (let cy = Math.max(0, Math.floor((y - r) / CHUNK_M)); cy <= Math.min(ncy - 1, Math.floor((y + r) / CHUNK_M)); cy++) want(k, cy * 2 + cx);
        }
      }
    }
    if (discs.length) for (const id of ownHere) own.get(id)?.dug?.(discs);
    discs = [];
    for (const k of pending) dugQ.delete(k);   // (built whole, as the map is then)
    if (pools.size !== was) surfaces();
  }
  // Lays the queued squares again, nearest the camera first, until the frame's share is spent.
  function layDigs() {
    const t = performance.now(), ck = scene.cameras.main.worldView.centerX / PPM / SQ;
    const order = [...dugQ.keys()].sort((a, b) => Math.abs(a + 0.5 - ck) - Math.abs(b + 0.5 - ck));
    for (const k of order) {
      const chs = dugQ.get(k), e = sqs.get(k);
      dugQ.delete(k);
      if (!e || pending.includes(k)) continue;
      const p = plan(k);
      if (p.sigs[1] !== e.sigs[1] || p.sigs[2] !== e.sigs[2]) buildSquare(k, p);   // (more than its rock changed)
      else {
        // the posts and chains on it: one whose foot was dug away is gone (shared/driftmap.js)
        if (p.sigs[0] !== e.sigs[0]) {
          const old = e.decor;
          e.decor = p.decor.length ? metal.terrainGroup(p.decor, DEPTH.terrain - 1) : null;
          if (!visible) e.decor?.setVisible(false);
          old?.destroy();
        }
        e.sig = p.sig; e.sigs = p.sigs;
        for (const ch of stale(k, e)) chs.add(ch);   // (in case more was dug since it was queued)
        layRock(k, e, p, chs);
      }
      if (performance.now() - t > DIG_MS) break;
    }
    if (LOCAL && performance.now() - t > DIG_MS + 2) console.debug(`drift: dug ground laid in ${(performance.now() - t).toFixed(1)} ms (${dugQ.size} squares to follow)`);
  }

  // The tiles of the biomes about to arrive, and their far walls, sent to the bake queue while they are still two
  // squares out of the window.
  function bakeAhead(k) {
    const id = biomeId(k);
    if (queued.has(id) || !queue) return;
    queued.add(id);
    const l = driftLook(id), store = metal.store;
    queue.add(() => lookFinishes(l).flatMap(([where, f]) => finishJobs(store, { ...base, ...f }, ['cells.scaffold', 'post', 'hang'].includes(where) ? { trim: false, cell: 2 } : { dug: where === 'rock' })), lane);
    queue.add(() => metal.backdropJobs(l.backdrop), lane);
  }

  function stand(m) {
    const key = m.id + ':' + m.drift.seed + ':' + m.drift.height + (m.drift.only ?? '') + ':' + (forcedLook() || '');
    if (key !== mapKey) { clearGround(); biomeIds.clear(); pools.clear(); mapKey = key; }
    const fresh = !map || sqs.size === 0;
    map = m; desc = describe(m); readDug(); seenRev = m.drift.rev;
    const k0 = m.drift.k0, k1 = k0 + LIVE, t = performance.now();
    for (const k of [...sqs.keys()]) if (k < k0 || k >= k1) dropSquare(k);
    pending.length = 0; dugQ.clear(); digNews = false; discs = [];
    m.drift.dirty?.();   // (what it says is in the map that is drawn now)
    for (let k = k0; k < k1; k++) {
      const e = sqs.get(k);
      if (fresh) buildSquare(k);
      else if (!e) pending.push(k);
      else if (plan(k).sig !== e.sig) pending.push(k);
      else for (const ch of stale(k, e)) wantAround(k, ch);   // (dug since it was laid)
    }
    for (const k of pending) dugQ.delete(k);
    // nearest the camera first (what is in view is right again within a frame or two)
    const ck = scene.cameras.main.worldView.centerX / PPM / SQ;
    pending.sort((a, b) => Math.abs(a + 0.5 - ck) - Math.abs(b + 0.5 - ck));
    const wall = m.solids.find((s) => s.bulkhead);
    let at = null;
    if (wall) { at = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity }; for (const p of wall.pts) { at.x0 = Math.min(at.x0, p[0]); at.x1 = Math.max(at.x1, p[0]); at.y0 = Math.min(at.y0, p[1]); at.y1 = Math.max(at.y1, p[1]); } }
    // The window stepped on: the old wall is hauled up out of the way where everyone can see it go (the ground
    // behind it opened the moment the server said so), and a new one already stands a sector further on.
    if (bulkhead && gate && at && !fresh && at.x0 > gate.x0 + 0.1 && at.x0 < gate.x0 + SQ * 1.5) {
      leaving?.h.destroy();
      leaving = { h: bulkhead, x: (gate.x0 + gate.x1) / 2, y0: gate.y0, y1: gate.y1 };
      const wv = scene.cameras.main.worldView, mid = wv.centerY / PPM;
      if (gate.x1 * PPM > wv.x && gate.x0 * PPM < wv.right && !still) shake?.(16);
      cue?.('gate', leaving.x, Math.max(gate.y0, Math.min(gate.y1, mid)), 1);
    } else bulkhead?.destroy();
    bulkhead = wall ? metal.terrain([wall], { ...base, ...wall.finish }).setDepth(DEPTH.terrain) : null;
    if (bulkhead && !visible) bulkhead.setVisible(false);
    gate = at;
    hangClocks();
    metal.setBackdropFollow(FOLLOW);
    for (let k = k0; k < k1 + 2; k++) bakeAhead(k);
    surfaces();
    scour.stand(m);
    standOwn();
    metal.setBackdropZones(flat() ? null : zoneAt);
    if (LOCAL && performance.now() - t > 4) console.debug(`drift: ground for square ${k0} in ${(performance.now() - t).toFixed(1)} ms (${fresh ? 'all of it' : pending.length + ' squares to follow'})`);
  }

  function clearGround() {
    for (const k of [...sqs.keys()]) dropSquare(k);
    pending.length = 0; dugQ.clear();
    bulkhead?.destroy(); bulkhead = null;
    leaving?.h.destroy(); leaving = null;
    gate = null; hangClocks();
  }

  // ---- the sector wall: its going, and the countdown to it ------------------------------------------------------
  // The wall hauled up into the roof, drawn where the sim has it (shared/driftmap.js gate: it stays in the way until
  // it has risen clear). Under reduced motion it fades where it stands over the same time.
  function haul(wv) {
    if (!leaving) return;
    const L = leaving, q = L.h.object, g = map.drift.gate(client.serverTick || 0);
    if (!g) { L.h.destroy(); leaving = null; return; }
    if (still) { q.oy = 0; q.alpha = 1 - g.k; return; }
    q.oy = -g.rise * PPM;
    // it grinds the whole way up: a tremor while any of it is in view
    if (L.x * PPM > wv.x - 2 * PPM && L.x * PPM < wv.right + 2 * PPM && L.y1 * PPM + q.oy > wv.y) shake?.(3 + 5 * g.k);
  }

  // Small lit displays up the wall, one every CLOCK_EVERY metres, all reading the time left before it goes.
  function hangClocks() {
    clockBox.clear();
    clockSecs = -1; clockHot = null;
    const res = scene.game.__res || 1;
    if (res !== clockRes) { for (const t of clocks) t.destroy(); clocks.length = 0; clockRes = res; }
    let n = 0;
    if (gate) {
      const cx = (gate.x0 + gate.x1) / 2, w = CLOCK_W * PPM, h = CLOCK_H * PPM;
      for (let y = gate.y0 + CLOCK_EVERY / 2; y < gate.y1 - 1; y += CLOCK_EVERY, n++) {
        const X = cx * PPM, Y = y * PPM;
        // a recess cut into the wall's face: shadow under its upper lip, the glass, a lit lower lip
        clockBox.fillStyle(0x0b0c0e, 1).fillRect(X - w / 2 - 2, Y - h / 2 - 2, w + 4, h + 4);
        clockBox.fillStyle(0x050607, 1).fillRect(X - w / 2, Y - h / 2, w, h);
        clockBox.fillStyle(0x000000, 0.6).fillRect(X - w / 2, Y - h / 2, w, 2);
        clockBox.fillStyle(0x6a5a2a, 0.9).fillRect(X - w / 2 - 2, Y + h / 2 + 2, w + 4, 1);
        let t = clocks[n];
        if (!t) t = clocks[n] = scene.add.text(0, 0, '', { fontFamily: CLOCK_FONT, fontSize: Math.round(0.4 * PPM) + 'px', fontStyle: 'bold', color: '#ffb866', resolution: res }).setOrigin(0.5).setDepth(DEPTH.terrain + 2);
        t.setPosition(X, Y).setVisible(visible);
      }
    }
    for (let i = n; i < clocks.length; i++) clocks[i].setVisible(false);
    clockBox.setVisible(visible && n > 0);
  }
  function tickClocks(now) {
    if (!gate || !map) return;
    const rate = driftSquares(map, TICK_RATE);   // squares a second
    const left = rate > 0 ? Math.max(0, (map.drift.k0 + 1 - driftSquares(map, client.serverTick || 0)) / rate) : 0;
    const secs = Math.ceil(left), hot = left <= 10;
    if (secs !== clockSecs || hot !== clockHot) {
      clockSecs = secs; clockHot = hot;
      const label = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0'), color = hex(hot ? 0xff5a3c : 0xffb866);
      for (const t of clocks) if (t.visible) t.setText(label).setColor(color);
    }
    // the last ten seconds beat once a second (the figures change colour and stay lit under reduced motion)
    const a = hot && !still ? 0.55 + 0.45 * Math.abs(Math.cos(now / 1000 * Math.PI)) : 1;
    for (const t of clocks) if (t.visible && t.alpha !== a) t.setAlpha(a);
  }

  const ground = {
    destroy() { clearGround(); },
    setVisible(v) { visible = v; for (const e of sqs.values()) { e.solid.setVisible(v); e.decks?.setVisible(v); e.decor?.setVisible(v); } bulkhead?.setVisible(v); leaving?.h.setVisible(v); hangClocks(); },
  };

  // ---- the far wall ------------------------------------------------------------------------------------------
  // What stands on it follows the strip in front (backdrop.js `follow`): which spots are open, and which are in a
  // hall, at a set piece laid into the rock, or in the borehole.
  const CELL_M = SQ / N, SOLID = { 1: 1, 3: 1, 7: 1, 8: 1, 9: 1, 11: 1, 12: 1 };   // rock, steel, ice, soft, crumble, glass, bounce
  const FOLLOW = {
    at(x, y) {
      if (!map) return 0;
      const st = map.drift.strip, k = Math.floor(x / SQ), k0 = map.drift.k0;
      if (k < k0 || k >= k0 + LIVE || y < 0 || y >= map.bounds.y1) return 0;
      const cx = Math.floor(x / CELL_M), cy = Math.floor(y / CELL_M);
      let bits = SOLID[st.cell(cx, cy)] ? 0 : OPEN;
      const p = st.piece(Math.floor(k / SET_SLOT)), b = st.bore(Math.floor(k / BORE_SLOT)), h = st.hall(Math.floor(k / HALL_SLOT));
      if (b && st.cuts(k, 'bore') && Math.abs(cx - (b.x + cy * b.s)) <= 3) bits |= SHAFT;
      else if (p && Math.abs(cx - p.cx) <= 11 && cy >= p.fl - 16 && cy <= p.fl + 3) bits |= WORKS;
      else if (h && cx >= h.x0 - 2 && cx < h.x1 + 2 && cy >= h.top - 2 && cy <= h.fy + 1) bits |= HALL;
      return bits;
    },
  };
  function zoneAt(xPx) {
    if (!map) return null;
    const id = biomeId(Math.floor(xPx / PPM / SQ));
    let z = zones.get(id);
    if (!z) { const l = driftLook(id); zones.set(id, z = { id: l.backdrop, lamps: l.lamps, horizon: 0 }); }
    z.horizon = (map.bounds.y0 + (map.bounds.y1 - map.bounds.y0) * 0.55) * PPM;
    return z;
  }

  // ---- the grade ---------------------------------------------------------------------------------------------
  const sheet = scene.add.rectangle(0, 0, 64, 64, 0xffffff, 1).setOrigin(0, 0).setDepth(DEPTH.label - 2).setBlendMode(Phaser.BlendModes.MULTIPLY).setVisible(false);
  let ambientNow = AMBIENT, sheetNow = 0xffffff;
  const here = { a: null, b: null, t: 0, ida: '', idb: '' };   // the two looks the camera is between, and how far
  const ambientOf = (l) => mix(AMBIENT, atLevel(l.grade.tint, AMBIENT + 0x101010), Math.min(1, l.grade.amount * 3));
  const sheetOf = (l) => mix(0xffffff, atLevel(l.grade.tint, 0xffffff), l.grade.amount);

  function whereAmI(cam) {
    const u = cam.worldView.centerX / PPM / SQ, k = Math.floor(u), f = u - k;
    let ka = k, kb = k, t = 0;
    if (f < SEAM) { ka = k - 1; kb = k; t = 0.5 + f / SEAM / 2; } else if (f > 1 - SEAM) { kb = k + 1; t = (f - (1 - SEAM)) / SEAM / 2; }
    here.ida = biomeId(ka); here.idb = biomeId(kb);
    here.a = driftLook(here.ida); here.b = driftLook(here.idb); here.t = here.a === here.b ? 0 : smooth(t);
  }
  // How much of biome `id` the camera is in, 0..1.
  const share = (id) => (here.ida === id ? 1 - here.t : 0) + (here.idb === id ? here.t : 0);

  // ---- light events ------------------------------------------------------------------------------------------
  // Each is a pure function of the server's clock, so no two pilots see a different one.
  const ev = { brown: 0, flash: 0, swell: 0 };
  function events() {
    const t = (client.serverTick || 0) / TICK_RATE;
    // a brownout: one stretch of 23 s in three, the lamps sag for a second and a half and stutter back
    const bw = Math.floor(t / 23), bt = t - bw * 23 - 4 - hash2(bw, 3, 71) * 12;
    ev.brown = hash2(bw, 1, 71) < 0.34 && bt > 0 && bt < 1.6 ? (bt < 1.1 ? 0.7 : hash2(Math.floor(bt * 30), bw, 9) < 0.5 ? 0.7 : 0.15) : 0;
    // lightning: one stretch of 9 s in two, a flash and its echo
    const lw = Math.floor(t / 9), lt = t - lw * 9 - 1 - hash2(lw, 5, 73) * 6;
    ev.flash = hash2(lw, 2, 73) < 0.5 && lt > 0 && lt < 0.7 ? Math.max(Math.exp(-lt * 9), lt > 0.18 ? 0.7 * Math.exp(-(lt - 0.18) * 7) : 0) : 0;
    // the slag swells: slow, every seven seconds
    ev.swell = Math.pow(0.5 + 0.5 * Math.sin((t / 7) * Math.PI * 2), 6);
  }

  // ---- liquids -----------------------------------------------------------------------------------------------
  const volume = scene.add.graphics().setDepth(DEPTH.core + 5);                 // over the hulls: what is in it is seen through it
  const shine = scene.add.graphics().setDepth(DEPTH.core + 6).setBlendMode(Phaser.BlendModes.ADD);
  const liquidLights = [];
  const pools = new Map();         // square -> { key, tris, open }: its liquid, cut to the rock (render/liquidshape.js)
  let skins = [];                  // the open surfaces in the window: { x0, x1, y, sq, kind, color, K, bits }
  const liquidOf = (k) => {
    const kind = map.drift.strip.liquidAt(Math.max(0, k)), l = kind && lookAt(k), K = LIQUIDS[kind] || LIQUIDS.water;
    if (!kind) return null;
    const color = l.liquid?.color ?? K.color, hot = kind === 'slag';
    const deep = mix(mix(color, 0x000000, hot ? 0.45 : 0.66), l.rock.finish.tint ?? 0x40444a, hot ? 0 : 0.16);
    return { kind, K, color, stops: [[0, mix(color, hot ? 0xffd070 : 0xffffff, hot ? 0.5 : 0.16), K.a[0]], [SKIN, mix(color, 0x000000, hot ? 0.06 : 0.3), K.a[1]], [DEEP, deep, K.a[2]]] };
  };
  // The colour and cover of liquid `q` at depth d.
  function at(q, d) {
    const S = q.stops; let i = d < S[1][0] ? 0 : 1;
    const u = Math.max(0, Math.min(1, (d - S[i][0]) / (S[i + 1][0] - S[i][0])));
    return [mix(S[i][1], S[i + 1][1], u), S[i][2] + (S[i + 1][2] - S[i][2]) * u];
  }
  // Square k's liquid as triangles, each corner [x, y, whether it rides the swell, colour, cover].
  function poolOf(k, bySq) {
    const st = map.drift.strip, me = liquidOf(k), out = { tris: [], open: [] };
    if (!me) return out;
    const k0 = map.drift.k0, solids = [];
    for (let j = k - 1; j <= k + 1; j++) for (const s of bySq.get(j) || []) solids.push(s.pts);
    const cell = (x, y) => (y < 0 || y >= st.H ? ROCK : st.cell(x, y));
    const wet = (x, y) => { const m = cell(x, y); return m === LIQUID || ((m === DECK || m === SCAFFOLD) && cell(x, y - 1) === LIQUID); };   // (a rung or a post under it)
    const quads = liquidShape({ cell, wet, solid: (m) => !pass(m), rock: (m) => m === ROCK, solids, k, n: N, size: SQ / N, height: st.H, bounds: [k0 * N, (k0 + LIVE) * N] });
    const beside = [k > k0 ? liquidOf(k - 1) : null, k < k0 + LIVE - 1 ? liquidOf(k + 1) : null].map((q) => (q && q.color !== me.color ? q : null));
    const corner = (x, y, q) => {
      let [c, a] = at(me, y - q.y0);
      const dl = x - k * SQ, dr = (k + 1) * SQ - x, o = dl < dr ? beside[0] : beside[1], t = 0.5 * (1 - Math.min(dl, dr) / BLEND);
      if (o && t > 0) { const [c2, a2] = at(o, y - q.y0); c = mix(c, c2, t); a += (a2 - a) * t; }
      return [x, y, q.open && y - q.y0 < 0.02 ? 1 : 0, c, a];
    };
    for (const q of quads) {
      // an end nothing holds thins out to the bed
      const ta = Math.max(q.ta, q.y0 + (1 - q.da) * (q.ba - q.y0)), tb = Math.max(q.tb, q.y0 + (1 - q.db) * (q.bb - q.y0));
      const ring = [[q.xa, ta], [q.xb, tb], [q.xb, q.bb], [q.xa, q.ba]];
      for (const [d0, d1] of [[-1, SKIN], [SKIN, DEEP], [DEEP, 1e4]]) {
        const p = clipPoly(ring, -1e6, q.y0 + d0, 1e6, q.y0 + d1);
        for (let i = 1; i + 1 < p.length; i++) out.tris.push([corner(...p[0], q), corner(...p[i], q), corner(...p[i + 1], q)]);
      }
      if (q.open && q.da === 1 && q.db === 1) out.open.push(q);
    }
    return out;
  }
  // Brings every square's liquid up to the map, and joins its surfaces.
  function surfaces() {
    const k0 = map.drift.k0, k1 = k0 + LIVE, bySq = new Map();
    for (const k of pools.keys()) if (k < k0 || k >= k1) pools.delete(k);
    for (const s of map.solids) {
      if (!s.pts || s.oneWay || s.conveyor || s.bulkhead || s.frame || s.sq == null) continue;
      const l = bySq.get(s.sq); if (l) l.push(s); else bySq.set(s.sq, [s]);
    }
    const open = [];
    for (let k = k0; k < k1; k++) {
      const key = mapKey + (k === k0 ? '<' : '') + (k === k1 - 1 ? '>' : '');   // (the window's own ends have no ground past them)
      let p = pools.get(k);
      if (p?.key !== key) pools.set(k, p = { key, K: liquidOf(k)?.K, ...poolOf(k, bySq) });
      for (const q of p.open) open.push({ x0: q.xa, x1: q.xb, y: q.y0, k });
    }
    open.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    skins = [];
    for (const q of open) {
      const l = skins[skins.length - 1], me = liquidOf(q.k);
      if (l && l.y === q.y && q.x0 - l.x1 < 0.01 && l.color === me.color && l.kind === me.kind) { l.x1 = Math.max(l.x1, q.x1); continue; }
      skins.push({ x0: q.x0, x1: q.x1, y: q.y, ...me, bits: [] });
    }
    // what floats on each: where, how big and which, by the place alone
    for (const s of skins) for (let i = Math.ceil(s.x0 / 1.1); i * 1.1 < s.x1; i++) {
      const u = hash2(i, Math.round(s.y * 2), 31), x = (i + hash2(i, Math.round(s.y * 2), 32) * 0.7) * 1.1, w = 0.16 + 0.42 * hash2(i, Math.round(s.y * 2), 33);
      if (u < 0.62 && x - w > s.x0 + 0.15 && x + w < s.x1 - 0.15) s.bits.push({ x, w, u: u / 0.62 });
    }
  }

  const ring = Array.from({ length: 10 }, () => ({ x: 0, y: 0 }));
  // half a lens lying on the surface: flat under, `up` m high over it and `dn` m deep in it
  function lens(g, x, y, w, up, dn) {
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, s = Math.sin(a); ring[i].x = (x + w * Math.cos(a)) * PPM; ring[i].y = (y - s * (s > 0 ? up : dn)) * PPM; }
    g.fillPoints(ring, true);
  }

  // the swell, as a function of where it is in the world (so two neighbours' surfaces meet), at this frame's time
  let swellT = 0;
  const wave = (x, K) => K.wave * (Math.sin(x * 1.3 + swellT * 1.7 * K.slow) + 0.6 * Math.sin(x * 2.9 - swellT * 2.3 * K.slow));

  function drawLiquids(now, wv) {
    volume.clear(); shine.clear();
    const plain = flat(), t = swellT = still ? 0 : now / 1000, px = 1 / scene.cameras.main.zoom;
    const vx0 = Math.max(wv.x / PPM - 1, scour.hull - 1), vx1 = wv.right / PPM + 1, vy0 = wv.y / PPM - 3, vy1 = wv.bottom / PPM + 1, midX = wv.centerX / PPM, midY = wv.centerY / PPM;
    let lit = 0;
    const want = plain ? 0 : quality() < 1 ? 1 : 2;
    const best = [];   // the glowing surfaces nearest the middle of the view
    for (let k = Math.floor(vx0 / SQ); k <= Math.floor(vx1 / SQ); k++) {
      const p = pools.get(k);
      if (!p?.tris.length) continue;
      const K = p.K;
      for (const [a, b, c] of p.tris) {
        if (Math.max(a[0], b[0], c[0]) < vx0 || Math.min(a[0], b[0], c[0]) > vx1 || Math.max(a[1], b[1], c[1]) < vy0 || Math.min(a[1], b[1], c[1]) > vy1) continue;
        if (plain) volume.fillStyle(a[3], 0.5); else volume.fillGradientStyle(a[3], b[3], c[3], c[3], a[4], b[4], c[4], c[4]);
        const up = (q) => (q[2] && !plain ? q[1] + wave(q[0], K) : q[1]) * PPM;
        volume.fillTriangle(a[0] * PPM, up(a), b[0] * PPM, up(b), c[0] * PPM, up(c));
      }
    }
    if (!plain) for (const s of skins) {
      if (s.x1 < vx0 || s.x0 > vx1 || s.y < vy0 || s.y > vy1 + 2) continue;
      const { K, color, kind } = s, x0 = Math.max(s.x0, vx0), x1 = Math.min(s.x1, vx1), glow = K.glow * (kind === 'slag' ? 1 + 0.5 * ev.swell : 1);
      if (x1 <= x0) continue;
      const Y = (x) => s.y + wave(x, K), step = 0.75, from = Math.floor(x0 / step) * step;   // (the steps the body's own top is drawn in)
      const top = glow > 0.4 ? shine : volume;
      top.lineStyle(Math.max(1.5 * px, 0.05 * PPM), mix(color, 0xffffff, 0.5), glow > 0.4 ? 0.8 : kind === 'rot' ? 0.4 : 0.6);
      top.beginPath(); top.moveTo(x0 * PPM, Y(x0) * PPM);
      for (let x = from + step; x < x1; x += step) top.lineTo(x * PPM, Y(x) * PPM);
      top.lineTo(x1 * PPM, Y(x1) * PPM); top.strokePath();
      for (const b of s.bits) {
        if (b.x < x0 - 1 || b.x > x1 + 1) continue;
        const x = b.x + 0.12 * Math.sin(t * 0.4 * K.slow + b.u * 40), y = Y(x);
        if (K.on === 'glint') {
          const a = 0.5 + 0.5 * Math.sin(t * 1.3 + b.u * 50);
          volume.lineStyle(0.035 * PPM, mix(color, 0xffffff, 0.7), 0.1 + 0.3 * a).lineBetween((x - b.w * 0.7) * PPM, (y + 0.14) * PPM, (x + b.w * 0.7) * PPM, (y + 0.14) * PPM);
        } else if (K.on === 'crust') {
          volume.fillStyle(0x2a1a14, 0.92); lens(volume, x, y, b.w * 1.15, 0.05, 0.09);
        } else {
          // scum, and here and there a bubble that swells and goes
          volume.fillStyle(mix(color, 0x2a2420, 0.55), 0.95); lens(volume, x, y, b.w, 0.06, 0.1);
          volume.lineStyle(0.03 * PPM, mix(color, 0xf0f0c0, 0.45), 0.5).lineBetween((x - b.w * 0.6) * PPM, (y - 0.05) * PPM, (x + b.w * 0.5) * PPM, (y - 0.05) * PPM);
          const u = still ? 0.6 : (t * 0.22 + b.u * 7) % 1, r = 0.12 * Math.min(1, u * 1.6);
          if (b.u > 0.5 && u < 0.92) { volume.fillStyle(mix(color, 0xffffff, 0.12), 0.75); lens(volume, x + b.w * 0.3, y - 0.02, r, r, 0.02); }
        }
      }
      if (glow > 0.05) {
        // heat or light standing off it, gone two metres up and towards either end
        const h = 1.9, a = 0.2 * glow, e = Math.min(1, (s.x1 - s.x0) / 2);
        for (const [xa, xb, l, r] of [[s.x0, s.x0 + e, 0, a], [s.x0 + e, s.x1 - e, a, a], [s.x1 - e, s.x1, a, 0]]) {
          if (xb - xa < 0.01) continue;
          shine.fillGradientStyle(color, color, color, color, 0, 0, l, r).fillRect(xa * PPM, (s.y - h) * PPM, (xb - xa) * PPM, h * PPM);
        }
        const lx = Math.max(s.x0 + 0.5, Math.min(s.x1 - 0.5, midX)), d = Math.abs(lx - midX) + Math.abs(s.y - midY);
        best.push({ d, x: lx, y: s.y - 0.5, color, glow });
      }
    }
    best.sort((a, b) => a.d - b.d);
    for (; lit < want && lit < best.length; lit++) {
      const b = best[lit];
      const g = liquidLights[lit] || (liquidLights[lit] = metal.glow(b.color, 5, { light: true, intensity: 1 }));
      g.setColor(b.color).setIntensity(0.9 * b.glow).setPosition(b.x * PPM, b.y * PPM).setVisible(true);
    }
    for (let i = lit; i < liquidLights.length; i++) liquidLights[i].setVisible(false);
  }

  // ---- the air -----------------------------------------------------------------------------------------------
  // Behind the ground and in front of the far wall: thrown anywhere in view, they show only where the air is open.
  const D_AIR = DEPTH.terrain - 0.5;
  const part = (tex, cfg, depth = D_AIR) => scene.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
  const swell = (peak) => ({ onEmit: () => 0, onUpdate: (p, k, t) => peak * Math.sin(Math.PI * t) });   // in and out again
  const SHEET4 = ['f0', 'f1', 'f2', 'f3'];
  const air = {
    embers: part(FX_TEX.ember, { speedY: { min: -150, max: -50 }, speedX: { min: -25, max: 25 }, lifespan: { min: 1200, max: 2600 }, scale: { start: 0.36, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: [0xffd070, 0xff8a3a, 0xff5a1e], blendMode: 'ADD' }),
    smoke: part(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedY: { min: -40, max: -16 }, speedX: { min: -10, max: 10 }, lifespan: { min: 3200, max: 5200 }, scale: { start: 0.5, end: 1.8 }, alpha: swell(0.3), tint: 0x1c1816 }),
    wisp: part(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedY: { min: -14, max: 6 }, speedX: { min: -22, max: 22 }, lifespan: { min: 3600, max: 6000 }, scale: { start: 0.7, end: 2.2 }, alpha: swell(0.12), tint: 0xdfe6ea }),
    drips: part(FX_TEX.ember, { speedY: { min: 240, max: 380 }, gravityY: 620, lifespan: { min: 500, max: 900 }, scaleX: 0.1, scaleY: { start: 0.5, end: 0.3 }, alpha: { start: 0.75, end: 0.2 }, tint: 0xa8d0e0, blendMode: 'ADD' }),
    snow: part(FX_TEX.ember, { speedY: { min: 22, max: 60 }, speedX: { min: -26, max: 8 }, lifespan: { min: 4200, max: 7000 }, scale: { min: 0.1, max: 0.2 }, alpha: swell(0.8), tint: 0xeaf4ff }),
    spores: part(FX_TEX.ember, { speedY: { min: -16, max: 10 }, speedX: { min: -12, max: 12 }, lifespan: { min: 4200, max: 7200 }, scale: { min: 0.12, max: 0.24 }, alpha: swell(0.7), tint: [0x54e2ae, 0xb8e08a, 0xe8f0c0], blendMode: 'ADD' }),
    fireflies: part(FX_TEX.ember, { speed: { min: 8, max: 30 }, angle: { min: 0, max: 360 }, lifespan: { min: 2600, max: 5200 }, scale: 0.3, alpha: swell(0.95), tint: 0xd8ff70, blendMode: 'ADD' }),
    shafts: part(FX_TEX.puff, { frame: SHEET4, rotate: { min: 11, max: 16 }, speedX: { min: 2, max: 7 }, lifespan: { min: 5200, max: 8200 }, scaleX: { min: 0.7, max: 1.3 }, scaleY: { min: 6, max: 9 }, alpha: swell(0.085), tint: 0xfff1d0, blendMode: 'ADD' }),
    sand: part(FX_TEX.ember, { speedY: { min: 150, max: 250 }, speedX: { min: -8, max: 8 }, gravityY: 240, lifespan: { min: 700, max: 1300 }, scale: { min: 0.07, max: 0.13 }, alpha: { start: 0.8, end: 0.3 }, tint: [0xd8b070, 0xc49a5c] }),
    sparks: part(FX_TEX.ember, { speed: { min: 50, max: 240 }, angle: { min: 0, max: 360 }, gravityY: 520, lifespan: { min: 220, max: 520 }, scale: { start: 0.3, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xfff4c0, 0xbfe4ff], blendMode: 'ADD' }),
    bubbles: part(FX_TEX.bubble, { speedY: { min: -70, max: -26 }, speedX: { min: -8, max: 8 }, lifespan: { min: 900, max: 2000 }, scale: { min: (0.05 * PPM) / FX_SIZE.bubble, max: (0.13 * PPM) / FX_SIZE.bubble }, alpha: swell(0.6), tint: 0xdff6ff }, DEPTH.core + 6),
  };
  for (const k in air) air[k].maxAliveParticles = AIR[k].cap;
  const airAcc = {};
  for (const k in AIR) airAcc[k] = 0;
  let shaftTint = 0;

  // ---- what a dig breaks off ----------------------------------------------------------------------------------
  // Chips of the rock thrown out of the bite and tumbling down, a spray of grit, and dust that billows out and hangs,
  // all in the rock's own colours: its weathered face, its shadow, and the paler raw stone inside. They fly behind the
  // ground, as the air does, so what falls back onto rock is gone into it, and they are thrown out of the crater the
  // way it opens. How many goes with the bite (its radius, and how much of the rock it took) and the graphics tier;
  // under reduced motion there are fewer, they barely spin, and the dust does not linger. The blast that dug it, if
  // there was one, is the 'boom' that came with it (scene.js); none of this glows.
  const RUBBLE_K = [0, 0.5, 1, 1.5];             // how much is thrown, by graphics tier (Minimal throws nothing)
  let rub = null;                                // the spec of the rubble being thrown (rubbleSet reads it)
  const rubbleSet = (p) => {
    const o = rub;
    if (!o) return;
    const ang = o.dir + (Math.random() - 0.5) * o.spread, sp = (o.v0 + (o.v1 - o.v0) * Math.random()) * PPM;
    p.velocityX = Math.cos(ang) * sp; p.velocityY = Math.sin(ang) * sp;
    p.life = p.lifeCurrent = (o.l0 + (o.l1 - o.l0) * Math.random()) * 1000;
    p.s0 = (o.s0 + (o.s1 - o.s0) * Math.random() ** 2) * PPM;   // (mostly small, now and then a big one)
    p.scaleX = p.scaleY = p.s0;
    p.tint = o.tints[Math.floor(Math.random() * o.tints.length)];
    p.angle = Math.random() * 360; p.rotation = (p.angle * Math.PI) / 180;
    p.spin = (Math.random() * 2 - 1) * o.spin; p.drag = o.drag; p.a0 = o.a; p.grow = o.grow;
  };
  // tumbling and air drag, after Phaser has moved each one (one processor to an emitter)
  const rubbleMotion = () => ({ active: true, emitter: null, update(p, delta, step) {
    if (p.spin) p.angle += p.spin * step;
    if (p.drag) { const k = Math.exp(-p.drag * step); p.velocityX *= k; p.velocityY *= k; }
  } });
  const rubblePart = (tex, cfg, cap) => { const e = part(tex, { emitCallback: rubbleSet, ...cfg }); e.addParticleProcessor(rubbleMotion()); e.cap = cap; return e; };
  const rubble = {
    // (scale is in metres of the texture's measure: FX_SIZE)
    chips: rubblePart(FX_TEX.chip, { frame: SHEET4, gravityY: 17 * PPM, scale: { onEmit: (p) => p.s0 || 0, onUpdate: (p) => p.s0 }, alpha: { onEmit: () => 1, onUpdate: (p, k, t) => (t < 0.7 ? 1 : (1 - t) / 0.3) } }, 140),
    grit: rubblePart(FX_TEX.ember, { gravityY: 13 * PPM, scale: { onEmit: (p) => p.s0 || 0, onUpdate: (p) => p.s0 }, alpha: { onEmit: () => 1, onUpdate: (p, k, t) => (t < 0.6 ? 1 : (1 - t) / 0.4) } }, 200),
    dust: rubblePart(FX_TEX.puff, { frame: SHEET4, gravityY: -0.25 * PPM, scale: { onEmit: (p) => p.s0 || 0, onUpdate: (p, k, t) => p.s0 * (1 + p.grow * Math.sqrt(t)) }, alpha: { onEmit: () => 0, onUpdate: (p, k, t) => p.a0 * Math.min(1, t / 0.1) * (1 - t) ** 1.5 } }, 48),
  };
  let rubbleTier = -1;
  // Throws what the digs `d` ([X, Y, R, S, ...], quantDig's units) broke off the rock, where they are in view.
  function rubbleOf(d) {
    const T = flat() ? 0 : tier();
    if (T !== rubbleTier) { rubbleTier = T; for (const k in rubble) { const e = rubble[k]; e.maxAliveParticles = Math.max(1, Math.round(e.cap * (LIFE_CAP[T] || 0))); e.setVisible(T > 0); if (!T) e.killAll?.(); } }
    if (!T || !d?.length || document.hidden) return;
    const wv = scene.cameras.main.worldView, K = RUBBLE_K[T] * (still ? 0.5 : 1);
    for (let i = 0; i + 3 < d.length; i += 4) {
      const x = d[i] / DIG, y = d[i + 1] / DIG, r = d[i + 2] / DIG, take = Math.min(1, (d[i + 3] / 255) * 1.4);
      if ((x + r + 2) * PPM < wv.x || (x - r - 2) * PPM > wv.right || (y + r + 2) * PPM < wv.y || (y - r - 2) * PPM > wv.bottom) continue;
      // the way the bite opens: towards the open air round it (straight up, if there is none to tell by)
      let ox = 0, oy = 0;
      for (let a = 0; a < 16; a++) {
        const c = Math.cos((a / 16) * TAU), s = Math.sin((a / 16) * TAU);
        if (!map.drift.solidAt(x + c * r * 1.25, y + s * r * 1.25)) { ox += c; oy += s; }
      }
      const open = Math.hypot(ox, oy) > 0.5 ? Math.atan2(oy, ox) : -Math.PI / 2, wide = Math.hypot(ox, oy) > 0.5 ? 1.6 + 1.2 * (1 - Math.min(1, Math.hypot(ox, oy) / 8)) : 2.4;
      // its colours: the rock's finish, as the lit ground shows it (the particles are not lit), and the raw stone
      const k = Math.floor(x / SQ), tint = lookAt(k).rock.finish.tint ?? 0x6a6660;
      const raw = mix(mix(tint, 0xffffff, 0.22), 0xaaa69e, 0.3);
      const n = Math.min(1.6, r / 2.5), sz = 0.8 + 0.4 * n;
      // where from: inside the bite, a little back from its middle into the rock it took, wherever it is open now
      const from = [];
      for (let t = 0; t < 10 && from.length < 5; t++) {
        const a = Math.random() * TAU, q = r * 0.45 * Math.sqrt(Math.random()), px = x - Math.cos(open) * r * 0.2 + Math.cos(a) * q, py = y - Math.sin(open) * r * 0.2 + Math.sin(a) * q;
        if (!map.drift.solidAt(px, py)) from.push([px, py]);
      }
      if (!from.length) from.push([x, y]);
      const at = () => from[Math.floor(Math.random() * from.length)];
      const throwOut = (em, count, o) => { rub = o; for (let j = 0; j < count; j++) { const [px, py] = at(); em.emitParticleAt(px * PPM, py * PPM, 1); } rub = null; };
      throwOut(rubble.chips, Math.min(30, Math.round((3 + 14 * n) * take * K)), {
        dir: open, spread: wide, v0: 2.5, v1: 5 + 6 * n * take, l0: 0.55, l1: 1.2, s0: (0.05 * sz) / FX_SIZE.chip, s1: (0.22 * sz) / FX_SIZE.chip,
        tints: [mix(tint, 0x000000, 0.62), mix(tint, 0x000000, 0.45), mix(raw, 0x000000, 0.28)], spin: still ? 60 : 720, drag: 0.4,
      });
      throwOut(rubble.grit, Math.min(40, Math.round((5 + 18 * n) * take * K)), {
        dir: open, spread: wide * 0.8, v0: 4, v1: 8 + 8 * n * take, l0: 0.3, l1: 0.75, s0: 0.03 / FX_SIZE.ember, s1: 0.06 / FX_SIZE.ember,
        tints: [mix(raw, 0x000000, 0.2), mix(tint, 0x000000, 0.3)], spin: 0, drag: 0.8,
      });
      const dust = mix(mix(tint, 0x9a948a, 0.5), 0x000000, 0.42);
      throwOut(rubble.dust, Math.min(10, Math.round((2 + 4 * n) * take * K)), {
        dir: open, spread: wide * 1.3, v0: 0.4, v1: 1.4 + 1.4 * n, l0: still ? 0.8 : 1.6, l1: still ? 1.3 : 3.2, s0: (0.32 * sz) / FX_SIZE.puff, s1: (0.75 * sz) / FX_SIZE.puff,
        tints: [dust, mix(dust, 0x000000, 0.25)], spin: still ? 0 : 40, drag: 1.3, a: 0.5, grow: still ? 0.7 : 1.8,
      });
    }
  }

  // ---- what comes off a liquid's surface -----------------------------------------------------------------------
  // Slag throws embers, blows bubbles that swell, pop and spit, smokes slowly over a big lake, now and then splashes,
  // and at Ultra the air over it wavers; coolant breathes a faint glow and fizzes; rot burps gas; water now and then
  // rings where a drip lands. Each is thrown from the open surfaces in view (skins) at so many a second a metre of
  // surface (LIFE, at High), from emitters made once over the liquid and under the HUD.
  const D_LIQ = D_AIR;   // behind the ground and the liquid, like the air: what rises off a surface shows only in open air
  const LIFE_K = [0, 0.5, 1, 1.7];               // rate by graphics tier (Minimal, Low, High, Ultra)
  const LIFE_CAP = [0, 0.5, 1, 2];               // and the most alive at once
  const LIFE_M = 40;                             // m of one kind's surface counted at most: a huge lake is no busier than this
  // per second per metre: what, and how much of it is left under reduced motion
  const LIFE = {
    slag: { embers: 2.4, bubble: 0.34, smoke: 0.06, splash: 0.03, haze: 0.2 },
    coolant: { mist: 0.06, fizz: 0.4, bubble: 0.06 },
    rot: { bubble: 0.05 },
    water: { ripple: 0.025 },
  };
  const LIFE_STILL = { embers: 0.25, smoke: 0.5, mist: 0.5 };
  const LIFE_ULTRA = { haze: 1 };                // only at Ultra
  const HOT = [0xffe6a8, 0xffb050, 0xff7a24, 0xff5a16];
  const lifePart = (tex, cfg, cap) => { const e = part(tex, cfg, D_LIQ); e.cap = cap; return e; };
  const life = {
    embers: lifePart(FX_TEX.ember, { speedY: { min: -120, max: -35 }, speedX: { min: -16, max: 16 }, accelerationX: { min: -26, max: 26 }, gravityY: -14, lifespan: { min: 1000, max: 2600 }, scale: { start: 0.58, end: 0 }, alpha: { start: 1, end: 0 }, tint: HOT, blendMode: 'ADD' }, 200),
    drops: lifePart(FX_TEX.ember, { speedY: { min: -250, max: -80 }, speedX: { min: -70, max: 70 }, gravityY: 760, lifespan: { min: 380, max: 820 }, scale: { start: 0.42, end: 0.14 }, alpha: { start: 1, end: 0.5 }, tint: HOT, blendMode: 'ADD' }, 110),
    smoke: lifePart(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedY: { min: -26, max: -10 }, speedX: { min: -8, max: 8 }, lifespan: { min: 3800, max: 6400 }, scale: { start: 0.7, end: 2.8 }, alpha: swell(0.2), tint: [0x221a16, 0x2e231d] }, 24),
    haze: lifePart(FX_TEX.puff, { frame: SHEET4, rotate: { min: -6, max: 6 }, speedY: { min: -36, max: -18 }, speedX: { min: -5, max: 5 }, lifespan: { min: 1300, max: 2300 }, scaleX: { start: 0.6, end: 1.1 }, scaleY: { start: 1.3, end: 2.6 }, alpha: swell(0.06), tint: 0xffb070, blendMode: 'ADD' }, 16),
    mist: lifePart(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedY: { min: -12, max: -4 }, speedX: { min: -7, max: 7 }, lifespan: { min: 3200, max: 5200 }, scale: { start: 0.6, end: 2 }, alpha: swell(0.09), tint: 0x7ae8ff, blendMode: 'ADD' }, 10),
    fizz: lifePart(FX_TEX.ember, { speedY: { min: -40, max: -12 }, speedX: { min: -6, max: 6 }, lifespan: { min: 450, max: 1000 }, scale: { start: 0.15, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: [0xd8faff, 0x6fe0ff], blendMode: 'ADD' }, 30),
    gas: lifePart(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedY: { min: -14, max: -5 }, speedX: { min: -6, max: 6 }, lifespan: { min: 2200, max: 3600 }, scale: { start: 0.25, end: 1.1 }, alpha: swell(0.26), tint: [0x8a9440, 0x6f7a2c] }, 12),
  };
  let lifeTier = -1;
  const lifeAcc = {};
  let marks = [];                  // what is drawn on a surface for a moment: a bubble, a ring, a flash
  const MARKS = [0, 14, 28, 44];   // the most at once, by tier
  const emit = (em, x, y, n, w = 0, h = 0) => { for (let i = 0; i < n; i++) em.emitParticleAt((x + (Math.random() - 0.5) * w) * PPM, (y - Math.random() * h) * PPM, 1); };
  const mark = (m, cap) => { if (marks.length < cap) marks.push(m); };
  const under = (s, x) => s.bits.some((b) => Math.abs(b.x - x) < b.w * 1.2);   // under a crust or a scum: nothing comes up through it

  // what each event does where it falls: (skin, x, its surface there, tier, mark cap)
  const SPOT = {
    embers: (s, x, y) => emit(life.embers, x, y - 0.05, 1, 0.3),
    smoke: (s, x, y) => { if (s.x1 - s.x0 > 4) emit(life.smoke, x, y - 0.3, 1, 1); },
    haze: (s, x, y) => emit(life.haze, x, y - 0.6, 1, 0.6),
    bubble: (s, x, y, T, cap) => {
      if (under(s, x)) return;
      const slow = s.kind === 'rot' ? 2.2 : s.kind === 'coolant' ? 0.5 : 1;
      mark({ k: 'bubble', s, x, age: 0, life: (0.55 + Math.random() * 0.8) * slow, r: (s.kind === 'coolant' ? 0.06 : 0.1) + Math.random() * (s.kind === 'coolant' ? 0.06 : 0.18) }, cap);
    },
    splash: (s, x, y, T, cap) => {
      if (under(s, x)) return;
      emit(life.drops, x, y - 0.05, Math.round(7 + 7 * LIFE_K[T]), 0.6); emit(life.embers, x, y - 0.1, Math.round(3 + 3 * LIFE_K[T]), 0.8);
      if (T > 1) emit(life.smoke, x, y - 0.4, 1, 0.6);
      mark({ k: 'flash', s, x, age: 0, life: 0.35, r: 0.7 }, cap);
    },
    mist: (s, x, y) => emit(life.mist, x, y - 0.25, 1, 1),
    fizz: (s, x, y) => emit(life.fizz, x, y - 0.03, 1, 0.2),
    ripple: (s, x, y, T, cap) => { if (!under(s, x)) mark({ k: 'ripple', s, x, age: 0, life: 1.6, r: 0.8 }, cap); },
  };
  // a bubble gone: what it throws
  function popped(m, y, T, cap) {
    const n = (k) => Math.max(1, Math.round(k * LIFE_K[T]));
    if (m.s.kind === 'slag') {
      emit(life.drops, m.x, y - m.r, n(2 + m.r * 14), m.r); emit(life.embers, m.x, y - m.r, n(1 + m.r * 6), m.r);
      if (T > 1) mark({ k: 'flash', s: m.s, x: m.x, age: 0, life: 0.18, r: m.r * 1.8 }, cap);
    } else if (m.s.kind === 'rot') { emit(life.gas, m.x, y - m.r, n(1.5), m.r); mark({ k: 'ripple', s: m.s, x: m.x, age: 0, life: 1.1, r: m.r * 3 }, cap); }
    else if (m.s.kind === 'coolant') emit(life.fizz, m.x, y - m.r, n(3), m.r);
  }

  function surfaceLife(dt, wv) {
    const T = flat() ? 0 : tier();
    if (T !== lifeTier) {
      lifeTier = T;
      for (const k in life) { const e = life[k]; e.maxAliveParticles = Math.max(1, Math.round(e.cap * LIFE_CAP[T])); e.setVisible(T > 0); if (!T) e.killAll?.(); }
    }
    if (!T || document.hidden || dt > 0.25) { marks = []; return; }
    const cap = still ? 0 : MARKS[T], px = 1 / scene.cameras.main.zoom;
    const vx0 = Math.max(wv.x / PPM - 0.5, scour.hull), vx1 = wv.right / PPM + 0.5, vy0 = wv.y / PPM - 1, vy1 = wv.bottom / PPM + 2.5;
    // the open surface of each kind in view, in pieces to pick from
    const segs = {}, len = {};
    for (const s of skins) {
      if (s.y < vy0 || s.y > vy1) continue;
      const x0 = Math.max(s.x0 + 0.25, vx0), x1 = Math.min(s.x1 - 0.25, vx1);
      if (x1 <= x0) continue;
      (segs[s.kind] ||= []).push([s, x0, x1]); len[s.kind] = (len[s.kind] || 0) + x1 - x0;
    }
    const swellK = 1 + 1.5 * ev.swell;   // the slag swells now and then (events()): it throws more then
    for (const kind in LIFE) {
      const L = segs[kind], m = Math.min(LIFE_M, len[kind] || 0);
      for (const what in LIFE[kind]) {
        const key = kind + what;
        const k = (LIFE_ULTRA[what] && T < 3) || (still && !LIFE_STILL[what]) ? 0 : LIFE_K[T] * (still ? LIFE_STILL[what] : 1) * (kind === 'slag' && what !== 'smoke' ? swellK : 1);
        if (!L || !k) { lifeAcc[key] = 0; continue; }
        lifeAcc[key] = Math.min((lifeAcc[key] || 0) + LIFE[kind][what] * m * k * dt, 3);
        for (; lifeAcc[key] >= 1; lifeAcc[key]--) {
          let r = Math.random() * len[kind], i = 0;
          while (i < L.length - 1 && r > L[i][2] - L[i][1]) r -= L[i][2] - L[i++][1];
          const [s, x0, x1] = L[i], x = Math.min(x1, x0 + r);
          SPOT[what](s, x, s.y + wave(x, s.K), T, cap);
        }
      }
    }
    // the marks: drawn into the liquid's own layers (volume for what has a body, shine for what glows)
    const keep = [];
    for (const m of marks) {
      m.age += dt;
      const s = m.s, y = s.y + wave(m.x, s.K), u = m.age / m.life;
      if (u >= 1) { if (m.k === 'bubble') popped(m, y, T, cap); continue; }
      keep.push(m);
      if (m.k === 'bubble') {
        // it swells, slows, and goes
        const r = m.r * smooth(Math.min(1, u * 1.25)), X = m.x * PPM, Y = y * PPM;
        if (s.kind === 'slag') {
          volume.fillStyle(mix(s.color, 0x6a2c12, 0.25 + 0.35 * u), 0.96); lens(volume, m.x, y, r, r * 0.95, 0.03);
          shine.fillStyle(0xffe0a0, 0.25 + 0.35 * u); lens(shine, m.x - r * 0.28, y - r * 0.5, r * 0.32, r * 0.22, r * 0.08);
          shine.lineStyle(Math.max(px, 0.03 * PPM), 0xffc070, 0.5).strokeEllipse(X, Y, r * 2.2 * PPM, r * 0.5 * PPM);
        } else if (s.kind === 'rot') {
          volume.fillStyle(mix(s.color, 0xc8d080, 0.22), 0.85); lens(volume, m.x, y, r, r * 0.9, 0.02);
          volume.lineStyle(Math.max(px, 0.025 * PPM), mix(s.color, 0xf0f0c0, 0.55), 0.6).lineBetween((m.x - r * 0.5) * PPM, (y - r * 0.6) * PPM, (m.x - r * 0.1) * PPM, (y - r * 0.82) * PPM);
        } else {
          shine.lineStyle(Math.max(px, 0.02 * PPM), mix(s.color, 0xffffff, 0.6), 0.55).strokeCircle(X, Y - r * 0.7 * PPM, r * 0.7 * PPM);
        }
      } else if (m.k === 'flash') {
        const r = m.r * (0.6 + 0.6 * u);
        shine.fillStyle(0xffd08a, 0.55 * (1 - u)).fillEllipse(m.x * PPM, y * PPM, r * 2 * PPM, r * 0.9 * PPM);
        shine.fillStyle(0xfff0c8, 0.5 * (1 - u) * (1 - u)).fillEllipse(m.x * PPM, y * PPM, r * PPM, r * 0.35 * PPM);
      } else {
        // a ring on still water: two, the second behind the first, flattened by the angle it is seen at
        for (const lag of [0, 0.3]) {
          const v = u - lag; if (v <= 0) continue;
          const r = m.r * Math.sqrt(v);
          volume.lineStyle(Math.max(px, 0.03 * PPM), mix(s.color, 0xffffff, 0.65), 0.35 * (1 - v)).strokeEllipse(m.x * PPM, (y + 0.03) * PPM, r * 2 * PPM, r * 0.35 * PPM);
        }
      }
    }
    marks = keep;
  }

  function drawAir(dt, wv) {
    if (flat() || dt > 0.25 || document.hidden) return;
    const q = (quality() < 1 ? 0.6 : 1) * (still ? 0.4 : 1);
    // the view against the one the rates were set for (a wider view holds more air)
    const area = Math.min(2.5, (wv.width * wv.height) / (1500 * 850));
    for (const kind in AIR) {
      let w = 0;
      if (here.a.air.includes(kind)) w += 1 - here.t;
      if (here.b.air.includes(kind)) w += here.t;
      if (w <= 0 || (still && !STILL[kind])) { airAcc[kind] = 0; continue; }
      const A = AIR[kind], em = air[kind];
      airAcc[kind] = Math.min(airAcc[kind] + A.rate * w * q * area * dt, 4);
      if (kind === 'shafts') { const c = mix(here.a.lampWarm, here.b.lampWarm, here.t); if (c !== shaftTint) em.setParticleTint?.(shaftTint = c); }
      while (airAcc[kind] >= 1) {
        airAcc[kind]--;
        let x = wv.x + Math.random() * wv.width, y = wv.y + Math.random() * wv.height;
        if (kind === 'bubbles') {
          // only where there is something to rise through: a liquid in view, picked at random
          const L = map.liquids || [];
          if (!L.length) break;
          const l = L[Math.floor(Math.random() * L.length)];
          if (l.x1 * PPM < wv.x || l.x0 * PPM > wv.right || l.y1 * PPM < wv.y || l.y0 * PPM > wv.bottom) continue;
          x = (l.x0 + Math.random() * (l.x1 - l.x0)) * PPM; y = (l.y0 + (0.3 + 0.7 * Math.random()) * (l.y1 - l.y0)) * PPM;
          if (l.y1 - l.y0 < 0.5) continue;
        }
        em.emitParticleAt(x, y, A.burst || 1);
      }
    }
  }

  // ---- the Scour (render/scourfx.js) ---------------------------------------------------------------------------
  const scour = createScour({ scene, metal, client, queue, lane, PPM, DEPTH, base, quality, flat, shake, lookAt, biomeId });
  let flashNow = 0;   // this frame's lightning, 0..1
  function overlay(g, px) {
    if (!map) return;
    const wv = scene.cameras.main.worldView;
    // lightning: the whole view lifts for an instant (not under reduced motion, where only the light changes)
    if (flashNow > 0.02 && !still && !flat()) g.fillStyle(0xdfe8ff, 0.1 * flashNow).fillRect(wv.x - 8, wv.y - 8, wv.width + 16, wv.height + 16);
    scour.overlay(g, px, still);
  }

  // ---- what one biome alone draws (render/biomes/<id>.js; shared/biomes/README.md) ------------------------------
  // Made the first time a square of the biome stands in the window; run only while one does.
  const own = new Map();   // biome id -> what its create() returned, or null
  const ownCtx = {
    scene, metal, client, PPM, DEPTH, quality, tier, flat, still: () => still, cue, shake, boom,
    map: () => map, view: () => scene.cameras.main.worldView, hull: () => scour.hull, part,
    // whether a dig has taken the rock at (x, y) m (it was dug there, and is not rock now); a biome's own() gets
    // dug(discs) after digs, discs being x, y, r (m), ... of each
    dugAt: (x, y) => { const f = map && freshNear(Math.floor(x / SQ)); return !!f && f(x, y) && !map.drift.solidAt(x, y); },
    // what the browser has of one kind, drawn where it is now: [{ id, x, y, a (radians), scale, hp, maxHp }]
    things: (name) => { const out = []; for (const v of client.views.values()) if (v.kind.name === name && v.ready) out.push(v); return out; },
  };
  let ownHere = [];        // ids of the biomes in the window
  function standOwn() {
    const ids = new Set();
    for (let k = map.drift.k0; k < map.drift.k0 + LIVE; k++) ids.add(map.drift.strip.biomeAt(Math.max(0, k)).id);
    for (const id of ids) if (!own.has(id)) own.set(id, BIOME_FX[id] ? BIOME_FX[id]({ ...ownCtx, squares: () => { const out = []; for (let k = map.drift.k0; k < map.drift.k0 + LIVE; k++) if (map.drift.strip.biomeAt(Math.max(0, k)).id === id) out.push(k); return out; } }) : null);
    ownHere = [...ids];
    for (const [id, o] of own) { o?.setVisible?.(ids.has(id) && !flat()); if (ids.has(id)) o?.stand?.(map); }
  }

  // ---- every frame -------------------------------------------------------------------------------------------
  const fx = {
    ground, scour, lampK: 1,
    stand,
    dug(msg) {
      if (!map) return;
      digNews = true;
      const d = msg?.d || [];
      for (let i = 0; i + 3 < d.length; i += 4) discs.push(d[i] / DIG, d[i + 1] / DIG, d[i + 2] / DIG);
      rubbleOf(d);
    },
    clear() {
      if (!map) return;
      for (const o of own.values()) o?.destroy?.();
      own.clear(); ownHere = [];
      clearGround(); scour.clear(); pools.clear(); skins = []; map = null; desc = null; mapKey = ''; dugAt.clear();
      volume.clear(); shine.clear(); sheet.setVisible(false);
      for (const g of liquidLights) g.setVisible(false);
      for (const k in life) life[k].killAll?.();
      for (const k in rubble) rubble[k].killAll?.();
      marks = [];
      metal.setBackdropZones(null);
      metal.setBackdropFollow(null);
      if (ambientNow !== AMBIENT) metal.setAmbient(ambientNow = AMBIENT);
      fx.lampK = 1;
    },
    setFlat() {
      const plain = flat();
      for (const k in air) { air[k].setVisible(!plain); if (plain) air[k].killAll?.(); }
      rubbleTier = -1;   // (the rubble's emitters are set again the next time a dig throws any)
      for (const k in rubble) { rubble[k].setVisible(!plain); if (plain) rubble[k].killAll?.(); }
      scour.setVisible(!plain); shine.setVisible(!plain);
      if (map) metal.setBackdropZones(plain ? null : zoneAt);
      for (const [id, o] of own) o?.setVisible?.(!plain && ownHere.includes(id));
    },
    // a biome's own event, sim.emit({ t: 'biome', b: its id, k: what, x, y, ... }) (scene.js onFx)
    event(ev) { if (map && !flat()) own.get(ev.b)?.event?.(ev); },
    update(now, dt) {
      if (!map) return;
      if (digNews || map.drift.rev !== seenRev) takeDigs();
      if (pending.length) buildSquare(pending.shift());
      else if (dugQ.size) layDigs();
      const cam = scene.cameras.main, wv = cam.worldView, plain = flat();
      still = reducedMotion();
      whereAmI(cam);
      events();
      // the cast of the place: the ambient light, and the sheet the frame is multiplied by
      const brown = ev.brown * Math.max(share('works'), share('undercity')), flash = ev.flash * share('daylight'), swell = ev.swell * share('slagfall');
      fx.lampK = 1 - brown * 0.75;
      flashNow = flash;
      let amb = mix(ambientOf(here.a), ambientOf(here.b), here.t);
      if (brown) amb = mix(amb, 0x000000, brown * 0.4);
      if (swell) amb = mix(amb, 0x6a3418, swell * 0.3);
      if (flash) amb = mix(amb, 0xd0dcf0, flash * (still ? 0.25 : 0.85));
      if (amb !== ambientNow) metal.setAmbient(ambientNow = amb);
      const show = gradeOn && !plain;
      if (show !== sheet.visible) sheet.setVisible(show);
      if (show) {
        const c = mix(sheetOf(here.a), sheetOf(here.b), here.t);
        if (c !== sheetNow) sheet.setFillStyle(sheetNow = c, 1);
        sheet.setPosition(wv.x - 16, wv.y - 16).setScale((wv.width + 32) / 64, (wv.height + 32) / 64);
      }
      haul(wv);
      tickClocks(now);
      scour.update(dt, wv, still);
      drawLiquids(now, wv);
      surfaceLife(dt, wv);
      drawAir(dt, wv);
      if (!plain) for (const id of ownHere) own.get(id)?.update?.(now, dt);
    },
    overlay,
    destroy() {
      fx.clear(); clearGround();
      for (const k in air) air[k].destroy();
      for (const k in life) life[k].destroy();
      for (const k in rubble) rubble[k].destroy();
      scour.destroy(); volume.destroy(); shine.destroy(); sheet.destroy(); clockBox.destroy();
      for (const t of clocks) t.destroy();
      for (const g of liquidLights) g.destroy();
      if (LOCAL && window.__drift === debug) delete window.__drift;
    },
  };
  // (localhost) dress every square as one biome, or as itself again; take the colour sheet off to see what it does
  const debug = {
    looks: Object.keys(DRIFT_LOOKS), scour,
    force(id) { forceLook(id); zones.clear(); queued.clear(); if (client.map?.drift) { client.map.drift.stand(client.map.drift.k0); client.sim?.setSolids?.(client.map.solids); stand(client.map); } return forcedLook(); },
    grade(on) { gradeOn = on !== false; return gradeOn; },
    // LOCAL ONLY: digs this browser's own copy of the ground at (x, y) m, r m across at strength s (0..1), and draws it as
    // a dig from the server would be. Nobody else sees it, and the server's next word on the ground puts it right.
    // __drift.dig(x, y) with no position digs where the pointer is.
    dig(x, y, r = 2, s = 1) {
      const m = client.map;
      if (!m?.drift?.dig) return 'not on the Drift';
      if (x == null) { const ptr = scene.input.activePointer, wp = scene.cameras.main.getWorldPoint(ptr.x, ptr.y); x = wp.x / PPM; y = wp.y / PPM; }
      const q = quantDig(x, y, r, s), t = performance.now();
      if (!m.drift.dig(...q)) return 'no rock there';
      client.sim?.setSolids?.(m.solids);
      fx.dug({ d: q });
      return `dug [${q}] (map and sim ${(performance.now() - t).toFixed(1)} ms; drawn over the next frames)`;
    },
    state: () => ({ squares: [...sqs.keys()], pending: [...pending], dug: [...dugQ.keys()], biome: [here.ida, here.idb, here.t], ev: { ...ev }, gate: gate && gate.x0, clock: clockSecs, leaving: leaving && { oy: leaving.h.object.oy, alpha: leaving.h.object.alpha } }),
  };
  if (LOCAL) window.__drift = debug;
  return fx;
}
