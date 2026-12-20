// Static map geometry -> lit plate quads fed through the metal batch handler.
// Polygons are cut along a world grid so every grid cell is one plate tile;
// each cell picks a rust level from low-frequency noise, so rust drifts across
// the map. Outer polygon edges get a bevelled, worn trim strip.
//
// Every tile, trim and whole-baked solid comes from the renderer's store (render/store.js), so a map is baked
// once a session. terrainJobs() walks the same geometry without building anything and returns the bakes that
// are still missing, as jobs to run a step at a time (public/js/warm.js does, while the pilot is in the hangar).

import { fbm, hash2, clamp01 } from './noise.js';
import { bakeTileSteps, bakeTrim, bakeMossTrim, bakeDressTrim, METALS, DRESS } from './textures.js';
import { MetalQuads } from './quads.js';

const terrainFrame = (mr, key, make, extrude, px) => mr.store.frame(key, make, { atlas: 'terrain', extrude, px });

const RUST_LEVELS = 5;
const SEEDS = 2;
const MOSS_LEVELS = 3;   // none, some, thick

export function clipPoly(pts, x0, y0, x1, y1) {
  const planes = [
    [1, 0, x0], [-1, 0, -x1], [0, 1, y0], [0, -1, -y1]
  ];
  let out = pts;
  for (const [nx, ny, k] of planes) {
    const inp = out;
    out = [];
    if (!inp.length) break;
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length];
      const da = a[0] * nx + a[1] * ny - k, db = b[0] * nx + b[1] * ny - k;
      if (da >= 0) out.push(a);
      if ((da >= 0) !== (db >= 0)) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
  }
  return out;
}

// How far the next ground's rock runs back into this one at height y (m), never more than JOINT: long leans, and a
// step here and there.
const JOINT = 5;
const jointAt = (y, x) => 0.3 + (JOINT - 0.4) * clamp01((fbm(y * 0.16 + 2.7, x * 0.31, 41) - 0.5) * 1.7 + 0.5 + (hash2(y, x, 43) - 0.5) * 0.3);

// What of a convex piece lies to the right of the line from (xa, ya) down to (xb, yb).
function rightOf(pts, xa, ya, xb, yb) {
  const out = [], d = (p) => p[0] - (xa + ((xb - xa) * (p[1] - ya)) / (yb - ya));
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], da = d(a), db = d(b);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

function mossFrame(mr, seedIdx) {
  return terrainFrame(mr, 'mosstrim|' + seedIdx, () => bakeMossTrim(mr.texPPM, 3 + seedIdx * 17), 1);
}

// The strip that dresses a ledge: moss, or one of textures.js DRESS (grass, frost, icicles...).
function dressFrame(mr, kind, seedIdx) {
  if (kind === 'moss' || !DRESS[kind]) return mossFrame(mr, seedIdx);
  return terrainFrame(mr, 'dress|' + kind + '|' + seedIdx, () => bakeDressTrim(kind, mr.texPPM, 3 + seedIdx * 17), 1);
}

// Wood, concrete and the patterned stones only take grime from "rust": three steps of it are plenty.
const softFinish = (finish) => !!METALS[finish.metal]?.matte && finish.metal !== 'silicone';

// A patterned finish (METALS `surf`: the Drift's ground) runs on from tile to tile, so every tile of it wears the same
// along its edges, and a clean one has its wear held close to what was asked for.
const patterned = (finish) => !!METALS[finish.metal]?.surf;
const edgeOf = (finish) => (patterned(finish) ? { rust: Math.round(clamp01(finish.rust || 0) * 4) / 4, moss: finish.moss ? 0.34 : 0 } : null);
const spreadOf = (finish, spread) => (patterned(finish) ? spread * Math.min(1, 0.4 + clamp01(finish.rust || 0) * 2) : spread);

function insidePoly(pts, x, y) {
  let pos = 0, neg = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (c > 0) pos++; else if (c < 0) neg++;
  }
  return !(pos && neg);
}

function tileFrame(mr, finish, level, seedIdx, cellM, ppm, moss = 0) {
  // (what grows on it is part of the key only when it is not moss, so the tiles every older map baked keep their names)
  const grow = moss && finish.grow && finish.grow !== 'moss' ? finish.grow : null;
  const key = 'tile|' + finish.metal + '|' + finish.tint + '|' + level + '|' + seedIdx + '|' + cellM + '|' + ppm + '|' + moss + (grow ? '|' + grow : '');
  const edge = edgeOf(finish), size = Math.round(cellM * ppm);
  return terrainFrame(mr, edge ? key + '|e' + edge.rust + ',' + edge.moss : key, () => bakeTileSteps(
    { metal: finish.metal, tint: finish.tint, edge, rust: level / (RUST_LEVELS - 1), moss: moss * 0.34, grow, seed: (finish.seed || 3) * 31 + level * 7 + seedIdx * 101 + moss * 53 },
    size, ppm
  ), 2, size * size);
}

function trimFrame(mr, finish) {
  const key = 'trim|' + finish.metal + '|' + finish.tint + '|' + Math.round((finish.rust || 0) * 4);
  return terrainFrame(mr, key, () => bakeTrim(finish, mr.texPPM), 1);
}

/** A solid with its own non-plate look (spikes, grip...) or a circle: bake it whole. */
function addBakedSolid(mr, layer, shape, finish) {
  const PPM = mr.ppm;
  let minX = Infinity, minY = Infinity;
  if (shape.t === 'circle') { minX = (shape.x || 0) - shape.r; minY = (shape.y || 0) - shape.r; }
  else for (const p of shape.pts) { minX = Math.min(minX, p[0]); minY = Math.min(minY, p[1]); }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const local = shape.t === 'circle'
    ? { t: 'circle', r: shape.r, x: shape.r, y: shape.r }
    : { t: 'poly', pts: shape.pts.map((p) => [r3(p[0] - minX), r3(p[1] - minY)]) };
  const key = 'solid|' + JSON.stringify(local) + JSON.stringify(finish);
  const info = mr.store.texture(key, [local], finish);
  const w = info.width * info.scale, h = info.height * info.scale;
  const x = minX * PPM - info.originX * w, y = minY * PPM - info.originY * h;
  layer.addQuad(info.entry, [x, y, x, y + h, x + w, y + h, x + w, y], [0, 0, 0, 1, 1, 1, 1, 0], 0);
}

export function buildTerrain(mr, polysIn, finishIn, opts = {}) {
  const baseFinish = Object.assign({ metal: 'steel', rust: 0.35 }, finishIn || {});
  // Accept bare point arrays or shape objects ({ t:'poly', pts, finish?, sensor?, ... }).
  const solids = [];
  const baked = [];
  for (const p of polysIn || []) {
    if (!p) continue;
    if (Array.isArray(p)) { if (p.length >= 3) solids.push({ pts: p, finish: baseFinish }); continue; }
    if (p.sensor) continue;
    const f = p.finish ? Object.assign({}, baseFinish, p.finish) : baseFinish;
    if (p.t === 'circle' || (p.finish && p.finish.detail && p.finish.detail !== 'plate')) baked.push({ shape: p, finish: f });
    else if (p.pts && p.pts.length >= 3) solids.push({ pts: p.pts, finish: f });
  }
  // opts.span [x0, x1] (m): build only what lies between the two (one square of the Drift, on its own). Every
  // solid is cut to it, so squares built apart tile exactly, however the map happened to cut its rock this time.
  // opts.beyond(x, y): whether the same ground carries on at that point outside the span; where it does, the cut
  // gets no trim, so the seam between two squares stays closed.
  const span = opts.span || null, beyond = opts.beyond || null;
  if (span) {
    for (let i = solids.length - 1; i >= 0; i--) {
      const pts = clipPoly(solids[i].pts, span[0], -1e9, span[1], 1e9);
      if (pts.length >= 3) solids[i] = { pts, finish: solids[i].finish }; else solids.splice(i, 1);
    }
  }
  // opts.seams [y, ...] (m): level lines another group of the same ground carries on across; an edge on one gets no trim.
  const seams = opts.seams || null, onSeam = (a, b) => !!seams && Math.abs(a[1] - b[1]) < 1e-6 && seams.some((y) => Math.abs(a[1] - y) < 1e-6);
  const onCut = (a, b) => span && Math.abs(a[0] - b[0]) < 1e-6 && (Math.abs(a[0] - span[0]) < 1e-6 || Math.abs(a[0] - span[1]) < 1e-6);
  const polys = solids.map((s) => s.pts);
  const PPM = mr.ppm;
  const cellM = opts.cell || 4;
  // Plates are seen at 24..48 px/m in game; 48 px/m tiles (mipmapped) are plenty.
  const tilePPM = opts.texPPM || 48;
  const layer = opts.layer || new MetalQuads(mr.scene);
  const seed = (baseFinish.seed || 3) | 0;
  const spread = opts.rustSpread === undefined ? 1.1 : opts.rustSpread;

  const uv = new Array(8), pos = new Array(8);
  const deferred = []; // trims go on top of every plate
  const edgeCount = new Map();
  const ekey = (a, b) => {
    const ka = Math.round(a[0] * 100) + ',' + Math.round(a[1] * 100);
    const kb = Math.round(b[0] * 100) + ',' + Math.round(b[1] * 100);
    return ka < kb ? ka + '|' + kb : kb + '|' + ka;
  };
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const k = ekey(poly[i], poly[(i + 1) % poly.length]);
      edgeCount.set(k, (edgeCount.get(k) || 0) + 1);
    }
  }

  const plateFrame = (finish, seed, cx, cy) => {
    const r = clamp01(clamp01(finish.rust || 0) + (fbm(cx * 0.37 + 7.3, cy * 0.37 - 2.1, seed + 77) - 0.5) * spreadOf(finish, spread));
    // Wood and concrete only take grime from "rust": three steps of it are plenty (fewer tiles to bake).
    const level = softFinish(finish) ? Math.round(r * 2) * 2 : Math.round(r * (RUST_LEVELS - 1));
    // Moss drifts across the map the same way, where the finish asks for any.
    const mossy = finish.moss ? clamp01(finish.moss + (fbm(cx * 0.29 - 3.7, cy * 0.29 + 5.2, seed + 91) - 0.5) * 1.3) : 0;
    return tileFrame(mr, finish, level, Math.floor(hash2(cx, cy, seed) * SEEDS), cellM, tilePPM, Math.min(MOSS_LEVELS - 1, Math.floor(mossy * MOSS_LEVELS)));
  };
  const plate = (frame, piece, x0, y0) => {
    for (let i = 1; i + 1 < piece.length; i += 2) {
      const ring = [piece[0], piece[i], piece[i + 1], piece[Math.min(i + 2, piece.length - 1)]];
      for (let k = 0; k < 4; k++) {
        pos[k * 2] = ring[k][0] * PPM; pos[k * 2 + 1] = ring[k][1] * PPM;
        uv[k * 2] = (ring[k][0] - x0) / cellM; uv[k * 2 + 1] = (ring[k][1] - y0) / cellM;
      }
      layer.addQuad(frame, pos, uv, 0);
    }
  };
  // opts.weave { x, finish }: past x the ground is another rock. It runs back into this one along an uneven joint, so
  // two kinds of ground meet as beds of rock do and not along a ruled line.
  const weave = opts.weave || null;

  for (const solid of solids) {
    const poly = solid.pts, finish = solid.finish;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, area = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      area += p[0] * q[1] - q[0] * p[1];
    }

    // ---- plates
    const cx0 = Math.floor(minX / cellM), cx1 = Math.ceil(maxX / cellM);
    const cy0 = Math.floor(minY / cellM), cy1 = Math.ceil(maxY / cellM);
    for (let cy = cy0; cy < cy1; cy++) {
      for (let cx = cx0; cx < cx1; cx++) {
        const x0 = cx * cellM, y0 = cy * cellM;
        const piece = clipPoly(poly, x0, y0, x0 + cellM, y0 + cellM);
        if (piece.length < 3) continue;
        plate(plateFrame(finish, seed, cx, cy), piece, x0, y0);
        // the next ground's rock, let into this one along the joint
        if (!weave || x0 + cellM <= weave.x - JOINT || x0 >= weave.x) continue;
        let other = null;
        for (let y = y0; y < y0 + cellM; y++) {
          const bit = rightOf(clipPoly(piece, weave.x - JOINT, y, weave.x, y + 1), weave.x - jointAt(y, weave.x), y, weave.x - jointAt(y + 1, weave.x), y + 1);
          if (bit.length >= 3) plate(other ||= plateFrame(weave.finish, (weave.finish.seed || 3) | 0, cx, cy), bit, x0, y0);
        }
      }
    }

    // ---- edge trims
    if (opts.trim === false) continue;
    const trim = trimFrame(mr, finish);
    const widthM = (trim.heightPx - trim.edgePx) / mr.texPPM;
    const outM = trim.edgePx / mr.texPPM;
    const sign = area >= 0 ? 1 : -1;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (edgeCount.get(ekey(a, b)) > 1) continue; // seam shared with a neighbour
      if (onSeam(a, b)) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 1e-4) continue;
      const nx = (dy / len) * sign, ny = (-dx / len) * sign;
      // Texture +x must run along (-ny, nx) so that texture "up" is outward.
      const tx = -ny, ty = nx;
      const flip = dx * tx + dy * ty < 0;
      const p0 = flip ? b : a, p1 = flip ? a : b;
      const rot = Math.atan2(nx, -ny);
      // An edge along the span's cut is taken three quarters of a metre at a time (half a cell of the Drift's
      // grid), each piece trimmed only if nothing carries on beyond it.
      const cut = onCut(a, b);
      const segs = Math.max(1, Math.ceil(len / (cut ? 0.75 : cellM)));
      for (let sgm = 0; sgm < segs; sgm++) {
        const t0 = sgm / segs, t1 = (sgm + 1) / segs;
        const ax = p0[0] + (p1[0] - p0[0]) * t0, ay = p0[1] + (p1[1] - p0[1]) * t0;
        const bx = p0[0] + (p1[0] - p0[0]) * t1, by = p0[1] + (p1[1] - p0[1]) * t1;
        if (cut && beyond && beyond((ax + bx) / 2 + nx * 0.05, (ay + by) / 2 + ny * 0.05)) continue;
        pos[0] = (ax + nx * outM) * PPM; pos[1] = (ay + ny * outM) * PPM;         // TL
        pos[2] = (ax - nx * widthM) * PPM; pos[3] = (ay - ny * widthM) * PPM;     // BL
        pos[4] = (bx - nx * widthM) * PPM; pos[5] = (by - ny * widthM) * PPM;     // BR
        pos[6] = (bx + nx * outM) * PPM; pos[7] = (by + ny * outM) * PPM;         // TR
        uv[0] = 0.25; uv[1] = 0; uv[2] = 0.25; uv[3] = 1; uv[4] = 0.75; uv[5] = 1; uv[6] = 0.75; uv[7] = 0;
        deferred.push([trim, pos.slice(), uv.slice(), rot]);
      }
      // Moss along the tops of ledges (the outward normal points up; +y is down), in two-metre runs here and there;
      // or whatever else the finish dresses its ledges with (finish.top), and what hangs under them (finish.under).
      const dress = ny < -0.7 ? finish.top || ((finish.moss && (!finish.grow || finish.grow === 'moss')) ? 'moss' : null) : ny > 0.7 ? finish.under || null : null;
      if (dress) {
        const runs = Math.max(1, Math.round(len / 2));
        // how much of a ledge wears it: moss by how mossy the finish is, the rest over most of it
        const share = dress === 'moss' ? 0.28 + finish.moss * 0.5 : ny > 0 ? 0.5 : 0.62;
        for (let m = 0; m < runs; m++) {
          const t0 = m / runs, t1 = (m + 1) / runs;
          const ax = p0[0] + (p1[0] - p0[0]) * t0, ay = p0[1] + (p1[1] - p0[1]) * t0;
          const bx = p0[0] + (p1[0] - p0[0]) * t1, by = p0[1] + (p1[1] - p0[1]) * t1;
          if (fbm(ax * 0.21 + 1.3, ay * 0.33 - 4.1, seed + 95) > share) continue;
          const mf = dressFrame(mr, dress, Math.floor(hash2(Math.round(ax * 3), Math.round(ay * 3), seed) * 2));
          // Not where something else stands on the ledge (a hill on the floor): the moss would show through it.
          // What hangs needs its whole length clear.
          const mx = (ax + bx) / 2, my = (ay + by) / 2, reach = mf.edgePx / mr.texPPM;
          const blocked = (d) => polys.some((q) => q !== poly && insidePoly(q, mx + nx * d, my + ny * d)) || (beyond && beyond(mx + nx * d, my + ny * d));
          if (blocked(0.06) || (reach > 0.3 && (blocked(reach * 0.55) || blocked(reach)))) continue;
          const up = mf.edgePx / mr.texPPM, down = (mf.heightPx - mf.edgePx) / mr.texPPM;
          const u0 = Math.floor(hash2(Math.round(ax * 7), Math.round(ay * 5), seed + 3) * 2) * 0.5, u1 = u0 + Math.min(0.5, ((len / runs) / 4));
          const mp = [(ax + nx * up) * PPM, (ay + ny * up) * PPM, (ax - nx * down) * PPM, (ay - ny * down) * PPM,
            (bx - nx * down) * PPM, (by - ny * down) * PPM, (bx + nx * up) * PPM, (by + ny * up) * PPM];
          deferred.push([mf, mp, [u0, 0, u0, 1, u1, 1, u1, 0], rot]);
        }
      }
    }
  }

  for (const b of baked) addBakedSolid(mr, layer, b.shape, b.finish);
  for (const q of deferred) layer.addQuad(q[0], q[1], q[2], q[3]);

  layer.setDepth(opts.depth === undefined ? 0 : opts.depth);
  if (!opts.layer) mr.scene.add.existing(layer);
  return layer;
}

const NO_LAYER = { addQuad() { return this; }, setDepth() { return this; } };
const NO_FRAME = { u0: 0, v0: 0, u1: 1, v1: 1, heightPx: 13, edgePx: 1.5 };

/**
 * Every tile, trim and dressing a finish could ever be drawn with (all its grades of rust and growth), as store jobs
 * for the ones `store` does not hold: what a square of the Drift in a biome not yet seen will ask for. The arena
 * queues them while that square is still out of sight (public/js/scene.js).
 */
export function finishJobs(store, finishIn, opts = {}) {
  const finish = Object.assign({ metal: 'steel', rust: 0.35 }, finishIn || {});
  const jobs = [], mr = { ppm: store.ppm, texPPM: store.texPPM, store: { frame(key, make, o) { const j = store.frames.has(key) ? null : store.frameJob(key, make, o); if (j && !jobs.includes(j)) jobs.push(j); return NO_FRAME; } } };
  const cellM = opts.cell || 4, tilePPM = opts.texPPM || 48, spread = spreadOf(finish, opts.rustSpread === undefined ? 1.1 : opts.rustSpread);
  const soft = softFinish(finish), rust = clamp01(finish.rust || 0);
  const lo = clamp01(rust - spread / 2), hi = clamp01(rust + spread / 2);
  const levels = new Set();
  for (let r = lo; r <= hi + 1e-9; r += 0.05) levels.add(soft ? Math.round(r * 2) * 2 : Math.round(r * (RUST_LEVELS - 1)));
  for (const level of levels) for (let sd = 0; sd < SEEDS; sd++) for (let m = 0; m < (finish.moss ? MOSS_LEVELS : 1); m++) tileFrame(mr, finish, level, sd, cellM, tilePPM, m);
  if (opts.trim !== false) {
    trimFrame(mr, finish);
    for (const kind of [finish.top || (finish.moss && (!finish.grow || finish.grow === 'moss') ? 'moss' : null), finish.under]) if (kind) for (let sd = 0; sd < 2; sd++) dressFrame(mr, kind, sd);
  }
  return jobs;
}

/**
 * The bakes buildTerrain(mr, polys, finish, opts) would make that `store` does not hold yet, as store jobs (in the
 * order buildTerrain would make them). Builds nothing; the jobs are registered with the store, so a buildTerrain
 * that comes first just finishes them.
 */
export function terrainJobs(store, polys, finish, opts = {}) {
  const jobs = [];
  const add = (job) => { if (job && !jobs.includes(job)) jobs.push(job); };
  const collect = {
    frame(key, make, o) { const f = store.frames.get(key); if (f) return f; add(store.frameJob(key, make, o)); return NO_FRAME; },
    texture(key, shapes, fin) {
      const t = store.textures.get(key);
      if (t) return t;
      add(store.textureJob(key, shapes, fin));
      return { width: 1, height: 1, scale: 1, originX: 0, originY: 0, entry: NO_FRAME };
    }
  };
  buildTerrain({ ppm: store.ppm, texPPM: store.texPPM, store: collect }, polys, finish, Object.assign({}, opts, { layer: NO_LAYER }));
  return jobs;
}
