// Greatsword: the Big Sword again, a metre longer and heavier still, spun on the same pin with the same keys.
// It takes an age to get going and drags the whole mech round while it turns, and it reaches a metre further
// than anything else on a pin; once it is up to speed, whatever the far end meets is going to regret it.
import { Vec2 } from 'planck';
import { box, poly } from '../../kinds.js';
import { BTN, sec } from '../../constants.js';
import { BigSword, bladeKind, MAX_SPIN, MODS, CLEAVER_MOD } from './sword.js';

bladeKind('greatsword', {
  cat: 'part', bullet: true, density: 1.2, friction: 0.4, restitution: 0,
  shapes: [poly([[0.8, -0.4], [3.6, -0.4], [4.05, 0], [3.6, 0.4], [0.8, 0.4]], { dmg: 6.2, min: 2.5 })],
  finish: { metal: 'tungsten', detail: 'blade', rust: 0.2 },
});

export class Greatsword extends BigSword {
  static meta = {
    ...BigSword.meta, id: 'greatsword', parent: 'bigSword', cost: 2, name: 'Greatsword', kind: 'greatsword', range: 4,
    desc: '4 m blade, 1 m longer and heavier than the Big Sword. Very slow to spin up and drags the mech around; costs up to 38 energy a second.',
    tags: ['melee', 'heavy'],
    power: { ...BigSword.meta.power, k: 4, rated: 38 },
    drag: 0.4,
    mods: [...BigSword.meta.mods, CLEAVER_MOD],
  };
}

// ---- Meteor Blade -------------------------------------------------------------------------------------------
// The Greatsword with a rocket motor strapped to the flat of the blade near the tip (a casing over each edge). The fire key lights it (the
// blade's own: the sword's mouse steering never takes it): for BURN_TIME the motor pushes the blade round the way it
// is already turning (or the way a spin key asks, or clockwise from rest) with BURN_FORCE at the tip, which is a far
// bigger torque than the spin drive's, and it is a real force on the blade, so the whole mech is thrown about by it.
// A lump of energy a burn, then BURN_COOLDOWN before the next. While it burns, a damaging hit also goes off as a
// small blast where it landed (at most one every BLAST_GAP; the wielder is spared).
const BURN_TIME = sec(0.7), BURN_COOLDOWN = sec(3), BURN_ENERGY = 34, BURN_FORCE = 150, BURN_BRACE = 0.65, BURN_AT = 3.5;
const BLAST_GAP = sec(0.2), BLAST_MIN = 3, BLAST_R = 2.6, BLAST_DMG = 18, BLAST_PUSH = 7;

bladeKind('meteorBlade', {
  cat: 'part', bullet: true, density: 1.2, friction: 0.4, restitution: 0,
  shapes: [
    poly([[0.8, -0.42], [3.75, -0.42], [4.25, 0], [3.75, 0.42], [0.8, 0.42]], { dmg: 6.4, min: 2.5 }),
    // The motor: a casing clamped over each edge of the blade (so whichever way it burns, one is behind it), and a
    // dark nozzle at the end of each. They stand out past the edge, so they
    // meet a target first: they hit as hard as the blade does. (mastery: null: left plain under a skin, gold on the top tier.)
    ...[-1, 1].flatMap((e) => [
      box(0.4, 0.13, BURN_AT - 0.1, e * 0.5, 0, { dmg: 6.4, min: 2.5, density: 0.4, finish: { metal: 'hazard', detail: 'plate', rust: 0.1, mastery: null } }),
      box(0.06, 0.17, BURN_AT - 0.54, e * 0.5, 0, { dmg: 6.4, min: 2.5, density: 0.4, finish: { metal: 'dark', detail: 'plain', rust: 0.2, mastery: null } }),
    ]),
  ],
  finish: { metal: 'tungsten', detail: 'blade', rust: 0.25 },
});

// v (after the sword's own vars, from this.k): burn ticks left, cooldown ticks left, the way the burn pushes (+1 / -1).
const BURN = 0, CD = 1, DIR = 2;

export class MeteorBlade extends Greatsword {
  static meta = {
    ...Greatsword.meta, id: 'meteorBlade', parent: 'greatsword', cost: 4, name: 'Meteor Blade', kind: 'meteorBlade', range: 4.2,
    desc: `A 4.2 m Greatsword with a rocket motor near the tip. Press fire to light it: for ${BURN_TIME / 60} s it drives the blade round the way it is turning, far harder than the spin drive can, and hits while it burns also explode for ${BLAST_DMG} blast damage in ${BLAST_R} m. ${BURN_ENERGY} energy a burn, ${BURN_COOLDOWN / 60} s cooldown. The burn throws the whole mech about. Spinning costs up to 40 energy a second.`,
    facts: `burn ${BURN_TIME / 60} s · ${BURN_ENERGY} energy · ${BURN_COOLDOWN / 60} s cooldown  ·  hits while burning: +${BLAST_DMG} blast in ${BLAST_R} m`,
    power: { ...Greatsword.meta.power, k: 4.2, rated: 40 },
    drag: 0.44,
    cooldown: BURN_COOLDOWN / 60,
    mods: [...MODS.filter((mod) => mod.id !== 'doubleBlade'), CLEAVER_MOD],   // one motor, one blade
  };

  config(key, fallback) { return key === 'swordAim' ? undefined : super.config(key, fallback); }

  tune(double) {
    super.tune(double);
    this.k = this.v.length;
    this.v.push(0, 0, 1);
  }

  step() {
    const v = this.v, k = this.k, body = this.ent.body;
    if (v[k + CD] > 0) v[k + CD]--;
    if (this.mech.netFlags == null && !this.away()) {
      if (this.pressed() && v[k + CD] === 0 && v[k + BURN] === 0 && this.spend(BURN_ENERGY)) {
        const rel = body.getAngularVelocity() - this.core.getAngularVelocity();
        v[k + DIR] = this.down(BTN.SPIN_CW) ? 1 : this.down(BTN.SPIN_CCW) ? -1 : Math.abs(rel) > 0.5 ? Math.sign(rel) : v[k + DIR];
        v[k + BURN] = BURN_TIME;
        v[k + CD] = BURN_COOLDOWN;
        this.fx('ignite', this.motor(body));
      }
      if (v[k + BURN] > 0) {
        v[k + BURN]--;
        // The motor's push, square to the blade at the motor. Against something solid only a fifth of it bites
        // (as the spin drive's does), or the blade would pole-vault the mech.
        const dir = v[k + DIR], m = this.motor(body), grip = this.pushesIntoSolid(body, this.core.getPosition(), dir) ? 0.2 : 1;
        if ((body.getAngularVelocity() - this.core.getAngularVelocity()) * dir < MAX_SPIN) {
          // BURN_BRACE of it is braced against the core (the pin takes it), so that share only turns the blade; the
          // rest is thrust on the mech as a whole.
          const fx = m.dx * BURN_FORCE * grip, fy = m.dy * BURN_FORCE * grip;
          body.applyForce(Vec2(fx, fy), Vec2(m.x, m.y), true);
          this.core.applyForceToCenter(Vec2(-fx * BURN_BRACE, -fy * BURN_BRACE), true);
        }
        if (this.sim.tick % 2 === 0) this.fx('thrust', m);
      }
    }
    super.step();
  }

  // Where the motor is and the way it pushes (unit), in the world.
  motor(body) {
    const a = body.getAngle(), s = this.mech.scale, p = body.getPosition(), dir = this.v[this.k + DIR];
    return { x: p.x + Math.cos(a) * BURN_AT * s, y: p.y + Math.sin(a) * BURN_AT * s, dx: -Math.sin(a) * dir, dy: Math.cos(a) * dir };
  }

  // Server only: a hit while the motor burns also goes off as a blast.
  dealt(victim, amount, x, y) {
    super.dealt(victim, amount, x, y);
    if (!(this.v[this.k + BURN] > 0) || amount < BLAST_MIN || this.sim.tick < (this.blastAt || 0)) return;
    this.blastAt = this.sim.tick + BLAST_GAP;
    this.sim.explode(x, y, BLAST_R, BLAST_DMG, BLAST_PUSH, this.pid, 'blast', this.mech);
  }

  // For the reticle: 1 just lit .. 0 burnt out.
  burnLeft() { return this.v[this.k + BURN] / BURN_TIME; }
  burning() { return this.v[this.k + BURN] > 0; }
  burnReady() { return this.v[this.k + CD] === 0 && this.mech.energy >= BURN_ENERGY; }
  // For the HUD: 1 just lit .. 0 ready.
  cooldown() { return this.v[this.k + CD] / BURN_COOLDOWN; }
}
