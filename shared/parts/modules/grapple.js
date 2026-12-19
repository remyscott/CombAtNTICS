// Grapple: fires a hook at the cursor. Where it lands (map, crate, another mech) a rope ties you to that point.
// Hold the key to reel in, let go to hang on the rope and swing, tap it again to let go. A hooked mech is
// leashed: it cannot get further away than the rope, and reeling drags the two of you together, so a blade
// can close the distance. The rope lets go by itself after ATTACH_MAX, or when what it held is destroyed.
// Mods (loadout.mods.grapple): Long Cable (the hook flies LONG_FLIGHT ticks, not FLIGHT: further, same speed; the aim
// assist's reach and lead use it), Fast Winch (reels in at REEL_TOP_FAST with REEL_ACCEL_FAST behind it).
//
// The hook is predicted. Its flight is a point in this.v (position and velocity), stepped and raycast the same
// way on the server and in the browser, so the browser hooks the map on exactly the same tick and at exactly the
// same point (a mech or crate it hits is wherever the browser's copy of it is: a miss there is put right by the next
// snapshot). The tether lives in this.v too (target entity id, anchor in the target's local space, rope length),
// and the RopeJoint is rebuilt from those numbers whenever they change. Other players see the hook through a
// server-only marker entity ('grappleHook', it touches nothing) that follows the hook and then the anchor; the
// scene draws the rope from it back to the owner's core.
import { Vec2, RopeJoint, RevoluteJoint } from 'planck';
import { defineKind, box, poly } from '../../kinds.js';
import { DT, GRAVITY, sec } from '../../constants.js';
import { Part } from '../part.js';

const IDLE = 0, FLYING = 1, ATTACHED = 2;
const SPEED = 62, FLIGHT = sec(0.45), HOOK_GRAVITY = 0.1;   // m/s; ticks in the air (~28 m); share of gravity
const FIRE_COST = 10, COOLDOWN = sec(0.6);                  // energy a shot; ticks after letting go
const MIN_LEN = 1.4;                                         // m: the rope reels no shorter
const REEL_ACCEL = 60, REEL_TOP = 18, REEL_DRAIN = 14;       // m/s² pulling in, up to m/s closing; energy a second
const LONG_FLIGHT = sec(0.58);                               // Long Cable: ticks in the air (~36 m at the same speed)
const REEL_ACCEL_FAST = 80, REEL_TOP_FAST = 24;              // Fast Winch: the same, faster
const reach = (flight) => Math.round(SPEED * flight / 60);   // m a hook flies in that many ticks
const TAP = 11;                                              // ticks: a press shorter than this lets go
const ATTACH_MAX = sec(6);                                   // the longest the rope holds
const S = 0, ENT = 1, AX = 2, AY = 3, LEN = 4, TIMER = 5, HOLD = 6, HX = 7, HY = 8, HVX = 9, HVY = 10, HOME = 11;

// Aim assist: a press with the cursor over (within ASSIST_R m of a body of) another mech aims the hook at that mech's
// core, led by its velocity and lifted for the hook's drop, and blended ASSIST_BLEND of the way from the raw aim.
// HOME_TURN (rad/s) then steers the hook in flight at that core while it stays within HOME_CONE of the hook's heading.
// The plain grapple gets a light touch; the Harpoon overrides these for a strong one. The target's id rides in
// v[HOME] so the browser predicts the same flight (with its copy of the target: a miss there the snapshot fixes).
const ASSIST_R = 2.5, ASSIST_BLEND = 0.8, HOME_TURN = 0, HOME_CONE = Math.PI / 3;

// The hook other players see: a marker the server moves. It has no shapes at all (only a look to draw), so nothing
// touches it and it is not even in the broadphase: the server's world must step exactly as the owner's browser's
// does without it (a fixture moving about in the tree changes the order contacts are solved in, and with it the
// last digits of the owner's own mech).
defineKind('grappleHook', {
  cat: 'proj', predict: false, type: 'kinematic', mask: 0, fx: true,
  shapes: [], look: [poly([[-0.1, -0.1], [0.22, 0], [-0.1, 0.1]])],
  finish: { metal: 'steel', detail: 'blade' },
  glow: { color: 0x9dffb0, radius: 1.2, intensity: 0.6, light: false },
});

// The launcher on the core. Rounds pass it (noProj), like any gun body.
defineKind('grappleGun', {
  cat: 'part', noProj: true, density: 0.4, friction: 0.1, angularDamping: 2, dmg: 0,
  shapes: [box(0.2, 0.1, 0.68, 0), poly([[0.86, -0.14], [1.08, 0], [0.86, 0.14]], { finish: { metal: 'steel', detail: 'blade' } })],
  finish: { metal: 'dark', detail: 'plain', rust: 0.1 },
});

export class Grapple extends Part {
  static meta = {
    id: 'grapple', slot: 'module', family: 'grapple', btn: 'GRAPPLE', name: 'Grappling Hook', cost: 2,
    desc: `Fires a hook at the cursor, about ${reach(FLIGHT)} m. Hold to reel in, release to swing, tap to let go. A hooked enemy is pulled in with you. ${FIRE_COST} energy a shot, ${REEL_DRAIN} a second reeling.`,
    facts: `~${reach(FLIGHT)} m reach · reels at up to ${REEL_TOP} m/s · leashes mechs for up to ${ATTACH_MAX / 60} s`,
    tags: ['mobility', 'utility'],
    mods: [
      { id: 'longCable', name: 'Long Cable', cost: 1, desc: `The hook flies ${reach(LONG_FLIGHT)} m instead of ${reach(FLIGHT)} m, at the same speed. The aim assist reaches that far too.` },
      { id: 'fastWinch', name: 'Fast Winch', cost: 1, desc: `Reels in at up to ${REEL_TOP_FAST} m/s instead of ${REEL_TOP} m/s, pulling harder to get there.` },
    ],
  };

  // What an upgrade may change without touching the code below (the Harpoon does): the launcher and hook kinds,
  // the energy a shot and the cooldown after letting go.
  get gunKind() { return 'grappleGun'; }
  get hookKind() { return 'grappleHook'; }
  get fireCost() { return FIRE_COST; }
  get coolTicks() { return COOLDOWN; }
  get assistR() { return ASSIST_R; }
  get assistBlend() { return ASSIST_BLEND; }
  get homeTurn() { return HOME_TURN; }
  get flight() { return this.has('longCable') ? LONG_FLIGHT : FLIGHT; }                 // ticks the hook flies
  get reelTop() { return this.has('fastWinch') ? REEL_TOP_FAST : REEL_TOP; }
  get reelAccel() { return this.has('fastWinch') ? REEL_ACCEL_FAST : REEL_ACCEL; }

  build() {
    const p = this.core.getPosition();
    this.gun = this.spawn(this.gunKind, { x: p.x, y: p.y, angle: -Math.PI / 2 });
    this.joint(new RevoluteJoint({}, this.core, this.gun.body, Vec2(p.x, p.y)));
    // [state, target entity id (0 = map), anchor x, anchor y (target-local), rope length, timer ticks, hold ticks,
    //  hook x, hook y, hook vx, hook vy, homing target's mech pid (0 = none)]
    this.v = [IDLE, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    this.rope = null;        // the live RopeJoint, derived from v
    this.ropeEnt = null;     // the entity it is tied to (null = map)
    this.marker = null;      // server only
    this.minLen = MIN_LEN * this.mech.scale;
  }

  // What the hook catches on: the map, and anything solid that is not ours, a round or a spark.
  catches(ent) {
    return ent.isGround || (ent.mech !== this.mech && ent.kind.cat !== 'proj' && !ent.kind.fx && ent.kind.mask !== 0);
  }

  // The mech under the cursor (some body of it within assistR, times its size, of the aim point) that the hook
  // could reach: the nearest such, or null. Our own, dead and cloaked mechs are never picked.
  hovered() {
    const c = this.core.getPosition(), { aimX, aimY } = this.mech.input;
    const px = c.x + aimX, py = c.y + aimY, reach = SPEED * this.flight * DT * 1.2 * this.mech.scale;
    let best = null, bestD = Infinity;
    for (const mech of this.sim.mechs.values()) {
      if (mech === this.mech || !mech.alive || !mech.core || mech.core.gone || mech.cloak?.cloaked()) continue;
      const mc = mech.core.body.getPosition();
      if (Math.hypot(mc.x - c.x, mc.y - c.y) > reach) continue;
      const r = this.assistR * (mech.scale || 1);
      for (const e of mech.ents) {
        if (e.gone) continue;
        const q = e.body.getPosition(), d = Math.hypot(q.x - px, q.y - py);
        if (d <= r && d < bestD) { best = mech; bestD = d; }
      }
    }
    return best;
  }

  // Where to aim from (x, y) to meet `mech`'s core: led by its velocity over the flight time, and raised by the
  // hook's drop over that time.
  leadPoint(mech, x, y) {
    const b = mech.core.body, p = b.getPosition(), vel = b.getLinearVelocity();
    let tx = p.x, ty = p.y;
    for (let i = 0; i < 3; i++) {
      const t = Math.min(this.flight * DT, Math.hypot(tx - x, ty - y) / SPEED);
      tx = p.x + vel.x * t; ty = p.y + vel.y * t - 0.5 * GRAVITY * HOOK_GRAVITY * t * t;
    }
    return { x: tx, y: ty };
  }

  launch() {
    const v = this.v, raw = this.aimAngle(), foe = this.assistBlend > 0 ? this.hovered() : null;
    let a = raw;
    if (foe) {
      const c = this.core.getPosition(), t = this.leadPoint(foe, c.x, c.y);
      const d = Math.atan2(t.y - c.y, t.x - c.x) - raw;
      a = raw + Math.atan2(Math.sin(d), Math.cos(d)) * this.assistBlend;
    }
    const m = this.muzzle(a, 1.1);
    v[S] = FLYING; v[TIMER] = this.flight; v[HOLD] = 0; v[HOME] = foe && this.homeTurn > 0 ? foe.pid : 0;
    v[HX] = m.x; v[HY] = m.y; v[HVX] = m.dx * SPEED; v[HVY] = m.dy * SPEED;
    this.fx('grappleFire', { x: m.x, y: m.y, a });
    if (this.sim.auth) {
      if (this.marker && !this.marker.gone) this.sim.despawn(this.marker);
      this.marker = this.sim.spawn(this.hookKind, { x: m.x, y: m.y, angle: a, owner: this.pid, group: this.mech.group });
    }
  }

  // One tick of flight: on along its path (a little gravity), and whatever the path crosses it hooks.
  fly() {
    const v = this.v;
    v[HVY] += GRAVITY * HOOK_GRAVITY * DT;
    if (v[HOME]) this.home();
    const nx = v[HX] + v[HVX] * DT, ny = v[HY] + v[HVY] * DT;
    const hit = this.sim.raycast(v[HX], v[HY], nx, ny, (ent) => this.catches(ent));
    if (hit) { this.attach(hit.ent, hit.x, hit.y); return; }
    v[HX] = nx; v[HY] = ny;
    if (--v[TIMER] <= 0) this.release(true);   // nothing in reach: the hook comes back
    else this.moveMarker(nx, ny, Math.atan2(v[HVY], v[HVX]));
  }

  // Turn the hook's velocity towards the homing target's (led) core, at most homeTurn rad/s, while that core is
  // within HOME_CONE of where the hook is heading. Once it falls outside, the homing stops for good.
  home() {
    const v = this.v, foe = this.sim.mechs.get(v[HOME]);
    if (!foe || !foe.alive || !foe.core || foe.core.gone || foe.cloak?.cloaked()) { v[HOME] = 0; return; }
    const t = this.leadPoint(foe, v[HX], v[HY]);
    const head = Math.atan2(v[HVY], v[HVX]);
    let d = Math.atan2(t.y - v[HY], t.x - v[HX]) - head;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    if (Math.abs(d) > HOME_CONE) { v[HOME] = 0; return; }
    const max = this.homeTurn * DT, turn = Math.max(-max, Math.min(max, d)), sp = Math.hypot(v[HVX], v[HVY]);
    v[HVX] = Math.cos(head + turn) * sp; v[HVY] = Math.sin(head + turn) * sp;
  }

  attach(ent, x, y) {
    const v = this.v, body = ent.isGround ? this.sim.ground : ent.body;
    const local = body.getLocalPoint(Vec2(x, y)), c = this.core.getPosition();
    v[S] = ATTACHED; v[ENT] = ent.isGround ? 0 : ent.id; v[AX] = local.x; v[AY] = local.y;
    v[LEN] = Math.max(this.minLen, Math.hypot(x - c.x, y - c.y) + 0.1);
    v[TIMER] = ATTACH_MAX;
    v[HX] = x; v[HY] = y; v[HVX] = 0; v[HVY] = 0;
    this.fx('grappleHit', { x, y, id: v[ENT], lx: local.x, ly: local.y });   // lx, ly: the anchor on what it caught
    this.onHook(ent, x, y);
  }

  // Called once the hook has caught something and the tether vars are set. The plain grapple does nothing more;
  // an upgrade may (the Harpoon spears and yanks a mech).
  onHook(_ent, _x, _y) {}

  // Let go and start the cooldown. quiet: no sound (the hook missed). predicted: false when the server lets go
  // on its own (what it held was destroyed), which the owner's browser could not have foreseen.
  release(quiet = false, predicted = true) {
    const v = this.v;
    if (v[S] === ATTACHED && !quiet) {
      if (predicted) this.fx('grappleOff');
      else this.sim.emit({ t: 'grappleOff', pid: this.pid });
    }
    for (let i = 0; i < v.length; i++) v[i] = 0;
    v[S] = IDLE; v[TIMER] = this.coolTicks;
    if (this.sim.auth && this.marker) { this.sim.despawn(this.marker); this.marker = null; }
  }

  // The body the vars say we are tied to, or null if it does not exist (any more, or in this Sim).
  target() {
    const id = this.v[ENT];
    if (!id) return this.sim.ground;
    const ent = this.sim.ents.get(id);
    return ent && !ent.gone && ent.body.isActive() ? ent.body : null;
  }

  // Make the joint match the vars: create, retarget, resize or remove. (The vars may come back from a snapshot
  // rounded to float32: an anchor that moved by less than a millimetre is the same anchor.)
  ensure() {
    const v = this.v, world = this.sim.world;
    const body = v[S] === ATTACHED ? this.target() : null;
    if (this.rope) {
      // A destroyed body took its joints with it.
      const live = this.ropeEnt ? this.sim.ents.get(this.ropeEnt.id) === this.ropeEnt && !this.ropeEnt.gone : true;
      const a = this.rope.getLocalAnchorB();
      if (!live) this.rope = null;
      else if (body !== this.rope.getBodyB() || Math.abs(a.x - v[AX]) > 1e-3 || Math.abs(a.y - v[AY]) > 1e-3) { world.destroyJoint(this.rope); this.rope = null; }
    }
    if (!body) return null;
    if (!this.rope) {
      this.rope = world.createJoint(new RopeJoint({
        maxLength: v[LEN], collideConnected: true, localAnchorA: Vec2(0, 0), localAnchorB: Vec2(v[AX], v[AY]),
      }, this.core, body));
      this.ropeEnt = v[ENT] ? this.sim.ents.get(v[ENT]) : null;
    } else if (this.rope.getMaxLength() !== v[LEN]) this.rope.setMaxLength(v[LEN]);
    return body;
  }

  step() {
    const v = this.v;
    this.trackAngle(this.gun.body, this.aimAngle(), 40, 2.5, 30);

    if (v[S] === IDLE) {
      if (v[TIMER] > 0) v[TIMER]--;
      if (this.pressed() && v[TIMER] === 0) {
        if (this.spend(this.fireCost)) this.launch();
        else this.fx('fizzle', { w: 'grapple' });
      }
    } else if (v[S] === FLYING) {
      this.fly();
    } else {
      // A tap (a short press begun while attached) lets go; holding reels in. The press that fired the hook, still
      // held when it lands, reels in too (HOLD stays 0 until the key is pressed again).
      if (this.pressed()) v[HOLD] = 1; else if (v[HOLD] > 0 && this.held()) v[HOLD]++;
      if (v[HOLD] > 0 && !this.held()) {
        if (v[HOLD] <= TAP) { this.release(); this.ensure(); return; }
        v[HOLD] = 0;
      }
      if (--v[TIMER] <= 0) { this.release(); this.ensure(); return; }
      if (this.sim.auth && !this.target()) { this.release(false, false); this.ensure(); return; }   // what we held is gone
    }

    const body = this.ensure();
    if (!body) return;
    const c = this.core.getPosition(), w = body.getWorldPoint(Vec2(v[AX], v[AY]));
    let dx = w.x - c.x, dy = w.y - c.y;
    const d = Math.hypot(dx, dy) || 0.001;
    dx /= d; dy /= d;
    const reeling = this.held() && (v[HOLD] === 0 || v[HOLD] > TAP);
    if (reeling && d > this.minLen && this.drain(REEL_DRAIN)) {
      // Pull while closing slower than REEL_TOP (the speed between us and what we hold, along the rope). What we
      // hold, if it moves, is pulled back just as hard: a hooked mech comes to meet us.
      const cv = this.core.getLinearVelocity(), tv = body.getLinearVelocityFromWorldPoint(w);
      const closing = (cv.x - tv.x) * dx + (cv.y - tv.y) * dy;
      if (closing < this.reelTop * this.mech.scale) {
        const f = this.mass() * this.reelAccel;
        this.core.applyForceToCenter(Vec2(dx * f, dy * f), true);
        if (body.isDynamic()) body.applyForce(Vec2(-dx * f, -dy * f), w, true);
      }
      // The rope only ever gets shorter while reeling.
      v[LEN] = Math.max(this.minLen, Math.min(v[LEN], d + 0.05));
      if (this.rope && this.rope.getMaxLength() !== v[LEN]) this.rope.setMaxLength(v[LEN]);
    }
    v[HX] = w.x; v[HY] = w.y;
    this.moveMarker(w.x, w.y, Math.atan2(dy, dx));
  }

  // Server: put the marker where the hook is (kept awake, or a resting marker would stop being sent).
  moveMarker(x, y, a) {
    const m = this.marker;
    if (!m) return;
    m.body.setTransform(Vec2(x, y), a);
    m.body.setAwake(true);
  }

  destroy() {
    if (this.sim.auth && this.marker && !this.marker.gone) this.sim.despawn(this.marker);
    this.marker = null;
  }

  // The hook in the air: unusable; on the rope: in use (the HUD lights it); otherwise the cooldown.
  cooldown() { return this.v[S] === FLYING ? 1 : this.v[S] === ATTACHED ? 0 : this.v[TIMER] / this.coolTicks; }
  active() { return this.v[S] === ATTACHED; }
}

// ---- Harpoon -----------------------------------------------------------------------------------------------------
//
// The grapple's upgrade: a barbed head that spears a mech. On a mech it strikes once for HARPOON_DMG (times the
// owner's scale, like every other hit; dealt to the core when it lands on a weapon or module, the way the ram dash
// does) and then reels that mech in by itself, no key needed: for up to YANK_TIME the whole hooked mech is pushed
// towards our core, and the moment it is within YANK_STOP (times our scale) the head pulls out and the cooldown
// starts. That leaves it in blade reach for the follow-up. A crate is speared for the same damage but hooked like
// the plain grapple, and the map is just the map: on either it is the grapple again, held to reel, let go to swing,
// tapped to let go, so it stays a movement tool.
//
// The yank is a steering force, not a rope pull (the rope stays at its length on impact, a leash): every body of the hooked mech gets the same acceleration (so it
// comes in whole and does not spin), YANK_ACCEL along the rope while it closes slower than it should, the same
// back the other way when it closes faster than that by YANK_SLACK. "Should" is YANK_GAIN times the distance still
// to go past YANK_STOP, between YANK_MIN and YANK_TOP: it comes in fast and slows as it arrives, so it is handed
// over at about YANK_MIN m/s instead of being flung through us. The speed is relative to our core and capped, so
// nothing is ever thrown anywhere near the sim's speed limits. A mech heavier than ours comes in more slowly (the
// acceleration is scaled by the square root of the mass ratio, between YANK_HEFT_MIN and YANK_HEFT_MAX).
//
// Mods: Barbed Head (BARBED_DMG a spear), Quick Reload (QUICK_COOLDOWN).
//
// Prediction: the yank's state is the grapple's tether in this.v plus one flag (YANK), and its timer is TIMER, so
// the browser runs the same steps on its copy of the hooked mech. The damage happens only on the server
// (sim.damage returns at once in the browser). Where the browser's copy of the target is a little off, it may pull
// out a tick early or late; the next snapshot puts that right, as it does for the grapple's hooks on mechs.
const HARPOON_DMG = 22;                     // the spear's hit, times the owner's scale
const HARPOON_COST = 18;                    // energy a shot (the grapple's is 10)
const HARPOON_COOLDOWN = sec(1.5);          // ticks after the head comes out (the grapple's is 0.6 s)
const BARBED_DMG = 32, QUICK_COOLDOWN = sec(1);   // Barbed Head: the spear's hit; Quick Reload: ticks after the head comes out
const YANK_TIME = sec(1.2);                 // the longest a yank lasts before the head pulls out anyway
const YANK_STOP = 2.5;                      // m between our core and the barb at which it lets go
const YANK_ACCEL = 90;                      // m/s² given to every body of the hooked mech, either way along the rope
const YANK_TOP = 18, YANK_MIN = 5;          // m/s closing: the fastest it is hauled in, the slowest near the end
const YANK_GAIN = 7;                        // 1/s: wanted closing speed per metre still to go
const YANK_SLACK = 2;                       // m/s over the wanted speed before it is braked
const YANK_HEFT_MIN = 0.5, YANK_HEFT_MAX = 1.2;
const HARPOON_ASSIST_R = 4.5;               // m from the cursor at which a mech counts as aimed at (grapple: 2.5)
const HARPOON_HOME_TURN = 4.5;              // rad/s the head steers after it in flight (grapple: none)
const YANK = 12;                            // v index: 1 while a speared mech is being yanked in

// The barbed head other players see: an arrowhead with two swept-back barbs, glowing ember red.
defineKind('harpoonHook', {
  cat: 'proj', predict: false, type: 'kinematic', mask: 0, fx: true,
  shapes: [], look: [
    poly([[-0.14, -0.05], [0.3, 0], [-0.14, 0.05]]),
    poly([[0.12, 0], [-0.06, -0.17], [-0.02, -0.03]]),
    poly([[0.12, 0], [-0.06, 0.17], [-0.02, 0.03]]),
  ],
  finish: { metal: 'steel', detail: 'blade' },
  glow: { color: 0xff7a3a, radius: 1.3, intensity: 0.7, light: false },
});

// The harpoon gun: the grapple's launcher with a longer barrel and a barbed head sitting in it.
defineKind('harpoonGun', {
  cat: 'part', noProj: true, density: 0.4, friction: 0.1, angularDamping: 2, dmg: 0,
  shapes: [
    box(0.24, 0.11, 0.72, 0),
    poly([[0.9, -0.08], [1.2, 0], [0.9, 0.08]], { finish: { metal: 'steel', detail: 'blade' } }),
    poly([[1.02, 0], [0.86, -0.17], [0.9, -0.05]], { finish: { metal: 'steel', detail: 'blade' } }),
    poly([[1.02, 0], [0.86, 0.17], [0.9, 0.05]], { finish: { metal: 'steel', detail: 'blade' } }),
  ],
  finish: { metal: 'dark', detail: 'plain', rust: 0.25 },
});

export class Harpoon extends Grapple {
  static meta = {
    ...Grapple.meta, id: 'harpoon', parent: 'grapple', cost: 2, name: 'Harpoon',
    desc: `A barbed hook that spears a mech for ${HARPOON_DMG} damage and yanks it in to blade reach by itself, letting go within ${YANK_STOP} m or after ${YANK_TIME / 60} s. On the map or a crate it is the grappling hook. ${HARPOON_COST} energy a shot, ${HARPOON_COOLDOWN / 60} s to reload.`,
    facts: `${HARPOON_DMG} damage a spear · hauls mechs in at up to ${YANK_TOP} m/s · ${HARPOON_COOLDOWN / 60} s cooldown`,
    tags: ['mobility', 'utility'],
    // Its own two (not the grapple's cable and winch, which it does not offer).
    mods: [
      { id: 'barbed', name: 'Barbed Head', cost: 1, desc: `The spear hits for ${BARBED_DMG} damage instead of ${HARPOON_DMG}.` },
      { id: 'quickReload', name: 'Quick Reload', cost: 1, desc: `Ready again ${QUICK_COOLDOWN / 60} s after the head comes out, not ${HARPOON_COOLDOWN / 60} s.` },
    ],
  };

  get gunKind() { return 'harpoonGun'; }
  get hookKind() { return 'harpoonHook'; }
  get fireCost() { return HARPOON_COST; }
  get coolTicks() { return this.has('quickReload') ? QUICK_COOLDOWN : HARPOON_COOLDOWN; }
  get assistR() { return HARPOON_ASSIST_R; }
  get assistBlend() { return 1; }
  get homeTurn() { return HARPOON_HOME_TURN; }

  build() {
    super.build();
    this.v.push(0);   // YANK
  }

  // True while a speared mech is being hauled in (the bots let go of the key for it).
  yanking() { return this.v[S] === ATTACHED && this.v[YANK] > 0; }

  onHook(ent, x, y) {
    if (ent.isGround) return;
    // Spear it: the server deals the damage (a mech's weapon or module passes it to the core).
    const vic = ent.mech && !(ent.kind.vital || ent.kind.hull) ? ent.mech.core : ent;
    if (this.sim.auth) this.sim.damage(vic, (this.has('barbed') ? BARBED_DMG : HARPOON_DMG) * this.mech.scale, this.pid, 'kinetic', x, y);
    if (!ent.mech) return;
    const v = this.v;
    v[YANK] = 1; v[TIMER] = YANK_TIME;
    this.fx('harpoonHit', { x, y, a: Math.atan2(this.core.getPosition().y - y, this.core.getPosition().x - x) });
  }

  step() {
    if (!this.yanking()) { super.step(); return; }
    // Yanking: the key does nothing until the head comes out.
    const v = this.v;
    this.trackAngle(this.gun.body, this.aimAngle(), 40, 2.5, 30);
    if (--v[TIMER] <= 0) { this.release(); this.ensure(); return; }
    if (this.sim.auth && !this.target()) { this.release(false, false); this.ensure(); return; }   // it was destroyed
    const body = this.ensure();
    if (!body) return;   // the browser has no copy of it: wait for the snapshot
    const c = this.core.getPosition(), w = body.getWorldPoint(Vec2(v[AX], v[AY]));
    let dx = w.x - c.x, dy = w.y - c.y;
    const d = Math.hypot(dx, dy) || 0.001, scale = this.mech.scale, stop = YANK_STOP * scale;
    if (d <= stop) { this.release(); this.ensure(); return; }   // in reach: the head pulls out
    dx /= d; dy /= d;
    const foe = this.sim.ents.get(v[ENT])?.mech;
    if (foe) {
      const cv = this.core.getLinearVelocity(), tv = body.getLinearVelocityFromWorldPoint(w);
      const closing = (cv.x - tv.x) * dx + (cv.y - tv.y) * dy;
      const want = Math.max(YANK_MIN, Math.min(YANK_TOP, YANK_GAIN * (d - stop))) * scale;
      const dir = closing < want ? -1 : closing > want + YANK_SLACK * scale ? 1 : 0;   // -1: towards us
      if (dir) {
        const heft = Math.max(YANK_HEFT_MIN, Math.min(YANK_HEFT_MAX, Math.sqrt(this.mass() / foe.mass())));
        const a = YANK_ACCEL * heft * dir;
        for (const e of foe.ents) {
          if (e.gone) continue;
          const m = e.body.getMass();
          e.body.applyForceToCenter(Vec2(dx * a * m, dy * a * m), true);
        }
      }
    }
    // The rope keeps the length it had when the head went in: slack while the mech comes in, it only stops it
    // getting further away (and never fights the brake by dragging us along).
    v[HX] = w.x; v[HY] = w.y;
    this.moveMarker(w.x, w.y, Math.atan2(dy, dx));
  }
}
