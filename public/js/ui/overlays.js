// The settings popover and the modal dialogs (connection lost) that sit above every screen.
import { h, clear } from './dom.js';
import { sound } from '../sound.js';

// createSettings(layer, settings, { onControls }) -> { open(anchor), close(), toggle(anchor), isOpen }
export function createSettings(layer, settings, { onControls } = {}) {
  let el = null, anchor = null, offs = [];

  const pct = (v) => `${Math.round(v * 100)}`;

  function seg(key, options, label) {
    const buttons = options.map(([value, text]) => h('button', {
      type: 'button', 'aria-pressed': String(settings.get(key) === value),
      onclick: () => { settings.set(key, value); sound.play('click'); },
    }, text));
    offs.push(settings.on(key, (v) => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)))));
    return h('div.seg', { role: 'group', 'aria-label': label }, buttons);
  }

  function build() {
    const vol = settings.get('volume');
    const volNum = h('span.num', pct(vol));
    const range = h('input', {
      id: 'set-volume', type: 'range', min: '0', max: '100', step: '1', value: pct(vol),
      oninput: (e) => settings.set('volume', Number(e.target.value) / 100),
      onchange: () => sound.play('click'),
    });
    range.style.setProperty('--fill', `${pct(vol)}%`);
    offs.push(settings.on('volume', (v) => {
      volNum.textContent = pct(v);
      range.style.setProperty('--fill', `${pct(v)}%`);
      if (document.activeElement !== range) range.value = pct(v);
    }));
    const onOff = (key, label) => h('div.set-row.set-inline', h('span.set-l', label), seg(key, [[false, 'Off'], [true, 'On']], label));
    return h('div.popover', { role: 'dialog', 'aria-label': 'Settings', onkeydown: onKey },
      h('div.panel-h', h('span.lbl', 'Settings'),
        h('button.pop-x', { type: 'button', onclick: close, 'aria-label': 'Close settings' }, '×')),
      h('div.popover-b',
        h('label.set-row', { for: 'set-volume' }, h('span.set-l', 'Volume', volNum), range),
        h('div.set-row.set-inline', h('span.set-l', 'Graphics'), seg('quality', [['low', 'Low'], ['high', 'High']], 'Graphics quality')),
        onOff('showFps', 'Ping & FPS'),
        onOff('hitboxes', 'Hitboxes'),
        onControls ? h('div.set-row.set-inline', h('span.set-l', 'Controls'),
          h('button.btn.btn-sm', { type: 'button', onclick: () => { close(false); onControls(); } }, 'Edit keys')) : null,
      ),
    );
  }

  function onKey(e) {
    e.stopPropagation();   // nothing typed here should reach the game
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  }

  function outside(e) {
    if (el && !el.contains(e.target) && !(anchor && anchor.contains(e.target))) close(false);
  }

  function place() {
    if (!el) return;
    const r = anchor?.getBoundingClientRect();
    const w = el.offsetWidth, hgt = el.offsetHeight, pad = 8;
    let x = r ? r.right - w : (innerWidth - w) / 2;
    let y = r ? r.bottom + 6 : (innerHeight - hgt) / 2;
    if (r && r.left < innerWidth / 2) x = r.left;
    if (y + hgt > innerHeight - pad) y = Math.max(pad, (r ? r.top - hgt - 6 : pad));
    el.style.left = `${Math.max(pad, Math.min(innerWidth - w - pad, x))}px`;
    el.style.top = `${Math.max(pad, y)}px`;
  }

  function open(from) {
    if (el) close(false);
    anchor = from || null;
    el = build();
    layer.append(el);
    place();
    anchor?.setAttribute('aria-expanded', 'true');
    el.querySelector('input')?.focus();
    addEventListener('pointerdown', outside, true);
    addEventListener('resize', place);
  }

  function close(refocus = true) {
    if (!el) return;
    removeEventListener('pointerdown', outside, true);
    removeEventListener('resize', place);
    for (const off of offs) off();
    offs = [];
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
  };
}

// showDialog(layer, { title, label, body, actions: [{ text, hot, onClick }] }) -> close()
// A modal with a focus trap. The first hot action takes focus.
export function showDialog(layer, { title, label, body, actions }) {
  const before = document.activeElement;
  const buttons = actions.map((a) => h(`button.btn${a.hot ? '.btn-hot' : ''}`, {
    type: 'button',
    onclick: () => { sound.play('click'); a.onClick?.(); },
  }, a.text));
  const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
  const box = h('div.dialog', { role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('div.dialog-b',
      label ? h('p.lbl', label) : null,
      h('h2', { id: titleId }, title),
      body ? h('p.dialog-text', body) : null,
      h('div.row', buttons),
    ),
  );
  const scrim = h('div.scrim', {
    onkeydown: (e) => {
      e.stopPropagation();
      if (e.key !== 'Tab') return;
      const i = buttons.indexOf(document.activeElement);
      const next = buttons[(i + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length];
      e.preventDefault();
      next.focus();
    },
  }, box);
  layer.append(scrim);
  (buttons.find((_, i) => actions[i].hot) || buttons[0])?.focus();
  return function close() {
    scrim.remove();
    if (before?.isConnected) before.focus?.();
  };
}

export function clearLayer(layer) { clear(layer); }
