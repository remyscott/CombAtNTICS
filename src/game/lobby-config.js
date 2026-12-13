// Which lobbies the server runs. src/game/lobbies.js reads this; nothing else does.
//
// There is one lobby by default, 'main', and it behaves exactly as the single arena always has (BOTS bots in the arena
// at once, taking turns from a roster of BOT_ROSTER distinct bots; the run from shared/upgrades.js). Events are extra lobbies, declared here and switched on one by one:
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
//   roster       how many distinct bots take turns in the arena (default: bots, so no rotation; never fewer than
//                bots). Each is a fixed identity (src/game/bots.js rosterName); the ones not playing wait on a bench
//                and come in, the one out longest first, as others finish their runs.
//   capacity     most people at once (bots do not count; default 16)
//   startPoints  points a run starts with   (default shared/upgrades.js START_POINTS)
//   maxPoints    the last life's level      (default shared/upgrades.js MAX_POINTS)
//   ranked       false: runs move no rating and stay off the best-runs board (default true)
//   blurb        a line about the lobby for its card
//   event        an event descriptor (events only):
//     title, blurb      what the events strip says
//     modifiers         short strings, one chip each ("Start at 8 points", "Unranked")
//     startsAt, endsAt  ISO times or ms; either may be left out (open from now on / open until switched off)
//     schedule          or a weekly window instead: { weekly: { day: 'sat' | 0-6 (0 = Sunday), hour, minute, hours } }
//                       in UTC; it repeats every week
//   An event's lobby exists only while its window is open: before it, it is listed as upcoming with a countdown
//   and cannot be joined; when it closes, everyone in it is sent back to the lobby page.

const env = (name) => (process.env[name] != null && process.env[name] !== '' ? process.env[name] : null);

export function mainLobby() {
  return {
    id: 'main',
    map: 'foundry',
    bots: env('BOTS') != null ? Number(env('BOTS')) : 7,
    roster: env('BOT_ROSTER') != null ? Number(env('BOT_ROSTER')) : 24,
    capacity: env('CAPACITY') != null ? Number(env('CAPACITY')) : 16,
    blurb: 'The open arena. Always running.',
  };
}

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
