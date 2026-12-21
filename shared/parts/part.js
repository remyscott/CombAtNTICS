// Base class for everything a loadout is made of: bodies, modules and weapons.
//
// To add a part: make a file in bodies/, modules/ or weapons/, define the entity kinds it needs with defineKind(),
// export a class extending Part with a static `meta`, and list it in parts/index.js. Nothing else needs editing:
// the hangar UI, the bots and the protocol all read the registry.
//
//   static meta = {
//     id: 'sword', slot: 'weapon' | 'body' | 'module', name: 'Sword', desc: 'One sentence for the hangar.',
//     hp: 100,                 // bodies only
//     tags: ['melee'],         // hints for bots: 'melee' | 'ranged' | 'heavy' | 'mobility' | 'defence' | 'trap'
//     range: 3,                // weapons: reach in metres (melee) or comfortable firing distance (ranged)
//     parent: 'sword', cost: 2,  // upgrade tree: the part this improves on, and the points it adds (shared/upgrades.js)
//     power: { label: 'Thrust', unit: 'N of thrust', scale?: 1, k: 2.8, rated: 10 }
//                              // optional: the part turns energy into output. rated is the energy/second it
//                              // draws with the battery full; k is output per energy/second there. The
//                              // part runs lower as the charge falls (powerLevel, shared/upgrades.js).
//                              // Call this.power() when driving to spend energy and get output.
//     boost: { run: 1.1 }      // optional multipliers an upgrade gives over its parent; read with this.boost('run')
//     mods: [{ id, name, desc, cost, excludes?: [ids] }]
//                              // optional: extras a build may add to this part, any number at once (loadout.mods).
//                              // A variant inherits its parent's by spreading its meta. Read with this.has(id).
//     family: 'dash'           // module roots only: the id of the tree's root, which is also the key its mods
//                              // are stored under (loadout.mods.dash); variants inherit it
//   }
//
//   build()        create entities with this.spawn() and joints with this.joint(), in a fixed order
//   step(input)    every tick, on the server and in the browser's prediction; apply forces, run cooldowns.
//                  State that outlives a tick goes in this.v (an array of numbers of fixed length), because
//                  prediction rewinds and replays ticks and can only restore what is in this.v.
//                  Decide outcomes only inside `if (this.sim.auth)`: spawning, damage, explode.
//   destroy()      only for cleanup beyond the mech's own entities (server-spawned extras)
//   damageScale(type, attackerPid)   optional, multiply incoming damage
//   absorb(amount, type)             optional, server only: soak damage (shields); returns what gets through
//   flags()                          optional, FLAG bits other players should see (shield up, beam firing)
//   ammo()                           optional, { n, max, reload 0..1 } for the HUD
//   haltsRegen()                     optional, true while the reactor's output must not reach the battery (the
//                                    cloak); read by Mech._systems before the parts step, so it goes by last tick
//   onHurt(amount, type, by)         optional, server only: the mech's hull just lost `amount` (Mech.hurt)
//   onDealt(amount, type, victim)    optional, server only: this mech's blow just took hull off another (Sim.damage)
//   onReveal(why)                    optional: something gave the mech away (Mech.reveal); why = 'fire' when one of
//                                    its weapons fired (a 'shot' or 'beamOn' event from a weapon part, below)

import { Vec2 } from 'planck';
import { BTN, DT, GRAVITY, sec } from '../constants.js';
import { DUAL_OFFSET } from '../kinds.js';
import { drawFactor, powerLevel } from '../upgrades.js';
import { moduleBit } from '../actionkeys.js';
import { PLANTED_RECOIL } from './bodies/momentum.js';

export class Part {
  static meta = {};

  constructor(mech, slot, index) {
    this.mech = mech;
    this.sim = mech.sim;
    this.slot = slot;
    this.index = index;
    this.v = [];
    // Weapons fire on their slot's key; a module reads its family's bit, meta.btn (default ABILITY). Which key the
    // player presses for it is the browser's business (shared/actionkeys.js: the action keys).
    this.btn = slot === 'weapon' ? (index ? BTN.FIRE2 : BTN.FIRE1) : slot === 'module' ? moduleBit(this.meta, index) : 0;
    this.slotKey = slot === 'weapon' ? `weapon${index}` : slot === 'module' ? `module${index}` : slot;   // 'body' | 'module0'.. | 'weapon0' | 'weapon1'
    // The mods fitted to this part (meta.mods), from the loadout.
    // (keyed by slot for the body and weapons, by family for a module: loadout.mods.dash)
    const fitted = mech.loadout.mods?.[slot === 'module' ? this.meta.family ?? this.meta.id : this.slotKey];
    this.mods = new Set(Array.isArray(fitted) ? fitted.filter((id) => this.meta.mods?.some((m) => m.id === id)) : []);
    const power = this.meta.power;
    if (power) {
      this.rate = 0;       // energy/s actually drawn this tick, for the HUD
    }
    this.build();
  }

  build() {}
  step(_input) {}
  destroy() {}

  get meta() { return this.constructor.meta; }
  get core() { return this.mech.core.body; }
  get pid() { return this.mech.pid; }
  has(mod) { return this.mods.has(mod); }

  // This part's own button (FIRE1/FIRE2 for weapons, ABILITY for modules).
  held() { return (this.mech.input.buttons & this.btn) !== 0; }
  pressed() { return this.held() && (this.mech.prev & this.btn) === 0; }
  released() { return !this.held() && (this.mech.prev & this.btn) !== 0; }
  down(bit) { return (this.mech.input.buttons & bit) !== 0; }
  justDown(bit) { return this.down(bit) && (this.mech.prev & bit) === 0; }

  aimAngle() { return Math.atan2(this.mech.input.aimY, this.mech.input.aimX); }
  aimDir() {
    const { aimX, aimY } = this.mech.input;
    const d = Math.hypot(aimX, aimY) || 1;
    return { x: aimX / d, y: aimY / d };
  }
  // WASD as a unit vector (or zero).
  moveDir() {
    const b = this.mech.input.buttons;
    let x = (b & BTN.RIGHT ? 1 : 0) - (b & BTN.LEFT ? 1 : 0);
    let y = (b & BTN.DOWN ? 1 : 0) - (b & BTN.UP ? 1 : 0);
    const d = Math.hypot(x, y);
    if (d > 0) { x /= d; y /= d; }
    return { x, y };
  }

  // ---- power (parts with meta.power) ----

  boost(key) { return this.meta.boost?.[key] ?? 1; }

  // The level this part runs at right now, 1 = rated: it follows the battery's charge (powerLevel).
  // meta.overdrive: the boost key held multiplies it (energy guns), and the draw with it, as the square.
  throttle() {
    const mech = this.mech, t = powerLevel(this.slot, mech.energy / mech.maxEnergy);
    return this.meta.overdrive && mech.over ? t * this.meta.overdrive : t;
  }

  // Energy per second this part would take from the pool right now.
  wantedRate() {
    return this.meta.power.rated * drawFactor(this.throttle()) * this.drawScale();
  }
  // Optional per-part tuning (a part overrides it for its mods): the share of its usual draw it takes for the
  // same output.
  drawScale() { return 1; }

  // Draw energy for one tick at the part's level (times `share`, 0..1) and return the output it buys. With the
  // pool short the body is fed first and the other parts share what is left, each getting the same fraction of
  // what it asked for (Mech.supply), and that fraction of its output.
  power(share = 1) {
    this.rate = 0;
    if (share <= 0) return 0;
    const mech = this.mech, t = this.throttle(), body = this.slot === 'body';
    const want = this.wantedRate() * share;
    if (body) mech.demandBody += want; else mech.demand += want;
    const got = Math.min(want * (body ? mech.supplyBody : mech.supply), mech.energy / DT);
    if (got <= 0) return 0;
    mech.energy = Math.max(0, mech.energy - got * DT);
    this.rate = got;
    return this.meta.power.rated * t * share * (got / want) * this.meta.power.k;
  }

  // Called by the mech before step(): clears last tick's draw.
  stepPower() { if (this.meta.power) this.rate = 0; }

  // True when turning `body` about `pivot` in direction `dir` (+1 = angle increasing) would drive it into
  // something that does not move (map, platforms): a touching static contact whose normal the turn pushes into.
  pushesIntoSolid(body, pivot, dir) {
    for (let ce = body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      if (ce.other.isDynamic() || !c.isTouching() || !c.isEnabled() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
      const wm = c.getWorldManifold(null);
      if (!wm || !wm.pointCount) continue;
      // The manifold normal points from A to B; flip it to point out of the solid, towards this body.
      const sign = c.getFixtureA().getBody() === body ? -1 : 1;
      const nx = wm.normal.x * sign, ny = wm.normal.y * sign;
      for (let i = 0; i < wm.pointCount; i++) {
        const rx = wm.points[i].x - pivot.x, ry = wm.points[i].y - pivot.y;
        if ((-ry * nx + rx * ny) * dir < 0) return true;
      }
    }
    return false;
  }

  // Energy. spend() is all-or-nothing; drain() is per-second and returns false when the pool is empty.
  spend(amount) {
    if (this.mech.energy < amount) return false;
    this.mech.energy -= amount;
    return true;
  }
  drain(perSecond) {
    const cost = perSecond * DT;
    if (this.mech.energy < cost) return false;
    this.mech.energy -= cost;
    return true;
  }

  // Movement that is cheap but never free (wheels, legs): pays `perSecond` for this tick and returns 1, or
  // returns LIMP when the pool cannot cover it.
  moveEnergy(perSecond) {
    const cost = perSecond * DT;
    if (this.mech.energy < cost) return LIMP;
    this.mech.energy -= cost;
    return 1;
  }
  // The same for a one-off (a jump): pays if it can; returns 1 or LIMP.
  moveBurst(amount) {
    if (this.mech.energy < amount) return LIMP;
    this.mech.energy -= amount;
    return 1;
  }

  // Per-build options the player sets in the hangar (loadout.config), e.g. dashAim, repairAt.
  config(key, fallback) { return this.mech.loadout.config?.[key] ?? fallback; }

  // Launch a projectile: o = { x, y, angle, vx, vy, scale?, data? }. The server's to decide: in the browser's
  // prediction this does nothing, and the round arrives as an ordinary entity.
  shoot(kind, o) {
    // A bigger mech fires bigger shots, in proportion: `scale` times the size along each axis, like the gun that
    // fires them, and 1/scale as dense, so a round's mass (and with it its impulse, its knockback and the damage it
    // does) goes with the scale, as everything a shot does by its own numbers (ent.scale) does. Shots hit `scale`
    // times as hard, as upgrades.js SIZE says.
    if (!this.sim.auth) return null;
    const k = this.mech.scale, s = Math.round((o.scale || 1) * k * 100) / 100;
    return this.sim.spawn(kind, { ...o, scale: s, densityScale: (o.densityScale || 1) * (o.scale || 1) / s, owner: this.pid, group: this.mech.group });
  }

  // Where a barrel of `length` metres along `angle` from the core ends, pulled back to the core when the map is
  // in the way (so nothing is ever fired from inside a wall). `p`: where the core is (the browser's sights give it as
  // it is drawn).
  muzzle(angle, length, p = this.core.getPosition()) {
    length *= this.mech.scale;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const blocked = this.sim.raycast(p.x, p.y, p.x + dx * length, p.y + dy * length, (ent) => !!ent.isGround);
    const d = blocked ? Math.max(0, blocked.fraction * length - 0.15) : length;
    // One of two guns: its barrel is a little to one side of the aim line (see dualKind).
    const side = (this.side || 0) * this.mech.scale;
    return { x: p.x + dx * d - dy * side, y: p.y + dy * d + dx * side, dx, dy };
  }

  // How much faster a bullet or shell leaves for the mech's own motion (vx, vy): its speed towards where the barrel
  // points (dx, dy), so a mech never outruns its shots. Its motion across or away from the barrel is left out, or
  // shots would veer off the line they are aimed along (a cannon's by 20 degrees at a rover's pace).
  muzzleCarry(dx, dy, vx, vy) { return Math.max(0, dx * vx + dy * vy); }

  // The kind an aimed weapon's body should be. Carrying two aimed weapons, the first sits a little to one side
  // and the second is its mirror image on the other, so both show.
  dualKind(name) {
    if (!this.mech.dual) return name;
    this.side = this.index ? DUAL_OFFSET : -DUAL_OFFSET;
    return name + (this.index ? 'B' : 'A');
  }

  spawn(kind, o) { return this.mech.spawn(kind, o); }
  joint(j) { return this.mech.joint(j); }

  // Cosmetic event for sound and particles. Predicted locally for the owner (`own`), so it feels instant.
  // Every ranged weapon announces each shot with a 'shot' event (a beam its start with 'beamOn'), on the server and
  // in prediction alike, so that is where a weapon firing is noticed for the parts that care (Mech.reveal: the cloak).
  fx(t, data = {}) {
    if (this.slot === 'weapon' && (t === 'shot' || t === 'beamOn')) this.mech.reveal('fire');
    this.sim.emit({ t, pid: this.pid, own: 1, ...data });
  }

  // The steady key (BTN.BRAKE) held on a build where it steadies the guns (and brakes a rover: bodies/rover.js). On
  // a build with a blade the key is the blade's brake instead (and bots, which carry a blade braked, keep aiming).
  steadied() {
    if (!this.down(BTN.BRAKE)) return false;
    this._blade ??= this.mech.parts.some((p) => p.slot === 'weapon' && (p.meta.class || 'melee') === 'melee') ? 1 : 2;
    return this._blade === 2;
  }

  // Aim a gun at the cursor. Steadied, it creeps there at about half a radian a second, for fine adjustment (and
  // scoped guns show their laser), and between times it holds its angle in the world: its weight hangs off the
  // pivot, so any acceleration of the mech (a fall, a dash, a braking rover) would swing it, and it is locked
  // against turning instead. Pressed on the map it is not, or a mech could prop itself up on a barrel that never gives.
  trackAim(body, kp, kd, maxTorque) {
    const steady = this.steadied(), lock = steady && !touchesSolid(body);
    if (body.isFixedRotation() !== lock) {
      // (planck stops the spin when the lock changes; kept, because a replay may find the lock already as it wants it.)
      const w = body.getAngularVelocity();
      body.setFixedRotation(lock); body.setAngularVelocity(w);
    }
    if (!steady) return this.trackAngle(body, this.aimAngle(), kp, kd, maxTorque);
    const a = body.getAngle(), err = angleDiff(this.aimAngle(), a), lead = Math.max(-STEADY_LEAD, Math.min(STEADY_LEAD, err));
    if (!lock) { this.trackAngle(body, a + lead, kp, kd, maxTorque); return err; }
    body.setAngularVelocity(lead * kp / kd);
    return err;
  }

  // PD controller: torque `body` towards world angle `target`. Returns the angle error.
  // No reaction torque is applied to the core, which keeps every body type controllable.
  trackAngle(body, target, kp, kd, maxTorque) {
    const err = angleDiff(target, body.getAngle());
    let torque = kp * err - kd * body.getAngularVelocity();
    if (torque > maxTorque) torque = maxTorque; else if (torque < -maxTorque) torque = -maxTorque;
    if (body !== this.core) {
      // A weapon pressed against the map loses most of its drive: otherwise its torque, which nothing pushes
      // back against, would let a mech pole-vault or paddle itself along the floor.
      if (touchesSolid(body)) torque *= GROUND_GRIP;
      // Bodies hinged at the core get their weight cancelled about the pivot, so a weapon needs the same torque
      // to aim on a walking body as on a weightless hover (its mass still loads the mech).
      const g = body.getGravityScale();
      if (g) torque -= (body.getWorldCenter().x - this.core.getPosition().x) * body.getMass() * GRAVITY * g;
    }
    body.applyTorque(torque, true);
    return err;
  }

  // Total mass of the mech (constant once built, so cached on first use; never call from build()).
  mass() { return this._mass ?? (this._mass = this.mech.mass()); }

  // How much a heavy loadout is slowed: (refMass / actual mass) ^ exp, at most ~1.2. Bodies size their
  // accelerations for `refMass` (their steel core plus about half a kilo of kit).
  heft(refMass, exp = 0.5) { return Math.min(1.2, Math.pow(refMass / this.mass(), exp)); }

  // Change the velocity of the whole mech at once (jumps), so jointed weapons do not lag behind the core.
  boostAll(dvx, dvy) {
    for (const ent of this.mech.ents) {
      const b = ent.body, m = b.getMass();
      b.applyLinearImpulse(Vec2(dvx * m, dvy * m), b.getWorldCenter(), true);
    }
  }

  // What a body is resting or leaning on. ground: something under it (gvx/gvy = that thing's velocity);
  // left/right: a static or kinematic surface beside it. The returned object is reused between calls.
  touching(body = this.core) {
    const out = this._touch || (this._touch = { ground: false, left: false, right: false, gvx: 0, gvy: 0 });
    out.ground = out.left = out.right = false; out.gvx = out.gvy = 0;
    for (let ce = body.getContactList(); ce; ce = ce.next) {
      const c = ce.contact;
      // (not enabled: a one-way deck it is passing through, which is neither floor nor wall to it)
      if (!c.isTouching() || !c.isEnabled() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
      const wm = c.getWorldManifold(null);
      if (!wm) continue;
      const isA = c.getFixtureA().getBody() === body;
      const other = isA ? c.getFixtureB().getBody() : c.getFixtureA().getBody();
      const nx = isA ? wm.normal.x : -wm.normal.x, ny = isA ? wm.normal.y : -wm.normal.y;
      if (ny > 0.5) {
        const v = other.getLinearVelocity();
        out.ground = true; out.gvx = v.x; out.gvy = v.y;
      } else if (!other.isDynamic()) {
        if (nx > 0.7) out.right = true; else if (nx < -0.7) out.left = true;
      }
    }
    return out;
  }

  // Direction (radians) nearest to `preferred` in which `length` metres from the core are clear of the map.
  // Long weapons use it in build() so a mech spawned beside a wall does not start with its blade inside it.
  freeAngle(preferred, length) {
    length *= this.mech.scale;
    const p = this.core.getPosition();
    const onlyMap = (ent) => !!ent.isGround;
    for (const off of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, 3 * Math.PI / 4, -3 * Math.PI / 4, Math.PI]) {
      const a = preferred + off;
      if (!this.sim.raycast(p.x, p.y, p.x + Math.cos(a) * length, p.y + Math.sin(a) * length, onlyMap)) return a;
    }
    return preferred;
  }

  // Shove the core. Used for recoil and dashes. A weapon's recoil is halved on a mech planted on the ground
  // (mech.planted, set by its body each step: bodies/momentum.js).
  kick(x, y) {
    const k = this.slot === 'weapon' && this.mech.planted ? PLANTED_RECOIL : 1;
    this.core.applyLinearImpulse(Vec2(x * k, y * k), this.core.getWorldCenter(), true);
  }
}

const GROUND_GRIP = 0.2;
const LIMP = 0.45;           // how much of its drive a ground body keeps with nothing in the tank

// Deterministic 0..1 from two integers: the server and the browser's prediction must roll the same spread.
export function hash01(a, b) {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

// True when a body is touching the map or anything else that does not move when pushed (platforms, spinners).
export function touchesSolid(body) {
  for (let ce = body.getContactList(); ce; ce = ce.next) {
    if (!ce.other.isDynamic() && ce.contact.isTouching() && ce.contact.isEnabled() && !ce.contact.getFixtureA().isSensor() && !ce.contact.getFixtureB().isSensor()) return true;
  }
  return false;
}

export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Standard melee behaviour: the weapon body hangs off the core on a revolute joint and swings towards the
// cursor. Holding the weapon's button swings harder and costs energy; a powered swing is also damped less
// (`follow`), so it carries on through the cursor instead of braking just before it reaches the target.
const STEADY_LEAD = 0.04;   // rad the target leads a steadied gun by: sets how slowly it creeps

export function swingTowardsAim(part, body, { kp, kd, torque, power = 2.4, cost = 14, follow = 0.35 }) {
  const powered = part.held() && part.drain(cost);
  part.trackAngle(body, part.aimAngle(), kp, powered ? kd * follow : kd, powered ? torque * power : torque);
  return powered;
}
