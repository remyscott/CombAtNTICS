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
//   post      what its decks stand on, hang what they hang from (a zinc pole and a chain where it names neither)
//   cells     the special cells: ice (slick: friction 0.2), soft, grate, bounce, scaffold (drawn, not solid)
//   liquid    { color, glow 0..1 }: what floods it (glow: how much it lights its surroundings)
//   lamps     the colours its lamps are picked from; lampWarm: its hall lamp
//   grade     { tint, amount 0..0.35 }: the cast over everything while the camera is in it
//   air       the particles in its air (scene.js AIR)
//   backdrop  which far wall stands behind it (render/backdrop.js SETS)
//   scour     { color }: the Scour's edge here. Always a hot colour: it is the one thing that must read as danger.

// Each is in its biome's own file (shared/biomes/<id>.js), and the finishes they share in shared/biomes/finishes.js.
import { LOOKS } from './biomes/index.js';
export const DRIFT_LOOKS = LOOKS;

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
  for (const k of ['post', 'hang']) if (l[k]) out.push([k, l[k].finish]);
  for (const k in l.cells) out.push(['cells.' + k, l.cells[k].finish]);
  return out;
}
