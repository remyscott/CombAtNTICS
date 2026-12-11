// The hangar: loadout editor, schematic preview, account strip, leaderboard and the Drop in button.
// The same element is the full-page hangar before a match and the Esc overlay during one (mode 'overlay').
import { h, clear } from './dom.js';
import { createPreview } from './preview.js';
import { sound } from '../sound.js';

// The five things a loadout chooses. `list` names the CATALOG array; `none` slots may be left empty.
const SLOTS = [
  { key: 'body', label: 'Body', list: 'bodies', read: (l) => l.body, write: (l, v) => { l.body = v; } },
  { key: 'material', label: 'Material', list: 'materials', read: (l) => l.material, write: (l, v) => { l.material = v; } },
  { key: 'module', label: 'Module', hint: 'Shift', list: 'modules', none: true, read: (l) => l.module, write: (l, v) => { l.module = v; } },
  { key: 'weapon0', label: 'Weapon 1', hint: 'LMB', list: 'weapons', read: (l) => l.weapons[0], write: (l, v) => { l.weapons[0] = v; } },
  { key: 'weapon1', label: 'Weapon 2', hint: 'RMB', list: 'weapons', none: true, read: (l) => l.weapons[1], write: (l, v) => { l.weapons[1] = v; } },
];
const NONE = { id: 'none', name: 'None', desc: 'Leave this slot empty.', stats: {} };

const CONTROLS = [
  [['W', 'A', 'S', 'D'], 'Move'],
  [['Space'], 'Jump'],
  [['Mouse'], 'Aim'],
  [['LMB'], 'Weapon 1'],
  [['RMB'], 'Weapon 2'],
  [['Shift'], 'Module'],
  [['Enter'], 'Chat'],
  [['Tab'], 'Scoreboard (hold)'],
  [['Esc'], 'Hangar / menu'],
];

const bucket = (value, edges) => 1 + edges.filter((edge) => value >= edge).length;

// Materials carry physics numbers rather than 1..5 bars, so the bars are derived from them.
function materialStats(m) {
  if (!m) return {};
  const taken = Object.values(m.taken || {});
  const mean = taken.length ? taken.reduce((a, b) => a + b, 0) / taken.length : 1;
  const stats = {
    Weight: bucket(m.density ?? 1, [0.58, 0.85, 1.25, 2]),
    Armour: bucket((m.hp ?? 1) / (mean || 1), [0.8, 0.95, 1.15, 1.5]),
  };
  if (m.restitution != null) stats.Bounce = bucket(m.restitution, [0.2, 0.4, 0.6, 0.8]);
  return stats;
}

const ratio = (k, d) => (d > 0 ? (k / d).toFixed(2) : k > 0 ? k.toFixed(2) : '0.00');

// createHangar(root, { data, api, callbacks... }) -> controller
//   data: { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, randomLoadout, MATERIALS? } from /shared/parts/index.js
export function createHangar(root, {
  data, api,
  onChange, onDrop, onResume, onLeave, onSignOut, onCreateAccount, onSettings,
}) {
  const { CATALOG, normalizeLoadout, randomLoadout, DEFAULT_LOADOUT } = data;
  let loadout = normalizeLoadout(DEFAULT_LOADOUT);
  let user = null;
  let active = 'body';
  let mode = 'full';
  let dropBusy = false;

  const entriesFor = (slot) => [...(CATALOG[slot.list] || []), ...(slot.none ? [NONE] : [])];
  const entryFor = (slot, id) => entriesFor(slot).find((e) => e.id === id) || { id, name: id, desc: '', stats: {} };
  const statsOf = (slot, entry) => {
    if (entry.stats && Object.keys(entry.stats).length) return entry.stats;
    return slot.key === 'material' ? materialStats(data.MATERIALS?.[entry.id]) : {};
  };

  // ---- top bar ----
  const acctName = h('strong.hg-acct-name');
  const acctKind = h('span.tag');
  const acctStats = h('span.hg-acct-stats');
  const createBtn = h('button.btn.btn-sm', { type: 'button', onclick: () => onCreateAccount?.() }, 'Create account');
  const settingsBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => onSettings?.(e.currentTarget) }, 'Settings');
  const signOutBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => onSignOut?.() }, 'Sign out');
  const top = h('header.hg-top',
    h('div.hg-brand', h('span.hg-logo', 'Combantics'), h('span.lbl', 'Hangar')),
    h('div.hg-acct', acctName, acctKind, acctStats, createBtn),
    h('div.hg-top-btns', settingsBtn, signOutBtn),
  );

  // ---- slots (left rail) ----
  const slotBtns = new Map();
  const slotList = h('div.hg-slots', { role: 'tablist', 'aria-label': 'Loadout slots', 'aria-orientation': 'vertical', onkeydown: slotKeys });
  for (const slot of SLOTS) {
    const value = h('span.hg-slot-val');
    const btn = h('button.hg-slot', { type: 'button', role: 'tab', id: `hg-slot-${slot.key}`, 'aria-controls': 'hg-parts', onclick: () => setActive(slot.key) },
      h('span.hg-slot-top', h('span.lbl', slot.label), slot.hint ? h('kbd', slot.hint) : null),
      value,
    );
    slotBtns.set(slot.key, { btn, value });
    slotList.append(btn);
  }
  const randomBtn = h('button.btn.hg-random', { type: 'button', onclick: randomise }, 'Randomise');
  const saveStatus = h('p.hg-save', { role: 'status' });
  const rail = h('div.hg-rail', slotList, randomBtn, saveStatus);

  // ---- part list ----
  const partsTitle = h('span.lbl');
  const partsCount = h('span.lbl.num');
  const partsList = h('div.hg-partlist', { role: 'radiogroup', onkeydown: partKeys });
  const parts = h('section.panel.hg-parts', { id: 'hg-parts', role: 'tabpanel' },
    h('div.panel-h', partsTitle, partsCount),
    partsList,
  );

  // ---- preview + drop ----
  const canvas = h('canvas.hg-canvas', { role: 'img', 'aria-label': 'Schematic of the selected build' });
  const spec = {
    hp: h('span.num', '–'), energy: h('span.num', '–'), mass: h('span.num', '–'),
  };
  const buildLine = h('p.hg-build');
  const dropBtn = h('button.btn.btn-hot.hg-drop', { type: 'button', onclick: drop }, 'Drop in');
  const leaveBtn = h('button.btn.btn-quiet.hg-leave', { type: 'button', hidden: true, onclick: () => onLeave?.() }, 'Leave match');
  const notice = h('p.hg-notice', { hidden: true }, 'In a match. Changes apply on your next respawn.');
  const dropErr = h('p.error', { role: 'alert', hidden: true });
  const centre = h('section.hg-centre',
    h('div.panel.hg-preview',
      h('div.panel-h', h('span.lbl', 'Schematic'), buildLine),
      h('div.hg-canvas-wrap', canvas),
      h('dl.hg-specs',
        h('div', h('dt.lbl', 'Hull'), h('dd', spec.hp, h('span.unit', 'HP'))),
        h('div', h('dt.lbl', 'Energy'), h('dd', spec.energy, h('span.unit', 'EU'))),
        h('div', { title: 'Total mass of every body in the build' }, h('dt.lbl', 'Mass'), h('dd', spec.mass)),
      ),
    ),
    notice,
    dropErr,
    h('div.hg-actions', leaveBtn, dropBtn),
  );

  // ---- side: leaderboard + controls ----
  const boardBody = h('tbody');
  const boardNote = h('p.hg-empty', 'Loading…');
  const board = h('section.panel.hg-board',
    h('div.panel-h', h('span.lbl', 'Leaderboard'), h('span.lbl', 'Lifetime kills')),
    h('table.hg-table',
      h('thead', h('tr', h('th.r', { scope: 'col' }, '#'), h('th', { scope: 'col' }, 'Name'), h('th.r', { scope: 'col' }, 'K'), h('th.r', { scope: 'col' }, 'D'), h('th.r', { scope: 'col', title: 'Best kill streak' }, 'Best'))),
      boardBody),
    boardNote,
  );
  const controls = h('section.panel.hg-controls',
    h('div.panel-h', h('span.lbl', 'Controls')),
    h('dl', CONTROLS.map(([keys, what]) => h('div', h('dt', keys.map((k) => h('kbd', k))), h('dd', what)))),
  );
  const side = h('aside.hg-side', board, controls);

  clear(root).append(h('div.hg-frame', top, h('div.hg-main', rail, parts, centre, side)));

  const preview = createPreview(canvas, (s) => {
    spec.hp.textContent = s ? String(s.hp) : '–';
    spec.energy.textContent = s ? String(Math.round(s.energy)) : '–';
    spec.mass.textContent = s ? s.mass.toFixed(2) : '–';
  });

  // ---- rendering ----
  function renderSlots() {
    for (const slot of SLOTS) {
      const { btn, value } = slotBtns.get(slot.key);
      const id = slot.read(loadout);
      value.textContent = entryFor(slot, id).name;
      value.classList.toggle('is-none', id === 'none');
      const on = slot.key === active;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    }
    buildLine.textContent = SLOTS.filter((slot) => slot.read(loadout) !== 'none').map((slot) => entryFor(slot, slot.read(loadout)).name).join(' · ');
  }

  function renderParts(keepFocus = false) {
    const slot = SLOTS.find((s) => s.key === active);
    const entries = entriesFor(slot);
    const current = slot.read(loadout);
    partsTitle.textContent = slot.hint ? `${slot.label} · ${slot.hint}` : slot.label;
    partsCount.textContent = `${entries.filter((e) => e !== NONE).length} available`;
    partsList.setAttribute('aria-label', slot.label);
    parts.setAttribute('aria-labelledby', `hg-slot-${slot.key}`);
    const hadFocus = keepFocus && partsList.contains(document.activeElement);
    clear(partsList);
    for (const entry of entries) {
      const on = entry.id === current;
      const meta = [];
      if (entry.hp != null) meta.push(`${entry.hp} HP`);
      if (entry.range != null) meta.push(`${entry.range} m`);
      if (entry.cooldown != null) meta.push(`${entry.cooldown} s`);
      const stats = Object.entries(statsOf(slot, entry));
      const item = h('button.part', {
        type: 'button', role: 'radio', 'aria-checked': String(on), tabIndex: on ? 0 : -1, 'data-id': entry.id,
        onclick: () => choose(slot, entry.id),
      },
        h('span.part-h',
          h('span.part-name', entry.name),
          (entry.tags || []).map((t) => h('span.tag', t)),
          meta.length ? h('span.part-meta.num', meta.join(' · ')) : null,
        ),
        entry.desc ? h('span.part-desc', entry.desc) : null,
        stats.length ? h('span.part-stats', stats.map(([label, value]) => {
          const n = Math.max(0, Math.min(5, Math.round(Number(value) || 0)));
          return h('span.stat', { title: `${label} ${n} of 5` },
            h('span.stat-l', label),
            h('span.stat-b', { 'aria-hidden': 'true' }, [1, 2, 3, 4, 5].map((i) => h(i <= n ? 'i.on' : 'i'))),
            h('span.sr', `${n} of 5`),
          );
        })) : null,
      );
      partsList.append(item);
    }
    if (hadFocus) partsList.querySelector('[aria-checked="true"]')?.focus();
  }

  function renderAccount() {
    if (!user) return;
    acctName.textContent = user.name;
    acctKind.textContent = user.guest ? 'Guest' : user.role === 'admin' ? 'Admin' : 'Account';
    acctKind.classList.toggle('tag-hot', user.role === 'admin');
    createBtn.hidden = !user.guest;
    clear(acctStats);
    if (user.guest) {
      acctStats.append('Guest kills are not kept.');
    } else {
      const s = user.stats || {};
      const k = s.kills || 0, d = s.deaths || 0;
      acctStats.append(
        h('span', h('span.lbl', 'K'), h('b.num', String(k))),
        h('span', h('span.lbl', 'D'), h('b.num', String(d))),
        h('span', h('span.lbl', 'K/D'), h('b.num', ratio(k, d))),
        h('span', h('span.lbl', 'Best streak'), h('b.num', String(s.bestStreak || 0))),
      );
    }
  }

  function render(keepFocus) {
    renderSlots();
    renderParts(keepFocus);
  }

  // ---- behaviour ----
  function setActive(key, focus = false) {
    active = key;
    render();
    partsList.scrollTop = 0;
    if (focus) slotBtns.get(key).btn.focus();
  }

  function slotKeys(e) {
    const delta = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const i = SLOTS.findIndex((s) => s.key === active);
    setActive(SLOTS[(i + delta + SLOTS.length) % SLOTS.length].key, true);
  }

  function partKeys(e) {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const items = [...partsList.querySelectorAll('.part')];
    const i = Math.max(0, items.indexOf(document.activeElement));
    const next = items[(i + delta + items.length) % items.length];
    next.focus();
    next.click();
  }

  function choose(slot, id) {
    if (slot.read(loadout) === id) return;
    const next = { ...loadout, weapons: [...loadout.weapons] };
    slot.write(next, id);
    apply(next, true);
    sound.play('click');
  }

  function apply(next, keepFocus) {
    loadout = normalizeLoadout(next);
    render(keepFocus);
    partsList.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' });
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

  let boardToken = 0;
  async function refreshLeaderboard() {
    const mine = ++boardToken;
    try {
      const { leaders } = await api.leaderboard(10);
      if (mine !== boardToken) return;
      clear(boardBody);
      (leaders || []).forEach((row, i) => {
        boardBody.append(h('tr', { class: user && !user.guest && row.name === user.name ? 'me' : null },
          h('td.r.num.dim', String(i + 1).padStart(2, '0')),
          h('td.name', row.name),
          h('td.r.num', String(row.kills)),
          h('td.r.num.dim', String(row.deaths)),
          h('td.r.num.dim', String(row.bestStreak)),
        ));
      });
      boardNote.hidden = leaders?.length > 0;
      boardNote.textContent = 'No kills on record yet.';
    } catch (e) {
      if (mine !== boardToken) return;
      clear(boardBody);
      boardNote.hidden = false;
      boardNote.textContent = e.message || 'Leaderboard unavailable.';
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
      refreshLeaderboard();
      dropBtn.focus({ preventScroll: true });
    },
    hide() { root.hidden = true; },
    get visible() { return !root.hidden; },
    get mode() { return mode; },
    setUser(next) { user = next; renderAccount(); },
    // Replaces the loadout without telling onChange (used when the account's saved build arrives).
    setLoadout(next) { loadout = normalizeLoadout(next); render(); if (!root.hidden) preview.set(loadout); },
    getLoadout: () => loadout,
    setSaveStatus(text, bad = false) { saveStatus.textContent = text || ''; saveStatus.classList.toggle('is-bad', !!bad); },
    refreshLeaderboard,
    contains: (el) => root.contains(el),
  };
}
