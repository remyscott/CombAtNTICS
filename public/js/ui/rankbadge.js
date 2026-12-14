// A rank as a badge: the chip of a pilot's rank, drawn beside their name wherever it is shown (scoreboard, boards,
// lobby, profile, the run report). The name itself is never skinned: the badge says the rank.
//
// The chip is a pill of the rank's metal with the rank's crest mounted on its middle; nothing is written on
// the chip: the crest shows the division (a rim, wings, a crest and gem) and the rank's name is the tooltip (and the
// label a screen reader hears). `crest` shows the crest alone, where there is no room for the pill.
//
// A badge is a <rank-badge> element. It shows the rank's flat drawing (shared/rankart.js) at once; when the rank
// forge is up (ui/rankforge.js: the chips as lit, moving metal, rendered by Phaser) it shows its chip's live picture
// instead, copied from the forge after every frame while the badge is on screen. The forge is fetched in idle time
// after the first badge appears; without WebGL the flat drawing stays.
// rankClass gives an element the rank's colours (--rank-ink, --rank-edge: css/ranks.css) for bars and accents.
import { rankOf } from '/shared/rank.js';
import { rankBadgeSVG } from '/shared/rankart.js';
import { h } from './dom.js';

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

// ---- the live chips ----
const MAX_PX = 288;                 // the most device px a badge's own canvas is tall (the forge draws a cell 144 tall)
let forge = null, forging = null, forgeOff = false;
const onScreen = new Set();         // badges in view
// The last picture painted of each chip (a badge's own canvas, by step and crop). A badge made after the forge is up
// (a scoreboard rebuilding its rows) starts from it, so it never shows the flat drawing for a frame or two first.
const lastPaint = new Map();
const seen = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
  for (const e of entries) { if (e.isIntersecting) onScreen.add(e.target); else onScreen.delete(e.target); }
  if (onScreen.size) { wantForge(); forge?.wake(); }
}) : null;

function wantForge() {
  if (forge || forging || forgeOff) return;
  forging = new Promise((go) => (window.requestIdleCallback || setTimeout)(go, { timeout: 1500 }))
    .then(() => import('./rankforge.js'))
    .then((m) => m.createForge())
    .then((f) => {
      forge = f;
      f.onFrame(paintAll);
      f.wake();
    })
    .catch((err) => { forgeOff = true; console.warn('rank chips: the flat badges stay (', err?.message || err, ')'); });
}

function paintAll() {
  if (!onScreen.size) { forge.sleep(); return; }
  for (const el of onScreen) el.paint();
}

class RankBadgeElement extends HTMLElement {
  constructor() {
    super();
    this._step = stepOf(null);
    this._img = null; this._cv = null; this._ctx = null; this._live = false;
  }
  // The rating this badge shows (null: unranked).
  set rating(v) {
    const s = stepOf(v);
    if (this._img && s.key === this._step.key) return;
    this._step = s;
    this._live = false;
    this._rating = v;
    this.className = this.className.replace(/\s*\brank-(?!badge)[a-z]+\b/g, '') + ` rank-${s.tier}`;
    if (this._img) { this._img.src = rankBadgeURL(v); this._img.hidden = false; }
    if (this._cv) this._cv.hidden = true;
    this.classList.remove('is-live');
    if (this._cv) this.borrow();
    forge?.wake();
  }
  get rating() { return this._rating ?? null; }
  connectedCallback() {
    if (!this._img) {
      this._img = h('img', { src: rankBadgeURL(this.rating), alt: '', draggable: 'false' });
      this._cv = h('canvas', { hidden: true });
      this.append(this._img, this._cv);
      this.borrow();
    }
    seen?.observe(this);
  }
  disconnectedCallback() { seen?.unobserve(this); onScreen.delete(this); }
  get paintKey() { return `${this._step.key}${this.hasAttribute('crest') ? ':crest' : ''}`; }
  // Start from the last picture any badge painted of this chip, until the forge's next frame.
  borrow() {
    const src = lastPaint.get(this.paintKey), cv = this._cv;
    if (!src || src === cv || !src.width) return;
    cv.width = src.width; cv.height = src.height;
    this._ctx = cv.getContext('2d');
    this._ctx.drawImage(src, 0, 0);
    this._live = true; cv.hidden = false; this._img.hidden = true; this.classList.add('is-live');
  }
  // Copy this badge's chip out of the forge's last frame.
  paint() {
    const rect = forge.cell(this._step.key, this._step.tier, this._step.division);
    if (!rect || !forge.ready(this._step.key)) return;
    const cssH = this.clientHeight;
    if (!cssH) return;
    // The crest alone is the middle of the cell (the crest's own 8 x 9 box).
    const sw = this.hasAttribute('crest') ? rect.h * 8 / 9 : rect.w, sx = rect.x + (rect.w - sw) / 2;
    const hpx = Math.min(MAX_PX, Math.max(8, Math.round(cssH * (window.devicePixelRatio || 1)))), wpx = Math.round(hpx * sw / rect.h);
    const cv = this._cv;
    if (cv.width !== wpx || cv.height !== hpx) { cv.width = wpx; cv.height = hpx; this._ctx = null; }
    const ctx = this._ctx || (this._ctx = cv.getContext('2d'));
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, wpx, hpx);
    ctx.drawImage(forge.canvas, sx, rect.y, sw, rect.h, 0, 0, wpx, hpx);
    lastPaint.set(this.paintKey, cv);
    if (!this._live) { this._live = true; cv.hidden = false; this._img.hidden = true; this.classList.add('is-live'); }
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
