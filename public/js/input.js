// Keyboard and mouse -> the button bits the simulation understands.
// Keys are ignored while the player is typing, and everything is released when the window loses focus.
// Which key does what comes from keybinds.js, so every binding is the player's to change.
// State is tracked per held code and the button bits recomputed from it, so rebinding mid-game never leaves a
// button stuck down.
// The game asks once a tick (take()), and several ticks may fall in one frame or none: a key struck and let go between
// two of them still counts as down for one, so a quick tap is never lost on a slow frame.
import { keybinds } from './keybinds.js';

const typing = () => {
  const el = document.activeElement;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

// target: the element the game is drawn in. Returns { buttons, take(), mouseX, mouseY (client px),
// destroy() }: `buttons` is what is down now, take() the same with whatever was tapped since it was last called.
export function captureInput(target) {
  const state = { buttons: 0, mouseX: innerWidth / 2 + 100, mouseY: innerHeight / 2 };
  const held = new Set();
  const recompute = () => { let b = 0; for (const code of held) b |= keybinds.bitsFor(code); state.buttons = b; };
  let tapped = 0;
  const press = (code) => { if (!held.has(code)) tapped |= keybinds.bitsFor(code); held.add(code); recompute(); };
  const release = (code) => { held.delete(code); recompute(); };
  const releaseAll = () => { held.clear(); state.buttons = tapped = 0; };
  const unbind = keybinds.on(recompute);
  const listeners = [];
  const listen = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); listeners.push([el, type, fn, opts]); };

  listen(window, 'keydown', (e) => {
    if (!keybinds.bitsFor(e.code) || typing() || e.ctrlKey || e.metaKey) return;
    press(e.code);
    e.preventDefault();
  });
  // Letting go is heard on the way down to whatever has the focus (capture): the chat box and the menus keep their keys
  // to themselves, and a key held as one opened, let go in it, would stay down.
  // (macOS sends no keyup for a key let go while Command is down: when Command itself goes, so does all that was held.)
  listen(window, 'keyup', (e) => { if (e.key === 'Meta') releaseAll(); else release(e.code); }, true);
  listen(target, 'mousedown', (e) => {
    if (typing()) document.activeElement.blur();
    const code = 'Mouse' + e.button;
    if (!keybinds.bitsFor(code)) return;
    press(code);
    e.preventDefault();
  });
  listen(window, 'mouseup', (e) => release('Mouse' + e.button), true);
  // Side buttons would otherwise navigate the page back/forward.
  listen(target, 'auxclick', (e) => e.preventDefault());
  listen(window, 'mousemove', (e) => { state.mouseX = e.clientX; state.mouseY = e.clientY; });
  listen(target, 'contextmenu', (e) => e.preventDefault());
  listen(window, 'blur', releaseAll);
  listen(document, 'visibilitychange', () => { if (document.hidden) releaseAll(); });

  state.take = () => { const b = state.buttons | tapped; tapped = 0; return b; };
  state.releaseAll = releaseAll;
  state.destroy = () => { unbind(); for (const [el, type, fn, opts] of listeners) el.removeEventListener(type, fn, opts); };
  return state;
}
