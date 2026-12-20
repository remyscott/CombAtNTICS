// Spider Monkey (id spiderLegs), drawn: four long arms, two a side, that reach out from the torso, slap a gripping
// hand on whatever map surface is in reach, and snatch a new hold when they are left behind. The upper pair reach up
// and forward, the lower pair down; together they stand the torso SPIDER_FLOOR (public/js/ui/preview-geom.js) over a
// floor. Swinging (shared/parts/bodies/walker.js swing), the two upper arms telescope out to the hold overhead and
// grip it; the sim's 'swing' fx says where and when (swing(ev)). Pure picture: the arms have no bodies and no
// colliders, and nothing in the sim knows about them. They find holds by raycasting the client's local copy of the map,
// and grab the background's girders, poles and chains too (shared/holds.js). The four hands move in turn, one or two
// at a time, each gliding well ahead to a new hold while the rest stay planted.
import { PPM } from './render/metal.js';
import { raycastHolds, nearestHold } from '/shared/holds.js';

// Long, sharply bent limbs, like Noita's Lukki: longer than the reach they plant within, so the elbows ride high
// over the torso unless a hold is far out.
const L1 = 1.9, L2 = 2.1;                  // upper arm and forearm, metres (at scale 1)
const HAND = 0.34;                         // wrist to fingertips (the palm plate and its claws)
const REACH = 3.3;                         // how far a shoulder looks for a hold (with the shoulder's offset, the sim's REACH of 3.6 from the torso)
const STRETCH = REACH + HAND + 0.1;        // a planted hand further than this from its shoulder must move, or lets go
const HOLD_AT = 0.85;                      // a planted hand stays until this share of STRETCH from its shoulder...
const SECTOR = 1.13;                       // ...or until it leaves its own sector: ±65° of its home direction (rad),
const SECTOR_OUT = SECTOR + 0.6;           //    with slack, so a trailing hand holds on till it is well behind
const SPACING = 1.2;                       // m: no hand plants this close to another's
const STEP_LO = 0.3, STEP_HI = 0.45;       // seconds a step takes, by how far it goes (down to half when fast)
const GRAB_T = 0.14;                       // seconds a braced hand takes to snap onto a hold that comes in reach
const STEP_GAP = 0.1;                      // seconds between one step starting and the next
const FAST = 10;                           // m/s: over this the body is being thrown, and steps go flat
const LIFT = 0.6;                          // the most a step arcs off the surface
const LEAD = 0.25;                         // seconds of the body's velocity a new hold is picked ahead by
const FLING_DV = 7;                        // m/s: a sudden change of velocity this big is a throw
const FLING_HOLD = 0.08;                   // seconds the planted hands keep hold as the body leaves, so the arms fling
const BRACE = 0.85;                        // a braced (airborne) arm reaches this share of its full length
const HW = 0.36;                           // shoulders sit this far either side of the torso's centre

// [shoulder x, shoulder y, home direction] per arm, screen axes (y down), radians: each arm takes holds only within
// SECTOR of its home, so the four hands stay spread round the body. 0: upper right (−40°), 1: lower right (+50°),
// 2: upper left (−140°), 3: lower left (+130°).
const RAD = Math.PI / 180;
const ARMS = [[HW, -0.18, -40 * RAD], [HW, 0.14, 50 * RAD], [-HW, -0.18, -140 * RAD], [-HW, 0.14, 130 * RAD]];
const FRONT = [0, 2];                      // the two upper arms, which reach for a swing's hold
const SWING_DROP = 13;                     // m: a hold further than this from the torso is let go (the sim's SWING_REACH is 11)

// Holds: the map and props (crates, barrels), never a mech or a round; and the background's girders, poles and
// chains (shared/holds.js).
const FOOTING = (ent) => !!ent.isGround || (!ent.mech && ent.kind?.cat !== 'proj');

const INK = 0x15181d, STEEL = 0x7c8794, DARK = 0x5d6672, PLATE = 0x6c7784, LIT = 0xb3bfcb, SHINE = 0xc9d3dc;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));   // an angle into −π..π

// veilOf(pid): how much of a mech to draw, 0..1 (a cloak: public/js/cloakfx.js); the arms go faint with the hull.
export function createSpiderLegs(scene, client, depth, veilOf = () => 1) {
  const g = scene.add.graphics().setDepth(depth);
  // pid -> { arms: [arm], vx, vy, px, py, clock, last, fling, flung, noGrab }; an arm is { x, y, planted, step, T,
  // fx, fy, tx, ty, nx, ny, decor, lift, land, rx, ry, rvx, rvy } (rx..rvy: a loose arm's springy offset from its shoulder)
  const rigs = new Map();
  const holds = new Map();  // pid -> { x, y, t }: where a swinging monkey's upper arms hold, and since when (s)

  // A background hold hit at (x, y), seen from the shoulder: its "normal" points back at the shoulder, so the hand
  // comes at it from the body's side and wraps round it.
  const decorHit = (x, y, hx, hy) => {
    const d = Math.hypot(hx - x, hy - y) || 1;
    return { x, y, nx: (hx - x) / d, ny: (hy - y) / d, decor: true };
  };

  // Is (x, y) too close to where another of the rig's hands is, or is going?
  function crowded(rig, me, x, y, s) {
    for (const o of rig.arms) {
      if (o === me || !(o.planted || o.step > 0)) continue;
      const ox = o.step > 0 ? o.tx : o.x, oy = o.step > 0 ? o.ty : o.y;
      if (Math.hypot(ox - x, oy - y) < SPACING * s) return true;
    }
    return false;
  }

  // The best hold in arm l's sector: a fan of rays from the shoulder across it (surfaces and background holds, the
  // nearer along each ray), each hit kept only if it is in the sector (seen from the torso), in reach and not crowding
  // another hand. Moving, the one furthest along the travel direction wins, so each step is a long reach out in front
  // (hand over hand); still, the one nearest the home direction.
  function search(sim, rig, l, f, cx, cy, s) {
    const R = REACH * s, speed = Math.hypot(rig.vx, rig.vy), moving = speed > 1.5;
    const tx = moving ? rig.vx / speed : 0, ty = moving ? rig.vy / speed : 0;
    let lx = rig.vx * LEAD, ly = rig.vy * LEAD;
    const ll = Math.hypot(lx, ly), cap = R * 0.6;
    if (ll > cap) { lx *= cap / ll; ly *= cap / ll; }
    const ox = f.hx + lx * 0.5, oy = f.hy + ly * 0.5;
    let best = null, bs = -Infinity;
    const consider = (hit) => {
      if (Math.hypot(hit.x - f.hx, hit.y - f.hy) > STRETCH * s * 0.92) return;
      const off = Math.abs(wrap(Math.atan2(hit.y - cy, hit.x - cx) - f.home));
      if (off > SECTOR || crowded(rig, l, hit.x, hit.y, s)) return;
      const sc = moving ? (hit.x - cx) * tx + (hit.y - cy) * ty - off * 0.3 : -off;
      if (sc > bs) { bs = sc; best = hit; }
    };
    for (let k = -3; k <= 3; k++) {
      const a = f.home + (k / 3) * SECTOR, ex = f.hx + Math.cos(a) * R + lx, ey = f.hy + Math.sin(a) * R + ly;
      // (as the sim's own reach looks: a grate or a deck is a hold, where to a shot it is air)
      sim.solidRays = true;
      let hit = sim.raycast(ox, oy, ex, ey, FOOTING);
      sim.solidRays = false;
      const bar = sim.map ? raycastHolds(sim.map, ox, oy, ex, ey) : null;
      if (bar && (!hit || Math.hypot(bar.x - ox, bar.y - oy) < Math.hypot(hit.x - ox, hit.y - oy))) hit = decorHit(bar.x, bar.y, f.hx, f.hy);
      if (hit) consider(hit);
    }
    if (!best && sim.map) {
      const near = nearestHold(sim.map, f.hx + Math.cos(f.home) * R * 0.55, f.hy + Math.sin(f.home) * R * 0.55, R * 0.55);
      if (near) consider(decorHit(near.x, near.y, f.hx, f.hy));
    }
    return best;
  }

  // Start hand l swinging to hold w: slow out of the old hold, firm onto the new one.
  function start(rig, l, w, s, grab) {
    const speed = Math.hypot(rig.vx, rig.vy), d = Math.hypot(w.x - l.x, w.y - l.y), k = Math.min(1, d / (REACH * s));
    l.fx = l.x; l.fy = l.y; l.tx = w.x; l.ty = w.y; l.nx = w.nx; l.ny = w.ny; l.decor = !!w.decor;
    l.T = grab ? GRAB_T + 0.06 * k : (STEP_LO + (STEP_HI - STEP_LO) * k) * (speed > 4 ? Math.max(0.5, 4 / speed) : 1);
    l.lift = grab || speed > FAST ? 0 : Math.min(LIFT, d * 0.2) * s;
    l.step = 1e-6; l.planted = false;
    if (!grab) rig.last = rig.clock;
  }

  // Hand l lets go: from here it is a loose arm, springing from where it was (flung back as the body goes on).
  function loosen(rig, l, hx, hy) {
    l.planted = false; l.step = 0;
    l.rx = l.x - hx; l.ry = l.y - hy;
    const v = Math.hypot(rig.vx, rig.vy), k = v > 15 ? 15 / v : 1;
    l.rvx = -rig.vx * k; l.rvy = -rig.vy * k;
  }

  function update(dt) {
    g.clear();
    const sim = client.sim;
    if (!sim) { rigs.clear(); return; }
    dt = Math.min(dt, 0.05);
    const zoom = scene.cameras.main.zoom;
    const now = performance.now() / 1000;
    const seen = new Set();
    for (const [pid, m] of client.mechs) {
      if (m.loadout?.body !== 'spiderLegs') continue;
      const core = client.views.get(m.core);
      if (!core?.ready || core.hidden) continue;
      seen.add(pid);
      const s = core.scale || 1, cx = core.x, cy = core.y, ca = Math.cos(core.a || 0), sa = Math.sin(core.a || 0);
      let rig = rigs.get(pid);
      if (!rig) {
        rig = { px: cx, py: cy, vx: 0, vy: 0, clock: 0, last: -1, fling: -9, flung: true, noGrab: 0,
          arms: ARMS.map(() => ({ x: cx, y: cy, planted: false, step: 0, nx: 0, ny: -1, land: -9, rx: 0, ry: 0, rvx: 0, rvy: 0 })) };
        rigs.set(pid, rig);
      }
      rig.clock += dt;
      const clock = rig.clock;
      // The view's velocity, smoothed (views carry only positions); a sudden gain in it is a throw (a sudden stop, an
      // impact, is not).
      if (dt > 0) {
        const rvx = (cx - rig.px) / dt, rvy = (cy - rig.py) / dt;
        if (Math.hypot(rvx - rig.vx, rvy - rig.vy) > FLING_DV && Math.hypot(rvx, rvy) > Math.hypot(rig.vx, rig.vy) + 4 && clock - rig.fling > 0.4 && rig.arms.some((l) => l.planted)) {
          rig.fling = clock; rig.flung = false;
        }
        const k = 1 - Math.exp(-12 * dt);
        rig.vx += (rvx - rig.vx) * k; rig.vy += (rvy - rig.vy) * k;
      }
      // A teleport (a respawn) starts the arms over.
      if (Math.hypot(cx - rig.px, cy - rig.py) > 4) for (const l of rig.arms) { l.x = cx; l.y = cy; l.planted = false; l.step = 0; l.rx = l.ry = l.rvx = l.rvy = 0; }
      rig.px = cx; rig.py = cy;
      const veil = veilOf(pid);
      const speed = Math.hypot(rig.vx, rig.vy);
      // The sectors lean a little toward the way the body is going.
      const lean = Math.min(1, speed / 8) * 0.3 * Math.sign(rig.vx);
      const travel = Math.atan2(rig.vy, rig.vx), tw = Math.min(1, speed / 6);

      // A hold the swing has let go of, or that it has been carried far from (a lost fx), is dropped.
      const hold = holds.get(pid);
      if (hold && Math.hypot(hold.x - cx, hold.y - cy) > SWING_DROP * s) holds.delete(pid);
      const swingT = holds.has(pid) ? (now - hold.t) : -1;

      // A throw: the planted hands keep hold a moment as the body leaves (the arms stretch out and fling), then let go,
      // and nothing grabs again for a fifth of a second.
      const flinging = clock - rig.fling < FLING_HOLD;
      const info = rig.arms.map((l, i) => {
        const [ox, oy, home0] = ARMS[i];
        const hx = cx + (ox * ca - oy * sa) * s, hy = cy + (ox * sa + oy * ca) * s, home = home0 + (core.a || 0) + lean;
        return { hx, hy, home, swing: swingT >= 0 && FRONT.includes(i) };
      });
      if (!flinging && !rig.flung) {
        rig.flung = true; rig.noGrab = clock + 0.2;
        rig.arms.forEach((l, i) => { if (l.planted || l.step > 0) loosen(rig, l, info[i].hx, info[i].hy); });
      }

      // 1. Steps under way.
      rig.arms.forEach((l, i) => {
        if (info[i].swing || !(l.step > 0)) return;
        l.step = Math.min(1, l.step + dt / l.T);
        const t = l.step, e = t * t * (1.5 - 0.5 * t), arc = Math.sin(Math.PI * t) * l.lift;
        l.x = l.fx + (l.tx - l.fx) * e + l.nx * arc;
        l.y = l.fy + (l.ty - l.fy) * e + l.ny * arc;
        if (t >= 1) { l.step = 0; l.planted = true; l.x = l.tx; l.y = l.ty; l.land = clock; }
      });

      // 2. New steps. A planted hand stays exactly where it is until it is nearly at full stretch or out of its
      // sector; then the most urgent goes, one at a time (two when fast), a beat apart, to the furthest hold ahead in
      // its own sector. A loose (braced) hand that finds a hold in its sector snaps onto it.
      if (!flinging) {
        let busy = rig.arms.filter((l) => l.step > 0).length;
        const cap = speed > 6 ? 2 : 1, grabCap = rig.arms.some((l) => l.planted) ? cap : 2;
        const queue = [];
        rig.arms.forEach((l, i) => {
          const f = info[i];
          if (f.swing || l.step > 0) return;
          if (l.planted) {
            const dS = Math.hypot(l.x - f.hx, l.y - f.hy);
            const out = Math.abs(wrap(Math.atan2(l.y - cy, l.x - cx) - f.home)) > SECTOR_OUT;
            if (dS > STRETCH * s) {
              const w = busy < 2 ? search(sim, rig, l, f, cx, cy, s) : null;   // (never three moving at once)
              if (w) { start(rig, l, w, s, false); busy++; } else loosen(rig, l, f.hx, f.hy);
              return;
            }
            const u = Math.max(dS / (HOLD_AT * STRETCH * s), out ? 1.1 : 0);
            if (u >= 1) queue.push([u, i]);
          } else if (clock >= rig.noGrab && busy < grabCap) {
            const w = search(sim, rig, l, f, cx, cy, s);
            if (w) { start(rig, l, w, s, true); busy++; }
          }
        });
        queue.sort((a, b) => b[0] - a[0]);
        for (const [, i] of queue) {
          if (busy >= cap || clock - rig.last < STEP_GAP) break;
          const w = search(sim, rig, rig.arms[i], info[i], cx, cy, s);
          if (w) { start(rig, rig.arms[i], w, s, false); busy++; }
        }
      }

      // 3. Loose arms brace; then everything is drawn.
      rig.arms.forEach((l, i) => {
        const { hx, hy, home, swing: sw } = info[i];
        if (sw) {
          // Telescoped up to the hold: out over a fifth of a second, the two hands a little apart on it.
          const e = Math.min(1, swingT / 0.18), side = i === FRONT[0] ? 1 : -1;
          const tx = hold.x + side * 0.16 * s, ty = hold.y;
          l.x = hx + (tx - hx) * e; l.y = hy + (ty - hy) * e; l.planted = false; l.step = 0;
          l.rx = l.x - hx; l.ry = l.y - hy; l.rvx = l.rvy = 0;
          if (veil > 0.01) drawReach(hx, hy, l.x, l.y, cx, cy, s, zoom, veil, e >= 1);
          return;
        }
        if (!l.planted && l.step === 0) {
          // Nothing in reach: splayed out in its home direction, nearly straight, leaning toward the way it is going
          // so the hands lead into the landing; sprung there from wherever it was.
          const a = home + Math.max(-0.45, Math.min(0.45, wrap(travel - home))) * tw;
          const R = BRACE * (L1 + L2) * s, tx = Math.cos(a) * R, ty = Math.sin(a) * R;
          const W = 2 * Math.PI / 0.3, kS = W * W, kD = 2 * 0.55 * W;
          l.rvx += (kS * (tx - l.rx) - kD * l.rvx) * dt; l.rvy += (kS * (ty - l.ry) - kD * l.rvy) * dt;
          l.rx += l.rvx * dt; l.ry += l.rvy * dt;
          l.x = hx + l.rx; l.y = hy + l.ry;
        }
        if (veil > 0.01) {
          // Just landed: the hand settles on a short spring and the elbow sags under the load, then recovers.
          const tau = clock - l.land, n = Math.hypot(l.nx, l.ny) || 1;
          const settle = l.planted && tau < 0.25 ? 0.09 * s * Math.exp(-tau * 16) * Math.sin(tau * 45) : 0;
          const sag = l.planted && tau < 0.15 ? Math.sin(Math.PI * tau / 0.15) * 0.16 * s : 0;
          drawArm(hx, hy, l, cx, cy, s, zoom, veil, sag, (l.nx / n) * settle, (l.ny / n) * settle);
        }
      });
    }
    for (const pid of rigs.keys()) if (!seen.has(pid)) rigs.delete(pid);
  }

  // Sizes in metres (times the build's size): upper arm and forearm widths at each end, joints, the hand.
  const W_UPPER = [0.38, 0.22], W_FORE = [0.22, 0.13], R_SHOULDER = 0.3, R_ELBOW = 0.18, R_WRIST = 0.13;

  // A tapered armour plate from (x0, y0) to (x1, y1), in pixels, w0 and w1 its full widths: an inked outline, the
  // metal, a lit edge along the side facing up (the light is overhead) and a shadowed one under it.
  function taper(x0, y0, x1, y1, w0, w1, c, a, px) {
    const d = Math.hypot(x1 - x0, y1 - y0) || 1e-4;
    let nx = -(y1 - y0) / d, ny = (x1 - x0) / d;
    if (ny > 0) { nx = -nx; ny = -ny; }   // n: the upper side
    const quad = (h0, h1, o0 = 0, o1 = 0) => [
      { x: x0 + nx * (h0 + o0), y: y0 + ny * (h0 + o0) }, { x: x1 + nx * (h1 + o1), y: y1 + ny * (h1 + o1) },
      { x: x1 - nx * (h1 - o1), y: y1 - ny * (h1 - o1) }, { x: x0 - nx * (h0 - o0), y: y0 - ny * (h0 - o0) },
    ];
    g.fillStyle(INK, a).fillPoints(quad(w0 / 2 + px, w1 / 2 + px), true);
    g.fillStyle(c, a).fillPoints(quad(w0 * 0.4, w1 * 0.4), true);
    // Lit and shadowed edges: thin strips inside the outline.
    g.fillStyle(SHINE, a * 0.75).fillPoints(quad(w0 * 0.08, w1 * 0.08, w0 * 0.3, w1 * 0.3), true);
    g.fillStyle(INK, a * 0.35).fillPoints(quad(w0 * 0.1, w1 * 0.1, -w0 * 0.28, -w1 * 0.28), true);
  }

  // A pin joint: an inked hub, a steel boss and a lit pin.
  function joint(x, y, r, a, px) {
    g.fillStyle(INK, a).fillCircle(x, y, r + px);
    g.fillStyle(STEEL, a).fillCircle(x, y, r * 0.78);
    g.fillStyle(INK, a * 0.6).fillCircle(x, y, r * 0.38);
    g.fillStyle(SHINE, a).fillCircle(x - r * 0.12, y - r * 0.12, r * 0.2);
  }

  // The shoulder: a round pauldron over the joint, lit on top, a rim of rivets.
  function pauldron(x, y, r, a, px) {
    g.fillStyle(INK, a).fillCircle(x, y, r + px * 1.5);
    g.fillStyle(PLATE, a).fillCircle(x, y, r * 0.86);
    g.fillStyle(LIT, a * 0.85);
    g.slice(x, y, r * 0.86, Math.PI * 1.08, Math.PI * 1.92, false); g.fillPath();
    g.fillStyle(PLATE, a).fillCircle(x, y + r * 0.12, r * 0.62);
    for (let i = 0; i < 5; i++) {
      const t = Math.PI * (1.15 + i * 0.175);
      g.fillStyle(INK, a).fillCircle(x + Math.cos(t) * r * 0.72, y + Math.sin(t) * r * 0.72, r * 0.09);
    }
    g.fillStyle(INK, a).fillCircle(x, y + r * 0.12, r * 0.3);
    g.fillStyle(SHINE, a).fillCircle(x - r * 0.06, y + r * 0.06, r * 0.12);
  }

  // The hand, in pixels: a palm plate from the wrist W along u, and three thick hooked claws off its knuckles.
  // grip true: the outer claws spread along the surface and hook back into it; 'wrap': all three curl tight round a
  // background girder or pole (the plate's front edge on it); false: they hang half curled.
  function drawHand(wx, wy, ux, uy, s, a, px, grip) {
    const P = PPM * s, tx = -uy, ty = ux, ba = Math.atan2(uy, ux);
    const at = (f, k) => ({ x: wx + ux * f * P + tx * k * P, y: wy + uy * f * P + ty * k * P });
    // Claws first, so the plate's knuckles cover their roots.
    for (const k of [-1, 0, 1]) {
      const b = at(0.2, k * 0.15);
      const mid = k === 0;
      const wrap = grip === 'wrap', flat = grip && !wrap;
      const s1 = (mid && flat ? 0.08 : 0.15) * P, s2 = (mid && flat ? 0.08 : 0.13) * P;
      const a1 = ba + (wrap ? k * 0.45 : flat ? k * 1.15 : k * 0.5);
      const a2 = wrap ? (mid ? ba + 1.9 : a1 - k * 1.9) : flat ? (mid ? ba + 0.7 : a1 - k * 0.85) : a1 - (mid ? 0.6 : k * 0.6);
      const m = { x: b.x + Math.cos(a1) * s1, y: b.y + Math.sin(a1) * s1 };
      const e = { x: m.x + Math.cos(a2) * s2, y: m.y + Math.sin(a2) * s2 };
      taper(b.x, b.y, m.x, m.y, 0.12 * P, 0.1 * P, STEEL, a, px);
      taper(m.x, m.y, e.x, e.y, 0.1 * P, 0.025 * P, LIT, a, px);
      g.fillStyle(INK, a).fillCircle(m.x, m.y, 0.055 * P + px);
      g.fillStyle(DARK, a).fillCircle(m.x, m.y, 0.03 * P);
    }
    // The palm plate: narrow at the wrist, wide across the knuckles, a bevelled rim.
    g.fillStyle(INK, a).fillPoints([at(-0.03, -0.14), at(-0.03, 0.14), at(0.24, 0.23), at(0.24, -0.23)], true);
    g.fillStyle(PLATE, a).fillPoints([at(0, -0.11), at(0, 0.11), at(0.21, 0.19), at(0.21, -0.19)], true);
    g.fillStyle(LIT, a * 0.55).fillPoints([at(0.02, -0.09), at(0.02, 0.09), at(0.08, 0.12), at(0.08, -0.12)], true);
    // Etched knuckle line, and a rivet each side.
    const k0 = at(0.17, -0.17), k1 = at(0.17, 0.17);
    g.lineStyle(Math.max(1, 0.025 * P), INK, a * 0.8).lineBetween(k0.x, k0.y, k1.x, k1.y);
    for (const k of [-1, 1]) { const r = at(0.11, k * 0.1); g.fillStyle(SHINE, a).fillCircle(r.x, r.y, 0.022 * P); }
  }

  // An upper arm telescoped out to a hold: the upper arm as usual, then the forearm run out in three nested sleeves
  // (each thinner, a collar at each joint) to a hand clamped on the hold.
  function drawReach(hx, hy, fx, fy, cx, cy, s, zoom, a, gripped) {
    const P = PPM, px = 1 / zoom, S = s * P;
    const d = Math.hypot(fx - hx, fy - hy) || 1e-4, ux = (fx - hx) / d, uy = (fy - hy) / d;
    // The elbow: the upper arm points at the hold, turned a little out from the body.
    const out = Math.sign((hx - cx) * -uy + (hy - cy) * ux) || 1, t = Math.min(L1 * s, d * 0.4), tw = 0.35 * out;
    const kx = hx + (ux * Math.cos(tw) - uy * Math.sin(tw)) * t, ky = hy + (ux * Math.sin(tw) + uy * Math.cos(tw)) * t;
    // The wrist sits a hand short of the hold.
    const wx = fx - ux * HAND * s, wy = fy - uy * HAND * s, sx = wx - kx, sy = wy - ky;
    taper(hx * P, hy * P, kx * P, ky * P, W_UPPER[0] * S, W_UPPER[1] * S, STEEL, a, px);
    const SLEEVES = [[0, 0.42, 0.22, 0.19, PLATE], [0.42, 0.76, 0.18, 0.16, 0x8a96a3], [0.76, 1, 0.15, 0.13, 0xa9b5c1]];
    for (const [t0, t1, w0, w1, c] of SLEEVES) {
      const x0 = (kx + sx * t0) * P, y0 = (ky + sy * t0) * P, x1 = (kx + sx * t1) * P, y1 = (ky + sy * t1) * P;
      taper(x0, y0, x1, y1, w0 * S, w1 * S, c, a, px);
      g.fillStyle(INK, a).fillCircle(x0, y0, w0 * 0.62 * S + px);   // the collar
      g.fillStyle(SHINE, a * 0.8).fillCircle(x0, y0, w0 * 0.25 * S);
    }
    drawHand(wx * P, wy * P, ux, uy, s, a, px, gripped);
    joint(wx * P, wy * P, R_WRIST * S, a, px);
    joint(kx * P, ky * P, R_ELBOW * S, a, px);
    pauldron(hx * P, hy * P, R_SHOULDER * S, a, px);
  }

  // Two-bone IK to the wrist. The limbs are much longer than the hold is far, so the elbow folds up in a sharp, high
  // angle, a Lukki's knee.
  // sag: metres the elbow drops (taking load); (dx, dy): the hand's settle off its hold, metres.
  function drawArm(hx, hy, l0, cx, cy, s, zoom, a = 1, sag = 0, dx0 = 0, dy0 = 0) {
    const l = dx0 || dy0 ? { ...l0, x: l0.x + dx0, y: l0.y + dy0 } : l0;
    const a1 = L1 * s, a2 = L2 * s;
    // A planted hand lies flat against its surface, palm in; a loose one carries on the forearm's line.
    let wx, wy, ux, uy;
    const planted = l.planted || l.step > 0.6;
    if (planted) {
      const n = Math.hypot(l.nx, l.ny) || 1;
      ux = -l.nx / n; uy = -l.ny / n;
      // (on a background hold the plate stops at it and the claws close over it)
      const back = (l.decor ? 0.22 : HAND) * s;
      wx = l.x - ux * back; wy = l.y - uy * back;
    } else {
      wx = l.x; wy = l.y;
    }
    let dx = wx - hx, dy = wy - hy, d = Math.hypot(dx, dy) || 1e-4;
    if (d > a1 + a2 - 1e-3) { const k = (a1 + a2 - 1e-3) / d; dx *= k; dy *= k; wx = hx + dx; wy = hy + dy; d = a1 + a2 - 1e-3; }
    const phi = Math.atan2(dy, dx);
    const bend = Math.acos(Math.max(-1, Math.min(1, (a1 * a1 + d * d - a2 * a2) / (2 * a1 * d))));
    // The elbow rises away from the surface the hand is on (on a ceiling it hangs below), leaning outward; a loose
    // arm's elbow rides up.
    const out = Math.sign(hx - cx) || 1;
    const ox = (planted ? -ux : 0) + out * 0.35, oy = planted ? -uy : -1;
    const k1x = hx + Math.cos(phi + bend) * a1, k1y = hy + Math.sin(phi + bend) * a1;
    const k2x = hx + Math.cos(phi - bend) * a1, k2y = hy + Math.sin(phi - bend) * a1;
    const pick = (k1x - hx) * ox + (k1y - hy) * oy >= (k2x - hx) * ox + (k2y - hy) * oy;
    const kx = pick ? k1x : k2x, ky = (pick ? k1y : k2y) + sag;
    if (!planted) { const fd = Math.hypot(wx - kx, wy - ky) || 1; ux = (wx - kx) / fd; uy = (wy - ky) / fd; }

    const P = PPM, px = 1 / zoom, S = s * P;
    taper(kx * P, ky * P, wx * P, wy * P, W_FORE[0] * S, W_FORE[1] * S, DARK, a, px);       // forearm
    drawHand(wx * P, wy * P, ux, uy, s, a, px, planted && (l.decor ? 'wrap' : true));
    joint(wx * P, wy * P, R_WRIST * S, a, px);
    taper(hx * P, hy * P, kx * P, ky * P, W_UPPER[0] * S, W_UPPER[1] * S, STEEL, a, px);   // upper arm, over it
    joint(kx * P, ky * P, R_ELBOW * S, a, px);
    pauldron(hx * P, hy * P, R_SHOULDER * S, a, px);
  }

  // The sim's 'swing' fx: { pid, x, y } a hold taken, { pid, off } let go.
  function swing(ev) {
    if (ev.off) holds.delete(ev.pid);
    else holds.set(ev.pid, { x: ev.x, y: ev.y, t: performance.now() / 1000 });
  }

  // A throw the sim announced (fx 'jump' with k 2, { pid }): as a sudden velocity change would, the planted hands
  // hold a moment, fling, and let go.
  function fling(ev) {
    const rig = rigs.get(ev.pid);
    if (rig && rig.clock - rig.fling > 0.15) { rig.fling = rig.clock; rig.flung = false; }
  }

  return { update, swing, fling, destroy() { g.destroy(); rigs.clear(); holds.clear(); } };
}
