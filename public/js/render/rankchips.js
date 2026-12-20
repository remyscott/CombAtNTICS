// Rank chips: what each rank's badge is made of, as metal parts for the game's own renderer (render/metal.js bakes
// them with normal maps; ui/rankforge.js lights and animates them). Pure data and geometry: no Phaser, no DOM.
//
// A crest is a stack of layers round (0, 0), in metres, inside a box CREST_BOX.w x CREST_BOX.h (x right, y down). The chip
// a badge shows is a pill (pillSpec): a bar of the rank's metal, its corners barely rounded, with the crest mounted
// on its middle. Nothing is written on it: the crest shows the division. The pill is dressed up as the ladder
// climbs: bare rusted plate, then a rim, studs, trim in the rank's colour, lit lines, fins. Low ranks are
// rusted plate that barely catches the light; from the middle of the ladder the metal is polished, parts move and
// cores glow; the top ranks carry their own light.
//
// The division is told by the chip itself, not by a mark on it:
//   I    the bare plate and its emblem
//   II   set in a rim of a second metal
//   III  the rim, and wings out to both sides
//   IV   rim, wings, and a crest over the top holding a lit gem
// Prime Mover has no divisions: one chip, bigger than any other. Nor do the ranks over it, whose emblems are in
// shared/rankemblems.js: they wear Prime Mover's wings in their own colours, and more on the pill the higher they are.
//
// chipSpec(tier, division) -> { layers, lights, glow, lamp, cy (the plate's centre, metres down the cell),
//                               scale (how much larger than life it is drawn: a bare chip fills its cell too) }
//   layers: [{ id, shapes, finish | emissive (0xRRGGBB), x, y, spin (rad/s), swing: { amp (rad), rate (rad/s) },
//              squash: { amp, rate } (its height breathes), pulse: { min, max, rate } (an emissive's brightness) }]
//            drawn in order, each over the last. id is unique within a tier: layers of the same id are the same
//            baked texture whatever the division.
//   lights: [{ color, radius (m), intensity, orbit (m), rate (rad/s), phase }]  lights circling the chip
//   glow:   { color, radius (m), intensity, pulse: { min, max, rate } } | null  a halo (and light) at its heart
//   lamp:   the brightness of the white light that circles every chip (dull ranks get less of it)

import { HIGH } from '../../../shared/rankemblems.js';

export const CREST_BOX = { w: 4, h: 4.5 };   // the crest's own box (chipSpec)
export const CELL = { w: 8, h: 4.5 };    // the whole pill chip (pillSpec): the crest on its middle
const TAU = Math.PI * 2;

// ---- geometry ----
const circ = (r, x = 0, y = 0) => ({ t: 'circle', r, x, y });
const poly = (pts) => ({ t: 'poly', pts });
const ngon = (r, n, rot = 0, cx = 0, cy = 0) => poly(Array.from({ length: n }, (_, i) => [cx + r * Math.cos(rot + i * TAU / n), cy + r * Math.sin(rot + i * TAU / n)]));
const turn = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
// A w x h box centred on (cx, cy), turned by rot about its own centre.
const box = (w, h, cx = 0, cy = 0, rot = 0) => poly([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map((p) => { const q = turn(p, rot); return [q[0] + cx, q[1] + cy]; }));
const spun = (shape, a) => (shape.t === 'circle' ? { ...shape, ...(([x, y]) => ({ x, y }))(turn([shape.x || 0, shape.y || 0], a)) } : poly(shape.pts.map((p) => turn(p, a))));
const ring = (shape, n, a0 = 0) => Array.from({ length: n }, (_, i) => spun(shape, a0 + i * TAU / n));
const grown = (shape, k) => (shape.t === 'circle' ? { ...shape, r: shape.r * k, x: (shape.x || 0) * k, y: (shape.y || 0) * k } : poly(shape.pts.map(([x, y]) => [x * k, y * k])));
// A shape with its edge moved out by d (a convex polygon's corners no further than 2 d).
const padded = (shape, d) => {
  if (shape.t === 'circle') return { ...shape, r: shape.r + d };
  const { pts } = shape, n = pts.length;
  const way = Math.sign(pts.reduce((a, [x, y], i) => a + x * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * y, 0));
  const out = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [way * (b[1] - a[1]) / l, way * (a[0] - b[0]) / l]; };
  return poly(pts.map((p, i) => {
    const a = out(pts[(i + n - 1) % n], p), b = out(p, pts[(i + 1) % n]), mx = a[0] + b[0], my = a[1] + b[1], m2 = mx * mx + my * my || 1;
    const k = Math.min(2 * d / m2, 2 * d / Math.sqrt(m2));
    return [p[0] + mx * k, p[1] + my * k];
  }));
};
const mirror = (shape) => poly(shape.pts.map(([x, y]) => [-x, y]).reverse());
const moved = (shape, dx, dy) => (shape.t === 'circle' ? { ...shape, x: (shape.x || 0) + dx, y: (shape.y || 0) + dy } : poly(shape.pts.map(([x, y]) => [x + dx, y + dy])));

// ---- the plates: each rank's own outline (about 1.3 m to its edge) ----
const PLATES = {
  unranked: () => circ(1.15),
  scrap: () => poly([[-1.25, -0.7], [-0.2, -1.3], [1.1, -0.95], [1.32, 0.3], [0.5, 1.25], [-0.9, 1.1]]),   // a torn offcut
  bolt: () => ngon(1.32, 6, -Math.PI / 2),                 // a hexagon, point up
  cog: () => circ(1.28),
  spring: () => box(2.1, 2.55),                            // a tall slab
  servo: () => ngon(1.5, 4, Math.PI / 4),                  // a square
  turbine: () => circ(1.3),
  reactor: () => ngon(1.36, 6, 0),                         // a hexagon, flat top
  flux: () => poly([[0, -1.42], [1.2, -0.62], [1.2, 0.5], [0, 1.45], [-1.2, 0.5], [-1.2, -0.62]]),   // a shield
  singularity: () => circ(1.3),
  quasar: () => ngon(1.34, 8, Math.PI / 8),                // an octagon
};

const BRONZE = 0x9c6232;

// ---- what each rank is made of ----
// plate / rim / wing / crest: finishes (render/metal.js). gem: the crest's light. lamp: how much white light it gets.
const STYLE = {
  unranked: { plate: { metal: 'steel', tint: 0x5a6270, detail: 'plate', seed: 6 }, lamp: 0.8 },
  scrap: {
    plate: { metal: 'steel', rust: 0.92, detail: 'plate', seed: 11 }, rim: { metal: 'steel', rust: 0.75, detail: 'plain', seed: 5 },
    wing: { metal: 'steel', rust: 0.95, detail: 'plate', seed: 8 }, crest: { metal: 'hazard', rust: 0.55, detail: 'plain' }, gem: 0xc4673c, lamp: 0.42,
  },
  bolt: {
    plate: { metal: 'steel', rust: 0.38, detail: 'plate', seed: 3 }, rim: { metal: 'galvanised', rust: 0.2, detail: 'plain' },
    wing: { metal: 'steel', rust: 0.25, detail: 'blade' }, crest: { metal: 'steel', rust: 0.1, detail: 'blade' }, gem: 0xc6d6e8, lamp: 0.58,
  },
  cog: {
    plate: { metal: 'copper', tint: BRONZE, rust: 0.12, detail: 'plate', seed: 2 }, rim: { metal: 'copper', tint: 0x6e4022, detail: 'plain' },
    wing: { metal: 'copper', tint: 0xb87a40, detail: 'blade' }, crest: { metal: 'copper', tint: 0xc08448, detail: 'blade', polish: 0.4 }, gem: 0xe08a3c, lamp: 0.72,
  },
  spring: {
    plate: { metal: 'anodised', tint: 0x1f8a48, detail: 'plate', polish: 0.3 }, rim: { metal: 'aluminium', detail: 'plain', polish: 0.5 },
    wing: { metal: 'anodised', tint: 0x2cab5c, detail: 'blade', polish: 0.5 }, crest: { metal: 'chrome', detail: 'blade' }, gem: 0x58ff8a, lamp: 0.85,
  },
  servo: {
    plate: { metal: 'enamel', tint: 0x1746a8, detail: 'plate' }, rim: { metal: 'enamel', tint: 0xe8ecf2, detail: 'plain' },
    wing: { metal: 'enamel', tint: 0x2a6fe8, detail: 'blade' }, crest: { metal: 'enamel', tint: 0xf2f4f8, detail: 'blade' }, gem: 0xff8a1e, lamp: 0.95,
  },
  turbine: {
    plate: { metal: 'tungsten', tint: 0x2a2d34, detail: 'plate' }, rim: { metal: 'anodised', tint: 0xc8480f, detail: 'plain', polish: 0.3 },
    wing: { metal: 'anodised', tint: 0xe0581a, detail: 'blade', polish: 0.3 }, crest: { metal: 'dark', detail: 'blade' }, gem: 0xff7a2e, lamp: 0.7,
  },
  reactor: {
    plate: { metal: 'gunmetal', detail: 'plate', polish: 0.6 }, rim: { metal: 'hazard', detail: 'plain' },
    wing: { metal: 'anodised', tint: 0x5f9a14, detail: 'blade', polish: 0.7 }, crest: { metal: 'chrome', detail: 'blade' }, gem: 0xb6f03c, lamp: 0.9,
  },
  flux: {
    plate: { metal: 'anodised', tint: 0x5a37c8, detail: 'plain', polish: 0.85 }, rim: { metal: 'chrome', detail: 'plain' },
    wing: { metal: 'anodised', tint: 0x7a55ea, detail: 'blade', polish: 0.9 }, crest: { metal: 'chrome', detail: 'blade' }, gem: 0xb48cff, lamp: 0.85,
  },
  singularity: {
    plate: { metal: 'silicone', tint: 0x030308, detail: 'plain' }, rim: { metal: 'gunmetal', tint: 0x2a1030, detail: 'plain', polish: 1 },
    wing: { metal: 'gunmetal', tint: 0x1a0c22, detail: 'blade', polish: 1 }, crest: { metal: 'gunmetal', tint: 0x3a1640, detail: 'blade', polish: 1 }, gem: 0xff5fa8, lamp: 0.45,
  },
  quasar: {
    plate: { metal: 'silicone', tint: 0x0a0304, detail: 'plain' }, rim: { metal: 'enamel', tint: 0xd41a16, detail: 'plain' },
    wing: { metal: 'enamel', tint: 0xe6241c, detail: 'blade' }, crest: { metal: 'enamel', tint: 0xf6f4f2, detail: 'blade' }, gem: 0xff3020, lamp: 0.6,
  },
  primemover: { lamp: 0.5 },
};

// ---- the emblems: what sits on the plate ----
const EMBLEMS = {
  unranked: () => [
    { id: 'slot', shapes: [box(1.0, 0.22)], finish: { metal: 'silicone', detail: 'plain' } },
  ],

  // Offcuts tacked onto the plate, a rusted bolt, a hole punched through.
  scrap: () => [
    { id: 'cut1', shapes: [poly([[-0.85, -0.5], [0.1, -0.82], [0.3, 0.1], [-0.62, 0.42]])], finish: { metal: 'steel', rust: 0.6, detail: 'plate', seed: 21 } },
    { id: 'cut2', shapes: [poly([[0.0, -0.12], [0.92, -0.42], [0.82, 0.62], [0.1, 0.72]])], finish: { metal: 'copper', rust: 0.85, detail: 'plain', seed: 4 } },
    { id: 'hole', shapes: [circ(0.2, 0.46, 0.18)], finish: { metal: 'silicone', detail: 'plain' } },
    { id: 'stud', shapes: [circ(0.15, -0.36, -0.2)], finish: { metal: 'steel', rust: 0.45, detail: 'dome' } },
  ],

  // A bolt head on its washer, the socket sunk in it.
  bolt: () => [
    { id: 'washer', shapes: [circ(0.98)], finish: { metal: 'galvanised', rust: 0.15, detail: 'plain' } },
    { id: 'head', shapes: [ngon(0.76, 6, 0)], finish: { metal: 'steel', detail: 'plain', polish: 0.35 } },
    { id: 'socket', shapes: [ngon(0.36, 6, Math.PI / 6)], finish: { metal: 'gunmetal', detail: 'plain' } },
  ],

  // A gear, turning on its hub.
  cog: () => [
    { id: 'gear', shapes: [circ(0.7), ...ring(box(0.36, 0.36, 0.82, 0), 8)], finish: { metal: 'copper', tint: 0xb87a40, detail: 'plain', polish: 0.45 }, spin: 0.5 },
    { id: 'hub', shapes: [circ(0.32)], finish: { metal: 'copper', tint: 0x6e4022, detail: 'dome', polish: 0.3 } },
    { id: 'bore', shapes: [circ(0.13)], finish: { metal: 'silicone', detail: 'plain' } },
  ],

  // A coil spring between its seats, working.
  spring: () => [
    { id: 'seats', shapes: [box(1.55, 0.26, 0, -0.84), box(1.55, 0.26, 0, 0.84)], finish: { metal: 'aluminium', detail: 'plain', polish: 0.5 } },
    { id: 'coil', shapes: [-0.52, -0.26, 0, 0.26, 0.52].map((y, i) => box(1.34, 0.17, 0, y, i % 2 ? -0.17 : 0.17)), finish: { metal: 'chrome', detail: 'dome' }, squash: { amp: 0.1, rate: 2.2 } },
  ],

  // A hobby micro servo: the clear blue case on its mounting ears, the label, the white horn swinging on the output
  // shaft, and the three leads (orange, red, brown) out of the bottom.
  servo: () => [
    ...[[0xff8a1e, -0.2], [0xd8222a, 0], [0x6b3a1a, 0.2]].map(([tint, x], i) => ({ id: `lead${i}`, shapes: [box(0.15, 0.5, x, 0.98)], finish: { metal: 'enamel', tint, detail: 'plain' } })),
    { id: 'ears', shapes: [box(2.1, 0.34, 0, -0.1)], finish: { metal: 'enamel', tint: 0x2a6fe8, detail: 'plain' } },
    { id: 'earholes', shapes: [circ(0.09, -0.9, -0.1), circ(0.09, 0.9, -0.1)], finish: { metal: 'silicone', detail: 'plain' } },
    { id: 'case', shapes: [box(1.46, 1.5, 0, 0.02)], finish: { metal: 'anodised', tint: 0x2f7cf6, detail: 'plain', polish: 0.7 } },
    { id: 'label', shapes: [box(1.1, 0.32, 0, 0.5)], finish: { metal: 'enamel', tint: 0xf2f4f8, detail: 'plain' } },
    { id: 'stripe', shapes: [box(1.1, 0.08, 0, 0.5)], finish: { metal: 'enamel', tint: 0xd8222a, detail: 'plain' } },
    { id: 'boss', shapes: [circ(0.4)], finish: { metal: 'anodised', tint: 0x1c56c8, detail: 'dome', polish: 0.6 }, y: -0.28 },
    { id: 'horn', shapes: [box(0.26, 0.95, 0, -0.42), circ(0.22), circ(0.14, 0, -0.9)], finish: { metal: 'enamel', tint: 0xf6f8fb, detail: 'plain' }, y: -0.28, swing: { amp: 0.85, rate: 1.3 } },
    { id: 'screw', shapes: [circ(0.08)], finish: { metal: 'steel', detail: 'dome' }, y: -0.28 },
  ],

  // A turbine wheel spinning in its shroud, the hub hot.
  turbine: () => [
    { id: 'shroud', shapes: [circ(1.02)], finish: { metal: 'dark', detail: 'plain' } },
    { id: 'well', shapes: [circ(0.88)], finish: { metal: 'silicone', tint: 0x0c0706, detail: 'plain' } },
    { id: 'wheel', shapes: ring(poly([[0.1, -0.2], [0.76, -0.44], [0.84, -0.04], [0.2, 0.1]]), 7), finish: { metal: 'steel', tint: 0x7c8490, detail: 'blade' }, spin: 2.4 },
    { id: 'hub', shapes: [circ(0.3)], finish: { metal: 'tungsten', detail: 'dome' } },
    { id: 'core', shapes: [circ(0.16)], emissive: 0xff6a1e, pulse: { min: 0.7, max: 1, rate: 5 } },
  ],

  // A reactor: the containment ring, the rods turning round the core, the core alight under glass.
  reactor: () => [
    { id: 'ring', shapes: [circ(0.98)], finish: { metal: 'chrome', detail: 'plain' } },
    { id: 'pit', shapes: [circ(0.82)], finish: { metal: 'gunmetal', tint: 0x0d140a, detail: 'plain' } },
    { id: 'rods', shapes: [0, 1, 2].map((i) => box(1.86, 0.15, 0, 0, i * Math.PI / 3)), finish: { metal: 'anodised', tint: 0x7fc21c, detail: 'dome', polish: 0.6 }, spin: 0.7 },
    { id: 'lens', shapes: [circ(0.5)], finish: { metal: 'glass', detail: 'dome' } },
    { id: 'core', shapes: [circ(0.36)], emissive: 0xd6ff6a, pulse: { min: 0.8, max: 1, rate: 2.4 } },
    { id: 'vents', shapes: ring(box(0.2, 0.09, 0.9, 0), 6, Math.PI / 6), emissive: 0xb6f03c, pulse: { min: 0.5, max: 1, rate: 2.4, phase: 1 } },
  ],

  // Flux: a polished loop, and the field driving through it.
  flux: () => [
    { id: 'loop', shapes: [circ(1.0)], finish: { metal: 'chrome', detail: 'plain', polish: 1 } },
    { id: 'gap', shapes: [circ(0.84)], finish: { metal: 'gunmetal', tint: 0x120a2a, detail: 'plain', polish: 0.8 } },
    ...[-0.42, 0, 0.42].map((x, i) => ({
      id: `line${i}`, shapes: [box(0.13, 1.2, 0, 0.14), poly([[-0.22, -0.42], [0, -0.86], [0.22, -0.42]])], emissive: 0xb48cff,
      x, y: i === 1 ? -0.08 : 0.06, pulse: { min: 0.35, max: 1, rate: 3.2, phase: i * 1.2 },
    })),
  ],

  // A singularity: the disc of infalling light behind, the ring of light bent round it, the dark itself, and the
  // near side of the disc across the front.
  singularity: () => [
    { id: 'far', shapes: [box(2.35, 0.2, 0, 0, -0.3)], emissive: 0xff5fa8, pulse: { min: 0.6, max: 1, rate: 1.6 } },
    { id: 'halo', shapes: [circ(0.7)], emissive: 0xffc4de, pulse: { min: 0.7, max: 1, rate: 2.2 } },
    { id: 'dark', shapes: [circ(0.61)], finish: { metal: 'silicone', tint: 0x020206, detail: 'plain' } },
    { id: 'near', shapes: [box(2.35, 0.085, 0, 0.07, -0.3)], emissive: 0xffe6f2, pulse: { min: 0.75, max: 1, rate: 1.6, phase: 1 } },
  ],

  // A quasar: the disc burning as it turns round the dark, the core white-hot, and the jets driven out of it.
  quasar: () => [
    { id: 'jetv', shapes: [poly([[-0.13, -0.2], [0, -1.24], [0.13, -0.2]]), poly([[0.13, 0.2], [0, 1.24], [-0.13, 0.2]])], emissive: 0xff5a40, pulse: { min: 0.6, max: 1, rate: 4 } },
    { id: 'disc', shapes: ring(box(0.34, 0.2, 0.84, 0), 12), emissive: 0xff3020, spin: 1.6, pulse: { min: 0.7, max: 1, rate: 3 } },
    { id: 'disc2', shapes: ring(box(0.2, 0.12, 0.84, 0), 12, Math.PI / 12), emissive: 0xffb090, spin: 1.6 },
    { id: 'dark', shapes: [circ(0.66)], finish: { metal: 'silicone', tint: 0x020102, detail: 'plain' } },
    { id: 'corona', shapes: [circ(0.44)], emissive: 0xff4a30, pulse: { min: 0.6, max: 1, rate: 4, phase: 1 } },
    { id: 'core', shapes: [circ(0.3)], emissive: 0xffffff },
  ],
};

// The wings of division III and IV: two swept feathers a side, behind the plate.
const WING = [poly([[0.85, -0.55], [1.98, -1.02], [1.86, -0.12], [0.95, 0.42]]), poly([[0.85, 0.08], [1.78, 0.12], [1.6, 0.78], [0.85, 0.9]])];
// The crest of division IV: three points over the top, the gem set in the middle one.
const CREST = [poly([[-0.5, -1.05], [0, -2.1], [0.5, -1.05]]), poly([[-0.98, -0.95], [-0.74, -1.72], [-0.36, -1.02]]), poly([[0.36, -1.02], [0.74, -1.72], [0.98, -0.95]])];

// Prime Mover: a halo alight behind a white sunburst, a gold star turning the other way over it, a white core.
// (Its wings and crown are the pill's: pillSpec.)
function primeMover() {
  const ray = (tip, half, base) => poly([[base, -half], [tip, 0], [base, half]]);
  return {
    layers: [
      { id: 'halo', shapes: [circ(1.34)], emissive: 0xffe6a0, pulse: { min: 0.3, max: 0.5, rate: 1.4 } },
      { id: 'burst', shapes: [circ(1.0), ...ring(ray(2.0, 0.3, 0.6), 8), ...ring(ray(1.5, 0.22, 0.6), 8, Math.PI / 8)], finish: { metal: 'enamel', tint: 0xfbf7ea, detail: 'blade' }, spin: 0.16 },
      { id: 'star', shapes: [circ(0.74), ...ring(ray(1.3, 0.3, 0.45), 8, Math.PI / 8)], finish: { metal: 'gold', detail: 'blade', polish: 0.7 }, spin: -0.3 },
      { id: 'collar', shapes: [circ(0.56)], finish: { metal: 'chrome', detail: 'dome' } },
      { id: 'lens', shapes: [circ(0.42)], finish: { metal: 'gold', detail: 'dome', polish: 0.8 } },
      { id: 'core', shapes: [ngon(0.3, 4, 0), ngon(0.3, 4, Math.PI / 4)], emissive: 0xffffff, pulse: { min: 0.75, max: 1, rate: 2 }, spin: 0.6 },
    ],
    lights: [
      { color: 0xffd060, radius: 3.8, intensity: 0.6, orbit: 1.9, rate: 1.1, phase: 0 },
      { color: 0xffffff, radius: 3.4, intensity: 0.45, orbit: 2.6, rate: -0.8, phase: 2 },
    ],
    glow: { color: 0xfff0c0, radius: 1.5, intensity: 0.55, pulse: { min: 0.8, max: 1.1, rate: 2 } },
    lamp: STYLE.primemover.lamp, cy: 0, scale: 1,
  };
}

// A rank over Prime Mover: its emblem on a medallion of its own colours (bare: the emblem alone).
const num = (css) => parseInt(css.slice(1), 16);
const palette = (id) => HIGH[id].colors.map(num);
function highCrest(id) {
  const { face, parts, bare } = HIGH[id], [, dark, accent] = palette(id);
  return {
    layers: [
      ...(bare ? [] : [
        { id: 'edge', shapes: [circ(1.95)], finish: { metal: 'silicone', tint: 0x05060a, detail: 'plain' } },
        { id: 'rim', shapes: [circ(1.82)], finish: { metal: 'anodised', tint: accent, detail: 'plain', polish: 0.8 } },
        { id: 'plate', shapes: [circ(1.56)], finish: { metal: 'enamel', tint: face, detail: 'plain' } },
      ]),
      // Each part lies on a dark edge of its own, so parts of like colours stay apart.
      ...parts.map((l) => ({ ...l, x: (l.x || 0) * 0.94, y: (l.y || 0) * 0.94 })).flatMap(({ color, lit, metal, detail, ...l }) => [...(lit ? [] : [{ ...l, id: `o-${l.id}`, shapes: l.shapes.map((s) => padded(grown(s, 0.94), 0.07)), finish: { metal: 'silicone', tint: 0x05060a, detail: 'plain' } }]),
        { ...l, shapes: l.shapes.map((s) => grown(s, 0.94)), id: `e-${l.id}`, ...(lit ? { emissive: color } : { finish: { metal: metal || 'enamel', ...(metal === 'gold' ? {} : { tint: color }), detail: detail || 'plain', polish: 0.5 } }) }]),
    ],
    lights: [{ color: accent, radius: 3.6, intensity: 0.5, orbit: 2.4, rate: 1.1, phase: 0 }],
    glow: { color: dark, radius: 1.5, intensity: 0.2, pulse: { min: 0.8, max: 1.1, rate: 2 } },
    lamp: 0.75, cy: 0, scale: 1,
  };
}

// The light a rank carries of its own (from Turbine up), and the lights that circle it.
const GLOW = {
  quasar: { color: 0xff3a20, radius: 1.8, intensity: 1.2, pulse: { min: 0.8, max: 1.15, rate: 4 } },
  turbine: { color: 0xff7a2e, radius: 1.0, intensity: 0.5, pulse: { min: 0.8, max: 1.1, rate: 5 } },
  reactor: { color: 0xb6f03c, radius: 2.1, intensity: 1.5, pulse: { min: 0.75, max: 1.15, rate: 2.4 } },
  flux: { color: 0xa77bff, radius: 1.3, intensity: 0.6, pulse: { min: 0.7, max: 1.15, rate: 3.2 } },
  singularity: { color: 0xff5fa8, radius: 1.1, intensity: 0.45, pulse: { min: 0.75, max: 1.15, rate: 1.6 } },
};
const LIGHTS = {
  quasar: [{ color: 0xff3020, radius: 3.4, intensity: 1.0, orbit: 1.4, rate: 2.6, phase: 0 }, { color: 0xffffff, radius: 2.6, intensity: 0.5, orbit: 0.6, rate: -1.8, phase: 2 }],
  reactor: [{ color: 0xb6f03c, radius: 3.6, intensity: 1.2, orbit: 0.5, rate: 1.2, phase: 0 }],
  flux: [{ color: 0xa77bff, radius: 3.4, intensity: 0.8, orbit: 1.5, rate: -1.4, phase: 1 }],
  singularity: [{ color: 0xff5fa8, radius: 2.6, intensity: 0.6, orbit: 1.45, rate: 2.2, phase: 0 }],
};

export const CHIP_TIERS = ['scrap', 'bolt', 'cog', 'spring', 'servo', 'turbine', 'reactor', 'flux', 'singularity', 'quasar', 'primemover', ...Object.keys(HIGH)];

// The chip of a rank. tier: a shared/rank.js tier id, or 'unranked' (and what anything unknown draws as).
// division: 1..4 (null for Prime Mover and up, and unranked).
export function chipSpec(tier, division = null) {
  if (tier in HIGH) return highCrest(tier);
  const id = tier === 'primemover' || tier in EMBLEMS ? tier : 'unranked';
  if (id === 'primemover') return primeMover();
  const style = STYLE[id], plate = PLATES[id]();
  const div = id === 'unranked' ? 1 : Math.max(1, Math.min(4, Math.round(division || 1)));
  const dy = div === 4 ? 0.3 : 0.05;   // the crest needs the room over the top
  const layers = [];
  if (div >= 3) layers.push({ id: 'wings', shapes: [...WING, ...WING.map(mirror)], finish: style.wing });
  if (div >= 4) layers.push({ id: 'crest', shapes: CREST.map((s) => moved(s, 0, 0.1)), finish: style.crest });
  // A dark edge round the whole crest, so it stands off a pill of its own metal.
  layers.push({ id: div >= 2 ? 'edge2' : 'edge', shapes: [grown(plate, div >= 2 ? 1.25 : 1.1)], finish: { metal: 'silicone', tint: 0x05060a, detail: 'plain' } });
  if (div >= 2) layers.push({ id: 'rim', shapes: [grown(plate, 1.15)], finish: style.rim });
  layers.push({ id: 'plate', shapes: [plate], finish: style.plate });
  layers.push(...EMBLEMS[id]());
  if (div >= 4) {
    layers.push({ id: 'gemseat', shapes: [circ(0.21, 0, -1.42)], finish: { metal: 'gunmetal', detail: 'dome' } });
    layers.push({ id: 'gem', shapes: [circ(0.13, 0, -1.42)], emissive: style.gem, pulse: { min: 0.6, max: 1, rate: 2.6 } });
  }
  for (const l of layers) l.y = (l.y || 0) + dy;
  return { layers, lights: LIGHTS[id] || [], glow: GLOW[id] || null, lamp: style.lamp, cy: dy, scale: [1.3, 1.16, 1, 1][div - 1] };
}

// ---- the pill ----
// A w x h bar, its corners rounded by r.
const bar = (w, h, r) => [box(w - 2 * r, h), box(w, h - 2 * r), ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sy]) => circ(r, sx * (w / 2 - r), sy * (h / 2 - r)))];
const flip = (shape) => poly(shape.pts.map(([x, y]) => [x, -y]).reverse());
const four = (shape) => [shape, mirror(shape), flip(shape), mirror(flip(shape))];
const PILL = { w: 6.5, h: 2.5, r: 0.3 };
const FIN = poly([[2.35, -1.2], [3.4, -2.0], [3.55, -1.0]]);
// Prime Mover's wings (and those of every rank over it): three feathers a side, swept up and out past the pill's ends.
// What the ranks over it add: lit tips to the feathers, then spikes along the pill's edges, then a blaze behind it all.
const TIPS = [poly([[3.0, -1.79], [3.9, -2.19], [3.6, -1.35]]), poly([[2.95, -0.55], [3.75, -0.79], [3.25, -0.05]]), poly([[2.45, 0.48], [3.1, 0.43], [2.7, 0.9]])];
const SPIKES = [2.0, 2.6, 3.2].map((x, i) => poly([[x - 0.26, 1.2], [x + 0.26, 1.2], [x + 0.14, 2.1 - i * 0.12]]));
const BLAZE = [[3.95, -1.35], [3.98, -0.55], [3.98, 0.3], [3.95, 1.1], [3.5, 1.85]].map(([x, y]) => poly([[1.5, y * 0.5 - 0.4], [x, y], [1.5, y * 0.5 + 0.4]]));
const FEATHERS = [
  poly([[0.7, -0.5], [3.75, -2.1], [3.35, -0.9], [1.0, 0.3]]),
  poly([[0.8, 0.0], [3.6, -0.75], [3.05, 0.25], [1.0, 0.75]]),
  poly([[0.8, 0.55], [2.95, 0.45], [2.45, 1.2], [0.9, 1.3]]),
];

// The pill chip of a rank: chipSpec's crest (each of its layers given k, its scale) over the pill's own layers. Same
// fields as chipSpec, and ox: the crest's centre along the pill (the middle).
export function pillSpec(tier, division = null) {
  const crest = chipSpec(tier, division);
  const high = tier in HIGH;
  const id = high || tier === 'primemover' || tier in EMBLEMS ? tier : 'unranked';
  const rung = id === 'unranked' ? -1 : CHIP_TIERS.indexOf(id);   // how far up the ladder: what the pill is dressed in
  const top = high || id === 'primemover';
  const over = high ? rung - CHIP_TIERS.indexOf('primemover') : 0;   // ranks over Prime Mover
  const [pale, dark, accent] = high ? palette(id) : [];
  const light = high ? HIGH[id].wings?.[0] ?? [16, 8, 0].reduce((c, s) => c | Math.round(((pale >> s & 255) + (accent >> s & 255)) * 0.42) << s, 0) : null;   // the wings' metal: pale would wash out under the lamp
  const own = (tint, detail) => ({ metal: 'anodised', tint, detail, polish: 0.8 });
  const style = high
    ? { plate: { metal: 'enamel', tint: dark, detail: 'plain' }, rim: own(accent, 'plain'), wing: own(accent, 'plain'), crest: own(light, 'blade'), gem: accent }
    : top
    ? { plate: { metal: 'enamel', tint: 0xf4f0e2, detail: 'plain' }, rim: { metal: 'gold', detail: 'plain', polish: 0.7 }, wing: { metal: 'gold', detail: 'plain', polish: 0.8 }, crest: { metal: 'gold', detail: 'blade', polish: 0.8 }, gem: 0xfff0c0 }
    : STYLE[id];
  const { w, h, r } = PILL;
  const layers = [];
  if (over >= 4) layers.push({ id: 'pblaze', shapes: [...BLAZE, ...BLAZE.map(mirror)], emissive: accent, pulse: { min: 0.25, max: 0.6, rate: 1.8 } });
  if (over >= 3) layers.push({ id: 'pspikes', shapes: [...SPIKES, ...SPIKES.map(mirror)], finish: style.crest });
  if (rung >= 7) layers.push({ id: 'pfins', shapes: four(FIN), finish: style.crest });
  if (rung >= 1) layers.push({ id: 'prim', shapes: bar(w + 0.34, h + 0.34, r + 0.12), finish: style.rim });
  layers.push({ id: 'pbody', shapes: bar(w, h, r), finish: { ...style.plate, detail: rung <= 1 ? 'plate' : 'plain' } });
  // The void: a few far stars in the dark of the Singularity's pill.
  if (id === 'singularity') [[-2.7, -0.7], [-2.1, 0.6], [2.2, -0.55], [2.85, 0.5], [-2.9, 0.15], [2.5, 0.85]].forEach(([x, y], i) => layers.push({ id: `pstar${i}`, shapes: [circ(i % 2 ? 0.05 : 0.035, x, y)], emissive: i % 3 ? 0xffffff : 0xff9cc8, pulse: { min: 0.2, max: 1, rate: 1.3 + i * 0.4, phase: i * 2.1 } }));
  // The Quasar's jets: red out to the pill's ends and past them, white at the heart.
  if (id === 'quasar') {
    const jet = (x0, x1, half) => [poly([[x0, -half], [x1, 0], [x0, half]]), poly([[-x0, half], [-x1, 0], [-x0, -half]])];
    layers.push({ id: 'pjets', shapes: jet(0.6, 3.95, 0.3), emissive: 0xff3020, pulse: { min: 0.65, max: 1, rate: 4 } });
    layers.push({ id: 'pjets2', shapes: jet(0.6, 3.0, 0.11), emissive: 0xffffff, pulse: { min: 0.7, max: 1, rate: 4, phase: 1 } });
  }
  if (rung >= 4) layers.push({ id: 'ptrim', shapes: [box(w - 0.5, 0.11, 0, -1.0), box(w - 0.5, 0.11, 0, 1.0)], finish: style.wing });
  if (rung >= 2) layers.push({ id: 'pstuds', shapes: [-1, 1].flatMap((sx) => [-0.6, 0.6].map((y) => circ(0.11, sx * (w / 2 - 0.3), y))), finish: { metal: rung >= 4 ? 'chrome' : 'steel', detail: 'dome' } });
  if (rung >= 5) layers.push({ id: 'pline', shapes: [box(w - 0.9, 0.06, 0, 0.78)], emissive: style.gem, pulse: { min: 0.45, max: 1, rate: 2.2 } });
  if (rung >= 8) layers.push({ id: 'pline2', shapes: [box(w - 0.9, 0.05, 0, -0.78)], emissive: style.gem, pulse: { min: 0.45, max: 1, rate: 2.2, phase: 1.6 } });
  if (top) {
    layers.push({ id: 'pwings', shapes: [...FEATHERS, ...FEATHERS.map(mirror)], finish: { metal: 'enamel', tint: high ? light : 0xffffff, detail: 'blade' } });
    layers.push({ id: 'pquills', shapes: [...FEATHERS, ...FEATHERS.map(mirror)].map((f) => grown(f, 0.62)), finish: high ? own(HIGH[id].wings?.[1] ?? accent, 'blade') : { metal: 'gold', detail: 'blade', polish: 0.8 } });
    if (high) layers.push({ id: 'ptips', shapes: [...TIPS, ...TIPS.map(mirror)], emissive: accent, pulse: { min: 0.5, max: 1, rate: 2.2 } });
  }
  for (const l of crest.layers) { l.k = crest.scale; l.ox = 0; }
  return { ...crest, layers: [...layers, ...crest.layers], ox: 0 };
}
