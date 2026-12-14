// The emote wheel: the Emote key (T) opens it round the mouse, one slice per emote the pilot owns. Point towards a
// slice and click it, release the key on it, or press its number; T again, Esc or a click in the middle closes it.
// The match's HUD (ui/hud.js) and the Cosmetics page's showcase (ui/cosmetics.js) each have one.
//
//   createEmoteWheel({ onPick(id), face(id) -> Node }) -> { el, open(ids, x, y, key), close(), isOpen() }
//     ids    the emotes to offer (shared/cosmetics.js EMOTES ids), in order: number keys pick the first nine
//     x, y   where to centre it, in page (client) pixels; kept on screen
//     key    the KeyboardEvent.code that opened it: let go of it over a slice, after a moment, to pick that slice
import { h, clear } from './dom.js';

const R = 74;            // px: from the centre to each slice's middle
const DEAD = 22;         // px: the middle, where pointing picks nothing
const HOLD_MS = 220;     // a key held longer than this picks on release (a tap leaves the wheel open)

// Where the mouse last was (the wheel opens there): kept from the start, as the key that opens it carries no position.
let mouse = { x: innerWidth / 2, y: innerHeight / 2 };
addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });
export const mousePos = () => mouse;

export function createEmoteWheel({ onPick, face }) {
  const el = h('div.ewheel', { role: 'menu', 'aria-label': 'Emotes', hidden: true });
  let ids = [], hot = -1, at = { x: 0, y: 0 }, openKey = null, openedAt = 0;
  const buttons = [];

  function setHot(i) {
    if (i === hot) return;
    hot = i;
    buttons.forEach((b, j) => b.classList.toggle('is-hot', j === i));
  }
  // Which slice the pointer points at (or -1 in the middle).
  function sliceAt(x, y) {
    const dx = x - at.x, dy = y - at.y;
    if (!ids.length || Math.hypot(dx, dy) < DEAD) return -1;
    const a = (Math.atan2(dy, dx) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);   // 0 at the top, clockwise
    return Math.round(a / ((Math.PI * 2) / ids.length)) % ids.length;
  }
  function pick(i) {
    const id = ids[i];
    close();
    if (id) onPick(id);
  }

  function open(list, x, y, key = null) {
    ids = [...list];
    clear(el);
    buttons.length = 0;
    hot = -1;
    const pad = R + 46;
    at = { x: Math.min(innerWidth - pad, Math.max(pad, x)), y: Math.min(innerHeight - pad, Math.max(pad, y)) };
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
    if (!ids.length) {
      el.append(h('p.ewheel-none', 'No emotes yet: earn them on the Cosmetics track.'));
    } else {
      ids.forEach((id, i) => {
        const a = (i / ids.length) * Math.PI * 2 - Math.PI / 2;
        const b = h('button.ewheel-slice', {
          type: 'button', role: 'menuitem', style: { transform: `translate(${Math.cos(a) * R}px, ${Math.sin(a) * R}px) translate(-50%, -50%)` },
          onclick: (e) => { e.stopPropagation(); pick(i); }, onpointerenter: () => setHot(i),
        }, face(id), i < 9 ? h('kbd', String(i + 1)) : null);
        buttons.push(b);
        el.append(b);
      });
    }
    if (ids.length) el.append(h('button.ewheel-hub', { type: 'button', 'aria-label': 'Close the emotes', onclick: (e) => { e.stopPropagation(); close(); } }));
    el.hidden = false;
    openKey = key;
    openedAt = performance.now();
    addEventListener('pointermove', onMove, true);
    addEventListener('keydown', onKey, true);
    addEventListener('keyup', onKeyUp, true);
  }

  function close() {
    if (el.hidden) return;
    el.hidden = true;
    openKey = null;
    removeEventListener('pointermove', onMove, true);
    removeEventListener('keydown', onKey, true);
    removeEventListener('keyup', onKeyUp, true);
  }

  function onMove(e) { setHot(sliceAt(e.clientX, e.clientY)); }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    const n = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (n && ids[+n[1] - 1]) { e.preventDefault(); e.stopImmediatePropagation(); pick(+n[1] - 1); return; }
    if (e.code === openKey && !e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); if (hot >= 0) pick(hot); else close(); }
  }
  function onKeyUp(e) {
    if (e.code !== openKey || performance.now() - openedAt < HOLD_MS) return;
    if (hot >= 0) { e.preventDefault(); pick(hot); }
  }

  return { el, open, close, isOpen: () => !el.hidden };
}
