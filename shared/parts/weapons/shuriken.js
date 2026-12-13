// Shuriken: spinning blades that ricochet. Each one bounces off the map up to three times, so they can be
// banked round corners and off ceilings; the first mech or prop one touches takes the hit.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const COOLDOWN = sec(0.34), SPEED = 36, MUZZLE = 1.15, DAMAGE = 14;
export const SHURIKEN_BOUNCES = 3;

defineKind('shurikenThrower', {
  cat: 'part', density: 0.4, friction: 0.1, angularDamping: 2,
  shapes: [box(0.26, 0.14, 0.72, 0), box(0.05, 0.3, 0.98, 0, 0, { finish: { metal: 'steel', detail: 'blade' } })],
  finish: { metal: 'dark', detail: 'plain', rust: 0.1 },
});

defineKind('shuriken', {
  cat: 'proj', predict: false, bullet: true, gravityScale: 0, density: 0.6, friction: 0, restitution: 1, ttl: 3.2,
  shapes: [
    poly([[-0.3, 0], [0, -0.07], [0.3, 0], [0, 0.07]]),
    poly([[0, -0.3], [0.07, 0], [0, 0.3], [-0.07, 0]]),
  ],
  finish: { metal: 'steel', detail: 'blade' },
  glow: { color: 0xd8f0ff, radius: 1, intensity: 0.5 },
  hit(sim, ent, other, point) {
    if (!other) {
      // The map: ricochet, a limited number of times. One wall touch can start two contacts, so count per tick.
      if (ent.data.lastBounce !== sim.tick) { ent.data.lastBounce = sim.tick; ent.data.bounces = (ent.data.bounces || 0) + 1; }
      sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xd8f0ff });
      if (ent.data.bounces > SHURIKEN_BOUNCES) { sim.despawn(ent); return; }
      // A spinning star would trade most of its speed for spin on every bounce; keep it flying at full pace.
      const v = ent.body.getLinearVelocity(), s = v.length();
      if (s > 1) ent.body.setLinearVelocity(Vec2(v.x * SPEED / s, v.y * SPEED / s));
      return;
    }
    sim.damage(other, DAMAGE, ent.owner, 'kinetic', point.x, point.y);
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0xd8f0ff });
    sim.despawn(ent);
  },
});

export class Shuriken extends Part {
  static meta = {
    id: 'shuriken', slot: 'weapon', name: 'Shuriken', range: 18, cooldown: 0.34,
    desc: `Hold fire to throw stars: ${DAMAGE} damage, 8 energy, one every ${COOLDOWN / 60} s. They bounce off walls up to ${SHURIKEN_BOUNCES} times.`,
    tags: ['ranged'],
    stats: { Damage: 3, Speed: 4, Reach: 4 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('shurikenThrower', { x: p.x, y: p.y, angle: this.index ? Math.PI : 0 });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.v = [0];   // [cooldown ticks]
  }

  step() {
    const body = this.ent.body;
    this.trackAngle(body, this.aimAngle(), 40, 2.5, 30);
    if (this.v[0] > 0) this.v[0]--;
    if (!this.held() || this.v[0] > 0 || !this.spend(8)) return;
    this.v[0] = COOLDOWN;
    const a = body.getAngle(), dx = Math.cos(a), dy = Math.sin(a);
    this.kick(-dx * 0.4, -dy * 0.4);
    this.fx('shot', { w: 'shuriken' });
    if (!this.sim.auth) return;
    const p = body.getPosition();
    this.sim.spawn('shuriken', {
      x: p.x + dx * MUZZLE, y: p.y + dy * MUZZLE, angle: a, vx: dx * SPEED, vy: dy * SPEED, w: 28,
      owner: this.pid, group: this.mech.group,
    });
  }

  cooldown() { return this.v[0] / COOLDOWN; }
}
