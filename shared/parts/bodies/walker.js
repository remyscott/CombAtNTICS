// Platformer: a torso riding on one sprung foot, like n-gon's player. The foot is a real body: it is what
// stands on the ground, it soaks up landings on its spring, and "am I standing?" means "is the foot down?".
// Runs and jumps like a platform-game hero: wall slide and wall jump, fast-fall with S, and a short hop when
// Space is released early. One jump per take-off; the Jump Jets upgrade adds a second in the air. Running and jumping cost a little energy; with none it limps.
// Variants: Spring Leg (and on it the Pogo, which rebounds off every landing while jump is held and stomps what
// it lands on), Jump Jets (and on them the Jetpack, which hovers on energy while jump is held), and Spider Legs,
// which hang from any wall or ceiling their (drawn-only) legs can reach. Mods (meta.mods) add claws, a stomp, mag boots, glide fins, a slide and a
// harder wall kick; every variant takes them. Two more are a variant's own: Stiff Spring (the Spring Leg and the Pogo)
// and Lean Jets (the Jetpack).
import { Vec2, WheelJoint } from 'planck';
import { defineKind, poly, box } from '../../kinds.js';
import { BTN, DT, GRAVITY } from '../../constants.js';
import { Part } from '../part.js';
import { footing } from './footing.js';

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
const CLING_COST = 2, CLIMB = 6, CLIMB_ACC = 60, CEIL_PUSH = 8, MANTLE_X = 3, MANTLE_Y = 9;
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
    if (this.meta.pogo || this.meta.jetpack || this.meta.spider || this.mods.size) this.v.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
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
    const ext = v.length > 6;   // a variant's trick or a mod: the extra state exists
    const mag = this.has('magBoots');
    if (mag) this.magBoots(ground, gvx, gvy, right || left);

    if (v[4] > 0) v[4]--;
    if (ground && v[4] === 0) { v[0] = this.meta.airJumps; v[1] = 6; } else if (v[1] > 0) v[1]--;
    if (wall) { v[2] = wall * 8; v[0] = this.meta.airJumps; } else if (v[2]) v[2] -= Math.sign(v[2]);
    if (this.justDown(BTN.JUMP)) v[3] = 7; else if (v[3] > 0) v[3]--;
    if (ext) this.land(ground);
    const slide = this.has('slide') ? this.slide(ground, gvx, dir) : 0;
    const cling = reach ? this.cling(ground, dir, reach) : 0;
    if (reach && ground && v[4] === 0) this.support(reach, gvy);

    // Run: steer the horizontal speed towards the target, relative to whatever it stands on. (Not while it
    // clings, which steers itself; in a slide the target is the skid's.)
    const drive = dir && !cling ? this.moveEnergy(RUN_COST) : 1;
    const pace = footing(this.mech), run = RUN * this.boost('run') * drive * pace;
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
    this.boostAll(dir * SLIDE_V * this.boost('run') + gvx - vel.x, 0);
    this.fx('dash', { x: this.mech.x, y: this.mech.y });
    return dir;
  }

  // Spider Legs: eight long legs (drawn by the client; they have no bodies) stand it on any floor below and hold
  // on to any wall or ceiling within REACH of the torso, the way a harvestman hangs from whatever its legs touch.
  // Holding on, it hangs a leg's length off what it holds (STAND_OFF from a wall, HANG under a ceiling: the legs
  // never draw it right in) and the movement keys walk it about (W/S up and down, A/D across). Only a ceiling in
  // reach: S drops. Only a wall: pressing away lets go. Jump pushes off whatever it holds (W held climbs or holds
  // on instead, unless pressing away from a wall); an empty tank lets go; climbing off the top of a wall with W
  // held it pulls itself up over the edge. Returns what it holds: 0, the nearest wall's side (+-1), or 2 for a
  // ceiling alone.
  cling(ground, dir, r) {
    const v = this.v, body = this.core, vel = body.getLinearVelocity(), m = this.mass(), sc = this.mech.scale;
    if (ground || v[4] > 0) { v[10] = 0; return 0; }
    let mode = 0;
    if ((r.side || r.up) && v[3] > 0) {
      const away = r.side && dir === -r.side;
      if (r.side && (!this.down(BTN.UP) || away)) {
        // Kick off the wall, as a walker's wall jump.
        const kick = this.has('kickBoost'), hj = this.heft(REF, 0.3) * (this.moveBurst(JUMP_COST) === 1 ? 1 : 0.75) * footing(this.mech);
        this.boostAll(-r.side * WALL_JUMP_X * (kick ? KICK_X : 1) * hj - vel.x, -WALL_JUMP_Y * (kick ? KICK_Y : 1) * hj - vel.y);
        v[2] = 0; v[3] = 0; v[4] = PUSH_LOCK; v[5] = 1; v[10] = 0; this.fx('jump', { k: 2 });
        return 0;
      }
      if (!r.side && !this.down(BTN.UP)) {
        // Push off the ceiling, down. (Not with W held: W is the jump key too by default, and up is not away.)
        this.boostAll(0, Math.max(0, CEIL_PUSH - vel.y));
        v[3] = 0; v[4] = PUSH_LOCK; v[10] = 0; this.fx('jump', { k: 2 });
        return 0;
      }
      v[3] = 0;   // W: climb (or hang on under the ceiling), not jump
    }
    if (r.side) {
      // Pressing away from the only wall in reach lets go.
      mode = dir === -r.side && !r.other && !r.up ? 0 : r.side;
    } else if (r.up && !this.down(BTN.DOWN)) mode = 2;
    if (mode && !this.drain(CLING_COST)) mode = 0;
    if (!mode && (v[10] === 1 || v[10] === -1) && v[4] === 0 && this.down(BTN.UP)) {
      this.boostAll(v[10] * MANTLE_X - vel.x, Math.min(0, -MANTLE_Y - vel.y));   // over the top
      v[4] = 6;
    }
    if (mode) {
      // Walk towards the wanted velocity on both axes, gravity held off. Passing fast (a dash, a fall), the legs
      // only drag at it; rising faster than a walk (a jump), gravity alone slows it to the walk.
      const h = this.heft(REF), acc = CLIMB_ACC * h, walk = CLIMB * h * footing(this.mech);
      const steer = (want, now) => {
        const cap = Math.abs(now) > walk * 1.5 && Math.abs(want) < Math.abs(now) ? CLING_DRAG : acc;
        return Math.max(-cap, Math.min(cap, (want - now) / DT));
      };
      // Towards what it holds (or with no key) the legs keep it `stand` off it; away walks away.
      const keep = (d, stand) => Math.max(-walk, Math.min(walk, (d - stand * sc) * 4));
      let wx = dir * walk;
      if (mode !== 2 && dir !== -mode) wx = mode * keep(r.sideD, STAND_OFF);
      let wy = ((this.down(BTN.DOWN) ? 1 : 0) - (this.down(BTN.UP) ? 1 : 0)) * walk;
      if (r.up && wy <= 0) wy = mode === 2 ? -keep(r.upD, HANG) : Math.max(wy, -keep(r.upD, HANG));
      const ax = steer(wx, vel.x);
      // (Letting go of Space early still cuts its own jump short, as in the air.)
      const rising = vel.y < wy && vel.y < 0;
      const ay = rising ? (v[5] && !this.down(BTN.JUMP) && vel.y < -3 ? 34 : 0) : steer(wy, vel.y) - GRAVITY;
      body.applyForceToCenter(Vec2(ax * m, ay * m), true);
    }
    v[10] = mode;
    return mode;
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
    return out;
  }
}

// Spider Legs. REACH: how far from the torso's centre the legs hold on (metres, at scale 1); the rays they look
// along (screen axes, y down: level and 30 degrees either way to each side, up, and down); what they hold: the map
// and props, never a mech or a round. The client's drawn legs (public/js/spiderlegs.js) reach about this far.
const REACH = 2.6;
const REACH_RAYS = [0, -0.5, 0.5, Math.PI, Math.PI + 0.5, Math.PI - 0.5,
  -Math.PI / 2, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5, Math.PI / 2, Math.PI / 2 - 0.45, Math.PI / 2 + 0.45];
const FOOTING = (ent) => !!ent.isGround || (!ent.mech && ent.kind?.cat !== 'proj');
const STAND = 1.15;                      // the torso's centre over a floor, standing
const STAND_RANGE = STAND * 1.3;         // a floor this close under it counts as standing on it
const STAND_K = 260, STAND_C = 30, STAND_MAX = 110;   // the legs' spring (1/s²), damping (1/s), most push (m/s²)
const STAND_OFF = 1.2;                   // from a wall it holds
const HANG = 1.1;                        // under a ceiling it holds
const CLING_DRAG = 20;   // m/s²: how hard the legs slow something going past fast
const PUSH_LOCK = 18;    // ticks after a push-off before the legs take hold again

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
    ...Walker.meta, id: 'spiderLegs', parent: 'walker', cost: 2, name: 'Spider Legs', spider: true,
    desc: `Clings to any wall or ceiling in reach and WASD walks along it. Jump pushes off, S drops from a ceiling. Clinging costs ${CLING_COST} energy a second.`,
    moveCost: `${RUN_COST}/s running · ${JUMP_COST} per jump · ${CLING_COST}/s clinging`,
    mods: Walker.meta.mods.filter((m) => m.id !== 'wallClaws'),   // it holds on to walls anyway
  };
}
