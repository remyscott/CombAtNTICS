// The changelog pop-up (data: js/changelog.js). On reaching the shell a pilot is shown the entries newer than the
// last one they saw (just the newest, the first time they come); "What's new" in the sidebar shows them all.
//
//   showNewChanges()   the unseen entries, if any; marks them seen. Returns whether it opened
//   showChangelog()    every entry, newest first
import { h, store } from './dom.js';
import { sound } from '../sound.js';
import { CHANGELOG } from '../changelog.js';

const SEEN_KEY = 'combantics.changelog.seen';   // the id of the newest entry shown
const MAX_UNSEEN = 3;                           // a pilot back after a long time gets the latest few, not the history

const dateWord = (id) => {
  const d = new Date(`${id.slice(0, 10)}T12:00:00`);
  return Number.isNaN(+d) ? '' : d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
};

let closeOpen = null;

function open(entries, kicker) {
  closeOpen?.();
  if (!entries.length) return false;
  const before = document.activeElement;
  const doneBtn = h('button.btn', { type: 'button', onclick: () => { sound.play('click'); close(); } }, 'Nice');
  const closeBtn = h('button.pop-x', { type: 'button', 'aria-label': 'Close', onclick: () => close() }, '×');
  const titleId = 'cl-title';
  const box = h('div.dialog.cl', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    closeBtn,
    h('div.cl-scroll',
      entries.map((e, i) => h('section.cl-entry',
        h('p.lbl', i === 0 ? kicker : 'Earlier'),
        h('h2', i === 0 ? { id: titleId } : null, e.title),
        h('p.cl-date.dim', dateWord(e.id)),
        h('ul.cl-items', e.items.map(([head, text]) => h('li', h('b', head), h('span', text))))))),
    h('div.cl-foot', doneBtn));
  const scrim = h('div.scrim.cl-scrim', {
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') {   // focus stays in the dialog
        const keys = [closeBtn, doneBtn];
        const i = keys.indexOf(document.activeElement);
        if (e.shiftKey ? i <= 0 : i === keys.length - 1) { e.preventDefault(); keys[e.shiftKey ? keys.length - 1 : 0].focus(); }
      }
    },
    onpointerdown: (e) => { if (e.target === scrim) close(); },
  }, box);
  (document.getElementById('overlays') || document.body).append(scrim);
  doneBtn.focus({ preventScroll: true });
  store.set(SEEN_KEY, CHANGELOG[0].id);
  function close() {
    scrim.remove();
    closeOpen = null;
    if (before?.isConnected) before.focus?.({ preventScroll: true });
  }
  closeOpen = close;
  return true;
}

export function showNewChanges() {
  const seen = store.get(SEEN_KEY, null);
  const fresh = seen ? CHANGELOG.filter((e) => e.id > seen).slice(0, MAX_UNSEEN) : CHANGELOG.slice(0, 1);
  return open(fresh, fresh.length > 1 ? "What's new since you were here" : "What's new");
}

export function showChangelog() {
  return open(CHANGELOG, "What's new");
}
