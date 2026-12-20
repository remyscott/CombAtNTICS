// What the Drift's machines and every biome's own things (<id>.parts.js) are built with.
import { Vec2 } from 'planck';
import { DT, TICK_RATE } from '../constants.js';

export const ticks = (s) => Math.max(1, Math.round(s * TICK_RATE));
// Whether a zone (wind, a lift's field, a press) acts on this entity: loose, solid things only.
export const loose = (e) => e.body.isDynamic() && e.kind.cat !== 'proj' && !e.kind.fx;
// Where a machine is in its cycle, 0..1.
export const cycle = (sim, d, period) => { const P = ticks(d.period || period); return ((sim.tick + Math.round((d.phase || 0) * TICK_RATE)) % P) / P; };
// Drives a kinematic body to (x, y) by the end of this step: the speed that gets it exactly there, so it never drifts
// off its path however long it runs.
export const driveTo = (body, x, y) => { const p = body.getPosition(); body.setLinearVelocity(Vec2((x - p.x) / DT, (y - p.y) / DT)); };
export const smooth = (t) => t * t * (3 - 2 * t);
// Throws a thing at (vx, vy): a mech as one piece (every body of it alike, or its joints would tear at it).
export function fling(ent, vx, vy) {
  for (const e of ent.mech ? ent.mech.ents : [ent]) {
    const v = e.body.getLinearVelocity();
    e.body.setLinearVelocity(Vec2(vx ?? v.x, vy ?? v.y));
    e.body.setAwake(true);
  }
}

// What touches this body now: [[entity, contact]], solid touches only.
export function touching(ent) {
  const body = ent.body, out = [];
  for (let ce = body.getContactList(); ce; ce = ce.next) {
    const c = ce.contact;
    if (!c.isTouching() || !c.isEnabled()) continue;
    const e = (c.getFixtureA().getBody() === body ? c.getFixtureB() : c.getFixtureA()).getBody().getUserData();
    if (e && !e.isGround && !e.gone) out.push([e, c]);
  }
  return out;
}

// Hurts `e` (a mech by its core, a thing with hp as itself), at most once every `every` seconds from this `ent`.
// A kill goes to whoever hit the mech last, so shoving someone into a hazard counts. Returns whether it hurt.
// { dmg, prop (to a thing; dmg when left out), every (0.5 s), type ('kinetic'), elem, x, y, by (the pid of whoever set it off) }
export function hurtOnce(sim, ent, e, { dmg, prop = dmg, every = 0.5, type = 'kinetic', elem = null, x, y, by = 0 } = {}) {
  const target = e.mech ? e.mech.core : e;
  if (e.mech ? !(e.kind.vital || e.kind.hull) : e.hp == null) return false;
  const cd = (ent.data ||= {}).cd ||= new Map();
  if (cd.get(target.id) > sim.tick) return false;
  if (cd.size > 40) for (const [id, t] of cd) if (t <= sim.tick) cd.delete(id);
  cd.set(target.id, sim.tick + ticks(every));
  const was = sim.elem;
  sim.elem = elem ?? was;
  const done = sim.damage(target, e.mech ? dmg : prop, by, type, x, y);
  sim.elem = was;
  return done > 0;
}

// Hurts whatever leans on this body (a spike, a thorn, a hot plate), and throws it off at `kick` m/s, away from the
// body's middle. Options as hurtOnce's, and kick.
export function hurtTouching(sim, ent, { kick = 0, ...o } = {}) {
  const p = ent.body.getPosition();
  for (const [e, c] of touching(ent)) {
    if (e.kind.cat === 'proj' || e.kind.fx || !e.body.isDynamic()) continue;
    const w = c.getWorldManifold(null)?.points?.[0];
    if (!hurtOnce(sim, ent, e, { ...o, x: w?.x, y: w?.y }) || !kick || e.gone) continue;
    const q = (e.mech ? e.mech.core : e).body.getPosition(), dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1;
    fling(e, (dx / l) * kick, (dy / l) * kick);
  }
}

// How far a kind's shapes reach below its centre, so a thing can be stood on a floor.
const lifts = new Map();
export function liftOf(kind) {
  let lift = lifts.get(kind);
  if (lift == null) {
    lift = 0;
    for (const s of kind.shapes) lift = Math.max(lift, s.t === 'circle' ? (s.y || 0) + s.r : Math.max(...s.pts.map((p) => p[1])));
    lifts.set(kind, lift += 0.02);
  }
  return lift;
}
