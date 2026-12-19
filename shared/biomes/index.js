// The Drift's biomes, in order (the strip opens on the first): each is a file of its own. See README.md here.
import * as mossrock from './mossrock.js';
import * as works from './works.js';
import * as reef from './reef.js';
import * as sump from './sump.js';
import * as geode from './geode.js';
import * as slagfall from './slagfall.js';
import * as coldstore from './coldstore.js';
import * as mycelium from './mycelium.js';
import * as undercity from './undercity.js';
import * as reactor from './reactor.js';
import * as daylight from './daylight.js';
import * as drywash from './drywash.js';

const ALL = [mossrock, works, reef, sump, geode, slagfall, coldstore, mycelium, undercity, reactor, daylight, drywash];
export const BIOMES = ALL.map((m) => m.biome);
/** id -> its look, the rim round the window being the rock on another seed. */
export const LOOKS = Object.fromEntries(ALL.map((m) => [m.biome.id, { ...m.look, frame: { finish: { ...m.look.rock.finish, seed: 11 } } }]));
