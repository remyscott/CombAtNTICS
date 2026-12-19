// A cavern the fungus has taken: mauve stone under pale lichen, flesh-coloured shelves, spores that glow.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in mycelium.parts.js, what the browser draws of its own
// in public/js/render/biomes/mycelium.js, its tests in test/biomes/mycelium.test.js.
import { DRY_TIMBER, MESH, SLICK, FUNGUS, cells } from './finishes.js';

export const biome = {
  id: 'mycelium', name: 'Mycelium', look: 'moss', arch: 'bulbs', hall: 'pillars', sets: ['bunker', 'tower', 'wreck'], liquid: 'rot', open: 0.66, floor: 'soft', cover: 0.5, pools: 0.8, bounce: true,
  machines: ['pad', 'fan'], props: ['sporePod', 'puffball', 'log'],
};

export const look = {
  palette: { core: [0x5a4e60, 0xa87884], accent: 0x54e2ae },
  rock: { finish: { metal: 'rock', tint: 0x5a4e60, rust: 0.3, moss: 0.55, grow: 'lichen', top: 'caps', under: 'roots' } },
  deck: { finish: FUNGUS }, steel: { finish: { metal: 'tungsten', rust: 0.65 } }, bridge: { finish: DRY_TIMBER },
  cells: cells(SLICK, FUNGUS, MESH, { metal: 'fungus', tint: 0x3fae8c, rust: 0.1 }, DRY_TIMBER),
  liquid: { color: 0x4a6a3a, glow: 0.2 },
  lamps: [0x54e2ae, 0xb49bff], lampWarm: 0xb49bff,
  grade: { tint: 0x8a7ab8, amount: 0.18 },
  air: ['spores', 'fireflies'], backdrop: 'gills', scour: { color: 0xff6a3a },
};
