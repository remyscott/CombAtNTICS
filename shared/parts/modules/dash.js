// Dash: hold the key and aim with the movement keys (which stop moving the mech meanwhile); release to burst that
// way. Without a new aim it goes the way you last steered. One-second cooldown, a lump of energy. A small fin on the core always points the way the next dash will go.
// With the build option dashAim = 'mouse' it is one press instead: the dash goes at the cursor the moment the key
// goes down, and the movement keys keep moving the mech.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, poly } from '../../kinds.js';
import { sec } from '../../constants.js';
import { Part } from '../part.js';

const CORE_DV_CAP = 2.5;   // most the core's own speed may jump, in multiples of the dash speed

// Collides with nothing (mask 0): it is only a pointer. Sits just outside the core so it shows around it.
defineKind('dashFin', {
  cat: 'part', density: 0.3, gravityScale: 0, mask: 0, angularDamping: 4,
  shapes: [poly([[0.5, -0.16], [0.78, 0], [0.5, 0.16], [0.58, 0]])],
  finish: { metal: 'brass', detail: 'plain' },
});


export class Dash extends Part {
  static meta = {
    id: 'dash', slot: 'module', name: 'Dash', cost: 1,
    cooldown: 1.0, speed: 20, energy: 25,   // seconds; m/s of velocity change at the core; energy per dash
    desc: 'A burst of speed. Hold to aim with your movement keys and release, or set it to fire at your cursor. 25 energy, one-second cooldown.',
    facts: '20 m/s · 25 energy · 1 s',
    tags: ['mobility'],
  };

  build() {
    const p = this.core.getPosition();
    this.fin = this.spawn('dashFin', { x: p.x, y: p.y });
    this.motor = this.joint(new RevoluteJoint({ enableMotor: true, maxMotorTorque: 0.3, motorSpeed: 0 }, this.core, this.fin.body, Vec2(p.x, p.y)));
    this.v = [0, 1, 0];   // [cooldown ticks, facing x, facing y]
  }

  step() {
    const v = this.v, mouse = this.config('dashAim') === 'mouse';
    const dir = mouse ? this.aimDir() : this.moveDir();
    if (dir.x || dir.y) { v[1] = dir.x; v[2] = dir.y; }
    // Turn the fin towards the facing, as the original's motor did.
    let err = Math.atan2(v[2], v[1]) - this.fin.body.getAngle();
    err = Math.atan2(Math.sin(err), Math.cos(err));
    // Motor speed is relative to the core, so subtract the core's own spin (a rolling ball spins fast).
    this.motor.setMotorSpeed(err * 10 - this.core.getAngularVelocity());

    if (v[0] > 0) v[0]--;
    // Hold to aim (WASD steers only the dash meanwhile, see takesSteering), release to go.
    if (!(mouse ? this.pressed() : this.released()) || v[0] > 0) return;
    if (!this.spend(this.meta.energy)) { this.fx('fizzle', { w: 'dash' }); return; }
    v[0] = sec(this.meta.cooldown);
    // The burst goes into the core only; everything hung off it (the sword) trails behind and swings, as it
    // would. It carries the whole mech's momentum for the dash speed, but the core's own jump in speed is capped
    // so a light core with a heavy blade cannot shoot off ahead of it.
    const core = this.core, speed = this.meta.speed;
    const dv = Math.min(speed * this.mech.mass() / core.getMass(), speed * CORE_DV_CAP);
    this.kick(v[1] * dv * core.getMass(), v[2] * dv * core.getMass());
    this.fx('dash', { x: this.mech.x, y: this.mech.y, dx: v[1], dy: v[2] });
  }

  // While the key is held the movement keys aim the dash instead of moving the mech.
  takesSteering() { return this.held() && this.config('dashAim') !== 'mouse'; }

  cooldown() { return this.v[0] / sec(this.meta.cooldown); }
}

export class BlinkDash extends Dash {
  static meta = {
    ...Dash.meta, id: 'blinkDash', parent: 'dash', cost: 2, name: 'Blink Dash',
    cooldown: 0.6, speed: 26, energy: 20,
    desc: 'A sharper dash: faster, cheaper, and back sooner.',
    facts: '26 m/s · 20 energy · 0.6 s',
  };
}
