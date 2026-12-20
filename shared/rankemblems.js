// The emblems of the ranks over Prime Mover (shared/rank.js), where the ladder leaves single machines for gods and the start of everything. One description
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
  // Not one wheel but several: a sun gear driving four planets, each of its own metal and with a light of its own.
  compositemover: {
    colors: ['#d6fff4', '#0b5a50', '#2af0c8'], face: 0x06201e, parts: [
      lit('halo', 0x0f7a6a, [circ(0.95)], breathe(0.5, 2)),
      ...[0xe2b23a, 0xc8743a, 0xd8e4ec, 0x18b89a].flatMap((color, i) => {
        const a = i * TAU / 4 - Math.PI / 4, x = 1.27 * Math.cos(a), y = 1.27 * Math.sin(a);
        return [
          part(`planet${i}`, color, gear(0.4, 0.6, 8, a + TAU / 16), { metal: ['gold', 'copper', 'chrome', 'anodised'][i], x, y, spin: -0.9 }),
          lit(`heart${i}`, 0xe8fffa, [circ(0.15)], { x, y, ...breathe(0.5, 2.4, i * 1.5) }),
        ];
      }),
      part('sun', 0xf4fffc, gear(0.68, 0.88, 12, -Math.PI / 4), { spin: 0.6 }),
      part('collar', 0x073a33, [circ(0.46)]),
      lit('core', 0x8affea, [circ(0.32)], breathe(0.7, 2)),
    ],
  },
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
  // A horned skull in a black crown, the arena burning behind it.
  finalboss: {
    bare: true, wings: [0x4a4248, 0x5e1a10], colors: ['#ff7a3c', '#1c0404', '#ff3c00'], face: 0x1c0404, parts: [
      lit('fire', 0xd42800, [circ(1.3), ...rays(11, 1.98, 0.42, 0.9, -Math.PI / 2)], breathe(0.6, 5)),
      lit('fire2', 0xff9a1e, [circ(1.15), ...rays(11, 1.62, 0.3, 0.8, -Math.PI / 2 + Math.PI / 11)], breathe(0.5, 7, 2)),
      part('horns', 0x3a3038, both(poly([-0.55, -0.95], [-0.95, -0.25], [-1.6, -0.45], [-1.45, -0.95]), poly([-1.45, -0.95], [-1.6, -0.45], [-1.95, -0.95], [-1.8, -1.3]), poly([-1.8, -1.3], [-1.95, -0.95], [-1.45, -1.95])), { metal: 'gunmetal' }),
      part('jaw', 0xb8a888, [poly([-0.72, 0.75], [0.72, 0.75], [0.5, 1.7], [0.2, 1.9], [-0.2, 1.9], [-0.5, 1.7])]),
      part('skull', 0xe6dcc4, [poly([-1.0, -0.75], [-0.6, -1.2], [0.6, -1.2], [1.0, -0.75], [1.08, 0.1], [-1.08, 0.1]), poly([-1.08, 0.05], [1.08, 0.05], [0.7, 0.85], [-0.7, 0.85])]),
      part('crown', 0x2a2228, [poly([-0.95, -0.95], [0.95, -0.95], [0.85, -0.62], [-0.85, -0.62]), poly([-0.28, -0.9], [0, -2.0], [0.28, -0.9]), ...both(poly([-0.85, -0.9], [-0.62, -1.65], [-0.38, -0.9]))], { metal: 'gunmetal' }),
      lit('gem', 0xff2a1a, [poly([0, -1.2], [0.15, -0.88], [0, -0.62], [-0.15, -0.88])], breathe(0.5, 4)),
      part('sockets', 0x120404, [...both(poly([-0.92, -0.42], [-0.14, 0.02], [-0.24, 0.36], [-0.7, 0.3])), poly([0, 0.3], [0.16, 0.64], [-0.16, 0.64])]),
      lit('eyes', 0xffb01e, both(poly([-0.76, -0.2], [-0.24, 0.08], [-0.32, 0.24], [-0.62, 0.17])), breathe(0.6, 6)),
      part('mouth', 0x120404, [poly([-0.58, 0.88], [0.58, 0.88], [0.4, 1.42], [-0.4, 1.42])]),
      part('teeth', 0xfff6e0, [...both(poly([-0.54, 0.84], [-0.26, 0.84], [-0.38, 1.4]), poly([-0.22, 0.84], [-0.02, 0.84], [-0.12, 1.1])), ...both(poly([-0.3, 1.46], [-0.1, 1.46], [-0.2, 1.16]))]),
    ],
  },
  // And then everything, all at once.
  bigbang: {
    bare: true, colors: ['#ffffff', '#7a1cd0', '#ffe9b8'], face: 0x1a0630, parts: [
      lit('violet', 0x7a2cff, rays(12, 1.98, 0.3, 0.3), { spin: 0.12, ...breathe(0.7, 2) }),
      lit('blue', 0x2aa0ff, rays(12, 1.8, 0.22, 0.3, Math.PI / 12), { spin: 0.12 }),
      lit('red', 0xff3c5a, rays(12, 1.5, 0.24, 0.3), { spin: -0.16 }),
      lit('gold', 0xffc02e, [circ(0.8), ...rays(12, 1.25, 0.2, 0.3, Math.PI / 12)], { spin: -0.16 }),
      lit('galaxies', 0xffffff, [...orbit(circ(0.08), 7, 1.68, 0.2), ...orbit(circ(0.06), 5, 1.3, 0.5)], { spin: 0.06, ...breathe(0.4, 5) }),
      lit('point', 0xffffff, [circ(0.52)], breathe(0.85, 3)),
    ],
  },
};
