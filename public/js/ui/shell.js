// The site shell: everything out of a match that is not the gate. A fixed sidebar down the left (the wordmark, the
// pages, and at its foot the pilot and Settings) and a main area with one page showing at a time.
//
//   createShell(root, { getUser, onNav, onProfile, onCreateAccount }) -> {
//     addPage(id, { label, content, width })   a page of the main area. No heading: the nav item says where you are.
//                     label names it for screen readers and the narrow top bar; width 'col' (one reading column),
//                     'page' (default, capped at --sh-page) or 'full' (the main area's width and height)
//     show(id)        the shell, at that page ('play', 'hangar', 'leaderboard', 'settings'); marks its nav item
//     hide()          no shell: the gate, a match
//     setUser(user)   the pilot chip (name on their rank card) and whether Create account shows
//     setCount(id, n) a count on a nav item (the Cosmetics rewards waiting to be claimed); 0 hides it
//     setLobby(name)  the game joined from Play, as a nav item of its own under Play (null: none). Like 'hangar' it has
//                     no page: it is the hangar, headed by that game
//     toggleRail(), closeDrawer(), page, visible, rail, main
//   }
//     onNav(id)             a nav item was picked. The shell does not change page by itself: main.js calls show().
//     onProfile()           the pilot chip: your profile (a dialog: ui/profile.js)
//     onNews()              "What's new" at the sidebar's foot: the changelog (a dialog: ui/changelog.js)
//   Settings, at the sidebar's foot, is a nav item like the rest: a page of the main area (main.js adds it).
//
// 'hangar' is a nav destination without a page of its own: #hangar sits beside the sidebar (css/shell.css places it
// from --sh-w / --sh-top) and the main area is hidden. While it shows the sidebar is an icon rail unless the pilot
// widened it there; on the other pages it is wide unless they narrowed it. Both choices are kept in localStorage.
// Under NARROW_PX the sidebar is a drawer, opened from a slim top bar.
// <body data-shell="wide|rail"> while the shell shows; nothing while it does not. Styles: css/shell.css.
// Each page shown is a step in the browser's history (the URL stays as it is), so Back and Forward move between pages
// as the nav would. While the shell is hidden (the gate, a match) they change nothing here.
import { h, clear, logo, store } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankBadge, setRankBadge, rankTip } from './rankbadge.js';
import { contextMenu, copyText } from './contextmenu.js';

const RAIL_KEY = 'combantics.shell.rail';                // the pages: narrowed to icons? (default: no)
const HANGAR_RAIL_KEY = 'combantics.shell.hangarRail';   // the hangar: narrowed to icons? (default: yes)
const NARROW_PX = 900;                                   // css/shell.css has the same number

// 24 x 24 line drawings, as ui/icons.js draws the parts.
const ICONS = {
  play: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 1v5 M12 18v5 M1 12h5 M18 12h5',
  hangar: 'M3 21V10l9-6 9 6v11 M7 21v-8h10v8 M7 16h10',
  lobby: 'M8 4a3 3 0 1 0 0 6a3 3 0 0 0 0-6z M16 6a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z M2 20c0-3.5 2.7-6 6-6s6 2.5 6 6 M14.5 14.2c3.6-.6 7.500 1.4 7.500 5.8',
  leaderboard: 'M4 21V11h5v10 M9.5 21V4h5v17 M15 21v-7h5v7 M2 21h20',
  builds: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M16.5 13v7 M13 16.5h7',
  chat: 'M4 5h16v11H9l-5 4z M8 9h8 M8 12h5',
  cosmetics: 'M12 2l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 15.5 6.6 18.5l1.2-6L3.3 8.3l6.1-.7z',
  settings: 'M4 7h9 M17 7h3 M13 4.500v5h4v-5z M4 17h3 M11 17h9 M7 14.500v5h4v-5z',
  news: 'M12 3l2.2 4.6 5 .7-3.6 3.5.9 5L12 14.4 7.5 16.8l.9-5L4.8 8.3l5-.7z M5 21h14',
  create: 'M9 3a4 4 0 1 0 0 8a4 4 0 0 0 0-8z M2 21c0-4 3-7 7-7s7 3 7 7 M19 5v6 M16 8h6',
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

// The pages, in one list: five items need no group names over them.
const NAV = [['play', 'Play'], ['lobby', 'Lobby'], ['hangar', 'Hangar'], ['cosmetics', 'Cosmetics'], ['leaderboard', 'Leaderboard'], ['builds', 'Builds'], ['chat', 'Chat']];

export function createShell(root, { getUser, onNav, onProfile, onCreateAccount, onNews } = {}) {
  const body = document.body;
  const narrowMq = matchMedia(`(max-width: ${NARROW_PX}px)`);
  const pages = new Map();     // id -> { el, label, width }
  const items = new Map();     // id -> { btn }
  let page = 'play';
  let railPages = !!store.get(RAIL_KEY, false);
  let railHangar = store.get(HANGAR_RAIL_KEY, true) !== false;
  let drawer = false;
  let drawerFrom = null;
  let restoring = false;       // show() called for a Back or Forward: the history step is already there

  // ---- sidebar ----
  // An item: icon + text. On the rail the text goes and the title names it.
  const item = (id, text, attrs = {}) => h('button.sh-item', { type: 'button', title: text, 'data-nav': id, ...attrs }, icon(id), h('span.sh-item-t', text));

  const navEl = h('nav.sh-nav', { 'aria-label': 'Pages' });
  const navList = h('ul.sh-group');
  for (const [id, text] of NAV) {
    const btn = item(id, text, { onclick: () => { sound.play('click'); pick(id); } });
    const li = h('li', btn);
    items.set(id, { btn, li });
    navList.append(li);
  }
  // The game joined: under Play, its name, shown only once there is one.
  items.get('lobby').btn.classList.add('sh-item-sub');
  items.get('lobby').li.hidden = true;
  const PAGELESS = new Set(['hangar', 'lobby']);   // nav destinations that are the hangar, not a page of the main area
  navEl.append(navList);

  const chipName = h('strong.sh-chip-n');
  const chipNote = h('span.sh-chip-r');
  const chipBadge = rankBadge(null, { tip: false });
  const chip = h('button.sh-chip', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => { closeDrawer(false); onProfile?.(); } }, chipBadge, chipName, chipNote);
  const settingsBtn = item('settings', 'Settings', { onclick: () => { sound.play('click'); pick('settings'); } });
  items.set('settings', { btn: settingsBtn, li: null });
  const createBtn = item('create', 'Create account', { class: 'sh-item-key', hidden: true, onclick: () => { closeDrawer(false); onCreateAccount?.(); } });
  const newsBtn = item('news', "What's new", { hidden: !onNews, 'aria-haspopup': 'dialog', onclick: () => { sound.play('click'); closeDrawer(false); onNews?.(); } });
  const foot = h('div.sh-foot', chip, h('ul.sh-group', h('li', createBtn), h('li', newsBtn), h('li', settingsBtn)));

  const railBtn = h('button.sh-rail-btn', { type: 'button', 'aria-controls': 'sh-side', onclick: () => { sound.play('click'); toggleRail(); } }, icon('collapse'));
  const brand = h('div.sh-brand', logo('span.sh-logo'), railBtn);
  const side = h('aside.sh-side', { id: 'sh-side', 'aria-label': 'Combantics' }, brand, navEl, foot);

  // ---- narrow screens: a top bar with the drawer's key, and a scrim behind the open drawer ----
  const menuBtn = h('button.sh-menu', { type: 'button', 'aria-label': 'Open the menu', 'aria-controls': 'sh-side', 'aria-expanded': 'false', onclick: () => (drawer ? closeDrawer() : openDrawer()) }, icon('menu'));
  const barTitle = h('span.sh-bar-t.lbl');
  const bar = h('header.sh-bar', menuBtn, logo('span.sh-logo'), barTitle);
  const scrim = h('div.sh-scrim', { hidden: true, onclick: () => closeDrawer() });

  // ---- main ----
  const main = h('main.sh-main', { id: 'sh-main', tabindex: '-1' });

  clear(root).append(bar, side, scrim, main);

  // ---- right-click menus: open a page, the pilot's own shortcuts, the sidebar's width ----
  const railItem = () => (narrowMq.matches ? null
    : { label: wantsRail() ? 'Widen the sidebar' : 'Narrow the sidebar to icons', run: () => { sound.play('click'); toggleRail(); } });
  for (const [id, text] of NAV) {
    contextMenu(items.get(id).btn, () => [
      { label: page === id && !root.hidden ? `On ${text}` : `Open ${text}`, disabled: page === id && !root.hidden, run: () => { sound.play('click'); pick(id); } },
      'sep', railItem()]);
  }
  contextMenu(chip, () => {
    const user = getUser?.();
    return [
      { label: 'Open your profile', run: () => { closeDrawer(false); onProfile?.(); } },
      user?.name ? { label: 'Copy your name', run: () => copyText(user.name) } : null,
      user?.guest ? { label: 'Create account', run: () => { closeDrawer(false); onCreateAccount?.(); } } : null,
      'sep',
      { label: 'Settings', run: () => pick('settings') }];
  });
  contextMenu(settingsBtn, () => [{ label: page === 'settings' && !root.hidden ? 'On Settings' : 'Open Settings', disabled: page === 'settings' && !root.hidden, run: () => pick('settings') }, 'sep', railItem()]);
  contextMenu(side, () => [railItem()]);

  // ---- rail / drawer ----
  const wantsRail = () => (PAGELESS.has(page) ? railHangar : railPages);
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
    // Open, the page behind the scrim is out of reach, so Tab stays in the drawer.
    main.inert = narrow && drawer;
    railBtn.setAttribute('aria-pressed', String(rail));
    railBtn.setAttribute('aria-label', rail ? 'Widen the sidebar' : 'Narrow the sidebar to icons');
    railBtn.title = rail ? 'Widen the sidebar' : 'Narrow the sidebar to icons';
    if (!root.hidden) body.dataset.shell = rail ? 'rail' : 'wide';
  }
  function toggleRail() {
    if (PAGELESS.has(page)) { railHangar = !railHangar; store.set(HANGAR_RAIL_KEY, railHangar); }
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
  addEventListener('popstate', (e) => {
    const id = e.state?.shellPage;
    if (!id || root.hidden || id === page) return;
    closeDrawer(false);
    restoring = true;
    try { onNav?.(id); } finally { restoring = false; }
  });
  const onMq = () => { if (!narrowMq.matches) drawer = false; apply(); };
  if (narrowMq.addEventListener) narrowMq.addEventListener('change', onMq); else narrowMq.addListener?.(onMq);

  function pick(id) {
    const wasDrawer = drawer;
    closeDrawer(false);
    onNav?.(id);
    // From the drawer the focus goes to the page that opened; from the sidebar it stays on the item.
    if (wasDrawer && page === id && !PAGELESS.has(id)) main.focus({ preventScroll: true });
  }

  // ---- pages ----
  function addPage(id, { label, content = null, width = 'page' } = {}) {
    const el = h(`section.sh-page.sh-page-${width}`, { hidden: true, 'data-page': id, 'aria-label': label }, h('h1.sr-only', label), content);
    pages.set(id, { el, label, width });
    main.append(el);
    return el;
  }

  function mark() {
    for (const [id, { btn }] of items) {
      if (id === page) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    }
    for (const [id, p] of pages) p.el.hidden = id !== page;
    main.hidden = !pages.has(page);
    barTitle.textContent = pages.get(page)?.label || (page === 'hangar' ? 'Hangar' : page === 'lobby' ? items.get('lobby').btn.title : '');
    root.dataset.page = page;
    root.dataset.width = pages.get(page)?.width || '';
  }

  function renderUser() {
    const user = getUser?.();
    if (!user) return;
    const rating = user.rank?.rating ?? null;
    chipName.textContent = user.name;
    chipNote.textContent = rating != null ? String(Math.round(rating)) : user.guest ? 'Guest' : 'Unranked';
    chip.className = `sh-chip ${rankClass(rating)}`;
    setRankBadge(chipBadge, rating);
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
      page = PAGELESS.has(id) || pages.has(id) ? id : 'play';
      root.hidden = false;
      mark();
      renderUser();
      apply();
      if (changed) main.scrollTop = 0;
      const at = history.state?.shellPage;
      if (at !== page) {
        const state = { ...(history.state || {}), shellPage: page };
        if (restoring || !at) history.replaceState(state, ''); else history.pushState(state, '');
      }
    },
    hide() {
      drawer = false;
      root.hidden = true;
      delete body.dataset.shell;
      apply();
    },
    setUser() { renderUser(); },
    setLobby(name) {
      const { btn, li } = items.get('lobby');
      li.hidden = !name;
      btn.querySelector('.sh-item-t').textContent = name || 'Lobby';
      btn.title = name || 'Lobby';
      if (!root.hidden) mark();
    },
    setCount(id, n) {
      const btn = items.get(id)?.btn;
      if (!btn) return;
      btn.querySelector('.sh-count')?.remove();
      const label = btn.querySelector('.sh-item-t')?.textContent || id;
      if (n > 0) {
        btn.append(h('span.sh-count.num', { 'aria-hidden': 'true' }, String(n)));
        btn.setAttribute('aria-label', `${label}, ${n} to claim`);
        btn.title = `${label}: ${n} to claim`;
      } else { btn.removeAttribute('aria-label'); btn.title = label; }
    },
    toggleRail,
    closeDrawer,
    main,
    get page() { return page; },
    get visible() { return !root.hidden; },
    get rail() { return root.classList.contains('is-rail'); },
  };
}
