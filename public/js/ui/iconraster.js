// Part icons (ui/icons.js) as pixels, for the hangar's canvas: the same drawing partIcon makes, stroked onto a 2D
// canvas in white so a renderer can tint it. Cached per kind, id and size.
import { partIcon, iconPath } from './icons.js';

const cache = new Map();
const C = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
// The seeds' and sections' own marks: what kind of slot, not what is in it (24 x 24, the icons' stroke).
const SLOT_PATHS = {
  body: 'M6 4h12v9H6z M9 13v4 M15 13v4 M5 19.5h5 M14 19.5h5',
  weapon: `${C(12, 12, 6.5)} M12 2v5 M12 17v5 M2 12h5 M17 12h5 ${C(12, 12, 1)}`,
  module: `M12 2.8l8 4.6v9.2l-8 4.6-8-4.6V7.4z ${C(12, 12, 2.6)}`,
  power: 'M13.5 2L5 13.5h6.5L10 22l9-12h-6.5z',
  hull: 'M12 2.8l7.5 3v6c0 4.6-3.2 7.8-7.5 9.4-4.3-1.6-7.5-4.8-7.5-9.4v-6z M12 7v10',
  size: 'M4 20L20 4 M13.5 4H20v6.5 M10.5 20H4v-6.5',
  armor: 'M12 2.8l7.5 3v6c0 4.6-3.2 7.8-7.5 9.4-4.3-1.6-7.5-4.8-7.5-9.4v-6z M8 9h8 M8 12.5h8 M9 16h6',
  reactor: `${C(12, 12, 5)} ${C(12, 12, 1.4)} M12 2v3.5 M12 18.5V22 M2 12h3.5 M18.5 12H22`,
  battery: 'M4 7.5h14v9H4z M18 10.5h2.5v3H18 M7.5 10.5v3 M11 10.5v3 M14.5 10.5v3',
};
export const SLOT_INK = { body: '--tx', hull: '--tx', size: '--tx', armor: '--tx', weapon: '--hot', module: '--ok', power: '--cold', reactor: '--cold', battery: '--cold' };

// iconCanvas(kind, id, px) -> a px x px canvas (white strokes on transparent; a hull material is a filled disc in its
// metal's colour).
export function iconCanvas(kind, id, px = 96) {
  const key = `${kind}:${id}:${px}`;
  let c = cache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  if (kind === 'slot') {
    const k = px / 24;
    g.scale(k, k);
    g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.lineCap = 'round'; g.lineJoin = 'round';
    g.stroke(new Path2D(SLOT_PATHS[id] || SLOT_PATHS.module));
    cache.set(key, c);
    return c;
  }
  // A part: its own drawing (ui/icons.js iconPath), white so a renderer can tint it; a hull material in its metal's
  // colour (it is never tinted). Without a drawing, the initials partIcon would show.
  const path = iconPath(id, kind);
  const col = kind === 'material' ? partIcon(kind, id, { title: false }).style.getPropertyValue('--mat') || '#9aa3ad' : '#fff';
  const k = px / 24;
  g.save();
  g.scale(k, k);
  g.strokeStyle = col; g.fillStyle = col;
  g.lineWidth = 1.8; g.lineCap = 'round'; g.lineJoin = 'round';
  if (path) g.stroke(new Path2D(path));
  else {
    const t = partIcon(kind, id, { title: false }).querySelector('.ic-txt, text');
    g.font = '700 12px sans-serif'; g.textAlign = 'center'; g.fillText(t?.textContent || '?', 12, 16.5);
  }
  g.restore();
  cache.set(key, c);
  return c;
}

// The colour family an icon is drawn in (css/base.css .ic-*), as a CSS custom property name.
export const ICON_INK = { body: '--tx', size: '--tx', armor: '--tx', material: '--tx', weapon: '--hot', module: '--ok', reactor: '--cold', battery: '--cold' };
