// The reactor hall: clean white panel, bare zinc, the coolant's blue glow.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in reactor.parts.js, what the browser draws of its own
// in public/js/render/biomes/reactor.js, its tests in test/biomes/reactor.test.js.
import { ZINC, MESH, SLICK, PAD, cells } from './finishes.js';

export const biome = {
  id: 'reactor', name: 'Reactor Hall', look: 'iron', arch: 'galleries', hall: 'dome', sets: ['tank', 'control', 'lift'], liquid: 'coolant', open: 0.72, pools: 0.4, core: true,
  machines: ['laser', 'gravlift', 'door'], props: ['quenchBarrel', 'crateSteel', 'cableDrum'],
};

export const look = {
  palette: { core: [0xd6dce0, 0xaab4bc], accent: 0x46deff },
  rock: { finish: { metal: 'panel', rust: 0.05 } },
  deck: { finish: MESH }, steel: { finish: { metal: 'galvanised', rust: 0.08 } }, bridge: { finish: MESH },
  cells: cells(SLICK, { metal: 'sand', tint: 0xaab4bc, rust: 0.1 }, MESH, PAD, ZINC),
  liquid: { color: 0x46deff, glow: 0.8 },
  lamps: [0x46deff, 0xeef7fd], lampWarm: 0xeef7fd,
  grade: { tint: 0x9adcf0, amount: 0.12 },
  air: ['bubbles', 'sparks', 'wisp'], backdrop: 'tankfarm', scour: { color: 0xff3b30 },
};
