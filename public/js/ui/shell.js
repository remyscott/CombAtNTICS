// The site shell: everything out of a match that is not the gate. A fixed sidebar down the left (the wordmark, the
// pages, and at its foot the pilot and their account keys) and a main area with one page showing at a time.
//
//   createShell(root, { getUser, onNav, onProfile, onSettings, onCreateAccount, onSignOut }) -> {
//     addPage(id, { title, hint, content, narrow })   a page of the main area: a title, a line under it, its content
//     show(id)        the shell, at that page ('play', 'hangar', 'leaderboard', 'events'); marks its nav item
//     hide()          no shell: the gate, a match
//     setUser(user)   the pilot chip (name on their rank card) and whether Create account shows
//     setBadge(id, text)   a small lit tag on a nav item ('' or null to clear): Events while one is live
//     toggleRail(), closeDrawer(), page, visible, rail, main
//   }
//     onNav(id)             a nav item was picked. The shell does not change page by itself: main.js calls show().
//     onProfile()           the Profile item and the pilot chip (the profile is a dialog: ui/profile.js)
//     onSettings(anchor)    the Settings key (a popover hung from it: ui/overlays.js)
//
// 'hangar' is a nav destination without a page of its own: #hangar sits beside the sidebar (css/shell.css places it
// from --sh-w / --sh-top) and the main area is hidden. While it shows the sidebar is an icon rail unless the pilot
// widened it there; on the other pages it is wide unless they narrowed it. Both choices are kept in localStorage.
// Under NARROW_PX the sidebar is a drawer, opened from a slim top bar.
// <body data-shell="wide|rail"> while the shell shows; nothing while it does not. Styles: css/shell.css.
import { h, clear, logo, store } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankStyle, rankTip } from './rankbadge.js';

const RAIL_KEY = 'combantics.shell.rail';                // the pages: narrowed to icons? (default: no)
const HANGAR_RAIL_KEY = 'combantics.shell.hangarRail';   // the hangar: narrowed to icons? (default: yes)
const NARROW_PX = 900;                                   // css/shell.css has the same number

// 24 x 24 line drawings, as ui/icons.js draws the parts.
const ICONS = {
  play: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 1v5 M12 18v5 M1 12h5 M18 12h5',
  hangar: 'M3 21V10l9-6 9 6v11 M7 21v-8h10v8 M7 16h10',
  leaderboard: 'M4 21V11h5v10 M9.5 21V4h5v17 M15 21v-7h5v7 M2 21h20',
  events: 'M4 5h16v16H4z M4 10h16 M8 2.500v4 M16 2.500v4 M12 13v3l2 1.500',
  profile: 'M12 3a4 4 0 1 0 0 8a4 4 0 0 0 0-8z M4 21c0-4 3.500-7 8-7s8 3 8 7',
  settings: 'M4 7h9 M17 7h3 M13 4.500v5h4v-5z M4 17h3 M11 17h9 M7 14.500v5h4v-5z',
  create: 'M9 3a4 4 0 1 0 0 8a4 4 0 0 0 0-8z M2 21c0-4 3-7 7-7s7 3 7 7 M19 5v6 M16 8h6',
  signout: 'M10 4H4v16h6 M9 12h12 M17 8l4 4-4 4',
  collapse: 'M14 6l-6 6 6 6',
  menu: 'M4 7h16 M4 12h16 M4 17h16',
};
const SVG = 'http://www.w3.org/2000/svg';
function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'sh-ic');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', ICONS[name] || '');
  svg.append(path);
  return svg;
}

const NAV = [
  ['Arena', [['play', 'Play'], ['hangar', 'Hangar']]],
  ['Standings', [['leaderboard', 'Leaderboard'], ['events', 'Events']]],
  ['Pilot', [['profile', 'Profile']]],
];

export function createShell(root, { getUser, onNav, onProfile, onSettings, onCreateAccount, onSignOut } = {}) {
  const body = document.body;
  const narrowMq = matchMedia(`(max-width: ${NARROW_PX}px)`);
  const pages = new Map();     // id -> { el }
  const items = new Map();     // id -> { btn, badge }
  let page = 'play';
  let railPages = !!store.get(RAIL_KEY, false);
  let railHangar = store.get(HANGAR_RAIL_KEY, true) !== false;
  let drawer = false;
  let drawerFrom = null;

  // ---- sidebar ----
  // An item: icon + text. On the rail the text goes and the title names it.
  const item = (id, text, attrs = {}) => h('button.sh-item', { type: 'button', title: text, 'data-nav': id, ...attrs }, icon(id), h('span.sh-item-t', text));

  const navEl = h('nav.sh-nav', { 'aria-label': 'Pages' });
  for (const [label, list] of NAV) {
    const ul = h('ul.sh-group');
    for (const [id, text] of list) {
      const badge = h('span.sh-badge', { hidden: true });
      const isDialog = id === 'profile';
      const btn = item(id, text, {
        'aria-haspopup': isDialog ? 'dialog' : null,
        onclick: () => { sound.play('click'); if (isDialog) { closeDrawer(false); onProfile?.(); } else pick(id); },
      });
      btn.append(badge);
      items.set(id, { btn, badge });
      ul.append(h('li', btn));
    }
    navEl.append(h('p.sh-label.lbl', label), ul);
  }

  const chipName = h('strong.sh-chip-n');
  const chipNote = h('span.sh-chip-r');
  const chip = h('button.sh-chip', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => { closeDrawer(false); onProfile?.(); } }, chipName, chipNote);
  const settingsBtn = item('settings', 'Settings', { 'aria-haspopup': 'dialog', onclick: (e) => onSettings?.(e.currentTarget) });
  const createBtn = item('create', 'Create account', { class: 'sh-item-key', hidden: true, onclick: () => { closeDrawer(false); onCreateAccount?.(); } });
  const signOutBtn = item('signout', 'Sign out', { onclick: () => { closeDrawer(false); onSignOut?.(); } });
  const foot = h('div.sh-foot', chip, h('ul.sh-group', h('li', createBtn), h('li', settingsBtn), h('li', signOutBtn)));

  const railBtn = h('button.sh-rail-btn', { type: 'button', 'aria-controls': 'sh-side', onclick: () => { sound.play('click'); toggleRail(); } }, icon('collapse'));
  const brand = h('div.sh-brand.strap', logo('span.sh-logo'), railBtn);
  const side = h('aside.sh-side.plate-bare', { id: 'sh-side', 'aria-label': 'Combantics' }, brand, navEl, foot);

  // ---- narrow screens: a top bar with the drawer's key, and a scrim behind the open drawer ----
  const menuBtn = h('button.sh-menu', { type: 'button', 'aria-label': 'Open the menu', 'aria-controls': 'sh-side', 'aria-expanded': 'false', onclick: () => (drawer ? closeDrawer() : openDrawer()) }, icon('menu'));
  const barTitle = h('span.sh-bar-t.lbl');
  const bar = h('header.sh-bar.strap', menuBtn, logo('span.sh-logo'), barTitle);
  const scrim = h('div.sh-scrim', { hidden: true, onclick: () => closeDrawer() });

  // ---- main ----
  const main = h('main.sh-main', { id: 'sh-main', tabindex: '-1' });

  clear(root).append(bar, side, scrim, main);

  // ---- rail / drawer ----
  const wantsRail = () => (page === 'hangar' ? railHangar : railPages);
  function apply() {
    const narrow = narrowMq.matches;
    const rail = !narrow && wantsRail();
    root.classList.toggle('is-rail', rail);
    root.classList.toggle('is-drawer', narrow);
    root.classList.toggle('is-open', narrow && drawer);
    scrim.hidden = !(narrow && drawer);
    menuBtn.setAttribute('aria-expanded', String(narrow && drawer));
    // Closed, the drawer is out of the tab order and out of the accessibility tree.
    side.inert = narrow && !drawer;
    railBtn.setAttribute('aria-pressed', String(rail));
    railBtn.setAttribute('aria-label', rail ? 'Widen the sidebar' : 'Narrow the sidebar to icons');
    railBtn.title = rail ? 'Widen the sidebar' : 'Narrow the sidebar to icons';
    if (!root.hidden) body.dataset.shell = rail ? 'rail' : 'wide';
  }
  function toggleRail() {
    if (page === 'hangar') { railHangar = !railHangar; store.set(HANGAR_RAIL_KEY, railHangar); }
    else { railPages = !railPages; store.set(RAIL_KEY, railPages); }
    apply();
  }
  function openDrawer() {
    if (!narrowMq.matches || drawer) return;
    drawer = true;
    drawerFrom = document.activeElement;
    apply();
    (items.get(page)?.btn || items.get('play').btn).focus({ preventScroll: true });
  }
  function closeDrawer(refocus = true) {
    if (!drawer) return;
    drawer = false;
    apply();
    if (refocus && narrowMq.matches) (drawerFrom?.isConnected ? drawerFrom : menuBtn).focus({ preventScroll: true });
    drawerFrom = null;
  }
  side.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer) { e.preventDefault(); e.stopPropagation(); closeDrawer(); } });
  const onMq = () => { if (!narrowMq.matches) drawer = false; apply(); };
  if (narrowMq.addEventListener) narrowMq.addEventListener('change', onMq); else narrowMq.addListener?.(onMq);

  function pick(id) {
    const wasDrawer = drawer;
    closeDrawer(false);
    onNav?.(id);
    // From the drawer the focus goes to the page that opened; from the sidebar it stays on the item.
    if (wasDrawer && page === id && id !== 'hangar') main.focus({ preventScroll: true });
  }

  // ---- pages ----
  function addPage(id, { title, hint = '', content = null, narrow = false } = {}) {
    const el = h(`section.sh-page${narrow ? '.sh-page-narrow' : ''}`, { hidden: true, 'data-page': id, 'aria-labelledby': `sh-h-${id}` },
      h('header.sh-page-h', h('h1.sh-title.stencil', { id: `sh-h-${id}` }, title), hint ? h('p.sh-hint', hint) : null),
      h('div.sh-page-b', content));
    pages.set(id, { el, title });
    main.append(el);
    return el;
  }

  function mark() {
    for (const [id, { btn }] of items) {
      if (id === page) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    }
    for (const [id, p] of pages) p.el.hidden = id !== page;
    main.hidden = !pages.has(page);
    barTitle.textContent = pages.get(page)?.title || (page === 'hangar' ? 'Hangar' : '');
    root.dataset.page = page;
  }

  function renderUser() {
    const user = getUser?.();
    if (!user) return;
    const rating = user.rank?.rating ?? null;
    chipName.textContent = user.name;
    chipNote.textContent = rating != null ? String(Math.round(rating)) : user.guest ? 'Guest' : 'Unranked';
    chip.className = `sh-chip ${rankClass(rating)}`;
    chip.setAttribute('style', rankStyle(user.name));
    chip.title = `${user.name}: ${rankTip(rating)}. Open your profile.`;
    chip.setAttribute('aria-label', `${user.name}, ${rankTip(rating)}. Open your profile`);
    createBtn.hidden = !user.guest;
  }

  mark();
  apply();

  return {
    addPage,
    show(id = 'play') {
      const changed = id !== page || root.hidden;
      page = id === 'hangar' || pages.has(id) ? id : 'play';
      root.hidden = false;
      mark();
      renderUser();
      apply();
      if (changed) main.scrollTop = 0;
    },
    hide() {
      drawer = false;
      root.hidden = true;
      delete body.dataset.shell;
      apply();
    },
    setUser() { renderUser(); },
    setBadge(id, text) {
      const it = items.get(id);
      if (!it) return;
      it.badge.textContent = text || '';
      it.badge.hidden = !text;
    },
    toggleRail,
    closeDrawer,
    main,
    get page() { return page; },
    get visible() { return !root.hidden; },
    get rail() { return root.classList.contains('is-rail'); },
  };
}
