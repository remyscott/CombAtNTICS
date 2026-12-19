// Maps. A map is static geometry (`solids`, convex polygons in metres, +y down) that both the server and the
// browser build, plus `populate(sim)`, which the server alone runs to place moving and breakable things.
// `lamps` are light sources for the renderer only.
import { Vec2, RevoluteJoint, RopeJoint } from 'planck';
import './props.js';
import { cavernGeometry } from './cavern.js';
import { CAVERNS } from './caverns.data.js';
import { driftMap } from './driftmap.js';
import { driftLook } from './driftlooks.js';

const rect = (x0, y0, x1, y1, extra = {}) => ({ t: 'poly', pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], ...extra });
const tri = (a, b, c, extra = {}) => ({ t: 'poly', pts: [a, b, c], ...extra });

// A row of spikes along the top of a strip: touching them hurts.
const spikes = (x0, x1, y) => rect(x0, y - 0.35, x1, y, { flat: 16, dmg: 0.6, finish: { metal: 'steel', detail: 'spikes' } });

// Hangs `links` chain links from a fixed point and ends them with a ball.
function wreckingBall(sim, x, y, links) {
  let prev = sim.ground, py = y;
  for (let i = 0; i < links; i++) {
    const link = sim.spawn('chainLink', { x, y: py + 0.38, angle: Math.PI / 2 });
    sim.world.createJoint(new RevoluteJoint({}, prev, link.body, Vec2(x, py)));
    prev = link.body; py += 0.76;
  }
  const ball = sim.spawn('wreckingBall', { x, y: py + 1.2, vx: 9 });
  sim.world.createJoint(new RevoluteJoint({}, prev, ball.body, Vec2(x, py)));
  // A chain of light links under a heavy ball stretches and can come apart when something hits it hard. A rope
  // from the hook straight to the ball caps the whole length, so the links never carry more than they can.
  sim.world.createJoint(new RopeJoint({
    maxLength: py - y + 0.02, localAnchorA: sim.ground.getLocalPoint(Vec2(x, y)), localAnchorB: ball.body.getLocalPoint(Vec2(x, py)),
  }, sim.ground, ball.body));
}

// A mine cart standing on y: a tub on two free wheels.
function mineCart(sim, x, y) {
  const cart = sim.spawn('mineCart', { x, y: y - 0.95 });
  for (const dx of [-0.7, 0.7]) {
    const wheel = sim.spawn('cartWheel', { x: x + dx, y: y - 0.3 });
    sim.world.createJoint(new RevoluteJoint({}, cart.body, wheel.body, Vec2(x + dx, y - 0.3)));
  }
}

// Wide and tall, and built for wheels as much as for legs. Mirrored about x = 100.
//
// In a side view a ramp cannot double back over itself (whatever drives up it would have to pass through it), so
// the drivable route is one long climb with a single hop where it turns round:
//   floor (72) -> the hill, three ramps rising toward the wall (terraces at 63.5, 59, 54) -> a 3.5 m hop from the
//   wall terrace onto the foot of the road -> the road, a ramped bridge from the wall back over everything to the
//   crown (50.5, 42.5, 33.5, 22).
// Between the hill and the road hang staggered decks, some sloped, that overlap one another: every step between
// them is at most one 4.5 m jump (or one rover hop) across a gap of at most 5 m, and a 5 m hole in each of the
// road's decks lets a climber or a flier up through it (and a driver down).
const W = 200, H = 72, T = 1.2;

// How the map looks (the renderer's finishes; no effect on play). The shell and the hill are poured concrete with
// moss on it, the road is painted steel, the hanging decks are timber and rusty plate.
const CONCRETE = { finish: { metal: 'concrete', rust: 0.3, moss: 0.4 } };
const TIMBER = { finish: { metal: 'wood', rust: 0.3, moss: 0.22 } };
const PAINTED = { finish: { metal: 'painted', rust: 0.22 } };
const DARK = { finish: { metal: 'tungsten', rust: 0.3 } };
const BELT = { finish: { metal: 'silicone', detail: 'grip', rust: 0.15 } };
const GRATE = { finish: { metal: 'dark', detail: 'grip', rust: 0.95 } };

// A polygon and its mirror image (the mirror's points run the other way round, so both wind alike).
const both = (pts, extra = {}) => [{ t: 'poly', pts, ...extra }, { t: 'poly', pts: pts.map(([x, y]) => [W - x, y]).reverse(), ...extra }];
// A flat deck T thick, and a sloped one from (x0, y0) to (x1, y1), x0 < x1; each with its mirror image.
const deck = (x0, y, x1, extra) => both([[x0, y], [x1, y], [x1, y + T], [x0, y + T]], extra);
const slope = (x0, y0, x1, y1, extra) => both([[x0, y0], [x1, y1], [x1, y1 + T], [x0, y0 + T]], extra);
const mirrored = (pts) => pts.flatMap(([x, y]) => [[x, y], [W - x, y]]);
// A conveyor belt from x0 to x1 (top at y, `d` deep) carrying things toward the centre at `speed` m/s; with its mirror.
const belt = (x0, y, x1, speed, d = 0.6) => {
  const [l, r] = both([[x0, y], [x1, y], [x1, y + d], [x0, y + d]], BELT);
  return [{ ...l, conveyor: speed }, { ...r, conveyor: -speed }];
};

// ---- the sub-floor: belts and the incinerator ----------------------------------------------------------------
// On each side a hopper under the low deck drops a crate every few seconds onto a belt along the floor, which
// carries it (and anyone standing on it) toward the centre and tips it through a slot in the floor into a tunnel
// below. A second belt in the tunnel runs it into the incinerator at the far end. Fall in and you go the same way,
// unless you climb back out of the slot against the belt.
const SUB = { roof: H + 1.2, floor: H + 5.2 };   // the tunnel's ceiling and floor
const SLOT = [76, 78.2];                         // the gap in the floor the belt tips into
const TUNNEL = [74, 89];
const INCIN = [84, 89];                          // the incinerator: the last stretch of the tunnel

// ---- decor: scenery behind the play, with no body ---------------------------------------------------------
// Each piece may carry its own finish; the renderer builds pieces that share one together (public/js/scene.js).
const PIPE = { finish: { metal: 'copper', detail: 'plain', rust: 0.5 } };
const POLE = { finish: { metal: 'galvanised', detail: 'plain', rust: 0.25 } };
const IRON = { finish: { metal: 'tungsten', detail: 'plate', rust: 0.55 } };
const SILO = { finish: { metal: 'painted', tint: 0x5a6e52, detail: 'plate', rust: 0.45 } };
const HAZ = { finish: { metal: 'hazard', detail: 'plate', rust: 0.35 } };
const CHAIN = { finish: { metal: 'dark', detail: 'plain', rust: 0.6 } };

// Height of the ground (the hill, then the floor) under x, on the left half.
const groundAt = (x) => (x < 10 ? 54 : x < 20 ? 54 + (x - 10) * 0.5 : x < 22 ? 59 : x < 31 ? 59 + (x - 22) * 0.5
  : x < 39 ? 63.5 : x < 56 ? 63.5 + (x - 39) * 0.5 : H);
const rects = (x0, y0, x1, y1, extra) => both([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], extra);
// A gear on the back wall: hub, rim segments, spokes and teeth.
function gear(cx, cy, r, teeth, extra) {
  const out = [], ring = (a0, a1, r0, r1) => {
    const p = (a, rr) => [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
    return { t: 'poly', pts: [p(a0, r0), p(a1, r0), p(a1, r1), p(a0, r1)], ...extra };
  };
  const n = teeth;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2, am = (a0 + a1) / 2, tw = (a1 - a0) * 0.22;
    out.push(ring(a0, a1, r * 0.8, r));                       // rim
    out.push(ring(am - tw, am + tw, r, r * 1.16));            // tooth
    if (i % 2 === 0) out.push(ring(am - tw * 0.6, am + tw * 0.6, r * 0.22, r * 0.8));   // spoke
  }
  for (let i = 0; i < 8; i++) out.push(ring((i / 8) * Math.PI * 2, ((i + 1) / 8) * Math.PI * 2, 0, r * 0.24));   // hub
  return out;
}
// Railing over a deck from x0 to x1 standing on y: posts every 2 m and a top rail.
function railing(x0, x1, y) {
  const out = [];
  for (let x = x0 + 0.4; x <= x1 - 0.3; x += 2) out.push(...rects(x, y - 1.1, x + 0.12, y, POLE));
  out.push(...rects(x0 + 0.3, y - 1.15, x1 - 0.3, y - 1.02, POLE), ...rects(x0 + 0.3, y - 0.6, x1 - 0.3, y - 0.52, POLE));
  return out;
}
// Scaffold legs from under a deck (bottom at y) down to the ground, with an X brace between each pair.
function scaffold(x0, x1, y) {
  const out = [], xs = [x0 + 0.6, x1 - 0.8];
  for (const x of xs) out.push(...rects(x, y, x + 0.2, groundAt(x), POLE));
  const g = Math.min(groundAt(xs[0]), groundAt(xs[1]));
  if (g - y > 2) {
    const [a, b] = xs, w = 0.09;
    out.push(...both([[a + 0.2, y + 0.3], [a + 0.2 + w * 2, y + 0.3], [b, g - 0.3], [b - w * 2, g - 0.3]], POLE));
  }
  return out;
}
const DECOR = [
  // pipes up the outer walls, with flanges, and a run along the ceiling
  ...rects(0.6, 0.5, 1.2, 54, PIPE), ...rects(1.6, 6, 2.0, 54, PIPE),
  ...[8, 18, 28, 38, 48].flatMap((y) => rects(0.45, y, 1.35, y + 0.3, PIPE)),
  ...rects(1.2, 0.6, 60, 1.1, PIPE), ...[12, 24, 36, 48].flatMap((x) => rects(x, 0.45, x + 0.3, 1.25, PIPE)),
  // a silo in the high outer corner, with a ladder up its side
  ...rects(3, 26, 9.5, 53.9, SILO), ...both([[3, 26], [9.5, 26], [8, 23], [4.5, 23]], SILO),
  ...rects(3, 30, 9.5, 30.35, HAZ), ...rects(3, 46, 9.5, 46.35, HAZ),
  ...rects(9.6, 24, 9.75, 53.9, POLE), ...rects(10.35, 24, 10.5, 50.4, POLE),
  ...Array.from({ length: 14 }, (_, i) => rects(9.6, 25 + i * 1.8, 10.5, 25.12 + i * 1.8, POLE)).flat(),
  // gears turning nothing high on the back wall
  ...gear(28, 16, 5, 14, IRON), ...gear(36.5, 24, 2.6, 9, IRON), ...gear(W - 28, 16, 5, 14, IRON), ...gear(W - 36.5, 24, 2.6, 9, IRON),
  // chains hanging from the ceiling, each ending in a hook
  ...[[46, 14], [57, 9], [84, 12], [88, 7]].flatMap(([x, len]) => [
    ...rects(x, 0, x + 0.12, len, CHAIN), ...both([[x - 0.25, len], [x + 0.37, len], [x + 0.37, len + 0.5], [x - 0.25, len + 0.2]], CHAIN),
  ]),
  // scaffold under the timber decks and railings along them
  ...scaffold(41, 55, 60.2), ...scaffold(64, 76, 55.7), ...scaffold(24, 33, 55.7), ...scaffold(38, 50, 51.2), ...scaffold(85, 91, 51.2),
  ...railing(41, 49, 59), ...railing(24, 31, 54.5), ...railing(38, 41, 50),
  // the hoppers under the low slope, and the incinerator's hood and flue
  ...both([[56.4, 58.6], [59.6, 57.6], [58.9, 61.3], [57.1, 61.3]], HAZ),
  ...both([[INCIN[0] - 0.4, SUB.roof], [INCIN[1], SUB.roof], [INCIN[1], SUB.roof + 0.5], [INCIN[0] + 0.4, SUB.roof + 0.9]], IRON),
  // hazard stripes either side of the slot the belt tips into
  ...rects(SLOT[0] - 1.2, H - 0.25, SLOT[0], H, HAZ), ...rects(SLOT[1], H - 0.25, SLOT[1] + 1.2, H, HAZ),
  // bulkhead ribs down the tunnel
  ...[75.5, 79.5, 83.5].flatMap((x) => rects(x, SUB.roof, x + 0.35, SUB.floor, IRON)),
];

export const foundry = {
  id: 'foundry',
  name: 'The Foundry',
  bounds: { x0: 0, y0: 0, x1: W, y1: H, killY: H + 12 },
  solids: [
    // shell: floor in two halves around the furnace pit, ceiling, walls. Each half of the floor is hollow near the
    // pit: the belt, the slot and the tunnel under it (see SUB above).
    ...rects(-6, H, 56, H + 14, CONCRETE),
    ...belt(56, H, SLOT[0], 2.2),
    ...rects(56, H + 0.6, TUNNEL[0], H + 14, CONCRETE), ...rects(TUNNEL[0], H + 0.6, SLOT[0], SUB.roof, CONCRETE),
    ...rects(SLOT[1], H, 90, SUB.roof, CONCRETE),
    ...belt(TUNNEL[0], SUB.floor, INCIN[0], 2.2),
    ...both([[INCIN[0], SUB.floor], [INCIN[1], SUB.floor], [INCIN[1], SUB.floor + 0.6], [INCIN[0], SUB.floor + 0.6]], GRATE)
      .map((g, i) => ({ ...g, conveyor: i ? -1.6 : 1.6 })),   // the grate keeps shoving what lands on it into the fire
    ...rects(TUNNEL[0], SUB.floor + 0.6, 90, H + 14, CONCRETE), ...rects(TUNNEL[1], SUB.roof, 90, SUB.floor + 0.6, CONCRETE),
    rect(-6, -6, W + 6, 0, CONCRETE), rect(-6, 0, 0, H, CONCRETE), rect(W, 0, W + 6, H, CONCRETE),
    // ramps up to the lip of the pit
    tri([SLOT[1], H], [90, H], [90, H - 4], CONCRETE), tri([W - SLOT[1], H], [110, H], [110, H - 4], CONCRETE),
    // the hill: ramp, terrace, ramp, terrace, ramp, and the wall terrace (solid all the way down)
    ...both([[56, H], [39, 63.5], [39, H]], CONCRETE), ...both([[31, 63.5], [39, 63.5], [39, H], [31, H]], CONCRETE),
    ...both([[22, 59], [31, 63.5], [31, H], [22, H]], CONCRETE), ...both([[20, 59], [22, 59], [22, H], [20, H]], CONCRETE),
    ...both([[10, 54], [20, 59], [20, H], [10, H]], CONCRETE), ...both([[0, 54], [10, 54], [10, H], [0, H]], CONCRETE),
    // the road: its foot is a thin deck over the last ramp, 3.5 m above the wall terrace; then ramp and deck by turns
    // up to the crown, with a hole in each deck
    ...both([[10.5, 50.5], [16, 50.5], [16, 51.7], [10.5, 51.1]], PAINTED), ...slope(16, 50.5, 32, 42.5, PAINTED),
    ...deck(32, 42.5, 35, PAINTED), ...deck(40, 42.5, 43, PAINTED), ...slope(43, 42.5, 61, 33.5, PAINTED),
    ...deck(61, 33.5, 64, PAINTED), ...deck(69, 33.5, 72, PAINTED), ...slope(72, 33.5, 90, 23.5, PAINTED),   // ends 3 m short of the crown: a gap for fliers, a short leap for the rest
    rect(93, 22, 107, 23.2, PAINTED),
    // low decks, climbing from the first terrace toward the centre: deck, slope, deck, slope, ledge
    ...deck(41, 59, 55, TIMBER), ...slope(55, 59, 64, 54.5, TIMBER), ...deck(64, 54.5, 76, TIMBER),
    ...slope(76, 54.5, 85, 50, TIMBER), ...deck(85, 50, 91, TIMBER),
    // high decks, climbing back out from the centre to a step beside the hole in the upper road deck (beside, not
    // under: the way up through a hole stays open for fliers)
    ...deck(78, 41.5, 90), ...slope(71, 38, 78, 41.5), ...deck(68.5, 38, 71),
    // wall-side decks, zigzagging from the second terrace up to a step beside the hole in the lower road deck
    ...deck(24, 54.5, 33, TIMBER), ...deck(38, 50, 50, TIMBER), ...deck(31.5, 47, 35.5),
    // centre: deck over the furnace, top deck over the spinner, perches at the head of the chimney
    rect(92, 63.5, 108, 64.7, PAINTED), rect(92, 45.5, 108, 46.7, PAINTED),
    ...deck(91, 27.5, 98.25, PAINTED),
    // the chimney above the top deck: a shaft for wall-jumps
    rect(96.25, 28.7, 98.25, 41.5, DARK), rect(101.75, 28.7, 103.75, 41.5, DARK),
    // hazards
    spikes(92, 108, 0.35), spikes(90.2, 109.8, H + 5),
  ],
  spawns: mirrored([
    [60, 70], [66, 70],                           // the floor (a belt: it carries you toward the slot)
    [35, 61.5], [5, 52],                          // the hill: first terrace, wall terrace
    [48, 57], [70, 52.5], [29, 52.5], [44, 48],   // low and wall-side decks
    [84, 39.5], [88, 48],                            // high decks
    [13, 48.5],                                        // the road
  ]).concat([[104, 61.5], [104, 43.5], [100, 20]]),   // centre decks and the crown
  lamps: [
    { x: 100, y: H + 4, color: 0xff6a1a, radius: 26, intensity: 1.6 },    // the furnace
    { x: 20, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 }, { x: 180, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 },
    { x: 62, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 }, { x: 138, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 },
    { x: 100, y: 53.5, color: 0x6fd3ff, radius: 16, intensity: 0.9 }, { x: 100, y: 31, color: 0x6fd3ff, radius: 14, intensity: 0.8 },
    { x: 70, y: 66.5, color: 0xffc070, radius: 12, intensity: 0.8 }, { x: 130, y: 66.5, color: 0xffc070, radius: 12, intensity: 0.8 },
    { x: 26, y: 57, color: 0xffc070, radius: 12, intensity: 0.8 }, { x: 174, y: 57, color: 0xffc070, radius: 12, intensity: 0.8 },
    { x: 40, y: 44, color: 0xffc070, radius: 14, intensity: 0.8 }, { x: 160, y: 44, color: 0xffc070, radius: 14, intensity: 0.8 },
    { x: 1, y: 50, color: 0x7cffb0, radius: 14, intensity: 0.7 }, { x: 199, y: 50, color: 0x7cffb0, radius: 14, intensity: 0.7 },
    // the incinerators, the slots above them, the steam vents and the silos' warning lamps
    { x: 86.5, y: H + 3.2, color: 0xff5a14, radius: 10, intensity: 1.5 }, { x: 113.5, y: H + 3.2, color: 0xff5a14, radius: 10, intensity: 1.5 },
    { x: 77, y: H - 1, color: 0xffb020, radius: 6, intensity: 0.7 }, { x: 123, y: H - 1, color: 0xffb020, radius: 6, intensity: 0.7 },
    { x: 37, y: 62.5, color: 0xd8f0ff, radius: 7, intensity: 0.6 }, { x: 163, y: 62.5, color: 0xd8f0ff, radius: 7, intensity: 0.6 },
    { x: 66.5, y: 53.5, color: 0xd8f0ff, radius: 7, intensity: 0.6 }, { x: 133.5, y: 53.5, color: 0xd8f0ff, radius: 7, intensity: 0.6 },
    { x: 6.2, y: 22.5, color: 0xff3020, radius: 6, intensity: 0.8 }, { x: 193.8, y: 22.5, color: 0xff3020, radius: 6, intensity: 0.8 },
  ],
  decor: DECOR,
  // Particles the renderer keeps going for atmosphere: { kind, x0, x1, y, rate (per second) }
  ambient: [
    { kind: 'embers', x0: 91, x1: 109, y: H + 4.5, rate: 14 },                      // the furnace
    { kind: 'smoke', x0: 98.5, x1: 101.5, y: 28.5, rate: 5 },                       // out of the chimney
    ...[[INCIN[0], INCIN[1]], [W - INCIN[1], W - INCIN[0]]].flatMap(([x0, x1]) => [
      { kind: 'embers', x0, x1, y: SUB.floor - 0.2, rate: 22 }, { kind: 'flame', x0, x1, y: SUB.floor, rate: 30 },
    ]),
    ...[37, 66.5, W - 37, W - 66.5].map((x) => ({ kind: 'wisp', x0: x - 0.7, x1: x + 0.7, y: x === 37 || x === W - 37 ? 63.3 : 54.3, rate: 3 })),
  ],
  // Where the server drops replacement crates from.
  crateDrops: mirrored([[62, 60], [70, 45], [48, 54], [84, 35], [29, 50], [86, 46]]).concat([[100, 10], [96, 61]]),
  crateTarget: 52,

  populate(sim) {
    const stack = (x, y, cols, rows, kind = 'crate') => {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols - (r % 2); c++) {
        sim.spawn(kind, { x: x + c * 1.6 + (r % 2) * 0.8, y: y - 0.8 - r * 1.58 });
      }
    };
    // Stacks and barrels come in mirrored pairs. The floor, the hill and the road are kept clear for wheels.
    const stacks = (x, y, cols, rows, kind) => { stack(x, y, cols, rows, kind); stack(W - x - (cols - 1) * 1.6, y, cols, rows, kind); };
    stacks(49, 59, 2, 2); stacks(69, 54.5, 2, 2, 'crateSteel'); stacks(42, 50, 2, 2); stacks(27, 54.5, 2, 2); stacks(79, 41.5, 2, 2);
    stack(96, 63.5, 3, 2, 'crateSteel'); stack(94, 45.5, 2, 2);
    for (const [x, y] of mirrored([[53.5, 59], [74, 54.5], [84.5, 41.5], [31, 54.5], [48, 50]])) {
      sim.spawn('barrel', { x, y: y - 0.62 });
    }
    for (const [x, y] of mirrored([[72, 54.2]])) sim.spawn('girder', { x, y });
    // A platform ferries across the furnace.
    sim.spawn('platform', { x: 100, y: 69.5, data: { x: 100, y: 69.5, dx: 6, dy: 0, period: 7 } });
    sim.spawn('spinner', { x: 100, y: 53.5, data: { w: 1.1 } });
    wreckingBall(sim, 70, 55.7, 8); wreckingBall(sim, 130, 55.7, 8);
    wreckingBall(sim, 52, 39.2, 7); wreckingBall(sim, 148, 39.2, 7);

    // Steam vents: one on the first terrace under the hole in the lower road deck, one on the long low deck under
    // the hole in the upper one. Each throws whatever stands on it up through its hole.
    mirrored([[37, 63.5], [66.5, 54.5]]).forEach(([x, y], i) => {
      sim.spawn('steamVent', { x, y: y - 0.1, data: { h: 26, period: 4, burst: 1.6, phase: (i >> 1) * 2, lift: 20 } });
    });
    // The hoppers that feed the floor belts, and the incinerators at the end of the tunnels.
    for (const x of [58, W - 58]) sim.spawn('crateHopper', { x, y: 61.4, data: { every: 2.6 } });
    for (const x of [(INCIN[0] + INCIN[1]) / 2, W - (INCIN[0] + INCIN[1]) / 2]) {
      sim.spawn('incinerator', { x, y: SUB.floor - 0.1, data: { w: (INCIN[1] - INCIN[0]) / 2, h: SUB.floor - SUB.roof, prop: 14, mech: 9 } });
    }
    // Loose furniture: tyres on the decks, a pipe and ingots on the high ledges, gas bottles here and there, and a
    // mine cart at the end of each long low deck.
    for (const [x, y] of mirrored([[47.2, 59], [32.4, 54.5], [88, 50]])) sim.spawn('tire', { x, y: y - 0.56 });
    for (const [x, y] of mirrored([[87.2, 41.5]])) sim.spawn('pipe', { x, y: y - 0.25 });
    for (const [x, y] of mirrored([[33, 47], [69.5, 38], [82.3, 41.5]])) sim.spawn('ingot', { x, y: y - 0.23 });
    for (const [x, y] of mirrored([[90.3, 50], [39.3, 50], [94, 27.5]])) sim.spawn('gasCanister', { x, y: y - 0.7 });
    for (const x of [43, W - 43]) mineCart(sim, x, 59);
  },
};

// ---- The Crucible: a small arena for a few strong pilots ------------------------------------------------------
// About a third the floor of the Foundry, mirrored about x = 55. The same rules of thumb: slopes of one in two, every
// step up at most a 4.5 m jump across at most a 5 m gap, and room to stand under every deck that hangs over a way.
//   floor (46), a spiked pit in the middle that a platform ferries across -> a ramp up to the wall terrace (39)
//   -> a 3.5 m hop onto the foot of the road -> the road climbing back over the floor to its head (27.5)
//   -> a 4 m leap onto the crown (23.5) over the middle.
// Off the floor, a low timber deck (41.5) leads to the deck over the pit (37), and from there up to the road.
const CW = 110, CH = 46;
const cBoth = (pts, extra = {}) => [{ t: 'poly', pts, ...extra }, { t: 'poly', pts: pts.map(([x, y]) => [CW - x, y]).reverse(), ...extra }];
const cRects = (x0, y0, x1, y1, extra) => cBoth([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], extra);
const cDeck = (x0, y, x1, extra) => cRects(x0, y, x1, y + T, extra);
const cSlope = (x0, y0, x1, y1, extra) => cBoth([[x0, y0], [x1, y1], [x1, y1 + T], [x0, y0 + T]], extra);
const cMirrored = (pts) => pts.flatMap(([x, y]) => [[x, y], [CW - x, y]]);
const PIT = [48, 62], PIT_FLOOR = CH + 4;

export const crucible = {
  id: 'crucible',
  name: 'The Crucible',
  bounds: { x0: 0, y0: 0, x1: CW, y1: CH, killY: CH + 12 },
  solids: [
    // shell: the floor either side of the pit, the pit's floor, ceiling and walls
    ...cRects(-6, CH, PIT[0], CH + 10, CONCRETE), rect(PIT[0], PIT_FLOOR, PIT[1], CH + 10, CONCRETE),
    rect(-6, -6, CW + 6, 0, CONCRETE), rect(-6, 0, 0, CH, CONCRETE), rect(CW, 0, CW + 6, CH, CONCRETE),
    // the ramp up to the wall terrace, and the terrace (solid all the way down)
    ...cBoth([[26, CH], [12, 39], [12, CH]], CONCRETE), ...cRects(0, 39, 12, CH, CONCRETE),
    // the road: its foot a thin deck over the ramp, 3.5 m above the terrace, then a ramp up to its head
    ...cBoth([[13, 35.5], [18, 35.5], [18, 36.7], [13, 36.7]], PAINTED), ...cSlope(18, 35.5, 34, 27.5, PAINTED),
    ...cDeck(34, 27.5, 40, PAINTED),
    // the low deck off the floor, the deck over the pit, the crown
    ...cDeck(30, 41.5, 42, TIMBER), rect(46, 37, 64, 38.2, PAINTED), rect(44, 23.5, 66, 24.7, PAINTED),
    // hazards: the pit's floor, and the ceiling over the crown
    spikes(PIT[0] + 0.2, PIT[1] - 0.2, PIT_FLOOR), spikes(44, 66, 0.35),
  ],
  spawns: cMirrored([
    [34, 44], [44, 44],     // the floor
    [5, 37], [36, 39.5],    // the terrace, the low deck
    [15, 33.5], [37, 25.5], // the road's foot and head
  ]).concat([[55, 35], [55, 21.5]]),   // over the pit, the crown
  lamps: [
    { x: 55, y: PIT_FLOOR - 1, color: 0xff6a1a, radius: 16, intensity: 1.4 },   // the pit
    { x: 20, y: 1.5, color: 0xfff1d0, radius: 20, intensity: 1 }, { x: 90, y: 1.5, color: 0xfff1d0, radius: 20, intensity: 1 },
    { x: 55, y: 1.5, color: 0xfff1d0, radius: 18, intensity: 0.9 },
    { x: 36, y: 38, color: 0xffc070, radius: 12, intensity: 0.8 }, { x: 74, y: 38, color: 0xffc070, radius: 12, intensity: 0.8 },
    { x: 1, y: 34, color: 0x7cffb0, radius: 12, intensity: 0.7 }, { x: 109, y: 34, color: 0x7cffb0, radius: 12, intensity: 0.7 },
    { x: 55, y: 30, color: 0x6fd3ff, radius: 12, intensity: 0.8 },
  ],
  decor: [
    // pipes up the outer walls and along the ceiling
    ...cRects(0.6, 0.5, 1.2, 39, PIPE), ...[8, 18, 28].flatMap((y) => cRects(0.45, y, 1.35, y + 0.3, PIPE)),
    ...cRects(1.2, 0.6, 40, 1.1, PIPE),
    // a gear on the back wall over each terrace, chains from the ceiling
    ...gear(14, 16, 4, 12, IRON), ...gear(CW - 14, 16, 4, 12, IRON),
    ...[[26, 10], [44, 6]].flatMap(([x, len]) => [
      ...cRects(x, 0, x + 0.12, len, CHAIN), ...cBoth([[x - 0.25, len], [x + 0.37, len], [x + 0.37, len + 0.5], [x - 0.25, len + 0.2]], CHAIN),
    ]),
    // scaffold legs under the low deck, hazard stripes at the lip of the pit
    ...cRects(30.6, 42.7, 30.8, CH, POLE), ...cRects(41, 42.7, 41.2, CH, POLE),
    ...cRects(PIT[0] - 1.2, CH - 0.25, PIT[0], CH, HAZ),
  ],
  ambient: [
    { kind: 'embers', x0: PIT[0] + 1, x1: PIT[1] - 1, y: PIT_FLOOR - 0.5, rate: 10 },
  ],
  crateDrops: cMirrored([[36, 36], [37, 20], [16, 30], [6, 30]]).concat([[55, 15]]),
  crateTarget: 18,

  populate(sim) {
    const stack = (x, y, cols, rows, kind = 'crate') => {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols - (r % 2); c++) {
        sim.spawn(kind, { x: x + c * 1.6 + (r % 2) * 0.8, y: y - 0.8 - r * 1.58 });
      }
    };
    const stacks = (x, y, cols, rows, kind) => { stack(x, y, cols, rows, kind); stack(CW - x - (cols - 1) * 1.6, y, cols, rows, kind); };
    stacks(38, 41.5, 2, 2); stacks(3, 39, 2, 1, 'crateSteel'); stack(53.4, 37, 3, 2, 'crateSteel');
    for (const [x, y] of cMirrored([[31.5, 41.5], [38.5, 27.5]])) sim.spawn('barrel', { x, y: y - 0.62 });
    for (const [x, y] of cMirrored([[46, 23.5]])) sim.spawn('gasCanister', { x, y: y - 0.7 });
    for (const [x, y] of cMirrored([[9, 39]])) sim.spawn('tire', { x, y: y - 0.56 });
    // A platform ferries across the pit; a ball swings under the crown.
    sim.spawn('platform', { x: 55, y: CH - 2.5, data: { x: 55, y: CH - 2.5, dx: 3.5, dy: 0, period: 6 } });
    wreckingBall(sim, 55, 24.7, 5);
  },
};

// ---- Caverns: drawn by scripts/gen-caverns.js from herringbone Wang tiles ---------------------------------------
// Tunnels and chambers that run from tile to tile, caverns of differing sizes blown through them, timber decks hung
// wherever a floor could not otherwise be reached (or left). The grid and what stands on it are in caverns.data.js;
// shared/cavern.js builds the rock. Three finishes, picked per map by its `look`.
const CAVERN_LOOKS = {
  moss: { rock: { finish: { metal: 'concrete', rust: 0.35, moss: 0.6 } }, deck: TIMBER },
  iron: { rock: { finish: { metal: 'tungsten', rust: 0.5 } }, deck: PAINTED },
  clay: { rock: { finish: { metal: 'concrete', rust: 0.7, moss: 0.15, tint: 0x9a7a5c } }, deck: { finish: { metal: 'wood', rust: 0.5, moss: 0.1 } } },
};

function cavern(d) {
  const base = CAVERN_LOOKS[d.look] || CAVERN_LOOKS.moss;
  // the frame round the outside is the rock's finish on another seed, so it is built apart from the grid's rock
  const look = { ...base, bridge: { finish: { metal: 'galvanised', detail: 'grip', rust: 0.25 } }, prop: POLE, chain: CHAIN, frame: { finish: { ...base.rock.finish, seed: 11 } } };
  const { W, H, solids, decor } = cavernGeometry(d.rows, look);
  return {
    id: d.id,
    name: d.name,
    bounds: { x0: 0, y0: 0, x1: W, y1: H, killY: H + 12 },
    solids,
    decor,
    spawns: d.spawns,
    lamps: d.lamps,
    ambient: d.ambient,
    crateDrops: d.crateDrops,
    crateTarget: d.crateTarget,
    populate(sim) {
      for (const p of d.props) {
        if (p.cols) {
          for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.cols - (r % 2); c++) {
            sim.spawn(p.kind, { x: p.x + c * 1.6 + (r % 2) * 0.8, y: p.y - 0.8 - r * 1.58 });
          }
        } else sim.spawn(p.kind, { x: p.x, y: p.y - ({ barrel: 0.62, tire: 0.56, gasCanister: 0.7 }[p.kind] ?? 0.8) });
      }
      for (const b of d.balls) wreckingBall(sim, b.x, b.y, b.links);
      // the halls' rides: lifts beside the walls of the open arenas and up shafts, steam vents that throw you up
      for (const l of d.lifts || []) sim.spawn('platform', { x: l.x, y: l.y, data: { x: l.x, y: l.y, dx: 0, dy: l.dy, period: l.period } });
      for (const v of d.vents || []) sim.spawn('steamVent', { x: v.x, y: v.y - 0.1, data: { h: v.h, period: 4, burst: 1.6, lift: 20, phase: v.phase } });
    },
  };
}
export const caverns = Object.fromEntries(Object.values(CAVERNS).map((d) => [d.id, cavern(d)]));

// ---- The Drift: a window onto an endless strip (shared/drift.js, shared/driftmap.js) --------------------------------
// The one here stands still at the strip's start, for thumbnails and the hangar. A lobby flies its own copy
// (map.instance()), which moves.
export const drift = driftMap({
  lookOf: driftLook,
  fittings: { prop: POLE, chain: CHAIN, bulkhead: HAZ, belt: BELT },
});

export const MAPS = { foundry, crucible, ...caverns, drift };
export const DEFAULT_MAP = 'foundry';
