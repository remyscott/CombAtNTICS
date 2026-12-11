// Scythe: a short shaft and a long, swept-back blade whose hollow faces the way a clockwise swing travels. Only the
// inner (hollow) edge is sharp: swing clockwise and it reaps, swing the other way and the spine merely shoves.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box } from '../../kinds.js';
import { Part, swingTowardsAim } from '../part.js';

// The blade is an arc of radius R around (CX, CY), from the end of the shaft (A0) out to the point (A1). The centre
// lies on the side the blade sweeps towards, so the concave edge leads a clockwise (+angle) swing, and every part
// of the blade is further out than the shaft, so nothing shields it.
const CX = 3.56, CY = 0.86, R = 2.23, SEGS = 4, A0 = -2.75, A1 = -1.83;
const at = (r, a) => [CX + Math.cos(a) * r, CY + Math.sin(a) * r];
const blade = [];
for (let i = 0; i < SEGS; i++) {
  const a = A0 + ((A1 - A0) * i) / SEGS, b = A0 + ((A1 - A0) * (i + 1)) / SEGS;
  const w0 = 0.24 * (1 - i / SEGS) + 0.08, w1 = 0.24 * (1 - (i + 1) / SEGS) + 0.08;   // tapers to the point
  const mid0 = R - w0 * 0.45, mid1 = R - w1 * 0.45;
  // spine (outer, blunt) then edge (inner, sharp)
  blade.push({ t: 'poly', pts: [at(mid0, a), at(R, a), at(R, b), at(mid1, b)], dmg: 0, finish: { metal: 'dark', detail: 'plain' } });
  blade.push({ t: 'poly', pts: [at(R - w0, a), at(mid0, a), at(mid1, b), at(R - w1, b)], dmg: 7 });
}

defineKind('scythe', {
  cat: 'part', bullet: true, density: 0.8, friction: 0.1, restitution: 0.05, angularDamping: 0.35,
  shapes: [
    box(0.55, 0.06, 1.12, 0, 0, { dmg: 0, density: 0.3, finish: { metal: 'dark', detail: 'grip' } }),
    ...blade,
  ],
  finish: { metal: 'steel', detail: 'blade', rust: 0.05 },
});

export class Scythe extends Part {
  static meta = {
    id: 'scythe', slot: 'weapon', name: 'Scythe', range: 2.4,
    desc: 'A swept-back blade sharp only on its hollow edge. Reaps on a clockwise swing; the other way it only shoves.',
    tags: ['melee'],
    stats: { Damage: 4, Speed: 3, Reach: 3 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('scythe', { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, 3) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
  }

  step() {
    if (swingTowardsAim(this, this.ent.body, { kp: 120, kd: 10, torque: 26, power: 3, cost: 20 })) this.fx('swing', { w: 'scythe' });
  }
}
