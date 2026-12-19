// The roof has fallen in: bedded sandstone under a storm sky, grass on every ledge.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in daylight.parts.js, what the browser draws of its own
// in public/js/render/biomes/daylight.js, its tests in test/biomes/daylight.test.js.
import { TIMBER, MESH, SLICK, SAND, PAD, cells } from './finishes.js';

export const biome = {
  id: 'daylight', name: 'Daylight', look: 'moss', arch: 'cave', hall: 'bowl', sets: ['tower', 'wreck', 'crane'], liquid: null, open: 0.74, sky: true,
  machines: ['pad', 'fan'], props: ['log', 'boulder', 'crate', 'clayPot'],
};

export const look = {
  palette: { core: [0x9a8a66, 0x688a3a, 0x7e7c76], accent: 0xffe2a8 },
  rock: { finish: { metal: 'rock', tint: 0x9a8a66, rust: 0.3, moss: 0.5, top: 'grass', under: 'roots' } },
  deck: { finish: TIMBER }, steel: { finish: { metal: 'concrete', rust: 0.3, moss: 0.4 } }, bridge: { finish: TIMBER },
  cells: cells(SLICK, SAND, MESH, PAD, TIMBER),
  liquid: { color: 0x3a8aa0, glow: 0 },
  lamps: [0xfff1d0, 0xffe2a8], lampWarm: 0xffe2a8,
  grade: { tint: 0xffe8b8, amount: 0.1 },
  air: ['shafts', 'spores'], backdrop: 'sky', scour: { color: 0xff5a14 },
};
