// The Leaderboard page: every ranked pilot (bots too) in one table the width and height of the main area, the
// standings scrolling under a header that stays put. Place first and largest, then the pilot on their rank card, their
// rating, runs played, their best run's points per life and the build that run ended with.
//
//   createLeaderboard({ api, getUser, onProfile, onCopy }) -> { el, refresh(), markUser() }
//     api.ranks(limit, offset)  GET /api/ranks: { ranks: [{ place, name, rating, runs, bot, best, look }], total }
//                     look: { color, tag } an account's name in its colour and name style (ui/nametag.js), or null
//     getUser()       the signed-in pilot or null: their row is lit and, while it is off screen, pinned under the table
//     onProfile(row)  a row was picked (its name, or anywhere on it with a pointer): open that pilot's profile
//     onCopy(row)     copy that pilot's best-run build into the pilot's own (the build cell's button, the row menu)
//                     -> Promise<{ ok, text }>, the line shown at the foot of the board for a while
//     refresh()       fetch the whole board again (main.js: each time the page opens); the old rows stay until it lands
//     markUser()      the pilot changed: mark their row again
//
// The board is fetched in pages of PAGE (the API's most) one after another, drawn as soon as the first lands. Only the
// rows in view (and OVERSCAN either side) are in the document: every row is one fixed height (--lbd-row in
// css/boards.css), so spacer rows above and below stand in for the rest and the scrollbar is true. Sorting is by
// rating (the standings) or by best run; # is always the pilot's place in the standings.
import { h, clear } from './dom.js';
import { sound } from '../sound.js';
import { buildIcons } from './icons.js';
import { rankClass, rankBadge, rankTip } from './rankbadge.js';
import { contextMenu, copyText } from './contextmenu.js';
import { styledName } from './nametag.js';

const PAGE = 500;
const OVERSCAN = 8;
const COLS = 6;
const SORTS = { rating: 'Rating', best: 'Best run' };

const score = (n) => (Math.round(n * 100) / 100).toFixed(2);
// A best run's points per life (what the run is ranked by), or '–' for a run from before lives were kept.
const perLife = (b) => (b?.perLife != null ? score(b.perLife) : '–');

export function createLeaderboard({ api, getUser, onProfile, onCopy } = {}) {
  let all = [];               // every row, in standings order
  let order = [];             // indices into `all`, in the order shown
  let sort = 'rating';
  let loading = false, failed = null, token = 0;
  let first = -1, last = -1;  // the rows drawn: [first, last)
  let meIndex = -1;           // the pilot's row in `order`, or -1
  let frame = 0;
  const drawn = new Map();    // index in `order` -> <tr>, for the rows in the window

  // ---- the table ----
  const colgroup = () => h('colgroup', ['place', 'who', 'rating', 'runs', 'best', 'build'].map((c) => h(`col.lbd-c-${c}`)));
  const sortBtns = {};
  const sortTh = (key) => {
    sortBtns[key] = h('button.lbd-sort', { type: 'button', onclick: () => setSort(key) }, SORTS[key]);
    return h(`th.lbd-h-${key}`, { scope: 'col' }, sortBtns[key]);
  };
  const head = h('thead', h('tr',
    h('th.lbd-h-place', { scope: 'col' }, h('span', { 'aria-hidden': 'true' }, '#'), h('span.sr-only', 'Place')),
    h('th.lbd-h-who', { scope: 'col' }, 'Pilot'),
    sortTh('rating'),
    h('th.lbd-h-runs', { scope: 'col' }, 'Runs'),
    sortTh('best'),
    h('th.lbd-h-build', { scope: 'col' }, 'Build')));
  const padTop = h('tr.lbd-sp', { 'aria-hidden': 'true' }, h('td', { colSpan: COLS }));
  const padBottom = h('tr.lbd-sp', { 'aria-hidden': 'true' }, h('td', { colSpan: COLS }));
  const body = h('tbody');
  const table = h('table.lbd-t', colgroup(), head, body);
  const scroller = h('div.lbd-scroll', table);

  // Your row, pinned under the table while it is out of view; picking it scrolls to it.
  const pinBody = h('tbody');
  const pin = h('div.lbd-pin', { hidden: true }, h('table.lbd-t', { 'aria-label': 'Your place' }, colgroup(), pinBody));
  pin.addEventListener('click', (e) => { if (!e.target.closest('.lbd-name')) scrollToMe(); });

  const toast = h('p.lbd-toast', { role: 'status', hidden: true });
  const el = h('section.lbd', { 'aria-label': 'Standings' }, scroller, pin, toast);
  let toastTimer = 0;
  async function copyBuild(r) {
    let res;
    try { res = await onCopy?.(r); } catch (e) { res = { ok: false, text: `Could not copy that build: ${e.message || 'the server did not answer'}` }; }
    if (!res) return;
    sound.play(res.ok ? 'click' : 'deny');
    say(res.text, res.ok);
  }
  function say(text, ok) {
    toast.textContent = text;
    toast.classList.toggle('is-bad', !ok);
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4000);
  }

  // ---- rows ----
  const isMe = (r) => { const u = getUser?.(); return !!u && !u.guest && !r.bot && r.name === u.name; };
  function rowEl(r, { pinned = false } = {}) {
    const name = h('button.lbd-name', {
      type: 'button', class: rankClass(r.rating), title: rankTip(r.rating),
      onclick: (e) => { e.stopPropagation(); sound.play('click'); onProfile?.(r); },
    }, rankBadge(r.rating, { tip: false }), h('span.lbd-name-t', r.look ? styledName(r.name, r.look) : r.name));
    const place = pinned
      ? h('button.lbd-jump', { type: 'button', 'aria-label': `Your place, ${r.place}: scroll to your row`, onclick: (e) => { e.stopPropagation(); scrollToMe(); } }, String(r.place))
      : String(r.place);
    const tr = h(`tr.lbd-r${isMe(r) ? '.is-me' : ''}`,
      h('td.lbd-place.num', place),
      h('td.lbd-who', name, r.bot ? h('span.lbd-bot', 'bot') : null),
      h('td.lbd-rating.num', String(Math.round(r.rating))),
      h('td.lbd-runs.num', String(r.runs)),
      h('td.lbd-best.num', r.best ? { title: `Points per life · score ${score(r.best.score)} · ${r.best.kills} ${r.best.kills === 1 ? 'kill' : 'kills'}` } : null, r.best ? perLife(r.best) : ''),
      h('td.lbd-build', r.best?.loadout ? [
        buildIcons(r.best.loadout),
        onCopy ? h('button.lbd-copy', { type: 'button', title: 'Copy this build', 'aria-label': `Copy ${r.name}’s build`, onclick: (e) => { e.stopPropagation(); copyBuild(r); } }, 'Copy') : null,
      ] : null));
    if (!pinned) tr.addEventListener('click', () => { sound.play('click'); onProfile?.(r); });
    contextMenu(tr, () => rowMenu(r));
    return tr;
  }
  // A row's right-click menu: the pilot, your own row, the order.
  function rowMenu(r) {
    return [
      { label: isMe(r) ? 'Open your profile' : `Open ${r.name}’s profile`, run: () => { sound.play('click'); onProfile?.(r); } },
      { label: 'Copy pilot name', run: () => copyText(r.name) },
      onCopy && r.best?.loadout ? { label: 'Copy their build', run: () => copyBuild(r) } : null,
      meIndex >= 0 ? { label: 'Scroll to your row', hint: `#${all[order[meIndex]].place}`, run: () => scrollToMe() } : null,
      'sep',
      ...Object.entries(SORTS).map(([key, text]) => ({ label: `Sort by ${text.toLowerCase()}`, hint: key === sort ? 'now' : null, disabled: key === sort, run: () => setSort(key) })),
    ];
  }
  // A single message across the table: loading, empty, or what failed and the way to try again.
  function note(text, action = null) {
    drawn.clear();
    first = last = -1;
    clear(body).append(h('tr.lbd-note', h('td', { colSpan: COLS }, h('p', text), action)));
  }

  // ---- the window of drawn rows ----
  let rowPx = 0;
  function measure() {
    const v = getComputedStyle(scroller).getPropertyValue('--lbd-row').trim();
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const n = parseFloat(v) || 2.75;
    rowPx = v.endsWith('px') ? n : n * root;
  }
  function draw(force = false) {
    frame = 0;
    if (!order.length) {
      pin.hidden = true;
      if (loading) note('Loading the standings…');
      else if (failed) note(`Could not load the standings: ${failed}`, h('button.btn.btn-sm', { type: 'button', onclick: () => refresh() }, 'Try again'));
      else note('Nobody is ranked yet. A pilot is placed when their first run ends (dying at the top level ends a run).');
      return;
    }
    if (!rowPx || force) measure();
    const top = Math.max(0, scroller.scrollTop - head.offsetHeight);
    const view = Math.max(rowPx, scroller.clientHeight - head.offsetHeight);
    const seeFrom = Math.floor(top / rowPx), seeTo = Math.ceil((top + view) / rowPx);
    const from = Math.max(0, seeFrom - OVERSCAN), to = Math.min(order.length, seeTo + OVERSCAN);
    pin.hidden = meIndex < 0 || (meIndex >= seeFrom && meIndex < seeTo - 1);
    if (!force && from === first && to === last) return;
    // Rows that stay in the window are not moved (a focused name keeps its focus while the list scrolls under it).
    if (padTop.parentNode !== body) { body.replaceChildren(padTop, padBottom); drawn.clear(); }
    for (const [i, tr] of drawn) if (force || i < from || i >= to) { tr.remove(); drawn.delete(i); }
    let prev = padTop;
    for (let i = from; i < to; i++) {
      let tr = drawn.get(i);
      if (!tr) { tr = rowEl(all[order[i]]); drawn.set(i, tr); }
      if (prev.nextSibling !== tr) prev.after(tr);
      prev = tr;
    }
    padTop.firstChild.style.height = `${from * rowPx}px`;
    padBottom.firstChild.style.height = `${(order.length - to) * rowPx}px`;
    padTop.hidden = from === 0;
    padBottom.hidden = to === order.length;
    first = from; last = to;
  }
  const ask = () => { if (!frame) frame = requestAnimationFrame(() => draw()); };
  scroller.addEventListener('scroll', ask, { passive: true });
  // A new size redraws the window; a new row height (the phone layout) rebuilds it.
  new ResizeObserver(() => {
    if (!el.isConnected) return;
    const was = rowPx;
    measure();
    draw(rowPx !== was);
  }).observe(scroller);

  // ---- order, your row, the pin ----
  function reorder() {
    order = all.map((_, i) => i);
    if (sort === 'best') order.sort((a, b) => (all[b].best?.perLife ?? -1) - (all[a].best?.perLife ?? -1) || all[a].place - all[b].place);
    meIndex = order.findIndex((i) => isMe(all[i]));
    clear(pinBody);
    if (meIndex >= 0) pinBody.append(rowEl(all[order[meIndex]], { pinned: true }));
    for (const [key, btn] of Object.entries(sortBtns)) {
      btn.setAttribute('aria-pressed', String(key === sort));
      btn.parentElement.setAttribute('aria-sort', key === sort ? 'descending' : 'none');
    }
    draw(true);
  }
  function setSort(key) {
    if (key === sort) return;
    sound.play('click');
    sort = key;
    reorder();
    scroller.scrollTop = 0;
    draw();
  }
  function scrollToMe() {
    if (meIndex < 0) return;
    sound.play('click');
    if (!rowPx) measure();
    scroller.scrollTop = Math.max(0, meIndex * rowPx - (scroller.clientHeight - head.offsetHeight) / 2 + rowPx / 2);
    draw();
    drawn.get(meIndex)?.querySelector('.lbd-name')?.focus({ preventScroll: true });
  }

  // ---- data ----
  async function refresh() {
    const mine = ++token;
    loading = true; failed = null;
    if (!all.length) draw();
    const next = [];
    try {
      for (let offset = 0, total = Infinity; offset < total;) {
        const page = await api.ranks(PAGE, offset);
        if (mine !== token) return;
        const list = Array.isArray(page?.ranks) ? page.ranks : [];
        next.push(...list);
        total = Number.isFinite(page?.total) ? page.total : next.length;
        offset += list.length;
        if (!list.length) break;
        // The first page is drawn at once; the rest join as they land (the old board stays until the new one is whole).
        if (!all.length || offset >= total) { all = next.slice(); reorder(); }
      }
      all = next;
    } catch (e) {
      if (mine !== token) return;
      failed = e.message || 'the server did not answer';
      if (all.length) say(`These standings may be out of date: ${failed}`, false);   // (the last board stays up)
    }
    loading = false;
    reorder();
  }

  return { el, refresh, markUser: () => reorder() };
}
