// Platformer: a torso riding on one sprung foot, like n-gon's player. The foot is a real body: it is what
// stands on the ground, it soaks up landings on its spring, and "am I standing?" means "is the foot down?".
// Runs and jumps like a platform-game hero: wall slide and wall jump, fast-fall with S, and a short hop when
// Space is released early. One jump per take-off; the Jump Jets upgrade adds a second in the air. Running and jumping cost a little energy; with none it limps.
import { Vec2, WheelJoint } from 'planck';
import { defineKind, poly, box } from '../../kinds.js';
import { BTN, DT } from '../../constants.js';
import { Part } from '../part.js';

const HW = 0.42, HH = 0.4, C = 0.16;            // torso half-size and corner chamfer
const FOOT_Y = 0.62, FW = 0.3, FH = 0.08;       // foot centre below the torso's, half-size
const REF = 4 * HW * HH - 2 * C * C + 0.14 + 0.5;
const RUN = 9.5, GROUND_ACC = 95, AIR_ACC = 42;
const JUMP = 16.6, WALL_JUMP_X = 10.5, WALL_JUMP_Y = 16, SLIDE = 2.5;
const RUN_COST = 1.5, JUMP_COST = 2, JET_COST = 8;   // energy per second running; per jump; per air jump

defineKind('walkerCore', {
  cat: 'part', vital: true, usesMaterial: true, fixedRotation: true,
  // Chamfered corners so it never snags on the seams between floor pieces.
  shapes: [poly([[-HW + C, -HH], [HW - C, -HH], [HW, -HH + C], [HW, HH - C], [HW - C, HH], [-HW + C, HH], [-HW, HH - C], [-HW, -HH + C]])],
  density: 1, friction: 0.3, restitution: 0,
  finish: { metal: 'steel', detail: 'plate' },
});

// The foot: a sole with rounded ends (so it rides over seams and steps) and a shin up into the torso.
defineKind('walkerFoot', {
  cat: 'part', hull: true, usesMaterial: true, fixedRotation: true,
  shapes: [
    poly([[-FW + 0.06, -FH], [FW - 0.06, -FH], [FW, -0.01], [FW - 0.08, FH], [-FW + 0.08, FH], [-FW, -0.01]]),
    box(0.07, 0.17, 0, -FH - 0.17, 0, { finish: { metal: 'dark', detail: 'plain' } }),
  ],
  density: 1, friction: 0.3, restitution: 0, dmg: 0,
  finish: { metal: 'steel', detail: 'grip' },
});

export class Walker extends Part {
  static meta = {
    id: 'walker', slot: 'body', cost: 0, name: 'Platformer', hp: 100,
    desc: 'A torso on one sprung foot. Runs, jumps, slides down walls and kicks off them. Precise and quick.',
    airJumps: 0,   // jumps it may make without touching anything (Jump Jets: 1)
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump`,
    tags: ['ground', 'mobility'],
    stats: { Speed: 4, Agility: 5, Toughness: 3 },
  };

  build() {
    const x = this.mech.spawnX, y = this.mech.spawnY;
    this.mech.core = this.spawn('walkerCore', { x, y });
    this.foot = this.spawn('walkerFoot', { x, y: y + FOOT_Y });
    // A WheelJoint is a spring along one axis; both bodies have fixed rotation, so the foot only pumps up and down.
    this.leg = this.joint(new WheelJoint({ frequencyHz: 9, dampingRatio: 0.9 }, this.core, this.foot.body, Vec2(x, y + FOOT_Y), Vec2(0, 1)));
    // [air jumps left, coyote ticks, wall memory (signed ticks: + = wall on the right), jump buffer, lockout,
    //  1 while rising from its own jump (only then does letting go of Space cut the jump short)]
    this.v = [this.meta.airJumps, 0, 0, 0, 0, 0];
  }

  step() {
    const body = this.core, v = this.v, m = this.mass();
    const vel = body.getLinearVelocity();
    // Standing is the foot's business; walls can be met by either piece.
    const tf = this.touching(this.foot.body);
    let ground = tf.ground, gvx = tf.gvx, right = tf.right, left = tf.left;
    const tc = this.touching(body);
    if (tc.ground && !ground) { ground = true; gvx = tc.gvx; }
    right = right || tc.right; left = left || tc.left;
    const dir = (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    const wall = ground ? 0 : right ? 1 : left ? -1 : 0;

    if (v[4] > 0) v[4]--;
    if (ground && v[4] === 0) { v[0] = this.meta.airJumps; v[1] = 6; } else if (v[1] > 0) v[1]--;
    if (wall) { v[2] = wall * 8; v[0] = this.meta.airJumps; } else if (v[2]) v[2] -= Math.sign(v[2]);
    if (this.justDown(BTN.JUMP)) v[3] = 7; else if (v[3] > 0) v[3]--;

    // Run: steer the horizontal speed towards the target, relative to whatever it stands on.
    const drive = dir ? this.moveEnergy(RUN_COST) : 1;
    const run = RUN * this.boost('run') * drive;
    let a = 0;
    if (ground) a = (dir * run + gvx - vel.x) / DT;
    else if (dir && vel.x * dir < run) a = (dir * run - vel.x) / DT;
    const cap = ground ? GROUND_ACC : AIR_ACC;
    if (a > cap) a = cap; else if (a < -cap) a = -cap;
    if (wall && wall === dir) a = dir * 4;      // lean on the wall, do not grind into it
    if (a) body.applyForceToCenter(Vec2(a * m * this.heft(REF), 0), true);

    const jet = v[1] <= 0 && v[2] === 0;   // nothing to push off: only the jet can do it, and only with the energy
    if (v[3] > 0 && v[4] === 0 && (!jet || (v[0] > 0 && this.mech.energy >= JET_COST && !this.mech.brownout))) {
      // A jump with nothing in the tank is a weak one.
      const hj = this.heft(REF, 0.3) * (jet || this.moveBurst(JUMP_COST) === 1 ? 1 : 0.75);
      if (v[1] > 0) {
        this.boostAll(0, Math.min(0, -JUMP * hj * this.boost('jump') - vel.y));
        v[1] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 0 });
      } else if (v[2] !== 0) {
        const away = -Math.sign(v[2]);
        this.boostAll(away * WALL_JUMP_X * hj - vel.x, -WALL_JUMP_Y * hj - vel.y);
        v[2] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 2 });
      } else {
        this.mech.energy -= JET_COST;
        v[0]--; v[3] = 0; v[5] = 1;
        this.boostAll(0, Math.min(0, -JUMP * 0.97 * hj * this.boost('jump') - vel.y)); this.fx('jump', { k: 1 });
      }
    }

    if (v[5] && (vel.y >= 0 || (ground && v[4] === 0))) v[5] = 0;
    if (!ground) {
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
    ...Walker.meta, id: 'springLegs', parent: 'walker', cost: 2, name: 'Spring Leg',
    desc: 'Platformer on a coiled leg: 10% faster on the ground and jumps 20% harder.',
    boost: { run: 1.1, jump: 1.2 },
  };
}

export class JumpJets extends Walker {
  static meta = {
    ...Walker.meta, id: 'jumpJets', parent: 'walker', cost: 2, name: 'Jump Jets', airJumps: 1,
    desc: 'Platformer with a jet under the foot: one more jump in mid-air, for 8 energy. Touching a wall or the ground rearms it.',
  };
}
