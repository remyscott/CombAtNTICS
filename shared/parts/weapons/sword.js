// Sword: a free-spinning blade on a pin at the core, like the original game's.
// You do not point it; you spin it. Clockwise / counter-clockwise keys apply torque to the blade, and the brake
// locks it up hard (huge angular damping), which is how you stop a swing on a target or catch a parry.
// Damage comes from the physics: the impulse of each hit times the blade's multiplier, minus a little, so a fast
// spin with the tip hurts and a resting blade does nothing.
//
// The blade is ONE convex polygon and the renderer draws exactly that polygon, so what you see is the hitbox.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, poly } from '../../kinds.js';
import { BTN, DT } from '../../constants.js';
import { Part } from '../part.js';

// Local origin is the pivot (the core's centre); the blade starts clear of the core and points along +x.
// Same proportions as the original: 2.25 m long, 0.44 m wide, 0.8 m out from the pivot.
const PTS = [[0.8, -0.22], [2.85, -0.22], [3.05, 0], [2.85, 0.22], [0.8, 0.22]];

defineKind('sword', {
  // Friction is lower than the original's 1 so a blade dragged along the floor does not anchor ground bodies.
  cat: 'part', bullet: true, density: 0.8, friction: 0.4, restitution: 0,
  shapes: [poly(PTS, { dmg: 4.2, min: 1.5 })],   // original formula; multiplier retuned for the heavier cores
  finish: { metal: 'steel', detail: 'blade', rust: 0.1 },
});

const BRAKE_DAMPING = 300;  // the original's "slow" damping
const BRAKE_TORQUE = 600;   // cap on the extra counter-torque that stops the blade relative to the core
const MAX_SPIN = 26;        // rad/s; beyond this the tip outruns collision detection

export class Sword extends Part {
  static meta = {
    id: 'sword', slot: 'weapon', name: 'Sword', range: 3,
    desc: 'A free-spinning blade on a pin. Spin it either way, brake to stop it dead. Hits harder the faster it turns.',
    tags: ['melee'],
    // 1.8 N·m of spin torque per energy/s: the default 25/s gives 45 N·m (the heavier blade spins up like the
    // original's did on 30) and outruns the reactor's regeneration, so spinning is a real expense. Braking is free.
    power: { label: 'Spin', unit: 'N·m of torque', k: 1.8, min: [6, 6, 6], max: [30, 45, 65], flat: 25, pct: 18 },
  };

  build() {
    const p = this.core.getPosition();
    // A second sword starts on the other side so the two do not spawn overlapped.
    this.ent = this.spawn('sword', { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, 3.2) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.floats = !!this.mech.body.meta.floats;
  }

  step() {
    const body = this.ent.body;
    const cw = this.down(BTN.SPIN_CW | BTN.FIRE1), ccw = this.down(BTN.SPIN_CCW | BTN.FIRE2);
    // Floating bodies have no jump, so Space brakes for them, as in the original.
    const brake = this.down(BTN.BRAKE) || (cw && ccw) || (this.floats && this.down(BTN.JUMP));
    body.setAngularDamping(brake ? BRAKE_DAMPING : 0);
    if (brake) {
      // Damping alone leaves the blade orbiting for ~20 ticks (the joint keeps its momentum alive), so also
      // cancel its spin relative to the core within a few ticks. getInertia() is about the pivot (body origin).
      const rel = body.getAngularVelocity() - this.core.getAngularVelocity();
      const t = -body.getInertia() * rel / DT * 1.5;
      body.applyTorque(Math.max(-BRAKE_TORQUE, Math.min(BRAKE_TORQUE, t)), true);
    }
    if (!brake && cw !== ccw) {
      const w = body.getAngularVelocity();
      const dir = cw ? 1 : -1;
      // Driving the blade into the floor or a wall would lever the whole mech along (rowing, pole-vaulting),
      // so against something solid it only gets a fifth of the torque, and draws a fifth of the energy.
      const grip = this.pushesIntoSolid(body, this.core.getPosition(), dir) ? 0.2 : 1;
      if (w * dir < MAX_SPIN) body.applyTorque(dir * this.power(grip), true);
      if (Math.abs(w) > MAX_SPIN * 0.6 && this.sim.tick % 9 === 0) this.fx('swing');
    }
    if (Math.abs(body.getAngularVelocity()) > MAX_SPIN) body.setAngularVelocity(Math.sign(body.getAngularVelocity()) * MAX_SPIN);
  }
}
