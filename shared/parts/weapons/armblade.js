// Arm Blade: a short sword held out on a jointed arm, a Sword-tree upgrade. Where the sword is a blade on a single
// pin that you spin, this one has a shoulder at the core, an elbow and a wrist, and the hand goes where you point:
//   aim         the hand follows the cursor and the blade points at it. How far the arm reaches is how far the cursor
//               is from the core: within NEAR metres the blade is pulled in tight against the body, from FAR out the
//               arm is at full stretch, and in between it reaches out in proportion. Swinging the cursor round
//               swings the whole arm from the shoulder; the blade's damage is the impulse of what it hits, as ever,
//               so a fast sweep with the arm out hurts and a blade held still does nothing.
//   fire        (hold) a power stroke: the arm's joints drive STROKE times as hard and the shoulder may swing
//               STROKE_SPEED times as fast, for STROKE_ENERGY energy a second. Without it the arm costs nothing to move
//               and still cuts, but a stroke's hit lands about two thirds harder (a clean hit ~15 against ~25).
//   spin keys   whip the blade round at the wrist, on the sword's energy draw (meta.power): a short, fast spin at
//               the end of the arm. Let go and the wrist brings the blade back to point at the cursor.
//   brake       guard: the blade is turned flat across the front, at right angles to the aim and GUARD_OUT metres
//               out, with its middle on the aim line, and held there stiffly (GUARD_HOLD times the drive). A shield
//               you can turn to face anything, but it is not cutting while it is held still.
// The elbow bends to one side of the aim, above it whichever way the mech faces (below, it would scrape the floor on
// a mech that stands), and swaps over (with some slack, so it does not flutter) when the aim passes the vertical by
// more than FLIP of its length. A second Arm Blade on the other mount is the mirror image: its elbow below. On a
// mech that stands, a shoulder swing the long way round goes over the top rather than through the floor.
//
// How the arm is driven. The three joints are plain revolute joints; nothing pushes on them. Each joint has its own
// angle controller, and its output is applied as the forces that would turn everything beyond that joint rigidly
// about it at the wanted angular acceleration (rotateAbout below): the shoulder turns the whole arm, the elbow the
// forearm and the blade, the wrist the blade alone. Driven that way the three controllers do not fight one
// another (each sees only its own joint's angle change), however light the arm is next to the blade, and none of it
// is a torque on the core, the way every other weapon in the game aims (Part.trackAngle). The shoulder is
// controlled in world angle, the elbow and wrist relative to the segment before them, so a swing from the shoulder
// carries the blade round with it. The centripetal pull of the turning pieces is supplied the same way
// (centripetal below), so a fast swing does not haul a light core about. Each joint's drive is capped in torque, and
// cut to a fifth (GROUND_GRIP) while it would turn the arm into the map, so it cannot be used to row along the floor
// or vault. The arm is weightless to its own drives: its weight is lifted off each piece and put on the core
// instead, so the mech still carries it.
//
// The arm segments are noProj mech parts that deal no damage and are neither vital nor hull, like a gun's barrel:
// rounds pass through them and a blade that strikes one cleaves through to the core as it would on any weapon.
// The blade is a blade kind (sword.js bladeKind), so the Sword's mods that make sense on it work as on the sword.
//
// Predicted state (this.v): after the parry window and cooldown when Parry is fitted, which side the elbow bends to.
// Everything else is in the bodies. Another player's mech in the browser is not driven at all (their aim distance
// and keys are not sent); its pose arrives with the server's snapshots.
import { Vec2, RevoluteJoint } from 'planck';
import { defineKind, poly, box, circle } from '../../kinds.js';
import { BTN } from '../../constants.js';
import { angleDiff } from '../part.js';
import { Sword, bladeKind, MAX_SPIN } from './sword.js';

// ---- the arm's measurements (metres, at normal size; a bigger mech's arm is scaled with it) ----
const UPPER = 0.95;           // shoulder to elbow
const FORE = 0.85;            // elbow to wrist
const REACH_MIN = 0.55;       // the hand's closest to the shoulder (blade pulled in tight: its tip about 2.5 m out)
const REACH_MAX = 1.74;       // the hand's furthest, just short of a straight arm (tip about 3.7 m out)
const NEAR = 1.6, FAR = 4.6;  // cursor this close or closer: arm tucked in; this far or further: full stretch
const FLIP = 0.3;             // the elbow swaps sides once the aim is this share of its length past the vertical
const GUARD_OUT = 0.95;       // guard: the blade's middle this far out along the aim...
const GUARD_MID = 1.05;       // ...and that middle is this far from the hand along the blade
const GUARD_LIFT = 0.6;       // on a mech that stands, a guard held upright is raised this far along itself, so its
                              // lower end clears the floor (where its drives would lose their grip and give way)

// ---- the drives ----
// Each joint's controller asks for a speed towards its target, WN rad/s for every radian still to go, but never more
// than it can stop from in the distance left at BRAKE_SHARE of its torque (so a swing arrives without overshooting,
// however hard it was driven), and then accelerates towards that speed within its torque. It works in angular
// acceleration, so it behaves the same whatever the arm carries: the torque caps are what make a heavy,
// outstretched arm slower to swing than a tucked one. (The shoulder turns ~3.5 kg·m² at full stretch, ~1 tucked in.)
const WN = 14;                // rad/s per rad of error: about a tenth of a second to settle the last bit
const KV = 20;                // rad/s² per rad/s short of the wanted speed: three ticks to take it up
const BRAKE_SHARE = 0.7;      // share of the torque the stopping distance is planned on (the rest is margin)
const BRAKE_K = 2.5;          // slowing a joint down may take this many times its torque (stopping is the easy part)
const SHOULDER_TQ = 75;       // N·m: most the shoulder turns the whole arm with
const ELBOW_TQ = 65;          // N·m: the elbow, the forearm and blade
const WRIST_TQ = 25;          // N·m: the wrist holding the blade's angle
const SWING_MAX = 9;          // rad/s: fastest the shoulder swings (tip ~33 m/s at full stretch); 14.4 on a stroke
const STROKE = 2.4;           // fire held: the drives' torque times this, the swing's top speed times STROKE_SPEED...
const STROKE_SPEED = 1.6;
const STROKE_ENERGY = 14;     // ...for this much energy a second
const GUARD_HOLD = 10;        // guard: the drives' torque times this, free...
const GUARD_STIFF = 2.5;      // ...and their gains (WN and KV) times this, so a push is met at once and hard
                              // (their top speeds stay: raised as well, the stiff drives could whip the blade about)
const GUARD_ENERGY = 8;       // energy a second the guard costs while held; with none left it is no stiffer than the arm
const LOW = 0.3;              // below this share of a full battery the joints weaken, in proportion...
const LIMP = 0.25;            // ...down to this share of their torque on an empty one, and the arm's own weight
                              // is no longer all lifted off it, so it sags and gives way
const BEND_MAX = 8;           // rad/s: fastest the elbow and the wrist turn by themselves (a whip is faster)
const WHIP_MAX = 20;          // rad/s: most a whip turns the blade relative to the forearm
const DOWN_SLACK = 0.25;     // rad: in the guard, how far past straight down the blade's turn must go before it is sent over the top
const GROUND_GRIP = 0.2;      // share of the drive left while the arm presses on the map (Part.trackAngle's)
const FLING = 60;             // m/s: fastest any piece of the arm may move relative to the core (a power stroke at full
                              // stretch moves the blade's middle at about 40); a blow from another blade can do worse
const SWING_FX = 16;          // m/s at the blade's tip above which it whooshes (every 9 ticks, like the sword)

// For the reticle (public/js/crosshair.js): how far the hand reaches, and the cursor distances that set it.
export const ARM = { REACH_MIN, REACH_MAX, NEAR, FAR };
// The share of the joints' strength left at energy share f (0..1): all of it from LOW up, LIMP when empty.
export const armVigour = (f) => LIMP + (1 - LIMP) * Math.min(1, Math.max(0, f) / LOW);

// The arm. Each segment's origin is the joint it turns about (the upper arm's is the shoulder, the forearm's the
// elbow), so its length runs along +x from there. A ball at each joint and a small hand show where it bends.
const ARM_FINISH = { metal: 'dark', detail: 'plain', rust: 0.1 };
// (mastery: null: a mastery skin leaves the joint balls plain, gold on the top tier, rather than ringing each.)
const JOINT_FINISH = { metal: 'steel', detail: 'plain', rust: 0.05, mastery: null };
// armKinds(suffix, K): the two arm segments K times the size (the Titan Arm's are TITAN times).
function armKinds(suffix, K, density) {
  defineKind('armUpper' + suffix, {
    cat: 'part', noProj: true, density, friction: 0.3, restitution: 0, dmg: 0,
    shapes: [box(UPPER * K / 2, 0.1 * K, UPPER * K / 2, 0), circle(0.17 * K, 0, 0, { finish: JOINT_FINISH })],
    finish: ARM_FINISH,
    mastery: { fittings: false },   // the arm is not the weapon: only the blade wears fittings
  });
  defineKind('armFore' + suffix, {
    cat: 'part', noProj: true, density, friction: 0.3, restitution: 0, dmg: 0,
    shapes: [box(FORE * K / 2, 0.085 * K, FORE * K / 2, 0), circle(0.13 * K, 0, 0, { finish: JOINT_FINISH }), circle(0.1 * K, FORE * K, 0, { finish: JOINT_FINISH })],
    finish: ARM_FINISH,
    mastery: { fittings: false },
  });
}
armKinds('', 1, 0.7);

// The blade, its origin at the wrist: a grip in the hand, a crossguard, then 1.5 m of blade and the point. Shorter
// and about half the weight of the sword's (0.42 kg: the arm is the reach, and it has to be swung at the end of
// it); only the blade's polygon cuts.
const PTS = [[0.25, -0.2], [1.75, -0.2], [1.95, 0], [1.75, 0.2], [0.25, 0.2]];
bladeKind('armBlade', {
  cat: 'part', bullet: true, density: 0.6, friction: 0.4, restitution: 0,
  shapes: [poly(PTS, { dmg: 5.4, min: 1.5 }), box(0.04, 0.27, 0.2, 0, 0, { dmg: 0 }), box(0.08, 0.05, 0.08, 0, 0, { dmg: 0 })],
  finish: { metal: 'steel', detail: 'blade', rust: 0.08 },
});

// The Titan Arm (below): the same arm and blade TITAN times the size all over, the blade 2.6 m and heavier for its
// size (about 1.2 kg, nearly three times the Arm Blade's), driven by joints TITAN_TQ times as strong.
const TITAN = 1.35, TITAN_TQ = 4;
armKinds('Titan', TITAN, 0.8);
const sc = (pts) => pts.map(([x, y]) => [x * TITAN, y * TITAN]);
bladeKind('armBladeTitan', {
  cat: 'part', bullet: true, density: 0.85, friction: 0.4, restitution: 0,
  shapes: [poly(sc(PTS), { dmg: 6, min: 2 }), box(0.04 * TITAN, 0.27 * TITAN, 0.2 * TITAN, 0, 0, { dmg: 0 }), box(0.08 * TITAN, 0.05 * TITAN, 0.08 * TITAN, 0, 0, { dmg: 0 })],
  finish: { metal: 'dark', detail: 'blade', rust: 0.12 },
});

// The forces that turn `bodies` rigidly about point (px, py) at angular acceleration `alpha`: each body's share of
// the turn at its centre of mass, plus its own spin about that centre. With no other force on them, that is exactly
// how they move, so the joints between them carry none of it.
function rotateAbout(bodies, px, py, alpha) {
  for (const b of bodies) {
    const c = b.getWorldCenter(), m = b.getMass(), lc = b.getLocalCenter();
    const ic = b.getInertia() - m * (lc.x * lc.x + lc.y * lc.y);   // getInertia() is about the body's origin
    b.applyForce(Vec2(-(c.y - py) * m * alpha, (c.x - px) * m * alpha), c, true);
    b.applyTorque(ic * alpha, true);
  }
}
// The moment of inertia of `bodies` about (px, py), taken together.
function inertiaAbout(bodies, px, py) {
  let I = 0;
  for (const b of bodies) {
    const c = b.getWorldCenter(), m = b.getMass(), lc = b.getLocalCenter();
    I += b.getInertia() - m * (lc.x * lc.x + lc.y * lc.y) + m * ((c.x - px) ** 2 + (c.y - py) ** 2);
  }
  return I;
}
// The other half of moving the arm as a chain: the centripetal pull that keeps each piece going round its joint
// while the joints turn at their present speeds. Left to the joints, that pull would come out of the core (an arm
// swinging round at speed hauled a light hover about by metres), so it is given to each piece directly: with the
// shoulder's speed w1 about S, the forearm's w2 about E and the blade's w3 about W, each centre is accelerated
// inwards by its own body's w^2 times its distance from its joint, plus whatever its joint itself is doing.
function centripetal(bodies, pivots, ws) {
  let ax = 0, ay = 0;   // the acceleration of the current joint, carried down the chain
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i], P = pivots[i], w2 = ws[i] * ws[i], c = b.getWorldCenter(), m = b.getMass();
    b.applyForce(Vec2(m * (ax - w2 * (c.x - P.x)), m * (ay - w2 * (c.y - P.y))), c, true);
    const N = pivots[i + 1];
    if (N) { ax -= w2 * (N.x - P.x); ay -= w2 * (N.y - P.y); }
  }
}
// One joint's controller: the angular acceleration to apply for an angle error `err` and the joint's angular
// velocity `w`, within what `torque` can give `inertia`, never asking for more than `top` rad/s.
function drive(err, w, torque, inertia, top = Infinity, stiff = 1) {
  const cap = torque / inertia, e = Math.abs(err);
  const want = Math.sign(err) * Math.min(WN * stiff * e, Math.sqrt(2 * BRAKE_SHARE * cap * e), top);
  const a = KV * stiff * (want - w), lim = a * w < 0 ? cap * BRAKE_K : cap;
  return a > lim ? lim : a < -lim ? -lim : a;
}

const MODS = Sword.meta.mods.filter((m) => m.id !== 'clutch');   // the clutch throws a blade off a pin it has not got

export class ArmBlade extends Sword {
  static meta = {
    ...Sword.meta, id: 'armBlade', parent: 'sword', cost: 2, name: 'Arm Blade', kind: 'armBlade', range: 3.4,
    desc: 'A 2 m blade on a jointed arm whose hand follows the cursor: point close to pull it in tight, far to reach out to 3.7 m, and swing the cursor to swing the arm. Hold fire for a power stroke that hits about two thirds harder (14 energy a second). Spin keys whip the blade round at the wrist (up to 20 energy a second). Brake holds it flat across your front as a guard that pushes back hard while you have the energy for it (8 a second): it takes a heavy shove to move it, and it snaps back. Low on energy, the arm weakens and sags.',
    facts: 'reach 2.5–3.7 m · fire: power stroke, 14 energy/s · spin keys: whip · brake: guard, 8 energy/s',
    tags: ['melee'],
    arm: true,     // the hangar's list of controls: its fire key and brake are its own (public/js/ui/hangar.js)
    // The whip: 0.75 N·m per energy/s, 15 N·m at the rated 20/s, on a blade with a fifth of the sword's inertia about
    // its pivot (0.5 kg·m² about the wrist).
    // Drag holds a sustained whip near 15 rad/s.
    power: { label: 'Whip', unit: 'N·m of torque', k: 0.75, rated: 20 },
    drag: 0.065,
    mods: MODS,
  };

  build() {
    const p = this.core.getPosition();
    const double = this.has('doubleBlade');
    // Spawned straight out (a second arm on the other side), then drawn into its pose by the drives.
    const K = this.meta.armSize || 1, sfx = this.meta.armKinds || '', U1 = UPPER * K, U2 = FORE * K;
    const a = this.freeAngle(this.index ? Math.PI : 0, U1 + U2 + 2 * K), cx = Math.cos(a), cy = Math.sin(a);
    const at = (d) => ({ x: p.x + cx * d, y: p.y + cy * d, angle: a });
    this.upper = this.spawn('armUpper' + sfx, at(0));
    this.fore = this.spawn('armFore' + sfx, at(U1));
    this.ent = this.spawn(this.meta.kind + (double ? '2' : ''), at(U1 + U2));
    this.floats = !!this.mech.body.meta.floats;
    this.shoulder = this.joint(new RevoluteJoint({}, this.core, this.upper.body, Vec2(p.x, p.y)));
    this.elbow = this.joint(new RevoluteJoint({}, this.upper.body, this.fore.body, Vec2(p.x + cx * U1, p.y + cy * U1)));
    this.wrist = this.joint(new RevoluteJoint({}, this.fore.body, this.ent.body, Vec2(p.x + cx * (U1 + U2), p.y + cy * (U1 + U2))));
    this.tune(double);
  }

  tune(double) {
    super.tune(double);
    this.k = this.v.length;
    this.v.push(1);   // which way the arm faces: +1 right, -1 left (the elbow goes above the aim either way)
  }

  // The arm always follows the cursor: the sword's 'mouse' steering does not apply.
  config(key, fallback) { return key === 'swordAim' ? undefined : super.config(key, fallback); }
  away() { return false; }

  step() {
    const blade = this.ent.body, up = this.upper.body, fore = this.fore.body;
    const vigour = armVigour(this.mech.energy / this.mech.maxEnergy);
    this.carry([up, fore, blade], vigour);
    if (this.sim.auth) this.pre = blade.getAngularVelocity() - fore.getAngularVelocity();
    if (this.bleed?.size) this.stepBleed();
    if (this.has('parry')) this.stepMods(blade);   // (the clutch is not offered)
    if (this.mech.netFlags != null) return;

    const s = this.mech.scale * (this.meta.armSize || 1), L1 = UPPER * s, L2 = FORE * s, v = this.v, k = this.k, T = this.meta.armTq || 1;
    const { aimX, aimY } = this.mech.input;
    const dist = Math.hypot(aimX, aimY), aim = dist > 1e-6 ? Math.atan2(aimY, aimX) : 0;
    if (aimX > FLIP * dist) v[k] = 1; else if (aimX < -FLIP * dist) v[k] = -1;
    const bend = -v[k] * (this.index ? -1 : 1);   // +1: the elbow on the clockwise side of the aim
    const cw = this.down(BTN.SPIN_CW), ccw = this.down(BTN.SPIN_CCW);
    const guard = this.down(BTN.BRAKE) || (cw && ccw), whip = !guard && cw !== ccw;
    const braced = guard && this.drain(this.meta.guardEnergy || GUARD_ENERGY);   // a guard with no energy is not braced

    // Where the hand goes and which way the blade points.
    const ca = Math.cos(aim), sa = Math.sin(aim);
    let hx, hy, bladeAim;
    if (guard) {
      // Hand off to the elbow's side of the aim line, blade back across it: its middle sits on the line.
      const side = (GUARD_MID + (this.floats ? 0 : GUARD_LIFT * Math.abs(ca))) * s * bend;
      hx = ca * GUARD_OUT * s - sa * side; hy = sa * GUARD_OUT * s + ca * side;
      bladeAim = aim - bend * Math.PI / 2;
    } else {
      const t = Math.min(1, Math.max(0, (dist - NEAR * s) / ((FAR - NEAR) * s)));
      const d = (REACH_MIN + (REACH_MAX - REACH_MIN) * t) * s;
      hx = ca * d; hy = sa * d;
      bladeAim = aim;
    }
    // Two-bone IK: the shoulder and forearm angles that put the wrist on the hand's point.
    const d = Math.min(REACH_MAX * s, Math.max(REACH_MIN * s, Math.hypot(hx, hy))), phi = Math.atan2(hy, hx);
    const cosA = Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
    const t1 = phi + bend * Math.acos(cosA);
    const t2 = Math.atan2(Math.sin(phi) * d - Math.sin(t1) * L1, Math.cos(phi) * d - Math.cos(t1) * L1);
    this.goal = { hx, hy, t1, t2, t3: bladeAim };   // for tests and debugging

    // How hard the drives may push this tick.
    const stroke = !guard && this.held() && this.drain(this.meta.strokeEnergy || STROKE_ENERGY);
    const tq = (stroke ? STROKE : braced ? GUARD_HOLD : 1) * vigour, stiff = braced ? GUARD_STIFF : 1;
    // A drive that would turn its pieces into the map (the floor, a wall) keeps only GROUND_GRIP of itself, as the
    // sword's spin does: pulling away from it is never held back.
    const grip = (bodies, P, a) => (a && bodies.some((b) => this.pushesIntoSolid(b, P, Math.sign(a))) ? GROUND_GRIP : 1);

    const S = up.getPosition(), E = fore.getPosition(), W = blade.getPosition();
    const th1 = up.getAngle(), th2 = fore.getAngle(), th3 = blade.getAngle();
    const w1 = up.getAngularVelocity(), w2 = fore.getAngularVelocity(), w3 = blade.getAngularVelocity();
    const arm = [up, fore, blade], hand = [fore, blade], tip = [blade];
    centripetal(arm, [S, E, W], [w1, w2, w3]);
    // Shoulder, in world angle: the whole arm.
    const a1 = drive(this.overTop(angleDiff(t1, th1), th1), w1, SHOULDER_TQ * T * tq, inertiaAbout(arm, S.x, S.y), SWING_MAX * (stroke ? STROKE_SPEED : 1), stiff);
    rotateAbout(arm, S.x, S.y, a1 * grip(arm, S, a1));
    // Elbow, relative to the upper arm: forearm and blade. It never turns through folded straight back (the forearm
    // and blade would sweep through the core): an elbow swapping sides straightens out through the front instead.
    const bent = angleDiff(th2 - th1, 0);
    const a2 = drive(this.route(angleDiff(angleDiff(t2, t1), bent), bent, Math.PI, th2), w2 - w1, ELBOW_TQ * T * tq, inertiaAbout(hand, E.x, E.y), BEND_MAX, stiff);
    rotateAbout(hand, E.x, E.y, a2 * grip(hand, E, a2));
    // Wrist, relative to the forearm: the blade alone, held at its angle or whipped round.
    const Iw = inertiaAbout(tip, W.x, W.y), rel = w3 - w2;
    let a3;
    if (whip) {
      const dir = cw ? 1 : -1;
      const push = rel * dir < WHIP_MAX ? dir * this.power(grip(tip, W, dir)) * this.torqueK : 0;
      a3 = (push - this.drag * rel * Math.abs(rel)) / Iw;
    } else {
      // The blade comes round the far side of the wrist from the core, never through it.
      const C = this.core.getPosition(), inward = Math.atan2(C.y - W.y, C.x - W.x);
      a3 = drive(this.route(angleDiff(angleDiff(bladeAim, t2), th3 - th2), th3, inward, th3, guard ? DOWN_SLACK : 0), rel, WRIST_TQ * T * tq, Iw, BEND_MAX, stiff);
      a3 *= grip(tip, W, a3);
    }
    rotateAbout(tip, W.x, W.y, a3);

    if (Math.abs(w3) > MAX_SPIN) blade.setAngularVelocity(Math.sign(w3) * MAX_SPIN);
    const cv = this.core.getLinearVelocity(), cap = FLING * s;
    for (const b of arm) {
      const u = b.getLinearVelocity(), rx = u.x - cv.x, ry = u.y - cv.y, r = Math.hypot(rx, ry);
      if (r > cap) b.setLinearVelocity(Vec2(cv.x + rx * cap / r, cv.y + ry * cap / r));
    }
    if (this.sim.tick % 9 === 0) {
      const tip = blade.getWorldPoint(Vec2(1.95 * s, 0)), u = blade.getLinearVelocityFromWorldPoint(tip);
      if (Math.hypot(u.x, u.y) > SWING_FX) this.fx('swing', { x: tip.x, y: tip.y });
    }
  }

  // A joint's turn of `err` radians from angle `at` that would pass through angle `body` (the way that sweeps its
  // pieces through the core) goes the other way round instead, however far that is. Otherwise overTop has its say
  // (at world angle `world`), but never sends the turn through the core: the body wins over the floor.
  route(err, at, body, world, slack = 0) {
    const through = (e) => { const d = angleDiff(body, at); return d !== 0 && Math.sign(d) === Math.sign(e) && Math.abs(d) < Math.abs(e); };
    if (through(err)) return err - Math.sign(err) * 2 * Math.PI;
    const over = this.overTop(err, world, slack);
    return over !== err && through(over) ? err : over;
  }

  // A joint's turn of `err` radians that would sweep the piece beyond it (at world angle `at`) through straight down
  // goes the other way round instead, over the top, on a mech that stands: the short way would drag the arm or the
  // blade through the floor, where its drive loses its grip and it would stay stuck below.
  overTop(err, at, slack = 0) {
    if (this.floats || Math.abs(err) <= Math.PI / 2) return err;
    const down = angleDiff(Math.PI / 2, at);
    // (With `slack`, a target at straight down itself or just past it is no reason: the guard's blade is held pointing down.)
    return Math.sign(down) === Math.sign(err) && Math.abs(down) < Math.abs(err) - slack ? err - Math.sign(err) * 2 * Math.PI : err;
  }

  // The arm's own weight is taken off its pieces and hung on the core, so the drives need not hold it up and the
  // mech still carries it: all of it, or the share `lift` (low on energy, the rest hangs on the weakened joints).
  // (Floating bodies have no gravity on any piece: nothing to move.)
  carry(bodies, lift = 1) {
    const g = this.sim.world.getGravity();
    let fx = 0, fy = 0;
    for (const b of bodies) {
      const k = b.getMass() * b.getGravityScale() * lift;
      if (!k) continue;
      b.applyForceToCenter(Vec2(-g.x * k, -g.y * k), true);
      fx += g.x * k; fy += g.y * k;
    }
    if (fx || fy) this.core.applyForceToCenter(Vec2(fx, fy), true);
  }
}

// Titan Arm: the Arm Blade TITAN times the size, the reach out to about 5 m at full stretch, and a 2.6 m blade of
// nearly three times the weight on joints TITAN_TQ times as strong, so it swings about as briskly and lands far
// harder. Its power stroke costs more, and the whip turns a much heavier blade.
export class TitanArm extends ArmBlade {
  static meta = {
    ...ArmBlade.meta, id: 'armTitan', parent: 'armBlade', cost: 3, name: 'Titan Arm', kind: 'armBladeTitan', range: 4.6,
    armSize: TITAN, armKinds: 'Titan', armTq: TITAN_TQ, strokeEnergy: 22, guardEnergy: 12,
    desc: 'The Arm Blade built huge: a longer, stronger arm holding a heavy 2.6 m blade, reaching out to 5 m. Point close to pull it in, far to reach out, and swing the cursor to swing it. Hold fire for a power stroke (22 energy a second). Spin keys whip the blade round at the wrist. Brake holds it flat across your front as a guard that pushes back hard while you have the energy for it (12 a second). Low on energy, the arm weakens and sags.',
    facts: 'reach 3.4–5 m · 1.2 kg blade · fire: power stroke, 22 energy/s · spin keys: whip · brake: guard, 12 energy/s',
    power: { ...ArmBlade.meta.power, k: 2.4, rated: 30 },
    drag: 0.5,
  };
}
