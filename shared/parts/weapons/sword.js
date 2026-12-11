// Sword: a light blade on a revolute joint at the core. The reference melee weapon.
// Damage comes from the physics: the blade shapes carry a `dmg` multiplier and the Sim converts the impulse of
// each hit into damage, so a fast swing with the tip hurts and a resting blade does nothing.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { Part, swingTowardsAim } from '../part.js';

// Local origin is the pivot (the core's centre); the sword extends along +x.
defineKind('sword', {
  cat: 'part', bullet: true, density: 0.7, friction: 0.1, restitution: 0.05, angularDamping: 0.3,
  shapes: [
    box(0.22, 0.07, 0.72, 0, 0, { dmg: 0, finish: { metal: 'dark', detail: 'grip' } }),
    box(0.07, 0.3, 0.98, 0, 0, { dmg: 0.3, finish: { metal: 'brass', detail: 'plain' } }),
    poly([[1.05, -0.13], [2.7, -0.13], [3.05, 0], [2.7, 0.13], [1.05, 0.13]], { dmg: 5.5 }),
  ],
  finish: { metal: 'steel', detail: 'blade', rust: 0.1 },
});

export class Sword extends Part {
  static meta = {
    id: 'sword', slot: 'weapon', name: 'Sword', range: 3,
    desc: 'A quick blade that follows your cursor. Hold fire to swing with power.',
    tags: ['melee'],
    stats: { Damage: 3, Speed: 4, Reach: 3 },
  };

  build() {
    const p = this.core.getPosition();
    // Slot 1 starts pointing the other way so two blades do not spawn overlapped.
    this.ent = this.spawn('sword', { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, 3.2) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
  }

  step() {
    if (swingTowardsAim(this, this.ent.body, { kp: 70, kd: 6, torque: 17, power: 3, cost: 20 })) this.fx('swing');
  }
}
