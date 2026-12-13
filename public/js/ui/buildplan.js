// The hangar's planning row: which build (named, up to MAX_BUILDS) and which level of it the tree below is editing.
// ui/hangar.js owns the builds document (shared/builds.js) and does what these ask; this file only draws and asks.
//
//   createBuildBar({ onSelect(i), onFree(), onSave(), onAdd(), onDuplicate(), onDelete(), onRename(name) })
//     -> { el, render(doc, { free, canSave }) }
//     An Unsaved key (the loadouts being tried, in no build) and a key per build (the one in use is down), and
//     Rename, Duplicate, Delete (two presses), New build; on Unsaved, Save as build and New build.
//   createLevelRail({ onPick(level), onCarry() }) -> { el, render(state), setRun(el | null) }
//     A key per level of the lobby's range. state: { range: { start, max }, level (being edited), play (the level
//     flown next: the run's, or the start before a match), build, inRun }. A level with its own loadout is drawn
//     solid, one that inherits is quiet; the line beside the rail says which, in words. Carry up copies the level to
//     the levels above that inherit it. setRun: the between-lives line (ui/debrief.js runLine), at the row's end.
import { h, clear } from './dom.js';
import { sound } from '../sound.js';
import { contextMenu } from './contextmenu.js';
import { presetAt, carryTargets, levelsOf, canAdd, MAX_BUILDS, NAME_MAX } from '/shared/builds.js';

const ARM_MS = 3000;   // how long Delete stays armed after its first press

export function createBuildBar({ onSelect, onFree, onSave, onAdd, onDuplicate, onDelete, onRename } = {}) {
  let doc = null, free = false, armed = false, armTimer = 0;
  const tabs = h('div.bp-tabs', { role: 'group', 'aria-label': 'Builds' });
  const renameBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => startRename() }, 'Rename');
  const dupBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => { sound.play('click'); onDuplicate?.(); } }, 'Duplicate');
  const delBtn = h('button.btn.btn-danger.btn-sm', { type: 'button', onclick: () => del(), onblur: () => disarm() }, 'Delete');
  const addBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => { sound.play('click'); onAdd?.(); } }, 'New build');
  const saveBtn = h('button.btn.btn-sm', { type: 'button', onclick: () => { sound.play('click'); onSave?.(); } }, 'Save as build');
  const acts = h('div.bp-acts', saveBtn, renameBtn, dupBtn, delBtn, addBtn);

  // Renaming: a small form in place of the keys, with its own visible label.
  const input = h('input.input.bp-name-in', { id: 'bp-name', type: 'text', maxlength: String(NAME_MAX), autocomplete: 'off', spellcheck: 'false' });
  const form = h('form.bp-rename', { hidden: true, onsubmit: (e) => { e.preventDefault(); finishRename(true); } },
    h('label.lbl', { for: 'bp-name' }, 'Name'), input,
    h('button.btn.btn-sm', { type: 'submit' }, 'Save'),
    h('button.btn.btn-quiet.btn-sm', { type: 'button', onclick: () => finishRename(false) }, 'Cancel'));
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finishRename(false); } });
  const el = h('div.bp-builds', tabs, acts, form);

  function startRename() {
    if (!doc) return;
    sound.play('click');
    input.value = doc.builds[doc.active].name;
    acts.hidden = true;
    form.hidden = false;
    input.focus();
    input.select();
  }
  function finishRename(save) {
    if (form.hidden) return;
    form.hidden = true;
    acts.hidden = false;
    if (save) onRename?.(input.value);
    renameBtn.focus({ preventScroll: true });
  }
  function disarm() {
    clearTimeout(armTimer);
    armed = false;
    delBtn.classList.remove('is-armed');
    if (doc) delBtn.textContent = 'Delete';
  }
  function del() {
    if (!doc || doc.builds.length <= 1) return;
    if (!armed) {
      armed = true;
      delBtn.classList.add('is-armed');
      delBtn.textContent = `Delete ${doc.builds[doc.active].name}?`;
      armTimer = setTimeout(disarm, ARM_MS);
      return;
    }
    disarm();
    sound.play('click');
    onDelete?.();
  }

  // A build's right-click menu. Rename, Duplicate and Delete act on the build in use, so a menu on another tab
  // switches to it first (the hangar redraws this bar at once).
  function tabMenu(i) {
    if (!doc?.builds[i]) return null;
    const name = doc.builds[i].name, on = !free && i === doc.active, full = !canAdd(doc);
    const first = (fn) => () => { if (!on) onSelect?.(i); fn(); };
    return [
      { label: on ? 'In use' : `Use ${name}`, disabled: on, run: () => { sound.play('click'); onSelect?.(i); } },
      'sep',
      { label: 'Rename…', run: first(() => startRename()) },
      { label: 'Duplicate', disabled: full, hint: full ? `${MAX_BUILDS} max` : null, run: first(() => { sound.play('click'); onDuplicate?.(); }) },
      { label: `Delete ${name}`, confirm: `Delete ${name}? Click again`, danger: true, disabled: doc.builds.length <= 1,
        hint: doc.builds.length <= 1 ? 'only build' : null, run: first(() => { sound.play('click'); onDelete?.(); }) },
      'sep',
      { label: 'New build', disabled: full, run: () => { sound.play('click'); onAdd?.(); } },
    ];
  }

  function render(next, { free: f = false, canSave = false } = {}) {
    doc = next;
    free = f;
    disarm();
    const hadTab = tabs.contains(document.activeElement);
    clear(tabs);
    tabs.append(h('button.bp-tab.bp-tab-free', {
      type: 'button', 'aria-pressed': String(free), title: 'What you are trying now, in no saved build',
      onclick: () => { if (!free) { sound.play('click'); onFree?.(); } },
    }, h('span.bp-tab-t', 'Unsaved')));
    doc.builds.forEach((b, i) => {
      const on = !free && i === doc.active;
      const tab = h('button.bp-tab', {
        type: 'button', 'aria-pressed': String(on), title: b.name,
        onclick: () => { if (!on) { sound.play('click'); onSelect?.(i); } },
      }, h('span.bp-tab-t', b.name));
      contextMenu(tab, () => tabMenu(i));
      tabs.append(tab);
    });
    if (hadTab) tabs.children[free ? 0 : doc.active + 1]?.focus({ preventScroll: true });
    saveBtn.hidden = !free;
    renameBtn.hidden = dupBtn.hidden = delBtn.hidden = free;
    saveBtn.disabled = !canSave;
    saveBtn.title = canSave ? 'Keep these loadouts as a build of their own' : !canAdd(doc) ? `At most ${MAX_BUILDS} builds` : 'Change something first';
    const one = doc.builds.length <= 1, full = !canAdd(doc);
    delBtn.disabled = one;
    delBtn.title = one ? 'Your only build cannot be deleted' : '';
    dupBtn.disabled = full;
    addBtn.disabled = full;
    dupBtn.title = addBtn.title = full ? `At most ${MAX_BUILDS} builds` : '';
  }

  return { el, render };
}

const rangeText = (list) => (list.length > 1 ? `${list[0]}–${list[list.length - 1]}` : String(list[0]));

export function createLevelRail({ onPick, onCarry } = {}) {
  let state = null;
  const rail = h('div.bp-rail', { role: 'group', 'aria-label': 'Levels of this build' });
  const note = h('p.bp-note');
  const carryBtn = h('button.btn.btn-quiet.btn-sm.bp-carry', { type: 'button', onclick: () => { sound.play('click'); onCarry?.(); } }, 'Carry up');
  const runSlot = h('div.bp-run', { hidden: true });
  const el = h('div.bp-levels', h('span.lbl.bp-l', { 'aria-hidden': 'true' }, 'Level'), rail, note, carryBtn, runSlot);

  // Arrow keys move along the rail and pick (one tab stop: the level being edited).
  rail.addEventListener('keydown', (e) => {
    if (!state) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -99, End: 99 }[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    const { start, max } = state.range;
    const to = Math.max(start, Math.min(max, state.level + step));
    if (to !== state.level) onPick?.(to);
    rail.querySelector(`[data-level="${to}"]`)?.focus({ preventScroll: true });
  });

  // A level's right-click menu: edit it, and (for the level being edited, with its own build) Carry up.
  function levelMenu(n) {
    if (!state) return null;
    const { range: { max }, level, build } = state;
    const p = presetAt(build, n);
    const up = n === level && p.own ? carryTargets(build, level, max) : [];
    return [
      { label: n === level ? `Editing level ${n}` : `Edit level ${n}`, disabled: n === level, run: () => { sound.play('click'); onPick?.(n); } },
      up.length ? { label: `Carry up to ${rangeText(up)}`, run: () => { sound.play('click'); onCarry?.(); } } : null,
    ];
  }

  function render(next) {
    state = next;
    const { range: { start, max }, level, play, build, inRun } = state;
    const had = rail.contains(document.activeElement);
    const own = new Set(levelsOf(build));
    clear(rail);
    for (let n = start; n <= max; n++) {
      const p = own.has(n) ? null : presetAt(build, n);
      const says = own.has(n) ? 'its own build' : p.from == null ? 'the starter build' : `same as level ${p.from}`;
      const key = h(`button.bp-lv${own.has(n) ? '.is-own' : '.is-inh'}${n === play ? '.is-play' : ''}`, {
        type: 'button', 'data-level': String(n), tabIndex: n === level ? 0 : -1, 'aria-pressed': String(n === level),
        'aria-label': `Level ${n}, ${says}${n === play ? (inRun ? ', the level you fly next' : ', where a run starts') : ''}`,
        title: `Level ${n}: ${says}`,
        onclick: () => { if (n !== level) { sound.play('click'); onPick?.(n); } },
      }, String(n));
      contextMenu(key, () => levelMenu(n));
      rail.append(key);
    }
    if (had) rail.querySelector(`[data-level="${level}"]`)?.focus({ preventScroll: true });

    const p = presetAt(build, level);
    let text = p.own ? `Level ${level} has its own build.` : p.from == null ? `Level ${level} flies the starter build until you change something.`
      : `Level ${level} flies level ${p.from}'s build until you change something.`;
    if (level !== play) text += inRun ? ` You fly level ${play} next.` : ` A run starts at level ${play}.`;
    note.textContent = text;

    const up = p.own ? carryTargets(build, level, max) : [];
    carryBtn.hidden = !up.length;
    if (up.length) {
      carryBtn.textContent = `Carry up to ${rangeText(up)}`;
      carryBtn.title = `Give level${up.length > 1 ? 's' : ''} ${rangeText(up)} a copy of this build of their own, so later changes here stay at level ${level}`;
    }
  }

  return {
    el, render,
    setRun(line) { clear(runSlot); if (line) runSlot.append(line); runSlot.hidden = !line; },
  };
}
