// Procedural metal texture bakers. Pure functions: no Phaser, no DOM.
// Every baker returns { w, h, diffuse, normal, material } where each map is a
// Uint8ClampedArray of straight (non-premultiplied) RGBA:
//   diffuse  : albedo, A = coverage
//   normal   : tangent-space normal, +x right, +y UP (Phaser convention), opaque
//   material : R = metalness/reflectivity, G = roughness, B = emissive, opaque
//
// The big bakers are resumable: bakePartSteps / bakeTileSteps are generators that yield after roughly every
// STEP_PX pixels of work and return the same result as bakePart / bakeTile (which just drain them). A caller with
// a time budget (public/js/warm.js) calls next() until the budget is spent and picks up there next frame.

import { vnoise, fbm, hash2, mulberry32, clamp01, smoothstep } from './noise.js';

/** Pixels of work between yields of a resumable bake (~0.5-2 ms each). */
export const STEP_PX = 2048;

/** Run a resumable bake (or anything iterable the same way) to the end and return its result. */
export function drain(it) {
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

export const METALS = {
  steel:     { rgb: [150, 158, 170], metal: 0.86, rough: 0.36 },
  titanium:  { rgb: [178, 172, 164], metal: 0.82, rough: 0.44 },
  aluminium: { rgb: [208, 213, 220], metal: 0.92, rough: 0.28 },
  tungsten:  { rgb: [84, 88, 100],   metal: 0.82, rough: 0.34 },
  silicone:  { rgb: [66, 68, 78],    metal: 0.0,  rough: 1.0, matte: true },
  gold:      { rgb: [222, 176, 64],  metal: 0.95, rough: 0.22 },                              // hull materials
  plastic:   { rgb: [214, 92, 64],   metal: 0.06, rough: 0.55 },
  glass:     { rgb: [196, 232, 244], metal: 0.9,  rough: 0.03, glass: true },                 // see-through: rim, glints, no seams
  brass:     { rgb: [206, 162, 78],  metal: 0.92, rough: 0.30 },
  copper:    { rgb: [200, 118, 82],  metal: 0.92, rough: 0.32 },
  dark:      { rgb: [74, 79, 90],    metal: 0.6,  rough: 0.46 },
  hazard:    { rgb: [224, 176, 28],  metal: 0.34, rough: 0.56, hazard: true },
  // Not metals at all, but they go through the same baker.
  wood:      { rgb: [158, 112, 68],  metal: 0.0,  rough: 0.9,  matte: true, wood: true },     // planks with grain
  concrete:  { rgb: [126, 124, 118], metal: 0.02, rough: 0.95, matte: true, stone: true },    // poured, cracked
  painted:   { rgb: [52, 112, 116],  metal: 0.3,  rough: 0.55, paint: true },                 // chipped paint over steel; tint it
  galvanised: { rgb: [170, 180, 188], metal: 0.9, rough: 0.42 },                              // scaffold tube
  // Weapon paints (shared/cosmetics.js): finishes nothing else uses, each far enough from bare steel to be seen.
  // selfLit: a little of the colour shows without light (the material's emissive), so a coat reads in a dark arena.
  gunmetal:  { rgb: [44, 52, 70],    metal: 0.94, rough: 0.14, selfLit: 0.14 },                              // blued, near black, glossy
  enamel:    { rgb: [200, 40, 40],   metal: 0.12, rough: 0.2, enamel: true, selfLit: 0.4 },                 // gloss paint, no chips; tint it
  anodised:  { rgb: [60, 120, 230],  metal: 0.9,  rough: 0.18, selfLit: 0.3 },                              // coloured metal; tint it
  chrome:    { rgb: [232, 236, 242], metal: 1.0,  rough: 0.04, selfLit: 0.12 },                              // a mirror
  heatblue:  { rgb: [90, 110, 210],  metal: 0.92, rough: 0.2,  selfLit: 0.3, heat: true },                   // titanium, heat-coloured in bands
  flake:     { rgb: [40, 60, 160],   metal: 0.4,  rough: 0.16, enamel: true, flake: true, selfLit: 0.4 },    // lacquer over metal flake; tint it
  dazzle:    { rgb: [232, 234, 236], metal: 0.12, rough: 0.3,  enamel: true, dazzle: true, selfLit: 0.35 },  // black and white bands
  // Used by the backdrop; usable by callers too.
  wall:      { rgb: [58, 64, 76],    metal: 0.40, rough: 0.66 }
};

const RUST_DARK = [64, 34, 22];
const RUST_MID = [138, 70, 32];
const RUST_LIGHT = [184, 104, 46];
const BLADE_EDGE = [238, 243, 250];
const MOSS_DARK = [38, 66, 34];
const MOSS_LIGHT = [104, 138, 58];

export function resolveFinish(finish) {
  const f = finish || {};
  let def = METALS[f.metal] || METALS.steel;
  // polish 0..1: smoother and more reflective (the Mirror Polish cosmetic). Matte things stay matte.
  const polish = clamp01(f.polish || 0);
  if (polish > 0 && !def.matte) def = { ...def, rough: def.rough * (1 - 0.7 * polish), metal: def.metal + (1 - def.metal) * 0.35 * polish };
  let rgb = def.rgb;
  if (f.tint !== undefined && f.tint !== null) {
    rgb = [(f.tint >> 16) & 255, (f.tint >> 8) & 255, f.tint & 255];
  }
  if (polish > 0 && !def.matte) rgb = rgb.map((v) => v + (255 - v) * 0.18 * polish);   // buffed: a brighter face
  const mastery = f.mastery && f.mastery.tier > 0 ? f.mastery : null;
  return {
    def,
    rgb,
    // A mastery skin is kept: less rust on the first tier, none above it.
    rust: clamp01(f.rust || 0) * (mastery ? (mastery.tier > 1 ? 0 : 0.35) : 1),
    moss: clamp01(f.moss || 0),
    pattern: f.pattern || null,
    decal: f.decal || null,
    mastery,
    detail: f.detail || 'plate',
    seed: (f.seed === undefined ? 1 : f.seed) | 0
  };
}

// ---------------------------------------------------------------- geometry

function prepShapes(shapes, ppm) {
  const out = [];
  for (const s of shapes) {
    if (s.t === 'circle') {
      out.push({ circle: true, x: (s.x || 0) * ppm, y: (s.y || 0) * ppm, r: s.r * ppm });
    } else if (s.t === 'poly' && s.pts && s.pts.length >= 3) {
      const pts = s.pts.map((p) => [p[0] * ppm, p[1] * ppm]);
      let area = 0, cx = 0, cy = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        area += a[0] * b[1] - b[0] * a[1];
        cx += a[0]; cy += a[1];
      }
      const sign = area >= 0 ? 1 : -1;
      const edges = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const len = Math.hypot(dx, dy) || 1;
        // Outward normal.
        edges.push({ ax: a[0], ay: a[1], dx, dy, len2: len * len, nx: (dy / len) * sign, ny: (-dx / len) * sign });
      }
      out.push({ circle: false, pts, edges, cx: cx / pts.length, cy: cy / pts.length });
    }
  }
  return out;
}

function shapeSdf(s, x, y) {
  if (s.circle) return Math.hypot(x - s.x, y - s.y) - s.r;
  let maxPlane = -1e9;
  const edges = s.edges;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const d = (x - e.ax) * e.nx + (y - e.ay) * e.ny;
    if (d > maxPlane) maxPlane = d;
  }
  if (maxPlane <= 0) return maxPlane;
  let best = 1e18;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    let t = ((x - e.ax) * e.dx + (y - e.ay) * e.dy) / e.len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = e.ax + e.dx * t - x, qy = e.ay + e.dy * t - y;
    const d2 = qx * qx + qy * qy;
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

function unionSdf(prepped, x, y) {
  let d = 1e9;
  for (let i = 0; i < prepped.length; i++) {
    const v = shapeSdf(prepped[i], x, y);
    if (v < d) d = v;
  }
  return d;
}

/** Bounds of a part in metres. */
export function shapeBounds(shapes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of shapes) {
    if (s.t === 'circle') {
      const x = s.x || 0, y = s.y || 0;
      minX = Math.min(minX, x - s.r); maxX = Math.max(maxX, x + s.r);
      minY = Math.min(minY, y - s.r); maxY = Math.max(maxY, y + s.r);
    } else if (s.pts) {
      for (const p of s.pts) {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      }
    }
  }
  if (!isFinite(minX)) { minX = minY = -0.1; maxX = maxY = 0.1; }
  return { minX, minY, maxX, maxY };
}

// -------------------------------------------------------------------- bake

function stampRivets(w, h, rivets, top, ring) {
  for (const rv of rivets) {
    const rr = rv.r, ext = rr * 1.9 + 1;
    const x0 = Math.max(0, Math.floor(rv.x - ext)), x1 = Math.min(w - 1, Math.ceil(rv.x + ext));
    const y0 = Math.max(0, Math.floor(rv.y - ext)), y1 = Math.min(h - 1, Math.ceil(rv.y + ext));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const q = Math.hypot(x + 0.5 - rv.x, y + 0.5 - rv.y) / rr;
        const i = y * w + x;
        if (q < 1) top[i] = Math.max(top[i], Math.sqrt(1 - q * q));
        const g = Math.exp(-((q - 1.3) * (q - 1.3)) / 0.09);
        if (g > ring[i]) ring[i] = g;
      }
    }
  }
}

/**
 * Core baker. `sdf` is a Float32Array of signed distances in pixels (negative
 * inside). Everything else is derived per pixel.
 */
function* bake(w, h, sdf, o) {
  const N = w * h;
  const { def, rgb, rust, detail, seed, ppm } = o;
  const s = ppm / 64; // feature scale relative to the 64 px/m reference
  const matte = !!def.matte;
  const H = new Float32Array(N);
  const diffuse = new Uint8ClampedArray(N * 4);
  const normal = new Uint8ClampedArray(N * 4);
  const material = new Uint8ClampedArray(N * 4);

  let maxDepth = 0;
  for (let i = 0; i < N; i++) if (-sdf[i] > maxDepth) maxDepth = -sdf[i];
  if (o.maxDepth) maxDepth = o.maxDepth;

  let bevelW, chamfer = false;
  if (detail === 'blade') { bevelW = Math.min(maxDepth * 0.9, 0.12 * ppm); chamfer = true; }
  else if (detail === 'dome') bevelW = maxDepth;
  else if (def.glass) bevelW = Math.min(maxDepth * 0.8, 0.09 * ppm);   // a rounded, moulded edge
  else if (matte) bevelW = Math.min(maxDepth * 0.9, 0.10 * ppm);
  else bevelW = Math.min(maxDepth * 0.75, 0.075 * ppm);
  bevelW = Math.max(bevelW, 1.5);
  const bevelH = bevelW * (chamfer ? 0.5 : detail === 'dome' ? 0.9 : 0.8);

  const grooveInset = bevelW + 0.075 * ppm;
  const hasGroove = detail === 'plate' && !def.glass && !o.noGroove && maxDepth > grooveInset * 1.9;

  const rivTop = new Float32Array(N), rivRing = new Float32Array(N);
  if (o.rivets && o.rivets.length) stampRivets(w, h, o.rivets, rivTop, rivRing);
  yield;   // the setup above (allocation, rivets) can take a step's worth on its own

  const brushY = !!o.brushY;
  const pIdx = o.panelIdx, pShade = o.panelShade, pRust = o.panelRust, pVent = o.panelVent;
  const spikeP = 0.17 * ppm;
  const plankW = ppm / 3;
  const stripeP = 0.24 * ppm;
  const ox = o.originX || 0, oy = o.originY || 0;

  // 'crate': a raised frame round the edge and two diagonal braces across a sunken, shadowed panel, so the
  // box reads as a braced shell rather than a solid block. Laid out on the shape's bounding box (o.box, px).
  let crate = null;
  if (detail === 'crate' && o.box) {
    const bw = o.box.x1 - o.box.x0, bh = o.box.y1 - o.box.y0, side = Math.min(bw, bh);
    crate = {
      x0: o.box.x0, y0: o.box.y0, bw, bh, diag: Math.hypot(bw, bh) || 1,
      frame: Math.max(2, side * 0.13), brace: Math.max(1.5, side * 0.058), sink: Math.max(1.5, side * 0.035),
    };
  }

  const etch = o.decal ? etchMask(w, h, o.decal, ox, oy, ppm) : null;

  // Kill-streak mastery (shared/cosmetics.js MASTERY): layers laid out from each piece's own outline and long axis
  // (a piece: the shapes of one material, o.frame), so one rule dresses every weapon and nothing crosses from a
  // barrel onto its magazine. Tier 1: gold trim along the piece's edge (on a blade, a gold line inside the bevel,
  // the cutting edge left bare). Tier 2: gold chevrons along a long piece, a whole number of them, swept back from
  // its middle to its edges and pointing away from the core; a squat piece gets one gold diamond. Tier 3: the
  // piece is solid gold, and the trim line, chevrons and diamonds are etched into it and lit in the pilot's
  // colour (mst.rgb).
  const mst = o.mastery || null, mF = o.frame || { ux: 1, uy: 0, a0: 0, len: w, wid: h, cx: w / 2 - ox, cy: h / 2 - oy };
  const mTrim = Math.max(1.2, Math.min(0.024 * ppm, maxDepth * 0.3));
  const mHalf = Math.max(0.7, 0.016 * ppm), mFuller = Math.min(bevelW + 0.022 * ppm, maxDepth * 0.82);
  const mIn = chamfer ? mFuller + mHalf : mTrim + 0.012 * ppm;
  const mLong = !mF.stud && mF.len >= 0.45 * ppm && mF.len >= mF.wid * 1.8;   // (finish.marks 'stud': a diamond, however long)
  const mPer = mF.len / Math.max(1, Math.round(mF.len / (0.2 * ppm))), mChev = 0.021 * ppm;
  const mStud = Math.min(0.085 * ppm, Math.min(mF.len, mF.wid) / 2 - mIn - 0.012 * ppm);   // a diamond no bigger than a magazine's

  // The pixel loop lives in a plain function (one call per batch of rows) so the engine optimizes it as it
  // would a straight loop; the generator only decides when to pause.
  const rows = (y0, y1) => {
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const d = sdf[i];
        // Empty space (beyond the antialiased edge and the normal-map
        // neighbourhood): only the height matters, so skip all the noise.
        if (d > 2 && !o.opaque) {
          H[i] = -Math.min(d, 3) * (bevelH / bevelW) * 1.5;
          material[i * 4 + 3] = 255;
          continue;
        }
        const depth = -d;
        const t = clamp01(depth / bevelW);
        const px = x + (o.noiseX || 0), py = y + (o.noiseY || 0);

        // ---- height
        let hgt;
        if (d > 0) hgt = -Math.min(d, 3) * (bevelH / bevelW) * 1.5;
        else if (chamfer) hgt = bevelH * t;
        else hgt = bevelH * Math.sqrt(t * (2 - t));

        const bx = brushY ? py : px, by = brushY ? px : py;
        const streak = vnoise(bx * 0.05 / s, by * 1.15 / s, seed + 11) - 0.5;
        const fine = vnoise(bx * 0.45 / s, by * 2.2 / s, seed + 12) - 0.5;
        const large = fbm(px * 0.018 / s, py * 0.018 / s, seed + 13) - 0.5;
        const speck = vnoise(px * 0.85 / s, py * 0.85 / s, seed + 22);

        let shade = 1;
        let localRust = rust;
        if (pIdx) {
          const p = pIdx[i];
          shade += pShade[p];
          localRust = clamp01(rust + pRust[p]);
        }

        if (def.glass) {
          // Moulded glass: no brushing or streaks, only a slow wobble so the reflections ripple across it.
          hgt += large * 3.0 * s;
        } else if (!matte) {
          // Gentle low-frequency warp ("oil canning"): tilts the normal a little
          // across big faces so the reflection slides over them instead of
          // painting one flat colour.
          hgt += large * 5.0 * s * (o.warp === undefined ? 1 : o.warp);
          hgt += (streak * 0.26 + fine * 0.1) * s;
          shade += streak * 0.11 + fine * 0.05 + large * 0.12;
        } else {
          hgt += fine * 0.18 * s;
          shade += large * 0.10 + fine * 0.04;
        }

        let groove = 0;
        if (hasGroove) {
          const q = (depth - grooveInset) / (0.95 * s);
          groove = Math.exp(-q * q);
          hgt -= 1.5 * s * groove;
        }
        if (o.seam) {
          // Tile panels: darken the joint between plates.
          groove = Math.max(groove, 1 - smoothstep(0, 2.2 * s, depth));
        }

        let metal = def.metal, rough = def.rough, selfLit = def.selfLit || 0;
        let cr = rgb[0], cg = rgb[1], cb = rgb[2];
        let crateShade = 1;   // applied after rust, so the brace pattern survives a rusty finish

        if (def.wood) {
          // Planks along the grain: a dark gap between rows, butt joints staggered row by row, each plank its own
          // tone, long streaks of grain and the odd knot.
          const gx = brushY ? y : x, gy = brushY ? x : y;
          const row = Math.floor(gy / plankW), fr = gy - row * plankW;
          const tone = hash2(row, 3, seed + 41);
          const jl = 2 * ppm, jx = ((gx + tone * jl) % jl + jl) % jl, col = Math.floor((gx + tone * jl) / jl);
          const gap = Math.max(1 - smoothstep(0, 1.5 * s, Math.min(fr, plankW - fr)), 1 - smoothstep(0, 1.3 * s, Math.min(jx, jl - jx)));
          const grain = vnoise(gx * 0.022 / s + row * 9.1, gy * 0.8 / s, seed + 42) - 0.5;
          const ring = vnoise(gx * 0.006 / s + col * 3.3, gy * 0.22 / s + row * 5.7, seed + 43) - 0.5;
          const knot = smoothstep(0.86, 0.95, vnoise(gx * 0.035 / s + row * 17.3, row * 3.1 + gy * 0.05 / s, seed + 44));
          shade += (tone - 0.5) * 0.3 + (hash2(row, col, seed + 45) - 0.5) * 0.16 + grain * 0.2 + ring * 0.14 - knot * 0.45;
          shade *= 1 - 0.62 * gap;
          hgt += (grain * 0.5 - gap * 1.6 - knot * 0.4) * s;
        } else if (def.stone) {
          // Poured concrete: aggregate speckle, slow blotches, hairline cracks where two noises agree.
          const blot = fbm(px * 0.012 / s, py * 0.012 / s, seed + 46) - 0.5;
          const ridge = Math.abs(fbm(px * 0.024 / s, py * 0.024 / s, seed + 47) - 0.5);
          const crack = (1 - smoothstep(0.004, 0.02, ridge)) * smoothstep(0.5, 0.62, fbm(px * 0.007 / s, py * 0.007 / s, seed + 48));
          const pit = smoothstep(0.9, 0.97, speck);
          shade += (speck - 0.5) * 0.16 + blot * 0.26 - crack * 0.5 - pit * 0.25;
          hgt += ((speck - 0.5) * 0.5 - crack * 2 - pit * 1.2) * s;
        }

        if (def.hazard || def.paint) {
          const stripe = ((px - ox + (py - oy)) / stripeP) % 2;
          const m = stripe < 0 ? stripe + 2 : stripe;
          const k = def.hazard ? smoothstep(-0.14, 0.14, -Math.sin(Math.PI * m)) : 0;
          cr = cr + (26 - cr) * k; cg = cg + (26 - cg) * k; cb = cb + (30 - cb) * k;
          // Paint chipped off along worn edges.
          const chip = smoothstep(0.62, 0.74, speck * 0.5 + (1 - t) * 0.55 + fbm(px * 0.09 / s, py * 0.09 / s, seed + 31) * 0.3);
          cr += (150 - cr) * chip; cg += (156 - cg) * chip; cb += (166 - cb) * chip;
          metal += (0.85 - metal) * chip; rough += (0.4 - rough) * chip;
        }

        // ---- the paints with a surface of their own (shared/cosmetics.js 'paint')
        if (def.heat) {
          // Heat colours in slow bands: straw, violet, blue, pale cyan.
          const k = clamp01(0.5 + large * 2.4 + Math.sin((px + py * 0.4) * 0.011 / s) * 0.22) * 3;
          const ramp = [[214, 170, 92], [150, 72, 172], [48, 118, 232], [140, 212, 236]];
          const a = ramp[Math.min(2, Math.floor(k))], b = ramp[Math.min(2, Math.floor(k)) + 1], f = Math.min(1, k - Math.min(2, Math.floor(k)));
          cr = a[0] + (b[0] - a[0]) * f; cg = a[1] + (b[1] - a[1]) * f; cb = a[2] + (b[2] - a[2]) * f;
        } else if (def.flake) {
          // Flakes of metal under the lacquer: pinpoints that catch the light.
          const fl = smoothstep(0.76, 0.9, vnoise(px * 1.7 / s, py * 1.7 / s, seed + 95));
          cr += (255 - cr) * 0.6 * fl; cg += (255 - cg) * 0.6 * fl; cb += (255 - cb) * 0.6 * fl;
          metal += (1 - metal) * 0.8 * fl; rough *= 1 - 0.5 * fl;
        } else if (def.dazzle) {
          // Dazzle: broad hard-edged bands that bend and change width.
          const ph = (px * 0.8 - py * 0.6) / (0.3 * ppm) + fbm(px * 0.012 / s, py * 0.012 / s, seed + 96) * 3.2;
          const k = smoothstep(-0.12, 0.12, Math.sin(ph * Math.PI * 2));
          cr += (22 - cr) * k; cg += (24 - cg) * k; cb += (28 - cb) * k;
        }

        // ---- a pattern over the whole mech (shared/cosmetics.js 'pattern'), on the part's own metal and colour
        if (o.pattern && !def.wood && !def.stone) {
          if (o.pattern === 'hex') {
            // Pointy-top hexagonal plates: a groove where a pixel nears its hexagon's sides, each plate its own tone.
            const r = 0.1 * ppm, w3 = 1.7320508;
            const cq = (w3 / 3 * px - py / 3) / r, cz = (2 / 3 * py) / r, cy = -cq - cz;
            let rx = Math.round(cq), ry = Math.round(cy), rz = Math.round(cz);
            const ex = Math.abs(rx - cq), ey = Math.abs(ry - cy), ez = Math.abs(rz - cz);
            if (ex > ey && ex > ez) rx = -ry - rz; else if (ey <= ez) rz = -rx - ry;
            const ox = px - r * w3 * (rx + rz / 2), oy = py - r * 1.5 * rz;
            const e = Math.max(Math.abs(ox), Math.abs(ox * 0.5 + oy * w3 / 2), Math.abs(ox * 0.5 - oy * w3 / 2));
            const g = smoothstep(r * w3 / 2 - 2 * s, r * w3 / 2 - 0.4 * s, e);
            shade *= (1 - 0.38 * g) * (0.93 + 0.14 * hash2(rx, rz, seed + 61));
            hgt -= 0.9 * s * g;
          } else if (o.pattern === 'camo') {
            // Three tones in hard-edged blotches.
            const n = fbm(px * 0.011 / s, py * 0.011 / s, seed + 71) * 0.7 + fbm(px * 0.03 / s, py * 0.03 / s, seed + 72) * 0.3;
            const k = n < 0.42 ? 0.5 : n < 0.56 ? 0.78 : 1.08;
            cr *= k * (k < 0.6 ? 0.92 : 1); cg *= k; cb *= k * (k < 0.6 ? 0.8 : 1);
          } else if (o.pattern === 'carbon') {
            // A twill of fine dark tows, each catching the light across its width.
            const cell = 0.04 * ppm, u = Math.floor(px / cell), v = Math.floor(py / cell), over = ((u + v) & 1) === 0;
            const f = over ? (px / cell) - u : (py / cell) - v, sheen = Math.sin(f * Math.PI);
            cr += (30 - cr) * 0.86; cg += (32 - cg) * 0.86; cb += (37 - cb) * 0.86;
            shade *= 0.72 + 0.55 * sheen;
            hgt += 0.35 * s * sheen;
            rough = Math.min(rough, 0.3); metal = Math.max(0.25, metal * 0.6);
          } else if (o.pattern === 'tiger') {
            // Dark stripes slashed across, wavering and tapering.
            const ph = (px * 0.9 + py * 0.45) / (0.24 * ppm) + fbm(px * 0.018 / s, py * 0.018 / s, seed + 81) * 2.4;
            const band = 0.5 + 0.5 * Math.sin(ph * Math.PI * 2), taper = smoothstep(0.32, 0.55, fbm(px * 0.01 / s, py * 0.01 / s, seed + 82));
            const dark = smoothstep(0.6, 0.72, band) * taper;
            cr *= 1 - 0.75 * dark; cg *= 1 - 0.75 * dark; cb *= 1 - 0.72 * dark;
          } else if (o.pattern === 'digital') {
            // Camo's three tones, in square pixels.
            const cell = 0.07 * ppm, u = Math.floor(px / cell), v = Math.floor(py / cell);
            const n = fbm(u * 0.3, v * 0.3, seed + 91) * 0.7 + hash2(u, v, seed + 92) * 0.3;
            const k = n < 0.42 ? 0.5 : n < 0.56 ? 0.78 : 1.08;
            cr *= k * (k < 0.6 ? 0.92 : 1); cg *= k; cb *= k * (k < 0.6 ? 0.8 : 1);
          } else if (o.pattern === 'pinstripe') {
            // Fine pale lines, raked a little off the part's axis.
            const p = 0.11 * ppm, f = (px + py * 0.3) / p, fr = Math.abs(f - Math.floor(f) - 0.5);
            const line = 1 - smoothstep(0.05, 0.11, fr);
            cr += (236 - cr) * 0.6 * line; cg += (240 - cg) * 0.6 * line; cb += (246 - cb) * 0.6 * line;
            shade *= 1 - 0.1 * (1 - line);
          } else if (o.pattern === 'tread') {
            // Tread plate: raised lozenges, each cell's at right angles to its neighbours'.
            const cell = 0.085 * ppm, u = Math.floor(px / cell), v = Math.floor(py / cell);
            const lx = px / cell - u - 0.5, ly = py / cell - v - 0.5, flip = ((u + v) & 1) ? 1 : -1;
            const along = (lx + flip * ly) * 0.7071, across = (lx - flip * ly) * 0.7071;
            const bump = 1 - smoothstep(0.7, 1, Math.abs(along) / 0.42 + Math.abs(across) / 0.13);
            hgt += 1.3 * s * bump;
            shade *= 0.88 + 0.26 * bump;
          } else if (o.pattern === 'scales') {
            // Scales: rows of discs, each row half a step along from the last, bright at the top and dark where the
            // next one covers it.
            const cw = 0.09 * ppm, chh = 0.055 * ppm, v = Math.floor(py / chh), odd = v & 1;
            const u = Math.floor(px / cw + odd * 0.5), dx = px - (u + 0.5 - odd * 0.5) * cw, dy = py - v * chh;
            const d = Math.min(1, Math.hypot(dx, dy) / cw);
            shade *= 1.14 - 0.55 * d;
            hgt += (0.55 - d) * 1.4 * s;
          } else if (o.pattern === 'topo') {
            // Contour lines of a slow noise, every fifth a little heavier.
            const n = fbm(px * 0.011 / s, py * 0.011 / s, seed + 101) * 11, fr = Math.abs(n - Math.floor(n) - 0.5);
            const heavy = Math.floor(n) % 5 === 0 ? 1.6 : 1, line = 1 - smoothstep(0.03 * heavy, 0.075 * heavy, fr);
            cr *= 1 - 0.62 * line; cg *= 1 - 0.62 * line; cb *= 1 - 0.58 * line;
            hgt -= 0.5 * s * line;
          } else if (o.pattern === 'circuit') {
            // A board: a trace through each cell, along or across, with a solder pad here and there; both a little lit.
            const cell = 0.1 * ppm, u = Math.floor(px / cell), v = Math.floor(py / cell), lx = px / cell - u, ly = py / cell - v;
            const way = hash2(u, v, seed + 111);
            const tr = way < 0.46 ? Math.abs(ly - 0.5) : way < 0.92 ? Math.abs(lx - 0.5) : 1;
            const pad = hash2(u, v, seed + 112) > 0.72 ? Math.hypot(lx - 0.5, ly - 0.5) : 1;
            const on = Math.max(1 - smoothstep(0.05, 0.09, tr), 1 - smoothstep(0.16, 0.2, pad));
            cr *= 0.72; cg *= 0.78; cb *= 0.74;
            cr += (228 - cr) * 0.7 * on; cg += (196 - cg) * 0.7 * on; cb += (110 - cb) * 0.7 * on;
            hgt += 0.7 * s * on;
            selfLit = Math.max(selfLit, 0.3 * on);
          } else if (o.pattern === 'splatter') {
            // Flung paint: pale blots, and smaller dark ones over them.
            const pale = smoothstep(0.57, 0.6, fbm(px * 0.1 / s, py * 0.1 / s, seed + 121));
            const dark = smoothstep(0.6, 0.63, fbm(px * 0.15 / s, py * 0.15 / s, seed + 122));
            cr += (236 - cr) * 0.85 * pale; cg += (238 - cg) * 0.85 * pale; cb += (232 - cb) * 0.85 * pale;
            cr *= 1 - 0.8 * dark; cg *= 1 - 0.8 * dark; cb *= 1 - 0.78 * dark;
          }
        }

        // ---- a decal etched into the face (shared/cosmetics.js 'decal'): cut in, its floor filled with the pilot's
        // colour, so the light catches its walls and rust and wear go over it as they do the rest
        const em = etch ? etch[i] : 0;
        if (em > 0.003) {
          const [er, eg, eb] = o.decal.rgb;
          hgt -= 2.2 * s * em;
          // A deep, saturated floor (darker than the plate, so it reads under the reactor's own glare), glowing a little.
          cr += (er * 0.5 - cr) * 0.9 * em; cg += (eg * 0.5 - cg) * 0.9 * em; cb += (eb * 0.5 - cb) * 0.9 * em;
          shade *= 1 - 0.7 * em * (1 - em) * 4 * 0.5;   // a dark lip where the cut begins
          metal += (0.1 - metal) * em; rough += (0.6 - rough) * em;
          selfLit = Math.max(selfLit, 0.35 * em);
        }

        if (detail === 'grip') {
          const f = (Math.PI * 2) / (6.5 * s);
          const k = (0.5 + 0.5 * Math.sin((px + py) * f)) * (0.5 + 0.5 * Math.sin((px - py) * f));
          hgt += 1.7 * s * k * t;
          shade *= 0.74 + 0.4 * k;
          rough = Math.min(1, rough + 0.25);
          metal *= 0.7;
        } else if (detail === 'spikes') {
          const fx = (((px - ox) % spikeP) + spikeP) % spikeP - spikeP / 2;
          const fy = (((py - oy) % spikeP) + spikeP) % spikeP - spikeP / 2;
          const pyr = Math.max(0, 1 - Math.max(Math.abs(fx), Math.abs(fy)) / (spikeP / 2));
          hgt += pyr * spikeP * 0.55 * t * t;
          shade *= 0.82 + 0.5 * pyr * t;
        } else if (crate) {
          const lx = x + 0.5 - crate.x0, ly = y + 0.5 - crate.y0;
          // Distance to the nearer diagonal of the bounding box.
          const dBrace = Math.min(Math.abs(lx * crate.bh - ly * crate.bw), Math.abs((lx - crate.bw) * crate.bh + ly * crate.bw)) / crate.diag;
          const onFrame = 1 - smoothstep(crate.frame - 1, crate.frame + 1, depth);
          const onBrace = 1 - smoothstep(crate.brace - 1, crate.brace + 1, dBrace);
          const raised = Math.max(onFrame, onBrace);
          // How far into the panel from the nearest member, for the shadow the members cast on it.
          const fromMember = Math.max(0, Math.min(depth - crate.frame, dBrace - crate.brace));
          const shadow = (1 - raised) * Math.exp(-fromMember / (crate.sink * 1.6));
          hgt -= crate.sink * (1 - raised);
          crateShade = (0.5 + 0.62 * raised) * (1 - 0.35 * shadow);
          metal *= 0.55 + 0.45 * raised;
          rough = Math.min(1, rough + 0.22 * (1 - raised));
        } else if (pVent && pVent[pIdx[i]]) {
          const k = 0.5 + 0.5 * Math.sin((py * Math.PI * 2) / (9 * s));
          const inner = smoothstep(0.16 * ppm, 0.24 * ppm, depth);
          hgt -= 2.4 * s * k * inner;
          shade *= 1 - 0.4 * k * inner;
        }

        const rt = rivTop[i], rr = rivRing[i];
        if (rt > 0 || rr > 0) {
          hgt += rt * 1.5 * s;
          shade *= 1 + 0.16 * rt - 0.22 * rr * (1 - rt);
        }

        // Worn, brighter edges on real metal; a sharpened edge on blades.
        const wear = (1 - t) * (1 - t);
        if (!matte && !def.hazard && !def.paint && !def.enamel && !def.glass) shade += wear * 0.2;
        shade *= 1 - 0.5 * groove;

        let r = cr * shade, g = cg * shade, b = cb * shade;
        if (chamfer && d <= 0) {
          const e = Math.pow(1 - t, 0.6) * 0.85;
          r += (BLADE_EDGE[0] - r) * e; g += (BLADE_EDGE[1] - g) * e; b += (BLADE_EDGE[2] - b) * e;
          metal += (1 - metal) * e; rough += (0.1 - rough) * e;
        }

        // ---- glass: mostly clear in the middle, thicker towards the rim (as it is seen edge-on there), a bright lip
        // at the very edge and diagonal glints across the face. `clear` multiplies the coverage below.
        let clear = 1;
        if (def.glass && d <= 0.5) {
          const rim = Math.pow(1 - t, 1.6);
          const lip = 1 - smoothstep(0.6 * s, 2.2 * s, depth);
          const u = ((x - ox) * 0.8 + (y - oy) * 0.6) / ppm;           // metres along the glint direction
          const f = ((u / 0.85) % 1 + 1) % 1;
          const wide = smoothstep(0.08, 0.14, f) * (1 - smoothstep(0.2, 0.27, f));
          const thin = smoothstep(0.31, 0.325, f) * (1 - smoothstep(0.335, 0.35, f));
          const glint = Math.min(1, wide * 0.55 + thin * 0.9) * smoothstep(0.5 * s, 3 * s, depth);
          const hi = Math.max(lip, glint);
          r = r * (0.55 + 0.35 * rim); g = g * (0.6 + 0.32 * rim); b = b * (0.68 + 0.3 * rim);
          r += (250 - r) * hi; g += (253 - g) * hi; b += (255 - b) * hi;
          clear = Math.min(1, 0.3 + 0.5 * rim + 0.85 * hi);
          selfLit = Math.max(selfLit, 0.08 + 0.5 * hi);
          rough += (0.12 - rough) * glint;
        }

        // ---- rust (or dust, on matte rubber)
        if (localRust > 0.004) {
          let n1 = fbm(px * 0.042 / s, py * 0.042 / s, seed + 21);
          n1 = clamp01((n1 - 0.5) * 1.9 + 0.5);
          const edgeBias = (1 - t) * 0.34 + groove * 0.3 + rr * 0.3;
          const f = n1 * 0.86 + edgeBias * 0.5 + (speck - 0.5) * 0.08;
          const th = 1.03 - localRust * 1.08;
          const mask = smoothstep(th - 0.06, th + 0.07, f);
          const stain = smoothstep(th - 0.34, th + 0.02, f);
          if (matte) {
            const k = stain * 0.45;
            r += (96 - r) * k; g += (88 - g) * k; b += (78 - b) * k;
          } else {
            hgt += mask * ((speck - 0.5) * 1.7 + 0.45) * s;
            const n2 = mask > 0.002 ? fbm(px * 0.13 / s, py * 0.13 / s, seed + 23) : 0.5;
            let rc0, rc1, k2;
            if (n2 < 0.5) { rc0 = RUST_DARK; rc1 = RUST_MID; k2 = n2 * 2; }
            else { rc0 = RUST_MID; rc1 = RUST_LIGHT; k2 = (n2 - 0.5) * 2; }
            const sp = 0.8 + 0.4 * speck;
            const sk = stain * 0.55;
            r += (r * 0.74 - r) * sk; g += (g * 0.58 - g) * sk; b += (b * 0.46 - b) * sk;
            r += ((rc0[0] + (rc1[0] - rc0[0]) * k2) * sp - r) * mask;
            g += ((rc0[1] + (rc1[1] - rc0[1]) * k2) * sp - g) * mask;
            b += ((rc0[2] + (rc1[2] - rc0[2]) * k2) * sp - b) * mask;
            metal *= (1 - mask) * (1 - 0.5 * stain);
            clear += (1 - clear) * Math.max(mask, stain * 0.6);
            selfLit *= 1 - mask;
            rough = rough + localRust * 0.12 + stain * 0.22;
            rough += (0.97 - rough) * mask;
          }
        }
        // ---- moss: soft green growth in drifts, thickest in seams and along edges
        if (o.moss > 0.004) {
          const n1 = fbm(px * 0.03 / s, py * 0.03 / s, seed + 51);
          const f = clamp01((n1 - 0.5) * 2 + 0.5) * 0.85 + (1 - t) * 0.2 + groove * 0.25 + (speck - 0.5) * 0.14;
          const th = 1.05 - o.moss * 0.95;
          const mask = smoothstep(th - 0.05, th + 0.08, f), halo = smoothstep(th - 0.25, th, f) * 0.35;
          const k2 = fbm(px * 0.16 / s, py * 0.16 / s, seed + 52);
          const tuft = 0.75 + 0.5 * speck;
          r += (r * 0.7 - r) * halo; g += (g * 0.86 - g) * halo; b += (b * 0.62 - b) * halo;
          r += ((MOSS_DARK[0] + (MOSS_LIGHT[0] - MOSS_DARK[0]) * k2) * tuft - r) * mask;
          g += ((MOSS_DARK[1] + (MOSS_LIGHT[1] - MOSS_DARK[1]) * k2) * tuft - g) * mask;
          b += ((MOSS_DARK[2] + (MOSS_LIGHT[2] - MOSS_DARK[2]) * k2) * tuft - b) * mask;
          hgt += mask * (0.9 + (speck - 0.5) * 2.2 + k2) * s;
          metal *= 1 - mask; rough += (1 - rough) * mask;
          clear += (1 - clear) * mask;
        }
        if (em > 0.003) clear += (1 - clear) * em;

        // ---- kill-streak mastery, over everything (paint, rust): see `mst` above
        if (mst && d <= 0.5) {
          let inlay = chamfer ? 1 - smoothstep(0.6, 1.4, Math.abs(depth - mFuller) / mHalf) : 1 - smoothstep(mTrim - 0.7, mTrim + 0.7, depth);
          let lit = 0;
          if (mst.tier >= 2) {
            const X = x + 0.5 - ox, Y = y + 0.5 - oy;
            let q = 1e9, half = mChev;
            if (mLong) {
              const u = (X * mF.ux + Y * mF.uy - mF.a0 - depth * 0.9) / mPer;
              q = Math.abs(u - Math.floor(u) - 0.5) * mPer;
            } else if (mStud > 1.5) { q = Math.abs(X - mF.cx) + Math.abs(Y - mF.cy); half = mStud; }
            const mark = (1 - smoothstep(half - 0.6, half + 0.6, q)) * smoothstep(mIn, mIn + 1.2, depth);
            if (mst.tier < 3) inlay = Math.max(inlay, mark);
            else {
              // Solid gold (viewLook makes every piece gold): the trim is a line etched where its inner edge was,
              // and it and the marks are cut in and lit.
              if (!chamfer) inlay = 1 - smoothstep(0.6, 1.4, Math.abs(depth - mTrim) / (mHalf * 0.75));
              lit = Math.max(inlay, mark);
              inlay = 0;
              selfLit = Math.max(selfLit, 0.2);
              // A gold blade's bevel is bright gold, not bare steel.
              if (chamfer && d <= 0) { const e = Math.pow(1 - t, 0.6) * 0.8; r += (255 - r) * e; g += (214 - g) * e; b += (120 - b) * e; }
            }
          }
          if (inlay > 0.003) {
            const gs = 0.86 + streak * 0.3 + (1 - t) * 0.12, lip = 1 - 0.55 * inlay * (1 - inlay) * 4;
            r = (r + (236 * gs - r) * inlay) * lip; g = (g + (186 * gs - g) * inlay) * lip; b = (b + (70 * gs - b) * inlay) * lip;
            metal += (1 - metal) * inlay; rough += (0.2 - rough) * inlay;
            selfLit = Math.max(selfLit, 0.24 * inlay);
            hgt += 0.8 * s * inlay;
          }
          if (lit > 0.003) {
            const L = mst.rgb, hot = lit * lit * 0.35, lip = 1 - 0.7 * lit * (1 - lit) * 4;
            r = (r + (L[0] + (255 - L[0]) * hot - r) * lit) * lip; g = (g + (L[1] + (255 - L[1]) * hot - g) * lit) * lip; b = (b + (L[2] + (255 - L[2]) * hot - b) * lit) * lip;
            metal *= 1 - lit; rough += (0.5 - rough) * lit;
            selfLit = Math.max(selfLit, lit);
            hgt -= 1.6 * s * lit;
          }
          clear += (1 - clear) * Math.max(inlay, lit);
        }
        metal *= 1 - 0.5 * groove;
        if (crateShade !== 1) { r *= crateShade; g *= crateShade; b *= crateShade; }

        H[i] = hgt;
        const j = i * 4;
        diffuse[j] = r; diffuse[j + 1] = g; diffuse[j + 2] = b;
        diffuse[j + 3] = o.opaque ? 255 : clamp01(0.5 - d) * 255 * clear;
        material[j] = clamp01(metal) * 255;
        material[j + 1] = clamp01(rough) * 255;
        material[j + 2] = clamp01(selfLit * (1 - 0.6 * groove)) * 255;
        material[j + 3] = 255;
      }
    }
  };
  const per = Math.max(1, Math.floor(STEP_PX / w));
  for (let y = 0; y < h; y += per) {
    rows(y, Math.min(h, y + per));
    if (y + per < h) yield;
  }

  yield* heightToNormalSteps(w, h, H, normal, o.normalStrength || 1);
  return { w, h, diffuse, normal, material };
}

function heightToNormal(w, h, H, out, k) { drain(heightToNormalSteps(w, h, H, out, k)); }

// About ten times cheaper per pixel than the bake itself, so it pauses less often.
function* heightToNormalSteps(w, h, H, out, k) {
  const per = Math.max(1, Math.floor((STEP_PX * 8) / w));
  for (let y = 0; y < h; y += per) {
    normalRows(w, h, H, out, k, y, Math.min(h, y + per));
    if (y + per < h) yield;
  }
}

function normalRows(w, h, H, out, k, y0, y1) {
  const MAXG = 2.4;
  for (let y = y0; y < y1; y++) {
    const ym = y > 0 ? y - 1 : y, yp = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : x, xp = x < w - 1 ? x + 1 : x;
      let gx = (H[y * w + xp] - H[y * w + xm]) * 0.5 * k;
      let gy = (H[yp * w + x] - H[ym * w + x]) * 0.5 * k;
      const gl = Math.hypot(gx, gy);
      if (gl > MAXG) { gx *= MAXG / gl; gy *= MAXG / gl; }
      // Surface z = H(x, yDown): n = (-dH/dx, +dH/dyDown, 1) in (x, yUp, z).
      const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const j = (y * w + x) * 4;
      out[j] = (-gx * inv * 0.5 + 0.5) * 255;
      out[j + 1] = (gy * inv * 0.5 + 0.5) * 255;
      out[j + 2] = (inv * 0.5 + 0.5) * 255;
      out[j + 3] = 255;
    }
  }
}

// ------------------------------------------------------------------- parts

const PAD = 3;

/** Pixel size of a part baked at `ppm` (what rasterShapes will allocate): for cost estimates. */
export function bakeSize(shapes, ppm) {
  const b = shapeBounds((shapes || []).filter((s) => s && !s.sensor));
  return { w: Math.max(2, Math.ceil((b.maxX - b.minX) * ppm) + PAD * 2), h: Math.max(2, Math.ceil((b.maxY - b.minY) * ppm) + PAD * 2) };
}

// A decal's coverage (0..1 a pixel) on a part's texture: decal = { path (an SVG path in a 24 box, filled evenodd),
// x, y (its centre, m, in the part's frame), size (m), rgb }, upright when the part faces right. Softened a little, so its walls are a slope the normal map can light. null where there is no canvas.
function etchMask(w, h, decal, ox, oy, ppm) {
  let c = null;
  if (typeof OffscreenCanvas !== 'undefined') c = new OffscreenCanvas(w, h);
  else if (typeof document !== 'undefined') { c = document.createElement('canvas'); c.width = w; c.height = h; }
  const g = c?.getContext('2d');
  if (!g || typeof Path2D === 'undefined') return null;
  g.filter = `blur(${Math.max(0.45, ppm / 170)}px)`;
  g.translate(ox + decal.x * ppm, oy + decal.y * ppm);
  g.scale((decal.size * ppm) / 24, (decal.size * ppm) / 24);
  g.translate(-12, -12);
  g.fillStyle = '#fff';
  g.fill(new Path2D(decal.path), 'evenodd');
  const px = g.getImageData(0, 0, w, h).data, m = new Float32Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = px[i * 4 + 3] / 255;
  return m;
}

function rasterShapes(shapes, ppm, clip, bounds) { return drain(rasterShapesSteps(shapes, ppm, clip, bounds)); }

function* rasterShapesSteps(shapes, ppm, clip, bounds) {
  const b = clip || bounds || shapeBounds(shapes);
  const pad = clip ? 0 : PAD;
  const w = Math.max(2, Math.ceil((b.maxX - b.minX) * ppm) + pad * 2);
  const h = Math.max(2, Math.ceil((b.maxY - b.minY) * ppm) + pad * 2);
  const originX = pad - b.minX * ppm, originY = pad - b.minY * ppm;
  const prepped = prepShapes(shapes, ppm);
  const sdf = new Float32Array(w * h);
  // The distance field costs about a quarter of the bake per pixel (more with many shapes).
  const per = Math.max(1, Math.floor((STEP_PX * 4) / (w * Math.max(1, prepped.length))));
  for (let y = 0; y < h; y += per) {
    sdfRows(prepped, sdf, w, originX, originY, y, Math.min(h, y + per));
    if (y + per < h) yield;
  }
  return { w, h, originX, originY, sdf, prepped, bounds: b };
}

function sdfRows(prepped, sdf, w, originX, originY, y0, y1) {
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < w; x++) {
      sdf[y * w + x] = unionSdf(prepped, x + 0.5 - originX, y + 0.5 - originY);
    }
  }
}

// The long axis of a piece (prepShapes' shapes of one material), for the mastery layers: its longest edge's
// direction { ux, uy }, turned to point away from the body's origin; the piece's extent along it (from a0, len)
// and across it (wid), and its middle (cx, cy). Pixels, from the body's origin.
function groupFrame(prepped) {
  let ux = 1, uy = 0, best = 0;
  const P = [];
  for (const sh of prepped) {
    if (sh.circle) { for (const k of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) P.push([sh.x + k[0] * sh.r, sh.y + k[1] * sh.r]); continue; }
    for (const e of sh.edges) if (e.len2 > best) { best = e.len2; ux = e.dx / Math.sqrt(e.len2); uy = e.dy / Math.sqrt(e.len2); }
    for (const p of sh.pts) P.push(p);
  }
  const span = () => {
    let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
    for (const p of P) { const a = p[0] * ux + p[1] * uy, b = p[1] * ux - p[0] * uy; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    return { a0, a1, b0, b1 };
  };
  let e = span();
  if (e.a0 + e.a1 < 0) { ux = -ux; uy = -uy; e = span(); }
  const am = (e.a0 + e.a1) / 2, bm = (e.b0 + e.b1) / 2;
  return { ux, uy, a0: e.a0, len: e.a1 - e.a0, wid: e.b1 - e.b0, cx: am * ux - bm * uy, cy: am * uy + bm * ux };
}

function* bakeGroup(shapes, finish, ppm, clip, bounds) {
  const fin = resolveFinish(finish);
  const R = yield* rasterShapesSteps(shapes, ppm, clip, bounds);
  const { w, h, originX, originY, sdf, prepped } = R;

  const rivets = [];
  if (fin.detail === 'plate' && !fin.def.matte && !fin.def.glass) {
    const inset = 0.115 * ppm, rr = 0.033 * ppm;
    const at = (x, y) => {
      const xi = Math.floor(x + originX), yi = Math.floor(y + originY);
      if (xi < 0 || yi < 0 || xi >= w || yi >= h) return;
      if (unionSdf(prepped, x, y) > -inset * 0.72) return;
      rivets.push({ x: x + originX, y: y + originY, r: rr });
    };
    for (const sh of prepped) {
      if (sh.circle) {
        if (sh.r < 0.3 * ppm) continue;
        const n = sh.r > 0.7 * ppm ? 8 : 6;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2 + 0.4;
          at(sh.x + Math.cos(a) * (sh.r - inset), sh.y + Math.sin(a) * (sh.r - inset));
        }
      } else {
        for (const p of sh.pts) {
          const dx = sh.cx - p[0], dy = sh.cy - p[1];
          const len = Math.hypot(dx, dy) || 1;
          if (len < inset * 2.2) continue;
          at(p[0] + (dx / len) * inset * 1.45, p[1] + (dy / len) * inset * 1.45);
        }
      }
    }
  }

  const gb = shapeBounds(shapes);
  let box = null;
  if (fin.detail === 'crate') {
    box = { x0: gb.minX * ppm + originX, y0: gb.minY * ppm + originY, x1: gb.maxX * ppm + originX, y1: gb.maxY * ppm + originY };
    // A bolt in each corner of the frame.
    const side = Math.min(box.x1 - box.x0, box.y1 - box.y0), inset = Math.max(2, side * 0.13) / 2, rr = Math.max(1, side * 0.022);
    if (side > 24) for (const [cx, cy] of [[box.x0 + inset, box.y0 + inset], [box.x1 - inset, box.y0 + inset], [box.x1 - inset, box.y1 - inset], [box.x0 + inset, box.y1 - inset]]) {
      rivets.push({ x: cx, y: cy, r: rr });
    }
  }
  const out = yield* bake(w, h, sdf, {
    def: fin.def, rgb: fin.rgb, rust: fin.rust, moss: fin.moss, pattern: fin.pattern, decal: fin.decal, mastery: fin.mastery, detail: fin.detail, seed: fin.seed, ppm,
    rivets, brushY: (gb.maxY - gb.minY) > (gb.maxX - gb.minX) * 1.15, originX, originY, box,
    frame: fin.mastery ? { ...groupFrame(prepped), stud: finish?.marks === 'stud' } : null,
    opaque: false, maxDepth: clip ? clip.maxDepth : 0
  });
  out.originX = originX;
  out.originY = originY;
  out.sdf = sdf;
  return out;
}

/**
 * Bake a part (array of convex shapes, body-local metres) with a finish.
 * A shape may carry its own `finish`, merged over the part finish; shapes
 * sharing a finish are fused into one piece, different finishes read as
 * separate pieces (each with its own bevel). `sensor:true` shapes are skipped.
 * Returns maps plus originX/originY (pixel position of the body origin).
 */
export function bakePart(shapes, finish, ppm, clip) { return drain(bakePartSteps(shapes, finish, ppm, clip)); }

/** bakePart, resumable: a generator that yields every STEP_PX or so pixels and returns bakePart's result. */
export function* bakePartSteps(shapes, finish, ppm, clip) {
  const solid = (shapes || []).filter((s) => s && !s.sensor);
  const base = finish || {};
  const groups = new Map();
  for (const s of solid) {
    const f = s.finish ? Object.assign({}, base, s.finish) : base;
    const k = s.finish ? JSON.stringify(f) : '';
    if (!groups.has(k)) groups.set(k, { finish: f, shapes: [] });
    groups.get(k).shapes.push(s);
  }
  const list = Array.from(groups.values());
  if (list.length <= 1) {
    return yield* bakeGroup(list.length ? list[0].shapes : [], list.length ? list[0].finish : base, ppm, clip);
  }
  const bounds = shapeBounds(solid);
  const parts = [];
  for (let i = 0; i < list.length; i++) {
    const f = Object.assign({}, list[i].finish);
    f.seed = ((f.seed === undefined ? 1 : f.seed) | 0) + i * 37;
    parts.push(yield* bakeGroup(list[i].shapes, f, ppm, clip, bounds));
  }
  // Each pixel belongs to the piece it is deepest inside; later pieces win ties.
  const out = parts[0];
  const N = out.w * out.h;
  for (let i = 0; i < N; i++) {
    let best = 0, bd = parts[0].sdf[i];
    const j = i * 4;
    let alpha = parts[0].diffuse[j + 3];
    for (let g = 1; g < parts.length; g++) {
      const d = parts[g].sdf[i];
      alpha += parts[g].diffuse[j + 3]; // abutting pieces must not leave a seam
      if (d <= bd) { bd = d; best = g; }
    }
    if (best !== 0) {
      const src = parts[best];
      for (let c = 0; c < 3; c++) {
        out.diffuse[j + c] = src.diffuse[j + c];
        out.normal[j + c] = src.normal[j + c];
        out.material[j + c] = src.material[j + c];
      }
    }
    out.diffuse[j + 3] = alpha;
  }
  return out;
}

/** Unlit, self-illuminated shape (material B = 1). */
export function bakeEmissive(shapes, color, ppm) {
  const R = rasterShapes(shapes, ppm);
  const { w, h, sdf } = R;
  const N = w * h;
  const diffuse = new Uint8ClampedArray(N * 4);
  const normal = new Uint8ClampedArray(N * 4);
  const material = new Uint8ClampedArray(N * 4);
  const cr = (color >> 16) & 255, cg = (color >> 8) & 255, cb = color & 255;
  let maxDepth = 1;
  for (let i = 0; i < N; i++) if (-sdf[i] > maxDepth) maxDepth = -sdf[i];
  for (let i = 0; i < N; i++) {
    const d = sdf[i], j = i * 4;
    const core = clamp01(-d / maxDepth);
    const k = core * core * 0.6; // hotter (whiter) toward the middle
    diffuse[j] = cr + (255 - cr) * k;
    diffuse[j + 1] = cg + (255 - cg) * k;
    diffuse[j + 2] = cb + (255 - cb) * k;
    diffuse[j + 3] = clamp01(0.5 - d) * 255;
    normal[j] = 128; normal[j + 1] = 128; normal[j + 2] = 255; normal[j + 3] = 255;
    material[j] = 0; material[j + 1] = 255; material[j + 2] = 255; material[j + 3] = 255;
  }
  return { w, h, diffuse, normal, material, originX: R.originX, originY: R.originY };
}

// ------------------------------------------------------------------- tiles

/**
 * Opaque square plate tile (terrain / backdrop wall). The tile is split into
 * 1..4 panels with seams, bolts, per-panel rust variation.
 */
export function bakeTile(finish, size, ppm, opts = {}) { return drain(bakeTileSteps(finish, size, ppm, opts)); }

/** bakeTile, resumable (see bakePartSteps). */
export function* bakeTileSteps(finish, size, ppm, opts = {}) {
  const fin = resolveFinish(finish);
  const rng = mulberry32(fin.seed * 7919 + 13);
  const S = size;
  const soft = !!(fin.def.wood || fin.def.stone);   // no bolts in planks or concrete
  const layout = fin.def.wood ? 0 : Math.floor(rng() * 5);
  const sx = Math.round(S * (0.4 + rng() * 0.2)), sy = Math.round(S * (0.4 + rng() * 0.2));
  let rects;
  if (layout === 0) rects = [[0, 0, S, S]];
  else if (layout === 1) rects = [[0, 0, sx, S], [sx, 0, S, S]];
  else if (layout === 2) rects = [[0, 0, S, sy], [0, sy, S, S]];
  else if (layout === 3) rects = [[0, 0, sx, sy], [sx, 0, S, sy], [0, sy, sx, S], [sx, sy, S, S]];
  else rects = [[0, 0, sx, S], [sx, 0, S, sy], [sx, sy, S, S]];

  const N = S * S;
  const sdf = new Float32Array(N);
  const panelIdx = new Uint8Array(N);
  const panelShade = [], panelRust = [], panelVent = [];
  const rivets = [];
  const rr = 0.04 * ppm, inset = 0.2 * ppm;
  rects.forEach((r, p) => {
    panelShade.push((rng() - 0.5) * 0.16);
    panelRust.push((rng() - 0.5) * 0.3 * Math.min(1, fin.rust * 4));
    const pw = r[2] - r[0], ph = r[3] - r[1];
    panelVent.push(!!opts.vents && rng() < 0.3 && pw > S * 0.3 && ph > S * 0.3);
    for (let y = r[1]; y < r[3]; y++) {
      for (let x = r[0]; x < r[2]; x++) {
        const cxp = x + 0.5, cyp = y + 0.5;
        sdf[y * S + x] = fin.def.wood ? -S : -Math.min(cxp - r[0], r[2] - cxp, cyp - r[1], r[3] - cyp) + 0.4;
        panelIdx[y * S + x] = p;
      }
    }
    if (panelVent[p] || soft) return;
    const nx = Math.max(1, Math.round(pw / (1.0 * ppm))), ny = Math.max(1, Math.round(ph / (1.0 * ppm)));
    for (let k = 0; k <= nx; k++) {
      const x = r[0] + inset + ((pw - inset * 2) * k) / nx;
      rivets.push({ x, y: r[1] + inset, r: rr }, { x, y: r[3] - inset, r: rr });
    }
    for (let k = 1; k < ny; k++) {
      const y = r[1] + inset + ((ph - inset * 2) * k) / ny;
      rivets.push({ x: r[0] + inset, y, r: rr }, { x: r[2] - inset, y, r: rr });
    }
  });
  yield;

  return yield* bake(S, S, sdf, {
    def: fin.def, rgb: fin.rgb, rust: fin.rust, moss: fin.moss, detail: 'plate', seed: fin.seed, ppm,
    rivets, opaque: true, noGroove: true, seam: !fin.def.wood, maxDepth: 0.5 * ppm,
    panelIdx, panelShade, panelRust, panelVent,
    noiseX: (fin.seed % 97) * 131, noiseY: (fin.seed % 89) * 173
  });
}

/**
 * Edge trim strip for terrain: outer edge at the top of the texture, bevelled
 * and worn bright, fading to transparent toward the inside. Uniform along x so
 * it can be stretched along an edge of any length.
 */
export function bakeTrim(finish, ppm) {
  const fin = resolveFinish(finish);
  const w = 8, h = Math.max(8, Math.round(0.2 * ppm));
  const N = w * h;
  const diffuse = new Uint8ClampedArray(N * 4);
  const normal = new Uint8ClampedArray(N * 4);
  const material = new Uint8ClampedArray(N * 4);
  const bevelW = h * 0.55, edge = 1.5;
  const H = new Float32Array(N);
  for (let y = 0; y < h; y++) {
    const depth = y + 0.5 - edge;
    const t = clamp01(depth / bevelW);
    const hgt = depth < 0 ? depth * 1.2 : bevelW * 0.8 * Math.sqrt(t * (2 - t));
    const fade = 1 - smoothstep(h * 0.5, h - 0.5, y + 0.5);
    const bright = 1.05 + (1 - t) * 0.35;
    for (let x = 0; x < w; x++) {
      const i = y * w + x, j = i * 4;
      H[i] = hgt;
      diffuse[j] = fin.rgb[0] * bright; diffuse[j + 1] = fin.rgb[1] * bright; diffuse[j + 2] = fin.rgb[2] * bright;
      diffuse[j + 3] = clamp01(depth + 0.5) * fade * 255;
      material[j] = clamp01(fin.def.metal * (1 - fin.rust * 0.5)) * 255;
      material[j + 1] = clamp01(fin.def.rough + fin.rust * 0.3) * 255;
      material[j + 2] = 0; material[j + 3] = 255;
    }
  }
  heightToNormal(w, h, H, normal, 1);
  return { w, h, diffuse, normal, material, edge };
}

/**
 * A strip of moss to lay along the top of a ledge: `edge` px of it stand proud of the surface, the rest creeps
 * down the face in tufts and drips. Repeats along x. Same layout as bakeTrim (outer edge at the top).
 */
export function bakeMossTrim(ppm, seed = 1) {
  const w = Math.round(4 * ppm), h = Math.max(12, Math.round(0.62 * ppm)), edge = Math.round(0.14 * ppm);
  const N = w * h, s = ppm / 64;
  const diffuse = new Uint8ClampedArray(N * 4), normal = new Uint8ClampedArray(N * 4), material = new Uint8ClampedArray(N * 4);
  const H = new Float32Array(N);
  // Periodic profiles: sums of whole-number waves, so the strip tiles.
  const wave = (x, k) => {
    let v = 0;
    for (let i = 1; i <= 6; i++) v += Math.sin((x / w) * Math.PI * 2 * (i + k) + hash2(i, k, seed) * 6.283) / (i * 0.6 + 0.6);
    return v * 0.3;
  };
  for (let x = 0; x < w; x++) {
    const top = edge * clamp01(0.45 - wave(x, 1) * 1.2);                       // how far it stands above the ledge
    const drip = (h - edge - 1) * clamp01(0.42 + wave(x, 7) * 0.9 + (wave(x * 5, 3) > 0.18 ? 0.3 : 0));   // how far it hangs
    for (let y = 0; y < h; y++) {
      const i = y * w + x, j = i * 4;
      const above = y < edge ? (y - top) : Math.min(y - top, edge + drip - y);
      const sp = hash2(x, y, seed + 9), k2 = vnoise(x * 0.16 / s, y * 0.16 / s, seed + 5);
      const a = clamp01(above * 0.7 + (sp - 0.5) * 1.2);
      const body = clamp01(above / (5 * s));
      H[i] = a > 0 ? (1.2 + body * 2.2 + (sp - 0.5) * 2 + k2) * s : 0;
      const tuft = (0.7 + 0.5 * sp) * (0.8 + 0.25 * body);
      diffuse[j] = (MOSS_DARK[0] + (MOSS_LIGHT[0] - MOSS_DARK[0]) * k2) * tuft;
      diffuse[j + 1] = (MOSS_DARK[1] + (MOSS_LIGHT[1] - MOSS_DARK[1]) * k2) * tuft;
      diffuse[j + 2] = (MOSS_DARK[2] + (MOSS_LIGHT[2] - MOSS_DARK[2]) * k2) * tuft;
      diffuse[j + 3] = a * 255;
      material[j] = 0; material[j + 1] = 255; material[j + 2] = 0; material[j + 3] = 255;
    }
  }
  heightToNormal(w, h, H, normal, 1);
  return { w, h, diffuse, normal, material, edge };
}

/** Soft radial falloff used for additive glows. White; tint to colour. */
export function bakeGlow(size) {
  const data = new Uint8ClampedArray(size * size * 4);
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - c, y + 0.5 - c) / c;
      let v = 0;
      if (r < 1) {
        const q = 1 - r * r;
        v = q * q * q * 0.75 + Math.exp(-r * r * 18) * 0.25;
      }
      // Dither to hide 8-bit banding in the long tail.
      v = v * 255 + (hash2(x, y, 5) - 0.5);
      const j = (y * size + x) * 4;
      data[j] = 255; data[j + 1] = 255; data[j + 2] = 255; data[j + 3] = v;
    }
  }
  return data;
}

// ---------------------------------------------------------- effect sprites
// The textured particles of the arena's effects (render/fx.js). Each returns straight RGBA, white or grey (tint
// it), with a little dither in the alpha against banding. `seed` varies the shape.

const putFx = (data, j, lum, a, x, y, seed) => {
  const l = clamp01(lum) * 255;
  data[j] = l; data[j + 1] = l; data[j + 2] = l;
  data[j + 3] = clamp01(a) * 255 + (a > 0.004 ? hash2(x, y, seed) - 0.5 : 0);
};
// Two broad octaves only: billows, not grain (fbm's third octave speckles a small sprite). Each octave's lattice
// is turned a different way, so the lumps do not line up into squares.
const billow = (x, y, seed) => vnoise(0.8 * x - 0.6 * y, 0.6 * x + 0.8 * y, seed) * 0.65 + vnoise(0.5 * x + 1.79 * y + 11.3, 1.79 * x - 0.5 * y - 4.1, seed + 1) * 0.35;

/**
 * A soft puff of smoke: a round body whose edge wanders with the angle, thick and thin patches inside it, and its
 * grey shaded as if lit from above, so a tinted puff keeps some volume.
 */
export function bakeSmokePuff(size, seed = 1) {
  const data = new Uint8ClampedArray(size * size * 4), c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - c) / c, v = (y + 0.5 - c) / c, r = Math.hypot(u, v), j = (y * size + x) * 4;
      if (r >= 1) { putFx(data, j, 1, 0, x, y, seed); continue; }
      const ca = u / (r || 1), sa = v / (r || 1);
      const edge = 0.6 + 0.34 * billow(ca * 1.5 + 4.3, sa * 1.5 + 7.1, seed);   // where it thins out, by angle
      const body = smoothstep(0, 0.6, 1 - r / edge);
      const lumps = billow(u * 1.6 + 13.7, v * 1.6 + 3.1, seed + 3);
      const a = body * clamp01(0.45 + 1.1 * (lumps - 0.35));
      const lum = 0.6 + 0.3 * clamp01(0.5 - v * 0.6 - u * 0.15) + 0.3 * (lumps - 0.5);
      putFx(data, j, lum, a * 0.95, x, y, seed);
    }
  }
  return data;
}

/** A hot blob of flame: denser and rounder than a puff, brightest in the middle, boiling with noise. */
export function bakeFireBlob(size, seed = 1) {
  const data = new Uint8ClampedArray(size * size * 4), c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - c) / c, v = (y + 0.5 - c) / c, r = Math.hypot(u, v), j = (y * size + x) * 4;
      if (r >= 1) { putFx(data, j, 1, 0, x, y, seed); continue; }
      const ca = u / (r || 1), sa = v / (r || 1);
      const edge = 0.68 + 0.36 * billow(ca * 1.6 + 2.2, sa * 1.6 + 5.9, seed);
      const q = clamp01(1 - (r / edge) * (r / edge)), body = Math.pow(q, 1.3);
      const boil = billow(u * 1.9 + 7.7, v * 1.9 + 1.3, seed + 5);
      putFx(data, j, 0.62 + 0.38 * body + 0.25 * (boil - 0.5), body * clamp01(0.5 + 0.9 * (boil - 0.3)), x, y, seed);
    }
  }
  return data;
}

/** A soft ring, its bright band at 0.8 of the radius over a fainter wake inside it, its strength wavering round it. */
export function bakeSoftRing(size, seed = 1) {
  const data = new Uint8ClampedArray(size * size * 4), c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - c) / c, v = (y + 0.5 - c) / c, r = Math.hypot(u, v), j = (y * size + x) * 4;
      const ca = u / (r || 1), sa = v / (r || 1);
      const band = Math.exp(-(((r - 0.8) / 0.07) ** 2)), wake = 0.3 * Math.exp(-(((r - 0.66) / 0.13) ** 2));
      const mod = 0.45 + 0.9 * clamp01(fbm(ca * 2 + 5.5, sa * 2 + 1.5, seed) - 0.1);
      putFx(data, j, 1, (band + wake) * mod * smoothstep(1, 0.93, r), x, y, seed);
    }
  }
  return data;
}

/** A spark's streak, w x h: its head at the right (+x, the way it flies), hot and thin, its tail fading to the left. */
export function bakeStreak(w, h) {
  const data = new Uint8ClampedArray(w * h * 4), c = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w, v = (y + 0.5 - c) / c, j = (y * w + x) * 4;
      const along = Math.pow(u, 1.6) * smoothstep(1, 0.86, u);
      const a = along * Math.exp(-((v / 0.38) ** 2)) * 0.85 + Math.pow(u, 3) * smoothstep(1, 0.9, u) * Math.exp(-((v / 0.16) ** 2)) * 0.4;
      putFx(data, j, 1, a, x, y, 3);
    }
  }
  return data;
}

/** An ember: a small hot point in a soft glow. */
export function bakeEmber(size) {
  const data = new Uint8ClampedArray(size * size * 4), c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - c, y + 0.5 - c) / c, j = (y * size + x) * 4;
      putFx(data, j, 1, r < 1 ? 0.55 * Math.exp(-r * r * 7) + 0.45 * Math.exp(-r * r * 40) : 0, x, y, 9);
    }
  }
  return data;
}

/** A soft bar, w x h, the same all along x and falling off across y: stretched into a line of light. */
export function bakeBar(w, h) {
  const data = new Uint8ClampedArray(w * h * 4), c = h / 2;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5 - c) / c, a = Math.exp(-((v / 0.42) ** 2));
    for (let x = 0; x < w; x++) putFx(data, (y * w + x) * 4, 1, a, x, y, 4);
  }
  return data;
}

/**
 * A deflector bubble seen from the side: almost clear in the middle, thickening towards the edge (a sphere's shell
 * is seen through more of itself there), a bright rim at 0.93 of the radius, a slow marbling through all of it and a
 * soft glint up and to the left where the arena's light catches it.
 */
export function bakeBubble(size, seed = 1) {
  const data = new Uint8ClampedArray(size * size * 4), c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - c) / c, v = (y + 0.5 - c) / c, r = Math.hypot(u, v), j = (y * size + x) * 4;
      if (r >= 1) { putFx(data, j, 1, 0, x, y, seed); continue; }
      const marble = clamp01(0.55 + 1.1 * (billow(u * 2.6 + 3.7, v * 2.6 + 8.9, seed) - 0.5));
      const ca = u / (r || 1), sa = v / (r || 1);
      const rimMod = 0.7 + 0.3 * billow(ca * 2.2 + 1.1, sa * 2.2 + 6.3, seed + 2);
      const rim = Math.exp(-(((r - 0.93) / 0.035) ** 2)) * rimMod;
      const shell = (0.06 + 0.32 * Math.pow(r, 5)) * (0.6 + 0.6 * marble);
      const glint = 0.3 * Math.exp(-((u + 0.38) ** 2 + (v + 0.45) ** 2) / 0.018);
      const a = (shell + rim * 0.85 + glint) * smoothstep(1, 0.965, r);
      putFx(data, j, 0.82 + 0.18 * clamp01(0.5 - v * 0.6 - u * 0.3) + glint, a, x, y, seed);
    }
  }
  return data;
}

/**
 * A field fanning out from a point, for something that acts in a cone (the electromagnet): w wide, tall enough for
 * `half` radians either side of the axis. The point is at the left edge's middle and the range is the full width, so
 * a sprite with its origin there, turned to the axis and scaled to range / w px, covers exactly what the cone does.
 * Strongest at the point, thinning to nothing at the range itself, with a faint lip just inside it so the reach
 * reads; faint streaks run along the field lines; the sides fade out by the true half-angle. `arc` instead bakes
 * only a thin band of it at 0.92 of the width (pulses that run inwards). Returns { data, w, h }.
 */
export function bakeConeField(w, half, { arc = false, seed = 1 } = {}) {
  const h = Math.ceil(2 * w * Math.sin(Math.min(half * 1.02, Math.PI / 2))) + 4, cy = h / 2;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = (x + 0.5) / w, py = (y + 0.5 - cy) / w, r = Math.hypot(px, py), th = Math.abs(Math.atan2(py, px)), j = (y * w + x) * 4;
      const side = 1 - smoothstep(half * 0.72, half, th);
      if (side <= 0 || r >= 1) { putFx(data, j, 1, 0, x, y, seed); continue; }
      let a;
      if (arc) a = Math.exp(-(((r - 0.92) / 0.035) ** 2)) * (0.75 + 0.25 * vnoise(th * 9, 3.3, seed));
      else {
        const body = Math.pow(1 - r, 0.75) * smoothstep(0, 0.1, r);
        const lines = 0.55 + 0.45 * vnoise(Math.atan2(py, px) * 26 + 5.1, r * 1.6, seed + 4);
        const lip = 0.5 * Math.exp(-(((r - 0.955) / 0.022) ** 2));
        a = 0.55 * body * lines + lip;
      }
      putFx(data, j, 0.85 + 0.15 * (1 - r), a * side * smoothstep(1, 0.985, r), x, y, seed);
    }
  }
  return { data, w, h };
}

/**
 * The bubble's rim, but only an arc of it: `half` radians either side of +x (a Riot Plate's field, the Aegis Plate
 * braced). size x size, centred, the rim at 0.93 of the radius like bakeBubble's, a little of the shell behind it.
 */
export function bakeShieldArc(size, half, seed = 1) {
  const data = new Uint8ClampedArray(size * size * 4), c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5 - c) / c, v = (y + 0.5 - c) / c, r = Math.hypot(u, v), j = (y * size + x) * 4;
      const th = Math.abs(Math.atan2(v, u)), side = 1 - smoothstep(half * 0.8, half, th);
      if (r >= 1 || side <= 0) { putFx(data, j, 1, 0, x, y, seed); continue; }
      const rim = Math.exp(-(((r - 0.93) / 0.03) ** 2)) * (0.75 + 0.25 * vnoise(th * 7 + 1.7, 2.1, seed));
      const shell = 0.25 * Math.pow(r, 6) * smoothstep(0.5, 0.9, r);
      putFx(data, j, 1, (rim + shell) * side * smoothstep(1, 0.965, r), x, y, seed);
    }
  }
  return data;
}

/**
 * A tongue of flame, w x h: from a rounded root at the left it swells to its widest a sixth of the way along, then
 * thins in a curve to a soft point at the right, fading as it goes, with a little flicker in it.
 */
export function bakeFlame(w, h) {
  const data = new Uint8ClampedArray(w * h * 4), c = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w, v = (y + 0.5 - c) / c, j = (y * w + x) * 4;
      const half = 0.9 * Math.pow(1 - u, 1.8) * Math.sqrt(Math.min(1, (u + 0.05) / 0.18));
      const flick = 0.78 + 0.22 * billow(u * 5 + 3.3, v * 2.2 + 8.1, 6);
      const a = half > 0.01 ? Math.exp(-((v / half) ** 2) * 2.4) * Math.pow(1 - u, 0.6) * smoothstep(0, 0.07, u) * flick : 0;
      putFx(data, j, 1, a, x, y, 6);
    }
  }
  return data;
}
