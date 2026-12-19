// Hulls stacked and left to rust, as the iron caverns always were: dark plate, red rust, a salt bloom on it.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in reef.parts.js, what the browser draws of its own
// in public/js/render/biomes/reef.js, its tests in test/biomes/reef.test.js.
import { PAINTED, ZINC, MESH, SHEET, SLICK, ASH, PAD, cells } from './finishes.js';

export const biome = {
  id: 'reef', name: 'Scrap Reef', look: 'iron', arch: 'stacks', hall: 'tiers', sets: ['tower', 'tank', 'wreck', 'crane'], liquid: null, open: 0.69,
  machines: ['ball', 'spinner', 'fan'], props: ['tire', 'cableDrum', 'crateSteel', 'barrel'],
};

export const look = {
  palette: { core: [0x545864, 0x8a4620, 0x347074], accent: 0x6fd3ff },
  rock: { finish: { metal: 'tungsten', rust: 0.55, moss: 0.3, grow: 'salt' } },
  deck: { finish: PAINTED }, steel: { finish: SHEET }, bridge: { finish: MESH },
  cells: cells(SLICK, ASH, MESH, PAD, ZINC),
  liquid: { color: 0x2c4a52, glow: 0 },
  lamps: [0x6fd3ff, 0xffc070], lampWarm: 0xffc070,
  grade: { tint: 0xc89a78, amount: 0.1 },
  air: ['shafts', 'sparks', 'drips'], backdrop: 'hulks', scour: { color: 0xff7a2a },
};
