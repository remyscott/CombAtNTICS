// Aegis Plate: a curved plate that swings round the mech on a RevoluteJoint to face the cursor. It is a real body,
// not a field: rounds and bolts stop dead on it, beams and pulse lances end on it (it takes no damage, so what
// they strike there is wasted), blades clang off it. It passes through the map (it would lever a walker off the
// floor otherwise), and a blast still reaches round it to the hull. Left to itself it follows the cursor loosely
// and a heavy blow knocks it aside; hold its key to brace it rigid, for as long as the energy lasts.
//
// Mods (loadout.mods.aegis): Wide Plate (a second kind, 'aegisPlateWide', built by the same function with the arc
// WIDE_SPAN: the base kind's shapes are untouched), Light Brace (the brace drinks LIGHT_BRACE energy a second).
//
// (Not the Shield Generator: that is a deflector field, family 'shield'. This is its own family, 'aegis'.)
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, box } from '../../kinds.js';
import { CAT } from '../../constants.js';
import { Part } from '../part.js';

export const RADIUS = 1.45, SPAN = 0.62;        // m from the core; half the arc it covers, rad (the scene draws a brace from these)
const WIDE_SPAN = 0.83;                         // Wide Plate: half the arc, rad (95° across, 71° otherwise)
const PLATES = 4;                               // slats
const BRACE_DRAIN = 20, LIGHT_BRACE = 12;       // energy a second while braced; with Light Brace
const deg = (span) => Math.round(span * 2 * 180 / Math.PI);
const LOOSE = { kp: 80, kd: 10, torque: 22 }, BRACED = { kp: 320, kd: 32, torque: 220 };
// One plate kind covering half-arc `span`, in PLATES slats (each as wide as the arc needs).
function plateKind(name, span) {
  const plates = [], look = [];
  for (let i = 0; i < PLATES; i++) {
    const a = -span + (2 * span * (i + 0.5)) / PLATES;
    const half = RADIUS * Math.tan(span / PLATES) + 0.02;
    plates.push(box(0.075, half, Math.cos(a) * RADIUS, Math.sin(a) * RADIUS, a));
    // Drawn: each slat with a bright armoured lip along its outer face and a dark strap on its inner one.
    look.push(plates[i], box(0.022, half - 0.015, Math.cos(a) * (RADIUS + 0.095), Math.sin(a) * (RADIUS + 0.095), a, { finish: { metal: 'steel', detail: 'blade', rust: 0 } }),
      box(0.018, half * 0.55, Math.cos(a) * (RADIUS - 0.09), Math.sin(a) * (RADIUS - 0.09), a, { finish: { metal: 'dark', detail: 'plain', rust: 0 } }));
  }
  defineKind(name, {
    cat: 'part', bullet: true, density: 0.9, friction: 0.05, restitution: 0.15, angularDamping: 1.5, dmg: 0,
    mask: CAT.MECH | CAT.PROP | CAT.PROJ,   // not the map
    shapes: plates, look,
    finish: { metal: 'titanium', detail: 'plate', rust: 0 },
    glow: { color: 0x4aa8ff, radius: 1.6, intensity: 0.35, light: false },
  });
}
plateKind('aegisPlate', SPAN);
plateKind('aegisPlateWide', WIDE_SPAN);
export const PLATE_KINDS = { aegisPlate: SPAN, aegisPlateWide: WIDE_SPAN };   // kind name -> half the arc it covers (the scene reads it)

export class AegisPlate extends Part {
  static meta = {
    id: 'aegis', slot: 'module', family: 'aegis', btn: 'BRACE', name: 'Aegis Plate', cost: 2,
    desc: `A curved plate that follows your cursor and blocks rounds, bolts, beams and blades. Hold its key to hold it rigid (${BRACE_DRAIN} energy a second). Blasts still reach around it.`,
    facts: `${deg(SPAN)}° plate at ${RADIUS} m · blocks rounds, bolts, beams · brace ${BRACE_DRAIN} energy/s`,
    tags: ['defence'],
    mods: [
      { id: 'widePlate', name: 'Wide Plate', cost: 2, desc: `The plate covers ${deg(WIDE_SPAN)}° instead of ${deg(SPAN)}°.` },
      { id: 'lightBrace', name: 'Light Brace', cost: 1, desc: `Bracing costs ${LIGHT_BRACE} energy a second instead of ${BRACE_DRAIN}.` },
    ],
  };

  build() {
    const p = this.core.getPosition();
    this.ent = this.spawn(this.has('widePlate') ? 'aegisPlateWide' : 'aegisPlate', { x: p.x, y: p.y, angle: this.freeAngle(-Math.PI / 2, RADIUS + 0.2) });
    this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.braceDrain = this.has('lightBrace') ? LIGHT_BRACE : BRACE_DRAIN;
    this.braced = false;   // this tick's outcome (recomputed every step, so not state to predict)
  }

  step() {
    this.braced = this.held() && this.drain(this.braceDrain);
    if (this.braced && this.pressed()) this.fx('brace', { x: this.mech.x, y: this.mech.y });
    const g = this.braced ? BRACED : LOOSE;
    this.trackAngle(this.ent.body, this.aimAngle(), g.kp, g.kd, g.torque);
  }

  active() { return this.braced; }
  // Bots: the way the plate faces now.
  facing() { return this.ent.body.getAngle(); }
}
