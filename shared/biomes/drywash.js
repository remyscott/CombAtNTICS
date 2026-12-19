// A dry riverbed cut through clay, as the clay caverns always were: cracked red-brown ground, drifted sand.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in drywash.parts.js, what the browser draws of its own
// in public/js/render/biomes/drywash.js, its tests in test/biomes/drywash.test.js.
import { DRY_TIMBER, MESH, SLICK, SAND, PAD, cells } from './finishes.js';

export const biome = {
  id: 'drywash', name: 'Dry Wash', look: 'clay', arch: 'shelves', hall: 'switchback', sets: ['bunker', 'tower', 'drill', 'silo'], liquid: null, open: 0.69, floor: 'soft', cover: 0.55, frag: 'crumble',
  machines: ['pad', 'ball'], props: ['clayPot', 'sandbag', 'boulder', 'tire'],
};

export const look = {
  palette: { core: [0x9a7a5c, 0xc4a470], accent: 0xe6cc9a },
  rock: { finish: { metal: 'clay', tint: 0x9a7a5c, rust: 0.5, top: 'sand' } },
  deck: { finish: DRY_TIMBER }, steel: { finish: { metal: 'brick', tint: 0x9a7a5c, rust: 0.5 } }, bridge: { finish: DRY_TIMBER },
  cells: cells(SLICK, SAND, MESH, PAD, DRY_TIMBER),
  liquid: { color: 0x7a6a4a, glow: 0 },
  lamps: [0xffc070, 0xffe2a8], lampWarm: 0xffc070,
  grade: { tint: 0xf0c890, amount: 0.14 },
  air: ['sand', 'shafts'], backdrop: 'strata', scour: { color: 0xff7a1a },
};
