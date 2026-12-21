// Rover: a chassis slung between two big sprung, motor-driven wheels (WheelJoints). The fastest thing on the
// ground: it climbs ramps and rubble, hops with Space, and burns nitro for as long as the boost key is held.
// Off its wheels it has no drive at all: A/D only tilt it, so line the jump up before you leave the ramp.
// Driving costs a trickle of energy, nitro a great deal.
//
// Each rover is a spec: wheel radius, stance, suspension, speed. A variant is the same machine with bigger parts
// (Monster Truck: huge wheels that crush what they land on); its mods (meta.mods, any number at once) change
// the numbers or add a behaviour, and every variant takes them. Variants may also change the running gear:
// spec.axles lists the wheels (Dragster: a big driven rear wheel and a small free front one; Treads: a row of
// small driven ones; Unicycle: one, with the chassis held upright over it by a gyro, spec.gyro).
// A few mods belong to particular variants only (Heavy Landing: the two big-tyred trucks); and where a mod's numbers
// differ by variant (Torque Motors, Roll Cage on the Unicycle, Sticky Tyres on the Treads) the variant gives its own text.
import { Vec2, WheelJoint } from 'planck';
import { defineKind, box, circle, poly, KINDS } from '../../kinds.js';
import { BTN, DT, FLAG, GRAVITY, sec } from '../../constants.js';
import { Part, angleDiff } from '../part.js';
import { footing } from './footing.js';
import { MOMENTUM_MOD, PLANTED_TAKEN, SPEED_CAP, buildOf, carry, carryOf, nextStride, ramK, strideTop } from './momentum.js';

const JUMP = 16.2;
const DRIVE_COST = 1, HOP_COST = 2;      // energy per second driving; per hop
// Nitro: while the boost key is held and it is driving, a burner shoves the chassis along (NITRO_ACCEL m/s²,
// up to NITRO_SPEED times its top speed) and the motors turn that much faster to keep up. The shove is on the
// chassis, not through the wheels: wheel torque alone would only stand it on its tail.
const NITRO_COST = 20, NITRO_SPEED = 1.4, NITRO_TORQUE = 1.3, NITRO_ACCEL = 16;
const TANK_SAVING = 0.6;                 // Nitro Tank: nitro costs this much of the usual
const ROCKET_ACCEL = 22, ROCKET_LIFT = 0.6;   // Rocket Nitro in the air: m/s² instead, tipped up from the chassis by this many radians
const TORQUE_SPEED = 18.5 / 15.5, TORQUE_GRIP = 16 / 11;   // Torque Motors: top speed and drive torque times these, on every rover
const LAND_DMG = 1.4, LAND_ABOVE = 0.3;   // Heavy Landing: what a wheel deals to something at least this far (m) under its centre times this
const HYDRAULIC_TICKS = sec(0.5), HYDRAULIC_GAIN = 0.25;   // Hydraulics: a full charge leaves the ground this much faster
const REGEN_BRAKES = 0.8;                // Regen Brakes: energy a second for each m/s while it brakes
// Long-Travel Suspension: springs this much softer, damped this hard, the axles this much further down.
const SOFT_HZ = 0.55, SOFT_DAMP = 1.2, SOFT_DROP = 0.12, SOFT_PITCH = 3;   // (SOFT_PITCH: pitch damping on its wheels, N·m·s per kilo)
// Sticky Tyres: wheel friction times STICKY_GRIP. Driving against a slope steeper than STEEP (a contact normal
// with less than that much "up" in it: about 37°) or a wall or ceiling, the wheels press themselves into it with
// STICK_PULL times the mech's weight, the chassis lines itself up along it (STICK_ALIGN, per kilo) and the motors
// crawl at STICK_SPEED of their speed with STICK_TORQUE times the torque, for at most STICK_TICKS at a time; the
// grip comes back twice as fast as it went, on its wheels on ground it could drive anyway.
const STICKY_GRIP = 1.7, STEEP = 0.8, STICK_PULL = 1.1, STICK_TORQUE = 1.8, STICK_SPEED = 0.5, STICK_TICKS = sec(1.2), STICK_ALIGN = 80;
// Every rover's own short climb, the same mechanism weaker: driving into a wall or a face steeper than CLIMB_STEEP
// (less than that much "up" in its normal: about 63°, more than any rover drives on its own) and facing the way it
// drives (CLIMB_INTO of the normal along the throttle, so never a ceiling), the wheels bite with CLIMB_PULL times its
// weight and CLIMB_TORQUE times the torque for at most CLIMB_TICKS, without the mod's extra friction.
// It takes hold only once it has stalled against the face (slower than CLIMB_SLOW m/s), so a step or a bump taken at
// speed is ridden over as before; once holding, it holds whatever its speed.
const CLIMB_STEEP = 0.45, CLIMB_INTO = 0.5, CLIMB_PULL = 1, CLIMB_TORQUE = 1.5, CLIMB_TICKS = sec(0.5), CLIMB_SLOW = 6, CLIMB_TURN = 0.4;
// Wall jump: jump while the wheels hold a wall, or within WALL_GRACE ticks of letting go, and it kicks off the wall
// at WALL_KICK_X of a hop's speed and up at WALL_KICK_Y of it, rolled back towards level at WALL_ROLL rad/s. It costs
// what a hop costs and WALL_KICK_TAKES ticks of the climb, and the wheels take no hold through the hop's lockout, so
// a climb and a kick is a burst, not flight: a shaft can be climbed wall to wall only while the grip lasts.
export const WALL_GRACE = 6;   // (src/game/bots.js reads a rover's hold on a wall by it)
const WALL_KICK_X = 0.5, WALL_KICK_Y = 0.65, WALL_ROLL = 4, WALL_KICK_TAKES = sec(0.25);
// Flame Exhaust: while nitro burns, everything within FLAME_R of a point FLAME_REACH behind the chassis takes
// FLAME_DPS energy damage (once per mech, through its core), in lumps every FLAME_EVERY ticks. (The browser draws the
// flame out to that point and that wide: public/js/modfx.js drawExhaust.)
export const FLAME_REACH = 0.9, FLAME_R = 1;
const FLAME_DPS = 20, FLAME_EVERY = 6;
// Roll Cage: a hoop over the chassis (the `<core>Cage` kinds). On its side or back it heaves itself over
// CAGE_RIGHTING times harder (damped CAGE_DAMP times harder), rising no faster than CAGE_LIFT m/s, then holds itself
// level for CAGE_SETTLE; meanwhile it takes CAGE_TAKEN of the kinetic damage it would.
const CAGE_RIGHTING = 2.5, CAGE_DAMP = 2.5, CAGE_SETTLE = sec(0.5), CAGE_LIFT = 2, CAGE_TAKEN = 0.25;
// Dynamo Hubs: dynamos in the wheel hubs. Its speed along the chassis (on the ground or in the air) over DYNAMO_FROM
// m/s is a share of the way to DYNAMO_FULL (0..1, dynamoShare); at that share it mends DYNAMO_HEAL hp a second (up to
// its full hull) and everything it deals does DYNAMO_DMG more (Mech.dealtK: rounds, blades, rams alike). Server only,
// like all damage; the browser draws the hubs lit by the same share (public/js/modfx.js drawDynamo).
export const DYNAMO_FROM = 12, DYNAMO_FULL = 24;
const DYNAMO_HEAL = 6, DYNAMO_DMG = 0.35;
export const dynamoShare = (speed) => Math.max(0, Math.min(1, (speed - DYNAMO_FROM) / (DYNAMO_FULL - DYNAMO_FROM)));
// Unicycle: the gyro holds the chassis within TIP_ANGLE of its lean (a little into the throttle); knocked past
// that, or set spinning faster than TIP_SPIN rad/s, it gives up and the rover lies TIP_TICKS before it rights itself.
// The gyro is a PD hold on the chassis angle (gains and torque cap per kilo of mech).
const GYRO_LEAN = 0.12, GYRO_AIR_LEAN = 0.08, GYRO_KP = 100, GYRO_KD = 7, GYRO_MAX = 60;
const TIP_ANGLE = 0.8, TIP_SPIN = 7, TIP_TICKS = sec(0.6), CAGE_TIP_TICKS = sec(0.2), GYRO_SETTLE = sec(0.33);   // (with a Roll Cage it lies only CAGE_TIP_TICKS)

// Mods every rover takes, after the first six (the Treads leave out what needs a hop).
const EXTRA_MODS = [
  { id: 'suspension', name: 'Long-Travel Suspension', cost: 1, desc: 'Softer, damped springs: lands from a height without bouncing back up and rides over rubble with less jolt.' },
  { id: 'stickyTyres', name: 'Sticky Tires', cost: 2, desc: `Wheel grip x${STICKY_GRIP}. Climbs walls, ceilings and steep ramps for up to ${STICK_TICKS / 60} s at a time (${CLIMB_TICKS / 60} s without), then recovers on easy ground.` },
  { id: 'flameExhaust', name: 'Flame Exhaust', cost: 1, desc: `While nitro burns, anything just behind you takes ${FLAME_DPS} energy damage a second.` },
  { id: 'rollCage', name: 'Roll Cage', cost: 1, desc: `Flips upright ${CAGE_RIGHTING} times harder. On its side or back it takes only ${CAGE_TAKEN * 100}% of kinetic damage.` },
  MOMENTUM_MOD,
  { id: 'dynamo', name: 'Dynamo Hubs', cost: 2, desc: `Speed charges the hubs: from ${DYNAMO_FROM} m/s, rising to full at ${DYNAMO_FULL} m/s, it mends up to ${DYNAMO_HEAL} hp a second and deals up to ${Math.round(DYNAMO_DMG * 100)}% more damage.` },
];

// Torque Motors with a variant's own numbers: its flat-out top speed (measured in the sim, rounded to 0.5 m/s) without
// the mod and with it.
const torqueMod = (from, to) => ({ id: 'torque', name: 'Torque Motors', cost: 2,
  desc: `Top speed ${from} to ${to} m/s (+${Math.round((TORQUE_SPEED - 1) * 100)}%) and ${Math.round((TORQUE_GRIP - 1) * 100)}% more drive torque.` });
const withMod = (mods, mod) => mods.map((m) => (m.id === mod.id ? mod : m));
const ZERO = { x: 0, y: 0 };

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

// Crusher tyres: the monster tyre studded with spikes. More than twice the crush, and the studs bite whatever
// they grind against (flat: a little on any contact that hurts at all).
defineKind('crusherWheel', {
  cat: 'part', hull: true, density: 0.5, friction: 2.2, restitution: 0.12, angularDamping: 0.2,
  shapes: [circle(0.66, 0, 0, { dmg: 1.2, flat: 1.5 })],
  finish: { metal: 'dark', detail: 'spikes', rust: 0 },
});

// Dragster: a long, low wedge on a big rear slick and a little free-rolling front wheel.
defineKind('dragsterCore', {
  cat: 'part', vital: true, usesMaterial: true,
  shapes: [
    poly([[-1.2, -0.12], [-0.95, -0.24], [0.3, -0.2], [1.3, 0], [1.3, 0.12], [-1.2, 0.12]]),
    box(0.05, 0.14, -1.08, -0.36, 0, { finish: { metal: 'dark', detail: 'plain' } }),
    box(0.24, 0.05, -1.08, -0.53, 0, { finish: { metal: 'dark', detail: 'plain' } }),
    // The wheelie bar: a strut out the back with a skid that meets the ground before it can stand on its tail.
    box(0.2, 0.025, -1.38, 0.2, -0.55, { friction: 0.05, finish: { metal: 'dark', detail: 'plain' } }),
    circle(0.06, -1.56, 0.33, { friction: 0.05, finish: { metal: 'dark', detail: 'plain' } }),
  ],
  density: 0.85, friction: 0.3, restitution: 0.05, angularDamping: 1.5,
  finish: { metal: 'steel', detail: 'plate' },
});
defineKind('dragsterWheel', {
  cat: 'part', hull: true, density: 0.5, friction: 2, restitution: 0.05, angularDamping: 0.2,
  shapes: [circle(0.52)],
  finish: { metal: 'dark', detail: 'grip' },
});
defineKind('dragsterFront', {
  cat: 'part', hull: true, density: 0.6, friction: 1.2, restitution: 0.05, angularDamping: 0.2,
  shapes: [circle(0.22)],
  finish: { metal: 'dark', detail: 'plain' },
});

// Treads: an armoured hull on a row of small driven road wheels.
defineKind('treadCore', {
  cat: 'part', vital: true, usesMaterial: true,
  shapes: [
    poly([[-0.92, -0.06], [-0.72, -0.3], [0.72, -0.3], [0.92, -0.06], [0.92, 0.16], [-0.92, 0.16]]),
    box(0.3, 0.1, 0.05, -0.4, 0, { finish: { metal: 'dark', detail: 'plain' } }),
  ],
  density: 1.1, friction: 0.3, restitution: 0.02, angularDamping: 2,
  finish: { metal: 'steel', detail: 'plate' },
});
defineKind('treadWheel', {
  cat: 'part', hull: true, density: 0.9, friction: 4, restitution: 0.02, angularDamping: 0.3,
  shapes: [circle(0.21)],
  finish: { metal: 'dark', detail: 'grip' },
});

// Unicycle: a pod perched on one big wheel.
defineKind('unicycleCore', {
  cat: 'part', vital: true, usesMaterial: true,
  shapes: [poly([[-0.3, -0.42], [0.3, -0.42], [0.4, -0.16], [0.3, 0.1], [-0.3, 0.1], [-0.4, -0.16]])],
  density: 1, friction: 0.3, restitution: 0.05, angularDamping: 1.5,
  finish: { metal: 'steel', detail: 'plate' },
});
defineKind('unicycleWheel', {
  cat: 'part', hull: true, density: 0.5, friction: 2, restitution: 0.05, angularDamping: 0.2,
  shapes: [circle(0.62)],
  finish: { metal: 'dark', detail: 'grip' },
});

// Roll Cage: each chassis again as `<name>Cage`, with a hoop of light tube arched over it (half an ellipse,
// rx by ry about (0, cy), in CAGE_BARS straight lengths). On its back or side it rests on the hoop and rolls over
// it like a rocking chair instead of having to lever itself up on a corner.
const CAGE_BARS = 6, CAGE_TUBE = 0.035;
for (const [name, rx, ry, cy] of [['roverCore', 0.78, 0.66, 0], ['dragsterCore', 1.32, 0.78, 0.05], ['treadCore', 0.96, 0.7, 0], ['unicycleCore', 0.48, 0.62, -0.1]]) {
  const { name: _n, id: _i, ...def } = KINDS[name];
  const hoop = [];
  for (let i = 0; i < CAGE_BARS; i++) {
    const t0 = Math.PI * (1 + i / CAGE_BARS), t1 = Math.PI * (1 + (i + 1) / CAGE_BARS);
    const x0 = rx * Math.cos(t0), y0 = cy + ry * Math.sin(t0), x1 = rx * Math.cos(t1), y1 = cy + ry * Math.sin(t1);
    hoop.push(box(Math.hypot(x1 - x0, y1 - y0) / 2 + CAGE_TUBE, CAGE_TUBE, (x0 + x1) / 2, (y0 + y1) / 2, Math.atan2(y1 - y0, x1 - x0),
      { density: 0.3, friction: 0.3, finish: { metal: 'dark', detail: 'plain' } }));
  }
  defineKind(`${name}Cage`, { ...def, shapes: [...def.shapes, ...hoop] });
}

export class Rover extends Part {
  static meta = {
    id: 'rover', slot: 'body', cost: 0, name: 'Rover', hp: 115,
    desc: `Two driven wheels, 15.5 m/s on the ground. Jump to hop (${HOP_COST} energy); hold Boost for nitro (${NITRO_COST} energy a second, up to ${NITRO_SPEED} times top speed). In the air it only tilts. Drive into a wall to climb a little way, then jump to kick off it.`,
    moveCost: `${DRIVE_COST}/s driving · ${NITRO_COST}/s on nitro`,
    overclock: 'Nitro',   // what the boost key does to this body, for the hangar's list of controls
    // wheel kind and radius, half the wheelbase, axle drop below the chassis, spring rate, ground speed (m/s),
    // drive torque.
    spec: { wheel: 'roverWheel', r: 0.44, wx: 0.66, wy: 0.34, hz: 5, speed: 15.5, torque: 11 },
    mods: [
      torqueMod(15.5, 18.5),
      { id: 'bigWheels', name: 'Bigger Wheels', cost: 1, desc: 'Wheels 20% bigger: it rides higher, climbs bigger obstacles and is 5% faster.' },
      { id: 'hydraulics', name: 'Hydraulics', cost: 1, desc: `Hold jump for ${HYDRAULIC_TICKS / 60} s to charge a hop that leaves the ground ${Math.round(HYDRAULIC_GAIN * 100)}% faster. A tap is a normal hop.` },
      { id: 'nitroTank', name: 'Nitro Tank', cost: 1, desc: `Nitro costs ${Math.round(NITRO_COST * TANK_SAVING)} energy a second instead of ${NITRO_COST}.` },
      { id: 'rocketNitro', name: 'Rocket Nitro', cost: 2, desc: `Nitro also works in the air, pushing along the chassis at ${ROCKET_ACCEL} m/s². Tilt to aim it.` },
      { id: 'regenBrakes', name: 'Regen Brakes', cost: 1, desc: `Braking recovers ${REGEN_BRAKES} energy a second for each m/s of speed. Release the throttle to charge.` },
      ...EXTRA_MODS,
    ],
    tags: ['ground'],
    stats: { Speed: 5, Agility: 3, Toughness: 4 },
  };

  // The spec this rover is built to: the variant's, changed by the mods fitted. spec.wheels is what build()
  // makes: [{ kind, x, y, r, drive }] (offsets from the chassis), by default one wheel either side.
  static specFor(meta, has) {
    const s = { ...meta.spec, scale: 1 };
    if (has('torque')) { s.speed *= TORQUE_SPEED; s.torque *= TORQUE_GRIP; }
    if (has('bigWheels')) { s.scale = 1.2; s.wy += s.r * 0.2; s.wx += s.r * 0.1; s.r *= 1.2; s.speed *= 1.05; }
    if (has('suspension')) { s.hz *= SOFT_HZ; s.damp = SOFT_DAMP; s.wy += SOFT_DROP * s.scale; }
    s.wheels = (s.axles || [{ x: -1 }, { x: 1 }]).map((a) => ({
      kind: a.wheel || s.wheel, x: a.x * s.wx, y: s.wy + (a.dy || 0) * s.scale, r: a.r ? a.r * s.scale : s.r, drive: a.drive ?? true,
    }));
    return s;
  }

  build() {
    const x = this.mech.spawnX, y = this.mech.spawnY;
    const s = this.spec = this.constructor.specFor(this.meta, (id) => this.has(id));
    this.mech.core = this.spawn((s.core || 'roverCore') + (this.has('rollCage') ? 'Cage' : ''), { x, y });
    this.wheels = [];
    this.axles = [];
    // The reference mass its accelerations are sized for: chassis, wheels and about half a kilo of kit.
    let wheelMass = 0;
    for (const w of s.wheels) {
      const wheel = this.spawn(w.kind, { x: x + w.x, y: y + w.y, scale: s.scale });
      if (this.has('stickyTyres')) for (let f = wheel.body.getFixtureList(); f; f = f.getNext()) f.setFriction(f.getFriction() * STICKY_GRIP);
      this.wheels.push(wheel);
      this.axles.push(this.joint(new WheelJoint({
        enableMotor: true, maxMotorTorque: 2, motorSpeed: 0, frequencyHz: s.hz, dampingRatio: s.damp ?? 0.75,
      }, this.core, wheel.body, Vec2(x + w.x, y + w.y), Vec2(0, 1))));
      wheelMass += Math.PI * w.r * w.r * wheel.kind.density;
    }
    this.ref = (s.coreRef ?? 1.3 * 0.5 + 0.2) + wheelMass + 0.5;
    this._steep = [];
    this.climbMax = this.has('stickyTyres') ? STICK_TICKS : CLIMB_TICKS;
    // [coyote ticks, jump lockout, nitro burning, hydraulic charge ticks, climbing grip ticks left,
    //  unicycle: ticks lying where it was knocked over, ticks the gyro has held it (to GYRO_SETTLE),
    //  roll cage: ticks before it can shove itself over again, stride ticks (momentum.js),
    //  wall jump: ticks of grace left on the wall it last held, signed the way off it]
    this.v = [0, 0, 0, 0, this.climbMax, 0, 0, 0, 0, 0];
  }

  // Roll Cage: on its side or back it shrugs off most knocks. On its wheels (planted) it takes a little less of
  // everything. (Server only, like all damage.)
  damageScale(type) {
    const cage = type === 'kinetic' && this.has('rollCage') && Math.cos(this.core.getAngle()) <= 0.6 ? CAGE_TAKEN : 1;
    return cage * (this.mech.planted ? PLANTED_TAKEN : 1);
  }

  // What its chassis and wheels do to what they hit (Sim._contactDamage asks the body of each mech in a collision;
  // server only). A ram: at speed they hit harder, by the chassis speed this tick began with over the other thing's
  // (after the world step the crash has already slowed it). Heavy Landing: what a wheel does to something under it
  // (a mech's hull, a prop) hurts more.
  contactDealt(d, att, vic) {
    if (att !== this.mech.core && !this.wheels.includes(att)) return d;
    const r = this._ramV, vv = r && vic.body.getLinearVelocity ? vic.body.getLinearVelocity() : ZERO;
    if (r) d *= ramK(Math.hypot(r.x - vv.x, r.y - vv.y));
    if (!this.has('heavyLanding') || !this.wheels.includes(att)) return d;
    return vic.body.getWorldCenter().y - att.body.getWorldCenter().y > LAND_ABOVE * this.mech.scale ? d * LAND_DMG : d;
  }

  flags() { return this.v[2] ? FLAG.NITRO : 0; }

  step() {
    const body = this.core, v = this.v, s = this.spec, h = this.heft(this.ref);
    const upright = Math.cos(body.getAngle()) > 0.6;
    if (v[7] > 0) v[7]--;
    const onWheels = upright && this.wheels.some((w) => this.sim.grounded(w.body, 0.3));
    this.mech.planted = onWheels;
    // Steadying the guns hits the brakes: on its wheels the throttle is cut and every wheel is held at the drive's
    // full torque (letting go of the throttle only drags it to a stop). In the air A/D still tilt it.
    const brake = onWheels && this.steadied();
    const dir = brake ? 0 : (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    // (The chassis speed before this tick's crashes, for a ram's damage: server only, so it need not be in v.)
    if (this.sim.auth) { const lv = body.getLinearVelocity(); (this._ramV ||= { x: 0, y: 0 }).x = lv.x; this._ramV.y = lv.y; }
    const grounded = onWheels || this.sim.grounded(body, 0.3);
    // Climbing: driving into a wall or a slope too steep to drive, the wheels bite and carry it up while the grip
    // lasts (every rover a little; Sticky Tyres for longer, harder, and up any steep face or along a ceiling). Not in
    // a hop's lockout, so a wall jump leaves the wall it kicked off; and not by a unicycle lying where it fell.
    const sticky = this.has('stickyTyres'), steep = this.steepContacts(), lv0 = body.getLinearVelocity();
    // (A climb starts on a wheel at the front, the way it drives: a back wheel caught on the lip it is leaving is no
    // wall, and pulling it into the lip would hold it back. Once up, every wheel on the wall holds.)
    const holds = (i) => sticky || (steep[i + 2] < CLIMB_STEEP && steep[i + 1] * dir > CLIMB_INTO && (v[9] !== 0 || s.wheels[steep[i]].x * dir >= 0));
    let stuck = false, cling = false;
    if (dir && v[4] > 0 && v[1] === 0
      && (sticky || (!(s.gyro && v[5] > 0) && (v[9] !== 0 || Math.hypot(lv0.x, lv0.y) < CLIMB_SLOW)))) {
      let n = 0, nx = 0, ny = 0;
      for (let i = 0; i < steep.length; i += 3) if (holds(i)) { n++; nx += steep[i + 1]; ny += steep[i + 2]; }
      // (A long nose that meets the wall before the wheels do, the Dragster's, tips it up to bring them to it.)
      const nose = !n && upright && this.nose(dir);
      if (nose) { nx = nose.x; ny = nose.y; }
      if (n || nose) {
        stuck = true;
        const m = this.mass(), f = (sticky ? STICK_PULL : CLIMB_PULL) * m * GRAVITY / Math.max(n, 1);
        for (let i = 0; i < steep.length && n; i += 3) if (holds(i)) this.wheels[steep[i]].body.applyForceToCenter(Vec2(steep[i + 1] * f, steep[i + 2] * f), true);
        // The way off this wall, for a wall jump; along a ceiling or a floor there is no wall to kick off.
        v[9] = Math.abs(nx) > 0.5 * Math.max(n, 1) ? (nx > 0 ? -1 : 1) * WALL_GRACE : 0;
        // And it lies down along the surface (its underside to it), so the other wheels find it too instead of
        // the first one riding up and over and flipping it on its back. (A unicycle has no other wheel: without
        // the mod's grip its pod would lever the wheel off the wall, so its gyro keeps the pod over the wheel.)
        cling = sticky || !s.gyro;
        const lie = Math.atan2(-nx, ny);
        if (cling) this.trackAngle(body, lie, STICK_ALIGN * m, STICK_ALIGN * m / 6, STICK_ALIGN * m);
        // The grip runs down as it climbs; without the mod at half the rate while it is still turning up to the wall
        // (CLIMB_TURN rad off lying along it), so big wheels, which take longer to turn up, get as far up.
        v[4] = Math.max(0, v[4] - (sticky || !cling || Math.abs(angleDiff(lie, body.getAngle())) < CLIMB_TURN ? 1 : 0.5));
      }
    }
    if (!stuck) {
      if (v[9]) v[9] -= Math.sign(v[9]);
      // The grip comes back twice as fast as it went, on its wheels on ground it could drive anyway (nothing under
      // them as steep as a climb needs: the round floor of a crater will do).
      if (onWheels && !this.steepest(steep, CLIMB_STEEP)) v[4] = Math.min(this.climbMax, v[4] + 2);
    }
    const bite = onWheels || stuck;

    // Nitro: only while driving, and only on its wheels unless it carries rockets. (A bounce of a few ticks does
    // not put it out: v[0] is the same grace a hop gets.)
    const rolling = onWheels || (upright && v[0] > 0);
    const rocket = !rolling && !grounded && this.has('rocketNitro');
    v[2] = this.mech.over && dir && (rolling || rocket) && this.drain(NITRO_COST * (this.has('nitroTank') ? TANK_SAVING : 1)) ? 1 : 0;

    // The motors only bite with a wheel on the ground: in the air they would spin the wheels up for nothing.
    // A unicycle knocked over has let go of everything: it falls over freely. In the air its wheel coasts, so it
    // lands with the spin it took off with (one spun-up wheel touching down would kick the chassis over).
    const lying = s.gyro && (v[5] > 0 || !bite);
    const drive = dir && bite && !lying ? this.moveEnergy(DRIVE_COST) : 1, pace = footing(this.mech);
    // Stride: held at its top speed on its wheels, the top speed climbs (kept through a hop, lost when the key is
    // let go or turned). `along` is its speed the way it drives, along the chassis, so a slope counts in full.
    const a0 = body.getAngle(), lv = body.getLinearVelocity(), along = (lv.x * Math.cos(a0) + lv.y * Math.sin(a0)) * dir;
    const base = s.speed * pace, mod = this.has('momentum');
    const top = strideTop(base, v[8], buildOf(mod)), gain = top / s.speed;
    v[8] = nextStride(v[8], onWheels, dir, along, top, base);
    // Carry: faster than it drives the way it is driving (a dash, a slope, a ramp, nitro let go), the motors let go
    // so it is not braked back, and on its wheels a push takes the extra off at the carry rate. That push is all that
    // slows it: the wheels' spin damping is handed back (applyTorque of what planck's damping takes off), or a rover
    // would lose about 1 m/s² more than the rule says; and the wheels' spin is slowed along with the push, or their
    // flywheel weight would soak a fifth of it. (Gravity still works on it: a slope down adds speed.)
    const limit = Math.min(SPEED_CAP, top * drive * (v[2] ? NITRO_SPEED : 1));
    const coast = stuck || lying ? null : carry(dir, along, limit, carryOf(mod));
    for (let i = 0; i < this.axles.length; i++) {
      const axle = this.axles[i], w = s.wheels[i];
      axle.setMotorSpeed(dir * (Math.min(SPEED_CAP, s.speed * gain * (v[2] ? NITRO_SPEED : 1)) / w.r) * drive * (stuck ? STICK_SPEED : 1));
      // No input = a light brake; a free wheel (the dragster's front) only brakes.
      axle.setMaxMotorTorque(lying ? 0 : brake ? s.torque * h : !dir ? 2.5 : !w.drive || coast !== null ? 0
        : s.torque * h * drive * (v[2] ? NITRO_TORQUE : 1) * (stuck ? (sticky ? STICK_TORQUE : CLIMB_TORQUE) : 1));
      if (coast !== null) {
        const wb = this.wheels[i].body;
        wb.applyTorque(wb.getInertia() * (wb.getAngularDamping() * wb.getAngularVelocity() + (onWheels ? coast / w.r : 0)), true);
      }
    }
    if (coast !== null && onWheels) this.boostAll(coast * Math.cos(a0) * DT, coast * Math.sin(a0) * DT);
    if (this.sim.auth && this.has('dynamo')) {
      const k = dynamoShare(Math.abs(lv.x * Math.cos(a0) + lv.y * Math.sin(a0))), m = this.mech;
      if (k > 0) { m.dealtK *= 1 + DYNAMO_DMG * k; if (m.hp < m.maxHp) m.hp = Math.min(m.maxHp, m.hp + DYNAMO_HEAL * k * DT); }
    }
    if (!dir && onWheels && this.has('regenBrakes')) {
      const speed = Math.abs(body.getLinearVelocity().x);
      // (Only up to a full pool, and never down: an overcharged battery keeps its overcharge.)
      if (speed > 1 && this.mech.energy < this.mech.maxEnergy) this.mech.energy = Math.min(this.mech.maxEnergy, this.mech.energy + speed * REGEN_BRAKES * DT);
    }
    const d = this.mech.mat.density;
    if (cling) {
      // Clinging to a wall: it goes where the wheels take it.
    } else if (s.gyro) this.balance(body, dir, onWheels);
    else if (upright && v[7] > 0) this.settle(body);
    else if (!onWheels) {
      // In the air: right itself, and let A/D lean it; nothing pushes it along. On its back or side it heaves
      // itself over with the whole mech's weight in mind, so a heavy weapon propping it up cannot leave it stranded.
      if (upright) this.trackAngle(body, dir * 0.5, 30 * d, 5 * d, 14 * d);
      else this.heave(body, dir);
    } else if (this.has('suspension')) {
      // Long-Travel Suspension: on its wheels the dampers soak up pitching, so bumps do not rock it over.
      body.applyTorque(-SOFT_PITCH * this.mass() * body.getAngularVelocity(), true);
    }
    if (v[2]) {
      // The burner pushes the way the chassis points; rockets in the air are tipped up a little, so leaning into
      // the burn flies flat. Either adds speed only up to the nitro top speed; the lift (always less than gravity)
      // is free of that.
      const a = body.getAngle() - (rocket ? dir * ROCKET_LIFT : 0), k = (rocket ? ROCKET_ACCEL : NITRO_ACCEL * h) * DT;
      const ux = Math.cos(a) * dir, uy = Math.sin(a) * dir, vel = body.getLinearVelocity();
      this.boostAll(vel.x * dir < Math.min(SPEED_CAP, s.speed * NITRO_SPEED * pace * gain) ? ux * k : 0, rocket || uy < 0 ? uy * k : 0);
      if (this.has('flameExhaust') && this.sim.auth && this.sim.tick % FLAME_EVERY === 0) this.flame(dir);
    }

    if (v[1] > 0) v[1]--;
    if (grounded && v[1] === 0) v[0] = 6; else if (v[0] > 0) v[0]--;
    if (s.jump === 0) return;   // nothing to hop with (Treads)
    // A hop: on the press, or with Hydraulics on the release, harder the longer jump was held. Up a wall (holding
    // it, or just let go) it is a wall jump instead.
    const offWall = v[9] !== 0 && !onWheels, can = v[0] > 0 || offWall;
    let hop = 0;
    if (this.has('hydraulics')) {
      if (v[3] > 0) {
        if (!can) v[3] = 0;   // it rolled off an edge (or the wall) with the springs loaded
        else if (this.down(BTN.JUMP)) v[3] = Math.min(HYDRAULIC_TICKS, v[3] + 1);
        else { hop = 1 + HYDRAULIC_GAIN * (v[3] - 1) / (HYDRAULIC_TICKS - 1); v[3] = 0; }
      } else if (this.justDown(BTN.JUMP) && can && v[1] === 0) v[3] = 1;
    } else if (this.justDown(BTN.JUMP) && can && v[1] === 0) hop = 1;
    if (hop) {
      const hj = this.heft(this.ref, 0.3) * pace, vel = body.getLinearVelocity(), vx = vel.x, vy = vel.y;
      v[0] = 0; v[1] = 10;
      const k = this.moveBurst(HOP_COST) < 1 ? 0.75 : 1, J = JUMP * (s.jump ?? 1) * hj * k * hop;
      if (offWall) {
        // Off the wall and up, the chassis rolled back towards its wheels-down so it lands on them; the kick spends
        // part of what is left of the climb.
        this.boostAll(Math.sign(v[9]) * WALL_KICK_X * J - vx, Math.min(0, -WALL_KICK_Y * J - vy));
        body.setAngularVelocity(Math.sign(angleDiff(0, body.getAngle())) * WALL_ROLL);
        v[4] = Math.max(0, v[4] - WALL_KICK_TAKES); v[9] = 0;
      } else this.boostAll(0, Math.min(0, -J - vy));
      this.fx('jump', { k: 0 });
    }
  }

  // On its side or back: heave itself over with the whole mech's weight in mind, so a heavy weapon propping it
  // up cannot leave it stranded. A Roll Cage gives it a much stronger shove, and then holds it level for a moment
  // once it is up (settle), so the swing that brought it over does not rock it about or tip it on over.
  heave(body, dir) {
    const m = this.mass(), cage = this.has('rollCage'), k = cage ? CAGE_RIGHTING : 1;
    this.trackAngle(body, dir * 0.5, 60 * m * k, 6 * m * (cage ? CAGE_DAMP : 1), 40 * m * k);
    if (cage) { this.v[7] = CAGE_SETTLE; this.planted(body); }
  }
  settle(body) {
    const m = this.mass();
    this.trackAngle(body, 0, 40 * m, 8 * m, 40 * m);
    this.planted(body);
  }
  // A hard heave levers the chassis up off its corner and would throw it into the air; the cage rolls it over
  // on the spot instead: it rises no faster than CAGE_LIFT m/s while it turns over and settles.
  planted(body) {
    const vy = body.getLinearVelocity().y;
    if (vy < -CAGE_LIFT) this.boostAll(0, -CAGE_LIFT - vy);
  }

  // Unicycle: a gyro holds the chassis upright over its one wheel (leaning a little into the throttle), strong
  // enough to take the motor's kick. Knocked too far over or set spinning, it lets go: the rover lies where it
  // fell for a moment, then heaves itself up and the gyro catches it again.
  balance(body, dir, onWheels) {
    const v = this.v, a = angleDiff(body.getAngle(), 0), spin = body.getAngularVelocity(), m = this.mass();
    if (v[5] > 0) { v[5]--; return; }
    // (v[6] counts the ticks it has held on, up to a third of a second: just caught, it is still spinning from
    // the heave that brought it up, and that is not a knock.)
    if (v[6] && (Math.abs(a) >= TIP_ANGLE || (v[6] >= GYRO_SETTLE && Math.abs(spin) >= TIP_SPIN))) { v[6] = 0; v[5] = this.has('rollCage') ? CAGE_TIP_TICKS : TIP_TICKS; return; }
    if (Math.abs(a) >= TIP_ANGLE) { v[6] = 0; this.heave(body, dir); return; }
    v[6] = Math.min(GYRO_SETTLE, v[6] + 1);
    // The chassis turns about the hub, so what the gyro swings is its own inertia plus its mass at the hub's
    // distance; with the springs squashed flat that is far less, and gains that would hold it upright normally
    // would make it shake itself apart. Keep them inside what one tick can integrate.
    const p = body.getPosition(), q = this.wheels[0].body.getPosition();
    const inertia = body.getInertia() + body.getMass() * ((p.x - q.x) ** 2 + (p.y - q.y) ** 2);
    const kp = Math.min(GYRO_KP * m, 0.3 * inertia / (DT * DT)), kd = Math.min(GYRO_KD * m, inertia / DT);
    this.trackAngle(body, dir * (onWheels ? GYRO_LEAN : GYRO_AIR_LEAN), kp, kd, GYRO_MAX * m);
    // And it soaks up the motor's kick before it happens: the motor turns the wheel one way and the chassis the
    // other with up to its torque, about all of it while the wheel is well off the speed asked for.
    const axle = this.axles[0], short = axle.getMotorSpeed() - axle.getJointSpeed();
    body.applyTorque(axle.getMaxMotorTorque() * Math.max(-1, Math.min(1, short / 2)), true);
  }

  // Sticky Tyres: the wheels' contacts with things that do not move and are too steep to drive up on friction
  // alone, as a flat list [wheel index, nx, ny, ...] with the normal pointing from the wheel into the surface.
  steepContacts() {
    const out = this._steep;
    out.length = 0;
    for (let k = 0; k < this.wheels.length; k++) {
      const w = this.wheels[k];
      for (let ce = w.body.getContactList(); ce; ce = ce.next) {
        const c = ce.contact;
        if (ce.other.isDynamic() || !c.isTouching() || !c.isEnabled() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
        const wm = c.getWorldManifold(null);
        if (!wm || !wm.pointCount) continue;
        const sign = c.getFixtureA().getBody() === w.body ? 1 : -1;
        const nx = wm.normal.x * sign, ny = wm.normal.y * sign;
        if (ny < STEEP) out.push(k, nx, ny);
      }
    }
    return out;
  }

  // Whether any of the contacts (steepContacts) has less "up" in it than `ny`.
  steepest(steep, ny) {
    for (let i = 2; i < steep.length; i += 3) if (steep[i] < ny) return true;
    return false;
  }

  // The normal of a wall or a face too steep to drive that the chassis itself is pushed into, driving `dir`, or null.
  nose(dir) {
    for (let ce = this.core.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (ce.other.isDynamic() || !c.isTouching() || !c.isEnabled() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
      const wm = c.getWorldManifold(null);
      if (!wm || !wm.pointCount) continue;
      const sign = c.getFixtureA().getBody() === this.core ? 1 : -1, nx = wm.normal.x * sign, ny = wm.normal.y * sign;
      if (ny < CLIMB_STEEP && nx * dir > CLIMB_INTO) return (this._nose ||= { x: 0, y: 0 }, this._nose.x = nx, this._nose.y = ny, this._nose);
    }
    return null;
  }

  // Flame Exhaust: one lump of burn for whatever is just behind the chassis (server only). A mech takes it once,
  // through its core, however many of its pieces are in the flame.
  flame(dir) {
    const body = this.core, a = body.getAngle(), p = body.getPosition(), k = this.mech.scale;
    const back = ((this.spec.len ?? 0.72) + FLAME_REACH) * k, r = FLAME_R * k;
    const x = p.x - Math.cos(a) * dir * back, y = p.y - Math.sin(a) * dir * back;
    const burnt = new Set();
    for (const ent of this.sim.entsInCircle(x, y, r)) {
      if (ent.mech === this.mech) continue;
      const target = ent.mech ? ent.mech.core : ent;
      if (burnt.has(target)) continue;
      const c = ent.body.getWorldCenter();
      if (Math.hypot(c.x - x, c.y - y) > r + 0.4 * k) continue;
      burnt.add(target);
      this.sim.beam = true; this.sim.elem = 'fire'; this.sim.damage(target, FLAME_DPS * FLAME_EVERY * DT, this.pid, 'energy', x, y); this.sim.beam = false; this.sim.elem = null;
    }
  }
}

const HEAVY_LANDING = { id: 'heavyLanding', name: 'Heavy Landing', cost: 1, desc: `Damage from landing on someone is ${Math.round((LAND_DMG - 1) * 100)}% higher.` };

export class MonsterRover extends Rover {
  static meta = {
    ...Rover.meta, id: 'roverMonster', parent: 'rover', cost: 3, name: 'Monster Truck', hp: 135,
    desc: 'Wheels 50% bigger, so it rolls over rubble that stops a rover, and its tires crush what they land on. 14.5 m/s, 135 base hull.',
    spec: { wheel: 'monsterWheel', r: 0.66, wx: 0.82, wy: 0.5, hz: 3.6, speed: 14.5, torque: 20 },
    mods: [...withMod(Rover.meta.mods, torqueMod(14.5, 17.5)), HEAVY_LANDING],
    tags: ['ground', 'heavy'],
    stats: { Speed: 4, Agility: 3, Toughness: 5 },
  };
}

// The monster truck on spiked tyres.
export class CrusherRover extends MonsterRover {
  static meta = {
    ...MonsterRover.meta, id: 'roverCrusher', parent: 'roverMonster', cost: 2, name: 'Crusher', hp: 140,
    desc: 'Monster Truck with spiked tires: crush damage 2.4 times higher, and spikes also hurt anything it grinds against.',
    spec: { ...MonsterRover.meta.spec, wheel: 'crusherWheel' },
  };
}

// Long and low on a big rear slick: the fastest thing on the ground, but one driven wheel climbs badly and it
// barely hops.
export class DragsterRover extends Rover {
  static meta = {
    ...Rover.meta, id: 'roverDragster', parent: 'rover', cost: 2, name: 'Dragster', hp: 100,
    desc: 'Rear-wheel drive at 21 m/s, the fastest ground body. Weak on slopes, 60% hop strength, 100 base hull.',
    mods: withMod(Rover.meta.mods, torqueMod(21, 25)),
    // len: half the chassis length (where the exhaust is); jump: hop strength; axles: x in half-wheelbases,
    // wheel kind and radius, extra drop, driven or not.
    spec: {
      core: 'dragsterCore', coreRef: 0.76, wheel: 'dragsterWheel', r: 0.52, wx: 0.8, wy: 0.02, hz: 4.5, speed: 21, torque: 8,
      len: 1.25, jump: 0.6, axles: [{ x: -1 }, { x: 1.2, wheel: 'dragsterFront', r: 0.22, dy: 0.3, drive: false }],
    },
    tags: ['ground'],
    stats: { Speed: 5, Agility: 2, Toughness: 3 },
  };
}

// A tracked hull: five small driven road wheels. Slow, the toughest, climbs nearly anything, never leaves the ground.
const TRACK_GRIP = { id: 'stickyTyres', name: 'Sticky Tracks', cost: 2, desc: `Track grip x${STICKY_GRIP}. Crawls up walls, ceilings and slopes steeper than 60° for up to ${STICK_TICKS / 60} s at a time (${CLIMB_TICKS / 60} s without), then recovers on easy ground.` };

export class TreadsRover extends Rover {
  static meta = {
    ...Rover.meta, id: 'roverTreads', parent: 'rover', cost: 2, name: 'Treads', hp: 165,
    desc: 'Five driven wheels, 165 base hull, 9.5 m/s. Climbs steep ramps, rubble and a little way up walls, but cannot hop.',
    spec: {
      core: 'treadCore', coreRef: 1.09, wheel: 'treadWheel', r: 0.21, wx: 0.76, wy: 0.38, hz: 6, speed: 9.5, torque: 4.5,
      len: 0.92, jump: 0, axles: [-1, -0.5, 0, 0.5, 1].map((x) => ({ x })),
    },
    // (no hop to load; and tracks, not tyres)
    mods: withMod(withMod(Rover.meta.mods.filter((m) => m.id !== 'hydraulics'), torqueMod(9.5, 11)), TRACK_GRIP),
    tags: ['ground', 'heavy'],
    stats: { Speed: 2, Agility: 2, Toughness: 5 },
  };
}

// One big wheel with a pod perched on top, held upright by a gyro: quick off the mark, turns on the spot, and a
// hard knock bowls it over for a moment.
const UNICYCLE_CAGE = { id: 'rollCage', name: 'Roll Cage', cost: 1, desc: `Flips upright ${CAGE_RIGHTING} times harder. On its side or back it takes only ${CAGE_TAKEN * 100}% of kinetic damage. A hard hit tips it over for ${CAGE_TIP_TICKS / 60} s instead of ${TIP_TICKS / 60} s.` };

export class UnicycleRover extends Rover {
  static meta = {
    ...Rover.meta, id: 'roverUnicycle', parent: 'rover', cost: 2, name: 'Unicycle', hp: 95,
    desc: 'One wheel, 11 m/s, 95 base hull, turns on the spot. A hard hit tips it over for about 0.6 s.',
    mods: withMod(withMod(Rover.meta.mods, torqueMod(11, 13)), UNICYCLE_CAGE),
    spec: {
      core: 'unicycleCore', coreRef: 0.44, wheel: 'unicycleWheel', r: 0.62, wx: 0, wy: 0.5, hz: 5, speed: 11, torque: 13,
      len: 0.4, gyro: true, axles: [{ x: 0 }],
    },
    tags: ['ground'],
    stats: { Speed: 4, Agility: 5, Toughness: 2 },
  };
}
