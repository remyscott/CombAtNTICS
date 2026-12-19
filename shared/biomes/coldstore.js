// A refrigerated vault: white panel gone to frost, ice on every ledge, cold blue light.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in coldstore.parts.js, what the browser draws of its own
// in public/js/render/biomes/coldstore.js, its tests in test/biomes/coldstore.test.js.
import { ZINC, MESH, SHEET, ICE, PAD, cells } from './finishes.js';

export const biome = {
  id: 'coldstore', name: 'Cold Store', look: 'iron', arch: 'aisles', hall: 'lake', sets: ['tank', 'bunker', 'vault', 'lift'], liquid: 'water', open: 0.69, floor: 'ice', cover: 0.6,
  machines: ['door', 'fan', 'belt'], props: ['iceBlock', 'crateSteel', 'crate'],
};

export const look = {
  palette: { core: [0xc4d2dc, 0x8fb8d8], accent: 0x6fd3ff },
  rock: { finish: { metal: 'panel', tint: 0xc4d2dc, rust: 0.2, moss: 0.6, grow: 'frost', top: 'frost', under: 'icicles' } },
  deck: { finish: SHEET }, steel: { finish: ZINC }, bridge: { finish: MESH },
  cells: cells(ICE, { metal: 'sand', tint: 0xc4d2dc, rust: 0 }, MESH, PAD, ZINC),
  liquid: { color: 0x46deff, glow: 0.6 },
  lamps: [0x9fd4ff, 0xeef7fd, 0x6fd3ff], lampWarm: 0xeef7fd,
  grade: { tint: 0x9cc8f0, amount: 0.2 },
  air: ['snow', 'wisp'], backdrop: 'icecolumns', scour: { color: 0xff5a3c },
};
