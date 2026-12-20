// The emblems of the ranks over Prime Mover (shared/rank.js), where the ladder leaves single machines for gods. One description
// per rank, drawn twice: as flat SVG (shared/rankart.js) and as lit metal (public/js/render/rankchips.js).
//
// HIGH[tier] = { colors: [light, dark, accent], face, parts, bare, frame }
//   colors  as RANK_COLORS in rankart.js; the medallion's rim and the chip's lights take them too
//   face    the colour of the medallion the emblem lies on (bare: no medallion)
//   frame   what the chip is in place of Prime Mover's winged pill, so each has an outline of its own:
//           { rim, body (parts of one layer each; rim may be left out), back, front (lists of parts, behind and over
//           those two) }, inside +-4 x +-2.25
//   parts   [{ id, color (0xRRGGBB), shapes, lit, metal, detail, edge, flush, x, y, spin, swing, squash, pulse }], drawn in order.
//           edge: the colour its outline glows in (none: a dark outline). flush: no outline.
//           lit: glows rather than catching light. metal: a finish of render/metal.js (default enamel). The motions
//           are rankchips.js's.
// Shapes are in metres round (0, 0), y down, inside +-2 x +-2.25; polygons are convex (the metal bake needs it).
// Pure: no DOM, no imports.

const TAU = Math.PI * 2;
const circ = (r, x = 0, y = 0) => ({ t: 'circle', r, x, y });
const poly = (...pts) => ({ t: 'poly', pts });
const spin = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const box = (w, h, cx = 0, cy = 0, a = 0) => poly(...[[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map((p) => { const q = spin(p, a); return [q[0] + cx, q[1] + cy]; }));
const oval = (rx, ry, cx = 0, cy = 0, a = 0) => poly(...Array.from({ length: 32 }, (_, i) => { const q = spin([rx * Math.cos(i * TAU / 32), ry * Math.sin(i * TAU / 32)], a); return [q[0] + cx, q[1] + cy]; }));
const tri = (r, cy = 0) => poly(...[0, 1, 2].map((i) => [r * Math.cos(-Math.PI / 2 + i * TAU / 3), cy + r * Math.sin(-Math.PI / 2 + i * TAU / 3)]));
const rays = (n, tip, half, base, a0 = 0) => Array.from({ length: n }, (_, i) => poly(...[[base, -half], [tip, 0], [base, half]].map((p) => spin(p, a0 + i * TAU / n))));
const flip = (shapes) => shapes.map((s) => (s.t === 'circle' ? circ(s.r, -s.x, s.y) : poly(...s.pts.map(([x, y]) => [-x, y]).reverse())));
const both = (...shapes) => [...shapes, ...flip(shapes)];

const part = (id, color, shapes, more) => ({ id, color, shapes, ...more });
const lit = (id, color, shapes, more) => ({ id, color, shapes, lit: true, ...more });
const breathe = (min, rate, phase = 0) => ({ pulse: { min, max: 1, rate, phase } });

const INK = 0x0a0c11;

// ---- pieces ----
// A ring of n small shapes, r out from the middle.
const orbit = (shape, n, r, a0 = 0) => Array.from({ length: n }, (_, i) => { const a = a0 + i * TAU / n; return shape.t === 'circle' ? circ(shape.r, r * Math.cos(a), r * Math.sin(a)) : poly(...shape.pts.map(([x, y]) => spin([x + r, y], a))); });
// The slope of the bar that strikes the Non-Believer's slab out.
const STRIKE = 0.4;

export const HIGH = {
  // The eye in the triangle, between the columns of a temple, under a halo.
  god: {
    colors: ['#ffffff', '#1c56a8', '#7cc4ff'], face: 0x0e2c5c, parts: [
      part('tri', 0xe2b23a, [tri(1.95, 0.35)], { metal: 'gold' }),
      part('well', 0x12202e, [tri(1.4, 0.35)]),
      part('white', 0xffffff, [oval(0.72, 0.42, 0, 0.42)]),
      lit('iris', 0x46b8ff, [circ(0.3, 0, 0.42)], breathe(0.7, 2)),
      part('pupil', INK, [circ(0.13, 0, 0.42)]),
    ],
    frame: {
      rim: part('rim', 0xe2b23a, [box(6.4, 2.5)], { metal: 'gold' }),
      body: part('body', 0x1c56a8, [box(6.4, 2.1)]),
      back: [lit('halo', 0xfff0b0, [circ(2.22)], breathe(0.7, 1.6))],
      front: [
        part('shafts', 0xf4f1ea, both(box(0.74, 2.9, 3.2, 0))),
        part('flutes', 0x9aa6b8, both(...[-0.2, 0, 0.2].map((x) => box(0.05, 2.5, 3.2 + x, 0)))),
        part('capitals', 0xe2b23a, both(box(1.0, 0.24, 3.2, -1.42), box(1.0, 0.24, 3.2, 1.42)), { metal: 'gold' }),
        part('slabs', 0xf4f1ea, both(box(1.26, 0.32, 3.2, -1.76), box(1.26, 0.32, 3.2, 1.76))),
      ],
    },
  },
  // The same eye, shut, on a bare cracked slab, and struck out from one end to the other.
  nonbeliever: {
    bare: true, colors: ['#c4c8d0', '#4c515b', '#8d929c'], face: 0x24272d, parts: [
      part('tri', 0xa8aeb8, [tri(1.85, 0.3)], { metal: 'steel' }),
      part('well', 0x1a1c20, [tri(1.3, 0.3)]),
      part('lid', 0x9aa0aa, [oval(0.7, 0.34, 0, 0.36)], { metal: 'steel' }),
      part('lash', INK, [box(1.25, 0.12, 0, 0.44)]),
      part('struck', INK, [box(3.7, 0.6, 0, 0, STRIKE)]),
      part('strike', 0xe02424, [box(4.0, 0.46, 0, 0, STRIKE)], { flush: true }),
    ],
    frame: {
      body: part('body', 0x6a6e76, [poly([-3.5, -1.15], [2.7, -1.35], [3.55, -0.6], [3.3, 1.25], [-2.9, 1.3], [-3.7, 0.5])], { metal: 'steel', detail: 'plate' }),
      front: [
        part('cracks', 0x15171a, [box(0.9, 0.08, 2.7, -0.75, 2.0), box(0.75, 0.07, 2.35, -0.1, 0.9), box(0.6, 0.06, 2.75, 0.4, 1.9), box(0.8, 0.08, -2.9, 0.75, -1.0), box(0.6, 0.07, -2.45, 0.2, 0.3)]),
        part('bolts', 0x3a3e46, [circ(0.2, -3.05, -0.75), circ(0.2, 2.85, 0.85)], { metal: 'gunmetal', detail: 'dome' }),
        part('strike', 0xe02424, [box(7.6, 0.43, 0, 0, STRIKE)]),
      ],
    },
  },
  // Not a face in a triangle at all: a wheel full of eyes, with light going out from it every way.
  truegod: {
    bare: true, colors: ['#e8b8ff', '#5a12a0', '#c050ff'], face: 0x2c0a52, parts: [
      part('wheel', 0xe2b23a, [circ(1.9)], { metal: 'gold' }),
      part('hub', 0x1c0636, [circ(1.16)]),
      part('eyes', 0xffffff, orbit(circ(0.27), 8, 1.53), { spin: 0.35 }),
      part('looks', 0x8a12d8, orbit(circ(0.13), 8, 1.57), { spin: 0.35 }),
      part('white', 0xffffff, [oval(1.0, 0.64)]),
      lit('iris', 0xff3df0, [circ(0.5)], breathe(0.7, 4)),
      part('pupil', INK, [oval(0.13, 0.44)]),
    ],
    frame: (() => {
      const burst = (n, a0, long, half) => Array.from({ length: n }, (_, i) => { const a = a0 + i * TAU / n, d = [Math.cos(a), Math.sin(a)], k = long * (i % 2 ? 0.86 : 1); return poly([-d[1] * half, d[0] * half], [d[0] * 3.84 * k, d[1] * 2.1 * k], [d[1] * half, -d[0] * half]); });
      return {
        body: part('body', 0x5a12a0, [oval(2.75, 1.3)], { metal: 'anodised' }),
        rim: part('rim', 0xe2b23a, [oval(2.95, 1.48)], { metal: 'gold' }),
        back: [lit('light', 0xb43cff, burst(20, TAU / 40, 1, 0.5), breathe(0.5, 2)), part('rays', 0xffd65a, burst(20, 0, 1, 0.42), { metal: 'gold' })],
      };
    })(),
  },
  // God's triangle stood on its point: black iron, horned, a slit eye open in it, burning.
  antichrist: {
    bare: true, colors: ['#e8323c', '#120206', '#b3001b'], face: 0x1a0206, parts: [
      lit('fire', 0xc00418, [circ(1.2), ...rays(13, 1.95, 0.3, 0.9, 0.12)], { spin: -0.15, ...breathe(0.55, 3) }),
      part('horns', 0x2c2228, both(poly([-0.7, -1.05], [-1.25, -0.6], [-1.75, -1.1], [-1.4, -1.35]), poly([-1.4, -1.35], [-1.75, -1.1], [-1.3, -2.0])), { metal: 'gunmetal' }),
      part('tri', 0x3a2c32, [poly([-1.6, -0.95], [1.6, -0.95], [0, 1.85])], { metal: 'gunmetal' }),
      lit('edge', 0xff1a2a, [poly([-1.25, -0.74], [1.25, -0.74], [0, 1.42])], breathe(0.6, 3)),
      part('well', 0x080204, [poly([-1.1, -0.66], [1.1, -0.66], [0, 1.24])]),
      lit('eye', 0xff3a1a, [poly([-0.72, -0.12], [-0.3, -0.42], [0.3, -0.42], [0.72, -0.12], [0.3, 0.16], [-0.3, 0.16])], breathe(0.7, 4)),
      part('slit', INK, [oval(0.08, 0.28, 0, -0.13)]),
    ],
    // Bat wings: skin stretched between long fingers, its edge alight.
    frame: (() => {
      const wrist = [2.2, -1.7], tips = [[3.82, -1.5], [3.84, 0.05], [3.15, 1.2], [2.0, 1.75], [0.7, 1.45]];
      const skin = [poly([0.6, -0.9], wrist, tips[4])], bone = (a, b, w) => box(Math.hypot(b[0] - a[0], b[1] - a[1]), w, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.atan2(b[1] - a[1], b[0] - a[0]));
      for (let i = 1; i < tips.length; i++) {
        const [a, b] = [tips[i - 1], tips[i]], mid = [0, 1].map((k) => (a[k] + b[k]) / 2 * 0.74 + wrist[k] * 0.26);   // scalloped
        skin.push(poly(wrist, a, mid), poly(wrist, mid, b));
      }
      return {
        body: part('body', 0x14080c, [circ(1.4)]),
        back: [
          part('skin', 0x5c0a16, both(...skin), { metal: 'anodised', edge: 0xff1a2a }),
          part('bones', 0x2c2228, both(bone([0.6, -0.8], wrist, 0.3), ...tips.slice(0, 4).map((t) => bone(wrist, [t[0] * 0.96 + wrist[0] * 0.04, t[1] * 0.96 + wrist[1] * 0.04], 0.13)), circ(0.2, ...wrist), poly([2.05, -1.75], [2.4, -1.75], [2.35, -2.1])), { metal: 'gunmetal' }),
        ],
      };
    })(),
  },
};
