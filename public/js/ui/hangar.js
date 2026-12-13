// The hangar: a loadout bay. Three columns:
//   left    the build as cards: one compact card per fitted thing (icon, name, cost, key numbers, its mods as
//           toggles). Picking a card takes you to its bay in the tree; right-click clears it.
//   centre  the whole tech tree at once: every part of every bay (Body, Hull, Reactor, Battery / Weapon 1 /
//           Weapon 2 / Modules, Size) is a small round socket with its icon, joined to what it upgrades from
//           (meta.parent). No text on the sockets: the one under the pointer or the keyboard focus opens a card with
//           its name, cost, numbers, description, mods and what fitting it would change. Fitted sockets are lit, the
//           path that was paid for along with them is marked, and what the points do not stretch to is dimmed.
//           The sockets are sized to the room there is (fitTree), so the tree fits without scrolling.
//   right   the mech (ui/preview.js behind a five-member interface; a part under the pointer shows its card), the
//           build's numbers, the points meter, the build's options (dash aim, blade steering), the controls for this
//           build (folded away until asked for) and Drop in.
// The boards (best runs, ranks) are not here: ui/boards.js, opened from the top bar (onBoards).
// The same element is the full-page hangar before a match and the Esc overlay during one (mode 'overlay').
// Everything is rendered from the CATALOG, so a part added to the registry simply appears in its tree.
//
// Upgrades (shared/upgrades.js): owning a node pays for it and everything above it; a build spends at most the
// points the pilot has (setBudget: CATALOG.startPoints at first, more with every death and kill). Nodes that do not
// fit are dimmed and refuse with a message, and every build goes through normalizeLoadout before it is kept or
// sent, so an illegal build never leaves the page.
import { partIcon } from './icons.js';
import { h, clear, reducedMotion, logo } from './dom.js';
import { createPreview, measure } from './preview.js';
import { sound } from '../sound.js';
import { keybinds, MODULE_ACTION } from '../keybinds.js';
import { shortKey, codesOf, firstKey, pairs } from './keyhints.js';
import { system, drawFactor, powerLevel } from '/shared/upgrades.js';
import { PARTS } from '/shared/parts/index.js';
import { rankClass, rankStyle, rankTip } from './rankbadge.js';

const NONE = { id: 'none', name: 'Empty', desc: 'Nothing fitted here.', cost: 0, total: 0 };
const WEAPON_CLASSES = ['melee', 'ballistic', 'energy'];
// The keybind action that drives a module, by the BTN name in its meta.btn.
const POWER_BAYS = new Set(['body', 'weapon0', 'weapon1']);
// Controls list: what the fire key does for weapons that are not a plain trigger, what jump does on odd legs, and
// the keys of body mods that have one: [mod id, what it does, action].
const FIRE_HINT = { pulse: ' (hold to charge)', pulseLance: ' (hold to charge)', pulseAtomizer: ' (hold to charge)', pulseNova: ' (hold to charge)', pulseAuto: ' (hold)', railgun: ' (hold to charge)' };
const JUMP_HINT = { pogo: 'Jump (hold to bounce)', jetpack: 'Jump (hold in the air to fly)', spiderLegs: 'Jump · push off a wall' };
const BODY_MOD_KEYS = [
  ['hydraulics', 'Hydraulics (hold jump, release to hop)', 'jump'], ['afterburner', 'Afterburner (hold)', 'overclock'],
  ['glideFins', 'Glide (hold while falling)', 'jump'], ['stomp', 'Stomp (in the air)', 'down'], ['slide', 'Slide (while running)', 'down'],
];

// The tree, row by row (bay keys). A row is as tall as its deepest tree; flat bays fold to that height.
// FLOATING bays join whichever of the rows that may take them (TAKES_FLOATING) is narrowest, so a family of parts
// that grows does not squeeze every socket on the page.
const TREE_ROWS = [['body', 'material', 'reactor', 'battery'], ['weapon0'], ['weapon1'], ['modules']];
const FLOATING = ['size'], TAKES_FLOATING = [0, 3];
// Tree metrics in rem; css/hangar.css uses the same numbers (.hg-bay, .hg-tree-row), and fitTree sizes the sockets
// from them. PITCH: the least and most a socket's cell may measure.
const M = { padX: 0.5, head: 1.25, padTop: 0.2, padBottom: 0.4, gap: 0.45, pitchMin: 1.9, pitchMax: 3.5, rootGap: 0.4 };

// What a powered part's output means, by part id (or meta.power.unit / .scale when a part declares it).
const OUTPUT = {
  hover: (o) => `${Math.round(o)} N of thrust`,
  sword: (o) => `${Math.round(o)} N·m of torque`,
};
function outputText(entry, o) {
  const power = entry.power;
  const f = OUTPUT[entry.id] || OUTPUT[entry.parent] || (entry.slot === 'body' ? OUTPUT.hover : entry.class === 'melee' ? OUTPUT.sword : null);
  if (f) return f(o);
  if (power.unit) return `${Math.round(o * (power.scale || 1))} ${power.unit}`;
  return `output ${o.toFixed(1)}`;
}

const pct = (v) => `${Math.round((v ?? 1) * 100)}%`;
const signed = (v) => `${v > 0 ? '+' : '−'}${Math.abs(Math.round(v * 100))}%`;
const fmtMass = (m) => (m >= 10 ? m.toFixed(1) : m.toFixed(2));
const plural = (n) => `${n} more point${n > 1 ? 's' : ''}`;
const costText = (e) => (e.id === 'none' ? '' : e.total < 0 ? `gives ${-e.total} pt back` : e.total ? `${e.total} pt${e.total > 1 ? 's' : ''}${e.parent != null && e.cost !== e.total ? ` (+${e.cost})` : ''}` : 'free');

// The one line of numbers that says what a part is.
function nodeFacts(bay, e) {
  if (e.id === 'none') return '';
  if (e.facts) return e.facts;
  if (bay.key === 'body') return `${e.hp} HP${e.power ? ` · ${e.power.rated}/s to fly` : ''}`;
  if (bay.key === 'material') {
    const bits = [];
    if (e.hp !== 1) bits.push(`${signed(e.hp - 1)} hull`);
    if (e.density !== 1) bits.push(`${signed(e.density - 1)} mass`);
    const t = e.taken || {};
    if (t.kinetic !== 1) bits.push(`${signed(t.kinetic - 1)} impact dmg`);
    if (t.energy !== 1) bits.push(`${signed(t.energy - 1)} energy dmg`);
    if (t.blast !== undefined && t.blast !== 1) bits.push(`${signed(t.blast - 1)} blast dmg`);
    if (e.dealt && e.dealt !== 1) bits.push(`${signed(e.dealt - 1)} dmg dealt`);
    return bits.join(' · ') || 'baseline';
  }
  if (bay.key === 'reactor') return `${e.dynamo ? `≈${e.dynamo}/s per m/s` : e.peak ? `${e.regen}–${e.peak}/s` : `${e.regen}/s${e.hurt ? ' + hits taken' : ''}`}`;
  if (bay.key === 'battery') return `${e.capacity} energy`;
  if (e.power) return `${e.power.rated} energy/s`;
  return '';
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  return el;
}

// ---- tree layout: where every entry of a bay sits, in cells ----
// -> { nodes: [{ entry, x, y }], edges: [[from entry, to entry]], cols, levels }
// tree: roots along the top, upgrades below their parent, every leaf in a column of its own.
function layoutTree(entries, roots) {
  const kidsOf = (e) => entries.filter((k) => k !== e && k.parent != null && k.parent === e.id);
  const nodes = [], edges = [];
  let x = 0, levels = 1;
  const place = (e, depth, seen) => {
    const kids = depth < 16 && !seen.has(e) ? kidsOf(e) : [];
    seen.add(e);
    let px;
    if (!kids.length) { px = x; x += 1; } else {
      const xs = kids.map((k) => { edges.push([e, k]); return place(k, depth + 1, seen); });
      px = (xs[0] + xs[xs.length - 1]) / 2;
    }
    nodes.push({ entry: e, x: px, y: depth });
    levels = Math.max(levels, depth + 1);
    return px;
  };
  const seen = new Set();
  roots.forEach((r, i) => { if (i) x += M.rootGap; place(r, 0, seen); });
  return { nodes, edges, cols: Math.max(1, x), levels };
}
// grid: unrelated options (hull materials), folded into `rows` rows.
function layoutGrid(entries, rows) {
  const cols = Math.max(1, Math.ceil(entries.length / rows));
  return { nodes: entries.map((entry, i) => ({ entry, x: i % cols, y: Math.floor(i / cols) })), edges: [], cols, levels: Math.max(1, Math.ceil(entries.length / cols)) };
}
// chain: one long ladder (sizes, smallest first), snaking through `rows` rows so each step sits beside the last.
function layoutChain(entries, rows) {
  const list = [...entries].sort((a, b) => (a.total || 0) - (b.total || 0));
  const cols = Math.max(1, Math.ceil(list.length / rows));
  const nodes = list.map((entry, i) => { const y = Math.floor(i / cols), k = i % cols; return { entry, x: y % 2 ? cols - 1 - k : k, y }; });
  const edges = list.slice(1).map((e, i) => [list[i], e]);
  return { nodes, edges, cols, levels: Math.max(1, Math.ceil(list.length / cols)) };
}

// createHangar(root, { data, callbacks... }) -> controller
//   data: { CATALOG, DEFAULT_LOADOUT, normalizeLoadout, randomLoadout, loadoutCost } from /shared/parts/index.js
//   onBoards(anchor): the top bar's Leaderboard button (left out when there is no handler).
export function createHangar(root, {
  data,
  onChange, onDrop, onResume, onLeave, onSignOut, onCreateAccount, onSettings, onControls, onProfile, onBoards,
  onLobby,   // the top bar's Lobby key (before a match only): back to the lobby page (ui/lobby.js)
}) {
  const { CATALOG, randomLoadout, DEFAULT_LOADOUT, loadoutCost } = data;
  const START = CATALOG.startPoints ?? CATALOG.budget;
  let budget = START;   // points this pilot has to build with
  const normalizeLoadout = (l) => data.normalizeLoadout(l, budget);
  let loadout = normalizeLoadout(DEFAULT_LOADOUT);
  let user = null;
  let mode = 'full';
  let dropBusy = false;
  let down = false;     // overlay opened by a death: its button drops the pilot back in
  let budgetTimer = 0;

  // ---- bays (a tree each) and slots (a card each) ----
  const rootIn = (list, id) => { let e = list.find((m) => m.id === id), guard = 0; while (e && e.parent != null && guard++ < 32) e = list.find((m) => m.id === e.parent) || null; return e?.id ?? null; };
  const rootOfModule = (id) => rootIn(CATALOG.modules, id);
  const rootOfWeapon = (id) => rootIn(CATALOG.weapons, id);
  const MODULE_SLOTS = CATALOG.moduleSlots || 2;
  const realModules = (l) => (l.modules || []).filter((m) => m && m !== 'none');

  // A bay: { key, label, list (its tree's entries), icon (icon family), layout, none (has an Empty node), multi,
  //   ids(l): what is fitted, replaces(l, id): the id that fitting `id` would take out ('none': nothing),
  //   fit(l, id): fit it (false: no room), unfit(l, id) }.
  const plain = (key, label, list, layout = 'tree') => ({
    key, label, list, icon: key, layout,
    ids: (l) => [l[key]], replaces: (l) => l[key], fit: (l, id) => { l[key] = id; }, unfit: () => {},
  });
  const weaponBay = (i) => ({
    key: `weapon${i}`, label: `Weapon ${i + 1}`, list: CATALOG.weapons, icon: 'weapon', layout: 'tree', none: true, classes: true,
    ids: (l) => [l.weapons[i] || 'none'], replaces: (l) => l.weapons[i] || 'none',
    fit: (l, id) => { l.weapons[i] = id; }, unfit: (l) => { l.weapons[i] = 'none'; },
  });
  // One tree for every module bay: a family is fitted once, and fitting another node of it swaps that one.
  const modulesBay = {
    key: 'modules', label: MODULE_SLOTS > 1 ? `Modules · ${MODULE_SLOTS} bays` : 'Module', list: CATALOG.modules, icon: 'module', layout: 'tree', multi: true,
    ids: (l) => realModules(l),
    replaces: (l, id) => realModules(l).find((m) => rootOfModule(m) === rootOfModule(id)) ?? 'none',
    fit: (l, id) => {
      const slots = realModules(l), at = slots.findIndex((m) => rootOfModule(m) === rootOfModule(id));
      if (at >= 0) slots[at] = id; else if (slots.length < MODULE_SLOTS) slots.push(id); else return false;
      l.modules = slots;
    },
    unfit: (l, id) => { l.modules = realModules(l).filter((m) => m !== id); },
  };
  const BAYS = [
    plain('body', 'Body', CATALOG.bodies),
    plain('material', 'Hull', CATALOG.materials, 'grid'),
    plain('size', 'Size', CATALOG.sizes, 'chain'),
    weaponBay(0), weaponBay(1),
    modulesBay,
    plain('reactor', 'Reactor', CATALOG.reactor),
    plain('battery', 'Battery', CATALOG.battery),
  ];
  const bayOf = (key) => BAYS.find((b) => b.key === key);

  // A slot: one fitted thing. { key, label, bay, id(l), modKey(l): where its mods are stored, part: { slot, index }
  // as the mech (and the preview) names it, or null }.
  const one = (key, part = null) => ({ key, label: bayOf(key).label, bay: bayOf(key), id: (l) => bayOf(key).ids(l)[0], modKey: () => key, part });
  const SLOTS = [
    one('body', { slot: 'body', index: 0 }), one('material'), one('size'),
    one('weapon0', { slot: 'weapon', index: 0 }), one('weapon1', { slot: 'weapon', index: 1 }),
    ...Array.from({ length: MODULE_SLOTS }, (_, i) => ({
      key: `module${i}`, label: `Module ${i + 1}`, bay: modulesBay, id: (l) => realModules(l)[i] ?? 'none',
      modKey: (l) => rootOfModule(realModules(l)[i]),   // a module's mods are stored under its family
      part: { slot: 'module', index: i },
    })),
    one('reactor'), one('battery'),
  ];

  const entriesFor = (b) => [...(b.none ? [NONE] : []), ...b.list];
  const entryFor = (b, id) => (id === 'none' || id == null ? NONE : b.list.find((e) => e.id === id) || { id, name: String(id), desc: '', cost: 0, total: 0 });
  const slotEntry = (s, l = loadout) => entryFor(s.bay, s.id(l));
  const used = () => loadoutCost(loadout);
  const fittedIn = (b, entry, l = loadout) => b.ids(l).some((id) => id === entry.id);
  // Mods (CATALOG entry .mods): the ones fitted in a slot, and what they cost together.
  const modsOn = (s, l = loadout) => { const on = l.mods?.[s.modKey(l)] || []; return (slotEntry(s, l).mods || []).filter((m) => on.includes(m.id)); };
  const modCost = (s) => modsOn(s).reduce((t, m) => t + m.cost, 0);
  // No bay left for `entry` (a module of a family that is not fitted, with every module bay in use).
  const blocked = (b, entry) => !!b.multi && !fittedIn(b, entry) && b.replaces(loadout, entry.id) === 'none' && b.ids(loadout).length >= MODULE_SLOTS;
  // Points short of affording `entry` in place of what it would take out (0 when it fits).
  const shortBy = (b, entry) => Math.max(0, (entry.total || 0) - (entryFor(b, b.replaces(loadout, entry.id)).total || 0) - (budget - used()));
  const copy = (l) => ({ ...l, weapons: [...l.weapons], modules: [...l.modules], mods: Object.fromEntries(Object.entries(l.mods || {}).map(([k, v]) => [k, [...v]])), power: { ...l.power }, config: { ...l.config } });

  // ---- top bar ----
  const acctName = h('strong.hg-acct-name');
  const acctNote = h('span.hg-acct-note');
  // The pilot, on their rank card; opens the profile.
  const acctBtn = h('button.hg-acct-btn', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => onProfile?.() }, acctName, acctNote);
  const boardsBtn = onBoards ? h('button.btn.btn-quiet.btn-sm.hg-boards', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', title: 'Best runs and ranks', onclick: (e) => onBoards(e.currentTarget) }, 'Leaderboard') : null;
  const createBtn = h('button.btn.btn-sm', { type: 'button', onclick: () => onCreateAccount?.() }, 'Create account');
  const settingsBtn = h('button.btn.btn-quiet.btn-sm', { type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => onSettings?.(e.currentTarget) }, 'Settings');
  const signOutBtn = h('button.btn.btn-quiet.btn-sm.hg-signout', { type: 'button', onclick: () => onSignOut?.() }, 'Sign out');
  const lobbyBtn = onLobby ? h('button.btn.btn-quiet.btn-sm.hg-lobby', { type: 'button', title: 'Back to the lobby page: other lobbies, events, the boards', onclick: () => onLobby() }, '‹ Lobby') : null;
  const crumbLobby = h('span.hg-crumb-lobby');   // which lobby Drop in joins (setLobby)
  const top = h('header.hg-top.strap',
    logo('span.hg-logo'),
    lobbyBtn,
    h('span.hg-crumb.lbl', 'Hangar', crumbLobby),
    h('div.hg-acct', boardsBtn, acctBtn, createBtn, settingsBtn, signOutBtn),
  );

  // ---- left: the build, a card per slot ----
  const cardsEl = h('nav.hg-cards', { 'aria-label': 'This build' });
  const cardEls = new Map();    // slot key -> { el, main }
  const modEls = new Map();     // `${slot key}:${mod id}` -> the mod's toggle (rebuilt with the cards)

  // ---- centre: every bay's tree ----
  // Built once (the catalog does not change); renderTree only moves the states about.
  const bayRecs = new Map();    // bay key -> { bay, el, treeEl, nodes: [{ entry, x, y, el }], edges: [{ a, b, el }], cols, levels }
  const treeRows = [];          // [{ el, recs, levels, cols }]
  const centre = h('section.hg-centre', { 'aria-label': 'Tech tree' });
  {
    const rowsOf = TREE_ROWS.map((keys) => keys.map(bayOf).filter(Boolean));
    const rootsOf = (b) => {
      const ids = new Set(b.list.map((e) => e.id));
      const roots = b.list.filter((e) => e.parent == null || !ids.has(e.parent));
      if (b.classes) roots.sort((x, y) => WEAPON_CLASSES.indexOf(x.class || 'melee') - WEAPON_CLASSES.indexOf(y.class || 'melee'));
      return [...(b.none ? [NONE] : []), ...roots];
    };
    const widthOf = (bays) => bays.reduce((t, b) => t + (b.layout === 'tree' ? layoutTree(entriesFor(b), rootsOf(b)).cols : 4) + 1, 0);
    for (const b of FLOATING.map(bayOf).filter(Boolean)) {
      const rows = TAKES_FLOATING.map((i) => rowsOf[i]).filter(Boolean);
      rows.reduce((best, r) => (widthOf(r) < widthOf(best) ? r : best), rows[0])?.push(b);
    }
    const placed = new Set(rowsOf.flat());
    for (const b of BAYS) if (!placed.has(b)) rowsOf.push([b]);   // a bay nobody gave a row gets its own
    for (const bays of rowsOf) {
      const trees = new Map(bays.filter((b) => b.layout === 'tree').map((b) => [b, layoutTree(entriesFor(b), rootsOf(b))]));
      const fold = Math.max(2, ...[...trees.values()].map((t) => t.levels));   // flat bays fold to the row's height
      const recs = bays.map((b) => {
        const lay = trees.get(b) || (b.layout === 'chain' ? layoutChain(b.list, fold) : layoutGrid(b.list, fold));
        return buildBay(b, lay);
      });
      const el = h('div.hg-tree-row', recs.map((r) => r.el));
      treeRows.push({ el, recs, levels: Math.max(...recs.map((r) => r.levels)), cols: recs.reduce((t, r) => t + r.cols, 0) });
      centre.append(el);
    }
  }

  function buildBay(b, lay) {
    const lines = svg('svg', { class: 'hg-edges', viewBox: `0 0 ${lay.cols} ${lay.levels}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const at = new Map(lay.nodes.map((n) => [n.entry, n]));
    const edges = lay.edges.map(([a, c]) => {
      const p = at.get(a), k = at.get(c);
      // Tree: down from the parent, along the line between the two levels, down into the upgrade. Chain: straight.
      const d = b.layout === 'tree' ? `M${p.x + 0.5} ${p.y + 0.5}V${k.y}H${k.x + 0.5}V${k.y + 0.5}` : `M${p.x + 0.5} ${p.y + 0.5}L${k.x + 0.5} ${k.y + 0.5}`;
      const el = svg('path', { d, 'vector-effect': 'non-scaling-stroke' });
      lines.append(el);
      return { a, b: c, el };
    });
    const treeEl = h('div.hg-tree', { role: 'group', 'aria-label': `${b.label} options` }, lines);
    treeEl.style.setProperty('--cols', String(lay.cols));
    treeEl.style.setProperty('--levels', String(lay.levels));
    const rec = { bay: b, treeEl, edges, cols: lay.cols, levels: lay.levels, nodes: [] };
    for (const n of lay.nodes) {
      const el = h('button.hn', {
        type: 'button', 'aria-pressed': 'false', tabIndex: -1, class: `hn-${b.icon}${n.entry.id === 'none' ? ' is-none' : ''}`,
        onclick: () => choose(b, n.entry),
        oncontextmenu: (e) => { e.preventDefault(); clearNode(b, n.entry); },
        onpointerenter: () => hoverNode(b, n.entry),
        onpointerleave: leaveTip,
        onfocus: () => hoverNode(b, n.entry),
        onblur: leaveTip,
      }, h('span.hn-ic', partIcon(b.icon, n.entry.id, { title: false })));
      el.style.setProperty('--x', String(n.x));
      el.style.setProperty('--y', String(n.y));
      treeEl.append(el);
      rec.nodes.push({ ...n, el });
    }
    treeEl.addEventListener('keydown', (e) => bayKeys(e, rec));
    rec.pts = h('span.hg-bay-pts.num');
    rec.el = h('section.hg-bay.plate', { 'data-bay': b.key }, h('div.hg-bay-h', h('span.lbl', b.label), rec.pts), treeEl);
    rec.el.style.setProperty('--cols', String(lay.cols));
    bayRecs.set(b.key, rec);
    return rec;
  }
  const nodeOf = (b, entry) => bayRecs.get(b.key)?.nodes.find((n) => n.entry.id === entry.id) || null;

  // The sockets are as big as the room allows: the widest row must fit across and all the rows down.
  function fitTree() {
    const W = centre.clientWidth, H = centre.clientHeight;
    if (!W || !treeRows.length) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const wide = Math.min(...treeRows.map((r) => (W - 2 - r.recs.length * (2 * M.padX * rem + 2) - (r.recs.length - 1) * M.gap * rem) / r.cols));
    const over = treeRows.length * ((M.head + M.padTop + M.padBottom) * rem + 2) + (treeRows.length - 1) * M.gap * rem;
    // Stacked (narrow windows) the column is as tall as its content, so only the width decides.
    const stacked = matchMedia('(max-width: 900px)').matches;
    const tall = stacked ? Infinity : (H - 2 - over) / treeRows.reduce((t, r) => t + r.levels, 0);
    const p = Math.floor(Math.max(M.pitchMin * rem, Math.min(M.pitchMax * rem, wide, tall)));
    centre.style.setProperty('--p', `${p}px`);
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(fitTree).observe(centre);

  // ---- the card of whatever is under the pointer or the focus ----
  const tName = h('span.hg-tip-name');
  const tCost = h('span.hg-tip-cost.num');
  const tState = h('span.hg-tip-state.lbl');
  const tFacts = h('p.hg-tip-facts.num');
  const tDesc = h('p.hg-tip-desc');
  const tMove = h('p.hg-tip-note');
  const tPower = h('p.hg-tip-note');
  const tMods = h('p.hg-tip-mods');
  const tRows = h('dl.hg-tip-rows');
  const tHint = h('p.hg-tip-hint');
  const tip = h('div.hg-tip.plate-bare.plate-lift', { role: 'tooltip', hidden: true },
    h('div.hg-tip-head', tName, tCost, tState), tFacts, tDesc, tMove, tPower, tMods, tRows, tHint);
  let tipAnchor = null;     // an element, or { x, y } on the page
  let tipTarget = null;     // { type: 'node', b, entry } | { type: 'mod', s, m } | { type: 'part', s }
  let leaveTimer = 0, pvToken = 0;

  function placeTip() {
    if (tip.hidden || !tipAnchor) return;
    const r = tipAnchor instanceof Element ? tipAnchor.getBoundingClientRect() : { left: tipAnchor.x, right: tipAnchor.x, top: tipAnchor.y, bottom: tipAnchor.y };
    const w = tip.offsetWidth, hgt = tip.offsetHeight, pad = 8, off = 12;
    let x = r.right + off;
    if (x + w > innerWidth - pad) x = r.left - off - w;
    if (x < pad) x = Math.max(pad, Math.min(innerWidth - w - pad, r.left));
    let y = Math.max(pad, Math.min(innerHeight - hgt - pad, r.top - 6));
    // Neither side had room: go under (or over) the anchor rather than on top of it.
    if (x < r.right && x + w > r.left && y < r.bottom && y + hgt > r.top) y = r.bottom + off + hgt <= innerHeight - pad ? r.bottom + off : Math.max(pad, r.top - off - hgt);
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }
  function openTip(anchor, target) {
    clearTimeout(leaveTimer);
    tipAnchor = anchor;
    tipTarget = target;
    tip.hidden = false;
    placeTip();
  }
  function setState(text, cls) {
    tState.textContent = text;
    tState.className = `hg-tip-state lbl${cls ? ` ${cls}` : ''}`;
  }
  function setRows(rows) {
    clear(tRows);
    for (const [label, a, bb] of rows) tRows.append(h('div', h('dt', label), h('dd', h('span.from', a), ' → ', h('b', bb))));
    tRows.hidden = !rows.length;
    placeTip();
  }

  // What a powered part gives with the battery full and with it empty (power follows the charge; nothing to set).
  function powerText(b, entry) {
    const power = POWER_BAYS.has(b.key) && entry.id !== 'none' ? entry.power : null;
    if (!power) return '';
    const battery = system('battery', loadout.battery);
    const slot = b.key === 'body' ? 'body' : 'weapon';
    const costK = slot === 'body' ? 1 : battery.weaponCost ?? 1;   // a leaky battery halves what weapons cost
    const at = (charge) => {
      const t = powerLevel(slot, charge);
      return `${outputText(entry, power.rated * t * power.k)} for ${Math.round(power.rated * drawFactor(t) * costK * 10) / 10} energy/s`;
    };
    return `Battery full: ${at(1)}. Empty: ${at(0)}.`;
  }

  function fillEntry(b, entry, { fitted, owned = false }) {
    clear(tName).append(h('span.hg-tip-ic', partIcon(b.icon, entry.id, { title: false })), entry.name);
    tCost.textContent = costText(entry);
    const full = !fitted && blocked(b, entry), short = fitted || full ? 0 : shortBy(b, entry);
    setState(fitted ? 'Fitted' : full ? 'No free bay' : short ? `Needs ${short} more` : owned ? 'Owned' : '', fitted ? 'is-on' : full || short ? 'is-short' : '');
    tFacts.textContent = nodeFacts(b, entry);
    tDesc.textContent = entry.desc || '';
    tMove.textContent = entry.moveCost ? `Movement: ${entry.moveCost}` : '';
    tPower.textContent = powerText(b, entry);
    clear(tMods);
    if (entry.mods?.length) {
      const s = fitted ? SLOTS.find((x) => x.bay === b && x.id(loadout) === entry.id) : null;
      const on = new Set(s ? modsOn(s).map((m) => m.id) : []);
      tMods.append(h('span.lbl', 'Mods'), entry.mods.map((m) => h(`span.hg-tip-mod${on.has(m.id) ? '.is-on' : ''}`, m.name, h('i.num', `+${m.cost}`))));
    }
    tMods.hidden = !entry.mods?.length;
    tHint.textContent = fitted
      ? (b.multi ? 'Click to take it off.' : b.none && entry.id !== 'none' ? 'Right-click to clear this bay.' : entry.mods?.length ? 'Its mods are on its card, on the left.' : '')
      : full ? 'Every module bay is in use: take a module off first.' : '';
    for (const el of [tFacts, tDesc, tMove, tPower, tHint]) el.hidden = !el.textContent;
  }

  // The numbers that differ between two builds, as [label, from, to] rows.
  async function compareBuilds(base, next) {
    const rows = [];
    const push = (label, a, b) => { if (a !== b) rows.push([label, a, b]); };
    const R0 = system('reactor', base.reactor), R1 = system('reactor', next.reactor);
    const regen = (r) => (r.dynamo ? `≈${r.dynamo}/s per m/s` : `${r.regen}/s`);
    push('Regen', regen(R0), regen(R1));
    push('Radiation', R0.rads ? 'drains hull' : 'none', R1.rads ? 'drains hull' : 'none');
    const B0 = system('battery', base.battery), B1 = system('battery', next.battery);
    push('Weapon energy', pct(B0.weaponCost), pct(B1.weaponCost));
    push('Leak', B0.leak ? `${pct(B0.leak)} every ~10 s` : 'none', B1.leak ? `${pct(B1.leak)} every ~10 s` : 'none');
    for (const s of SLOTS) {
      if (!s.part) continue;
      const P0 = slotEntry(s, base), P1 = slotEntry(s, next);
      if (P0.id === P1.id) continue;
      const say = (P) => (P.id === 'none' ? 'none' : nodeFacts(s.bay, P) || P.name);
      push(s.label, say(P0), say(P1));
      if (POWER_BAYS.has(s.bay.key)) {
        // "54 N·m of torque" -> "54 N·m": the row label already says what it is.
        const out = (P) => (P?.power ? outputText(P, P.power.k * P.power.rated).replace(/ of [\w ]+$/, '') : '—');
        const label = (P1.power || P0.power)?.label;
        if (label) push(`Rated ${label.toLowerCase()}`, out(P0), out(P1));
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

  // Draws `next` in the preview in place of the real build, flagged when it would not fit the points.
  function tryOn(next, caption, rows = true) {
    const mine = ++pvToken;
    const over = loadoutCost(next) - budget;
    const shown = over > 0 ? next : normalizeLoadout(next);
    preview.set(shown);
    pvName.textContent = caption;
    pvOver.textContent = over > 0 ? `over budget by ${over}` : '';
    pvOver.hidden = over <= 0;
    pvCap.hidden = false;
    if (rows) compareBuilds(loadout, shown).then((list) => { if (mine === pvToken && !tip.hidden) setRows(list); }, () => {});
  }

  // A socket under the pointer or the focus: its card, and the build with it fitted in the preview.
  function hoverNode(b, entry) {
    const n = nodeOf(b, entry);
    if (!n) return;
    const rec = bayRecs.get(b.key), fitted = fittedIn(b, entry);
    fillEntry(b, entry, { fitted, owned: rec.owned?.has(entry) });
    setRows([]);
    openTip(n.el, { type: 'node', b, entry });
    const next = copy(loadout);
    if (fitted || b.fit(next, entry.id) === false) { endPreview(); return; }
    tryOn(next, entry.name);
  }
  // A mod under the pointer: what it does, and the build with it toggled.
  function hoverMod(s, m, anchor) {
    const fitted = modsOn(s).some((x) => x.id === m.id), short = fitted ? 0 : Math.max(0, m.cost - (budget - used()));
    clear(tName).append(m.name);
    tCost.textContent = `+${m.cost} pt${m.cost > 1 ? 's' : ''}`;
    setState(fitted ? 'Fitted' : short ? `Needs ${short} more` : '', fitted ? 'is-on' : short ? 'is-short' : '');
    tFacts.textContent = `Mod for ${slotEntry(s).name}`;
    tDesc.textContent = m.desc || '';
    tHint.textContent = fitted ? 'Click to take it off.' : '';
    for (const el of [tMove, tPower, tMods]) el.hidden = true;
    for (const el of [tFacts, tDesc, tHint]) el.hidden = !el.textContent;
    setRows([]);
    openTip(anchor, { type: 'mod', s, m });
    tryOn(withMod(s, m, !fitted), `${fitted ? 'Without' : 'With'} ${m.name}`, false);
  }
  // A fitted part (its card, or the part itself in the preview): its card, nothing tried on.
  function hoverPart(s, anchor) {
    const entry = slotEntry(s);
    if (entry.id === 'none') { hideTip(); return; }
    fillEntry(s.bay, entry, { fitted: true });
    setRows([]);
    openTip(anchor, { type: 'part', s });
    endPreview();
  }
  function hideTip() {
    clearTimeout(leaveTimer);
    tip.hidden = true;
    tipTarget = null;
    tipAnchor = null;
  }
  // A short grace period, so sliding from one socket to the next does not flash the real build in between.
  function leaveTip() {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => { hideTip(); endPreview(); }, 80);
  }
  // The build changed under an open card: say what is true now.
  function refreshTip() {
    const t = tipTarget;
    if (!t || tip.hidden) return;
    if (t.type === 'node') hoverNode(t.b, t.entry);
    else if (t.type === 'mod') {
      const el = modEls.get(`${t.s.key}:${t.m.id}`), m = (slotEntry(t.s).mods || []).find((x) => x.id === t.m.id);
      if (el && m) hoverMod(t.s, m, el); else { hideTip(); endPreview(); }
    } else hideTip();
  }
  // Back to the real build (redrawn only if something was tried on).
  function endPreview(redraw = true) {
    if (redraw && !pvCap.hidden) preview.set(loadout);
    pvToken++;
    pvCap.hidden = true;
  }

  // ---- right: the mech, numbers, points, options, controls, drop ----
  const canvas = h('canvas.hg-canvas', { role: 'img', 'aria-label': 'The selected build' });
  const pvName = h('span.hg-pv-name');
  const pvOver = h('span.hg-pv-over', { hidden: true });
  const pvCap = h('p.hg-pv-cap', { hidden: true }, h('span.lbl', 'Preview'), pvName, pvOver);
  // The slot the mech is drawn in. Whatever draws it sits behind createPreview's interface (ui/preview.js).
  const pvSlot = h('div.hg-canvas-wrap', canvas, pvCap);
  const statEls = {};
  const stats = h('dl.hg-stats.readout', ['Hull', 'Mass', 'Energy', 'Regen'].map((k) => h('div', h('dt.lbl', k), statEls[k] = h('dd.num', '—'))));
  const meterFill = h('i');
  const pointsNum = h('span.num.hg-points-n');
  const budgetMsg = h('p.hg-budget-msg', { role: 'status' });
  const meter = h('div.hg-points', { role: 'meter', 'aria-label': 'Build points', 'aria-valuemin': '0', 'aria-valuemax': String(budget) },
    h('span.lbl', 'Points'), h('span.hg-meter.gauge', { 'aria-hidden': 'true' }, meterFill), pointsNum);

  // Build options (loadout.config) of the families that have them; each shows only while its part is fitted.
  const option = (label, aria, key, choices) => {
    const btns = choices.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': 'false', 'data-v': v, onclick: () => setConfig({ [key]: v }, true) }, text));
    const note = h('p.hg-opt-note');
    return { btns, note, el: h('div.hg-opt', { hidden: true }, h('div.hg-opt-row', h('span.hg-opt-l', label), h('div.seg.seg-sm', { role: 'group', 'aria-label': aria }, btns)), note) };
  };
  const dashOpt = option('Dash aim', 'Dash aim', 'dashAim', [['keys', 'Move keys'], ['mouse', 'Cursor']]);
  const swordOpt = option('Blade', 'Blade steering', 'swordAim', [['off', 'Spin keys'], ['mouse', 'To cursor']]);
  const optsEl = h('section.hg-opts', { 'aria-label': 'Build options' }, dashOpt.el, swordOpt.el);

  const keys = h('dl.hg-keys');
  const controlsEl = h('details.hg-controls',
    h('summary', h('span.lbl', 'Controls'), h('span.hg-controls-hint', 'for this build')),
    keys,
    h('button.hg-link', { type: 'button', onclick: () => onControls?.() }, 'Edit keys'));
  const randomBtn = h('button.btn.btn-quiet.hg-random', { type: 'button', title: 'A random build for these points', onclick: randomise }, 'Random');
  const saveStatus = h('p.hg-save', { role: 'status' });
  const NOTICE = 'Changes apply on your next life: every death brings you back here with one more point.';
  const notice = h('p.hg-notice', { hidden: true }, NOTICE);
  const dropErr = h('p.error', { role: 'alert', hidden: true });
  const dropBtn = h('button.btn.btn-hot.hg-drop', { type: 'button', onclick: drop }, 'Drop in');
  const leaveBtn = h('button.btn.btn-quiet.hg-leave', { type: 'button', hidden: true, title: 'Leaving mid-run costs rating: a flat penalty before life 5, the run worked out early after it', onclick: () => onLeave?.() }, 'Leave match');
  const side = h('aside.hg-side',
    pvSlot,
    stats,
    meter, budgetMsg,
    optsEl,
    controlsEl,
    dropErr,
    h('div.hg-actions', randomBtn, leaveBtn, dropBtn),
    saveStatus, notice,
  );

  // After a death: how the run is going (ui/debrief.js), across the top.
  const debriefEl = h('div.hg-debrief', { hidden: true });

  clear(root).append(h('div.hg-frame', top, debriefEl, h('div.hg-main', cardsEl, centre, side)), tip);

  // The part of the mech under the pointer shows its card and lights its build card.
  const preview = createPreview(canvas, {
    onHover(hit) {
      const s = hit && pvCap.hidden ? SLOTS.find((x) => x.part && x.part.slot === hit.slot && x.part.index === hit.index) : null;
      markSlot(s || null);
      if (s) hoverPart(s, { x: hit.clientX, y: hit.clientY });
      else if (tipTarget?.type === 'part') hideTip();
    },
  });
  // One slot stands out at a time: its card, its bay in the tree, its part in the preview.
  function markSlot(s) {
    for (const [key, rec] of cardEls) rec.el.classList.toggle('is-hot', !!s && key === s.key);
    for (const [key, rec] of bayRecs) rec.el.classList.toggle('is-hot', !!s && key === s.bay.key);
    preview.highlight?.(s?.part && s.id(loadout) !== 'none' ? s.part : null);
  }

  // ---- cards ----
  function renderCards() {
    const active = document.activeElement, hadMod = cardsEl.contains(active) ? active.dataset?.key : null;
    const hadCard = !hadMod && cardsEl.contains(active) ? active.closest('.hc')?.dataset.slot : null;
    clear(cardsEl);
    cardEls.clear();
    modEls.clear();
    const free = budget - used();
    for (const s of SLOTS) {
      const entry = slotEntry(s), empty = entry.id === 'none';
      const pts = (entry.total || 0) + modCost(s);
      const main = h('button.hc-main', {
        type: 'button', title: empty ? `Pick a ${s.bay.multi ? 'module' : 'weapon'} in the tree` : 'Show in the tree · right-click to clear',
        onclick: () => focusBay(s, true),
        oncontextmenu: (e) => { e.preventDefault(); clearSlot(s); },
      },
      h('span.hc-ic', partIcon(s.bay.icon, entry.id, { title: false })),
      h('span.hc-l', s.label),
      h('span.hc-n', entry.name),
      empty ? null : h(`span.hc-c.num${pts <= 0 ? '.is-free' : ''}`, pts < 0 ? `+${-pts} pt` : pts ? `${pts} pt` : 'free'),
      empty ? null : h('span.hc-f', nodeFacts(s.bay, entry)));
      const on = new Set(modsOn(s).map((m) => m.id));
      const mods = (entry.mods || []).map((m) => {
        const fitted = on.has(m.id), short = !fitted && m.cost > free;
        const key = `${s.key}:${m.id}`;
        const el = h('button.hc-mod', {
          type: 'button', 'aria-pressed': String(fitted), 'data-key': key, class: short ? 'is-short' : null,
          'aria-label': `${m.name}, mod, ${m.cost} point${m.cost > 1 ? 's' : ''}`,
          onclick: () => toggleMod(s, m),
          onpointerenter: (e) => hoverMod(s, m, e.currentTarget), onpointerleave: leaveTip,
          onfocus: (e) => hoverMod(s, m, e.currentTarget), onblur: leaveTip,
        }, h('span.hc-mod-n', m.name), h('span.hc-mod-c.num', `+${m.cost}`));
        modEls.set(key, el);
        return el;
      });
      const el = h(`div.hc.hc-${s.bay.icon}${empty ? '.is-empty' : ''}`, {
        'data-slot': s.key,
        onpointerenter: () => markSlot(s), onpointerleave: () => markSlot(null),
      }, main, mods.length ? h('div.hc-mods', { role: 'group', 'aria-label': `${entry.name} mods` }, mods) : null);
      cardEls.set(s.key, { el, main });
      cardsEl.append(el);
    }
    if (hadMod) modEls.get(hadMod)?.focus({ preventScroll: true });
    else if (hadCard) cardEls.get(hadCard)?.main.focus({ preventScroll: true });
  }

  // A card was picked: show where its part lives in the tree, and put the focus on it.
  function focusBay(s, click = false) {
    const rec = bayRecs.get(s.bay.key);
    if (!rec) return;
    if (click) sound.play('click');
    const n = nodeOf(s.bay, slotEntry(s)) || rec.nodes.find((x) => x.el.tabIndex === 0) || rec.nodes[0];
    rec.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    if (!reducedMotion()) { rec.el.classList.remove('is-flash'); void rec.el.offsetWidth; rec.el.classList.add('is-flash'); }
    n?.el.focus({ preventScroll: true });
  }

  // ---- tree ----
  function renderTree() {
    for (const rec of bayRecs.values()) {
      const b = rec.bay, ids = b.ids(loadout);
      const fitted = new Set(rec.nodes.filter((n) => ids.some((id) => id === n.entry.id)).map((n) => n.entry));
      // Owned: what the fitted nodes upgrade from, paid for along with them.
      const owned = new Set();
      for (const e of fitted) for (let p = e.parent, guard = 0; p != null && guard < 32; guard++) { const up = b.list.find((x) => x.id === p); if (!up) break; owned.add(up); p = up.parent; }
      rec.owned = owned;
      let tab = null, pts = 0;
      for (const n of rec.nodes) {
        const e = n.entry, on = fitted.has(e), full = !on && blocked(b, e), short = on || full ? 0 : shortBy(b, e);
        if (on) pts += e.total || 0;
        n.el.setAttribute('aria-pressed', String(on));
        n.el.classList.toggle('is-on', on);
        n.el.classList.toggle('is-owned', !on && owned.has(e));
        n.el.classList.toggle('is-short', !!short || full);
        n.el.setAttribute('aria-label', `${e.name}${e.id === 'none' ? '' : `, ${costText(e)}`}${on ? ', fitted' : full ? ', no free bay' : short ? `, needs ${plural(short)}` : owned.has(e) ? ', owned' : ''}`);
        if (on && !tab) tab = n;
      }
      // One tab stop a bay (the fitted socket); the arrow keys move between its sockets.
      tab ||= rec.nodes.find((n) => n.el === document.activeElement) || rec.nodes[0];
      for (const n of rec.nodes) n.el.tabIndex = n === tab ? 0 : -1;
      for (const e of rec.edges) e.el.classList.toggle('is-on', (fitted.has(e.a) || owned.has(e.a)) && (fitted.has(e.b) || owned.has(e.b)));
      pts += SLOTS.filter((s) => s.bay === b).reduce((t, s) => t + modCost(s), 0);
      rec.pts.textContent = pts > 0 ? `${pts} pt` : pts < 0 ? `+${-pts} pt` : '';
    }
  }

  // Arrow keys move the focus to the nearest socket that way (Space / Enter fits it, as any button).
  function bayKeys(e, rec) {
    const dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
    if (!dir) return;
    const cur = rec.nodes.find((n) => n.el === document.activeElement);
    if (!cur) return;
    e.preventDefault();
    e.stopPropagation();
    let best = null, least = Infinity;
    for (const n of rec.nodes) {
      const dx = n.x - cur.x, dy = n.y - cur.y;
      const along = dx * dir[0] + dy * dir[1], across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
      if (n === cur || along < 0.01 || across > along * 2 + 0.6) continue;
      const cost = along + across * 2.5;
      if (cost < least) { least = cost; best = n; }
    }
    if (!best) return;
    for (const n of rec.nodes) n.el.tabIndex = n === best ? 0 : -1;
    best.el.focus();
  }

  // ---- options of the fitted parts ----
  function renderOptions() {
    const c = loadout.config;
    dashOpt.el.hidden = !realModules(loadout).some((id) => rootOfModule(id) === 'dash');
    if (!dashOpt.el.hidden) {
      dashOpt.btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === c.dashAim)));
      dashOpt.note.textContent = c.dashAim === 'mouse'
        ? 'Press dash: you go at the cursor at once.'
        : 'Hold dash, aim with the movement keys, release to go.';
    }
    // (A katana's fire key is its techniques', so it has no steering to choose.)
    swordOpt.el.hidden = !loadout.weapons.some((id) => id && id !== 'none' && rootOfWeapon(id) === 'sword' && !PARTS[id]?.meta.iaido);
    if (!swordOpt.el.hidden) {
      swordOpt.btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === (c.swordAim || 'off'))));
      swordOpt.note.textContent = c.swordAim === 'mouse'
        ? 'Hold fire: the blade swings round to the cursor and holds there.'
        : 'Spin the blade with the spin keys, brake to stop it.';
    }
  }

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
      flagBudget(`${m.name} needs ${plural(short)}. Step something else down first.`);
      sound.play('deny');
      return;
    }
    apply(withMod(s, m, !fitted));
    sound.play('click');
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
    pointsNum.textContent = `${n} / ${budget}`;
    meter.setAttribute('aria-valuemax', String(budget));
    meterFill.style.transform = `scaleX(${budget ? Math.min(1, n / budget) : 1})`;
    meter.setAttribute('aria-valuenow', String(n));
    meter.classList.toggle('is-full', n >= budget);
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
    const bodyMods = loadout.mods?.body || [], weaponMods = [...(loadout.mods?.weapon0 || []), ...(loadout.mods?.weapon1 || [])];
    // A body may say what its jump key does (the Gravity Anchor turns its gravity); Treads cannot hop at all.
    if (body.jump) lines.push([body.jump, keysOf('jump')]);
    else if (!floats && loadout.body !== 'roverTreads') lines.push([JUMP_HINT[loadout.body] || 'Jump', keysOf('jump')]);
    for (const [mod, what, key] of BODY_MOD_KEYS) if (bodyMods.includes(mod)) lines.push([what, ...one(key)]);
    const weapons = loadout.weapons.map((w) => find('weapons', w));
    if (weapons.some((w) => w && (w.class || 'melee') === 'melee')) {
      lines.push(['Spin sword', ...pairs('spinCcw', 'spinCw')]);
      lines.push([weaponMods.includes('parry') ? 'Brake sword · parry (tap)' : 'Brake sword', ...keysOf('brake').map((k) => [k])]);
      if (weaponMods.includes('clutch')) lines.push(['Throw the blade (spinning fast)', [firstKey('overclock') || '—', firstKey('brake') || '—'], null]);
      if (weaponMods.includes('hotEdge')) lines.push(['Hot Edge (hold)', ...one('overclock')]);
    }
    else if (weapons.some((w) => w)) lines.push([weapons.some((w) => w?.scope) ? 'Steady aim + laser (hold)' : 'Steady aim (hold)', ...one('brake')]);
    // Guns fire on their mount's fire key.
    weapons.forEach((w, i) => {
      if (!w || (w.class || 'melee') === 'melee') return;
      lines.push([`${w.name}${FIRE_HINT[w.id] || ''}`, ...one(i ? 'fire2' : 'fire1')]);
      if (w.id === 'beamTractor') lines.push(['Tractor Beam: push instead (hold)', ...one('brake')]);
    });
    if (weapons.some((w) => w?.class === 'ballistic')) lines.push(['Reload', ...one('reload')]);
    for (const id of loadout.modules) {
      const m = find('modules', id);
      if (m && !m.passive) lines.push([m.name, ...one(MODULE_ACTION[m.btn] || 'dash')]);
      if (m && rootOfModule(id) === 'shield' && (loadout.mods?.shield || []).includes('burst')) lines.push(['Field Burst (field up)', [firstKey('overclock') || '—', firstKey('shield') || '—'], null]);
    }
    // What the overclock key does to this body (a rover's nitro).
    const overclock = body.overclock ?? rootEntry('bodies', loadout.body)?.overclock;
    if (overclock) lines.push([`${overclock} (hold)`, ...one('overclock')]);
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
  keybinds.on(() => { renderKeys(); });

  function renderAccount() {
    if (!user) return;
    acctName.textContent = user.name;
    createBtn.hidden = !user.guest;
    const rating = user.rank?.rating ?? null;
    acctBtn.className = `hg-acct-btn ${rankClass(rating)}`;
    acctBtn.setAttribute('style', rankStyle(user.name));
    acctBtn.title = `${rankTip(rating)}. Open your profile.`;
    acctNote.textContent = rating != null ? String(Math.round(rating)) : user.guest ? 'Guest' : 'Unranked';
  }

  function render() {
    renderCards();
    renderTree();
    renderOptions();
    renderMeter();
    renderStats();
    renderKeys();
  }

  // ---- behaviour ----
  function choose(b, entry) {
    if (fittedIn(b, entry)) {
      // A fitted module comes off with a second click; a bay that holds one thing just keeps it.
      if (b.multi) { const next = copy(loadout); b.unfit(next, entry.id); apply(next); sound.play('click'); }
      return;
    }
    if (blocked(b, entry)) {
      flagBudget(`Every module bay is in use. Take a module off first (click it again, or right-click its card).`);
      sound.play('deny');
      return;
    }
    const short = shortBy(b, entry);
    if (short > 0) {
      flagBudget(`${entry.name} needs ${plural(short)}. Step something else down first.`);
      sound.play('deny');
      return;
    }
    const next = copy(loadout);
    b.fit(next, entry.id);
    apply(next);
    sound.play('click');
  }

  // Right-click: empty the bay, or where a bay cannot be empty, put its free starting part back.
  function clearBay(b) {
    const blank = b.none ? NONE : b.list.find((e) => e.parent == null && !e.cost) || b.list[0];
    if (blank) choose(b, blank);
  }
  // Right-click on a socket: a module's family comes off; any other bay is cleared.
  function clearNode(b, entry) {
    if (!b.multi) { clearBay(b); return; }
    const id = fittedIn(b, entry) ? entry.id : b.replaces(loadout, entry.id);
    if (id !== 'none') choose(b, entryFor(b, id));
  }
  // Right-click on a card.
  function clearSlot(s) {
    if (!s.bay.multi) { clearBay(s.bay); return; }
    const entry = slotEntry(s);
    if (entry.id !== 'none') choose(s.bay, entry);
  }

  function setConfig(patch, click = false) {
    const next = copy(loadout);
    Object.assign(next.config, patch);
    apply(next, !click);
    if (click) sound.play('click');
  }

  let changeTimer = 0;
  function apply(next, settle = false) {
    const over = loadoutCost(next) > budget;
    loadout = normalizeLoadout(next);
    // normalizeLoadout steps upgrades back down when a build is over budget; say so rather than hide it.
    if (over) flagBudget('Over budget: some upgrades were stepped back to fit.');
    clearTimeout(changeTimer);
    if (settle) {
      // Only a setting moved: nothing else on the page changes.
      renderOptions();
      changeTimer = setTimeout(() => onChange?.(loadout), 250);
      return;
    }
    endPreview(false);
    render();
    preview.set(loadout);
    refreshTip();
    onChange?.(loadout);
  }

  function randomise() {
    sound.play('click');
    let next = randomLoadout(Math.random, budget);
    // The dice can land on the same build; a few more throws make the button feel alive.
    for (let i = 0; i < 6 && JSON.stringify(next) === JSON.stringify(loadout); i++) next = randomLoadout(Math.random, budget);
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
      dropBtn.textContent = mode === 'overlay' && !down ? 'Return to battle' : 'Drop in';
    }
  }

  render();
  addEventListener('resize', () => { if (!root.hidden) { fitTree(); placeTip(); } });

  return {
    // mode 'full': the page before a match. mode 'overlay': opened with Esc during one, or (down: true) after a
    // death, when closing it drops the pilot back in. note: a line to show in place of the usual notice.
    // debrief: an element to show across the top (the between-lives band), or null.
    show({ mode: m = 'full', down: d = false, note = '', debrief = null } = {}) {
      mode = m;
      down = d;
      const overlay = mode === 'overlay';
      notice.textContent = note || NOTICE;
      notice.classList.toggle('is-loud', !!note);
      leaveBtn.textContent = 'Leave match';
      clear(debriefEl);
      if (debrief) debriefEl.append(debrief);
      debriefEl.hidden = !debrief;
      root.hidden = false;
      root.classList.toggle('is-overlay', overlay);
      notice.hidden = !overlay;
      leaveBtn.hidden = !overlay;
      if (lobbyBtn) lobbyBtn.hidden = overlay;   // in a match the way out is Leave match
      dropErr.hidden = true;
      dropBtn.textContent = overlay && !down ? 'Return to battle' : 'Drop in';
      if (overlay) {
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-modal', 'true');
      } else {
        root.removeAttribute('role');
        root.removeAttribute('aria-modal');
      }
      hideTip();
      endPreview(false);
      fitTree();
      preview.set(loadout);
      dropBtn.focus({ preventScroll: true });
    },
    hide() { hideTip(); endPreview(false); root.hidden = true; },
    focusDrop() { if (!root.hidden) dropBtn.focus({ preventScroll: true }); },
    get visible() { return !root.hidden; },
    get mode() { return mode; },
    setUser(next) { user = next; renderAccount(); },
    // The lobby Drop in joins, named in the top bar ('' for none).
    setLobby(name) { crumbLobby.textContent = name ? ` · ${name}` : ''; },
    // Replaces the loadout without telling onChange (used when the account's saved build arrives).
    setLoadout(next) { loadout = normalizeLoadout(next); hideTip(); endPreview(false); render(); if (!root.hidden) preview.set(loadout); },
    getLoadout: () => loadout,
    // The points the pilot has to build with. A build that no longer fits is stepped down (and onChange told).
    setBudget(n) {
      n = Math.max(0, Math.round(Number(n)) || 0);
      if (n === budget) return;
      budget = n;
      const before = JSON.stringify(loadout);
      loadout = normalizeLoadout(loadout);
      endPreview(false);
      render();
      refreshTip();
      if (!root.hidden) preview.set(loadout);
      if (JSON.stringify(loadout) !== before) onChange?.(loadout);
    },
    get budget() { return budget; },
    setSaveStatus(text, bad = false) { saveStatus.textContent = text || ''; saveStatus.classList.toggle('is-bad', !!bad); },
    contains: (el) => root.contains(el),
  };
}
