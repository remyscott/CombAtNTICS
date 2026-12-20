// Platformer: a torso riding on one sprung foot, like n-gon's player. The foot is a real body: it is what
// stands on the ground, it soaks up landings on its spring, and "am I standing?" means "is the foot down?".
// Runs and jumps like a platform-game hero: wall slide and wall jump, fast-fall with S, and a short hop when
// Space is released early. One jump per take-off; the Jump Jets upgrade adds a second in the air. Running and jumping cost a little energy; with none it limps.
// Variants: Spring Leg (and on it the Pogo, which rebounds off every landing while jump is held and stomps what
// it lands on), Jump Jets (and on them the Jetpack, which hovers on energy while jump is held), and the Spider
// Monkey (id spiderLegs), which throws itself off any wall or ceiling its (drawn-only) arms can reach. Mods (meta.mods) add claws, a stomp, mag boots, glide fins, a slide and a
// harder wall kick; every variant takes them. Two more are a variant's own: Stiff Spring (the Spring Leg and the Pogo)
// and Lean Jets (the Jetpack).
import { Vec2, WheelJoint } from 'planck';
import { defineKind, poly, box } from '../../kinds.js';
import { BTN, DT, GRAVITY } from '../../constants.js';
import { Part } from '../part.js';
import { footing } from './footing.js';
import { nearestHold } from '../../holds.js';
import { MOMENTUM_MOD, carry, carryOf, buildOf, strideTop, nextStride, ramK, SPEED_CAP, PLANTED_TAKEN } from './momentum.js';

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
const CLING_COST = 2, MANTLE_X = 3;
const STOMP_FALL = 90, STOMP_MAX = 42, STOMP_MIN = 16, STOMP_R = 2.5, STOMP_DMG = 0.6, STOMP_SHOVE = 0.3;
const MAG_MIN = 2.5, MAG_HOLD = 0.8;   // a change of speed it shrugs off entirely; the share of the rest it undoes
const GLIDE = 3, GLIDE_ACC = 60;
const SLIDE_V = 16, SLIDE_T = 30, SLIDE_CD = 66, SLIDE_COST = 3;   // speed, ticks, cooldown ticks from the start, energy
const KICK_X = 1.4, KICK_Y = 1.15;
// Stiff Spring: jumps STIFF times as high, measured in the sim (a jump's take-off speed times the root of that would only
// make it 12.7% higher: the leg's push-off loses more of a faster jump, so STIFF_V is a little over the root). Lean Jets:
// the jets' energy times LEAN.
const STIFF = 1.15, STIFF_V = 1.085, LEAN = 0.75;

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
    desc: `Runs at ${RUN} m/s. Jump with Space, slide down walls and jump off them. Costs ${RUN_COST} energy a second running and ${JUMP_COST} a jump.`,
    airJumps: 0,   // jumps it may make without touching anything (Jump Jets: 1)
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump`,
    mods: [
      { id: 'wallClaws', name: 'Wall Claws', cost: 1, desc: 'Stick to a wall while you lean into it instead of sliding down. S lets go.' },
      { id: 'stomp', name: 'Stomp', cost: 2, desc: `Hold S in the air to dive faster. Landing at ${STOMP_MIN} m/s or more makes a shockwave: ${STOMP_DMG} damage per m/s fallen, ${STOMP_R} m radius or more.` },
      { id: 'magBoots', name: 'Mag Boots', cost: 1, desc: `On the ground, you cancel ${Math.round(MAG_HOLD * 100)}% of the knockback from hits and blasts.` },
      { id: 'glideFins', name: 'Glide Fins', cost: 1, desc: `Hold jump while falling to glide down at ${GLIDE} m/s. No energy cost.` },
      { id: 'slide', name: 'Slide', cost: 1, desc: `Press S while running to slide at ${SLIDE_V} m/s for ${SLIDE_T / 60} s. Costs ${SLIDE_COST} energy, ${SLIDE_CD / 60 } s between slides. Jump out to keep the speed.` },
      { id: 'kickBoost', name: 'Kick-Off Boost', cost: 1, desc: 'Wall jumps go 40% further out and 15% higher.' },
      MOMENTUM_MOD,
    ],
    tags: ['ground', 'mobility'],
    stats: { Speed: 4, Agility: 5, Toughness: 3 },
  };

  build() {
    const x = this.mech.spawnX, y = this.mech.spawnY;
    this.mech.core = this.spawn('walkerCore', { x, y });
    // Spider Legs has no foot: its legs (no bodies; see reach() and support()) hold the torso up.
    this.foot = null;
    if (!this.meta.spider) {
      this.foot = this.spawn('walkerFoot', { x, y: y + FOOT_Y });
      // A WheelJoint is a spring along one axis; both bodies have fixed rotation, so the foot only pumps up and down.
      this.leg = this.joint(new WheelJoint({ frequencyHz: 9, dampingRatio: 0.9 }, this.core, this.foot.body, Vec2(x, y + FOOT_Y), Vec2(0, 1)));
    }
    // [air jumps left, coyote ticks, wall memory (signed ticks: + = wall on the right), jump buffer, lockout,
    //  1 while rising from its own jump (only then does letting go of Space cut the jump short)]
    this.v = [this.meta.airJumps, 0, 0, 0, 0, 0];
    // A build with a variant's trick or any mod keeps more: [6] how fast it was falling last tick in the air,
    // [7] 1 once a stomp dive is under way, [8] slide ticks left (signed by direction), [9] slide cooldown,
    // [10] what it clung to last tick (wall side +-1, ceiling 2), [11, 12] mag boots: its velocity over the
    // ground at the end of last tick, [13] 1 if it was on the ground then, [14] 1 while the jetpack is dry.
    // Stiff Spring raises every jump (and the Pogo's rebound) by its height, through its take-off speed (STIFF_V);
    // Lean Jets cheapens the jets (the air jump and the hover). Both are fixed with the build.
    this.jumpK = this.boost('jump') * (this.has('stiffSpring') ? STIFF_V : 1);
    this.jetK = this.has('leanJets') ? LEAN : 1;
    // [15] its stride (bodies/momentum.js), [16] the speed it is carrying (signed; 0: none); Spider Legs: [17, 18]
    // where its swing holds, [19] the swing's length (0: none), [20] ticks it still holds what went out of reach.
    this.v.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    if (this.meta.spider) this.v.push(0, 0, 0, 0);
    this.carryK = carryOf(this.has('momentum'));
    this.buildK = buildOf(this.has('momentum'));
  }

  // On the ground (or clinging) it takes a little less (bodies/momentum.js: planted); its hits land harder the
  // faster it is going (ram). Server only, as all damage is.
  damageScale() { return this.mech.planted ? PLANTED_TAKEN : 1; }
  contactDealt(d, att, vic) {
    const a = att.body.getLinearVelocity(), b = vic.body.getLinearVelocity();
    return d * ramK(Math.hypot(a.x - b.x, a.y - b.y));
  }

  // How far over a one-way deck its hull still stands on it (shared/sim/decks.js): the spider's legs hold it well up.
  get deckReach() { return this.meta.spider ? STAND_RANGE - HH : undefined; }

  step() {
    const body = this.core, v = this.v, m = this.mass();
    const vel = body.getLinearVelocity();
    // Standing is the foot's business (Spider Legs: a floor in its legs' reach); walls can be met by either piece.
    let ground = false, gvx = 0, gvy = 0, right = false, left = false;
    if (this.foot) { const tf = this.touching(this.foot.body); ({ ground, gvx, gvy, right, left } = tf); }
    const tc = this.touching(body);
    if (tc.ground && !ground) { ground = true; gvx = tc.gvx; gvy = tc.gvy; }
    right = right || tc.right; left = left || tc.left;
    const reach = this.meta.spider ? this.reach(right ? 1 : left ? -1 : 0) : null;
    if (reach && reach.floorD <= STAND_RANGE * this.mech.scale && !ground) { ground = true; gvx = reach.gvx; gvy = reach.gvy; }
    const dir = (this.down(BTN.RIGHT) ? 1 : 0) - (this.down(BTN.LEFT) ? 1 : 0);
    const wall = ground ? 0 : right ? 1 : left ? -1 : 0;
    const ext = true;   // (every walker keeps the extra state now: its stride is there)
    const mag = this.has('magBoots');
    if (mag) this.magBoots(ground, gvx, gvy, right || left);

    if (v[4] > 0) v[4]--;
    if (ground && v[4] === 0) { v[0] = this.meta.airJumps; v[1] = 6; } else if (v[1] > 0) v[1]--;
    if (wall) { v[2] = wall * 8; v[0] = this.meta.airJumps; } else if (v[2]) v[2] -= Math.sign(v[2]);
    if (this.justDown(BTN.JUMP)) v[3] = 7; else if (v[3] > 0) v[3]--;
    if (ext) this.land(ground);
    const slide = this.has('slide') ? this.slide(ground, gvx, dir) : 0;
    const swinging = this.meta.spider ? this.swing(ground, dir, reach) : false;
    const cling = reach && !swinging ? this.scramble(ground, dir, reach) : 0;
    if (swinging) v[10] = 0;
    if (reach && ground && v[4] === 0 && !cling) this.support(reach, gvy);
    this.mech.planted = ground || !!cling;
    if (!this.meta.spider && dir && (dir === 1 ? right : left) && v[4] === 0) this.mantle(dir);

    // Run: steer the horizontal speed towards the target, relative to whatever it stands on. (Not while it
    // clings, which steers itself; in a slide the target is the skid's.)
    // Faster than it runs, the way it is running (a dash, a fling, a slope), it keeps the speed and only bleeds it;
    // held at its top speed its stride lengthens and the top speed climbs (bodies/momentum.js).
    const drive = dir && !cling ? this.moveEnergy(RUN_COST) : 1;
    const pace = footing(this.mech), base = RUN * this.boost('run') * drive * pace;
    const along = (vel.x - gvx) * dir;
    const run = Math.min(SPEED_CAP, strideTop(base, v[15], this.buildK));
    v[15] = nextStride(v[15], ground && !slide, dir, along, run, base);
    // Carrying, it holds the speed it had last tick less the bleed, not what the foot's friction has left of it
    // (but never more than a little over what it has: a wall or a hit that stopped it stopped it).
    const over = slide ? Math.max(run, SLIDE_V * this.boost('run')) : run;
    let kept = null;
    if (ground && carry(dir, along, over, this.carryK) !== null) {
      const was = v[16] * dir > 0 ? Math.abs(v[16]) : along;
      kept = Math.max(over, Math.min(was - this.carryK * DT, along + CARRY_SLIP));
      v[16] = dir * kept;
    } else if (ground || !dir || v[16] * dir <= 0) v[16] = 0;
    let a = 0;
    if (cling || swinging) a = 0;
    else if (kept !== null) a = (dir * kept + gvx - vel.x) / DT;
    else if (slide) a = (slide * SLIDE_V * this.boost('run') + gvx - vel.x) / DT;   // the skid holds its speed
    else if (ground) a = (dir * run + gvx - vel.x) / DT;
    else if (dir && vel.x * dir < run) a = (dir * run - vel.x) / DT;
    const cap = ground ? GROUND_ACC : AIR_ACC;
    if (a > cap) a = cap; else if (a < -cap) a = -cap;
    if (wall && wall === dir && !cling && !swinging) a = dir * 4;      // lean on the wall, do not grind into it
    if (a) body.applyForceToCenter(Vec2(a * m * this.heft(REF), 0), true);

    const jet = v[1] <= 0 && v[2] === 0;   // nothing to push off: only the jet can do it, and only with the energy
    if (v[3] > 0 && v[4] === 0 && (!jet || (v[0] > 0 && this.mech.energy >= JET_COST * this.jetK))) {
      // A jump with nothing in the tank is a weak one.
      const hj = this.heft(REF, 0.3) * (jet || this.moveBurst(JUMP_COST) === 1 ? 1 : 0.75) * pace;
      if (v[1] > 0) {
        this.boostAll(0, Math.min(0, -JUMP * hj * this.jumpK - vel.y));
        v[1] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 0 });
      } else if (v[2] !== 0) {
        const away = -Math.sign(v[2]), kick = this.has('kickBoost');
        this.boostAll(away * WALL_JUMP_X * (kick ? KICK_X : 1) * hj - vel.x, -WALL_JUMP_Y * (kick ? KICK_Y : 1) * hj - vel.y);
        v[2] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 2 });
      } else {
        this.mech.energy -= JET_COST * this.jetK;
        v[0]--; v[3] = 0; v[5] = 1;
        this.boostAll(0, Math.min(0, -JUMP * 0.97 * hj * this.jumpK - vel.y)); this.fx('jump', { k: 1 });
      }
    }

    if (v[5] && (vel.y >= 0 || (ground && v[4] === 0))) v[5] = 0;
    if (!ground && !cling && !swinging) {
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
      const thrust = GRAVITY + Math.max(-GRAVITY, Math.min(JETPACK_ACC * this.heft(REF), (vy + JETPACK_CLIMB * footing(this.mech)) / DT));
      if (!v[14] && thrust > 0) {
        if (this.drain(JETPACK_COST * this.jetK)) return thrust;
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
        const hj = this.heft(REF, 0.3) * (this.moveBurst(JUMP_COST) === 1 ? 1 : 0.75) * this.jumpK;
        const up = Math.max(POGO_UP, Math.min(POGO_CAP, fall * POGO_KEEP)) * hj;
        for (const ent of this.mech.ents) {
          const b = ent.body;
          b.applyLinearImpulse(Vec2(0, (-up * footing(this.mech) - b.getLinearVelocity().y) * b.getMass()), b.getWorldCenter(), true);
        }
        v[1] = 0; v[3] = 0; v[4] = 8; v[5] = 1; this.fx('jump', { k: 0 });
      }
    }
    if (armed && fall >= STOMP_MIN) this.shockwave(fall);
  }

  // Pogo: whatever it came down on (a mech, through its core, or a prop) takes a stomp.
  stompUnder(fall) {
    const hit = [];
    for (const b of this.foot ? [this.foot.body, this.core] : [this.core]) {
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
    const sim = this.sim, p = this.foot ? this.foot.body.getPosition() : this.core.getPosition();
    const x = p.x, y = this.foot ? p.y + FH : p.y + STAND * this.mech.scale;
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
    // (going faster than the skid already, it keeps its speed)
    this.boostAll(dir * Math.min(SPEED_CAP, Math.max(SLIDE_V * this.boost('run'), (vel.x - gvx) * dir)) + gvx - vel.x, 0);
    this.fx('dash', { x: this.mech.x, y: this.mech.y });
    return dir;
  }

  // Spider Monkey (meta.spider): four long arms (drawn by the client; they have no bodies) stand it on any floor
  // below and catch any wall or ceiling within REACH of the torso. It moves the way a Gorilla Tag player does: by
  // shoving itself off whatever its hands are on. Held on something, the movement keys scramble it that way hard
  // (SCRAMBLE_ACC, up to SCRAMBLE_TOP, gravity held off; pressing into a wall goes up it), and with no key the hands
  // grip and stop it (once it has taken hold: a hand only takes hold with a key held). Jump throws it the way the keys point (none: off what it holds; W, the jump key, points up),
  // on top of the speed it already has, so throw-catch-throw chains build speed. Nothing slows it when a hand
  // lands: only gripping (no key) does. Pressing away from the only thing in reach, or S under a ceiling, lets go.
  // An empty tank lets go. Returns 1 while it holds on (scrambling or gripping), else 0.
  scramble(ground, dir, r) {
    const v = this.v, body = this.core, vel = body.getLinearVelocity(), m = this.mass(), sc = this.mech.scale;
    // What it holds: a wall, the ceiling or a background hold in reach, or (for HOLD_MEMORY ticks after the last went
    // out of reach, rounding a corner) what it held a moment ago.
    const touch = !!(r.side || r.up || r.bg);
    if (touch) v[20] = HOLD_MEMORY; else if (v[20] > 0) v[20]--;
    const hold = touch || (v[10] === 1 && v[20] > 0);
    let dx = dir, dy = (this.down(BTN.DOWN) ? 1 : 0) - (this.down(BTN.UP) ? 1 : 0);
    if (r.side && dx === r.side && !dy) dy = -1;                       // into a wall: up it
    if (dy < 0 && r.up && !r.side && r.upD < HANG * sc) dy = 0;          // not up into the ceiling it hangs from
    if (v[3] > 0 && v[4] === 0 && (hold || ground)) { this.toss(dx, dy, r, ground); v[10] = 0; return 0; }
    // On the floor it runs, unless it is going up a wall from it.
    if (!hold || v[4] > 0 || (ground && !(r.side && dir === r.side) && dy >= 0)) { v[10] = 0; return 0; }
    // A key takes hold; only then does letting go of the keys grip (a plain jump past a wall does not stick).
    if (!dx && !dy && v[10] !== 1) return 0;
    if (!this.drain(CLING_COST)) { v[10] = 0; return 0; }
    const h = this.heft(REF);
    let ax, ay;
    if (dx || dy) {
      const n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n, along = vel.x * ux + vel.y * uy;
      const top = SCRAMBLE_TOP * h * footing(this.mech);
      const push = along >= top ? 0 : Math.min(SCRAMBLE_ACC * h, (top - along) / DT);
      // Across the push, the hands drag a little at it (so a scramble turns), never along it.
      const cx = vel.x - ux * along, cy = vel.y - uy * along;
      ax = ux * push - cx * SCRAMBLE_TURN; ay = uy * push - cy * SCRAMBLE_TURN - GRAVITY;
    } else {
      const k = GRIP * h;
      ax = Math.max(-k, Math.min(k, -vel.x / DT));
      ay = Math.max(-k, Math.min(k, -vel.y / DT)) - GRAVITY;
    }
    // Drifting out towards the end of its reach with no key held away from what it holds, the arms draw it back in;
    // nearer than that they leave its distance alone (it may hang well off a ceiling or a wall).
    const R = REACH * sc;
    if (r.hd < Infinity && r.hd > TETHER * R) {
      const n = Math.hypot(dx, dy), away = n && (dx * r.hx + dy * r.hy) / n < -0.3;
      if (!away) {
        const k = (r.hd - TETHER * R) * TETHER_K, out = Math.max(0, -(vel.x * r.hx + vel.y * r.hy)) * TETHER_C;
        ax += r.hx * (k + out); ay += r.hy * (k + out);
      }
    }
    body.applyForceToCenter(Vec2(ax * m, ay * m), true);
    v[10] = 1;
    return 1;
  }

  // Spider Monkey: the throw (see scramble). From the floor it is a leap, mostly up; under a ceiling
  // with nothing else, never up into it.
  toss(dx, dy, r, ground) {
    const v = this.v, vel = this.core.getLinearVelocity();
    if (!dx && !dy) {
      if (r.side) { dx = -r.side; dy = -1; } else if (r.up) dy = 1; else dy = -1;
    }
    const hj = this.heft(REF, 0.3) * (this.moveBurst(JUMP_COST) === 1 ? 1 : 0.75) * footing(this.mech) * this.jumpK;
    if (ground) {
      // A leap: a full jump up, and LEAP_X more the way it runs (never past SPEED_CAP).
      const nx = Math.abs(vel.x + dx * LEAP_X) > SPEED_CAP ? vel.x : vel.x + dx * LEAP_X;
      this.boostAll(nx - vel.x, Math.min(0, -JUMP * hj - vel.y));
      v[1] = 0; v[3] = 0; v[4] = PUSH_LOCK; v[5] = 1; this.fx('jump', { k: 0 });
      return;
    }
    if (r.up && !r.side && dy < 0) { dy = 0; if (!dx) dy = 1; }
    const n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n;
    const now = vel.x * ux + vel.y * uy;
    const out = Math.max(now + THROW_ADD, THROW_MIN) * hj * (uy < 0 ? THROW_UP : 1);
    let nx = vel.x + ux * (out - now), ny = vel.y + uy * (out - now);
    const sp = Math.hypot(nx, ny);
    if (sp > SPEED_CAP) { nx *= SPEED_CAP / sp; ny *= SPEED_CAP / sp; }
    this.boostAll(nx - vel.x, ny - vel.y);
    v[1] = 0; v[2] = 0; v[3] = 0; v[4] = PUSH_LOCK; v[5] = 1; this.fx('jump', { k: 2 });
  }

  // Spider Monkey in the air with nothing in reach: a press of jump with a ceiling or the underside of a ledge
  // within SWING_REACH above throws a long arm up to it, and while jump is held it swings from there like a
  // pendulum. A/D pump the swing, S lets the arm out; letting go of jump flies off with every bit of the speed (and
  // SWING_KICK more). Landing or an empty tank ends it. Returns whether it is swinging.
  swing(ground, dir, r) {
    const v = this.v, body = this.core, sc = this.mech.scale;
    const p = body.getPosition(), vel = body.getLinearVelocity();
    if (!v[19]) {
      // (A fresh press, never a jump still held from the floor: a held jump is a full-height jump.)
      if (ground || r.side || r.up || r.bg || !(v[3] > 0 && v[4] <= PUSH_LOCK - 3)) return false;
      const fwd = dir || Math.sign(vel.x) || 1, R = SWING_REACH * sc;
      for (const a of SWING_RAYS) {
        const ang = -Math.PI / 2 + fwd * a;
        const hit = this.sim.raycast(p.x, p.y, p.x + Math.cos(ang) * R, p.y + Math.sin(ang) * R, ANCHOR);
        if (!hit || hit.fraction * R < SWING_MIN * sc || hit.ny < 0.3) continue;   // (a ceiling or the underside of a ledge)
        v[17] = hit.x; v[18] = hit.y; v[19] = hit.fraction * R; v[3] = 0;
        this.fx('swing', { x: hit.x, y: hit.y });
        return true;
      }
      return false;
    }
    if (ground || !this.down(BTN.JUMP) || !this.drain(CLING_COST)) {
      if (!ground && !this.down(BTN.JUMP)) {
        const sp = Math.hypot(vel.x, vel.y) || 1;
        this.boostAll(vel.x / sp * SWING_KICK, vel.y / sp * SWING_KICK);
      }
      v[19] = 0; v[4] = 6;
      this.fx('swing', { off: 1 });
      return false;
    }
    const dx = p.x - v[17], dy = p.y - v[18], dist = Math.hypot(dx, dy) || 1, ux = dx / dist, uy = dy / dist;
    // S lets the leg out. (Nothing draws it in: W is the jump key too by default, and jump is held throughout.)
    if (this.down(BTN.DOWN)) v[19] = Math.min(SWING_REACH * sc, v[19] + SWING_REEL * DT);
    // The leg is a rope: no further than its length; past it, it is drawn back.
    const vr = vel.x * ux + vel.y * uy, want = dist > v[19] ? -(dist - v[19]) * 6 : Infinity;
    let bx = 0, by = 0;
    if (vr > want) { bx -= ux * (vr - want); by -= uy * (vr - want); }
    // Pumping: a push along the swing, the way A/D point, while it hangs below.
    if (dir && uy > 0.2) {
      let tx = -uy, ty = ux;
      if (tx * dir < 0) { tx = -tx; ty = -ty; }
      const k = SWING_PUMP * this.heft(REF) * DT;
      bx += tx * k; by += ty * k;
    }
    if (bx || by) this.boostAll(bx, by);
    return true;
  }

  // A walker pressing into a wall whose top is a little over its head heaves itself up onto it.
  mantle(dir) {
    const v = this.v, p = this.core.getPosition(), sc = this.mech.scale, vel = this.core.getLinearVelocity();
    if (vel.y < -4) return;
    const head = p.y - HH * sc, reach = HW * sc + 0.45 * sc, feet = p.y + (FOOT_Y + FH) * sc;
    const high = head - LEDGE * sc;
    if (this.sim.raycast(p.x, high, p.x + dir * reach, high, ANCHOR)) return;   // the wall goes on up
    const top = this.sim.raycast(p.x + dir * reach, high, p.x + dir * reach, feet, ANCHOR);
    if (!top || top.ny > -0.6) return;
    const rise = feet - top.y;
    if (rise < 0.25 || rise > (LEDGE + HH * 2 + FOOT_Y) * sc) return;
    this.boostAll(dir * MANTLE_X - vel.x, Math.min(0, -Math.sqrt(2 * GRAVITY * (rise + 0.3)) - vel.y));
    v[4] = 8;
  }

  // Spider Legs on a floor: the legs push the torso up to stand STAND over it, springy, never pulling it down.
  support(r, gvy) {
    const vel = this.core.getLinearVelocity();
    const ay = (r.floorD - STAND * this.mech.scale) * STAND_K - (vel.y - gvy) * STAND_C - GRAVITY;
    if (ay < 0) this.core.applyForceToCenter(Vec2(0, Math.max(-STAND_MAX, ay) * this.mass()), true);
  }

  // What the legs can reach, by raycasts from the torso: the nearest wall on either side (and whether there is one
  // on the other side too), a ceiling overhead, and a floor below (how far down, and how fast it moves).
  reach(wall) {
    const p = this.core.getPosition(), R = REACH * this.mech.scale;
    const out = this._reach || (this._reach = {});
    const bg = nearestHold(this.sim.map, p.x, p.y, R);
    let l = wall === -1 ? 0 : Infinity, rt = wall === 1 ? 0 : Infinity, up = Infinity, fl = Infinity, gvx = 0, gvy = 0;
    for (const a of REACH_RAYS) {
      const hit = this.sim.raycast(p.x, p.y, p.x + Math.cos(a) * R, p.y + Math.sin(a) * R, FOOTING);
      if (!hit) continue;
      const d = hit.fraction * R;
      if (hit.nx < -0.6) rt = Math.min(rt, d * Math.cos(a));
      else if (hit.nx > 0.6) l = Math.min(l, -d * Math.cos(a));
      else if (hit.ny > 0.6) up = Math.min(up, -d * Math.sin(a));
      else if (hit.ny < -0.6 && d * Math.sin(a) < fl) {
        fl = d * Math.sin(a);
        const u = hit.ent.body.getLinearVelocity(); gvx = u.x; gvy = u.y;
      }
    }
    const hasR = rt < Infinity, hasL = l < Infinity;
    out.side = hasR && (!hasL || rt <= l) ? 1 : hasL ? -1 : 0;
    out.sideD = out.side === 1 ? rt : l;
    out.other = hasR && hasL;
    out.up = up < Infinity; out.upD = up;
    out.floorD = fl; out.gvx = gvx; out.gvy = gvy;
    out.bg = !!bg;
    // The nearest thing it holds (a wall, the ceiling or a background hold): the way to it, and how far.
    out.hd = Infinity; out.hx = 0; out.hy = 0;
    if (out.side && out.sideD < out.hd) { out.hd = out.sideD; out.hx = out.side; out.hy = 0; }
    if (out.up && out.upD < out.hd) { out.hd = out.upD; out.hx = 0; out.hy = -1; }
    if (bg && bg.d < out.hd) { out.hd = bg.d; out.hx = bg.d ? (bg.x - p.x) / bg.d : 0; out.hy = bg.d ? (bg.y - p.y) / bg.d : 0; }
    return out;
  }
}

// Spider Legs. REACH: how far from the torso's centre the legs hold on (metres, at scale 1); the rays they look
// along (screen axes, y down: level and 30 degrees either way to each side, up, and down); what they hold: the map
// and props, never a mech or a round. The client's drawn legs (public/js/spiderlegs.js) reach about this far.
const REACH = 3.6;
const REACH_RAYS = [0, -0.5, 0.5, -0.95, 0.95, Math.PI, Math.PI + 0.5, Math.PI - 0.5, Math.PI + 0.95, Math.PI - 0.95,
  -Math.PI / 2, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5, Math.PI / 2, Math.PI / 2 - 0.45, Math.PI / 2 + 0.45];
const FOOTING = (ent) => !!ent.isGround || (!ent.mech && ent.kind?.cat !== 'proj');
const STAND = 1.15;                      // the torso's centre over a floor, standing
const STAND_RANGE = STAND * 1.3;         // a floor this close under it counts as standing on it
const STAND_K = 260, STAND_C = 30, STAND_MAX = 110;   // the legs' spring (1/s²), damping (1/s), most push (m/s²)
const HANG = 1.1;                        // under a ceiling it holds
// The scramble: m/s² it shoves itself the way the keys point, up to m/s; 1/s it damps its speed across that way.
const SCRAMBLE_ACC = 70, SCRAMBLE_TOP = 13, SCRAMBLE_TURN = 4;
const HOLD_MEMORY = 8;   // ticks it keeps hold of what went out of reach (rounding a corner)
// Past TETHER of its reach from what it holds, the arms draw it back: 1/s² a metre over, 1/s on its speed outwards.
const TETHER = 0.75, TETHER_K = 40, TETHER_C = 6;
const GRIP = 45;         // m/s²: how hard the hands stop it with no key held
const PUSH_LOCK = 9;     // ticks after a throw before the hands take hold again (and the next throw)
// The throw: it leaves at its speed the way it is thrown plus THROW_ADD, and at least THROW_MIN (m/s); upward
// THROW_UP times that, against gravity. Nothing it does itself takes it past SPEED_CAP.
const THROW_ADD = 10, THROW_MIN = 18, THROW_UP = 1.1;
const LEAP_X = 3;        // m/s a leap from the floor adds the way it runs
const CARRY_SLIP = 0.4;  // m/s: the most a carry gives back in a tick of what friction took
// The swing: how far up a leg reaches for a hold, and least; the rays it looks along (radians from straight up,
// towards where it is going first); m/s S lets it out; m/s² a pump; m/s more on letting go.
const SWING_REACH = 11, SWING_MIN = 1.2, SWING_REEL = 4, SWING_PUMP = 11, SWING_KICK = 2;
const SWING_RAYS = [0.7, 0.45, 1.0, 0.2, 0, -0.35];
const ANCHOR = (ent) => !!ent.isGround;
const SPIDER_RUN = 1.3;   // Spider Legs run this much faster than the Platformer
const LEDGE = 0.9;       // m over its head: a wall top no higher than that, a walker mantles

export class SpringLegs extends Walker {
  static meta = {
    ...Walker.meta, id: 'springLegs', parent: 'walker', cost: 2, name: 'Spring Leg',
    desc: 'Runs 10% faster and jumps 20% higher.',
    boost: { run: 1.1, jump: 1.2 },
    mods: [...Walker.meta.mods, { id: 'stiffSpring', name: 'Stiff Spring', cost: 1, desc: `Jumps ${Math.round((STIFF - 1) * 100)}% higher.` }],
  };
}

export class JumpJets extends Walker {
  static meta = {
    ...Walker.meta, id: 'jumpJets', parent: 'walker', cost: 2, name: 'Jump Jets', airJumps: 1,
    desc: `One extra jump in mid-air for ${JET_COST} energy. Touching a wall or the ground resets it.`,
  };
}

export class Pogo extends SpringLegs {
  static meta = {
    ...SpringLegs.meta, id: 'pogo', parent: 'springLegs', cost: 2, name: 'Pogo', pogo: true,
    desc: `Spring Leg that rebounds off every landing while you hold jump, higher after a big drop. Landing faster than ${POGO_MIN} m/s hurts what is under you: ${POGO_DMG} damage per m/s over.`,
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump or rebound`,
    mods: [...SpringLegs.meta.mods.filter((m) => m.id !== 'stiffSpring'), { id: 'stiffSpring', name: 'Stiff Spring', cost: 1, desc: `Jumps and rebounds ${Math.round((STIFF - 1) * 100)}% higher.` }],
  };
}

export class Jetpack extends JumpJets {
  static meta = {
    ...JumpJets.meta, id: 'jetpack', parent: 'jumpJets', cost: 2, name: 'Jetpack', jetpack: true,
    desc: `Jump Jets that also hover: hold jump after jumping to climb at ${JETPACK_CLIMB} m/s for ${JETPACK_COST} energy a second. It drops when energy runs out.`,
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump · ${JET_COST} per air jump · ${JETPACK_COST}/s hovering`,
    mods: [...JumpJets.meta.mods, { id: 'leanJets', name: 'Lean Jets', cost: 1, desc: `Jets use ${Math.round((1 - LEAN) * 100)}% less energy: ${JETPACK_COST * LEAN} a second hovering, ${JET_COST * LEAN} an air jump.` }],
  };
}

export class SpiderLegs extends Walker {
  static meta = {
    ...Walker.meta, id: 'spiderLegs', parent: 'walker', cost: 2, name: 'Spider Monkey', spider: true,
    desc: `Four long arms grab any wall, ceiling or background girder in reach. WASD scrambles you along it, no key grips. Jump throws you the way you point, on top of your speed: chain throws to fly. With nothing in reach, jump again under a high ceiling to swing from it. Holding on costs ${CLING_COST} energy a second.`,
    boost: { run: SPIDER_RUN },
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per throw · ${CLING_COST}/s holding on or swinging`,
    mods: Walker.meta.mods.filter((m) => m.id !== 'wallClaws'),   // it holds on to walls anyway
  };
}
