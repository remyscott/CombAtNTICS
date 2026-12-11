// Keyboard and mouse -> the button bits the simulation understands.
// Keys are ignored while the player is typing, and everything is released when the window loses focus.
import { BTN } from '/shared/constants.js';

const KEYS = {
  KeyW: BTN.UP, ArrowUp: BTN.UP, KeyA: BTN.LEFT, ArrowLeft: BTN.LEFT, KeyS: BTN.DOWN, ArrowDown: BTN.DOWN,
  KeyD: BTN.RIGHT, ArrowRight: BTN.RIGHT, Space: BTN.JUMP, ShiftLeft: BTN.ABILITY, ShiftRight: BTN.ABILITY,
  KeyE: BTN.ABILITY,
};
const MOUSE = { 0: BTN.FIRE1, 2: BTN.FIRE2 };

const typing = () => {
  const el = document.activeElement;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

// target: the element the game is drawn in. Returns { buttons, mouseX, mouseY (client px), destroy() }.
export function captureInput(target) {
  const state = { buttons: 0, mouseX: innerWidth / 2 + 100, mouseY: innerHeight / 2 };
  const listeners = [];
  const listen = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); listeners.push([el, type, fn, opts]); };

  listen(window, 'keydown', (e) => {
    const bit = KEYS[e.code];
    if (!bit || typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    state.buttons |= bit;
    e.preventDefault();
  });
  listen(window, 'keyup', (e) => { const bit = KEYS[e.code]; if (bit) state.buttons &= ~bit; });
  listen(target, 'mousedown', (e) => {
    const bit = MOUSE[e.button];
    if (!bit) return;
    state.buttons |= bit;
    if (typing()) document.activeElement.blur();
    e.preventDefault();
  });
  listen(window, 'mouseup', (e) => { const bit = MOUSE[e.button]; if (bit) state.buttons &= ~bit; });
  listen(window, 'mousemove', (e) => { state.mouseX = e.clientX; state.mouseY = e.clientY; });
  listen(target, 'contextmenu', (e) => e.preventDefault());
  listen(window, 'blur', () => { state.buttons = 0; });
  listen(document, 'visibilitychange', () => { if (document.hidden) state.buttons = 0; });

  state.destroy = () => { for (const [el, type, fn, opts] of listeners) el.removeEventListener(type, fn, opts); };
  return state;
}
