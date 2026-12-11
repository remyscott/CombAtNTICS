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
    id: 'sword', slot: 'weapon', name: 'Sword', range: 3, cost: 1, kind: 'sword',
    // Air drag on the blade, torque = drag x spin^2. It is what makes speed cost energy to hold: the spin a
    // power setting can sustain is sqrt(k x rate / drag), about 11 rad/s at the default 25/s on a hover.
    drag: 0.16,
    desc: 'A free-spinning blade on a pin. Spin it either way, brake to stop it dead. Hits harder the faster it turns.',
    tags: ['melee'],
    // 1.8 N·m of spin torque per energy/s: the default 25/s gives 45 N·m (the heavier blade spins up like the
    // original's did on 30) and outruns the reactor's regeneration, so spinning is a real expense. Braking is free.
    power: { label: 'Spin', unit: 'N·m of torque', k: 1.8, min: 6, max: 45, flat: 25, pct: 18 },
  };

  build() {
    const p = this.core.getPosition();
    // A second sword starts on the other side so the two do not spawn overlapped.
    this.ent = this.spawn(this.meta.kind, { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, 3.2) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.floats = !!this.mech.body.meta.floats;
  }

  step() {
    const body = this.ent.body;
    // The sword has its own keys; the fire keys belong to guns.
    const cw = this.down(BTN.SPIN_CW), ccw = this.down(BTN.SPIN_CCW);
    // Floating bodies have no jump, so Space brakes for them, as in the original.
    const brake = this.down(BTN.BRAKE) || (cw && ccw) || (this.floats && this.down(BTN.JUMP));
    body.setAngularDamping(brake ? BRAKE_DAMPING : 0);
    const w0 = body.getAngularVelocity();
    if (!brake) body.applyTorque(-this.meta.drag * w0 * Math.abs(w0), true);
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

// The original's SwordBig: same length, a much broader and heavier blade.
defineKind('bigSword', {
  cat: 'part', bullet: true, density: 1.2, friction: 0.4, restitution: 0,
  shapes: [poly([[0.8, -0.36], [2.75, -0.36], [3.05, 0], [2.75, 0.36], [0.8, 0.36]], { dmg: 5, min: 2 })],
  finish: { metal: 'tungsten', detail: 'blade', rust: 0.15 },
});

export class BigSword extends Sword {
  static meta = {
    ...Sword.meta, id: 'bigSword', parent: 'sword', cost: 2, name: 'Big Sword', kind: 'bigSword',
    desc: 'The heavy blade: over twice the mass. Slower to spin up, devastating once it is going.',
    power: { ...Sword.meta.power, k: 2.4, max: 55, flat: 32 },
    drag: 0.27,
  };
}
