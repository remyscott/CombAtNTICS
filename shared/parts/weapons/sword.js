// Sword: a free-spinning blade on a pin at the core, like the original game's.
// You do not point it; you spin it. Clockwise / counter-clockwise keys apply torque to the blade, and the brake
// locks it up hard (huge angular damping), which is how you stop a swing on a target or catch a parry.
// Damage comes from the physics: the impulse of each hit times the blade's multiplier, minus a little, so a fast
// spin with the tip hurts and a resting blade does nothing.
//
// The blade is ONE convex polygon and the renderer draws exactly that polygon, so what you see is the hitbox.
//
// The variants (bigSword below, greatsword.js) are this class with another blade kind and other
// numbers. The mods (meta.mods, any number at once; every variant takes those that work on it):
//   counterweight  torque and blade drag both up by COUNTER: about the same top speed, reached much sooner
//   doubleBlade    the blade kind's double (bladeKind below): a second blade opposite the first, DOUBLE_DRAG drag
//   serrated       a damaging hit leaves the victim bleeding BLEED points over 3 s. Server only: the timers live
//                  in this part on the server (this.bleed), never in this.v, and are not predicted
//   hotEdge        while the boost key is held a hit also deals HOT_FRAC of itself as energy damage
//   clutch         with the boost key held, a BRAKE press while the blade spins fast lets go of it: the pin's joint
//                  is dropped and the blade itself flies off along its tangent, spinning, for CLUTCH_TIME, then
//                  is back on the pin. Predicted (v[0] says it is away; the joint follows v every tick)
//   energized      a damaging hit on an enemy mech spends EDGE_COST energy and goes off as a small blast at the point
//                  of the hit (the wielder is spared). No energy, no blast. Server only, like serrated
//   parry          a BRAKE press opens a short window (v[1], cooldown v[2]) in which a round about to hit the
//                  blade is mirrored off it and becomes the parrier's, and a blade that hits it is spun back the
//                  way it came (server only, like the shield's deflections)
// and the ones of a single blade or branch (each variant's meta.mods adds its own to MODS):
//   longBlade      (sword) the blade kind's long version ('swordLong'): LONG_BLADE times the length, drawn and hit alike
//   heavyTip       (bigSword, greatsword) a damaging hit shoves what it hit HEAVY_TIP harder (shoveMore). Server only
//   cleaver        (greatsword, meteorBlade) a hit does not slow the spin (keepSpin). Predicted: v remembers the spin
// Hits reach the part through its kind's hooks: `dealt` (shared/sim/sim.js, after contact damage) and `hit`.
import { Vec2, RevoluteJoint, AABB } from 'planck';
import { defineKind, poly } from '../../kinds.js';
import { BTN, DT, sec } from '../../constants.js';
import { Part, angleDiff } from '../part.js';

// Local origin is the pivot (the core's centre); the blade starts clear of the core and points along +x.
// Same proportions as the original: 2.25 m long, 0.44 m wide, 0.8 m out from the pivot.
const PTS = [[0.8, -0.22], [2.85, -0.22], [3.05, 0], [2.85, 0.22], [0.8, 0.22]];

// The Long Blade mod's: the same blade drawn out along its length from where it starts. The point reaches LONG_REACH.
const LONG_BLADE = 1.2;
const LONG_PTS = PTS.map(([x, y]) => [0.8 + (x - 0.8) * LONG_BLADE, y]), REACH = PTS[2][0], LONG_REACH = LONG_PTS[2][0];

// The part a blade entity belongs to (the kinds' hooks get the entity).
const partOf = (ent) => ent.mech?.parts.find((p) => p.ent === ent) || null;
export const BLADE_HOOKS = {
  dealt(sim, ent, victim, amount, x, y) { partOf(ent)?.dealt(victim, amount, x, y); },
  hit(sim, ent, other) { if (other) partOf(ent)?.struck(other); },
};

// A blade kind, and its double for the Double Blade mod (`name` + '2'): the same shapes again turned half a turn
// about the pivot, so the pair balances. With twice the blade behind every blow, each edge's multiplier is cut
// to DOUBLE_DMG so a hit lands about as hard as a single blade's: the double gets its hits twice as often.
// Cleave: the share of a blade's blow that lands on the enemy's core when it strikes a weapon or module of theirs
// (shared/sim/sim.js _contactDamage). Before it, an enemy gun held out was a shield that deleted the blade's damage.
export const CLEAVE = 0.75;
export const DOUBLE_DMG = 0.7;
// A kind may carry a `look` (shapes drawn instead of its physics shapes, see shared/kinds.js); the double turns it too.
export function bladeKind(name, def) {
  defineKind(name, { cleave: CLEAVE, ...def, ...BLADE_HOOKS });
  const soft = (s) => (s.dmg ? { ...s, dmg: s.dmg * DOUBLE_DMG } : s);
  const turn = (s) => (s.t === 'circle' ? { ...s, x: -(s.x || 0), y: -(s.y || 0) } : { ...s, pts: s.pts.map(([x, y]) => [-x, -y]) });
  const look = def.look ? { look: [...def.look, ...def.look.map(turn)] } : {};
  // Hand-made mastery fittings (shared/masterylook.js) go on both blades.
  if (Array.isArray(def.mastery?.fittings)) look.mastery = { ...def.mastery, fittings: [...def.mastery.fittings, ...def.mastery.fittings.map(turn)] };
  defineKind(name + '2', { cleave: CLEAVE, ...def, ...BLADE_HOOKS, ...look, shapes: [...def.shapes.map(soft), ...def.shapes.map(soft).map(turn)] });
}

const SWORD = {
  // Friction is lower than the original's 1 so a blade dragged along the floor does not anchor ground bodies.
  cat: 'part', bullet: true, density: 0.8, friction: 0.4, restitution: 0,
  shapes: [poly(PTS, { dmg: 5.2, min: 1.5 })],   // original formula; multiplier retuned for the heavier cores
  finish: { metal: 'steel', detail: 'blade', rust: 0.1 },
};
bladeKind('sword', SWORD);

// (`of`: the kind it is a version of, for what looks a blade up by its weapon's kind: scene.js energizedEdge.)
bladeKind('swordLong', { ...SWORD, of: 'sword', shapes: [poly(LONG_PTS, { dmg: 5.2, min: 1.5 })] });

const BRAKE_DAMPING = 300;  // the original's "slow" damping
const BRAKE_TORQUE = 600;   // cap on the extra counter-torque that stops the blade relative to the core
export const MAX_SPIN = 26;        // rad/s; beyond this the tip outruns collision detection
const STEER_HOLD = 0.05;    // swordAim 'mouse': rad from the cursor at which the blade is held braked
const STEER_LEAD = 3;       // ...and ticks ahead of arriving that the brake goes on

// Mods.
const COUNTER = 1.45;                     // Counterweight: torque and drag times this
const DOUBLE_DRAG = 2;                    // Double Blade: two blades in the air (balanced, so it loses nothing else)
const BLEED = 6, BLEED_CAP = 12, BLEED_EVERY = sec(0.5);   // Serrated: points per hit, most pending, one point this often
const HOT_FRAC = 0.4, HOT_MAX = 12;       // Hot Edge: energy damage as a share of the hit, and its cap
const EDGE_COST = 12, EDGE_MIN = 3, EDGE_R = 2.2, EDGE_DMG = 14, EDGE_PUSH = 5;   // Energized Edge: energy per blast; least hit that sets it off; the blast
const CLUTCH_MIN = 6, CLUTCH_TIME = sec(2);   // Clutch: rad/s the blade must spin to be let go; time away
const PARRY_TIME = sec(0.3), PARRY_COOLDOWN = sec(0.8), PARRY_BOUNCE = 0.9, PARRY_SWEEP = 2.5;
const HEAVY_TIP = 0.5;                    // Heavy Tip: the extra shove of a hit, as a share of the hit's own
const KEEP_MIN = 3, KEEP_TICKS = 5, KEEP_GIVE = 0.25;   // Cleaver: rad/s the blade must turn at; ticks of one contact it is kept turning; see meets()
// What every blade on a pin defines; the variants add their own.
export const MODS = [
  { id: 'counterweight', name: 'Counterweight', cost: 1, desc: `Spin torque x${COUNTER} for the same energy, so the blade reaches speed sooner. Top speed is about the same.` },
  { id: 'doubleBlade', name: 'Double Blade', cost: 2, desc: 'Adds a second blade opposite the first: twice the hits per turn, each about as hard as before. It takes 3 to 5 times as long to reach speed.' },
  { id: 'serrated', name: 'Serrated Edge', cost: 1, desc: `Each hit makes the target bleed for ${BLEED} more damage over ${BLEED * BLEED_EVERY / 60} s.` },
  { id: 'energized', name: 'Energized Edge', cost: 2, desc: `Each hit on an enemy mech costs ${EDGE_COST} energy and explodes for up to ${EDGE_DMG} blast damage in a ${EDGE_R} m radius. Does not hurt you.` },
  { id: 'hotEdge', name: 'Hot Edge', cost: 1, desc: `While you hold Boost, each hit adds ${Math.round(HOT_FRAC * 100)}% of its damage as energy damage, up to ${HOT_MAX}.` },
  { id: 'clutch', name: 'Clutch', cost: 2, desc: `Hold Boost and press brake while the blade spins above ${CLUTCH_MIN} rad/s to throw it off the pin. It returns after ${CLUTCH_TIME / 60} s.` },
  { id: 'parry', name: 'Parry', cost: 2, desc: `Tap brake to parry for ${PARRY_TIME / 60} s (${PARRY_COOLDOWN / 60} s cooldown): rounds hitting the blade return to the shooter and enemy blades are spun back.` },
];

const LONG_BLADE_MOD = { id: 'longBlade', name: 'Long Blade', cost: 1, desc: `Blade ${Math.round((LONG_BLADE - 1) * 100)}% longer: it reaches ${LONG_REACH.toFixed(1)} m instead of ${REACH.toFixed(0)}. It takes about 50% longer to reach speed.` };
const HEAVY_TIP_MOD = { id: 'heavyTip', name: 'Heavy Tip', cost: 1, desc: `Hits shove the target ${Math.round(HEAVY_TIP * 100)}% harder. Damage stays the same.` };
export const CLEAVER_MOD = { id: 'cleaver', name: 'Cleaver', cost: 2, desc: 'Hitting a mech or a crate does not slow the spin. Walls, other blades and targets pinned in place still do.' };

export class Sword extends Part {
  static meta = {
    id: 'sword', slot: 'weapon', name: 'Sword', range: 3, cost: 1, kind: 'sword',
    // Air drag on the blade, torque = drag x spin^2. It is what makes speed cost energy to hold: the spin a
    // full battery can sustain is sqrt(torque / drag), about 11 rad/s at the rated 25/s on a hover.
    drag: 0.12,
    desc: '3 m blade you spin with the spin keys; brake stops it. Damage rises with spin speed. Spinning costs up to 25 energy a second.',
    tags: ['melee'],
    // 1.8 N·m of spin torque per energy/s: the rated 25/s gives 45 N·m (the heavier blade spins up like the
    // original's did on 30) and outruns the reactor's regeneration, so spinning is a real expense. Braking is free.
    power: { label: 'Spin', unit: 'N·m of torque', k: 1.8, rated: 25 },
    mods: [...MODS, LONG_BLADE_MOD],
  };

  build() {
    const p = this.core.getPosition();
    const double = this.has('doubleBlade') || !!this.meta.twin;   // a twin blade is always double
    const long = this.has('longBlade'), kind = this.meta.kind + (long ? 'Long' : '');
    this.room = this.meta.range + 0.2 + (long ? LONG_REACH - REACH : 0);   // metres clear of the map the blade wants to start in
    // A second sword starts on the other side so the two do not spawn overlapped.
    this.ent = this.spawn(double ? kind + '2' : kind, { x: p.x, y: p.y, angle: this.freeAngle(this.index ? Math.PI : 0, this.room) });
    this.pin = this.joint(new RevoluteJoint({}, this.core, this.ent.body, Vec2(p.x, p.y)));
    this.floats = !!this.mech.body.meta.floats;
    this.tune(double);
  }

  // Torque and drag multipliers from the mods (exactly 1 without them), and the predicted state they need:
  // v = [ticks the blade is away (clutch), parry window ticks, parry cooldown ticks], then from this.keep (cleaver)
  // [the spin it went into the last tick with, ticks of the present contact it has been kept turning].
  tune(double) {
    const cw = this.has('counterweight') ? COUNTER : 1;
    this.torqueK = cw;
    this.drag = this.meta.drag * cw * (double ? DOUBLE_DRAG : 1);
    this.v = this.has('clutch') || this.has('parry') ? [0, 0, 0] : [];
    this.keep = this.v.length;
    if (this.has('cleaver')) this.v.push(0, 0);
  }

  step() {
    const body = this.ent.body;
    // Its spin before this tick's collisions, for a parrying blade that throws it back (server only).
    if (this.sim.auth) this.pre = body.getAngularVelocity() - this.core.getAngularVelocity();
    if (this.bleed?.size) this.stepBleed();
    const cleaver = this.has('cleaver') && this.mech.netFlags == null;
    if (this.v.length && this.stepMods(body)) { if (cleaver) this.v[this.keep] = 0; return; }
    if (cleaver) this.keepSpin(body);
    // The sword has its own keys; the fire keys belong to guns.
    let cw = this.down(BTN.SPIN_CW), ccw = this.down(BTN.SPIN_CCW);
    let brake = this.down(BTN.BRAKE) || (cw && ccw);
    // A variant may take the keys over for a tick (the katana's techniques): `lock` holds the blade braked,
    // `drive` (+1 / -1) spins it that way at `driveK` times the torque.
    // `sweeping`: the variant is carrying the blade round itself this tick; nothing here drives, drags or brakes it.
    if (this.sweeping) { body.setAngularDamping(0); return; }
    if (this.lock) { cw = ccw = false; brake = true; } else if (this.drive) { cw = this.drive > 0; ccw = !cw; brake = false; }
    // Build option swordAim = 'mouse': while the weapon's fire button is held (and no spin key or brake is), the
    // blade is spun to the cursor and held there. The spin keys and brake still win.
    if (!cw && !ccw && !brake && this.held() && this.config('swordAim') === 'mouse') ({ cw, ccw, brake } = this.steer(body));
    body.setAngularDamping(brake ? BRAKE_DAMPING : 0);
    const w0 = body.getAngularVelocity();
    if (!brake) body.applyTorque(-this.drag * w0 * Math.abs(w0), true);
    if (brake) {
      // Damping alone leaves the blade orbiting for ~20 ticks (the joint keeps its momentum alive), so also
      // cancel its spin relative to the core within a few ticks. getInertia() is about the pivot (body origin).
      const rel = body.getAngularVelocity() - this.core.getAngularVelocity();
      const t = -body.getInertia() * rel / DT * 1.5;
      body.applyTorque(Math.max(-BRAKE_TORQUE, Math.min(BRAKE_TORQUE, t)), true);
    }
    if (!brake && cw !== ccw) {
      const w = body.getAngularVelocity();
      const dir = cw ? 1 : -1;
      // Driving the blade into the floor or a wall would lever the whole mech along (rowing, pole-vaulting),
      // so against something solid it only gets a fifth of the torque, and draws a fifth of the energy.
      const grip = this.pushesIntoSolid(body, this.core.getPosition(), dir) ? 0.2 : 1;
      if (w * dir < MAX_SPIN) body.applyTorque(dir * this.power(grip) * this.torqueK * (this.drive ? this.driveK || 1 : 1), true);
      if (Math.abs(w) > MAX_SPIN * 0.6 && this.sim.tick % 9 === 0) this.fx('swing');
    }
    if (Math.abs(body.getAngularVelocity()) > MAX_SPIN) body.setAngularVelocity(Math.sign(body.getAngularVelocity()) * MAX_SPIN);
    if (cleaver) this.v[this.keep] = brake ? 0 : this.turning(body);
  }

  // Sets the blade turning at `w` rad/s about its pin, all of it: its centre of mass is metres out from the pin, so
  // the spin alone would be eaten by the joint at once (about four fifths of it) unless the centre moves with it.
  spin(w) {
    const body = this.ent.body, p = this.core.getPosition(), c = body.getWorldCenter(), v = this.core.getLinearVelocity();
    body.setAngularVelocity(w);
    body.setLinearVelocity(Vec2(v.x - w * (c.y - p.y), v.y + w * (c.x - p.x)));
    body.setAwake(true);
  }

  // Steering to the cursor: which key a pilot would press this tick to bring the blade round to the aim and stop
  // it there. The brake stops the blade within a tick or two, so it goes on once the blade is about to arrive.
  steer(body) {
    const err = angleDiff(this.aimAngle(), body.getAngle());
    const rel = body.getAngularVelocity() - this.core.getAngularVelocity();
    const dir = Math.sign(err) || 1;
    if (Math.abs(err) < STEER_HOLD || (rel * dir > 0 && Math.abs(err) <= Math.abs(rel) * DT * STEER_LEAD)) return { cw: false, ccw: false, brake: true };
    return { cw: dir > 0, ccw: dir < 0, brake: false };
  }

  // ---- mods ----

  // Cleaver, before the blade is driven: what the last tick's hit took off the spin is put back, never more than it had
  // going in. It goes by the contact itself, not the damage, so the browser's prediction does the same. The hit is
  // still solved in full (the blade shoves what it meets along, it never passes through), and only while what it met
  // gives way, KEEP_TICKS of one contact at most: long enough to throw a mech clear. One that cannot give way (held
  // against a wall or the floor) stops the blade as ever, and so do the map and other blades.
  keepSpin(body) {
    const v = this.v, k = this.keep, w = v[k], met = this.meets(body, w);
    if (!met) { v[k + 1] = 0; return; }
    if (met < 0 || Math.abs(w) < KEEP_MIN || v[k + 1] >= KEEP_TICKS || this.pushesIntoSolid(body, this.core.getPosition(), Math.sign(w))) return;
    v[k + 1]++;
    if (this.turning(body) * Math.sign(w) < Math.abs(w)) this.spin(w);
  }

  // What the blade, going in at `w` rad/s, is touching of what it cuts (a piece of another mech that is no blade, or a
  // thing that breaks): 0 nothing, 1 all of it gives way (now moves at KEEP_GIVE of the edge's speed or more, its way),
  // -1 something does not.
  meets(body, w) {
    const p = this.core.getPosition(), u = this.core.getLinearVelocity();
    let met = 0;
    for (let ce = body.getContactList(); ce; ce = ce.next) {
      const ent = ce.other.getUserData(), c = ce.contact;
      if (!ent || !ce.other.isDynamic() || ent.mech === this.mech || ent.kind.cleave || ent.kind.cat === 'proj' || !(ent.mech || ent.hp != null)) continue;
      if (!c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
      const wm = c.getWorldManifold(null), q = wm && wm.pointCount ? wm.points[0] : ce.other.getWorldCenter();
      const rx = q.x - p.x, ry = q.y - p.y, o = ce.other.getLinearVelocityFromWorldPoint(q);
      if (((o.y - u.y) * rx - (o.x - u.x) * ry) * Math.sign(w) < KEEP_GIVE * Math.abs(w) * (rx * rx + ry * ry)) return -1;
      met = 1;
    }
    return met;
  }

  // How fast the blade really goes round its pin, in rad/s: its angular momentum about the pin over its inertia. (Just
  // after a blow its angular velocity alone is no guide: the pin has yet to bring it and its centre's motion together.)
  turning(body) {
    const p = this.core.getPosition(), u = this.core.getLinearVelocity(), c = body.getWorldCenter(), v = body.getLinearVelocity(), l = body.getLocalCenter();
    const m = body.getMass(), I = body.getInertia(), Ic = I - m * (l.x * l.x + l.y * l.y);   // getInertia() is about the pin
    return (Ic * body.getAngularVelocity() + m * ((c.x - p.x) * (v.y - u.y) - (c.y - p.y) * (v.x - u.x))) / I;
  }

  // Server only, from `dealt`: gives what this blade just hit `extra` more of the impulse the hit gave it, at the same
  // point and along the same line (the contact's normal; failing that, from the blade's middle to its own).
  shoveMore(victim, extra, x, y) {
    const a = this.ent, b = victim.body, sim = this.sim;
    const imp = (sim._impacts.get(a.id * 65536 + victim.id) || sim._impacts.get(victim.id * 65536 + a.id))?.imp;
    if (!imp || !b.isDynamic()) return;
    const p = a.body.getWorldCenter(), q = b.getWorldCenter(), d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    let nx = (q.x - p.x) / d, ny = (q.y - p.y) / d, best = Infinity;
    for (let ce = a.body.getContactList(); ce; ce = ce.next) {
      if (ce.other !== b || !ce.contact.isTouching()) continue;
      const wm = ce.contact.getWorldManifold(null);
      if (!wm || !wm.pointCount) continue;
      const off = Math.hypot(wm.points[0].x - x, wm.points[0].y - y), s = ce.contact.getFixtureA().getBody() === b ? -1 : 1;   // the normal points from A to B
      if (off < best) { best = off; nx = wm.normal.x * s; ny = wm.normal.y * s; }
    }
    b.applyLinearImpulse(Vec2(nx * imp * extra, ny * imp * extra), Vec2(x, y), true);
  }

  // Clutch and parry, before the blade is driven. Returns true while the blade is away (nothing to drive).
  stepMods(body) {
    const v = this.v, core = this.core;
    if (this.has('clutch')) {
      if (this.mech.netFlags != null) {
        // Another player's mech in the browser: its keys and vars are not known here, so go by where the server
        // put the blade (away from the pin = let go).
        const p = body.getPosition(), c = core.getPosition();
        const away = Math.hypot(p.x - c.x, p.y - c.y) > 0.3 * this.mech.scale;
        this.setPinned(!away);
        return away;
      }
      if (v[0] > 0) {
        v[0]--;
        if (v[0] > 0) { this.setPinned(false); return true; }
        // Back on the pin, pointing somewhere the map is not.
        body.setTransform(core.getPosition(), this.freeAngle(body.getAngle(), this.room));
        body.setLinearVelocity(core.getLinearVelocity());
        body.setAngularVelocity(core.getAngularVelocity());
        this.setPinned(true);
      } else {
        this.setPinned(true);
        const rel = body.getAngularVelocity() - core.getAngularVelocity();
        if (this.mech.over && this.justDown(BTN.BRAKE) && Math.abs(rel) >= CLUTCH_MIN) {
          v[0] = CLUTCH_TIME;
          this.setPinned(false);
          body.setAngularDamping(0);
          const p = body.getWorldCenter();
          this.fx('swing', { x: p.x, y: p.y });
          return true;
        }
      }
    }
    if (this.has('parry')) {
      if (v[2] > 0) v[2]--;
      if (v[1] > 0) v[1] = this.down(BTN.BRAKE) ? v[1] - 1 : 0;
      if (this.justDown(BTN.BRAKE) && v[2] === 0) { v[1] = PARRY_TIME; v[2] = PARRY_COOLDOWN; }
      if (v[1] > 0 && this.sim.auth) this.parryRounds(body);
    }
    return false;
  }

  // The blade on its pin or not. The joint follows the state every tick, so prediction (which restores this.v
  // and the bodies, not joints) always agrees with it. Both anchors are the bodies' origins: the pivot.
  setPinned(on) {
    if (on && !this.pin) this.pin = this.sim.world.createJoint(new RevoluteJoint({ localAnchorA: Vec2(0, 0), localAnchorB: Vec2(0, 0) }, this.core, this.ent.body));
    else if (!on && this.pin) { this.sim.world.destroyJoint(this.pin); this.pin = null; }
  }

  // True while the Clutch has the blade away from the pin.
  away() { return !this.pin; }

  // Parry, server only: every enemy round that would reach the blade within this tick is mirrored off the face it
  // would hit, and is now this mech's round (its owner and collision group change, so it can hit its shooter).
  parryRounds(body) {
    const sim = this.sim, mech = this.mech;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let f = body.getFixtureList(); f; f = f.getNext()) {
      const bb = f.getAABB(0);
      x0 = Math.min(x0, bb.lowerBound.x); y0 = Math.min(y0, bb.lowerBound.y); x1 = Math.max(x1, bb.upperBound.x); y1 = Math.max(y1, bb.upperBound.y);
    }
    const found = new Set();
    sim.world.queryAABB(new AABB(Vec2(x0 - PARRY_SWEEP, y0 - PARRY_SWEEP), Vec2(x1 + PARRY_SWEEP, y1 + PARRY_SWEEP)), (fixture) => {
      const rb = fixture.getBody(), ent = rb.getUserData();
      if (ent && !ent.gone && ent.kind.cat === 'proj' && rb.isDynamic() && ent.owner !== mech.pid) found.add(rb);
      return true;
    });
    for (const rb of found) {
      const ent = rb.getUserData(), p = rb.getPosition(), v = rb.getLinearVelocity(), bv = body.getLinearVelocityFromWorldPoint(p);
      const rx = v.x - bv.x, ry = v.y - bv.y, sp = Math.hypot(rx, ry);
      if (sp < 1) continue;
      const bb = rb.getFixtureList().getAABB(0), half = Math.max(bb.upperBound.x - bb.lowerBound.x, bb.upperBound.y - bb.lowerBound.y) / 2;
      const reach = sp * DT * 1.25 + half, p2 = Vec2(p.x + (rx / sp) * reach, p.y + (ry / sp) * reach);
      let best = null;
      for (let f = body.getFixtureList(); f; f = f.getNext()) {
        const out = {};
        if (f.rayCast(out, { p1: p, p2, maxFraction: 1 }, 0) && (!best || out.fraction < best.fraction)) best = { fraction: out.fraction, nx: out.normal.x, ny: out.normal.y };
      }
      if (!best) continue;
      const closing = -(rx * best.nx + ry * best.ny);
      if (closing <= 0) continue;
      const hx = p.x + (p2.x - p.x) * best.fraction, hy = p.y + (p2.y - p.y) * best.fraction;
      const k = (1 + PARRY_BOUNCE) * closing, ox = rx + best.nx * k, oy = ry + best.ny * k;
      rb.setTransform(Vec2(hx + best.nx * (half + 0.05), hy + best.ny * (half + 0.05)), Math.atan2(oy, ox));
      rb.setLinearVelocity(Vec2(bv.x + ox, bv.y + oy));
      rb.setAngularVelocity(0);
      ent.owner = mech.pid; ent.ownerTick = sim.tick;
      if (ent.data) ent.data.through = undefined;
      for (let f = rb.getFixtureList(); f; f = f.getNext()) f.setFilterGroupIndex(mech.group);
      sim.mark(ent, hx, hy);   // the browser draws the round to the exact point it turned at
      sim.emit({ t: 'clang', x: hx, y: hy, f: 40, pid: this.pid, late: 1 });
    }
  }

  // Server only (the kind's begin-contact hook): something touched the blade. Inside a parry window an enemy
  // blade is thrown back: its spin about its own pin is reversed (most of it kept); anything else of theirs
  // is shoved away from this mech.
  struck(other) {
    if (!this.has('parry') || !(this.v[1] > 0) || !other.mech || other.mech === this.mech || other.kind.vital || other.kind.hull) return;
    const ob = other.body, theirs = other.mech.parts.find((p) => p.ent === other && p.pin);
    if (theirs) {
      const cw = theirs.core.getAngularVelocity(), rel = theirs.pre ?? ob.getAngularVelocity() - cw;
      if (Math.abs(rel) < 1) return;
      ob.setAngularVelocity(cw - rel * PARRY_BOUNCE);
    } else {
      const c = this.core.getPosition(), p = ob.getWorldCenter();
      let dx = p.x - c.x, dy = p.y - c.y;
      const d = Math.hypot(dx, dy) || 1, m = ob.getMass() * 8;
      ob.applyLinearImpulse(Vec2((dx / d) * m, (dy / d) * m), p, true);
    }
    const p = ob.getWorldCenter();
    this.sim.emit({ t: 'clang', x: p.x, y: p.y, f: 40, pid: this.pid, by: other.mech.pid });
  }

  // Server only (the kind's `dealt` hook, from Sim._resolve): this blade's contact just did `amount` to `victim`.
  dealt(victim, amount, x, y) {
    const vm = victim.mech;
    if (this.has('heavyTip')) this.shoveMore(victim, HEAVY_TIP, x, y);
    if (this.has('hotEdge') && this.mech.over) { this.sim.elem = 'fire'; this.sim.damage(vm ? vm.core : victim, Math.min(HOT_MAX, amount * HOT_FRAC), this.pid, 'energy', x, y); this.sim.elem = null; }
    if (!vm || vm === this.mech || !vm.alive) return;
    if (this.has('serrated')) {
      this.bleed ??= new Map();
      const b = this.bleed.get(vm);
      if (b) b.left = Math.min(BLEED_CAP, b.left + BLEED);
      else this.bleed.set(vm, { left: BLEED, t: BLEED_EVERY });
    }
    if (this.has('energized') && amount >= EDGE_MIN && this.spend(EDGE_COST)) this.sim.explode(x, y, EDGE_R, EDGE_DMG, EDGE_PUSH, this.pid, 'blast', this.mech);
  }

  // Serrated Edge, server only: a point of damage every BLEED_EVERY to each victim until its bleed runs out.
  stepBleed() {
    for (const [vm, b] of this.bleed) {
      if (!vm.alive) { this.bleed.delete(vm); continue; }
      if (--b.t > 0) continue;
      b.t = BLEED_EVERY;
      const d = Math.min(1, b.left);
      b.left -= d;
      this.sim.damage(vm.core, d, this.pid, 'kinetic');
      if (b.left <= 0) this.bleed.delete(vm);
    }
  }
}

// The original's SwordBig: same length, a much broader and heavier blade.
bladeKind('bigSword', {
  cat: 'part', bullet: true, density: 1.2, friction: 0.4, restitution: 0,
  shapes: [poly([[0.8, -0.36], [2.75, -0.36], [3.05, 0], [2.75, 0.36], [0.8, 0.36]], { dmg: 6.5, min: 2 })],
  finish: { metal: 'tungsten', detail: 'blade', rust: 0.15 },
});

export class BigSword extends Sword {
  static meta = {
    ...Sword.meta, id: 'bigSword', parent: 'sword', cost: 2, name: 'Big Sword', kind: 'bigSword',
    desc: 'Wider, heavier 3 m blade (over twice the mass) that hits harder at the same speed. Slower to spin up; costs up to 32 energy a second.',
    power: { ...Sword.meta.power, k: 3.0, rated: 32 },
    drag: 0.22,
    mods: [...MODS, HEAVY_TIP_MOD],
  };
}
