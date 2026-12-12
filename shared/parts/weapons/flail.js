// Flail: a spiked ball on a chain of jointed links, hung from a short hub on the sword's pin. The spin keys turn
// the hub (the sword's own step: same keys, same power) and the chain drags the ball round after it; the brake
// stops the hub dead, but the ball carries on and wraps. It hits by momentum: the ball's impulse, nothing else.
// The chain is real: it wraps, tangles and whips round corners.
// Mods: only those that work on a ball (Counterweight, Serrated Edge, Hot Edge); no second blade, no clutch, no parry.
import { Vec2, RevoluteJoint, RopeJoint } from 'planck';
import { defineKind, box, circle, ngon, poly } from '../../kinds.js';
import { Sword, BLADE_HOOKS } from './sword.js';

const HUB = 1.2, LINKS = 3, HALF = 0.25, BALL_R = 0.34;
const REACH = HUB + LINKS * HALF * 2 + BALL_R * 1.5 + 0.16;

defineKind('flailHub', {
  cat: 'part', density: 0.8, friction: 0.3, restitution: 0, dmg: 0,
  shapes: [poly([[0.45, -0.12], [HUB - 0.08, -0.08], [HUB + 0.04, 0], [HUB - 0.08, 0.08], [0.45, 0.12]], { dmg: 0 })],
  finish: { metal: 'dark', detail: 'plain', rust: 0.2 },
});

defineKind('flailLink', {
  cat: 'part', density: 0.8, friction: 0.1, angularDamping: 0.6, linearDamping: 0.1, dmg: 0,
  shapes: [box(HALF + 0.03, 0.06)],
  finish: { metal: 'dark', detail: 'plain', rust: 0.3 },
});

const SPIKE = { density: 0.1, dmg: 5, min: 2.5, finish: { metal: 'steel', detail: 'spikes' } };
defineKind('flailBall', {
  cat: 'part', bullet: true, density: 1.2, friction: 0.1, restitution: 0.2, angularDamping: 0.8, linearDamping: 0.1,
  shapes: [
    circle(BALL_R, 0, 0, { dmg: 5, min: 2.5 }),
    ngon(4, BALL_R + 0.16, 0, 0, 0, SPIKE),
    ngon(4, BALL_R + 0.16, 0, 0, Math.PI / 4, SPIKE),
  ],
  finish: { metal: 'tungsten', detail: 'plate', rust: 0.2 },
  ...BLADE_HOOKS,
});

const BALL_MODS = ['counterweight', 'serrated', 'hotEdge'];

export class Flail extends Sword {
  static meta = {
    ...Sword.meta, id: 'flail', parent: 'sword', cost: 2, name: 'Flail', range: 3.2,
    desc: 'A spiked ball on a chain, whirled round on the sword\'s pin. Slow to wind up and it cannot be stopped dead, but the ball hits by sheer momentum and the chain whips round cover.',
    tags: ['melee'],
    // Drag on the hub: with the core swung about by the ball it holds the whirl to about 9 rad/s (ball ~13 m/s).
    drag: 0.25,
    mods: Sword.meta.mods.filter((m) => BALL_MODS.includes(m.id)),
  };

  build() {
    const p = this.core.getPosition();
    const a = this.freeAngle(this.index ? Math.PI : 0, REACH);
    const dx = Math.cos(a), dy = Math.sin(a);
    this.ent = this.spawn('flailHub', { x: p.x, y: p.y, angle: a });
    this.pin = this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    let prev = this.ent.body, d = HUB;
    for (let i = 0; i < LINKS; i++) {
      const link = this.spawn('flailLink', { x: p.x + dx * (d + HALF), y: p.y + dy * (d + HALF), angle: a });
      this.joint(new RevoluteJoint({}, prev, link.body, Vec2(p.x + dx * d, p.y + dy * d)));
      prev = link.body; d += HALF * 2;
    }
    this.ball = this.spawn('flailBall', { x: p.x + dx * (d + BALL_R * 0.5), y: p.y + dy * (d + BALL_R * 0.5), angle: a });
    this.joint(new RevoluteJoint({}, prev, this.ball.body, Vec2(p.x + dx * d, p.y + dy * d)));
    // A rope from the hub's tip to the ball carries the load, so the light links are never stretched by the ball.
    this.joint(new RopeJoint({ maxLength: d - HUB + BALL_R * 0.5 + 0.04, localAnchorA: Vec2(HUB, 0), localAnchorB: Vec2(0, 0) }, this.ent.body, this.ball.body));
    this.floats = !!this.mech.body.meta.floats;
    this.tune(false);
  }
}
