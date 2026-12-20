// Rank badges: one emblem per rank of the ladder (shared/rank.js), drawn here as SVG. A badge sits beside a pilot's
// name (public/js/ui/rankbadge.js); it never skins the name itself. Each rank has its own silhouette and its own
// colour, so it reads at scoreboard size; the four pips under the emblem are the division (I: one lit, IV: all four).
// Composite Mover has no divisions and fills the whole badge; so do the ranks over it, drawn from shared/rankemblems.js.
// rankBadgeSVG(tier, division) -> an SVG document as a string, 32 x 36 (its own size, so an unstyled badge stays small). Pure: no DOM.
import { HIGH } from './rankemblems.js';

// [light, dark, accent] per rank: light over dark is the emblem's metal, accent its lit part and its pips.
export const RANK_COLORS = {
  unranked: ['#8a94a3', '#4a5261', '#8a94a3'],
  scrap: ['#a8927c', '#5a4a3d', '#c4673c'],          // dull plate, rust
  bolt: ['#d5dde6', '#6c7888', '#aab6c4'],           // bright steel
  cog: ['#d99a62', '#6e4022', '#b8733a'],            // bronze
  spring: ['#8fe6a0', '#1f7a43', '#4fc36b'],         // green spring steel
  servo: ['#9cc2ff', '#1746a8', '#3d7df0'],          // a micro servo's blue case
  turbine: ['#ffc48a', '#b3441a', '#ff7a2e'],        // hot section orange
  reactor: ['#e4ff9a', '#5d8f12', '#b6f03c'],        // reactor glow
  flux: ['#d9c8ff', '#5a37c8', '#a77bff'],           // field violet
  singularity: ['#ffd0e6', '#b0206c', '#ff5fa8'],    // accretion pink
  quasar: ['#ffd8d0', '#8a0c0c', '#ff3020'],         // jet red
  primemover: ['#fff6d0', '#c98a1a', '#ffd766'],     // white gold
  ...Object.fromEntries(Object.entries(HIGH).map(([id, r]) => [id, r.colors])),
};

const INK = '#0a0c11';   // the outline every emblem is cut out with, so it holds on any background
const n = (v) => Math.round(v * 100) / 100;
const polar = (cx, cy, r, deg) => [n(cx + r * Math.cos(deg * Math.PI / 180)), n(cy + r * Math.sin(deg * Math.PI / 180))];
const poly = (cx, cy, r, sides, turn = 0) => Array.from({ length: sides }, (_, i) => polar(cx, cy, r, turn + i * 360 / sides).join(',')).join(' ');
// A shape with the common outline. attrs: its own fill / stroke attributes.
const cut = (tag, attrs) => `<${tag} ${attrs} stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`;

// A gear as one path: `teeth` teeth between the root circle and the tip circle.
function gear(cx, cy, tip, root, teeth) {
  const step = 360 / teeth, pts = [];
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    pts.push(polar(cx, cy, root, a - step * 0.28), polar(cx, cy, tip, a - step * 0.16), polar(cx, cy, tip, a + step * 0.16), polar(cx, cy, root, a + step * 0.28));
  }
  return `M${pts.map((p) => p.join(',')).join('L')}Z`;
}

// The emblems, each drawn around (16, 15) inside a 32 x 30 box. `g` is the metal gradient, A the accent.
const EMBLEMS = {
  unranked: () => `<circle cx="16" cy="15" r="10.5" fill="none" stroke="#8a94a3" stroke-width="1.8" stroke-dasharray="3.2 2.6"/>`
    + `<path d="M11.5 15h9" stroke="#8a94a3" stroke-width="2" stroke-linecap="round"/>`,

  // A torn offcut of plate: ragged edge, a bolt hole, a crack, rust creeping in.
  scrap: (A) => cut('polygon', `points="4,9 12,3 16,7 25,3.5 29,13 24.5,17 28,26 17,28 12.5,23.5 5,27 3,17 7.5,13.5" fill="url(#g)"`)
    + `<path d="M25 3.5l4 9.5-4.5 4 3.5 9-6 1z" fill="${A}" opacity=".55"/><circle cx="9" cy="20" r="2.6" fill="${A}" opacity=".6"/>`
    + `<circle cx="12.5" cy="11.5" r="2.4" fill="${INK}"/><path d="M16 7l2.5 5-3 4 3.5 5" fill="none" stroke="${INK}" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>`,

  // A hex bolt head seen from above, with its socket.
  bolt: (A) => cut('polygon', `points="${poly(16, 15, 13, 6)}" fill="url(#g)"`)
    + `<circle cx="16" cy="15" r="8.2" fill="none" stroke="#ffffff" stroke-opacity=".55" stroke-width="1"/>`
    + cut('polygon', `points="${poly(16, 15, 5.2, 6, 30)}" fill="#2a313c"`)
    + `<path d="M5.5 9.5l10.5-6 10.5 6" fill="none" stroke="#ffffff" stroke-opacity=".5" stroke-width="1"/>`,

  // A gear.
  cog: (A) => cut('path', `d="${gear(16, 15, 13.4, 9.8, 8)}" fill="url(#g)"`)
    + `<circle cx="16" cy="15" r="6.6" fill="none" stroke="${INK}" stroke-opacity=".35" stroke-width="1"/>`
    + cut('circle', `cx="16" cy="15" r="3.6" fill="#241a0c"`),

  // A compression spring between its two seats.
  spring: (A) => `<path d="M9 7.5L23 10 9 12.5 23 15 9 17.5 23 20 9 22.5" fill="none" stroke="${INK}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>`
    + `<path d="M9 7.5L23 10 9 12.5 23 15 9 17.5 23 20 9 22.5" fill="none" stroke="url(#g)" stroke-width="2.7" stroke-linejoin="round" stroke-linecap="round"/>`
    + cut('rect', `x="5.5" y="2.5" width="21" height="4" rx="1" fill="${A}"`) + cut('rect', `x="5.5" y="23.5" width="21" height="4" rx="1" fill="${A}"`),

  // A servo: the case with its mounting ears, and the horn swung over on its output shaft.
  servo: (A) => cut('rect', `x="2" y="13" width="28" height="5" rx="1" fill="#17408f"`)
    + cut('rect', `x="6" y="7" width="20" height="20" rx="2.5" fill="url(#g)"`)
    + cut('circle', `cx="16" cy="18" r="5.6" fill="#0f2c66"`)
    + `<path d="M16 18L24.5 6" stroke="${INK}" stroke-width="5.6" stroke-linecap="round"/><path d="M16 18L24.5 6" stroke="#f6f8fb" stroke-width="3.2" stroke-linecap="round"/>`
    + `<circle cx="16" cy="18" r="1.5" fill="${INK}"/><circle cx="24.5" cy="6" r=".9" fill="${INK}"/>`,

  // A turbine wheel: swept blades in their shroud, the hub glowing.
  turbine: (A) => cut('circle', `cx="16" cy="15" r="13.2" fill="#3a1a0c"`)
    + [0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M16 12.2C19.5 9.5 21.5 6 19.6 2.6 16.5 4 14.6 7.6 16 12.2Z" fill="url(#g)" stroke="${INK}" stroke-width=".7" stroke-linejoin="round" transform="rotate(${n(i * 360 / 7)} 16 15)"/>`).join('')
    + `<circle cx="16" cy="15" r="13.2" fill="none" stroke="url(#g)" stroke-width="1.7"/>`
    + cut('circle', `cx="16" cy="15" r="3.3" fill="${A}"`) + `<circle cx="16" cy="15" r="1.3" fill="#fff3e0"/>`,

  // A reactor: the core and the three paths around it.
  reactor: (A) => [0, 60, 120].map((r) => `<ellipse cx="16" cy="15" rx="13.2" ry="5" fill="none" stroke="${INK}" stroke-width="3.6" transform="rotate(${r} 16 15)"/>`).join('')
    + [0, 60, 120].map((r) => `<ellipse cx="16" cy="15" rx="13.2" ry="5" fill="none" stroke="url(#g)" stroke-width="1.7" transform="rotate(${r} 16 15)"/>`).join('')
    + `<circle cx="16" cy="15" r="6.5" fill="${A}" opacity=".28"/>` + cut('circle', `cx="16" cy="15" r="4" fill="${A}"`) + `<circle cx="15" cy="14" r="1.4" fill="#fbffe8"/>`,

  // Flux: field lines rising through a loop (the far side of the loop behind them, the near side in front).
  flux: (A) => `<path d="M3.5 17a12.5 4.6 0 0 1 25 0" fill="none" stroke="${INK}" stroke-width="4.4"/><path d="M3.5 17a12.5 4.6 0 0 1 25 0" fill="none" stroke="#5a37c8" stroke-width="2.4"/>`
    + [8.5, 16, 23.5].map((x) => `<path d="M${x} 27V6.5" stroke="${INK}" stroke-width="4" stroke-linecap="round"/><path d="M${x - 3.4} 7.6L${x} 2.4l3.4 5.2z" fill="${A}" stroke="${INK}" stroke-width="1.1" stroke-linejoin="round"/><path d="M${x} 27V7" stroke="${A}" stroke-width="2" stroke-linecap="round"/>`).join('')
    + `<path d="M3.5 17a12.5 4.6 0 0 0 25 0" fill="none" stroke="${INK}" stroke-width="4.6"/><path d="M3.5 17a12.5 4.6 0 0 0 25 0" fill="none" stroke="url(#g)" stroke-width="2.6"/>`,

  // A singularity: the dark disc, the ring of light bent round it, the disc of infalling matter across the front.
  singularity: (A) => `<g transform="rotate(-18 16 15)"><path d="M1.5 15a14.5 4.4 0 0 1 29 0" fill="none" stroke="${INK}" stroke-width="4"/><path d="M1.5 15a14.5 4.4 0 0 1 29 0" fill="none" stroke="#b0206c" stroke-width="2"/></g>`
    + `<circle cx="16" cy="15" r="9.6" fill="${A}" opacity=".35"/><circle cx="16" cy="15" r="8.4" fill="#05060a" stroke="#ffd0e6" stroke-width="1.1"/>`
    + `<g transform="rotate(-18 16 15)"><path d="M1.5 15a14.5 4.4 0 0 0 29 0" fill="none" stroke="${INK}" stroke-width="4.6"/><path d="M1.5 15a14.5 4.4 0 0 0 29 0" fill="none" stroke="url(#h)" stroke-width="2.6" stroke-linecap="round"/></g>`,

  // A quasar: the disc burning round the dark, its core white, the jets driven out both ways.
  quasar: (A) => `<path d="M16 1v28M2 15h28" stroke="${INK}" stroke-width="4.6" stroke-linecap="round"/>`
    + `<path d="M16 1.5l1.6 13.5L16 28.5 14.4 15z" fill="#ffffff"/><path d="M2.5 15L16 13.2 29.5 15 16 16.8z" fill="${A}"/>`
    + cut('circle', `cx="16" cy="15" r="8.2" fill="${A}"`) + `<circle cx="16" cy="15" r="6" fill="#05060a"/>`
    + `<circle cx="16" cy="15" r="3.4" fill="#ffffff"/><circle cx="16" cy="15" r="4.8" fill="none" stroke="#ffd8d0" stroke-width=".8" opacity=".7"/>`,
};

// Composite Mover: the first cause. A sun of sixteen rays around a still white centre, its wheel turning about it.
const primeMover = (A) => `<circle cx="16" cy="18" r="16.5" fill="${A}" opacity=".16"/>`
  + cut('polygon', `points="${Array.from({ length: 32 }, (_, i) => polar(16, 18, i % 4 === 0 ? 16.6 : i % 2 === 0 ? 12.6 : 8.6, -90 + i * 11.25).join(',')).join(' ')}" fill="url(#g)"`)
  + cut('circle', `cx="16" cy="18" r="7.2" fill="#3a2606"`)
  + `<circle cx="16" cy="18" r="5.4" fill="none" stroke="${A}" stroke-width="1" stroke-dasharray="2.1 1.3"/>`
  + `<circle cx="16" cy="18" r="3.1" fill="#ffffff"/><circle cx="16" cy="18" r="4.4" fill="#fff6d0" opacity=".35"/>`;

// A rank over Composite Mover: its medallion, and the parts of its emblem on it (8 px a metre), each outlined as one piece.
const hex = (c) => `#${c.toString(16).padStart(6, '0')}`;
function highEmblem({ face, parts, bare }) {
  const draw = (s, l) => (s.t === 'circle' ? `<circle cx="${n(16 + (s.x + (l.x || 0)) * 8)}" cy="${n(18 + (s.y + (l.y || 0)) * 8)}" r="${n(s.r * 8)}"/>`
    : `<polygon points="${s.pts.map(([x, y]) => `${n(16 + (x + (l.x || 0)) * 8)},${n(18 + (y + (l.y || 0)) * 8)}`).join(' ')}"/>`);
  return (bare ? '' : cut('circle', 'cx="16" cy="18" r="14.6" fill="url(#g)"') + `<circle cx="16" cy="18" r="12.6" fill="${hex(face)}"/>`)
    + parts.map((l) => {
      const d = l.shapes.map((s) => draw(s, l)).join('');
      return `<g fill="${INK}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round">${d}</g><g fill="${hex(l.color)}">${d}</g>`;
    }).join('');
}

// The division pips: four along the foot of the badge, `division` of them lit.
function pips(division, A) {
  let out = '';
  for (let i = 0; i < 4; i++) {
    const x = 5.5 + i * 7, lit = i < division;
    out += `<rect x="${x - 2.4}" y="31" width="4.8" height="3.6" rx=".8" fill="${lit ? A : '#161a22'}" stroke="${lit ? INK : '#4a5261'}" stroke-width="${lit ? 0.9 : 0.8}"/>`;
  }
  return out;
}

// The badge of a rank. tier: a shared/rank.js tier id, or 'unranked' (also what anything unknown draws as).
// division: 1..4, or null (Composite Mover and up, and unranked).
export function rankBadgeSVG(tier, division = null) {
  const id = tier in RANK_COLORS ? tier : 'unranked';
  const [light, dark, A] = RANK_COLORS[id];
  const top = id === 'primemover' || id in HIGH;
  const body = id in HIGH ? highEmblem(HIGH[id]) : top ? primeMover(A) : EMBLEMS[id](A) + (id === 'unranked' ? '' : pips(Math.max(1, Math.min(4, division || 1)), A));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="36" viewBox="${top ? '-1 0 34 36' : '0 0 32 36'}">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>`
    + `<linearGradient id="h" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${A}"/><stop offset=".5" stop-color="#ffffff"/><stop offset="1" stop-color="${A}"/></linearGradient></defs>`
    + `${body}</svg>`;
}
