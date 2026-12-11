// Axe: a double-bitted head on the end of a long shaft. Builds momentum, hits hard whichever way it swings, and
// chops props to bits (triple damage to anything that is not a mech).
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { Part, swingTowardsAim } from '../part.js';

const HEAD = { density: 1, finish: { metal: 'steel', detail: 'blade', rust: 0.15 } };
const BIT = [[1.95, 0.06], [2.5, 0.06], [2.75, 0.58], [2.2, 0.7], [1.7, 0.58]];
defineKind('axe', {
  cat: 'part', bullet: true, density: 0.35, friction: 0.1, restitution: 0.05, angularDamping: 0.35, objectDmg: 3,
  shapes: [
    box(0.95, 0.065, 1.55, 0, 0, { dmg: 0 }),
    // two wedge-shaped bits, one either side of the shaft, and a cap on the end
    poly(BIT.map(([x, y]) => [x, -y]), { ...HEAD, dmg: 6 }),
    poly(BIT, { ...HEAD, dmg: 6 }),
    box(0.28, 0.07, 2.22, 0, 0, { ...HEAD, dmg: 1 }),
  ],
  finish: { metal: 'dark', detail: 'grip', rust: 0.2 },
});

export class Axe extends Part {
  static meta = {
    id: 'axe', slot: 'weapon', name: 'Axe', range: 2.8,
    desc: 'A double-bitted head that builds momentum, cuts both ways and smashes crates and barrels three times as hard.',
    tags: ['melee', 'heavy'],
    stats: { Damage: 4, Speed: 2, Reach: 3 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('axe', { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, 3) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
  }

  step() {
    if (swingTowardsAim(this, this.ent.body, { kp: 150, kd: 15, torque: 30, power: 3, cost: 20 })) this.fx('swing', { w: 'axe' });
  }
}
