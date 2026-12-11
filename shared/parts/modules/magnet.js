// Magnet: hold to drag everything in a cone in front of you towards you - crates, barrels, enemy mechs. The
// pull is fierce up close and fades to nothing at the edge of its range.
import { Vec2 } from 'planck';
import { Part } from '../part.js';

const RANGE = 14, HALF_ANGLE = 0.5, PULL = 62, MAX_FORCE = 110, DRAIN = 24;

export class Magnet extends Part {
  static meta = {
    id: 'magnet', slot: 'module', name: 'Magnet',
    desc: 'Hold to haul props and enemies in a cone towards you. Stronger the closer they are.',
    tags: ['utility'],
    stats: { Mobility: 1, Utility: 5 },
  };

  step() {
    if (!this.held() || !this.drain(DRAIN)) return;
    const x = this.mech.x, y = this.mech.y, aim = this.aimDir();
    if (this.pressed() || this.sim.tick % 8 === 0) this.fx('magnet', { x, y, a: Math.atan2(aim.y, aim.x), r: RANGE });
    // The pull on others is the server's business; the share that pulls back on us is worked out on both sides
    // (from whatever the browser's prediction knows of), so the owner feels it at once.
    const cosCone = Math.cos(HALF_ANGLE);
    let rx = 0, ry = 0;
    for (const ent of this.sim.entsInCircle(x, y, RANGE)) {
      if (ent.mech === this.mech || ent.kind.cat === 'proj' || !ent.body.isDynamic()) continue;
      const body = ent.body, c = body.getWorldCenter();
      let dx = c.x - x, dy = c.y - y;
      const d = Math.hypot(dx, dy);
      if (d >= RANGE || d < 0.9) continue;
      dx /= d; dy /= d;
      if (dx * aim.x + dy * aim.y < cosCone) continue;
      const f = Math.min(body.getMass() * PULL * (1 - d / RANGE), MAX_FORCE);
      if (this.sim.auth) body.applyForceToCenter(Vec2(-dx * f, -dy * f), true);
      rx += dx * f; ry += dy * f;
    }
    // A little of it pulls back on us.
    if (rx || ry) this.core.applyForceToCenter(Vec2(rx * 0.25, ry * 0.25), true);
  }
}
