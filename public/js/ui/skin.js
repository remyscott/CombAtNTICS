// The page skin: the game's own baked metal (render/textures.js) as CSS backgrounds.
// A handful of small tiles are baked once, lit by one fixed lamp through their normal maps, and published on <html>
// as custom properties holding data URLs:
//   --skin-wall    bolted wall plates with seams and rivets (page backdrops)
//   --skin-plate   dark gunmetal sheet (panel faces)
//   --skin-steel   brushed steel sheet (keys, header strips)
//   --skin-rust    rusted sheet (trim)
//   --skin-brass   brass sheet (small accents)
//   --skin-hazard  chipped hazard paint (warning strips)
//   --skin-paint   chipped furnace-orange paint over steel (the primary key)
// css/base.css reads each one through a flat-colour fallback, so the page is whole before this runs and if it never
// does. Sheets are seamless (cut from the middle of a big plate and wrapped); the wall keeps its seams on purpose.
// Everything above installSkin() is pure (no DOM), so `node` can run it.
import { bakeTile, bakePart } from '../render/textures.js';

const VERSION = 3;                       // bump to drop cached tiles after changing a recipe
const KEY = 'combantics.skin';

// level: the mean luminance (0..255) the lit tile is scaled to. The CSS fallback colours and the text contrast are
// chosen against these, so a change in the bakers cannot make a panel too bright to read on.
export const SKINS = [
  { name: 'plate',  kind: 'sheet', finish: { metal: 'dark', rust: 0.26, seed: 11 },                 level: 27,  spec: 0.5, contrast: 1.5 },
  { name: 'steel',  kind: 'sheet', finish: { metal: 'steel', rust: 0.07, seed: 23 },                level: 50,  spec: 0.7, contrast: 1.3 },
  { name: 'paint',  kind: 'sheet', finish: { metal: 'painted', tint: 0xf26a1c, rust: 0.04, seed: 5 }, level: 128, spec: 0.25 },
  { name: 'wall',   kind: 'tile',  finish: { metal: 'wall', rust: 0.3, seed: 9 },                   level: 17,  spec: 0.6, contrast: 1.2 },
  { name: 'hazard', kind: 'sheet', finish: { metal: 'hazard', rust: 0.1, seed: 9 },                 level: 96,  spec: 0.3, stripes: true },
  { name: 'rust',   kind: 'sheet', finish: { metal: 'steel', rust: 0.8, seed: 31 },                 level: 58,  spec: 0.4 },
  { name: 'brass',  kind: 'sheet', finish: { metal: 'brass', rust: 0.04, seed: 17 },                level: 120, spec: 0.8 },
];

// The lamp: up and to the left of the page, a little towards the viewer. Normal maps are +x right, +y up.
const LIGHT = norm3(-0.46, 0.62, 0.64);
const HALF = norm3(LIGHT[0], LIGHT[1], LIGHT[2] + 1);   // Blinn half vector for a viewer straight on
function norm3(x, y, z) { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; }

/** Light a baked { w, h, diffuse, normal, material } with the fixed lamp. Returns opaque RGBA. */
export function shade(maps, { spec = 0.5 } = {}) {
  const { w, h, diffuse, normal, material } = maps;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < out.length; j += 4) {
    const nx = normal[j] / 127.5 - 1, ny = normal[j + 1] / 127.5 - 1, nz = normal[j + 2] / 127.5 - 1;
    const ndl = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
    const ndh = Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]);
    const metal = material[j] / 255, rough = material[j + 1] / 255;
    const lit = 0.34 + 0.9 * ndl;
    const gloss = Math.pow(ndh, 6 + 70 * (1 - rough) * (1 - rough)) * metal * spec;
    for (let c = 0; c < 3; c++) {
      const a = diffuse[j + c];
      out[j + c] = a * lit + (110 + a * 0.6) * gloss;   // a metal's highlight takes its own colour
    }
    out[j + 3] = 255;
  }
  return out;
}

/** Scale RGB so the mean luminance is `level` (0..255), then stretch each pixel's distance from that mean by `contrast`. */
export function setLevel(rgba, level, contrast = 1) {
  let sum = 0;
  for (let j = 0; j < rgba.length; j += 4) sum += 0.2126 * rgba[j] + 0.7152 * rgba[j + 1] + 0.0722 * rgba[j + 2];
  const mean = sum / (rgba.length / 4);
  const k = mean > 0.5 ? level / mean : 1;
  for (let j = 0; j < rgba.length; j += 4) {
    const r = rgba[j] * k, g = rgba[j + 1] * k, b = rgba[j + 2] * k;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const m = l > 0.5 ? Math.max(0, level + (l - level) * contrast) / l : 1;   // keeps the hue
    rgba[j] = r * m; rgba[j + 1] = g * m; rgba[j + 2] = b * m;
  }
}

/** Cut a size x size tile out of a (size + lap) square and cross-fade the lap across both edges so it repeats. */
export function wrapTile(rgba, full, size) {
  const lap = full - size;
  const out = new Uint8ClampedArray(size * size * 4);
  const wt = (v) => { if (v >= lap) return 1; const t = v / lap; return t * t * (3 - 2 * t); };
  for (let y = 0; y < size; y++) {
    const wy = wt(y);
    for (let x = 0; x < size; x++) {
      const wx = wt(x);
      const a = (y * full + x) * 4, b = (y * full + x + size) * 4, c = ((y + size) * full + x) * 4, d = ((y + size) * full + x + size) * 4;
      const o = (y * size + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const near = wx < 1 ? rgba[b + ch] + (rgba[a + ch] - rgba[b + ch]) * wx : rgba[a + ch];
        if (wy < 1) {
          const far = wx < 1 ? rgba[d + ch] + (rgba[c + ch] - rgba[d + ch]) * wx : rgba[c + ch];
          out[o + ch] = far + (near - far) * wy;
        } else out[o + ch] = near;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Bake one skin at `size` px a side (a sheet), or 1.5 x size (the wall). Returns { w, h, data }. Pure. */
export function bakeSkin(skin, size) {
  let maps, w;
  if (skin.kind === 'tile') {
    w = Math.round(size * 1.5);
    maps = bakeTile(skin.finish, w, size / 2);
    const data = shade(maps, skin);
    setLevel(data, skin.level, skin.contrast);
    return { w, h: w, data };
  }
  // A sheet: a window in the middle of a 12 m plate, clear of its bevel, groove and rivets. Hazard stripes repeat
  // every 0.48 m, so that sheet is baked at a scale where a whole number of them fits the tile.
  const lap = Math.round(size / 4), full = size + lap;
  const ppm = skin.stripes ? size / (0.48 * 4) : size / 2;
  const span = full / ppm, at = -span / 2;
  const plate = [{ t: 'poly', pts: [[-6, -6], [6, -6], [6, 6], [-6, 6]] }];
  maps = bakePart(plate, skin.finish, ppm, { minX: at, minY: at, maxX: at + span, maxY: at + span, maxDepth: ppm });
  if (maps.w < full || maps.h < full) throw new Error('skin: baked sheet is smaller than asked for');
  let lit = shade(maps, skin);
  if (maps.w !== full) {   // rounding gave a pixel more: take the top-left square
    const cut = new Uint8ClampedArray(full * full * 4);
    for (let y = 0; y < full; y++) cut.set(lit.subarray(y * maps.w * 4, (y * maps.w + full) * 4), y * full * 4);
    lit = cut;
  }
  const data = wrapTile(lit, full, size);
  setLevel(data, skin.level, skin.contrast);
  return { w: size, h: size, data };
}

/** Tile edge in px for a root font size and pixel ratio: sheets show at 8rem. */
export function tileSize(rootPx, dpr) {
  const px = 8 * rootPx * Math.min(dpr || 1, 2);
  return px <= 112 ? 96 : px <= 176 ? 128 : 192;
}

// ---------------------------------------------------------------------------------------------------- browser

function publish(name, url) {
  document.documentElement.style.setProperty(`--skin-${name}`, `url("${url}")`);
}

function encode(tile) {
  const canvas = document.createElement('canvas');
  canvas.width = tile.w; canvas.height = tile.h;
  canvas.getContext('2d').putImageData(new ImageData(tile.data, tile.w, tile.h), 0, 0);
  return canvas.toDataURL('image/webp', 0.92);   // browsers without a WebP encoder answer with a PNG
}

const idle = (fn) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 60));

/**
 * Publish the skin. Tiles cached this session go on at once; otherwise they are baked one per idle slice and cached.
 * Never throws: on any failure the flat-colour fallbacks in base.css stay.
 */
export function installSkin() {
  try {
    const root = document.documentElement;
    const size = tileSize(parseFloat(getComputedStyle(root).fontSize) || 16, window.devicePixelRatio || 1);
    const key = `${KEY}.v${VERSION}.${size}`;
    let cached = null;
    try { cached = JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { /* blocked or corrupt: bake */ }
    if (cached && SKINS.every((s) => typeof cached[s.name] === 'string' && cached[s.name].startsWith('data:image/'))) {
      for (const s of SKINS) publish(s.name, cached[s.name]);
      root.dataset.skin = 'on';
      return;
    }
    const urls = {};
    let i = 0;
    const next = () => {
      try {
        const s = SKINS[i++];
        urls[s.name] = encode(bakeSkin(s, size));
        publish(s.name, urls[s.name]);
        if (i < SKINS.length) { idle(next); return; }
        root.dataset.skin = 'on';
        try { sessionStorage.setItem(key, JSON.stringify(urls)); } catch { /* no room or no storage: bake again next load */ }
      } catch (err) {
        console.warn('skin: baking stopped, the flat colours stay', err);
      }
    };
    idle(next);
  } catch (err) {
    console.warn('skin: not installed', err);
  }
}
