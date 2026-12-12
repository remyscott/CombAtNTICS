// Core ballast: a block of dense metal at the heart of the mech. Passive modules: no key. The mass goes straight
// into the core body and the hull bonus into max HP when the mech is built (shared/sim/mech.js, from meta.ballast;
// a negative mass lightens the core, never below half of its own); the browser draws the block from the loadout.
// Some variants do a little more: the uranium slug irradiates its own hull, the gyro holds the core's angle, the
// reactive core blows up with the mech (onDeath, called by Sim.killMech) and the magnetic one tugs at props and
// rounds nearby.
import { Vec2 } from 'planck';
import { Part } from '../part.js';

const URANIUM_RADS = 0.25;                                   // hull a second the uranium slug costs its own mech
const GYRO_INERTIA = 4, GYRO_DAMPING = 8, GYRO_SPIN = 3;     // x the core's rotational inertia; added angular damping; rad/s cap
const BLAST = { r: 6, dmg: 60, impulse: 30 };               // the reactive core going up (a barrel is 5.5 m, 55, 26)
const MAGNET = { range: 6, pull: 25, maxForce: 30, bendRange: 3.5, bend: 90 };
// magnet: props within range are pulled in at up to `pull` m/s² (at most maxForce N each); rounds of others
// passing within bendRange are pushed sideways, away from the core, at up to `bend` m/s².

export class TitaniumCore extends Part {
  static meta = {
    id: 'coreTitanium', slot: 'module', family: 'coreTitanium', passive: true, name: 'Titanium Core', cost: 2,
    desc: 'A block of titanium at the heart: far more mass, so hits barely move you and you hit like a truck. +15% hull.',
    facts: '+15% hull · +3.5 kg',
    ballast: { look: 'titaniumBallast', mass: 3.5, hp: 1.15 },
    tags: ['defence', 'heavy'],
  };
}

export class TungstenCore extends TitaniumCore {
  static meta = {
    ...TitaniumCore.meta, id: 'coreTungsten', parent: 'coreTitanium', name: 'Tungsten Slug', cost: 3,
    desc: 'Twice the titanium core\'s mass again. Immovable, slow to turn around. +30% hull.',
    facts: '+30% hull · +7 kg',
    ballast: { look: 'tungstenBallast', mass: 7, hp: 1.3 },
  };
}

// Depleted uranium: heavier and tougher again, and it slowly cooks its own mech (a hundredth of a cesium reactor
// at a minute and a half, and it never grows).
export class UraniumCore extends TungstenCore {
  static meta = {
    ...TungstenCore.meta, id: 'coreUranium', parent: 'coreTungsten', name: 'Depleted Uranium Core', cost: 2,
    desc: `Denser than tungsten: +50% hull and nothing moves you, but it costs your own hull ${URANIUM_RADS} a second in radiation.`,
    facts: `+50% hull · +10 kg · −${URANIUM_RADS} hull/s`,
    ballast: { look: 'tungstenBallast', mass: 10, hp: 1.5 },
  };

  step() {
    // Once a second, like the cesium reactor's radiation (shared/sim/mech.js): quiet, no sparks.
    if (this.sim.auth && this.sim.tick % 60 === 30 && !this.mech.core.gone) this.sim.damage(this.mech.core, URANIUM_RADS, 0, 'rads');
  }
}

// Gyro core: little mass, but a flywheel that holds the core's angle. Far more rotational inertia, heavy angular
// damping, and a cap on how fast the core can turn at all, so hits cannot spin or flip the mech.
export class GyroCore extends TitaniumCore {
  static meta = {
    ...TitaniumCore.meta, id: 'coreGyro', parent: 'coreTitanium', name: 'Gyro Core', cost: 2,
    desc: 'A flywheel instead of a slug: little extra mass, but hits and blasts cannot spin you or flip you over. +10% hull.',
    facts: `+10% hull · +1.2 kg · turns at most ${GYRO_SPIN} rad/s`,
    ballast: { look: 'titaniumBallast', mass: 1.2, hp: 1.1 },
  };

  build() {
    const body = this.core, md = { mass: 0, center: Vec2(0, 0), I: 0 };
    body.getMassData(md);
    md.I *= GYRO_INERTIA;    // (a core that cannot rotate at all, the walker's, has none to multiply)
    body.setMassData(md);
    body.setAngularDamping(body.getAngularDamping() + GYRO_DAMPING);
  }

  step() {
    const w = this.core.getAngularVelocity();
    if (Math.abs(w) > GYRO_SPIN) this.core.setAngularVelocity(Math.sign(w) * GYRO_SPIN);
  }
}

// Hollow core: an empty shell where the frame's own core block was. Lighter than no ballast at all and a little
// less hull. (A variant of the titanium core because a family is one tree; it adds nothing to its cost.)
export class HollowCore extends TitaniumCore {
  static meta = {
    ...TitaniumCore.meta, id: 'coreHollow', parent: 'coreTitanium', name: 'Hollow Core', cost: 0,
    desc: 'The core block bored out: lighter than carrying no core at all, so you accelerate and jump harder, for 10% less hull.',
    facts: '−10% hull · −0.35 kg',
    ballast: { mass: -0.35, hp: 0.9 },   // no look: there is nothing to draw
    tags: ['mobility'],
  };
}

// Reactive core: when the mech is destroyed, the core goes up like a barrel, a little bigger. Server only.
export class ReactiveCore extends TitaniumCore {
  static meta = {
    ...TitaniumCore.meta, id: 'coreReactive', parent: 'coreTitanium', name: 'Reactive Core', cost: 2,
    desc: `The titanium core, primed: when your mech is destroyed it explodes, ${BLAST.r} m across, hitting like a barrel.`,
    facts: `+15% hull · +3.5 kg · ${BLAST.dmg} blast on death`,
  };

  onDeath() {
    if (!this.sim.auth || this.mech.core.gone) return;
    const p = this.core.getPosition(), k = this.mech.scale;
    this.sim.explode(p.x, p.y, BLAST.r * k, BLAST.dmg, BLAST.impulse, this.pid, 'blast', this.mech);
  }
}

// Magnetic core: pulls loose props in, and pushes passing rounds of others sideways, away from the core. Server
// only: props and rounds are the server's, and nothing pulls back on the mech, so prediction loses nothing.
export class MagneticCore extends TitaniumCore {
  static meta = {
    ...TitaniumCore.meta, id: 'coreMagnetic', parent: 'coreTitanium', name: 'Magnetic Core', cost: 2,
    desc: `A magnetised core: loose props within ${MAGNET.range} m drift in towards you, and rounds that pass close are bent away.`,
    facts: `+15% hull · +3.5 kg · pulls props within ${MAGNET.range} m`,
  };

  step() {
    if (!this.sim.auth || this.mech.core.gone) return;
    const k = this.mech.scale, R = MAGNET.range * k, B = MAGNET.bendRange * k;
    const p = this.core.getWorldCenter();
    for (const ent of this.sim.entsInCircle(p.x, p.y, R)) {
      const body = ent.body;
      if (ent.mech || ent.kind.fx || !body.isDynamic()) continue;
      const c = body.getWorldCenter();
      let dx = p.x - c.x, dy = p.y - c.y;    // towards the core
      const d = Math.hypot(dx, dy);
      if (d >= R || d < 0.3) continue;
      dx /= d; dy /= d;
      const m = body.getMass();
      if (ent.kind.cat === 'proj') {
        if (ent.owner === this.pid || d >= B) continue;
        const v = body.getLinearVelocity(), s = Math.hypot(v.x, v.y);
        if (s < 1) continue;
        // Square to its flight, on the side away from the core: it curves round instead of slowing down.
        let nx = -v.y / s, ny = v.x / s;
        if (nx * dx + ny * dy > 0) { nx = -nx; ny = -ny; }
        const a = MAGNET.bend * (1 - d / B);
        body.applyForceToCenter(Vec2(nx * a * m, ny * a * m), true);
      } else if (ent.kind.cat === 'prop') {
        const f = Math.min(m * MAGNET.pull * (1 - d / R), MAGNET.maxForce);
        body.applyForceToCenter(Vec2(dx * f, dy * f), true);
      }
    }
  }
}
