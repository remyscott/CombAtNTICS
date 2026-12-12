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

// Wide and tall: 200 m of floor for guns and wheels, with towers of thin tiers zigzagging up to the roof.
// Mirrored about x = 100. Every climb is a single 4.5 m jump (floor 72 -> ramp/mesa/lift 68 -> 63.5 -> 59 -> ...
// -> 18.5) across a gap of at most 5 m; the two kinds of shaft (wall, centre) are wall-jump shortcuts.
const W = 200, H = 72;

// How the map looks (the renderer's finishes; no effect on play). The shell is poured concrete with moss on it,
// the outer towers are timber scaffold decks, the inner towers stay rusty plate, the centre is painted steel.
const CONCRETE = { finish: { metal: 'concrete', rust: 0.3, moss: 0.4 } };
const TIMBER = { finish: { metal: 'wood', rust: 0.3, moss: 0.22 } };
const PAINTED = { finish: { metal: 'painted', rust: 0.22 } };
const DARK = { finish: { metal: 'tungsten', rust: 0.3 } };

// A 1.2 m thick tier and its mirror image.
const tiers = (x0, y, x1, extra) => [rect(x0, y, x1, y + 1.2, extra), rect(W - x1, y, W - x0, y + 1.2, extra)];
const timber = (x0, y, x1) => tiers(x0, y, x1, TIMBER);

// Scaffolding behind the timber towers (drawn only): a pole up each side of a column of decks from the floor to
// the top deck, and a brace zigzagging between them from deck to deck. Mirrored.
function scaffold(x0, x1, ys) {
  const out = [], top = Math.min(...ys), w = 0.16;
  const both = (pts) => { out.push({ t: 'poly', pts }, { t: 'poly', pts: pts.map(([x, y]) => [W - x, y]).reverse() }); };
  for (const x of [x0 + 0.5, x1 - 0.5]) both([[x - w, top - 1.6], [x + w, top - 1.6], [x + w, H], [x - w, H]]);
  const levels = [...ys].sort((a, b) => a - b).concat(H);
  for (let i = 0; i + 1 < levels.length; i++) {
    const ya = levels[i] + 1.2, yb = levels[i + 1], l = i % 2 ? x0 + 0.5 : x1 - 0.5, r = i % 2 ? x1 - 0.5 : x0 + 0.5;
    both(l < r ? [[l, ya - 0.14], [l, ya + 0.14], [r, yb + 0.14], [r, yb - 0.14]].reverse() : [[l, ya - 0.14], [l, ya + 0.14], [r, yb + 0.14], [r, yb - 0.14]]);
  }
  return out;
}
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
    // kicker ramps facing the walls: drive up them to reach the wall towers
    tri([24, H], [32, H], [24, H - 4]), tri([176, H], [168, H], [176, H - 4]),
    // mesas: hills in the open floor, sloped on both sides
    { t: 'poly', pts: [[46, H], [53, H - 4], [61, H - 4], [68, H]], ...CONCRETE },
    { t: 'poly', pts: [[132, H], [139, H - 4], [147, H - 4], [154, H]], ...CONCRETE },
    // outer towers: three columns of tiers (wall 8..22, 25..40, 43..56), each tier one jump from its neighbours
    ...timber(8, 63.5, 22), ...timber(0, 45.5, 22), ...timber(3.5, 27.5, 22),
    ...timber(25, 59, 40), ...timber(25, 50, 40), ...timber(25, 41, 40), ...timber(25, 32, 40), ...timber(25, 23, 40),
    ...timber(43, 54.5, 56), ...timber(43, 36.5, 56), ...timber(43, 18.5, 56),
    // inner towers: two columns (61..75, 78..90) beside the furnace
    ...tiers(61, 63.5, 77), ...tiers(61, 54.5, 75), ...tiers(61, 45.5, 75), ...tiers(61, 36.5, 75), ...tiers(61, 27.5, 75),
    ...tiers(79, 59, 90), ...tiers(78, 50, 90), ...tiers(78, 41, 90), ...tiers(78, 32, 90), ...tiers(78, 23, 90),
    // centre: deck over the furnace, top deck over the spinner, perches at the head of the chimney, crown
    rect(92, 63.5, 108, 64.7, PAINTED), rect(92, 45.5, 108, 46.7, PAINTED), rect(93, 18.5, 107, 19.7, PAINTED),
    ...tiers(91, 27.5, 98.25, PAINTED),
    // shafts for wall-jumps: against each wall (up to the wall perch) and the chimney above the top deck
    rect(3.5, 28.7, 5.5, 41.5, DARK), rect(194.5, 28.7, 196.5, 41.5, DARK),
    rect(96.25, 28.7, 98.25, 41.5, DARK), rect(101.75, 28.7, 103.75, 41.5, DARK),
    // hazards
    spikes(92, 108, 0.35), spikes(90.2, 109.8, H + 5),
  ],
  decor: [...scaffold(8, 22, [63.5, 45.5, 27.5]), ...scaffold(25, 40, [59, 50, 41, 32, 23]), ...scaffold(43, 56, [54.5, 36.5, 18.5])],
  decorFinish: { metal: 'galvanised', rust: 0.25, tint: 0x7c858e },
  spawns: mirrored([
    [18, 70], [39, 70], [71, 70], [59, 66],       // floor and mesa tops
    [18, 61.5], [70, 61.5], [36, 57], [85, 57],   // lower tiers
    [51, 52.5], [14, 43.5], [49, 34.5],           // middle tiers
    [14, 25.5],                                   // wall perches
  ]).concat([[104, 61.5], [104, 43.5]]),          // centre decks
  lamps: [
    { x: 100, y: H + 4, color: 0xff6a1a, radius: 26, intensity: 1.6 },    // the furnace
    { x: 20, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 }, { x: 180, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 },
    { x: 62, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 }, { x: 138, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 },
    { x: 100, y: 53.5, color: 0x6fd3ff, radius: 16, intensity: 0.9 }, { x: 100, y: 31, color: 0x6fd3ff, radius: 14, intensity: 0.8 },
    { x: 70, y: 66.5, color: 0xffc070, radius: 12, intensity: 0.8 }, { x: 130, y: 66.5, color: 0xffc070, radius: 12, intensity: 0.8 },
    { x: 15, y: 66.5, color: 0xffc070, radius: 12, intensity: 0.8 }, { x: 185, y: 66.5, color: 0xffc070, radius: 12, intensity: 0.8 },
    { x: 32, y: 45, color: 0xffc070, radius: 14, intensity: 0.8 }, { x: 168, y: 45, color: 0xffc070, radius: 14, intensity: 0.8 },
    { x: 1, y: 36, color: 0x7cffb0, radius: 14, intensity: 0.7 }, { x: 199, y: 36, color: 0x7cffb0, radius: 14, intensity: 0.7 },
  ],
  // Where the server drops replacement crates from.
  crateDrops: mirrored([[15, 4], [34, 4], [49, 4], [70, 10], [12, 52], [84, 46]]).concat([[100, 10], [96, 61]]),
  crateTarget: 52,

  populate(sim) {
    const stack = (x, y, cols, rows, kind = 'crate') => {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols - (r % 2); c++) {
        sim.spawn(kind, { x: x + c * 1.6 + (r % 2) * 0.8, y: y - 0.8 - r * 1.58 });
      }
    };
    // Stacks and barrels come in mirrored pairs.
    const stacks = (x, y, cols, rows, kind) => { stack(x, y, cols, rows, kind); stack(W - x - (cols - 1) * 1.6, y, cols, rows, kind); };
    stacks(10, H, 3, 3); stacks(74, H, 2, 2); stacks(54, H - 4, 2, 2);
    stacks(11, 63.5, 2, 2); stacks(63, 54.5, 2, 2, 'crateSteel'); stacks(27, 41, 2, 2);
    stack(96, 63.5, 3, 2, 'crateSteel'); stack(94, 45.5, 2, 2);
    for (const [x, y] of mirrored([[42, H], [21, 63.5], [65, 63.5], [88.5, 59], [45, 54.5], [20, 45.5], [80, 41], [45, 18.5]])) {
      sim.spawn('barrel', { x, y: y - 0.62 });
    }
    for (const [x, y] of mirrored([[29, 58.7], [30, 31.7]])) sim.spawn('girder', { x, y });
    // A platform ferries across the furnace, lifts run up each wall, and two more ferry between the high tiers.
    sim.spawn('platform', { x: 100, y: 69.5, data: { x: 100, y: 69.5, dx: 6, dy: 0, period: 7 } });
    sim.spawn('platform', { x: 4, y: 65, data: { x: 4, y: 65, dx: 0, dy: 3, period: 8 } });
    sim.spawn('platform', { x: 196, y: 65, data: { x: 196, y: 65, dx: 0, dy: 3, period: 8, phase: 4 } });
    sim.spawn('platform', { x: 66.5, y: 19, data: { x: 66.5, y: 19, dx: 6.5, dy: 0, period: 10 } });
    sim.spawn('platform', { x: 133.5, y: 19, data: { x: 133.5, y: 19, dx: 6.5, dy: 0, period: 10, phase: 5 } });
    sim.spawn('spinner', { x: 100, y: 53.5, data: { w: 1.1 } });
    wreckingBall(sim, 33, 60.2, 6); wreckingBall(sim, 167, 60.2, 6);
    wreckingBall(sim, 49.5, 37.7, 7); wreckingBall(sim, 150.5, 37.7, 7);
  },
};

export const MAPS = { foundry };
export const DEFAULT_MAP = 'foundry';
