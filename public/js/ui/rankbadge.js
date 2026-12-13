// A rank as a card: the plate a pilot's name sits on. The tier's class (rank-<id>, styled by css/ranks.css) gives it
// its material, colours and motion; nothing here draws anything.
import { rankOf } from '/shared/rank.js';
import { h } from './dom.js';

export const rankName = (rating) => (rating == null ? 'Unranked' : rankOf(rating).name);

// The classes of a rank card for a rating (null: unranked).
export const rankClass = (rating) => `rank-card rank-${rating == null ? 'unranked' : rankOf(rating).tier}`;

// Each pilot's card animates on its own phase and speed (stable for a name), so cards on screen do not shimmer in
// unison. A style attribute, as custom properties.
export function rankStyle(name) {
  let seed = 0;
  for (const ch of String(name ?? '')) seed = (Math.imul(seed, 31) + ch.codePointAt(0)) >>> 0;
  seed = Math.imul(seed, 2654435761) >>> 0;
  return `--rank-delay:-${((seed % 7000) / 1000).toFixed(2)}s;--rank-speed:${(0.8 + ((seed >>> 13) % 450) / 1000).toFixed(3)}`;
}

export const rankTip = (rating) => (rating == null ? 'Unranked: finish a run to be placed' : `${rankOf(rating).name} · ${Math.round(rating)}`);

// A name on its rank card. tip: put the rank in data-tip (the scoreboard's own tooltip) rather than title.
export function rankChip(name, rating, { cls = '', tip = false, extra = null } = {}) {
  return h(`span.rank-chip${cls ? `.${cls}` : ''}`, { class: rankClass(rating), style: rankStyle(name), [tip ? 'data-tip' : 'title']: rankTip(rating) },
    h('span.rank-chip-n', name), extra);
}
