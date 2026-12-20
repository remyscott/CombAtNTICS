// The emblems of the ranks over Composite Mover (shared/rank.js), where the ladder leaves machines for gods and the end of the universe,
// with a joke here and there. One description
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
const at = (shapes, dx, dy, k = 1) => shapes.map((s) => (s.t === 'circle' ? circ(s.r * k, s.x * k + dx, s.y * k + dy) : poly(...s.pts.map(([x, y]) => [x * k + dx, y * k + dy]))));
const flip = (shapes) => shapes.map((s) => (s.t === 'circle' ? circ(s.r, -s.x, s.y) : poly(...s.pts.map(([x, y]) => [-x, y]).reverse())));
const both = (...shapes) => [...shapes, ...flip(shapes)];

const part = (id, color, shapes, more) => ({ id, color, shapes, ...more });
const lit = (id, color, shapes, more) => ({ id, color, shapes, lit: true, ...more });
const breathe = (min, rate, phase = 0) => ({ pulse: { min, max: 1, rate, phase } });

const INK = 0x0a0c11;

// ---- pieces ----
const BERRY = [poly([-1.15, -0.65], [-0.6, -1.05], [0.6, -1.05], [1.15, -0.65], [1.22, -0.1], [0.8, 0.85], [0.22, 1.6], [-0.22, 1.6], [-0.8, 0.85], [-1.22, -0.1])];
const LEAVES = [poly([-0.2, -1.2], [-1.25, -1.15], [-0.75, -0.55]), poly([-0.4, -1.15], [0, -0.2], [0.4, -1.15]), poly([0.2, -1.2], [0.75, -0.55], [1.25, -1.15]), box(0.22, 0.6, 0.08, -1.45, 0.25)];
const SEEDS = [[-0.7, -0.15], [0.7, -0.15], [-0.35, 0.4], [0.35, 0.4], [0, 0.95], [0, 0.1]].map(([x, y]) => oval(0.1, 0.16, x, y));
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
  strawberry: {
    colors: ['#ff9aa8', '#a80f2a', '#ff3b5c'], face: 0xffe3e6, parts: [
      part('body', 0xe8203a, at(BERRY, 0, 0.1, 1.15), { metal: 'anodised' }),
      part('seeds', 0xffe28a, at(SEEDS, 0, 0.1, 1.15)),
      part('leaves', 0x39b54a, at(LEAVES, 0, 0.1, 1.15)),
    ],
  },
  // A swollen star, and the planet it is about to swallow.
  redgiant: {
    colors: ['#ff9a6a', '#5c1206', '#f0481c'], face: 0x140403, parts: [
      lit('limb', 0xa81c08, [circ(1.6)], breathe(0.8, 1)),
      lit('mantle', 0xe04414, [circ(1.38, -0.06, -0.06)]),
      lit('heart', 0xff8a34, [circ(0.95, -0.2, -0.2)], breathe(0.75, 1.4)),
      lit('cells', 0xb42c0a, [oval(0.3, 0.13, 0.75, 0.35, 0.6), oval(0.24, 0.1, -0.75, 0.7, -0.5), oval(0.22, 0.1, 0.5, -0.85, -0.4), oval(0.26, 0.1, 0, 1.05)]),
      part('planet', 0x26324a, [circ(0.3, 0.95, 0.95)], { detail: 'dome' }),
    ],
  },
  // The star gone: its shell thrown out round a white-hot core.
  supernova: {
    bare: true, colors: ['#ffe6c8', '#3a4ec0', '#ff9d3c'], face: 0x10163a, parts: [
      lit('blue', 0x3a62ff, [circ(1.25), ...rays(9, 1.98, 0.42, 0.8)], { spin: 0.08, ...breathe(0.6, 1.6) }),
      lit('shell', 0xff6a1e, [circ(1.12), ...rays(11, 1.6, 0.3, 0.8, 0.3)], { spin: -0.1 }),
      part('gap', 0x1c0a20, [circ(0.92)]),
      lit('knots', 0xffc04a, orbit(circ(0.13), 9, 0.9, 0.2), { spin: -0.1 }),
      lit('star', 0xffffff, [circ(0.3), ...rays(4, 1.5, 0.12, 0.1)], breathe(0.7, 4)),
    ],
  },
  // A pulsar: a tiny hard star, its two beams sweeping round.
  neutronstar: {
    colors: ['#e6f6ff', '#1c3f6e', '#58b8ff'], face: 0x050b18, parts: [
      lit('field', 0x2a62b0, both(oval(0.62, 0.95, -0.72, 0))),
      part('void', 0x050b18, both(oval(0.48, 0.79, -0.72, 0))),
      lit('beams', 0x8ad4ff, [poly([0, -0.1], [1.9, -0.42], [1.9, 0.42], [0, 0.1]), poly([0, 0.1], [-1.9, 0.42], [-1.9, -0.42], [0, -0.1])], { spin: 1.6, ...breathe(0.6, 6) }),
      lit('star', 0xffffff, [circ(0.48)]),
    ],
  },
  // Its field, wound tight enough to crack the crust.
  magnetar: {
    colors: ['#e2b8ff', '#3a1070', '#9a3cff'], face: 0x0d0420, parts: [
      ...[[0.9, 1.4, 0x6a22c8, 0], [0.66, 1.02, 0x9a3cff, 1], [0.42, 0.64, 0xd48aff, 2]].flatMap(([rx, ry, color, k]) => [
        lit(`loop${k}`, color, both(oval(rx, ry, -rx * 0.92, 0)), breathe(0.5, 3, k)),
        part(`gap${k}`, 0x0d0420, both(oval(rx - 0.11, ry - 0.13, -rx * 0.92, 0))),
      ]),
      part('crust', 0x4a3a66, [circ(0.52)], { metal: 'gunmetal', detail: 'dome' }),
      lit('cracks', 0xff5af0, [box(0.8, 0.09, 0, 0, 0.6), box(0.5, 0.09, 0.1, -0.1, -0.8), box(0.4, 0.08, -0.15, 0.2, 1.9)], breathe(0.5, 7)),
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
  // The last light there is: the disc across the front, and the far side of it bent up over the dark.
  eventhorizon: {
    colors: ['#ffe2a8', '#3a1c04', '#ffb52e'], face: 0x040302, parts: [
      lit('bent', 0xd46a0c, [circ(1.38)], breathe(0.75, 1.6)),
      lit('hot', 0xffd27a, [circ(1.16)]),
      part('dark', 0x010101, [circ(1.02)]),
      lit('disc', 0xff9a1e, [oval(1.98, 0.26, 0, 0.12)], breathe(0.8, 2.4)),
      lit('disc2', 0xfff4d8, [oval(1.6, 0.1, 0, 0.12)]),
    ],
  },
  // A throat of rings, with somebody else's sky at the far end.
  wormhole: {
    colors: ['#b0fff2', '#0a4a5c', '#14d8d0'], face: 0x03141a, parts: [
      ...[1.5, 1.24, 0.99, 0.76].flatMap((r, i) => [
        lit(`ring${i}`, [0x0a7a8c, 0x10a4ac, 0x22d4cc, 0x9afff0][i], [circ(r, i * 0.12, i * -0.1)], breathe(0.45, 2.6, -i * 1.2)),
        part(`throat${i}`, 0x03141a, [circ(r - 0.12, i * 0.12 + 0.02, i * -0.1 - 0.02)]),
      ]),
      lit('sky', 0x6a3cff, [circ(0.46, 0.42, -0.36)]),
      lit('stars', 0xffffff, [circ(0.09, 0.3, -0.5), circ(0.07, 0.58, -0.25), circ(0.06, 0.35, -0.15)], breathe(0.4, 4)),
    ],
  },
  // The web everything hangs on, seen only where it is thickest.
  darkmatter: {
    colors: ['#8a86b8', '#14122a', '#5a54a8'], face: 0x06050e, parts: (() => {
      const P = [[0, 0], [-0.9, -0.75], [0.75, -0.95], [1.15, 0.3], [0.35, 1.1], [-0.8, 0.85], [-1.3, 0.1]];
      const E = [[0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [1, 6], [5, 6], [1, 2], [3, 4], [2, 3], [4, 5]];
      return [
        lit('web', 0x4a4490, E.map(([a, b]) => { const [p, q] = [P[a], P[b]]; return box(Math.hypot(q[0] - p[0], q[1] - p[1]), 0.1, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.atan2(q[1] - p[1], q[0] - p[0])); }), breathe(0.45, 1.2)),
        lit('halos', 0x6a62c8, P.map(([x, y], i) => circ(i ? 0.22 : 0.42, x, y)), breathe(0.5, 1.2, 1)),
        lit('nodes', 0xe0dcff, P.map(([x, y], i) => circ(i ? 0.1 : 0.2, x, y))),
      ];
    })(),
  },
  // A particle and its opposite, one turn from touching.
  antimatter: {
    colors: ['#ffd0fa', '#0c5a86', '#ff4ad8'], face: 0x0a0614, parts: [
      lit('flash', 0xffffff, rays(8, 0.75, 0.12, 0.05), { spin: -1, ...breathe(0.3, 8) }),
      lit('plus', 0xff3ac8, [circ(0.58, 0.85, 0)], { spin: 1.1 }),
      lit('minus', 0x1eb4ff, [circ(0.58, -0.85, 0)], { spin: 1.1 }),
      part('signs', 0xffffff, [box(0.66, 0.18, 0.85, 0), box(0.18, 0.66, 0.85, 0), box(0.66, 0.18, -0.85, 0)], { spin: 1.1 }),
    ],
  },
  goose: {
    colors: ['#ffffff', '#7d8a86', '#ffa02e'], face: 0x2f7f8c, parts: [
      part('feet', 0xff8a1e, [box(0.14, 0.6, -0.45, 1.5), box(0.14, 0.6, 0.1, 1.5), box(0.5, 0.14, -0.33, 1.78), box(0.5, 0.14, 0.22, 1.78)]),
      part('body', 0xfafafa, [oval(1.25, 0.72, -0.2, 0.7), poly([-1.2, 0.2], [-1.85, 0.0], [-1.2, 1.0]), poly([0.3, 0.5], [0.35, -1.1], [0.85, -1.1], [1.0, 0.7]), circ(0.48, 0.65, -1.15)]),
      part('wing', 0xb9c4c8, [oval(0.72, 0.36, -0.4, 0.65, 0.15)]),
      part('beak', 0xff8a1e, [poly([1.0, -1.4], [1.9, -1.05], [1.0, -0.85])]),
      part('eye', INK, [circ(0.11, 0.78, -1.25)]),
    ],
  },
  // Order on the left; what becomes of it on the right.
  entropy: {
    colors: ['#c8d8d0', '#2c4a44', '#7aa89a'], face: 0x0a1412, parts: [
      part('order', 0xd8e6de, [-0.75, -0.25, 0.25, 0.75].flatMap((y) => [-1.05, -0.55].map((x) => box(0.4, 0.4, x, y)))),
      part('slip', 0x8ab8a8, [box(0.36, 0.36, 0.02, -0.82, 0.3), box(0.36, 0.36, 0.0, -0.2, -0.25), box(0.36, 0.36, 0.06, 0.36, 0.5), box(0.36, 0.36, -0.02, 0.92, -0.5)]),
      lit('loose', 0x6ad0b4, [box(0.26, 0.26, 0.5, -1.0, 0.7), box(0.24, 0.24, 0.6, -0.4, 1.1), box(0.26, 0.26, 0.55, 0.15, 0.4), box(0.22, 0.22, 0.62, 0.75, 0.9)], breathe(0.5, 2)),
      lit('dust', 0x4a9a86, [circ(0.09, 1.0, -0.75), circ(0.07, 1.25, -0.2), circ(0.09, 1.05, 0.1), circ(0.06, 1.3, 0.35), circ(0.08, 0.95, 0.55), circ(0.06, 1.05, 0.95), circ(0.05, 0.95, -1.1)], breathe(0.3, 2, 2)),
    ],
  },
  // A bubble of other physics, eating outwards; space comes off its wall in shards.
  vacuumdecay: {
    colors: ['#d0ffc8', '#0c4a24', '#1eff78'], face: 0x03100a, parts: [
      part('shards', 0x2c7a50, orbit(poly([-0.2, -0.34], [0.36, -0.06], [0.1, 0.3]), 9, 1.5), { metal: 'anodised', spin: 0.12 }),
      lit('wall', 0x1eff78, [circ(1.18)], breathe(0.65, 3)),
      lit('rim', 0xe8fff0, [circ(1.04)]),
      part('inside', 0x010604, [circ(0.95)]),
      lit('seed', 0x0c7a3c, [circ(0.6)], breathe(0.3, 3, 1.5)),
      part('seedin', 0x010604, [circ(0.5)]),
      lit('point', 0xc8ffd8, [circ(0.14)]),
    ],
  },
  // The last ember, and nothing left for it to warm.
  heatdeath: {
    colors: ['#aab4c4', '#12161e', '#4c5a70'], face: 0x030406, parts: [
      ...[1.45, 1.05, 0.68].flatMap((r, i) => [
        lit(`echo${i}`, [0x1c2430, 0x2c3848, 0x465468][i], [circ(r)], breathe(0.5, 0.8, -i)),
        part(`cold${i}`, 0x030406, [circ(r - 0.07)]),
      ]),
      lit('ember', 0x8a2c12, [circ(0.3)], breathe(0.4, 0.8)),
      lit('last', 0xffb070, [circ(0.13)], breathe(0.3, 0.8)),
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
  // The missing-texture checkerboard.
  notfound: {
    colors: ['#ff8aff', '#2a002a', '#ff00ff'], face: 0x000000, parts: [
      part('black', 0x050505, [box(2.8, 2.8)]),
      lit('checks', 0xff00ff, Array.from({ length: 16 }, (_, i) => i).filter((i) => (i + (i >> 2)) % 2 === 0).map((i) => box(0.66, 0.66, -0.99 + 0.66 * (i % 4), -0.99 + 0.66 * (i >> 2)))),
    ],
  },
  // The top of the ladder: a tuft of grass, with the sun behind it.
  grass: {
    bare: true, colors: ['#d8ff9a', '#2c7a12', '#7dff3a'], face: 0x7cc8ff, parts: [
      lit('sun', 0xffe04a, [circ(1.2), ...rays(12, 2.0, 0.3, 1.0)], { spin: 0.25, ...breathe(0.75, 1.6) }),
      part('sky', 0x5ab8f5, [circ(1.45)]),
      part('back', 0x2f8f1c, [-0.62, -0.25, 0.2, 0.6].map((a) => poly(...[[-0.24, 0], [0, -1.5], [0.24, 0]].map((p) => spin(p, a)).map(([x, y]) => [x * 0.85 + a * 0.3, y * 0.9]))), { y: 0.75, swing: { amp: 0.06, rate: 1.1 } }),
      part('blades', 0x66dd2a, [-0.8, -0.42, 0, 0.42, 0.8].map((a) => poly(...[[-0.22, 0], [0, -1.4], [0.22, 0]].map((p) => spin(p, a)).map(([x, y]) => [x * 0.85 + a * 0.35, y * 0.9]))), { y: 0.68, swing: { amp: 0.08, rate: 1.5 } }),
      part('soil', 0x6e4022, [oval(1.5, 0.5, 0, 1.15)]),
      part('petals', 0xffffff, Array.from({ length: 6 }, (_, i) => circ(0.19, 0.85 + 0.25 * Math.cos(i * TAU / 6), 0.85 + 0.25 * Math.sin(i * TAU / 6)))),
      part('heart', 0xffc81e, [circ(0.17, 0.85, 0.85)]),
    ],
  },
};
