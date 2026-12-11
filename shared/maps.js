// Maps. A map is static geometry (`solids`, convex polygons in metres, +y down) that both the server and the
// browser build, plus `populate(sim)`, which the server alone runs to place moving and breakable things.
// `lamps` are light sources for the renderer only.
import { Vec2, RevoluteJoint } from 'planck';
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
}

const W = 120, H = 60;

export const foundry = {
  id: 'foundry',
  name: 'The Foundry',
  bounds: { x0: 0, y0: 0, x1: W, y1: H, killY: H + 5.5 },
  solids: [
    // shell: floor in two halves around the furnace pit, ceiling, walls
    rect(-6, H, 50, H + 8), rect(70, H, W + 6, H + 8),
    rect(-6, -6, W + 6, 0), rect(-6, 0, 0, H), rect(W, 0, W + 6, H),
    // ramps up to the lip of the pit
    tri([37, H], [50, H], [50, H - 4.5]), tri([83, H], [70, H], [70, H - 4.5]),
    // low platforms
    rect(8, 50, 25, 51.2), rect(95, 50, 112, 51.2),
    // mid platforms
    rect(27, 41, 46, 42.2), rect(74, 41, 93, 42.2),
    // centre deck
    rect(51, 32, 69, 33.2),
    // upper platforms
    rect(9, 29, 27, 30.2), rect(93, 29, 111, 30.2),
    rect(31, 19, 45, 20.2), rect(75, 19, 89, 20.2),
    rect(54, 10, 66, 11.2),
    // stepping ledges: every climb is at most ~7 m, so bodies that jump (not just fly) can reach the top
    rect(46, 25, 50.5, 26), rect(69.5, 25, 74, 26),          // centre deck -> upper platforms
    rect(27.5, 24, 31, 25), rect(89, 24, 92.5, 25),          // upper side platforms -> upper platforms
    rect(47, 14.5, 51, 15.5), rect(69, 14.5, 73, 15.5),      // upper platforms -> top deck
    rect(5, 35, 9.5, 36), rect(110.5, 35, 115, 36),          // wall ledges -> upper side platforms
    // wall ledges and a pair of pillars that break up sight lines
    rect(0, 41, 5, 42.2), rect(115, 41, 120, 42.2), rect(0, 17, 6, 18.2), rect(114, 17, 120, 18.2),
    rect(35.2, 42.2, 37.2, 50), rect(82.8, 42.2, 84.8, 50),
    // hazards
    spikes(52, 68, 0.35), spikes(50.2, 69.8, H + 5),
  ],
  spawns: [
    [12, 48], [108, 48], [32, 39], [88, 39], [60, 30], [14, 27], [106, 27], [38, 17], [82, 17], [60, 8],
    [6, 58], [114, 58], [28, 58], [92, 58], [3, 39], [117, 39],
  ],
  lamps: [
    { x: 60, y: H + 4, color: 0xff6a1a, radius: 26, intensity: 1.6 },    // the furnace
    { x: 16, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 }, { x: 104, y: 1.5, color: 0xfff1d0, radius: 22, intensity: 1 },
    { x: 60, y: 12, color: 0x6fd3ff, radius: 16, intensity: 0.9 },
    { x: 31, y: 44, color: 0xffc070, radius: 12, intensity: 0.8 }, { x: 89, y: 44, color: 0xffc070, radius: 12, intensity: 0.8 },
    { x: 1, y: 30, color: 0x7cffb0, radius: 14, intensity: 0.7 }, { x: 119, y: 30, color: 0x7cffb0, radius: 14, intensity: 0.7 },
  ],
  // Where the server drops replacement crates from.
  crateDrops: [[16, 4], [104, 4], [38, 4], [82, 4], [60, 14], [24, 34], [96, 34]],
  crateTarget: 26,

  populate(sim) {
    const stack = (x, y, cols, rows) => {
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols - (r % 2); c++) {
        sim.spawn('crate', { x: x + c * 1.6 + (r % 2) * 0.8, y: y - 0.8 - r * 1.58 });
      }
    };
    stack(18, H, 3, 3); stack(98, H, 3, 3); stack(12, 50, 2, 2); stack(105, 50, 2, 2);
    stack(56, 32, 3, 2);
    for (const [x, y] of [[30, 41], [90, 41], [12, 29], [108, 29], [42, 19], [78, 19], [8, H], [112, H]]) sim.spawn('barrel', { x, y: y - 0.62 });
    sim.spawn('girder', { x: 34, y: 18.7 }); sim.spawn('girder', { x: 86, y: 18.7 });
    // Two platforms ferry across the furnace, and lifts run up each side.
    sim.spawn('platform', { x: 60, y: 57.5, data: { x: 60, y: 57.5, dx: 6, dy: 0, period: 7 } });
    sim.spawn('platform', { x: 60, y: 45, data: { x: 60, y: 45, dx: 0, dy: 6, period: 9, phase: 2 } });
    sim.spawn('platform', { x: 4, y: 52, data: { x: 4, y: 49, dx: 0, dy: 6, period: 8 } });
    sim.spawn('platform', { x: 116, y: 52, data: { x: 116, y: 49, dx: 0, dy: 6, period: 8, phase: 4 } });
    sim.spawn('spinner', { x: 60, y: 22, data: { w: 1.1 } });
    wreckingBall(sim, 18, 30.2, 9);
    wreckingBall(sim, 102, 30.2, 9);
  },
};

export const MAPS = { foundry };
export const DEFAULT_MAP = 'foundry';
