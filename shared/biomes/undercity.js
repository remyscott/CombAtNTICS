// The old city's lowest level: glazed tile concourses gone grimy, brick behind them, sodium light.
// How it builds (biome: the fields are explained at the foot of shared/drift.js, the hooks in shared/biomes/README.md)
// and how it looks (look: shared/driftlooks.js). Its own things are in undercity.parts.js, what the browser draws of its own
// in public/js/render/biomes/undercity.js, its tests in test/biomes/undercity.test.js.
import { DRY_TIMBER, ZINC, MESH, SLICK, ASH, PAD, cells } from './finishes.js';

export const biome = {
  id: 'undercity', name: 'Undercity', look: 'clay', arch: 'vaults', hall: 'station', sets: ['main', 'bunker', 'subway', 'vault'], liquid: null, open: 0.7,
  machines: ['door', 'lift'], props: ['lantern', 'clayPot', 'crate', 'sandbag'],
};

export const look = {
  palette: { core: [0xb9c2b0, 0x924e3a], accent: 0xffb84a },
  rock: { finish: { metal: 'tile', tint: 0xb9c2b0, rust: 0.5, moss: 0.3, grow: 'soot', top: 'rubble' } },
  deck: { finish: DRY_TIMBER }, steel: { finish: { metal: 'brick', rust: 0.4 } }, bridge: { finish: MESH },
  cells: cells(SLICK, ASH, MESH, PAD, ZINC),
  liquid: { color: 0x3a5a50, glow: 0 },
  lamps: [0xffb84a, 0xfff1d0], lampWarm: 0xffb84a,
  grade: { tint: 0xe8c890, amount: 0.14 },
  air: ['shafts', 'drips', 'sparks'], backdrop: 'concourse', scour: { color: 0xff4a2a },
};
