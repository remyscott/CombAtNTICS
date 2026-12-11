// Dash: like the original game's. A burst of speed in the direction you last steered with WASD, on a one-second
// cooldown, free of energy. A small fin on the core always points the way the next dash will go.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, poly } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

// Collides with nothing (mask 0): it is only a pointer. Sits just outside the core so it shows around it.
defineKind('dashFin', {
  cat: 'part', density: 0.3, gravityScale: 0, mask: 0, angularDamping: 4,
  shapes: [poly([[0.5, -0.16], [0.78, 0], [0.5, 0.16], [0.58, 0]])],
  finish: { metal: 'brass', detail: 'plain' },
});

const COOLDOWN = 1.0, SPEED = 20;   // seconds; m/s of velocity change at the core

export class Dash extends Part {
  static meta = {
    id: 'dash', slot: 'module', name: 'Dash', cooldown: COOLDOWN,
    desc: 'A burst of speed the way you are steering. One-second cooldown.',
    tags: ['mobility'],
  };

  build() {
    const p = this.core.getPosition();
    this.fin = this.spawn('dashFin', { x: p.x, y: p.y });
    this.motor = this.joint(new RevoluteJoint({ enableMotor: true, maxMotorTorque: 0.3, motorSpeed: 0 }, this.core, this.fin.body, Vec2(p.x, p.y)));
    this.v = [0, 1, 0];   // [cooldown ticks, facing x, facing y]
  }

  step() {
    const v = this.v;
    const dir = this.moveDir();
    if (dir.x || dir.y) { v[1] = dir.x; v[2] = dir.y; }
    // Turn the fin towards the facing, as the original's motor did.
    let err = Math.atan2(v[2], v[1]) - this.fin.body.getAngle();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    // Motor speed is relative to the core, so subtract the core's own spin (a rolling ball spins fast).
    this.motor.setMotorSpeed(err * 10 - this.core.getAngularVelocity());

    if (v[0] > 0) v[0]--;
    if (!this.pressed() || v[0] > 0) return;
    v[0] = sec(COOLDOWN / this.lv);
    const m = this.mech.mass() * SPEED * this.lv;
    this.kick(v[1] * m, v[2] * m);
    this.fx('dash', { x: this.mech.x, y: this.mech.y, dx: v[1], dy: v[2] });
  }

  cooldown() { return this.v[0] / sec(COOLDOWN / this.lv); }
}
