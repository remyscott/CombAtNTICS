// What only the Drift draws (shared/drift.js, shared/driftmap.js): an endless strip of biomes, seen through a
// window that steps on a square at a time. Each biome is a place of its own (shared/driftlooks.js), so the arena
// (public/js/scene.js) hands this the map and it keeps, for as long as that map is the Drift:
//
//   the ground   a square of the strip at a time. A step of the window builds the square that arrived and drops the
//                one that left, and leaves the dozen between alone (building them all took a tenth of a second);
//   the grade    the biome under the camera casts its colour on everything: the ambient light, and one sheet the
//                frame is multiplied by. Crossing from one biome to the next fades between the two;
//   the far wall which backdrop stands behind which stretch (render/backdrop.js SETS);
//   liquids      map.liquids: a volume you can see into, a surface that moves, a glow off slag and coolant;
//   the air      each biome's own particles (AIR), behind the ground, so rock hides them and open air shows them;
//   the Scour    the machine that takes the strip from behind (render/scourfx.js);
//   the lights   now and then a brownout, a flash of lightning, a swell in the slag: worked out from the server's
//                tick, so every pilot sees the same one at the same moment.
//
// createDriftFx({ scene, metal, client, queue, lane, PPM, DEPTH, base, quality, flat, deckFade }) -> fx
//   base       the finish every terrain finish is laid over (scene.js TERRAIN_FINISH)
//   quality    () => 1 at high graphics, less below; flat: () => true while minimal graphics are on
//   fx.stand(map)        the map is the Drift, or has stepped on: bring the ground up to it
//   fx.clear()           the map is not the Drift: everything of it goes
//   fx.ground            { destroy(), setVisible(v) }: the ground, as the arena holds any map's
//   fx.update(now, dt)   every frame, after the camera has moved
//   fx.overlay(g, px)    draw what goes over the action on graphics `g` (px: one screen pixel in world units)
//   fx.scour             where the Scour is this frame: { edge, hull } m (render/scourfx.js)
//   fx.lampK             what the map's lamps are multiplied by this frame (a brownout)
//   fx.setFlat()         minimal graphics went on or off
//
// On localhost, ?biome=<id> dresses every square as that biome (looks only: the strip itself is unchanged), and
// window.__drift.force(id | null) does the same from the console; __drift.grade(false) takes the colour sheet off.
import Phaser from 'phaser';
import { driftLook, lookFinishes, forceLook, forcedLook, DRIFT_LOOKS } from '/shared/driftlooks.js';
import { SQ, LIVE, driftSquares } from '/shared/driftmap.js';
import { TICK_RATE } from '/shared/constants.js';
import { clipPoly, finishJobs } from './terrain.js';
import { createScour } from './scourfx.js';
import { FX_TEX, FX_SIZE } from './fx.js';
import { hash2 } from './noise.js';
import { OPEN, HALL, WORKS, SHAFT } from './backdrop.js';
import { N, HALL_SLOT, SET_SLOT, BORE_SLOT } from '/shared/drift.js';
import { BIOME_FX } from './biomes/index.js';
import { reducedMotion } from '../ui/dom.js';

const AMBIENT = 0x343944;        // the arena's own ambient light (render/metal.js)
const SEAM = 0.25;               // squares either side of a border over which one biome's cast gives way to the next
const LOCAL = typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
if (LOCAL) forceLook(new URLSearchParams(location.search).get('biome'));

// What a liquid looks like, by kind. Water takes the colour its biome gives it (look.liquid); the rest are what they
// are wherever they stand. a: how much it hides what is in it; glow: how much it lights what is round it;
// wave: its swell, m; slow: how fast its surface moves against water's.
const LIQUIDS = {
  water:   { color: 0x2a6a7a, a: 0.42, glow: 0, wave: 0.06, slow: 1 },
  coolant: { color: 0x46deff, a: 0.4, glow: 0.7, wave: 0.04, slow: 0.7 },
  slag:    { color: 0xff6416, a: 0.88, glow: 1, wave: 0.035, slow: 0.3 },
  rot:     { color: 0x6f7a2c, a: 0.6, glow: 0.12, wave: 0.025, slow: 0.4 },
};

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

export function createDriftFx({ scene, metal, client, queue, lane, PPM, DEPTH, base, quality, flat, shake, cue, deckFade = null }) {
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

  function describe(m) {
    const b = m.bounds, k0 = m.drift.k0;
    const item = (s) => {
      let x0 = Infinity, x1 = -Infinity;
      for (const p of s.pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; }
      return {
        s, x0, x1, baked: !!(s.finish?.detail && s.finish.detail !== 'plate'),
        rim: x0 < b.x0 && x1 > b.x1,   // the frame over and under the whole window: each square gives it its own biome's finish
        sq: Math.max(k0, Math.min(k0 + LIVE - 1, s.sq ?? Math.floor((x0 + x1) / 2 / SQ))),
      };
    };
    const solids = m.solids.filter((s) => s.pts && !s.bulkhead && !s.sensor);
    return { solids: solids.filter((s) => !s.oneWay).map(item), decks: solids.filter((s) => s.oneWay).map(item), decor: (m.decor || []).filter((s) => s.pts).map(item) };
  }

  // What square k is built from: { solid, decks (drawn apart: they thin out, render/deckfade.js), decor } as calls for metal.terrainGroup, and a signature of the ground in
  // it (how much of each finish, and where its weight lies), which is the same however the pieces were cut.
  function plan(k) {
    const k0 = map.drift.k0, span = [k === k0 ? -1e6 : k * SQ, k === k0 + LIVE - 1 ? 1e6 : (k + 1) * SQ];
    const rimFinish = lookAt(k).frame.finish;
    let sig = '';
    const calls = (items, opts) => {
      const groups = new Map();
      for (const it of items) {
        if (it.baked ? it.sq !== k : !(it.x1 >= span[0] - 0.01 && it.x0 <= span[1] + 0.01)) continue;
        const f = it.rim ? rimFinish : it.s.finish || base, key = keyOf(f);
        let G = groups.get(key);
        if (!G) groups.set(key, G = { polys: [], whole: [], finish: { ...base, ...f }, a: 0, mx: 0, my: 0 });
        if (it.baked) { G.polys.push(it.s); G.a += it.s.pts.length; G.mx += it.x0; G.my += it.x1; continue; }
        G.whole.push(it.s.pts);
        if (!(it.x1 > span[0] && it.x0 < span[1])) continue;   // (it only touches the square: there for `beyond`)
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
        if (!G.polys.length) continue;
        sig += key + Math.round(G.a * 20) + ',' + Math.round(G.mx * 20) + ',' + Math.round(G.my * 20) + ';';
        const whole = G.whole;
        out.push({ polys: G.polys, finish: G.finish, opts: { ...opts, span, beyond: (x, y) => { if (x >= span[0] && x <= span[1]) return false; for (const p of whole) if (inPoly(p, x, y)) return true; return false; } } });
      }
      return out;
    };
    const decor = calls(desc.decor, { trim: false, cell: 2 });
    sig += '|';
    const solid = calls(desc.solids, {});
    sig += '|';
    const decks = calls(desc.decks, {});
    return { solid, decks, decor, sig };
  }

  function dropSquare(k) {
    const e = sqs.get(k);
    if (!e) return;
    e.solid.destroy(); e.decks?.destroy(); e.decor?.destroy();
    sqs.delete(k);
  }
  function buildSquare(k, p = plan(k)) {
    dropSquare(k);
    const e = { sig: p.sig, decor: p.decor.length ? metal.terrainGroup(p.decor, DEPTH.terrain - 1) : null, solid: metal.terrainGroup(p.solid, DEPTH.terrain), decks: p.decks.length ? metal.terrainGroup(p.decks, DEPTH.terrain) : null };
    if (e.decks && deckFade) e.decks.object.fader = (x, y) => (deckFade.idle ? 1 : deckFade.alpha(x / PPM, y / PPM));
    if (!visible) { e.solid.setVisible(false); e.decks?.setVisible(false); e.decor?.setVisible(false); }
    sqs.set(k, e);
  }

  // The tiles of the biomes about to arrive, and their far walls, sent to the bake queue while they are still two
  // squares out of the window.
  function bakeAhead(k) {
    const id = biomeId(k);
    if (queued.has(id) || !queue) return;
    queued.add(id);
    const l = driftLook(id), store = metal.store;
    queue.add(() => lookFinishes(l).flatMap(([where, f]) => finishJobs(store, { ...base, ...f }, where === 'cells.scaffold' ? { trim: false, cell: 2 } : {})), lane);
    queue.add(() => metal.backdropJobs(l.backdrop), lane);
  }

  function stand(m) {
    const key = m.id + ':' + m.drift.seed + ':' + m.drift.height + (m.drift.only ?? '') + ':' + (forcedLook() || '');
    if (key !== mapKey) { clearGround(); biomeIds.clear(); mapKey = key; }
    const fresh = !map || sqs.size === 0;
    map = m; desc = describe(m);
    const k0 = m.drift.k0, k1 = k0 + LIVE, t = performance.now();
    for (const k of [...sqs.keys()]) if (k < k0 || k >= k1) dropSquare(k);
    pending.length = 0;
    for (let k = k0; k < k1; k++) {
      const e = sqs.get(k);
      if (fresh) buildSquare(k);
      else if (!e) pending.push(k);
      else if (plan(k).sig !== e.sig) pending.push(k);
    }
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
    pending.length = 0;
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
  let surface = [];                // per liquid: whether its top is open (not another volume's underside)
  function surfaces() {
    const L = map.liquids || [];
    surface = L.map((l) => !L.some((o) => o !== l && o.y1 >= l.y0 - 0.01 && o.y0 < l.y0 - 0.01 && o.x0 < l.x1 - 0.01 && o.x1 > l.x0 + 0.01));
  }
  const colourOf = (l) => (l.kind === 'water' ? lookAt(l.sq ?? Math.floor((l.x0 + l.x1) / 2 / SQ)).liquid.color : (LIQUIDS[l.kind] || LIQUIDS.water).color);

  function drawLiquids(now, wv) {
    volume.clear(); shine.clear();
    const L = map.liquids || [], plain = flat(), t = still ? 0 : now / 1000, px = 1 / scene.cameras.main.zoom;
    const vx0 = wv.x / PPM - 1, vx1 = wv.right / PPM + 1, vy0 = wv.y / PPM - 3, vy1 = wv.bottom / PPM + 1, midX = wv.centerX / PPM, midY = wv.centerY / PPM;
    let lit = 0;
    const want = plain ? 0 : quality() < 1 ? 1 : 2;
    const best = [];   // the glowing surfaces nearest the middle of the view
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      if (l.x1 < vx0 || l.x0 > vx1 || l.y1 < vy0 || l.y0 > vy1 || l.x1 < scour.hull) continue;
      const K = LIQUIDS[l.kind] || LIQUIDS.water, color = colourOf(l), x0 = Math.max(l.x0, vx0, scour.hull), x1 = Math.min(l.x1, vx1);
      const glow = K.glow * (l.kind === 'slag' ? 1 + 0.5 * ev.swell : 1);
      const body = K.glow > 0.5 ? mix(color, 0x000000, 0.25) : mix(color, 0x000000, 0.45);
      volume.fillStyle(plain ? color : body, plain ? 0.5 : K.a);
      if (!surface[i] || plain) { volume.fillRect(x0 * PPM, l.y0 * PPM, (x1 - x0) * PPM, (l.y1 - l.y0) * PPM); continue; }
      // the swell, as a function of where it is in the world: two neighbours' surfaces meet
      const wave = (x) => l.y0 + K.wave * (Math.sin(x * 1.3 + t * 1.7 * K.slow) + 0.6 * Math.sin(x * 2.9 - t * 2.3 * K.slow));
      const step = 0.75, xs = Math.floor(x0 / step) * step;
      volume.beginPath(); volume.moveTo(x0 * PPM, l.y1 * PPM);
      for (let x = xs; x < x1 + step; x += step) { const xx = Math.max(x0, Math.min(x1, x)); volume.lineTo(xx * PPM, wave(xx) * PPM); }
      volume.lineTo(x1 * PPM, l.y1 * PPM); volume.closePath(); volume.fillPath();
      // the lit skin just under the surface, and the line of the surface itself
      volume.fillStyle(mix(color, 0xffffff, 0.15), K.a * 0.35).fillRect(x0 * PPM, (l.y0 + K.wave * 1.6) * PPM, (x1 - x0) * PPM, Math.min(0.35, l.y1 - l.y0) * PPM);
      const top = glow > 0.4 ? shine : volume;
      top.lineStyle(Math.max(2 * px, 0.07 * PPM), mix(color, 0xffffff, glow > 0.4 ? 0.55 : 0.5), glow > 0.4 ? 0.9 : 0.7);
      top.beginPath();
      for (let x = xs, first = true; x < x1 + step; x += step, first = false) { const xx = Math.max(x0, Math.min(x1, x)); if (first) top.moveTo(xx * PPM, wave(xx) * PPM); else top.lineTo(xx * PPM, wave(xx) * PPM); }
      top.strokePath();
      if (glow > 0.05) {
        // heat or light standing off it: three bands, each wider and fainter
        for (const [h, a] of [[0.35, 0.16], [0.9, 0.08], [1.9, 0.04]]) shine.fillStyle(color, a * glow).fillRect(x0 * PPM, (l.y0 - h) * PPM, (x1 - x0) * PPM, h * PPM);
        if (l.kind === 'slag') shine.fillStyle(0xffd070, 0.1 + 0.12 * ev.swell).fillRect(x0 * PPM, l.y0 * PPM, (x1 - x0) * PPM, Math.min(0.5, l.y1 - l.y0) * PPM);
        const lx = Math.max(l.x0 + 0.5, Math.min(l.x1 - 0.5, midX)), d = Math.abs(lx - midX) + Math.abs(l.y0 - midY);
        best.push({ d, x: lx, y: l.y0 - 0.5, color, glow });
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
    scene, metal, client, PPM, DEPTH, quality, flat, still: () => still, cue, shake,
    map: () => map, view: () => scene.cameras.main.worldView, hull: () => scour.hull, part,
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
    clear() {
      if (!map) return;
      for (const o of own.values()) o?.destroy?.();
      own.clear(); ownHere = [];
      clearGround(); scour.clear(); map = null; desc = null; mapKey = '';
      volume.clear(); shine.clear(); sheet.setVisible(false);
      for (const g of liquidLights) g.setVisible(false);
      metal.setBackdropZones(null);
      metal.setBackdropFollow(null);
      if (ambientNow !== AMBIENT) metal.setAmbient(ambientNow = AMBIENT);
      fx.lampK = 1;
    },
    setFlat() {
      const plain = flat();
      for (const k in air) { air[k].setVisible(!plain); if (plain) air[k].killAll?.(); }
      scour.setVisible(!plain); shine.setVisible(!plain);
      if (map) metal.setBackdropZones(plain ? null : zoneAt);
      for (const [id, o] of own) o?.setVisible?.(!plain && ownHere.includes(id));
    },
    // a biome's own event, sim.emit({ t: 'biome', b: its id, k: what, x, y, ... }) (scene.js onFx)
    event(ev) { if (map && !flat()) own.get(ev.b)?.event?.(ev); },
    update(now, dt) {
      if (!map) return;
      if (pending.length) buildSquare(pending.shift());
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
      drawAir(dt, wv);
      if (!plain) for (const id of ownHere) own.get(id)?.update?.(now, dt);
    },
    overlay,
    destroy() {
      fx.clear(); clearGround();
      for (const k in air) air[k].destroy();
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
    state: () => ({ squares: [...sqs.keys()], pending: [...pending], biome: [here.ida, here.idb, here.t], ev: { ...ev }, gate: gate && gate.x0, clock: clockSecs, leaving: leaving && { oy: leaving.h.object.oy, alpha: leaving.h.object.alpha } }),
  };
  if (LOCAL) window.__drift = debug;
  return fx;
}
