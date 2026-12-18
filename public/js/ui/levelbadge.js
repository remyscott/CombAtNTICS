// A mech's level as a badge: the number in a geometric shape that gets grander as the level climbs. A circle of
// plain steel at the start; a bronze diamond, a silver pentagon, a gold hexagon; then glowing shapes (a teal
// octagon, a violet star, a crimson star) and a white-gold sunburst at 15. Lobbies that run on past that climb on: a
// prismatic star at 16, a void star in a tilted orbit at 18, and at 20 the apex, a double sunburst in a halo with a
// crown of points. One canvas drawing serves both
// the name tag over a mech (as a Phaser texture) and the scoreboard (as an image).
//
// A badge cosmetic (shared/cosmetics.js, slot 'badge') redraws the same shapes another way: 'badge-signal' casts them
// in the wearer's account colour, 'badge-neon' draws them as a lit tube outline in it, 'badge-gilded' makes every
// level gold; 'badge-ember', 'badge-steel', 'badge-prism' and 'badge-hazard' (FLAT) recolour every level in one
// material. levelBadge(level, size, style, color): style an item id or null, color 0xRRGGBB (the reactor light).
import { START_POINTS, MAX_POINTS } from '/shared/upgrades.js';
import { mixColor, hexColor } from '/shared/cosmetics.js';

// Each tier: the shape, its two fill colours (light, dark), the rim, the number's colour, and a glow (or none).
const TIERS = [
  { min: 0,  shape: 'circle',          hi: '#5a636d', lo: '#262b31', rim: '#9aa3ad', ink: '#e6eaee', glow: null },
  { min: 4,  shape: ['poly', 4, 0],    hi: '#c98a52', lo: '#5a3418', rim: '#e8b27e', ink: '#fff1e2', glow: null },
  { min: 6,  shape: ['poly', 5, 0],    hi: '#dfe6ec', lo: '#5d6873', rim: '#ffffff', ink: '#14181c', glow: null, dark: true },
  { min: 8,  shape: ['poly', 6, 0.5],  hi: '#ffe08a', lo: '#9a6a10', rim: '#fff3c4', ink: '#2a1c00', glow: 'rgba(255,200,80,0.55)', dark: true },
  { min: 10, shape: ['poly', 8, 0.5],  hi: '#5ff0e0', lo: '#0b5a63', rim: '#c9fff8', ink: '#ffffff', glow: 'rgba(60,230,220,0.85)', ring: true },
  { min: 12, shape: ['star', 8, 0.62], hi: '#d49bff', lo: '#4a1478', rim: '#f2dcff', ink: '#ffffff', glow: 'rgba(190,110,255,0.9)', ring: true, core: '#2a0b45' },
  { min: 14, shape: ['star', 12, 0.7], hi: '#ff7a5a', lo: '#6a0a12', rim: '#ffd27a', ink: '#ffffff', glow: 'rgba(255,90,60,0.95)', ring: true, core: '#3a0508' },
  { min: 15, shape: ['star', 16, 0.66], hi: '#fffbe8', lo: '#d08a10', rim: '#ffffff', ink: '#3a2200', glow: 'rgba(255,220,120,1)', ring: true, core: '#ffcf4a', rays: true, dark: true },
  // Past 15 (lobbies with a higher last level).
  { min: 16, shape: ['star', 10, 0.64], hi: '#ffffff', lo: '#7a5cff', rim: '#ffffff', ink: '#ffffff', glow: 'rgba(170,140,255,1)', ring: true, core: '#1c1240', conic: true, halo: 'rgba(200,180,255,0.9)' },
  { min: 18, shape: ['star', 8, 0.58], hi: '#7fd8ff', lo: '#06081a', rim: '#bfe9ff', ink: '#e9f7ff', glow: 'rgba(80,170,255,1)', ring: true, core: '#020311', twin: '#3d1a7a', orbit: 'rgba(140,210,255,0.95)' },
  { min: 20, shape: ['star', 16, 0.66], hi: '#ffffff', lo: '#e0a020', rim: '#ffffff', ink: '#3a2200', glow: 'rgba(255,235,160,1)', ring: true, core: '#ffd75a', rays: 24, dark: true, twin: '#ff9a3a', halo: 'rgba(255,240,190,1)', crown: true },
];
const ART_MAX = Math.max(MAX_POINTS, 20);   // the level the badge reaches its full size at

const tierOf = (level) => {
  let t = TIERS[0];
  for (const x of TIERS) if (level >= x.min) t = x;
  return t;
};

function path(ctx, shape, r) {
  ctx.beginPath();
  if (shape === 'circle') { ctx.arc(0, 0, r, 0, Math.PI * 2); return; }
  const [kind, n, k] = shape;
  if (kind === 'poly') {
    const rot = -Math.PI / 2 + (k * Math.PI) / n;
    for (let i = 0; i < n; i++) {
      const a = rot + (i * Math.PI * 2) / n;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
  } else {
    for (let i = 0; i < n * 2; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / n, rr = i % 2 ? r * k : r;
      ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
  }
  ctx.closePath();
}

const cache = new Map();
const rgba = (c, a) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
const GOLD = { hi: '#ffe08a', lo: '#9a6a10', rim: '#fff3c4', ink: '#2a1c00', glow: 'rgba(255,200,80,0.75)', dark: true, core: '#5a3a00' };

// A tier as a badge style draws it.
function styled(t, style, color) {
  if (style === 'badge-gilded') return { ...t, ...GOLD, conic: false, twin: t.twin ? '#b07a18' : null, ...(t.rays ? { core: '#ffcf4a' } : {}) };
  if (style === 'badge-signal') {
    return { ...t, hi: hexColor(mixColor(color, 0xffffff, 0.3)), lo: hexColor(mixColor(color, 0x000000, 0.68)),
      rim: hexColor(mixColor(color, 0xffffff, 0.6)), ink: '#ffffff', dark: false,
      glow: t.glow ? rgba(color, 0.9) : null, core: t.core ? hexColor(mixColor(color, 0x000000, 0.8)) : t.core,
      conic: false, twin: t.twin ? hexColor(mixColor(color, 0x000000, 0.5)) : null, halo: t.halo ? rgba(color, 0.9) : null, orbit: t.orbit ? rgba(color, 0.95) : null };
  }
  if (style === 'badge-neon') return { ...t, neon: true, hi: '#0b0d10', lo: '#05070a', rim: hexColor(mixColor(color, 0xffffff, 0.25)),
    ink: hexColor(mixColor(color, 0xffffff, 0.35)), dark: false, glow: rgba(color, 1), core: t.core ? '#05070a' : t.core, rays: false,
    conic: false, twin: t.twin ? '#05070a' : null, halo: t.halo ? rgba(color, 1) : null, orbit: t.orbit ? rgba(color, 1) : null, crown: false };
  // The plain recolours: every level in one material, keeping its shape and its extras.
  const flat = FLAT[style];
  if (flat) return { ...t, ...flat, glow: flat.glow && (t.glow || flat.always) ? flat.glow : null, core: t.core ? flat.core : t.core,
    twin: t.twin ? flat.core : null, halo: t.halo ? flat.glow || flat.rim : null, orbit: t.orbit ? flat.rim : null, conic: !!flat.conic };
  return t;
}
const FLAT = {
  'badge-ember':  { hi: '#ffd27a', lo: '#8a1a04', rim: '#ffe9b0', ink: '#ffffff', dark: false, glow: 'rgba(255,110,30,0.95)', always: true, core: '#3a0a02' },
  'badge-steel':  { hi: '#6a7790', lo: '#10141c', rim: '#aab6cc', ink: '#e6eefc', dark: false, glow: null, core: '#0a0d14', rays: false },
  'badge-prism':  { hi: '#ffffff', lo: '#7a5cff', rim: '#ffffff', ink: '#ffffff', dark: false, glow: 'rgba(170,140,255,0.9)', always: true, core: '#1c1240', conic: true },
  'badge-hazard': { hi: '#ffe24a', lo: '#c99a00', rim: '#111215', ink: '#111215', dark: true, glow: null, core: '#ffd400', rays: false, hazard: true },
};

// The badge for a level, drawn on a square canvas `size` pixels across (cached).
export function levelBadge(level, size = 64, style = null, color = 0x5ccaf0) {
  const lv = Math.max(0, Math.round(level ?? 0));
  const key = lv + '|' + size + '|' + (style || '') + '|' + (style === 'badge-signal' || style === 'badge-neon' ? color : '');
  if (cache.has(key)) return cache.get(key);
  const t = styled(tierOf(lv), style, color), p = Math.max(0, Math.min(1, (lv - START_POINTS) / (ART_MAX - START_POINTS)));
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  const s = size / 64;
  // The shape grows with the level, leaving the margin for its glow.
  const star = Array.isArray(t.shape) && t.shape[0] === 'star';
  const r = (star ? 27 : 20 + 4 * p) * s;

  // A halo ring behind the badge.
  if (t.halo) {
    ctx.save();
    ctx.shadowColor = t.halo; ctx.shadowBlur = 6 * s;
    ctx.lineWidth = 1.6 * s; ctx.strokeStyle = t.halo;
    ctx.beginPath(); ctx.arc(0, 0, 30 * s, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
  // Rays behind the sunbursts (the apex has a longer and a shorter set, alternating).
  if (t.rays) {
    ctx.save();
    const n = t.rays === true ? 16 : t.rays;
    for (let i = 0; i < n; i++) {
      ctx.rotate((Math.PI * 2) / n);
      if (n > 16 && i % 2) { ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.moveTo(-1.4 * s, 0); ctx.lineTo(0, -29 * s); ctx.lineTo(1.4 * s, 0); ctx.fill(); continue; }
      const g = ctx.createLinearGradient(0, 0, 0, -31 * s);
      g.addColorStop(0, 'rgba(255,240,180,0.9)'); g.addColorStop(1, 'rgba(255,200,80,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(-2.2 * s, 0); ctx.lineTo(0, -31 * s); ctx.lineTo(2.2 * s, 0); ctx.fill();
    }
    ctx.restore();
  }

  // A tilted orbit behind the void star.
  if (t.orbit) {
    ctx.save();
    ctx.rotate(-0.45);
    ctx.shadowColor = t.orbit; ctx.shadowBlur = 5 * s;
    ctx.lineWidth = 1.5 * s; ctx.strokeStyle = t.orbit;
    ctx.beginPath(); ctx.ellipse(0, 0, 27.5 * s, 9 * s, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(27.5 * s * Math.cos(0.7), 9 * s * Math.sin(0.7), 1.8 * s, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // A second star turned half a point behind the first.
  if (t.twin && Array.isArray(t.shape)) {
    ctx.save();
    ctx.rotate(Math.PI / t.shape[1]);
    path(ctx, t.shape, r * 0.96);
    ctx.fillStyle = t.twin; ctx.fill();
    ctx.lineWidth = 1 * s; ctx.strokeStyle = t.rim; ctx.stroke();
    ctx.restore();
  }

  // Body: glow, gradient fill (light from the top left), rim.
  ctx.save();
  if (t.glow) { ctx.shadowColor = t.glow; ctx.shadowBlur = (t.neon ? 10 : 6 + 8 * p) * s; }
  path(ctx, t.shape, r);
  let g;
  if (t.conic && ctx.createConicGradient) {
    // Prismatic: the spectrum round the star.
    g = ctx.createConicGradient(-Math.PI / 2, 0, 0);
    ['#ff6b8a', '#ffb35a', '#fff27a', '#7dff9a', '#5ad8ff', '#8a7bff', '#ff6bd8', '#ff6b8a'].forEach((c, i, a) => g.addColorStop(i / (a.length - 1), c));
  } else {
    g = ctx.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, t.hi); g.addColorStop(1, t.lo);
  }
  ctx.fillStyle = g; ctx.fill();
  ctx.restore();
  if (t.hazard) {
    // Warning stripes across the lower part of the shape.
    ctx.save();
    path(ctx, t.shape, r); ctx.clip();
    ctx.fillStyle = '#111215';
    for (let sx = -r * 2; sx < r * 2; sx += 9 * s) { ctx.beginPath(); ctx.moveTo(sx, r); ctx.lineTo(sx + 4.5 * s, r); ctx.lineTo(sx + 4.5 * s + r * 0.55, r * 0.45); ctx.lineTo(sx + r * 0.55, r * 0.45); ctx.fill(); }
    ctx.restore();
  }
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3.2 * s; ctx.strokeStyle = 'rgba(8,10,12,0.9)'; path(ctx, t.shape, r); ctx.stroke();
  ctx.lineWidth = 1.6 * s; ctx.strokeStyle = t.rim; path(ctx, t.shape, r - 0.4 * s); ctx.stroke();
  if (t.neon) {
    // The tube: a bright line under its own glow, twice, so it reads as lit.
    ctx.save();
    ctx.shadowColor = t.glow; ctx.shadowBlur = 8 * s; ctx.lineWidth = 2.4 * s; ctx.strokeStyle = t.rim;
    path(ctx, t.shape, r - 0.4 * s); ctx.stroke(); ctx.stroke();
    ctx.restore();
  }

  // Stars hold the number in a round core of their own.
  let inner = r;
  if (star) {
    inner = r * t.shape[2] * 0.9;
    ctx.beginPath(); ctx.arc(0, 0, inner, 0, Math.PI * 2);
    const cg = ctx.createRadialGradient(-inner * 0.3, -inner * 0.3, 1, 0, 0, inner);
    cg.addColorStop(0, t.dark ? '#fffbe8' : t.lo); cg.addColorStop(1, t.core);
    ctx.fillStyle = cg; ctx.fill();
    ctx.lineWidth = 1.4 * s; ctx.strokeStyle = t.rim; ctx.stroke();
  } else if (t.ring) {
    ctx.lineWidth = 1 * s; ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    path(ctx, t.shape, r - 4 * s); ctx.stroke();
  }

  // A sheen across the top half.
  ctx.save();
  path(ctx, t.shape, r); ctx.clip();
  if (t.neon) ctx.globalAlpha = 0.25;
  const sh = ctx.createLinearGradient(0, -r, 0, 0);
  sh.addColorStop(0, 'rgba(255,255,255,0.35)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sh; ctx.fillRect(-r, -r, 2 * r, r);
  ctx.restore();

  // The apex wears a crown of three points above its core.
  if (t.crown) {
    ctx.save();
    ctx.fillStyle = '#ffb81f'; ctx.strokeStyle = '#4a2a00'; ctx.lineWidth = 1.3 * s;
    const y = -inner + 3.5 * s;   // seated on the top of the core
    ctx.beginPath();
    ctx.moveTo(-7 * s, y + 3 * s); ctx.lineTo(-7 * s, y - 2 * s); ctx.lineTo(-3.5 * s, y + 0.5 * s); ctx.lineTo(0, y - 4 * s);
    ctx.lineTo(3.5 * s, y + 0.5 * s); ctx.lineTo(7 * s, y - 2 * s); ctx.lineTo(7 * s, y + 3 * s); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  // The number.
  const txt = String(lv);
  const fs = Math.min(inner * (txt.length > 1 ? 1.05 : 1.3), 26 * s);
  ctx.font = `700 ${fs}px "Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 3 * s; ctx.strokeStyle = t.dark ? 'rgba(255,255,255,0.6)' : 'rgba(8,10,12,0.85)';
  ctx.strokeText(txt, 0, 1 * s);
  if (t.neon) { ctx.shadowColor = t.glow; ctx.shadowBlur = 6 * s; }
  ctx.fillStyle = t.ink; ctx.fillText(txt, 0, 1 * s);

  cache.set(key, c);
  return c;
}

// The same badge as an image URL, for the DOM.
const urls = new Map();
export function levelBadgeURL(level, style = null, color = 0x5ccaf0) {
  const lv = Math.max(0, Math.round(level ?? 0));
  const key = `${lv}|${style || ''}|${style ? color : ''}`;
  if (!urls.has(key)) urls.set(key, levelBadge(lv, 64, style, color).toDataURL());
  return urls.get(key);
}
