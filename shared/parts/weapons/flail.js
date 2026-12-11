// Flail: a spiked ball on a chain of jointed links. Swing it by circling the cursor; fire yanks the ball
// straight at the cursor. The chain is real: it wraps, tangles and whips round corners.
import { Vec2, RevoluteJoint, RopeJoint } from 'planck';
import { defineKind, box, circle, ngon } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const LINKS = 5, HALF = 0.22, BALL_R = 0.34;
const REACH = LINKS * HALF * 2 + BALL_R;
const COOLDOWN = sec(0.6), YANK = 24;

defineKind('flailLink', {
  cat: 'part', density: 1.3, friction: 0.1, angularDamping: 0.6, linearDamping: 0.1, dmg: 0,
  shapes: [box(HALF + 0.03, 0.06)],
  finish: { metal: 'dark', detail: 'plain', rust: 0.3 },
});

defineKind('flailBall', {
  cat: 'part', bullet: true, density: 1.5, friction: 0.1, restitution: 0.2, angularDamping: 0.8, linearDamping: 0.15,
  shapes: [
    circle(BALL_R, 0, 0, { dmg: 2.6, flat: 3 }),
    ngon(4, BALL_R + 0.16, 0, 0, 0, { density: 0.1, dmg: 2.6, flat: 3, finish: { metal: 'steel', detail: 'spikes' } }),
    ngon(4, BALL_R + 0.16, 0, 0, Math.PI / 4, { density: 0.1, dmg: 2.6, flat: 3, finish: { metal: 'steel', detail: 'spikes' } }),
  ],
  finish: { metal: 'tungsten', detail: 'plate', rust: 0.2 },
});

export class Flail extends Part {
  static meta = {
    id: 'flail', slot: 'weapon', name: 'Flail', range: 2.8, cooldown: 0.6,
    desc: 'A spiked ball on a chain. Whirl it with the cursor, then fire to yank it at your target.',
    tags: ['melee'],
    stats: { Damage: 4, Speed: 3, Reach: 3 },
  };

  build() {
    const p = this.core.getPosition();
    const a = this.freeAngle(this.index ? Math.PI * 0.75 : Math.PI * 0.25, REACH + 0.5);
    const dx = Math.cos(a), dy = Math.sin(a);
    let prev = this.core, d = 0;
    for (let i = 0; i < LINKS; i++) {
      const link = this.spawn('flailLink', { x: p.x + dx * (d + HALF), y: p.y + dy * (d + HALF), angle: a });
      this.joint(new RevoluteJoint({}, prev, link.body, Vec2(p.x + dx * d, p.y + dy * d)));
      prev = link.body; d += HALF * 2;
    }
    this.ball = this.spawn('flailBall', { x: p.x + dx * (d + BALL_R * 0.5), y: p.y + dy * (d + BALL_R * 0.5), angle: a });
    this.joint(new RevoluteJoint({}, prev, this.ball.body, Vec2(p.x + dx * d, p.y + dy * d)));
    // A rope from core to ball carries the load, so the light links are never stretched by the heavy ball.
    this.joint(new RopeJoint({ maxLength: d + BALL_R * 0.5 + 0.04, localAnchorA: Vec2(0, 0), localAnchorB: Vec2(0, 0) }, this.core, this.ball.body));
    this.v = [0];   // [cooldown ticks]
  }

  step(input) {
    const ball = this.ball.body, core = this.core;
    const bp = ball.getPosition(), cp = core.getPosition();
    // Towards the cursor, measured from the ball.
    let tx = cp.x + input.aimX - bp.x, ty = cp.y + input.aimY - bp.y;
    const td = Math.hypot(tx, ty);
    if (td > 0.001) { tx /= td; ty /= td; } else { tx = 1; ty = 0; }
    const m = ball.getMass();

    // A gentle lead so the ball follows the cursor round and can be wound up. The core pushes back, so steering
    // the ball moves the mech's centre of mass nowhere: the flail is not an engine.
    const steer = Math.min(td, 1.5) * 9 * m;
    ball.applyForceToCenter(Vec2(tx * steer, ty * steer), true);
    core.applyForceToCenter(Vec2(-tx * steer, -ty * steer), true);

    if (this.v[0] > 0) this.v[0]--;
    if (this.pressed() && this.v[0] === 0 && this.spend(12)) {
      this.v[0] = COOLDOWN;
      const j = m * YANK;
      ball.applyLinearImpulse(Vec2(tx * j, ty * j), ball.getWorldCenter(), true);
      // The rest of the mech takes the reaction (the same velocity change for every piece), so the yank throws
      // the ball without moving the mech's centre of mass: it cannot be used to fly.
      let rest = 0;
      for (const ent of this.mech.ents) if (ent !== this.ball) rest += ent.body.getMass();
      const dv = j / rest;
      for (const ent of this.mech.ents) {
        if (ent === this.ball) continue;
        const b = ent.body, bm = b.getMass();
        b.applyLinearImpulse(Vec2(-tx * dv * bm, -ty * dv * bm), b.getWorldCenter(), true);
      }
      this.fx('yank', { x: bp.x, y: bp.y });
    }
  }

  cooldown() { return this.v[0] / COOLDOWN; }
}
