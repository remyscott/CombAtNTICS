// Which lobbies the server runs. src/game/lobbies.js reads this; nothing else does.
//
// There is one lobby by default, 'main', and it behaves exactly as the single arena always has (BOTS bots in the arena
// at once; the run from shared/upgrades.js). LOBBIES are more
// standing lobbies, always open. The admin (ADMIN_USERNAMES) can change any lobby, make new ones and remove them from
// the lobby page; those changes are kept in the database (lobby-store.js) and win over what is written here.
// Bots are not part of any lobby: they are one fixed set of BOT_ROSTER bot accounts (botRoster(), default 24), each
// with its own name and rating, that queue for lobbies (botpool.js): each for the highest lobby it is rated for.
// Events are extra lobbies, declared here and switched on one by one:
//   - set `enabled: true` on an entry below, or
//   - list ids in the EVENTS environment variable (EVENTS=heavy-metal,scrap-rush, or EVENTS=all), or
//   - point LOBBY_CONFIG at a JSON file { "events": [ ...entries like these... ] } to replace the list without a
//     code change (entries there are enabled unless they say "enabled": false).
//
// A lobby entry (every field but id optional):
//   id           url-safe, unique: what the browser joins (/ws?lobby=<id>)
//   name         shown on its card (default: the map's name)
//   map          a shared/maps.js id (default 'foundry')
//   bots         population the bots fill up to (default 7): how many bots are in the arena at once, people counted
//   capacity     most people at once (bots do not count; default 16)
//   minRank      a shared/rank.js tier id ('turbine'): pilots, and bots, rated under its floor cannot join
//   startPoints  points a run starts with   (default shared/upgrades.js START_POINTS)
//   maxPoints    the last life's level      (default shared/upgrades.js MAX_POINTS)
//   ranked       false: runs move no rating and stay off the best-runs board (default true)
//   blurb        a line about the lobby for its card
//   sandbox      true: a lobby to try builds in (game.js). Pilots fly any level from startPoints to maxPoints,
//                nothing counts (always unranked, no XP or stats), pilots cannot hurt each other, and there are no
//                bots, only training dummies that never fight back (src/game/dummies.js)
//   drift        on a map that drifts (shared/driftmap.js): { height: 3 to 6 squares of 21 m (default 4), speed: how
//                fast it moves, 0.25 to 5 times a square every three minutes (default 1), seed: which strip it travels (default: the map's own), mixed with the second the lobby starts so a restart finds new ground }
//   dummies      how many dummies a sandbox has (default: one of each in the lineup)
//   event        an event descriptor (events only):
//     title, blurb      what the events strip says
//     modifiers         short strings, one chip each ("Start at 8 points", "Unranked")
//     startsAt, endsAt  ISO times or ms; either may be left out (open from now on / open until switched off)
//     schedule          or a weekly window instead: { weekly: { day: 'sat' | 0-6 (0 = Sunday), hour, minute, hours } }
//                       in UTC; it repeats every week
//   An event's lobby exists only while its window is open: before it, it is listed as upcoming with a countdown
//   and cannot be joined; when it closes, everyone in it is sent back to the lobby page.

const env = (name) => (process.env[name] != null && process.env[name] !== '' ? process.env[name] : null);

// How many bot accounts there are, server-wide (src/game/bots.js rosterName gives each its fixed name).
export const botRoster = () => (env('BOT_ROSTER') != null ? Math.max(0, Number(env('BOT_ROSTER')) || 0) : 24);

export function mainLobby() {
  return {
    id: 'main',
    map: 'foundry',
    bots: env('BOTS') != null ? Number(env('BOTS')) : 7,
    capacity: env('CAPACITY') != null ? Number(env('CAPACITY')) : 16,
    blurb: 'The open arena that never closes',
  };
}

export const LOBBIES = [
  {
    id: 'emerald',
    name: 'Turbine League',
    map: 'crucible',
    minRank: 'turbine',
    bots: 8,
    capacity: 8,
    blurb: 'A tight arena for Turbine pilots and up',
  },
  {
    id: 'sandbox',
    name: 'Sandbox',
    map: 'crucible',
    sandbox: true,
    capacity: 16,
    blurb: 'Try any build at any level on training dummies that never fight back. Nothing here counts.',
  },
  {
    id: 'drift',
    name: 'The Drift',
    map: 'drift',
    bots: 7,
    capacity: 16,
    ranked: false,   // until it has been played enough to trust
    blurb: 'A mine that never stops moving: the Scour chews up the ground behind you, and a new sector opens ahead',
  },
];

export const EVENTS = [
  {
    id: 'heavy-metal',
    enabled: false,
    name: 'Heavy Metal',
    map: 'foundry',
    bots: 5,
    capacity: 12,
    startPoints: 8,
    maxPoints: 15,
    ranked: false,
    event: {
      title: 'Heavy Metal',
      blurb: 'Saturday nights everyone drops in at level 8: no starter builds, straight to the heavy guns.',
      modifiers: ['Start at 8 points', '8 lives', 'Unranked'],
      schedule: { weekly: { day: 'sat', hour: 19, minute: 0, hours: 3 } },
    },
  },
  {
    id: 'scrap-rush',
    enabled: false,
    name: 'Scrap Rush',
    map: 'foundry',
    bots: 15,
    capacity: 24,
    startPoints: 2,
    maxPoints: 8,
    ranked: false,
    event: {
      title: 'Scrap Rush',
      blurb: 'Short runs in a crowded Foundry: seven lives from level 2 to 8, and fifteen bots to break.',
      modifiers: ['Levels 2 to 8', '15 bots', 'Unranked'],
      startsAt: '2027-01-09T18:00:00Z',
      endsAt: '2027-01-11T06:00:00Z',
    },
  },
];
