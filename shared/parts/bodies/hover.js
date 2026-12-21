// Hover Sphere: ignores gravity and flies wherever WASD points. The reference body: easy, no tricks.
//
// Variants: High-Output Repulsors and Overthrusters (more power, more push); Gravity Anchor (no float: it falls
// whichever way the pilot last pointed with jump, and thrusts along the surface it lands on). Mods (meta.mods, any
// number) add brakes, a quicker turn, an afterburner on the boost key, ram plating, ground effect and silent
// running (no minimap blip for anyone else: public/js/ui/minimap.js).
import { Vec2 } from 'planck';
import { defineKind, circle } from '../../kinds.js';
import { BTN, DT, GRAVITY, sec } from '../../constants.js';
import { Part } from '../part.js';
import { footing } from './footing.js';

const R = 0.5;
const DAMP_ACCEL = 22, DAMP_COST = 3;       // Inertial Dampers: m/s² of braking with no input; energy/s while braking
const VECTOR_GAIN = 1;                      // Vectored Thrust: extra thrust against unwanted velocity, x the thrust
const AB_ACCEL = 24, AB_COST = 25, AB_TOP = 40;   // Afterburner: m/s², energy/s, and the speed it stops adding at
const RAM_MIN = 5, RAM_DMG = 1.2, RAM_MAX = 30, RAM_TAKEN = 0.5;   // Ram Plating: damage per m/s of closing speed above RAM_MIN, at most RAM_MAX a blow; share of collision damage it takes
const GE_RANGE = 2, GE_BONUS = 0.3;         // Ground Effect: within GE_RANGE m of the map, up to this much more thrust
const GE_RAYS = [[0, 1], [1, 0], [-1, 0], [0, -1]];
const FLIP_TICKS = sec(0.25);               // Gravity Anchor: the shortest time between two changes of down
// Gravity Anchor's four downs: right, down, left, up (index = round(angle / 90°)).
const DOWNS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

defineKind('hoverCore', {
  cat: 'part', vital: true, usesMaterial: true,
  shapes: [circle(R)],
  density: 1, friction: 0.4, restitution: 0.2, linearDamping: 1.5, angularDamping: 0.5,
  finish: { metal: 'steel', detail: 'plate' },
});

export class Hover extends Part {
  static meta = {
    id: 'hover', slot: 'body', name: 'Hover Sphere', hp: 100, floats: true,
    passesDecks: true,   // one-way decks are air to it (shared/sim/decks.js)
    desc: 'Ignores gravity and flies in any direction. Thrust is 28 N at full battery for 20 energy a second, and weakens as it drains.',
    // 1.4 N of force per energy/s: rated at 20/s, which pushes 28 N. More than the first reactor makes (12/s), so
    // flying without a rest settles at about half a battery and three quarters of the thrust.
    cost: 0,
    power: { label: 'Thrust', unit: 'N of thrust', k: 1.4, rated: 20 },
    tags: ['flying'],
    stats: { Speed: 3, Agility: 4, Toughness: 3 },
    mods: [
      { id: 'dampers', name: 'Inertial Dampers', cost: 1, desc: `Brakes at ${DAMP_ACCEL} m/s² when you release the movement keys, for ${DAMP_COST} energy a second.` },
      { id: 'vectored', name: 'Vectored Thrust', cost: 1, desc: 'Doubles thrust against sideways drift, so turning and reversing are much faster.' },
      { id: 'afterburner', name: 'Afterburner', cost: 2, desc: `Hold Boost while moving to add ${AB_ACCEL} m/s² of thrust, up to ${AB_TOP} m/s. Costs ${AB_COST} energy a second.` },
      { id: 'ramPlating', name: 'Ram Plating', cost: 2, desc: `Ramming above ${RAM_MIN} m/s adds ${RAM_DMG} damage per extra m/s, up to ${RAM_MAX}. You take half the damage from collisions.` },
      { id: 'groundEffect', name: 'Ground Effect', cost: 1, desc: `Thrust rises up to ${Math.round(GE_BONUS * 100)}% for the same energy within ${GE_RANGE} m of a floor, wall or ceiling.` },
      { id: 'silentRunning', name: 'Silent Running', cost: 1, desc: 'You do not show on other players\' minimaps, and the afterburner shows no flame.' },
    ],
  };

  build() {
    this.mech.core = this.spawn('hoverCore', { x: this.mech.spawnX, y: this.mech.spawnY });
  }

  step() {
    this.fly(this.moveDir(), null);
    // Keep the sphere upright so its face reads; scaled by density so every material rights itself alike.
    this.trackAngle(this.core, 0, 160 * this.mech.mat.density, 3 * this.mech.mat.density, 60 * this.mech.mat.density);
  }

  // Thrust along `dir` (a unit vector or zero), and what the mods add. `down`: the Gravity Anchor's gravity (a
  // unit vector), whose axis the dampers leave alone; null for a free flier.
  fly(dir, down) {
    const body = this.core, moving = dir.x || dir.y;
    if (this.has('ramPlating')) { const v = body.getLinearVelocity(); this._vx = v.x; this._vy = v.y; }
    if (moving) {
      // Absolute force bought with energy, so heavy materials accelerate slower and light ones faster.
      let f = this.power();
      if (f > 0) {
        f *= this.gain();
        body.applyForceToCenter(Vec2(dir.x * f, dir.y * f), true);
        // Slowed (footing.js): more drag the way it thrusts, so it tops out at that share of its speed, on a floor too.
        const pace = footing(this.mech);
        if (pace < 1) {
          const v = body.getLinearVelocity(), drag = Math.max(0, v.x * dir.x + v.y * dir.y) * body.getMass() * body.getLinearDamping() * (1 / pace - 1);
          body.applyForceToCenter(Vec2(-dir.x * drag, -dir.y * drag), true);
        }
        // Vectored Thrust: as much again against whatever velocity is not going the wanted way, never past
        // cancelling it this tick.
        if (this.has('vectored')) {
          const v = body.getLinearVelocity(), along = Math.max(0, v.x * dir.x + v.y * dir.y);
          const ox = v.x - along * dir.x, oy = v.y - along * dir.y, off = Math.hypot(ox, oy);
          if (off > 0.05) {
            const k = Math.min(f * VECTOR_GAIN, this.mass() * off / DT) / off;
            body.applyForceToCenter(Vec2(-ox * k, -oy * k), true);
          }
        }
      }
      // Afterburner: on the boost key.
      if (this.has('afterburner') && this.mech.over) {
        const v = body.getLinearVelocity();
        if (v.x * dir.x + v.y * dir.y < AB_TOP && this.drain(AB_COST)) {
          const a = this.mass() * AB_ACCEL;
          body.applyForceToCenter(Vec2(dir.x * a, dir.y * a), true);
          if (this.sim.tick % 5 === 0 && !this.has('silentRunning')) this.fx('burn', { x: this.mech.x, y: this.mech.y, dx: dir.x, dy: dir.y });
        }
      }
    } else if (this.has('dampers')) {
      // Brake every way it may fly (for the Gravity Anchor: across its gravity only, or it would hang in the air).
      const v = body.getLinearVelocity();
      let vx = v.x, vy = v.y;
      if (down) { const along = vx * down.x + vy * down.y; vx -= along * down.x; vy -= along * down.y; }
      const speed = Math.hypot(vx, vy);
      if (speed > 0.05 && this.drain(DAMP_COST)) {
        const k = Math.min(DAMP_ACCEL, speed / DT) * this.mass() / speed;
        body.applyForceToCenter(Vec2(-vx * k, -vy * k), true);
      }
    }
  }

  // Thrust per energy, x the rating: Ground Effect near the map.
  gain() {
    let g = 1;
    if (this.has('groundEffect')) {
      const gap = this.mapGap();
      if (gap < GE_RANGE) g *= 1 + GE_BONUS * (1 - gap / GE_RANGE);
    }
    return g;
  }

  // Metres between the hull and the nearest map surface straight below, beside or above it (Infinity beyond
  // GE_RANGE).
  mapGap() {
    const p = this.core.getPosition(), r = R * this.mech.scale, L = r + GE_RANGE;
    let best = Infinity;
    for (const [dx, dy] of GE_RAYS) {
      const hit = this.sim.raycast(p.x, p.y, p.x + dx * L, p.y + dy * L, MAP_ONLY);
      if (hit) best = Math.min(best, Math.max(0, hit.fraction * L - r));
    }
    return best;
  }

  // Ram Plating. Sim._contactDamage asks the body of each mech in a collision; server only. Closing speed: its own
  // speed towards the other thing before the step, less the other's speed away from it before the step (its
  // speed now, less what this impulse gave it).
  contactDealt(d, att, vic, imp) {
    if (!this.has('ramPlating') || att !== this.mech.core || this._vx === undefined) return d;
    const p = att.body.getWorldCenter(), q = vic.body.getWorldCenter();
    let nx = q.x - p.x, ny = q.y - p.y;
    const len = Math.hypot(nx, ny) || 1; nx /= len; ny /= len;
    const vv = vic.body.getLinearVelocity(), m = vic.body.getMass();
    const away = vv.x * nx + vv.y * ny - (m > 0 ? imp / m : 0);
    // (Never more than the two speeds added: a jointed core takes the blow with its weapons, so imp / m runs high.)
    const closing = Math.min(this._vx * nx + this._vy * ny - away, Math.hypot(this._vx, this._vy) + Math.hypot(vv.x, vv.y));
    return closing > RAM_MIN ? d + Math.min(RAM_MAX, RAM_DMG * (closing - RAM_MIN)) : d;
  }

  // Ram Plating: half of what bumps and crashes do to its core (props, other mechs' hulls), not blades or rounds.
  contactTaken(d, att, vic) {
    if (!this.has('ramPlating') || vic !== this.mech.core || att.kind.cat === 'proj') return d;
    return !att.mech || att.kind.vital || att.kind.hull ? d * RAM_TAKEN : d;
  }
}

// The map and the things in it that do not move when pushed (platforms).
const MAP_ONLY = (ent) => !!ent.isGround || (!ent.mech && !ent.body.isDynamic());

export class HoverHO extends Hover {
  static meta = {
    ...Hover.meta, id: 'hoverHO', parent: 'hover', cost: 2, name: 'High-Output Repulsors',
    desc: 'Thrust 45 N at full battery (+60%) for 40% more energy (28 a second), so the battery drains sooner.',
    power: { ...Hover.meta.power, k: 1.6, rated: 28 },
  };
}

export class HoverOver extends HoverHO {
  static meta = {
    ...HoverHO.meta, id: 'hoverOver', parent: 'hoverHO', cost: 2, name: 'Overthrusters',
    desc: 'Thrust 53 N at full battery (+88%) for 60% more energy (32 a second).',
    power: { ...HoverHO.meta.power, k: 1.65, rated: 32 },
    stats: { Speed: 4, Agility: 4, Toughness: 3 },
  };
}

// Gravity Anchor: weighs as much as anything, but its weight pulls whichever of four ways the pilot chose last.
// Jump sets "down" to the compass direction nearest the cursor; the movement keys thrust across that, along the
// floor, wall or ceiling it falls onto (and steer it in the air). It still counts as floating (meta.floats), so
// the mech is built weightless and this part applies the whole mech's weight itself, at the core.
export class HoverGravity extends Hover {
  static meta = {
    ...Hover.meta, id: 'hoverGravity', parent: 'hover', cost: 2, name: 'Gravity Anchor', passesDecks: false,
    desc: 'Falls instead of floating. Jump sets gravity to the nearest of up, down, left or right of your cursor, so you can walk on walls and ceilings.',
    jump: 'Turn gravity towards the cursor',   // what the jump key does, for the hangar's list of controls
    tags: ['flying'],
    stats: { Speed: 3, Agility: 5, Toughness: 3 },
  };

  build() {
    super.build();
    this.v = [1, 0];   // [which way is down: index into DOWNS, ticks before it may change again]
  }

  // Which of DOWNS an angle (radians) is nearest.
  static nearest(a) { return ((Math.round(a / (Math.PI / 2)) % 4) + 4) % 4; }

  step() {
    const v = this.v, body = this.core;
    // Another player's mech in this browser runs on idle keys and does not know its down: it reads it from how
    // the sphere is turned, which follows the down (below). (Only those get netFlags: public/js/client.js.)
    if (this.mech.netFlags !== undefined) v[0] = HoverGravity.nearest(body.getAngle() + Math.PI / 2);
    if (v[1] > 0) v[1]--;
    if (this.justDown(BTN.JUMP) && v[1] === 0) {
      const to = HoverGravity.nearest(this.aimAngle());
      if (to !== v[0]) { v[0] = to; v[1] = FLIP_TICKS; this.fx('jump', { k: 1, x: this.mech.x, y: this.mech.y }); }
    }
    const [gx, gy] = DOWNS[v[0]], down = { x: gx, y: gy };
    const w = this.mass() * GRAVITY;
    body.applyForceToCenter(Vec2(gx * w, gy * w), true);
    // The keys thrust across the gravity only: along the surface it stands on.
    const k = this.moveDir(), tx = -gy, ty = gx, along = k.x * tx + k.y * ty;
    this.fly(Math.abs(along) > 0.01 ? { x: Math.sign(along) * tx, y: Math.sign(along) * ty } : { x: 0, y: 0 }, down);
    // Its feet (the face's bottom) towards its down.
    const d = this.mech.mat.density;
    this.trackAngle(body, Math.atan2(gy, gx) - Math.PI / 2, 160 * d, 3 * d, 60 * d);
  }
}
