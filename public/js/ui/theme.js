// What this pilot wears, for the pages out of a match: the account colour as the site's accent (the --cold tokens of
// css/base.css, shared/cosmetics.js accentTokens) and, for the hangar's preview, as the reactor light; the weapon
// paint for the same preview. In a match the arena says what everyone wears (the player list).
//
//   setLook(equipped)   { slot: item id } (or null: the default look everywhere)
//   look()              { color, paint, care, tag, badge, wear, skins }: color null when no account colour is worn
//   accent()            the colour the site's accent is now (the default when none is worn)
//   onLook(fn)          fn(look) after every change; returns an unsubscribe
import { lookOf, accentTokens, masteryWorn, DEFAULT_ACCENT } from '/shared/cosmetics.js';

const TOKENS = Object.keys(accentTokens(DEFAULT_ACCENT));
let current = { ...lookOf(null), skins: null };
const listeners = new Set();

// mastery: { weapon id: { tier, worn } } (the skins worn show in the hangar's preview); left out, the skins stay as
// they were (none, with no look at all).
export function setLook(equipped, mastery) {
  const next = { ...lookOf(equipped), skins: !equipped ? null : mastery === undefined ? current.skins : masteryWorn(mastery) };
  const same = ['color', 'paint', 'care', 'tag', 'badge', 'wear', 'skins'].every((k) => next[k] === current[k]);
  current = next;
  const root = document.documentElement.style;
  if (next.color == null) for (const t of TOKENS) root.removeProperty(t);
  else for (const [t, v] of Object.entries(accentTokens(next.color))) root.setProperty(t, v);
  if (!same) for (const fn of listeners) { try { fn(current); } catch (e) { console.error(e); } }
}

export const look = () => current;
export const accent = () => current.color ?? DEFAULT_ACCENT;
export function onLook(fn) { listeners.add(fn); return () => listeners.delete(fn); }
