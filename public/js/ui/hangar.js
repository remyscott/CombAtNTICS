// The hangar: a build planner, drawn as one canvas. The mech sits in the middle, lit by the game's own renderer, and
// every slot's upgrade tree grows out from a seed on a ring round it (ui/hangarring.js draws and drives it,
// ui/ringlayout.js lays it out). A seed a slot, evenly spaced, clockwise from the top:
//   Body, Hull, Size, Armor, Weapon 1, Weapon 2, Module 1, Module 2, Reactor, Battery
// An empty slot's seed is a quiet "+": opening it costs nothing, only what goes in it. On the whole ring each tree
// shows what is fitted and, greyed, the next upgrades from it; fly into a tree (click its seed) to see all of it. The
// part under the pointer shows its name and cost and a card with what it does, and the mech tries it on. A fitted
// part's mods (and its options: dash aim, blade steering) sit round it as small chips, named once its tree is open.
// Over the canvas only a little chrome: the build chip (top left: builds and levels behind it), this build's
// controls on a board standing on the floor right of the ring (click a keycap to rebind it), the game Drop in joins (top centre: the lobby's name, its map and who is in it), at the bottom the points and
// the build's numbers, and Drop in itself inside the foot of the points ring round the mech. Enter arms Drop in and a
// second Enter drops (a click on the key drops at once).
// The same element is the full page before a match and the Esc overlay during one (mode 'overlay'); after a death it
// opens on the level about to be flown, with the active build, and a change made there is saved to that level of
// that build. Before the game has booted (or without WebGL) the mech is the 2D schematic and the ring is drawn in 2D
// over it (ui/preview.js); otherwise both are Phaser, in a match too (the stage scene draws over the arena).
// Everything is rendered from the CATALOG, so a part added to the registry simply appears in its tree.
//
// Points (shared/upgrades.js): owning a node pays for it and everything above it; a level's loadout spends at most
// that level's points. Nodes that do not fit refuse with a message, and every loadout goes through normalizeLoadout
// before it is kept or sent, so an illegal build never leaves the page.
import { h, clear, isTyping } from './dom.js';
import { rankChip } from './rankbadge.js';
import { createPreview, measure } from './preview.js';
import { sound } from '../sound.js';
import { keybinds } from '../keybinds.js';
import { shortKey } from './keyhints.js';
import { system, sizeScale, LEVEL_HULL } from '/shared/upgrades.js';
import { PARTS } from '/shared/parts/index.js';
import {
  blankBuilds, presetAt, activeBuild, withPreset, carryUp, addBuild, duplicateBuild, deleteBuild,
  renameBuild, selectBuild, saveAsBuild, canAdd,
} from '/shared/builds.js';
import { createRing } from './hangarring.js';
import { seedTree, walk } from './ringlayout.js';
import { createBuildBar, createLevelRail } from './buildplan.js';
import { runWords, runAt, runPips } from './runtrack.js';
import { contextMenu } from './contextmenu.js';

const NONE = { id: 'none', name: 'Empty', desc: 'Nothing fitted here.', cost: 0, total: 0 };
const WEAPON_CLASSES = ['melee', 'ballistic', 'energy'];
// Controls list: what the fire key does for weapons that are not a plain trigger, what jump does on odd legs, and
// the keys of body mods that have one: [mod id, what it does, action].
const FIRE_HINT = { pulse: ' (hold to charge)', pulseLance: ' (hold to charge)', pulseAtomizer: ' (hold to charge)', pulseNova: ' (hold to charge)', pulseAuto: ' (hold)', railgun: ' (hold to charge)' };
const JUMP_HINT = { pogo: 'Jump (hold to bounce)', jetpack: 'Jump (hold in the air to fly)', spiderLegs: 'Jump · throw yourself' };
const UNSET = '?';   // the keycap of an action with no key bound
const BODY_MOD_KEYS = [
  ['hydraulics', 'Hydraulics (hold jump, release to hop)', 'jump'], ['afterburner', 'Afterburner (hold)', 'overclock'],
  ['glideFins', 'Glide (hold while falling)', 'jump'], ['stomp', 'Stomp (in the air)', 'down'], ['slide', 'Slide (while running)', 'down'],
];

const fmtMass = (m) => (m >= 10 ? m.toFixed(1) : m.toFixed(2));
const pts = (n) => `${n} point${Math.abs(n) === 1 ? '' : 's'}`;
const delta = (d) => (d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '0');

// What the reactor refills a second, in words that fit a readout.
function recharge(loadout) {
  const R = system('reactor', loadout.reactor), k = system('battery', loadout.battery).regenK || 1;
  const n = (v) => Math.round(v * k * 10) / 10;
  if (R.peak) return `${n(R.regen)}–${n(R.peak)} /s`;
  return `${n(R.regen)} /s${R.hurt ? ' + hits' : ''}`;
}

// createHangar(root, { data, callbacks... }) -> controller
//   data: { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, loadoutCost } from /shared/parts/index.js
//   onChange(loadout)   the loadout flown next changed (the active build's, at the run's level, or the start level)
//   onBuilds(doc)       the builds document changed: keep it
//   onBoards(anchor), onSettings(anchor): the overlay's top bar keys (Leaderboard is left out when there is no handler).
export function createHangar(root, {
  data,
  onChange, onBuilds, onDrop, onResume, onLeave, onSettings, onControls, onBoards,
  onShown,   // (mode | null): the hangar opened ('full' / 'overlay') or closed (main.js lends it the match chat)
}) {
  const { CATALOG, DEFAULT_LOADOUT, loadoutCost } = data;
  let range = { start: CATALOG.startPoints ?? CATALOG.budget, max: CATALOG.maxPoints ?? CATALOG.budget };
  let runLevel = null;            // the level the pilot flies next in a run (their points); null out of a match
  let sandbox = false;            // a sandbox lobby: no run, the pilot flies whichever level they are editing
  let doc = blankBuilds(DEFAULT_LOADOUT, range.start);
  let level = range.start;        // the level being edited
  let budget = level;             // its points
  const normalizeLoadout = (l) => data.normalizeLoadout(l, budget);
  // Unsaved: what the pilot is trying, a loadout per level like a build's, in no saved build. The hangar starts
  // here (free), so a new run never puts a pilot back in a build from an earlier game; a level reached in a run
  // inherits what was flown below it. A saved build is used only once picked; the run report (and the build menu)
  // can keep these loadouts as a build of their own (saveRun).
  const UNSAVED = 'Unsaved';
  let scratch = { name: UNSAVED, levels: {} };
  let free = true;
  const cur = () => (free ? scratch : activeBuild(doc));
  let loadout = presetAt(cur(), level).loadout;
  const playLevel = () => (sandbox ? level : runLevel ?? range.start);
  const playNow = () => presetAt(cur(), playLevel()).loadout;
  const playKey = () => `${playLevel()}:${JSON.stringify(playNow())}`;
  let played = playKey();
  let user = null;
  let mode = 'full';
  let dropBusy = false;
  let down = false;     // overlay opened by a death: its button drops the pilot back in
  const isShown = () => !root.hidden;
  let stale = false;   // something changed while hidden that render() has not drawn yet (setRunLevel)
  let budgetTimer = 0;

  // ---- bays (a tree each) and slots (a row and a graph each) ----
  const rootIn = (list, id) => { let e = list.find((m) => m.id === id), guard = 0; while (e && e.parent != null && guard++ < 32) e = list.find((m) => m.id === e.parent) || null; return e?.id ?? null; };
  const rootOfModule = (id) => rootIn(CATALOG.modules, id);
  const rootOfWeapon = (id) => rootIn(CATALOG.weapons, id);
  const MODULE_SLOTS = CATALOG.moduleSlots || 2;
  const realModules = (l) => (l.modules || []).filter((m) => m && m !== 'none');

  // A bay: { key, label, list (its tree's entries), icon (icon family), none (may be left empty), multi (several
  // slots share it and a family goes in only one of them: modules), classes (its families are sorted by class) }.
  const BAYS = [
    { key: 'body', label: 'Body', list: CATALOG.bodies, icon: 'body' },
    { key: 'material', label: 'Hull', list: CATALOG.materials, icon: 'material' },
    { key: 'size', label: 'Size', list: CATALOG.sizes, icon: 'size' },
    { key: 'armor', label: 'Armor', list: CATALOG.armor, icon: 'armor' },
    { key: 'weapon0', label: 'Weapon 1', list: CATALOG.weapons, icon: 'weapon', none: true, classes: true },
    { key: 'weapon1', label: 'Weapon 2', list: CATALOG.weapons, icon: 'weapon', none: true, classes: true },
    { key: 'modules', label: 'Modules', list: CATALOG.modules, icon: 'module', none: true, multi: true },
    { key: 'reactor', label: 'Reactor', list: CATALOG.reactor, icon: 'reactor' },
    { key: 'battery', label: 'Battery', list: CATALOG.battery, icon: 'battery' },
  ];
  const bayOf = (key) => BAYS.find((b) => b.key === key);

  // A slot: one fitted thing. { key, label, bay, id(l): what is in it, put(l, id): fit `id` ('none': empty it),
  // modKey(l): where its mods are stored, part: { slot, index } as the mech (and the preview) names it, or null }.
  const one = (key, part = null) => ({ key, label: bayOf(key).label, bay: bayOf(key), id: (l) => l[key], put: (l, id) => { l[key] = id; }, modKey: () => key, part });
  const weapon = (i) => ({
    key: `weapon${i}`, label: `Weapon ${i + 1}`, bay: bayOf(`weapon${i}`), id: (l) => l.weapons[i] || 'none', put: (l, id) => { l.weapons[i] = id; },
    modKey: () => `weapon${i}`, part: { slot: 'weapon', index: i },
  });
  // Module slots are places in loadout.modules: any module in any of them, a family in one only.
  const moduleSlot = (i) => ({
    key: `module${i}`, label: `Module ${i + 1}`, bay: bayOf('modules'), id: (l) => realModules(l)[i] ?? 'none',
    put: (l, id) => { const m = realModules(l); if (id === 'none') m.splice(i, 1); else if (i < m.length) m[i] = id; else m.push(id); l.modules = m; },
    modKey: (l) => rootOfModule(realModules(l)[i]),   // a module's mods are stored under its family
    part: { slot: 'module', index: i },
  });
  const SLOTS = [
    one('body', { slot: 'body', index: 0 }), one('material'), one('size'), one('armor'),
    weapon(0), weapon(1),
    ...Array.from({ length: MODULE_SLOTS }, (_, i) => moduleSlot(i)),
    one('reactor'), one('battery'),
  ];

  const entryFor = (b, id) => (id === 'none' || id == null ? NONE : b.list.find((e) => e.id === id) || { id, name: String(id), desc: '', cost: 0, total: 0 });
  const slotEntry = (s, l = loadout) => entryFor(s.bay, s.id(l));
  const used = () => loadoutCost(loadout);
  // Mods (CATALOG entry .mods): the ones fitted in a slot, and what they cost together.
  const modsOn = (s, l = loadout) => { const on = l.mods?.[s.modKey(l)] || []; return (slotEntry(s, l).mods || []).filter((m) => on.includes(m.id)); };
  const modCost = (s) => modsOn(s).reduce((t, m) => t + m.cost, 0);
  const copy = (l) => ({ ...l, weapons: [...l.weapons], modules: [...l.modules], mods: Object.fromEntries(Object.entries(l.mods || {}).map(([k, v]) => [k, [...v]])), power: { ...l.power }, config: { ...l.config } });
  // The families of a bay (the roots of its trees), in the order they are shown.
  const rootsOf = (b) => {
    if (b.roots) return b.roots;
    const ids = new Set(b.list.map((e) => e.id));
    const roots = b.list.filter((e) => e.parent == null || !ids.has(e.parent));
    if (b.classes) roots.sort((x, y) => WEAPON_CLASSES.indexOf(x.class || 'melee') - WEAPON_CLASSES.indexOf(y.class || 'melee'));
    return b.roots = roots;
  };
  const familyOf = (b, id) => rootIn(b.list, id);
  // What a cleared slot holds: nothing, or where a bay cannot be empty its free starting part.
  const blankOf = (b) => (b.none ? NONE : b.list.find((e) => e.parent == null && !e.cost) || b.list[0]);
  // The build with `id` fitted in a slot.
  const withFit = (s, id) => { const next = copy(loadout); s.put(next, id); return next; };
  // The other slot that already holds `entry`'s family (modules: one of a family a mech), or null.
  const takenBy = (s, entry) => (s.bay.multi && entry.id !== 'none'
    ? SLOTS.find((x) => x !== s && x.bay === s.bay && x.id(loadout) !== 'none' && familyOf(s.bay, x.id(loadout)) === familyOf(s.bay, entry.id)) || null : null);
  // What fitting `entry` in a slot does to the points spent (negative: some come back), and how many it is short.
  const deltaFor = (s, entry) => loadoutCost(withFit(s, entry.id)) - used();
  const shortFor = (s, entry) => Math.max(0, loadoutCost(withFit(s, entry.id)) - budget);
  // Is `entry` on the way from the family's root to what is fitted in the slot (paid for along with it)?
  const isOwned = (s, entry) => {
    for (let e = slotEntry(s), guard = 0; e && e.parent != null && guard < 32; guard++) { e = s.bay.list.find((x) => x.id === e.parent); if (e === entry) return true; }
    return false;
  };
  // Is `entry` further down the tree from what is fitted?
  const isAhead = (s, entry) => {
    const cur = slotEntry(s);
    for (let e = entry, guard = 0; e && e.parent != null && guard < 32; guard++) { e = s.bay.list.find((x) => x.id === e.parent); if (e === cur) return true; }
    return false;
  };

  // ---- the build chip and its menu: the builds, the levels, this build's controls ----
  const boardsBtn = onBoards ? h('button.btn.btn-quiet.btn-sm.hg-boards', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Best runs and ranks', onclick: (e) => onBoards(e.currentTarget) }, 'Leaderboard') : null;
  const settingsBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => onSettings?.(e.currentTarget) }, 'Settings');
  // The game Drop in joins (setLobby): its name as the screen's heading, its map and numbers, and who is in it.
  const lobbyKicker = h('span.hg-lobby-k.lbl'), lobbyName = h('h1.hg-lobby-n'), lobbyFacts = h('p.hg-lobby-f'), lobbyWho = h('ul.hg-lobby-who');
  const lobbyHead = h('section.hg-lobby', { hidden: true, 'aria-label': 'The game you are joining' }, lobbyKicker, lobbyName, lobbyFacts, lobbyWho);
  let lobbyNow = null;
  // Where the run stands, in a match: which life is next, and that the last one ends the run (ui/runtrack.js).
  const runStrip = h('section.hg-run', { hidden: true, 'aria-label': 'Your run' });
  let freshRun = false;   // opened right after a run ended: the strip says why the points are back at the start
  function renderRun() {
    const on = mode === 'overlay' && runLevel != null && !sandbox;
    runStrip.hidden = !on;
    leaveBtn.textContent = on && !freshRun ? 'Leave and end run' : 'Leave match';
    if (!on) return;
    const w = runWords(range, runLevel, { fresh: freshRun });
    runStrip.classList.toggle('is-final', runAt(range, runLevel).final);
    runStrip.replaceChildren(h('p.hg-run-t', w.title), runPips(range, runLevel), h('p.hg-run-s', w.text));
  }
  // Leave match sits with them at the top right, apart from the build's controls along the bottom.
  const leaveBtn = h('button.btn.btn-quiet.btn-sm.hg-leave', { type: 'button', hidden: true, onclick: () => onLeave?.() }, 'Leave match');
  const topKeys = h('div.hg-acct', { hidden: true }, boardsBtn, settingsBtn, leaveBtn);
  const buildBar = createBuildBar({
    onSelect: (i) => useBuild(i),
    onFree: () => useFree(),
    onSave: () => saveRun(),
    onAdd: () => { free = false; changeDoc(addBuild(doc, range.start), true); },
    onDuplicate: () => changeDoc(duplicateBuild(doc, doc.active), true),
    onDelete: () => changeDoc(deleteBuild(doc, doc.active), true),
    onRename: (name) => changeDoc(renameBuild(doc, doc.active, name), false),
  });
  const levelRail = createLevelRail({
    onPick: (n) => selectLevel(n),
    onCarry: () => {
      if (!free) { changeDoc(carryUp(doc, doc.active, level, range.max), false); return; }
      scratch = carryUp({ ...doc, active: 0, builds: [scratch] }, 0, level, range.max).builds[0];
      renderPlan();
    },
  });
  const keys = h('dl.hg-keys');
  const keysSaid = h('p.hg-keys-say', { 'aria-live': 'polite' });
  // This build's controls: a board standing on the hangar floor to the right of the ring. It pans and zooms with the
  // grid like the trees do (placeKeys), the whole-ring view takes it in, and it follows every change to the build.
  // Each keycap is a key: click it and press a key (or a mouse button over it) to bind that instead.
  const controlsEl = h('details.hg-controls.hg-keys-panel', { open: true, 'aria-label': 'Controls for this build' },
    h('summary', h('span.lbl', 'Controls'), h('span.hg-controls-hint', 'click a key to change it')),
    keys, keysSaid,
    h('button.hg-link', { type: 'button', onclick: () => onControls?.() }, 'All keys…'));
  const chipName = h('span.hg-chip-n'), chipLevel = h('span.hg-chip-l.num');
  const menu = h('div.hg-menu', { hidden: true, role: 'dialog', 'aria-label': 'Builds and levels' }, buildBar.el, levelRail.el);
  const chip = h('button.hg-chip', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => toggleMenu() },
    chipName, chipLevel, h('span.hg-chip-caret', { 'aria-hidden': 'true' }, '▾'));
  function toggleMenu(open = menu.hidden) {
    menu.hidden = !open;
    chip.setAttribute('aria-expanded', String(open));
    if (open) sound.play('click');
  }
  // Right-click on the chip: switch build without opening its menu, or open the menu or the key editor.
  contextMenu(chip, () => [
    { label: UNSAVED, hint: free ? 'in use' : null, disabled: free, run: () => { sound.play('click'); useFree(); } },
    ...doc.builds.map((b, i) => ({ label: b.name, hint: !free && i === doc.active ? 'in use' : null, disabled: !free && i === doc.active,
      run: () => { sound.play('click'); useBuild(i); } })),
    'sep',
    { label: menu.hidden ? 'Builds and levels…' : 'Close the build menu', run: () => toggleMenu() },
    onControls ? { label: 'Edit keys…', run: () => onControls() } : null,
  ]);
  const onOutside = (e) => { if (!menu.hidden && !menu.contains(e.target) && !e.target.closest?.('.ctx') && !chip.contains(e.target)) toggleMenu(false); };
  document.addEventListener('pointerdown', onOutside, true);
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); toggleMenu(false); chip.focus(); } });
  const top = h('header.hg-hud-top', h('div.hg-chip-wrap', chip, menu), h('div.hg-mid', lobbyHead, runStrip), topKeys);

  // ---- the canvas: the mech and the ring ----
  const canvas = h('canvas.hg-ring', {
    role: 'application', 'aria-roledescription': 'hangar',
    'aria-label': 'Your mech, with each slot’s upgrades round it. Arrow keys move between parts, Enter fits one or opens a tree, Delete clears a slot, Escape shows the whole ring.',
  });
  const said = h('p.sr-only', { 'aria-live': 'polite' });
  let ring = null;
  const overlay = {
    view: () => (ring ? ring.view() : { s: 30, ox: 0, oy: 0 }),
    tick: (dt) => (ring ? ring.tick(dt) : false),
    paint: (t) => ring?.paint(t),
  };
  let partHot = null;   // the part of the mech under the pointer
  // What the ring needs to know of a part of the mech: its seed, its name, and where it is.
  function partInfo(slot) {
    if (!slot || slot.id(loadout) === 'none') return null;
    const seed = SEEDS.find((x) => x.sections.some((sec) => sec.slot === slot));
    const at = seed && preview.spot(slot.part);
    return seed && at ? { seed: seed.key, name: slotEntry(slot).name, cost: seed.label, ...at } : null;
  }
  const slotAt = (clientX, clientY) => {
    let hit = null;
    try { hit = preview.pick(clientX, clientY); } catch { hit = null; }
    return hit ? SLOTS.find((x) => x.part && x.part.slot === hit.slot && x.part.index === hit.index) || null : null;
  };
  const preview = createPreview(canvas, {
    overlay,
    onHover(hit) {
      partHot = hit && !trying ? SLOTS.find((x) => x.part && x.part.slot === hit.slot && x.part.index === hit.index) || null : null;
      if (!hovered) preview.highlight?.(partHot?.part && partHot.id(loadout) !== 'none' ? partHot.part : null);
      // The ring names it, glows its seed, leans the view to it, and a click flies to its tree.
      ring?.setPart(hovered ? null : partInfo(partHot));
    },
  });
  ring = createRing(canvas, {
    invalidate: () => preview.invalidate(),
    onPick: (n) => {
      if (!n.data?.s) return;
      const was = n.data.section && unpicked.delete(n.data.section);
      if (was && String(slotEntry(n.data.s).id) === String(n.data.entry.id)) { renderRing(); sound.play('click'); return; }   // the part it already held
      choose(n.data.s, n.data.entry);
    },
    // Right-click: take the part out of its slot at once. Body, hull, size, reactor and battery cannot be empty: they go
    // back to their free starting part and show as unchosen, their families round them.
    onClear: (n) => {
      const slot = n.data?.s || n.data?.slots?.[0];
      const sec = slot ? sectionKeyOf(slot) : null;
      // The free starting part of a frame, hull, reactor or battery is what it falls back to: nothing to take out.
      // Body is the exception: right-clicked, it shows its three families to choose between.
      if (sec && !isBody(sec) && slot && String(slotEntry(slot).id) === String(blankOf(slot.bay).id)) return;
      if (sec) { unpicked.add(sec); if (n.data?.s) clearSlot(n.data.s); else n.data?.slots?.forEach((s) => clearSlot(s)); renderRing(); sound.play('click'); return; }
      if (n.data?.s) clearSlot(n.data.s); else if (n.data?.slots) n.data.slots.forEach((s) => clearSlot(s));
    },
    onHover: (n) => hoverRing(n),
    onToggle: (c) => c.data?.toggle?.(),
    // Flying elsewhere settles a hull, frame or power part left unchosen on its starting part (Body stays open).
    onFocusSeed: () => {
      let changed = false;
      for (const k of [...unpicked]) if (!isBody(k)) { unpicked.delete(k); changed = true; }
      if (changed) renderRing();
    },
    partAt: (x, y) => partInfo(slotAt(x, y)),
    onAnchor: (a) => { placeKeys(); return placeDrop(a); },
    fixture: () => keysBox(),
  });
  // 1-9: fly into the seed with that number.
  canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !/^[1-9]$/.test(e.key)) return;
    const seed = SEEDS[+e.key - 1];
    if (!seed) return;
    e.preventDefault();
    sound.play('click');
    ring.focusSeed(seed.key);
  });

  // ---- the seeds: which slots make up each, and their trees (built once: the catalog does not change) ----
  const slotBy = (key) => SLOTS.find((s) => s.key === key);
  const SECTION_ICON = { body: 'body', material: 'hull', size: 'size', armor: 'armor', reactor: 'reactor', battery: 'battery' };
  const SECTION_NAME = { body: 'Body', material: 'Hull', size: 'Size', armor: 'Armor', reactor: 'Reactor', battery: 'Battery' };
  const SEEDS = [
    { key: 'body', label: 'Body', icon: 'body', sections: [['body', 'body']] },
    { key: 'material', label: 'Hull', icon: 'hull', sections: [['material', 'material']] },
    { key: 'size', label: 'Size', icon: 'size', sections: [['size', 'size']] },
    { key: 'armor', label: 'Armor', icon: 'armor', sections: [['armor', 'armor']] },
    { key: 'weapon0', label: 'Weapon 1', icon: 'weapon', sections: [['weapon', 'weapon0']] },
    { key: 'weapon1', label: 'Weapon 2', icon: 'weapon', sections: [['weapon', 'weapon1']] },
    ...Array.from({ length: MODULE_SLOTS }, (_, i) => ({ key: `module${i}`, label: `Module ${i + 1}`, icon: 'module', sections: [['module', `module${i}`]] })),
    { key: 'reactor', label: 'Reactor', icon: 'reactor', sections: [['reactor', 'reactor']] },
    { key: 'battery', label: 'Battery', icon: 'battery', sections: [['battery', 'battery']] },
  ].map((seed) => {
    const sections = seed.sections.map(([key, slot]) => ({ key, slot: slotBy(slot) }));
    const tree = seedTree({ key: seed.key, sections: sections.map((x) => ({ key: x.key, list: x.slot.bay.list, roots: rootsOf(x.slot.bay) })) });
    return { ...seed, sections, tree, single: sections.length === 1 };
  });
  const nodeKeyOf = (seed, section, id) => `${seed.key}:${section.key}:${id}`;

  // Slots that cannot be empty (body, hull, size, reactor, battery), right-clicked away and not chosen again: the
  // seed's key (a seed of one slot) or `${seed}:${section}`.
  const unpicked = new Set();
  const pickKey = (seed, x) => (seed.single ? seed.key : `${seed.key}:${x}`);
  const sectionKeyOf = (slot) => { for (const seed of SEEDS) for (const x of seed.sections) if (x.slot === slot && !slot.bay.none) return pickKey(seed, x.key); return null; };
  const isBody = (k) => k === 'body' || k.endsWith(':body');
  // What the ring shows for the loadout being edited.
  let ringModel = null;
  function ringModelNow() {
    const free = budget - used();
    const nodes = new Map(), chips = [];
    for (const seed of SEEDS) {
      const secOf = new Map(seed.sections.map((x) => [x.key, x]));
      const empty = seed.single && slotEntry(seed.sections[0].slot).id === 'none';
      const choosingSeed = seed.single && unpicked.has(seed.key);   // right-clicked away: its families, nothing fitted
      walk(seed.tree, (t) => {
        if (t.kind === 'seed') {
          const fitted = seed.sections.map((x) => slotEntry(x.slot).name).join(', ');
          // A slot's seed is the part in it; a seed of several slots keeps its own mark.
          const part = seed.single && !empty && !choosingSeed ? slotEntry(seed.sections[0].slot) : null;
          nodes.set(t.key, {
            key: t.key, kind: 'seed', icon: part ? { kind: seed.sections[0].slot.bay.icon, id: part.id } : { kind: 'slot', id: seed.icon },
            name: part ? part.name : seed.label, cost: empty ? 'Empty slot' : choosingSeed ? 'Choose one' : part ? seed.label : '',
            state: empty || choosingSeed ? 'blank' : part ? 'seedOn' : 'seed',
            overview: true, aria: `${seed.label}: ${empty ? 'empty' : fitted}`, data: { seed: seed.key, slots: seed.single ? [seed.sections[0].slot] : null },
            // A slot that cannot be empty: flown into, its other families stand beside the part it holds.
            families: !!part && !seed.sections[0].slot.bay.none,
          });
          return;
        }
        if (t.kind === 'section') {
          // A section stands for the part fitted in it (as a slot's seed does): its upgrades grow from it.
          // Right-clicked away (unpicked), it shows as empty with its families round it, though the build keeps the
          // free starting part until one is chosen (body, hull, size, reactor and battery cannot be empty).
          const x = secOf.get(t.section), cur = slotEntry(x.slot), has = cur.id !== 'none' && !unpicked.has(t.key);
          nodes.set(t.key, {
            key: t.key, kind: 'section', icon: has ? { kind: x.slot.bay.icon, id: cur.id } : { kind: 'slot', id: SECTION_ICON[t.section] },
            name: has ? cur.name : SECTION_NAME[t.section], cost: has ? SECTION_NAME[t.section] : 'Choose one', state: has ? 'seedOn' : 'blank',
            overview: true, aria: `${SECTION_NAME[t.section]}: ${cur.name}`, data: { seed: seed.key, slots: [x.slot] },
          });
          return;
        }
        const s = secOf.get(t.section).slot, e = t.entry, cur = slotEntry(s);
        if (unpicked.has(pickKey(seed, t.section))) {   // nothing chosen here: its families, nothing fitted
          const root = e.parent == null || !s.bay.list.some((y) => String(y.id) === String(e.parent));
          nodes.set(t.key, {
            key: t.key, kind: 'node', icon: { kind: s.bay.icon, id: e.id }, name: e.name, cost: delta(deltaFor(s, e)), state: 'open',
            overview: root, aria: `${e.name}, ${pts(deltaFor(s, e))}`, data: { s, entry: e, section: pickKey(seed, t.section) },
          });
          return;
        }
        const fitted = String(e.id) === String(cur.id), other = fitted ? null : takenBy(s, e);
        const behind = !fitted && isOwned(s, e), ahead = !fitted && !behind && isAhead(s, e);
        const d = fitted || other ? 0 : deltaFor(s, e), short = d > free ? d - free : 0;
        const state = fitted ? 'on' : other ? 'off' : behind ? 'behind' : ahead ? (short ? 'ahead' : 'next') : short ? 'off' : 'open';
        const nextUp = cur.id !== 'none' && e.parent != null && String(e.parent) === String(cur.id);
        const says = fitted ? 'fitted' : other ? `fitted in ${other.label}` : behind ? `owned, ${pts(-d)} back` : short ? `needs ${pts(short)} more than you have` : d < 0 ? `${pts(-d)} back` : `${pts(d)}`;
        nodes.set(t.key, {
          key: t.key, kind: 'node', icon: { kind: s.bay.icon, id: e.id }, name: e.name,
          cost: fitted ? 'Fitted' : other ? `In ${other.label}` : delta(d), bad: !!short, state,
          // On the whole ring: a slot's seed stands for its part, so only the next upgrades show; a seed of several
          // slots shows what is fitted in each section too.
          overview: !empty && nextUp, aria: `${e.name}, ${says}`, data: { s, entry: e },
        });
      });
      // The fitted parts' mods and options, round them.
      for (const x of seed.sections) {
        const s = x.slot, cur = slotEntry(s);
        if (cur.id === 'none' || unpicked.has(pickKey(seed, x.key))) continue;
        // A part stands as its slot's seed (or its section), so its chips sit round that, with one to step back down.
        const at = seed.single ? seed.key : `${seed.key}:${x.key}`;
        const up = cur.parent != null ? s.bay.list.find((y) => String(y.id) === String(cur.parent)) : null;
        if (up || (seed.single && s.bay.none)) {
          const d = up ? deltaFor(s, up) : 0;
          chips.push({ key: `back:${s.key}`, at, back: true, name: up ? `Back to ${up.name}` : 'Clear the slot', cost: up ? delta(d) : 'Empty',
            desc: up ? 'Step down a level in this tree.' : 'Take the part out; pick a family again.', aria: up ? `Back to ${up.name}` : `Clear ${seed.label}`,
            data: { toggle: () => (up ? choose(s, up) : clearSlot(s)), s } });
        }
        const on = new Set(modsOn(s).map((m) => m.id));
        for (const m of cur.mods || []) {
          const fit = on.has(m.id), short = !fit && m.cost > free;
          chips.push({ key: `${s.key}:${m.id}`, at, name: m.name, on: fit, bad: short, cost: fit ? 'Fitted' : `+${m.cost}`, desc: m.desc || '',
            aria: `${m.name}, mod, ${pts(m.cost)}`, data: { toggle: () => toggleMod(s, m), tryOn: () => withMod(s, m, !fit), s } });
        }
        for (const o of optionChips(s, cur)) chips.push({ ...o, at });
      }
    }
    return { hub: Math.max(4.2, (reach || 2.4 * sizeScale(loadout.size)) + 1.85), seeds: SEEDS.map((s) => ({ key: s.key, tree: s.tree, share: s.single && slotEntry(s.sections[0].slot).id === 'none' ? 0.35 : 1 })), nodes, chips, points: { used: used(), budget } };
  }
  // Build options (loadout.config) as chips on the part they belong to.
  function optionChips(s, cur) {
    const c = loadout.config, out = [];
    if (s.bay.multi && rootOfModule(cur.id) === 'dash') {
      const on = c.dashAim === 'mouse';
      out.push({ key: 'opt:dashAim', name: 'Dash at the cursor', on, cost: on ? 'On' : 'Off',
        desc: on ? 'Press dash: you go at the cursor at once.' : 'Hold dash, aim with the movement keys, release to go.',
        aria: `Dash aim: ${on ? 'cursor' : 'movement keys'}`, data: { toggle: () => setConfig({ dashAim: on ? 'keys' : 'mouse' }, true) } });
    }
    return out;
  }
  function renderRing() { ringModel = ringModelNow(); ring.set(ringModel); }
  // The mech on the stage, and the ring sized to it once it is built: the points ring and the seeds stay clear of the
  // furthest thing it carries (a blade swung round included).
  let reach = 0;
  function showMech(l) {
    const done = preview.set(l);
    Promise.resolve(done).then(() => {
      const r = preview.reach();
      if (r > 0 && Math.abs(r - reach) > 0.05) { reach = r; renderRing(); ring.refit(); }
    });
    return done;
  }

  // ---- hovering: the card of the node under the pointer (or the keyboard), and the mech trying it on ----
  let hovered = null;      // the node (or chip) the card is about
  let leaveTimer = 0, pvToken = 0, trying = false;
  // What it costs, said once: what fitting it does to the points, or that it is fitted.
  function costLine(s, entry, fitted) {
    if (entry.id === 'none') return fitted ? '' : `${pts(-deltaFor(s, entry))} back`;
    const total = entry.total || 0, totalText = total < 0 ? `gives ${pts(-total)} back` : total ? pts(total) : 'free';
    if (fitted) return `${totalText}, fitted`;
    const other = takenBy(s, entry);
    if (other) return `in ${other.label}`;
    const d = deltaFor(s, entry), short = Math.max(0, d - (budget - used()));
    if (short) return `${delta(d)} (${pts(short)} more than you have)`;
    return d < 0 ? `${pts(-d)} back` : d ? `${delta(d)} points` : 'no change in points';
  }
  function hoverRing(n) {
    if (!n) { leaveTip(); return; }
    clearTimeout(leaveTimer);
    hovered = n;
    ring?.setPart(null);
    said.textContent = n.aria || n.name || '';
    if (n.at) {   // a chip
      const card = { key: `chip:${n.key}`, title: n.name, cost: n.cost, bad: n.bad, desc: n.desc };
      ring.setCard(card);
      if (n.data?.tryOn) tryOn(n.data.tryOn(), card); else endPreview();
      return;
    }
    if (n.kind !== 'node') {
      ring.setCard({ key: n.key, title: n.name, cost: n.cost || '', desc: n.kind === 'seed' && n.state === 'blank' ? 'An empty slot. Open it to see what can go in it.' : '' });
      preview.highlight?.(n.data?.slots?.[0]?.part || null);
      endPreview();
      return;
    }
    const { s, entry } = n.data, fitted = String(slotEntry(s).id) === String(entry.id);
    const card = { key: n.key, title: entry.name, cost: costLine(s, entry, fitted), bad: !fitted && !takenBy(s, entry) && shortFor(s, entry) > 0, desc: entry.desc || '' };
    ring.setCard(card);
    preview.highlight?.(s.part && s.id(loadout) !== 'none' ? s.part : null);
    if (fitted || takenBy(s, entry)) { endPreview(); return; }
    tryOn(withFit(s, entry.id), card);
  }
  // The figures that differ between two builds, as one short line: "Hull 420 → 480 · Mass 12.4 → 13.1 kg".
  async function changeLine(base, next) {
    const out = [];
    const [m0, m1] = await Promise.all([measure(base, level), measure(next, level)]);
    if (m0 && m1) {
      if (m0.hp !== m1.hp) out.push(`Hull ${m0.hp} → ${m1.hp}`);
      if (m0.energy !== m1.energy) out.push(`Energy ${m0.energy} → ${m1.energy}`);
    }
    const r0 = recharge(base), r1 = recharge(next);
    if (r0 !== r1) out.push(`Recharge ${r0} → ${r1}`);
    if (m0 && m1 && Math.abs(m1.mass - m0.mass) >= 0.05) out.push(`Mass ${fmtMass(m0.mass)} → ${fmtMass(m1.mass)} kg`);
    return out.slice(0, 3).join(' · ');
  }
  // Draws `next` in the preview in place of the real build, and says on the card what it would change.
  function tryOn(next, card) {
    const mine = ++pvToken;
    const shown = loadoutCost(next) > budget ? next : normalizeLoadout(next);
    trying = true;
    preview.set(shown);
    changeLine(loadout, shown).then((text) => {
      if (mine !== pvToken || !text) return;
      ring.setCard({ ...card, change: text });
    }, () => {});
  }
  function hideTip() {
    clearTimeout(leaveTimer);
    hovered = null;
    ring.setCard(null);
  }
  // A short grace period, so sliding from one node to the next does not flash the real build in between.
  function leaveTip() {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => { hideTip(); endPreview(); preview.highlight?.(null); }, 80);
  }
  // The build changed under an open card: say what is true now.
  function refreshTip() {
    if (!hovered) return;
    const key = hovered.at ? null : hovered.key;
    const n = key ? ringModel.nodes.get(key) : ringModel.chips.find((c) => c.key === hovered.key);
    if (n) hoverRing(n); else hideTip();
  }
  // Back to the real build (redrawn only if something was tried on).
  function endPreview(redraw = true) {
    if (redraw && trying) showMech(loadout);
    pvToken++;
    trying = false;
  }

  // ---- the bottom: points, numbers, Drop in ----
  const statEls = {};
  const stat = (key, label) => h('span.hg-stat', h('span.hg-stat-l', label), statEls[key] = h('span.num', '…'));
  const stats = h('p.hg-stats', { 'aria-label': 'This build' }, stat('hull', 'Hull'), stat('mass', 'Mass'), stat('energy', 'Energy'), stat('recharge', 'Recharge'));
  statEls.hull.parentNode.title = `Hull grows ${Math.round(LEVEL_HULL * 100)}% a level.`;
  const meterFill = h('i');
  const pointsNum = h('span.num.hg-points-n');
  const budgetMsg = h('p.hg-budget-msg', { role: 'status' });
  const meter = h('div.hg-points', { role: 'meter', 'aria-label': 'Points spent', 'aria-valuemin': '0', 'aria-valuemax': String(budget) },
    h('span.lbl', 'Points'), h('span.hg-meter.gauge', { 'aria-hidden': 'true' }, meterFill), pointsNum);
  const saveStatus = h('p.hg-save', { role: 'status' });
  const NOTICE = 'Changes apply on your next life.';
  const SANDBOX_NOTICE = 'Sandbox: pick any level and build, and it goes on as you return to battle. Nothing here counts.';
  const notice = h('p.hg-notice', { hidden: true }, NOTICE);
  const dropErr = h('p.error', { role: 'alert', hidden: true });
  const dropLabel = h('span.hg-drop-t', 'Drop in');
  const dropBtn = h('button.btn.hg-drop', { type: 'button', title: 'Enter, then Enter again to confirm', 'aria-keyshortcuts': 'Enter', onclick: () => { arm(false); drop(); } }, dropLabel);
  const dropHint = h('p.hg-drop-hint', { 'aria-live': 'polite' });
  const dropDock = h('div.hg-dock', dropBtn, dropHint);
  // Enter arms Drop in, a second Enter (within a few seconds) drops; Escape, a click elsewhere or the time running
  // out stands it down.
  let armed = false, armTimer = 0;
  const ARM_MS = 4000;
  const dropWord = () => (dropBusy ? 'Dropping…' : mode === 'overlay' && !down ? 'Return to battle' : 'Drop in');
  function renderDrop() {
    dropLabel.textContent = armed && !dropBusy ? `${dropWord()}?` : dropWord();
    dropBtn.classList.toggle('is-armed', armed);
    dropHint.textContent = armed ? 'Press Enter again to confirm' : '';
  }
  function arm(on) {
    clearTimeout(armTimer);
    armed = !!on;
    if (armed) armTimer = setTimeout(() => arm(false), ARM_MS);
    renderDrop();
  }
  // Inside the foot of the points ring, centred under the mech; kept on screen when the view is panned or flown off.
  let anchor = null;
  function placeDrop(a) {
    if (a) anchor = a;
    if (!anchor || root.hidden) return null;
    const bw = dropDock.offsetWidth || 160, bh = dropBtn.offsetHeight || 44, m = 12;
    const x = Math.max(bw / 2 + m, Math.min(anchor.w - bw / 2 - m, anchor.x));
    // Its bottom corners clear the ring: the ring's height at the key's half-width, less a margin.
    const hw = (dropBtn.offsetWidth || bw) / 2, foot = anchor.y + Math.sqrt(Math.max(0, anchor.r * anchor.r - hw * hw));
    // Low in the ring, clear of the mech: its top stays in the bottom third of the ring.
    const y = Math.max(m, Math.min(anchor.h - bh - m, Math.max(foot - bh - 4, anchor.y + anchor.r * 0.66)));
    dropDock.style.transform = `translate(${Math.round(x - bw / 2)}px, ${Math.round(y)}px)`;
    return { x0: x - hw, y0: y, x1: x + hw, y1: y + bh };   // the key itself, for the ring's names to keep clear of
  }

  // ---- the controls board: a place on the floor, right of the whole ring ----
  // Its width is a share of the ring's, so it keeps its size beside the trees at any zoom; its top stands a little
  // below the ring's. boardAt() -> its world box (metres) and m, metres per CSS px of the board, or null (no ring yet).
  const BOARD_SHARE = 0.46, BOARD_GAP = 0.05;
  function boardAt() {
    const rb = ring?.ringBox?.();
    if (!rb) return null;
    const rw = rb.x1 - rb.x0, rh = rb.y1 - rb.y0;
    const m = (rw * BOARD_SHARE) / (controlsEl.offsetWidth || 304);
    const x0 = rb.x1 + rw * BOARD_GAP, y0 = rb.y0 + rh * 0.1;
    return { x0, y0, x1: x0 + rw * BOARD_SHARE, y1: y0 + (controlsEl.offsetHeight || 240) * m, m };
  }
  const keysBox = () => boardAt();
  function placeKeys() {
    if (root.hidden) return;
    const b = boardAt();
    controlsEl.style.visibility = b ? '' : 'hidden';
    if (!b) return;
    const p = ring.toScreen(b.x0, b.y0), k = ring.view().s * b.m;
    controlsEl.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) scale(${k.toFixed(4)})`;
  }
  // Folding or unfolding it changes what the whole-ring view has to take in.
  controlsEl.addEventListener('toggle', () => { ring?.refit?.(); placeKeys(); });
  // The board is part of the floor: the wheel zooms and a drag on it pans, as anywhere else on the grid.
  controlsEl.addEventListener('wheel', (e) => { if (ring) ring.wheel(e); }, { passive: false });
  let boardDrag = null;
  controlsEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !ring || e.target.closest('button, summary, a')) return;
    boardDrag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    controlsEl.setPointerCapture?.(e.pointerId);
    controlsEl.classList.add('is-dragging');
  });
  controlsEl.addEventListener('pointermove', (e) => {
    if (!boardDrag || boardDrag.id !== e.pointerId) return;
    ring.panBy(e.clientX - boardDrag.x, e.clientY - boardDrag.y);
    boardDrag.x = e.clientX; boardDrag.y = e.clientY;
  });
  const endDrag = (e) => { if (boardDrag?.id === e.pointerId) { boardDrag = null; controlsEl.classList.remove('is-dragging'); } };
  controlsEl.addEventListener('pointerup', endDrag);
  controlsEl.addEventListener('pointercancel', endDrag);

  // ---- rebinding from the board: click a keycap, then press the key (or a mouse button over the keycap) ----
  // Esc leaves it as it was; Delete or Backspace unbinds it. Everything pressed meanwhile is the board's: it reaches
  // neither the game nor the hangar's own keys.
  let capturing = null;      // { id, slot } being bound, or null
  let swallowClick = false;  // the left click that bound the left mouse button must not start another capture
  let lastBound = null;      // the key just bound: its keyup must not press the focused keycap
  const capId = (id, slot) => `${id}:${slot}`;
  function markCapture() {
    for (const b of keys.querySelectorAll('.hg-cap')) {
      const on = !!capturing && b.dataset.cap === capId(capturing.id, capturing.slot);
      b.classList.toggle('is-capturing', on);
      b.setAttribute('aria-pressed', String(on));
      b.firstChild.textContent = on ? '…' : b.dataset.label;
    }
  }
  function startCapture(id, slot, line) {
    if (!capturing) {
      addEventListener('keydown', onCapKey, true);
      addEventListener('keyup', onCapUp, true);
      addEventListener('pointerdown', onCapPointer, true);
    }
    capturing = { id, slot };
    keysSaid.textContent = `${line}: press a key, or a mouse button over the key. Esc keeps it, Delete unbinds it.`;
    sound.play('click');
    markCapture();
  }
  function endCapture() {
    if (!capturing) return;
    capturing = null;
    removeEventListener('keydown', onCapKey, true);
    removeEventListener('keyup', onCapUp, true);
    removeEventListener('pointerdown', onCapPointer, true);
    markCapture();
  }
  const capFocus = (id, slot) => keys.querySelector(`.hg-cap[data-cap="${capId(id, slot)}"]`)?.focus();
  function bindCap(code) {
    const { id, slot } = capturing;
    const was = new Map(keybinds.actions.map((a) => [a.id, keybinds.get(a.id)]));
    endCapture();
    if (!keybinds.set(id, slot, code)) { keysSaid.textContent = `${keybinds.label(code)} can’t be bound.`; sound.play('deny'); return; }
    sound.play('click');
    let moved = null;
    for (const a of keybinds.actions) {
      was.get(a.id).forEach((c, s) => { if (c === code && !(a.id === id && s === slot) && keybinds.get(a.id)[s] !== code) moved = a; });
    }
    const also = keybinds.sharedWith(id, code);
    keysSaid.textContent = moved ? `${keybinds.label(code)} moved from “${moved.label}”.`
      : also.length ? `${keybinds.label(code)} also does “${also.map((x) => x.label).join('”, “')}”: one press does them all.` : '';
    capFocus(id, slot);
  }
  function onCapKey(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') { const { id, slot } = capturing; endCapture(); keysSaid.textContent = ''; capFocus(id, slot); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      const { id, slot } = capturing;
      endCapture();
      keybinds.clear(id, slot);
      keysSaid.textContent = 'Unbound.';
      return;
    }
    lastBound = e.code;
    bindCap(e.code);
  }
  function onCapUp(e) {
    if (e.code !== lastBound) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    lastBound = null;
  }
  function onCapPointer(e) {
    const cap = e.target.closest?.('.hg-cap');
    if (!cap || cap.dataset.cap !== capId(capturing.id, capturing.slot)) { endCapture(); keysSaid.textContent = ''; return; }   // elsewhere: leave it
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.button === 0) swallowClick = true;
    bindCap('Mouse' + e.button);
  }
  // The right button over a keycap binds it; the page's menu stays shut.
  keys.addEventListener('contextmenu', (e) => { if (e.target.closest('.hg-cap')) e.preventDefault(); });
  keys.addEventListener('auxclick', (e) => { if (e.target.closest('.hg-cap')) e.preventDefault(); });
  document.addEventListener('keydown', (e) => {
    if (!isShown() || e.defaultPrevented) return;
    if (e.key === 'Escape' && armed) { arm(false); return; }
    if (e.key !== 'Enter' || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target;
    if (t !== document.body && !root.contains(t)) return;      // a dialog, the settings, a menu: theirs
    if (isTyping(t) || !menu.hidden) return;
    if (t !== dropBtn && t.closest?.('button, a, summary, [role="menuitem"]')) return;   // another key: its own Enter
    e.preventDefault();
    if (dropBusy) return;
    if (armed) { arm(false); drop(); } else { arm(true); sound.play('click'); }
  });
  root.addEventListener('pointerdown', (e) => { if (armed && !dropDock.contains(e.target)) arm(false); });
  // What leaving now costs, from the lobby's free-leave point (levels played) and where the run is.
  let leaveFree = 4;
  const leaveTitle = () => {
    if (sandbox) { leaveBtn.title = 'Nothing counts in the sandbox: leave whenever you like.'; return; }
    const played = runLevel == null ? 0 : Math.max(0, runLevel - range.start);
    const alone = ' Leaving with nobody else left in the arena costs nothing.';
    leaveBtn.title = `Leaving ends this run: your next one starts at ${range.start} points. ` + (played >= leaveFree
      ? `Leaving now works the run out on the ${played} ${played === 1 ? 'level' : 'levels'} played.${alone}`
      : `Leaving before ${leaveFree} ${leaveFree === 1 ? 'level is' : 'levels are'} played costs a flat rating penalty (${leaveFree - played} to go).${alone}`);
  };
  leaveTitle();
  const bottom = h('footer.hg-hud-bottom',
    h('div.hg-hud-l', meter, stats, budgetMsg),
    h('div.hg-hud-r', dropErr, notice, saveStatus));

  clear(root).append(h('div.hg-frame', top, h('div.hg-stage', canvas, dropDock, controlsEl), bottom, said));

  // ---- mods ----
  // The build with one mod of a slot fitted or taken off (fitting one drops any it excludes).
  function withMod(s, m, fit) {
    const next = copy(loadout);
    const key = s.modKey(next);
    const list = (next.mods[key] || []).filter((id) => id !== m.id && !(fit && m.excludes?.includes(id)));
    if (fit) list.push(m.id);
    next.mods[key] = list;
    return next;
  }
  function toggleMod(s, m) {
    const fitted = modsOn(s).some((x) => x.id === m.id);
    const short = fitted ? 0 : m.cost - (budget - used());
    if (short > 0) {
      flagBudget(`${m.name} needs ${pts(short)} more. Step something else down first.`);
      sound.play('deny');
      return;
    }
    apply(withMod(s, m, !fitted));
    sound.play('click');
  }

  // ---- numbers, meter, controls ----
  let statToken = 0;
  function renderStats() {
    const mine = ++statToken;
    statEls.recharge.textContent = recharge(loadout);
    measure(loadout, level).then((m) => {
      if (mine !== statToken) return;
      if (!m) { statEls.hull.textContent = statEls.mass.textContent = statEls.energy.textContent = 'n/a'; return; }   // the mech could not be built
      statEls.hull.textContent = String(m.hp);
      statEls.mass.textContent = `${fmtMass(m.mass)} kg`;
      statEls.energy.textContent = String(m.energy);
    });
  }

  function renderMeter() {
    const n = used();
    pointsNum.textContent = `${n} / ${budget}`;
    meter.setAttribute('aria-valuemax', String(budget));
    meterFill.style.transform = `scaleX(${budget ? Math.min(1, n / budget) : 1})`;
    meter.setAttribute('aria-valuenow', String(n));
    meter.setAttribute('aria-valuetext', `${n} of ${budget} points spent`);
    meter.classList.toggle('is-full', n >= budget);
    // Drop in brightens as the points are spent.
    dropBtn.style.setProperty('--spent', String(budget ? Math.min(1, n / budget) : 1));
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
    // A keycap is { id, slot }: one binding slot of an action, rebound by clicking it ('?' when nothing is bound), or
    // { fixed } for a key that cannot change (Esc).
    const keysOf = (id) => { const caps = keybinds.get(id, loadout.body).map((c, slot) => (c ? { id, slot } : null)).filter(Boolean); return caps.length ? caps : [{ id, slot: 0 }]; };
    const one = (id) => keysOf(id).slice(0, 2).map((k) => [k]);
    const firstKey = (id) => keysOf(id)[0];
    const pairs = (a, b) => {
      const A = keybinds.get(a, loadout.body), B = keybinds.get(b, loadout.body), out = [];
      for (let slot = 0; slot < Math.max(A.length, B.length); slot++) if (A[slot] || B[slot]) out.push([{ id: a, slot }, { id: b, slot }]);
      return out.length ? out : [[{ id: a, slot: 0 }, { id: b, slot: 0 }]];
    };
    const move = ['up', 'left', 'down', 'right'].map(firstKey);
    const lines = [['Move', move]];
    const bodyMods = loadout.mods?.body || [], weaponMods = [...(loadout.mods?.weapon0 || []), ...(loadout.mods?.weapon1 || [])];
    // A body may say what its jump key does (the Gravity Anchor turns its gravity); Treads cannot hop at all.
    if (body.jump) lines.push([body.jump, keysOf('jump')]);
    else if (!floats && loadout.body !== 'roverTreads') lines.push([JUMP_HINT[loadout.body] || 'Jump', keysOf('jump')]);
    for (const [mod, what, key] of BODY_MOD_KEYS) if (bodyMods.includes(mod)) lines.push([what, ...one(key)]);
    const weapons = loadout.weapons.map((w) => find('weapons', w));
    if (weapons.some((w) => w && (w.class || 'melee') === 'melee')) {
      // (An Arm Blade's spin keys whip it at the wrist, and its brake is a guard of its own, listed below.)
      const armsOnly = weapons.every((w) => !w || (w.class || 'melee') !== 'melee' || PARTS[w.id]?.meta.arm);
      lines.push([armsOnly ? 'Whip blade' : 'Spin sword', ...pairs('spinCcw', 'spinCw')]);
      if (!armsOnly) lines.push([weaponMods.includes('parry') ? 'Brake sword · parry (tap)' : 'Brake sword', ...keysOf('brake').map((k) => [k])]);
      // The fire button brings a sword round to the cursor (a controls option; the katanas' fire key is their own).
      if (keybinds.option('swordMouse')) weapons.forEach((w, i) => {
        if (w && (w.class || 'melee') === 'melee' && rootOfWeapon(w.id) === 'sword' && !PARTS[w.id]?.meta.iaido && !PARTS[w.id]?.meta.arm) lines.push([`${w.name} to the cursor (hold)`, ...one(i ? 'fire2' : 'fire1')]);
      });
      // The Arm Blade's hand follows the cursor by itself; its fire key is a power stroke and the brake its guard.
      weapons.forEach((w, i) => {
        if (w && PARTS[w.id]?.meta.arm) lines.push([`${w.name}: power stroke (hold)`, ...one(i ? 'fire2' : 'fire1')], [`${w.name}: guard`, ...keysOf('brake').map((k) => [k])]);
      });
      if (weaponMods.includes('clutch')) lines.push(['Throw the blade (spinning fast)', [firstKey('overclock'), firstKey('brake')], null]);
      if (weaponMods.includes('hotEdge')) lines.push(['Hot Edge (hold)', ...one('overclock')]);
    }
    else if (weapons.some((w) => w)) lines.push([`Steady aim${weapons.some((w) => w?.scope) ? ' + laser' : ''}${rootIn(CATALOG.bodies, loadout.body) === 'rover' ? ' + brakes' : ''} (hold)`, ...one('brake')]);
    // Guns fire on their mount's fire key.
    weapons.forEach((w, i) => {
      if (!w || (w.class || 'melee') === 'melee') return;
      lines.push([`${w.name}${FIRE_HINT[w.id] || ''}`, ...one(i ? 'fire2' : 'fire1')]);
      if (w.id === 'beamTractor') lines.push(['Tractor Beam: push instead (hold)', ...one('brake')]);
      if (PARTS[w.id]?.meta.overdrive) lines.push([`${w.name}: overdrive (hold)`, ...one('overclock')]);
    });
    if (weapons.some((w) => w?.class === 'ballistic')) lines.push(['Reload', ...one('reload')]);
    // Modules: the action key each takes (slot order, turned by this build's cycle; keybinds.assign).
    const mods = loadout.modules.map((id) => find('modules', id)), acts = keybinds.assign(mods, cur()?.name, loadout.body);
    loadout.modules.forEach((id, i) => {
      const m = mods[i];
      if (m && !m.passive) lines.push([m.name, ...(acts[i] ? one(acts[i]) : [[{ fixed: UNSET }]])]);
      if (m && rootOfModule(id) === 'shield' && (loadout.mods?.shield || []).includes('burst')) lines.push(['Field Burst (field up)', [firstKey('overclock'), acts[i] ? firstKey(acts[i]) : { fixed: UNSET }], null]);
    });
    // What the overclock key does to this body (a rover's nitro).
    const overclock = body.overclock ?? rootEntry('bodies', loadout.body)?.overclock;
    if (overclock) lines.push([`${overclock} (hold)`, ...one('overclock')]);
    lines.push(['Chat · Scores · Menu', [firstKey('chat')], [firstKey('scoreboard')], [{ fixed: 'Esc' }]]);
    const focused = document.activeElement?.closest?.('.hg-cap')?.dataset.cap;
    clear(keys);
    for (const [what, ...groups] of lines) {
      const list = groups.filter((g) => g && g.length);
      const sep = what.startsWith('Chat') ? null : 'or';
      const dd = h('dd');
      list.forEach((g, i) => {
        if (i && sep) dd.append(h('span.or', sep));
        dd.append(...g.map((k) => keycap(k, what)));
      });
      keys.append(h('div', h('dt', what), dd));
    }
    markCapture();
    if (focused) keys.querySelector(`.hg-cap[data-cap="${focused}"]`)?.focus();
    placeKeys();
  }
  // One keycap of the board: a key to rebind that slot, or a plain cap for a fixed key.
  function keycap(k, what) {
    if (k.fixed) return h('kbd', k.fixed);
    const code = keybinds.get(k.id, loadout.body)[k.slot], label = code ? shortKey(code) : UNSET;
    const action = keybinds.actions.find((a) => a.id === k.id)?.label || what;
    return h('button.hg-cap', {
      type: 'button', 'data-cap': capId(k.id, k.slot), 'data-label': label, 'aria-pressed': 'false',
      title: `${action}: ${code ? keybinds.label(code) : 'not bound'}. Click to change.`,
      'aria-label': `${what}: ${code ? keybinds.label(code) : 'not bound'}. Change`,
      onclick: (e) => {
        if (swallowClick) { swallowClick = false; return; }
        e.stopPropagation();
        startCapture(k.id, k.slot, what);
      },
    }, h('kbd', label));
  }
  keybinds.on(() => { renderKeys(); });

  function renderPlan() {
    buildBar.render(doc, { free, canSave: free && canAdd(doc) && Object.keys(scratch.levels).length > 0 });
    levelRail.render({ range, level, play: playLevel(), build: cur(), inRun: runLevel != null && !sandbox });
    chipName.textContent = cur()?.name || 'Build';
    chipLevel.textContent = range.max > range.start || runLevel != null ? `Level ${level}` : '';
  }
  function render() {
    renderPlan();
    renderRing();
    renderMeter();
    renderStats();
    renderKeys();
  }

  // ---- builds and levels ----
  // The level being edited, as the active build has it.
  function load() {
    level = Math.max(range.start, Math.min(range.max, level));
    budget = level;
    loadout = presetAt(cur(), level).loadout;
    unpicked.clear();   // another build or level: what it holds is chosen
  }
  // The loadout flown next, told to onChange when it is not what was told last.
  function emitPlay() {
    const next = playNow(), text = playKey();
    if (text === played) return;
    played = text;
    onChange?.(next, playLevel());
  }
  // Another document (a build picked, added, duplicated, deleted, renamed, carried up): kept, and shown.
  function changeDoc(next, reload) {
    if (next === doc) return;
    doc = next;
    onBuilds?.(doc);
    if (reload) {
      load();
      hideTip();
      endPreview(false);
      render();
      if (isShown()) showMech(loadout);
    } else renderPlan();
    emitPlay();
  }
  // A saved build picked: used from now on (until Unsaved is picked again).
  function useBuild(i) {
    if (!doc.builds[i] || (!free && doc.active === i)) return;
    free = false;
    if (doc.active === i) { changeDoc({ ...doc }, true); return; }
    changeDoc(selectBuild(doc, i), true);
  }
  // Back to the unsaved loadouts.
  function useFree() {
    if (free) return;
    free = true;
    reshow();
    emitPlay();
  }
  function reshow() {
    load();
    hideTip();
    endPreview(false);
    render();
    if (isShown()) showMech(loadout);
  }
  // The unsaved loadouts kept as a new build (the next free "Build N"): its name, or null when there is nothing
  // to keep or no room. The hangar stays on Unsaved.
  function saveRun() {
    const next = saveAsBuild(doc, scratch);
    if (next === doc) return null;
    doc = next;
    onBuilds?.(doc);
    renderPlan();
    return doc.builds[doc.builds.length - 1].name;
  }
  function selectLevel(n) {
    if (n === level) return;
    level = n;
    load();
    hideTip();
    endPreview(false);
    render();
    if (isShown()) showMech(loadout);
    if (sandbox) emitPlay();   // the level being edited is the one flown
  }

  // ---- behaviour ----
  function choose(s, entry) {
    if (slotEntry(s).id === entry.id) return;   // fitted already
    const other = takenBy(s, entry);
    if (other) {
      flagBudget(`${entryFor(s.bay, familyOf(s.bay, entry.id)).name} is in ${other.label} already: one of a family per mech. Change it there.`);
      sound.play('deny');
      return;
    }
    const short = shortFor(s, entry);
    if (short > 0) {
      flagBudget(`${entry.name} needs ${pts(short)} more. Step something else down first.`);
      sound.play('deny');
      return;
    }
    apply(withFit(s, entry.id), false, { s, id: entry.id });
    sound.play('click');
  }

  // Right-click (a row, a node), Delete, or the "Take off" chip: the slot is emptied, or where it cannot be
  // empty its free starting part goes back in.
  function clearSlot(s) {
    const blank = blankOf(s.bay);
    if (blank && slotEntry(s).id !== blank.id) choose(s, blank);
  }

  function setConfig(patch, click = false) {
    const next = copy(loadout);
    Object.assign(next.config, patch);
    apply(next, true);
    if (click) sound.play('click');
  }

  // A change to the level being edited: it becomes that level's own loadout in the active build.
  // fitted: { s, id } when a part was just put in a slot. settle: only a setting moved.
  function apply(next, settle = false, fitted = null) {
    const over = loadoutCost(next) > budget;
    loadout = normalizeLoadout(next);
    // normalizeLoadout steps upgrades back down when a build is over budget; say so rather than hide it.
    if (over) flagBudget('Over budget: some upgrades were stepped back to fit.');
    if (free) scratch = { ...scratch, levels: { ...scratch.levels, [level]: loadout } };
    else {
      doc = withPreset(doc, doc.active, level, loadout);
      onBuilds?.(doc);
    }
    if (settle) {
      renderRing();
      renderPlan();
    } else {
      endPreview(false);
      render();
      showMech(loadout);
      refreshTip();
    }
    emitPlay();
  }

  async function drop() {
    if (mode === 'overlay') { onResume?.(); return; }
    if (dropBusy) return;
    dropBusy = true;
    dropBtn.disabled = true;
    renderDrop();
    dropErr.hidden = true;
    try {
      await onDrop?.(playNow());
    } catch (e) {
      dropErr.textContent = e?.message || 'Could not start the match.';
      dropErr.hidden = false;
    } finally {
      dropBusy = false;
      dropBtn.disabled = false;
      renderDrop();
    }
  }

  // The heading: the lobby's name, then its map and numbers, then who is flying in it now (people first).
  const WHO_MAX = 8;
  function renderLobby() {
    const l = lobbyNow;
    lobbyHead.hidden = !l;
    if (!l) return;
    lobbyName.textContent = l.name;
    const r = l.rules || {}, facts = [];
    if (l.map?.name && l.map.name !== l.name) facts.push(l.map.name);
    if (l.players != null) facts.push(`${l.players}/${l.capacity} ${l.players === 1 ? 'player' : 'players'}`);
    if (l.bots) facts.push(`${l.bots} ${l.bots === 1 ? 'bot' : 'bots'}`);
    if (r.start != null) facts.push(`levels ${r.start}–${r.max}`);
    if (r.sandbox) facts.push('any level', 'nothing counts');
    else if (r.ranked === false) facts.push('rating off');
    lobbyFacts.textContent = facts.join(' · ');
    const who = l.who || [];
    const shown = who.slice(0, WHO_MAX).map((p) => h('li', p.bot ? h('span.hg-lobby-bot', { title: 'Bot' }, p.name) : rankChip(p.name, p.rating, { cls: 'hg-lobby-card' })));
    if (who.length > WHO_MAX) shown.push(h('li.hg-lobby-more', `+${who.length - WHO_MAX} more`));
    if (!who.length) shown.push(h('li.hg-lobby-more', l.state === 'upcoming' ? 'Not open yet' : 'Nobody in it yet: you would be first in'));
    lobbyWho.replaceChildren(...shown);
  }

  render();

  return {
    // mode 'full': the page before a match. mode 'overlay': opened with Esc during one, or (down: true) after a
    // death, when closing it drops the pilot back in. note: a line to show in place of the usual notice.
    // run: the between-lives line (ui/debrief.js runLine), or null. fresh: a run just ended, this is the next one.
    show({ mode: m = 'full', down: d = false, note = '', run = null, fresh = false } = {}) {
      mode = m;
      down = d;
      freshRun = fresh;
      const overlay = mode === 'overlay';
      notice.textContent = note || (sandbox ? SANDBOX_NOTICE : NOTICE);
      notice.classList.toggle('is-loud', !!note);
      levelRail.setRun(run);
      renderRun();
      // In a run the hangar opens on the level about to be flown.
      if (overlay && runLevel != null && !sandbox && level !== runLevel) { level = runLevel; load(); stale = true; }
      if (stale) { stale = false; render(); }
      root.hidden = false;
      root.classList.toggle('is-overlay', overlay);
      notice.hidden = !overlay;
      leaveBtn.hidden = !overlay;
      topKeys.hidden = !overlay;   // Leaderboard and Settings: in the shell's sidebar before a match
      dropErr.hidden = true;
      arm(false);
      lobbyKicker.textContent = overlay ? 'In this game' : 'Joining';
      lobbyHead.setAttribute('aria-label', overlay ? 'The game you are in' : 'The game you are joining');
      if (overlay) {
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
        root.setAttribute('aria-label', 'Hangar');
      } else {
        root.removeAttribute('role');
        root.removeAttribute('aria-modal');
        root.removeAttribute('aria-label');
      }
      hideTip();
      endPreview(false);
      ring.refit();   // it had no size while hidden
      preview.invalidate();
      showMech(loadout);
      dropBtn.focus({ preventScroll: true });
      requestAnimationFrame(() => placeDrop());
      onShown?.(mode);
    },
    // Gone at once: Drop in cuts straight from the hangar to the arena.
    hide() {
      hideTip(); endPreview(false); toggleMenu(false); arm(false);
      root.hidden = true;
      onShown?.(null);
    },
    focusDrop() { if (!root.hidden) dropBtn.focus({ preventScroll: true }); },
    get visible() { return !root.hidden; },
    get mode() { return mode; },
    setUser(next) { user = next; },
    // The lobby Drop in joins (its /api/lobbies summary), the screen's heading; null for none.
    setLobby(l) { lobbyNow = l || null; renderLobby(); },
    // Replaces the builds without telling onBuilds or onChange (the account's saved builds arrived).
    setBuilds(next) {
      doc = next;
      played = playKey();
      load();
      hideTip();
      endPreview(false);
      render();
      if (isShown()) showMech(loadout);
    },
    getBuilds: () => doc,
    // The name of what is flown: the build in use, or 'Unsaved'.
    get buildName() { return cur()?.name || ''; },
    // The loadout flown next: the build in use (or the unsaved loadouts) at the run's level, or the start level.
    getLoadout: () => playNow(),
    // Unsaved loadouts to keep: true when saveRun would keep something.
    get canSaveRun() { return free && canAdd(doc) && Object.keys(scratch.levels).length > 0; },
    get buildsFull() { return !canAdd(doc); },
    saveRun,
    // Someone else's build ({ levels }, from the Builds page or the leaderboard) kept as a new build named `name`
    // and put in use: its kept name, or null when there is no room (MAX_BUILDS) or nothing in it.
    copyBuild(build, name) {
      const next = saveAsBuild(doc, build, name);
      if (next === doc) return null;
      free = false;
      changeDoc(selectBuild(next, next.builds.length - 1), true);
      return doc.builds[doc.active].name;
    },
    // The same, kept without being put in use (saved from the scoreboard mid-match: what is flown does not change).
    keepBuild(build, name) {
      const next = saveAsBuild(doc, build, name);
      if (next === doc) return null;
      changeDoc(next, false);
      return doc.builds[doc.builds.length - 1].name;
    },
    // A new run: the unsaved loadouts forget the levels above the start, so the next run is tried afresh from
    // what was flown at the start level (a saved build in use is left as it is).
    newRun() {
      if (!free) return;
      const start = presetAt(scratch, range.start);
      scratch = { name: UNSAVED, levels: start.own ? { [range.start]: start.loadout } : {} };
      reshow();
      emitPlay();
    },
    // The lobby's levels: where a run starts and its last level.
    setRange({ start, max, leaveFree: free, sandbox: sb = false } = {}) {
      const wasSandbox = sandbox;
      sandbox = !!sb;
      if (Number.isFinite(free)) leaveFree = free;
      leaveTitle();
      const s = Math.max(0, Math.round(Number(start)) || 0), mx = Math.max(s, Math.round(Number(max)) || s);
      if (s === range.start && mx === range.max && sandbox === wasSandbox) return;
      range = { start: s, max: mx, sandbox };
      if (runLevel == null && !sandbox) level = s;   // (a sandbox keeps the level picked)
      load();
      hideTip();
      endPreview(false);
      render();
      if (isShown()) showMech(loadout);
      emitPlay();
    },
    // The level the pilot flies next in a run (their points), or null out of a match. Out of sight, the hangar
    // moves to it, so it opens there.
    setRunLevel(n) {
      const next = n == null ? null : Math.max(0, Math.round(Number(n)) || 0);
      if (next === runLevel) return;
      runLevel = next;
      leaveTitle();
      renderRun();
      if (root.hidden || mode !== 'overlay') level = playLevel();
      load();
      hideTip();
      endPreview(false);
      // Hidden (in the arena, where every kill that scores lands here): drawn when it is next shown. Redrawing the
      // whole hangar here cost up to 16 ms in the middle of a fight.
      if (isShown()) { render(); showMech(loadout); } else stale = true;
      emitPlay();
    },
    get runLevel() { return runLevel; },
    // The level the loadout flown next is for: the run's (or the start), or in a sandbox the one being edited.
    get playLevel() { return playLevel(); },
    get range() { return range; },
    setSaveStatus(text, bad = false) { saveStatus.textContent = text || ''; saveStatus.classList.toggle('is-bad', !!bad); },
    contains: (el) => root.contains(el),
  };
}
