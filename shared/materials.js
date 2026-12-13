// Hull materials: a loadout choice that changes mass, toughness and the look of the mech's body.
// density/restitution scale the body's fixtures; hp scales max health; taken[type] scales damage received;
// dealt (optional) scales all the damage the mech deals (Sim.damage).
// Heavier bodies are slower because movement forces are sized for steel. Steel is free; the others cost build
// points (`cost`) and each is a little better than steel at one thing.

export const MATERIALS = {
  steel: {
    id: 'steel', name: 'Steel', cost: 0, desc: 'Standard hull and weight. No bonuses or penalties.',
    density: 1, hp: 1, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0.35,
  },
  aluminium: {
    id: 'aluminium', name: 'Aluminium', cost: 1, desc: '40% lighter, so it accelerates harder on the same energy and is shoved further by hits. Energy damage -10%, blasts +10%.',
    density: 0.6, hp: 1, taken: { kinetic: 1, energy: 0.9, blast: 1.1 }, rust: 0,
  },
  silicone: {
    id: 'silicone', name: 'Silicone', cost: 1, desc: 'Half the weight and bouncy. Kinetic damage -40%, but energy damage +40% and blasts +30%.',
    density: 0.5, hp: 1, restitution: 0.85, taken: { kinetic: 0.6, energy: 1.4, blast: 1.3 }, rust: 0,
  },
  titanium: {
    id: 'titanium', name: 'Titanium', cost: 2, desc: '+25% hull for 20% more weight. All damage taken -10%.',
    density: 1.2, hp: 1.25, taken: { kinetic: 0.9, energy: 0.9, blast: 0.9 }, rust: 0.05,
  },
  tungsten: {
    id: 'tungsten', name: 'Tungsten', cost: 3, desc: '2.4 times the weight, so it is slow. +30% hull; kinetic and blast damage taken -35%, energy -20%.',
    density: 2.4, hp: 1.3, taken: { kinetic: 0.65, energy: 0.8, blast: 0.65 }, rust: 0.15,
  },
  gold: {
    id: 'gold', name: 'Gold', cost: 1, desc: 'Energy damage taken -50%, but kinetic damage +15% and 60% heavier.',
    density: 1.6, hp: 1, taken: { kinetic: 1.15, energy: 0.5, blast: 1 }, rust: 0,
  },
  plastic: {
    id: 'plastic', name: 'Plastic', cost: 1, desc: '60% lighter, energy damage -20%. -15% hull, kinetic damage +15%, blasts +20%.',
    density: 0.4, hp: 0.85, taken: { kinetic: 1.15, energy: 0.8, blast: 1.2 }, rust: 0,
  },
  glass: {
    id: 'glass', name: 'Glass', cost: 1, desc: 'All damage you deal +25%, but 40% less hull.',
    density: 1, hp: 0.6, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0, dealt: 1.25,
  },
};

export const MATERIAL_IDS = Object.keys(MATERIALS);
