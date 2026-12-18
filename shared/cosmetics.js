// Account cosmetics: what a pilot can wear, and how it is earned. Shared by the server (src/accounts.js checks every
// claim and equip against it, src/game/game.js hands the equipped look to the arena) and the browser (the Cosmetics
// page, the run-over screen, the scene and the site's theme).
//
// Earning: every run played gives account XP (xpForRun). XP climbs the TRACK, a row per tier; reaching a tier makes its
// reward claimable, and claiming puts its items in the pilot's inventory. MILESTONES are a second set of rows earned
// by service rather than XP: finished runs and lifetime kills. Nothing is granted without a claim.
//
// Packs: past the last named tier the track goes on in PACKS. A pack tier names a pool, not an item: claiming it draws
// one item of the pool the pilot does not own yet, at random (src/accounts.js claimReward), and the draw is kept with
// the claim (`drawn`: { reward id: item id }). There is one pack tier for every item of a pool, so a pilot who climbs
// far enough owns them all, in their own order.
//
// Wearing: one item per SLOT (or none, the default look):
//   color   the account colour: the mech's reactor light (its glowing eye, the light it casts, its name tag) and the
//           site's accent (accentTokens rewrites the --cold tokens of public/css/base.css)
//   paint   a coat on the mech's weapons (a finish over their own: render/textures.js METALS)
//   care    the whole mech's condition: no rust at all, polished, or battle-worn (rust and polish over every part)
//   tag     how the pilot's name is drawn: over their mech, in chat, on the scoreboard and the leaderboard
//           (public/js/ui/nametag.js)
//   badge   how the level number beside that name is drawn (public/js/ui/levelbadge.js)
//   feed    a sigil before the pilot's name in the kill feed
//   lights  the colour of the indicator lights on their guns (charge windows): their reactor's, or one of its own
//   trail   what a fast-moving mech leaves behind it (dashes, boosters, falls)
//   wreck   how the mech goes up when it is destroyed
//   mark    what the pilot's kills leave on the wreck they made
//   decal   a sigil painted on the mech's core
//   pattern a texture over every part of the mech (hex plating, camo, carbon weave, stripes) on its own metal
// and emotes, which are not worn but owned: every emote the pilot has is on their emote picker in a match.
//
// The new slots (feed to pattern) and a cycling reactor reach the arena as one string, the player's `wear` (wearOf).

export const SLOTS = {
  color: { name: 'Account colour', desc: 'Your reactor light and the site accent.' },
  paint: { name: 'Weapon paint', desc: 'A coat on your weapons.' },
  care: { name: 'Hull finish', desc: 'How weathered your whole mech looks.' },
  tag: { name: 'Name style', desc: 'Your name over your mech.' },
  badge: { name: 'Level badge', desc: 'The level number beside your name.' },
  feed: { name: 'Kill-feed tag', desc: 'A sigil before your name in the kill feed.' },
  lights: { name: 'Light colour', desc: 'The indicator lights on your guns.' },
  trail: { name: 'Trail', desc: 'What you leave behind at speed.' },
  wreck: { name: 'Wreck effect', desc: 'How you go up when you are destroyed.' },
  mark: { name: 'Kill mark', desc: 'What your kills leave on the wreck.' },
  decal: { name: 'Decal', desc: 'A sigil painted on your core.' },
  pattern: { name: 'Pattern', desc: 'A texture over your whole mech.' },
  emote: { name: 'Emotes', desc: 'Said over your mech in a match: press T.', owned: true },
};
// The slots one item is worn in at a time (emotes are owned, not worn).
export const SLOT_IDS = Object.keys(SLOTS).filter((s) => !SLOTS[s].owned);
// The slots that reach the arena in a player's `wear` string.
export const WEAR_SLOTS = ['feed', 'lights', 'trail', 'wreck', 'mark', 'decal', 'pattern'];

// Sigils: kill-feed tags, decals and the stamp a kill mark leaves. SVG path data in a 24 x 24 box, filled even-odd
// (the holes in a skull, a gear, a crosshair). Drawn as SVG in the page and as a Path2D on a canvas in the arena.
export const SIGILS = {
  chevron: 'M3 6l9 6 9-6v5l-9 6-9-6z',
  star: 'M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7L12 17.3 5.8 20.9l1.6-7L2 9.2l7.1-.6z',
  skull: 'M12 2C7 2 3.5 5.6 3.5 10.2c0 2.7 1.2 4.6 3 5.8V20h2.5v-2h2v2h2v-2h2v2h2.5v-4c1.8-1.2 3-3.1 3-5.8C20.5 5.6 17 2 12 2zM8.5 9.2a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2zm7 0a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2z',
  bolt: 'M13.5 2L4 14h6.5l-1.5 8 10-12.5h-6.5z',
  gear: 'M10.3 2h3.4l.5 2.6 1.9.8 2.2-1.5 2.4 2.4-1.5 2.2.8 1.9 2.6.5v3.4l-2.6.5-.8 1.9 1.5 2.2-2.4 2.4-2.2-1.5-1.9.8-.5 2.6h-3.4l-.5-2.6-1.9-.8-2.2 1.5-2.4-2.4 1.5-2.2-.8-1.9L2 13.7v-3.4l2.6-.5.8-1.9-1.5-2.2 2.4-2.4 2.2 1.5 1.9-.8zM12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  crosshair: 'M11 2h2v4.1a6 6 0 0 1 4.9 4.9H22v2h-4.1a6 6 0 0 1-4.9 4.9V22h-2v-4.1A6 6 0 0 1 6.1 13H2v-2h4.1A6 6 0 0 1 11 6.1zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 3a1 1 0 1 1 0 2 1 1 0 0 1 0-2z',
  flame: 'M12 2c1 4 5.5 5.5 5.5 11.5a5.5 5.5 0 0 1-11 0c0-2.6 1.3-4.2 2.6-5.3 0 2 1 3.2 2.1 3.7C10.8 9 10.4 5 12 2z',
  crown: 'M3 7l4.5 4L12 4l4.5 7L21 7l-2 10H5zM5 18.5h14V21H5z',
  shield: 'M12 2l8 3v6c0 5-3.4 9.2-8 11-4.6-1.8-8-6-8-11V5z',
  diamond: 'M12 2l8 10-8 10-8-10zM12 7l-4 5 4 5 4-5z',
  cross: 'M5 3l7 7 7-7 2 2-7 7 7 7-2 2-7-7-7 7-2-2 7-7-7-7z',
  eye: 'M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
};

// The emotes: what each says over the mech. rank: drawn on the pilot's rank crest, in its colour.
export const EMOTES = { 'emote-gg': 'GG', 'emote-hi': 'o/', 'emote-bang': '!', 'emote-what': '?', 'emote-ty': 'THX', 'emote-nice': 'NICE', 'emote-ha': 'HA HA', 'emote-rank': 'GG', 'emote-glhf': 'GL HF', 'emote-oops': 'OOPS', 'emote-wow': 'WOW' };

// The site's own accent, which is also the reactor light a pilot with no account colour is NOT given: the arena hands
// those pilots a colour from its palette so that they can be told apart (src/game/game.js COLORS).
export const DEFAULT_ACCENT = 0x5ccaf0;

// Every item. color: value is the colour. paint: finish, merged over the weapon's own (metal, tint, rust); tint
// 'accent' means the wearer's account colour. care: { rust, polish } over every part of the mech. tag / badge: the
// style is the item's id (the scene and levelbadge.js know how to draw each).
export const ITEMS = {
  // The primaries and secondaries (red, yellow, blue; orange, green, purple; and cyan and magenta between them), each
  // lifted just enough to read as the site's accent on its dark panels (test/cosmetics.test.js).
  'color-red':     { slot: 'color', name: 'Alarm Red', desc: 'Everything is fine.', value: 0xff6a5e },
  'color-orange':  { slot: 'color', name: 'Ember Orange', desc: 'Still glowing from the forge.', value: 0xff9a3c },
  'color-yellow':  { slot: 'color', name: 'Caution Yellow', desc: 'Mind the business end.', value: 0xfff04a },
  'color-green':   { slot: 'color', name: 'Signal Green', desc: 'Go light.', value: 0x7dff8a },
  'color-cyan':    { slot: 'color', name: 'Coolant Cyan', desc: 'The lamp every reactor ships with.', value: 0x5ccaf0 },
  'color-blue':    { slot: 'color', name: 'Reactor Blue', desc: 'Cherenkov, more or less.', value: 0x6b96ff },
  'color-violet':  { slot: 'color', name: 'Plasma Violet', desc: 'Runs hot, looks cold.', value: 0xc58bff },
  'color-magenta': { slot: 'color', name: 'Arc Magenta', desc: 'The colour of a short circuit.', value: 0xff6ee0 },
  // Shades between them, further along the track.
  'color-gold':    { slot: 'color', name: 'Sodium Gold', desc: 'Street-lamp warm.', value: 0xffd24a },
  'color-teal':    { slot: 'color', name: 'Deep Teal', desc: 'Coolant, cut with something worse.', value: 0x5affe0 },
  'color-sky':     { slot: 'color', name: 'Cobalt Sky', desc: 'A clear night over the arena.', value: 0x8fb4ff },
  'color-lime':    { slot: 'color', name: 'Toxic Lime', desc: 'Do not lick the reactor.', value: 0xd4ff5a },
  'color-rose':    { slot: 'color', name: 'Warning Rose', desc: 'Pink, technically.', value: 0xff7f9e },
  'color-ice':     { slot: 'color', name: 'Arc White', desc: 'Every channel open.', value: 0xe2ebff },

  'paint-gunmetal': { slot: 'paint', name: 'Gunmetal', desc: 'Blued steel, near black and glossy.', finish: { metal: 'gunmetal', rust: 0 } },
  'paint-olive':    { slot: 'paint', name: 'Field Olive', desc: 'Army green, fresh from the depot.', finish: { metal: 'enamel', tint: 0x5f7a2e, rust: 0 } },
  'paint-arctic':   { slot: 'paint', name: 'Arctic', desc: 'Gloss white, until the first fight.', finish: { metal: 'enamel', tint: 0xffffff, rust: 0 } },
  'paint-crimson':  { slot: 'paint', name: 'Crimson', desc: 'Deep red gloss. Hides the scrapes.', finish: { metal: 'enamel', tint: 0xc0182a, rust: 0 } },
  'paint-anodised': { slot: 'paint', name: 'Anodised Blue', desc: 'Electric-blue metal, straight from the bath.', finish: { metal: 'anodised', tint: 0x2f6bff, rust: 0 } },
  'paint-hazard':   { slot: 'paint', name: 'Hazard Stripe', desc: 'Keep clear of the business end.', finish: { metal: 'hazard', rust: 0.05 } },
  'paint-copper':   { slot: 'paint', name: 'Burnished Copper', desc: 'Polished every night.', finish: { metal: 'copper', rust: 0 } },
  'paint-chrome':   { slot: 'paint', name: 'Chrome Plate', desc: 'A mirror with a trigger.', finish: { metal: 'chrome', rust: 0 } },
  'paint-signal':   { slot: 'paint', name: 'Signal Coat', desc: 'Your weapons in your account colour.', finish: { metal: 'enamel', tint: 'accent', rust: 0 } },
  'paint-gold':     { slot: 'paint', name: 'Gilded', desc: 'Five hundred wrecks earned this.', finish: { metal: 'gold', rust: 0 } },

  'care-fresh':  { slot: 'care', name: 'Factory Fresh', desc: 'Not a speck of rust anywhere on your mech.', care: { rust: 0 } },
  'care-worn':   { slot: 'care', name: 'Battle Worn', desc: 'Rust and scars over every plate, earned or not.', care: { rust: 0.85 } },
  'care-polish': { slot: 'care', name: 'Mirror Polish', desc: 'No rust, and every part buffed to a shine.', care: { rust: 0, polish: 1 } },

  'tag-stencil': { slot: 'tag', name: 'Stencil', desc: 'Your name in capitals, spaced like a hull number.' },
  'tag-glow':    { slot: 'tag', name: 'Lamp Glow', desc: 'Your name lit by your own reactor.' },
  'tag-chrome':  { slot: 'tag', name: 'Chrome', desc: 'A polished fade from white into your colour.' },
  'tag-gold':    { slot: 'tag', name: 'Gold Leaf', desc: 'Gold lettering with a glow. Fifty runs deep.' },

  'badge-signal':  { slot: 'badge', name: 'Signal Badge', desc: 'Your level badge cast in your account colour.' },
  'badge-neon':    { slot: 'badge', name: 'Neon Outline', desc: 'Your level badge as a lit tube outline.' },
  'badge-gilded':  { slot: 'badge', name: 'Gilded Badge', desc: 'Every level in gold, rays at the top. A hundred runs.' },

  'tag-terminal': { slot: 'tag', name: 'Terminal', desc: 'Green monospace, cursor blinking after it.' },
  'tag-hazard':   { slot: 'tag', name: 'Hazard', desc: 'Warning yellow over a striped underline.' },
  'tag-stamped':  { slot: 'tag', name: 'Stamped Plate', desc: 'Your name pressed into a riveted plate.' },
  'tag-glitch':   { slot: 'tag', name: 'Glitch', desc: 'The signal slips now and then, red and cyan.' },
  'tag-molten':   { slot: 'tag', name: 'Molten', desc: 'A slow heat runs through the letters.' },
  'tag-prism':    { slot: 'tag', name: 'Prismatic', desc: 'Every colour, sliding through your name.' },
  'color-cycle':  { slot: 'color', name: 'Reactor Cycle', desc: 'Your reactor runs through every colour in the arena. The site keeps violet.', value: 0xc58bff, cycle: true },

  'feed-chevron':   { slot: 'feed', name: 'Chevron', desc: 'A rank stripe before your name.', sigil: 'chevron' },
  'feed-bolt':      { slot: 'feed', name: 'Bolt', desc: 'Struck, then gone.', sigil: 'bolt' },
  'feed-gear':      { slot: 'feed', name: 'Cog', desc: 'Part of the machine.', sigil: 'gear' },
  'feed-crosshair': { slot: 'feed', name: 'Crosshair', desc: 'For the ones who aim.', sigil: 'crosshair' },
  'feed-flame':     { slot: 'feed', name: 'Flame', desc: 'Still burning.', sigil: 'flame' },
  'feed-crown':     { slot: 'feed', name: 'Crown', desc: 'The arena knows who you are.', sigil: 'crown' },

  'lights-reactor': { slot: 'lights', name: 'Reactor Lights', desc: 'Every indicator on your guns in your reactor colour.', reactor: true },
  'lights-red':     { slot: 'lights', name: 'Red Lights', desc: 'Indicator lights in red.', value: 0xff4a3c },
  'lights-orange':  { slot: 'lights', name: 'Orange Lights', desc: 'Indicator lights in orange.', value: 0xff9a2a },
  'lights-yellow':  { slot: 'lights', name: 'Yellow Lights', desc: 'Indicator lights in yellow.', value: 0xfff04a },
  'lights-green':   { slot: 'lights', name: 'Green Lights', desc: 'Indicator lights in green.', value: 0x5aff6e },
  'lights-cyan':    { slot: 'lights', name: 'Cyan Lights', desc: 'Indicator lights in cyan.', value: 0x4ad8ff },
  'lights-blue':    { slot: 'lights', name: 'Blue Lights', desc: 'Indicator lights in blue.', value: 0x4a7aff },
  'lights-violet':  { slot: 'lights', name: 'Violet Lights', desc: 'Indicator lights in violet.', value: 0xb46bff },
  'lights-magenta': { slot: 'lights', name: 'Magenta Lights', desc: 'Indicator lights in magenta.', value: 0xff4ad8 },

  'trail-smoke':  { slot: 'trail', name: 'Exhaust', desc: 'A plume of dark smoke behind you at speed.' },
  'trail-sparks': { slot: 'trail', name: 'Sparks', desc: 'A shower of sparks off your hull.' },
  'trail-ion':    { slot: 'trail', name: 'Ion Streak', desc: 'A streak of light in your reactor colour.' },
  'trail-embers': { slot: 'trail', name: 'Embers', desc: 'Glowing cinders left hanging in the air.' },

  'wreck-confetti': { slot: 'wreck', name: 'Scrap Confetti', desc: 'You burst into bits of scrap in your colour.' },
  'wreck-breach':   { slot: 'wreck', name: 'Reactor Breach', desc: 'A blinding flash in your colour as the core lets go.' },
  'wreck-blackout': { slot: 'wreck', name: 'Blackout', desc: 'Your reactor goes dark. A beat. Then it all goes up.' },

  'mark-ring': { slot: 'mark', name: 'Halo', desc: 'Rings in your colour close on every wreck you make.' },
  'mark-bolt': { slot: 'mark', name: 'Arc Strike', desc: 'Your kills crackle with arcs in your colour.' },
  'mark-sigil': { slot: 'mark', name: 'Signet', desc: 'Your decal (or a chevron) stamped glowing on the wreck.' },

  'decal-chevron': { slot: 'decal', name: 'Chevron Decal', desc: 'A chevron on your core.', sigil: 'chevron' },
  'decal-star':    { slot: 'decal', name: 'Star Decal', desc: 'A star on your core.', sigil: 'star' },
  'decal-skull':   { slot: 'decal', name: 'Skull Decal', desc: 'A skull on your core.', sigil: 'skull' },
  'decal-bolt':    { slot: 'decal', name: 'Bolt Decal', desc: 'A lightning bolt on your core.', sigil: 'bolt' },
  'decal-gear':    { slot: 'decal', name: 'Cog Decal', desc: 'A cog on your core.', sigil: 'gear' },
  'decal-flame':   { slot: 'decal', name: 'Flame Decal', desc: 'A flame on your core.', sigil: 'flame' },

  'pattern-hex':    { slot: 'pattern', name: 'Hex Plating', desc: 'Your mech in a honeycomb of plates.', pattern: 'hex' },
  'pattern-camo':   { slot: 'pattern', name: 'Camo', desc: 'Blotches of light and dark over every part.', pattern: 'camo' },
  'pattern-carbon': { slot: 'pattern', name: 'Carbon Weave', desc: 'Woven carbon fibre, dark and fine.', pattern: 'carbon' },
  'pattern-tiger':  { slot: 'pattern', name: 'Tiger Stripe', desc: 'Dark stripes slashed across your mech.', pattern: 'tiger' },

  'emote-gg':   { slot: 'emote', name: 'GG', desc: 'Good game.' },
  'emote-hi':   { slot: 'emote', name: 'Wave', desc: 'o/' },
  'emote-bang': { slot: 'emote', name: 'Alert', desc: '!' },
  'emote-what': { slot: 'emote', name: 'Huh', desc: '?' },
  'emote-ty':   { slot: 'emote', name: 'Thanks', desc: 'THX' },
  'emote-nice': { slot: 'emote', name: 'Nice', desc: 'NICE' },
  'emote-ha':   { slot: 'emote', name: 'Laugh', desc: 'HA HA' },
  'emote-rank': { slot: 'emote', name: 'Rank Salute', desc: 'GG on your rank crest, in its colour.' },

  // ---- drawn from packs (PACKS) ----
  'paint-brass':      { slot: 'paint', name: 'Naval Brass', desc: 'Warm yellow metal, off a ship\'s bridge.', finish: { metal: 'brass', rust: 0 } },
  'paint-obsidian':   { slot: 'paint', name: 'Obsidian', desc: 'Gloss black. Seen only by what it reflects.', finish: { metal: 'gunmetal', tint: 0x14161c, rust: 0 } },
  'paint-desert':     { slot: 'paint', name: 'Desert Tan', desc: 'Sand-coloured, and full of it.', finish: { metal: 'enamel', tint: 0xc9a66b, rust: 0 } },
  'paint-navy':       { slot: 'paint', name: 'Navy', desc: 'Deep blue gloss, regulation.', finish: { metal: 'enamel', tint: 0x1f3a6e, rust: 0 } },
  'paint-safety':     { slot: 'paint', name: 'Safety Orange', desc: 'So nobody can say they did not see it.', finish: { metal: 'enamel', tint: 0xff6a1a, rust: 0 } },
  'paint-mint':       { slot: 'paint', name: 'Mint Gloss', desc: 'Hospital green, bedside manner not included.', finish: { metal: 'enamel', tint: 0x7fe0c0, rust: 0 } },
  'paint-anodred':    { slot: 'paint', name: 'Anodised Red', desc: 'Red metal, bright as a brake caliper.', finish: { metal: 'anodised', tint: 0xd8243c, rust: 0 } },
  'paint-anodviolet': { slot: 'paint', name: 'Anodised Violet', desc: 'Violet metal with a deep sheen.', finish: { metal: 'anodised', tint: 0x8a3cff, rust: 0 } },
  'paint-anodgreen':  { slot: 'paint', name: 'Anodised Green', desc: 'Green metal, like a circuit board.', finish: { metal: 'anodised', tint: 0x1fbf6a, rust: 0 } },
  'paint-rosegold':   { slot: 'paint', name: 'Rose Gold', desc: 'Gold, blushing.', finish: { metal: 'gold', tint: 0xe8a48c, rust: 0 } },
  'paint-signalmetal': { slot: 'paint', name: 'Signal Anodise', desc: 'Your weapons as metal in your account colour.', finish: { metal: 'anodised', tint: 'accent', rust: 0 } },

  // Paints with a surface of their own (render/textures.js METALS: heatblue, flake, dazzle) or made of something
  // that is not metal at all.
  'paint-heatblue':  { slot: 'paint', name: 'Heat-Blued Titanium', desc: 'Straw to violet to blue, the way a hot exhaust goes.', finish: { metal: 'heatblue', rust: 0 } },
  'paint-midnight':  { slot: 'paint', name: 'Midnight Flake', desc: 'Deep blue lacquer, full of sparks.', finish: { metal: 'flake', tint: 0x16266e, rust: 0 } },
  'paint-candy':     { slot: 'paint', name: 'Candy Apple', desc: 'Red lacquer over metal flake. Hot-rod grade.', finish: { metal: 'flake', tint: 0xb4102c, rust: 0 } },
  'paint-pearl':     { slot: 'paint', name: 'Pearl', desc: 'Off-white, glittering when the light moves.', finish: { metal: 'flake', tint: 0xbdb6aa, rust: 0 } },
  'paint-dazzle':    { slot: 'paint', name: 'Dazzle', desc: 'Black and white bands. Hard to say which way it points.', finish: { metal: 'dazzle', rust: 0 } },
  'paint-stealth':   { slot: 'paint', name: 'Stealth Matte', desc: 'Flat black. Reflects nothing, admits nothing.', finish: { metal: 'silicone', tint: 0x1b1d21, rust: 0 } },
  'paint-walnut':    { slot: 'paint', name: 'Walnut', desc: 'Planked and oiled, like a good rifle stock.', finish: { metal: 'wood', tint: 0x7a4a26, rust: 0 } },
  'paint-brutalist': { slot: 'paint', name: 'Brutalist', desc: 'Poured concrete. Somebody signed off on this.', finish: { metal: 'concrete', rust: 0 } },
  'paint-verdigris': { slot: 'paint', name: 'Verdigris', desc: 'Copper gone sea-green, and kept that way.', finish: { metal: 'copper', tint: 0x4fa890, rust: 0 } },

  'pattern-scales':   { slot: 'pattern', name: 'Scales', desc: 'Overlapping scales, row on row.', pattern: 'scales' },
  'pattern-topo':     { slot: 'pattern', name: 'Contour Map', desc: 'Survey lines wandering over every part.', pattern: 'topo' },
  'pattern-circuit':  { slot: 'pattern', name: 'Circuit', desc: 'Traces and solder pads, faintly lit.', pattern: 'circuit' },
  'pattern-splatter': { slot: 'pattern', name: 'Splatter', desc: 'Flung paint, pale and dark.', pattern: 'splatter' },

  'tag-neon':      { slot: 'tag', name: 'Neon Tube', desc: 'Your name as a hollow lit tube in your colour.' },
  'tag-frost':     { slot: 'tag', name: 'Frost', desc: 'White ice fading to blue, with a glint or two.' },
  'tag-blueprint': { slot: 'tag', name: 'Blueprint', desc: 'White drafting letters on a gridded blue sheet.' },
  'tag-brass':     { slot: 'tag', name: 'Brass Plate', desc: 'Your name engraved on a screwed-down brass plate.' },
  'tag-pulse':     { slot: 'tag', name: 'Pulse', desc: 'Your name breathes with your reactor.' },
  'tag-label':     { slot: 'tag', name: 'Label', desc: 'Dark letters on a solid bar of your colour.' },

  'badge-ember':  { slot: 'badge', name: 'Ember Badge', desc: 'Every level cast in molten orange.' },
  'badge-steel':  { slot: 'badge', name: 'Blued Steel Badge', desc: 'Every level in dark blued steel. No glow, no fuss.' },
  'badge-prism':  { slot: 'badge', name: 'Prismatic Badge', desc: 'The whole spectrum round every level.' },
  'badge-hazard': { slot: 'badge', name: 'Hazard Badge', desc: 'Every level in warning yellow and black.' },

  'care-serviced':     { slot: 'care', name: 'Field Serviced', desc: 'Kept running, not kept pretty: some rust, well oiled.', care: { rust: 0.35, polish: 0.4 } },
  'pattern-digital':   { slot: 'pattern', name: 'Digital Camo', desc: 'Camo in square pixels.', pattern: 'digital' },
  'pattern-pinstripe': { slot: 'pattern', name: 'Pinstripe', desc: 'Fine pale lines raked across every part.', pattern: 'pinstripe' },
  'pattern-tread':     { slot: 'pattern', name: 'Tread Plate', desc: 'Raised lozenges, as on a workshop floor.', pattern: 'tread' },
  'decal-shield':  { slot: 'decal', name: 'Shield Decal', desc: 'A shield on your core.', sigil: 'shield' },
  'decal-diamond': { slot: 'decal', name: 'Diamond Decal', desc: 'A diamond on your core.', sigil: 'diamond' },
  'decal-cross':   { slot: 'decal', name: 'Cross Decal', desc: 'A cross on your core. X marks it.', sigil: 'cross' },
  'decal-eye':     { slot: 'decal', name: 'Eye Decal', desc: 'An eye on your core. It does not blink.', sigil: 'eye' },

  'trail-afterglow': { slot: 'trail', name: 'Afterglow', desc: 'Cinders in your reactor colour.' },
  'trail-frost':     { slot: 'trail', name: 'Frost', desc: 'Pale ice crystals hanging where you were.' },
  'wreck-shockwave': { slot: 'wreck', name: 'Shockwave', desc: 'Three rings in your colour roll out of the blast.' },
  'wreck-payout':    { slot: 'wreck', name: 'Payout', desc: 'You burst into a shower of gold.' },
  'mark-cross':      { slot: 'mark', name: 'Crossed Out', desc: 'A glowing X over every wreck you make.' },
  'mark-pyre':       { slot: 'mark', name: 'Pyre', desc: 'Your kills burn on in your colour.' },

  'color-mint':     { slot: 'color', name: 'Mint', desc: 'Cool, and a little smug.', value: 0x8affc0 },
  'color-amber':    { slot: 'color', name: 'Amber', desc: 'Proceed with caution.', value: 0xffb84a },
  'color-coral':    { slot: 'color', name: 'Coral', desc: 'Warm, with teeth.', value: 0xff8a70 },
  'color-lavender': { slot: 'color', name: 'Lavender', desc: 'Calming. For you.', value: 0xb8a8ff },
  'lights-white': { slot: 'lights', name: 'White Lights', desc: 'Indicator lights in white.', value: 0xf2f6ff },
  'lights-lime':  { slot: 'lights', name: 'Lime Lights', desc: 'Indicator lights in lime.', value: 0xb4ff3c },
  'lights-rose':  { slot: 'lights', name: 'Rose Lights', desc: 'Indicator lights in rose.', value: 0xff7f9e },
  'feed-skull':  { slot: 'feed', name: 'Skull', desc: 'No comment needed.', sigil: 'skull' },
  'feed-star':   { slot: 'feed', name: 'Star', desc: 'Top billing.', sigil: 'star' },
  'feed-shield': { slot: 'feed', name: 'Shield', desc: 'Hard to shift.', sigil: 'shield' },
  'feed-eye':    { slot: 'feed', name: 'Eye', desc: 'Saw it coming.', sigil: 'eye' },
  'emote-glhf': { slot: 'emote', name: 'Good Luck', desc: 'GL HF' },
  'emote-oops': { slot: 'emote', name: 'Oops', desc: 'OOPS' },
  'emote-wow':  { slot: 'emote', name: 'Wow', desc: 'WOW' },
};
for (const [id, item] of Object.entries(ITEMS)) item.id = id;

// The track: cumulative XP to reach each tier, and what it gives. A finished run is worth 100 XP at least, so the first
// tier comes with the first run.
// Ids are kept once given (a claim is kept by its reward's id): the first track's tiers are t1..t21, the rest are
// named.
export const TRACK = [
  { id: 't1', xp: 50, name: 'Reactor Tuning', desc: 'Pick your reactor light and the site accent: red, orange, yellow, green, cyan, blue, purple or magenta.',
    items: ['color-red', 'color-orange', 'color-yellow', 'color-green', 'color-cyan', 'color-blue', 'color-violet', 'color-magenta'] },
  { id: 'tr-comms', xp: 250, name: 'Comms', desc: 'Your first emotes: GG, a wave, ! and ?. Press T in a match.', items: ['emote-gg', 'emote-hi', 'emote-bang', 'emote-what'] },
  { id: 't2', xp: 500, items: ['care-fresh'] },
  { id: 'tr-lights', xp: 800, name: 'Light Tuning', desc: 'The indicator lights on your guns: your reactor colour, or one of eight of their own.',
    items: ['lights-reactor', 'lights-red', 'lights-orange', 'lights-yellow', 'lights-green', 'lights-cyan', 'lights-blue', 'lights-violet', 'lights-magenta'] },
  { id: 'tr-feed1', xp: 1200, items: ['feed-chevron'] },
  { id: 't3', xp: 1700, items: ['paint-gunmetal'] },
  { id: 'tr-trail1', xp: 2300, items: ['trail-smoke'] },
  { id: 'tr-decal1', xp: 3000, name: 'First Decals', desc: 'A chevron or a star painted on your core.', items: ['decal-chevron', 'decal-star'] },
  { id: 't4', xp: 3800, items: ['color-gold'] },
  { id: 't6', xp: 4700, items: ['tag-stencil'] },
  { id: 't5', xp: 5700, items: ['paint-olive'] },
  { id: 'tr-mark1', xp: 6800, items: ['mark-ring'] },
  { id: 'tr-feed2', xp: 8000, items: ['feed-bolt'] },
  { id: 'tr-pat1', xp: 9300, items: ['pattern-hex'] },
  { id: 'tr-tag1', xp: 10700, items: ['tag-terminal'] },
  { id: 't7', xp: 12200, items: ['color-teal'] },
  { id: 'tr-trail2', xp: 13800, items: ['trail-sparks'] },
  { id: 't8', xp: 15500, items: ['paint-arctic'] },
  { id: 'tr-emote2', xp: 17300, name: 'Manners', desc: 'Two more emotes: THX and NICE.', items: ['emote-ty', 'emote-nice'] },
  { id: 't9', xp: 19200, items: ['badge-signal'] },
  { id: 'tr-wreck1', xp: 21200, items: ['wreck-confetti'] },
  { id: 'tr-decal2', xp: 23300, name: 'Hard Decals', desc: 'A skull or a lightning bolt painted on your core.', items: ['decal-skull', 'decal-bolt'] },
  { id: 'tr-tag2', xp: 25500, items: ['tag-hazard'] },
  { id: 't10', xp: 27800, items: ['paint-anodised'] },
  { id: 'tr-feed3', xp: 30200, items: ['feed-gear'] },
  { id: 't11', xp: 32700, items: ['color-sky'] },
  { id: 'tr-pat2', xp: 35300, items: ['pattern-camo'] },
  { id: 't13', xp: 38000, items: ['tag-glow'] },
  { id: 'tr-mark2', xp: 40800, items: ['mark-bolt'] },
  { id: 't12', xp: 43700, items: ['paint-crimson'] },
  { id: 'tr-trail3', xp: 46700, items: ['trail-ion'] },
  { id: 't14', xp: 49800, items: ['care-worn'] },
  { id: 'tr-tag3', xp: 53000, items: ['tag-stamped'] },
  { id: 'tr-feed4', xp: 56300, items: ['feed-crosshair'] },
  { id: 't15', xp: 59700, items: ['color-lime'] },
  { id: 'tr-wreck2', xp: 63200, items: ['wreck-breach'] },
  { id: 'tr-decal3', xp: 66800, name: 'Shop Decals', desc: 'A cog or a flame painted on your core.', items: ['decal-gear', 'decal-flame'] },
  { id: 't16', xp: 70500, items: ['paint-hazard'] },
  { id: 'tr-pat3', xp: 74300, items: ['pattern-carbon'] },
  { id: 'tr-tag4', xp: 78200, items: ['tag-glitch'] },
  { id: 'tr-emote3', xp: 82200, name: 'Rank Salute', desc: 'GG on your own rank crest, in its colour, and a laugh.', items: ['emote-rank', 'emote-ha'] },
  { id: 't17', xp: 86300, items: ['badge-neon'] },
  { id: 'tr-feed5', xp: 90500, items: ['feed-flame'] },
  { id: 't18', xp: 94800, items: ['color-rose'] },
  { id: 'tr-trail4', xp: 99200, items: ['trail-embers'] },
  { id: 'tr-mark3', xp: 103700, items: ['mark-sigil'] },
  { id: 't19', xp: 108300, items: ['paint-copper'] },
  { id: 'tr-tag5', xp: 113000, items: ['tag-molten'] },
  { id: 'tr-wreck3', xp: 117800, items: ['wreck-blackout'] },
  { id: 't20', xp: 122700, items: ['care-polish'] },
  { id: 'tr-pat4', xp: 127700, items: ['pattern-tiger'] },
  { id: 'tr-feed6', xp: 132800, items: ['feed-crown'] },
  { id: 'tr-tag6', xp: 138000, items: ['tag-prism'] },
  { id: 't21', xp: 145000, name: 'Showroom', desc: 'An arc-white lamp and chrome-plated weapons.', items: ['color-ice', 'paint-chrome'] },
  { id: 'tr-cycle', xp: 155000, name: 'Reactor Cycle', desc: 'The end of the track: a reactor that runs through every colour.', items: ['color-cycle'] },
];

// Packs: pools drawn from at random, one item a claim. An item is in one pool at most and in no named reward
// (test/cosmetics.test.js). Adding an item to a pool adds a tier for it.
export const PACKS = {
  paints: { name: 'Paint Pack', desc: 'One weapon paint you do not have, at random.',
    pool: ['paint-brass', 'paint-obsidian', 'paint-desert', 'paint-navy', 'paint-safety', 'paint-mint', 'paint-anodred', 'paint-anodviolet', 'paint-anodgreen', 'paint-rosegold', 'paint-signalmetal',
      'paint-heatblue', 'paint-midnight', 'paint-candy', 'paint-pearl', 'paint-dazzle', 'paint-stealth', 'paint-walnut', 'paint-brutalist', 'paint-verdigris'] },
  skins: { name: 'Skin Pack', desc: 'One pattern, decal or hull finish you do not have, at random.',
    pool: ['pattern-digital', 'pattern-pinstripe', 'pattern-tread', 'decal-shield', 'decal-diamond', 'decal-cross', 'decal-eye', 'care-serviced',
      'pattern-scales', 'pattern-topo', 'pattern-circuit', 'pattern-splatter'] },
  identity: { name: 'Identity Pack', desc: 'One name style or level badge you do not have, at random.',
    pool: ['tag-neon', 'tag-frost', 'tag-blueprint', 'tag-brass', 'tag-pulse', 'tag-label', 'badge-ember', 'badge-steel', 'badge-prism', 'badge-hazard'] },
  effects: { name: 'Effects Pack', desc: 'One trail, wreck effect or kill mark you do not have, at random.',
    pool: ['trail-afterglow', 'trail-frost', 'wreck-shockwave', 'wreck-payout', 'mark-cross', 'mark-pyre'] },
  signal: { name: 'Signal Pack', desc: 'One reactor colour, light colour, kill-feed tag or emote you do not have, at random.',
    pool: ['color-mint', 'color-amber', 'color-coral', 'color-lavender', 'lights-white', 'lights-lime', 'lights-rose', 'feed-skull', 'feed-star', 'feed-shield', 'feed-eye', 'emote-glhf', 'emote-oops', 'emote-wow'] },
};
// The pack tiers: after the last named tier, one every PACK_STEP XP, the packs taking turns until each pool has a tier
// for every item in it. Ids are pk-<pack>-<n> (the pack's nth tier), kept as the named tiers' are.
export const PACK_STEP = 4000;
{
  const given = Object.fromEntries(Object.keys(PACKS).map((id) => [id, 0]));
  let xp = TRACK[TRACK.length - 1].xp, more = true;
  while (more) {
    more = false;
    for (const [id, pack] of Object.entries(PACKS)) {
      if (given[id] >= pack.pool.length) continue;
      TRACK.push({ id: `pk-${id}-${++given[id]}`, xp: (xp += PACK_STEP), pack: id, items: [], name: pack.name, desc: pack.desc });
      more = true;
    }
  }
}

// Service record: earned by playing a lot, not by XP. stat: 'runs' (runs played to the end) or 'kills' (lifetime).
export const MILESTONES = [
  { id: 'm-runs10', stat: 'runs', need: 10, name: 'Ten Runs', items: ['paint-signal'] },
  { id: 'm-runs25', stat: 'runs', need: 25, name: 'Regular', items: ['tag-chrome'] },
  { id: 'm-kills500', stat: 'kills', need: 500, name: 'Scrapper', items: ['paint-gold'] },
  { id: 'm-runs50', stat: 'runs', need: 50, name: 'Veteran', items: ['tag-gold'] },
  { id: 'm-runs100', stat: 'runs', need: 100, name: 'Centurion', items: ['badge-gilded'] },
];

// A reward row's name and line: its own, or (a single item) the item's.
for (const r of [...TRACK, ...MILESTONES]) {
  const first = ITEMS[r.items[0]];
  r.name ??= first?.name;
  r.desc ??= first?.desc;
}
export const REWARDS = Object.fromEntries([...TRACK, ...MILESTONES].map((r) => [r.id, r]));

// What a reward row asks for: { have, need, done }. stats: { xp, runs, kills }.
export function progressOf(reward, stats = {}) {
  const need = reward.stat ? reward.need : reward.xp;
  const have = Math.max(0, Math.floor(Number(reward.stat ? stats[reward.stat] : stats.xp) || 0));
  return { have, need, done: have >= need };
}
export const unlocked = (reward, stats) => progressOf(reward, stats).done;

// Where the pilot is on the track: { tier (tiers reached), next (the next tier row or null), from, to (XP bounds of
// the stretch they are on), frac (0..1 along it) }.
export function trackState(xp) {
  const x = Math.max(0, Number(xp) || 0);
  let tier = 0;
  while (tier < TRACK.length && x >= TRACK[tier].xp) tier++;
  const next = TRACK[tier] || null;
  const from = tier ? TRACK[tier - 1].xp : 0, to = next ? next.xp : from;
  return { tier, next, from, to, frac: next ? Math.min(1, (x - from) / (to - from)) : 1 };
}

// Rewards reached but not claimed yet. claimed: a Set or array of reward ids.
export function claimable(stats, claimed) {
  const have = new Set(claimed);
  return [...TRACK, ...MILESTONES].filter((r) => !have.has(r.id) && unlocked(r, stats));
}

// The items a set of claimed rewards gives. drawn: { reward id: item id }, what each claimed pack tier drew (kept
// only when it is of that tier's pool).
export function ownedItems(claimed, drawn = null) {
  const out = new Set();
  for (const id of claimed) {
    const reward = Object.hasOwn(REWARDS, id) ? REWARDS[id] : null;
    if (!reward) continue;
    for (const item of reward.items) out.add(item);
    const got = reward.pack && drawn ? drawn[id] : null;
    if (typeof got === 'string' && PACKS[reward.pack].pool.includes(got)) out.add(got);
  }
  return out;
}

// What is left to draw from a pack: its pool, less what is owned (a Set or array of item ids).
export function packLeft(packId, owned = []) {
  const have = new Set(owned);
  return (Object.hasOwn(PACKS, packId) ? PACKS[packId].pool : []).filter((id) => !have.has(id));
}

// Where each item comes from, built once on first use: the first named track tier that gives it, else the first
// milestone, else the first tier of the pack whose pool holds it. Earlier entries win, so an item in two places is
// listed by the first.
let sourceOf = null;
function sourceTable() {
  if (sourceOf) return sourceOf;
  const table = new Map();
  TRACK.forEach((r, i) => {
    for (const id of r.items) if (!table.has(id)) table.set(id, { kind: 'track', tier: i + 1, xp: r.xp, name: r.name });
  });
  for (const r of MILESTONES) {
    for (const id of r.items) if (!table.has(id)) table.set(id, { kind: 'record', stat: r.stat, need: r.need, name: r.name });
  }
  for (const [pid, pack] of Object.entries(PACKS)) {
    const i = TRACK.findIndex((r) => r.pack === pid);
    if (i < 0) continue;
    for (const id of pack.pool) if (!table.has(id)) table.set(id, { kind: 'pack', pack: pid, name: pack.name ?? TRACK[i].name, tier: i + 1, xp: TRACK[i].xp });
  }
  sourceOf = table;
  return table;
}
// Where an item comes from: { kind: 'track', tier, xp, name }, { kind: 'record', stat, need, name } or { kind: 'pack',
// pack, name, tier, xp } (tier and xp are the pack's first tier). null for an unknown id, or an item nothing gives.
export function itemSource(id) {
  const s = sourceTable().get(id);
  return s ? { ...s } : null;
}

// An equipped document cut down to what it may hold: { slot: item id } for known items of that slot, owned (when
// `owned` is given).
export function cleanEquipped(raw, owned = null) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const slot of SLOT_IDS) {
    const id = raw[slot];
    if (typeof id === 'string' && ITEMS[id]?.slot === slot && (!owned || owned.has(id))) out[slot] = id;
  }
  return out;
}

// XP for a run. finished: played to the end (the run's bonus). Kills and score count either way.
export const XP = { run: 100, kill: 15, score: 25, max: 2000 };
export function xpForRun({ kills = 0, score = 0, finished = true } = {}) {
  const parts = [];
  if (finished) parts.push({ label: 'Run finished', xp: XP.run });
  const k = Math.max(0, Math.floor(Number(kills) || 0));
  if (k) parts.push({ label: `${k} ${k === 1 ? 'kill' : 'kills'}`, xp: k * XP.kill });
  const s = Math.max(0, Math.round((Number(score) || 0) * XP.score));
  if (s) parts.push({ label: 'Score', xp: s });
  const total = Math.min(XP.max, parts.reduce((t, p) => t + p.xp, 0));
  return { total, parts };
}

// ---- colour ----
const ch = (c, s) => (c >> s) & 255;
export const mixColor = (a, b, k) => {
  const m = (s) => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * k);
  return (m(16) << 16) | (m(8) << 8) | m(0);
};
export const hexColor = (c) => `#${(c >>> 0).toString(16).padStart(6, '0').slice(-6)}`;

// The site's accent tokens (public/css/base.css) for an account colour: the accent itself, its outline strength, the
// ink that reads on it, and the selected face / ink. test/theme.test.js holds every account colour to the same
// contrast as the default.
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (c) => 0.2126 * lin(ch(c, 16)) + 0.7152 * lin(ch(c, 8)) + 0.0722 * lin(ch(c, 0));
const PANEL = 0x121519;   // --s1
export function accentTokens(color) {
  // The outline: as far towards the floor as it can go and still show on a panel (a deep red darkens faster than a
  // cyan, so it is mixed less).
  let k = 0.64, lo = mixColor(color, 0x040506, k);
  while (k > 0.3 && (lum(lo) + 0.05) / (lum(PANEL) + 0.05) < 1.7) { k -= 0.04; lo = mixColor(color, 0x040506, k); }
  return {
    '--cold': hexColor(color),
    '--cold-lo': hexColor(lo),
    '--cold-ink': hexColor(mixColor(color, 0x000000, 0.94)),
    '--sel-face': hexColor(mixColor(color, 0x040506, 0.84)),
    '--sel-ink': hexColor(mixColor(color, 0xffffff, 0.45)),
  };
}

// The look a player wears in the arena, from their equipped items: { color (or null: the arena picks), paint, tag,
// badge (item ids or null) }.
export function lookOf(equipped) {
  const e = cleanEquipped(equipped);
  return { color: e.color ? ITEMS[e.color].value : null, paint: e.paint || null, care: e.care || null, tag: e.tag || null, badge: e.badge || null, wear: wearOf(e) };
}

// The rest of what a player wears, as the arena sends it: the item ids of the WEAR_SLOTS, and a cycling reactor,
// joined with commas (a string, so the player list's diff sees a change), or null for none.
export function wearOf(equipped) {
  const e = cleanEquipped(equipped);
  const ids = WEAR_SLOTS.map((s) => e[s]).filter(Boolean);
  if (e.color && ITEMS[e.color].cycle) ids.push(e.color);
  return ids.length ? ids.join(',') : null;
}

// A `wear` string back to { slot: item id } (unknown ids dropped), and `cycle` when the reactor cycles.
export function parseWear(wear) {
  const out = {};
  if (typeof wear !== 'string') return out;
  for (const id of wear.split(',')) {
    const item = ITEMS[id];
    if (!item) continue;
    if (item.cycle) out.cycle = true;
    else if (WEAR_SLOTS.includes(item.slot)) out[item.slot] = id;
  }
  return out;
}

// The colour of a player's gun lights: their lights item's (reactor: their own colour), or null for each gun's own.
export function lightsColor(lightsId, color) {
  const item = ITEMS[lightsId];
  if (item?.slot !== 'lights') return null;
  return item.reactor ? color ?? null : item.value;
}

// The emotes among a set of owned items, in catalogue order.
export const emotesOf = (owned) => Object.keys(EMOTES).filter((id) => owned.has ? owned.has(id) : owned.includes(id));

// A hull finish's { rust, polish } (over every part of the wearer's mech), or null.
export const careFinish = (id) => (ITEMS[id]?.slot === 'care' ? { ...ITEMS[id].care } : null);

// A paint's finish for a wearer whose reactor light is `color`.
export function paintFinish(id, color) {
  const f = ITEMS[id]?.slot === 'paint' ? ITEMS[id].finish : null;
  if (!f) return null;
  return f.tint === 'accent' ? { ...f, tint: mixColor(color ?? DEFAULT_ACCENT, 0x000000, 0.12) } : { ...f };
}

// ---- kill-streak mastery ----
// A skin for each weapon, earned with that weapon: kills in one life, in a ranked lobby, with at least
// MASTERY_RULES.victims different pilots among them. Each tier keeps the one before and adds a layer, and every layer
// is laid out from the weapon's own outline (render/textures.js `mastery`), so one rule dresses every weapon.
// The first two tiers stay inside the silhouette; the third bolts fittings on, for the eye only (scene.js masteryFittings).
export const MASTERY_RULES = { ranked: true, victims: 3 };
export const MASTERY = [
  { tier: 1, kills: 5, name: 'Blooded', desc: 'Gold trim along every edge.' },
  { tier: 2, kills: 10, name: 'Decorated', desc: 'Gold trim, gold chevrons along every long piece, and not a speck of rust.' },
  { tier: 3, kills: 25, name: 'Ascendant', desc: 'Solid gold, its trim and chevrons etched in and lit by your reactor, with gold horns, fins and muzzle prongs bolted on.' },
];
// The highest tier a streak has earned (0: none). victims: how many different pilots were among the kills.
export function masteryTier(kills, victims, ranked = true) {
  if (!ranked || victims < MASTERY_RULES.victims) return 0;
  let tier = 0;
  for (const m of MASTERY) if (kills >= m.kills) tier = m.tier;
  return tier;
}
// What the texture baker is given for a tier, on a wearer whose reactor light is `color`. null for tier 0.
export function masteryFinish(tier, color) {
  const c = color ?? DEFAULT_ACCENT;
  return tier > 0 ? { tier: Math.min(3, tier | 0), rgb: [(c >> 16) & 255, (c >> 8) & 255, c & 255] } : null;
}

// An account's mastery: { weapon id: { tier (the best earned), worn (the tier worn, 0: none) } }. cleanMastery cuts a
// document down to that (isWeapon: is this id a weapon's?).
export function cleanMastery(raw, isWeapon = () => true) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, m] of Object.entries(raw)) {
    const tier = Math.min(MASTERY.length, Math.max(0, Math.floor(Number(m?.tier) || 0)));
    if (!tier || !isWeapon(id)) continue;
    out[id] = { tier, worn: Math.min(tier, Math.max(0, Math.floor(Number(m?.worn) || 0))) };
  }
  return out;
}
// The skins a player wears, as the arena sends them: 'weapon id:tier' joined with commas (a string, so the player
// list's diff sees a change), or null for none. parseMasteryWorn turns it back into { weapon id: tier }.
export function masteryWorn(mastery) {
  const ids = Object.entries(mastery || {}).filter(([, m]) => m?.worn > 0).map(([id, m]) => `${id}:${m.worn}`);
  return ids.length ? ids.join(',') : null;
}
export function parseMasteryWorn(skins) {
  const out = {};
  if (typeof skins !== 'string') return out;
  for (const part of skins.split(',')) {
    const [id, tier] = part.split(':'), t = Math.floor(Number(tier));
    if (id && t >= 1 && t <= MASTERY.length) out[id] = t;
  }
  return out;
}
