// Rover: a low chassis on two sprung, motor-driven wheels (WheelJoints). Fast on the flat, climbs ramps and
// rubble, hops with Space and fires its jump jets for a second hop in the air. A/D also tilts it in flight.
import { Vec2, WheelJoint } from 'planck';
import { defineKind, box, circle, poly } from '../../kinds.js';
import { BTN } from '../../constants.js';
import { Part } from '../part.js';

const WX = 0.58, WY = 0.3, WR = 0.36;
const REF = 1.3 * 0.5 + 0.2 + 2 * Math.PI * WR * WR * 0.7 + 0.5;
const WHEEL_SPEED = 32, DRIVE_TORQUE = 7, JUMP = 16.2;

defineKind('roverCore', {
  cat: 'part', vital: true, usesMaterial: true,
  shapes: [
    poly([[-0.72, -0.1], [-0.5, -0.27], [0.5, -0.27], [0.72, -0.1], [0.72, 0.22], [-0.72, 0.22]]),
    box(0.26, 0.1, 0, -0.36, 0, { finish: { metal: 'dark', detail: 'plain' } }),
  ],
  density: 1, friction: 0.3, restitution: 0.05, angularDamping: 1.5,
  finish: { metal: 'steel', detail: 'plate' },
});

defineKind('roverWheel', {
  cat: 'part', density: 0.7, friction: 1.8, restitution: 0.05, angularDamping: 0.2,
  shapes: [circle(WR)],
  finish: { metal: 'dark', detail: 'grip' },
});

export class Rover extends Part {
  static meta = {
    id: 'rover', slot: 'body', cost: 0, name: 'Rover', hp: 115,
    desc: 'Two driven wheels on springs. Quick on the ground, hops and jet-hops, tilts in the air with A/D.',
    tags: ['ground'],
    stats: { Speed: 5, Agility: 3, Toughness: 4 },
  };

  build() {
    const x = this.mech.spawnX, y = this.mech.spawnY;
    this.mech.core = this.spawn('roverCore', { x, y });
    this.wheels = [];
    this.axles = [];
    for (const sx of [-1, 1]) {
      const wheel = this.spawn('roverWheel', { x: x + sx * WX, y: y + WY });
      this.wheels.push(wheel);
      this.axles.push(this.joint(new WheelJoint({
        enableMotor: true, maxMotorTorque: 2, motorSpeed: 0, frequencyHz: 6, dampingRatio: 0.8,
      }, this.core, wheel.body, Vec2(x + sx * WX, y + WY), Vec2(0, 1))));
    }
    this.v = [1, 0, 0];   // [air jumps left, coyote ticks, jump lockout]
  }

  step() {
    const body = this.core, v = this.v, h = this.heft(REF);
    const dir = (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    const upright = Math.cos(body.getAngle()) > 0.6;
    const onWheels = upright && (this.sim.grounded(this.wheels[0].body, 0.3) || this.sim.grounded(this.wheels[1].body, 0.3));
    const grounded = onWheels || this.sim.grounded(body, 0.3);

    for (const axle of this.axles) {
      axle.setMotorSpeed(dir * WHEEL_SPEED * this.boost('drive'));
      axle.setMaxMotorTorque(dir ? DRIVE_TORQUE * h : 2.5);   // no input = brakes
    }
    const d = this.mech.mat.density;
    if (!onWheels) {
      // In the air: right itself, and let A/D lean it. On its back or side it heaves itself over with the whole
      // mech's weight in mind, so a heavy weapon propping it up cannot leave it stranded.
      if (upright) this.trackAngle(body, dir * 0.5, 30 * d, 5 * d, 14 * d);
      else { const m = this.mass(); this.trackAngle(body, dir * 0.5, 60 * m, 6 * m, 40 * m); }
      if (dir) body.applyForceToCenter(Vec2(dir * 9 * this.mass() * h, 0), true);
    }

    if (v[2] > 0) v[2]--;
    if (grounded && v[2] === 0) { v[0] = 1; v[1] = 6; } else if (v[1] > 0) v[1]--;
    if (this.justDown(BTN.JUMP) && v[2] === 0) {
      const hj = this.heft(REF, 0.3), vy = body.getLinearVelocity().y;
      if (v[1] > 0) {
        v[1] = 0; v[2] = 10;
        this.boostAll(0, Math.min(0, -JUMP * hj - vy)); this.fx('jump', { k: 0 });
      } else if (v[0] > 0) {
        v[0]--;
        this.boostAll(0, Math.min(0, -JUMP * hj - vy)); this.fx('jump', { k: 1 });
      }
    }
  }
}

export class TorqueRover extends Rover {
  static meta = {
    ...Rover.meta, id: 'roverTorque', parent: 'rover', cost: 2, name: 'Torque Motors',
    desc: 'Rover with rewound hub motors: 25% more top speed.',
    boost: { drive: 1.25 },
  };
}
