// Spider Monkey (id spiderLegs), drawn: four long arms, two a side, that reach out from the torso, slap a gripping
// hand on whatever map surface is in reach, and snatch a new hold when they are left behind. The upper pair reach up
// and forward, the lower pair down; together they stand the torso SPIDER_FLOOR (public/js/ui/preview-geom.js) over a
// floor. Swinging (shared/parts/bodies/walker.js swing), the two upper arms telescope out to the hold overhead and
// grip it; the sim's 'swing' fx says where and when (swing(ev)). Pure picture: the arms have no bodies and no
// colliders, and nothing in the sim knows about them. They find holds by raycasting the client's local copy of the map.
import { PPM } from './render/metal.js';

// Long, sharply bent limbs, like Noita's Lukki: far longer than the reach they plant within, so the elbows ride
// high over the torso.
const L1 = 1.9, L2 = 2.1;                  // upper arm and forearm, metres (at scale 1)
const HAND = 0.34;                         // wrist to fingertips (the palm plate and its claws)
const REACH = 2.3;                         // how far a shoulder looks for a hold (with the shoulder's offset, the sim's REACH of 2.6 from the torso)
const STRETCH = REACH + HAND;              // a planted hand further than this from its shoulder lets go
const STEP_DIST = 0.9;                     // a planted hand this far from where it would rather be moves
const STEP_T = 0.12;                       // seconds a move takes (less when moving fast)
const FAST = 10;                           // m/s: over this the body is being thrown, and hands snap to holds
const SNAP_T = 0.045;                      // seconds a move takes when thrown
const LIFT = 0.35;                         // how high a move arcs off the surface
const LEAD = 0.14;                         // seconds of the body's velocity a new hold is picked ahead by
const HW = 0.36;                           // shoulders sit this far either side of the torso's centre

// [shoulder x, shoulder y, preferred reach angle] for the right side, screen axes (y down); the left mirrors it.
// 0: upper (up and forward), 1: lower (down).
const RIGHT = [[HW, -0.18, -0.75], [HW, 0.14, 0.85]];
const ARMS = [...RIGHT, ...RIGHT.map(([x, y, a]) => [-x, y, Math.PI - a])];
// Two alternating groups (right upper with left lower, and the other pair), so one hand a side tends to stay down.
const GROUP = [0, 1, 1, 0];
const FRONT = [0, 2];                      // the two upper arms, which reach for a swing's hold
const SWING_DROP = 13;                     // m: a hold further than this from the torso is let go (the sim's SWING_REACH is 11)

// Holds: the map and props (crates, barrels), never a mech or a round.
const FOOTING = (ent) => !!ent.isGround || (!ent.mech && ent.kind?.cat !== 'proj');

const INK = 0x15181d, STEEL = 0x7c8794, DARK = 0x5d6672, PLATE = 0x6c7784, LIT = 0xb3bfcb, SHINE = 0xc9d3dc;

// veilOf(pid): how much of a mech to draw, 0..1 (a cloak: public/js/cloakfx.js); the arms go faint with the hull.
export function createSpiderLegs(scene, client, depth, veilOf = () => 1) {
  const g = scene.add.graphics().setDepth(depth);
  const rigs = new Map();   // pid -> { arms: [{ x, y, planted, step, fx, fy, tx, ty, nx, ny }], vx, vy, px, py }
  const holds = new Map();  // pid -> { x, y, t }: where a swinging monkey's upper arms hold, and since when (s)

  // Where arm i would like its hand right now: the nearest map surface along its reach direction (or, failing that,
  // swung round towards the floor and then further out along it), picked a little ahead of where the body is going.
  function foothold(sim, hx, hy, ang, vx, vy, s) {
    const lx = vx * LEAD, ly = vy * LEAD, R = REACH * s, turn = Math.cos(ang) > 0 ? 1 : -1;
    for (const a of [ang, ang + 0.9 * turn, ang + 1.45 * turn]) {
      const dx = Math.cos(a), dy = Math.sin(a);
      // (as the sim's own reach looks: a grate or a deck is a hold, where to a shot it is air)
      sim.solidRays = true;
      const hit = sim.raycast(hx + lx * 0.5, hy + ly * 0.5, hx + dx * R + lx, hy + dy * R + ly, FOOTING);
      sim.solidRays = false;
      if (hit && Math.hypot(hit.x - hx, hit.y - hy) <= STRETCH * s * 0.97) return hit;
    }
    return null;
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
        rig = { px: cx, py: cy, vx: 0, vy: 0, arms: ARMS.map(() => ({ x: cx, y: cy, planted: false, step: 0, nx: 0, ny: -1 })) };
        rigs.set(pid, rig);
      }
      // The view's velocity, smoothed (views carry only positions).
      if (dt > 0) {
        const k = 1 - Math.exp(-12 * dt);
        rig.vx += ((cx - rig.px) / dt - rig.vx) * k; rig.vy += ((cy - rig.py) / dt - rig.vy) * k;
      }
      // A teleport (a respawn) starts the arms over.
      if (Math.hypot(cx - rig.px, cy - rig.py) > 4) for (const l of rig.arms) { l.x = cx; l.y = cy; l.planted = false; l.step = 0; }
      rig.px = cx; rig.py = cy;
      const veil = veilOf(pid);
      const speed = Math.hypot(rig.vx, rig.vy), thrown = speed > FAST;
      // Thrown, a hand snaps straight to its next hold, flat and fast, and does not wait on the other pair.
      const stepT = thrown ? SNAP_T : STEP_T / (1 + speed * 0.06), lift = thrown ? LIFT * 0.3 : LIFT;
      const stepping = [0, 0];
      rig.arms.forEach((l, i) => { if (l.step > 0) stepping[GROUP[i]]++; });
      const free = (grp) => thrown || stepping[1 - grp] === 0;

      // A hold the swing has let go of, or that it has been carried far from (a lost fx), is dropped.
      const hold = holds.get(pid);
      if (hold && Math.hypot(hold.x - cx, hold.y - cy) > SWING_DROP * s) holds.delete(pid);
      const swingT = holds.has(pid) ? (now - hold.t) : -1;
      rig.arms.forEach((l, i) => {
        const [ox, oy, ang0] = ARMS[i];
        const hx = cx + (ox * ca - oy * sa) * s, hy = cy + (ox * sa + oy * ca) * s, ang = ang0 + (core.a || 0);
        if (swingT >= 0 && FRONT.includes(i)) {
          // Telescoped up to the hold: out over a fifth of a second, the two hands a little apart on it.
          const e = Math.min(1, swingT / 0.18), side = i === FRONT[0] ? 1 : -1;
          const tx = hold.x + side * 0.16 * s, ty = hold.y;
          l.x = hx + (tx - hx) * e; l.y = hy + (ty - hy) * e; l.planted = false; l.step = 0;
          if (veil > 0.01) drawReach(hx, hy, l.x, l.y, cx, cy, s, zoom, veil, e >= 1);
          return;
        }
        const want = foothold(sim, hx, hy, ang, rig.vx, rig.vy, s);
        if (l.step > 0) {
          // Mid-move: follow the newest hold, arcing off the surface.
          if (want) { l.tx = want.x; l.ty = want.y; l.nx = want.nx; l.ny = want.ny; }
          l.step = Math.min(1, l.step + dt / stepT);
          const t = l.step, e = t * t * (3 - 2 * t), arc = Math.sin(Math.PI * t) * lift * s;
          l.x = l.fx + (l.tx - l.fx) * e + l.nx * arc;
          l.y = l.fy + (l.ty - l.fy) * e + l.ny * arc;
          if (t >= 1) { l.step = 0; l.planted = !!want; l.x = l.tx; l.y = l.ty; }
        } else if (l.planted) {
          const far = Math.hypot(l.x - hx, l.y - hy) > STRETCH * s;
          const drift = want && Math.hypot(l.x - want.x, l.y - want.y) > STEP_DIST * s;
          const g0 = GROUP[i];
          if (far || (drift && free(g0))) {
            if (want) {
              l.fx = l.x; l.fy = l.y; l.tx = want.x; l.ty = want.y; l.nx = want.nx; l.ny = want.ny;
              l.step = 1e-6; stepping[g0]++;
            } else l.planted = false;   // nothing to move to: it lets go
          }
        } else if (want && free(GROUP[i])) {
          // A loose hand that finds a hold grabs for it.
          l.fx = l.x; l.fy = l.y; l.tx = want.x; l.ty = want.y; l.nx = want.nx; l.ny = want.ny;
          l.step = 1e-6; stepping[GROUP[i]]++;
        } else {
          // Nothing in reach: the arm hangs loose and trails behind the motion, more the faster it goes.
          const sway = Math.sin(now * 3.8 + i * 1.7) * 0.18;
          const a = ang * 0.45 + (Math.cos(ang) > 0 ? 0.95 : Math.PI - 0.95) * 0.55 + sway;
          let dx = Math.cos(a), dy = Math.sin(a);
          if (speed > 0.5) {
            const w = Math.min(1, speed / 14) * 0.85;
            dx = dx * (1 - w) - (rig.vx / speed) * w; dy = dy * (1 - w) - (rig.vy / speed) * w;
            const n = Math.hypot(dx, dy) || 1; dx /= n; dy /= n;
          }
          const R = REACH * 0.75 * s;
          const k = 1 - Math.exp(-7 * dt);
          l.x += (hx + dx * R - l.x) * k; l.y += (hy + dy * R - l.y) * k;
        }
        if (veil > 0.01) drawArm(hx, hy, l, cx, cy, s, zoom, veil);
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
  // grip: the outer claws spread along the surface and hook back into it; open: they hang half curled.
  function drawHand(wx, wy, ux, uy, s, a, px, grip) {
    const P = PPM * s, tx = -uy, ty = ux, ba = Math.atan2(uy, ux);
    const at = (f, k) => ({ x: wx + ux * f * P + tx * k * P, y: wy + uy * f * P + ty * k * P });
    // Claws first, so the plate's knuckles cover their roots.
    for (const k of [-1, 0, 1]) {
      const b = at(0.2, k * 0.15);
      const mid = k === 0;
      const s1 = (mid && grip ? 0.08 : 0.15) * P, s2 = (mid && grip ? 0.08 : 0.13) * P;
      const a1 = ba + (grip ? k * 1.15 : k * 0.5);
      const a2 = grip ? (mid ? ba + 0.7 : a1 - k * 0.85) : a1 - (mid ? 0.6 : k * 0.6);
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
  function drawArm(hx, hy, l, cx, cy, s, zoom, a = 1) {
    const a1 = L1 * s, a2 = L2 * s;
    // A planted hand lies flat against its surface, palm in; a loose one carries on the forearm's line.
    let wx, wy, ux, uy;
    const planted = l.planted || l.step > 0.6;
    if (planted) {
      const n = Math.hypot(l.nx, l.ny) || 1;
      ux = -l.nx / n; uy = -l.ny / n;
      wx = l.x - ux * HAND * s; wy = l.y - uy * HAND * s;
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
    const kx = pick ? k1x : k2x, ky = pick ? k1y : k2y;
    if (!planted) { const fd = Math.hypot(wx - kx, wy - ky) || 1; ux = (wx - kx) / fd; uy = (wy - ky) / fd; }

    const P = PPM, px = 1 / zoom, S = s * P;
    taper(kx * P, ky * P, wx * P, wy * P, W_FORE[0] * S, W_FORE[1] * S, DARK, a, px);       // forearm
    drawHand(wx * P, wy * P, ux, uy, s, a, px, planted);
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

  return { update, swing, destroy() { g.destroy(); rigs.clear(); holds.clear(); } };
}
