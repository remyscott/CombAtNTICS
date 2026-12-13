// Greatsword: the Big Sword again, a metre longer and heavier still, spun on the same pin with the same keys.
// It takes an age to get going and drags the whole mech round while it turns, and it reaches a metre further
// than anything else on a pin; once it is up to speed, whatever the far end meets is going to regret it.
import { poly } from '../../kinds.js';
import { BigSword, bladeKind } from './sword.js';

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
  };
}
