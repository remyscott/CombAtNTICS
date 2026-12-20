// The emblems of the ranks over Prime Mover (shared/rank.js), where the ladder stops making sense. One description
// per rank, drawn twice: as flat SVG (shared/rankart.js) and as lit metal (public/js/render/rankchips.js).
//
// HIGH[tier] = { colors: [light, dark, accent], face, parts, bare }
//   colors  as RANK_COLORS in rankart.js; the chip's wings, rim and lights take them too
//   face    the colour of the medallion the emblem lies on (bare: no medallion)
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

// The end of a circle: what lies past 0.35 r from its centre, in the direction a.
const cap = (r, x, y, a) => poly(...Array.from({ length: 11 }, (_, i) => { const t = a + (i / 10 - 0.5) * 2.42; return [x + r * Math.cos(t), y + r * Math.sin(t)]; }));

const INK = 0x0a0c11;

// ---- pieces used by more than one rank ----
const BERRY = [poly([-1.15, -0.65], [-0.6, -1.05], [0.6, -1.05], [1.15, -0.65], [1.22, -0.1], [0.8, 0.85], [0.22, 1.6], [-0.22, 1.6], [-0.8, 0.85], [-1.22, -0.1])];
const LEAVES = [poly([-0.2, -1.2], [-1.25, -1.15], [-0.75, -0.55]), poly([-0.4, -1.15], [0, -0.2], [0.4, -1.15]), poly([0.2, -1.2], [0.75, -0.55], [1.25, -1.15]), box(0.22, 0.6, 0.08, -1.45, 0.25)];
const SEEDS = [[-0.7, -0.15], [0.7, -0.15], [-0.35, 0.4], [0.35, 0.4], [0, 0.95], [0, 0.1]].map(([x, y]) => oval(0.1, 0.16, x, y));
const berry = (tag, dx, dy, k) => [
  part(`body${tag}`, 0xe8203a, at(BERRY, dx, dy, k), { metal: 'anodised' }),
  part(`seeds${tag}`, 0xffe28a, at(SEEDS, dx, dy, k)),
  part(`leaves${tag}`, 0x39b54a, at(LEAVES, dx, dy, k)),
];
const skull = (bone, eyes) => [
  part('horns', 0x8c1d1d, both(poly([-0.6, -1.0], [-1.0, -0.35], [-1.65, -0.75], [-1.3, -1.1]), poly([-1.3, -1.1], [-1.65, -0.75], [-1.5, -1.9]))),
  part('bone', bone, [circ(1.08, 0, -0.2), box(1.2, 0.8, 0, 0.95)]),
  part('holes', INK, [...both(oval(0.34, 0.38, -0.45, -0.1)), poly([0, 0.3], [0.17, 0.62], [-0.17, 0.62]), box(0.07, 0.42, -0.28, 1.16), box(0.07, 0.42, 0, 1.16), box(0.07, 0.42, 0.28, 1.16)]),
  lit('eyes', eyes, both(circ(0.2, -0.45, -0.08)), breathe(0.5, 3)),
];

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
  strawberry: { colors: ['#ff9aa8', '#a80f2a', '#ff3b5c'], face: 0xffe3e6, parts: berry('', 0, 0.1, 1.15) },
  // A white collar and a tie.
  manager: {
    colors: ['#c9d3e6', '#2b3a5c', '#5f7fc0'], face: 0x2b3a5c, parts: [
      part('shirt', 0xf2f5fa, [circ(1.5)]),
      part('tie', 0xc41e30, [poly([-0.42, -1.15], [0.42, -1.15], [0.26, -0.6], [-0.26, -0.6]), poly([-0.24, -0.6], [0.24, -0.6], [0.58, 1.15], [0, 1.8], [-0.58, 1.15])]),
      part('stripes', 0xffd2d6, [box(0.62, 0.13, 0, 0.1, -0.45), box(0.8, 0.13, 0, 0.6, -0.45), box(0.9, 0.13, 0, 1.1, -0.45)]),
      part('collar', 0xbfcbe0, both(poly([-0.2, -1.25], [-0.95, -1.45], [-1.1, -0.75], [-0.6, -0.4]))),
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
  finalboss: { colors: ['#ff8a6a', '#4a0808', '#e01818'], face: 0x2a0608, parts: skull(0xeee6d4, 0xff2a1a) },
  // The horns run in the family.
  bossmom: {
    colors: ['#ffc2e4', '#8a2464', '#f25cb4'], face: 0x4a1238, parts: [
      ...skull(0xfff0e6, 0xff5ad0),
      part('bow', 0xff3d9e, [...both(poly([0, -1.35], [-0.95, -1.9], [-0.95, -0.8])), circ(0.24, 0, -1.35)]),
      part('pearls', 0xffffff, [-1.1, -0.73, -0.37, 0, 0.37, 0.73, 1.1].map((x) => circ(0.2, x, 1.78 - x * x * 0.35)), { metal: 'chrome' }),
    ],
  },
  strawberries: { colors: ['#ffb3a0', '#8c0a3c', '#ff2d7e'], face: 0xfff0d8, parts: [...berry('1', -0.72, -0.12, 0.85), ...berry('2', 0.72, 0.28, 0.85)] },
  soup: {
    colors: ['#ffd9a0', '#a3480c', '#f08a24'], face: 0x3d2414, parts: [
      part('foot', 0x2a62b8, [box(1.1, 0.3, 0, 1.6)]),
      part('bowl', 0x3d7df0, [poly(...Array.from({ length: 13 }, (_, i) => [1.75 * Math.cos(i * Math.PI / 12), 0.2 + 1.35 * Math.sin(i * Math.PI / 12)]))]),
      part('rim', 0xf2f5fa, [oval(1.8, 0.5, 0, 0.2)]),
      part('soup', 0xff8a1e, [oval(1.5, 0.34, 0, 0.2)]),
      part('bits', 0x5fc24a, [circ(0.12, -0.7, 0.2), circ(0.12, 0.2, 0.32), circ(0.12, 0.75, 0.12)]),
      ...[-0.7, 0, 0.7].map((x, i) => lit(`steam${i}`, 0xfff4e0, [box(0.16, 0.55, 0.07, -0.65, 0.35), box(0.16, 0.55, 0.07, -1.08, -0.35), box(0.16, 0.55, 0.07, -1.5, 0.35)], { x, ...breathe(0.35, 2.4, i * 1.6) })),
    ],
  },
  moon: {
    colors: ['#f4f0d8', '#4b5680', '#d8d4b0'], face: 0x0c1230, parts: [
      lit('stars', 0xffffff, [circ(0.09, 0.95, -0.7), circ(0.07, 0.55, 0.1), circ(0.09, 1.1, 0.5), circ(0.06, 0.25, -0.5)], breathe(0.3, 3)),
      part('moon', 0xf6efc6, Array.from({ length: 9 }, (_, i) => {
        const p = (a, r, cx) => [cx + r * Math.cos(a), r * Math.sin(a)], a = 0.95 + i * 4.38 / 9, b = a + 4.38 / 9;
        const inner = (t) => { const [x, y] = p(t, 1.55, 0); return [0.42 + (x - 0.42) * 0.62 + 0.2 * Math.abs(y) / 1.3, y * 0.78]; };
        return poly(p(a, 1.6, 0), p(b, 1.6, 0), inner(b), inner(a));
      })),
      part('craters', 0xb8ae84, [circ(0.16, -1.2, 0.2), circ(0.11, -1.05, -0.55), circ(0.12, -0.75, 0.95)]),
    ],
  },
  cone: {
    colors: ['#ffc08a', '#a83a00', '#ff6a00'], face: 0x3a3f48, parts: [
      part('base', 0xd94e00, [box(3.1, 0.45, 0, 1.45)]),
      part('cone', 0xff6a00, [poly([-0.25, -1.9], [0.25, -1.9], [1.1, 1.25], [-1.1, 1.25])]),
      part('bands', 0xffffff, [poly([-0.5, -0.95], [0.5, -0.95], [0.66, -0.35], [-0.66, -0.35]), poly([-0.8, 0.15], [0.8, 0.15], [0.96, 0.75], [-0.96, 0.75])]),
    ],
  },
  wetsock: {
    colors: ['#d6ecff', '#33607f', '#5cb4e6'], face: 0x1d3d52, parts: [
      part('sock', 0xf0f2ee, [box(1.15, 2.2, -0.45, -0.55), circ(0.64, -0.38, 0.56), box(1.3, 1.1, 0.25, 0.65), circ(0.55, 0.9, 0.65)]),
      part('toe', 0xe03a3a, [cap(0.55, 0.9, 0.65, 0)]),
      part('heel', 0xe03a3a, [cap(0.64, -0.38, 0.56, 2.36)]),
      part('cuff', 0xe03a3a, [box(1.3, 0.28, -0.45, -1.6), box(1.15, 0.18, -0.45, -1.1)]),
      ...[[-0.5, 0], [0.2, 1.7], [0.85, 3.2]].map(([x, phase], i) => lit(`drip${i}`, 0x4cc4ff, [circ(0.17, 0, 0.1), poly([-0.16, 0.05], [0, -0.35], [0.16, 0.05])], { x, y: 1.75, ...breathe(0.2, 3, phase) })),
    ],
  },
  // Prime Mover, but more so.
  primermover: {
    bare: true, colors: ['#d6fff4', '#0b7a6a', '#2af0c8'], face: 0x0b7a6a, parts: [
      part('burst', 0xe8fffa, [circ(1.0), ...rays(8, 1.88, 0.3, 0.6), ...rays(8, 1.5, 0.22, 0.6, Math.PI / 8)], { spin: 0.4 }),
      part('star', 0x12b89a, [circ(0.78), ...rays(8, 1.35, 0.3, 0.45, Math.PI / 8)], { metal: 'anodised', spin: -0.7 }),
      part('collar', 0x073a33, [circ(0.62)]),
      lit('core', 0x8affea, [circ(0.4)], breathe(0.7, 2)),
    ],
  },
  toast: {
    colors: ['#f2cf98', '#6e3c12', '#c98a44'], face: 0x2a1512, parts: [
      part('crust', 0x7a3f12, [circ(0.75, -0.72, -0.75), circ(0.75, 0.72, -0.75), box(1.5, 0.8, 0, -1.05), box(2.45, 2.3, 0, 0.35)]),
      part('bread', 0xe0a95c, [circ(0.55, -0.7, -0.72), circ(0.55, 0.7, -0.72), box(1.4, 0.7, 0, -0.9), box(2.0, 1.95, 0, 0.3)]),
      part('butter', 0xfff08a, [box(0.95, 0.85, 0.05, 0.15, 0.3)]),
    ],
  },
  egg: {
    colors: ['#fffdf0', '#b08a1c', '#ffcb1f'], face: 0x24262b, parts: [
      part('white', 0xfdfdf8, [circ(1.4, 0.05, 0), circ(0.8, -1.05, 0.35), circ(0.6, 1.2, -0.75), circ(0.7, 0.45, 1.15)]),
      part('yolk', 0xffae0a, [circ(0.72, 0, 0.02)], { detail: 'dome' }),
      part('shine', 0xfff6c8, [oval(0.2, 0.11, -0.25, -0.28, -0.6)]),
    ],
  },
  // The bottom of the ladder has four divisions. This is the fifth.
  scrapv: {
    colors: ['#ffe2a0', '#7a3c14', '#e88a30'], face: 0x2c1a10, parts: [
      part('plate', 0xe2b23a, at([poly([-1.25, -0.7], [-0.2, -1.3], [1.1, -0.95], [1.32, 0.3], [0.5, 1.25], [-0.9, 1.1])], 0, 0, 1.35), { metal: 'gold', detail: 'plate' }),
      part('rust', 0x8a4a22, [poly([0.75, -1.35], [1.48, -1.28], [1.78, 0.4], [1.1, 0.1]), circ(0.22, -1.0, 0.95)]),
      part('five', 0x1c100a, [poly([-0.95, -0.85], [-0.4, -0.85], [0.18, 0.95], [-0.2, 0.95]), poly([0.4, -0.85], [0.95, -0.85], [0.2, 0.95], [-0.18, 0.95])]),
    ],
  },
  // Still thinking about it.
  loading: {
    colors: ['#ffffff', '#3c424e', '#e4e8f0'], face: 0x12151b, parts: Array.from({ length: 8 }, (_, i) => {
      const a = i * TAU / 8 - Math.PI / 2, v = [0xffffff, 0xdfe5ee, 0xbac3d0, 0x98a2b1, 0x788292, 0x5d6675, 0x474f5c, 0x363d48][7 - i];
      return lit(`dot${i}`, v, [circ(0.16 + i * 0.022, 1.1 * Math.cos(a), 1.1 * Math.sin(a))], { spin: 3 });
    }),
  },
  // The missing-texture checkerboard.
  notfound: {
    colors: ['#ff8aff', '#2a002a', '#ff00ff'], face: 0x000000, parts: [
      part('black', 0x050505, [box(2.8, 2.8)]),
      lit('checks', 0xff00ff, Array.from({ length: 16 }, (_, i) => i).filter((i) => (i + (i >> 2)) % 2 === 0).map((i) => box(0.66, 0.66, -0.99 + 0.66 * (i % 4), -0.99 + 0.66 * (i >> 2)))),
    ],
  },
  // A progress bar with one block to go.
  almost: {
    colors: ['#c8ffc0', '#1d6b22', '#48e04c'], face: 0x10240f, parts: [
      part('frame', 0xe6ebf2, [box(3.8, 1.35)], { metal: 'steel' }),
      part('well', 0x0a0f0a, [box(3.45, 1.0)]),
      lit('blocks', 0x48e04c, [0, 1, 2, 3, 4].map((i) => box(0.46, 0.76, -1.4 + i * 0.56, 0)), breathe(0.8, 2)),
      lit('last', 0x1d6b22, [box(0.46, 0.76, 1.4, 0)], breathe(0.1, 4)),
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
