// Ram: a pile driver. The housing tracks the cursor on a RevoluteJoint; firing drives the head out along a
// PrismaticJoint with a powerful motor, then it winds back in. Modest damage, enormous knockback.
import { Vec2, RevoluteJoint, PrismaticJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part, touchesSolid } from '../part.js';

const STROKE = 1.5, STROKE_TICKS = 9, COOLDOWN = sec(1.2);
const PUNCH_SPEED = 30, PUNCH_FORCE = 170, RETRACT_SPEED = -7, RETRACT_FORCE = 40;

defineKind('ramMount', {
  cat: 'part', density: 0.45, friction: 0.1, angularDamping: 2,
  shapes: [box(0.5, 0.2, 0.95, 0), box(0.1, 0.27, 0.5, 0, 0, { finish: { metal: 'hazard', detail: 'plate' } })],
  finish: { metal: 'dark', detail: 'plate', rust: 0.2 },
});

defineKind('ramHead', {
  cat: 'part', bullet: true, density: 0.5, friction: 0.1, restitution: 0.05,
  shapes: [
    box(0.55, 0.07, 1.05, 0, 0, { dmg: 0, density: 0.3, finish: { metal: 'steel', detail: 'plain' } }),
    poly([[1.5, -0.3], [1.82, -0.3], [1.95, -0.14], [1.95, 0.14], [1.82, 0.3], [1.5, 0.3]], { dmg: 2.2, density: 1.5 }),
  ],
  finish: { metal: 'tungsten', detail: 'plate', rust: 0.1 },
});

export class Ram extends Part {
  static meta = {
    id: 'ram', slot: 'weapon', name: 'Pile Driver', range: 3.2, cooldown: 1.2,
    desc: `Press fire to punch ${STROKE} m towards the cursor. Little damage but very strong knockback. 20 energy, ${COOLDOWN / 60} s cooldown.`,
    tags: ['melee', 'heavy'],
    stats: { Damage: 3, Speed: 2, Reach: 3 },
  };

  build() {
    const p = this.core.getPosition();
    const a = this.freeAngle(this.index ? Math.PI : 0, 2.2);
    this.mount = this.spawn('ramMount', { x: p.x, y: p.y, angle: a });
    this.head = this.spawn('ramHead', { x: p.x, y: p.y, angle: a });
    this.joint(new RevoluteJoint({}, this.core, this.mount.body, Vec2(p.x, p.y)));
    this.piston = this.joint(new PrismaticJoint({
      enableLimit: true, lowerTranslation: 0, upperTranslation: STROKE,
      enableMotor: true, maxMotorForce: RETRACT_FORCE, motorSpeed: RETRACT_SPEED,
    }, this.mount.body, this.head.body, Vec2(p.x, p.y), Vec2(Math.cos(a), Math.sin(a))));
    this.v = [0, 0];   // [stroke ticks left, cooldown ticks]
  }

  step() {
    const v = this.v;
    this.trackAngle(this.mount.body, this.aimAngle(), 70, 7, 40);
    if (v[1] > 0) v[1]--;
    if (this.pressed() && v[1] === 0 && this.spend(20)) {
      v[0] = STROKE_TICKS; v[1] = COOLDOWN;
      this.fx('ram', { a: this.mount.body.getAngle() });
    }
    if (v[0] > 0) {
      v[0]--;
      // Driven into the map, the piston has little to push with: it is a weapon, not a pogo stick.
      this.piston.setMotorSpeed(PUNCH_SPEED);
      this.piston.setMaxMotorForce(touchesSolid(this.head.body) ? PUNCH_FORCE * 0.2 : PUNCH_FORCE);
    } else {
      this.piston.setMotorSpeed(RETRACT_SPEED); this.piston.setMaxMotorForce(RETRACT_FORCE);
    }
  }

  cooldown() { return this.v[1] / COOLDOWN; }
}
