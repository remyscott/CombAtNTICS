// Shield Generator: a deflector field round the mech. It does not soak damage; it throws things back. Whatever
// comes into the field moving towards the core (rounds, bolts, props, another mech's blade or hull) is bounced
// out again, and each deflection is paid for from the battery by how hard the thing was coming, with no cap. Holding
// the field up costs a little too (HOLD a second, times the variant's price). Damage that arrives without a body to push (a beam, a blast, a round too fast to
// catch) is turned away the same way, at a price per point.
//
// The field is up whenever
//   - the battery is at or above your threshold (build options shieldAuto / shieldAt, a percentage of capacity), or
//   - you have switched it on with its key (it toggles), which holds it up below the threshold too.
// The field only comes up into clear space: while anything (another mech, a prop, a round) is inside its radius, it
// stays down, and comes up once that has gone. Once up it stays up whatever comes in (that is what it is for).
// Energy weapons (beams, lances, plasma, lightning; not fire) stun the field: it turns that hit, then drops for
// STUN and comes back by itself, and cannot be stunned again until STUN_GRACE after it is back.
// A deflection the battery cannot pay for collapses the field for a second and a half, and what is left of the
// hit comes through. A round too heavy for the field to turn (more than MAX_STOP) is only slowed by that much
// and carries on. A beam or a lance stops on the field itself, wherever it touches it. The field is solid
// to the map: it bounces off walls and cannot be pushed into them. It does nothing about radiation or falling off the map.
//
// Variants: Hardened Field -> Fortress Field (a far wider bubble, dearer per deflection); Mirror Field (rounds go
// back at whoever fired them, energy weapons stopped cheaper); Riot Plate (only the arc facing the cursor deflects,
// for a fraction of the price). Mods (loadout.mods.shield): Capacitive Field, Field Burst, Spiked Field.
import { Vec2, AABB, RevoluteJoint } from 'planck';
import { FLAG, DT, sec } from '../../constants.js';
import { defineKind, box } from '../../kinds.js';
import { Part } from '../part.js';

const LOCKOUT = sec(1.5);
export const STUN = sec(0.3), STUN_GRACE = sec(0.4);   // an energy hit drops the field this long; then it cannot be stunned for this long
const MIN_CLOSING = 0.5;   // m/s towards the core before the field bothers
const BOUNCE = 0.6;        // how much of the closing speed a deflected thing leaves with
const PROJ_COST = 3.5, BODY_COST = 0.5;   // energy per N·s turned back (rounds; everything else)
// A blade (kind.cleave) costs the field this many times what anything else would, both to push back and to soak:
// a sword is how you take a shield down up close.
export const MELEE_DRAIN = 1.75;
const HOLD = 4;            // energy a second while the field is up (times the variant's price)
const MAX_STOP = 12;       // N·s: the most the field can turn back in one go; heavier things push on through
const MAX_RECOIL = 2.5;    // m/s the core may be pushed back by one deflection
const SWEEP = 2.4;             // m beyond the field searched for rounds about to arrive (≥ a tick of the fastest round)
const MAP_LOOK = 1.5;         // m beyond the field the map rays reach, to know how long the field stays clear
const IS_GROUND = (ent) => !!ent.isGround;
const MAP_RAYS = 16;       // rays that feel for the map inside the field
const MAP_FREE = 3;        // m/s into the map below which the field only rests against it (free)
const MAP_PUSH = 10, MAP_PUSH_MAX = 4;   // push-out: m/s per metre the map is inside the field, and its cap
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const REFUND = 0.4, REFUND_DELAY = sec(0.5);   // Capacitive Field: share of each deflection's cost that comes back, and when
const SPIKED_BOUNCE = 1;       // Spiked Field: deflected things leave with this much of their closing speed (BOUNCE otherwise)
const BURST_DOWN = sec(4), BURST_R = 5, BURST_PUSH = 18, BURST_COST = 15, BURST_THROW = 20;
// Field Burst: field down this long after; reach, m; m/s given to what it shoves; energy; least m/s a round is thrown back at
const MIRROR_ENERGY = 0.5;     // Mirror Field: energy weapons (beams, lances) stopped for this much of the usual price
const RIOT_ARC = Math.cos(Math.PI / 3);   // Riot Plate: deflects within 60 degrees either side of where the plate faces

// The Riot Plate's marker: a curved row of slats on the field's edge, turned towards the cursor by a motor. It touches
// nothing (mask 0); its angle is the plate's facing, the same on the server, in prediction and in other browsers.
defineKind('riotPlate', {
  cat: 'part', density: 0.05, gravityScale: 0, mask: 0, noProj: true, angularDamping: 4,   // noProj: rays pass it too
  shapes: [-2, -1, 0, 1, 2].map((i) => { const a = i * (Math.PI / 7.5); return box(0.04, 0.2, 1.6 * Math.cos(a), 1.6 * Math.sin(a), a); }),
  finish: { metal: 'steel', detail: 'plain' },
});

export class ShieldGen extends Part {
  static meta = {
    id: 'shield', slot: 'module', family: 'shield', btn: 'SHIELD', name: 'Shield Generator', cost: 2,
    radius: 1.6, price: 1.2,   // field radius, m; cost multiplier (and energy per point of bodiless damage)
    desc: '1.6 m field that throws back rounds, props and blades, paying energy per deflection. Drains 4.8 energy a second while up. Automatic above 30% battery, or toggle with its key.',
    facts: '1.6 m field · small drain while up · pays per deflection',
    tags: ['defence'],
    mods: [
      { id: 'capacitive', name: 'Capacitive Field', cost: 2, desc: `${Math.round(REFUND * 100)}% of each deflection's energy cost returns to the battery ${REFUND_DELAY / 60} s later.` },
      { id: 'burst', name: 'Field Burst', cost: 1, desc: `Press the shield key with Boost held while the field is up to push back mechs, props and rounds within ${BURST_R} m. Costs ${BURST_COST} energy and drops the field for ${BURST_DOWN / 60} s.` },
      { id: 'spiked', name: 'Spiked Field', cost: 1, desc: 'Deflected rounds and props return at full speed instead of 60%, so they hit harder.' },
    ],
  };

  // v: [1 = switched on by key, lockout ticks after a collapse (or a stun), 1 = the field is up (it only rises into clear space),
  // ticks until an energy hit can stun it again], then for the mods: Capacitive [energy waiting to
  // come back, ticks until it does]; Field Burst [length of the lockout running]. `wasUp` only times the on/off effects.
  build() {
    const v = this.v = [0, 0, 0, 0];
    this.wasUp = false;
    this.hold = HOLD * this.meta.price;   // energy a second while up
    this.iRefund = this.has('capacitive') ? v.push(0, 0) - 2 : -1;
    this.iLen = this.has('burst') ? v.push(LOCKOUT) - 1 : -1;
    this.bounce = this.has('spiked') ? SPIKED_BOUNCE : BOUNCE;
    if (this.meta.riot) {
      const p = this.core.getPosition();
      this.plate = this.spawn('riotPlate', { x: p.x, y: p.y });
      this.motor = this.joint(new RevoluteJoint({ enableMotor: true, maxMotorTorque: 1, motorSpeed: 0 }, this.core, this.plate.body, Vec2(p.x, p.y)));
    }
  }

  // Pay for a deflection. Capacitive: part of it comes back a moment later.
  pay(cost) {
    this.mech.energy -= cost;
    const i = this.iRefund;
    if (i < 0 || !(cost > 0)) return;
    this.v[i] += cost * REFUND;
    if (this.v[i + 1] === 0) this.v[i + 1] = REFUND_DELAY;
  }

  // Riot Plate: whether a point is in the arc the plate faces (anything else passes the field). A whole field covers all.
  covers(x, y) {
    if (!this.plate) return true;
    const c = this.core.getPosition(), dx = x - c.x, dy = y - c.y, d = Math.hypot(dx, dy), a = this.plate.body.getAngle();
    return d > 1e-6 && (dx * Math.cos(a) + dy * Math.sin(a)) / d >= RIOT_ARC;
  }

  up() {
    const mech = this.mech;
    // Another player's mech in the browser: go by the flag the server sent, not by a guess at its battery.
    if (mech.netFlags != null) return (mech.netFlags & FLAG.SHIELD) !== 0;
    return this.v[2] === 1 && this.wanted();
  }

  // Whether the field would be up, leaving aside what is inside it.
  wanted() {
    const mech = this.mech;
    if (this.v[1] > 0 || mech.energy <= 1 || mech.jam > 0) return false;   // (jam: an EMP has it, actives.js)
    return this.v[0] === 1 || (this.config('shieldAuto', true) && mech.energy >= mech.maxEnergy * this.config('shieldAt', 30) / 100);
  }

  // Whether anything but this mech and its own fire is inside the field (the map aside), so it cannot come up.
  occupied() {
    const mech = this.mech, c = this.core.getPosition(), R = this.fieldRadius();
    let found = false;
    this.sim.world.queryAABB(new AABB(Vec2(c.x - R, c.y - R), Vec2(c.x + R, c.y + R)), (fixture) => {
      const body = fixture.getBody(), ent = body.getUserData();
      if (!ent || ent.gone || ent.isGround || !body.isDynamic() || ent.mech === mech || ent.kind.fx) return true;
      if (ent.kind.cat === 'proj' && ent.owner === mech.pid) return true;
      const bb = fixture.getAABB(0);
      const px = clamp(c.x, bb.lowerBound.x, bb.upperBound.x), py = clamp(c.y, bb.lowerBound.y, bb.upperBound.y);
      if (Math.hypot(px - c.x, py - c.y) > R || (this.plate && !this.covers(px, py))) return true;
      found = true;
      return false;
    });
    return found;
  }

  step() {
    const v = this.v, mech = this.mech;
    if (v[1] > 0) v[1]--;
    if (v[3] > 0) v[3]--;
    if (this.stunBy != null) { const by = this.stunBy; this.stunBy = null; this.applyStun(by); }
    const iR = this.iRefund;
    if (iR >= 0 && v[iR + 1] > 0 && --v[iR + 1] === 0) { mech.energy = Math.min(mech.maxEnergy, mech.energy + v[iR]); v[iR] = 0; }
    if (this.plate) {
      // Turn the plate to the cursor (motor speed is relative to the core, so take the core's own spin off).
      let err = this.aimAngle() - this.plate.body.getAngle();
      err = Math.atan2(Math.sin(err), Math.cos(err));
      this.motor.setMotorSpeed(err * 12 - this.core.getAngularVelocity());
    }
    if (this.pressed() && v[1] === 0) {
      if (this.has('burst') && mech.over && this.up()) this.burst();
      else v[0] = v[0] ? 0 : 1;
    }
    if (!this.wanted()) v[2] = 0;
    else if (v[2] === 0 && !this.occupied()) v[2] = 1;
    const up = this.up();
    if (up !== this.wasUp) { this.wasUp = up; this.fx(up ? 'shieldOn' : 'shieldOff'); }
    if (!up) return;
    // Holding it up costs a trickle (not for another player's mech in the browser: its battery is the server's).
    if (mech.netFlags == null) mech.energy = Math.max(0, mech.energy - this.hold * DT);
    this.deflect();
  }

  // `by`: the pid whose blow broke it (0: none, e.g. the map), so the browser can tell a break you made.
  collapse(by = 0) {
    this.v[0] = 0; this.v[1] = LOCKOUT; this.v[2] = 0; this.wasUp = false;
    if (this.iLen >= 0) this.v[this.iLen] = LOCKOUT;
    this.fx('shieldOff', { broke: 1, by: by || undefined });
  }

  // An energy weapon struck the field: it drops for STUN (whatever its switch says, which it keeps) and comes back
  // by itself into clear space. Not while a lockout already holds it down, nor within STUN_GRACE of the last stun.
  // It drops at the start of the field's next step, so the rest of this tick (the lance's own burst, a second bolt
  // of the same volley) still meets the field.
  stun(by = 0) {
    if (this.v[3] > 0 || this.v[1] > 0 || this.stunBy != null) return;
    this.stunBy = by;
  }

  applyStun(by) {
    const v = this.v;
    if (v[3] > 0 || v[1] > 0 || !this.up()) return;
    v[1] = STUN; v[2] = 0; v[3] = STUN + STUN_GRACE; this.wasUp = false;
    if (this.iLen >= 0) v[this.iLen] = STUN;
    this.fx('shieldOff', { stun: 1, by: by || undefined });
  }

  // Field Burst: the field dumps itself outwards. Every other mech and prop in reach is shoved away (a mech as one
  // piece), rounds are thrown back outwards and become this mech's; then the field is down for BURST_DOWN.
  burst() {
    const v = this.v, mech = this.mech;
    if (!this.spend(BURST_COST)) { this.fx('fizzle', { w: 'shield' }); return; }
    v[0] = 0; v[1] = BURST_DOWN; v[2] = 0; v[this.iLen] = BURST_DOWN; this.wasUp = false;
    const R = BURST_R * mech.scale, x = mech.x, y = mech.y;
    this.fx('pulse', { x, y, r: R });
    this.fx('shieldOff', {});
    if (!this.sim.auth) return;
    const shoved = new Set();
    for (const ent of this.sim.entsInCircle(x, y, R)) {
      if (ent.mech === mech || !ent.body.isDynamic() || ent.kind.fx) continue;
      const body = ent.body, from = ent.mech ? ent.mech.core.body : body, c = from.getWorldCenter();
      let dx = c.x - x, dy = c.y - y;
      const d = Math.hypot(dx, dy) || 0.001;
      if (d > R) continue;
      dx /= d; dy /= d;
      if (ent.kind.cat === 'proj') {
        if (ent.owner === mech.pid) continue;
        const s = Math.max(body.getLinearVelocity().length(), BURST_THROW);
        body.setLinearVelocity(Vec2(dx * s, dy * s));
        this.claim(ent);
        continue;
      }
      if (ent.mech) { if (shoved.has(ent.mech)) continue; shoved.add(ent.mech); }
      const dv = BURST_PUSH * (0.35 + 0.65 * (1 - d / R));
      for (const e of ent.mech ? ent.mech.ents : [ent]) {
        const m = e.body.getMass();
        e.body.applyLinearImpulse(Vec2(dx * dv * m, dy * dv * m), e.body.getWorldCenter(), true);
      }
    }
  }

  // A round this field sent back becomes this mech's: credited to it, free to hit whoever fired it, and let out of
  // this field without a second look. Server only.
  claim(ent) {
    if (!this.sim.auth || ent.owner === this.pid) return;
    ent.owner = this.pid; ent.ownerTick = this.sim.tick;
    for (let f = ent.body.getFixtureList(); f; f = f.getNext()) f.setFilterGroupIndex(this.mech.group);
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
      if (d > R || (this.plate && !this.covers(px, py))) return true;
      if (d < 1e-3) { dx = 0; dy = -1; d = 1; }
      const nx = dx / d, ny = dy / d;
      const pv = body.getLinearVelocityFromWorldPoint(Vec2(px, py));
      const closing = -((pv.x - cv.x) * nx + (pv.y - cv.y) * ny);
      if (closing < MIN_CLOSING) return true;
      seen.add(body);
      // by: whose it is (a blade or hull: its mech; a prop: whoever last shoved it), for the browser's hit sound.
      found.push({ body, proj, px, py, nx, ny, closing, blade: !!ent.kind.cleave, by: this.sim.creditOf(ent) || 0 });
      return true;
    });
    for (const f of found) {
      if (f.proj) { if (!this.turnRound(f.body, c, cv, R)) return; continue; }
      const stop = Math.min(MAX_STOP, f.body.getMass() * f.closing);   // N·s to stop it coming
      const cost = stop * BODY_COST * m.price * (f.blade ? MELEE_DRAIN : 1);
      if (mech.energy < cost) { this.collapse(f.by); return; }
      this.pay(cost);
      const j = stop * (1 + this.bounce);
      f.body.applyLinearImpulse(Vec2(f.nx * j, f.ny * j), Vec2(f.px, f.py), true);
      this.recoil(f.nx, f.ny, j);
      this.sim.emit({ t: 'shieldHit', pid: this.pid, by: f.by || undefined, x: f.px, y: f.py, d: cost });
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
    if (closing < MIN_CLOSING || (this.plate && !this.covers(x, y))) return true;
    const full = body.getMass() * closing;
    // (an armour-piercing round, data.shieldK, costs more to turn: shared/parts/weapons/guns.js)
    let stop = Math.min(MAX_STOP, full), cost = stop * PROJ_COST * this.meta.price * (ent.data.shieldK || 1);
    const broke = mech.energy < cost;
    if (broke) { stop *= mech.energy / cost; cost = mech.energy; }
    this.pay(cost);
    const by = ent.owner || undefined;   // whose round it is (before a Mirror Field claims it)
    if (broke || full > MAX_STOP) {
      const keep = 1 - stop / full;
      body.setLinearVelocity(Vec2(cv.x + rx * keep, cv.y + ry * keep));
      ent.data.through = mech.pid;
      this.sim.emit({ t: 'shieldHit', pid: this.pid, by, x, y, d: cost, through: 1, late: 1, ...(ent.kind.elem && { e: ent.kind.elem }) });   // late: with the round (drawn in the past)
      if (broke) { this.collapse(by); return false; }
      return true;
    }
    const k = (1 + this.bounce) * closing;
    let ox = rx + nx * k, oy = ry + ny * k;
    // Mirror Field: the round leaves as fast, but straight at the mech that fired it (where it is now), and is ours.
    const back = this.meta.mirror ? this.sender(ent, x, y, nx, ny) : null;
    if (back) {
      const s = Math.hypot(cv.x + ox, cv.y + oy);
      ox = back.x * s - cv.x; oy = back.y * s - cv.y;
    }
    body.setTransform(Vec2(x + ox * t, y + oy * t), Math.atan2(oy, ox));
    body.setLinearVelocity(Vec2(cv.x + ox, cv.y + oy));
    body.setAngularVelocity(0);
    if (back) this.claim(ent);
    if (this.sim.auth) this.sim.mark(ent, x, y);   // the browser draws it to the exact point it turned at
    this.recoil(nx, ny, stop * (1 + this.bounce));
    const e = ent.kind.elem;
    this.sim.emit({ t: 'shieldHit', pid: this.pid, by, x, y, d: cost, late: 1, ...(e && { e }) });
    if (e && e !== 'fire') this.stun(by);
    return true;
  }

  // Mirror Field: the way from (x, y) on the field to the core of the mech that fired `ent`, or null when there is no
  // such mech (gone, or it is this one) or it lies back across the field (the round would only come in again).
  sender(ent, x, y, nx, ny) {
    const from = this.sim.mechs.get(ent.owner);
    if (!from || from === this.mech || !from.alive || from.core.gone) return null;
    const p = from.core.body.getPosition(), dx = p.x - x, dy = p.y - y, d = Math.hypot(dx, dy);
    if (d < 1e-3 || (dx * nx + dy * ny) / d < 0.2) return null;
    return { x: dx / d, y: dy / d };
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
    let best = null, clearTo = L, blind = false;
    const hits = [];
    for (let i = 0; i < MAP_RAYS; i++) {
      const a = (i / MAP_RAYS) * Math.PI * 2, hit = this.sim.raycast(c.x, c.y, c.x + Math.cos(a) * L, c.y + Math.sin(a) * L, IS_GROUND);
      if (!hit || (!floats && hit.ny < -0.5)) continue;
      hit.dist = hit.fraction * L;
      if (hit.dist > R) { if (hit.dist < clearTo) clearTo = hit.dist; continue; }
      // Riot Plate: map behind the plate is not the field's business (but look again next tick: the plate turns).
      if (this.plate && !this.covers(hit.x, hit.y)) { blind = true; continue; }
      hits.push(hit);
      if (!best || hit.dist < best.dist) best = hit;
    }
    this._slack = best || blind ? 0 : (clearTo - R) * 0.9;
    if (!best) return;
    // Map on both sides (a gap narrower than the field): nothing to push out into, so only real blows count.
    const squeezed = hits.some((h) => h.nx * best.nx + h.ny * best.ny < -0.5);
    const v = this.core.getLinearVelocity(), closing = -(v.x * best.nx + v.y * best.ny), depth = R - best.dist;
    let dv = squeezed ? 0 : Math.min(MAP_PUSH_MAX, depth * MAP_PUSH);   // out until the field clears
    if (closing > MAP_FREE) {
      const cost = mech.mass() * closing * BODY_COST * this.meta.price;
      if (mech.energy < cost) { this.collapse(); return; }
      this.pay(cost);
      dv += closing * (1 + BOUNCE);
      this.sim.emit({ t: 'shieldHit', pid: this.pid, x: best.x, y: best.y, d: cost });
    } else if (squeezed) return;
    else if (closing > 0) dv += closing;
    else dv = Math.max(0, dv + closing);   // already leaving: only top up to the push-out speed
    if (dv > 0) this.boostAll(best.nx * dv, best.ny * dv);
  }

  fieldRadius() { return this.meta.radius * this.mech.scale; }

  // Server only (Sim.damage): damage the field could not push away. Returns what reaches the hull.
  // `by`: the attacker's pid (Sim.damage), carried on the events so the browser knows whose blow it was.
  absorb(amount, type, x, y, by = 0) {
    if (type === 'rads' || this.sim.pierce || !this.up()) return amount;
    // Riot Plate: only what arrives within its arc (a blast, which strikes at the core itself, is not).
    if (this.plate && !this.covers(x, y)) return amount;
    const mech = this.mech, price = this.meta.price * (this.meta.mirror && type === 'energy' ? MIRROR_ENERGY : 1) * (this.sim.melee ? MELEE_DRAIN : 1);
    const turned = Math.min(amount, mech.energy / price);
    this.pay(turned * price);
    // e: what struck it, for the browser's sound: 'energy' for a beam or lance, else the hit's element (sim.elem).
    const e = type === 'energy' ? this.sim.elem || 'energy' : this.sim.elem;
    this.sim.emit({ t: 'shieldHit', pid: this.pid, by: by || undefined, x, y, d: turned, ...(e && { e }) });
    if (turned < amount - 1e-9) { mech.energy = 0; this.collapse(by); }
    else if (type === 'energy' && e !== 'fire') this.stun(by);
    return amount - turned;
  }

  flags() { return this.up() ? FLAG.SHIELD : 0; }
  active() { return this.up(); }
  cooldown() { return this.v[1] / (this.iLen >= 0 ? this.v[this.iLen] || LOCKOUT : LOCKOUT); }
}

export class HardShield extends ShieldGen {
  static meta = {
    ...ShieldGen.meta, id: 'shieldHard', parent: 'shield', cost: 2, name: 'Hardened Field',
    radius: 2, price: 0.8,
    desc: '2 m field, and each deflection costs a third less energy than the Shield Generator.',
    facts: '2 m field · deflections a third cheaper',
  };
}

export class FortressField extends HardShield {
  static meta = {
    ...HardShield.meta, id: 'shieldFortress', parent: 'shieldHard', cost: 2, name: 'Fortress Field',
    radius: 3.2, price: 1.3,
    desc: '3.2 m field that also covers anything beside you. Deflections cost 60% more than the Hardened Field, and it cannot fit through narrow gaps.',
    facts: '3.2 m field · dearer deflections',
  };
}

export class MirrorField extends ShieldGen {
  static meta = {
    ...ShieldGen.meta, id: 'shieldMirror', parent: 'shield', cost: 2, name: 'Mirror Field', mirror: true,
    desc: 'Deflected rounds return to the mech that fired them and count as yours. Beams and lances cost half as much to stop.',
    facts: '1.6 m field · rounds return to sender · energy weapons half price',
  };
}

export class RiotPlate extends ShieldGen {
  static meta = {
    ...ShieldGen.meta, id: 'shieldRiot', parent: 'shield', cost: 2, name: 'Riot Plate', riot: true,
    price: 0.45,
    desc: 'Deflects only within 60 degrees either side of your cursor, at about 60% less energy per deflection. Anything from the sides or behind gets through.',
    facts: '120° arc toward the cursor · deflections ~60% cheaper',
  };
}
