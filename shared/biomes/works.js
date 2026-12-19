// A working foundry: bays of sooted brick, dark plate, everything lit by the furnaces.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in works.parts.js, what the browser draws of its own
// in public/js/render/biomes/works.js, its tests in test/biomes/works.test.js.
import { PAINTED, IRON, ZINC, MESH, SLICK, ASH, PAD, cells } from './finishes.js';

export const biome = {
  id: 'works', name: 'Foundry Works', look: 'iron', arch: 'works', hall: 'belt', sets: ['tank', 'main', 'crane', 'silo', 'control'], liquid: null, open: 0.65, vents: 0.5,
  machines: ['belt', 'press', 'hopper', 'spinner'], props: ['crate', 'crateSteel', 'barrel', 'gasCanister', 'cableDrum'],
};

export const look = {
  palette: { core: [0x924e3a, 0x545864, 0x347074], accent: 0xff6a1a },
  rock: { finish: { metal: 'brick', rust: 0.4, moss: 0.4, grow: 'soot', top: 'soot' } },
  deck: { finish: PAINTED }, steel: { finish: IRON }, bridge: { finish: MESH },
  cells: cells(SLICK, ASH, MESH, PAD, ZINC),
  liquid: { color: 0xff6416, glow: 1 },
  lamps: [0xffa050, 0xfff1d0, 0xff6a1a], lampWarm: 0xffa050,
  grade: { tint: 0xffb070, amount: 0.14 },
  air: ['embers', 'smoke', 'sparks'], backdrop: 'foundry', scour: { color: 0xff5a14 },
};
