// Greatsword: twice the sword in every way. Slow to start, slow to stop, and whatever the far end of the blade
// meets at full swing is going to regret it. Its weight drags the whole mech around.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { Part, swingTowardsAim } from '../part.js';

defineKind('greatsword', {
  cat: 'part', bullet: true, density: 0.8, friction: 0.1, restitution: 0.05, angularDamping: 0.35,
  shapes: [
    box(0.3, 0.08, 0.8, 0, 0, { dmg: 0, finish: { metal: 'dark', detail: 'grip' } }),
    box(0.09, 0.46, 1.16, 0, 0, { dmg: 0.3, finish: { metal: 'brass', detail: 'plain' } }),
    poly([[1.25, -0.2], [3.7, -0.2], [4.25, 0], [3.7, 0.2], [1.25, 0.2]], { dmg: 5.5 }),
  ],
  finish: { metal: 'steel', detail: 'blade', rust: 0.2 },
});

export class Greatsword extends Part {
  static meta = {
    id: 'greatsword', slot: 'weapon', name: 'Greatsword', range: 4.2,
    desc: 'A slab of steel. Ponderous to swing, devastating when it lands. Hold fire to put your weight in.',
    tags: ['melee', 'heavy'],
    stats: { Damage: 5, Speed: 1, Reach: 4 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('greatsword', { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, 4.4) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
  }

  step() {
    if (swingTowardsAim(this, this.ent.body, { kp: 220, kd: 30, torque: 45, power: 3, cost: 24 })) this.fx('swing', { w: 'greatsword' });
  }
}
