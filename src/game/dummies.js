// Training dummies for the sandbox lobby (game.js, sandbox: true): mechs that stand where they drop and never fight
// back. No weapons, no modules (a shield or a repair would switch itself on), and an input that presses nothing. Each
// is a different hull to try a build against, from a bare starter to a plated heavy, and comes back after a wreck.
// normalizeLoadout trims anything a level cannot buy, so a lineup entry stays legal when the costs change.
import { normalizeLoadout } from '../../shared/parts/index.js';

export const DUMMY_LINEUP = [
  { name: 'Scrap Dummy', level: 2, body: 'hover', material: 'steel', armor: 0, size: 0 },
  { name: 'Plated Dummy', level: 5, body: 'rover', material: 'steel', armor: 3, size: 0 },
  { name: 'Glass Dummy', level: 6, body: 'walker', material: 'glass', armor: 0, size: 1 },
  { name: 'Gold Dummy', level: 9, body: 'rover', material: 'gold', armor: 4, size: 1 },
  { name: 'Titan Dummy', level: 12, body: 'walker', material: 'titanium', armor: 5, size: 2 },
  { name: 'Heavy Dummy', level: 15, body: 'rover', material: 'steel', armor: 6, size: 4 },
];
export const MAX_DUMMIES = 12;

// The i-th dummy: { name, level, loadout }. Past the lineup it goes round again with a number on the name.
export function dummyAt(i) {
  const d = DUMMY_LINEUP[i % DUMMY_LINEUP.length];
  const lap = Math.floor(i / DUMMY_LINEUP.length);
  const loadout = normalizeLoadout({ body: d.body, material: d.material, armor: d.armor, size: d.size, weapons: ['none', 'none'], modules: [], mods: {} }, d.level);
  return { name: lap ? `${d.name} ${lap + 1}` : d.name, level: d.level, loadout };
}
