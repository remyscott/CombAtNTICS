// Near misses: an enemy round passing close to your mech without hitting it, found from what is drawn (the round
// views and your core, all on the one timeline 100 ms in the past), so the whizz is heard exactly as the round is
// seen to go by. Pure: no audio, no DOM; the scene feeds it every frame and plays what it reports.
//   const nm = createNearMiss({ onWhizz })
//   nm.update(views, me, core, now, dt)   views: iterable of client views; me: my pid; core: my drawn core view, or
//                                          null while dead; now: ms; dt: seconds since the last frame
//   nm.noteHit(by, now)                    a hit (or a shield hit) on me from player `by` has landed: that shooter's
//                                          waiting whizzes are dropped, and its rounds stay quiet for HIT_GRACE_MS
//   nm.reset()
// onWhizz(w) gets a pooled record, to read at once: { by, k (0 at the edge of the radius .. 1 grazing), fast,
// speed (m/s), p0, p1 (the stereo sweep, -1..1), j (a little pitch variety), dense (whizzes in the last window) }.
//
// The rule, per enemy round, per frame: the segment from where it was drawn a frame ago to where it is drawn now,
// relative to my core (so my own speed counts), is tested against my core. A cheap box test against the radius
// throws out every round that is not near (nearly all of them) before any other maths; nothing is allocated per
// round per frame (the few numbers kept per round live on its view). While the round is still closing at the end
// of a frame it is only watched. The frame it turns away it is decided once: a whizz if it came towards me, its
// closest approach was inside RADIUS (times the square root of my frame's scale) and it was going at least
// MIN_SPEED; otherwise never. Rounds of my own, grapple hooks and anything never seen closing are skipped.
// A whizz then waits HOLD_MS for a hit on me from the same shooter (which wins), and passes the limiter.
import { createLimiter } from './limiter.js';

export const NEAR_MISS = {
  RADIUS: 2.6,          // m from my core's centre at frame scale 1 (a bigger frame hears them a little wider)
  MIN_SPEED: 18,        // m/s: slower things (lobbed shells, rolling grenades, mines) never whizz
  FAST_SPEED: 95,       // m/s and up: a supersonic crack (sniper, AMR, railgun slugs at 120) instead of a zip
  HOLD_MS: 60,          // a whizz waits this long for a hit on me from the same shooter
  HIT_GRACE_MS: 90,     // after a hit on me from a shooter, its rounds do not whizz for this long
  GAP_MS: 70,           // least time between two whizzes
  SHOOTER_GAP_MS: 110,  // least time between two whizzes from one shooter (a minigun: about nine a second)
  MAX_ACTIVE: 3,        // whizzes sounding at once, each counted for ACTIVE_MS
  ACTIVE_MS: 220,
  WINDOW_MS: 600,       // and at most WINDOW_MAX in any WINDOW_MS
  WINDOW_MAX: 6,
  PAN_SIDE: 0.7,        // how far to the side a round passing at the radius is placed
  PAN_SWEEP: 0.45,      // how far the sound travels across with the round's direction
};

const SKIP = new Set(['grappleHook', 'grappleAnchor', 'harpoonHook']);
const MAX_PENDING = 8;

/**
 * Closest approach of the segment a -> b to the origin. Writes into `out`: t (0..1 along the segment), x, y (the
 * point) and d2 (its squared distance). Returns `out`.
 */
export function closestToOrigin(ax, ay, bx, by, out) {
  const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey;
  let t = l2 > 1e-12 ? -(ax * ex + ay * ey) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + ex * t, y = ay + ey * t;
  out.t = t; out.x = x; out.y = y; out.d2 = x * x + y * y;
  return out;
}

export function createNearMiss({ onWhizz = () => {} } = {}, cfg = NEAR_MISS) {
  const limiter = createLimiter({
    gap: cfg.GAP_MS, keyGap: cfg.SHOOTER_GAP_MS, max: cfg.WINDOW_MAX, window: cfg.WINDOW_MS, active: cfg.MAX_ACTIVE, activeMs: cfg.ACTIVE_MS,
  });
  const pending = Array.from({ length: MAX_PENDING }, () => ({ on: false, at: 0, by: 0, k: 0, fast: false, speed: 0, p0: 0, p1: 0, j: 1, dense: 0 }));
  const lastHit = new Map();   // shooter pid -> when a hit of theirs on me last landed
  const near = { t: 0, x: 0, y: 0, d2: 0 };
  let frame = 0, pcx = 0, pcy = 0, coreOk = false, seq = 0;
  const clampPan = (p) => (p < -1 ? -1 : p > 1 ? 1 : p);

  function flush(now) {
    for (const w of pending) {
      if (!w.on || now < w.at) continue;
      w.on = false;
      if (!limiter.allow(w.by, now)) continue;
      w.dense = limiter.recent(now) - 1;
      onWhizz(w);
    }
  }

  function queue(by, k, fast, speed, side, ux, now) {
    const h = lastHit.get(by);
    if (h != null && now - h < cfg.HIT_GRACE_MS) return;
    const w = pending.find((p) => !p.on);
    if (!w) return;
    w.on = true; w.at = now + cfg.HOLD_MS; w.by = by; w.k = k; w.fast = fast; w.speed = speed;
    w.p0 = clampPan(side - ux * cfg.PAN_SWEEP); w.p1 = clampPan(side + ux * cfg.PAN_SWEEP);
    w.j = 1 + (((++seq * 0.618034) % 1) - 0.5) * 0.08;
  }

  return {
    update(views, me, core, now, dt) {
      frame++;
      flush(now);
      if (!core || !core.ready || core.dieAt || !(dt > 0) || dt > 0.25) { coreOk = false; return; }
      const cx = core.x, cy = core.y;
      // Where my core was a frame ago (not across a respawn or a teleport).
      const fresh = coreOk && Math.abs(cx - pcx) + Math.abs(cy - pcy) < 6;
      const ox = fresh ? pcx : cx, oy = fresh ? pcy : cy;
      pcx = cx; pcy = cy; coreOk = true;
      const R = cfg.RADIUS * Math.sqrt(core.scale || 1), R2 = R * R;
      for (const v of views) {
        if (v.kind?.cat !== 'proj') continue;
        const st = v._nmS;
        if (st === 1) continue;
        const last = v._nmF;
        v._nmF = frame;
        if (st === undefined) {
          v._nmS = v.owner === me || SKIP.has(v.kind.name) ? 1 : 0;
          v._nmA = 0; v._nmD = Infinity; v._nmX = v.x; v._nmY = v.y;
          if (!v.ready || v.hidden) v._nmF = -1;   // not drawn yet: its position means nothing
          continue;
        }
        if (!v.ready || v.hidden) { v._nmF = -1; continue; }
        const x = v.x, y = v.y, px = v._nmX, py = v._nmY;
        v._nmX = x; v._nmY = y;
        if (last !== frame - 1) continue;   // no position a frame ago: the segment starts here
        // Relative to my core: where it was against where I was, where it is against where I am.
        const ax = px - ox, ay = py - oy, bx = x - cx, by = y - cy;
        if ((ax < bx ? ax : bx) > R || (ax > bx ? ax : bx) < -R || (ay < by ? ay : by) > R || (ay > by ? ay : by) < -R) continue;
        const ex = bx - ax, ey = by - ay;
        if (bx * ex + by * ey < 0) {          // still closing at the end of the frame: watch it
          v._nmA = 1;
          const d2 = bx * bx + by * by;
          if (d2 < v._nmD) v._nmD = d2;
          continue;
        }
        v._nmS = 1;                           // it has turned away: decided now, once
        if (!(ax * ex + ay * ey < 0) && !v._nmA) continue;   // never came towards me (fired from beside me, going away)
        closestToOrigin(ax, ay, bx, by, near);
        const d2 = Math.min(near.d2, v._nmD);
        if (d2 >= R2) continue;               // passed wide
        const speed = Math.hypot(x - px, y - py) / dt;
        if (speed < cfg.MIN_SPEED) continue;
        const el = Math.hypot(ex, ey) || 1, side = Math.max(-1, Math.min(1, near.x / R)) * cfg.PAN_SIDE;
        queue(v.owner, 1 - Math.sqrt(d2) / R, speed >= cfg.FAST_SPEED, speed, side, ex / el, now);
      }
    },
    noteHit(by, now) {
      if (!by) return;
      lastHit.set(by, now);
      if (lastHit.size > 64) for (const [k, t] of lastHit) if (now - t > cfg.HIT_GRACE_MS) lastHit.delete(k);
      for (const w of pending) if (w.on && w.by === by) w.on = false;
    },
    reset() {
      for (const w of pending) w.on = false;
      lastHit.clear(); limiter.reset(); coreOk = false;
    },
  };
}
