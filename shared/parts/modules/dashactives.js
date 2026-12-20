// The dash slot's actives: upgrades of the Dash (its family, so one of them or a dash, never both) that cost no
// energy, only a cooldown, like the module actives in actives.js. They read the dash key (BTN.ABILITY).
//
//   Afterimage  a dash (hold, aim with the movement keys, release; or at the cursor with dashAim 'mouse') that leaves a
//               decoy of your core where it started: bots that see it go for it (mech.decoy, src/game/bots.js), and it
//               breaks on the first hit, soaking that one. Mods: Quick Cycle, Long Echo.
//   Slam        dive straight down hard; on landing every mech and prop within SLAM_R is thrown away and takes
//               SLAM_DMG per m/s the dive hit at. Pressed on the ground it is a ground pound at SLAM_MIN. You take a
//               fraction of crash damage while diving. Mods: Quick Cycle, Heavy Impact.
//   Recall      snap back to where you were RECALL_BACK seconds ago (or the nearest place on the way since where the
//               whole mech fits), stopped dead; the hull is not touched. Where you would go is kept in v (a sample
//               every RECALL_SAMPLE ticks), so prediction has it too and the snap is predicted like a Phase Blink.
//               Mods: Quick Cycle, Deep Recall.
import { Vec2 } from 'planck';
import { sec } from '../../constants.js';
import { defineKind, poly, circle } from '../../kinds.js';
import { Part } from '../part.js';
import { Dash, ECHOES, mechFits } from './dash.js';
import { QUICK } from './actives.js';

export const AFTER_COOLDOWN = 8, AFTER_SPEED = 24, ECHO_SECONDS = 2.5, LONG_ECHO_SECONDS = 4;   // s; m/s; s the decoy stands (Long Echo)
export const SLAM_COOLDOWN = 7, SLAM_SPEED = 26, SLAM_R = 3.5, HEAVY_R = 4.5, SLAM_DMG = 1.5, HEAVY_K = 1.4;
// s; m/s straight down at the start; reach on landing, m (Heavy Impact); damage per m/s of the dive at the centre; Heavy Impact's damage times this
const SLAM_ACCEL = 40, SLAM_MAX = 45, SLAM_MIN = 12, SLAM_TICKS = sec(1.2), SLAM_KNOCK = 16, SLAM_TAKEN = 0.3, SLAM_GUARD = sec(0.25);
// m/s² more downwards while diving; fastest it counts; a ground pound's m/s; longest dive; m/s thrown (35% at the edge); crash damage taken times this; and for so long after
export const RECALL_COOLDOWN = 14, RECALL_BACK = 2, DEEP_BACK = 3, RECALL_SAMPLE = 10;   // s; s back (Deep Recall); ticks between samples

const quickMod = (cd, cost = 1) => ({ id: 'quickCycle', name: 'Quick Cycle', cost, desc: `Ready again ${+(cd * QUICK).toFixed(1)} s after use instead of ${cd} s.` });

// A hull piece (core, feet, wheels) resting on something.
function onGround(part) {
  for (const ent of part.mech.ents) if ((ent.kind.vital || ent.kind.hull) && part.sim.grounded(ent.body, 0.5)) return true;
  return false;
}

// ---- Afterimage --------------------------------------------------------------------------------------------------

// Its fin: two smoked-glass chevrons, the second a fainter echo of the first, on a dark hub.
defineKind('echoFin', {
  cat: 'part', density: 0.3, gravityScale: 0, mask: 0, angularDamping: 4, shapes: [poly([[0.5, -0.16], [0.78, 0], [0.5, 0.16], [0.58, 0]])],
  finish: { metal: 'glass', tint: 0xa8b8ff, detail: 'dome', rust: 0 },
  look: [
    poly([[0.42, -0.12], [0.6, 0], [0.42, 0.12], [0.48, 0]], { finish: { metal: 'glass', tint: 0x5d6a94, detail: 'plain', rust: 0 } }),
    poly([[0.56, -0.16], [0.82, 0], [0.56, 0.16], [0.63, 0]]),
    circle(0.04, 0.47, 0, { finish: { metal: 'dark', detail: 'dome' } }),
  ],
});

export class Afterimage extends Dash {
  static meta = {
    ...Dash.meta, id: 'afterimage', parent: 'dash', cost: 1, name: 'Afterimage', fin: 'echoFin', active: true,
    cooldown: AFTER_COOLDOWN, speed: AFTER_SPEED, energy: 0,
    desc: `Dashes ${AFTER_SPEED} m/s (aimed like the Dash) and leaves a decoy of your core where you were. Bots go for the decoy; it stands ${ECHO_SECONDS} s or until the first hit, which it soaks. No energy, ${AFTER_COOLDOWN} s cooldown.`,
    facts: `${AFTER_SPEED} m/s · decoy ${ECHO_SECONDS} s · ${AFTER_COOLDOWN} s`,
    tags: ['mobility', 'defence'],
    mods: [quickMod(AFTER_COOLDOWN), { id: 'longEcho', name: 'Long Echo', cost: 1, desc: `The decoy stands ${LONG_ECHO_SECONDS} s instead of ${ECHO_SECONDS} s.` }],
  };

  build() {
    super.build();
    this.cd = sec(this.meta.cooldown * (this.has('quickCycle') ? QUICK : 1));
    this.echoTicks = sec(this.has('longEcho') ? LONG_ECHO_SECONDS : ECHO_SECONDS);
  }

  go() {
    const p = this.core.getPosition(), x0 = p.x, y0 = p.y, a0 = this.core.getAngle();
    super.go();
    this.fx('afterimage', { x: x0, y: y0 });
    if (!this.sim.auth) return;
    if (this.echo && !this.echo.gone) this.sim.despawn(this.echo);
    const kind = ECHOES[this.mech.core.kind.name] || 'dashEcho';
    this.echo = this.sim.spawn(kind, { x: x0, y: y0, angle: a0, owner: this.pid, group: this.mech.group, mat: this.mech.loadout.material, scale: this.mech.scale });
    this.echo.ttl = this.echoTicks;
    this.echo.data.decoy = this.pid;
    this.mech.decoy = this.echo;   // what the bots aim at for as long as it stands (bots.js _perceive)
  }

  cooldownLeft() { return this.v[0] / 60; }
}

// ---- Slam --------------------------------------------------------------------------------------------------------

export class Slam extends Part {
  static meta = {
    id: 'slam', slot: 'module', family: 'dash', parent: 'dash', cost: 1, name: 'Slam', active: true, cooldown: SLAM_COOLDOWN,
    desc: `Dive straight down at ${SLAM_SPEED} m/s and faster. Landing throws every mech within ${SLAM_R} m away and deals ${SLAM_DMG} damage per m/s you hit at (about ${Math.round(SLAM_DMG * 36)} from a few metres up). Pressed on the ground: a smaller pound. You take ${Math.round((1 - SLAM_TAKEN) * 100)}% less crash damage while diving. No energy, ${SLAM_COOLDOWN} s cooldown.`,
    facts: `dive · ~${Math.round(SLAM_DMG * 36)} on landing within ${SLAM_R} m · ${SLAM_COOLDOWN} s`,
    tags: ['offence'],
    mods: [quickMod(SLAM_COOLDOWN), { id: 'heavyImpact', name: 'Heavy Impact', cost: 2, desc: `Landing deals ${Math.round((HEAVY_K - 1) * 100)}% more damage and reaches ${HEAVY_R} m instead of ${SLAM_R} m.` }],
  };

  // v: [cooldown ticks, ticks into the dive (0: not diving), fastest m/s down in this dive, ticks of the guard after landing]
  build() {
    this.v = [0, 0, 0, 0];
    this.cd = sec(SLAM_COOLDOWN * (this.has('quickCycle') ? QUICK : 1));
    this.reach = this.has('heavyImpact') ? HEAVY_R : SLAM_R;
    this.dmgK = this.has('heavyImpact') ? HEAVY_K : 1;
  }

  step() {
    const v = this.v;
    if (v[0] > 0) v[0]--;
    if (v[3] > 0) v[3]--;
    if (v[1] > 0) this.dive();
    else if (this.pressed() && v[0] === 0) this.start();
  }

  start() {
    const v = this.v;
    v[0] = this.cd; v[2] = 0;
    this.fx('slamDive', { x: this.mech.x, y: this.mech.y });
    if (onGround(this)) { this.land(true); return; }
    v[1] = 1;
    // Most of the sideways speed goes, and all the climb: straight down.
    const lv = this.core.getLinearVelocity();
    this.boostAll(-lv.x * 0.6, Math.max(0, SLAM_SPEED * this.mech.scale - lv.y));
  }

  dive() {
    const v = this.v;
    v[1]++;
    this.boostAll(0, SLAM_ACCEL / 60);
    const vy = this.core.getLinearVelocity().y;
    if (vy > v[2]) v[2] = vy;
    // Down: touching ground, or stopped short by whatever it hit (a mech, a crate, a hover's own thrust over a floor).
    const hit = v[1] > 2 && (onGround(this) || vy < v[2] * 0.35);
    if (hit || v[1] > SLAM_TICKS) this.land(hit);
  }

  // The landing: how hard is how fast the dive came down (a ground pound: SLAM_MIN).
  land(hit) {
    const v = this.v, mech = this.mech, speed = Math.min(SLAM_MAX, Math.max(SLAM_MIN, v[2] / mech.scale));
    v[1] = 0; v[3] = SLAM_GUARD;
    if (!hit) return;
    const R = this.reach * mech.scale, x = mech.x, y = mech.y;
    this.fx('slam', { x, y, s: Math.round(speed), r: R });
    if (!this.sim.auth) return;
    const thrown = new Set();
    for (const ent of this.sim.entsInCircle(x, y, R)) {
      if (ent.mech === mech || !ent.body.isDynamic() || ent.kind.fx || ent.kind.cat === 'proj') continue;
      const from = ent.mech ? ent.mech.core.body : ent.body, c = from.getWorldCenter();
      let dx = c.x - x, dy = c.y - y;
      const d = Math.hypot(dx, dy) || 0.001;
      if (d > R) continue;
      if (ent.mech) { if (thrown.has(ent.mech)) continue; thrown.add(ent.mech); }
      dx /= d; dy /= d;
      const f = 1 - d / R, dv = SLAM_KNOCK * (0.35 + 0.65 * f) * (speed / 30);
      for (const e of ent.mech ? ent.mech.ents : [ent]) {
        const m = e.body.getMass();
        e.body.applyLinearImpulse(Vec2(dx * dv * m, (dy * 0.5 - 0.6) * dv * m), e.body.getWorldCenter(), true);
      }
      this.sim.damage(ent.mech ? ent.mech.core : ent, speed * SLAM_DMG * this.dmgK * (0.4 + 0.6 * f) * mech.scale, this.pid, 'kinetic', c.x, c.y);
    }
  }

  damageScale(type) { return type === 'kinetic' && (this.v[1] > 0 || this.v[3] > 0) ? SLAM_TAKEN : 1; }
  diving() { return this.v[1] > 0; }
  active() { return this.v[1] > 0; }
  cooldown() { return this.v[0] / this.cd; }
  cooldownLeft() { return this.v[0] / 60; }
}

// ---- Recall ------------------------------------------------------------------------------------------------------

export class Recall extends Part {
  static meta = {
    id: 'recall', slot: 'module', family: 'dash', parent: 'dash', cost: 2, name: 'Recall', active: true, cooldown: RECALL_COOLDOWN,
    desc: `Snap back to where you were ${RECALL_BACK} s ago, stopped dead. Your hull stays as it is. If something is in the way there, you go to the nearest clear place since. No energy, ${RECALL_COOLDOWN} s cooldown.`,
    facts: `back ${RECALL_BACK} s · ${RECALL_COOLDOWN} s`,
    tags: ['mobility', 'defence'],
    mods: [quickMod(RECALL_COOLDOWN, 2), { id: 'deepRecall', name: 'Deep Recall', cost: 1, desc: `Goes back ${DEEP_BACK} s instead of ${RECALL_BACK} s.` }],
  };

  // v: [cooldown ticks, ticks to the next sample, samples held, next slot], then N samples [x, y] (a ring).
  build() {
    this.cd = sec(RECALL_COOLDOWN * (this.has('quickCycle') ? QUICK : 1));
    this.n = Math.round((this.has('deepRecall') ? DEEP_BACK : RECALL_BACK) * 60 / RECALL_SAMPLE);
    this.v = [0, 0, 0, 0, ...new Array(this.n * 2).fill(0)];
  }

  step() {
    const v = this.v;
    if (v[0] > 0) v[0]--;
    if (v[1] > 0) v[1]--;
    if (v[1] === 0) {
      v[1] = RECALL_SAMPLE;
      const p = this.core.getPosition(), i = 4 + v[3] * 2;
      v[i] = p.x; v[i + 1] = p.y;
      v[3] = (v[3] + 1) % this.n; v[2] = Math.min(this.n, v[2] + 1);
    }
    if (this.pressed() && v[0] === 0) this.go();
  }

  // The samples held, oldest first: [[x, y], ...].
  trail() {
    const v = this.v, held = v[2], first = held < this.n ? 0 : v[3], out = [];
    for (let k = 0; k < held; k++) { const i = 4 + ((first + k) % this.n) * 2; out.push([v[i], v[i + 1]]); }
    return out;
  }

  go() {
    const v = this.v, mech = this.mech, x0 = mech.x, y0 = mech.y, trail = this.trail();
    // The oldest sample the whole mech fits at; failing that each newer one in turn.
    for (let k = 0; k < trail.length; k++) {
      const [tx, ty] = trail[k], dx = tx - x0, dy = ty - y0;
      if (Math.hypot(dx, dy) < 0.3 || !mechFits(this, dx, dy)) continue;
      for (const ent of mech.ents) {
        const b = ent.body, p = b.getPosition();
        b.setTransform(Vec2(p.x + dx, p.y + dy), b.getAngle());
        b.setLinearVelocity(Vec2(0, 0));
        b.setAwake(true);
      }
      // The way back, newest first, for the browser to draw the snap along it.
      const path = [];
      for (let j = trail.length - 1; j >= k; j--) path.push(Math.round(trail[j][0] * 10) / 10, Math.round(trail[j][1] * 10) / 10);
      this.fx('recall', { x: tx, y: ty, x0, y0, p: path });
      v[0] = this.cd; v[2] = 0; v[1] = 0;   // the record starts again from here
      return;
    }
    this.fx('fizzle', { w: 'recall' });
  }

  cooldown() { return this.v[0] / this.cd; }
  cooldownLeft() { return this.v[0] / 60; }
}
