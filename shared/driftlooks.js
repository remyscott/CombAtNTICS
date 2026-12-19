// What each biome of the Drift (shared/drift.js BIOMES) looks like: pure data, for the map builder (shared/driftmap.js)
// and the renderer (public/js/scene.js, public/js/render/) alike. No effect on play, bar a cell's `friction`.
//
// A finish names a material of public/js/render/textures.js and how worn it is:
//   { metal, tint?, rust?, moss?, grow?, top?, under?, seed? }
//   metal   the material (METALS there); tint replaces its colour
//   rust    0..1: rust on a metal, grime on anything else (always given: the arena's own default is a rusty plate)
//   moss    0..1: how much grows over it; grow says what ('moss' when left out, or frost, soot, lichen, slime, salt)
//   top     what dresses the tops of its ledges: grass, frost, sand, soot, rubble, caps ('moss' comes with moss)
//   under   what hangs from its undersides: roots, icicles, stalactites, drips, crystal
// None of them carries a `detail`: every one is laid as tiles, so a square of the strip can be built on its own.
//
// A look:
//   palette   { core: [two or three colours], accent }: what the place is known by. The big surfaces (rock, deck,
//             steel, bridge) are tinted in core colours only; the special cells look alike in every biome, so a
//             pilot learns them once
//   rock      the ground itself; frame: the same on another seed, for the rim round the window
//   deck      drop-through decks and ladders' rungs; steel: built walls; bridge: the road where it crosses open air
//   cells     the special cells: ice (slick: friction 0.2), soft, grate, bounce, scaffold (drawn, not solid)
//   liquid    { color, glow 0..1 }: what floods it (glow: how much it lights its surroundings)
//   lamps     the colours its lamps are picked from; lampWarm: its hall lamp
//   grade     { tint, amount 0..0.35 }: the cast over everything while the camera is in it
//   air       the particles in its air (scene.js AIR)
//   backdrop  which far wall stands behind it (render/backdrop.js SETS)
//   scour     { color }: the Scour's edge here. Always a hot colour: it is the one thing that must read as danger.

// Fittings many biomes share (each distinct material and tint is a set of tiles to bake and keep).
const TIMBER = { metal: 'wood', rust: 0.3, moss: 0.22 };
const DRY_TIMBER = { metal: 'wood', rust: 0.5, moss: 0.1 };
const PAINTED = { metal: 'painted', rust: 0.22 };
const IRON = { metal: 'tungsten', rust: 0.4 };
const ZINC = { metal: 'galvanised', rust: 0.2 };
const MESH = { metal: 'mesh', rust: 0.35 };
const SHEET = { metal: 'corrugated', rust: 0.45 };
const ICE = { metal: 'ice', rust: 0 };
const SLICK = { metal: 'aluminium', rust: 0.04 };           // oiled plate: what is slick where nothing freezes
const SAND = { metal: 'sand', rust: 0.15 };
const ASH = { metal: 'sand', tint: 0x5c5754, rust: 0.3 };
const FUNGUS = { metal: 'fungus', rust: 0.15 };
const PAD = { metal: 'silicone', tint: 0x2f6f66, rust: 0.1 };   // a sprung rubber pad, the one teal thing wherever it is
const cells = (ice, soft, grate, bounce, scaffold) => ({ ice: { finish: ice, friction: 0.2 }, soft: { finish: soft }, grate: { finish: grate }, bounce: { finish: bounce }, scaffold: { finish: scaffold } });
const look = (o) => ({ ...o, frame: { finish: { ...o.rock.finish, seed: 11 } } });

export const DRIFT_LOOKS = {
  // A wet limestone cave under old forest, as the moss caverns always were: grey stone, green growth, old timber.
  mossrock: look({
    palette: { core: [0x7e7c76, 0x688a3a, 0x5a6e52], accent: 0xffc070 },
    rock: { finish: { metal: 'concrete', rust: 0.35, moss: 0.6, under: 'roots' } },
    deck: { finish: TIMBER }, steel: { finish: { metal: 'painted', tint: 0x5a6e52, rust: 0.45 } }, bridge: { finish: MESH },
    cells: cells(SLICK, FUNGUS, MESH, PAD, TIMBER),
    liquid: { color: 0x2a6a5a, glow: 0 },
    lamps: [0xffc070, 0xfff1d0, 0x7cffb0], lampWarm: 0xfff1d0,
    grade: { tint: 0x9ab87a, amount: 0.1 },
    air: ['drips', 'fireflies', 'wisp'], backdrop: 'rootmats', scour: { color: 0xff6b1a },
  }),
  // A working foundry: bays of sooted brick, dark plate, everything lit by the furnaces.
  works: look({
    palette: { core: [0x924e3a, 0x545864, 0x347074], accent: 0xff6a1a },
    rock: { finish: { metal: 'brick', rust: 0.4, moss: 0.4, grow: 'soot', top: 'soot' } },
    deck: { finish: PAINTED }, steel: { finish: IRON }, bridge: { finish: MESH },
    cells: cells(SLICK, ASH, MESH, PAD, ZINC),
    liquid: { color: 0xff6416, glow: 1 },
    lamps: [0xffa050, 0xfff1d0, 0xff6a1a], lampWarm: 0xffa050,
    grade: { tint: 0xffb070, amount: 0.14 },
    air: ['embers', 'smoke', 'sparks'], backdrop: 'foundry', scour: { color: 0xff5a14 },
  }),
  // Hulls stacked and left to rust, as the iron caverns always were: dark plate, red rust, a salt bloom on it.
  reef: look({
    palette: { core: [0x545864, 0x8a4620, 0x347074], accent: 0x6fd3ff },
    rock: { finish: { metal: 'tungsten', rust: 0.55, moss: 0.3, grow: 'salt' } },
    deck: { finish: PAINTED }, steel: { finish: SHEET }, bridge: { finish: MESH },
    cells: cells(SLICK, ASH, MESH, PAD, ZINC),
    liquid: { color: 0x2c4a52, glow: 0 },
    lamps: [0x6fd3ff, 0xffc070], lampWarm: 0xffc070,
    grade: { tint: 0xc89a78, amount: 0.1 },
    air: ['shafts', 'sparks', 'drips'], backdrop: 'hulks', scour: { color: 0xff7a2a },
  }),
  // The drain under everything: dark engineering brick, slime on it, standing water.
  sump: look({
    palette: { core: [0x4a5e60, 0x40846a], accent: 0x7cffb0 },
    rock: { finish: { metal: 'brick', tint: 0x4a5e60, rust: 0.3, moss: 0.55, grow: 'slime', under: 'stalactites' } },
    deck: { finish: MESH }, steel: { finish: ZINC }, bridge: { finish: MESH },
    cells: cells(SLICK, FUNGUS, MESH, PAD, ZINC),
    liquid: { color: 0x1a7480, glow: 0.15 },
    lamps: [0x7cffb0, 0x6fd3ff], lampWarm: 0xd8f0ff,
    grade: { tint: 0x6ab0a8, amount: 0.18 },
    air: ['drips', 'bubbles', 'wisp'], backdrop: 'cisterns', scour: { color: 0xff8a1e },
  }),
  // A hollow of crystal in black basalt: near-black columns, amethyst wherever the rock has opened.
  geode: look({
    palette: { core: [0x3a3c44, 0x9a6ee6], accent: 0xe8cef4 },
    rock: { finish: { metal: 'basalt', rust: 0.15, top: 'rubble', under: 'crystal' } },
    deck: { finish: TIMBER }, steel: { finish: IRON }, bridge: { finish: MESH },
    cells: cells({ metal: 'crystal', rust: 0 }, ASH, MESH, PAD, TIMBER),
    liquid: { color: 0x3a2a6a, glow: 0.3 },
    lamps: [0xd9b8ff, 0xfff1d0], lampWarm: 0xe8cef4,
    grade: { tint: 0xb49bff, amount: 0.16 },
    air: ['shafts', 'drips'], backdrop: 'crystalwall', scour: { color: 0xff4a5a },
  }),
  // Where the furnaces above drain: the same black basalt, sooted, over a river of slag.
  slagfall: look({
    palette: { core: [0x3a3c44, 0x1c1a1a], accent: 0xff6416 },
    rock: { finish: { metal: 'basalt', rust: 0.25, moss: 0.45, grow: 'soot', top: 'soot', under: 'drips' } },
    deck: { finish: { metal: 'mesh', rust: 0.7 } }, steel: { finish: IRON }, bridge: { finish: { metal: 'mesh', rust: 0.7 } },
    cells: cells({ metal: 'crystal', tint: 0x1c1a1a, rust: 0.2 }, ASH, { metal: 'mesh', rust: 0.7 }, PAD, ZINC),
    liquid: { color: 0xff6416, glow: 1 },
    lamps: [0xff8a3a, 0xffc070], lampWarm: 0xff8a3a,
    grade: { tint: 0xff9a5a, amount: 0.2 },
    air: ['embers', 'smoke', 'shafts'], backdrop: 'furnaces', scour: { color: 0xffb020 },
  }),
  // A refrigerated vault: white panel gone to frost, ice on every ledge, cold blue light.
  coldstore: look({
    palette: { core: [0xc4d2dc, 0x8fb8d8], accent: 0x6fd3ff },
    rock: { finish: { metal: 'panel', tint: 0xc4d2dc, rust: 0.2, moss: 0.6, grow: 'frost', top: 'frost', under: 'icicles' } },
    deck: { finish: SHEET }, steel: { finish: ZINC }, bridge: { finish: MESH },
    cells: cells(ICE, { metal: 'sand', tint: 0xc4d2dc, rust: 0 }, MESH, PAD, ZINC),
    liquid: { color: 0x46deff, glow: 0.6 },
    lamps: [0x9fd4ff, 0xeef7fd, 0x6fd3ff], lampWarm: 0xeef7fd,
    grade: { tint: 0x9cc8f0, amount: 0.2 },
    air: ['snow', 'wisp'], backdrop: 'icecolumns', scour: { color: 0xff5a3c },
  }),
  // A cavern the fungus has taken: mauve stone under pale lichen, flesh-coloured shelves, spores that glow.
  mycelium: look({
    palette: { core: [0x5a4e60, 0xa87884], accent: 0x54e2ae },
    rock: { finish: { metal: 'rock', tint: 0x5a4e60, rust: 0.3, moss: 0.55, grow: 'lichen', top: 'caps', under: 'roots' } },
    deck: { finish: FUNGUS }, steel: { finish: { metal: 'tungsten', rust: 0.65 } }, bridge: { finish: DRY_TIMBER },
    cells: cells(SLICK, FUNGUS, MESH, { metal: 'fungus', tint: 0x3fae8c, rust: 0.1 }, DRY_TIMBER),
    liquid: { color: 0x4a6a3a, glow: 0.2 },
    lamps: [0x54e2ae, 0xb49bff], lampWarm: 0xb49bff,
    grade: { tint: 0x8a7ab8, amount: 0.18 },
    air: ['spores', 'fireflies'], backdrop: 'gills', scour: { color: 0xff6a3a },
  }),
  // The old city's lowest level: glazed tile concourses gone grimy, brick behind them, sodium light.
  undercity: look({
    palette: { core: [0xb9c2b0, 0x924e3a], accent: 0xffb84a },
    rock: { finish: { metal: 'tile', tint: 0xb9c2b0, rust: 0.5, moss: 0.3, grow: 'soot', top: 'rubble' } },
    deck: { finish: DRY_TIMBER }, steel: { finish: { metal: 'brick', rust: 0.4 } }, bridge: { finish: MESH },
    cells: cells(SLICK, ASH, MESH, PAD, ZINC),
    liquid: { color: 0x3a5a50, glow: 0 },
    lamps: [0xffb84a, 0xfff1d0], lampWarm: 0xffb84a,
    grade: { tint: 0xe8c890, amount: 0.14 },
    air: ['shafts', 'drips', 'sparks'], backdrop: 'concourse', scour: { color: 0xff4a2a },
  }),
  // The reactor hall: clean white panel, bare zinc, the coolant's blue glow.
  reactor: look({
    palette: { core: [0xd6dce0, 0xaab4bc], accent: 0x46deff },
    rock: { finish: { metal: 'panel', rust: 0.05 } },
    deck: { finish: MESH }, steel: { finish: { metal: 'galvanised', rust: 0.08 } }, bridge: { finish: MESH },
    cells: cells(SLICK, { metal: 'sand', tint: 0xaab4bc, rust: 0.1 }, MESH, PAD, ZINC),
    liquid: { color: 0x46deff, glow: 0.8 },
    lamps: [0x46deff, 0xeef7fd], lampWarm: 0xeef7fd,
    grade: { tint: 0x9adcf0, amount: 0.12 },
    air: ['bubbles', 'sparks', 'wisp'], backdrop: 'tankfarm', scour: { color: 0xff3b30 },
  }),
  // The roof has fallen in: bedded sandstone under a storm sky, grass on every ledge.
  daylight: look({
    palette: { core: [0x9a8a66, 0x688a3a, 0x7e7c76], accent: 0xffe2a8 },
    rock: { finish: { metal: 'rock', tint: 0x9a8a66, rust: 0.3, moss: 0.5, top: 'grass', under: 'roots' } },
    deck: { finish: TIMBER }, steel: { finish: { metal: 'concrete', rust: 0.3, moss: 0.4 } }, bridge: { finish: TIMBER },
    cells: cells(SLICK, SAND, MESH, PAD, TIMBER),
    liquid: { color: 0x3a8aa0, glow: 0 },
    lamps: [0xfff1d0, 0xffe2a8], lampWarm: 0xffe2a8,
    grade: { tint: 0xffe8b8, amount: 0.1 },
    air: ['shafts', 'spores'], backdrop: 'sky', scour: { color: 0xff5a14 },
  }),
  // A dry riverbed cut through clay, as the clay caverns always were: cracked red-brown ground, drifted sand.
  drywash: look({
    palette: { core: [0x9a7a5c, 0xc4a470], accent: 0xe6cc9a },
    rock: { finish: { metal: 'clay', tint: 0x9a7a5c, rust: 0.5, top: 'sand' } },
    deck: { finish: DRY_TIMBER }, steel: { finish: { metal: 'brick', tint: 0x9a7a5c, rust: 0.5 } }, bridge: { finish: DRY_TIMBER },
    cells: cells(SLICK, SAND, MESH, PAD, DRY_TIMBER),
    liquid: { color: 0x7a6a4a, glow: 0 },
    lamps: [0xffc070, 0xffe2a8], lampWarm: 0xffc070,
    grade: { tint: 0xf0c890, amount: 0.14 },
    air: ['sand', 'shafts'], backdrop: 'strata', scour: { color: 0xff7a1a },
  }),
};

// One look for every biome, for looking a biome over in the browser (public/js/render/driftfx.js, ?biome=): no
// effect on play, since the looks differ in nothing the sim reads. Never set on the server.
let forced = null;
export function forceLook(id) { forced = DRIFT_LOOKS[id] ? id : null; return forced; }
export const forcedLook = () => forced;

/** The look of biome `id` (a BIOMES id); mossrock's for one that has none. */
export const driftLook = (id) => DRIFT_LOOKS[forced || id] || DRIFT_LOOKS.mossrock;

/** Every finish of a look, by where it is used: [['rock', finish], ['cells.ice', finish], ...]. */
export function lookFinishes(l) {
  const out = [];
  for (const k of ['rock', 'frame', 'deck', 'steel', 'bridge']) out.push([k, l[k].finish]);
  for (const k in l.cells) out.push(['cells.' + k, l.cells[k].finish]);
  return out;
}
