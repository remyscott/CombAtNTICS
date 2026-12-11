// Body materials: a loadout choice that changes mass, toughness and the look of the mech's body.
// density/restitution scale the body's fixtures; hp scales max health; taken[type] scales damage received.
// Heavier bodies are slower because movement forces are sized for steel.

export const MATERIALS = {
  steel: {
    id: 'steel', name: 'Steel', desc: 'The baseline. No strengths, no weaknesses.',
    density: 1, hp: 1, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0.35,
  },
  titanium: {
    id: 'titanium', name: 'Titanium', desc: 'Heavier and tougher. Hits harder when it rams, turns slower.',
    density: 1.5, hp: 1.3, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0.05,
  },
  aluminium: {
    id: 'aluminium', name: 'Aluminium', desc: 'Light and quick. Gets thrown around by every hit.',
    density: 0.6, hp: 0.9, taken: { kinetic: 1, energy: 1, blast: 1.1 }, rust: 0,
  },
  tungsten: {
    id: 'tungsten', name: 'Tungsten', desc: 'Enormously heavy and slow. Shrugs off almost everything.',
    density: 2.6, hp: 1.2, taken: { kinetic: 0.6, energy: 0.75, blast: 0.6 }, rust: 0.15,
  },
  silicone: {
    id: 'silicone', name: 'Silicone', desc: 'Featherweight and bouncy. Blunt hits barely register; energy and blasts hurt.',
    density: 0.5, hp: 1, restitution: 0.85, taken: { kinetic: 0.5, energy: 1.5, blast: 1.4 }, rust: 0,
  },
};

export const MATERIAL_IDS = Object.keys(MATERIALS);
