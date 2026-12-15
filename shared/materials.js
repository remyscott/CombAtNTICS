// Hull materials: a loadout choice that changes mass, toughness and the look of the mech's body.
// density/restitution scale the body's fixtures; hp scales max health; taken[type] scales damage received;
// dealt (optional) scales all the damage the mech deals (Sim.damage).
// Heavier bodies are slower because movement forces are sized for steel.
//
// One small tree, rooted at steel (free): `parent` is the material it upgrades from and `cost` what the step adds,
// as for parts (shared/upgrades.js treeCost). Three lines: light (Aluminium, then Titanium: light and tough),
// energy-proof (Gold) and glass-cannon (Glass). Raw toughness for weight is Armor Plating (shared/upgrades.js ARMOR),
// not a material.

export const MATERIALS = {
  steel: {
    id: 'steel', name: 'Steel', cost: 0, desc: 'Standard hull and weight. No bonuses or penalties.',
    density: 1, hp: 1, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0.35,
  },
  aluminium: {
    id: 'aluminium', parent: 'steel', name: 'Aluminium', cost: 1, desc: '40% lighter, so it accelerates harder on the same energy and is shoved further by hits.',
    density: 0.6, hp: 1, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0,
  },
  titanium: {
    id: 'titanium', parent: 'aluminium', name: 'Titanium', cost: 2, desc: '25% lighter than steel and tougher: +15% hull and all damage taken -10%.',
    density: 0.75, hp: 1.15, taken: { kinetic: 0.9, energy: 0.9, blast: 0.9 }, rust: 0.05,
  },
  gold: {
    id: 'gold', parent: 'steel', name: 'Gold', cost: 1, desc: 'Energy damage taken -50%, but kinetic damage +15% and 60% heavier.',
    density: 1.6, hp: 1, taken: { kinetic: 1.15, energy: 0.5, blast: 1 }, rust: 0,
  },
  glass: {
    id: 'glass', parent: 'steel', name: 'Glass', cost: 1, desc: 'All damage you deal +25%, but 40% less hull.',
    density: 1, hp: 0.6, taken: { kinetic: 1, energy: 1, blast: 1 }, rust: 0, dealt: 1.25,
  },
};

export const MATERIAL_IDS = Object.keys(MATERIALS);

// Materials that were dropped, and what a build that names one gets instead: { material, armor } (armor: steps of
// Armor Plating added, for the heavy ones).
export const LEGACY_MATERIALS = {
  silicone: { material: 'aluminium' },
  plastic: { material: 'aluminium' },
  tungsten: { material: 'steel', armor: 2 },
};

// Points a material costs: its own step and every step above it.
export function materialCost(id) {
  let total = 0;
  for (let m = MATERIALS[id], guard = 0; m && guard < 8; m = MATERIALS[m.parent], guard++) total += m.cost || 0;
  return total;
}
