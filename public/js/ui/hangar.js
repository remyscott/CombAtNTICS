// The hangar: a one-screen loadout picker with a live schematic, the controls for that build, and Drop in.
// The same element is the full-page hangar before a match and the Esc overlay during one (mode 'overlay').
// Everything is rendered from the CATALOG, so parts that are re-enabled later simply appear as more options.
import { h, clear } from './dom.js';
import { createPreview } from './preview.js';
import { sound } from '../sound.js';
import { keybinds } from '../keybinds.js';
import { shortKey, codesOf, firstKey, pairs } from './keyhints.js';

const NONE = { id: 'none', name: 'None', desc: 'No module.' };

// One row per choice. `none` rows offer an explicit empty option. Weapon 2 only shows when it can mean something.
const ROWS = [
  { key: 'body', label: 'Body', list: 'bodies', read: (l) => l.body, write: (l, v) => { l.body = v; } },
  { key: 'material', label: 'Material', list: 'materials', read: (l) => l.material, write: (l, v) => { l.material = v; } },
  { key: 'module', label: 'Module', list: 'modules', none: true, read: (l) => l.module, write: (l, v) => { l.module = v; } },
  { key: 'weapon0', label: 'Weapon', list: 'weapons', read: (l) => l.weapons[0], write: (l, v) => { l.weapons[0] = v; } },
  { key: 'weapon1', label: 'Weapon 2', list: 'weapons', none: true, second: true, read: (l) => l.weapons[1], write: (l, v) => { l.weapons[1] = v; } },
];

const ratio = (k, d) => (d > 0 ? (k / d).toFixed(2) : k > 0 ? k.toFixed(2) : '0.00');

// createHangar(root, { data, callbacks... }) -> controller
//   data: { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, randomLoadout } from /shared/parts/index.js
export function createHangar(root, {
  data,
  onChange, onDrop, onResume, onLeave, onSignOut, onCreateAccount, onSettings, onControls,
}) {
  const { CATALOG, normalizeLoadout, randomLoadout, DEFAULT_LOADOUT } = data;
  let loadout = normalizeLoadout(DEFAULT_LOADOUT);
  let user = null;
  let mode = 'full';
  let dropBusy = false;
  let wantSecond = false;   // the player opened the Weapon 2 row

  const entriesFor = (row) => [...(CATALOG[row.list] || []), ...(row.none ? [row.second ? { ...NONE, desc: 'No second weapon.' } : NONE] : [])];
  const entryFor = (row, id) => entriesFor(row).find((e) => e.id === id) || { id, name: id, desc: '' };
  // A second weapon is offered only when there is a choice to make; a saved build that has one always shows it.
  const secondAllowed = () => (CATALOG.weapons || []).length > 1;
  const secondShown = () => loadout.weapons[1] !== 'none' || (wantSecond && secondAllowed());

  // ---- top bar ----
  const acctName = h('strong.hg-acct-name');
  const acctNote = h('span.hg-acct-note');
  const createBtn = h('button.btn.btn-sm', { type: 'button', onclick: () => onCreateAccount?.() }, 'Create account');
  const settingsBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => onSettings?.(e.currentTarget) }, 'Settings');
  const signOutBtn = h('button.btn.btn-quiet.btn-sm.hg-signout', { type: 'button', onclick: () => onSignOut?.() }, 'Sign out');
  const top = h('header.hg-top',
    h('span.hg-logo', 'Combantics'),
    h('div.hg-acct', acctName, acctNote, createBtn, settingsBtn, signOutBtn),
  );

  // ---- loadout rows ----
  const rowEls = new Map();
  const rowsEl = h('div.hg-rows');
  for (const row of ROWS) {
    const opts = h('div.hg-opts', { role: 'radiogroup', 'aria-label': row.label, onkeydown: optKeys });
    const desc = h('p.hg-desc');
    const extra = h('span.hg-row-x');
    const el = h('div.hg-row', { 'data-row': row.key },
      h('div.hg-row-h', h('span.lbl', { id: `hg-l-${row.key}` }, row.label), extra),
      opts, desc);
    opts.setAttribute('aria-labelledby', `hg-l-${row.key}`);
    rowEls.set(row.key, { el, opts, desc, extra });
    rowsEl.append(el);
  }
  const addSecond = h('button.hg-link', { type: 'button', onclick: () => { wantSecond = true; render(); rowEls.get('weapon1').opts.querySelector('[aria-checked="true"]')?.focus(); } }, '+ Second weapon');
  rowEls.get('weapon0').extra.append(addSecond);

  const randomBtn = h('button.btn.btn-quiet.hg-random', { type: 'button', onclick: randomise }, 'Randomise');
  const saveStatus = h('p.hg-save', { role: 'status' });
  const notice = h('p.hg-notice', { hidden: true }, 'Changes apply when you respawn.');
  const dropErr = h('p.error', { role: 'alert', hidden: true });
  const dropBtn = h('button.btn.btn-hot.hg-drop', { type: 'button', onclick: drop }, 'Drop in');
  const leaveBtn = h('button.btn.btn-quiet.hg-leave', { type: 'button', hidden: true, onclick: () => onLeave?.() }, 'Leave match');
  const build = h('section.hg-build', { 'aria-label': 'Loadout' },
    rowsEl,
    dropErr,
    h('div.hg-actions', randomBtn, saveStatus, leaveBtn, dropBtn),
    notice,
  );

  // ---- schematic + controls ----
  const canvas = h('canvas.hg-canvas', { role: 'img', 'aria-label': 'Schematic of the selected build' });
  const keys = h('dl.hg-keys');
  const side = h('aside.hg-side',
    h('div.hg-canvas-wrap', canvas),
    h('section.hg-controls', { 'aria-label': 'Controls' },
      h('div.hg-row-h', h('p.lbl', 'Controls'), h('button.hg-link', { type: 'button', onclick: () => onControls?.() }, 'Edit')),
      keys),
  );

  clear(root).append(h('div.hg-frame', top, h('div.hg-main', build, side)));

  const preview = createPreview(canvas);

  // ---- rendering ----
  function descText(row, entry) {
    if (row.key === 'body' && entry.hp != null) return [h('b.num', `${entry.hp} HP`), ' · ', entry.desc || ''];
    return [entry.desc || ''];
  }

  function showDesc(row, entry) {
    const { desc } = rowEls.get(row.key);
    clear(desc).append(...descText(row, entry));
  }

  function renderRows(keepFocus) {
    const focusRow = keepFocus ? ROWS.find((r) => rowEls.get(r.key).opts.contains(document.activeElement)) : null;
    for (const row of ROWS) {
      const { el, opts } = rowEls.get(row.key);
      if (row.second) { el.hidden = !secondShown(); if (el.hidden) continue; }
      const current = row.read(loadout);
      clear(opts);
      for (const entry of entriesFor(row)) {
        const on = entry.id === current;
        opts.append(h('button.opt', {
          type: 'button', role: 'radio', 'aria-checked': String(on), tabIndex: on ? 0 : -1, 'data-id': entry.id,
          class: entry.id === 'none' ? 'is-none' : null,
          onclick: () => choose(row, entry.id),
          onpointerenter: () => showDesc(row, entry),
          onpointerleave: () => showDesc(row, entryFor(row, row.read(loadout))),
        }, entry.name));
      }
      showDesc(row, entryFor(row, current));
    }
    addSecond.hidden = !secondAllowed() || secondShown();
    if (focusRow) rowEls.get(focusRow.key).opts.querySelector('[aria-checked="true"]')?.focus();
  }

  // The controls that matter for this build, worded for it, from the live bindings.
  // Each line: [what, ...groups]; a group is a list of keycaps, groups are separated by "or".
  function renderKeys() {
    const body = (CATALOG.bodies || []).find((b) => b.id === loadout.body) || {};
    const keysOf = (id) => codesOf(id).map(shortKey);
    const move = ['up', 'left', 'down', 'right'].map(firstKey).filter(Boolean);
    const lines = [['Move', move]];
    if (!body.floats) lines.push(['Jump', keysOf('jump')]);
    const weapons = loadout.weapons.filter((w) => w !== 'none');
    if (weapons.includes('sword')) {
      lines.push(['Spin sword', ...pairs('spinCcw', 'spinCw')]);
      // Floating bodies brake the sword with the jump key too.
      lines.push(['Brake sword', ...keysOf('brake').map((k) => [k]), ...(body.floats ? keysOf('jump').map((k) => [k]) : [])]);
    }
    if (loadout.module !== 'none') lines.push([entryFor(ROWS[2], loadout.module).name, ...keysOf('dash').slice(0, 1).map((k) => [k])]);
    lines.push(['Chat · Scores · Menu', [firstKey('chat') || '—'], [firstKey('scoreboard') || '—'], ['Esc']]);
    clear(keys);
    for (const [what, ...groups] of lines) {
      const list = groups.filter((g) => g && g.length);
      const sep = what.startsWith('Chat') ? null : 'or';
      const dd = h('dd');
      list.forEach((g, i) => {
        if (i && sep) dd.append(h('span.or', sep));
        dd.append(...g.map((k) => h('kbd', k)));
      });
      if (!list.length) dd.append(h('span.or', 'unbound'));
      keys.append(h('div', h('dt', what), dd));
    }
  }
  keybinds.on(renderKeys);

  function renderAccount() {
    if (!user) return;
    acctName.textContent = user.name;
    createBtn.hidden = !user.guest;
    if (user.guest) {
      acctNote.textContent = 'Guest';
      acctNote.removeAttribute('title');
    } else {
      const s = user.stats || {};
      const k = s.kills || 0, d = s.deaths || 0;
      acctNote.textContent = `K/D ${ratio(k, d)}`;
      acctNote.title = `${k} kills, ${d} deaths, best streak ${s.bestStreak || 0}`;
    }
  }

  function render(keepFocus) {
    renderRows(keepFocus);
    renderKeys();
  }

  // ---- behaviour ----
  function optKeys(e) {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll('.opt')];
    const i = Math.max(0, items.indexOf(document.activeElement));
    const next = items[(i + delta + items.length) % items.length];
    next.focus();
    next.click();
  }

  function choose(row, id) {
    if (row.read(loadout) === id) return;
    const next = { ...loadout, weapons: [...loadout.weapons] };
    row.write(next, id);
    if (row.second && id === 'none') wantSecond = false;
    apply(next, true);
    sound.play('click');
  }

  function apply(next, keepFocus) {
    loadout = normalizeLoadout(next);
    render(keepFocus);
    preview.set(loadout);
    onChange?.(loadout);
  }

  function randomise() {
    sound.play('click');
    let next = randomLoadout();
    // With a small catalogue the dice often land on the same build; a few more throws make the button feel alive.
    for (let i = 0; i < 6 && JSON.stringify(next) === JSON.stringify(loadout); i++) next = randomLoadout();
    apply(next);
  }

  async function drop() {
    if (mode === 'overlay') { onResume?.(); return; }
    if (dropBusy) return;
    dropBusy = true;
    dropBtn.disabled = true;
    dropBtn.textContent = 'Dropping…';
    dropErr.hidden = true;
    try {
      await onDrop?.(loadout);
    } catch (e) {
      dropErr.textContent = e?.message || 'Could not start the match.';
      dropErr.hidden = false;
    } finally {
      dropBusy = false;
      dropBtn.disabled = false;
      dropBtn.textContent = mode === 'overlay' ? 'Return to battle' : 'Drop in';
    }
  }

  render();

  return {
    // mode 'full': the page before a match. mode 'overlay': opened with Esc during one.
    show({ mode: m = 'full' } = {}) {
      mode = m;
      const overlay = mode === 'overlay';
      root.hidden = false;
      root.classList.toggle('is-overlay', overlay);
      notice.hidden = !overlay;
      leaveBtn.hidden = !overlay;
      dropErr.hidden = true;
      dropBtn.textContent = overlay ? 'Return to battle' : 'Drop in';
      if (overlay) {
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
      } else {
        root.removeAttribute('role');
        root.removeAttribute('aria-modal');
      }
      preview.set(loadout);
      dropBtn.focus({ preventScroll: true });
    },
    hide() { root.hidden = true; },
    get visible() { return !root.hidden; },
    get mode() { return mode; },
    setUser(next) { user = next; renderAccount(); },
    // Replaces the loadout without telling onChange (used when the account's saved build arrives).
    setLoadout(next) { loadout = normalizeLoadout(next); wantSecond = false; render(); if (!root.hidden) preview.set(loadout); },
    getLoadout: () => loadout,
    setSaveStatus(text, bad = false) { saveStatus.textContent = text || ''; saveStatus.classList.toggle('is-bad', !!bad); },
    contains: (el) => root.contains(el),
  };
}
