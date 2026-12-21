// Where a gun's shot will go: the line its laser sight is drawn along (public/js/sights.js), curving as the round falls.
// Everything comes from the gun itself (Gun.flight, Pulse.flight, Part.muzzle: the very numbers it fires with), and the
// round is stepped as planck steps it, so the line and the round agree. Only a round's own random error is left out.
// A volley's line is its middle one's.
import { Settings } from 'planck';
import { DT } from './constants.js';

const SAG = 0.01;          // m a straight piece of the line may cut inside the true curve
const STEP_MAX = 30;       // ticks, the longest piece
const EDGE_MIN = 0.12;     // m: a round with more than this each side of its middle is traced by its edges too

// The way the round (or lance) goes with nothing in front of it.
// `from`: { x, y, angle, vx, vy }, the core's place and velocity and the barrel's angle; the browser gives them as drawn.
// Returns { pts, muzzle, half, straight }: pts is [{ x, y }] in metres, from the muzzle to where the round's life ends.
// A lance strikes along a line from the core, not the muzzle, so its pts start there (tracePath draws it from the muzzle).
export function flightPath(part, from = fromSim(part)) {
  const f = part.flight(), m = part.muzzle(from.angle, f.len, from), muzzle = { x: m.x, y: m.y };
  if (f.reach) {
    return { straight: true, muzzle, half: 0, pts: [{ x: from.x, y: from.y }, { x: from.x + m.dx * f.reach, y: from.y + m.dy * f.reach }] };
  }
  const pts = [muzzle], fall = f.gravity * DT, drag = 1 / (1 + DT * f.damping), most = Settings.maxTranslation / DT;
  const every = Math.max(1, Math.min(STEP_MAX, Math.floor(Math.sqrt((8 * SAG) / Math.max(f.gravity, 1e-6)) / DT)));
  const speed = f.speed + part.muzzleCarry(m.dx, m.dy, from.vx, from.vy);
  let { x, y } = m, vx = m.dx * speed, vy = m.dy * speed;
  for (let i = 1; i <= f.ticks; i++) {
    vx *= drag; vy = (vy + fall) * drag;
    const over = Math.hypot(vx, vy) / most;
    if (over > 1) { vx /= over; vy /= over; }
    x += vx * DT; y += vy * DT;
    if (i % every === 0 || i === f.ticks) pts.push({ x, y });
  }
  return { straight: false, muzzle, half: f.half, pts };
}

function fromSim(part) {
  const p = part.core.getPosition(), v = part.core.getLinearVelocity();
  return { x: p.x, y: p.y, angle: part.ent.body.getAngle(), vx: v.x, vy: v.y };
}

// The path as far as the first thing in its way. cast(x1, y1, x2, y2): the first hit on a segment, with its `fraction`
// and its x, y, or null. Returns { pts, hit }: hit is what cast gave, null for a round that meets nothing.
export function tracePath({ pts, muzzle, half, straight }, cast) {
  const out = [pts[0]];
  let hit = null;
  for (let i = 1; i < pts.length && !hit; i++) {
    const a = pts[i - 1], b = pts[i];
    hit = cast(a.x, a.y, b.x, b.y);
    if (half > EDGE_MIN) {   // a fat shell clips what its middle would miss
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1, ox = (-(b.y - a.y) / l) * half, oy = ((b.x - a.x) / l) * half;
      for (const s of [-1, 1]) {
        const h = cast(a.x + ox * s, a.y + oy * s, b.x + ox * s, b.y + oy * s);
        if (h && (!hit || h.fraction < hit.fraction)) hit = h;
      }
    }
    out.push(hit ? { x: a.x + (b.x - a.x) * hit.fraction, y: a.y + (b.y - a.y) * hit.fraction } : b);
  }
  if (straight) {
    const c = pts[0], e = out[1], short = Math.hypot(e.x - c.x, e.y - c.y) < Math.hypot(muzzle.x - c.x, muzzle.y - c.y);
    out[0] = short ? e : muzzle;   // (something nearer than the muzzle)
  }
  return { pts: out, hit };
}

// The point `d` metres along a path, the way it is heading there, and the path up to it (its last point if it is shorter).
export function along(pts, d) {
  const upTo = [pts[0]];
  let a = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i], l = Math.hypot(q.x - p.x, q.y - p.y);
    if (l > 0) a = Math.atan2(q.y - p.y, q.x - p.x);
    if (d <= l) {
      const k = l ? d / l : 0, at = { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
      upTo.push(at);
      return { x: at.x, y: at.y, a, upTo, short: false };
    }
    d -= l;
    upTo.push(q);
  }
  const e = pts[pts.length - 1];
  return { x: e.x, y: e.y, a, upTo, short: true };
}
