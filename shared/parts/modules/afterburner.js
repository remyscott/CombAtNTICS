// Rocket Booster: hold its key for brutal thrust towards the cursor, up to TOP m/s. It drinks DRAIN energy a
// second, so a full battery lasts about a second of burn; when the pool runs dry it flames out and will not relight
// until the battery holds RESTART again.
// Mods (loadout.mods.afterburner): Big Nozzle (WIDE_TOP and WIDE_THRUST in place of TOP and THRUST), Lean Fuel
// (LEAN_DRAIN in place of DRAIN).
import { Vec2 } from 'planck';
import { Part } from '../part.js';

const DRAIN = 85, THRUST = 42, TOP = 22, RESTART = 25;   // energy a second; m/s² of push; m/s it stops adding past; energy to relight
const WIDE_TOP = 26, WIDE_THRUST = 50;                   // Big Nozzle: m/s it stops adding past; m/s² of push
const LEAN_DRAIN = 62;                                   // Lean Fuel: energy a second

export class Afterburner extends Part {
  static meta = {
    id: 'afterburner', slot: 'module', family: 'afterburner', btn: 'BURN', name: 'Rocket Booster', cost: 2,
    desc: `Hold to thrust towards your cursor at ${THRUST} m/s² up to ${TOP} m/s, in the air too. Costs ${DRAIN} energy a second; at 0 it shuts off until you have ${RESTART}.`,
    facts: `${THRUST} m/s² towards the cursor · up to ${TOP} m/s · ${DRAIN} energy/s`,
    tags: ['mobility'],
    mods: [
      { id: 'bigNozzle', name: 'Big Nozzle', cost: 2, desc: `Thrust ${WIDE_THRUST} m/s² up to ${WIDE_TOP} m/s, instead of ${THRUST} m/s² up to ${TOP} m/s.` },
      { id: 'leanFuel', name: 'Lean Fuel', cost: 1, desc: `Costs ${LEAN_DRAIN} energy a second instead of ${DRAIN}.` },
    ],
  };

  build() {
    this.v = [0];   // v: [1 = burnt out, waiting for the reserve]
    this.burning = false;
    this.top = this.has('bigNozzle') ? WIDE_TOP : TOP;
    this.thrust = this.has('bigNozzle') ? WIDE_THRUST : THRUST;
    this.drainRate = this.has('leanFuel') ? LEAN_DRAIN : DRAIN;
  }

  step() {
    this.burning = false;
    if (this.v[0] && this.mech.energy >= RESTART) this.v[0] = 0;
    if (!this.held() || this.v[0]) return;
    if (!this.drain(this.drainRate)) { this.v[0] = 1; this.fx('flameout', { x: this.mech.x, y: this.mech.y }); return; }
    this.burning = true;
    const dir = this.aimDir(), cv = this.core.getLinearVelocity();
    if (cv.x * dir.x + cv.y * dir.y < this.top * this.mech.scale) {
      const f = this.mass() * this.thrust;
      this.core.applyForceToCenter(Vec2(dir.x * f, dir.y * f), true);
    }
    if (this.pressed() || this.sim.tick % 5 === 0) this.fx('burn', { x: this.mech.x, y: this.mech.y, dx: dir.x, dy: dir.y });
  }

  active() { return this.burning; }
  cooldown() { return this.v[0] ? Math.max(0, 1 - this.mech.energy / RESTART) : 0; }
}
