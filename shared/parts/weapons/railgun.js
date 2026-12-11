// Railgun: hold fire to charge, release to loose a dense slug. The slug carries no scripted damage at all: it
// is simply heavy and very fast, and the Sim turns the impulse of the impact into damage. Kicks like a mule.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const FULL = sec(1.1), MIN = sec(0.2), COOLDOWN = sec(0.7);
const MUZZLE = 1.75, SPEED_MIN = 30, SPEED_MAX = 100;

defineKind('railgun', {
  cat: 'part', density: 0.4, friction: 0.1, angularDamping: 2,
  shapes: [
    box(0.62, 0.05, 1.05, -0.1, 0, { finish: { metal: 'steel', detail: 'plain' } }),
    box(0.62, 0.05, 1.05, 0.1, 0, { finish: { metal: 'steel', detail: 'plain' } }),
    box(0.2, 0.2, 0.55, 0),
  ],
  finish: { metal: 'dark', detail: 'plate', rust: 0.05 },
  glow: { color: 0x58c8ff, radius: 1.2, intensity: 0.4 },
});

defineKind('railSlug', {
  cat: 'proj', predict: false, bullet: true, gravityScale: 0.05, density: 2, friction: 0.1, restitution: 0, ttl: 1.4,
  dmg: 5.5,
  shapes: [box(0.24, 0.06)],
  finish: { metal: 'tungsten', detail: 'plain' },
  glow: { color: 0x7fd8ff, radius: 2.4, intensity: 1.3 },
  hit(sim, ent, other, point) {
    sim.emit({ t: 'spark', x: point.x, y: point.y, c: 0x7fd8ff, big: 1 });
    sim.despawn(ent);
  },
});

export class Railgun extends Part {
  static meta = {
    id: 'railgun', slot: 'weapon', name: 'Railgun', range: 30, cooldown: 0.7,
    desc: 'Hold to charge, release to fire a slug that hits with pure momentum. Mind the recoil.',
    tags: ['ranged', 'heavy'],
    stats: { Damage: 5, Speed: 1, Reach: 5 },
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('railgun', { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, 1.8) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.v = [0, 0];   // [cooldown ticks, charge ticks]
  }

  step() {
    const body = this.ent.body, v = this.v;
    this.trackAngle(body, this.aimAngle(), 45, 3.2, 30);
    if (v[0] > 0) { v[0]--; return; }
    if (this.held()) {
      // Charging costs energy; at full charge a trickle holds it. With no energy the charge just stalls.
      if (v[1] < FULL) {
        if (this.drain(34)) { if (v[1] === 0) this.fx('charge', { w: 'rail' }); v[1]++; }
      } else this.drain(6);
      return;
    }
    if (v[1] === 0) return;
    const c = v[1] / FULL;
    v[1] = 0;
    if (c * FULL < MIN) { this.fx('fizzle', { w: 'rail' }); return; }
    v[0] = COOLDOWN;
    const a = body.getAngle(), dx = Math.cos(a), dy = Math.sin(a);
    const recoil = 2.5 + 8.5 * c;
    this.kick(-dx * recoil, -dy * recoil);
    this.fx('shot', { w: 'rail', c });
    if (!this.sim.auth) return;
    const p = body.getPosition(), speed = SPEED_MIN + (SPEED_MAX - SPEED_MIN) * c;
    this.sim.spawn('railSlug', {
      x: p.x + dx * MUZZLE, y: p.y + dy * MUZZLE, angle: a, vx: dx * speed, vy: dy * speed,
      owner: this.pid, group: this.mech.group,
    });
  }

  cooldown() { return this.v[0] / COOLDOWN; }
  charge() { return this.v[1] / FULL; }
}
