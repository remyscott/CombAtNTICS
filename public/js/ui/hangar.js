// The hangar: a one-screen loadout picker with a live schematic, the controls for that build, and Drop in.
// The same element is the full-page hangar before a match and the Esc overlay during one (mode 'overlay').
// Everything is rendered from the CATALOG, so parts that are re-enabled later simply appear as more options.
//
// Upgrades (shared/upgrades.js): every choice is a node in a small tree (Sword -> Big Sword, Thorium Breeder ->
// Plutonium-239 Pile -> Cesium-137 Overdrive ...). Owning a node pays for it and everything above it; a build
// spends at most CATALOG.budget points. Each row draws its tree, the chosen node lit and its ancestors marked owned.
// Nodes that do not fit are dimmed and refuse with a message, and every build goes through normalizeLoadout
// before it is kept or sent, so an illegal build never leaves the page.
// Powered parts (meta.power) get a setting: a flat energy rate, or a share of the current reserve.
import { h, clear } from './dom.js';
import { createPreview } from './preview.js';
import { sound } from '../sound.js';
import { keybinds } from '../keybinds.js';
import { shortKey, codesOf, firstKey, pairs } from './keyhints.js';
import { PCT_MIN, PCT_MAX, system, powerRange } from '/shared/upgrades.js';

const NONE = { id: 'none', name: 'None', desc: 'No module.', cost: 0, total: 0 };

// One row per choice. `tree` rows draw their options as upgrade trees; `none` rows offer an explicit empty option;
// `power` rows hold a part that may have a power setting (stored under loadout.power[row.key]).
// Weapon 2 only shows when it can mean something.
const ROWS = [
  { key: 'body', label: 'Body', list: 'bodies', tree: true, power: true },
  { key: 'material', label: 'Material', list: 'materials' },
  { key: 'module', label: 'Module', list: 'modules', tree: true, none: true, power: true },
  { key: 'weapon0', label: 'Weapon', list: 'weapons', tree: true, power: true },
  { key: 'weapon1', label: 'Weapon 2', list: 'weapons', tree: true, none: true, second: true, power: true },
  { key: 'core', label: 'Core', list: 'core', tree: true },
  { key: 'reactor', label: 'Reactor', list: 'reactor', tree: true },
  { key: 'battery', label: 'Battery', list: 'battery', tree: true },
];
const read = (l, key) => (key.startsWith('weapon') ? l.weapons[+key.slice(6)] : l[key]);
const write = (l, key, v) => { if (key.startsWith('weapon')) l.weapons[+key.slice(6)] = v; else l[key] = v; };

// What a powered part's output means, by part id (or meta.power.unit / .scale when a part declares it).
const OUTPUT = {
  hover: (o) => `${Math.round(o)} N of thrust`,
  thruster: (o) => `${Math.round(o * 100)}% engine thrust`,
  sword: (o) => `${Math.round(o)} N·m of torque`,
};
function outputText(entry, o) {
  const power = entry.power;
  const f = OUTPUT[entry.id] || OUTPUT[entry.parent];
  if (f) return f(o);
  if (power.unit) return `${Math.round(o * (power.scale || 1))} ${power.unit}`;
  return `output ${o.toFixed(1)}`;
}

// The numbers that matter for a system node, ahead of its sentence.
function nodeFacts(rowKey, e) {
  if (rowKey === 'body' && e.hp != null) return `${e.hp} HP`;
  if (rowKey === 'reactor') return `${e.dynamo ? `≈${e.dynamo}/s per m/s` : `${e.regen}/s regen`} · ${e.maxDraw}/s max draw`;
  if (rowKey === 'battery' && e.capacity != null) return `${e.capacity} capacity`;
  if (rowKey === 'core' && e.hp) return `+${Math.round((e.hp - 1) * 100)}% hull`;
  return '';
}

const ratio = (k, d) => (d > 0 ? (k / d).toFixed(2) : k > 0 ? k.toFixed(2) : '0.00');

// createHangar(root, { data, callbacks... }) -> controller
//   data: { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, randomLoadout, loadoutCost } from /shared/parts/index.js
export function createHangar(root, {
  data,
  onChange, onDrop, onResume, onLeave, onSignOut, onCreateAccount, onSettings, onControls,
}) {
  const { CATALOG, normalizeLoadout, randomLoadout, DEFAULT_LOADOUT, loadoutCost } = data;
  const BUDGET = CATALOG.budget;
  let loadout = normalizeLoadout(DEFAULT_LOADOUT);
  let user = null;
  let mode = 'full';
  let dropBusy = false;
  let wantSecond = false;   // the player opened the Weapon 2 row
  let budgetTimer = 0;

  const entriesFor = (row) => [...(CATALOG[row.list] || []), ...(row.none ? [row.second ? { ...NONE, desc: 'No second weapon.' } : NONE] : [])];
  const entryFor = (row, id) => entriesFor(row).find((e) => e.id === id) || { id, name: id, desc: '', cost: 0, total: 0 };
  const current = (row) => entryFor(row, read(loadout, row.key));
  // A second weapon is offered only when there is a choice to make; a saved build that has one always shows it.
  const secondAllowed = () => (CATALOG.weapons || []).length > 1;
  const secondShown = () => loadout.weapons[1] !== 'none' || (wantSecond && secondAllowed());
  const used = () => loadoutCost(loadout);
  // Points short of affording `entry` in place of what the row holds now (0 when it fits).
  const shortBy = (row, entry) => Math.max(0, (entry.total || 0) - (current(row).total || 0) - (BUDGET - used()));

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

  // ---- points meter ----
  const meterFill = h('i');
  const pointsNum = h('span.num.hg-points-n');
  const budgetMsg = h('span.hg-budget-msg', { role: 'status' });
  const meter = h('div.hg-points', { role: 'meter', 'aria-label': 'Upgrade points', 'aria-valuemin': '0', 'aria-valuemax': String(BUDGET) },
    h('span.lbl', 'Points'), h('span.hg-meter', { 'aria-hidden': 'true' }, meterFill), pointsNum, budgetMsg);

  // ---- loadout rows ----
  const rowEls = new Map();
  const rowsEl = h('div.hg-rows');
  for (const row of ROWS) {
    const opts = h('div.hg-opts', { role: 'radiogroup', class: row.tree ? 'is-tree' : null, onkeydown: optKeys });
    const desc = h('p.hg-desc');
    const extra = h('div.hg-row-x');
    const pw = row.power ? powerControl(row) : null;
    const el = h('div.hg-row', { 'data-row': row.key },
      h('span.lbl.hg-row-l', { id: `hg-l-${row.key}` }, row.label),
      h('div.hg-row-b', opts, desc, pw?.el, extra));
    opts.setAttribute('aria-labelledby', `hg-l-${row.key}`);
    rowEls.set(row.key, { el, opts, desc, extra, pw });
    rowsEl.append(el);
  }
  const addSecond = h('button.hg-link', { type: 'button', onclick: () => { wantSecond = true; render(); rowEls.get('weapon1').opts.querySelector('[aria-checked="true"]')?.focus(); } }, '+ Second weapon');
  rowEls.get('weapon0').extra.append(addSecond);

  // Mode toggle + rate slider + one-line readout, for parts with meta.power. Built once and updated in place so a
  // slider being dragged is never replaced under the pointer.
  function powerControl(row) {
    const label = h('span.hg-pw-l');
    const modeBtns = [['flat', 'Energy/s'], ['pct', '% of energy']].map(([m, text]) => h('button', {
      type: 'button', 'data-mode': m, 'aria-pressed': 'false',
      onclick: () => setPower(row.key, { mode: m }),
    }, text));
    const range = h('input.hg-pw-range', {
      type: 'range', step: '1',
      oninput: (e) => setPower(row.key, { mode: loadout.power[row.key]?.mode || 'flat', value: Number(e.target.value) }),
      onchange: () => sound.play('click'),
    });
    const value = h('span.num.hg-pw-v');
    const readout = h('p.hg-pw-read');
    const el = h('div.hg-pw', { hidden: true },
      h('div.hg-pw-ctl', label, h('div.seg.seg-sm', { role: 'group' }, modeBtns), range, value),
      readout);
    return { el, label, modeBtns, range, value, readout };
  }

  const randomBtn = h('button.btn.btn-quiet.hg-random', { type: 'button', onclick: randomise }, 'Randomise');
  const saveStatus = h('p.hg-save', { role: 'status' });
  const notice = h('p.hg-notice', { hidden: true }, 'Changes apply when you respawn.');
  const dropErr = h('p.error', { role: 'alert', hidden: true });
  const dropBtn = h('button.btn.btn-hot.hg-drop', { type: 'button', onclick: drop }, 'Drop in');
  const leaveBtn = h('button.btn.btn-quiet.hg-leave', { type: 'button', hidden: true, onclick: () => onLeave?.() }, 'Leave match');
  const build = h('section.hg-build', { 'aria-label': 'Loadout' },
    meter,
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
  function showDesc(row, entry) {
    const { desc } = rowEls.get(row.key);
    const facts = nodeFacts(row.key, entry);
    clear(desc).append(...(facts ? [h('b.num', facts), ' · '] : []), entry.desc || '');
  }

  function optButton(row, entry, cur, owned) {
    const on = entry.id === cur.id;
    const short = on ? 0 : shortBy(row, entry);
    const cost = row.tree ? h('span.cost', entry.id === 'none' ? '' : entry.cost ? `+${entry.cost}` : 'free') : null;
    return h('button.opt', {
      type: 'button', role: 'radio', 'aria-checked': String(on), tabIndex: on ? 0 : -1, 'data-id': entry.id,
      class: [entry.id === 'none' ? 'is-none' : '', owned.has(entry.id) ? 'is-owned' : '', short ? 'is-short' : ''].filter(Boolean).join(' ') || null,
      title: short ? `Needs ${short} more point${short > 1 ? 's' : ''}` : owned.has(entry.id) ? 'Owned: part of your upgrade' : null,
      onclick: () => choose(row, entry),
      onpointerenter: () => showDesc(row, entry),
      onpointerleave: () => showDesc(row, current(row)),
    }, h('span.nm', entry.name), cost);
  }

  // A tree as nested groups: a node, then its upgrades stacked to its right, joined by connector lines.
  function treeGroup(row, list, entry, cur, owned) {
    const kids = list.filter((e) => e.parent === entry.id);
    return h('div.tg', optButton(row, entry, cur, owned),
      kids.length ? h('div.tg-kids', kids.map((k) => h('div.tg-kid', treeGroup(row, list, k, cur, owned)))) : null);
  }

  function renderRows(keepFocus) {
    // Option buttons are rebuilt; power controls persist and keep their own focus.
    const focusRow = keepFocus ? ROWS.find((r) => rowEls.get(r.key).opts.contains(document.activeElement)) : null;
    for (const row of ROWS) {
      const { el, opts } = rowEls.get(row.key);
      if (row.second) { el.hidden = !secondShown(); if (el.hidden) continue; }
      const list = entriesFor(row);
      const cur = current(row);
      // Everything above the chosen node is owned with it.
      const owned = new Set();
      for (let p = cur.parent, guard = 0; p && guard < 16; p = list.find((e) => e.id === p)?.parent, guard++) owned.add(p);
      clear(opts);
      if (row.tree) {
        const ids = new Set(list.map((e) => e.id));
        for (const rootEntry of list.filter((e) => !e.parent || !ids.has(e.parent))) opts.append(treeGroup(row, list, rootEntry, cur, owned));
      } else {
        for (const entry of list) opts.append(optButton(row, entry, cur, owned));
      }
      showDesc(row, cur);
      renderPower(row);
    }
    addSecond.hidden = !secondAllowed() || secondShown();
    renderMeter();
    if (focusRow) rowEls.get(focusRow.key).opts.querySelector('[aria-checked="true"]')?.focus();
  }

  function renderPower(row) {
    const pw = rowEls.get(row.key).pw;
    if (!pw) return;
    const entry = current(row);
    const power = entry.power;
    const set = power && loadout.power[row.key];
    pw.el.hidden = !set;
    if (!set) return;
    const reactor = system('reactor', loadout.reactor);
    const battery = system('battery', loadout.battery);
    const { min, max } = powerRange(power, reactor);
    pw.label.textContent = power.label;
    pw.modeBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === set.mode)));
    const lo = set.mode === 'pct' ? PCT_MIN : min, hi = set.mode === 'pct' ? PCT_MAX : max;
    pw.range.min = String(lo); pw.range.max = String(hi);
    if (document.activeElement !== pw.range || +pw.range.value !== set.value) pw.range.value = String(set.value);
    pw.range.style.setProperty('--fill', `${hi > lo ? ((set.value - lo) / (hi - lo)) * 100 : 100}%`);
    pw.range.setAttribute('aria-label', `${power.label} ${set.mode === 'pct' ? 'percent of current energy per second' : 'energy per second'}`);
    pw.value.textContent = set.mode === 'pct' ? `${set.value}%` : `${set.value}/s`;
    if (set.mode === 'pct') {
      const full = Math.max(min, Math.min(max, (set.value / 100) * battery.capacity));
      pw.readout.textContent = `${set.value}% of current energy per second · full battery ≈ ${Math.round(full)}/s → ${outputText(entry, full * power.k)}`;
      pw.readout.title = `Eases off as the battery drains. Always kept within ${min}–${max}/s.`;
    } else {
      pw.readout.textContent = `${set.value} energy/s → ${outputText(entry, set.value * power.k)} · range ${min}–${max}/s`;
      pw.readout.title = max < power.max ? `The ${reactor.name} caps any one part at ${reactor.maxDraw}/s.` : '';
    }
  }

  function renderMeter() {
    const n = used();
    pointsNum.textContent = `${n} / ${BUDGET}`;
    meterFill.style.transform = `scaleX(${Math.min(1, n / BUDGET)})`;
    meter.setAttribute('aria-valuenow', String(n));
    meter.classList.toggle('is-full', n >= BUDGET);
  }

  function flagBudget(text) {
    budgetMsg.textContent = text;
    meter.classList.remove('is-over');
    void meter.offsetWidth;
    meter.classList.add('is-over');
    clearTimeout(budgetTimer);
    budgetTimer = setTimeout(() => { budgetMsg.textContent = ''; meter.classList.remove('is-over'); }, 2600);
  }

  // The controls that matter for this build, worded for it, from the live bindings.
  // Each line: [what, ...groups]; a group is a list of keycaps, groups are separated by "or".
  function renderKeys() {
    const body = (CATALOG.bodies || []).find((b) => b.id === loadout.body) || {};
    const root = (list, id) => { let e = list.find((x) => x.id === id); while (e?.parent) e = list.find((x) => x.id === e.parent) || null; return e; };
    const floats = body.floats ?? root(CATALOG.bodies || [], loadout.body)?.floats;
    const keysOf = (id) => codesOf(id).map(shortKey);
    const move = ['up', 'left', 'down', 'right'].map(firstKey).filter(Boolean);
    const lines = [['Move', move]];
    if (!floats) lines.push(['Jump', keysOf('jump')]);
    const weapons = loadout.weapons.filter((w) => w !== 'none').map((w) => (CATALOG.weapons || []).find((m) => m.id === w)).filter(Boolean);
    if (weapons.some((w) => w.id === 'sword' || w.parent === 'sword')) {
      lines.push(['Spin sword', ...pairs('spinCcw', 'spinCw')]);
      // Floating bodies brake the sword with the jump key too.
      lines.push(['Brake sword', ...keysOf('brake').map((k) => [k]), ...(floats ? keysOf('jump').map((k) => [k]) : [])]);
    }
    if (loadout.module !== 'none') lines.push([entryFor(ROWS[2], loadout.module).name, ...keysOf('dash').slice(0, 1).map((k) => [k])]);
    // Power keys, for the powered parts this build has: "Thrust − +", "Spin − +".
    if (body.power) lines.push([`${body.power.label} − +`, [firstKey('movePowerDown') || '—', firstKey('movePowerUp') || '—'], null]);
    const wp = weapons.map((w) => w.power).find(Boolean);
    if (wp) lines.push([`${wp.label} − +`, [firstKey('weaponPowerDown') || '—', firstKey('weaponPowerUp') || '—'], null]);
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
    e.stopPropagation();
    // Arrow keys only move focus here (a tree has options you may not afford); Space / Enter chooses.
    const items = [...e.currentTarget.querySelectorAll('[role="radio"]')];
    const i = Math.max(0, items.indexOf(document.activeElement));
    const next = items[(i + delta + items.length) % items.length];
    items.forEach((b) => { b.tabIndex = b === next ? 0 : -1; });
    next.focus();
    const row = ROWS.find((r) => rowEls.get(r.key).opts === e.currentTarget);
    if (row) showDesc(row, entryFor(row, next.dataset.id));
  }

  const copy = (l) => ({ ...l, weapons: [...l.weapons], power: { ...l.power } });

  function choose(row, entry) {
    if (read(loadout, row.key) === entry.id) return;
    const short = shortBy(row, entry);
    if (short > 0) {
      flagBudget(`${entry.name} needs ${short} more point${short > 1 ? 's' : ''}. Step something else down first.`);
      sound.play('deny');
      return;
    }
    const next = copy(loadout);
    write(next, row.key, entry.id);
    // A different part starts from its own default power setting, not the last part's.
    if (row.power) delete next.power[row.key];
    if (row.second && entry.id === 'none') wantSecond = false;
    apply(next, true);
    sound.play('click');
  }

  function setPower(slot, setting) {
    const next = copy(loadout);
    next.power[slot] = setting;
    const changedMode = setting.mode !== loadout.power[slot]?.mode;
    // A dragged slider fires many times a second: show each value at once, tell the game once it settles.
    apply(next, true, !changedMode);
    if (changedMode) sound.play('click');
  }

  let changeTimer = 0;
  function apply(next, keepFocus, settle = false) {
    const over = loadoutCost(next) > BUDGET;
    loadout = normalizeLoadout(next);
    // normalizeLoadout steps upgrades back down when a build is over budget; say so rather than hide it.
    if (over) flagBudget('Over budget: some upgrades were stepped back to fit.');
    render(keepFocus);
    clearTimeout(changeTimer);
    if (settle) { changeTimer = setTimeout(() => onChange?.(loadout), 250); return; }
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
