// Component icons: one line drawing per part, with a pip for every upgrade step above the root.
// partIcon(kind, id) -> an element for one component; buildIcons(loadout) -> a strip for a whole build, used on the
// scoreboard and in the hangar; iconPath(id) -> the bare 24 x 24 path string, for a canvas to bake into a texture.
// Colour says what kind of thing it is (CSS: .ic-body, .ic-weapon, .ic-module, .ic-power); the hull material is a
// dot in its own metal's colour (its drawing is there for the hangar).
import { CATALOG } from '/shared/parts/index.js';

// Path helpers. Numbers are rounded to 2 places so the strings stay short and stable.
const n = (v) => String(Math.round(v * 100) / 100);
const rad = (deg) => (deg * Math.PI) / 180;
const pt = (cx, cy, r, deg) => `${n(cx + r * Math.cos(rad(deg)))} ${n(cy + r * Math.sin(rad(deg)))}`;
// A circle.
const C = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
// An ellipse with radii rx, ry, its long axis turned deg degrees.
const E = (cx, cy, rx, ry, deg = 0) => {
  const a = pt(cx, cy, rx, deg), b = pt(cx, cy, rx, deg + 180);
  return `M${a}A${rx} ${ry} ${deg} 1 0 ${b}A${rx} ${ry} ${deg} 1 0 ${a}`;
};
// Short spokes from radius r1 to r2, count of them, the first at deg.
const spokes = (cx, cy, r1, r2, count, deg = 0) => Array.from({ length: count }, (_, i) => {
  const a = deg + (360 * i) / count;
  return `M${pt(cx, cy, r1, a)}L${pt(cx, cy, r2, a)}`;
}).join(' ');
// A star outline with `count` points.
const star = (cx, cy, ro, ri, count, deg = -90) => Array.from({ length: count * 2 }, (_, i) =>
  `${i ? 'L' : 'M'}${pt(cx, cy, i % 2 ? ri : ro, deg + (180 * i) / count)}`).join('') + 'z';
// A ring sector between radii r1 and r2, from angle a1 to a2 (clockwise, under 180 degrees).
const sector = (cx, cy, r1, r2, a1, a2) =>
  `M${pt(cx, cy, r2, a1)}A${r2} ${r2} 0 0 1 ${pt(cx, cy, r2, a2)}L${pt(cx, cy, r1, a2)}A${r1} ${r1} 0 0 0 ${pt(cx, cy, r1, a1)}z`;
// A clockwise arc from a1 to a2 with an arrowhead at its end.
const spin = (cx, cy, r, a1, a2) => {
  const tip = pt(cx, cy, r, a2);
  const [tx, ty] = tip.split(' ').map(Number);
  const back = a2 + 90 + 180; // pointing back along the arc
  const w1 = `${n(tx + 2.2 * Math.cos(rad(back - 35)))} ${n(ty + 2.2 * Math.sin(rad(back - 35)))}`;
  const w2 = `${n(tx + 2.2 * Math.cos(rad(back + 35)))} ${n(ty + 2.2 * Math.sin(rad(back + 35)))}`;
  return `M${pt(cx, cy, r, a1)}A${r} ${r} 0 0 1 ${tip} M${w1}L${tip}L${w2}`;
};
// A number in seven-segment strokes, centred on x = 12 between y0 and y0 + h. Used by the frame sizes.
const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g' };
const digits = (text, y0 = 9, h = 9) => {
  const chars = [...String(text)];
  const wide = chars.length > 1 ? 4.5 : 6;
  const width = (ch) => (ch === '1' ? 0 : ch === '-' ? 3 : wide);
  const gap = chars.length > 1 ? 3.5 : 0;
  const total = chars.reduce((s, ch) => s + width(ch), 0) + gap * (chars.length - 1);
  let x = 12 - total / 2;
  const out = [];
  for (const ch of chars) {
    const w = width(ch), x0 = x, x1 = x + w, ym = y0 + h / 2, y1 = y0 + h;
    if (ch === '1') out.push(`M${n(x0)} ${y0}V${y1}`);
    else {
      const s = { a: [x0, y0, x1, y0], b: [x1, y0, x1, ym], c: [x1, ym, x1, y1], d: [x0, y1, x1, y1], e: [x0, ym, x0, y1], f: [x0, y0, x0, ym], g: [x0, ym, x1, ym] };
      for (const k of SEG[ch]) out.push(`M${n(s[k][0])} ${n(s[k][1])}L${n(s[k][2])} ${n(s[k][3])}`);
    }
    x += w + gap;
  }
  return out.join(' ');
};

// Shared silhouettes: every part of a family is drawn on one of these, and its upgrades change one clear thing.
const SHOT = 'M2 10.5l4-2h15 M6 12.5h15 M21 8.5v4 M2 10.5l.5 3.5 3.5-1.5'; // shotgun: stock and long barrel
const GUN_E = C(5.5, 12, 3); // energy weapons: an emitter on the left firing right
const PULSE_E = `${C(5.5, 12, 3.2)} ${C(5.5, 12, 0.8)}`; // the pulse line: a charged emitter
const CREST = 'M12 3l7.5 3v5.5c0 5-3.2 8-7.5 9.5c-4.3-1.5-7.5-4.5-7.5-9.5V6z'; // shields
const SQ = 'M4.5 4.5h15v15h-15z'; // cores: a block
const INGOT = 'M3.5 19.5l3-6h11l3 6z'; // hull materials: an ingot under the material's sign
const FRAME = 'M2.5 9.5v-4h4 M17.5 5.5h4v4 M21.5 17.5v4h-4 M6.5 21.5h-4v-4'; // frame sizes: corner brackets
const PLATE = 'M12 2.5l8 3v6.5c0 4.8-3.4 8-8 9.5-4.6-1.5-8-4.7-8-9.5V5.5z'; // armor plating: a shield, a bar a step
const CELL = 'M3.5 8h15v8h-15z M18.5 10.5h2v3h-2'; // batteries
const ORBITS3 = `${E(12, 12, 9, 3.5, 0)} ${E(12, 12, 9, 3.5, 60)} ${E(12, 12, 9, 3.5, 120)}`; // reactors

// 24 x 24, drawn with a round 1.8 stroke and no fill, keyed by part id. Every catalog part has its own
// (test/icons.test.js checks); an id without one falls back to its parent's. Upgrade pips sit along the top
// right (y < 4, x > 12.5), so drawings of upgrades keep that corner clear.
const PATHS = {
  // ---- bodies ----
  // hover: a sphere with its lift underneath
  hover: `${C(12, 10, 6.5)} M7 20h10 M9.5 22.5h5`,
  hoverHO: `${C(12, 9, 6)} M7.5 17.5l-1.5 4 M12 17.5v5 M16.5 17.5l1.5 4`,
  hoverOver: `${C(12, 9, 6)} ${C(3.5, 14, 1.5)} ${C(20.5, 14, 1.5)} M3.5 16.5V19 M20.5 16.5V19 M7.5 17.5l-1.5 4 M12 17.5v5 M16.5 17.5l1.5 4`,
  hoverGravity: `${C(12, 9, 5.5)} M12 15v6 M8.5 18l3.5 3.5 3.5-3.5`,
  // walker: a box torso on one leg
  walker: 'M8 3h8v9H8z M12 12v8.5 M7.5 20.5h9',
  springLegs: 'M8 3h8v8H8z M12 11l-2.5 2 5 2-5 2 2.5 2v2 M7.5 21h9',
  pogo: 'M8.5 4h7v4.5h-7z M12 8.5v3 M7.5 11.5h9 M12 11.5l-2 1.5 4 1.5-4 1.5 4 1.5-2 1.5v3 M8.5 21l-2-1 M15.5 21l2-1',
  jumpJets: 'M8 2.5h8v8H8z M12 10.5v4 M8.5 15.5h7 M9.5 18.5v3 M12 18.5v4 M14.5 18.5v3',
  jetpack: 'M9 4h6.5v8H9z M5 5h3v8H5z M6.5 13l-1 4 1 3 1-3z M12.5 12v8.5 M9 20.5h7',
  spiderLegs: 'M8.5 8h7v7h-7z M8.5 10L4 6l-1.5 5 M8.5 13L4 17l-1.5 4 M15.5 10L20 6l1.5 5 M15.5 13L20 17l1.5 4',
  // rover: a cab on wheels
  rover: `M3 13l3-6h12l3 6z ${C(7.5, 17, 3)} ${C(16.5, 17, 3)}`,
  roverMonster: `M5 10l2-5h10l2 5z ${C(7, 16.5, 4.5)} ${C(17, 16.5, 4.5)}`,
  roverCrusher: `M5 10l2-5h10l2 5z ${C(6.5, 16.5, 3.3)} ${C(17.5, 16.5, 3.3)} ${spokes(6.5, 16.5, 3.3, 4.8, 6, 30)} ${spokes(17.5, 16.5, 3.3, 4.8, 6, 30)}`,
  roverDragster: `M2 15l6-4h13v4z ${C(18, 16.5, 4)} ${C(5, 18.5, 2)}`,
  roverTreads: `M3 9l2-4h14l2 4z M5.5 12h13a3.5 3.5 0 0 1 0 7h-13a3.5 3.5 0 0 1 0-7z ${C(7, 15.5, 1.2)} ${C(12, 15.5, 1.2)} ${C(17, 15.5, 1.2)}`,
  roverUnicycle: `M8 3h8v6H8z M12 9v2 ${C(12, 16, 5.5)} ${C(12, 16, 1.2)}`,

  // ---- weapons ----
  // swords: a blade up to the top left, hilt bottom right
  sword: 'M15.5 15.5L4 4 M18.5 12.5l-6 6 M20.5 20.5l-4-4',
  bigSword: 'M16.5 14.5L7 5 3.5 3.5 5 7l9.5 9.5 M19.5 11.5l-8 8 M20.5 20.5l-4-4',
  greatsword: 'M17.5 13.5L6.5 2.5 2 2l.5 4.5 11 11 M15.5 15.5L7 7 M21 10L10 21 M21.5 21.5l-4-4',
  meteorBlade: 'M17.5 13.5L6.5 2.5 2 2l.5 4.5 11 11 M15.5 15.5L7 7 M21 10L10 21 M21.5 21.5l-4-4 M9.5 2.5l3-1 M12 5l3.5-1 M14.5 7.5l3-1',
  // katanas: a curved blade and a round guard
  katana: `M16 16Q9.5 12.5 5.5 5.5 ${C(17.3, 17.3, 1.8)} M18.6 18.6l2.8 2.8`,
  nodachi: `M14 14Q6.5 10 2.5 2.5 ${C(15.3, 15.3, 1.8)} M16.6 16.6l5 5 M17.3 19.7l2.4-2.4 M19.1 21.5l2.4-2.4`,
  thousandCuts: `M14 14Q6.5 10 2.5 2.5 ${C(15.3, 15.3, 1.8)} M16.6 16.6l5 5 M17.3 19.7l2.4-2.4 M19.1 21.5l2.4-2.4 M17.5 10Q11.5 8.5 8 2.5 M21 8Q16 7 13 2.5`,
  twinKatana: `M16 16Q9.5 12.5 5 5 M8 16Q14.5 12.5 19 5 ${C(17.3, 17.3, 1.8)} ${C(6.7, 17.3, 1.8)} M18.6 18.6l2.6 2.6 M5.4 18.6l-2.6 2.6`,
  // the arm blade: a shoulder ball bottom right, the arm bent up at the elbow, a short blade up to the top left
  armBlade: `${C(19.5, 19.5, 1.8)} M19.7 17.7L20.5 11 14 14 M14.5 10.5l-4 4 M12.5 12.5L3.5 3.5`,
  armTitan: `${C(19.5, 19.5, 2.4)} M19.5 17L21 9.5 13 13 M14 9l-5.5 5.5 M11.5 11.5L2 2 M12.5 13.5L4 5`,
  armPiston: `${C(19.5, 19.5, 2.4)} M19.5 17L21 9.5 13 13 M14 9l-5.5 5.5 M11.5 11.5L2 2 M12.5 13.5L4 5 M16 4.5l-3 3 M18.5 7l-3 3`,
  // guns: pointing right with a grip under
  gun: 'M3 8h17v4.5H10.5L9 19H4.5L6 12.5H3z',
  smg: 'M3 8h17v4H3z M6 12l-1.5 6 M12 12v7h3.5v-7 M20 10h2',
  minigun: 'M3 6h6v12H3z M4.5 6V3.5h3V6 M9 8.5h12 M9 12h12 M9 15.5h12',
  vulcan: 'M2.5 5h6v14h-6z M8.5 7h13 M8.5 10.3h13 M8.5 13.7h13 M8.5 17h13 M14 5.5v13 M20 5.5v13',
  akimbo: 'M3 4h10v3H3z M5 7l-1 4 M9 7v4.5h2V7 M13 5.5h2 M9 14h10v3H9z M11 17l-1 4 M15 17v4.5h2V17 M19 15.5h2',
  twinMiniguns: 'M2 3.5h12v4.5H2z M4 8l-1 3 M14 5h7 M14 6.5h7 M5 13.5h12v4.5H5z M7 18l-1 3 M17 15h5 M17 16.5h5',
  shotgun: `${SHOT} M11 12.5v2.5h5v-2.5`,
  sawedOff: 'M2 10.5l4-2h7 M6 12.5h7 M13 8.5v4 M2 10.5l.5 3.5 3.5-1.5 M16 8l5-3 M16.5 10.5H22 M16 13l5 3',
  ultraShotgun: `${SHOT} ${C(13, 16.5, 3)}`,
  ultraUltraShotgun: `M2 9.5l4-3h15 M6 10h15 M6 13.5h15 M21 6.5v7 M2 9.5l.5 4.5 3.5-.5 ${C(10, 17.5, 2.6)} ${C(16.5, 17.5, 2.6)}`,
  dragonsBreath: 'M2 10.5l4-2h10 M6 12.5h10 M16 8.5v4 M2 10.5l.5 3.5 3.5-1.5 M9 12.5v2.5h4.5v-2.5 M17.5 10.5c1.5-2 3-3 5-3.5c-1 1.5-1 2.5 0 3.5c-1 1-1 2 0 3.5c-2-.5-3.5-1.5-5-3.5z',
  // a nozzle on a fuel tank, blowing a widening jet of flame
  infernoLance: `M1 9h6v3H1z M2 12v4h4v-4 M7 9.8h4v1.4H7 M11 10.5c3-1.5 6-4 12-6.5c-2 2.5-2.5 4-1 6.5c-1.5 2.5-1 4 1 6.5c-6-2.5-9-5-12-6.5z M14.5 10.5h5`,
  napalm: `M2 8.5h9v4H2z M4 12.5v4h4v-4 M11 9.5h3v2h-3 M14 10.5c2.5-.5 4.5-2.5 8-4.5c-1 2-1 2.8.5 4.5c-1.5 1.7-1.5 2.5-.5 4.5c-3.5-2-5.5-4-8-4.5z`,
  // a stubby wide barrel throwing a plate, a gear and a bolt
  scrapCannon: `M2 9.5l3-1.5h9v6H5l-3-1.5z M7 14l-1 4.5h3.5l1-4.5 M14 9.5v3 M17 6.5l2.5-1.5 1.5 2.5-2.5 1.5z ${C(19.5, 11.5, 1.6)} M16.5 16l3.5 2 M19.6 15.4l-1.2 2.9`,
  heavy: 'M3 8h18v6H3z M7.5 14l-1.5 6 M17 8v6',
  cannon: `M3 6.5h13v8H3z M16 4.5h4.5v12H16z ${C(8, 18.5, 3)}`,
  howitzer: `M4.99 12.27L16.99 5.27 19.01 8.73 7.01 15.73z ${C(10.5, 18.5, 3)} M10.5 15.5v-1.7 M8.4 20.6L2.5 22.5`,
  sniper: `M2 13h20 M7 13l-1.5 6 ${C(12, 8, 2.6)} M9.4 8H6 M14.6 8H17`,
  amr: `M2 13h20 M19 10v6 M22 10v6 M6 13l-1.5 6 M15 13l2 6 M15 13l-2 6 ${C(10, 8, 2.6)} M7.4 8H5 M12.6 8H15`,
  // a launcher throwing a fine-toothed circular saw blade
  buzzsaw: `M2 9h9v4.5H7L6 18H3l1-4.5H2z M11 10.5h2 M21.2 11.25L21.82 13.33L20.83 12.86L20.49 15L19.81 14.14L18.57 15.93L18.32 14.86L16.43 15.93L16.68 14.86L14.51 15L15.19 14.14L13.18 13.33L14.17 12.86L12.7 11.25L13.8 11.25L13.18 9.17L14.17 9.64L14.51 7.5L15.19 8.36L16.43 6.57L16.68 7.64L18.57 6.57L18.32 7.64L20.49 7.5L19.81 8.36L21.82 9.17L20.83 9.64L22.3 11.25z ${C(17.5, 11.25, 1)}`,
  ripper: `M1.5 10h6.5v4H5.5l-1 4.5h-2l1-4.5h-2z M20.9 12L21.89 14.33L20.57 13.85L20.71 16.37L19.64 15.47L18.9 17.89L18.2 16.68L16.68 18.7L16.44 17.32L14.32 18.7L14.56 17.32L12.1 17.89L12.8 16.68L10.29 16.37L11.36 15.47L9.11 14.33L10.43 13.85L8.7 12L10.1 12L9.11 9.67L10.43 10.15L10.29 7.63L11.36 8.53L12.1 6.11L12.8 7.32L14.32 5.3L14.56 6.68L16.68 5.3L16.44 6.68L18.9 6.11L18.2 7.32L20.71 7.63L19.64 8.53L21.89 9.67L20.57 10.15L22.3 12z ${C(15.5, 12, 1.7)}`,
  railgun: `M2 10.5h20 M2 15h20 M5 10.5V15 M8.5 10.5V15 M12 10.5V15 M15.5 10.5V15 M6 15l-1.5 5 ${C(10, 5.5, 2.2)} M10 7.7v2.8`,
  // plasma and beams: an emitter firing right
  plasma: `${GUN_E} ${C(17, 12, 2.6)} M10.5 10h3 M10.5 14h3`,
  plasmaScatter: `${GUN_E} ${C(17.5, 6, 1.8)} ${C(19, 12, 1.8)} ${C(17.5, 18, 1.8)} M10 10l3.5-2 M10.5 12H15 M10 14l3.5 2`,
  plasmaGatling: `${GUN_E} M9 10h9 M9 12h9 M9 14h9 M18 9v6 M20 12h2.5`,
  plasmaBall: `${GUN_E} ${C(17.5, 12, 3.6)} M15.5 10.5l2 1.5-1 1 2 1.5 M21.5 7l1.5-1.5 M21.5 17l1.5 1.5`,
  plasmaGargantua: `${GUN_E} ${C(17, 12, 5.5)} M14.5 9.5l2.5 2.5-1.5 1 3 3 M20 7.5l1-1.5 M21.5 12h1.5 M20 16.5l1 1.5`,
  plasmaStorm: `${GUN_E} ${C(17.5, 10, 3)} M17.5 13v2 M15 16l1.5 3 M20 16l-1.5 3 M14 10h-2 M21 10h2`,
  plasmaChain: `${GUN_E} ${C(13.5, 12, 2.2)} M15.5 11l2.5-4 1 2 2-3 M15.5 13l2.5 4 1-2 2 3`,
  plasmaBounce: `${GUN_E} M21.5 5v14 M9 11l10.5-3.5-5 9 ${C(13.3, 18.6, 1.6)}`,
  plasmaSine: `${GUN_E} M9 12c1.2-5.3 3.3-5.3 4.5 0c1.2 5.3 3.3 5.3 4.5 0 ${C(20.25, 12, 1.5)}`,
  beam: `${GUN_E} M9 12h12.5 M21.5 8.5v7`,
  beamPrism: `${GUN_E} M9 12h2.5 M11.5 8l4.5 4-4.5 4z M17.5 12H22 M17.5 10.5l4-3.5 M17.5 13.5l4 3.5`,
  beamAnnihilator: `${GUN_E} M9 12h13.5 M11 9.5h8 M11 14.5h8 M19 8.5v7`,
  beamTorch: `${GUN_E} M8.5 10.5H12v3H8.5 M12 9.5c4 0 7 1 10 2.5c-3 1.5-6 2.5-10 2.5 M13.5 12h4`,
  beamLeech: `${GUN_E} M9 12h13 M15 9l-3 3 3 3 M20 9l-3 3 3 3`,
  beamTractor: `${GUN_E} M9 10.5L21.5 6 M9 13.5L21.5 18 M18 9.5a4 4 0 0 0 0 5 M13.5 10.5a2 2 0 0 0 0 3`,
  // pulse: a charged emitter
  pulse: `${PULSE_E} M10 12h6 ${C(19, 12, 3)}`,
  pulseAuto: `${PULSE_E} ${C(11.8, 12, 1.2)} ${C(16.3, 12, 1.2)} ${C(20.8, 12, 1.2)}`,
  pulseLance: `${PULSE_E} M10 12H22 M19.5 9.5L22 12l-2.5 2.5 M15 5.5v13`,
  pulseAtomizer: `${PULSE_E} M10 12H22 M12.5 9.5l3 5 M15.5 9.5l-3 5 M18 9.5l3 5 M21 9.5l-3 5`,
  pulseNova: `${C(12, 12, 2.6)} ${C(12, 12, 0.8)} ${C(12, 12, 6)} ${spokes(12, 12, 8, 10, 6, 30)}`,

  // ---- modules ----
  // dash: chevrons
  dash: 'M5 6l6 6-6 6 M12 6l6 6-6 6',
  blinkDash: 'M9 6l6 6-6 6 M15 6l6 6-6 6 M2 9h4.5 M2 15h4.5 M3.5 12h4',
  phaseBlink: 'M3 6l6 6-6 6 M15 6l6 6-6 6 M12 4v3 M12 10.5v3 M12 17v3',
  ramDash: 'M3 6l6 6-6 6 M10 6l6 6-6 6 M18.5 4.5v15 M21 7.5L22.5 6 M21 16.5l1.5 1.5 M21 12h1.5',
  // the dash slot's actives: a decoy left behind the chevrons; a dive onto the ground; a turn back round the clock
  afterimage: `${C(6.5, 12, 3.5)} M13 7l5 5-5 5 M17.5 7l5 5-5 5`,
  slam: 'M12 2.5v11 M8 10l4 4 4-4 M3 19.5h18 M5.5 16.5L3.5 14.5 M18.5 16.5l2-2 M9 17l-.8-1.6 M15 17l.8-1.6',
  recall: 'M5 12a7 7 0 1 0 2.1-5 M7 3v4h4 M12 8.5v3.5l3 2',
  // shields: a crest
  shield: CREST,
  shieldHard: `${CREST} M12 7.5l3.5 1.5v2.8c0 2.4-1.5 3.9-3.5 4.7c-2-.8-3.5-2.3-3.5-4.7V9z`,
  shieldFortress: 'M4.5 5h3v2h3V5h3v2h3V5h3v6.5c0 5-3.2 8-7.5 9.5c-4.3-1.5-7.5-4.5-7.5-9.5z',
  shieldMirror: `${CREST} M14.5 15.5V11a2.5 2.5 0 0 0-5 0v2 M7.5 11.5l2 2 2-2`,
  shieldRiot: 'M6 4h12v11c0 3.5-3 5.5-6 7c-3-1.5-6-3.5-6-7z M9 8.5h6',
  // repair: a cross
  repair: 'M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z',
  repairSwarm: `M10 7h4v3.5h3.5v4H14V18h-4v-3.5H6.5v-4H10z ${C(4, 4.5, 0.7)} ${C(20.5, 6, 0.7)} ${C(3.5, 19.5, 0.7)} ${C(20.5, 19.5, 0.7)}`,
  repairHive: 'M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z M10.5 8h3v2.5H16v3h-2.5V16h-3v-2.5H8v-3h2.5z',
  repairScavenger: 'M7 3h3v3h3v3h-3v3H7V9H4V6h3z M12.5 13h8v8h-8z M12.5 13l8 8 M20.5 13l-8 8',
  repairVampire: 'M12 2.5c3.5 5 6.5 8.5 6.5 12a6.5 6.5 0 0 1-13 0c0-3.5 3-7 6.5-12z M11 10.5h2V13h2.5v2H13v2.5h-2V15H8.5v-2H11z',
  // cores: a block with what is inside it
  coreTitanium: `${SQ} M9 9h6v6H9z`,
  coreTungsten: `${SQ} M8 8h8v8H8z M8 8l8 8 M16 8l-8 8`,
  coreUranium: `${SQ} ${C(12, 12, 1.2)} ${sector(12, 12, 2.6, 5.3, -120, -60)} ${sector(12, 12, 2.6, 5.3, 0, 60)} ${sector(12, 12, 2.6, 5.3, 120, 180)}`,
  coreGyro: `${SQ} ${C(12, 12, 4.3)} ${E(12, 12, 4.3, 1.6)} M12 6.5v11`,
  coreHollow: `${SQ} ${C(12, 12, 4.5)}`,
  coreReactive: `${SQ} ${star(12, 12, 5.5, 2.5, 8)}`,
  coreMagnetic: `${SQ} M8.5 7.5v5a3.5 3.5 0 0 0 7 0v-5 M7.5 7.5h2 M14.5 7.5h2`,
  // one of a kind
  grapple: `${C(12, 3.5, 1.5)} M12 5v14 M5 13a7 7 0 0 0 14 0 M5 13l2.5-1.5 M19 13l-2.5-1.5`,
  // harpoon: a cable ring, a shaft and a barbed spearhead with two swept-back barbs
  harpoon: `${C(12, 3, 1.3)} M12 4.3v9.2 M12 21.5l-3.2-5.3h6.4z M9.3 17.2L6 14 M14.7 17.2L18 14`,
  aegis: `${C(7, 12, 2.5)} M14.5 3.5a11 11 0 0 1 0 17 M18 5.5a9 9 0 0 1 0 13`,
  magnet: 'M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0z M5 8h4 M15 8h4',
  afterburner: 'M12 2.5c3 2.5 4 6 4 10v3H8v-3c0-4 1-7.5 4-10z M8 13l-3 3v2.5l3-1.5 M16 13l3 3v2.5l-3-1.5 M10 18.5l2 3.5 2-3.5',
  cloak: 'M3 12c2.5-4 5.5-6 9-6c3.5 0 6.5 2 9 6c-2.5 4-5.5 6-9 6c-3.5 0-6.5-2-9-6z M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5 M4.5 20.5L19.5 3.5',
  // the module actives: a ring thrown out; a bolt; a riveted patch; a pulse in a ring; blades round a hub
  fieldBurst: `${C(12, 12, 2)} M4.5 9a8 8 0 0 1 4.5-4.5 M15 4.5a8 8 0 0 1 4.5 4.5 M19.5 15a8 8 0 0 1-4.5 4.5 M9 19.5a8 8 0 0 1-4.5-4.5`,
  overcharge: 'M13.5 2L6 13h5.5l-1.5 9L18 11h-5.5z',
  emergencyPatch: `M5 5h14v14H5z M12 8.5v7 M8.5 12h7 ${C(7.3, 7.3, 0.6)} ${C(16.7, 7.3, 0.6)} ${C(7.3, 16.7, 0.6)} ${C(16.7, 16.7, 0.6)}`,
  emp: `${C(12, 12, 8.5)} M6.5 12h3l1.5-3.5 2 7 1.5-3.5h3`,
  sawRing: `${C(12, 12, 1.5)} ${C(12, 5, 2.3)} ${C(18.1, 15.5, 2.3)} ${C(5.9, 15.5, 2.3)} M12 7.3v3.2 M16.1 14.4l-2.8-1.6 M7.9 14.4l2.8-1.6`,

  // ---- hull materials: an ingot under the material's sign ----
  steel: `${INGOT} M8 4h8 M8 10.5h8 M12 4v6.5`,
  aluminium: `${INGOT} M7 11C8 6 12 3 17.5 3c0 4-3.5 8-10.5 8z M7 11l6-5`,
  titanium: `${INGOT} M12 2.5l4.5 1.8v2.7c0 2.4-2 3.8-4.5 4.5c-2.5-.7-4.5-2.1-4.5-4.5V4.3z`,
  gold: `${INGOT} M12 2.5l1.2 3.3 3.3 1.2-3.3 1.2L12 11.5l-1.2-3.3L7.5 7l3.3-1.2z`,
  glass: `${INGOT} M8.5 2.5h7l-.5 3a3 3 0 0 1-6 0z M12 8.5v3 M9.5 11.5h5`,

  // ---- frame sizes: corner brackets round the frame number ----
  ...Object.fromEntries(['-1', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map((id) => [id, `${FRAME} ${digits(id)}`])),

  // ---- armor plating: a shield with a bar for each step (ids armor0..armor6: the steps' ids are numbers, as the sizes') ----
  ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((n) => [`armor${n}`, n ? `${PLATE} ${Array.from({ length: n }, (_, i) => `M${n > 3 ? 7 : 8} ${(n > 3 ? 6.5 : 8) + i * (n > 3 ? 2.2 : 3)}h${n > 3 ? 10 : 8}`).join(' ')}` : `${PLATE} M8.5 8.5l7 7`])),

  // ---- reactors: an atom ----
  thorium: `${C(12, 12, 1.8)} M3 12a9 4 0 1 0 18 0a9 4 0 1 0-18 0 M12 3a4 9 0 1 0 0 18a4 9 0 1 0 0-18`,
  plutonium: `${C(12, 12, 1.8)} ${ORBITS3}`,
  cesium: `${C(12, 12, 1.8)} ${ORBITS3} M22 16.5l-2 3h2.5l-2 3`,
  fusion: `${E(12, 12, 9.5, 5.5)} ${E(12, 12, 4, 1.6)} M12 3.5v3 M12 17.5v3`,
  astrophage: `M9 3.5h6a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3v-11a3 3 0 0 1 3-3z ${C(10, 8, 1.1)} ${C(14, 10.5, 1.1)} ${C(10.5, 14, 1.1)} ${C(14, 16.5, 1.1)} M6 11.5c-4.5 1.5-4.5 4 0 3.5 M18 9c4.5-.5 4.5 2 0 3.5`,

  // ---- batteries: a cell with its terminal ----
  cell: `${CELL} M7 10.5v3 M10.5 10.5v3`,
  capacitor: 'M3.5 5.5h15v5h-15z M18.5 7h2v2h-2 M3.5 13.5h15v5h-15z M18.5 15h2v2h-2',
  supercap: 'M3.5 5h15v3h-15z M18.5 5.75h1.8v1.5h-1.8 M3.5 11h15v3h-15z M18.5 11.75h1.8v1.5h-1.8 M3.5 17h15v3h-15z M18.5 17.75h1.8v1.5h-1.8',
  unstable: 'M3.5 8q7.5-3 15 0v8q-7.5 3-15 0z M18.5 10.5h2v3h-2 M12.5 9.5L10 12h3l-2.5 2.5',
  unstableX: 'M3.5 8q7.5-5 15 0v8q-7.5 5-15 0z M18.5 10.5h2v3h-2 M12.5 8.5L10 12h3l-2.5 3.5 M3 4.5L4.5 6 M7.5 2.5l.5 2 M3 19.5L4.5 18 M7.5 21.5l.5-2',

  none: 'M6 12h12',
};
// For tests and tools: every drawing by id.
export const ICON_PATHS = PATHS;

const MATERIAL_COLOURS = { steel: '#9aa3ad', aluminium: '#dfe6ec', titanium: '#8fb0e0', gold: '#e2b93b', glass: '#bfe9f2' };

// id -> { path, depth (upgrade steps above the root), name, cls }
const INFO = new Map();
// "Grapple Hook" -> "GH", "Magnet" -> "MA": what stands in for a missing drawing.
export function initialsOf(name) {
  const words = String(name ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  const text = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2);
  return text.toUpperCase();
}
function index(list, cls, fallback, prefix = '') {
  const byId = new Map(list.map((e) => [e.id, e]));
  for (const e of list) {
    let depth = 0, path = PATHS[prefix + e.id];
    for (let p = e, guard = 0; p && guard < 16; p = byId.get(p.parent), guard++) {
      if (p !== e) depth++;
      path ??= PATHS[prefix + p.id];
    }
    // A part with no drawing anywhere up its tree (a new family) shows its initials until it gets one.
    INFO.set(`${cls}:${e.id}`, { path: path || PATHS[fallback] || null, initials: initialsOf(e.name || e.id), depth, name: e.name, cls });
  }
}
index(CATALOG.bodies, 'body');
index(CATALOG.weapons, 'weapon');
index(CATALOG.modules, 'module');
index(CATALOG.reactor, 'reactor', CATALOG.reactor[0]?.id);
index(CATALOG.battery, 'battery', CATALOG.battery[0]?.id);
index(CATALOG.sizes, 'size', '0');
index(CATALOG.materials, 'material');
index(CATALOG.armor, 'armor', 'armor0', 'armor');

// The path string an id is drawn with: its own, else its nearest ancestor's (null for an id no catalog knows).
// kind ('body', 'weapon', ...) is only needed if two kinds ever share an id. For a canvas that bakes icons:
// draw it into a 24 x 24 box with a round 1.8 stroke and no fill.
export function iconPath(id, kind) {
  const key = String(id);
  if (!kind && Object.hasOwn(PATHS, key)) return PATHS[key];
  if (kind) return INFO.get(`${kind}:${key}`)?.path ?? null;
  for (const [k, info] of INFO) if (k.slice(k.indexOf(':') + 1) === key) return info.path;
  return null;
}

const SVG = 'http://www.w3.org/2000/svg';
const el = (tag) => (document.createElementNS ? document.createElementNS(SVG, tag) : document.createElement(tag));

function svgIcon(path, depth, initials) {
  const svg = el('svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (path) {
    const p = el('path');
    p.setAttribute('d', path);
    svg.append(p);
  } else {
    // No drawing: the part's initials, filled in the icon's colour.
    const t = el('text');
    t.setAttribute('class', 'ic-txt');
    t.setAttribute('x', '12'); t.setAttribute('y', '16.5'); t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', '12'); t.setAttribute('font-weight', '700');
    t.setAttribute('fill', 'currentColor'); t.setAttribute('stroke', 'none');
    t.textContent = initials || '?';
    svg.append(t);
  }
  // One pip per upgrade step, along the top right.
  for (let i = 0; i < Math.min(depth, 3); i++) {
    const pip = el('circle');
    pip.setAttribute('class', 'ic-pip');
    pip.setAttribute('cx', String(22 - i * 4)); pip.setAttribute('cy', '2.2'); pip.setAttribute('r', '1.5');
    svg.append(pip);
  }
  return svg;
}

// The name an icon stands for, as its tooltip reads.
export function partName(kind, id) {
  if (kind === 'material') return `${CATALOG.materials.find((x) => x.id === id)?.name || id} hull`;
  return INFO.get(`${kind}:${id}`)?.name || (id === 'none' ? 'Empty' : String(id));
}

// kind: 'body' | 'weapon' | 'module' | 'reactor' | 'battery' | 'size' | 'armor' | 'material'. Returns a <span class="ic ...">.
// title: true puts the name in a native tooltip; 'data' puts it in data-tip instead, for a view that draws its own
// (the scoreboard rebuilds its rows too often for a native tooltip ever to appear).
export function partIcon(kind, id, { title = true } = {}) {
  const span = document.createElement('span');
  const name = partName(kind, id);
  if (title === 'data') span.dataset.tip = name;
  else if (title) span.title = name;
  if (kind === 'material') {
    span.className = 'ic ic-mat';
    span.style.setProperty?.('--mat', MATERIAL_COLOURS[id] || MATERIAL_COLOURS.steel);
    return span;
  }
  const info = INFO.get(`${kind}:${id}`) || (id === 'none' || id == null ? { path: PATHS.none, depth: 0 } : { path: null, initials: initialsOf(id), depth: 0 });
  span.className = `ic ic-${kind === 'reactor' || kind === 'battery' ? 'power' : kind}${id === 'none' ? ' ic-none' : ''}`;
  span.append(svgIcon(info.path, info.depth, info.initials));
  return span;
}

// The whole build as a strip: body and hull, weapons, modules, then the reactor and battery when they are
// not the free ones (`all: true` shows those too). `title` is passed on to partIcon.
export function buildIcons(loadout, { all = false, title = true } = {}) {
  const strip = document.createElement('span');
  strip.className = 'ic-strip';
  if (!loadout) return strip;
  const names = [];
  const add = (kind, id) => { names.push(partName(kind, id)); strip.append(partIcon(kind, id, { title })); };
  add('body', loadout.body);
  if (all || (loadout.material && loadout.material !== 'steel')) add('material', loadout.material);
  if (loadout.size) add('size', loadout.size);
  if (loadout.armor) add('armor', loadout.armor);
  for (const w of loadout.weapons || []) if (w && w !== 'none') add('weapon', w);
  for (const m of loadout.modules || []) add('module', m);
  if (all || (loadout.reactor && loadout.reactor !== CATALOG.reactor[0].id)) add('reactor', loadout.reactor);
  if (all || (loadout.battery && loadout.battery !== CATALOG.battery[0].id)) add('battery', loadout.battery);
  strip.setAttribute('aria-label', names.join(', '));
  return strip;
}
