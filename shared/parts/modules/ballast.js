// Core ballast: a block of dense metal at the heart of the mech. Passive modules: no key, nothing to step. The
// mass goes straight into the core body and the hull bonus into max HP when the mech is built (shared/sim/mech.js,
// from meta.ballast); the browser draws the block from the loadout.
import { Part } from '../part.js';

export class TitaniumCore extends Part {
  static meta = {
    id: 'coreTitanium', slot: 'module', passive: true, name: 'Titanium Core', cost: 2,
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
