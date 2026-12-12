// The hangar: a loadout bay. Three columns:
//   left    the mech's bays (Body, Hull, Size / Weapon 1, Weapon 2 / Module 1, Module 2 / Reactor, Battery),
//           each showing what is fitted; pick one to work on it
//   centre  that bay's tech tree: every part as a node, upgrades branching to the right, with what the node under
//           the pointer does and the settings of the fitted one (power, dash aim, repair threshold)
//   right   the live schematic, the build's numbers, the points meter, the controls for this build, and Drop in
// The same element is the full-page hangar before a match and the Esc overlay during one (mode 'overlay').
// Everything is rendered from the CATALOG, so a part added to the registry simply appears in its tree.
//
// Upgrades (shared/upgrades.js): owning a node pays for it and everything above it; a build spends at most
// CATALOG.budget points. Nodes that do not fit are dimmed and refuse with a message, and every build goes through
// normalizeLoadout before it is kept or sent, so an illegal build never leaves the page.
import { partIcon, buildIcons } from './icons.js';
import { h, clear, reducedMotion } from './dom.js';
import { createPreview, measure } from './preview.js';
import { sound } from '../sound.js';
import { keybinds } from '../keybinds.js';
import { shortKey, codesOf, firstKey, pairs } from './keyhints.js';
import { PCT_MIN, PCT_MAX, system, powerRange } from '/shared/upgrades.js';

const NONE = { id: 'none', name: 'Empty', desc: 'Nothing fitted here.', cost: 0, total: 0 };
const WEAPON_CLASSES = [['melee', 'Melee'], ['ballistic', 'Ballistic · ammunition, no energy'], ['energy', 'Energy · drinks the battery']];
// The keybind action that drives a module, by the BTN name in its meta.btn.
const MODULE_ACTION = { ABILITY: 'dash', SHIELD: 'shield', REPAIR: 'repair' };
const POWER_SLOTS = new Set(['body', 'weapon0', 'weapon1']);

// What a powered part's output means, by part id (or meta.power.unit / .scale when a part declares it).
const OUTPUT = {
  hover: (o) => `${Math.round(o)} N of thrust`,
  sword: (o) => `${Math.round(o)} N·m of torque`,
};
function outputText(entry, o) {
  const power = entry.power;
  const f = OUTPUT[entry.id] || OUTPUT[entry.parent];
  if (f) return f(o);
  if (power.unit) return `${Math.round(o * (power.scale || 1))} ${power.unit}`;
  return `output ${o.toFixed(1)}`;
}

const pct = (v) => `${Math.round((v ?? 1) * 100)}%`;
const signed = (v) => `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v * 100))}%`;
const fmtMass = (m) => (m >= 10 ? m.toFixed(1) : m.toFixed(2));
const ratio = (k, d) => (d > 0 ? (k / d).toFixed(2) : k > 0 ? k.toFixed(2) : '0.00');

// The one line of numbers under a node's name.
function nodeFacts(bay, e) {
  if (e.id === 'none') return '';
  if (e.facts) return e.facts;
  if (bay.key === 'body') return `${e.hp} HP${e.power ? ` · ${e.power.min}–${e.power.max}/s to fly` : ''}`;
  if (bay.key === 'material') {
    const bits = [];
    if (e.hp !== 1) bits.push(`${signed(e.hp - 1)} hull`);
    if (e.density !== 1) bits.push(`${signed(e.density - 1)} mass`);
    const t = e.taken || {};
    if (t.kinetic !== 1) bits.push(`${signed(t.kinetic - 1)} impact dmg`);
    if (t.energy !== 1) bits.push(`${signed(t.energy - 1)} energy dmg`);
    return bits.join(' · ') || 'baseline';
  }
  if (bay.key === 'reactor') return `${e.dynamo ? `≈${e.dynamo}/s per m/s` : `${e.regen}/s`} · ${e.maxDraw}/s max draw`;
  if (bay.key === 'battery') return `${e.capacity} energy`;
  if (e.power) return `${e.power.min}–${e.power.max} energy/s`;
  return '';
}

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
  let budgetTimer = 0;

  // ---- bays ----
  const rootOfModule = (id) => { let e = CATALOG.modules.find((m) => m.id === id); while (e?.parent) e = CATALOG.modules.find((m) => m.id === e.parent) || null; return e?.id ?? null; };
  const MODULE_SLOTS = CATALOG.moduleSlots || 2;
  // A module bay holds any module. Fitting one whose family sits in another bay moves it here.
  const moduleBay = (i) => ({
    key: `module${i}`, group: 'Modules', label: `Module ${i + 1}`, list: CATALOG.modules, none: true, module: true,
    read: (l) => l.modules[i] || 'none',
    write: (l, id) => {
      const slots = Array.from({ length: MODULE_SLOTS }, (_, j) => l.modules[j] || 'none');
      if (id !== 'none') for (let j = 0; j < slots.length; j++) if (rootOfModule(slots[j]) === rootOfModule(id)) slots[j] = 'none';
      slots[i] = id;
      l.modules = slots.filter((m) => m !== 'none');
    },
  });
  // A bay: { key, group, label, list (its tree's entries), none (may be empty), read(l), write(l, id) }.
  const plain = (key, group, label, list) => ({ key, group, label, list, read: (l) => l[key], write: (l, id) => { l[key] = id; } });
  const weapon = (i) => ({
    key: `weapon${i}`, group: 'Weapons', label: `Weapon ${i + 1}`, list: CATALOG.weapons, none: true, classes: true,
    read: (l) => l.weapons[i], write: (l, id) => { l.weapons[i] = id; },
  });
  const BAYS = [
    plain('body', 'Chassis', 'Body', CATALOG.bodies),
    plain('material', 'Chassis', 'Hull', CATALOG.materials),
    plain('size', 'Chassis', 'Size', CATALOG.sizes),
    weapon(0), weapon(1),
    ...Array.from({ length: MODULE_SLOTS }, (_, i) => moduleBay(i)),
    plain('reactor', 'Power', 'Reactor', CATALOG.reactor),
    plain('battery', 'Power', 'Battery', CATALOG.battery),
  ];
  let bay = BAYS[0];

  const entriesFor = (b) => [...(b.none ? [NONE] : []), ...b.list];
  const entryFor = (b, id) => entriesFor(b).find((e) => e.id === id) || { id, name: id, desc: '', cost: 0, total: 0 };
  const current = (b) => entryFor(b, b.read(loadout));
  const used = () => loadoutCost(loadout);
  // Points short of affording `entry` in place of what the bay holds now (0 when it fits).
  const shortBy = (b, entry) => Math.max(0, (entry.total || 0) - (current(b).total || 0) - (BUDGET - used()));
  const copy = (l) => ({ ...l, weapons: [...l.weapons], modules: [...l.modules], power: { ...l.power }, config: { ...l.config } });

  // ---- top bar ----
  const acctName = h('strong.hg-acct-name');
  const acctNote = h('span.hg-acct-note');
  const createBtn = h('button.btn.btn-sm', { type: 'button', onclick: () => onCreateAccount?.() }, 'Create account');
  const settingsBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => onSettings?.(e.currentTarget) }, 'Settings');
  const signOutBtn = h('button.btn.btn-quiet.btn-sm.hg-signout', { type: 'button', onclick: () => onSignOut?.() }, 'Sign out');
  const top = h('header.hg-top',
    h('span.hg-logo', 'Combantics'),
    h('span.hg-crumb.lbl', 'Loadout bay'),
    h('div.hg-acct', acctName, acctNote, createBtn, settingsBtn, signOutBtn),
  );

  // ---- left: bays ----
  const bayEls = new Map();
  const baysEl = h('nav.hg-bays', { 'aria-label': 'Bays' });
  let group = null;
  for (const b of BAYS) {
    if (b.group !== group) { group = b.group; baysEl.append(h('p.lbl.hg-bay-g', group)); }
    const name = h('span.hg-bay-n');
    const cost = h('span.hg-bay-c.num');
    const icon = h('span.hg-bay-i');
    const el = h('button.hg-bay', { type: 'button', 'data-bay': b.key, title: 'Right-click to clear', onclick: () => selectBay(b, true), oncontextmenu: (e) => { e.preventDefault(); clearBay(b); } },
      icon, h('span.hg-bay-l', b.label), name, cost);
    bayEls.set(b.key, { el, name, cost, icon, shown: null });
    baysEl.append(el);
  }

  // ---- centre: the selected bay's tech tree and the node detail ----
  const treeTitle = h('h2.hg-tree-t');
  const treeEl = h('div.hg-tree', { role: 'radiogroup', onkeydown: treeKeys });
  const dName = h('span.hg-d-name');
  const dCost = h('span.hg-d-cost.num');
  const dState = h('span.hg-d-state.lbl');
  const dFacts = h('p.hg-d-facts.num');
  const dDesc = h('p.hg-d-desc');
  const dMove = h('p.hg-d-move');
  const settingsEl = h('div.hg-set');
  const detail = h('section.hg-detail', { 'aria-live': 'polite' },
    h('div.hg-d-head', dName, dCost, dState), dFacts, dDesc, dMove);
  const centre = h('section.hg-centre', { 'aria-label': 'Tech tree' },
    h('div.hg-tree-h', treeTitle, h('span.hg-tree-hint', 'Upgrades branch to the right. Owning one pays for everything before it.')),
    h('div.hg-tree-scroll', treeEl), detail, settingsEl);

  // Power control: mode toggle + rate slider + one-line readout. Built once and updated in place so a slider being
  // dragged is never replaced under the pointer.
  const pw = (() => {
    const label = h('span.hg-pw-l');
    const modeBtns = [['flat', 'Energy/s'], ['pct', '% of energy']].map(([m, text]) => h('button', {
      type: 'button', 'data-mode': m, 'aria-pressed': 'false', onclick: () => setPower(bay.key, { mode: m }),
    }, text));
    const range = h('input.hg-pw-range', {
      type: 'range', step: '1',
      oninput: (e) => setPower(bay.key, { mode: loadout.power[bay.key]?.mode || 'flat', value: Number(e.target.value) }),
      onchange: () => sound.play('click'),
    });
    const value = h('span.num.hg-pw-v');
    const readout = h('p.hg-pw-read');
    const el = h('div.hg-pw', { hidden: true },
      h('div.hg-pw-ctl', label, h('div.seg.seg-sm', { role: 'group' }, modeBtns), range, value), readout);
    return { el, label, modeBtns, range, value, readout };
  })();

  // Build options (loadout.config) of the module families that have them.
  const dashBtns = [['keys', 'Movement keys'], ['mouse', 'Mouse cursor']].map(([v, text]) => h('button', {
    type: 'button', 'aria-pressed': 'false', 'data-v': v, onclick: () => setConfig({ dashAim: v }, true),
  }, text));
  const dashNote = h('p.hg-pw-read');
  const dashSet = h('div.hg-pw', { hidden: true },
    h('div.hg-cfg', h('span.hg-pw-l', 'Aim with'), h('div.seg.seg-sm', { role: 'group', 'aria-label': 'Dash aim' }, dashBtns)), dashNote);
  const repBtns = [[true, 'Auto'], [false, 'Key only']].map(([v, text]) => h('button', {
    type: 'button', 'aria-pressed': 'false', onclick: () => setConfig({ repairAuto: v }, true),
  }, text));
  const repRange = h('input.hg-pw-range', {
    type: 'range', min: '5', max: '100', step: '5', 'aria-label': 'Auto-repair above this percentage of energy',
    oninput: (e) => setConfig({ repairAt: Number(e.target.value) }), onchange: () => sound.play('click'),
  });
  const repVal = h('span.num.hg-pw-v');
  const repNote = h('p.hg-pw-read');
  const repSet = h('div.hg-pw', { hidden: true },
    h('div.hg-pw-ctl', h('span.hg-pw-l', 'Start'), h('div.seg.seg-sm', { role: 'group', 'aria-label': 'Repair start' }, repBtns), repRange, repVal), repNote);
  const shBtns = [[true, 'Auto'], [false, 'Key only']].map(([v, text]) => h('button', {
    type: 'button', 'aria-pressed': 'false', onclick: () => setConfig({ shieldAuto: v }, true),
  }, text));
  const shRange = h('input.hg-pw-range', {
    type: 'range', min: '5', max: '100', step: '5', 'aria-label': 'Field up above this percentage of energy',
    oninput: (e) => setConfig({ shieldAt: Number(e.target.value) }), onchange: () => sound.play('click'),
  });
  const shVal = h('span.num.hg-pw-v');
  const shNote = h('p.hg-pw-read');
  const shSet = h('div.hg-pw', { hidden: true },
    h('div.hg-pw-ctl', h('span.hg-pw-l', 'Field up'), h('div.seg.seg-sm', { role: 'group', 'aria-label': 'Shield start' }, shBtns), shRange, shVal), shNote);
  settingsEl.append(pw.el, dashSet, repSet, shSet);

  // ---- right: schematic, numbers, points, controls, drop ----
  const canvas = h('canvas.hg-canvas', { role: 'img', 'aria-label': 'Schematic of the selected build' });
  const pvName = h('span.hg-pv-name');
  const pvOver = h('span.hg-pv-over', { hidden: true });
  const buildEl = h('div.hg-build', { 'aria-label': 'This build' });   // the whole build as icons, as the scoreboard shows it
  const pvCap = h('p.hg-pv-cap', { hidden: true }, h('span.lbl', 'Preview'), pvName, pvOver);
  const pvRows = h('dl.hg-pv-rows');
  const pvPanel = h('div.hg-pv-panel', { hidden: true, 'aria-live': 'polite' }, pvRows);
  const statEls = {};
  const stats = h('dl.hg-stats', ['Hull', 'Mass', 'Energy', 'Regen'].map((k) => h('div', h('dt.lbl', k), statEls[k] = h('dd.num', '—'))));
  const meterFill = h('i');
  const pointsNum = h('span.num.hg-points-n');
  const budgetMsg = h('p.hg-budget-msg', { role: 'status' });
  const meter = h('div.hg-points', { role: 'meter', 'aria-label': 'Build points', 'aria-valuemin': '0', 'aria-valuemax': String(BUDGET) },
    h('span.lbl', 'Points'), h('span.hg-meter', { 'aria-hidden': 'true' }, meterFill), pointsNum);
  const keys = h('dl.hg-keys');
  const randomBtn = h('button.btn.btn-quiet.hg-random', { type: 'button', onclick: randomise }, 'Randomise');
  const saveStatus = h('p.hg-save', { role: 'status' });
  const notice = h('p.hg-notice', { hidden: true }, 'Changes apply when you respawn. While you are down, you stay out until you close this.');
  const dropErr = h('p.error', { role: 'alert', hidden: true });
  const dropBtn = h('button.btn.btn-hot.hg-drop', { type: 'button', onclick: drop }, 'Drop in');
  const leaveBtn = h('button.btn.btn-quiet.hg-leave', { type: 'button', hidden: true, onclick: () => onLeave?.() }, 'Leave match');
  const side = h('aside.hg-side',
    h('div.hg-canvas-wrap', canvas, pvCap, pvPanel),
    buildEl,
    stats,
    meter, budgetMsg,
    h('section.hg-controls', { 'aria-label': 'Controls' },
      h('div.hg-row-h', h('p.lbl', 'Controls'), h('button.hg-link', { type: 'button', onclick: () => onControls?.() }, 'Edit')),
      keys),
    dropErr,
    h('div.hg-actions', randomBtn, leaveBtn, dropBtn),
    saveStatus, notice,
  );

  clear(root).append(h('div.hg-frame', top, h('div.hg-main', baysEl, centre, side)));

  const preview = createPreview(canvas);

  // ---- detail ----
  function showDetail(b, entry) {
    const cur = current(b);
    clear(dName).append(h('span.hg-d-ic', partIcon(iconKind(b), entry.id)), entry.name);
    const none = entry.id === 'none';
    dCost.textContent = none ? '' : entry.total ? `${entry.total} pt${entry.total > 1 ? 's' : ''}${entry.parent ? ` (+${entry.cost})` : ''}` : 'free';
    const short = entry.id === cur.id ? 0 : shortBy(b, entry);
    dState.textContent = entry.id === cur.id ? 'Fitted' : short ? `Needs ${short} more` : '';
    dState.classList.toggle('is-on', entry.id === cur.id);
    dState.classList.toggle('is-short', !!short);
    dFacts.textContent = nodeFacts(b, entry);
    dDesc.textContent = entry.desc || '';
    dMove.textContent = entry.moveCost ? `Movement: ${entry.moveCost}` : entry.power && b.key === 'body' ? 'Movement: by its thrust setting, below.' : '';
    dMove.hidden = !dMove.textContent;
  }

  // Which icon family a bay's entries belong to.
  function iconKind(b) { return b.key.startsWith('weapon') ? 'weapon' : b.module ? 'module' : b.key; }

  // ---- tree ----
  function node(b, entry, cur, owned) {
    const on = entry.id === cur.id;
    const short = on ? 0 : shortBy(b, entry);
    const none = entry.id === 'none';
    return h('button.node', {
      type: 'button', role: 'radio', 'aria-checked': String(on), tabIndex: on ? 0 : -1, 'data-id': entry.id,
      class: [none ? 'is-none' : '', owned.has(entry.id) ? 'is-owned' : '', short ? 'is-short' : ''].filter(Boolean).join(' ') || null,
      title: short ? `Needs ${short} more point${short > 1 ? 's' : ''}` : owned.has(entry.id) ? 'Owned: part of your upgrade' : null,
      onclick: () => choose(b, entry),
      oncontextmenu: (e) => { e.preventDefault(); clearBay(b); },
      onpointerenter: () => hoverNode(b, entry),
      onpointerleave: () => leaveNode(b),
      onfocus: () => hoverNode(b, entry),
      onblur: () => leaveNode(b),
    },
    h('span.node-ic', partIcon(iconKind(b), entry.id)),
    h('span.node-nm', entry.name),
    none ? null : h('span.node-cost.num', entry.cost ? `+${entry.cost}` : 'free'),
    h('span.node-ft', none ? 'leave this bay empty' : nodeFacts(b, entry)));
  }

  // A tree as nested groups: a node, then its upgrades stacked to its right, joined by connector lines.
  function treeGroup(b, list, entry, cur, owned) {
    const kids = list.filter((e) => e.parent === entry.id);
    return h('div.tg', node(b, entry, cur, owned),
      kids.length ? h('div.tg-kids', kids.map((k) => h('div.tg-kid', treeGroup(b, list, k, cur, owned)))) : null);
  }

  function renderTree(keepFocus) {
    const hadFocus = keepFocus && treeEl.contains(document.activeElement);
    const list = bay.list, cur = current(bay);
    const owned = new Set();
    for (let p = cur.parent, guard = 0; p && guard < 16; p = list.find((e) => e.id === p)?.parent, guard++) owned.add(p);
    const ids = new Set(list.map((e) => e.id));
    const roots = list.filter((e) => !e.parent || !ids.has(e.parent));
    treeTitle.textContent = bay.label;
    treeEl.setAttribute('aria-label', `${bay.label} options`);
    clear(treeEl);
    if (bay.none) treeEl.append(h('div.tg', node(bay, NONE, cur, owned)));
    if (bay.classes) {
      for (const [cls, title] of WEAPON_CLASSES) {
        const mine = roots.filter((r) => (r.class || 'melee') === cls);
        if (!mine.length) continue;
        treeEl.append(h('p.lbl.hg-tree-sec', title));
        for (const r of mine) treeEl.append(treeGroup(bay, list, r, cur, owned));
      }
    } else {
      for (const r of roots) treeEl.append(treeGroup(bay, list, r, cur, owned));
    }
    showDetail(bay, cur);
    renderSettings();
    if (hadFocus) treeEl.querySelector('[aria-checked="true"]')?.focus();
  }

  function renderBays() {
    clear(buildEl).append(buildIcons(loadout, { all: true }));
    for (const b of BAYS) {
      const rec = bayEls.get(b.key), { el, name, cost } = rec;
      const cur = current(b);
      if (rec.shown !== cur.id) { rec.shown = cur.id; clear(rec.icon).append(partIcon(iconKind(b), cur.id)); }
      name.textContent = cur.name;
      cost.textContent = cur.total ? String(cur.total) : '';
      el.classList.toggle('is-on', b === bay);
      el.classList.toggle('is-empty', cur.id === 'none');
      el.setAttribute('aria-current', b === bay ? 'true' : 'false');
    }
  }

  function selectBay(b, click = false) {
    if (b === bay) return;
    endPreview();
    bay = b;
    if (click) sound.play('click');
    renderBays();
    renderTree(false);
    if (!reducedMotion()) { treeEl.classList.remove('is-fresh'); void treeEl.offsetWidth; treeEl.classList.add('is-fresh'); }
  }

  // ---- settings of the fitted part ----
  function renderSettings() {
    const entry = current(bay);
    // Power
    const power = POWER_SLOTS.has(bay.key) ? entry.power : null;
    const set = power && loadout.power[bay.key];
    pw.el.hidden = !set;
    if (set) {
      const reactor = system('reactor', loadout.reactor), battery = system('battery', loadout.battery);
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
    // Dash aim
    const c = loadout.config, fitted = entry.id !== 'none';
    dashSet.hidden = !(bay.module && fitted && rootOfModule(entry.id) === 'dash');
    if (!dashSet.hidden) {
      dashBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === c.dashAim)));
      dashNote.textContent = c.dashAim === 'mouse'
        ? 'Press the dash key: you go at the cursor at once. Movement keys keep steering.'
        : 'Hold the dash key, aim with the movement keys, release to go.';
    }
    // Repair threshold
    repSet.hidden = !(bay.module && fitted && rootOfModule(entry.id) === 'repair');
    if (!repSet.hidden) {
      repBtns.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === !!c.repairAuto)));
      repRange.disabled = !c.repairAuto;
      if (document.activeElement !== repRange || +repRange.value !== c.repairAt) repRange.value = String(c.repairAt);
      repRange.style.setProperty('--fill', `${((c.repairAt - 5) / 95) * 100}%`);
      repVal.textContent = c.repairAuto ? `${c.repairAt}%` : '—';
      const key = firstKey('repair') || 'unbound';
      repNote.textContent = c.repairAuto
        ? `Repairs by itself while energy is at or above ${c.repairAt}% of the battery. ${key} switches it on below that.`
        : `Repairs only when you switch it on with ${key}.`;
    }
    // Shield threshold
    shSet.hidden = !(bay.module && fitted && rootOfModule(entry.id) === 'shield');
    if (!shSet.hidden) {
      shBtns.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === !!c.shieldAuto)));
      shRange.disabled = !c.shieldAuto;
      if (document.activeElement !== shRange || +shRange.value !== c.shieldAt) shRange.value = String(c.shieldAt);
      shRange.style.setProperty('--fill', `${((c.shieldAt - 5) / 95) * 100}%`);
      shVal.textContent = c.shieldAuto ? `${c.shieldAt}%` : '—';
      const key = firstKey('shield') || 'unbound';
      shNote.textContent = c.shieldAuto
        ? `The field is up while energy is at or above ${c.shieldAt}% of the battery, so deflecting never drains you past that. ${key} holds it up below that.`
        : `The field is up only when you switch it on with ${key}.`;
    }
  }

  // ---- preview on hover / focus ----
  // The numbers that differ between two builds, as [label, from, to] rows over the schematic's foot.
  async function compareBuilds(base, next) {
    const rows = [];
    const push = (label, a, b) => { if (a !== b) rows.push([label, a, b]); };
    const R0 = system('reactor', base.reactor), R1 = system('reactor', next.reactor);
    const regen = (r) => (r.dynamo ? `≈${r.dynamo}/s per m/s` : `${r.regen}/s`);
    push('Regen', regen(R0), regen(R1));
    push('Max draw', `${R0.maxDraw}/s`, `${R1.maxDraw}/s`);
    push('Radiation', R0.rads ? 'drains hull' : 'none', R1.rads ? 'drains hull' : 'none');
    const B0 = system('battery', base.battery), B1 = system('battery', next.battery);
    push('Weapon energy', pct(B0.weaponCost), pct(B1.weaponCost));
    push('Leak', B0.leak ? `${pct(B0.leak)} every ~10 s` : 'none', B1.leak ? `${pct(B1.leak)} every ~10 s` : 'none');
    for (const b of BAYS) {
      if (!b.none && b.key !== 'body') continue;
      const P0 = entryFor(b, b.read(base)), P1 = entryFor(b, b.read(next));
      if (P0.id === P1.id) continue;
      const say = (P) => (P.id === 'none' ? 'none' : nodeFacts(b, P) || P.name);
      push(b.label, say(P0), say(P1));
      if (POWER_SLOTS.has(b.key)) {
        // "54 N·m of torque" -> "54 N·m": the row label already says what it is.
        const out = (P, R) => (P?.power ? outputText(P, P.power.k * Math.min(P.power.max, R.maxDraw)).replace(/ of [\w ]+$/, '') : '—');
        const label = (P1.power || P0.power)?.label;
        if (label) push(`Max ${label.toLowerCase()}`, out(P0, R0), out(P1, R1));
      }
    }
    const [m0, m1] = await Promise.all([measure(base), measure(next)]);
    if (m0 && m1) {
      push('Hull', String(m0.hp), String(m1.hp));
      push('Energy', String(m0.energy), String(m1.energy));
      const d = m1.mass - m0.mass;
      if (Math.abs(d) >= 0.05) rows.push(['Mass', `${fmtMass(m0.mass)} kg`, `${fmtMass(m1.mass)} kg (${d > 0 ? '+' : '−'}${fmtMass(Math.abs(d))})`]);
    }
    return rows.slice(0, 7);
  }

  let pvToken = 0, leaveTimer = 0;
  function hoverNode(b, entry) {
    clearTimeout(leaveTimer);
    showDetail(b, entry);
    const mine = ++pvToken;
    if (entry.id === b.read(loadout)) { endPreview(); return; }
    // The current build with this one node swapped in. Over budget it is still drawn as asked, and flagged.
    const next = copy(loadout);
    b.write(next, entry.id);
    if (POWER_SLOTS.has(b.key)) delete next.power[b.key];
    const over = loadoutCost(next) - BUDGET;
    const shown = over > 0 ? next : normalizeLoadout(next);
    preview.set(shown);
    pvName.textContent = entry.name;
    pvOver.textContent = over > 0 ? `over budget by ${over}` : '';
    pvOver.hidden = over <= 0;
    pvCap.hidden = false;
    compareBuilds(loadout, shown).then((rows) => {
      if (mine !== pvToken) return;
      clear(pvRows);
      for (const [label, a, bb] of rows) pvRows.append(h('div', h('dt', label), h('dd', h('span.from', a), ' → ', h('b', bb))));
      pvPanel.hidden = !rows.length;
    });
  }
  function leaveNode(b) {
    // A short grace period, so sliding from one node to the next does not flash the real build in between.
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => { if (b === bay) showDetail(b, current(b)); endPreview(); }, 80);
  }
  // Back to the real build (redrawn only if a preview was showing).
  function endPreview(redraw = true) {
    clearTimeout(leaveTimer);
    if (redraw && !pvCap.hidden) preview.set(loadout);
    pvToken++;
    pvCap.hidden = true;
    pvPanel.hidden = true;
  }

  // ---- numbers, meter, controls ----
  let statToken = 0;
  function renderStats() {
    const mine = ++statToken, R = system('reactor', loadout.reactor);
    statEls.Regen.textContent = R.dynamo ? 'by speed' : `${R.regen}/s`;
    measure(loadout).then((m) => {
      if (mine !== statToken || !m) return;
      statEls.Hull.textContent = String(m.hp);
      statEls.Mass.textContent = `${fmtMass(m.mass)} kg`;
      statEls.Energy.textContent = String(m.energy);
    });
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
    const find = (list, id) => (CATALOG[list] || []).find((e) => e.id === id) || null;
    const rootEntry = (list, id) => { let e = find(list, id); while (e?.parent) e = find(list, e.parent); return e; };
    const body = find('bodies', loadout.body) || {};
    const floats = body.floats ?? rootEntry('bodies', loadout.body)?.floats;
    const keysOf = (id) => codesOf(id).map(shortKey);
    const one = (id) => keysOf(id).slice(0, 2).map((k) => [k]);
    const move = ['up', 'left', 'down', 'right'].map(firstKey).filter(Boolean);
    const lines = [['Move', move]];
    if (!floats) lines.push(['Jump', keysOf('jump')]);
    const weapons = loadout.weapons.map((w) => find('weapons', w));
    if (weapons.some((w) => w && (w.class || 'melee') === 'melee')) {
      lines.push(['Spin sword', ...pairs('spinCcw', 'spinCw')]);
      lines.push(['Brake sword', ...keysOf('brake').map((k) => [k])]);
    }
    else if (weapons.some((w) => w)) lines.push([weapons.some((w) => w?.scope) ? 'Steady aim + laser (hold)' : 'Steady aim (hold)', ...one('brake')]);
    // Guns fire on their mount's fire key.
    weapons.forEach((w, i) => {
      if (!w || (w.class || 'melee') === 'melee') return;
      lines.push([`${w.name}${w.id === 'pulse' ? ' (hold to charge)' : w.id === 'pulseAuto' ? ' (hold)' : ''}`, ...one(i ? 'fire2' : 'fire1')]);
    });
    if (weapons.some((w) => w?.class === 'ballistic')) lines.push(['Reload', ...one('reload')]);
    for (const id of loadout.modules) {
      const m = find('modules', id);
      if (m && !m.passive) lines.push([m.name, ...one(MODULE_ACTION[m.btn] || 'dash')]);
    }
    // Power keys, for the powered parts this build has: "Thrust − +", "Spin − +".
    if (body.power) lines.push([`${body.power.label} − +`, [firstKey('movePowerDown') || '—', firstKey('movePowerUp') || '—'], null]);
    const wp = weapons.map((w) => w?.power).find(Boolean);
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
  keybinds.on(() => { renderKeys(); renderSettings(); });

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
    renderBays();
    renderTree(keepFocus);
    renderMeter();
    renderStats();
    renderKeys();
  }

  // ---- behaviour ----
  function treeKeys(e) {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation();
    // Arrow keys only move focus here (a tree has options you may not afford); Space / Enter chooses.
    const items = [...treeEl.querySelectorAll('[role="radio"]')];
    const i = Math.max(0, items.indexOf(document.activeElement));
    const next = items[(i + delta + items.length) % items.length];
    items.forEach((b) => { b.tabIndex = b === next ? 0 : -1; });
    next.focus();
  }

  function choose(b, entry) {
    if (b.read(loadout) === entry.id) return;
    const short = shortBy(b, entry);
    if (short > 0) {
      flagBudget(`${entry.name} needs ${short} more point${short > 1 ? 's' : ''}. Step something else down first.`);
      sound.play('deny');
      return;
    }
    const next = copy(loadout);
    b.write(next, entry.id);
    // A different part starts from its own default power setting, not the last part's.
    if (POWER_SLOTS.has(b.key)) delete next.power[b.key];
    apply(next, true);
    sound.play('click');
  }

  // Right-click: empty the bay, or where a bay cannot be empty, put its free starting part back.
  function clearBay(b) {
    const blank = b.none ? NONE : b.list.find((e) => !e.parent && !e.cost) || b.list[0];
    if (blank) choose(b, blank);
  }

  function setPower(slot, setting) {
    const next = copy(loadout);
    next.power[slot] = setting;
    const changedMode = setting.mode !== loadout.power[slot]?.mode;
    // A dragged slider fires many times a second: show each value at once, tell the game once it settles.
    apply(next, true, !changedMode);
    if (changedMode) sound.play('click');
  }

  function setConfig(patch, click = false) {
    const next = copy(loadout);
    Object.assign(next.config, patch);
    apply(next, true, !click);
    if (click) sound.play('click');
  }

  let changeTimer = 0;
  function apply(next, keepFocus, settle = false) {
    const over = loadoutCost(next) > BUDGET;
    loadout = normalizeLoadout(next);
    // normalizeLoadout steps upgrades back down when a build is over budget; say so rather than hide it.
    if (over) flagBudget('Over budget: some upgrades were stepped back to fit.');
    clearTimeout(changeTimer);
    if (settle) {
      // Only a setting moved: the tree stays as it is (and the slider under the pointer with it).
      renderSettings();
      changeTimer = setTimeout(() => onChange?.(loadout), 250);
      return;
    }
    endPreview(false);
    render(keepFocus);
    preview.set(loadout);
    onChange?.(loadout);
  }

  function randomise() {
    sound.play('click');
    let next = randomLoadout();
    // The dice can land on the same build; a few more throws make the button feel alive.
    for (let i = 0; i < 6 && JSON.stringify(next) === JSON.stringify(loadout); i++) next = randomLoadout();
    next.config = { ...loadout.config };   // how you like your controls is not the dice's business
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
    setLoadout(next) { loadout = normalizeLoadout(next); render(); if (!root.hidden) preview.set(loadout); },
    getLoadout: () => loadout,
    setSaveStatus(text, bad = false) { saveStatus.textContent = text || ''; saveStatus.classList.toggle('is-bad', !!bad); },
    contains: (el) => root.contains(el),
  };
}
