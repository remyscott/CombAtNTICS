// Right-click menus for the site's controls. One menu at a time, hung at the pointer (or under the focused control when
// it was opened from the keyboard: the Menu key or Shift+F10), in #overlays above every popover.
//
//   contextMenu(el, items) -> detach()
//     items(e) -> [item | 'sep' | null] | null, built fresh at each opening, so a menu always says the current state.
//       null (or no items left) opens nothing and leaves the browser's own menu shut.
//     item: { label, run(), hint?, disabled?, danger?, confirm? }
//       hint     quiet text at the right (a key, a count)
//       confirm  the label the item takes after a first press; a second press runs it (a delete, say)
//   closeContextMenu()   shut whatever menu is open (a page is changing under it)
//   copyText(text)       the clipboard, quietly: false if the browser refused
//
// The innermost element with a menu wins: an item's menu is not also its row's. Text fields keep the browser's menu.
// Keys in the menu: arrows / Home / End move, Enter or Space picks, Escape or Tab shuts it and gives the focus back.
// Nothing typed while it is open reaches the game. Styles: css/base.css (.ctx).
import { h } from './dom.js';
import { sound } from '../sound.js';

let open = null;   // { el, from, onAway }

export function closeContextMenu(refocus = false) {
  if (!open) return;
  const { el, from, onAway } = open;
  open = null;
  removeEventListener('pointerdown', onAway, true);
  removeEventListener('blur', onAway);
  removeEventListener('resize', onAway);
  removeEventListener('scroll', onAway, true);
  el.remove();
  if (refocus && from?.isConnected && from.offsetParent) from.focus({ preventScroll: true });
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(String(text)); return true; } catch { return false; }
}

const typingIn = (t) => !!t?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

export function contextMenu(target, items) {
  const handler = (e) => {
    if (e.defaultPrevented || e.__ctxDone || typingIn(e.target)) return;
    e.__ctxDone = true;   // an outer element with its own menu leaves this one be
    const list = (items(e) || []).filter(Boolean);
    while (list[0] === 'sep') list.shift();
    while (list[list.length - 1] === 'sep') list.pop();
    if (!list.some((x) => x !== 'sep')) return;
    e.preventDefault();
    // From the keyboard the event has no pointer position worth using: hang the menu under the control.
    const fromKeys = e.button !== 2 && e.clientX === 0 && e.clientY === 0;
    const r = target.getBoundingClientRect();
    show(list, fromKeys ? { x: r.left, y: r.bottom + 2 } : { x: e.clientX, y: e.clientY }, target, fromKeys);
  };
  target.addEventListener('contextmenu', handler);
  return () => target.removeEventListener('contextmenu', handler);
}

function show(list, at, from, fromKeys) {
  closeContextMenu();
  const keys = [];
  const el = h('div.ctx', { role: 'menu', 'aria-orientation': 'vertical', tabindex: '-1' });
  for (const it of list) {
    if (it === 'sep') { el.append(h('div.ctx-sep', { role: 'separator' })); continue; }
    const text = h('span.ctx-t', it.label);
    const b = h(`button.ctx-i${it.danger ? '.is-danger' : ''}`, {
      type: 'button', role: 'menuitem', tabindex: '-1', disabled: !!it.disabled,
      'aria-disabled': it.disabled ? 'true' : null,
    }, text, it.hint ? h('span.ctx-h', it.hint) : null);
    let armed = false;
    b.addEventListener('click', () => {
      if (it.disabled) return;
      if (it.confirm && !armed) { armed = true; b.classList.add('is-armed'); text.textContent = it.confirm; sound.play('click'); return; }
      closeContextMenu(true);
      it.run?.();
    });
    b.addEventListener('pointermove', () => { if (!b.disabled && document.activeElement !== b) b.focus({ preventScroll: true }); });
    el.append(b);
    if (!it.disabled) keys.push(b);
  }

  el.addEventListener('keydown', (e) => {
    e.stopPropagation();   // nothing pressed here reaches the game or a dialog's own keys
    const i = keys.indexOf(document.activeElement);
    const move = { ArrowDown: i + 1, ArrowUp: i < 0 ? keys.length - 1 : i - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (move != null) { e.preventDefault(); keys[(move + keys.length) % keys.length]?.focus({ preventScroll: true }); return; }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeContextMenu(true); }
  });
  el.addEventListener('keyup', (e) => e.stopPropagation());
  el.addEventListener('contextmenu', (e) => e.preventDefault());

  const onAway = (e) => { if (e?.type === 'pointerdown' && el.contains(e.target)) return; closeContextMenu(); };
  open = { el, from, onAway };
  (document.getElementById('overlays') || document.body).append(el);

  // In the window, flipped up or left where it would run off it.
  const w = el.offsetWidth, hgt = el.offsetHeight, pad = 6;
  let x = at.x, y = at.y;
  if (x + w > innerWidth - pad) x = Math.max(pad, (fromKeys ? innerWidth : at.x) - w - (fromKeys ? pad : 0));
  if (y + hgt > innerHeight - pad) y = Math.max(pad, at.y - hgt);
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;

  // A pointer opening leaves the focus on the menu itself (no item lit); the keyboard lights the first item.
  (fromKeys ? keys[0] || el : el).focus({ preventScroll: true });
  // The same right-click that opened it must not shut it: listen from the next turn.
  setTimeout(() => {
    if (open?.el !== el) return;
    addEventListener('pointerdown', onAway, true);
    addEventListener('blur', onAway);
    addEventListener('resize', onAway);
    addEventListener('scroll', onAway, true);
  }, 0);
}
