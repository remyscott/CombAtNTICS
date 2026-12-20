// The Scour: the boring machine that takes the Drift from behind (shared/driftmap.js scourEdge, scourHull). It is as
// tall as the strip and creeps along it, so what it has passed is not a patch of ground gone orange but the machine's
// own body. From ahead of it, back:
//
//   the ground to come   cracks that open and heat as it nears, dust shaken off the ceilings, marching chevrons
//   the cutters          drums turning along its edge, white hot where there is rock to cut, idle in open air
//   the mouth            SCOUR_MOUTH deep and dark, the rubble going back through it: a mech caught in here is still seen
//   the hull             plate, ribs, running lamps, conveyors taking the spoil away; solid, and over everything
//
// The machine is one thing wherever it is. What changes with the biome is the heat of its edge (look.scour) and what
// comes off the cut and out of its vents (SPOIL).
//
// createScour({ scene, metal, client, PPM, DEPTH, base, quality, flat, shake, lookAt, biomeId }) -> scour
//   scour.stand(map) / clear()        the map it is in, or none
//   scour.update(dt, wv, still)       every frame (wv: the camera's world view, px; still: reduced motion)
//   scour.overlay(g, px)              what is drawn over the action: the chevrons, the line of its edge
//   scour.setVisible(v)               with the ground's: off in minimal graphics, where overlay() draws all of it
//   scour.edge, scour.hull            where they are this frame, m
//   scour.shiver(x, id)               px a loose thing at x m is shaken off its place
import { SQ, SCOUR_MOUTH, scourEdge } from '/shared/driftmap.js';
import { ROCK } from '/shared/drift.js';
import { FX_TEX } from './fx.js';
import { finishJobs } from './terrain.js';
import { hash2 } from './noise.js';
import { mix } from './flat.js';

const CELL = SQ / 14;
const SOLID = { 1: 1, 3: 1, 7: 1, 8: 1, 9: 1, 11: 1, 12: 1 };   // the strip's cells there is something of to cut
const DRUM_R = 1.75, DRUM_EVERY = 3.5, PICKS = 11;              // the cutters, picks and all, m
const FEED_R = 1.15;                                            // the rollers behind, in the gaps between them
const SPIN = 2.4;                                               // rad/s
const AHEAD = 5;                                                // m of ground that feels it coming
const HULL_LEN = 96;                                            // m: further than anyone can see behind its face
const DECK_EVERY = 21, DECK_AT = 12.2, BELT_H = 2.1;            // the conveyors along the hull, m
const LAMP_EVERY = 7;
const RIM = 6;                                                  // m of frame over and under the strip
const REEL = Math.PI * 2;

// What each biome's ground gives off: the dust of the cut, and what its vents blow.
const SPOIL = {
  mossrock: [0x8a8272, 0xb8bcb0], works: [0x7a5548, 0x4a4542], reef: [0x8a5a3c, 0x9a8a7c], sump: [0x5f6f68, 0xa8c4bc],
  geode: [0x8f78b8, 0xb9a8d8], slagfall: [0x4c4442, 0x5a4a42], coldstore: [0xdcecf6, 0xeef6fb], mycelium: [0x9a8478, 0x7fd8b4],
  undercity: [0x8a7468, 0x9a948c], reactor: [0xb4bac0, 0xc8e4ec], daylight: [0x9c8660, 0xc8c0ac], drywash: [0xc8a06a, 0xd8b684],
};

const poly = (pts, finish) => ({ t: 'poly', pts, ...(finish && { finish }) });
const at = (r, a) => [r * Math.cos(a), r * Math.sin(a)];
const ring = (r, n, a0 = 0) => Array.from({ length: n }, (_, i) => at(r, a0 + (i / n) * REEL));

// ---- the parts, as shapes ------------------------------------------------------------------------------------------
const STEEL = { metal: 'steel', rust: 0.3, detail: 'plain' };
const CARBIDE = { metal: 'tungsten', rust: 0.05, detail: 'blade' };
const IRON = { metal: 'tungsten', rust: 0.45, detail: 'plate' };
// A pick, hooked the way the drum turns (clockwise).
const pick = (a, r0, r1, w) => [at(r0, a - w), at(r1, a + w * 0.55), at(r1 * 0.985, a + w * 0.95), at(r0, a + w)];
const PARTS = [
  { key: 'scour|drum', finish: IRON, shapes: [
    ...Array.from({ length: PICKS }, (_, i) => poly(pick((i / PICKS) * REEL, DRUM_R * 0.74, DRUM_R, 0.17), CARBIDE)),
    poly(ring(DRUM_R * 0.8, 22), IRON),
    ...Array.from({ length: PICKS }, (_, i) => ({ t: 'circle', r: 0.1, x: at(DRUM_R * 0.67, ((i + 0.5) / PICKS) * REEL)[0], y: at(DRUM_R * 0.67, ((i + 0.5) / PICKS) * REEL)[1], finish: STEEL })),
    poly(ring(DRUM_R * 0.42, 6), { metal: 'hazard', rust: 0.5, detail: 'plain' }),
    { t: 'circle', r: DRUM_R * 0.24, finish: STEEL },
  ] },
  { key: 'scour|feed', finish: IRON, shapes: [
    ...Array.from({ length: 7 }, (_, i) => { const a = (i / 7) * REEL; return poly([at(FEED_R * 0.6, a - 0.2), at(FEED_R, a - 0.09), at(FEED_R, a + 0.09), at(FEED_R * 0.6, a + 0.2)], STEEL); }),
    poly(ring(FEED_R * 0.72, 16), IRON),
    { t: 'circle', r: FEED_R * 0.26, finish: STEEL },
  ] },
  // the arm that carries a drum: from its hub (the origin) back into the hull
  { key: 'scour|arm', finish: STEEL, shapes: [
    poly([[-2.9, -0.42], [0, -0.24], [0, 0.24], [-2.9, 0.42]], { metal: 'painted', tint: 0xa8481c, rust: 0.4, detail: 'plain' }),
    { t: 'circle', r: 0.36, finish: STEEL }, { t: 'circle', r: 0.17, finish: { metal: 'brass', rust: 0.2, detail: 'dome' } },
  ] },
];
const TIPS = { key: 'scour|tips', shapes: Array.from({ length: PICKS }, (_, i) => poly(pick((i / PICKS) * REEL, DRUM_R * 0.9, DRUM_R, 0.15))) };
const LAMP = { key: 'scour|lamp', shapes: [{ t: 'circle', r: 0.16 }] };

// The hull's plates: long ago painted the orange of everything that digs.
const PAINT = { metal: 'painted', tint: 0x9c4218, rust: 0.45 };
const BODY = { metal: 'tungsten', rust: 0.5 };
const RIB = { metal: 'steel', rust: 0.45 };
const HAZARD = { metal: 'hazard', rust: 0.35 };
const FINISHES = [PAINT, BODY, RIB, HAZARD];

/** What the machine is made of that `store` does not hold yet, as store jobs (public/js/warm.js, and stand() below). */
export function scourJobs(store, base) {
  return [...PARTS.map((p) => store.textureJob(p.key, p.shapes, p.finish)), ...FINISHES.flatMap((f) => finishJobs(store, { ...base, ...f }))].filter(Boolean);
}

// The hull from its face (x = 0) back, for a strip H metres high.
function hullCalls(base, H) {
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const T = -6, B = H + 6, ribs = [], lips = [], bands = [];
  for (let x = -9.4; x > -HULL_LEN; x -= 12) ribs.push(box(x - 1, T, x, B));
  for (let y = DECK_AT; y < H; y += DECK_EVERY) lips.push(box(-HULL_LEN, y - 0.5, -2.6, y), box(-HULL_LEN, y + BELT_H, -2.6, y + BELT_H + 0.6));
  for (let y = DECK_AT - DECK_EVERY / 2 + 1; y < B; y += DECK_EVERY) bands.push(box(-8.6, y - 0.35, -1.3, y + 0.35));
  const call = (polys, finish, opts = {}) => ({ polys, finish: { ...base, ...finish }, opts });
  return [
    call([box(-HULL_LEN, T, -8, B)], BODY),
    call([box(-9, T, -0.9, B)], PAINT),
    call(ribs, RIB), call(bands, RIB), call(lips, RIB),
    call([box(-1.3, T, 0, B)], HAZARD),
  ];
}

export function createScour({ scene, metal, client, queue, lane, PPM, DEPTH, base, quality, flat, shake, lookAt, biomeId }) {
  const D_HULL = DEPTH.core + 8;             // over every mech and liquid, under the rounds that strike it
  let map = null, H = 0, hull = null, visible = true, t = 0, warmed = false;
  const shade = scene.add.graphics().setDepth(DEPTH.terrain + 3);                                   // the cracks, and the dark of the mouth
  const heat = scene.add.graphics().setDepth(DEPTH.prop - 1).setBlendMode('ADD');                    // where it bites
  const belts = scene.add.graphics().setDepth(D_HULL + 0.2);                                         // the conveyors, set into the hull
  const drums = [], lamps = [], signs = [];  // pools: the ones in view are in use
  const lights = [], floods = [];
  let hot = new Map();                       // drum number -> how hot it is, 0..1
  const scour = { edge: -Infinity, hull: -Infinity, stand, clear, update, overlay, setVisible, shiver, destroy };

  // ---- what flies off it ---------------------------------------------------------------------------------------
  const part = (tex, cfg, depth) => scene.add.particles(0, 0, tex, { emitting: false, ...cfg }).setDepth(depth);
  const SHEET4 = ['f0', 'f1', 'f2', 'f3'];
  const swell = (peak) => ({ onEmit: () => 0, onUpdate: (p, k, u) => peak * Math.sin(Math.PI * u) });
  const sparks = part(FX_TEX.ember, { speedX: { min: 20, max: 380 }, speedY: { min: -220, max: 260 }, gravityY: 700, lifespan: { min: 260, max: 800 }, scale: { start: 0.62, end: 0 }, alpha: { start: 1, end: 0 }, tint: [0xfff0c8, 0xffb050, 0xff6a1e], blendMode: 'ADD' }, DEPTH.core + 7);
  const chips = part(FX_TEX.ember, { speedX: { min: -190, max: -30 }, speedY: { min: -60, max: 110 }, gravityY: 300, lifespan: { min: 500, max: 900 }, scale: { start: 0.7, end: 0.4 }, alpha: { start: 1, end: 0.7 } }, DEPTH.prop - 0.7);
  const dust = part(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedX: { min: -14, max: 34 }, speedY: { min: -16, max: 20 }, lifespan: { min: 900, max: 1900 }, scale: { start: 0.5, end: 2.1 }, alpha: swell(0.42) }, DEPTH.prop - 0.6);
  const grit = part(FX_TEX.ember, { speedX: { min: -8, max: 8 }, speedY: { min: 20, max: 80 }, gravityY: 420, lifespan: { min: 500, max: 1100 }, scale: { min: 0.16, max: 0.34 }, alpha: { start: 1, end: 0.3 } }, DEPTH.prop - 0.7);
  const vent = part(FX_TEX.puff, { frame: SHEET4, rotate: { min: 0, max: 360 }, speedX: { min: -30, max: 10 }, speedY: { min: -90, max: -40 }, lifespan: { min: 1200, max: 2200 }, scale: { start: 0.3, end: 1.9 }, alpha: swell(0.3) }, D_HULL + 0.4);
  const flying = [sparks, chips, dust, grit, vent];
  sparks.maxAliveParticles = 80; chips.maxAliveParticles = 40; dust.maxAliveParticles = 26; grit.maxAliveParticles = 40; vent.maxAliveParticles = 14;
  const acc = { sparks: 0, chips: 0, dust: 0, grit: 0, vent: 0 };
  let spoilOf = '';

  // ---- the machine ---------------------------------------------------------------------------------------------
  function stand(m) {
    const h = m.bounds.y1 - m.bounds.y0;
    map = m;
    if (!warmed && queue) { warmed = true; queue.add(() => scourJobs(metal.store, base), lane); }
    if (hull && h === H) return;
    hull?.destroy(); H = h; hot = new Map();
    hull = metal.terrainGroup(hullCalls(base, H), D_HULL);
    hull.setVisible(false);
  }
  function clear() {
    hull?.destroy(); hull = null; map = null;
    scour.edge = scour.hull = -Infinity;
    rest();
  }
  // Nothing of it is in view.
  function rest() {
    shade.clear(); heat.clear(); belts.clear();
    hull?.setVisible(false);
    for (const d of drums) show(d, false);
    for (const l of lamps) l.setVisible(false);
    for (const s of signs) s.setVisible(false);
    for (const l of [...lights, ...floods]) l.setVisible(false);
  }
  const show = (d, v) => { d.drum.setVisible(v); d.tips.setVisible(v); d.feed.setVisible(v); d.arm.setVisible(v); };
  function setVisible(v) { visible = v; if (!v) { rest(); for (const p of flying) p.killAll?.(); } }

  function drumAt(i) {
    if (drums[i]) return drums[i];
    for (const p of PARTS) if (!metal.hasTexture(p.key)) metal.texture(p.key, p.shapes, p.finish);
    return drums[i] = {
      feed: metal.sprite('scour|feed').setDepth(DEPTH.prop - 4), drum: metal.sprite('scour|drum').setDepth(DEPTH.prop - 3),
      tips: metal.emissive(TIPS.key, TIPS.shapes, 0xffffff).setDepth(DEPTH.prop - 2.9), arm: metal.sprite('scour|arm').setDepth(DEPTH.prop - 2),
    };
  }

  // (over and under the strip is the rock of its frame)
  // (the rock itself as it is now: rounded at its corners, and dug where it has been; the built cells by their cell)
  const rockAt = (x, y) => {
    if (y < 0 || y >= H) return true;
    const c = map.drift.strip.cell(Math.floor(x / CELL), Math.floor(y / CELL));
    return c === ROCK && map.drift.solidAt ? map.drift.solidAt(x, y) : !!SOLID[c];
  };

  function update(dt, wv, still) {
    if (!map) return;
    const E = scourEdge(map, client.serverTick || 0), F = E - SCOUR_MOUTH;
    scour.edge = E; scour.hull = F; calm = still;
    const x0 = wv.x / PPM, x1 = wv.right / PPM, y0 = wv.y / PPM, y1 = wv.bottom / PPM;
    if (!visible || flat() || E + AHEAD + 2 < x0 || F - HULL_LEN > x1) { if (hull?.object.visible) rest(); shade.clear(); heat.clear(); return; }
    if (!still) t += Math.min(dt, 0.1);
    const q = quality() < 1 ? 0.5 : 1, look = lookAt(Math.floor(E / SQ)), color = look.scour.color, white = mix(color, 0xfff0c8, 0.6);
    const id = biomeId(Math.floor(E / SQ)), spoil = SPOIL[id] || SPOIL.mossrock;
    if (id !== spoilOf) {
      spoilOf = id;
      chips.setParticleTint?.(spoil[0]); dust.setParticleTint?.(spoil[0]); grit.setParticleTint?.(mix(spoil[0], 0xffffff, 0.15)); vent.setParticleTint?.(spoil[1]);
    }
    // rock standing along the edge, half a cell at a time: what there is to cut
    const step = CELL / 2, j0 = Math.floor(Math.max(y0 - 3, -RIM) / step), j1 = Math.ceil(Math.min(y1 + 3, H + RIM) / step), bite = [];
    for (let j = j0; j < j1; j++) if (rockAt(E + 0.35, (j + 0.5) * step)) bite.push(j);

    // ---- the ground about to go: it cracks, and the cracks heat
    shade.clear(); heat.clear();
    const cx0 = Math.floor((E - 0.5) / CELL), cx1 = Math.floor((E + AHEAD) / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cy = Math.floor(Math.max(0, y0) / CELL); cy <= Math.min(y1, H - 0.1) / CELL; cy++) {
      const gx = (cx + 0.5) * CELL, near = 1 - (gx - E) / AHEAD;
      if (near <= 0 || !rockAt(gx, (cy + 0.5) * CELL) || hash2(cx, cy, 5) > 0.35 + near * 0.6) continue;
      const k = Math.min(1, near), pts = [];
      let x = cx * CELL, y = (cy + 0.15 + 0.7 * hash2(cx, cy, 11)) * CELL;
      for (let i = 0; i <= 4; i++) { pts.push(x, y); x += CELL / 4; y = Math.min((cy + 0.95) * CELL, Math.max((cy + 0.05) * CELL, y + (hash2(cx * 5 + i, cy, 13) - 0.5) * 0.9)); }
      const draw = (g, w, c, a) => { g.lineStyle(w * PPM, c, a).beginPath(); for (let i = 0; i < pts.length; i += 2) { if (pts[i] < E - 0.6) continue; if (i === 0 || pts[i - 2] < E - 0.6) g.moveTo(pts[i] * PPM, pts[i + 1] * PPM); else g.lineTo(pts[i] * PPM, pts[i + 1] * PPM); } g.strokePath(); };
      draw(shade, 0.03 + 0.07 * k * k, 0x060505, 0.75 * k);
      if (k > 0.55) draw(heat, 0.035, color, (k - 0.55) * 1.8);
    }

    // ---- the mouth: the ground goes dark between the cutters and the hull
    const top = Math.max(y0 - 1, -7) * PPM, h = Math.min(y1 + 1, H + 7) * PPM - top, N = 10;
    for (let i = 0; i < N; i++) {
      const a = E - 0.35 - (i / N) * (SCOUR_MOUTH - 0.35), w = (SCOUR_MOUTH - 0.35) / N;
      shade.fillStyle(mix(0x1a0d08, 0x050404, i / N), Math.min(1, 0.62 + i * 0.06)).fillRect((a - w) * PPM, top, w * PPM + 1, h);
    }
    // where it bites: the rock face glows, hottest where a drum stands proudest into it and dark between two drums
    const FINE = 8, sh = step / FINE;
    for (const j of bite) for (let v = 0; v < FINE; v++) {
      const y = j * step + v * sh, off = Math.abs((((y + sh / 2) / DRUM_EVERY) % 1 + 1) % 1 - 0.5) * 2;   // 0 at a drum's middle, 1 between two
      const k = (1 - off) ** 1.5 * (0.75 + 0.25 * hash2(j * FINE + v, Math.floor(t * 12), 17)), Y = y * PPM, hh = sh * PPM + 0.5, back = E - off * off * 0.7;
      if (k < 0.03) continue;
      heat.fillStyle(color, 0.2 * k).fillRect((back - 0.2) * PPM, Y, (0.6 + 0.9 * k) * PPM, hh);
      heat.fillStyle(color, 0.55 * k).fillRect((back - 0.1) * PPM, Y, (0.15 + 0.4 * k) * PPM, hh);
      heat.fillStyle(white, Math.min(1, 1.3 * k)).fillRect((back - 0.05) * PPM, Y, (0.04 + 0.13 * k) * PPM, hh);
    }

    // ---- the cutters
    let n = 0;
    const i0 = Math.floor((Math.max(y0, -RIM) - DRUM_R) / DRUM_EVERY), i1 = Math.floor((Math.min(y1, H + RIM) + DRUM_R) / DRUM_EVERY);
    for (let i = i0; i <= i1; i++) {
      const y = (i + 0.5) * DRUM_EVERY, d = drumAt(n++);
      let rock = 0;
      for (const j of bite) if (Math.abs((j + 0.5) * step - y) < DRUM_EVERY / 2) rock++;
      const want = Math.min(1, (rock * step) / (DRUM_EVERY * 0.5)), was = hot.get(i) ?? want, k = was + (want - was) * Math.min(1, dt * 1.2);
      hot.set(i, k);
      // (it labours in the rock: a shiver, and a little slower)
      const jig = still ? 0 : want * 0.025 * Math.sin(t * 61 + i * 2), a = t * SPIN * (1 - 0.25 * k) + i * 1.31;
      show(d, true);
      d.drum.setPosition((E - DRUM_R + 0.08 + jig) * PPM, y * PPM).rotation = a;
      d.tips.setPosition(d.drum.x, d.drum.y).setTint(mix(color, white, k)).setAlpha(0.1 + 0.9 * k).rotation = a;
      d.arm.setPosition(d.drum.x, d.drum.y);
      d.feed.setPosition((F + 0.75) * PPM, (y + DRUM_EVERY / 2) * PPM).rotation = -t * SPIN * 1.5 + i * 0.7;
    }
    for (; n < drums.length; n++) show(drums[n], false);

    // ---- the hull
    hull.object.ox = F * PPM;
    hull.setVisible(F > x0 - 1);
    belts.clear();
    if (F > x0 - 1) drawBelts(x0, x1, y0, y1, F, spoil, color);
    let li = 0;
    for (let i = Math.floor(y0 / LAMP_EVERY); i <= y1 / LAMP_EVERY && F > x0 - 1; i++) {
      const y = (i + 0.25) * LAMP_EVERY;
      if (y < 0 || y > H) continue;
      const l = lamps[li] || (lamps[li] = metal.emissive(LAMP.key, LAMP.shapes, 0xffffff).setDepth(D_HULL + 0.3));
      li++;
      // a beat that runs down the machine, lamp by lamp
      const on = still ? 0.8 : Math.max(0.25, Math.cos(t * 2.6 - i * 0.8)) ** 2;
      l.setPosition((F - 1.9) * PPM, y * PPM).setTint(mix(0x3a1c04, 0xffb84a, on)).setVisible(true);
    }
    for (; li < lamps.length; li++) lamps[li].setVisible(false);
    drawSigns(y0, y1, F, x0);

    // ---- its light: on the cut nearest the middle of the view, and above and below
    const mid = (y0 + y1) / 2, best = [];
    for (const j of bite) { const y = (j + 0.5) * step; if (best.every((b) => Math.abs(b - y) > 7)) best.push(y); }
    best.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    const most = q < 1 ? 1 : 3;
    for (let i = 0; i < most; i++) {
      const l = lights[i] || (lights[i] = metal.glow(color, 5, { light: true, core: false, intensity: 1 }));
      if (best[i] === undefined || E < x0 - 4) { l.setVisible(false); continue; }
      l.setColor(color).setIntensity(still ? 0.8 : 0.7 + 0.3 * hash2(Math.floor(t * 18), i, 23)).setPosition((E + 0.5) * PPM, best[i] * PPM).setVisible(true);
    }
    for (let i = most; i < lights.length; i++) lights[i].setVisible(false);
    // and the work lights over its nearest conveyors, which light the hull itself
    for (let i = 0; i < 2; i++) {
      const l = floods[i] || (floods[i] = metal.glow(0xffd9a0, 11, { light: true, core: false, halo: 0.6, intensity: 1, depth: D_HULL + 0.5 }));
      const y = (Math.round((mid - DECK_AT) / DECK_EVERY - 0.5) + i) * DECK_EVERY + DECK_AT - 1.1;
      l.setPosition((F - 3.4) * PPM, y * PPM).setIntensity(0.9).setVisible(F > x0 - 2 && i < (q < 1 ? 1 : 2) && y > -2 && y < H);
    }

    if (!still && dt < 0.25 && !document.hidden) throwOff(dt, q, bite, step, E, F, y0, y1);
    // felt, close to
    const me = client.mech?.alive ? client.mech.x : NaN;
    if (!still && me - E < 9 && bite.length) shake?.(1.6 * (1 - Math.max(0, me - E) / 9));
  }

  // How far a loose thing at x (m) is shaken off its place this frame, px: the nearer the cutters, the more.
  let calm = true;
  function shiver(x, id) {
    const d = x - scour.edge;
    return calm || d > AHEAD || d < -SCOUR_MOUTH ? 0 : (1 - Math.max(0, d) / AHEAD) * 0.05 * PPM * Math.sin(t * 70 + id * 1.7);
  }

  // Conveyors along the hull: a lit slot, the belt, and what was cut going away on it.
  function drawBelts(x0, x1, y0, y1, F, spoil, color) {
    const from = Math.max(x0 - 1, F - HULL_LEN), to = Math.min(F - 2.6, x1 + 1);
    if (to <= from) return;
    for (let y = DECK_AT; y < H; y += DECK_EVERY) {
      if (y > y1 + 1 || y + BELT_H < y0 - 1) continue;
      const floor = y + BELT_H - 0.3;
      belts.fillStyle(0x0a0808, 1).fillRect(from * PPM, y * PPM, (to - from) * PPM, BELT_H * PPM);
      // lit by the cut at its mouth, dark further in
      for (let i = 0; i < 12; i++) { const b = to - i * 0.7, a = Math.max(from, b - 0.7); if (b > a) belts.fillStyle(color, 0.2 * (1 - i / 12) ** 2).fillRect(a * PPM, y * PPM, (b - a) * PPM, BELT_H * PPM); }
      belts.fillStyle(0x000000, 0.6).fillRect(from * PPM, y * PPM, (to - from) * PPM, 0.22 * PPM);
      // lumps, each with a number of its own that goes back with it
      const run = t * 1.9, gap = 0.62;
      for (let i = Math.floor((F - to - run) / gap); i <= (F - from - run) / gap; i++) {
        const x = F - (i * gap + run), r = 0.16 + 0.3 * hash2(i, y, 31), k = hash2(i, y, 37);
        if (x < from + 0.4 || x > to - 0.45) continue;
        const c = mix(mix(spoil[0], 0x000000, 0.45 + 0.3 * k), color, Math.max(0, 0.7 - (F - x) / 14) * k), pts = [];
        for (let v = 0; v < 6; v++) { const a = (v / 6) * REEL + k * 5, rr = r * (0.75 + 0.35 * hash2(i, v, 41)); pts.push({ x: (x + rr * Math.cos(a)) * PPM, y: (floor - r * 0.7 + rr * Math.sin(a) * 0.85) * PPM }); }
        belts.fillStyle(c, 1).fillPoints(pts, true);
      }
      belts.fillStyle(0x2a2724, 1).fillRect(from * PPM, floor * PPM, (to - from) * PPM, 0.3 * PPM);
      belts.fillStyle(0x55504a, 1);
      for (let i = Math.floor((F - to - run) / 0.9); i <= (F - from - run) / 0.9; i++) { const x = F - (i * 0.9 + run); if (x > from && x < to - 0.1) belts.fillRect(x * PPM, floor * PPM, 0.1 * PPM, 0.3 * PPM); }
    }
  }

  // Its name, stencilled up the hull.
  function drawSigns(y0, y1, F, x0) {
    let n = 0;
    for (let y = DECK_AT - 4.4; y < H && F > x0; y += DECK_EVERY) {
      if (y > y1 + 2 || y < y0 - 2) continue;
      const s = signs[n] || (signs[n] = scene.add.text(0, 0, 'SCOUR', { fontFamily: '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif', fontSize: Math.round(1.5 * PPM) + 'px', fontStyle: 'bold', color: '#e9dcc4', resolution: scene.game.__res || 1 }).setOrigin(0.5).setAlpha(0.5).setDepth(D_HULL + 0.1));
      n++;
      s.setPosition((F - 5) * PPM, y * PPM).setVisible(true);
    }
    for (; n < signs.length; n++) signs[n].setVisible(false);
  }

  function throwOff(dt, q, bite, step, E, F, y0, y1) {
    const some = (kind, rate, f) => { acc[kind] = Math.min(acc[kind] + rate * q * dt, 5); while (acc[kind] >= 1) { acc[kind]--; f(); } };
    const cut = Math.min(1, bite.length / 14), where = () => (bite[Math.floor(Math.random() * bite.length)] + Math.random()) * step * PPM;
    if (bite.length) {
      some('sparks', 90 * cut, () => sparks.emitParticleAt((E + 0.05) * PPM, where(), 1));
      some('chips', 34 * cut, () => chips.emitParticleAt((E - 0.1) * PPM, where(), 1));
      some('dust', 9 * cut, () => dust.emitParticleAt((E + Math.random() * 0.6) * PPM, where(), 1));
    }
    // dust and grit shaken from the ceilings it is coming for
    some('grit', 16, () => {
      const x = E + Math.random() * (AHEAD + 3), y = y0 + Math.random() * (y1 - y0), cy = Math.floor(y / CELL);
      if (rockAt(x, cy * CELL + 0.1) && !rockAt(x, (cy + 1) * CELL + 0.1)) for (let i = 0; i < 3; i++) grit.emitParticleAt((x + Math.random() * 0.5) * PPM, ((cy + 1) * CELL + 0.05) * PPM, 1);
    });
    some('vent', 2.6, () => {
      const k = Math.floor((y0 + Math.random() * (y1 - y0)) / DECK_EVERY);
      vent.emitParticleAt((F - 2.2) * PPM, (k * DECK_EVERY + DECK_AT - 0.6) * PPM, 1);
    });
  }

  // ---- over the action -------------------------------------------------------------------------------------------
  function overlay(g, px, still) {
    if (!map) return;
    const b = map.bounds, wv = scene.cameras.main.worldView, now = performance.now() / 1000, plain = flat();
    const e = scourEdge(map, client.serverTick || 0), ek = Math.floor(e / SQ), E = e * PPM, F = (e - SCOUR_MOUTH) * PPM;
    const y0 = Math.max((b.y0 - 20) * PPM, wv.y - 8), y1 = Math.min((b.y1 + 20) * PPM, wv.bottom + 8), h = y1 - y0;
    if (E < wv.x - 30 * PPM || h <= 0) return;   // (the condemned square can be in view before the machine is)
    const color = lookAt(ek).scour.color, white = mix(color, 0xfff0c8, 0.7);
    // chevrons thrown on the square being taken, marching the way the machine is going: get out, that way
    const sx1 = Math.min((ek + 1) * SQ * PPM, wv.right + 8), gapX = 3 * PPM, gapY = 5.5 * PPM, arm = 0.8 * PPM;
    if (sx1 > Math.max(E, wv.x)) {
      const march = still ? 0 : (now * 1.6 * PPM) % gapX, beat = still ? 0.5 : 0.5 + 0.5 * Math.sin(now * 4);
      g.lineStyle(Math.max(2 * px, 0.22 * PPM), color, 0.16 + 0.1 * beat);
      for (let cx = Math.floor((Math.max(E, wv.x) - march) / gapX) * gapX + march; cx < sx1 - arm * 0.5; cx += gapX) {
        if (cx < E + arm) continue;
        for (let cy = Math.floor(y0 / gapY) * gapY + gapY / 2; cy < y1; cy += gapY) {
          g.beginPath(); g.moveTo(cx - arm * 0.5, cy - arm); g.lineTo(cx + arm * 0.5, cy); g.lineTo(cx - arm * 0.5, cy + arm); g.strokePath();
        }
      }
    }
    if (E < wv.x - 2 * PPM) return;
    // the line itself: past this the cutters have you
    g.fillStyle(white, plain ? 0.95 : 0.4).fillRect(E - px, y0, Math.max(2 * px, 0.05 * PPM), h);
    if (!plain) return;
    // minimal graphics: the mouth, the cutters as rings, the hull as one dark slab
    g.fillStyle(color, 0.22).fillRect(Math.max(F, wv.x - 8), y0, E - Math.max(F, wv.x - 8), h);
    g.lineStyle(2 * px, color, 0.9);
    for (let i = Math.floor(y0 / PPM / DRUM_EVERY); (i + 0.5) * DRUM_EVERY < y1 / PPM + DRUM_R; i++) g.strokeCircle(E - DRUM_R * PPM, (i + 0.5) * DRUM_EVERY * PPM, DRUM_R * PPM);
    if (F > wv.x - 8) {
      g.fillStyle(0x1b1715, 1).fillRect(wv.x - 8, y0, F - wv.x + 8, h);
      g.fillStyle(0xffc040, 1).fillRect(F - 3 * px, y0, 3 * px, h);
    }
  }

  function destroy() {
    clear();
    for (const d of drums) { d.drum.destroy(); d.tips.destroy(); d.feed.destroy(); d.arm.destroy(); }
    for (const x of [...lamps, ...signs, ...lights, ...floods, ...flying, shade, heat, belts]) x.destroy();
  }
  return scour;
}
