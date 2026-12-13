// Aegis Plate: a curved plate that swings round the mech on a RevoluteJoint to face the cursor. It is a real body,
// not a field: rounds and bolts stop dead on it, beams and pulse lances end on it (it takes no damage, so what
// they strike there is wasted), blades clang off it. It passes through the map (it would lever a walker off the
// floor otherwise), and a blast still reaches round it to the hull. Left to itself it follows the cursor loosely
// and a heavy blow knocks it aside; hold its key to brace it rigid, for as long as the energy lasts.
//
// (Not the Shield Generator: that is a deflector field, family 'shield'. This is its own family, 'aegis'.)
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box } from '../../kinds.js';
import { CAT } from '../../constants.js';
import { Part } from '../part.js';

export const RADIUS = 1.45, SPAN = 0.62;        // m from the core; half the arc it covers, rad (the scene draws a brace from these)
const PLATES = 4;                               // slats
const BRACE_DRAIN = 20;                         // energy a second while braced
const LOOSE = { kp: 80, kd: 10, torque: 22 }, BRACED = { kp: 320, kd: 32, torque: 220 };
const plates = [], look = [];
for (let i = 0; i < PLATES; i++) {
  const a = -SPAN + (2 * SPAN * (i + 0.5)) / PLATES;
  const half = RADIUS * Math.tan(SPAN / PLATES) + 0.02;
  plates.push(box(0.075, half, Math.cos(a) * RADIUS, Math.sin(a) * RADIUS, a));
  // Drawn: each slat with a bright armoured lip along its outer face and a dark strap on its inner one.
  look.push(plates[i], box(0.022, half - 0.015, Math.cos(a) * (RADIUS + 0.095), Math.sin(a) * (RADIUS + 0.095), a, { finish: { metal: 'steel', detail: 'blade', rust: 0 } }),
    box(0.018, half * 0.55, Math.cos(a) * (RADIUS - 0.09), Math.sin(a) * (RADIUS - 0.09), a, { finish: { metal: 'dark', detail: 'plain', rust: 0 } }));
}

defineKind('aegisPlate', {
  cat: 'part', bullet: true, density: 0.9, friction: 0.05, restitution: 0.15, angularDamping: 1.5, dmg: 0,
  mask: CAT.MECH | CAT.PROP | CAT.PROJ,   // not the map
  shapes: plates, look,
  finish: { metal: 'titanium', detail: 'plate', rust: 0 },
  glow: { color: 0x4aa8ff, radius: 1.6, intensity: 0.35, light: false },
});

export class AegisPlate extends Part {
  static meta = {
    id: 'aegis', slot: 'module', family: 'aegis', btn: 'BRACE', name: 'Aegis Plate', cost: 2,
    desc: `A curved plate that follows your cursor and blocks rounds, bolts, beams and blades. Hold its key to hold it rigid (${BRACE_DRAIN} energy a second). Blasts still reach around it.`,
    facts: `${Math.round(SPAN * 2 * 180 / Math.PI)}° plate at ${RADIUS} m · blocks rounds, bolts, beams · brace ${BRACE_DRAIN} energy/s`,
    tags: ['defence'],
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn('aegisPlate', { x: p.x, y: p.y, angle: this.freeAngle(-Math.PI / 2, RADIUS + 0.2) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.braced = false;   // this tick's outcome (recomputed every step, so not state to predict)
  }

  step() {
    this.braced = this.held() && this.drain(BRACE_DRAIN);
    if (this.braced && this.pressed()) this.fx('brace', { x: this.mech.x, y: this.mech.y });
    const g = this.braced ? BRACED : LOOSE;
    this.trackAngle(this.ent.body, this.aimAngle(), g.kp, g.kd, g.torque);
  }

  active() { return this.braced; }
  // Bots: the way the plate faces now.
  facing() { return this.ent.body.getAngle(); }
}
