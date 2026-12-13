// Grapple: fires a hook at the cursor. Where it lands (map, crate, another mech) a rope ties you to that point.
// Hold the key to reel in, let go to hang on the rope and swing, tap it again to let go. A hooked mech is
// leashed: it cannot get further away than the rope, and reeling drags the two of you together, so a blade
// can close the distance. The rope lets go by itself after ATTACH_MAX, or when what it held is destroyed.
//
// The hook is predicted. Its flight is a point in this.v (position and velocity), stepped and raycast the same
// way on the server and in the browser, so the browser hooks the map on exactly the same tick and at exactly the
// same point (a mech or crate it hits is wherever the browser's copy of it is: a miss there is put right by the next
// snapshot). The tether lives in this.v too (target entity id, anchor in the target's local space, rope length),
// and the RopeJoint is rebuilt from those numbers whenever they change. Other players see the hook through a
// server-only marker entity ('grappleHook', it touches nothing) that follows the hook and then the anchor; the
// scene draws the rope from it back to the owner's core.
import { Vec2, RopeJoint, RevoluteJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { DT, GRAVITY, sec } from '../../constants.js';
import { Part } from '../part.js';

const IDLE = 0, FLYING = 1, ATTACHED = 2;
const SPEED = 62, FLIGHT = sec(0.45), HOOK_GRAVITY = 0.1;   // m/s; ticks in the air (~28 m); share of gravity
const FIRE_COST = 10, COOLDOWN = sec(0.6);                  // energy a shot; ticks after letting go
const MIN_LEN = 1.4;                                         // m: the rope reels no shorter
const REEL_ACCEL = 60, REEL_TOP = 18, REEL_DRAIN = 14;       // m/s² pulling in, up to m/s closing; energy a second
const TAP = 11;                                              // ticks: a press shorter than this lets go
const ATTACH_MAX = sec(6);                                   // the longest the rope holds
const S = 0, ENT = 1, AX = 2, AY = 3, LEN = 4, TIMER = 5, HOLD = 6, HX = 7, HY = 8, HVX = 9, HVY = 10;

// The hook other players see: a marker the server moves. It has no shapes at all (only a look to draw), so nothing
// touches it and it is not even in the broadphase: the server's world must step exactly as the owner's browser's
// does without it (a fixture moving about in the tree changes the order contacts are solved in, and with it the
// last digits of the owner's own mech).
defineKind('grappleHook', {
  cat: 'proj', predict: false, type: 'kinematic', mask: 0, fx: true,
  shapes: [], look: [poly([[-0.1, -0.1], [0.22, 0], [-0.1, 0.1]])],
  finish: { metal: 'steel', detail: 'blade' },
  glow: { color: 0x9dffb0, radius: 1.2, intensity: 0.6, light: false },
});

// The launcher on the core. Rounds pass it (noProj), like any gun body.
defineKind('grappleGun', {
  cat: 'part', noProj: true, density: 0.4, friction: 0.1, angularDamping: 2, dmg: 0,
  shapes: [box(0.2, 0.1, 0.68, 0), poly([[0.86, -0.14], [1.08, 0], [0.86, 0.14]], { finish: { metal: 'steel', detail: 'blade' } })],
  finish: { metal: 'dark', detail: 'plain', rust: 0.1 },
});

export class Grapple extends Part {
  static meta = {
    id: 'grapple', slot: 'module', family: 'grapple', btn: 'GRAPPLE', name: 'Grappling Hook', cost: 2,
    desc: `Fires a hook at the cursor, about ${Math.round(SPEED * FLIGHT / 60)} m. Hold to reel in, release to swing, tap to let go. A hooked enemy is pulled in with you. ${FIRE_COST} energy a shot, ${REEL_DRAIN} a second reeling.`,
    facts: `~${Math.round(SPEED * FLIGHT / 60)} m reach · reels at up to ${REEL_TOP} m/s · leashes mechs for up to ${ATTACH_MAX / 60} s`,
    tags: ['mobility', 'utility'],
  };

  build() {
    const p = this.core.getPosition();
    this.gun = this.spawn('grappleGun', { x: p.x, y: p.y, angle: -Math.PI / 2 });
    this.joint(new RevoluteJoint({}, this.core, this.gun.body, Vec2(p.x, p.y)));
    // [state, target entity id (0 = map), anchor x, anchor y (target-local), rope length, timer ticks, hold ticks,
    //  hook x, hook y, hook vx, hook vy]
    this.v = [IDLE, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    this.rope = null;        // the live RopeJoint, derived from v
    this.ropeEnt = null;     // the entity it is tied to (null = map)
    this.marker = null;      // server only
    this.minLen = MIN_LEN * this.mech.scale;
  }

  // What the hook catches on: the map, and anything solid that is not ours, a round or a spark.
  catches(ent) {
    return ent.isGround || (ent.mech !== this.mech && ent.kind.cat !== 'proj' && !ent.kind.fx && ent.kind.mask !== 0);
  }

  launch() {
    const v = this.v, a = this.aimAngle(), m = this.muzzle(a, 1.1);
    v[S] = FLYING; v[TIMER] = FLIGHT; v[HOLD] = 0;
    v[HX] = m.x; v[HY] = m.y; v[HVX] = m.dx * SPEED; v[HVY] = m.dy * SPEED;
    this.fx('grappleFire', { x: m.x, y: m.y, a });
    if (this.sim.auth) {
      if (this.marker && !this.marker.gone) this.sim.despawn(this.marker);
      this.marker = this.sim.spawn('grappleHook', { x: m.x, y: m.y, angle: a, owner: this.pid, group: this.mech.group });
    }
  }

  // One tick of flight: on along its path (a little gravity), and whatever the path crosses it hooks.
  fly() {
    const v = this.v;
    v[HVY] += GRAVITY * HOOK_GRAVITY * DT;
    const nx = v[HX] + v[HVX] * DT, ny = v[HY] + v[HVY] * DT;
    const hit = this.sim.raycast(v[HX], v[HY], nx, ny, (ent) => this.catches(ent));
    if (hit) { this.attach(hit.ent, hit.x, hit.y); return; }
    v[HX] = nx; v[HY] = ny;
    if (--v[TIMER] <= 0) this.release(true);   // nothing in reach: the hook comes back
    else this.moveMarker(nx, ny, Math.atan2(v[HVY], v[HVX]));
  }

  attach(ent, x, y) {
    const v = this.v, body = ent.isGround ? this.sim.ground : ent.body;
    const local = body.getLocalPoint(Vec2(x, y)), c = this.core.getPosition();
    v[S] = ATTACHED; v[ENT] = ent.isGround ? 0 : ent.id; v[AX] = local.x; v[AY] = local.y;
    v[LEN] = Math.max(this.minLen, Math.hypot(x - c.x, y - c.y) + 0.1);
    v[TIMER] = ATTACH_MAX;
    v[HX] = x; v[HY] = y; v[HVX] = 0; v[HVY] = 0;
    this.fx('grappleHit', { x, y, id: v[ENT], lx: local.x, ly: local.y });   // lx, ly: the anchor on what it caught
  }

  // Let go and start the cooldown. quiet: no sound (the hook missed). predicted: false when the server lets go
  // on its own (what it held was destroyed), which the owner's browser could not have foreseen.
  release(quiet = false, predicted = true) {
    const v = this.v;
    if (v[S] === ATTACHED && !quiet) {
      if (predicted) this.fx('grappleOff');
      else this.sim.emit({ t: 'grappleOff', pid: this.pid });
    }
    for (let i = 0; i < v.length; i++) v[i] = 0;
    v[S] = IDLE; v[TIMER] = COOLDOWN;
    if (this.sim.auth && this.marker) { this.sim.despawn(this.marker); this.marker = null; }
  }

  // The body the vars say we are tied to, or null if it does not exist (any more, or in this Sim).
  target() {
    const id = this.v[ENT];
    if (!id) return this.sim.ground;
    const ent = this.sim.ents.get(id);
    return ent && !ent.gone && ent.body.isActive() ? ent.body : null;
  }

  // Make the joint match the vars: create, retarget, resize or remove. (The vars may come back from a snapshot
  // rounded to float32: an anchor that moved by less than a millimetre is the same anchor.)
  ensure() {
    const v = this.v, world = this.sim.world;
    const body = v[S] === ATTACHED ? this.target() : null;
    if (this.rope) {
      // A destroyed body took its joints with it.
      const live = this.ropeEnt ? this.sim.ents.get(this.ropeEnt.id) === this.ropeEnt && !this.ropeEnt.gone : true;
      const a = this.rope.getLocalAnchorB();
      if (!live) this.rope = null;
      else if (body !== this.rope.getBodyB() || Math.abs(a.x - v[AX]) > 1e-3 || Math.abs(a.y - v[AY]) > 1e-3) { world.destroyJoint(this.rope); this.rope = null; }
    }
    if (!body) return null;
    if (!this.rope) {
      this.rope = world.createJoint(new RopeJoint({
        maxLength: v[LEN], collideConnected: true, localAnchorA: Vec2(0, 0), localAnchorB: Vec2(v[AX], v[AY]),
      }, this.core, body));
      this.ropeEnt = v[ENT] ? this.sim.ents.get(v[ENT]) : null;
    } else if (this.rope.getMaxLength() !== v[LEN]) this.rope.setMaxLength(v[LEN]);
    return body;
  }

  step() {
    const v = this.v;
    this.trackAngle(this.gun.body, this.aimAngle(), 40, 2.5, 30);

    if (v[S] === IDLE) {
      if (v[TIMER] > 0) v[TIMER]--;
      if (this.pressed() && v[TIMER] === 0) {
        if (this.spend(FIRE_COST)) this.launch();
        else this.fx('fizzle', { w: 'grapple' });
      }
    } else if (v[S] === FLYING) {
      this.fly();
    } else {
      // A tap (a short press begun while attached) lets go; holding reels in. The press that fired the hook, still
      // held when it lands, reels in too (HOLD stays 0 until the key is pressed again).
      if (this.pressed()) v[HOLD] = 1; else if (v[HOLD] > 0 && this.held()) v[HOLD]++;
      if (v[HOLD] > 0 && !this.held()) {
        if (v[HOLD] <= TAP) { this.release(); this.ensure(); return; }
        v[HOLD] = 0;
      }
      if (--v[TIMER] <= 0) { this.release(); this.ensure(); return; }
      if (this.sim.auth && !this.target()) { this.release(false, false); this.ensure(); return; }   // what we held is gone
    }

    const body = this.ensure();
    if (!body) return;
    const c = this.core.getPosition(), w = body.getWorldPoint(Vec2(v[AX], v[AY]));
    let dx = w.x - c.x, dy = w.y - c.y;
    const d = Math.hypot(dx, dy) || 0.001;
    dx /= d; dy /= d;
    const reeling = this.held() && (v[HOLD] === 0 || v[HOLD] > TAP);
    if (reeling && d > this.minLen && this.drain(REEL_DRAIN)) {
      // Pull while closing slower than REEL_TOP (the speed between us and what we hold, along the rope). What we
      // hold, if it moves, is pulled back just as hard: a hooked mech comes to meet us.
      const cv = this.core.getLinearVelocity(), tv = body.getLinearVelocityFromWorldPoint(w);
      const closing = (cv.x - tv.x) * dx + (cv.y - tv.y) * dy;
      if (closing < REEL_TOP * this.mech.scale) {
        const f = this.mass() * REEL_ACCEL;
        this.core.applyForceToCenter(Vec2(dx * f, dy * f), true);
        if (body.isDynamic()) body.applyForce(Vec2(-dx * f, -dy * f), w, true);
      }
      // The rope only ever gets shorter while reeling.
      v[LEN] = Math.max(this.minLen, Math.min(v[LEN], d + 0.05));
      if (this.rope && this.rope.getMaxLength() !== v[LEN]) this.rope.setMaxLength(v[LEN]);
    }
    v[HX] = w.x; v[HY] = w.y;
    this.moveMarker(w.x, w.y, Math.atan2(dy, dx));
  }

  // Server: put the marker where the hook is (kept awake, or a resting marker would stop being sent).
  moveMarker(x, y, a) {
    const m = this.marker;
    if (!m) return;
    m.body.setTransform(Vec2(x, y), a);
    m.body.setAwake(true);
  }

  destroy() {
    if (this.sim.auth && this.marker && !this.marker.gone) this.sim.despawn(this.marker);
    this.marker = null;
  }

  // The hook in the air: unusable; on the rope: in use (the HUD lights it); otherwise the cooldown.
  cooldown() { return this.v[S] === FLYING ? 1 : this.v[S] === ATTACHED ? 0 : this.v[TIMER] / COOLDOWN; }
  active() { return this.v[S] === ATTACHED; }
}
