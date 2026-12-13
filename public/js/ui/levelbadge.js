// A mech's level as a badge: the number in a geometric shape that gets grander as the level climbs. A circle of
// plain steel at the start; a bronze diamond, a silver pentagon, a gold hexagon; then glowing shapes (a teal
// octagon, a violet star, a crimson star) and at the top a white-gold sunburst. One canvas drawing serves both
// the name tag over a mech (as a Phaser texture) and the scoreboard (as an image).
//
// A badge cosmetic (shared/cosmetics.js, slot 'badge') redraws the same shapes another way: 'badge-signal' casts them
// in the wearer's account colour, 'badge-neon' draws them as a lit tube outline in it, 'badge-gilded' makes every
// level gold. levelBadge(level, size, style, color): style an item id or null, color 0xRRGGBB (the reactor light).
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
];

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
  if (style === 'badge-gilded') return { ...t, ...GOLD, ...(t.rays ? { core: '#ffcf4a' } : {}) };
  if (style === 'badge-signal') {
    return { ...t, hi: hexColor(mixColor(color, 0xffffff, 0.3)), lo: hexColor(mixColor(color, 0x000000, 0.68)),
      rim: hexColor(mixColor(color, 0xffffff, 0.6)), ink: '#ffffff', dark: false,
      glow: t.glow ? rgba(color, 0.9) : null, core: t.core ? hexColor(mixColor(color, 0x000000, 0.8)) : t.core };
  }
  if (style === 'badge-neon') return { ...t, neon: true, hi: '#0b0d10', lo: '#05070a', rim: hexColor(mixColor(color, 0xffffff, 0.25)),
    ink: hexColor(mixColor(color, 0xffffff, 0.35)), dark: false, glow: rgba(color, 1), core: t.core ? '#05070a' : t.core, rays: false };
  return t;
}

// The badge for a level, drawn on a square canvas `size` pixels across (cached).
export function levelBadge(level, size = 64, style = null, color = 0x5ccaf0) {
  const lv = Math.max(0, Math.round(level ?? 0));
  const key = lv + '|' + size + '|' + (style || '') + '|' + (style === 'badge-signal' || style === 'badge-neon' ? color : '');
  if (cache.has(key)) return cache.get(key);
  const t = styled(tierOf(lv), style, color), p = Math.max(0, Math.min(1, (lv - START_POINTS) / (MAX_POINTS - START_POINTS)));
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.translate(size / 2, size / 2);
  const s = size / 64;
  // The shape grows with the level, leaving the margin for its glow.
  const star = Array.isArray(t.shape) && t.shape[0] === 'star';
  const r = (star ? 27 : 20 + 4 * p) * s;

  // Rays behind the top badge.
  if (t.rays) {
    ctx.save();
    for (let i = 0; i < 16; i++) {
      ctx.rotate(Math.PI / 8);
      const g = ctx.createLinearGradient(0, 0, 0, -31 * s);
      g.addColorStop(0, 'rgba(255,240,180,0.9)'); g.addColorStop(1, 'rgba(255,200,80,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(-2.2 * s, 0); ctx.lineTo(0, -31 * s); ctx.lineTo(2.2 * s, 0); ctx.fill();
    }
    ctx.restore();
  }

  // Body: glow, gradient fill (light from the top left), rim.
  ctx.save();
  if (t.glow) { ctx.shadowColor = t.glow; ctx.shadowBlur = (t.neon ? 10 : 6 + 8 * p) * s; }
  path(ctx, t.shape, r);
  const g = ctx.createLinearGradient(-r, -r, r, r);
  g.addColorStop(0, t.hi); g.addColorStop(1, t.lo);
  ctx.fillStyle = g; ctx.fill();
  ctx.restore();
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
