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
    desc: 'A metre more blade than the Big Sword and half again its weight. Very slow to spin up and it hauls the mech about, but nothing on a pin reaches further or hits harder at speed.',
    tags: ['melee', 'heavy'],
    power: { ...BigSword.meta.power, k: 4, rated: 38 },
    drag: 0.4,
  };
}
