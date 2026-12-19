// Katana: a light, single-edged, curved blade on the sword's pin, spun with the sword's keys, that brings its own
// techniques on the weapon's fire key (a blade does not otherwise use it):
//   Iaido       tap fire: one cut all the way round, in a quarter of a second, through everything in reach that the
//               map does not hide. Needs no spin: the blade can be standing still. A lump of energy (and a moment's gap between cuts).
//   Whirlwind   hold fire: the blade is driven round at full torque the way it faces, and its spin hauls the
//               whole mech towards the cursor, harder the faster it turns. Energy per second; on letting go after a
//               real whirl the blade is held braked for a moment (you cannot cut while it recovers).
//   Flash Cut   brake + fire: the mech is moved at once to the first enemy in the way the blade faces (clockwise or
//               counter-clockwise from where it points, within reach and in sight), and strikes it hard: a big hit
//               and a heavy shove. Energy (and a moment's gap); with no one to reach nothing happens and nothing is spent.
// Every cut is the blade itself going through its path, fast: an Iaido drives it once round the pin at meta.iaido.sweep
// rad/s (half a turn for a double blade, which covers the circle in that) and each thing in reach is struck as the
// edge passes it; a Flash Cut lands with the blade drawn back and sweeps it across the target; a Whirlwind starts with
// the blade already kicked up to speed. While a cut's sweep lasts the blade is a ghost (its fixtures are sensors): it
// goes through whatever is in its path and only the cut itself does the damage.
// The edge leads whichever way the blade turns: `facing` (+1 clockwise / -1) follows the blade's spin relative to
// the core, and the renderer shows the blade's look mirrored to match (kind.mirrorLook). The hitbox is symmetric
// about the blade's axis, so both looks are the same blade to the physics.
//
// Variants: Nodachi (longer and heavier, a wider, harder Iaido with a short draw), Twin Katana (two blades end to
// end, and an Iaido that cuts twice, each lighter), Thousand Cuts (the Nodachi's upgrade: a Flash Cut that chains
// from enemy to enemy and an Iaido that goes round twice).
import { Vec2 } from 'planck';
import { box, poly } from '../../kinds.js';
import { BTN, DT, sec } from '../../constants.js';
import { angleDiff } from '../part.js';
import { mechFits } from '../modules/dash.js';
import { Sword, bladeKind, DOUBLE_DMG, MODS } from './sword.js';

const TAP = sec(0.18);            // fire released within this long is a tap (Iaido); held longer, it is a Whirlwind
const FACE_MIN = 2;               // rad/s of spin relative to the core that turns the edge round
const FOLLOW = 4;                 // rad/s the blade is left turning after a Flash Cut (modest: the cut did the work)
// (An Iaido leaves the blade turning much faster: meta.iaido.follow, the momentum of the cut.)
const WHIRL_FULL = 18;            // rad/s at which the Whirlwind pulls with all of its acceleration
const WHIRL_TORQUE = 1.8;         // the Whirlwind drives the blade at this many times its usual torque
const WHIRL_UP = 0.5;             // share of the pull it keeps when the cursor is above (it is not a jetpack)
const WHIRL_MIN = sec(0.3);       // a whirl at least this long ends in the recovery
const RECOVER = sec(0.15);
const STRIKE_GAP = 2.1;           // metres from the target's core the Flash Cut lands, its blade already through
const STRIKE_PAST = 0.75;         // rad past the target the blade is left pointing
const STRIKE_BACK = 1.35;         // rad short of the target the blade starts its sweep across it
const STRIKE_SWEEP = 25;          // rad/s of that sweep
const SHOVE = 3;                  // m/s an Iaido pushes things out
const THIRD_SHOVE = 1;            // ...and each cut of a Third Cut's but the last, which gives the rest: the same push in all, and they stay in reach for it
const ARC_SLACK = 0.15;           // rad either side of a tick's arc that still counts as under the edge
const WHIRL_KICK = 12;            // rad/s a Whirlwind's blade starts at, the way it faces

// A curved single-edged blade from x0 to its tip, for the renderer: `segs` pieces along a bowed centreline, each a
// spine strip (dull) and an edge strip (bright), then the point, the tsuba (guard) and the habaki (collar). The
// edge is on +y, the side a clockwise turn leads with. The hitbox (`hitbox`) is the symmetric box around it.
function katana({ x0 = 0.8, len, tip = 0.38, hw0, hw1, bow, segs = 5 }) {
  const x1 = x0 + len, c = (t) => bow * (0.5 - t * t), hw = (t) => hw0 + (hw1 - hw0) * t, spine = 0.35;
  const look = [];
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs, t1 = (i + 1) / segs, xa = x0 + len * t0, xb = x0 + len * t1;
    const top = (t) => c(t) - hw(t), mid = (t) => c(t) - hw(t) + 2 * hw(t) * spine, bot = (t) => c(t) + hw(t);
    look.push(poly([[xa, top(t0)], [xb, top(t1)], [xb, mid(t1)], [xa, mid(t0)]], { finish: { metal: 'steel', detail: 'plain', rust: 0.05 } }));
    look.push(poly([[xa, mid(t0)], [xb, mid(t1)], [xb, bot(t1)], [xa, bot(t0)]]));
  }
  const ty = c(1) - hw1 * 0.8;
  look.push(poly([[x1, c(1) - hw1], [x1 + tip, ty], [x1, c(1) + hw1]]));
  // (mastery: null on both: a mastery skin leaves them plain brass, solid gold on the top tier. Chevrons ran across
  // the guard, and the collar is too small to trim without being all trim.)
  look.push(box(0.05, hw0 + 0.15, x0 - 0.08, 0, 0, { finish: { metal: 'brass', detail: 'plain', rust: 0.25, mastery: null } }));   // the guard, square on the pin like its hitbox
  look.push(box(0.05, hw0 + 0.02, x0 + 0.02, c(0), 0, { finish: { metal: 'brass', detail: 'plain', rust: 0.1, mastery: null } }));
  // Symmetric about y = 0: as far out either side as the curve goes, with a flat end round the point.
  let h = 0;
  for (let i = 0; i <= 20; i++) { const t = i / 20; h = Math.max(h, Math.abs(c(t) - hw(t)), Math.abs(c(t) + hw(t))); }
  const ht = Math.abs(ty) + 0.02;
  const hitbox = [[x0, -h], [x1, -h], [x1 + tip, -ht], [x1 + tip, ht], [x1, h], [x0, h]];
  const guard = box(0.05, hw0 + 0.15, x0 - 0.08, 0, 0, { dmg: 0 });
  return { look, hitbox, guard };
}

const K = katana({ len: 2.25, hw0: 0.1, hw1: 0.075, bow: 0.14 });
bladeKind('katana', {
  cat: 'part', bullet: true, density: 0.75, friction: 0.35, restitution: 0,
  shapes: [poly(K.hitbox, { dmg: 5.4, min: 1.5 }), K.guard],
  look: K.look, mirrorLook: true,
  finish: { metal: 'steel', detail: 'blade', rust: 0.03 },
});
const N = katana({ len: 3, tip: 0.42, hw0: 0.12, hw1: 0.085, bow: 0.18, segs: 6 });
bladeKind('nodachi', {
  cat: 'part', bullet: true, density: 0.85, friction: 0.35, restitution: 0,
  shapes: [poly(N.hitbox, { dmg: 5.9, min: 2 }), N.guard],
  look: N.look, mirrorLook: true,
  finish: { metal: 'steel', detail: 'blade', rust: 0.06 },
});

// Thousand Cuts: between the katana and the nodachi in length, deeply bowed, a dark edge under a steel spine.
const T = katana({ len: 2.7, tip: 0.44, hw0: 0.115, hw1: 0.07, bow: 0.24, segs: 6 });
bladeKind('thousandCuts', {
  cat: 'part', bullet: true, density: 0.8, friction: 0.35, restitution: 0,
  shapes: [poly(T.hitbox, { dmg: 5.8, min: 1.8 }), T.guard],
  look: T.look, mirrorLook: true,
  finish: { metal: 'tungsten', detail: 'blade', rust: 0 },
});

// The Twin's own pair of blades (kind 'twinKatana2'): the katana's shape, but each edge keeps TWIN_DMG of the katana's
// multiplier where a Double Blade mod's pair keeps DOUBLE_DMG (0.7). The twin is a blade of its own, built to hit like
// two, so it is not cut down as far; the mod's pair on a katana (katana2) is untouched.
const TWIN_DMG = 1;
bladeKind('twinKatana', {
  cat: 'part', bullet: true, density: 0.75, friction: 0.35, restitution: 0,
  shapes: [poly(K.hitbox, { dmg: 5.4 * TWIN_DMG / DOUBLE_DMG, min: 1.5 }), K.guard],
  look: K.look, mirrorLook: true,
  finish: { metal: 'steel', detail: 'blade', rust: 0.03 },
});

// v (after the sword's own vars, from this.k): facing, fire held ticks (-1: used by a Flash Cut until let go),
// Iaido cooldown, Flash Cut cooldown, whirl ticks, recovery ticks, ticks to the next pending cut, cuts pending,
// ticks left of the sweep under way (the last one is the follow-through), and that sweep's way (+1 / -1) times its
// sort (1: an Iaido's cut, 2: a Flash Cut's).
// Then a chained Flash Cut's (meta.strike.chain): jumps left, ticks to the next, and the pids struck so far (-1: none).
const FACE = 0, HELD = 1, CD_I = 2, CD_S = 3, WHIRL = 4, REC = 5, NEXT = 6, CUTS = 7, SWEEP = 8, SDIR = 9, CHAIN = 10, CHAIN_T = 11, STRUCK = 12;
const CHAIN_MAX = 4;              // most enemies one chain can strike (the pids are kept in v)
const IAIDO = 1, FLASH = 2;

// The mods of one blade or branch of the family (meta.mods: each takes MODS and its own). They change the numbers of a
// technique; tune() works out this.tech, the techniques as this build does them, and everything below reads that.
//   longDraw  Iaido's reach        pursuit   Flash Cut's range (each jump of a chain too)     fastDraw  no draw
//   thirdCut  one more Iaido cut   cyclone   the Whirlwind's acceleration
const LONG_DRAW = 1, PURSUIT = 3, CYCLONE = 1.3;   // metres, metres, times
// A technique strikes by itself (the blade is a ghost while it cuts), so what goes by the blade's own blows leaves it out.
const BLADE_MODS = MODS.map((m) => (m.id === 'serrated' || m.id === 'energized' ? { ...m, desc: `${m.desc} Iaido and Flash Cut do not count.` } : m));
const longDraw = (r) => ({ id: 'longDraw', name: 'Long Draw', cost: 1, desc: `Iaido reaches ${r + LONG_DRAW} m instead of ${r}.` });
const pursuit = (range, chain = false) => ({ id: 'pursuit', name: 'Pursuit', cost: 1, desc: `Flash Cut${chain ? ' and every jump of its chain reach' : ' reaches'} ${range + PURSUIT} m instead of ${range}.` });

export class Katana extends Sword {
  static meta = {
    ...Sword.meta, id: 'katana', parent: 'sword', cost: 2, name: 'Katana', kind: 'katana', range: 3.4,
    desc: 'Spinning blade with three fire-key moves, each paid for in energy rather than a cooldown. Tap: Iaido, 20 damage to everything within 4 m (22 energy). Hold: Whirlwind, pulls you towards the cursor (18 energy a second). Brake + fire: Flash Cut, teleport to an enemy within 10 m for 24 damage (30 energy).',
    facts: 'Iaido 4 m · 20 dmg · 22 energy  ·  Flash Cut 10 m · 24 dmg · 30 energy  ·  Whirlwind',
    tags: ['melee'],
    drag: 0.13,
    // cd: only a short gap between uses, so a held-down key cannot fire every tick; energy is the real limit.
    iaido: { r: 4, dmg: 20, cd: sec(0.35), energy: 22, draw: 0, cuts: 1, gap: 0, follow: 7, sweep: 25 },
    strike: { range: 10, dmg: 24, cd: sec(0.5), energy: 30, knock: 16 },
    whirl: { accel: 34, top: 20, energy: 18 },
    mods: [...BLADE_MODS, longDraw(4), pursuit(10)],
  };

  // The katana's fire key is its own: the sword's mouse steering never takes it.
  config(key, fallback) { return key === 'swordAim' ? undefined : super.config(key, fallback); }

  tune(double) {
    super.tune(double);
    const { iaido, strike, whirl } = this.meta;
    this.tech = {
      iaido: { ...iaido, r: iaido.r + (this.has('longDraw') ? LONG_DRAW : 0), draw: this.has('fastDraw') ? 0 : iaido.draw, cuts: iaido.cuts + (this.has('thirdCut') ? 1 : 0) },
      strike: { ...strike, range: strike.range + (this.has('pursuit') ? PURSUIT : 0) },
      whirl: { ...whirl, accel: whirl.accel * (this.has('cyclone') ? CYCLONE : 1) },
    };
    this.double = double;
    this.k = this.v.length;
    this.v.push(1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1, -1, -1, -1);
  }

  step() {
    const v = this.v, k = this.k, body = this.ent.body, core = this.core;
    this.lock = false; this.drive = 0;
    for (const i of [CD_I, CD_S, REC]) if (v[k + i] > 0) v[k + i]--;
    // The edge leads: it faces the way the blade turns, or the way a spin key has just asked for.
    const rel = body.getAngularVelocity() - core.getAngularVelocity();
    if (Math.abs(rel) > FACE_MIN) v[k + FACE] = Math.sign(rel);
    if (this.justDown(BTN.SPIN_CW)) v[k + FACE] = 1; else if (this.justDown(BTN.SPIN_CCW)) v[k + FACE] = -1;
    // Another player's mech in the browser: its keys are not known here.
    const mine = this.mech.netFlags == null && !this.away();
    if (mine) this.techniques(body);
    // A sweep under way: the blade is a ghost and is carried round; the sword's own drive stands aside (this.sweeping).
    this.sweeping = mine && v[k + SWEEP] > 0;
    // (Between the cuts of an Iaido that makes several, it stays a ghost: the cuts run on into each other.)
    this.ghost(this.sweeping || (mine && v[k + CUTS] > 0 && v[k + CUTS] < this.tech.iaido.cuts));
    if (this.sweeping) this.sweep(body);
    super.step();
  }

  // The blade's fixtures as sensors or solid. Follows v every tick, as the Clutch's joint does, so prediction agrees.
  ghost(on) {
    if (this.ghosted === on) return;
    this.ghosted = on;
    for (let f = this.ent.body.getFixtureList(); f; f = f.getNext()) f.setSensor(on);
  }

  // Ticks a sweep of `angle` radians at `w` rad/s takes, and one more for the follow-through.
  sweepTicks(angle, w) { return Math.ceil(angle / (w * DT)) + 1; }
  // The angle an Iaido's cut goes through: all the way round, or half of it with a blade at each end.
  cutTurn() { return this.double ? Math.PI : Math.PI * 2; }

  // One tick of a sweep: the blade is carried on round at the sweep's speed, an Iaido's strikes what the edge passes
  // this tick, and on the last tick the blade is left with its follow-through.
  sweep(body) {
    const v = this.v, k = this.k, m = this.tech.iaido, dir = Math.sign(v[k + SDIR]), cutting = Math.abs(v[k + SDIR]) === IAIDO;
    const last = v[k + SWEEP] === 1, w = cutting ? m.sweep : STRIKE_SWEEP;
    if (cutting && this.sim.auth) this.cutArc(body.getAngle(), dir, w * DT, last);
    v[k + SWEEP]--;
    this.spin(this.core.getAngularVelocity() + dir * (last ? (cutting ? m.follow : FOLLOW) : w));
  }

  techniques(body) {
    const v = this.v, k = this.k, m = this.meta;
    if (v[k + CUTS] > 0 && --v[k + NEXT] <= 0) this.cut();
    if (v[k + SWEEP] > 0) return;   // mid-cut: the blade is busy
    // A chained Flash Cut goes on to the next enemy by itself, while there is one and the battery pays.
    if (v[k + CHAIN] > 0) {
      if (--v[k + CHAIN_T] > 0) return;
      if (!this.strike(true)) v[k + CHAIN] = 0;
      return;
    }
    if (v[k + REC] > 0) { this.lock = true; return; }
    if (this.pressed() && this.down(BTN.BRAKE)) { v[k + HELD] = -1; this.strike(); return; }
    if (this.held()) {
      if (v[k + HELD] < 0) return;
      v[k + HELD]++;
      if (v[k + HELD] > TAP) {
        if (!this.drain(m.whirl.energy)) { this.endWhirl(); return; }
        v[k + WHIRL]++;
        this.whirl(body);
      }
      return;
    }
    if (this.released() && v[k + HELD] > 0 && v[k + HELD] <= TAP) this.iaido();
    this.endWhirl();
    v[k + HELD] = 0;
  }

  endWhirl() {
    const v = this.v, k = this.k;
    if (v[k + WHIRL] >= WHIRL_MIN) v[k + REC] = RECOVER;
    v[k + WHIRL] = 0;
  }

  // Whirlwind, one tick: drive the blade the way it faces, and pull every piece of the mech towards the cursor
  // with the share of the acceleration its spin has earned, up to the top speed.
  whirl(body) {
    const w = this.tech.whirl, f = this.v[this.k + FACE];
    this.drive = this.down(BTN.SPIN_CW) ? 1 : this.down(BTN.SPIN_CCW) ? -1 : f;
    this.driveK = WHIRL_TORQUE;
    // It starts already turning: the first tick throws the blade up to WHIRL_KICK the way it is driven.
    if (this.v[this.k + WHIRL] === 1 && (body.getAngularVelocity() - this.core.getAngularVelocity()) * this.drive < WHIRL_KICK) {
      this.spin(this.core.getAngularVelocity() + this.drive * WHIRL_KICK);
      this.fx('swing');
    }
    const rel = Math.abs(body.getAngularVelocity() - this.core.getAngularVelocity());
    let { x: dx, y: dy } = this.aimDir();
    if (dy < 0) dy *= WHIRL_UP;
    const a = w.accel * Math.min(1, rel / WHIRL_FULL), cv = this.core.getLinearVelocity();
    if (a <= 0 || cv.x * dx + cv.y * dy > w.top * this.mech.scale) return;
    for (const ent of this.mech.ents) {
      const b = ent.body, mass = b.getMass();
      b.applyForceToCenter(Vec2(dx * a * mass, dy * a * mass), true);
    }
    if (this.sim.tick % 6 === 0) this.fx('swing');
  }

  // Iaido: pays, starts the cooldown and queues the cuts (the first after the draw).
  iaido() {
    const v = this.v, k = this.k, m = this.tech.iaido;
    if (v[k + CD_I] > 0 || v[k + CUTS] > 0 || !this.spend(m.energy)) return;
    v[k + CD_I] = m.cd;
    v[k + CUTS] = m.cuts;
    v[k + NEXT] = m.draw;
    if (m.draw <= 0) this.cut();
  }

  // One cut of the Iaido: the blade sets off round the pin (a second cut, the Twin's, goes back the other way), and
  // everything within reach and in sight is struck once as the edge passes it, a mech through its core (cutArc).
  cut() {
    const v = this.v, k = this.k, m = this.tech.iaido, f = v[k + FACE] * ((m.cuts - v[k + CUTS]) % 2 && !m.same ? -1 : 1);
    const turn = this.cutTurn(), ticks = this.sweepTicks(turn, m.sweep);
    v[k + CUTS]--;
    v[k + NEXT] = ticks + m.gap;
    v[k + SWEEP] = ticks;
    v[k + SDIR] = f * IAIDO;
    const c = this.core.getPosition(), r = m.r * this.mech.scale;
    this.fx('slash', { x: c.x, y: c.y, r, f, a: this.ent.body.getAngle(), d: (ticks - 1) * DT, turn, twin: this.double ? 1 : 0 });
    if (this.sim.auth) this.cutDone = new Set();
  }

  // Server only: what the edge passes in one tick of an Iaido's sweep, from the blade's angle `a0` on by `step` rad
  // the way `dir` (and the same arc opposite, for a blade at each end). On the sweep's last tick, whatever in reach
  // it has somehow not met yet (the mech turned under it) is struck as well.
  cutArc(a0, dir, step, last) {
    const m = this.tech.iaido, sim = this.sim, mech = this.mech, c = this.core.getPosition(), r = m.r * mech.scale, done = this.cutDone ??= new Set();
    const shove = !this.has('thirdCut') ? SHOVE : this.v[this.k + CUTS] > 0 ? THIRD_SHOVE : SHOVE * this.meta.iaido.cuts - THIRD_SHOVE * (m.cuts - 1);
    const under = (b) => { const t = angleDiff(b, a0) * dir; return t >= -ARC_SLACK && t <= step + ARC_SLACK; };
    for (const ent of sim.entsInCircle(c.x, c.y, r)) {
      if (ent.mech === mech || ent.kind.fx || ent.kind.cat === 'proj') continue;
      const key = ent.mech || ent;
      if (done.has(key)) continue;
      const target = ent.mech ? ent.mech.core : ent;
      if (ent.mech && !ent.mech.alive) continue;
      if (!ent.mech && ent.hp == null && !target.body.isDynamic()) continue;
      const p = target.body.getWorldCenter(), b = Math.atan2(p.y - c.y, p.x - c.x);
      if (!last && !under(b) && !(this.double && under(b + Math.PI))) continue;
      if (Math.hypot(p.x - c.x, p.y - c.y) > r || this.hidden(c, p)) continue;
      done.add(key);
      sim.melee = true; sim.damage(target, m.dmg, this.pid, 'kinetic', p.x, p.y); sim.melee = false;
      push(ent.mech ? ent.mech.ents : [ent], p.x - c.x, p.y - c.y, shove);
    }
  }

  // Flash Cut: the first enemy round the edge from where the blade points, within reach and in sight. The mech
  // lands STRIKE_GAP short of it (somewhere it fits) with the blade sweeping across it, and the target takes the hit.
  // With meta.strike.chain it then goes on (`chained`) to the next enemy it has not struck yet, up to `chain` of them,
  // each jump for chainEnergy. Returns true when it struck.
  strike(chained = false) {
    const v = this.v, k = this.k, m = this.tech.strike, sim = this.sim, mech = this.mech, body = this.ent.body;
    const cost = chained ? m.chainEnergy : m.energy;
    if ((!chained && v[k + CD_S] > 0) || mech.energy < cost) return false;
    if (!chained) for (let i = 0; i < CHAIN_MAX; i++) v[k + STRUCK + i] = -1;
    const struck = v.slice(k + STRUCK, k + STRUCK + CHAIN_MAX);
    const f = v[k + FACE], c = this.core.getPosition(), a0 = body.getAngle(), reach = m.range * mech.scale;
    let best = null, bestTurn = Infinity;
    for (const other of sim.mechs.values()) {
      if (other === mech || !other.alive || !other.core || struck.includes(other.pid)) continue;
      const p = other.core.body.getPosition(), d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d > reach || d < 0.5 || this.hidden(c, p)) continue;
      // How far the blade would turn, the way it faces, to point at it: 0 .. 2 pi.
      const turn = (angleDiff(Math.atan2(p.y - c.y, p.x - c.x), a0) * f + Math.PI * 2) % (Math.PI * 2);
      if (turn < bestTurn) { bestTurn = turn; best = other; }
    }
    if (!best) return false;
    const tp = best.core.body.getPosition(), d = Math.hypot(tp.x - c.x, tp.y - c.y), ux = (tp.x - c.x) / d, uy = (tp.y - c.y) / d;
    let ox = null, oy = 0;
    for (const gap of [STRIKE_GAP, STRIKE_GAP + 0.6, STRIKE_GAP - 0.5, STRIKE_GAP + 1.3]) {
      const g = Math.min(gap * mech.scale, d), tx = tp.x - ux * g - c.x, ty = tp.y - uy * g - c.y;
      if (mechFits(this, tx, ty, body)) { ox = tx; oy = ty; break; }
    }
    if (ox == null || !this.spend(cost)) return false;
    v[k + CD_S] = m.cd;
    v[k + STRUCK + struck.indexOf(-1)] = best.pid;
    v[k + CHAIN] = chained ? v[k + CHAIN] - 1 : Math.min(CHAIN_MAX, m.chain || 1) - 1;
    v[k + CHAIN_T] = m.chainGap || 0;
    const tv = best.core.body.getLinearVelocity();
    for (const ent of mech.ents) {
      const b = ent.body, p = b.getPosition();
      b.setTransform(Vec2(p.x + ox, p.y + oy), b.getAngle());
      b.setLinearVelocity(Vec2(tv.x + ux * 4, tv.y + uy * 4));
      b.setAwake(true);
    }
    const nc = this.core.getPosition();
    // The blade lands drawn back and sweeps across the target (sweep()).
    body.setTransform(Vec2(nc.x, nc.y), Math.atan2(uy, ux) - f * STRIKE_BACK);
    v[k + SWEEP] = this.sweepTicks(STRIKE_BACK + STRIKE_PAST, STRIKE_SWEEP);
    v[k + SDIR] = f * FLASH;
    this.spin(this.core.getAngularVelocity() + f * STRIKE_SWEEP);
    this.fx('strike', { x: c.x, y: c.y, x2: nc.x, y2: nc.y, tx: tp.x, ty: tp.y, f });
    if (!sim.auth) return true;
    sim.melee = true; sim.damage(best.core, m.dmg, this.pid, 'kinetic', tp.x, tp.y); sim.melee = false;
    push(best.ents, ux, uy, m.knock);
    return true;
  }

  // True when the map stands between two points.
  hidden(a, b) { return !!this.sim.raycast(a.x, a.y, b.x, b.y, (ent) => !!ent.isGround); }

  // For the HUD: the Iaido's cooldown, 1 just used .. 0 ready.
  cooldown() { return this.v[this.k + CD_I] / this.meta.iaido.cd; }
  // For bots.
  facing() { return this.v[this.k + FACE]; }
  iaidoReady() { return this.v[this.k + CD_I] === 0 && this.v[this.k + REC] === 0 && this.mech.energy >= this.meta.iaido.energy; }
  strikeReady() { return this.v[this.k + CD_S] === 0 && this.v[this.k + REC] === 0 && this.mech.energy >= this.meta.strike.energy; }
  whirling() { return this.v[this.k + WHIRL] > 0; }
  chaining() { return this.v[this.k + CHAIN] > 0; }
}

// Every piece of a mech (or one thing) to `speed` more along (dx, dy).
function push(ents, dx, dy, speed) {
  const d = Math.hypot(dx, dy) || 1;
  for (const ent of ents) {
    const b = ent.body;
    if (!b.isDynamic()) continue;
    const mass = b.getMass();
    b.applyLinearImpulse(Vec2((dx / d) * speed * mass, (dy / d) * speed * mass), b.getWorldCenter(), true);
  }
}

const NODACHI_DRAW = 0.15;        // seconds its Iaido waits before the cut
export class Nodachi extends Katana {
  static meta = {
    ...Katana.meta, id: 'nodachi', parent: 'katana', cost: 2, name: 'Nodachi', kind: 'nodachi', range: 4.2,
    desc: 'Longer, heavier Katana. Iaido: 28 damage within 5.5 m (32 energy, short draw). Flash Cut: 30 damage within 11 m (36 energy).',
    facts: 'Iaido 5.5 m · 28 dmg · 32 energy  ·  Flash Cut 11 m · 30 dmg · 36 energy',
    tags: ['melee', 'heavy'],
    power: { ...Katana.meta.power, k: 2.4, rated: 30 },
    drag: 0.28,
    iaido: { ...Katana.meta.iaido, r: 5.5, dmg: 28, cd: sec(0.5), energy: 32, draw: sec(NODACHI_DRAW), follow: 6, sweep: 21 },
    strike: { ...Katana.meta.strike, range: 11, dmg: 30, cd: sec(0.6), energy: 36, knock: 20 },
    whirl: { ...Katana.meta.whirl, accel: 26, top: 17 },
    mods: [...BLADE_MODS, { id: 'fastDraw', name: 'Fast Draw', cost: 1, desc: `Iaido cuts at once instead of ${NODACHI_DRAW} s after the tap.` }, pursuit(11)],
  };
}

export class TwinKatana extends Katana {
  static meta = {
    ...Katana.meta, id: 'twinKatana', parent: 'katana', cost: 2, name: 'Twin Katana', kind: 'twinKatana', twin: true, range: 3.4,
    power: { ...Katana.meta.power, k: 3.8 },
    desc: 'Katana with two blades and a stronger spin drive. Iaido cuts twice for 13 damage each within 4 m (28 energy).',
    facts: 'Iaido 4 m · 2 × 13 dmg · 28 energy  ·  Flash Cut 10 m · 24 dmg · 30 energy',
    iaido: { ...Katana.meta.iaido, dmg: 13, cuts: 2, gap: sec(0.07), cd: sec(0.45), energy: 28, follow: 5 },
    mods: [
      ...BLADE_MODS.filter((mod) => mod.id !== 'doubleBlade'),
      { id: 'thirdCut', name: 'Third Cut', cost: 2, desc: 'Iaido cuts three times instead of two, 13 damage each, for the same 28 energy. It takes 0.2 s longer.' },
      { id: 'cyclone', name: 'Cyclone', cost: 1, desc: `Whirlwind pulls you ${Math.round((CYCLONE - 1) * 100)}% harder. Its top speed stays ${Katana.meta.whirl.top} m/s.` },
    ],
  };
}

// Thousand Cuts: the katana's techniques, each done over. A Flash Cut goes on from the enemy it struck to the next one
// in reach and sight, and the next, up to four of them, every jump paid for; an Iaido is two cuts round the same way,
// one straight after the other.
const TC = { range: 11, dmg: 26, energy: 30, chainEnergy: 24, chain: 4, chainGap: sec(0.1) };
export class ThousandCuts extends Katana {
  static meta = {
    ...Katana.meta, id: 'thousandCuts', parent: 'nodachi', cost: 4, name: 'Thousand Cuts', kind: 'thousandCuts', range: 3.9,
    desc: `A long, deep-curved blade whose techniques repeat. Flash Cut chains: after striking an enemy it jumps on to the next one within ${TC.range} m and in sight, up to ${TC.chain} different enemies, ${TC.dmg} damage each (${TC.energy} energy, then ${TC.chainEnergy} a jump; the chain stops when you cannot pay). Iaido cuts twice round the same way: 2 × 18 damage within 5 m (36 energy).`,
    facts: `Iaido 5 m · 2 × 18 dmg · 36 energy  ·  Flash Cut ${TC.range} m · ${TC.dmg} dmg × up to ${TC.chain} enemies · ${TC.energy} + ${TC.chainEnergy} a jump`,
    tags: ['melee', 'heavy'],
    power: { ...Katana.meta.power, k: 2.2, rated: 28 },
    drag: 0.2,
    iaido: { ...Katana.meta.iaido, r: 5, dmg: 18, cuts: 2, same: true, gap: sec(0.05), cd: sec(0.6), energy: 36, follow: 7, sweep: 25 },
    strike: { ...Katana.meta.strike, ...TC, cd: sec(0.6), knock: 18 },
    whirl: { ...Katana.meta.whirl, accel: 30, top: 19 },
    mods: [...BLADE_MODS, pursuit(TC.range, true)],
  };
}
