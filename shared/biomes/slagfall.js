// Where the furnaces above drain: the same black basalt, sooted, over a river of slag.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in slagfall.parts.js, what the browser draws of its own
// in public/js/render/biomes/slagfall.js, its tests in test/biomes/slagfall.test.js.
import { IRON, ZINC, ASH, PAD, cells } from './finishes.js';

export const biome = {
  id: 'slagfall', name: 'Slagfall', look: 'iron', arch: 'columns', hall: 'islands', sets: ['main', 'bunker', 'drill', 'silo'], liquid: 'slag', open: 0.69, flood: true, pools: 0.5, frag: 'crumble', vents: 0.5,
  machines: ['incinerator', 'press'], props: ['boulder', 'quenchBarrel', 'crateSteel'],
};

export const look = {
  palette: { core: [0x3a3c44, 0x1c1a1a], accent: 0xff6416 },
  rock: { finish: { metal: 'basalt', rust: 0.25, moss: 0.45, grow: 'soot', top: 'soot', under: 'drips' } },
  deck: { finish: { metal: 'mesh', rust: 0.7 } }, steel: { finish: IRON }, bridge: { finish: { metal: 'mesh', rust: 0.7 } },
  cells: cells({ metal: 'crystal', tint: 0x1c1a1a, rust: 0.2 }, ASH, { metal: 'mesh', rust: 0.7 }, PAD, ZINC),
  liquid: { color: 0xff6416, glow: 1 },
  lamps: [0xff8a3a, 0xffc070], lampWarm: 0xff8a3a,
  grade: { tint: 0xff9a5a, amount: 0.2 },
  air: ['embers', 'smoke', 'shafts'], backdrop: 'furnaces', scour: { color: 0xffb020 },
};
