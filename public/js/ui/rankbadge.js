// A rank as a badge: the emblem of a pilot's rank (shared/rankart.js), drawn beside their name wherever it is shown
// (scoreboard, boards, lobby, profile, the run report). The name itself is never skinned: the badge says the rank.
// rankClass gives an element the rank's colours (--rank-ink, --rank-edge: css/ranks.css) for bars and accents.
import { rankOf } from '/shared/rank.js';
import { rankBadgeSVG } from '/shared/rankart.js';
import { h } from './dom.js';

export const rankName = (rating) => (rating == null ? 'Unranked' : rankOf(rating).name);

// The colour class of a rating's rank (null: unranked).
export const rankClass = (rating) => `rank-tint rank-${rating == null ? 'unranked' : rankOf(rating).tier}`;

export const rankTip = (rating) => (rating == null ? 'Unranked: finish a run to be placed' : `${rankOf(rating).name} · ${Math.round(rating)}`);

// The badge art as an image URL, one per step of the ladder.
const urls = new Map();
export function rankBadgeURL(rating) {
  const r = rating == null ? null : rankOf(rating), key = r ? `${r.tier}:${r.division}` : 'unranked';
  if (!urls.has(key)) urls.set(key, `data:image/svg+xml,${encodeURIComponent(rankBadgeSVG(r ? r.tier : 'unranked', r ? r.division : null))}`);
  return urls.get(key);
}

// The badge of a rating. cls: extra classes ('is-lg'). tip: put the rank in data-tip (the scoreboard's own tooltip)
// rather than title; false for neither (the element around it says the rank already).
export function rankBadge(rating, { cls = '', tip = null } = {}) {
  const img = h(`img.rank-badge${cls ? `.${cls}` : ''}`, { src: rankBadgeURL(rating), alt: rankName(rating), width: '32', height: '36', draggable: 'false' });
  if (tip !== false) img.setAttribute(tip ? 'data-tip' : 'title', rankTip(rating));
  return img;
}
// Swap an existing badge to another rating.
export function setRankBadge(img, rating) {
  img.src = rankBadgeURL(rating);
  img.alt = rankName(rating);
}

// A name with its rank badge beside it.
export function rankChip(name, rating, { cls = '', tip = false, extra = null } = {}) {
  return h(`span.rank-chip${cls ? `.${cls}` : ''}`, { class: rankClass(rating), [tip ? 'data-tip' : 'title']: rankTip(rating) },
    rankBadge(rating, { tip: false }), h('span.rank-chip-n', name), extra);
}
