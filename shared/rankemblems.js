// The emblems of the ranks over Prime Mover (shared/rank.js), where the ladder leaves single machines for gods, and comes back to a machine at the top. One description
// per rank, drawn twice: as flat SVG (shared/rankart.js) and as lit metal (public/js/render/rankchips.js).
//
// HIGH[tier] = { colors: [light, dark, accent], face, parts, bare, wings }
//   colors  as RANK_COLORS in rankart.js; the chip's wings, rim and lights take them too
//   face    the colour of the medallion the emblem lies on (bare: no medallion)
//   wings   [plumes, quills]: the wings' own metal, for a chip whose wings are not of its colours
//   parts   [{ id, color (0xRRGGBB), shapes, lit, metal, detail, x, y, spin, swing, squash, pulse }], drawn in order.
//           lit: glows rather than catching light. metal: a finish of render/metal.js (default enamel). The motions
//           are rankchips.js's.
// Shapes are in metres round (0, 0), y down, inside +-2 x +-2.25; polygons are convex (the metal bake needs it).
// Pure: no DOM, no imports.

const TAU = Math.PI * 2;
const circ = (r, x = 0, y = 0) => ({ t: 'circle', r, x, y });
const poly = (...pts) => ({ t: 'poly', pts });
const spin = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const box = (w, h, cx = 0, cy = 0, a = 0) => poly(...[[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map((p) => { const q = spin(p, a); return [q[0] + cx, q[1] + cy]; }));
const oval = (rx, ry, cx = 0, cy = 0, a = 0) => poly(...Array.from({ length: 20 }, (_, i) => { const q = spin([rx * Math.cos(i * TAU / 20), ry * Math.sin(i * TAU / 20)], a); return [q[0] + cx, q[1] + cy]; }));
const tri = (r, cy = 0) => poly(...[0, 1, 2].map((i) => [r * Math.cos(-Math.PI / 2 + i * TAU / 3), cy + r * Math.sin(-Math.PI / 2 + i * TAU / 3)]));
const rays = (n, tip, half, base, a0 = 0) => Array.from({ length: n }, (_, i) => poly(...[[base, -half], [tip, 0], [base, half]].map((p) => spin(p, a0 + i * TAU / n))));
const flip = (shapes) => shapes.map((s) => (s.t === 'circle' ? circ(s.r, -s.x, s.y) : poly(...s.pts.map(([x, y]) => [-x, y]).reverse())));
const both = (...shapes) => [...shapes, ...flip(shapes)];

const part = (id, color, shapes, more) => ({ id, color, shapes, ...more });
const lit = (id, color, shapes, more) => ({ id, color, shapes, lit: true, ...more });
const breathe = (min, rate, phase = 0) => ({ pulse: { min, max: 1, rate, phase } });

const INK = 0x0a0c11;

// ---- pieces ----
// A gear: a disc of radius r with n teeth out to tip, the first at angle a0.
const gear = (r, tip, n, a0) => [circ(r), ...Array.from({ length: n }, (_, i) => { const w = r * 1.7 / n; return poly(...[[r * 0.8, -w], [tip, -w * 0.6], [tip, w * 0.6], [r * 0.8, w]].map((p) => spin(p, a0 + i * TAU / n))); })];
// A ring of n small shapes, r out from the middle.
const orbit = (shape, n, r, a0 = 0) => Array.from({ length: n }, (_, i) => { const a = a0 + i * TAU / n; return shape.t === 'circle' ? circ(shape.r, r * Math.cos(a), r * Math.sin(a)) : poly(...shape.pts.map(([x, y]) => spin([x + r, y], a))); });

export const HIGH = {
  // The eye in the triangle.
  god: {
    colors: ['#ffffff', '#8fb8d8', '#bfe8ff'], face: 0x16324a, parts: [
      part('tri', 0xe2b23a, [tri(1.95, 0.35)], { metal: 'gold' }),
      part('well', 0x12202e, [tri(1.4, 0.35)]),
      part('white', 0xffffff, [oval(0.72, 0.42, 0, 0.42)]),
      lit('iris', 0x46b8ff, [circ(0.3, 0, 0.42)], breathe(0.7, 2)),
      part('pupil', INK, [circ(0.13, 0, 0.42)]),
    ],
  },
  // The same one, in plain grey, struck out.
  nonbeliever: {
    colors: ['#b4b8c0', '#4c515b', '#8d929c'], face: 0x24272d, parts: [
      part('tri', 0x9aa0aa, [tri(1.95, 0.35)], { metal: 'steel' }),
      part('well', 0x1a1c20, [tri(1.4, 0.35)]),
      part('lid', 0x9aa0aa, [oval(0.72, 0.34, 0, 0.42)], { metal: 'steel' }),
      part('lash', INK, [box(1.3, 0.12, 0, 0.5)]),
      part('strike', 0xe02424, [box(3.5, 0.4, 0, 0, 0.78)]),
    ],
  },
  // And again, with everything turned up.
  truegod: {
    bare: true, colors: ['#fffbe6', '#e0a010', '#fff08a'], face: 0xfff3c0, parts: [
      lit('rays', 0xffd24a, [circ(0.9), ...rays(16, 1.98, 0.2, 0.7)], { spin: 0.2, ...breathe(0.7, 2) }),
      part('burst', 0xffffff, [circ(0.9), ...rays(8, 1.9, 0.3, 0.7)], { spin: -0.3 }),
      part('tri', 0xe2b23a, [tri(1.75, 0.25)], { metal: 'gold' }),
      part('well', 0x3a0d52, [tri(1.3, 0.25)]),
      part('white', 0xffffff, [oval(0.7, 0.45, 0, 0.32)]),
      lit('iris', 0xff3df0, [circ(0.32, 0, 0.32)], breathe(0.6, 5)),
      part('pupil', INK, [oval(0.08, 0.28, 0, 0.32)]),
    ],
  },
  // God's triangle stood on its point: black iron, horned, a slit eye open in it, burning.
  antichrist: {
    bare: true, wings: [0x2e262c, 0x6a0612], colors: ['#e8323c', '#120206', '#b3001b'], face: 0x1a0206, parts: [
      lit('fire', 0xc00418, [circ(1.2), ...rays(13, 1.95, 0.3, 0.9, 0.12)], { spin: -0.15, ...breathe(0.55, 3) }),
      part('horns', 0x2c2228, both(poly([-0.7, -1.05], [-1.25, -0.6], [-1.75, -1.1], [-1.4, -1.35]), poly([-1.4, -1.35], [-1.75, -1.1], [-1.3, -2.0])), { metal: 'gunmetal' }),
      part('tri', 0x3a2c32, [poly([-1.6, -0.95], [1.6, -0.95], [0, 1.85])], { metal: 'gunmetal' }),
      lit('edge', 0xff1a2a, [poly([-1.25, -0.74], [1.25, -0.74], [0, 1.42])], breathe(0.6, 3)),
      part('well', 0x080204, [poly([-1.1, -0.66], [1.1, -0.66], [0, 1.24])]),
      lit('eye', 0xff3a1a, [poly([-0.72, -0.12], [-0.3, -0.42], [0.3, -0.42], [0.72, -0.12], [0.3, 0.16], [-0.3, 0.16])], breathe(0.7, 4)),
      part('slit', INK, [oval(0.08, 0.28, 0, -0.13)]),
    ],
  },
  // The god out of the machine: God's triangle in chrome on a gold drive gear, and for an eye a shutter with the
  // light behind it.
  deusexmachina: {
    bare: true, wings: [0x3c414c, 0xb8842a], colors: ['#c8fbff', '#07151c', '#22e6ff'], face: 0x07151c, parts: [
      lit('blaze', 0x22e6ff, [circ(1.8)], breathe(0.6, 2.2)),
      part('gear', 0xf0b428, gear(1.58, 1.97, 12, 0), { metal: 'gold', spin: 0.25 }),
      lit('ring', 0x22e6ff, [circ(1.24)], breathe(0.65, 2.2)),
      part('well', 0x05090d, [circ(1.12)]),
      part('tri', 0xe8eef4, [tri(1.62)], { metal: 'chrome' }),
      part('pit', 0x05090d, [tri(1.14)]),
      lit('light', 0x22e6ff, [circ(0.56)], breathe(0.75, 2.2)),
      part('shutter', 0x05090d, orbit(box(0.3, 0.05, 0, 0, 0.6), 6, 0.42), { metal: 'gunmetal', spin: 0.5 }),
      lit('pupil', 0xffffff, [circ(0.24)]),
    ],
  },
};
