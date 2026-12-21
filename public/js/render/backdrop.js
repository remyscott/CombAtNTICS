// Procedural industrial backdrop: a far wall of dark plates, a nearer lattice
// of girders, and a few dim lamps hanging off the girders. Both layers are lit
// by the same lights and shader as the foreground (so explosions light the
// wall) and scroll with slight parallax. Endless: cells are generated from a
// hash for whatever the camera can see.
//
// A map of several places (the Drift's biomes) gives each its own far wall (SETS): setZones() says which stands
// behind which stretch of the world; one wall ends and the next begins at an upright line between two cells.

import { hash2 } from './noise.js';
import { bakeTileSteps, bakePartSteps, bakeEmissive, bakeSkyTile } from './textures.js';
import { MetalQuads } from './quads.js';

const TILE_PX = 192;
const BLEND_M = 9;               // m either side of a border over which one far wall gives way to the next

// A far wall can follow the ground in front of it: backdrop({ follow: { at(x, y) } }), where at(x, y), in metres,
// says what the map is there as bits: OPEN (open ground, not rock), and a place, HALL (one of its wide open halls),
// WORKS (a structure laid into it) or SHAFT (a bore cut through it). Each cell of the frame asks about the spot it
// stands behind when the camera is on it (both layers keep their parallax, so that is where the two line up), and
// stands there what belongs: the biome's own frame, lamps and features in a hall, a bay of steel girders behind laid-in
// works, a liner running the height of a shaft, and bare wall behind plain rock and tunnels.
export const OPEN = 1, HALL = 2, WORKS = 4, SHAFT = 8;

const DEFAULTS = {
  depth: -100,
  cell: 6,              // metres per backdrop cell
  wallParallax: 0.8,
  girderParallax: 0.9,
  // The backdrop must stay well below the action in brightness and
  // contrast: dark tint, little rust, low parallax-distance detail.
  wallTint: 0xb4bccc,
  girderTint: 0x6a7280,
  lamps: 6,             // max simultaneously lit lamps
  lampColors: [0xffb866, 0xffb866, 0x9fd4ff],
  lampIntensity: 0.9,
  seed: 5
};

const byDistance = (a, b) => a.d - b.d;

const HW = 0.42;                 // half width of a girder (m)
const LAMP_W = 1.0, LAMP_H = 0.2;
const LAMP_SHAPE = [{ t: 'poly', pts: [[-LAMP_W / 2, 0], [LAMP_W / 2, 0], [LAMP_W / 2, LAMP_H], [-LAMP_W / 2, LAMP_H]] }];

/**
 * Every plate the backdrop is built from, as store frame specs { key, make, opts } (render/store.js): the far
 * wall's tiles, the girders, the lamps. Baked once a session; public/js/warm.js bakes them ahead of time.
 */
export function backdropPlates(optsIn, texPPM) {
  const o = Object.assign({}, DEFAULTS, optsIn || {});
  const ppmTile = TILE_PX / o.cell, seed = o.seed, c = o.cell, mid = c / 2, hw = HW;
  const tag = seed + '|' + c;
  const rusts = [0, 0, 0.02, 0.04, 0.07, 0.1];
  const walls = rusts.map((rust, i) => ({
    key: 'bd-wall|' + tag + '|' + i, opts: { extrude: 2, px: TILE_PX * TILE_PX },
    make: () => bakeTileSteps({ metal: 'wall', rust, seed: seed * 13 + i * 5 + 1 }, TILE_PX, ppmTile, { vents: true })
  }));
  const clip = { minX: 0, minY: 0, maxX: c, maxY: c, maxDepth: 0.5 * ppmTile };
  const colShape = { t: 'poly', pts: [[mid - hw, -2], [mid + hw, -2], [mid + hw, c + 2], [mid - hw, c + 2]] };
  const beamShape = { t: 'poly', pts: [[-2, mid - hw], [c + 2, mid - hw], [c + 2, mid + hw], [-2, mid + hw]] };
  const g = 0.95;
  const gusset = { t: 'poly', pts: [[mid - g, mid - g * 0.6], [mid - g * 0.6, mid - g], [mid + g * 0.6, mid - g], [mid + g, mid - g * 0.6], [mid + g, mid + g * 0.6], [mid + g * 0.6, mid + g], [mid - g * 0.6, mid + g], [mid - g, mid + g * 0.6]] };
  const fin = (s, rust) => ({ metal: 'dark', rust: rust * 0.5, detail: 'plate', seed: seed * 17 + s });
  const girder = (name, shapes, f) => ({ key: 'bd-' + name + '|' + tag, opts: { extrude: 2, px: TILE_PX * TILE_PX }, make: () => bakePartSteps(shapes, f, ppmTile, clip) });
  const lampShape = [{ t: 'poly', pts: [[-LAMP_W / 2, 0], [LAMP_W / 2, 0], [LAMP_W / 2, LAMP_H], [-LAMP_W / 2, LAMP_H]] }];
  return {
    walls,
    cols: [girder('col0', [colShape], fin(1, 0.25)), girder('col1', [colShape], fin(2, 0.5))],
    beams: [girder('beam0', [beamShape], fin(3, 0.3)), girder('beam1', [beamShape], fin(4, 0.55))],
    cross: girder('cross', [colShape, beamShape, gusset], fin(5, 0.35)),
    lamps: o.lampColors.map((col, i) => ({ key: 'bd-lamp|' + seed + '|' + col + '|' + i + '|' + texPPM, opts: {}, make: () => bakeEmissive(lampShape, col, texPPM) }))
  };
}

// ---- the far walls of the Drift's biomes (shared/driftlooks.js `backdrop`) ----------------------------------------
// wall: the finish its tile is baked in. One tile, which repeats into itself on every side, so the wall has no joins;
// its wear is kept low, because a far wall is a quiet ground for what happens in front of it, and anything blotchy
// there shows its repeat. wallTint, structTint: what the two layers are multiplied by (a far wall stays far darker
// than the ground in front of it, so pale materials get dark tints). frame: what stands where the girders would
// (FRAMES; none: the girders themselves), a column every colEvery cells and a beam on the lamps' rows. Every wall
// but the sky has beams: they are what the lamps hang from and what the features are fixed to. feat: something
// fixed to a beam (FEATS: it hangs from it or stands on it) in runs of a few cells, featOdds of the cells in a run.
// sky: open sky over a skyline, the wall only under it.
export const SETS = {
  rootmats:    { wall: { metal: 'concrete', rust: 0.2, moss: 0.25 }, wallTint: 0x6c7468, structTint: 0x6a6456, frame: 'timber', colEvery: 5, beams: true, feat: 'roots', featOdds: 0.75 },
  foundry:     null,   // the plate wall and girders every other map has
  hulks:       { wall: { metal: 'corrugated', rust: 0.3 }, wallTint: 0x5c5a58, colEvery: 3, beams: true },
  cisterns:    { wall: { metal: 'brick', tint: 0x4a5e60, rust: 0.2, moss: 0.2, grow: 'slime' }, wallTint: 0x8a9c9c, structTint: 0x7c7c72, frame: 'pipes', colEvery: 3, beams: true },
  crystalwall: { wall: { metal: 'basalt', rust: 0.1 }, wallTint: 0x645e7c, structTint: 0x5a5074, frame: 'ledge', colEvery: 0, beams: true },   // (no crystals: every one in front of it is a hazard)
  furnaces:    { wall: { metal: 'basalt', rust: 0.15, moss: 0.15, grow: 'soot' }, wallTint: 0x8c7468, colEvery: 5, beams: true },
  icecolumns:  { wall: { metal: 'panel', tint: 0xc4d2dc, rust: 0.15, moss: 0.25, grow: 'frost' }, wallTint: 0x3e4c5c, structTint: 0x5c7890, frame: 'ice', colEvery: 3, beams: true },
  gills:       { wall: { metal: 'fungus', rust: 0.15 }, wallTint: 0x4c4454, structTint: 0x5e5664, frame: 'cords', colEvery: 0, beams: true, feat: 'brackets', featOdds: 0.7 },
  concourse:   { wall: { metal: 'tile', tint: 0xb9c2b0, rust: 0.25, moss: 0.15, grow: 'soot' }, wallTint: 0x56564c, structTint: 0x74605a, frame: 'pilasters', colEvery: 4, beams: true },
  tankfarm:    { wall: { metal: 'panel', rust: 0.1 }, wallTint: 0x3a4248, structTint: 0x6a747c, frame: 'pipes', colEvery: 0, beams: true, feat: 'tank', featOdds: 0.6 },
  sky:         { wall: { metal: 'rock', tint: 0x9a8a66, rust: 0.2, moss: 0.2 }, wallTint: 0x6a6458, structTint: 0x6a5c48, frame: 'timber', sky: true, colEvery: 0 },
  strata:      { wall: { metal: 'rock', tint: 0x9a7a5c, rust: 0.25 }, wallTint: 0x74685c, structTint: 0x6a5c4c, frame: 'timber', colEvery: 4, beams: true },
};
// A far wall's tile, calmed: its colours drawn in towards their average and its relief pressed flatter, so a fine
// pattern (small tiles, brick, corrugation) is a texture at the back of the scene and not a field of noise.
const CALM = 0.5, FLAT = 0.45;
function* calmed(steps) {
  const t = yield* steps, d = t.diffuse, n = t.normal, px = d.length / 4;
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  r /= px; g /= px; b /= px;
  for (let i = 0; i < d.length; i += 4) {
    d[i] += (r - d[i]) * CALM; d[i + 1] += (g - d[i + 1]) * CALM; d[i + 2] += (b - d[i + 2]) * CALM;
    n[i] += (128 - n[i]) * FLAT; n[i + 1] += (128 - n[i + 1]) * FLAT;
  }
  return t;
}
const SKY_BANDS = 4;
const box = (x0, y0, x1, y1, finish) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...(finish && { finish }) });
const WOOD = { metal: 'wood', rust: 0.5, detail: 'plain' }, ZINC = { metal: 'galvanised', rust: 0.3, detail: 'plain' }, COPPER = { metal: 'copper', rust: 0.5, detail: 'plain' };
// What stands in place of the girders, in one cell of c metres (drawn past its edges, so runs of them join):
// { col, beam, cross } as [shapes, finish].
const FRAMES = {
  // pit props: a post and a cap beam, a wedge under the beam where they meet
  timber: (c, m) => ({
    col: [[box(m - 0.26, -2, m + 0.26, c + 2)], WOOD], beam: [[box(-2, m - 0.2, c + 2, m + 0.2)], WOOD],
    cross: [[box(m - 0.26, -2, m + 0.26, c + 2), box(-2, m - 0.2, c + 2, m + 0.2), { t: 'poly', pts: [[m + 0.26, m + 0.2], [m + 1.1, m + 0.2], [m + 0.26, m + 1.1]] }, { t: 'poly', pts: [[m - 0.26, m + 0.2], [m - 0.26, m + 1.1], [m - 1.1, m + 0.2]] }], WOOD],
  }),
  // a copper main beside a thinner zinc line, flanged; one zinc line across; a valve body where they cross
  pipes: (c, m) => {
    const col = [box(m - 0.62, -2, m - 0.3, c + 2, COPPER), box(m - 0.72, m - 0.9, m - 0.2, m - 0.72, COPPER), box(m + 0.3, -2, m + 0.5, c + 2)], beam = [box(-2, m - 0.14, c + 2, m + 0.14), box(1.2, m - 0.22, 1.4, m + 0.22)];
    const g = 0.5, valve = { t: 'poly', pts: [[m - g, m - g * 0.5], [m - g * 0.5, m - g], [m + g * 0.5, m - g], [m + g, m - g * 0.5], [m + g, m + g * 0.5], [m + g * 0.5, m + g], [m - g * 0.5, m + g], [m - g, m + g * 0.5]], finish: COPPER };
    return { col: [col, ZINC], beam: [beam, ZINC], cross: [[...col, ...beam, valve], ZINC] };
  },
  // a column of ice from roof to floor, waisted; a frosted coolant line across
  ice: (c, m) => ({ col: [[{ t: 'poly', pts: [[m - 0.9, -2], [m + 0.8, -2], [m + 1.05, c * 0.4], [m + 0.75, c + 2], [m - 0.8, c + 2], [m - 1.1, c * 0.6]] }], { metal: 'ice', detail: 'plain' }], beam: [[box(-2, m - 0.12, c + 2, m + 0.12)], ZINC] }),
  // a brick pier against the tiled wall, a brick string course across it
  pilasters: (c, m) => ({ col: [[box(m - 0.7, -2, m + 0.7, c + 2)], { metal: 'brick', rust: 0.5, detail: 'plain' }], beam: [[box(-2, m - 0.24, c + 2, m + 0.24)], { metal: 'brick', rust: 0.5, detail: 'plain' }] }),
  // a ledge of the wall's own basalt, for crystals to stand on
  ledge: (c, m) => ({ beam: [[box(-2, m - 0.3, c + 2, m + 0.3)], { metal: 'basalt', rust: 0.2, detail: 'plain' }] }),
  // a thick cord of mycelium strung across
  cords: (c, m) => ({ beam: [[box(-2, m - 0.18, c + 2, m + 0.18)], { metal: 'fungus', rust: 0.3, detail: 'plain' }] }),
};
// Something fixed to the beam that crosses its cell at height m, drawn in that cell with the beam: [shapes, finish].
// It keeps inside the cell (a plate is cut at its cell's edge, and a thing cut off flat reads as a mistake).
const FEATS = {
  // roots let down from the cap beam, of differing lengths
  roots: (c, m) => [[[0.8, 1.5, 0.2], [1.6, 2.5, 0.26], [2.7, 1.8, 0.16], [3.5, 2.6, 0.3], [4.4, 1.2, 0.18], [5.2, 2.1, 0.22]].map(([x, len, w]) => ({ t: 'poly', pts: [[x - w, m + 0.15], [x + w, m + 0.15], [x + w * 0.3 + 0.12, m + 0.15 + len], [x - w * 0.3 + 0.12, m + 0.15 + len]] })), { metal: 'wood', rust: 0.7, detail: 'plain' }],
  // crystals grown from one spot on the ledge, fanned
  shards: (c, m) => [[[-1.1, 1.3], [-0.4, 2.1], [0.25, 2.5], [0.9, 1.8], [1.5, 1.1]].map(([dx, len], i) => { const a = dx * 0.55, w = 0.3 + 0.07 * (i % 2), ux = Math.sin(a), uy = -Math.cos(a), bx = m + dx * 0.5, by = m - 0.25; return { t: 'poly', pts: [[bx - uy * w, by + ux * w], [bx + ux * len * 0.8 - uy * w, by + uy * len * 0.8 + ux * w], [bx + ux * len, by + uy * len], [bx + ux * len * 0.8 + uy * w, by + uy * len * 0.8 - ux * w], [bx + uy * w, by - ux * w]].reverse() }; }), { metal: 'crystal', detail: 'plain' }],
  // bracket fungi sitting along the cord, one beside another
  brackets: (c, m) => [[[1.3, 0.9], [3.1, 1.25], [4.8, 0.8]].map(([x, r]) => { const y = m - 0.1; return { t: 'poly', pts: [[x - r, y], [x - r * 0.7, y - r * 0.32], [x, y - r * 0.45], [x + r * 0.7, y - r * 0.32], [x + r, y], [x + r * 0.5, y + r * 0.16], [x - r * 0.5, y + r * 0.16]] }; }), { metal: 'fungus', detail: 'plain' }],
  // a tank standing on the pipe run on two short legs, a warning band round it, a line down into the run
  tank: (c, m) => { const b = m - 0.5, t = 0.35; return [[{ t: 'poly', pts: [[m - 1.5, t + 0.4], [m - 1.1, t], [m + 1.1, t], [m + 1.5, t + 0.4], [m + 1.5, b - 0.4], [m + 1.1, b], [m - 1.1, b], [m - 1.5, b - 0.4]] }, box(m - 1.5, t + 0.75, m + 1.5, t + 1.05, { metal: 'hazard', rust: 0.3, detail: 'plain' }), box(m - 1.1, b, m - 0.9, m, ZINC), box(m + 0.9, b, m + 1.1, m, ZINC)], { metal: 'painted', tint: 0x8a98a4, rust: 0.2, detail: 'plain' }]; },
};

/**
 * The plates of one of SETS, as store frame specs (see backdropPlates): { walls, cols, beams, cross, feats, sky }.
 * Sets that share a frame or a feature share its plates. null: no such set (or the plain wall, which has its own).
 */
export function backdropSetPlates(id, optsIn) {
  const S = SETS[id];
  if (!S) return null;
  const o = Object.assign({}, DEFAULTS, optsIn || {}), c = o.cell, ppmTile = TILE_PX / c, m = c / 2;
  const opts = { extrude: 2, px: TILE_PX * TILE_PX };
  const clip = { minX: 0, minY: 0, maxX: c, maxY: c, maxDepth: 0.5 * ppmTile };
  const part = (name, [shapes, finish]) => ({ key: 'bds2-' + name + '|' + c, opts, make: () => bakePartSteps(shapes, { ...finish, seed: 7 }, ppmTile, clip) });
  const walls = [{ key: 'bds-wall2|' + id + '|' + c, opts, make: () => calmed(bakeTileSteps({ ...S.wall, seed: 47 }, TILE_PX, ppmTile)) }];
  const F = S.frame ? FRAMES[S.frame](c, m) : null;
  return {
    walls,
    cols: F?.col ? [part(S.frame + '-col', F.col)] : [], beams: F?.beam ? [part(S.frame + '-beam', F.beam)] : [], cross: F?.cross ? part(S.frame + '-cross', F.cross) : null,
    feats: S.feat ? [part('feat-' + S.feat, FEATS[S.feat](c, m))] : [],
    sky: S.sky ? Array.from({ length: SKY_BANDS + 1 }, (_, i) => ({ key: 'bds-sky|' + (i - 1) + '|' + TILE_PX, opts, make: () => bakeSkyTile(TILE_PX, i - 1, 5) })) : [],
  };
}
const platesList = (p) => [...p.walls, ...p.cols, ...p.beams, ...(p.cross ? [p.cross] : []), ...p.feats, ...p.sky];

export class Backdrop {
  constructor(mr, opts = {}) {
    this.mr = mr;
    const o = this.opts = Object.assign({}, DEFAULTS, opts);
    const follow = this.follow = o.follow || null;

    const scene = mr.scene;
    const C = this.cellPx = o.cell * mr.ppm;
    const seed = o.seed;
    const plates = backdropPlates(o, mr.texPPM);
    const get = (p) => mr.store.frame(p.key, p.make, p.opts);

    // ---- far wall
    const wallFrames = plates.walls.map(get);
    const wall = this.wall = new MetalQuads(scene);
    wall.parallax = o.wallParallax;
    wall.tint = o.wallTint;
    wall.setDepth(o.depth);
    wall.generator = (layer, x0, y0, x1, y1) => {
      const cx0 = Math.floor(x0 / C), cx1 = Math.floor(x1 / C);
      const cy0 = Math.floor(y0 / C), cy1 = Math.floor(y1 / C);
      if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4000) return;
      const p = o.wallParallax, BLEND = BLEND_M * mr.ppm;
      // one cell of set S (and its zone z), at alpha aL..aR across it (1, 1: plain)
      const put = (S, z, cx, cy, aL = 1, aR = 1) => {
        let frame, tint;
        if (S === base) { frame = wallFrames[Math.floor(hash2(cx, cy, seed) * wallFrames.length)]; tint = undefined; }
        else {
          // open sky: the skyline's row, the bands over it (each darker than the one below), the wall under it
          const up = S.sky.length && z?.horizon != null ? Math.floor((z.horizon * p + this._halfH * (1 - p)) / C) - cy : -1;
          if (up >= 0) { frame = S.sky[Math.min(SKY_BANDS, up)]; tint = 0xffffff; } else { frame = S.walls[0]; tint = S.wallTint; }
        }
        if (aL >= 1 && aR >= 1) layer.emitRect(frame, cx * C, cy * C, C, C, tint);
        else layer.emitRectFade(frame, cx * C, cy * C, C, C, tint, aL, aR);
      };
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          if (!this.zones) { put(base, null, cx, cy); continue; }
          // Near a border the wall behind gives way to the next one over BLEND m, not at a line: the one on the left is
          // laid whole and the one on the right over it, fading in. The border steps a little from row to row, as one
          // wall's plating ends and the next one's begins.
          const wl = this._worldX(cx * C, p), wr = this._worldX((cx + 1) * C, p);
          const zl = this.zones(wl - BLEND), zr = this.zones(wr + BLEND);
          if ((zl?.id ?? null) === (zr?.id ?? null)) { const S = this._setAt(cx, cy, p); put(S, this._zone, cx, cy); continue; }
          const s = this._seam(wl - BLEND, wr + BLEND) + (hash2(Math.round(this._seamAt / mr.ppm), cy, seed + 31) - 0.5) * BLEND * 0.7;
          const a = (x) => { const t = Math.max(0, Math.min(1, (x - s + BLEND) / (2 * BLEND))); return t * t * (3 - 2 * t); };
          const L = this._set(zl), R = this._set(zr), aL = a(wl), aR = a(wr);
          if (aL < 1) put(L, zl, cx, cy);
          if (aR > 0) put(R, zr, cx, cy, aL, aR);
        }
      }
    };
    scene.add.existing(wall);
    // The wall every map has, as a set like the biomes' (SETS).
    const base = this.base = { walls: wallFrames, cols: null, beams: null, cross: null, feats: [], sky: [], colEvery: 4, beams3: true, featOdds: 0, wallTint: o.wallTint, structTint: o.girderTint, own: false };
    this.zones = null;        // (world x, px) -> { id, lamps, horizon } | null: which of SETS stands behind there
    this.sets = new Map();    // SETS id -> its frames, once every plate of it is baked
    this._loading = new Map();   // SETS id -> the bakes it still waits for
    this._zone = null;        // the zone _setAt last looked up
    this._halfW = this._halfH = 0;
    this._lampFrames = new Map();   // colour -> the lit bar of a lamp in it

    // ---- girders
    const hw = HW, lampW = LAMP_W, lampH = LAMP_H;
    const colFrames = plates.cols.map(get);
    const beamFrames = plates.beams.map(get);
    const crossFrame = get(plates.cross);
    const lampFrames = plates.lamps.map(get);
    const lampWpx = (lampW + 6 / mr.texPPM) * mr.ppm, lampHpx = (lampH + 6 / mr.texPPM) * mr.ppm;

    this.colEvery = 4;
    this.beamEvery = 3;
    // What the map is behind frame cell (cx, cy), dy metres lower (see `follow`); everything, with nothing to follow.
    const mPx = 1 / mr.ppm, gp = o.girderParallax;
    const spot = this.spotAt = follow
      ? (cx, cy, dy = 0) => follow.at((((cx + 0.5) * C - this._halfW * (1 - gp)) / gp) * mPx, (((cy + 0.5) * C - this._halfH * (1 - gp)) / gp) * mPx + dy)
      : () => OPEN | HALL;
    const girders = this.girders = new MetalQuads(scene);
    girders.parallax = o.girderParallax;
    girders.tint = o.girderTint;
    girders.setDepth(o.depth + 1);
    girders.generator = (layer, x0, y0, x1, y1) => {
      const cx0 = Math.floor(x0 / C), cx1 = Math.floor(x1 / C);
      const cy0 = Math.floor(y0 / C), cy1 = Math.floor(y1 / C);
      if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4000) return;
      for (let cy = cy0; cy <= cy1; cy++) {
        const row = this.isBeam(cy);
        for (let cx = cx0; cx <= cx1; cx++) {
          const at = spot(cx, cy), X = cx * C, Y = cy * C, v = hash2(cx, cy, seed + 9) < 0.5 ? 0 : 1;
          if (follow && !(at & (HALL | WORKS | SHAFT))) continue;   // plain rock and tunnels: the bare wall
          if (follow && !(at & HALL)) {
            // laid-in works: a bay of what the place is framed in (steel girders, in its own cast, where it names nothing
            // else), closer set than any hall's frame. A shaft: its liner, every cell.
            const col = at & SHAFT ? true : (cx & 1) === 0, beam = at & WORKS ? row || ((cy % 3) + 3) % 3 === 1 : false;
            if (!beam && !col) continue;
            const S = this.zones ? this._setAt(cx, cy, o.girderParallax) : base, own = S !== base && S.own, tint = S === base ? undefined : S.structTint;
            if (!own) layer.emitRect(beam && col ? crossFrame : beam ? beamFrames[v] : colFrames[v], X, Y, C, C, tint);
            else if (beam && col && S.cross) layer.emitRect(S.cross, X, Y, C, C, tint);
            else { if (beam && S.beams.length) layer.emitRect(S.beams[0], X, Y, C, C, tint); if (col && S.cols.length) layer.emitRect(S.cols[0], X, Y, C, C, tint); }
            continue;
          }
          const S = this.zones ? this._setAt(cx, cy, o.girderParallax) : base;
          const own = S !== base && S.own;   // it has a frame of its own in place of the girders (which may leave columns or beams out)
          // where one far wall gives way to the next, a post stands, so one frame ends at it and the next begins
          const seam = this.zones && (this.zones(this._worldX(X, gp))?.id ?? null) !== (this.zones(this._worldX(X + C, gp))?.id ?? null);
          const beam = row && S.beams3 && (!own || S.beams.length > 0), col = (seam || (S.colEvery > 0 && ((cx % S.colEvery) + S.colEvery) % S.colEvery === 0)) && (!own || S.cols.length > 0);
          const tint = S === base ? undefined : S.structTint;
          const lamp = row && !S.sky.length && spot(cx, cy, 1.5) & OPEN ? this.lampAt(cx, cy) : -1;   // (no lamp hangs in an open sky, or behind rock)
          if (beam || col) {
            if (!own) layer.emitRect(beam && col ? crossFrame : beam ? beamFrames[v] : colFrames[v], X, Y, C, C, tint);
            else if (beam && col && S.cross) layer.emitRect(S.cross, X, Y, C, C, tint);
            else {   // (a frame with no crossing piece of its own: the beam runs on behind the column)
              if (beam) layer.emitRect(S.beams[0], X, Y, C, C, tint);
              if (col) layer.emitRect(S.cols[0], X, Y, C, C, tint);
            }
            // a feature is fixed to the beam, never under a lamp or on a column: in runs of four cells or so, or
            // (following the ground) wherever it is open both sides of the beam, so all of the thing is seen
            if (beam && !col && lamp < 0 && S.feats.length && hash2(cx, cy, seed + 77) < S.featOdds && (follow ? spot(cx, cy, -2.2) & spot(cx, cy, 2.2) & OPEN : hash2(Math.floor(cx / 4), cy, seed + 78) < 0.55)) layer.emitRect(S.feats[0], X, Y, C, C, tint);
          }
          if (lamp >= 0) {
            const z = S === base ? null : this._zone, lf = z?.lamps?.length ? this._lampFrames.get(z.lamps[lamp % z.lamps.length]) : lampFrames[lamp];
            if (lf) layer.emitRect(lf, X + C / 2 - lampWpx / 2, Y + C / 2 + hw * mr.ppm, lampWpx, lampHpx, 0xffffff);
          }
        }
      }
    };
    scene.add.existing(girders);

    this.lampY = C / 2 + (hw + lampH) * mr.ppm;
    this.pool = [];
    this._found = [];       // update()'s lamps in view, nearest first
    this._foundPool = [];   // its entries, kept from frame to frame
    this.setLampCount(o.lamps);
  }

  /** Which far wall stands behind which stretch of the world: fn(world x, px) -> { id (of SETS), lamps: [colours], horizon (world y px, a sky's skyline) } or null (the plain wall). null: the plain wall everywhere. */
  setZones(fn) { this.zones = fn || null; return this; }

  /** The bakes set `id` still needs, as store jobs (to queue ahead of its coming into view); none if it is ready. */
  jobsFor(id) {
    const p = backdropSetPlates(id, this.opts);
    return p ? platesList(p).map((pl) => this.mr.store.frameJob(pl.key, pl.make, pl.opts)).filter(Boolean) : [];
  }

  // The set behind cell (cx, cy) of a layer with parallax p (the plain wall until its own is baked), its zone left
  // in this._zone. A layer point L is behind world point (L - half a view * (1 - p)) / p when the camera is on it;
  // a cell takes the wall behind its middle, so one wall ends and the next begins at a plain upright line, as a
  // sector's wall does (cells dealt out between the two read as noise).
  _setAt(cx, cy, p) {
    return this._set(this._zone = this.zones(this._worldX((cx + 0.5) * this.cellPx, p)));
  }
  // The world x (px) behind layer x L of a layer with parallax p, when the camera is on it.
  _worldX(L, p) { return (L - this._halfW * (1 - p)) / p; }
  // Where, between world x a and b (px), one zone gives way to the next (to a tenth of a metre); left in this._seamAt too.
  _seam(a, b) {
    const left = this.zones(a)?.id ?? null, eps = 0.1 * this.mr.ppm;
    while (b - a > eps) { const m = (a + b) / 2; if ((this.zones(m)?.id ?? null) === left) a = m; else b = m; }
    return (this._seamAt = (a + b) / 2);
  }
  // The set of zone z (the plain wall until its own is baked).
  _set(z) {
    if (!z || !SETS[z.id]) return this.base;
    const S = this.sets.get(z.id);
    if (S) return S;
    if (!this._loading.has(z.id)) this._loading.set(z.id, null);
    return this.base;
  }

  // A few milliseconds a frame on the sets that came into view unbaked (the arena queues them well ahead, so this is
  // the exception); a set whose plates are all there is made ready.
  _loadSets() {
    const store = this.mr.store, end = performance.now() + 2;
    for (const [id, jobs] of this._loading) {
      const p = backdropSetPlates(id, this.opts), list = platesList(p);
      const left = (jobs || list.map((pl) => store.frameJob(pl.key, pl.make, pl.opts))).filter((j) => j && !j.done);
      while (left.length && performance.now() < end) { if (left[0].step()) left.shift(); }
      if (left.length) { this._loading.set(id, left); return; }
      const get = (pl) => store.frames.get(pl.key), D = SETS[id];
      this.sets.set(id, {
        walls: p.walls.map(get), cols: p.cols.map(get), beams: p.beams.map(get), cross: p.cross ? get(p.cross) : null, feats: p.feats.map(get), sky: p.sky.map(get),
        colEvery: D.colEvery || 0, beams3: !!D.beams, featOdds: D.featOdds || 0, wallTint: D.wallTint, structTint: D.structTint ?? this.opts.girderTint, own: !!D.frame,
      });
      this._loading.delete(id);
    }
  }

  isCol(cx) { return ((cx % this.colEvery) + this.colEvery) % this.colEvery === 0; }
  isBeam(cy) { return ((cy % this.beamEvery) + this.beamEvery) % this.beamEvery === 0; }

  /** Lamp colour index for a beam cell, or -1. */
  lampAt(cx, cy) {
    if (cx & 1 || this.isCol(cx)) return -1;
    const h = hash2(cx, cy, this.opts.seed + 41);
    if (h < 0.42) return -1;
    return Math.floor(((h - 0.42) / 0.58) * this.opts.lampColors.length * 0.999);
  }

  setLampCount(n) {
    const o = this.opts;
    while (this.pool.length > n) this.pool.pop().destroy();
    while (this.pool.length < n) {
      const gl = this.mr.glow(0xffffff, 1.7, { light: true, intensity: o.lampIntensity, depth: o.depth + 2, lightRadius: 9.5, core: false });
      gl.setVisible(false);
      this.pool.push(gl);
    }
  }

  update() {
    const cam = this.mr.camera;
    const p = this.opts.girderParallax;
    const C = this.cellPx;
    const wv = cam.worldView;
    this._halfW = wv.width / 2; this._halfH = wv.height / 2;
    if (this._loading.size) this._loadSets();
    // layer = world - scroll * (1 - p)
    const ox = cam.scrollX * (1 - p), oy = cam.scrollY * (1 - p);
    const margin = 6 * this.mr.ppm;
    const x0 = wv.x - ox - margin, x1 = wv.right - ox + margin;
    const y0 = wv.y - oy - margin, y1 = wv.bottom - oy + margin;
    const midX = wv.centerX - ox, midY = wv.centerY - oy;
    const found = this._found, spare = this._foundPool;
    let n = 0;
    const cx0 = Math.floor(x0 / C), cx1 = Math.floor(x1 / C);
    const cy0 = Math.floor(y0 / C), cy1 = Math.floor(y1 / C);
    if ((cx1 - cx0) * (cy1 - cy0) < 4000) {
      for (let cy = cy0; cy <= cy1; cy++) {
        if (!this.isBeam(cy)) continue;
        for (let cx = cx0; cx <= cx1; cx++) {
          const lamp = this.lampAt(cx, cy);
          if (lamp < 0 || (this.spotAt(cx, cy, 1.5) & (OPEN | HALL)) !== (OPEN | HALL)) continue;
          const lx = cx * C + C / 2, ly = cy * C + this.lampY;
          const f = spare[n] || (spare[n] = { lx: 0, ly: 0, lamp: 0, d: 0, color: 0 });
          f.lx = lx; f.ly = ly; f.lamp = lamp;
          // its colour: the zone's own lamps where there is one (and the lit bar drawn for it, baked on first sight)
          const S = this.zones ? this._setAt(cx, cy, p) : this.base;
          if (S.sky.length) continue;
          const z = S !== this.base ? this._zone : null;
          f.color = z?.lamps?.length ? z.lamps[lamp % z.lamps.length] : this.opts.lampColors[lamp];
          const color = f.color;
          if (z && !this._lampFrames.has(color)) this._lampFrames.set(color, this.mr.store.frame('bd-lampc|' + color + '|' + this.mr.texPPM, () => bakeEmissive(LAMP_SHAPE, color, this.mr.texPPM), {}));
          f.d = (lx - midX) * (lx - midX) + (ly - midY) * (ly - midY);
          found[n++] = f;
        }
      }
    }
    found.length = n;
    found.sort(byDistance);
    for (let i = 0; i < this.pool.length; i++) {
      const gl = this.pool[i], f = found[i];
      if (!f) { gl.setVisible(false); continue; }
      gl.setVisible(true);
      gl.setColor(f.color);
      gl.setPosition(f.lx + ox, f.ly + oy);
    }
  }

  destroy() {
    this.setLampCount(0);
    this.wall.destroy();
    this.girders.destroy();
  }
}
