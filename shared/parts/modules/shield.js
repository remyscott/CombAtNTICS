// Shield: a curved plate that swings round the mech on a RevoluteJoint to face the cursor. It is a real body:
// blades clang off it, bolts and slugs stop dead on it. On its own it can be knocked aside; hold the ability
// to brace it rigid, for as long as the energy lasts.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box } from '../../kinds.js';
import { Part } from '../part.js';

const RADIUS = 1.45, SPAN = 0.62, PLATES = 4;
const plates = [];
for (let i = 0; i < PLATES; i++) {
  const a = -SPAN + (2 * SPAN * (i + 0.5)) / PLATES;
  const half = RADIUS * Math.tan(SPAN / PLATES) + 0.02;
  plates.push(box(0.075, half, Math.cos(a) * RADIUS, Math.sin(a) * RADIUS, a));
}

defineKind('shield', {
  cat: 'part', bullet: true, density: 0.9, friction: 0.05, restitution: 0.15, angularDamping: 1.5, dmg: 0,
  shapes: plates,
  finish: { metal: 'titanium', detail: 'plate', rust: 0 },
  glow: { color: 0x4aa8ff, radius: 1.6, intensity: 0.35 },
});

export class Shield extends Part {
  static meta = {
    id: 'shield', slot: 'module', name: 'Shield',
    desc: 'A plate that follows your cursor and blocks whatever hits it. Hold to brace it solid.',
    tags: ['defence'],
    stats: { Mobility: 1, Utility: 4 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('shield', { x: p.x, y: p.y, angle: this.freeAngle(-Math.PI / 2, RADIUS + 0.2) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
  }

  step() {
    const braced = this.held() && this.drain(20);
    if (braced) {
      this.trackAngle(this.ent.body, this.aimAngle(), 300, 30, 200);
      if (this.pressed()) this.fx('brace');
    } else {
      this.trackAngle(this.ent.body, this.aimAngle(), 80, 10, 22);
    }
  }
}
