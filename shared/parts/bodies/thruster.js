// Thruster Pod: a heavy armoured pod under gravity with a powerful vectored engine. WASD burns energy to fly;
// run the tank dry and it drops like the lump of metal it is until the reserve recovers.
import { Vec2 } from 'planck';
import { defineKind, ngon, box } from '../../kinds.js';
import { Part } from '../part.js';

const R = 0.6;
const REF = 2.598 * R * R * 1.45 + 0.5;
const RESTART = 18;

defineKind('thrusterCore', {
  cat: 'part', vital: true, usesMaterial: true,
  shapes: [ngon(6, R, 0, 0, Math.PI / 6), box(0.2, 0.12, 0, 0.6, 0, { density: 0.5, finish: { metal: 'dark', detail: 'plain' } })],
  density: 1.45, friction: 0.35, restitution: 0.1, linearDamping: 0.9, angularDamping: 1,
  finish: { metal: 'steel', detail: 'plate' },
  glow: { color: 0xff8a30, radius: 1.4, intensity: 0.5 },
});

export class Thruster extends Part {
  static meta = {
    id: 'thruster', slot: 'body', energy: true, name: 'Thruster Pod', hp: 135,
    desc: 'Heavy and tough. Flies on raw thrust that eats energy; when the tank is dry, it falls.',
    tags: ['flying', 'heavy'],
    stats: { Speed: 4, Agility: 2, Toughness: 5 },
    // Output is a thrust multiplier: at the default 30/s the engine pushes its full design thrust.
    cost: 0,
    power: { label: 'Thrust', unit: '% engine thrust', scale: 100, k: 1 / 30, min: 10, max: 35, flat: 30, pct: 25 },
  };

  build() {
    this.mech.core = this.spawn('thrusterCore', { x: this.mech.spawnX, y: this.mech.spawnY });
    this.v = [0];   // [1 = engine flamed out, waiting for the reserve]
  }

  step() {
    const body = this.core, m = this.mass(), h = this.heft(REF);
    const dir = this.moveDir();
    if (this.v[0] && this.mech.energy >= RESTART) this.v[0] = 0;
    if (dir.x || dir.y) {
      const k = this.v[0] ? 0 : this.power();
      if (k > 0 && this.mech.energy > 0) {
        const fy = dir.y < 0 ? 50 : 22;
        body.applyForceToCenter(Vec2(dir.x * 30 * m * h * k, dir.y * fy * m * h * k), true);
        if (this.sim.tick % 6 === 0) this.fx('thrust', { x: this.mech.x, y: this.mech.y, dx: dir.x, dy: dir.y });
      } else {
        if (!this.v[0]) { this.v[0] = 1; this.fx('flameout'); }
        // Out of fuel it can still shuffle along the floor.
        if (dir.x && this.sim.grounded(body)) body.applyForceToCenter(Vec2(dir.x * 14 * m * h, 0), true);
      }
    }
    const d = this.mech.mat.density;
    this.trackAngle(body, 0, 260 * d, 8 * d, 120 * d);
  }

  // Fraction of the restart reserve still missing while flamed out, for the HUD.
  cooldown() { return this.v[0] ? Math.max(0, 1 - this.mech.energy / RESTART) : 0; }
}

export class AfterburningThruster extends Thruster {
  static meta = {
    ...Thruster.meta, id: 'thrusterAB', parent: 'thruster', cost: 2, name: 'Afterburning Nozzles',
    desc: 'Thruster Pod whose nozzles take up to 55 energy/s and burn it more efficiently.',
    power: { ...Thruster.meta.power, k: 1 / 26, max: 55, flat: 36 },
  };
}
