// Platformer: an upright body that runs and jumps like a platform-game hero. Double jump, wall slide and wall
// jump, fast-fall with S, and a short hop when Space is released early.
import { Vec2 } from 'planck';
import { defineKind, poly } from '../../kinds.js';
import { BTN, DT } from '../../constants.js';
import { Part } from '../part.js';

const HW = 0.42, HH = 0.55, C = 0.16;
const REF = 4 * HW * HH - 2 * C * C + 0.5;
const RUN = 9.5, GROUND_ACC = 95, AIR_ACC = 42;
const JUMP = 16.6, WALL_JUMP_X = 10.5, WALL_JUMP_Y = 16, SLIDE = 2.5;

defineKind('walkerCore', {
  cat: 'part', vital: true, usesMaterial: true, fixedRotation: true,
  // Chamfered corners so it never snags on the seams between floor pieces.
  shapes: [poly([[-HW + C, -HH], [HW - C, -HH], [HW, -HH + C], [HW, HH - C], [HW - C, HH], [-HW + C, HH], [-HW, HH - C], [-HW, -HH + C]])],
  density: 1, friction: 0.3, restitution: 0,
  finish: { metal: 'steel', detail: 'plate' },
});

export class Walker extends Part {
  static meta = {
    id: 'walker', slot: 'body', cost: 0, name: 'Platformer', hp: 100,
    desc: 'Runs, double-jumps, slides down walls and kicks off them. Precise and quick on its feet.',
    tags: ['ground', 'mobility'],
    stats: { Speed: 4, Agility: 5, Toughness: 3 },
  };

  build() {
    this.mech.core = this.spawn('walkerCore', { x: this.mech.spawnX, y: this.mech.spawnY });
    // [air jumps left, coyote ticks, wall memory (signed ticks: + = wall on the right), jump buffer, lockout,
    //  1 while rising from its own jump (only then does letting go of Space cut the jump short)]
    this.v = [1, 0, 0, 0, 0, 0];
  }

  step() {
    const body = this.core, v = this.v, m = this.mass();
    const vel = body.getLinearVelocity(), t = this.touching(body);
    const dir = (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    const wall = t.ground ? 0 : t.right ? 1 : t.left ? -1 : 0;

    if (v[4] > 0) v[4]--;
    if (t.ground && v[4] === 0) { v[0] = 1; v[1] = 6; } else if (v[1] > 0) v[1]--;
    if (wall) { v[2] = wall * 8; v[0] = 1; } else if (v[2]) v[2] -= Math.sign(v[2]);
    if (this.justDown(BTN.JUMP)) v[3] = 7; else if (v[3] > 0) v[3]--;

    // Run: steer the horizontal speed towards the target, relative to whatever it stands on.
    let a = 0;
    if (t.ground) a = (dir * RUN * this.boost('run') + t.gvx - vel.x) / DT;
    else if (dir && vel.x * dir < RUN * this.boost('run')) a = (dir * RUN * this.boost('run') - vel.x) / DT;
    const cap = t.ground ? GROUND_ACC : AIR_ACC;
    if (a > cap) a = cap; else if (a < -cap) a = -cap;
    if (wall && wall === dir) a = dir * 4;      // lean on the wall, do not grind into it
    if (a) body.applyForceToCenter(Vec2(a * m * this.heft(REF), 0), true);

    if (v[3] > 0 && v[4] === 0) {
      const hj = this.heft(REF, 0.3);
      if (v[1] > 0) {
        this.boostAll(0, Math.min(0, -JUMP * hj * this.boost('jump') - vel.y));
        v[1] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 0 });
      } else if (v[2] !== 0) {
        const away = -Math.sign(v[2]);
        this.boostAll(away * WALL_JUMP_X * hj - vel.x, -WALL_JUMP_Y * hj - vel.y);
        v[2] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 2 });
      } else if (v[0] > 0) {
        v[0]--; v[3] = 0; v[5] = 1;
        this.boostAll(0, Math.min(0, -JUMP * 0.97 * hj * this.boost('jump') - vel.y)); this.fx('jump', { k: 1 });
      }
    }

    if (v[5] && (vel.y >= 0 || (t.ground && v[4] === 0))) v[5] = 0;
    if (!t.ground) {
      let ay = 0;
      if (wall && wall === dir && vel.y > SLIDE) ay -= Math.min((vel.y - SLIDE) / DT, 70);   // wall slide
      if (this.down(BTN.DOWN) && vel.y < 34) ay += 45;                                       // fast fall
      else if (v[5] && !this.down(BTN.JUMP) && vel.y < -3) ay += 34;                         // short hop
      if (ay) body.applyForceToCenter(Vec2(0, ay * m), true);
    }
  }
}

export class SpringLegs extends Walker {
  static meta = {
    ...Walker.meta, id: 'springLegs', parent: 'walker', cost: 2, name: 'Spring Legs',
    desc: 'Platformer on coiled legs: 10% faster on the ground and jumps 20% harder.',
    boost: { run: 1.1, jump: 1.2 },
  };
}
