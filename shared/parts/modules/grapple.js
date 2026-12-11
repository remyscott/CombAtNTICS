// Grapple: fires a hook. Where it lands - map, crate or mech - a RopeJoint tethers you to that point. Hold the
// ability to reel in, tap it to let go. Swing from ceilings, drag crates, leash enemies.
//
// The hook itself is a server-only projectile. The tether lives in this.v (state, target entity id, anchor in
// the target's local space, rope length), and the RopeJoint is rebuilt from those numbers every step, so the
// browser's prediction - which only ever sees the vars - swings on exactly the same rope.
import { Vec2, RopeJoint, RevoluteJoint } from 'planck';
import { defineKind, box, circle, poly } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const IDLE = 0, FLYING = 1, ATTACHED = 2;
const SPEED = 62, FLIGHT = 0.42, COOLDOWN = sec(0.5);
const MIN_LEN = 1.4, REEL_PULL = 58, REEL_DRAIN = 14, TAP = 11;
const S = 0, ENT = 1, AX = 2, AY = 3, LEN = 4, TIMER = 5, HOLD = 6;

defineKind('grappleHook', {
  cat: 'proj', predict: false, bullet: true, gravityScale: 0.1, density: 0.5, restitution: 0, ttl: FLIGHT,
  shapes: [poly([[-0.1, -0.1], [0.22, 0], [-0.1, 0.1]])],
  finish: { metal: 'steel', detail: 'blade' },
  glow: { color: 0x9dffb0, radius: 1.2, intensity: 0.6 },
  hit(sim, ent, other, point) {
    const part = ent.data.part;
    if (part && part.hook === ent) part.attach(other, point.x, point.y);
    sim.despawn(ent);
  },
  expire(sim, ent) {
    const part = ent.data.part;
    if (part && part.hook === ent) part.release(false);
  },
});

// Marks the tethered point so every client can draw the rope: a body that collides with nothing.
defineKind('grappleAnchor', {
  cat: 'proj', predict: false, type: 'kinematic', mask: 0,
  shapes: [circle(0.14)],
  finish: { metal: 'steel', detail: 'blade' },
  glow: { color: 0x9dffb0, radius: 1.4, intensity: 0.8 },
});

defineKind('grappleGun', {
  cat: 'part', density: 0.4, friction: 0.1, angularDamping: 2,
  shapes: [box(0.2, 0.1, 0.68, 0), poly([[0.86, -0.14], [1.08, 0], [0.86, 0.14]], { finish: { metal: 'steel', detail: 'blade' } })],
  finish: { metal: 'dark', detail: 'plain', rust: 0.1 },
});

export class Grapple extends Part {
  static meta = {
    id: 'grapple', slot: 'module', name: 'Grapple', cooldown: 0.5,
    desc: 'Fire a hook and swing from it. Hold to reel in, tap to release. Works on crates and enemies too.',
    tags: ['mobility', 'utility'],
    stats: { Mobility: 4, Utility: 4 },
  };

  build() {
    const p = this.core.getPosition();
    this.gun = this.spawn('grappleGun', { x: p.x, y: p.y, angle: -Math.PI / 2 });
    this.joint(new RevoluteJoint({}, this.core, this.gun.body, Vec2(p.x, p.y)));
    // [state, target entity id (0 = map), anchor x, anchor y (target-local), rope length, timer ticks, hold ticks]
    this.v = [IDLE, 0, 0, 0, 0, 0, 0];
    this.rope = null;        // the live RopeJoint, derived from v
    this.ropeEnt = null;     // the entity it is tied to (null = map)
    this.hook = null;        // server only
    this.marker = null;      // server only
  }

  // ---- server-side outcomes ----
  attach(other, x, y) {
    const v = this.v, body = other ? other.body : this.sim.ground;
    const local = body.getLocalPoint(Vec2(x, y)), c = this.core.getPosition();
    v[S] = ATTACHED; v[ENT] = other ? other.id : 0; v[AX] = local.x; v[AY] = local.y;
    v[LEN] = Math.max(MIN_LEN, Math.hypot(x - c.x, y - c.y) + 0.1);
    v[HOLD] = 0;
    this.hook = null;
    this.marker = this.sim.spawn('grappleAnchor', { x, y, owner: this.pid, group: this.mech.group });
    // Server-only outcome, so not flagged as already predicted for the owner.
    this.sim.emit({ t: 'grappleHit', pid: this.pid, x, y, id: v[ENT] });
  }

  // predicted: false when the server lets go on its own (hook expired, target destroyed), which the owner's
  // browser cannot have foreseen.
  release(predicted = true) {
    const v = this.v;
    if (v[S] === ATTACHED) {
      if (predicted) this.fx('grappleOff');
      else this.sim.emit({ t: 'grappleOff', pid: this.pid });
    }
    v[S] = IDLE; v[ENT] = 0; v[AX] = 0; v[AY] = 0; v[LEN] = 0; v[HOLD] = 0; v[TIMER] = COOLDOWN;
    this.hook = null;
    if (this.sim.auth && this.marker) { this.sim.despawn(this.marker); this.marker = null; }
  }

  // The body the vars say we are tied to, or null if it does not exist (any more, or in this Sim).
  target() {
    const id = this.v[ENT];
    if (!id) return this.sim.ground;
    const ent = this.sim.ents.get(id);
    return ent && !ent.gone ? ent.body : null;
  }

  // Make the joint match the vars: create, retarget, resize or remove.
  ensure() {
    const v = this.v, world = this.sim.world;
    const body = v[S] === ATTACHED ? this.target() : null;
    if (this.rope) {
      const live = this.ropeEnt ? this.sim.ents.get(this.ropeEnt.id) === this.ropeEnt && !this.ropeEnt.gone : true;
      const a = this.rope.getLocalAnchorB();
      if (!live) this.rope = null;                               // its body is gone and took the joint with it
      else if (body !== this.rope.getBodyB() || a.x !== v[AX] || a.y !== v[AY]) { world.destroyJoint(this.rope); this.rope = null; }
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
    const v = this.v, sim = this.sim;
    this.trackAngle(this.gun.body, this.aimAngle(), 40, 2.5, 30);

    if (v[S] === IDLE) {
      if (v[TIMER] > 0) v[TIMER]--;
      if (this.pressed() && v[TIMER] === 0 && this.spend(10)) {
        v[S] = FLYING; v[TIMER] = sec(FLIGHT) + 4; v[HOLD] = 0;
        const a = this.gun.body.getAngle(), dx = Math.cos(a), dy = Math.sin(a);
        this.fx('grappleFire', { a });
        if (sim.auth) {
          const p = this.core.getPosition();
          this.hook = sim.spawn('grappleHook', {
            x: p.x + dx * 1.1, y: p.y + dy * 1.1, angle: a, vx: dx * SPEED, vy: dy * SPEED,
            owner: this.pid, group: this.mech.group, data: { part: this },
          });
        }
      }
    } else if (v[S] === FLYING) {
      // The server decides whether it lands; this timer only stops either side waiting for ever.
      if (--v[TIMER] <= 0) this.release();
    } else {
      // Tap (a short press begun while attached) lets go; holding reels in.
      if (this.pressed()) v[HOLD] = 1; else if (v[HOLD] > 0 && this.held()) v[HOLD]++;
      if (v[HOLD] > 0 && !this.held()) {
        if (v[HOLD] <= TAP) { this.release(); this.ensure(); return; }
        v[HOLD] = 0;
      }
      if (sim.auth && !this.target()) { this.release(false); this.ensure(); return; }   // what we were tied to is gone
    }

    const body = this.ensure();
    if (!body) return;
    const c = this.core.getPosition(), w = body.getWorldPoint(Vec2(v[AX], v[AY]));
    let dx = w.x - c.x, dy = w.y - c.y;
    const d = Math.hypot(dx, dy) || 0.001;
    dx /= d; dy /= d;
    const reeling = this.held() && (v[HOLD] === 0 || v[HOLD] > TAP);
    if (reeling && d > MIN_LEN && this.drain(REEL_DRAIN)) {
      const f = this.mass() * REEL_PULL;
      this.core.applyForceToCenter(Vec2(dx * f, dy * f), true);
      if (body.isDynamic()) body.applyForce(Vec2(-dx * f, -dy * f), w, true);
      // The rope only ever gets shorter while reeling.
      v[LEN] = Math.max(MIN_LEN, Math.min(v[LEN], d + 0.05));
    }
    if (sim.auth && this.marker) this.marker.body.setTransform(w, 0);
  }

  destroy() {
    if (!this.sim.auth) return;
    if (this.hook && !this.hook.gone) this.sim.despawn(this.hook);
    if (this.marker && !this.marker.gone) this.sim.despawn(this.marker);
    this.hook = this.marker = null;
  }

  // 0 = ready to fire; 1 while the hook is out or the rope is attached.
  cooldown() { return this.v[S] !== IDLE ? 1 : this.v[TIMER] / COOLDOWN; }
}
