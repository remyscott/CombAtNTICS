// Sticky Launcher: lobs a grenade that welds itself (WeldJoint) to the first thing it touches - floor, crate
// or mech - and explodes when its fuse runs out. Stick one to somebody and they carry it to their friends.
import { Vec2, RevoluteJoint, WeldJoint } from 'planck';
import { defineKind, box, circle } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const COOLDOWN = sec(1.1), SPEED = 27, MUZZLE = 1.25;
export const STICKY_FUSE = 1.8;
const RADIUS = 4.6, DAMAGE = 50, IMPULSE = 17;

defineKind('stickyLauncher', {
  cat: 'part', density: 0.4, friction: 0.1, angularDamping: 2,
  shapes: [box(0.36, 0.16, 0.8, 0), box(0.1, 0.2, 1.1, 0, 0, { finish: { metal: 'hazard', detail: 'plate' } })],
  finish: { metal: 'dark', detail: 'plain', rust: 0.15 },
});

defineKind('stickyBomb', {
  cat: 'proj', predict: false, bullet: true, density: 0.8, friction: 0.9, restitution: 0, ttl: STICKY_FUSE,
  linearDamping: 0.1, angularDamping: 1,
  shapes: [circle(0.2)],
  finish: { metal: 'hazard', detail: 'spikes' },
  glow: { color: 0xff4a2a, radius: 1.8, intensity: 0.9 },
  hit(sim, ent, other, point) {
    if (ent.data.stuck) return;
    ent.data.stuck = true;
    const target = other ? other.body : sim.ground;
    sim.world.createJoint(new WeldJoint({}, target, ent.body, Vec2(point.x, point.y)));
    sim.emit({ t: 'stick', id: ent.id, to: other ? other.id : 0, x: point.x, y: point.y });
  },
  expire(sim, ent) {
    const p = ent.body.getPosition();
    sim.explode(p.x, p.y, RADIUS, DAMAGE, IMPULSE, ent.owner);
  },
});

export class Sticky extends Part {
  static meta = {
    id: 'sticky', slot: 'weapon', name: 'Sticky Launcher', range: 14, cooldown: 1.1,
    desc: `Grenades that stick to what they hit and explode ${STICKY_FUSE} s after launch: ${DAMAGE} damage in ${RADIUS} m. 24 energy, ${COOLDOWN / 60 } s cooldown.`,
    tags: ['ranged', 'heavy'],
    stats: { Damage: 4, Speed: 2, Reach: 3 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('stickyLauncher', { x: p.x, y: p.y, angle: this.index ? Math.PI : 0 });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.v = [0];   // [cooldown ticks]
  }

  step() {
    const body = this.ent.body;
    this.trackAngle(body, this.aimAngle(), 40, 2.5, 30);
    if (this.v[0] > 0) this.v[0]--;
    if (!this.pressed() || this.v[0] > 0 || !this.spend(24)) return;
    this.v[0] = COOLDOWN;
    const a = body.getAngle(), dx = Math.cos(a), dy = Math.sin(a);
    this.kick(-dx * 1.2, -dy * 1.2);
    this.fx('shot', { w: 'sticky' });
    if (!this.sim.auth) return;
    const p = body.getPosition(), cv = this.core.getLinearVelocity();
    this.sim.spawn('stickyBomb', {
      x: p.x + dx * MUZZLE, y: p.y + dy * MUZZLE, vx: dx * SPEED + cv.x * 0.5, vy: dy * SPEED + cv.y * 0.5,
      owner: this.pid, group: this.mech.group,
    });
  }

  cooldown() { return this.v[0] / COOLDOWN; }
}
