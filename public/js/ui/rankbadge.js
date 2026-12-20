// A rank as a badge: the chip of a pilot's rank, drawn beside their name wherever it is shown (scoreboard, boards,
// lobby, profile, the run report). The name itself is never skinned: the badge says the rank.
//
// The chip is a pill of the rank's metal with the rank's crest mounted on its middle; nothing is written on
// the chip: the crest shows the division (a rim, wings, a crest and gem) and the rank's name is the tooltip (and the
// label a screen reader hears). `crest` shows the crest alone, where there is no room for the pill.
//
// A badge is a <rank-badge> element. It shows the rank's flat drawing (shared/rankart.js) at once; when the rank
// forge is up (ui/rankforge.js: the chips as lit metal, rendered by Phaser) it shows the chip's still instead: one image
// per step, taken once and shared by every badge of that step, so a board of hundreds costs nothing per frame. A large
// badge (over LIVE_PX tall: the profile's) also moves: while it is on screen it copies its chip from the forge after
// every frame. The forge is fetched in idle time after the first badge appears; without WebGL the flat drawing stays.
// rankClass gives an element the rank's colours (--rank-ink, --rank-edge: css/ranks.css) for bars and accents.
import { rankOf } from '/shared/rank.js';
import { rankBadgeSVG } from '/shared/rankart.js';
import { h, reducedMotion } from './dom.js';

export const rankName = (rating) => (rating == null ? 'Unranked' : rankOf(rating).name);

// The colour class of a rating's rank (null: unranked).
export const rankClass = (rating) => `rank-tint rank-${rating == null ? 'unranked' : rankOf(rating).tier}`;

export const rankTip = (rating) => (rating == null ? 'Unranked: finish a run to be placed' : `${rankOf(rating).name} · ${Math.round(rating)}`);

// The flat art as an image URL, one per step of the ladder.
const urls = new Map();
const stepOf = (rating) => {
  const r = rating == null ? null : rankOf(rating);
  return r ? { tier: r.tier, division: r.division, key: `${r.tier}:${r.division}` }
    : { tier: 'unranked', division: null, key: 'unranked' };
};
export function rankBadgeURL(rating) {
  const s = stepOf(rating);
  if (!urls.has(s.key)) urls.set(s.key, `data:image/svg+xml,${encodeURIComponent(rankBadgeSVG(s.tier, s.division))}`);
  return urls.get(s.key);
}

// ---- the forge's chips ----
const MAX_PX = 288;                 // the most device px a badge's own canvas is tall (the forge draws a cell 144 tall)
const LIVE_PX = 56;                 // a badge taller than this (CSS px) moves
let forge = null, forging = null, forgeOff = false;
const onScreen = new Set();         // badges in view
const moving = new Set();           // the large ones among them
const seen = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    const el = e.target;
    if (!e.isIntersecting) { el.leave(); continue; }
    onScreen.add(el);
    if (e.boundingClientRect.height > LIVE_PX && !reducedMotion()) moving.add(el);
    el.dress();
  }
  if (onScreen.size) wantForge();
  if (moving.size) forge?.wake();
}) : null;

function wantForge() {
  if (forge || forging || forgeOff) return;
  forging = new Promise((go) => (window.requestIdleCallback || setTimeout)(go, { timeout: 1500 }))
    .then(() => import('./rankforge.js'))
    .then((m) => m.createForge())
    .then((f) => {
      forge = f;
      f.onFrame(() => { for (const el of moving) el.paint(); });
      f.onStill((key) => { for (const el of onScreen) if (el._step.key === key) el.dress(); });
      for (const el of onScreen) el.dress();
    })
    .catch((err) => { forgeOff = true; console.warn('rank chips: the flat badges stay (', err?.message || err, ')'); });
}

class RankBadgeElement extends HTMLElement {
  constructor() {
    super();
    this._step = stepOf(null);
    this._img = null; this._cv = null; this._ctx = null;
  }
  // The rating this badge shows (null: unranked).
  set rating(v) {
    const s = stepOf(v);
    this._rating = v;
    if (this._img && s.key === this._step.key) return;
    this._step = s;
    this.className = this.className.replace(/\s*\brank-(?!badge)[a-z]+\b/g, '') + ` rank-${s.tier}`;
    if (this._img) this.dress();
  }
  get rating() { return this._rating ?? null; }
  connectedCallback() {
    if (!this._img) {
      this._img = h('img', { alt: '', draggable: 'false' });
      this.append(this._img);
      this.dress();
    }
    seen?.observe(this);
  }
  disconnectedCallback() { seen?.unobserve(this); this.leave(); }
  leave() { onScreen.delete(this); moving.delete(this); this.rest(); }
  // Show the still picture: the forge's, or the flat drawing until there is one.
  dress() {
    const s = this._step, url = forge?.still(s.key, s.tier, s.division, this.hasAttribute('crest')) ?? null;
    const src = url || rankBadgeURL(this.rating);
    if (this._img.getAttribute('src') !== src) this._img.src = src;
    this.classList.toggle('is-lit', !!url);
    this.rest();
  }
  // Back from moving to the still picture.
  rest() {
    if (this._cv) this._cv.hidden = true;
    if (this._img) this._img.hidden = false;
  }
  // Copy this badge's moving chip out of the forge's last frame.
  paint() {
    const s = this._step, rect = forge.live(s.key, s.tier, s.division);
    if (!rect) { this.rest(); return; }
    const cssH = this.clientHeight;
    if (!cssH) return;
    // The crest alone is the middle of the cell (the crest's own 8 x 9 box).
    const sw = this.hasAttribute('crest') ? rect.h * 8 / 9 : rect.w, sx = rect.x + (rect.w - sw) / 2;
    const hpx = Math.min(MAX_PX, Math.max(8, Math.round(cssH * (window.devicePixelRatio || 1)))), wpx = Math.round(hpx * sw / rect.h);
    const cv = this._cv || (this._cv = this.appendChild(h('canvas', { hidden: true })));
    if (cv.width !== wpx || cv.height !== hpx || !this._ctx) { cv.width = wpx; cv.height = hpx; this._ctx = cv.getContext('2d'); }
    const ctx = this._ctx;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, wpx, hpx);
    ctx.drawImage(forge.canvas, sx, rect.y, sw, rect.h, 0, 0, wpx, hpx);
    cv.hidden = false; this._img.hidden = true;
  }
}
if (typeof customElements !== 'undefined' && !customElements.get('rank-badge')) customElements.define('rank-badge', RankBadgeElement);

// The badge of a rating. cls: extra classes ('pf-badge'). tip: put the rank in data-tip (the scoreboard's own
// tooltip) rather than title; false for neither (the element around it says the rank already). crest: the crest
// alone, no pill.
export function rankBadge(rating, { cls = '', tip = null, crest = false } = {}) {
  const el = document.createElement('rank-badge');
  el.className = `rank-badge rank-tint${cls ? ` ${cls}` : ''}`;
  if (crest) el.setAttribute('crest', '');
  el.setAttribute('role', 'img');
  el.rating = rating;
  el.setAttribute('aria-label', rankName(rating));
  if (tip !== false) el.setAttribute(tip ? 'data-tip' : 'title', rankTip(rating));
  return el;
}
// Swap an existing badge to another rating.
export function setRankBadge(el, rating) {
  el.rating = rating;
  el.setAttribute('aria-label', rankName(rating));
}

// A name with its rank badge beside it.
export function rankChip(name, rating, { cls = '', tip = false, extra = null, crest = false } = {}) {
  return h(`span.rank-chip${cls ? `.${cls}` : ''}`, { class: rankClass(rating), [tip ? 'data-tip' : 'title']: rankTip(rating) },
    rankBadge(rating, { tip: false, crest }), h('span.rank-chip-n', name), extra);
}
