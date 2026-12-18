// A pilot's name drawn in their name style (shared/cosmetics.js 'tag' items) and colour, everywhere it appears: over
// their mech (a canvas: drawNameTag, which scene.js puts on a texture), and in the page (styledName: chat, the
// scoreboard, the kill feed, the leaderboard; css/nametag.css draws those). Also the sigils (cosmetics.js SIGILS) as SVG
// for the page and on a canvas for the arena.
//
//   styledName(name, { color, tag }, tagName = 'span')   an element with the name, styled; color (a number or a CSS
//                                                        colour) null: the page's ink
//   drawNameTag(name, tag, color, t)                     a canvas (FONT px letters, at 2x) for the arena; t in ms, for
//                                                        the styles that move (ANIMATED)
//   ANIMATED                                             the styles drawn again as time passes
//   sigilSVG(id, color, cls)                             an inline <svg> of a sigil
//   sigilCanvas(id, color, px)                           a canvas px square with the sigil filled in color
import { h } from './dom.js';
import { SIGILS, hexColor, mixColor } from '/shared/cosmetics.js';

export const ANIMATED = new Set(['tag-terminal', 'tag-glitch', 'tag-molten', 'tag-prism', 'tag-pulse']);
const SVG_NS = 'http://www.w3.org/2000/svg';

export function styledName(name, { color = null, tag = null } = {}, tagName = 'span') {
  const style = tag ? tag.slice(4) : 'plain';
  const el = h(`${tagName}.nt.nt-${style}`, { 'data-name': String(name ?? '') }, String(name ?? ''));
  if (color != null) el.style.setProperty('--nc', typeof color === 'string' ? color : hexColor(color));
  return el;
}

export function sigilSVG(id, color = null, cls = 'sigil') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', SIGILS[id] || SIGILS.chevron);
  path.setAttribute('fill-rule', 'evenodd');
  path.setAttribute('fill', color != null ? hexColor(color) : 'currentColor');
  svg.append(path);
  return svg;
}

export function sigilCanvas(id, color, px = 64, { outline = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  g.scale(px / 24, px / 24);
  const path = new Path2D(SIGILS[id] || SIGILS.chevron);
  if (outline) { g.lineWidth = typeof outline === 'number' ? outline : 1.6; g.lineJoin = 'round'; g.strokeStyle = 'rgba(8,9,11,0.85)'; g.stroke(path); }
  g.fillStyle = hexColor(color);
  g.fill(path, 'evenodd');
  return c;
}

// ---- the arena's canvas ----
export const FONT = 30;   // px: twice the name's size on screen (scene.js shows it at half scale)
const SANS = '"Bahnschrift", "DIN Alternate", "Segoe UI", sans-serif';
const MONO = '"Cascadia Mono", "Consolas", "SFMono-Regular", monospace';
export const PAD = 14;
const css = hexColor;
const hsl = (deg, l = 62) => `hsl(${((deg % 360) + 360) % 360}, 100%, ${l}%)`;

export function drawNameTag(name, tag, color, t = 0) {
  const c = document.createElement('canvas');
  c.width = c.height = 1;   // (a new canvas is 300 x 150: sized to the name instead)
  paintNameTag(c, name, tag, color, t);
  return c;
}

// Draw (again) onto an existing canvas, keeping its size when it is big enough (a texture's canvas stays the same).
export function paintNameTag(c, name, tag, color, t = 0) {
  const g = c.getContext('2d');
  let text = String(name ?? '');
  let font = `${FONT}px ${SANS}`, spacing = 0;
  if (tag === 'tag-stencil') { text = text.toUpperCase(); font = `bold ${FONT}px ${SANS}`; spacing = 5; }
  else if (tag === 'tag-terminal' || tag === 'tag-blueprint') font = `${Math.round(FONT * 0.92)}px ${MONO}`;
  else if (tag === 'tag-hazard' || tag === 'tag-stamped' || tag === 'tag-brass') { text = text.toUpperCase(); font = `bold ${Math.round(FONT * 0.9)}px ${SANS}`; spacing = 2; }
  else if (tag && tag !== 'tag-glow') font = `bold ${FONT}px ${SANS}`;
  g.font = font;
  if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
  const cursor = tag === 'tag-terminal' ? g.measureText('_').width : 0;
  const tw = Math.ceil(g.measureText(text).width + cursor), w = tw + PAD * 2, hgt = Math.ceil(FONT * 1.55) + PAD;
  if (c.width < w || c.height < hgt) { c.width = w; c.height = hgt; }
  else g.clearRect(0, 0, c.width, c.height);
  g.font = font;
  if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  const x = (c.width - tw) / 2, base = c.height - PAD - FONT * 0.32, top = base - FONT * 0.78, bottom = base + FONT * 0.12;
  const outline = (width = 8, col = '#0b0d10') => { g.lineWidth = width; g.strokeStyle = col; g.strokeText(text, x, base); };
  const fill = (style) => { g.fillStyle = style; g.fillText(text, x, base); };
  const fade = (stops) => { const gr = g.createLinearGradient(0, top, 0, bottom); stops.forEach(([k, s]) => gr.addColorStop(k, s)); return gr; };

  switch (tag) {
    case 'tag-glow':
      g.shadowColor = css(color); g.shadowBlur = 18; outline(); fill(css(color)); g.shadowBlur = 0; fill(css(color)); break;
    case 'tag-chrome':
      outline(); fill(fade([[0.15, '#ffffff'], [0.85, css(mixColor(color, 0x000000, 0.15))]])); break;
    case 'tag-gold':
      g.shadowColor = '#ffb43c'; g.shadowBlur = 16; outline(8, '#2a1a00'); g.shadowBlur = 0;
      fill(fade([[0.15, '#fff4c2'], [0.85, '#d08a10']])); break;
    case 'tag-terminal': {
      const green = '#7dff8a';
      g.shadowColor = green; g.shadowBlur = 10; outline(7, '#03140a'); g.shadowBlur = 0; fill(green);
      if (Math.floor(t / 530) % 2 === 0) { g.fillStyle = green; g.fillRect(x + tw - cursor + 2, base - FONT * 0.1, cursor - 2, FONT * 0.14); }
      break;
    }
    case 'tag-hazard': {
      const y0 = base + FONT * 0.16, sh = FONT * 0.2;
      g.save(); g.beginPath(); g.rect(x - 4, y0, tw + 8, sh); g.clip();
      g.fillStyle = '#111215'; g.fillRect(x - 4, y0, tw + 8, sh);
      g.fillStyle = '#ffd400';
      for (let sx = x - 4 - sh; sx < x + tw + 8; sx += sh * 1.4) { g.beginPath(); g.moveTo(sx, y0 + sh); g.lineTo(sx + sh * 0.7, y0 + sh); g.lineTo(sx + sh * 1.4, y0); g.lineTo(sx + sh * 0.7, y0); g.fill(); }
      g.restore();
      outline(8, '#111215'); fill('#ffd400'); break;
    }
    case 'tag-stamped': {
      const px0 = x - 10, py0 = top - 8, pw = tw + 20, ph = bottom - top + 16;
      const plate = g.createLinearGradient(0, py0, 0, py0 + ph); plate.addColorStop(0, '#8a939e'); plate.addColorStop(1, '#3e454d');
      g.fillStyle = '#0b0d10'; g.fillRect(px0 - 2, py0 - 2, pw + 4, ph + 4);
      g.fillStyle = plate; g.fillRect(px0, py0, pw, ph);
      g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(px0, py0, pw, 2);
      for (const [rx, ry] of [[px0 + 5, py0 + 5], [px0 + pw - 5, py0 + 5], [px0 + 5, py0 + ph - 5], [px0 + pw - 5, py0 + ph - 5]]) {
        g.fillStyle = '#2a2f35'; g.beginPath(); g.arc(rx, ry, 2.6, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#c7ced6'; g.beginPath(); g.arc(rx - 0.6, ry - 0.6, 1.3, 0, Math.PI * 2); g.fill();
      }
      // Pressed in: dark letters with a light lip under them.
      g.fillStyle = 'rgba(255,255,255,0.45)'; g.fillText(text, x, base + 1.5);
      fill('#1c2026'); break;
    }
    case 'tag-glitch': {
      // Mostly steady; every so often (a few frames in each ~1.6 s) the letters slip, split into red and cyan.
      const phase = t % 1600, slip = phase < 140 || (phase > 700 && phase < 760);
      const dx = slip ? (phase % 3) * 2 + 2 : 1.2;
      outline();
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = 'rgba(255,40,70,0.85)'; g.fillText(text, x - dx, base);
      g.fillStyle = 'rgba(40,230,255,0.85)'; g.fillText(text, x + dx, base);
      g.globalCompositeOperation = 'source-over';
      fill(css(color));
      if (slip) { const sy = top + ((phase * 7) % (bottom - top)); g.clearRect(x - 4, sy, tw + 8, 3); }
      break;
    }
    case 'tag-molten': {
      // Bands of white heat and orange sliding along the name (a wide gradient whose stops move).
      const gr = g.createLinearGradient(x - tw, 0, x + tw * 2, 0), shift = ((t / 2600) % 1) * 0.25;
      for (let i = -1; i <= 4; i++) {
        for (const [k, col] of [[i * 0.25 + shift, '#ff5a08'], [i * 0.25 + shift + 0.125, '#fff1c8']]) if (k >= 0 && k <= 1) gr.addColorStop(k, col);
      }
      g.shadowColor = '#ff6a10'; g.shadowBlur = 14; outline(8, '#2a0a02'); g.shadowBlur = 0; fill(gr); break;
    }
    case 'tag-prism': {
      const off = (t / 9) % 360, gr = g.createLinearGradient(x, 0, x + tw, 0);
      for (let i = 0; i <= 6; i++) gr.addColorStop(i / 6, hsl(off + i * 60));
      outline(); fill(gr); break;
    }
    case 'tag-neon': {
      // A hollow tube: the outline lit in their colour, a white-hot line down its middle.
      const col = css(color);
      g.shadowColor = col; g.shadowBlur = 16; outline(5, col); outline(5, col);
      g.shadowBlur = 0; outline(1.6, css(mixColor(color, 0xffffff, 0.75)));
      g.globalCompositeOperation = 'destination-out'; fill('#000'); g.globalCompositeOperation = 'source-over';
      fill('rgba(8,10,13,0.55)'); break;
    }
    case 'tag-frost': {
      g.shadowColor = '#9fd8ff'; g.shadowBlur = 12; outline(8, '#0a1c2c'); g.shadowBlur = 0;
      fill(fade([[0.1, '#ffffff'], [0.55, '#d6f0ff'], [0.9, '#6fb8f0']]));
      // Glints: four-pointed, at places fixed by the name's width.
      g.fillStyle = '#ffffff';
      for (const [k, yk, r] of [[0.14, 0.2, 4], [0.62, 0.05, 3], [0.9, 0.55, 3.4]]) {
        const gx = x + tw * k, gy = top + (bottom - top) * yk;
        g.beginPath(); g.moveTo(gx, gy - r); g.lineTo(gx + r * 0.25, gy - r * 0.25); g.lineTo(gx + r, gy); g.lineTo(gx + r * 0.25, gy + r * 0.25);
        g.lineTo(gx, gy + r); g.lineTo(gx - r * 0.25, gy + r * 0.25); g.lineTo(gx - r, gy); g.lineTo(gx - r * 0.25, gy - r * 0.25); g.fill();
      }
      break;
    }
    case 'tag-blueprint': {
      // A sheet of drafting paper: blue, ruled in a faint grid, a white border and white letters.
      const px0 = x - 10, py0 = top - 8, pw = tw + 20, ph = bottom - top + 16;
      g.fillStyle = '#0b0d10'; g.fillRect(px0 - 2, py0 - 2, pw + 4, ph + 4);
      g.fillStyle = '#1b4f9e'; g.fillRect(px0, py0, pw, ph);
      g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 1;
      g.beginPath();
      for (let gx = px0 + 8; gx < px0 + pw; gx += 8) { g.moveTo(gx + 0.5, py0); g.lineTo(gx + 0.5, py0 + ph); }
      for (let gy = py0 + 8; gy < py0 + ph; gy += 8) { g.moveTo(px0, gy + 0.5); g.lineTo(px0 + pw, gy + 0.5); }
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5; g.strokeRect(px0 + 2.5, py0 + 2.5, pw - 5, ph - 5);
      fill('#eef5ff'); break;
    }
    case 'tag-brass': {
      const px0 = x - 12, py0 = top - 8, pw = tw + 24, ph = bottom - top + 16;
      const plate = g.createLinearGradient(0, py0, 0, py0 + ph);
      plate.addColorStop(0, '#f2d68c'); plate.addColorStop(0.5, '#c79a3c'); plate.addColorStop(1, '#7a5516');
      g.fillStyle = '#0b0d10'; g.beginPath(); g.roundRect(px0 - 2, py0 - 2, pw + 4, ph + 4, 5); g.fill();
      g.fillStyle = plate; g.beginPath(); g.roundRect(px0, py0, pw, ph, 4); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.4)'; g.fillRect(px0 + 3, py0 + 1, pw - 6, 1.5);
      // A slotted screw at each end.
      for (const rx of [px0 + 6, px0 + pw - 6]) {
        const ry = py0 + ph / 2;
        g.fillStyle = '#5a3d0e'; g.beginPath(); g.arc(rx, ry, 3, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#f2d68c'; g.lineWidth = 1; g.beginPath(); g.moveTo(rx - 2, ry + 1.2); g.lineTo(rx + 2, ry - 1.2); g.stroke();
      }
      // Engraved: dark letters, a bright lip under them.
      g.fillStyle = 'rgba(255,240,190,0.55)'; g.fillText(text, x, base + 1.5);
      fill('#2e1f06'); break;
    }
    case 'tag-pulse': {
      // The glow swells and sinks, about once every two seconds.
      const k = 0.5 + 0.5 * Math.sin(t / 330), col = css(color);
      g.shadowColor = col; g.shadowBlur = 4 + 10 * k; outline(); fill(col); if (k > 0.5) fill(col); g.shadowBlur = 0;   // (the glow must stay inside PAD)
      fill(css(mixColor(color, 0xffffff, 0.15 + 0.45 * k))); break;
    }
    case 'tag-label': {
      const px0 = x - 10, py0 = top - 6, pw = tw + 20, ph = bottom - top + 12;
      g.fillStyle = '#0b0d10'; g.beginPath(); g.roundRect(px0 - 2, py0 - 2, pw + 4, ph + 4, 6); g.fill();
      g.fillStyle = css(color); g.beginPath(); g.roundRect(px0, py0, pw, ph, 4); g.fill();
      fill(css(mixColor(color, 0x000000, 0.9))); break;
    }
    case 'tag-stencil':
    default:
      outline(tag === 'tag-stencil' ? 10 : 8); fill(css(color));
  }
  return c;
}

// ---- emotes over a mech (shared/cosmetics.js EMOTES) ----
// A speech tab: dark, edged in the pilot's colour, the words in white. 2x, like the name.
export function drawEmote(text, color) {
  const c = document.createElement('canvas'), g = c.getContext('2d'), font = `bold ${Math.round(FONT * 1.05)}px ${SANS}`;
  g.font = font;
  const tw = Math.ceil(g.measureText(text).width), w = tw + 36, hh = Math.round(FONT * 1.6), tail = 12;
  c.width = w + 8; c.height = hh + tail + 8;
  g.font = font;
  const x0 = 4, y0 = 4;
  g.beginPath();
  g.roundRect(x0, y0, w, hh, 10);
  g.moveTo(c.width / 2 - 10, y0 + hh); g.lineTo(c.width / 2, y0 + hh + tail); g.lineTo(c.width / 2 + 10, y0 + hh);
  g.fillStyle = 'rgba(10,12,15,0.92)'; g.fill();
  g.lineWidth = 3; g.strokeStyle = css(color); g.stroke();
  g.fillStyle = '#f4f7fa'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, y0 + hh / 2 + 1);
  return c;
}

// The Rank Salute: the words on the pilot's rank crest (its flat drawing, ui/rankbadge.js), in the rank's colours.
// -> Promise of a canvas (the crest is an image to load).
export function drawRankEmote(text, crestURL, [ink, edge, glow]) {
  return new Promise((done) => {
    const img = new Image();
    img.onload = img.onerror = () => {
      const S = 120, c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = S; c.height = S + 34;
      g.shadowColor = glow; g.shadowBlur = 16;
      if (img.naturalWidth) g.drawImage(img, 10, 0, S - 20, S - 20);
      g.shadowBlur = 0;
      g.font = `bold ${Math.round(FONT * 1.1)}px ${SANS}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.lineJoin = 'round'; g.lineWidth = 8; g.strokeStyle = edge; g.strokeText(text, S / 2, S + 26);
      g.fillStyle = ink; g.fillText(text, S / 2, S + 26);
      done(c);
    };
    img.src = crestURL;
  });
}
