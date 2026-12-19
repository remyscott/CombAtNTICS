// The drain under everything: dark engineering brick, slime on it, standing water.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in sump.parts.js, what the browser draws of its own
// in public/js/render/biomes/sump.js, its tests in test/biomes/sump.test.js.
import { ZINC, MESH, SLICK, FUNGUS, PAD, cells } from './finishes.js';

export const biome = {
  id: 'sump', name: 'The Sump', look: 'moss', arch: 'cisterns', hall: 'cistern', sets: ['main', 'tank', 'lift', 'wreck'], liquid: 'water', open: 0.69, flood: true, pools: 0.35, vents: 0.35,
  machines: ['lift', 'fan', 'door'], props: ['barrel', 'crate', 'sandbag', 'log'],
};

export const look = {
  palette: { core: [0x4a5e60, 0x40846a], accent: 0x7cffb0 },
  rock: { finish: { metal: 'brick', tint: 0x4a5e60, rust: 0.3, moss: 0.55, grow: 'slime', under: 'stalactites' } },
  deck: { finish: MESH }, steel: { finish: ZINC }, bridge: { finish: MESH },
  cells: cells(SLICK, FUNGUS, MESH, PAD, ZINC),
  liquid: { color: 0x1a7480, glow: 0.15 },
  lamps: [0x7cffb0, 0x6fd3ff], lampWarm: 0xd8f0ff,
  grade: { tint: 0x6ab0a8, amount: 0.18 },
  air: ['drips', 'bubbles', 'wisp'], backdrop: 'cisterns', scour: { color: 0xff8a1e },
};
