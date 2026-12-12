// Maps. A map is static geometry (`solids`, convex polygons in metres, +y down) that both the server and the
// browser build, plus `populate(sim)`, which the server alone runs to place moving and breakable things.
// `lamps` are light sources for the renderer only.
import { Vec2, RevoluteJoint, RopeJoint } from 'planck';
import './props.js';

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

// A polygon and its mirror image (the mirror's points run the other way round, so both wind alike).
const both = (pts, extra = {}) => [{ t: 'poly', pts, ...extra }, { t: 'poly', pts: pts.map(([x, y]) => [W - x, y]).reverse(), ...extra }];
// A flat deck T thick, and a sloped one from (x0, y0) to (x1, y1), x0 < x1; each with its mirror image.
const deck = (x0, y, x1, extra) => both([[x0, y], [x1, y], [x1, y + T], [x0, y + T]], extra);
const slope = (x0, y0, x1, y1, extra) => both([[x0, y0], [x1, y1], [x1, y1 + T], [x0, y0 + T]], extra);
const mirrored = (pts) => pts.flatMap(([x, y]) => [[x, y], [W - x, y]]);

export const foundry = {
  id: 'foundry',
  name: 'The Foundry',
  bounds: { x0: 0, y0: 0, x1: W, y1: H, killY: H + 5.5 },
  solids: [
    // shell: floor in two halves around the furnace pit, ceiling, walls
    rect(-6, H, 90, H + 8, CONCRETE), rect(110, H, W + 6, H + 8, CONCRETE),
    rect(-6, -6, W + 6, 0, CONCRETE), rect(-6, 0, 0, H, CONCRETE), rect(W, 0, W + 6, H, CONCRETE),
    // ramps up to the lip of the pit
    tri([78, H], [90, H], [90, H - 4], CONCRETE), tri([122, H], [110, H], [110, H - 4], CONCRETE),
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
    [66, 70], [74, 70],                           // floor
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
  },
};

export const MAPS = { foundry };
export const DEFAULT_MAP = 'foundry';
