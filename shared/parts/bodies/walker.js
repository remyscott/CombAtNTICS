// Platformer: a torso riding on one sprung foot, like n-gon's player. The foot is a real body: it is what
// stands on the ground, it soaks up landings on its spring, and "am I standing?" means "is the foot down?".
// Runs and jumps like a platform-game hero: wall slide and wall jump, fast-fall with S, and a short hop when
// Space is released early. One jump per take-off; the Jump Jets upgrade adds a second in the air. Running and jumping cost a little energy; with none it limps.
// Variants: Spring Leg (and on it the Pogo, which rebounds off every landing while jump is held and stomps what
// it lands on), Jump Jets (and on them the Jetpack, which hovers on energy while jump is held), and Spider Legs,
// which cling to walls and ceilings. Mods (meta.mods) add claws, a stomp, mag boots, glide fins, a slide and a
// harder wall kick; every variant takes them.
import { Vec2, WheelJoint } from 'planck';
import { defineKind, poly, box } from '../../kinds.js';
import { BTN, DT, GRAVITY } from '../../constants.js';
import { Part } from '../part.js';

const HW = 0.42, HH = 0.4, C = 0.16;            // torso half-size and corner chamfer
const FOOT_Y = 0.62, FW = 0.3, FH = 0.08;       // foot centre below the torso's, half-size
const REF = 4 * HW * HH - 2 * C * C + 0.14 + 0.5;
const RUN = 9.5, GROUND_ACC = 95, AIR_ACC = 42;
const JUMP = 16.6, WALL_JUMP_X = 10.5, WALL_JUMP_Y = 16, SLIDE = 2.5;
const RUN_COST = 1.5, JUMP_COST = 2, JET_COST = 8;   // energy per second running; per jump; per air jump
// Variants and mods. Speeds in m/s, accelerations in m/s², energy per second for costs named /s.
// Pogo: a rebound leaves at least POGO_UP (a jump's speed and a bit), or POGO_KEEP of the speed it came down at, up
// to POGO_CAP (the leg, squashed by the landing, adds a little to either on a light build); landing faster than
// POGO_MIN, what it lands on takes POGO_DMG per m/s over it.
const POGO_MIN = 6, POGO_UP = JUMP * 1.12, POGO_CAP = JUMP * 1.25, POGO_KEEP = 0.8, POGO_DMG = 0.8;
const JETPACK_COST = 20, JETPACK_CLIMB = 2.5, JETPACK_ACC = 14, JETPACK_RELIGHT = 10;   // /s; climb speed; energy to relight
const CLING_COST = 2, CLIMB = 6, CLIMB_ACC = 60, PRESS = 10, CEIL_PUSH = 8, MANTLE_X = 3, MANTLE_Y = 9;
const STOMP_FALL = 90, STOMP_MAX = 42, STOMP_MIN = 16, STOMP_R = 2.5, STOMP_DMG = 0.6, STOMP_SHOVE = 0.3;
const MAG_MIN = 2.5, MAG_HOLD = 0.8;   // a change of speed it shrugs off entirely; the share of the rest it undoes
const GLIDE = 3, GLIDE_ACC = 60;
const SLIDE_V = 16, SLIDE_T = 30, SLIDE_CD = 66, SLIDE_COST = 3;   // speed, ticks, cooldown ticks from the start, energy
const KICK_X = 1.4, KICK_Y = 1.15;

defineKind('walkerCore', {
  cat: 'part', vital: true, usesMaterial: true, fixedRotation: true,
  // Chamfered corners so it never snags on the seams between floor pieces.
  shapes: [poly([[-HW + C, -HH], [HW - C, -HH], [HW, -HH + C], [HW, HH - C], [HW - C, HH], [-HW + C, HH], [-HW, HH - C], [-HW, -HH + C]])],
  density: 1, friction: 0.3, restitution: 0,
  finish: { metal: 'steel', detail: 'plate' },
});

// The foot: a sole with rounded ends (so it rides over seams and steps) and a shin up into the torso.
defineKind('walkerFoot', {
  cat: 'part', hull: true, usesMaterial: true, fixedRotation: true,
  shapes: [
    poly([[-FW + 0.06, -FH], [FW - 0.06, -FH], [FW, -0.01], [FW - 0.08, FH], [-FW + 0.08, FH], [-FW, -0.01]]),
    box(0.07, 0.17, 0, -FH - 0.17, 0, { finish: { metal: 'dark', detail: 'plain' } }),
  ],
  density: 1, friction: 0.3, restitution: 0, dmg: 0,
  finish: { metal: 'steel', detail: 'grip' },
});

export class Walker extends Part {
  static meta = {
    id: 'walker', slot: 'body', cost: 0, name: 'Platformer', hp: 100,
    desc: 'A torso on one sprung foot. Runs, jumps, slides down walls and kicks off them. Precise and quick.',
    airJumps: 0,   // jumps it may make without touching anything (Jump Jets: 1)
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump`,
    mods: [
      { id: 'wallClaws', name: 'Wall Claws', cost: 1, desc: 'Holds on to a wall for as long as you lean into it, instead of sliding down. S lets go.' },
      { id: 'stomp', name: 'Stomp', cost: 2, desc: 'S in the air dives twice as hard; landing from a dive sends out a shockwave that hurts and throws everything near, harder the faster it fell.' },
      { id: 'magBoots', name: 'Mag Boots', cost: 1, desc: 'On the ground, hits and blasts barely move it: the boots undo most of any shove.' },
      { id: 'glideFins', name: 'Glide Fins', cost: 1, desc: `Hold jump while falling to glide down at ${GLIDE} m/s. Free.` },
      { id: 'slide', name: 'Slide', cost: 1, desc: `S while running: a ${SLIDE_V} m/s skid for half a second (${SLIDE_COST} energy, about a second between slides). Jump out of it to keep the speed.` },
      { id: 'kickBoost', name: 'Kick-Off Boost', cost: 1, desc: 'Wall kicks launch 40% further out and 15% harder up.' },
    ],
    tags: ['ground', 'mobility'],
    stats: { Speed: 4, Agility: 5, Toughness: 3 },
  };

  build() {
    const x = this.mech.spawnX, y = this.mech.spawnY;
    this.mech.core = this.spawn('walkerCore', { x, y });
    this.foot = this.spawn('walkerFoot', { x, y: y + FOOT_Y });
    // A WheelJoint is a spring along one axis; both bodies have fixed rotation, so the foot only pumps up and down.
    this.leg = this.joint(new WheelJoint({ frequencyHz: 9, dampingRatio: 0.9 }, this.core, this.foot.body, Vec2(x, y + FOOT_Y), Vec2(0, 1)));
    // [air jumps left, coyote ticks, wall memory (signed ticks: + = wall on the right), jump buffer, lockout,
    //  1 while rising from its own jump (only then does letting go of Space cut the jump short)]
    this.v = [this.meta.airJumps, 0, 0, 0, 0, 0];
    // A build with a variant's trick or any mod keeps more: [6] how fast it was falling last tick in the air,
    // [7] 1 once a stomp dive is under way, [8] slide ticks left (signed by direction), [9] slide cooldown,
    // [10] what it clung to last tick (wall side +-1, ceiling 2), [11, 12] mag boots: its velocity over the
    // ground at the end of last tick, [13] 1 if it was on the ground then, [14] 1 while the jetpack is dry.
    if (this.meta.pogo || this.meta.jetpack || this.meta.spider || this.mods.size) this.v.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
  }

  step() {
    const body = this.core, v = this.v, m = this.mass();
    const vel = body.getLinearVelocity();
    // Standing is the foot's business; walls can be met by either piece.
    const tf = this.touching(this.foot.body);
    let ground = tf.ground, gvx = tf.gvx, gvy = tf.gvy, right = tf.right, left = tf.left;
    const tc = this.touching(body);
    if (tc.ground && !ground) { ground = true; gvx = tc.gvx; gvy = tc.gvy; }
    right = right || tc.right; left = left || tc.left;
    const dir = (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    const wall = ground ? 0 : right ? 1 : left ? -1 : 0;
    const ext = v.length > 6;   // a variant's trick or a mod: the extra state exists
    const mag = this.has('magBoots');
    if (mag) this.magBoots(ground, gvx, gvy, right || left);

    if (v[4] > 0) v[4]--;
    if (ground && v[4] === 0) { v[0] = this.meta.airJumps; v[1] = 6; } else if (v[1] > 0) v[1]--;
    if (wall) { v[2] = wall * 8; v[0] = this.meta.airJumps; } else if (v[2]) v[2] -= Math.sign(v[2]);
    if (this.justDown(BTN.JUMP)) v[3] = 7; else if (v[3] > 0) v[3]--;
    if (ext) this.land(ground);
    const slide = this.has('slide') ? this.slide(ground, gvx, dir) : 0;
    const cling = this.meta.spider ? this.cling(ground, wall, dir) : 0;

    // Run: steer the horizontal speed towards the target, relative to whatever it stands on. (Not while it
    // clings, which steers itself; in a slide the target is the skid's.)
    const drive = dir && !cling ? this.moveEnergy(RUN_COST) : 1;
    const run = RUN * this.boost('run') * drive;
    let a = 0;
    if (cling) a = 0;
    else if (slide) a = (slide * SLIDE_V * this.boost('run') + gvx - vel.x) / DT;   // the skid holds its speed
    else if (ground) a = (dir * run + gvx - vel.x) / DT;
    else if (dir && vel.x * dir < run) a = (dir * run - vel.x) / DT;
    const cap = ground ? GROUND_ACC : AIR_ACC;
    if (a > cap) a = cap; else if (a < -cap) a = -cap;
    if (wall && wall === dir && !cling) a = dir * 4;      // lean on the wall, do not grind into it
    if (a) body.applyForceToCenter(Vec2(a * m * this.heft(REF), 0), true);

    const jet = v[1] <= 0 && v[2] === 0;   // nothing to push off: only the jet can do it, and only with the energy
    if (v[3] > 0 && v[4] === 0 && (!jet || (v[0] > 0 && this.mech.energy >= JET_COST))) {
      // A jump with nothing in the tank is a weak one.
      const hj = this.heft(REF, 0.3) * (jet || this.moveBurst(JUMP_COST) === 1 ? 1 : 0.75);
      if (v[1] > 0) {
        this.boostAll(0, Math.min(0, -JUMP * hj * this.boost('jump') - vel.y));
        v[1] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 0 });
      } else if (v[2] !== 0) {
        const away = -Math.sign(v[2]), kick = this.has('kickBoost');
        this.boostAll(away * WALL_JUMP_X * (kick ? KICK_X : 1) * hj - vel.x, -WALL_JUMP_Y * (kick ? KICK_Y : 1) * hj - vel.y);
        v[2] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 2 });
      } else {
        this.mech.energy -= JET_COST;
        v[0]--; v[3] = 0; v[5] = 1;
        this.boostAll(0, Math.min(0, -JUMP * 0.97 * hj * this.boost('jump') - vel.y)); this.fx('jump', { k: 1 });
      }
    }

    if (v[5] && (vel.y >= 0 || (ground && v[4] === 0))) v[5] = 0;
    if (!ground && !cling) {
      let ay = 0;
      const claws = wall && wall === dir && this.has('wallClaws') && !this.down(BTN.DOWN);
      const stomp = this.has('stomp');
      if (claws && vel.y > -1) ay += Math.max(-70, Math.min(70, -vel.y / DT)) - GRAVITY;    // claws: hang there
      else if (wall && wall === dir && vel.y > SLIDE) ay -= Math.min((vel.y - SLIDE) / DT, 70);   // wall slide
      if (this.down(BTN.DOWN) && vel.y < (stomp ? STOMP_MAX : 34)) ay += stomp ? STOMP_FALL : 45;   // fast fall
      else if (v[5] && !this.down(BTN.JUMP) && vel.y < -3) ay += 34;                         // short hop
      else if (ext && !v[5] && this.down(BTN.JUMP)) ay -= this.lift(vel.y);                  // jetpack, glide
      if (ay) body.applyForceToCenter(Vec2(0, ay * m), true);
    }
    if (mag) { const u = body.getLinearVelocity(); v[11] = u.x - gvx; v[12] = u.y - gvy; v[13] = ground ? 1 : 0; }
  }

  // Holding jump in the air once the jump's own rise is over: the Jetpack climbs slowly on energy (and with the
  // pool empty it stays dry until there is some again); Glide Fins slow a fall. Returns the upward acceleration.
  lift(vy) {
    const v = this.v;
    if (this.meta.jetpack) {
      if (v[14] && this.mech.energy >= JETPACK_RELIGHT) v[14] = 0;
      const thrust = GRAVITY + Math.max(-GRAVITY, Math.min(JETPACK_ACC * this.heft(REF), (vy + JETPACK_CLIMB) / DT));
      if (!v[14] && thrust > 0) {
        if (this.drain(JETPACK_COST)) return thrust;
        v[14] = 1;
      }
    }
    if (this.has('glideFins') && vy > GLIDE) return Math.min((vy - GLIDE) / DT, GLIDE_ACC);
    return 0;
  }

  // Mag Boots: on the ground, whatever changed its speed since last tick beyond what its own leg could do (a hit,
  // a blast, a ram) is mostly undone. A wall that stops it is not a hit, nor is a landing or its own jump.
  magBoots(ground, gvx, gvy, walled) {
    const v = this.v, vel = this.core.getLinearVelocity();
    if (!ground || !v[13] || v[4] > 0 || v[5]) return;
    const dx = walled ? 0 : vel.x - gvx - v[11], dy = Math.min(0, vel.y - gvy - v[12]);
    const d = Math.hypot(dx, dy);
    if (d > MAG_MIN) { const k = MAG_HOLD * (d - MAG_MIN) / d; this.boostAll(-dx * k, -dy * k); }
  }

  // Pogo and Stomp. In the air it remembers how fast it is falling; the tick it lands, it acts on that.
  land(ground) {
    const v = this.v, vel = this.core.getLinearVelocity();
    if (!ground) {
      v[6] = Math.max(0, vel.y);
      if (this.down(BTN.DOWN) && this.has('stomp')) v[7] = 1;
      return;
    }
    const fall = v[6], armed = v[7];
    v[6] = v[7] = 0;
    if (this.meta.pogo && fall > POGO_MIN) {
      if (this.sim.auth) this.stompUnder(fall);
      if (this.down(BTN.JUMP) && v[4] === 0) {
        // Every piece leaves the ground at the same speed: a little more than its jump's, more off a big drop.
        const hj = this.heft(REF, 0.3) * (this.moveBurst(JUMP_COST) === 1 ? 1 : 0.75) * this.boost('jump');
        const up = Math.max(POGO_UP, Math.min(POGO_CAP, fall * POGO_KEEP)) * hj;
        for (const ent of this.mech.ents) {
          const b = ent.body;
          b.applyLinearImpulse(Vec2(0, (-up - b.getLinearVelocity().y) * b.getMass()), b.getWorldCenter(), true);
        }
        v[1] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 0 });
      }
    }
    if (armed && fall >= STOMP_MIN) this.shockwave(fall);
  }

  // Pogo: whatever it came down on (a mech, through its core, or a prop) takes a stomp.
  stompUnder(fall) {
    const hit = [];
    for (const b of [this.foot.body, this.core]) {
      for (let ce = b.getContactList(); ce; ce = ce.next) {
        const c = ce.contact, other = ce.other;
        if (!other.isDynamic() || !c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
        const ent = other.getUserData();
        if (!ent || ent.isGround || ent.mech === this.mech) continue;
        const wm = c.getWorldManifold(null);
        if (!wm) continue;
        const ny = c.getFixtureA().getBody() === b ? wm.normal.y : -wm.normal.y;
        const target = ent.mech ? ent.mech.core : ent;
        if (ny <= 0.5 || hit.includes(target)) continue;
        hit.push(target);
        this.sim.damage(target, (fall - POGO_MIN) * POGO_DMG, this.pid, 'kinetic');
      }
    }
  }

  // Stomp: a shockwave from where it lands. Like a blast (Sim.explode) its damage and shove fall off to nothing
  // at the edge, but it throws things outward and up off the floor, and leaves its own mech alone.
  shockwave(fall) {
    const sim = this.sim, p = this.foot.body.getPosition(), x = p.x, y = p.y + FH;
    this.fx('slamLand', { x: this.mech.x, y: this.mech.y, s: fall });
    if (!sim.auth) return;
    const r = STOMP_R + fall * 0.05, dmg = fall * STOMP_DMG, imp = fall * STOMP_SHOVE;
    for (const ent of sim.entsInCircle(x, y, r)) {
      if (ent.mech === this.mech) continue;
      const b = ent.body;
      if (b.isStatic() || b.isKinematic()) { if (ent.hp != null) sim.damage(ent, dmg * 0.5, this.pid, 'blast'); continue; }
      const c = b.getWorldCenter();
      const d = Math.hypot(c.x - x, c.y - y), f = Math.max(0, 1 - d / r);
      if (f <= 0) continue;
      let ux = (c.x - x) / (d || 1), uy = (c.y - y) / (d || 1) - 0.6;
      const n = Math.hypot(ux, uy) || 1;
      ux /= n; uy /= n;
      const mass = b.getMass(), dv = Math.min((imp * f) / Math.max(mass, 0.2), 30);
      b.applyLinearImpulse(Vec2(ux * dv * mass, uy * dv * mass), c, true);
      if (!ent.mech || ent.kind.vital) sim.damage(ent, dmg * f, this.pid, 'blast', c.x, c.y);
    }
  }

  // Slide: S while running (with the energy for it) throws it into a fast skid for half a second; leaving the
  // ground ends it, keeping the speed. Returns the skid's direction while one is on, else 0.
  slide(ground, gvx, dir) {
    const v = this.v, vel = this.core.getLinearVelocity();
    if (v[9] > 0) v[9]--;
    if (v[8] && !ground) v[8] = 0;
    if (v[8]) { const s = Math.sign(v[8]); v[8] -= s; return s; }
    if (!ground || v[9] > 0 || !dir || !this.justDown(BTN.DOWN) || (vel.x - gvx) * dir < RUN * 0.5 || !this.spend(SLIDE_COST)) return 0;
    v[8] = dir * (SLIDE_T - 1); v[9] = SLIDE_CD;
    this.boostAll(dir * SLIDE_V * this.boost('run') + gvx - vel.x, 0);
    this.fx('dash', { x: this.mech.x, y: this.mech.y });
    return dir;
  }

  // Spider Legs: on a wall or under a ceiling it holds on, and the movement keys walk it along (W/S up and down a
  // wall, A/D along a ceiling). Pressing away from a wall, S under a ceiling, a jump (on a wall: without W held,
  // or pressing away) or an empty tank lets go;
  // climbing off the top of a wall with W held it pulls itself up over the edge. Returns what it clings to:
  // 0, the wall's side (+-1), or 2 for a ceiling.
  cling(ground, wall, dir) {
    const v = this.v, body = this.core, vel = body.getLinearVelocity(), m = this.mass();
    let mode = 0;
    if (!ground && v[4] === 0) {
      if (!this.down(BTN.DOWN) && underCeiling(body)) mode = 2;
      // With a jump waiting it kicks off instead, unless W is held: W is the jump key too by default, and on a
      // wall it climbs.
      else if (wall && dir !== -wall && (v[3] === 0 || this.down(BTN.UP))) mode = wall;
      if (mode && !this.drain(CLING_COST)) mode = 0;
      if (mode === 1 || mode === -1) v[3] = 0;
    }
    if (mode === 2 && v[3] > 0) {
      // Push off the ceiling, down and away.
      this.boostAll(0, Math.max(0, CEIL_PUSH - vel.y));
      v[3] = 0; v[4] = 8; v[10] = 0; this.fx('jump', { k: 2 });
      return 0;
    }
    if (!mode && (v[10] === 1 || v[10] === -1) && !wall && !ground && v[4] === 0 && this.down(BTN.UP)) {
      this.boostAll(v[10] * MANTLE_X - vel.x, Math.min(0, -MANTLE_Y - vel.y));   // over the top
      v[4] = 6;
    }
    const h = this.heft(REF), acc = CLIMB_ACC * h;
    if (mode === 2) {
      const ax = Math.max(-acc, Math.min(acc, (dir * CLIMB * h - vel.x) / DT));
      body.applyForceToCenter(Vec2(ax * m, -(GRAVITY + PRESS) * m), true);
    } else if (mode) {
      // Up or down the wall at a walk. Rising faster than that (a jump), gravity alone slows it to the walk.
      const want = ((this.down(BTN.DOWN) ? 1 : 0) - (this.down(BTN.UP) ? 1 : 0)) * CLIMB * h;
      const ay = vel.y < want ? 0 : Math.max(-acc, Math.min(acc, (want - vel.y) / DT)) - GRAVITY;
      body.applyForceToCenter(Vec2(mode * PRESS * m, ay * m), true);
    }
    v[10] = mode;
    return mode;
  }
}

// True when `body` is pressed against something that does not move above it (a ceiling).
function underCeiling(body) {
  for (let ce = body.getContactList(); ce; ce = ce.next) {
    const c = ce.contact;
    if (ce.other.isDynamic() || !c.isTouching() || c.getFixtureA().isSensor() || c.getFixtureB().isSensor()) continue;
    const wm = c.getWorldManifold(null);
    if (!wm) continue;
    if ((c.getFixtureA().getBody() === body ? wm.normal.y : -wm.normal.y) < -0.5) return true;
  }
  return false;
}

export class SpringLegs extends Walker {
  static meta = {
    ...Walker.meta, id: 'springLegs', parent: 'walker', cost: 2, name: 'Spring Leg',
    desc: 'Platformer on a coiled leg: 10% faster on the ground and jumps 20% harder.',
    boost: { run: 1.1, jump: 1.2 },
  };
}

export class JumpJets extends Walker {
  static meta = {
    ...Walker.meta, id: 'jumpJets', parent: 'walker', cost: 2, name: 'Jump Jets', airJumps: 1,
    desc: 'Platformer with a jet under the foot: one more jump in mid-air, for 8 energy. Touching a wall or the ground rearms it.',
  };
}

export class Pogo extends SpringLegs {
  static meta = {
    ...SpringLegs.meta, id: 'pogo', parent: 'springLegs', cost: 2, name: 'Pogo', pogo: true,
    desc: 'Spring Leg that never stops: hold jump and it rebounds off every landing, higher than its jump (higher still off a big drop). Whatever it lands on gets stomped, harder the faster it fell.',
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump or rebound`,
  };
}

export class Jetpack extends JumpJets {
  static meta = {
    ...JumpJets.meta, id: 'jetpack', parent: 'jumpJets', cost: 2, name: 'Jetpack', jetpack: true,
    desc: `Jump Jets with a real tank: hold jump after the jump to hover and climb slowly, for ${JETPACK_COST} energy a second. When the pool runs dry it drops.`,
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump · ${JET_COST} per air jump · ${JETPACK_COST}/s hovering`,
  };
}

export class SpiderLegs extends Walker {
  static meta = {
    ...Walker.meta, id: 'spiderLegs', parent: 'walker', cost: 2, name: 'Spider Legs', spider: true,
    desc: 'Platformer that walks on walls and ceilings: it holds on to whatever it touches, W/S climb a wall, A/D cross a ceiling; jump, or away and jump, pushes off. Holding on costs a trickle of energy.',
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump · ${CLING_COST}/s clinging`,
    mods: Walker.meta.mods.filter((m) => m.id !== 'wallClaws'),   // it holds on to walls anyway
  };
}
