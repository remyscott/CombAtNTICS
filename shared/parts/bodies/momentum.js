// Ground momentum: the rules every body that runs or drives on the ground (walkers, Spider Legs, rovers) shares, so
// speed a pilot gathers (a dash, a slope, a fling, a slide) is kept, and a run held long enough gathers more.
//
//   Carry   Moving faster than its own top speed the way its key is held, a body is not braked back to it: the
//           extra bleeds off at CARRY_DECAY m/s² (Momentum: CARRY_DECAY_MOD). No key, or the other way, brakes as
//           before. Its own drive never pushes it past SPEED_CAP; gravity and blasts may.
//   Stride  Held at (nearly) its top speed on the ground, a body's top speed climbs over STRIDE_TICKS to BUILD times
//           its base (Momentum: BUILD_MOD). Kept in the air, so a hop or a fling keeps it; lost quickly when the key
//           is let go or the body is stopped, at once when it turns round. A walker's stride is one var of its v, a
//           rover's likewise.
//   Ram     Colliding at more than RAM_FROM m/s, a ground body's hits deal ramK(speed) times as much (contactDealt).
//   Planted On the ground (a spider clinging counts) a mech's weapons kick it PLANTED_RECOIL as hard (Part.kick) and
//           it takes PLANTED_TAKEN of the damage (the body's damageScale). The body sets mech.planted every step,
//           before the weapons step.
import { sec } from '../../constants.js';

export const CARRY_DECAY = 3, CARRY_DECAY_MOD = 0.8;     // m/s²
export const BUILD = 1.15, BUILD_MOD = 1.35;             // top speed at full stride, times the base
export const STRIDE_TICKS = sec(1.5);                     // ticks at top speed to full stride
const STRIDE_NEAR = 0.9;                                  // the share of the current top speed that counts as at it
const STRIDE_LOSS = 4;                                    // stride ticks lost a tick when it is not held
export const SPEED_CAP = 34;                              // m/s
export const RAM_FROM = 11, RAM_PER = 0.08, RAM_MAX = 2.5;
export const PLANTED_RECOIL = 0.5, PLANTED_TAKEN = 0.9;

export const MOMENTUM_MOD = {
  id: 'momentum', name: 'Momentum', cost: 1,
  desc: `Speed you gather is kept almost whole, and holding top speed builds it to ${Math.round((BUILD_MOD - 1) * 100)}% over your base instead of ${Math.round((BUILD - 1) * 100)}%.`,
};

// The numbers for a body, by whether it has the Momentum mod.
export const carryOf = (mod) => (mod ? CARRY_DECAY_MOD : CARRY_DECAY);
export const buildOf = (mod) => (mod ? BUILD_MOD : BUILD);

// Top speed at a stride (ticks, 0..STRIDE_TICKS): base times 1..build.
export const strideTop = (base, stride, build) => base * (1 + (build - 1) * Math.min(1, stride / STRIDE_TICKS));

// The next stride. `ground`: on its feet or wheels; `dir`: the key held (-1, 0, 1); `along`: its speed that way over
// what it stands on (m/s); `top`: its top speed now; `base`: with no stride.
export function nextStride(stride, ground, dir, along, top, base) {
  if (dir && along < 0) return 0;   // turned round
  if (!dir || along < base * 0.5) return Math.max(0, stride - STRIDE_LOSS);
  if (!ground) return stride;
  return along >= top * STRIDE_NEAR ? Math.min(STRIDE_TICKS, stride + 1) : stride;
}

// The acceleration (m/s², signed) a body over its top speed the way its key is held takes instead of being braked
// down: `along` its speed that way, `top` its top speed. null when it is not over it (drive as usual).
export function carry(dir, along, top, decay) {
  if (!dir || along <= top) return null;
  return -dir * Math.min(decay, (along - top) * 60);
}

// What a ground body's collisions deal at `speed` m/s, times.
export const ramK = (speed) => (speed <= RAM_FROM ? 1 : Math.min(RAM_MAX, 1 + (speed - RAM_FROM) * RAM_PER));
