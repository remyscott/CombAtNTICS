// Bolt Gun: a small turret that tracks the cursor and fires fast energy bolts, on the weapon's fire key.
// The basic energy gun.
// The turret body and its recoil are predicted; the bolts are server-only entities (`predict: false`).
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, circle } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

defineKind('boltgun', {
  cat: 'part', density: 0.4, friction: 0.1, angularDamping: 2,
  shapes: [box(0.38, 0.11, 0.78, 0), box(0.14, 0.17, 0.5, 0)],
  finish: { metal: 'dark', detail: 'plain', rust: 0.1 },
});

defineKind('bolt', {
  cat: 'proj', predict: false, bullet: true, gravityScale: 0.1, density: 0.4, restitution: 0, ttl: 1.6,
  shapes: [circle(0.09)],
  finish: { metal: 'brass', detail: 'plain' },
  glow: { color: 0xffb040, radius: 1.6, intensity: 1 },
  // Anything solid stops a bolt. Blades and shields block it for free; cores and props take the damage.
  hit(sim, ent, other, point) {
    if (other) sim.damage(other, 7, ent.owner, 'energy', point.x, point.y);
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xffb040, e: 'energy' });
    sim.despawn(ent);
  },
});

const MUZZLE = 1.2, SPEED = 52;

export class BoltGun extends Part {
  static meta = {
    id: 'boltgun', slot: 'weapon', name: 'Bolt Gun', range: 16, cost: 1,
    desc: 'Turret that aims at your cursor and fires bolts: 7 damage, 5 energy each. Blades can deflect them.',
    tags: ['ranged'],
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('boltgun', { x: p.x, y: p.y });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.v = [0];   // [cooldown ticks]
  }

  step() {
    const body = this.ent.body;
    this.trackAngle(body, this.aimAngle(), 40, 2.5, 30);
    if (this.v[0] > 0) this.v[0]--;
    if (!this.held() || this.v[0] > 0 || !this.spend(5)) return;
    this.v[0] = sec(0.13);
    const a = body.getAngle(), dx = Math.cos(a), dy = Math.sin(a);
    this.kick(-dx * 0.5, -dy * 0.5);
    this.fx('shot', { w: 'bolt' });
    if (!this.sim.auth) return;
    const p = body.getPosition(), cv = this.core.getLinearVelocity();
    this.sim.spawn('bolt', {
      x: p.x + dx * MUZZLE, y: p.y + dy * MUZZLE, angle: a,
      vx: dx * SPEED + cv.x * 0.5, vy: dy * SPEED + cv.y * 0.5, owner: this.pid, group: this.mech.group,
    });
  }
}
