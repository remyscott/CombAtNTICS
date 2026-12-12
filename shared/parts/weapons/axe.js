// Axe: a double-bitted head on the end of a light shaft, spun on the sword's pin with the sword's keys. All the
// weight is out at the tip, so it is slow to get going and slow to stop, and when the head lands it hits harder
// than any blade its size, either way round. It chops props to bits: triple damage to anything that is not a mech.
import { box, poly } from '../../kinds.js';
import { Sword, bladeKind } from './sword.js';

const HEAD = { density: 1.1, finish: { metal: 'steel', detail: 'blade', rust: 0.15 } };
const BIT = [[2.25, 0.06], [2.8, 0.06], [3.05, 0.58], [2.5, 0.7], [2.0, 0.58]];
bladeKind('axe', {
  cat: 'part', bullet: true, density: 0.35, friction: 0.4, restitution: 0, objectDmg: 3,
  shapes: [
    box(0.85, 0.065, 1.55, 0, 0, { dmg: 0 }),
    // two wedge-shaped bits, one either side of the shaft, and a cap on the end
    poly(BIT.map(([x, y]) => [x, -y]), { ...HEAD, dmg: 7.5, min: 2 }),
    poly(BIT, { ...HEAD, dmg: 7.5, min: 2 }),
    box(0.28, 0.07, 2.52, 0, 0, { ...HEAD, dmg: 2, min: 2 }),
  ],
  finish: { metal: 'dark', detail: 'grip', rust: 0.2 },
});

export class Axe extends Sword {
  static meta = {
    ...Sword.meta, id: 'axe', parent: 'sword', cost: 2, name: 'Axe', kind: 'axe', range: 3,
    desc: 'All the weight in a double-bitted head at the tip: slow to spin up, but it hits harder than a sword, cuts both ways and smashes crates and barrels three times as hard.',
    tags: ['melee', 'heavy'],
    drag: 0.2,
  };
}
