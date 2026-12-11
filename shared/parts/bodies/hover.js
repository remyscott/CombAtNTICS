// Hover Sphere: ignores gravity and flies wherever WASD points. The reference body: easy, no tricks.
import { Vec2 } from 'planck';
import { defineKind, circle } from '../../kinds.js';
import { Part } from '../part.js';

const R = 0.5;

defineKind('hoverCore', {
  cat: 'part', vital: true, usesMaterial: true,
  shapes: [circle(R)],
  density: 1, friction: 0.4, restitution: 0.2, linearDamping: 1.5, angularDamping: 0.5,
  finish: { metal: 'steel', detail: 'plate' },
});

export class Hover extends Part {
  static meta = {
    id: 'hover', slot: 'body', name: 'Hover Sphere', hp: 100, floats: true,
    desc: 'Floats free of gravity and flies in any direction, on energy. Steady, simple, never stuck.',
    // 2.8 N of force per energy/s: the default 10/s pushes 28 N.
    cost: 0,
    power: { label: 'Thrust', unit: 'N of thrust', k: 2.8, min: 3, max: 12, flat: 10, pct: 8 },
    tags: ['flying'],
    stats: { Speed: 3, Agility: 4, Toughness: 3 },
  };

  build() {
    this.mech.core = this.spawn('hoverCore', { x: this.mech.spawnX, y: this.mech.spawnY });
  }

  step() {
    const body = this.core;
    const dir = this.moveDir();
    if (dir.x || dir.y) {
      // Absolute force bought with energy, so heavy materials accelerate slower and light ones faster.
      const f = this.power();
      if (f > 0) body.applyForceToCenter(Vec2(dir.x * f, dir.y * f), true);
    }
    // Keep the sphere upright so its face reads; scaled by density so every material rights itself alike.
    this.trackAngle(body, 0, 160 * this.mech.mat.density, 3 * this.mech.mat.density, 60 * this.mech.mat.density);
  }
}

export class HoverHO extends Hover {
  static meta = {
    ...Hover.meta, id: 'hoverHO', parent: 'hover', cost: 2, name: 'High-Output Repulsors',
    desc: 'Hover Sphere with repulsors that take more power and turn it into more push: up to 20 energy/s at 3.2 N each.',
    power: { ...Hover.meta.power, k: 3.2, max: 20, flat: 14 },
  };
}
