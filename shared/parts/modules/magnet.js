// Electromagnet: hold its key to drag everything in a cone in front of you towards you: crates, barrels, wrecks,
// enemy mechs (each piece of a mech by its own mass, so the whole of it comes). The pull is fierce up close and
// fades to nothing at the edge of its range. Rounds are not touched.
//
// The pull on others is the server's business; the share that pulls back on us is worked out on both sides (from
// whatever the browser's prediction knows of), so the owner feels it at once.
//
// The scene draws the field from the same numbers (RANGE, HALF_ANGLE, MIN_REACH: exported), so the picture is the
// region that is pulled: shown while FLAG.MAGNET is up, turned by the aim and sized by the range (r: already times
// the mech's scale and the Long Cone mod) each 'magnet' event carries.
// Mods (loadout.mods.magnet): Long Cone (LONG_RANGE, not RANGE), Cool Coils (COOL_DRAIN, not DRAIN).
import { Vec2 } from 'planck';
import { FLAG } from '../../constants.js';
import { Part } from '../part.js';

export const RANGE = 14, HALF_ANGLE = 0.5, MIN_REACH = 0.9;
const PULL = 62, MAX_FORCE = 110, DRAIN = 24, RECOIL = 0.25;
const LONG_RANGE = 18;   // Long Cone: m, in place of RANGE
const COOL_DRAIN = 16;   // Cool Coils: energy a second, in place of DRAIN
// m (times the mech's scale); rad either side of the aim; m (times scale) inside which nothing is pulled;
// m/s² at the muzzle; N on one body at most; energy a second; share felt back

export class Magnet extends Part {
  static meta = {
    id: 'magnet', slot: 'module', family: 'magnet', btn: 'MAGNET', name: 'Electromagnet', cost: 2,
    desc: `Hold to pull crates and enemy mechs in a cone towards you, up to ${RANGE} m away and harder when closer. Rounds are unaffected. ${DRAIN} energy a second.`,
    facts: `${RANGE} m cone · up to ${PULL} m/s² of pull · ${DRAIN} energy/s`,
    tags: ['utility'],
    mods: [
      { id: 'longCone', name: 'Long Cone', cost: 1, desc: `The cone reaches ${LONG_RANGE} m instead of ${RANGE} m.` },
      { id: 'coolCoils', name: 'Cool Coils', cost: 1, desc: `Costs ${COOL_DRAIN} energy a second instead of ${DRAIN}.` },
    ],
  };

  build() {
    this.range = this.has('longCone') ? LONG_RANGE : RANGE;
    this.drainRate = this.has('coolCoils') ? COOL_DRAIN : DRAIN;
    this.pulling = false;   // this tick's outcome, for the HUD
  }

  step() {
    this.pulling = false;
    if (!this.held() || !this.drain(this.drainRate)) return;
    this.pulling = true;
    const x = this.mech.x, y = this.mech.y, aim = this.aimDir(), k = this.mech.scale, R = this.range * k;
    if (this.pressed() || this.sim.tick % 8 === 0) this.fx('magnet', { x, y, a: Math.atan2(aim.y, aim.x), r: R });
    const cosCone = Math.cos(HALF_ANGLE);
    let rx = 0, ry = 0;
    for (const ent of this.sim.entsInCircle(x, y, R)) {
      if (ent.mech === this.mech || ent.kind.cat === 'proj' || ent.kind.fx || !ent.body.isDynamic()) continue;
      if (ent.mech && ent.mech.invuln > 0) continue;   // spawn protection
      const body = ent.body, c = body.getWorldCenter();
      let dx = c.x - x, dy = c.y - y;
      const d = Math.hypot(dx, dy);
      if (d >= R || d < MIN_REACH * k) continue;
      dx /= d; dy /= d;
      if (dx * aim.x + dy * aim.y < cosCone) continue;
      const f = Math.min(body.getMass() * PULL * (1 - d / R), MAX_FORCE);
      if (this.sim.auth) body.applyForceToCenter(Vec2(-dx * f, -dy * f), true);
      rx += dx * f; ry += dy * f;
    }
    // A little of it pulls back on us.
    if (rx || ry) this.core.applyForceToCenter(Vec2(rx * RECOIL, ry * RECOIL), true);
  }

  active() { return this.pulling; }
  flags() { return this.pulling ? FLAG.MAGNET : 0; }
}
