// Afterburner: hold for brutal thrust towards the cursor. It empties the energy pool in about a second and a
// half, then needs the reserve to recover before it relights.
import { Vec2 } from 'planck';
import { Part } from '../part.js';

const DRAIN = 85, THRUST = 42, RESTART = 25;

export class Afterburner extends Part {
  static meta = {
    id: 'afterburner', slot: 'module', name: 'Afterburner',
    desc: 'Hold for a violent burn towards your cursor. Drinks energy.',
    tags: ['mobility'],
    stats: { Mobility: 5, Utility: 1 },
  };

  build() { this.v = [0]; }   // [1 = burnt out, waiting for the reserve]

  step() {
    if (this.v[0] && this.mech.energy >= RESTART) this.v[0] = 0;
    if (!this.held() || this.v[0]) return;
    if (!this.drain(DRAIN)) { this.v[0] = 1; this.fx('flameout'); return; }
    const dir = this.aimDir(), f = this.mass() * THRUST;
    this.core.applyForceToCenter(Vec2(dir.x * f, dir.y * f), true);
    if (this.pressed() || this.sim.tick % 5 === 0) this.fx('burn', { x: this.mech.x, y: this.mech.y, dx: dir.x, dy: dir.y });
  }

  cooldown() { return this.v[0] ? Math.max(0, 1 - this.mech.energy / RESTART) : 0; }
}
