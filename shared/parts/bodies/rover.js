// Rover: a chassis slung between two big sprung, motor-driven wheels (WheelJoints). The fastest thing on the
// ground: it climbs ramps and rubble, hops with Space and fires its jump jets for a second hop in the air.
// Off its wheels it has no drive at all: A/D only tilt it, so line the jump up before you leave the ramp.
// Driving costs a trickle of energy, the jets a little more.
//
// Each rover is a spec: wheel radius, stance, suspension, speed. The upgrades are the same machine with other
// numbers (Torque Motors) or bigger parts (Monster Truck: huge wheels that crush what they land on).
import { Vec2, WheelJoint } from 'planck';
import { defineKind, box, circle, poly } from '../../kinds.js';
import { BTN } from '../../constants.js';
import { Part } from '../part.js';

const JUMP = 16.2;
const DRIVE_COST = 1, HOP_COST = 2, JET_COST = 8;   // energy per second driving; per ground hop; per jet hop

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
  cat: 'part', hull: true, density: 0.6, friction: 1.9, restitution: 0.05, angularDamping: 0.2,
  shapes: [circle(0.44)],
  finish: { metal: 'dark', detail: 'grip' },
});

// Monster truck tyres: soft, grippy and heavy enough to hurt what they come down on.
defineKind('monsterWheel', {
  cat: 'part', hull: true, density: 0.5, friction: 2.2, restitution: 0.12, angularDamping: 0.2,
  shapes: [circle(0.66, 0, 0, { dmg: 0.5 })],
  finish: { metal: 'dark', detail: 'grip', rust: 0 },
});

export class Rover extends Part {
  static meta = {
    id: 'rover', slot: 'body', cost: 0, name: 'Rover', hp: 115,
    desc: 'Two big driven wheels on long springs. The fastest body on the ground; hops and jet-hops. In the air it can only tilt.',
    moveCost: `${DRIVE_COST}/s driving · ${JET_COST} per jet hop`,
    // wheel kind and radius, half the wheelbase, axle drop below the chassis, spring rate, ground speed (m/s),
    // drive torque.
    spec: { wheel: 'roverWheel', r: 0.44, wx: 0.66, wy: 0.34, hz: 5, speed: 15.5, torque: 11 },
    tags: ['ground'],
    stats: { Speed: 5, Agility: 3, Toughness: 4 },
  };

  build() {
    const x = this.mech.spawnX, y = this.mech.spawnY, s = this.meta.spec;
    this.mech.core = this.spawn('roverCore', { x, y });
    this.wheels = [];
    this.axles = [];
    for (const sx of [-1, 1]) {
      const wheel = this.spawn(s.wheel, { x: x + sx * s.wx, y: y + s.wy });
      this.wheels.push(wheel);
      this.axles.push(this.joint(new WheelJoint({
        enableMotor: true, maxMotorTorque: 2, motorSpeed: 0, frequencyHz: s.hz, dampingRatio: 0.75,
      }, this.core, wheel.body, Vec2(x + sx * s.wx, y + s.wy), Vec2(0, 1))));
    }
    // The reference mass its accelerations are sized for: chassis, wheels and about half a kilo of kit.
    const wd = this.wheels[0].kind.density;
    this.ref = 1.3 * 0.5 + 0.2 + 2 * Math.PI * s.r * s.r * wd + 0.5;
    this.v = [1, 0, 0];   // [air jumps left, coyote ticks, jump lockout]
  }

  step() {
    const body = this.core, v = this.v, s = this.meta.spec, h = this.heft(this.ref);
    const dir = (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    const upright = Math.cos(body.getAngle()) > 0.6;
    const onWheels = upright && (this.sim.grounded(this.wheels[0].body, 0.3) || this.sim.grounded(this.wheels[1].body, 0.3));
    const grounded = onWheels || this.sim.grounded(body, 0.3);

    // The motors only bite with a wheel on the ground: in the air they would spin the wheels up for nothing.
    const drive = dir && onWheels ? this.moveEnergy(DRIVE_COST) : 1;
    for (const axle of this.axles) {
      axle.setMotorSpeed(dir * (s.speed / s.r) * drive);
      axle.setMaxMotorTorque(dir ? s.torque * h * drive : 2.5);   // no input = brakes
    }
    const d = this.mech.mat.density;
    if (!onWheels) {
      // In the air: right itself, and let A/D lean it; nothing pushes it along. On its back or side it heaves
      // itself over with the whole mech's weight in mind, so a heavy weapon propping it up cannot leave it stranded.
      if (upright) this.trackAngle(body, dir * 0.5, 30 * d, 5 * d, 14 * d);
      else { const m = this.mass(); this.trackAngle(body, dir * 0.5, 60 * m, 6 * m, 40 * m); }
    }

    if (v[2] > 0) v[2]--;
    if (grounded && v[2] === 0) { v[0] = 1; v[1] = 6; } else if (v[1] > 0) v[1]--;
    if (this.justDown(BTN.JUMP) && v[2] === 0) {
      const hj = this.heft(this.ref, 0.3), vy = body.getLinearVelocity().y;
      if (v[1] > 0) {
        v[1] = 0; v[2] = 10;
        const k = this.moveBurst(HOP_COST) < 1 ? 0.75 : 1;
        this.boostAll(0, Math.min(0, -JUMP * hj * k - vy)); this.fx('jump', { k: 0 });
      } else if (v[0] > 0 && this.mech.energy >= JET_COST) {
        // The jets burn real energy: no charge, no second hop.
        v[0]--; this.mech.energy -= JET_COST;
        this.boostAll(0, Math.min(0, -JUMP * hj - vy)); this.fx('jump', { k: 1 });
      }
    }
  }
}

export class TorqueRover extends Rover {
  static meta = {
    ...Rover.meta, id: 'roverTorque', parent: 'rover', cost: 2, name: 'Torque Motors',
    desc: 'Rover with rewound hub motors: a fifth more top speed and it gets there much sooner.',
    spec: { ...Rover.meta.spec, speed: 18.5, torque: 16 },
  };
}

export class MonsterRover extends Rover {
  static meta = {
    ...Rover.meta, id: 'roverMonster', parent: 'rover', cost: 3, name: 'Monster Truck', hp: 135,
    desc: 'Half again the wheel, soft long-travel springs, and tyres that crush whatever they land on. Rolls over rubble that stops a rover; a touch slower.',
    spec: { wheel: 'monsterWheel', r: 0.66, wx: 0.82, wy: 0.5, hz: 3.6, speed: 14.5, torque: 20 },
    tags: ['ground', 'heavy'],
    stats: { Speed: 4, Agility: 3, Toughness: 5 },
  };
}
