// The hangar: a one-screen loadout picker with a live schematic, the controls for that build, and Drop in.
// The same element is the full-page hangar before a match and the Esc overlay during one (mode 'overlay').
// Everything is rendered from the CATALOG, so parts that are re-enabled later simply appear as more options.
//
// Levels (shared/levels.js): the reactor and every fitted part have a level 1..MAX_LEVEL, paid from a fixed point
// budget. Level buttons that do not fit the budget are dimmed and refuse with a message, and every build goes
// through normalizeLoadout before it is kept or sent, so an illegal build never leaves the page.
// Powered parts (meta.power) get a setting: a flat energy rate, or a share of the current reserve.
import { h, clear } from './dom.js';
import { createPreview } from './preview.js';
import { sound } from '../sound.js';
import { keybinds } from '../keybinds.js';
import { shortKey, codesOf, firstKey, pairs } from './keyhints.js';
import { MAX_LEVEL, LEVEL_COST, BUDGET, REACTOR, PCT_MIN, PCT_MAX, levelSlots, pointsUsed, powerRange } from '/shared/levels.js';

const NONE = { id: 'none', name: 'None', desc: 'No module.' };
const LEVELS = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1);

// One row per choice. `none` rows offer an explicit empty option; `lv` is the level slot the row's part uses.
// The reactor row has no part: its options are its levels. Weapon 2 only shows when it can mean something.
const ROWS = [
  { key: 'reactor', label: 'Reactor', reactor: true, lv: 'reactor' },
  { key: 'body', label: 'Body', list: 'bodies', lv: 'body', read: (l) => l.body, write: (l, v) => { l.body = v; } },
  { key: 'material', label: 'Material', list: 'materials', read: (l) => l.material, write: (l, v) => { l.material = v; } },
  { key: 'module', label: 'Module', list: 'modules', none: true, lv: 'module', read: (l) => l.module, write: (l, v) => { l.module = v; } },
  { key: 'weapon0', label: 'Weapon', list: 'weapons', lv: 'weapon0', read: (l) => l.weapons[0], write: (l, v) => { l.weapons[0] = v; } },
  { key: 'weapon1', label: 'Weapon 2', list: 'weapons', none: true, second: true, lv: 'weapon1', read: (l) => l.weapons[1], write: (l, v) => { l.weapons[1] = v; } },
];

// What a powered part's output means: each part says it with meta.power.unit (and optional meta.power.scale).
function outputText(id, power, o) {
  if (power.unit) return `${Math.round(o * (power.scale || 1))} ${power.unit}`;
  return `output ${o.toFixed(1)}`;
}

const reactorText = (lv) => { const r = REACTOR[lv]; return `${r.capacity} energy · ${r.regen}/s regen · ${r.maxDraw}/s max draw per part`; };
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
  let budgetTimer = 0;

  const entriesFor = (row) => [...(CATALOG[row.list] || []), ...(row.none ? [row.second ? { ...NONE, desc: 'No second weapon.' } : NONE] : [])];
  const entryFor = (row, id) => entriesFor(row).find((e) => e.id === id) || { id, name: id, desc: '' };
  const fitted = (row) => (row.reactor ? null : entryFor(row, row.read(loadout)));
  // A second weapon is offered only when there is a choice to make; a saved build that has one always shows it.
  const secondAllowed = () => (CATALOG.weapons || []).length > 1;
  const secondShown = () => loadout.weapons[1] !== 'none' || (wantSecond && secondAllowed());
  const used = () => pointsUsed(loadout.levels, levelSlots(loadout));
  // Points a level would cost on top of what this slot already uses.
  const extraFor = (slot, lv) => LEVEL_COST[lv] - LEVEL_COST[loadout.levels[slot] || 1];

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
  const pips = h('span.hg-pips', { 'aria-hidden': 'true' }, Array.from({ length: BUDGET }, () => h('i')));
  const pointsNum = h('span.num.hg-points-n');
  const budgetMsg = h('span.hg-budget-msg', { role: 'status' });
  const meter = h('div.hg-points', { role: 'meter', 'aria-label': 'Build points', 'aria-valuemin': '0', 'aria-valuemax': String(BUDGET) },
    h('span.lbl', 'Points'), pips, pointsNum, budgetMsg,
    h('span.hg-points-hint', `Level 1 / 2 / 3 costs ${LEVEL_COST.slice(1).join(' / ')}`));

  // ---- loadout rows ----
  const rowEls = new Map();
  const rowsEl = h('div.hg-rows');
  for (const row of ROWS) {
    const opts = h('div.hg-opts', { role: 'radiogroup', onkeydown: optKeys });
    const desc = h('p.hg-desc');
    const extra = h('span.hg-row-x');
    const lvGroup = row.lv && !row.reactor ? levelPicker(row) : null;
    const pw = row.lv && !row.reactor ? powerControl(row) : null;
    const el = h('div.hg-row', { 'data-row': row.key },
      h('div.hg-row-h', h('span.lbl', { id: `hg-l-${row.key}` }, row.label), extra, lvGroup?.el),
      opts, desc, pw?.el);
    opts.setAttribute('aria-labelledby', `hg-l-${row.key}`);
    rowEls.set(row.key, { el, opts, desc, extra, lv: lvGroup, pw });
    rowsEl.append(el);
  }
  const addSecond = h('button.hg-link', { type: 'button', onclick: () => { wantSecond = true; render(); rowEls.get('weapon1').opts.querySelector('[aria-checked="true"]')?.focus(); } }, '+ Second weapon');
  rowEls.get('weapon0').extra.append(addSecond);

  // Level 1..3 for a fitted part, right of the row's label.
  function levelPicker(row) {
    const buttons = LEVELS.map((lv) => h('button.lv', {
      type: 'button', role: 'radio', 'data-lv': String(lv),
      onclick: () => setLevel(row.lv, lv),
    }, String(lv)));
    const el = h('span.hg-lv', { role: 'radiogroup', 'aria-label': `${row.label} level`, onkeydown: optKeys }, h('span.hg-lv-l', 'Level'), buttons);
    return { el, buttons };
  }

  // Mode toggle + rate slider + one-line readout, for parts with meta.power. Built once and updated in place so a
  // slider being dragged is never replaced under the pointer.
  function powerControl(row) {
    const label = h('span.hg-pw-l');
    const modeBtns = [['flat', 'Energy/s'], ['pct', '% of energy']].map(([m, text]) => h('button', {
      type: 'button', 'data-mode': m, 'aria-pressed': 'false',
      onclick: () => setPower(row.lv, { mode: m }),
    }, text));
    const range = h('input.hg-pw-range', {
      type: 'range', step: '1',
      oninput: (e) => setPower(row.lv, { mode: loadout.power[row.lv]?.mode || 'flat', value: Number(e.target.value) }),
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
  function descText(row, entry) {
    if (row.reactor) return [reactorText(entry.lv)];
    if (row.key === 'body' && entry.hp != null) return [h('b.num', `${entry.hp} HP`), ' · ', entry.desc || ''];
    return [entry.desc || ''];
  }

  function showDesc(row, entry) {
    const { desc } = rowEls.get(row.key);
    clear(desc).append(...descText(row, entry));
  }

  function currentEntry(row) {
    return row.reactor ? { lv: loadout.levels.reactor } : entryFor(row, row.read(loadout));
  }

  function renderRows(keepFocus) {
    // Only the option buttons are rebuilt; level buttons and power controls persist, so only they need refocusing.
    const focusRow = keepFocus ? ROWS.find((r) => rowEls.get(r.key).opts.contains(document.activeElement)) : null;
    for (const row of ROWS) {
      const { el, opts } = rowEls.get(row.key);
      if (row.second) { el.hidden = !secondShown(); if (el.hidden) continue; }
      clear(opts);
      if (row.reactor) {
        // The reactor's options are its levels.
        for (const lv of LEVELS) {
          const on = lv === loadout.levels.reactor;
          const short = !on && extraFor('reactor', lv) > BUDGET - used();
          opts.append(h('button.opt', {
            type: 'button', role: 'radio', 'aria-checked': String(on), tabIndex: on ? 0 : -1, 'data-lv': String(lv),
            class: short ? 'is-short' : null, title: short ? `Needs ${extraFor('reactor', lv) - (BUDGET - used())} more points` : null,
            onclick: () => setLevel('reactor', lv),
            onpointerenter: () => showDesc(row, { lv }),
            onpointerleave: () => showDesc(row, currentEntry(row)),
          }, `Level ${lv}`));
        }
      } else {
        const current = row.read(loadout);
        for (const entry of entriesFor(row)) {
          const on = entry.id === current;
          opts.append(h('button.opt', {
            type: 'button', role: 'radio', 'aria-checked': String(on), tabIndex: on ? 0 : -1, 'data-id': entry.id,
            class: entry.id === 'none' ? 'is-none' : null,
            onclick: () => choose(row, entry.id),
            onpointerenter: () => showDesc(row, entry),
            onpointerleave: () => showDesc(row, currentEntry(row)),
          }, entry.name));
        }
      }
      showDesc(row, currentEntry(row));
      renderLevel(row);
      renderPower(row);
    }
    addSecond.hidden = !secondAllowed() || secondShown();
    renderMeter();
    if (focusRow) rowEls.get(focusRow.key).opts.querySelector('[aria-checked="true"]')?.focus();
  }

  function renderLevel(row) {
    const lvEls = rowEls.get(row.key).lv;
    if (!lvEls) return;
    const fittedPart = row.read(loadout) !== 'none';
    lvEls.el.hidden = !fittedPart;
    if (!fittedPart) return;
    const cur = loadout.levels[row.lv] || 1, free = BUDGET - used();
    lvEls.buttons.forEach((b, i) => {
      const lv = i + 1, on = lv === cur, short = !on && extraFor(row.lv, lv) > free;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
      b.classList.toggle('is-short', short);
      b.title = short ? `Level ${lv} needs ${extraFor(row.lv, lv) - free} more points` : `Level ${lv} (${LEVEL_COST[lv]} points)`;
    });
  }

  function renderPower(row) {
    const pw = rowEls.get(row.key).pw;
    if (!pw) return;
    const entry = fitted(row);
    const power = entry?.power;
    const set = power && loadout.power[row.lv];
    pw.el.hidden = !set;
    if (!set) return;
    const lv = loadout.levels[row.lv] || 1, rl = loadout.levels.reactor;
    const { min, max } = powerRange(power, lv, rl);
    pw.label.textContent = power.label;
    pw.modeBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === set.mode)));
    const lo = set.mode === 'pct' ? PCT_MIN : min, hi = set.mode === 'pct' ? PCT_MAX : max;
    pw.range.min = String(lo); pw.range.max = String(hi);
    if (document.activeElement !== pw.range || +pw.range.value !== set.value) pw.range.value = String(set.value);
    pw.range.style.setProperty('--fill', `${hi > lo ? ((set.value - lo) / (hi - lo)) * 100 : 100}%`);
    pw.range.setAttribute('aria-label', `${power.label} ${set.mode === 'pct' ? 'percent of current energy per second' : 'energy per second'}`);
    pw.value.textContent = set.mode === 'pct' ? `${set.value}%` : `${set.value}/s`;
    if (set.mode === 'pct') {
      const full = Math.max(min, Math.min(max, (set.value / 100) * REACTOR[rl].capacity));
      pw.readout.textContent = `${set.value}% of current energy per second · full tank ≈ ${Math.round(full)}/s → ${outputText(entry.id, power, full * power.k)}`;
      pw.readout.title = `Eases off as the tank drains. Always kept within ${min}–${max}/s.`;
    } else {
      pw.readout.textContent = `${set.value} energy/s → ${outputText(entry.id, power, set.value * power.k)} · range ${min}–${max}/s`;
      pw.readout.title = `Level ${lv} part on a level ${rl} reactor.`;
    }
  }

  function renderMeter() {
    const n = used();
    pointsNum.textContent = `${n} / ${BUDGET}`;
    [...pips.children].forEach((p, i) => p.classList.toggle('on', i < n));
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
    if (loadout.module !== 'none') lines.push([entryFor(ROWS[3], loadout.module).name, ...keysOf('dash').slice(0, 1).map((k) => [k])]);
    // Power keys, for the powered parts this build has: "Thrust − +", "Spin − +".
    if (body.power) lines.push([`${body.power.label} − +`, [firstKey('movePowerDown') || '—', firstKey('movePowerUp') || '—'], null]);
    const wp = weapons.map((w) => (CATALOG.weapons || []).find((m) => m.id === w)?.power).find(Boolean);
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
    const items = [...e.currentTarget.querySelectorAll('[role="radio"]')];
    const i = Math.max(0, items.indexOf(document.activeElement));
    const next = items[(i + delta + items.length) % items.length];
    next.focus();
    next.click();
  }

  const copy = (l) => ({ ...l, weapons: [...l.weapons], levels: { ...l.levels }, power: { ...l.power } });

  function choose(row, id) {
    if (row.read(loadout) === id) return;
    const next = copy(loadout);
    row.write(next, id);
    if (row.second && id === 'none') wantSecond = false;
    apply(next, true);
    sound.play('click');
  }

  function setLevel(slot, lv) {
    const cur = loadout.levels[slot] || 1;
    if (lv === cur) return;
    const short = extraFor(slot, lv) - (BUDGET - used());
    if (short > 0) {
      flagBudget(`Needs ${short} more point${short > 1 ? 's' : ''}. Lower another level first.`);
      sound.play('deny');
      return;
    }
    const next = copy(loadout);
    next.levels[slot] = lv;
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
    const before = pointsUsed(next.levels || {}, levelSlots(next));
    loadout = normalizeLoadout(next);
    // normalizeLoadout lowers levels when a new part pushes the build over budget; say so rather than hide it.
    if (before > BUDGET) flagBudget('Over budget: levels were lowered to fit.');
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
