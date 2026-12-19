// A hollow of crystal in black basalt: near-black columns, amethyst wherever the rock has opened.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in geode.parts.js, what the browser draws of its own
// in public/js/render/biomes/geode.js, its tests in test/biomes/geode.test.js.
import { TIMBER, IRON, MESH, ASH, PAD, cells } from './finishes.js';

export const biome = {
  id: 'geode', name: 'Geode', look: 'iron', arch: 'geode', hall: 'dome', sets: ['tower', 'drill', 'vault'], liquid: null, open: 0.63, frag: 'glass', bounce: true,
  machines: ['pad', 'laser'], props: ['shardCluster', 'boulder', 'lantern'],
};

export const look = {
  palette: { core: [0x3a3c44, 0x9a6ee6], accent: 0xe8cef4 },
  rock: { finish: { metal: 'basalt', rust: 0.15, top: 'rubble', under: 'crystal' } },
  deck: { finish: TIMBER }, steel: { finish: IRON }, bridge: { finish: MESH },
  cells: cells({ metal: 'crystal', rust: 0 }, ASH, MESH, PAD, TIMBER),
  liquid: { color: 0x3a2a6a, glow: 0.3 },
  lamps: [0xd9b8ff, 0xfff1d0], lampWarm: 0xe8cef4,
  grade: { tint: 0xb49bff, amount: 0.16 },
  air: ['shafts', 'drips'], backdrop: 'crystalwall', scour: { color: 0xff4a5a },
};
