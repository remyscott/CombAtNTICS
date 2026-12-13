// The page skin: the game's own baked metal (render/textures.js) as CSS backgrounds, and the lamp that follows
// the pointer over it.
// A handful of small tiles are baked once, lit by one fixed lamp through their normal maps, and published on <html>
// as custom properties holding data URLs. Every one is a clean, machined finish: no rust, and the grain is pressed
// close to the tile's mean so a repeat never shows.
//   --skin-wall    near-black gunmetal, barely brushed (page backdrops)
//   --skin-plate   brushed dark steel (panel faces, straps)
//   --skin-steel   brushed steel, a clear step lighter (keys)
//   --skin-paint   orange anodised aluminium (the primary key)
//   --skin-brass   brass sheet (small accents)
// css/base.css reads each one through a flat-colour fallback, so the page is whole before this runs and if it never
// does. Warning stripes and the old rusted sheet are plain CSS there (--img-hazard, --img-rust); nothing is baked
// for them. Sheets are seamless (cut from the middle of a big plate and wrapped).
// Everything above the browser half is pure (no DOM), so `node` can run it.
import { bakeTile, bakePart } from '../render/textures.js';

const VERSION = 4;                       // bump to drop cached tiles after changing a recipe
const KEY = 'combantics.skin';

// level: the mean luminance (0..255) the lit tile is scaled to; contrast: how far a pixel may sit from that mean
// (1 = as baked). The CSS fallback colours (--bg, --s1, --s3 in base.css) are these tiles' means, and the text
// colours are checked against them in test/skin.test.js, so a change in the bakers cannot make a panel unreadable.
export const SKINS = [
  { name: 'wall',  kind: 'sheet', finish: { metal: 'wall', tint: 0x48586a, rust: 0, seed: 9 },       level: 10.7, spec: 0.3, contrast: 0.4 },
  { name: 'plate', kind: 'sheet', finish: { metal: 'dark', tint: 0x545f72, rust: 0, seed: 11 },      level: 31.6, spec: 0.5, contrast: 0.5 },
  { name: 'steel', kind: 'sheet', finish: { metal: 'steel', tint: 0x707e92, rust: 0, seed: 23 },     level: 60.2, spec: 0.6, contrast: 0.25 },
  { name: 'paint', kind: 'sheet', finish: { metal: 'aluminium', tint: 0xff6f1c, rust: 0, seed: 5 },  level: 128,  spec: 0.4, contrast: 0.35 },
  { name: 'brass', kind: 'sheet', finish: { metal: 'brass', rust: 0, seed: 17 },                     level: 120,  spec: 0.8, contrast: 0.45 },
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

/** Bake one skin at `size` px a side (a sheet), or 1.5 x size (kind 'tile': a wall with seams, unused now). Returns { w, h, data }. Pure. */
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
  installLamp();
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

// ------------------------------------------------------------------------------------------------------ lamp
// One soft light that follows the pointer over the pages: #lamp (css/base.css), a fixed disc blended over
// everything under it with `overlay`, so bright metal answers more than the dark wall and keys lift as it nears.
// It is moved with a transform only (no layout, no style on any other element), at most once a frame, from one
// passive listener. It is dark in a match (body[data-state="game"]), under prefers-reduced-motion, for touch, and
// over anything inside [data-lamp="off"].

/** Start the lamp. Safe to call once; never throws. */
export function installLamp() {
  try {
    if (document.getElementById('lamp') || typeof matchMedia !== 'function') return;
    if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    const el = document.createElement('div');
    el.id = 'lamp';
    el.setAttribute('aria-hidden', 'true');
    document.body.append(el);
    let x = 0, y = 0, target = null, queued = false, lit = false;
    const frame = () => {
      queued = false;
      const on = !!target && !still.matches && document.body.dataset.state !== 'game' && !target.closest?.('[data-lamp="off"]');
      if (on) el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      if (on !== lit) { lit = on; el.classList.toggle('is-on', on); }
    };
    const ask = () => { if (!queued) { queued = true; requestAnimationFrame(frame); } };
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      x = e.clientX; y = e.clientY; target = e.target;
      ask();
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { target = null; ask(); }, { passive: true });
    addEventListener('blur', () => { target = null; ask(); });
  } catch (err) {
    console.warn('skin: no lamp', err);
  }
}
