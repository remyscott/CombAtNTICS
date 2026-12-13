// Rocket Booster: hold its key for brutal thrust towards the cursor, up to TOP m/s. It drinks DRAIN energy a
// second, so a full battery lasts about a second of burn; when the pool runs dry it flames out and will not relight
// until the battery holds RESTART again.
import { Vec2 } from 'planck';
import { Part } from '../part.js';

const DRAIN = 85, THRUST = 42, TOP = 22, RESTART = 25;   // energy a second; m/s² of push; m/s it stops adding past; energy to relight

export class Afterburner extends Part {
  static meta = {
    id: 'afterburner', slot: 'module', family: 'afterburner', btn: 'BURN', name: 'Rocket Booster', cost: 2,
    desc: `Hold for a violent burn towards your cursor, up to ${TOP} m/s, in any direction, in the air too. It drinks ${DRAIN} energy a second; run the battery dry and it flames out until it holds ${RESTART} again.`,
    facts: `${THRUST} m/s² towards the cursor · up to ${TOP} m/s · ${DRAIN} energy/s`,
    tags: ['mobility'],
  };

  build() { this.v = [0]; this.burning = false; }   // v: [1 = burnt out, waiting for the reserve]

  step() {
    this.burning = false;
    if (this.v[0] && this.mech.energy >= RESTART) this.v[0] = 0;
    if (!this.held() || this.v[0]) return;
    if (!this.drain(DRAIN)) { this.v[0] = 1; this.fx('flameout', { x: this.mech.x, y: this.mech.y }); return; }
    this.burning = true;
    const dir = this.aimDir(), cv = this.core.getLinearVelocity();
    if (cv.x * dir.x + cv.y * dir.y < TOP * this.mech.scale) {
      const f = this.mass() * THRUST;
      this.core.applyForceToCenter(Vec2(dir.x * f, dir.y * f), true);
    }
    if (this.pressed() || this.sim.tick % 5 === 0) this.fx('burn', { x: this.mech.x, y: this.mech.y, dx: dir.x, dy: dir.y });
  }

  active() { return this.burning; }
  cooldown() { return this.v[0] ? Math.max(0, 1 - this.mech.energy / RESTART) : 0; }
}
