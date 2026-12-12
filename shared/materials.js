// Hull materials: a loadout choice that changes mass, toughness and the look of the mech's body.
// density/restitution scale the body's fixtures; hp scales max health; taken[type] scales damage received.
// Heavier bodies are slower because movement forces are sized for steel. Steel is free; the others cost build
// points (`cost`) and each is a little better than steel at one thing.

export const MATERIALS = {
  steel: {
    id: 'steel', name: 'Steel', cost: 0, desc: 'The baseline. No strengths, no weaknesses.',
    density: 1, hp: 1, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0.35,
  },
  aluminium: {
    id: 'aluminium', name: 'Aluminium', cost: 1, desc: 'Light and quick: accelerates harder on the same energy. Gets thrown around by hits.',
    density: 0.6, hp: 1, taken: { kinetic: 1, energy: 0.9, blast: 1.1 }, rust: 0,
  },
  silicone: {
    id: 'silicone', name: 'Silicone', cost: 1, desc: 'Featherweight and bouncy. Blunt hits and bullets barely register; energy and blasts hurt.',
    density: 0.5, hp: 1, restitution: 0.85, taken: { kinetic: 0.6, energy: 1.4, blast: 1.3 }, rust: 0,
  },
  titanium: {
    id: 'titanium', name: 'Titanium', cost: 2, desc: 'A quarter more hull for a fifth more weight, and it shrugs off a little of every hit.',
    density: 1.2, hp: 1.25, taken: { kinetic: 0.9, energy: 0.9, blast: 0.9 }, rust: 0.05,
  },
  tungsten: {
    id: 'tungsten', name: 'Tungsten', cost: 3, desc: 'Enormously heavy and slow. Shrugs off almost everything and hits like a truck.',
    density: 2.4, hp: 1.3, taken: { kinetic: 0.65, energy: 0.8, blast: 0.65 }, rust: 0.15,
  },
};

export const MATERIAL_IDS = Object.keys(MATERIALS);
