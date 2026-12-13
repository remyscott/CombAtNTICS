// Account cosmetics: what a pilot can wear, and how it is earned. Shared by the server (src/accounts.js checks every
// claim and equip against it, src/game/game.js hands the equipped look to the arena) and the browser (the Cosmetics
// page, the run-over screen, the scene and the site's theme).
//
// Earning: every run played gives account XP (xpForRun). XP climbs the TRACK, a row per tier; reaching a tier makes its
// reward claimable, and claiming puts its items in the pilot's inventory. MILESTONES are a second set of rows earned
// by service rather than XP: finished runs and lifetime kills. Nothing is granted without a claim.
//
// Wearing: one item per SLOT (or none, the default look):
//   color   the account colour: the mech's reactor light (its glowing eye, the light it casts, its name tag) and the
//           site's accent (accentTokens rewrites the --cold tokens of public/css/base.css)
//   paint   a coat on the mech's weapons (a finish over their own: render/textures.js METALS)
//   care    the whole mech's condition: no rust at all, polished, or battle-worn (rust and polish over every part)
//   tag     how the pilot's name is drawn over their mech in the arena
//   badge   how the level number beside that name is drawn (public/js/ui/levelbadge.js)

export const SLOTS = {
  color: { name: 'Account colour', desc: 'Your reactor light and the site accent.' },
  paint: { name: 'Weapon paint', desc: 'A coat on your weapons.' },
  care: { name: 'Hull finish', desc: 'How weathered your whole mech looks.' },
  tag: { name: 'Name style', desc: 'Your name over your mech.' },
  badge: { name: 'Level badge', desc: 'The level number beside your name.' },
};
export const SLOT_IDS = Object.keys(SLOTS);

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
  'paint-arctic':   { slot: 'paint', name: 'Arctic', desc: 'Gloss white, until the first fight.', finish: { metal: 'enamel', tint: 0xeef2f5, rust: 0 } },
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
};
for (const [id, item] of Object.entries(ITEMS)) item.id = id;

// The track: cumulative XP to reach each tier, and what it gives. A finished run is worth 100 XP at least, so the first
// tier comes with the first run.
export const TRACK = [
  { id: 't1', xp: 50, name: 'Reactor Tuning', desc: 'Pick your reactor light and the site accent: red, orange, yellow, green, cyan, blue, purple or magenta.',
    items: ['color-red', 'color-orange', 'color-yellow', 'color-green', 'color-cyan', 'color-blue', 'color-violet', 'color-magenta'] },
  { id: 't2', xp: 400, items: ['care-fresh'] },
  { id: 't3', xp: 900, items: ['paint-gunmetal'] },
  { id: 't4', xp: 1600, items: ['color-gold'] },
  { id: 't5', xp: 2500, items: ['paint-olive'] },
  { id: 't6', xp: 3600, items: ['tag-stencil'] },
  { id: 't7', xp: 5000, items: ['color-teal'] },
  { id: 't8', xp: 6500, items: ['paint-arctic'] },
  { id: 't9', xp: 8500, items: ['badge-signal'] },
  { id: 't10', xp: 11000, items: ['paint-anodised'] },
  { id: 't11', xp: 14000, items: ['color-sky'] },
  { id: 't12', xp: 17500, items: ['paint-crimson'] },
  { id: 't13', xp: 21500, items: ['tag-glow'] },
  { id: 't14', xp: 26000, items: ['care-worn'] },
  { id: 't15', xp: 31000, items: ['color-lime'] },
  { id: 't16', xp: 37000, items: ['paint-hazard'] },
  { id: 't17', xp: 44000, items: ['badge-neon'] },
  { id: 't18', xp: 52000, items: ['color-rose'] },
  { id: 't19', xp: 60000, items: ['paint-copper'] },
  { id: 't20', xp: 70000, items: ['care-polish'] },
  { id: 't21', xp: 80000, name: 'Showroom', desc: 'The last of the track: an arc-white lamp and chrome-plated weapons.', items: ['color-ice', 'paint-chrome'] },
];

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
  r.name ??= first.name;
  r.desc ??= first.desc;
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

// The items a set of claimed rewards gives.
export function ownedItems(claimed) {
  const out = new Set();
  for (const id of claimed) for (const item of REWARDS[id]?.items || []) out.add(item);
  return out;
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
  return { color: e.color ? ITEMS[e.color].value : null, paint: e.paint || null, care: e.care || null, tag: e.tag || null, badge: e.badge || null };
}

// A hull finish's { rust, polish } (over every part of the wearer's mech), or null.
export const careFinish = (id) => (ITEMS[id]?.slot === 'care' ? { ...ITEMS[id].care } : null);

// A paint's finish for a wearer whose reactor light is `color`.
export function paintFinish(id, color) {
  const f = ITEMS[id]?.slot === 'paint' ? ITEMS[id].finish : null;
  if (!f) return null;
  return f.tint === 'accent' ? { ...f, tint: mixColor(color ?? DEFAULT_ACCENT, 0x000000, 0.12) } : { ...f };
}
