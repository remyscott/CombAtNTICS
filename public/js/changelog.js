// What changed, newest first. ui/changelog.js shows the entries a pilot has not seen yet when they reach the shell,
// and all of them from "What's new" at the sidebar's foot. An entry's id is its date (YYYY-MM-DD, a suffix such as
// '-b' for a second one that day): ids only grow, and the newest one seen is kept in localStorage.
//
//   { id, title, items: [[heading, text], ...] }   a short heading, then one or two plain sentences for players
export const CHANGELOG = [
  {
    id: '2026-12-18',
    title: 'Fixed lag LOL',
    items: [
      ['Less lag', 'Bots no longer stall the server for a moment when they spawn on the cavern maps. Your browser does half the physics work after each server update and spreads any catching up over several frames, so a hiccup no longer turns into a freeze.'],
      ['Weapon mastery skins', 'Get 5, 10 and 25 kills in one life in a ranked lobby, against at least 3 different pilots, to earn Blooded, Decorated and Ascendant skins for every weapon you carried. Pick them on the Cosmetics page.'],
      ['Reward packs', 'Past the last named reward, the track keeps going: each pack draws something you don\'t own yet. Lots of new paints, patterns, name tags, level badges and emotes to find.'],
      ['Cosmetics page', 'The inventory is one panel with a tab per slot, the reward lists are shorter, and Claim all takes everything that is ready.'],
      ['Ball guns', 'Gargantua is no longer all or nothing: let go past half charge for a smaller ball. Every ball gun now sounds and glows differently once it passes half and full charge, and the charge bar has a notch at half.'],
      ['Chat', 'Admins can clear chat with /clearchat in a match or the Clear key on the Chat page.'],
      ['Fixes', 'Levelling up while the hangar was hidden now shows when you open it.'],
    ],
  },
];
