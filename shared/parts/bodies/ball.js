// Bouncy Ball: a rubbery sphere under gravity. It rolls with A/D, hops with Space and, best of all, slams:
// hold S in the air to dive, and the bounce throws it far higher than any jump.
import { Vec2 } from 'planck';
import { defineKind, circle } from '../../kinds.js';
import { BTN } from '../../constants.js';
import { Part } from '../part.js';

const R = 0.5;
const REF = Math.PI * R * R + 0.5;
const SPIN = 26;          // rad/s the roll torque aims for (13 m/s on the ground)
const JUMP = 15, JUMP_CAP = 21, SLAM = 70, SLAM_MAX = 42, REBOUND = 0.7, REBOUND_MIN = 14;

defineKind('ballCore', {
  cat: 'part', vital: true, usesMaterial: true, dmg: 0.3,
  shapes: [circle(R)],
  density: 1, friction: 0.9, restitution: 0.74, linearDamping: 0.05, angularDamping: 0.3,
  finish: { metal: 'steel', detail: 'plate' },
});

export class Ball extends Part {
  static meta = {
    id: 'ball', slot: 'body', cost: 0, name: 'Bouncy Ball', hp: 95,
    desc: 'Rolls, hops and never stops bouncing. Hold down in the air to slam and rebound sky-high.',
    tags: ['ground', 'mobility'],
    stats: { Speed: 4, Agility: 3, Toughness: 2 },
  };

  build() {
    this.mech.core = this.spawn('ballCore', { x: this.mech.spawnX, y: this.mech.spawnY });
    this.v = [0, 0];   // [ticks until the next jump is allowed, downward speed of a slam in progress]
  }

  step() {
    const body = this.core, m = this.mass(), h = this.heft(REF);
    const dir = (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    const w = body.getAngularVelocity(), vel = body.getLinearVelocity();
    const grounded = this.sim.grounded(body);

    if (dir) {
      const roll = this.boost('roll'), cap = 9 * roll;
      let torque = (dir * SPIN * roll - w) * 1.2;
      if (torque > cap) torque = cap; else if (torque < -cap) torque = -cap;
      body.applyTorque(torque * h, true);
      if (vel.x * dir < 14 * roll) body.applyForceToCenter(Vec2(dir * 11 * m * h, 0), true);   // air nudge
    } else if (grounded) {
      body.applyTorque(Math.max(-4, Math.min(4, -w * 0.6)), true);                    // roll to a stop
    }

    if (this.down(BTN.DOWN) && !grounded) {
      if (vel.y < SLAM_MAX) body.applyForceToCenter(Vec2(0, SLAM * m), true);
      if (this.justDown(BTN.DOWN)) this.fx('slam');
      this.v[1] = Math.max(0, vel.y);
    } else if (grounded && this.v[1] > REBOUND_MIN) {
      // Slam landing: every piece of the mech leaves the ground at the same speed. Left to the contact alone,
      // the weapons still falling beside the ball would soak up most of the bounce.
      // Holding jump through the landing is never worse than an ordinary bounce-jump.
      const hj = this.heft(REF, 0.3);
      let up = this.v[1] * REBOUND * hj;
      if (this.down(BTN.JUMP)) up = Math.max(up, JUMP_CAP * hj);
      for (const ent of this.mech.ents) {
        const b = ent.body, dv = -up - b.getLinearVelocity().y;
        b.applyLinearImpulse(Vec2(0, dv * b.getMass()), b.getWorldCenter(), true);
      }
      this.fx('slamLand', { x: this.mech.x, y: this.mech.y, s: this.v[1] });
      this.v[1] = 0; this.v[0] = 12;
    } else if (!this.down(BTN.DOWN)) this.v[1] = 0;

    if (this.v[0] > 0) this.v[0]--;
    if (this.down(BTN.JUMP) && grounded && this.v[0] === 0) {
      // Adds to a bounce, up to a cap; from rest it is a modest hop.
      const hj = this.heft(REF, 0.3);
      const dv = Math.max(-JUMP * hj * this.boost('jump'), -JUMP_CAP * hj * this.boost('jump') - vel.y);
      if (dv < 0) { this.boostAll(0, dv); this.fx('jump', { k: 0 }); }
      this.v[0] = 12;
    }
  }
}

export class VulcanisedBall extends Ball {
  static meta = {
    ...Ball.meta, id: 'ballVulcanised', parent: 'ball', cost: 2, name: 'Vulcanised Shell',
    desc: 'Bouncy Ball with a harder, grippier shell: rolls 15% faster and hops 15% higher.',
    boost: { roll: 1.15, jump: 1.15 },
  };
}
