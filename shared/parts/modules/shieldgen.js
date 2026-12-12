// Shield Generator: a deflector field round the mech. It does not soak damage; it throws things back. Whatever
// comes into the field moving towards the core (rounds, bolts, props, another mech's blade or hull) is bounced
// out again, and each deflection is paid for from the battery by how hard the thing was coming. Holding the
// field up costs nothing. Damage that arrives without a body to push (a beam, a blast, a round too fast to
// catch) is turned away the same way, at a price per point.
//
// The field is up whenever
//   - the battery is at or above your threshold (build options shieldAuto / shieldAt, a percentage of capacity), or
//   - you have switched it on with its key (it toggles), which holds it up below the threshold too.
// A deflection the battery cannot pay for collapses the field for a second and a half, and what is left of the
// hit comes through. A round too heavy for the field to turn (more than MAX_STOP) is only slowed by that much
// and carries on. A beam or a lance stops on the field itself, wherever it touches it. The field is solid
// to the map: it bounces off walls and cannot be pushed into them. It does nothing about radiation or falling off the map.
import { Vec2, AABB } from 'planck';
import { FLAG, DT, sec } from '../../constants.js';
import { Part } from '../part.js';

const LOCKOUT = sec(1.5);
const MIN_CLOSING = 0.5;   // m/s towards the core before the field bothers
const BOUNCE = 0.6;        // how much of the closing speed a deflected thing leaves with
const PROJ_COST = 3.5, BODY_COST = 0.5, MAX_COST = 30;   // energy per N·s turned back (rounds; everything else); cap per deflection
const MAX_STOP = 12;       // N·s: the most the field can turn back in one go; heavier things push on through
const MAX_RECOIL = 2.5;    // m/s the core may be pushed back by one deflection
const SWEEP = 2.4;             // m beyond the field searched for rounds about to arrive (≥ a tick of the fastest round)
const MAP_LOOK = 1.5;         // m beyond the field the map rays reach, to know how long the field stays clear
const IS_GROUND = (ent) => !!ent.isGround;
const MAP_RAYS = 16;       // rays that feel for the map inside the field
const MAP_FREE = 3;        // m/s into the map below which the field only rests against it (free)
const MAP_PUSH = 10, MAP_PUSH_MAX = 4;   // push-out: m/s per metre the map is inside the field, and its cap
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export class ShieldGen extends Part {
  static meta = {
    id: 'shield', slot: 'module', btn: 'SHIELD', name: 'Shield Generator', cost: 2,
    radius: 1.6, price: 1.2,   // field radius, m; cost multiplier (and energy per point of bodiless damage)
    desc: 'A deflector field. Rounds, props and blades that come at you are thrown back, and each deflection costs energy by how hard it was coming. Up by itself above an energy level you choose, or on its key.',
    facts: '1.6 m field · free to hold · pays per deflection',
    tags: ['defence'],
  };

  // v: [1 = switched on by key, lockout ticks after a collapse]. `wasUp` only times the on/off effects.
  build() { this.v = [0, 0]; this.wasUp = false; }

  up() {
    const mech = this.mech;
    // Another player's mech in the browser: go by the flag the server sent, not by a guess at its battery.
    if (mech.netFlags != null) return (mech.netFlags & FLAG.SHIELD) !== 0;
    if (this.v[1] > 0 || mech.energy <= 1) return false;
    return this.v[0] === 1 || (this.config('shieldAuto', true) && mech.energy >= mech.maxEnergy * this.config('shieldAt', 30) / 100);
  }

  step() {
    const v = this.v;
    if (v[1] > 0) v[1]--;
    if (this.pressed() && v[1] === 0) v[0] = v[0] ? 0 : 1;
    const up = this.up();
    if (up !== this.wasUp) { this.wasUp = up; this.fx(up ? 'shieldOn' : 'shieldOff'); }
    if (up) this.deflect();
  }

  collapse() {
    this.v[0] = 0; this.v[1] = LOCKOUT; this.wasUp = false;
    this.fx('shieldOff', { broke: 1 });
  }

  // Throw back everything inside the field that is closing on the core.
  deflect() {
    const m = this.meta, mech = this.mech, core = this.core, R = m.radius * mech.scale;
    const c = core.getPosition(), cv = core.getLinearVelocity();
    const found = [], seen = new Set();
    // Wider than the field: a fast round covers more than the gap between the field and the hull in one tick,
    // so one that will cross the edge before the next look is turned now, not found inside (or not at all).
    const Q = R + SWEEP;
    this.sim.world.queryAABB(new AABB(Vec2(c.x - Q, c.y - Q), Vec2(c.x + Q, c.y + Q)), (fixture) => {
      const body = fixture.getBody(), ent = body.getUserData();
      if (!ent || ent.gone || ent.isGround || !body.isDynamic() || ent.mech === mech || ent.kind.fx || seen.has(body)) return true;
      const proj = ent.kind.cat === 'proj';
      if (proj) {
        if (ent.owner === mech.pid || ent.data.through === mech.pid) return true;   // your own fire leaves freely; a round that broke through is done with
        const p = body.getPosition(), v = body.getLinearVelocity();
        const rx = v.x - cv.x, ry = v.y - cv.y, ox = p.x - c.x, oy = p.y - c.y;
        const a = rx * rx + ry * ry, b = ox * rx + oy * ry, d2 = ox * ox + oy * oy;
        if (b >= 0 || a < 1e-6) return true;                       // not coming in
        if (d2 > R * R) {                                          // still outside: does it reach the edge this tick?
          const disc = b * b - a * (d2 - R * R);
          if (disc <= 0 || (-b - Math.sqrt(disc)) / a > DT) return true;
        } else if (-b / Math.sqrt(d2 || 1) < MIN_CLOSING) return true;
        seen.add(body);
        found.push({ body, proj });
        return true;
      }
      // Where it is nearest the core, by its bounding box.
      const bb = fixture.getAABB(0);
      const px = clamp(c.x, bb.lowerBound.x, bb.upperBound.x), py = clamp(c.y, bb.lowerBound.y, bb.upperBound.y);
      let dx = px - c.x, dy = py - c.y, d = Math.hypot(dx, dy);
      if (d > R) return true;
      if (d < 1e-3) { dx = 0; dy = -1; d = 1; }
      const nx = dx / d, ny = dy / d;
      const pv = body.getLinearVelocityFromWorldPoint(Vec2(px, py));
      const closing = -((pv.x - cv.x) * nx + (pv.y - cv.y) * ny);
      if (closing < MIN_CLOSING) return true;
      seen.add(body);
      found.push({ body, proj, px, py, nx, ny, closing });
      return true;
    });
    for (const f of found) {
      if (f.proj) { if (!this.turnRound(f.body, c, cv, R)) return; continue; }
      const stop = Math.min(MAX_STOP, f.body.getMass() * f.closing);   // N·s to stop it coming
      const cost = Math.min(MAX_COST, stop * BODY_COST) * m.price;
      if (mech.energy < cost) { this.collapse(); return; }
      mech.energy -= cost;
      const j = stop * (1 + BOUNCE);
      f.body.applyLinearImpulse(Vec2(f.nx * j, f.ny * j), Vec2(f.px, f.py), true);
      this.recoil(f.nx, f.ny, j);
      this.sim.emit({ t: 'shieldHit', pid: this.pid, x: f.px, y: f.py, d: cost });
    }
    this.deflectMap(c, R);
  }

  // The field pushes off the mech: half the shove comes back on the core.
  recoil(nx, ny, j) {
    const core = this.core, back = Math.min(j * 0.5, core.getMass() * MAX_RECOIL);
    core.applyLinearImpulse(Vec2(-nx * back, -ny * back), core.getWorldCenter(), true);
  }

  // A round inside the field: it is taken back to the point where it crossed the field's edge and mirrored off
  // the surface there, a clean ricochet, not a push. One with more in it than the field can turn (or than the
  // battery can pay for) is not turned at all: it loses what the field could take and carries on, slower, to hit
  // for less. Returns false when the field collapsed.
  turnRound(body, c, cv, R) {
    const mech = this.mech, ent = body.getUserData(), p = body.getPosition(), v = body.getLinearVelocity();
    const rx = v.x - cv.x, ry = v.y - cv.y, dx = p.x - c.x, dy = p.y - c.y;
    // When it crosses the edge: behind it if it is already inside (at most two ticks: never moved far), just
    // ahead if it arrives this tick.
    const a = rx * rx + ry * ry, b = dx * rx + dy * ry;
    const s = Math.max(-2 * DT, Math.min(DT, (-b - Math.sqrt(Math.max(0, b * b - a * (dx * dx + dy * dy - R * R)))) / a)), t = Math.max(0, -s);
    const x = p.x + rx * s, y = p.y + ry * s, d = Math.hypot(x - c.x, y - c.y) || 1, nx = (x - c.x) / d, ny = (y - c.y) / d;
    const closing = -(rx * nx + ry * ny);
    if (closing < MIN_CLOSING) return true;
    const full = body.getMass() * closing;
    let stop = Math.min(MAX_STOP, full), cost = Math.min(MAX_COST, stop * PROJ_COST) * this.meta.price;
    const broke = mech.energy < cost;
    if (broke) { stop *= mech.energy / cost; cost = mech.energy; }
    mech.energy -= cost;
    if (broke || full > MAX_STOP) {
      const keep = 1 - stop / full;
      body.setLinearVelocity(Vec2(cv.x + rx * keep, cv.y + ry * keep));
      ent.data.through = mech.pid;
      this.sim.emit({ t: 'shieldHit', pid: this.pid, x, y, d: cost, through: 1, late: 1 });   // late: with the round (drawn in the past)
      if (broke) { this.collapse(); return false; }
      return true;
    }
    const k = (1 + BOUNCE) * closing, ox = rx + nx * k, oy = ry + ny * k;
    body.setTransform(Vec2(x + ox * t, y + oy * t), Math.atan2(oy, ox));
    body.setLinearVelocity(Vec2(cv.x + ox, cv.y + oy));
    body.setAngularVelocity(0);
    if (this.sim.auth) this.sim.mark(ent, x, y);   // the browser draws it to the exact point it turned at
    this.recoil(nx, ny, stop * (1 + BOUNCE));
    this.sim.emit({ t: 'shieldHit', pid: this.pid, x, y, d: cost, late: 1 });
    return true;
  }

  // The field is solid to the map. Rays out from the core find where the map is inside the field; the deepest
  // one is treated as a contact: the mech's speed into it is turned back (paid for when it is a real blow, free
  // when it is only resting there) and it is pushed out until the field clears. A body that stands on the ground
  // lets floors through, or it could not stand.
  deflectMap(c, R) {
    const mech = this.mech, floats = mech.body.meta.floats;
    // The map does not move, so the last look says how far the core can travel before the field could touch
    // anything: until it has, there is nothing to look for. (This runs every tick for every shielded mech, in
    // the browser's prediction too, and the rays are the dear part.)
    if (this._slack > 0 && this._lookR === R && Math.hypot(c.x - this._lookX, c.y - this._lookY) < this._slack) return;
    this._lookX = c.x; this._lookY = c.y; this._lookR = R;
    const L = R + MAP_LOOK;
    let near = false;
    this.sim.world.queryAABB(new AABB(Vec2(c.x - L, c.y - L), Vec2(c.x + L, c.y + L)), (fixture) => {
      if (fixture.getBody().getUserData()?.isGround) { near = true; return false; }
      return true;
    });
    if (!near) { this._slack = MAP_LOOK * 0.9; return; }
    let best = null, clearTo = L;
    const hits = [];
    for (let i = 0; i < MAP_RAYS; i++) {
      const a = (i / MAP_RAYS) * Math.PI * 2, hit = this.sim.raycast(c.x, c.y, c.x + Math.cos(a) * L, c.y + Math.sin(a) * L, IS_GROUND);
      if (!hit || (!floats && hit.ny < -0.5)) continue;
      hit.dist = hit.fraction * L;
      if (hit.dist > R) { if (hit.dist < clearTo) clearTo = hit.dist; continue; }
      hits.push(hit);
      if (!best || hit.dist < best.dist) best = hit;
    }
    this._slack = best ? 0 : (clearTo - R) * 0.9;
    if (!best) return;
    // Map on both sides (a gap narrower than the field): nothing to push out into, so only real blows count.
    const squeezed = hits.some((h) => h.nx * best.nx + h.ny * best.ny < -0.5);
    const v = this.core.getLinearVelocity(), closing = -(v.x * best.nx + v.y * best.ny), depth = R - best.dist;
    let dv = squeezed ? 0 : Math.min(MAP_PUSH_MAX, depth * MAP_PUSH);   // out until the field clears
    if (closing > MAP_FREE) {
      const cost = Math.min(MAX_COST, mech.mass() * closing * BODY_COST) * this.meta.price;
      if (mech.energy < cost) { this.collapse(); return; }
      mech.energy -= cost;
      dv += closing * (1 + BOUNCE);
      this.sim.emit({ t: 'shieldHit', pid: this.pid, x: best.x, y: best.y, d: cost });
    } else if (squeezed) return;
    else if (closing > 0) dv += closing;
    else dv = Math.max(0, dv + closing);   // already leaving: only top up to the push-out speed
    if (dv > 0) this.boostAll(best.nx * dv, best.ny * dv);
  }

  fieldRadius() { return this.meta.radius * this.mech.scale; }

  // Server only (Sim.damage): damage the field could not push away. Returns what reaches the hull.
  absorb(amount, type, x, y) {
    if (type === 'rads' || this.sim.pierce || !this.up()) return amount;
    const mech = this.mech, price = this.meta.price;
    const turned = Math.min(amount, mech.energy / price);
    mech.energy -= turned * price;
    this.sim.emit({ t: 'shieldHit', pid: this.pid, x, y, d: turned });
    if (turned < amount - 1e-9) { mech.energy = 0; this.collapse(); }
    return amount - turned;
  }

  flags() { return this.up() ? FLAG.SHIELD : 0; }
  active() { return this.up(); }
  cooldown() { return this.v[1] / LOCKOUT; }
}

export class HardShield extends ShieldGen {
  static meta = {
    ...ShieldGen.meta, id: 'shieldHard', parent: 'shield', cost: 2, name: 'Hardened Field',
    radius: 2, price: 0.8,
    desc: 'A wider, more efficient field: it catches things further out and every deflection costs a third less.',
    facts: '2 m field · deflections a third cheaper',
  };
}
