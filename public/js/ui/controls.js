// The controls editor: a modal table of every action and its binding slots (keybinds.js is the contract).
// Click a cell, then press a key or mouse button. Esc cancels the capture, Backspace / Delete clears the cell.
// A key may be on several actions and then does them all at once (the footer says which). Only the interface
// actions (chat, scoreboard, the cycle key) keep a key to themselves: binding one takes the key off its other uses,
// and that cell flashes. On/off choices (keybinds.options) are a row of their group with one switch. A group may carry a note under its heading (keybinds.groupNotes: the action keys).
import { h, clear } from './dom.js';
import { sound } from '../sound.js';
import { contextMenu } from './contextmenu.js';
import { DEFAULTS } from '../keybinds.js';

// createControls(layer, keybinds) -> { open(), close(), isOpen }
export function createControls(layer, keybinds) {
  let scrim = null, before = null, off = null;
  let capturing = null;          // { id, slot, cell } while waiting for a key
  let swallowClick = false;      // the mouse press that made a binding must not also click a cell
  const cells = new Map();       // `${id}:${slot}` -> button
  const switches = new Map();    // option id -> button
  let status = null;
  let lastBound = null;
  let boundAt = -Infinity;       // when the last binding was made

  const cellKey = (id, slot) => `${id}:${slot}`;

  function build() {
    cells.clear(); switches.clear();
    const groups = [];
    for (const a of keybinds.actions) {
      let g = groups.find((x) => x.name === a.group);
      if (!g) groups.push(g = { name: a.group, actions: [] });
      g.actions.push(a);
    }
    const body = h('tbody');
    for (const g of groups) {
      const note = keybinds.groupNotes?.[g.name];
      body.append(h('tr.ctl-group', h('th', { scope: 'rowgroup', colSpan: keybinds.slots + 1 }, g.name, note ? h('span.ctl-gnote', note) : null)));
      for (const a of g.actions) {
        const row = h('tr', h('th', { scope: 'row' }, a.label));
        for (let slot = 0; slot < keybinds.slots; slot++) {
          const cell = h('button.ctl-cell', {
            type: 'button', 'data-id': a.id, 'data-slot': String(slot),
            onclick: () => { if (!swallowClick) startCapture(a.id, slot); },
          });
          cells.set(cellKey(a.id, slot), cell);
          contextMenu(cell, () => cellMenu(a, slot));
          row.append(h('td', cell));
        }
        body.append(row);
      }
      for (const o of keybinds.options.filter((x) => x.group === g.name)) {
        const sw = h('button.ctl-cell.ctl-switch', {
          type: 'button',
          onclick: () => { if (swallowClick) return; cancelCapture(); keybinds.setOption(o.id, !keybinds.option(o.id)); sound.play('click'); },
        });
        switches.set(o.id, sw);
        body.append(h('tr', h('th', { scope: 'row' }, o.label), h('td', sw), h('td', { colSpan: keybinds.slots - 1 })));
      }
    }
    status = h('p.ctl-status', { role: 'status' });
    const box = h('div.dialog.ctl', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ctl-title' },
      h('div.panel-h', h('span.lbl', { id: 'ctl-title' }, 'Controls'),
        h('button.pop-x', { type: 'button', onclick: () => close(), 'aria-label': 'Close controls' }, '×')),
      h('div.ctl-scroll', h('table.ctl-table', body)),
      h('div.ctl-foot',
        h('p.ctl-note', 'Click a slot, then press a key or mouse button. Backspace clears it. Esc always opens the menu and can’t be bound.'),
        status,
        h('div.row',
          h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => { cancelCapture(); keybinds.reset(); sound.play('click'); say('Controls reset to defaults.'); } }, 'Reset to defaults'),
          h('button.btn.btn-sm', { type: 'button', onclick: () => close() }, 'Done')),
      ),
    );
    return h('div.scrim.ctl-scrim', {
      onkeydown: onKey, onkeyup: onKeyUp,
      onmousedown: onMouse, onmouseup: () => setTimeout(() => { swallowClick = false; }, 0),
      oncontextmenu: (e) => e.preventDefault(),
      onauxclick: (e) => e.preventDefault(),
    }, box);
  }

  // A slot's right-click menu. Not while a key is being waited for, nor just after a right-click was bound
  // (that press is a binding, not a request for the menu).
  function cellMenu(a, slot) {
    if (capturing || swallowClick || performance.now() - boundAt < 600) return null;
    const code = keybinds.get(a.id)[slot] || null;
    const def = DEFAULTS[a.id]?.[slot] ?? null;
    return [
      { label: code ? `Rebind ${keybinds.label(code)}…` : 'Bind a key…', run: () => startCapture(a.id, slot) },
      { label: 'Clear', disabled: !code, run: () => { keybinds.clear(a.id, slot); sound.play('click'); say(`“${a.label}” slot ${slot + 1} cleared.`); } },
      { label: def ? `Reset to ${keybinds.label(def)}` : 'Reset to default (none)', disabled: code === def,
        run: () => {
          if (def) { if (!keybinds.set(a.id, slot, def)) { sound.play('deny'); return; } } else keybinds.clear(a.id, slot);
          sound.play('click');
          say(`“${a.label}” slot ${slot + 1} reset.`);
        } },
    ];
  }

  function render() {
    for (const o of keybinds.options) {
      const sw = switches.get(o.id), on = keybinds.option(o.id);
      if (!sw) continue;
      sw.textContent = on ? 'On' : 'Off';
      sw.classList.toggle('is-on', on);
      sw.setAttribute('aria-pressed', String(on));
      sw.setAttribute('aria-label', o.label);
    }
    for (const a of keybinds.actions) {
      const codes = keybinds.get(a.id);
      for (let slot = 0; slot < keybinds.slots; slot++) {
        const cell = cells.get(cellKey(a.id, slot));
        if (!cell || (capturing && capturing.cell === cell)) continue;
        const code = codes[slot];
        cell.textContent = code ? keybinds.label(code) : '—';
        cell.classList.toggle('is-empty', !code);
        cell.setAttribute('aria-label', `${a.label}, slot ${slot + 1}: ${code ? keybinds.label(code) : 'unbound'}`);
      }
    }
  }

  function say(text) { if (status) status.textContent = text || ''; }

  function startCapture(id, slot) {
    cancelCapture();
    const cell = cells.get(cellKey(id, slot));
    capturing = { id, slot, cell };
    cell.classList.add('is-capturing');
    cell.textContent = 'Press a key…';
    say('');
  }

  function cancelCapture() {
    if (!capturing) return;
    capturing.cell.classList.remove('is-capturing');
    capturing = null;
    render();
  }

  function bind(code) {
    const { id, slot, cell } = capturing;
    const was = new Map(keybinds.actions.map((a) => [a.id, keybinds.get(a.id)]));
    capturing.cell.classList.remove('is-capturing');
    capturing = null;
    boundAt = performance.now();
    if (!keybinds.set(id, slot, code)) { render(); say(`${keybinds.label(code)} can’t be bound.`); sound.play('deny'); return; }
    sound.play('click');
    // Which other cell lost this code?
    let moved = null;
    for (const a of keybinds.actions) {
      was.get(a.id).forEach((c, s) => {
        if (c === code && !(a.id === id && s === slot) && keybinds.get(a.id)[s] !== code) moved = { action: a, slot: s };
      });
    }
    render();
    flash(cell);
    if (moved) {
      flash(cells.get(cellKey(moved.action.id, moved.slot)), true);
      say(`${keybinds.label(code)} moved from “${moved.action.label}”.`);
    } else {
      const also = keybinds.sharedWith(id, code);
      say(also.length ? `${keybinds.label(code)} also does “${also.map((x) => x.label).join('”, “')}”: one press does them all.` : '');
    }
    cell.focus();
  }

  function flash(cell, warn = false) {
    if (!cell) return;
    const cls = warn ? 'is-taken' : 'is-set';
    cell.classList.remove(cls);
    void cell.offsetWidth;
    cell.classList.add(cls);
    setTimeout(() => cell.classList.remove(cls), 1200);
  }

  function onKey(e) {
    e.stopPropagation();   // nothing pressed in here reaches the game or the page shortcuts
    if (capturing) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.key === 'Escape') { cancelCapture(); return; }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        const { id, slot, cell } = capturing;
        capturing.cell.classList.remove('is-capturing');
        capturing = null;
        keybinds.clear(id, slot);
        cell.focus();
        return;
      }
      lastBound = e.code;
      bind(e.code);
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') {
      // Keep focus inside the dialog.
      const items = [...scrim.querySelectorAll('button')];
      const i = items.indexOf(document.activeElement);
      e.preventDefault();
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
    }
  }

  // Space activates a focused button on keyup; after binding Space that must not start a new capture.
  function onKeyUp(e) {
    e.stopPropagation();
    if (e.code === lastBound) { e.preventDefault(); lastBound = null; }
  }

  // Keys pressed while focus is outside the dialog (a click on the backdrop) are still the editor's.
  function onWindowKey(e) {
    if (!scrim || scrim.contains(e.target) || e.target.closest?.('.ctx')) return;
    onKey(e);
  }

  function onMouse(e) {
    if (!capturing) return;
    // The dialog's own buttons (Done, Reset, close) end the capture instead of being bound.
    if (e.target.closest('.btn, .pop-x')) { cancelCapture(); return; }
    e.preventDefault();
    e.stopPropagation();
    swallowClick = true;
    bind('Mouse' + e.button);
  }

  function open() {
    if (scrim) return;
    before = document.activeElement;
    scrim = build();
    render();
    off = keybinds.on(render);
    layer.append(scrim);
    addEventListener('keydown', onWindowKey, true);
    cells.values().next().value?.focus();
  }

  function close() {
    if (!scrim) return;
    removeEventListener('keydown', onWindowKey, true);
    capturing = null;
    off?.(); off = null;
    scrim.remove();
    scrim = null;
    if (before?.isConnected && before.offsetParent) before.focus?.();
    before = null;
  }

  return { open, close, get isOpen() { return !!scrim; } };
}
