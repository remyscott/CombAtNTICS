// Every biome's own things (<id>.parts.js), gathered for shared/driftparts.js. Importing this defines their kinds, in
// this order on the server and in the browser alike.
import * as mossrock from './mossrock.parts.js';
import * as works from './works.parts.js';
import * as reef from './reef.parts.js';
import * as sump from './sump.parts.js';
import * as geode from './geode.parts.js';
import * as slagfall from './slagfall.parts.js';
import * as coldstore from './coldstore.parts.js';
import * as mycelium from './mycelium.parts.js';
import * as undercity from './undercity.parts.js';
import * as reactor from './reactor.parts.js';
import * as daylight from './daylight.parts.js';
import * as drywash from './drywash.parts.js';

const ALL = { mossrock, works, reef, sump, geode, slagfall, coldstore, mycelium, undercity, reactor, daylight, drywash };
/** feature type -> (sim, f) => [the entities it spawned] */
export const BIOME_MAKERS = {};
/** feature type -> (f, solid) => [{ pts, finish, foot }]: what a feature lays behind the rock instead (shared/driftmap.js) */
export const BIOME_DECOR = {};
/** the loose things biomes may name in their `props`, beyond the shared ones */
export const BIOME_PROPS = [];
for (const [id, m] of Object.entries(ALL)) {
  for (const [type, make] of Object.entries(m.makers)) {
    if (BIOME_MAKERS[type]) throw new Error(`biome ${id}: feature "${type}" is taken`);
    BIOME_MAKERS[type] = make;
  }
  for (const [type, lay] of Object.entries(m.decor || {})) BIOME_DECOR[type] = lay;
  BIOME_PROPS.push(...m.props);
}
