// A wet limestone cave under old forest, as the moss caverns always were: grey stone, green growth, old timber.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in mossrock.parts.js, what the browser draws of its own
// in public/js/render/biomes/mossrock.js, its tests in test/biomes/mossrock.test.js.
import { TIMBER, MESH, SLICK, FUNGUS, PAD, cells } from './finishes.js';

export const biome = {
  id: 'mossrock', name: 'Mossrock', look: 'moss', arch: 'cave', hall: 'arena', sets: ['bunker', 'tower', 'main', 'drill'], liquid: null, open: 0.62,
  machines: ['pad', 'fan'], props: ['crate', 'barrel', 'log', 'boulder', 'lantern'],
};

export const look = {
  palette: { core: [0x7e7c76, 0x688a3a, 0x5a6e52], accent: 0xffc070 },
  rock: { finish: { metal: 'concrete', rust: 0.35, moss: 0.6, under: 'roots' } },
  deck: { finish: TIMBER }, steel: { finish: { metal: 'painted', tint: 0x5a6e52, rust: 0.45 } }, bridge: { finish: MESH },
  cells: cells(SLICK, FUNGUS, MESH, PAD, TIMBER),
  liquid: { color: 0x2a6a5a, glow: 0 },
  lamps: [0xffc070, 0xfff1d0, 0x7cffb0], lampWarm: 0xfff1d0,
  grade: { tint: 0x9ab87a, amount: 0.1 },
  air: ['drips', 'fireflies', 'wisp'], backdrop: 'rootmats', scour: { color: 0xff6b1a },
};
