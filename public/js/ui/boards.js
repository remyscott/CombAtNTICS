// The in-match boards: the best complete runs by points per life (at most two per pilot; the server keeps it so) and the top of the rank
// board (bots included; pick a pilot there to see their profile), in a popover hung from the in-match hangar's top
// bar. The Leaderboard page, with everyone on it, is ui/leaderboard.js.
//
//   createBoards({ getUser, onProfile }) -> { el, setRuns(list), setRanks(list), refresh(), show(which), board }
//     setRuns:  [{ name, score, perLife, lives, kills, bot }], best first.   setRanks: [{ name, rating, runs, bot }], highest first.
//     getUser(): the signed-in pilot or null (their own rows are marked). onProfile(row): a rank row was picked.
//   createBoardsPopover(layer, { getUser, onProfile }) -> { open(anchor), close(), toggle(anchor), isOpen,
//                                                          setRuns, setRanks, boards }
// Styles: css/boards.css.
import { h, clear } from './dom.js';
import { sound } from '../sound.js';
import { rankClass, rankBadge, rankName } from './rankbadge.js';
import { contextMenu, copyText } from './contextmenu.js';

const BOARDS = [['runs', 'Best runs'], ['ranks', 'Ranks']];

export function createBoards({ getUser, onProfile } = {}) {
  let board = 'runs', runs = [], ranks = [];
  const list = h('ol.bd-l');
  const btns = BOARDS.map(([v, text]) => h('button', {
    type: 'button', 'aria-pressed': String(v === board), onclick: () => { sound.play('click'); show(v); },
  }, text));
  const el = h('section.bd', { 'aria-label': 'Boards' },
    h('div.bd-top', h('div.seg', { role: 'group', 'aria-label': 'Board' }, btns)), list);

  const mine = (r) => { const u = getUser?.(); return !!u && !r.bot && r.name === u.name; };
  const who = (r) => h('span.bd-n', r.name, r.bot ? h('span.bd-bot', 'bot') : null);

  function render() {
    clear(list);
    BOARDS.forEach(([v], i) => btns[i].setAttribute('aria-pressed', String(v === board)));
    if (board === 'ranks') {
      if (!ranks.length) { list.append(h('li.bd-empty', 'Nobody is ranked yet. Finish a run to be placed.')); return; }
      ranks.forEach((r, i) => {
        const b = h('button.bd-b', { type: 'button', class: rankClass(r.rating),
          title: `${rankName(r.rating)} · ${r.runs} ${r.runs === 1 ? 'run' : 'runs'}${r.bot ? ' · bot' : ''}`, onclick: () => onProfile?.(r) },
        h('span.bd-r.num', String(i + 1)), rankBadge(r.rating, { tip: false }), who(r), h('span.bd-s.num', String(Math.round(r.rating))));
        contextMenu(b, () => [
          { label: mine(r) ? 'Open your profile' : `Open ${r.name}’s profile`, run: () => onProfile?.(r) },
          { label: 'Copy pilot name', run: () => copyText(r.name) }]);
        list.append(h(`li.is-rank${mine(r) ? '.is-me' : ''}`, b));
      });
      return;
    }
    if (!runs.length) { list.append(h('li.bd-empty', 'No runs yet. Play a life at every level, from the first to the last, to post one.')); return; }
    runs.forEach((r, i) => list.append(h(`li${mine(r) ? '.is-me' : ''}`,
      { title: `${(r.perLife ?? 0).toFixed(2)} points per life · ${r.score} over ${r.lives} ${r.lives === 1 ? 'life' : 'lives'} · ${r.kills} ${r.kills === 1 ? 'kill' : 'kills'}${r.bot ? ' · bot' : ''}` },
      h('span.bd-r.num', String(i + 1)), who(r), h('span.bd-s.num', (r.perLife ?? 0).toFixed(2)))));   // no rank badge: runs carry no rating
  }
  function show(which) { board = which === 'ranks' ? 'ranks' : 'runs'; render(); }
  render();

  return {
    el,
    setRuns(next) { runs = Array.isArray(next) ? next : []; render(); },
    setRanks(next) { ranks = Array.isArray(next) ? next : []; render(); },
    refresh: render,   // the pilot changed: mark their rows again
    show,
    get board() { return board; },
  };
}

export function createBoardsPopover(layer, opts = {}) {
  const boards = createBoards({ ...opts, onProfile: (r) => { close(false); opts.onProfile?.(r); } });
  let el = null, anchor = null;

  function onKey(e) {
    e.stopPropagation();   // nothing typed here should reach the game
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }
  function outside(e) {
    if (el && !el.contains(e.target) && !e.target.closest?.('.ctx') && !(anchor && anchor.contains(e.target))) close(false);
  }
  function place() {
    if (!el) return;
    const r = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
    const w = el.offsetWidth, hgt = el.offsetHeight, pad = 8;
    let x = r ? r.right - w : (innerWidth - w) / 2;
    const y = r ? r.bottom + 6 : (innerHeight - hgt) / 2;
    if (r && r.left < innerWidth / 2) x = r.left;
    el.style.left = `${Math.max(pad, Math.min(innerWidth - w - pad, x))}px`;
    el.style.top = `${Math.max(pad, Math.min(innerHeight - hgt - pad, y))}px`;
  }
  function open(from) {
    if (el) close(false);
    anchor = from || null;
    boards.refresh();
    const x = h('button.pop-x', { type: 'button', onclick: () => close(), 'aria-label': 'Close leaderboard' }, '×');
    el = h('div.popover.bd-pop', { role: 'dialog', 'aria-label': 'Leaderboard', onkeydown: onKey }, x, h('div.bd-pop-b', boards.el));
    layer.append(el);
    place();
    anchor?.setAttribute('aria-expanded', 'true');
    x.focus();
    addEventListener('pointerdown', outside, true);
    addEventListener('resize', place);
  }
  function close(refocus = true) {
    if (!el) return;
    removeEventListener('pointerdown', outside, true);
    removeEventListener('resize', place);
    boards.el.remove();   // kept for the next opening
    el.remove();
    el = null;
    anchor?.setAttribute('aria-expanded', 'false');
    if (refocus && anchor?.isConnected && anchor.offsetParent) anchor.focus();
    anchor = null;
  }

  return {
    open, close,
    toggle(from) { if (el && anchor === from) close(); else open(from); },
    get isOpen() { return !!el; },
    setRuns(list) { boards.setRuns(list); place(); },
    setRanks(list) { boards.setRanks(list); place(); },
    boards,
  };
}
