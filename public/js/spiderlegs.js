// Spider Legs, drawn: eight long jointed legs that reach out from the torso, plant their tips on whatever map
// surface is in reach, and step when they are left behind. Pure picture: the legs have no bodies and no colliders,
// and nothing in the sim knows about them. They find footing by raycasting the client's local copy of the map.
import { PPM } from './render/metal.js';

const L1 = 1.5, L2 = 1.6;                  // thigh and shin, metres (at scale 1)
const REACH = (L1 + L2) * 0.93;            // how far a hip looks for footing
const STRETCH = (L1 + L2) * 1.02;          // a planted tip further than this from its hip lets go and steps
const STEP_DIST = 1.0;                     // a planted tip this far from where it would rather be steps
const STEP_T = 0.13;                       // seconds a step takes (less when moving fast)
const LIFT = 0.4;                          // how high a step arcs off the surface
const LEAD = 0.14;                         // seconds of the body's velocity a new foothold is picked ahead by
const HW = 0.36;                           // hips sit this far either side of the torso's centre

// [hip x, hip y, preferred reach angle] for the right side, screen axes (y down); the left mirrors it.
const RIGHT = [
  [HW, -0.22, -1.05], [HW, -0.07, -0.35], [HW, 0.08, 0.42], [HW, 0.22, 1.15],
];
const LEGS = [...RIGHT, ...RIGHT.map(([x, y, a]) => [-x, y, Math.PI - a])];
// Two alternating groups, so at least half the legs are always down.
const GROUP = [0, 1, 0, 1, 1, 0, 1, 0];

// Footing: the map and props (crates, barrels), never a mech or a round.
const FOOTING = (ent) => !!ent.isGround || (!ent.mech && ent.kind?.cat !== 'proj');

// veilOf(pid): how much of a mech to draw, 0..1 (a cloak: public/js/cloakfx.js); the legs go faint with the hull.
export function createSpiderLegs(scene, client, depth, veilOf = () => 1) {
  const g = scene.add.graphics().setDepth(depth);
  const rigs = new Map();   // pid -> { legs: [{ x, y, planted, step, fx, fy, tx, ty, nx, ny }], vx, vy, px, py }

  // Where leg i would like to stand right now: the nearest map surface along its reach direction (or, failing
  // that, swung down towards the floor), picked a little ahead of where the body is going.
  function foothold(sim, hx, hy, ang, vx, vy, s) {
    const lx = vx * LEAD, ly = vy * LEAD, R = REACH * s;
    for (const a of [ang, ang + (Math.cos(ang) > 0 ? 0.9 : -0.9)]) {
      const dx = Math.cos(a), dy = Math.sin(a);
      // (as the sim's own legs look: a grate or a deck is footing, where to a shot it is air)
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
    const seen = new Set();
    for (const [pid, m] of client.mechs) {
      if (m.loadout?.body !== 'spiderLegs') continue;
      const core = client.views.get(m.core);
      if (!core?.ready || core.hidden) continue;
      seen.add(pid);
      const s = core.scale || 1, cx = core.x, cy = core.y, ca = Math.cos(core.a || 0), sa = Math.sin(core.a || 0);
      let rig = rigs.get(pid);
      if (!rig) {
        rig = { px: cx, py: cy, vx: 0, vy: 0, legs: LEGS.map(() => ({ x: cx, y: cy, planted: false, step: 0 })) };
        rigs.set(pid, rig);
      }
      // The view's velocity, smoothed (views carry only positions).
      if (dt > 0) {
        const k = 1 - Math.exp(-12 * dt);
        rig.vx += ((cx - rig.px) / dt - rig.vx) * k; rig.vy += ((cy - rig.py) / dt - rig.vy) * k;
      }
      // A teleport (a respawn) starts the legs over.
      if (Math.hypot(cx - rig.px, cy - rig.py) > 4) for (const l of rig.legs) { l.x = cx; l.y = cy; l.planted = false; l.step = 0; }
      rig.px = cx; rig.py = cy;
      const veil = veilOf(pid);
      const speed = Math.hypot(rig.vx, rig.vy), stepT = STEP_T / (1 + speed * 0.06);
      const stepping = [0, 0];
      for (const l of rig.legs) if (l.step > 0) stepping[GROUP[rig.legs.indexOf(l)]]++;

      rig.legs.forEach((l, i) => {
        const [ox, oy, ang0] = LEGS[i];
        const hx = cx + (ox * ca - oy * sa) * s, hy = cy + (ox * sa + oy * ca) * s, ang = ang0 + (core.a || 0);
        const want = foothold(sim, hx, hy, ang, rig.vx, rig.vy, s);
        if (l.step > 0) {
          // Mid-step: follow the newest foothold, arcing off the surface.
          if (want) { l.tx = want.x; l.ty = want.y; l.nx = want.nx; l.ny = want.ny; }
          l.step = Math.min(1, l.step + dt / stepT);
          const t = l.step, e = t * t * (3 - 2 * t), arc = Math.sin(Math.PI * t) * LIFT * s;
          l.x = l.fx + (l.tx - l.fx) * e + l.nx * arc;
          l.y = l.fy + (l.ty - l.fy) * e + l.ny * arc;
          if (t >= 1) { l.step = 0; l.planted = !!want; l.x = l.tx; l.y = l.ty; }
        } else if (l.planted) {
          const far = Math.hypot(l.x - hx, l.y - hy) > STRETCH * s;
          const drift = want && Math.hypot(l.x - want.x, l.y - want.y) > STEP_DIST * s;
          const g0 = GROUP[i];
          if (far || (drift && stepping[1 - g0] === 0)) {
            if (want) {
              l.fx = l.x; l.fy = l.y; l.tx = want.x; l.ty = want.y; l.nx = want.nx; l.ny = want.ny;
              l.step = 1e-6; stepping[g0]++;
            } else l.planted = false;   // nothing to step to: it lets go
          }
        } else if (want && stepping[1 - GROUP[i]] === 0) {
          // A hanging leg that finds footing reaches for it.
          l.fx = l.x; l.fy = l.y; l.tx = want.x; l.ty = want.y; l.nx = want.nx; l.ny = want.ny;
          l.step = 1e-6; stepping[GROUP[i]]++;
        } else {
          // Nothing in reach: the leg hangs loose, trailing the motion and swaying a little.
          const sway = Math.sin(performance.now() / 260 + i * 1.7) * 0.18;
          const a = ang * 0.45 + (Math.cos(ang) > 0 ? 0.95 : Math.PI - 0.95) * 0.55 + sway;
          const R = (L1 + L2) * 0.62 * s;
          const tx = hx + Math.cos(a) * R - rig.vx * 0.05, ty = hy + Math.sin(a) * R - rig.vy * 0.05;
          const k = 1 - Math.exp(-10 * dt);
          l.x += (tx - l.x) * k; l.y += (ty - l.y) * k;
        }
        if (veil > 0.01) drawLeg(hx, hy, l.x, l.y, cx, cy, s, zoom, veil);
      });
    }
    for (const pid of rigs.keys()) if (!seen.has(pid)) rigs.delete(pid);
  }

  // Two-bone IK. The knee bends away from the body and up, high over the tip, the way a harvestman's does.
  function drawLeg(hx, hy, fx, fy, cx, cy, s, zoom, a = 1) {
    const a1 = L1 * s, a2 = L2 * s;
    let dx = fx - hx, dy = fy - hy, d = Math.hypot(dx, dy) || 1e-4;
    if (d > a1 + a2 - 1e-3) { const k = (a1 + a2 - 1e-3) / d; dx *= k; dy *= k; fx = hx + dx; fy = hy + dy; d = a1 + a2 - 1e-3; }
    const phi = Math.atan2(dy, dx);
    const bend = Math.acos(Math.max(-1, Math.min(1, (a1 * a1 + d * d - a2 * a2) / (2 * a1 * d))));
    const ox = hx - cx, oy = hy - cy - 0.9 * s;   // outward and up
    const k1x = hx + Math.cos(phi + bend) * a1, k1y = hy + Math.sin(phi + bend) * a1;
    const k2x = hx + Math.cos(phi - bend) * a1, k2y = hy + Math.sin(phi - bend) * a1;
    const pick = (k1x - hx) * ox + (k1y - hy) * oy >= (k2x - hx) * ox + (k2y - hy) * oy;
    const kx = pick ? k1x : k2x, ky = pick ? k1y : k2y;

    const P = PPM, px = 1 / zoom;
    const H = [hx * P, hy * P], K = [kx * P, ky * P], F = [fx * P, fy * P];
    g.lineStyle(4.6 * s + px, 0x15181d, a).lineBetween(H[0], H[1], K[0], K[1]);
    g.lineStyle(3.4 * s + px, 0x15181d, a).lineBetween(K[0], K[1], F[0], F[1]);
    g.lineStyle(2.2 * s, 0x7c8794, a).lineBetween(H[0], H[1], K[0], K[1]);
    g.lineStyle(1.4 * s, 0x5d6672, a).lineBetween(K[0], K[1], F[0], F[1]);
    g.fillStyle(0x15181d, a).fillCircle(K[0], K[1], 3.4 * s + px);
    g.fillStyle(0xb3bfcb, a).fillCircle(K[0], K[1], 1.7 * s);
    g.fillStyle(0x15181d, a).fillCircle(H[0], H[1], 3.6 * s);
    g.fillStyle(0x15181d, a).fillCircle(F[0], F[1], 2.2 * s + px * 0.5);
  }

  return { update, destroy() { g.destroy(); rigs.clear(); } };
}
