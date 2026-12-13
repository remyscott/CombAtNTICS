// Pulse: a shockwave centred on the mech. Everything nearby - mechs, crates, incoming projectiles - is thrown
// outward and mechs and props take blast damage, strongest at point-blank.
import { Vec2 } from 'planck';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const COOLDOWN = sec(3.5), RADIUS = 6.5, DAMAGE = 34, PUSH = 26;

export class Pulse extends Part {
  static meta = {
    id: 'pulse', slot: 'module', name: 'Pulse', cooldown: 3.5,
    desc: `Shockwave that pushes mechs, crates and shots away within ${RADIUS} m and deals up to ${DAMAGE} damage at point-blank. 35 energy, ${COOLDOWN / 60} s cooldown.`,
    tags: ['defence'],
    stats: { Mobility: 1, Utility: 4 },
  };

  build() { this.v = [0]; }   // [cooldown ticks]

  step() {
    if (this.v[0] > 0) this.v[0]--;
    if (!this.pressed() || this.v[0] > 0 || !this.spend(35)) return;
    this.v[0] = COOLDOWN;
    const x = this.mech.x, y = this.mech.y;
    this.fx('pulse', { x, y, r: RADIUS });
    if (!this.sim.auth) return;
    for (const ent of this.sim.entsInCircle(x, y, RADIUS)) {
      if (ent.mech === this.mech || !ent.body.isDynamic()) continue;
      const body = ent.body, c = body.getWorldCenter();
      let dx = c.x - x, dy = c.y - y;
      const d = Math.hypot(dx, dy) || 0.001;
      const f = Math.max(0, 1 - d / RADIUS);
      if (f <= 0) continue;
      dx /= d; dy /= d;
      if (ent.kind.cat === 'proj') {
        // Projectiles are turned around outright, and become ours: they now pass through this mech and can hit
        // the one that fired them.
        const s = Math.max(body.getLinearVelocity().length(), 20);
        body.setLinearVelocity(Vec2(dx * s, dy * s));
        if (ent.owner !== this.pid) {
          ent.owner = this.pid; ent.ownerTick = this.sim.tick;
          for (let fx = body.getFixtureList(); fx; fx = fx.getNext()) fx.setFilterGroupIndex(this.mech.group);
        }
        continue;
      }
      // Same velocity change for every piece of a mech, so it is thrown as a whole.
      const m = body.getMass(), dv = PUSH * (0.35 + 0.65 * f);
      body.applyLinearImpulse(Vec2(dx * dv * m, dy * dv * m), c, true);
      this.sim.damage(ent, DAMAGE * f, this.pid, 'blast', c.x, c.y);
    }
  }

  cooldown() { return this.v[0] / COOLDOWN; }
}
